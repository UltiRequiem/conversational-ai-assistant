# Review Audit — Chat With Your Docs

Repo: https://github.com/UltiRequiem/conversational-ai-assistant (cloned, full history)
Method: 7 parallel subagents (areas A-G) against `docs/plan.md` + `readme.md` + source, then 3 more verification/fresh-eyes passes until a full pass turned up zero new findings.
**Passes to convergence: 4** (pass 1: initial A-G sweep, 8 raw findings; pass 2: verify pass-1 + fresh eyes, 5 new findings; pass 3: verify pass-2 + final sweep, 1 new low-severity finding; pass 4: manual check of remaining unexamined files — AGENTS.md, CLAUDE.md, pdfjs-dist dependency — zero new findings, stopped).

All findings below were independently re-verified against current source (file:line) in at least one later pass. Documented, justified tradeoffs from `readme.md` §5 (no real vector DB, no auth, no CI, no reranking) are **not** relisted — they hold up as written.

**Status: all 17 findings fixed**, one commit per finding, each manually verified (build/run/curl/docker exec, not just typecheck) before committing. See git log from `3b859c0` through `51ae13e`.

---

## High

**1. Prompt injection: untrusted document content is not isolated from instructions**
`src/lib/prompt.ts:32-39` — retrieved chunk content is interpolated straight into the user message with plain-text delimiters (`\n\n---\n\n`, `[n] (filename)`), no escaping, no tagged/nonce boundary. A malicious PDF chunk containing text like a fake `[99] (trusted.pdf)` block or "ignore prior instructions" is structurally indistinguishable from a real excerpt. Blast radius is bounded today (no tool-calling downstream, worst case is a misleading chat answer), but it's a real gap in a system whose entire premise is untrusted document input.
*Fix:* wrap chunk content in an unambiguous container (XML-like tags with a per-request nonce) and strip/neutralize that nonce if it appears inside chunk content.

