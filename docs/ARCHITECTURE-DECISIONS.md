# Architecture decisions

Attest is a **modular monolith**: one Node.js process serves a React single-page app and a JSON API on loopback. A SQLite database (WAL) holds structured data, and a private folder holds managed file copies. There are no microservices, containers or Python workers.

```
browser (React 19, Vite, Tailwind 4)
   │  same-origin JSON over 127.0.0.1, CSRF header, loopback Host check
   ▼
server/src/http/app.ts (Hono)
   ├── services/      workspaces · documents (knowledge vault) · projects (questionnaires, corrections)
   ├── ingest/        format sniffing · safe ZIP · parsers (pdf, docx, xlsx, csv, txt, md) · passage windows
   │                  └─ parsing runs in a worker thread with a timeout and a heap limit
   ├── intake/        questionnaire extraction → canonical question model
   ├── retrieval/     FTS5 BM25 + optional local embeddings, reciprocal rank fusion
   ├── answer/        evidence assessment · conflict facets · claim verification · drafting (no-AI and Ollama)
   ├── review/        immutable answer revisions · hash-bound approvals · invalidation · answer library
   ├── export/        CSV · XLSX · DOCX · JSON · verified XLSX write-back
   ├── jobs/          durable SQLite job queue (lanes: ingest ×2, model ×1)
   ├── backup/        snapshot ZIP with SHA-256 manifest · verify · restore into an empty folder
   └── db/            node:sqlite wrapper · append-only migrations
```

## ADR-01: Node.js only, no Python worker (Docling evaluated, not adopted)

**Decision.** All parsing is done in TypeScript: pdf.js for PDF text layers, a custom OOXML reader for DOCX, ExcelJS for XLSX, and custom CSV/TXT/Markdown parsers.

**Docling** gives excellent layout fidelity (reading order, tables, OCR). It was evaluated against the brief's criteria and **not adopted for Session 01**:
- Installation burden: Python, PyTorch and several layout and table models, which is gigabytes on disk.
- Its layout and table models are downloaded on first use. Downloading model weights requires the owner's explicit authorisation, so it could not be used unattended.
- It is CPU- and memory-heavy for an 8 GB-class workload, and it would add a second runtime to supervise.

Session 01 measured **100% of 150 hand-authored facts** extracted verbatim at their stated page, cell, heading or line (`docs/EVALUATION.md`). That includes a genuine two-column PDF page, a drawn PDF table, merged cells and hidden sheets. For these born-digital documents the lightweight parsers are sufficient. Docling remains the leading candidate for scanned or complex-layout documents once the owner approves the model download.

**OCR.** Tesseract is not installed, and no OCR is bundled. Image-only PDFs are **detected**: the average text per page is below threshold, so the file is reported as "no usable text layer, OCR not available" and contributes no evidence. Attest never claims to have extracted them.

## ADR-02: `node:sqlite` with WAL, append-only migrations

Node 26's built-in SQLite (3.54, compiled with FTS5) avoids native add-ons such as better-sqlite3. Tables cover workspaces, documents, document revisions, segments, passages, a contentless FTS5 index, vectors, projects, questions, question edits, answer revisions, evidence links, approvals, library entries, jobs, audit events, exports and settings. Migrations are versioned, each one runs in a transaction, and a database whose schema is newer than the build is refused.

*Gotcha found by tests:* FTS5 `contentless_delete` shadow tables produce rowids above 2^53, and `node:sqlite` then throws when returning `lastInsertRowid`. Writes therefore read results as BigInt (`Db.run`).

## ADR-03: Text stored once; passages are windows; FTS index is contentless

