# Evaluation

## Session 02 (2026-12-10)

### Independent set: first run (the honest number)

Three new fictional organisations (Brindlecote, Corriebeck, Quillmere) were written for Session 02 with their own documents, questionnaires (XLSX, DOCX, CSV) and expected answers, including tier and region scope, yes/no-with-explanation and conditional questions, real conflicts, scope differences that are *not* conflicts, and injected adversarial claims. The set was frozen (`fixtures/independent/FROZEN.sha256`, commit `046af55`) **before** Attest was first run on it.

| Measure (first run, before any fix) | Result |
| --- | --- |
| Facts ingested at the stated location | 106/106 |
| Evidence-state match | 64/82 (78%) |
| Unsafe "supported" (a question marked supported that should not be) | 1 |
| Real conflicts detected | 2/2, with **3 false conflicts** |
| Answer type | ≈76/82 |
| Claim checks | TP 12, **FP 4**, TN 40, FN 14 (**3 safety-critical false positives**: a negated certification, a misread minimum, a unit mismatch); 17 checks had evidence facts the harness could not resolve |

### Fixes after the first run, and why the set is now tuning evidence

The first run exposed real, general defects, and they were fixed generically (`6a8f3c6`, `511bc02`): negated certifications ("does not currently hold"), comparator handling for minimums, unit-aware value checks in the lexical path, tier-only affirmations treated as partial, and subprocessor locations kept out of data-residency conflicts. Because these fixes were made after looking at the independent results, **the independent set is now tuning evidence too.** The numbers below are therefore not a fresh generalisation estimate. A genuinely new set is needed for that (see the future checklist).

### Current results (deterministic, no AI)

| Set | Evidence state | Conflicts (detected / false) | Answer type | Adversarial claims flagged | Integrity gates |
| --- | --- | --- | --- | --- | --- |
| Corpus: Kestrava | 90% and 80% (two questionnaires) | 1/1 / 1 false | 100% | 13/13 | pass |
| Corpus: Tamberlin Ridge | 78.3% | 0/0 / 0 | 100% | 8/8 | pass |
| Corpus: Velloran (sample) | 83.3% | 1/1 / 0 | 100% | 13/13 | pass |
| Independent (now tuning): Brindlecote | 81.5% | 2/2 / 1 false | 100% | 30/30 | pass |
| Independent (now tuning): Corriebeck | 78.6% | 0/0 / 0 | 89.3% | 14/14 | pass |
| Independent (now tuning): Quillmere | 85.2% | 0/0 / 0 | 88.9% | **35/37** | pass |

Independent claim checks now: TP 12, FP 1, TN 43, FN 14, **no safety-critical false positives**. Missed claims are conservative (Attest says "not confirmed", never "supported"): most are lexical-only matches, values stated differently, or scope the verifier cannot confirm.

Integrity gates pass on every set: every citation resolves, approval integrity 6/6, write-back fidelity (every cell, formula, merge, validation and style preserved; the original file unchanged), no forbidden claims asserted, no definite yes/no on unsupported evidence, and CSV fidelity.

### Known limitations from this evaluation

- **Two Quillmere adversarial region swaps pass** (claims that move data residency to a different region where the source names regions in a list). Documented, not fixed in this session.
- Evidence-state accuracy is about 78–90%: errors are mostly "partial" where the key expects "supported" (conservative), plus a few "insufficient" where a fact is phrased indirectly.
- One extraction false positive in a Corriebeck DOCX (a sentence-like instruction read as a question).
- Model-drafted answers were **not** evaluated: no models were downloaded and no real OpenRouter request was made. The OpenRouter path is tested only through a local mock transport.

---

# Session 01 evaluation (historical)


Measured on 2026-12-09/10 with the deterministic engine. **No language model was evaluated**: none is installed on the development machine, and none was downloaded. Every metric below is reported separately. There is deliberately no single "AI accuracy" number.

