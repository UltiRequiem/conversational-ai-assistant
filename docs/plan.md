# Implementation Plan — Conversational AI Assistant (NewPage Assignment)

## 0. Context

Assignment from NewPage Solutions ("AI Native developer" role). Build fullstack conversational AI system, pick 1 of 4 options, submit repo + README + video note. Evaluated on engineering judgment, RAG/LLM decisions, code quality, AI-tool usage — not UI polish or edge-case coverage.

## 1. Option chosen: Option 1 — Chat With Your Docs

**Why this one over the other 3:**

| Option | Verdict | Reason |
|---|---|---|
| 1. Chat with docs | **Chosen** | Classic RAG. Best-documented pattern, smallest surface area, easiest to reason about and explain later. |
| 2. Code doc assistant | Skipped | Needs code-aware chunking (AST/symbol-level), harder to do well in short time. |
| 3. Meeting intelligence | Skipped | Needs speaker/timestamp-aware chunking + optional voice bonus scope creep. |
| 4. Career intelligence | Skipped | Needs multi-doc structured comparison logic (resume vs N JDs) — more app logic than RAG. |

Option 1 lets time go into RAG quality (chunking, retrieval, grounding, guardrails) — the actual thing being evaluated — instead of domain-specific parsing.

## 2. Stack decision

Matched to your existing repos ([bobadilla.tech](../../bobadilla.tech), [compilestrength](../../compilestrength)) so the code style is one you already write and can explain without notes.