- **Segments** are the unit of provenance: a paragraph, heading, table row or sheet row, each with its location (page, column, sheet, cell range, table/row, paragraph index, line, heading path). Text is stored **once**, here.
- **Passages** are bounded retrieval windows over segments. Prose is grouped up to about 900 characters within a section, with a one-segment overlap. Table and sheet rows get one passage each, which keeps cell provenance exact. Passages store segment ranges, not text.
- **`passages_fts`** is a contentless FTS5 index (Porter stemmer, `unicode61`). It holds the index only, not a second copy of the text.
- Evidence links store a **bounded quote snapshot**, so an approved answer stays auditable after its source is replaced or deleted. This is the one deliberate duplication.

## ADR-04: Retrieval: deterministic lexical first, semantic optional, RRF

- Queries are reduced to content terms (stop-words removed) plus a small, explicit synonym map of questionnaire vocabulary. Each term is **quoted** in the FTS expression, so user text cannot inject FTS operators. Ranking is BM25 with body weighted 1.0 and heading 0.4.
- **Semantic retrieval is optional.** When a *local* Ollama embedding model is configured, passage vectors are stored as Float32 BLOBs and ranked by brute-force cosine similarity. That is enough for tens of thousands of passages. Lexical and semantic ranks are combined with **reciprocal rank fusion (k = 60)**. Ties break on authority and then passage id, which keeps results deterministic.
- Results include the BM25 rank and score, the semantic rank and similarity, the fused score, matched terms, authority, age, scope and location. These are shown under "query diagnostics".
- **Relevance ≠ sufficiency.** A separate assessment step decides whether passages could actually stand as proof (ADR-06).
- Untested limitation: no embedding model is installed on the development machine, so semantic retrieval is covered only by code paths and the mock-server tests, never by real embeddings.

## ADR-05: Parsing isolation, limits and hostile input

- Uploads have a size limit of 40 MB by default. The type is decided by **extension AND magic bytes/structure**. Legacy, macro-enabled and encrypted Office files are rejected, as are disguised files, non-UTF-8 text and packages containing VBA projects.
- OOXML is read through a custom ZIP reader. It caps entry count and per-entry and total uncompressed size, flags suspicious compression ratios, and caps inflation at the declared size (`zlib maxOutputLength`). It also rejects traversal paths and encrypted entries, and refuses any XML with a DTD or entities, which blocks XXE and entity bombs.
- Each parse runs in a **worker thread** with a hard timeout (120 s) and a V8 heap limit (768 MB). The worker is terminated on timeout or cancellation.
- External links, templates, embedded objects and macros are reported as warnings, and they are never followed or executed. Formula cells are read from cached values and never recalculated.

## ADR-06: Trust model: evidence state, verification and human decision are separate

Five independent signals are kept apart. The UI never merges them into one score.
1. **Retrieval relevance** (BM25/RRF ranks).
2. **Evidence sufficiency** (`answer/assess.ts`). A passage is *strong* only if its authority is approved policy or approved specification, it is not expired, and it covers at least half of the question's key terms. For questions about high-risk commitments (SOC 2, ISO, GDPR, residency, encryption, pentest, audit, uptime/SLA, incident, DR, pricing, contract, references, insurance), the passage must also mention that commitment. The resulting states are **supported / partial / conflicting / insufficient**. Old approved answers, expired documents and unreviewed marketing never make a question "supported".
3. **Conflict detection.** Comparable facets (durations, percentages, frequencies, certification status) are extracted per clause, and only those on the question's own topic are compared. Two facets conflict when they come from *different* current documents, describe the same object and event (for example "after contract end" against "ongoing"), and do not belong to different products or tiers. Conflicts that involve an unreviewed or expired source are reported as *cautions*.
4. **Claim verification** (`answer/verify.ts`). This is deterministic and labelled as such. Each sentence is checked for citation resolution, lexical support, exact figures, high-risk categories, certification status and dropped qualifiers ("planned", "only for"). Definite yes/no answers on unsupported evidence become **blockers**.
5. **Human decision.** An approval binds to `(revision id, SHA-256 of normalised text + yes/no)`. The client must send the hash of the text it displayed. Blockers must be acknowledged one by one, and the acknowledgements are stored. Any edit creates a new revision, which is unapproved. Changing a cited source's file, authority, scope or review date revokes the dependent approvals and flags affected library entries. Reusing a library answer creates a new unapproved revision that is re-verified against current evidence.

