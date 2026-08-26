# Interview / video-note prep

Repo: https://github.com/UltiRequiem/conversational-ai-assistant

## 1. Remaining, before you're done

- [ ] **Rotate the OpenRouter key.** Pasted in plaintext chat during the build
      session — rotate at openrouter.ai/keys, put the new one only in your
      local `.env` (never commit).
- [ ] **Record the video note** (plan.md phase 7 — the only skipped phase).
      Screen-record: upload a doc, ask a grounded question, ask an unrelated
      one to show the guardrail refuse, point at `retrieve.ts`/`prompt.ts` for
      30s each. 3-5 min total is plenty.
- [ ] **Sanity-check the free model still works** before recording — the
      OpenRouter free roster rotates. Re-check
      https://openrouter.ai/models?max_price=0, update `OPENROUTER_MODEL` in
      your `.env` if `minimax/minimax-m3:free` fell off the list.
- [ ] **Add a repo description + topics on GitHub** (currently blank) — one
      line, e.g. "RAG chat app: upload docs, ask questions, get grounded
      answers with citations. Next.js + local embeddings + OpenRouter."
- [ ] Optional: skim the diff once yourself (`git log -p` or just read
      `readme.md` section 6) so the "how AI was used" section is something
      you can defend in your own words, not just something that exists.

## 2. Docs to actually read (in priority order)

You don't need to be an expert in all of this — you need to be able to
defend the five decisions in `readme.md` §3 without stalling. Read in this
order, stop early if you're already comfortable:

1. **Your own `readme.md`** — read it once straight through, out loud if you
   can. It already contains your answers to "why X over Y" for every RAG
   decision. Half the interview prep is just internalizing what you already
   wrote.
2. **`docs/plan.md`** — the original design doc. Skim the table in §1 (why
   Option 1 over the other 3) and §2 (why each stack piece).
3. **Cosine similarity, 10 minutes** — you need to be able to say in one
   sentence why raw MiniLM cosine scores run low (0.15-0.45 for real matches)
   and why that's fine. Any "cosine similarity intuition" explainer works;
   you don't need the math, just the shape of it.
   - e.g. search "cosine similarity sentence embeddings intuition"
4. **RAG fundamentals, 15 minutes** — chunking, embedding, retrieval,
   grounding, in one skim. Pinecone's and Weaviate's intro RAG articles are
   both good, pick one:
   - https://www.pinecone.io/learn/retrieval-augmented-generation/
   - https://weaviate.io/blog/introduction-to-rag
5. **SSE / streaming responses, 10 minutes** — enough to explain what
   `openrouter.ts` is unwrapping and why the stream needs `[DONE]` handling.
   - MDN: https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events
6. **`@xenova/transformers` README** — just the "quick tour" section, to
   know what `pipeline("feature-extraction", ...)` actually does under the
   hood (ONNX runtime, WASM, no Python).
   - https://github.com/xenova/transformers.js
7. **Drizzle ORM SQLite docs, 10 minutes** — just enough to explain
   `db:push` vs `db:generate`/`migrate` if asked why you didn't commit
   migration files.
   - https://orm.drizzle.team/docs/get-started-sqlite

Skip: LangChain docs (you deliberately didn't use it — knowing *why not* is
enough), pgvector internals (out of scope, mentioned only as a "next step"),
Next.js App Router internals beyond what you already touched.

## 3. The explain-it script (~3 minutes, adjust to fill your slot)

Say this in your own words, don't read it verbatim — but the structure and
the "why" claims are the ones worth keeping intact.

> **What it is.** A RAG chat app — upload a PDF or text file, ask questions
> about it, get answers grounded in that document with citations. It's Option
> 1 from the take-home ("Chat With Your Docs") — I picked it over the other
> three because it's the most well-understood pattern, which meant I could
> spend the time budget on RAG quality instead of on domain-specific parsing.
>
> **Stack, one breath.** Next.js App Router, two API routes — `/api/ingest`
> and `/api/chat` — one SQLite file via Drizzle. No separate backend.
>
> **The pipeline.** On upload: extract text with `pdf-parse`, chunk it
> — fixed-size, about 450 words, 15% overlap, tries to land on a paragraph
> boundary before cutting mid-sentence — embed each chunk locally with a
> MiniLM model through `transformers.js`, no API key, no network call, store
> the vector as JSON in SQLite. On a question: embed the question the same
> way, cosine-rank every chunk against it — brute-force scan, which is
> genuinely fine at this scale, a few dozen chunks — and if nothing clears a
> similarity threshold, I refuse instead of calling the LLM, so it never
> makes something up from outside the document. If something does clear the
> threshold, I build a prompt with numbered excerpts and stream the answer
> from an OpenRouter free model, and the citations ride along in a response
> header so the UI can show which excerpt backed which claim.
>
> **The one thing I'd point to as engineering judgment, not just code.**
> While testing before wiring up the UI, I wrote a throwaway script that ran
> the real pipeline end to end, outside the browser. That caught two bugs a
> unit test never would have: a Node streaming API bug that silently hung
> the last message of every conversation, and a PDF-parsing library that
> crashed specifically under Next's bundler, not under plain Node. Both
> would've shown up as "the chat just hangs" in a demo with zero error
> message if I'd gone straight to the UI.
>
> **What I'd do with more time.** A reranking pass, a real vector store once
> the corpus grows, semantic chunking for denser documents, and an eval
> harness instead of manual spot-checks — all written down in the README.

### Likely follow-up questions, one-liner answers

- **"Why not a real vector DB?"** — At this scale (a handful of PDFs, tens of
  chunks) a brute-force cosine scan is faster to build, faster to debug, and
  fast enough at runtime. `retrieve.ts` splits ranking from data-fetching
  specifically so swapping in pgvector or Vectorize later doesn't touch the
  ranking logic.
- **"Why local embeddings instead of an API?"** — Free, no rate limits, no
  network dependency for the embedding step, and deterministic. OpenRouter's
  free tier is a chat-completion proxy, not a reliable embeddings API.
- **"Why no LangChain?"** — Two routes, one external call. A framework would
  have added indirection without adding capability — I can point at the
  ~60-line `openrouter.ts` and the whole LLM call is legible in one file.
- **"How do you know the guardrail threshold is right?"** — I didn't guess
  it. I measured real cosine scores against known-relevant and known-unrelated
  queries before picking `0.15` — the original plan's `0.3` guess would have
  rejected genuine matches.
- **"What breaks first at scale?"** — The brute-force cosine scan (loads
  every chunk into memory per query) and the fact uploads are read into
  memory and processed inline on the request — both called out explicitly in
  the README's productionization section.

## 4. Reference: where things live, for a live demo

- Chunking: `src/lib/chunk.ts` + `src/lib/__tests__/chunk.test.ts`
- Retrieval/guardrail: `src/lib/retrieve.ts` + its test file
- Prompt assembly: `src/lib/prompt.ts`
- Streaming client: `src/lib/openrouter.ts` (the bug fix is worth pulling up)
- The two routes: `src/app/api/ingest/route.ts`, `src/app/api/chat/route.ts`
- UI: `src/app/page.tsx`
- Everything else: `readme.md`
