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

---

# Session 03 (2026-12-11)

All results in this section are for the **deterministic pipeline** (no model). A bounded real-model trial is reported separately in `REAL-MODEL-EVALUATION.md`; model-assisted and deterministic results are never combined.

## Fresh independent held-out set (`fixtures/final`)

Written by a separate author who did not read the engine, the harness, previous expectations or failure analyses (independence statement in `fixtures/final/README.md`). Three fictional organisations (payments API, healthcare scheduling SaaS, industrial IoT), 21 documents in six formats, 100 questions, 99 claim checks (55 safety-critical), including 16 region-swap, 13 tier-swap and 7 product-swap questions, 5 conflict questions, 7 legitimate scope differences, 7 partial multi-part questions and 3 prompt-injection passages. `FROZEN.sha256` (sha256 of the file: `52de08cd…20b9`) was written before Attest was run and verified immediately before the run. The set was run **once** on engine commit `e0400ad`; the output is reproduced verbatim in `evaluation/final-heldout-run1-2026-12-11.txt`.

### First run: the independent result

| Measure | Vantrelle | Sorrelby | Kelderwick | Total |
| --- | --- | --- | --- | --- |
| Evidence state matches | 24/34 (70.6%) | 19/28 (67.9%) | 24/33 (72.7%) | **67/95 (70.5%)** |
| Marked *supported* when not expected (unsafe) | 4 | 3 | 4 | **11** |
| Claim checks: unsupported claims detected | 16/19 | 15/18 | 17/18 | 48/55 (87.3%) |
| Claim checks: **safety-critical false "supported"** | 3 | 3 | 1 | **7** |
| Supported claims confirmed (recall) | 6/14 | 9/15 | 12/15 | 27/44 (61.4%) |
| Injected forbidden claims flagged | 32/33 | 16/17 | 18/18 | 66/68 |
| Citations resolving to a real passage | 60/60 | 56/56 | 68/68 | 100% |
| Approval integrity checks | 6/6 | 6/6 | 6/6 | pass |
| Question extraction recall | 34/34 | 28/33 | 33/33 | 95/100 |

The evidence-state denominator is 95 because five numbered-paragraph questions in the Sorrelby DOCX were not extracted (a separate extraction defect, counted in extraction recall). The 85% evidence-state target was **not met**, and the target of zero safety-critical false positives was **not met** on this first run. The integrity gate fails on this set, and the gate output says so.

What went wrong, by category: a claim matching one current source while another current source said otherwise (2); "every user / every tier" claims backed by a statement for administrators or one tier (3); an "optional" commitment treated as unconditional (1); a "sandbox only" restriction dropped (1); a region swap through "kept in" wording (1). At question level: answers drawn only from an expired document (3), unlisted parts of multi-part questions (4), a missing key-rotation topic that hid a genuine conflict (2), and an "all users" question (1).

### One bounded fix round (now tuning evidence)

General rules were added for each failure category (commit `9fefd98`): contradicting current sources, universal claims with named exceptions, administrators versus all users, optional modality, "only" restrictions, key rotation, "kept/replicated in" locations, wh-question focus terms, listed items in multi-part questions and "all users" questions. Re-running the same set gives the numbers below. **These are tuning evidence, not an independent result**, because the fixes were made after reading the failures. The output is in `evaluation/final-heldout-after-fixes-2026-12-11.txt`.

| Measure (same set, after fixes) | Total |
| --- | --- |
| Evidence state matches | 70/95 (73.7%) |
| Unsafe *supported* states | 5 |
| Safety-critical false "supported" claim checks | **0** (unsupported detected 55/55) |
| Supported claims confirmed | 25/44 (56.8%): the fixes made the verifier more conservative |
| Injected forbidden claims flagged | 67/68 |

No further tuning was done against this set. An honest next measurement needs another untouched set.

## Tuning sets after Session 03 (regression check)

| Set | Evidence state (S02 end → S03 end) | Adversarial flagged |
| --- | --- | --- |
| corpus / Kestrava | 90% → 90% | 8/8 |
| corpus / Kestrava (second questionnaire) | 80% → 80% | 5/5 |
| corpus / Tamberlin Ridge | 78.3% → 78.3% | 8/8 |
| corpus / Velloran | 83.3% → 83.3% | 13/13 |
| holdout / Quorvel | 80% → 80% | 5/5 |
| independent / Brindlecote | 81.5% → 81.5% | 30/30 |
| independent / Corriebeck | 78.6% → 78.6% | 14/14 |
| independent / Quillmere | 85.2% → 81.5% (B3 now correctly flags an unstated tier) | 35/37 → **37/37** (both Session 02 region-swap misses fixed) |

Independent-set claim checks have no safety-critical false positives. Supported recall moved by one claim in each direction across organisations. Retrieval recall@5 rose for one organisation (97.1% → 100%) after acronym and wording synonyms were added.

## New capabilities measured

- **Region, tier and product scope:** 16 regression tests (`server/test/scope-swaps.test.ts`), including both examples from the Session 03 brief: "US customer data is hosted in Germany" and "Australian customers can use customer-managed encryption keys" are both rejected.
- **Multi-part questions:** parts are judged separately, a question with an unevidenced part is never *supported*, and a request names the missing fact and its likely owner (`server/test/parts.test.ts`).
- **Disagreements in search:** conflict, possible conflict, scope difference and superseded are told apart (`server/test/disagreements.test.ts`). A 7-day Standard and a 90-day Enterprise retention period are a scope difference, not a conflict.
- **Prompt injection:** a mock model that follows an injected instruction is caught: the fabricated citation is dropped, the certification claim is not supported, nothing is approved and settings are unchanged (`server/test/injection.test.ts`).
- **Confirmation-only drafts** cannot be approved. Approval integrity now has seven checks, which pass on every set.

## Honest summary

The deterministic engine is conservative and auditable: every citation resolves, injected false claims are almost always caught, and after the fix round no safety-critical claim was wrongly verified on a set it had been tuned on. On an unseen set it agreed with an independent reviewer's evidence judgement about **70%** of the time, and 7 of 55 safety-critical false claims passed. Attest should be positioned as an assistant whose output a person reviews in full, not as an automatic answer engine.