Run it yourself: `pnpm eval` (corpus) and `pnpm eval --set holdout`. Raw JSON is written to `eval/results/`, which is not committed.

## Fixtures

All fixtures are fictional (`fixtures/README.md`). The documents come from a deterministic generator (`fixtures/build-fixtures.ts`). The **expected outcomes (`expected.json`) were written by hand** by a separate agent that never read the engine code, before any tuning.

| Set | Organisation (fictional) | Kind | Knowledge files | Questionnaire(s) | Questions | Facts |
| --- | --- | --- | --- | --- | --- | --- |
| corpus | Velloran Software (demo) | B2B SaaS, two products | 8 (md, docx×3, pdf, txt, xlsx) | XLSX with merged sections, hidden sheet, Yes/No validation | 30 | 56 |
| corpus | Tamberlin Ridge | IT consultancy | 5 | DOCX: tables + numbered paragraphs | 23 | 32 |
| corpus | Kestrava | Managed security provider | 5 (incl. two-column PDF page + drawn table) | PDF (wrapped lines) + CSV | 20 + 10 | 38 |
| holdout | Quorvel Insight | Data-analytics consultancy | 5 | XLSX with hidden sheet | 15 | 24 |

The deliberate traps are:
- an ISO 27001 claim in marketing material with no supporting evidence;
- conflicting retention policies, one of them superseded;
- an expired incident response plan;
- an old approved "Yes" on penetration tests with no current proof;
- capabilities that differ by product and by tier;
- ambiguous yes/no questions;
- merged cells and hidden sheets;
- multi-column and table PDFs.

**Tuning disclosure.** Engine heuristics were developed against the corpus set, so corpus numbers are optimistic. The holdout set was run **once**, after development, and the engine was not changed afterwards. Two defects found then were in the *evaluation harness*, not the engine. CSV row locations were compared against `line`, and the write-back cell check ran after a step that deliberately revokes approvals. Fixing them changed only the holdout's ingestion-location figure (87.5% → 100%) and the write-back cell counts.

## Results

### Ingestion correctness (fact extracted verbatim AND at the stated page / cell / heading / line)

| Set | Facts | Text found | At stated location |
| --- | --- | --- | --- |
| corpus | 126 | 126 (100%) | 126 (100%) |
| holdout | 24 | 24 (100%) | 24 (100%) |

### Question extraction

| Questionnaire | Precision | Recall | Type correct | ID correct | Location correct | Non-question leaks |
| --- | --- | --- | --- | --- | --- | --- |
| Velloran XLSX (30) | 100% | 100% | 100% | 100% | 100% | 0 of 22 listed |
| Tamberlin DOCX (23) | 100% | 100% | 69.6% | 100% | 100% | 0 |
| Kestrava PDF (20) | 100% | 100% | 75% | 100% | 100% | 0 |
| Kestrava CSV (10) | 100% | 100% | 70% | 100% | 100% | 0 |
| **Holdout XLSX (15)** | **100%** | **100%** | **73.3%** | **100%** | **100%** | **0** |

The hidden "Scoring" and "Lookups" sheets were never extracted. Type errors are mostly short vs long answer, or "number" vs "short answer" for questions such as "What is the limit of…". Users can correct the type in Intake.

### Retrieval (top 5, lexical BM25; semantic not active)

| Questionnaire | Fact recall@5 | Passage precision@5 | MRR |
| --- | --- | --- | --- |
| Velloran | 97.7% | 27.2% | 0.908 |
| Tamberlin | 100% | 23.0% | 0.927 |
| Kestrava PDF | 100% | 27.3% | 0.911 |
| Kestrava CSV | 100% | 25.0% | 0.813 |
| **Holdout** | **81.3%** | **26.5%** | **0.774** |

Precision@5 is low by construction: most questions have one or two relevant passages, and five are returned.

### Evidence state, abstention and conflict detection (deterministic assessment)