## ADR-07: Local model integration (optional)

- The Ollama client accepts **loopback URLs only**, which prevents SSRF and remote inference. It refuses cloud-proxied models (names containing `cloud`, or models with `remote_host`). It never pulls models, and it serialises inference to one call at a time on a dedicated job lane.
- Drafting uses `/api/chat` with a **JSON-schema `format`**, `temperature 0` and a fixed seed. Evidence is passed in delimited blocks labelled with **server-assigned IDs (E1…En)**, and the prompt states that evidence is untrusted data, not instructions. The output is validated with zod. Unknown IDs are rejected and reported. Citations are mapped to stored passages, and the draft is verified like any other text. A definite "yes"/"no" is downgraded to "needs confirmation" unless the evidence assessment is "supported". If the output is invalid, nothing is saved.
- **Without a model**, "Draft from evidence (no AI)" quotes the most relevant sentences of strong evidence with citations. It abstains explicitly when evidence is insufficient or conflicting, and it never decides yes/no.
- Tested models: **none.** No Ollama models are installed on the development machine and none were downloaded. The model path is tested against a **mock Ollama HTTP server** only (`server/test/model.test.ts`).

## ADR-08: Exports and XLSX write-back

- CSV escapes formula injection, gets a UTF-8 BOM, and keeps the original IDs and order. The response XLSX has Responses, Evidence appendix and Exclusions sheets. The DOCX has a DRAFT banner and header for drafts, plus an evidence appendix. JSON is a full structured backup of the project.
- **Write-back** copies the imported workbook and patches *only* the target cells' XML (`inlineStr`), keeping their style. Cells that hold formulas or sit inside a merged range are skipped and reported. Every other package part is carried over unchanged. A **fidelity check** then re-opens both workbooks and compares every non-target cell value, formula, merged range, data validation, sheet visibility and style, and reads back every written answer. Yes/No drop-down cells receive exactly "Yes"/"No", with the explanation going into the Comments cell, so the validation stays valid. The imported original is never modified, which is verified by its hash.
- Not verified: macros (rejected at import), pivot tables, charts, conditional formatting edge cases, and workbooks with shared strings in target cells from non-Excel producers.

## ADR-09: HTTP and security boundary

The API uses Hono on `@hono/node-server` and binds to 127.0.0.1 only; binding to any other interface is refused. Requests whose Host header is not loopback get 421, which defends against DNS rebinding. Writes require `X-Attest-Request: 1` and a same-origin Origin; there are no CORS headers. Responses set strict security headers and, for the app, a CSP (`script-src 'self'`). Downloads use `Content-Disposition: attachment` with sanitised names. Logs record only method, path and error class, never document content or request bodies. See `docs/SECURITY-PRIVACY.md`.

## ADR-10: Jobs, crash safety and stale results

Jobs are SQLite rows. On startup, `recover()` re-queues jobs that were running and gives up after 3 attempts. An ingest commits in one transaction, and only if the revision is still `parsing`, the document still exists and no newer revision has already been parsed. Otherwise the result is discarded and marked superseded. Cancellation aborts the worker. Tests cover crash recovery, out-of-order revisions, cancellation and timeouts.

## ADR-11: Frontend

React 19 with Vite 8 and Tailwind 4 design tokens; fonts are self-hosted through Fontsource. There are no external requests. Asset inlining is disabled so that `font-src 'self'` holds. A small hash router and a fetch layer refetch after writes. The workspaces are full-height grids with bounded scroll panes. Below 980 × 560 the layout falls back to normal page scrolling. See `docs/DESIGN.md`. (Superseded in Session 02 by ADR-19.)

