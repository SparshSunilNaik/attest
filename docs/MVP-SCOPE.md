# MVP scope

## Session 04: interaction refinement, "Project Effortless" (0.3.0-rc.2)

**Release status unchanged: internal beta / assisted manual workflow.** No new intelligence scope, no change to evidence thresholds or evaluation expectations, no schema change.

| Milestone | Status | Notes |
| --- | --- | --- |
| M34 UX baseline and friction audit | Done | `docs/UX-BASELINE.md`, `docs/UX-FRICTION-AUDIT.md` (22 findings, 2 P0) |
| M35 Workflow and import | Done | Task-named areas; one import list with per-file types, questionnaire detection, drag and drop; start from files; Resume |
| M36 Answers | Done | Review-by-exception queue, find, next unresolved, approve-and-next for clean answers only, kept drafts, conflict and source review in place, plain check explanations, Waiting on |
| M37 Export and settings | Done | Recommended one-click export; grouped exclusions; advanced AI options collapsed |
| M38 Measured outcome | Partly met | Dialogs −45% (target −40%); interactions −22% on the 20 journeys (target −30%, **not met**), −49% in the reviewer session. `docs/UX-RESULTS.md` |
| M39 Release candidate | Done | `release-artifacts/rc/attest-0.3.0-rc.2/`; rc.1 preserved |

## Session 03: real intelligence, refinement and release candidate (0.3.0-rc.1)

**Release status: internal beta / assisted manual workflow.** The manual and evidence-quoted workflow is reliable and verified; the intelligence targets were not met on an independent set, and real-model drafting has had only a small, bounded trial.

| Milestone | Status | Notes |
| --- | --- | --- |
| M22 Baseline, backups, free-only | Done | Baseline verified (`1906f24`), owner backup verified, strict free-only enforcement with a charge circuit breaker |
| M23 Real OpenRouter connection | Done (key supplied late) | Current docs reviewed; 3 free structured-output models, 1 with a ZDR endpoint; 39 real requests to `meta/muse-ember-1.1:free` on fictional data, $0 reported; three integration defects found and fixed |
| M24 Retrieval, sufficiency, region scope | Done | Acronym and wording synonyms; per-part coverage with actionable requests; sentence-level region, tier and product scope (both Session 02 misses fixed) |
| M25 Claims, contradictions, injection | Done | Disagreements in search results; contradicting-source, universal-claim, population, "only" and optional-modality rules; prompt-injection flags and tests |
| M26 Real-model evaluation and selection | Done, bounded | Stage A, Stage B (9/9 verified states) and Stage D (12 held-out answers: 0 unsafe, but 2/12 verified-state matches because the verifier is cautious); `meta/muse-ember-1.1:free` is the configurable candidate; manual drafting remains the recommendation |
| M27 Fresh independent evaluation | Done | Independent author, frozen before running, first run reported (70.5% evidence state, 7 safety-critical claim false positives); one bounded fix round reported separately as tuning evidence |
| M28 Connected-mode UX and frontend | Done | Connection steps, free-only verification, connection test, key report, stop banner; preparation views and topic coverage; Studio parts and requests |
| M29 Batch, mobile, accessibility, performance | Done | Batch pacing and per-item re-verification; phone Intake cards; axe-clean populated screens; performance back under the baseline |
| M30 Security, export, dependencies | Done | Security regression suite extended; export fidelity unchanged; `fflate` and `unzipper` patched; licence audit clean |
| M31 Product film | Done | 1920×1080 H.264, captions, transcript, poster, teaser, made from real application footage of the fictional sample, all drafts without AI |
| M32 Showcase and sales kit | Done | Static interactive showcase (no network); `docs/sales/SALES-KIT.md` |
| M33 Release candidate | Done | `release-artifacts/rc/attest-0.3.0-rc.1/` with BUILD-INFO.json and SHA256SUMS (local, not published) |

### Known limitations after Session 03

1. **Real-model evidence is small:** 22 successful real requests with one free model on fictional data. The verifier marks many correct model answers 'needs review' (contrastive "X, not Y" wording, cities outside its vocabulary). Free endpoints rate-limit after a few requests.
2. **Evidence judgement on unseen material is about 70%** (independent first run, 95 questions). After one fix round, the same set (now tuning evidence) gives 73.7% with 5 unsafe "supported" states. The 85% target is not met.
3. Five numbered-paragraph questions in one independent DOCX were not extracted; question-type inference on that DOCX was 71%.
4. Supported-claim recall is conservative (about 57% on the held-out set after fixes): many correct statements are left as "needs review".
5. No OCR. English only. Single local user.
6. Secret and AI-instruction detection is pattern-based. Free-only price checks are application-side, not a billing guarantee.
7. Firefox cannot be launched on this machine; real Safari with VoiceOver and physical devices were not tested.
8. The final visual version was not independently re-reviewed after the round-3 fixes.
9. No DOCX or PDF write-back; no portal integration.

