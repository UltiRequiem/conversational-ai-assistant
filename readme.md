# Chat With Your Docs

A small retrieval-augmented generation (RAG) app: upload a PDF or text file, ask
questions about it, get answers grounded in the document with citations. Built
for the NewPage Solutions take-home assignment (Option 1: "Chat With Your
Docs"). See [`docs/plan.md`](docs/plan.md) for the plan this was built from.

![Chat with citations](docs/screenshots/3-chat-with-citations.png)

## 1. Setup

Prerequisites: Node 22+, [pnpm](https://pnpm.io).

```bash
pnpm install
cp .env.example .env
```

Fill in `.env`:

- `OPENROUTER_API_KEY` — get one at [openrouter.ai/keys](https://openrouter.ai/keys).
- `OPENROUTER_MODEL` — a currently-live `:free` model id. The free roster
  rotates, so check what's actually up before running:
  [openrouter.ai/models?max_price=0](https://openrouter.ai/models?max_price=0).
  This was built and tested against `minimax/minimax-m3:free`.

Then:

```bash
pnpm db:push   # create the SQLite tables
pnpm dev       # http://localhost:3000
```

First upload (or `pnpm test`, which imports the embedding module) downloads
the local MiniLM model (~90MB) via `@xenova/transformers` and caches it —
expect a pause the first time, not a hang.

```bash
pnpm lint   # Biome
pnpm test   # Vitest — unit tests for lib/chunk.ts and lib/retrieve.ts
```

### Docker

```bash
docker build -t chat-with-your-docs .
docker run -p 3000:3000 --env-file .env -v $(pwd)/data:/app/data \
  -e DATABASE_PATH=/app/data/sqlite.db chat-with-your-docs
```

The container runs `drizzle-kit push` on start, then `next start`. Built and
run-tested locally (upload → chat → citations, verified inside the container)
during development — not deployed anywhere, per the assignment's "ideally
containerised" ask rather than a hosting requirement.

## 2. Architecture

Upload → `/api/ingest` → SQLite. Question → `/api/chat` → SQLite + OpenRouter:

```
+-------------------------------------------------------------------------+
| Next.js App                                                             |
|                                                                         |
| /api/ingest                                                             |
|   1. extract text (pdf-parse)                                           |
|   2. chunk (~450 words, 15% overlap)                                    |
|   3. embed each chunk (local MiniLM)                                    |
|   4. store chunk + vector + metadata  ---> SQLite (Drizzle)             |
|                                                                         |
| /api/chat                                                               |
|   1. embed the question                                                 |
|   2. cosine-rank top-K chunks                                           |
|   3. guardrail: below threshold -> refuse, skip the LLM call            |
|   4. build grounded prompt                                              |
|   5. stream from OpenRouter :free model  ---> OpenRouter API (LLM only) |
|   6. return citations via response header                               |
|                                                                         |
| UI: upload panel + chat panel, citations shown under each answer        |
+-------------------------------------------------------------------------+
```

SQLite holds two tables: `documents` (filename, mime type) and `chunks`
(text, vector, `document_id`, page). One Next.js app, two route handlers, one
SQLite file. No separate backend, no microservices — the assignment
explicitly favors starting simple.

**Key files:**

| File | Role |
|---|---|
| `src/lib/chunk.ts` | Fixed-size, paragraph-aware chunking with overlap |
| `src/lib/embed.ts` | Local embeddings via `@xenova/transformers` |
| `src/lib/retrieve.ts` | Cosine similarity + ranking + guardrail threshold |
| `src/lib/prompt.ts` | Grounded system prompt + context assembly, token-budgeted |
| `src/lib/openrouter.ts` | Thin `fetch` wrapper streaming from OpenRouter |
| `src/lib/logger.ts` | Structured per-request log line |
| `src/lib/db/schema.ts` | Drizzle schema — `documents`, `chunks` |
| `src/app/api/ingest/route.ts` | Upload → extract → chunk → embed → persist |
| `src/app/api/chat/route.ts` | Embed query → retrieve → guardrail → stream |
| `src/app/page.tsx` | Upload + chat UI (shadcn/ui) |

## 3. RAG / LLM approach

**Chunking** — fixed-size, ~450 words per chunk (used as a proxy for tokens —
no tokenizer dependency), ~15% overlap. Splits try to land on a paragraph
boundary within a small tolerance window before falling back to a hard word
cut. Chosen over semantic chunking because it's simple, deterministic, and
explainable in one sentence; semantic chunking would likely help on dense
technical PDFs but wasn't worth the added complexity and failure surface for
a take-home. For PDFs, chunking runs per-page (not across the whole document)
so every chunk maps cleanly to one page number for citations — the tradeoff
is that very short pages produce their own small chunk rather than merging
with a neighbor.

**Embedding model** — `Xenova/all-MiniLM-L6-v2` via `@xenova/transformers`,
running locally in-process (WASM). 384-dim, free, no API key, no network
dependency at request time, deterministic. Good enough for a handful of
documents; would not be the choice at scale where a hosted embedding API with
better multilingual/domain coverage might matter more than the zero-cost,
zero-latency-to-third-party property that made it right here.

**Vector store** — no pgvector/Pinecone/Vectorize. Chunks are stored as SQLite
rows (`chunks` table) with the embedding as a JSON-encoded array; retrieval is
a brute-force cosine scan over every chunk, done in Node. At take-home scale
(a handful of documents, low tens of chunks) this is fast and it's one less
moving part to debug or explain. It is explicitly the first thing to swap for
a real vector index once the corpus grows past what fits comfortably in
memory — see Productionization below.

**Orchestration** — none. No LangChain, no Vercel AI SDK for the LLM call.
`src/lib/openrouter.ts` is a ~60-line `fetch` wrapper that POSTs to
OpenRouter's OpenAI-compatible endpoint with `stream: true` and unwraps the
SSE framing into a plain text delta stream. For two API routes and one
external call, a framework would have added indirection without adding
capability — the whole call site is legible in one file.

**Prompt / context management** — `src/lib/prompt.ts` builds a system prompt
that instructs the model to answer only from the provided excerpts and cite
them by `[n]`, then assembles numbered excerpts (filename + page) up to a
~12,000-character budget (a rough token-budget guard so context can't overflow
the model's window — see "what I'd do differently" for a proper tokenizer).

**Guardrails** — if nothing clears a minimum cosine-similarity score, the
route returns "I couldn't find anything relevant..." *without calling the
LLM* — both to avoid hallucinated answers and to skip the cost/latency of a
call that would just be told to say "I don't know." The threshold
(`DEFAULT_MIN_SCORE = 0.15` in `retrieve.ts`) was calibrated empirically, not
picked from intuition: raw MiniLM query-vs-passage cosine runs much lower than
people expect — a genuinely relevant paraphrased question scored ~0.19 against
its source paragraph in testing, while unrelated questions topped out around
~0.07. The plan's original guess of `0.3` would have rejected real matches.
There's also a basic file-size cap on upload (20MB) and a message-length cap
on chat (4000 chars).

**Quality / observability** — one structured JSON line per chat request
(`src/lib/logger.ts`): query, retrieved chunk ids + scores, whether the
guardrail fired, model id, latency (time to first byte from OpenRouter, since
the response streams), and an estimated prompt token count. No external
observability tool (Langfuse, Helicone) wired up — see Productionization.

## 4. Productionization

Running this for real, at scale, on AWS/GCP/Azure/Cloudflare:

- **Vector store**: swap the brute-force SQLite scan for pgvector (if already
  on Postgres) or a managed vector index (Vectorize, Pinecone). The
  `retrieveRelevantChunks` / `rankChunks` split in `retrieve.ts` was written
  so this swap only touches the data-fetching half, not the ranking contract.
- **Database**: managed Postgres instead of a local SQLite file — SQLite here
  is explicitly a zero-infra choice for a take-home; Drizzle makes the driver
  swap close to a one-line change.
- **File storage**: uploads go to object storage (S3/R2) instead of being
  read into memory and discarded; only extracted text and embeddings persist
  today.
- **Ingestion**: move chunking + embedding off the request path into a queue
  (SQS/Cloud Tasks) so a large PDF doesn't tie up a request for the full
  extract-chunk-embed pipeline.
- **LLM**: a paid, higher-quality model instead of an OpenRouter `:free` tier
  — free models rotate and have inconsistent quality/availability, fine for a
  take-home, not for a product.
- **Auth & rate limiting**: none of either exists right now — every route is
  open and unauthenticated. Needed before this is multi-tenant.
- **Observability**: Langfuse or Helicone in place of the console log line,
  for trace-level visibility into retrieval quality and cost over time.

## 5. Engineering standards followed / skipped

**Followed:**

- TypeScript strict mode throughout.
- Zod for all runtime input validation (chat message, env vars via
  `@t3-oss/env-nextjs`).
- Biome for lint + format (tabs, double quotes, auto-organized imports) —
  matches the convention in my other projects.
- Unit tests for the two files with actual logic worth testing:
  `lib/chunk.ts` (9 tests — empty doc, single-word doc, overlap math,
  paragraph-boundary preference) and `lib/retrieve.ts` (11 tests — ranking
  order, threshold cutoff, topK capping). 20/20 passing.
- Every route wrapped in try/catch with a real error response, not a bare
  500.

**Skipped, deliberately:**

- No tests for API routes or the UI. The assignment scores RAG/LLM judgment
  over coverage breadth, and the logic worth testing (chunking math, ranking)
  already lives in the tested `lib/` functions — the routes are thin glue
  around them.
- No auth, no multi-user, no rate limiting.
- No CI pipeline — `pnpm lint && pnpm test` were run manually after every
  phase of the build instead.
- No real vector DB, no reranking model, no orchestration framework — all
  explicit, documented tradeoffs above, not oversights.

## 6. How AI tools were used

This entire app — planning through implementation — was built with Claude
Code in a single session, working phase-by-phase from
[`docs/plan.md`](docs/plan.md) (itself written collaboratively with Claude
before implementation started). Concretely:

- Claude Code scaffolded the Next.js/Drizzle/Biome/Vitest project structure by
  reading two of my other repos (`bobadilla.tech`, `compilestrength`) first,
  to match conventions I already use rather than inventing new ones.
- It wrote `chunk.ts` and `retrieve.ts` along with their unit tests, matching
  the plan's explicit boundary-case requirements (empty doc, single-word doc,
  overlap math, threshold cutoff).
- Before wiring the UI on top, it wrote a throwaway smoke-test script that
  exercised the real pipeline end-to-end (chunk → embed → insert → retrieve →
  prompt → OpenRouter) outside the HTTP layer, specifically to catch
  integration bugs early instead of finding them for the first time in the
  browser. That caught two real bugs unit tests alone wouldn't have:
  1. **A silent infinite hang in the chat stream.** Node's `ReadableStream`
     does not automatically re-invoke a custom `pull()` callback when it
     resolves without enqueueing or closing — which happens whenever an
     OpenRouter SSE event has an empty `delta.content` (the `finish_reason`
     and usage-summary events at the end of every stream). The original
     `openrouter.ts` returned early in that case, so the very last exchange
     in a real conversation would just hang forever with no error. Confirmed
     the root cause with a 20-line reproduction against Node's native
     `ReadableStream` before fixing it, rather than guessing. Fixed by
     looping inside `pull()` until something is actually enqueued or the
     stream closes.
  2. **PDF ingestion crashed under Next.js's bundler**, but not under plain
     `tsx` — `pdf-parse`/`pdfjs-dist` resolves its worker script by a relative
     path at runtime, which Turbopack's server bundling breaks. Fixed with
     `serverExternalPackages` in `next.config.ts` so those packages run
     unbundled from `node_modules`.
  3. It also flagged that the guardrail's similarity threshold (`0.3`, from
     the original plan) was too aggressive once tested against real MiniLM
     scores, and recalibrated it from actual query/passage measurements
     rather than shipping the untested guess.
- It ran the app in a real headless browser (Playwright, since its sandboxed
  environment can't drive an actual GUI Chrome window) to capture the
  screenshots in `docs/screenshots/`, and separately built and ran the Docker
  image end-to-end (upload → chat → citations, inside the container) rather
  than just checking that `docker build` exits 0.
- I made the calls the plan hadn't already made (package manager, Docker base
  image, the response-header shape for streaming citations) and told it to
  ask rather than guess on anything the plan didn't cover — it didn't need
  to; nothing came up that wasn't already a documented decision.

## 7. What I'd do differently with more time

- **Reranking**: a small cross-encoder pass over the top-K cosine results
  before building the prompt — cosine-only retrieval is the weakest link in
  answer quality right now.
- **Real tokenizer for the context budget**: `MAX_CONTEXT_CHARS` in
  `prompt.ts` is a chars/4 approximation; a real tokenizer (or the model's
  own token-counting endpoint) would make the budget exact instead of
  conservative.
- **Semantic/recursive chunking** for denser technical documents, where
  fixed-size chunking can split a table or a numbered procedure mid-way.
- **A real vector store** once the corpus stops being "a handful of PDFs."
- **A small eval harness**: a fixed set of question/expected-citation pairs
  run against the pipeline on every change, instead of manual spot-checks.
- **Streaming UI polish**: markdown rendering for the streamed answer instead
  of plain text, and a stop/cancel control for in-flight generations.
- **Multi-document comparison** — right now retrieval pools chunks from every
  uploaded document with no per-document filtering or comparison UI.