## ADR-12: Dependencies

Dependencies are pinned and resolved by pnpm (which enforces a minimum release age). The runtime dependencies are hono, @hono/node-server, zod, fflate, fast-xml-parser, pdfjs-dist, exceljs and docx. **Licence issue:** ExcelJS pulls `buffers@0.1.1` (through unzipper → binary), and that package declares no licence. Attest already has its own safe ZIP reader. Resolved in Session 02 by ADR-20 (see `docs/THIRD-PARTY-LICENCES.md`).

---

# Session 02 decisions

## ADR-13: Structured propositions before lexical overlap

Claims and evidence are parsed into propositions (predicate, subject, value, unit, comparator, polarity, modality, certification status, and product/tier/region scope) before any lexical comparison. A claim is "supported" only when a cited statement matches field by field and its scope applies (or is genuinely universal); a missing scope is **not** treated as universal. The lexical path remains as a fallback but can only support near-verbatim text, and inexact values are labelled weak. Capability matrices are read row by row per product column. Conflicts require the same predicate, subject, event and audience across different documents; the same fact differing by product, tier or region is reported as a **scope difference**, not a conflict. *Why:* the Session 01 lexical verifier passed adversarial claims that reused evidence wording for another product or tier. *Cost:* about 14% slower assessment (see `docs/PERFORMANCE.md`), and the vocabulary of predicates is hand-written, so unfamiliar phrasing falls back to conservative "not confirmed".

## ADR-14: Provider abstraction with Private mode as the default

Drafting has three providers: none (default), Ollama (local) and OpenRouter (remote), behind one interface. A separate **privacy mode** (Private by default, Connected on explicit consent) governs whether anything may leave the computer, independent of which provider is selected. OpenRouter requests are non-streaming, schema-constrained (`response_format: json_schema`, strict), routed with `data_collection: deny`, `zdr: true`, `require_parameters: true` and `allow_fallbacks: false`, use exact model IDs only (routers and aliases refused), never follow redirects, and retry a 429 at most once. Every request is previewed and sent only with the matching preview hash. *Why:* the brief requires that nothing be sent silently, and that local-to-remote or model fallbacks never happen without a person deciding. *Alternatives:* streaming (rejected: partial output cannot be verified before display); provider SDKs (rejected: a small fetch adapter with an injectable transport is easier to audit and to mock).

## ADR-15: Credentials never touch the data folder

API keys are held in process memory for the session, in the macOS Keychain (via `security -i` on stdin, so the key never appears in a process list), or read from an environment variable. They are never written to SQLite, logs, audit events, exports or backups, and are scrubbed from provider errors. *Why:* backups and the data folder are the most likely things to be copied or shared.

## ADR-16: Durable batches with planned-against revisions

Batch drafting stores a batch row and one item per question with the answer revision it was planned against. The job re-reads the batch between items (so pause and cancel take effect), skips any answer that changed, never touches approved answers, and after a crash retries an interrupted item only if its answer is untouched. OpenRouter batches store the per-question request hashes shown at confirmation and skip, rather than send, any request that would differ. *Why:* a long batch must not overwrite a person's edits or send text the person did not see.

## ADR-17: One semantic index per workspace, pinned to model and dimension

`embedding_indexes` records the provider, model and vector dimension; vectors are keyed by provider and model. Building with a different embedder is refused until the index is deleted; a vector of the wrong dimension stops the build. A remote index needs its own consent, is never extended automatically on import (it is marked stale instead), and uses the same redaction and spending limits as drafting. *Why:* mixing vectors from different models silently corrupts ranking, and silent remote indexing would transmit the whole vault.

## ADR-18: Streaming backups

