# Session 02: checkpoint register

Each significant checkpoint lists its SHA, its scope, how it was verified, and what to know before rolling back. Git checkpoints do not replace application-data backups; owner-data backups are listed separately.

## Owner data protection

| When | Action | Result |
| --- | --- | --- |
| 2026-12-10, before any change | Backup of `~/Library/Application Support/Attest` made through the running app (`POST /api/backups`), then verified | `attest-2026-12-09T19-25-08-138Z.attest-backup.zip` (UTC timestamp), 2 files, SHA-256 checks and `PRAGMA integrity_check` OK. Owner store holds 1 workspace and 1 document at schema 1. It is kept in the private folder `backups/` and is never committed. |

| 2026-12-10, before restart on the new schema | Fresh backup through the running Session 01 app, then verified | `attest-2026-12-09T21-25-32-228Z.attest-backup.zip`: 2 files, checksums and integrity OK, schema 1 |
| 2026-12-10 | Migration 1 → 3 validated on **isolated restored copies** of both owner backups (copies deleted afterwards) | Schema 1 → 3; row counts unchanged (1 workspace, 1 document, 17 passages); `integrity_check` ok; no foreign-key violations; the new streaming reader reads backups made by the Session 01 build |

Owner documents are never opened, used for screenshots, used for evaluation, or sent anywhere. Every design screenshot and test uses isolated data folders containing fictional data.

## Baseline: Session 01 release (`255eb7f`)

| Measure | Baseline |
| --- | --- |
| Unit and integration tests | 33/33 |
| Browser tests | 9/9 Chromium, 9/9 WebKit (Firefox does not launch on this machine) |
| Evaluation, corpus (tuning) | Extraction P/R 100%; evidence-state 70–90%; integrity gates pass |
| Evaluation, Session 01 holdout | Evidence state 60% (9/15); conflict 0/1; type 73.3%. **This set has now been inspected, so it is relabelled as tuning evidence.** |
| Retrieval over 18,152 passages | p50 3.3 ms, p95 9.3 ms |
| Studio question open (API) | p50 ≈ 5 ms |
| 500-answer write-back | 91 ms |
| Benchmark peak RSS | ≈ 0.5 GB |
| JS / CSS bundle | 324 KB / 33 KB (95 KB gzip JS) |
| Server start to `/api/health` | ≈ 0.3 s |

**Interaction counts (Session 01 UI)**

| Task | Interactions |
| --- | --- |
| Approve an evidence draft | 4 + 1 per blocker: Studio, Draft, Approve, tick blockers, confirm |
| Jump from a claim to its source | 1: citation number |
| Export the approved workbook | 2: Delivery, export button |
| Import one knowledge file | 4: Import, choose file, authority, Import |

## Checkpoints