| Layer | Choice | Why |
|---|---|---|
| Framework | Next.js (App Router, Node runtime) | Your default stack. Single fullstack app, no separate backend to stand up. |
| Language | TypeScript | Consistent with all your repos. |
| UI | Tailwind + shadcn/ui (`components.json`) | Matches existing convention, fast to get a clean chat UI. |
| DB / storage | SQLite via Drizzle ORM (`better-sqlite3` or `libsql`) | Same ORM as your other projects. SQLite is zero-infra for a take-home; swap to Postgres/D1 later is a one-line Drizzle driver change. |
| Embeddings | `@xenova/transformers` (local, in-process, WASM) | **Free with no API key** — runs entirely in Node, no rate limits, no network dependency for embedding. Avoids relying on OpenRouter for embeddings (it's a chat-completion proxy, not a reliable free embeddings API). |
| Vector store | Cosine-similarity over vectors stored as JSON blobs in the SQLite `chunks` table | Deliberately simple. No pgvector/Vectorize/Pinecone — at take-home scale (a handful of PDFs) a brute-force cosine scan is fast and it's one less moving part to debug. Documented in README as the first thing to swap for scale. |
| LLM | OpenRouter, a `:free` chat model (verify current free list at openrouter.ai/models?max_price=0 — free model availability rotates, don't hardcode blind) | Free, OpenAI-compatible SDK, swappable to real OpenAI/Anthropic later by changing base URL + key. |
| Validation | Zod + `@t3-oss/env-nextjs` | Matches your existing env-handling pattern. |
| Lint/format | Biome | Matches compilestrength's newer convention (single tool vs eslint+prettier pair). |
| Tests | Vitest | Matches your existing test runner. |
| Containerization | Dockerfile (Node 22 slim) | Assignment asks for "ideally containerised." Not deploying it — just needs to build and run. |

**Deliberately NOT doing:** auth, multi-user, real vector DB, streaming infra beyond basic SSE/stream response, deployment to any cloud. These get one paragraph each in the README's "productionize" and "what I'd do next" sections instead of actual code — that's what the assignment asks for.

## 3. Architecture

```
                     ┌─────────────────────────────┐
                     │        Next.js App           │
                     │                               │
  Upload PDF/TXT ───►│  /api/ingest                  │
                     │   1. extract text (pdf-parse) │
                     │   2. chunk (~500 tok, overlap)│
                     │   3. embed each chunk (local) │
                     │   4. store chunk+vector+meta  │───► SQLite (Drizzle)
                     │      in SQLite                │      documents
                     │                               │      chunks (text, vector, doc_id, page)
  Ask question  ────►│  /api/chat                     │
                     │   1. embed the question        │
                     │   2. cosine-rank top-K chunks   │
                     │   3. build grounded prompt      │
                     │      (system + context + Q)     │
                     │   4. guardrail checks            │
                     │      (no relevant chunks →       │
                     │       refuse / say "not in docs")│
                     │   5. call OpenRouter :free model │
                     │   6. stream answer + citations   │───► OpenRouter API
                     │                                   │      (LLM only)
                     │  UI: upload panel + chat panel     │
                     │      with source citations         │
                     └─────────────────────────────────────┘
```

Single Next.js app, two API routes, one SQLite file. No microservices — matches "start simple" guidance from the assignment.

## 4. RAG design decisions (this is the part they're actually grading)

- **Chunking**: fixed-size token chunking (~400-600 tokens) with ~15% overlap, split on paragraph boundaries where possible. Simple and explainable over semantic/recursive chunking — document the trade-off (semantic chunking would help on dense technical PDFs, skipped for time).
- **Embedding model**: local MiniLM-class model via transformers.js (e.g. `Xenova/all-MiniLM-L6-v2`). 384-dim, small, fast, free, deterministic — good enough for a handful of documents.
- **Retrieval**: top-K (K=4-6) cosine similarity, no reranking. Document reranking (cross-encoder) as a "next" item.
- **Prompt/context management**: system prompt instructs the model to answer only from provided context and to cite source chunks; context assembled with clear delimiters and a token budget so it never overflows the model's window.
- **Guardrails**: if top similarity score is below a threshold, respond "not found in the provided documents" instead of letting the LLM hallucinate an answer. Basic input length cap on upload.
- **Quality/observability**: structured console/log line per request with: query, retrieved chunk ids + scores, model used, latency, token estimate. No external observability tool (Langfuse/Helicone) wired up for time — noted as the first thing to add for production.

## 5. Project structure

```
project/
  docs/
    plan.md                 (this file)
  src/
    app/
      api/ingest/route.ts
      api/chat/route.ts
      page.tsx               (chat + upload UI)
    lib/
      chunk.ts
      embed.ts
      retrieve.ts
      prompt.ts
      db/schema.ts
      db/client.ts
      openrouter.ts
    lib/__tests__/
      chunk.test.ts
      retrieve.test.ts
  drizzle/
  Dockerfile
  .env.example
  readme.md
```

## 6. Build phases

1. **Scaffold** — `next` app, Drizzle + SQLite schema (`documents`, `chunks`), Biome, Vitest, env validation, `.env.example` (no real key committed).
2. **Ingestion pipeline** — file upload → text extraction → chunk → embed → persist. Unit tests on `chunk.ts` (boundary cases: empty doc, single-word doc, overlap math).
3. **Retrieval + chat** — embed query, cosine rank, assemble grounded prompt, call OpenRouter, stream response, return citations. Unit tests on `retrieve.ts` (ranking correctness, threshold cutoff).
4. **Guardrails + logging** — no-match refusal, input caps, structured request logging.
5. **UI** — minimal upload + chat panel (shadcn components), show cited source chunks under each answer.
6. **Docker + README** — Dockerfile, screenshots, and the full README covering every section the assignment lists (setup, architecture, RAG decisions, productionization, engineering standards followed/skipped, AI-tool usage, what's next).
7. **Video note** — separate from code; record after the app works.

## 7. README must-cover checklist (per assignment doc)

- [ ] Quick setup instructions
- [ ] Architecture overview (diagram above, adapted)
- [ ] Productionization: what changes to run on AWS/GCP/Azure/CF at scale (real vector DB — pgvector/Vectorize, managed Postgres, object storage for uploads instead of local disk, queue for ingestion, real LLM instead of `:free`, auth, rate limiting, observability tool)
- [ ] RAG/LLM approach: chunking, embedding model, vector store, orchestration (none — no LangChain, plain TS calling OpenRouter directly, and why), prompt/context management, guardrails, quality, observability
- [ ] Key technical decisions and why (this doc is the source material for that section)
- [ ] Engineering standards followed vs skipped (tests: yes for lib/, no for API routes/UI; no auth; no CI)
- [ ] How AI tools were used in building this (be specific and honest — this is the caveman/Claude Code session itself)
- [ ] What you'd do differently with more time (reranking, semantic chunking, real vector DB, eval harness, streaming UI polish, multi-doc comparison)

## 8. Open risks / notes for later

- Confirm which OpenRouter `:free` model is actually up when building — the free roster changes; don't hardcode a model id in the plan, just in `.env.example` as a placeholder with a comment to check the current list.
- transformers.js first run downloads the embedding model (~90MB) — note this in setup instructions so it's not mistaken for a hang.
- OpenRouter key from this conversation is compromised (pasted in plaintext) — must be rotated before use, and the new one only ever goes in `.env` (gitignored), never in README or committed code.