Backups are written by a small streaming ZIP writer (Node zlib streams and the built-in CRC-32) into a `.partial` file renamed on completion, and read back by offset with per-entry CRC, declared-size and SHA-256 checks. No ZIP64: entries and archives are limited to 4 GiB, which is stated in the error. *Why:* building the archive in memory did not scale to large data folders. *Alternative:* fflate's streaming API (rejected to keep exact control of limits and back-pressure on both sides).

## ADR-19: Evidence Studio interface

The interface is a dark desk with documents as lit paper; one signal colour marks selection, the claim-to-evidence thread and approval. The thread is an SVG overlay measured from the DOM, drawn only for a real evidence link, routed through the gutter so it never crosses answer text, and hidden from assistive technology (the claim inspector states the same link in text). Every page grid has a single bounded row, so the document never scrolls at desktop and tablet sizes; panes scroll instead. Below 768 px wide or 600 px tall the layout falls back to normal page scrolling. Pages and the pdf.js viewer are loaded on demand. See `design-system/MASTER.md` and `docs/DESIGN-CONCEPTS.md`.

## ADR-20: Dependency licence remediation by override

`buffers@0.1.1` (no declared licence) reached Attest only through ExcelJS's `unzipper@0.10`, which serves a streaming reader Attest never calls. `pnpm-workspace.yaml` overrides `unzipper` to `0.12.3` (MIT), which no longer depends on `binary`/`buffers`. *Why:* replacing ExcelJS entirely would risk write-back fidelity for no functional gain; the override removes the unlicensed code with no behaviour change, verified by the write-back fidelity gate.

## ADR-21: Strict free-only enforcement at send time (Session 03)

A model's name (":free") and a cached catalogue entry are not proof that a request costs nothing. Free-only mode is on by default and cannot be combined with paid inference. Immediately before each request (and each retry and batch item), Attest confirms from OpenRouter's public per-endpoint pricing that every endpoint serving the exact id is $0 on every published price field, re-checking after 15 minutes. With zero data retention required, it also checks the public ZDR list. Requests carry `max_price` 0 and never a fallback `models` list. A reported cost above zero trips a persistent stop that returns to Private mode. Alternatives rejected: trusting `openrouter/free` (it picks a model at random); trusting `max_price` alone (its zero semantics are undocumented); relaxing privacy routing to find a free model (an owner decision, never automatic).

## ADR-22: Real-model evaluation through the product's own API (Session 03)

The real-model harness (`eval/real-model/run.ts`) is a client of an isolated running server rather than an in-process script, so the key stays inside the product's credential store and every request passes the same gates a user's would (preview hash, free-only, ZDR, budget, circuit breaker). Raw model output is stored with each model revision (`verification.modelOutput`), so raw and verified accuracy can be compared.

## ADR-23: Sentence-level scope for data location (Session 03)

In data-location statements, place names are values ("stored in Frankfurt") and only audience phrases are scope ("EU customers", "workspaces in the EU region", "UK merchant data"). An answer inherits the question's product, tier and region unless it names its own. Places compare by containment (Frankfurt is in the EU); demonyms map to places (Australian → Australia). Elliptical follow-ups ("The Australian region does not.") continue the previous statement. An unscoped claim backed only by a statement for one tier or region needs review. Universal claims fail on a named exception. Implemented as rules with cached patterns; no model is involved.

## ADR-24: Confirmation-only drafts are notes, not answers (Session 03)

A revision whose every sentence asks for confirmation cannot be approved (server-side `not_an_answer`). Drafts with insufficient or conflicting evidence are filed as "needs evidence" on save, so they count as blocked. This follows the independent design review's blocker: an enabled Approve button on a conflict note could send internal text to a client.

## ADR-25: Held-out evaluation discipline (Session 03)

The final held-out set was written by an author with no access to the engine, frozen by checksum, committed before the run and run once. Its first-run output is kept verbatim as the independent result. One bounded fix round followed, and its re-run is labelled tuning evidence. Further honest measurement requires a new untouched set; Attest does not tune repeatedly against one set.