| SHA | Milestone | Description | Verification | Rollback notes |
| --- | --- | --- | --- | --- |
| `255eb7f` | Session 01 | Pre-redesign baseline (Session 01 release) | `pnpm verify --full` | Stable reference |
| `51cdac5` | M9 | Baseline measurements, owner backup record and this register | Docs only | None needed |
| `3356caa`…`0d0c599` | M14 (engine) | Structured propositions with product, tier and region scope; migration 2; structured claim verification; evidence qualification and scope-aware contradictions; adversarial-claim reporting | Unit tests, corpus evaluation gates | Migration 2 rebuilds `questions`: restoring an older build needs a pre-migration backup. Owner store verified on an isolated restored copy before any change. |
| `046af55` | M16 | Independent evaluation set frozen (`FROZEN.sha256`) before the first run | Checksums committed before running | Do not edit fixtures; the first-run result is recorded in `docs/EVALUATION.md` |
| `1c5271c`…`50dc5da` | M14/M16 | Answer types (attachment, yes/no with explanation, conditional, ambiguous); verification and evidence fixes from the first independent run; harness schema support | `pnpm verify` | Fixes after the first run make the independent set tuning evidence; reported as such |
| `5c3659a` | M15 | Migration 3: consents, provider usage, batches, batch items, embedding indexes | Migration tests; isolated owner-copy check scheduled before restart | Additive only (new tables) |
| `103eb9b`…`25d0630` | M15 | OpenRouter adapter, credentials (session, Keychain, environment), Private/Connected modes, outbound preview, redaction, spend guards, API research notes | 13 mock-transport tests, external fetch blocked; `pnpm verify` | **Stable checkpoint (pushed).** Provider defaults to none; reverting removes the routes only |
| `91c1db8`, `37f6ad9` | M10 | Design concepts, selected direction, design system; API support for filters, comparison, activity, claim links, tiers | Typecheck, unit tests | Docs and additive API |
| `faed5d9` | M10 | Evidence Studio tokens, primitives and full-viewport shell; Workspaces dossiers | Typecheck, build, screenshots (fictional data) | Pages not yet rebuilt still rendered through legacy token aliases |
| `7d29c72` | M11 | Knowledge Vault shelf, reader with page boundaries and find, original PDF via bundled pdf.js, contextual search inspector | Screenshots; `.mjs` served as JavaScript for the pdf.js worker | Reverting restores the Session 01 vault |
| `023138f`, `3f02dab` | M12 | Claim-to-evidence thread; Response Studio with claim inspector, verdict ladder, claim-link confirmation, approval disclosure and AI preview dialog | Screenshots, then e2e | Independent of data; revert both together |
| `053c313` | M12 | Intake with live job progress, section map, correction filters and per-question scope | Screenshots at 1440 and 1280×720 | UI only |
| `5a9af5c` | M12 | Fix: tier and region scope stored on questionnaire creation | Workflow integration test | Data fix; safe to keep |
| `8413d55` | M13 | Delivery package preview from the exporters' own text function | Workflow integration test asserts preview equals export inclusion | Additive response field |
| `dba640c` | M13 | Settings: AI and privacy (consent, key, model, limits, ledger), local model, workspace tiers and regions, backups | Screenshots; mocked e2e | UI only |
| `2900448`, `11f6286` | M13 | Responsive header and narrow-screen fixes; dialog labels only while open | Viewport audit at all nine sizes | UI only |
| `a526b80` | M13 | Browser tests rewritten for the new UI; mocked OpenRouter e2e server | 12/12 Chromium, 12/12 WebKit locally | Test-only |
| `989424f`, `8df7fad` | M13 | Bounded grid rows on every page (WebKit 1280×720 regression found by the first full gate); register update | **`pnpm verify --full` passed; pushed.** | **Stable checkpoint: Evidence Studio UI.** Revert to here to drop all later work |
| `a5d62fa`, `43bb2e9` | M18 | Durable batch drafting (backend, then Studio controls) | Unit tests incl. pause/resume/cancel/restart and a mock OpenRouter batch | Uses migration-3 tables already present; reverting leaves empty tables |
| `f8fe994` | M18 | Streaming backup, verify and restore; hostile-archive tests | 13 backup tests; `unzip -t` interop; 384 MB at +70 MB RSS | Archive format unchanged (ZIP + manifest); older backups verify and restore |
| `2194924` | M19 | `unzipper` override removes `buffers@0.1.1`; notices regenerated | Full tests, eval write-back fidelity gate | Revert restores the old dependency tree; no data impact |
| `8aa0f6a` | M18 | Files with no extractable text are failed imports, never indexed | Job tests | Existing "parsed but empty" revisions are not rewritten |
| `ddf2a4d` | M17 | Semantic index guard; optional remote embeddings with separate consent | Mock tests (found and fixed missing redaction in the embedding path) | `embedding_indexes` rows only appear when someone builds an index |
| `03b91ed` | M20 | Session 02 security regression suite | 96 unit/integration tests | Test-only |
| `568dac1` | M21 | Fixes from the independent design review (round 1) | 24/24 browser tests in Chromium and WebKit, new header-overlap check | UI only |
| `65eea41` | M21 | Fixes from review round 2: thread anchoring, verdict-ladder check, glyph meanings | 96 unit/integration tests; 24/24 browser tests in Chromium and WebKit | UI only |
| next commit | M21 | Session 02 documentation: evaluation, performance, security, architecture, scope, README, owner acceptance, real-model checklist, design audit, this register | `pnpm verify --full` before push | Docs only |

## Stable checkpoints

| SHA | Why it is stable |
| --- | --- |
| `255eb7f` | Session 01 release |
| `25d0630` | Engine, independent evaluation and OpenRouter readiness; verified and pushed |
| `8df7fad` | Evidence Studio interface; `pnpm verify --full` passed; pushed |
| The final Session 02 documentation commit (see `git log`) | Everything above plus batches, streaming backups, licence fix, embeddings, security suite and review fixes; `pnpm verify --full` passed; pushed |

## Rollback

Rollback is non-destructive: create a branch at a stable SHA (`git switch -c rollback <sha>`) or revert specific commits with `git revert`. Never reset or force-push `main`. Rolling back code does **not** roll back data: a database that has run migration 3 keeps its extra (empty, additive) tables, which older builds ignore; to return data to an earlier state, restore a verified backup into an empty folder (`node server/src/cli/backup.ts restore <file> <empty-folder>`).

## Session 02 verification notes

- Firefox: one bounded attempt; `browserType.launch` fails on this machine, as in Session 01. Chromium and WebKit run the full suite.
- No model was downloaded, no real OpenRouter request was made, no API key was used and nothing was spent. All provider tests use a local mock transport with external fetch blocked.