---

## Session 02: Evidence Studio, intelligence reliability and OpenRouter readiness

| Milestone | Status | Notes |
| --- | --- | --- |
| M9 Baseline and safety | Done | Baseline measurements, verified owner backup, checkpoint register; migrations validated on isolated owner copies only |
| M10 Design system and shell | Done | Three rendered concepts, Evidence Studio selected (`docs/DESIGN-CONCEPTS.md`), tokens in `design-system/MASTER.md`; full-height shell, horizontal navigation, always-visible privacy pill |
| M11 Knowledge Vault | Done | Document shelf with real opening text, list view, grouping; reader with page/sheet/section boundaries, find, revision compare; original PDF rendered locally (bundled pdf.js); contextual search inspector with filters and diagnostics |
| M12 Intake and Response Studio | Done | Live job progress, section/type map, correction filters, per-question scope and constraints; claim spans, claim-to-evidence thread, verdict ladder, claim-link confirmation, approval disclosure |
| M13 Delivery and Settings | Done | Package preview from the exporters' own text; AI and privacy settings; responsive behaviour from 1920×1080 to 320 px |
| M14 Deterministic intelligence | Done, with stated accuracy | Structured propositions (scope, value, unit, polarity, modality, certification); scope-aware conflicts vs scope differences; answer types (attachment, explanation required, conditional, ambiguous) |
| M15 OpenRouter readiness | Done against a **mock** only | Provider abstraction (none / Ollama / OpenRouter), Private and Connected modes with consent, key storage, outbound preview and redaction, spending limits, exact model IDs, catalogue on request |
| M16 Independent evaluation | Done | Frozen before the first run; first-run results reported; now tuning evidence (`docs/EVALUATION.md`) |
| M17 Embeddings architecture | Done against a mock | Per-workspace index pinned to provider, model and dimension; remote embeddings with separate consent; never automatic |
| M18 Jobs and backups | Done | Durable batch drafting (pause, resume, cancel, retry, stale protection, request budgeting); streaming backups with hostile-archive tests |
| M19 Licence | Done | `buffers@0.1.1` removed via an `unzipper` override; write-back fidelity unchanged (`docs/THIRD-PARTY-LICENCES.md`) |
| M20 Security and performance | Done | Session 02 security regression suite; performance comparison (`docs/PERFORMANCE.md`) |
| M21 Review and release | Done | Independent visual review (`docs/DESIGN-AUDIT.md`), documentation, verification, push |

### Known limitations after Session 02

1. **No real model has been run.** Local and OpenRouter drafting and embeddings are tested only with mocks. `docs/REAL-MODEL-ACCEPTANCE.md` lists what to check on the first real run.
2. Evidence-state accuracy is about 78–90% (deterministic). Two adversarial region swaps in the independent set still pass.
3. The independent set is now tuning evidence. A fresh set from new authors is needed for an honest generalisation figure.
4. **No OCR.** Image-only PDFs are now reported as failed imports with guidance (never as indexed sources), and remain viewable.
5. Secret detection before sending is pattern-based.
6. Firefox browser tests still cannot run on this machine; real Safari with VoiceOver was not tested.
7. Write-back into DOCX or PDF questionnaires is not supported.
8. Remote semantic search sends each search query while a remote index is in use (disclosed in its consent).

---

# Session 01 scope (historical)

**Goal.** One complete, local workflow: create a workspace, then import knowledge, then import a questionnaire, then extract questions, then retrieve evidence, then draft answers, then review, then export. It must work without any AI model.

## Milestone coverage

