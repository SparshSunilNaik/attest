# MVP scope: Session 01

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
6. **Licence issue:** the transitive `buffers@0.1.1` (via ExcelJS) declares no licence.
7. Backups are built in memory, which is not suitable for data folders of several GB.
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