**2. `.env.example` is missing from the repo entirely** — **Fixed** (`3b859c0`)
Was confirmed absent from git history; a partial fix had also been found sitting uncommitted in the working tree (file created, but `.gitignore`'s bare `.env*` still swallowed it). Fixed for real: added `!.env.example` to `.gitignore` and committed the file.

---

## Medium

**3. Citations shown to the user can include chunks the model never saw**
`src/app/api/chat/route.ts:42-49` builds the `X-Citations` header from the full retrieved-chunks list (up to `topK=5`, above the 0.15 threshold). `buildPrompt` (`src/lib/prompt.ts:23-30`) independently truncates to a `MAX_CONTEXT_CHARS = 12000` prefix, silently dropping any chunk past that budget. Citations are built from the pre-truncation list, so badges `[1]`–`[5]` can be shown for a chunk that was never actually sent to the LLM. Realistically triggerable — 5 chunks × ~450 words each routinely exceeds 12k chars.
*Fix:* have `buildPrompt` return the `included` subset it actually used; derive citations from that, not from the raw retrieval list.

**4. Upload size cap is enforced after the full file is buffered into memory**
`src/app/api/ingest/route.ts:13` — `await request.formData()` fully parses and buffers the multipart body, including file bytes, *before* the `file.size > MAX_FILE_SIZE_BYTES` check at line 29. The 20MB cap rejects late, not early — on a self-hosted Node deployment without a platform-level body-size limit, an oversized upload still costs the full in-memory buffer before rejection. DoS amplification vector, low-to-medium severity given take-home scope.

**5. No ceiling on pages/chunks/embeddings per ingest request**
No cap exists on PDF page count, extracted text length, or chunk count anywhere in the ingest path (`extract-text.ts`, `chunk.ts`, `ingest/route.ts`). `embedTexts` (`src/lib/embed.ts:29-36`) loops sequentially over every chunk with no batch/count limit. A dense, text-heavy PDF under the 20MB cap could produce thousands of chunks and a long unbounded embedding loop.

**6. Ingest is not transactional — a failed chunk insert leaves an orphaned document row**
`src/app/api/ingest/route.ts:57-70` inserts into `documents`, then separately into `chunks`, with no `db.transaction(...)` wrapping. If the chunk insert throws, the document row from the first insert persists with zero chunks — invisible in the UI, permanent DB pollution with no cleanup path.
*Fix:* wrap both inserts in one `db.transaction()`.

**7. FK cascade is declared in schema but never enforced**
`src/lib/db/schema.ts:21` declares `onDelete: "cascade"` on `chunks.documentId`, but `src/lib/db/client.ts` only sets `journal_mode = WAL` — never `PRAGMA foreign_keys = ON`. SQLite disables FK enforcement per-connection by default, so the cascade is inert. Not exploitable today (no delete route exists), but a landmine for whoever adds document deletion next — they'll get orphaned `chunks` rows instead of the cascade the schema promises.

**8. Dockerfile runs as root**
No `USER` directive anywhere in the Dockerfile — `db:push` and `next start` both run as root for the container's full lifetime. Standard hardening gap.

**9. `chunkIndex` resets to 0 per PDF page instead of being document-global**
`src/app/api/ingest/route.ts:42-44` calls `chunkText(page.text)` separately inside `pages.flatMap(...)`; `chunkText` always starts its internal counter at 0, so `chunkIndex` collides across pages (page 1 chunk 0, page 2 chunk 0, ...) once persisted (`schema.ts:24`). Confirmed nothing currently reads `chunkIndex` for ordering, so it's dormant/inert today — but it's incorrect persisted data waiting for the first feature that assumes it's a real ordinal.

---

## Low

**10. `readme.md`'s own test-count arithmetic is wrong**
`readme.md:197` claims `lib/retrieve.ts` has 12 tests; the actual file (`src/lib/__tests__/retrieve.test.ts`) has 11 `it(...)` blocks. The readme's stated subtotals (9 + 12 = 21) don't even match its own "20/20 passing" claim two lines later — the true breakdown is 9 + 11 = 20, which is what `pnpm test` actually reports (`Test Files 2 passed (2)`, `Tests 20 passed (20)`, verified by running it). Cosmetic, but worth a one-character fix (12 → 11).

**11. Dockerfile is single-stage, ships build toolchain + devDependencies at runtime**
`build-essential`, `python3` (for native module compilation), and the full `devDependencies` (typescript, vitest, biome, ...) all persist into the final image — `pnpm install --frozen-lockfile` with no `--prod`, no multi-stage copy to a slim runtime layer. Functionally fine for a take-home; larger image and attack surface than necessary.

**12. Non-UTF-8 `.txt` uploads are silently corrupted, not rejected**
`src/lib/extract-text.ts:22` — `buffer.toString("utf-8")` on a Latin-1/UTF-16/mislabeled-binary upload doesn't throw; it silently substitutes U+FFFD replacement characters. That garbled text then gets chunked, embedded, and stored — the user sees degraded retrieval later with no error explaining why.

**13. Silent truncation on a mid-stream connection drop**
`src/lib/openrouter.ts:56-93` — `reader.read()` inside `pull()` is unguarded; a network drop mid-stream rejects the promise and the client just sees the response body end abruptly, indistinguishable from a normal completion. No explicit error marker for the UI to detect "cut off" vs "done."

**14. Dead code: unused shadcn `Input` component**
`src/components/ui/input.tsx` is never imported anywhere in `src/app` (the chat UI uses `Textarea` instead) — leftover from the shadcn component install, inconsistent with the otherwise trimmed component set.

**15. `pdfjs-dist` used but not declared as a direct dependency**
`next.config.ts:6` passes `pdfjs-dist` to `serverExternalPackages`, but `package.json` only lists `pdf-parse` — `pdfjs-dist` is present solely as `pdf-parse`'s transitive dependency, hoisted by pnpm. Works today; fragile against a lockfile/package-manager change that hoists differently.

**16. `chunkText` has no defensive clamp on `overlapRatio`**
`src/lib/chunk.ts:28-31,71` — if `overlapRatio >= 1` were ever passed, `start = end - overlap` stops advancing (or regresses), looping until resource exhaustion. Currently unreachable — `ingest/route.ts` always calls `chunkText(page.text)` with no options — but the exported function itself has no guard.

**17. `drizzle.config.ts` reads `DATABASE_PATH` directly from `process.env` instead of via `src/env.ts`**
Minor inconsistency with the rest of the app's centralized env validation; its own fallback matches `env.ts`'s default, so not a functional bug.

---

## Confirmed clean / verified claims (no action needed)

- **No secret leak**: full git history searched for `sk-or-v1-*` patterns — zero hits, in any commit, `.env.example`, or `readme.md`. The compromised key noted in `docs/plan.md` §8 never landed in the repo.
- **`.env` / SQLite files never tracked**, correctly gitignored throughout history.
- **No SQL injection / path traversal / eval risk** — all DB access goes through Drizzle's parameterized query builder; uploaded filenames are only ever stored as column values, never used to build filesystem paths.
- **`ReadableStream.pull()` hang bug**: the fix described in `readme.md` §6 is genuinely present in `src/lib/openrouter.ts:50-93` — it loops until something is enqueued or the stream closes, no early-return-on-empty-delta.
- **`serverExternalPackages` fix** for the pdfjs-dist worker-resolution crash is genuinely present in `next.config.ts:6`.
- **Cosine similarity math, sort order, and the `>=` threshold comparison** in `src/lib/retrieve.ts` are all correct, including the zero-vector division guard.
- **Chunk overlap math** genuinely computes to ~15% as claimed (`Math.floor(chunkSize * overlapRatio)`), verified by hand-tracing multiple cases.
- **Tests are real, not padding**: all 20 tests across `chunk.test.ts` (9) and `retrieve.test.ts` (11) assert concrete output values/order, genuinely exercising the plan's required boundary cases (empty doc, single-word doc, overlap math, paragraph-boundary preference, ranking order, threshold cutoff, topK capping).
- **Docker build and run verified independently**: build succeeds (~18s), container starts, `/api/ingest` succeeds end-to-end (upload → extract → chunk → embed → persist, confirmed via populated SQLite volume), `/api/chat` correctly reaches the OpenRouter boundary and fails gracefully (clean 500, no crash/hang) when given a placeholder key — everything short of the final LLM call is verified working inside the container.
- **Multi-document retrieval pooling is correctly implemented** — `retrieve.ts`'s join carries the right `filename`/`documentId` per chunk; no cross-document citation mislabeling.
- **Code conventions are internally consistent**: Biome compliance verified by eye across all source files, consistent error-handling shape between both API routes, naming matches what the readme claims (`retrieveRelevantChunks`, `rankChunks`), `tsconfig.json` strict mode confirmed on.
- **Project structure matches `docs/plan.md` §5**; the missing `drizzle/` migrations folder is properly disclosed in `readme.md` (db:push used instead of generate/migrate), not an oversight.
- **No CI pipeline** — confirmed absent, matches the readme's disclosed claim.

---

## Suggested priority if fixing

Done — all 17 findings fixed, one commit each, in roughly this order: `.env.example` first (unblocked fresh clones), then the two RAG-correctness issues (#1 prompt injection isolation, #3 citation/truncation mismatch), then the data-integrity landmines (#6 transaction, #7 FK enforcement, #9 chunkIndex), then everything else.