| Milestone | Status | Notes |
| --- | --- | --- |
| M0 Foundation | Done | pnpm, TypeScript strict, repository-local hooks (owner identity, no AI attribution, no CI files, verified pushes), private data paths, reproducible commands |
| M1 Knowledge vault | Done | Upload, sniffing, isolated parsing, provenance, explicit authority, scope, dates, expiry, revisions, replace, re-index, dedupe, delete, search |
| M2 Questionnaire intake | Done | XLSX (sheet and cell, merged sections, hidden sheets, drop-downs), DOCX (tables and numbered paragraphs), PDF (page, wrapped lines), CSV, TXT/MD; corrections: edit, split, merge, add, remove/restore, reorder, with history |
| M3 Evidence engine | Done (lexical); semantic implemented but untested with a real model | BM25 FTS5, synonym map, diagnostics; optional Ollama embeddings with RRF; sufficiency assessment; facet-based conflict detection |
| M4 Answer engine | Done (deterministic); model path tested with a **mock** only | No-AI evidence-excerpt drafts with explicit abstention; Ollama structured drafting with server-assigned IDs, schema validation, citation resolution, yes/no downgrade; deterministic verification |
| M5 Review workflow | Done | Immutable revisions, compare, manual rewrite keeping provenance, hash-bound approvals with acknowledged blockers, request changes, evidence-change invalidation, answer library with re-verification on reuse |
| M6 Export | Done | CSV, response XLSX, DOCX with evidence appendix, JSON backup, verified XLSX write-back into a copy; approved-only and DRAFT policies with exclusions shown before download |
| M7 Product UX | Done | Editorial review desk design; four full-height workspaces and settings; keyboard support; axe-clean in Chromium |
| M8 Quality | Done, with stated limits | Four fictional organisations plus a held-out one; evaluation harness; benchmarks; security tests; backup and restore; browser tests in Chromium and WebKit (Firefox does not launch on this machine) |

## Supported formats and limitations

| Format | Knowledge | Questionnaire | Limits |
| --- | --- | --- | --- |
| PDF | Text layer; reading order across two columns; table rows with header labels; running headers and footers removed | Numbered or "?" questions by page | **No OCR**: image-only PDFs are detected and reported, not extracted. Complex layouts (sidebars, rotated text, multi-row table cells) may mis-order. No in-place filling. |
| DOCX | Headings, paragraphs, lists with computed numbering, tables (header-mapped), tracked insertions | Question tables with ID / Question / Response columns; numbered paragraphs | Text boxes, footnotes, headers and footers, comments and images are not indexed. No write-back into the DOCX. |
| XLSX | Visible sheets; header-mapped rows; merged section rows; cached formula results | Header detection, answer and comment cells, Yes/No and list validation, merged sections; hidden sheets and rows skipped | Hidden content is never indexed. `.xlsm`, `.xls` and `.xlsb` are rejected. Write-back proven only for the patterns tested (see ADR-08). |
| CSV | Header-mapped rows | Header detection | UTF-8 only. |
| TXT / Markdown | Headings, paragraphs, lists, tables | "?" lines and numbered items | Markdown is treated as text; HTML is never rendered. |

## Explicitly deferred (per the brief)

Cloud hosting, multi-tenant use, billing, teams and invitations, SSO, Drive, SharePoint and CRM integrations, portal submission, email, browser automation, model training or fine-tuning, certification, legal advice, trust centres and mobile apps.

## Known defects and limitations

1. **Evidence-state accuracy is moderate**: 60% on the held-out set and 70–90% on the tuned corpus. The held-out conflict was missed. Lexical coverage cannot judge meaning.
2. **The verifier is lexical.** It misses a forbidden claim when that claim reuses the evidence's own wording for a different product or tier (adversarial detection 34/39 overall).
3. **Question type inference** is about 70–75% on DOCX, PDF and CSV. The type is easy to correct in Intake.
4. **No model has been evaluated.** The model path is tested only against a mock server. Prompt-injection resistance with a real model is unknown.
5. **No OCR.**
6. ~~**Licence issue:** the transitive `buffers@0.1.1` (via ExcelJS) declares no licence.~~ Resolved in Session 02.
7. ~~Backups are built in memory.~~ Streamed in Session 02.
8. Firefox browser tests cannot run on this machine. Real Safari and VoiceOver were not tested.
9. The approval reviewer is a per-workspace name. There are no user accounts; this is single-user by design.
10. Write-back into DOCX or PDF questionnaires is not supported. Those questionnaires get a separate response document.

## Next-session priorities

1. Install a local model with the owner's approval (for example `qwen3:8b`) and evaluate model drafting with the same harness. Include a prompt-injection fixture.
2. Improve evidence sufficiency: entailment-style checks with the local model, used as an advisory signal only and never as an approval. Also detect product and tier scope in sentences.
3. Write a fresh held-out set, from new authors and organisations.
4. Replace ExcelJS on the read path with the in-house ZIP/XML reader, to remove `buffers` and the deprecated transitive dependencies.
5. Optional OCR (Tesseract or Docling) behind an explicit owner-approved install.
6. Streaming backups. A packaged desktop shell (for example Tauri), if the owner chooses that route.