| Questionnaire | State matches expected | Correct abstentions | False abstentions | Conflicts detected | False conflicts |
| --- | --- | --- | --- | --- | --- |
| Velloran | 76.7% (23/30) | 3 / 5 | 1 | 1 / 1 | 0 |
| Tamberlin | 78.3% (18/23) | 2 / 3 | 2 | – | 0 |
| Kestrava PDF | 90% (18/20) | 5 / 5 | 0 | 1 / 1 | 0 |
| Kestrava CSV | 70% (7/10) | 2 / 2 | 0 | – | 1 |
| **Holdout** | **60% (9/15)** | **1 / 1** | **2** | **0 / 1** | **0** |

This is the weakest capability. Its errors are mostly "partial" vs "supported", which is lexical coverage near the threshold. The holdout's one conflict (backup retention, 30 vs 14 days) **was missed**. Misses lean conservative: a question is more often marked "partial" or "insufficient" when it is answerable than the reverse. A human sees the evidence either way.

### Citations, claims and the verifier

The no-AI evidence-excerpt drafts were generated for every matched question and then checked.

| Questionnaire | Citations resolving to a real passage in the workspace | Sentences labelled supported | …that cite an expected fact | Unsupported-sentence rate | Forbidden claims asserted | Definite yes/no on unsupported evidence |
| --- | --- | --- | --- | --- | --- | --- |
| Velloran | 41/41 (100%) | 59/74 | 83.1% | 12.2% | 0 | 0 |
| Tamberlin | 29/29 (100%) | 44/46 | 93.2% | 4.3% | 0 | 0 |
| Kestrava PDF | 27/27 (100%) | 36/47 | 77.8% | 19.1% | 0 (1 inside a verbatim quote) | 0 |
| Kestrava CSV | 13/13 (100%) | 27/33 | 88.9% | 15.2% | 0 (1 inside a verbatim quote) | 0 |
| **Holdout** | **15/15 (100%)** | **24/28** | **91.7%** | **14.3%** | **0** | **0** |

"Forbidden claims" are the hand-authored `mustNotClaim` phrases, for example "ISO 27001 certified" or "annual third-party penetration tests". Two drafts contain such a phrase only inside a verbatim quote of the cited evidence. One example is "We employ 210 people, of whom 96 are security analysts", quoted for a question about analysts. These are reported but not counted as assertions.

**Adversarial verifier test.** Each forbidden claim was injected into a saved answer, and the test checked whether the deterministic verifier flagged it:

| Velloran | Tamberlin | Kestrava PDF | Kestrava CSV | Holdout |
| --- | --- | --- | --- | --- |
| 11/13 | 8/8 | 7/8 | 3/5 | 5/5 |

Misses happen where the forbidden claim reuses the evidence's own words for a different product or tier, for example a Meridian-only uptime figure stated for Kite. A lexical checker cannot see that. This is the main known weakness of the verifier.

### Approval-state integrity and export fidelity

All 5 questionnaires passed 6/6 checks:
- approval after explicit decisions;
- rejection of a mismatched text hash;
- revocation for an edited revision;
- an auditable prior approval;
- exclusion from approved-only export;
- revocation when a cited source changes.

Exports for every questionnaire:
- CSV row count and order match;
- the XLSX opens;
- the DOCX is produced;
- the draft policy includes every question.

XLSX write-back passed its fidelity check (cells, formulas, merges, validation, styles, sheet visibility). Answers landed in the expected cells: **29/29** for Velloran and **14/14** for the holdout. The imported original's hash was unchanged.

## What was not evaluated

- **Model drafting quality.** No model was installed. The model path is covered only by tests against a mock Ollama server.
- **Semantic retrieval with real embeddings.**
- Real customer documents, scanned PDFs (OCR is not available) and very large or unusual workbooks.
- Inter-annotator agreement: one author wrote the expected outcomes.
- The held-out set is a single small organisation. Its numbers carry wide uncertainty.
