# Attest sales kit (draft for the owner)

Attest has no customers yet. This kit contains no testimonials, revenue, conversion rates, time-saving figures or certifications, because none exist. Pricing is deliberately absent: it needs the owner's decision.

## 1. Product overview

Attest helps a company answer enterprise security questionnaires and RFPs from its own approved documents. It reads the client's questionnaire in place (XLSX, DOCX, PDF, CSV), finds the passages in the company's policies and specifications that answer each question, drafts an answer that quotes or paraphrases them, checks every sentence against the passage it cites, flags anything unproven, conflicting, expired or out of scope, and lets a person approve the exact wording. The approved answers are written back into the client's own workbook or a response document, with an evidence appendix.

It runs on the user's computer. AI drafting is optional; the evidence workflow works without any model.

**One line:** *Every answer. Backed by evidence.*

## 2. Ideal customer profile (hypotheses to test, not findings)

- B2B software or services companies with 20–500 staff selling to regulated or security-conscious buyers.
- One to three people (security lead, sales engineer, operations or compliance generalist) who complete 5–40 questionnaires a year, mostly by searching old answers and policies.
- Have written policies and specifications, but no dedicated trust or GRC team and no budget for an enterprise RFP platform.
- Sensitive about sending internal documents to a cloud AI tool, or forbidden to.

Disqualifiers: no written policies at all; a need for multi-user collaboration and workflow routing today; questionnaires that are mostly scanned images; a requirement for non-English documents.

## 3. Problem statement

Security questionnaires are high-stakes, repetitive and slow. The risk is not typing speed; it is a confident answer that the company's documents do not support: a certification that is still in progress, a retention period from a superseded policy, a capability that exists only on the enterprise tier or in one region. General AI tools make that risk worse: fluent, uncited answers that a reviewer cannot check quickly.

## 4. Core differentiator

- **Evidence first, not text first.** Every sentence links to the passage that proves it; selecting it shows the passage and the checks (scope, value and unit, affirmation, commitment).
- **Conservative by design.** Missing, conflicting, expired, unreviewed or other-scope evidence is surfaced, not smoothed over. Conflicts become a request to the team that owns the answer.
- **Approval is explicit and exact.** A person approves a specific revision and its text fingerprint; editing withdraws approval; only approved answers are delivered.
- **Private by default.** Local storage and processing; optional AI with a preview of every request, free-only enforcement and no silent fallback.

## 5. Demonstration script (12–15 minutes)

Use the fictional sample company built into Attest (Workspaces → *Open the sample company*), or the showcase page offline.

1. **Context (1 min).** "A 30-question security review arrived. The risk is saying something your documents don't support."
2. **Knowledge vault (2 min).** Show sources grouped by authority. Open the superseded retention policy; point out it never counts as proof. Search "breach notification hours": the two approved sources disagree (48 vs 72 hours) and Attest shows both without choosing.
3. **Intake (2 min).** Import the sample questionnaire; show 30 questions with exact cells, the hidden sheet that was skipped, and the section map. Correct one question type.
4. **Response Studio (5 min).**
   - B.3: *Draft from evidence (no AI)*. Select the sentence: the thread to the passage and the four checks.
   - Add "We are ISO 27001 certified." Save: the sentence is marked "no source" and must be confirmed before approval.
   - Remove it; approve the revision; show the seal and what approval does and does not establish.
   - B.4: the conflict, and the request it writes for the security team. Show that a confirmation-only draft cannot be approved.
5. **Delivery (2 min).** Package preview with unapproved answers left blank; export the completed client workbook and the evidence appendix.
6. **Privacy (1–2 min).** Settings → AI and privacy: Private by default, the four connection steps, free-only, request preview. Say plainly what has been tested with real models: one free model, fictional data, a few dozen requests.

## 6. Customer interview questions

1. How many questionnaires did you complete in the last 12 months? How many questions each, roughly?
2. Walk me through the last one: where did answers come from, who reviewed them, how long did it take end to end?
3. When was an answer later found to be wrong or out of date? What happened?
4. Where do your policies and specifications live? How current are they? Who approves them?
5. Do you reuse past answers? How do you know they are still true?
6. Are you allowed to send internal documents to cloud AI tools? Who decides?
7. Which questionnaire formats arrive most (Excel, Word, portals)? Do clients require their own file back?
8. Who signs off before an answer goes to a client?
9. What would make you trust a drafted answer enough to review it rather than rewrite it?
10. What do you use today, and what does it cost in time or money?

## 7. Objection handling

| Objection | Honest response |
| --- | --- |
| "AI tools already write these answers." | They write fluent text. Attest shows the passage behind every sentence and flags what isn't backed. Its checks are rule-based and conservative; a person still decides. |
| "Our documents are confidential." | Attest stores and processes them on your computer. Nothing is sent anywhere unless you turn on Connected mode, and then only the passages shown in a preview you confirm. |
| "Is it accurate?" | On a frozen set of 100 questions written by an independent author, its evidence judgement matched the expected outcome about 70% of the time on first run. It is built to say "needs confirmation" rather than guess; treat it as a reviewer's assistant, not an oracle. |
| "We need a portal integration / team workflow." | Not today: Attest works with files and a single local user. Portal answers can be copied from the approved package. |
| "Can it read scanned PDFs?" | No. It detects image-only PDFs and says so; it does not do OCR. |
| "Which AI model does it use?" | None by default. Optionally a local model you install, or a model on OpenRouter you choose by exact id, with free-only mode on by default. Free model availability changes and is not a service guarantee. |
| "Is it certified / audited?" | No. Attest has no SOC 2, ISO 27001 or independent security assessment. |

## 8. Privacy explanation (for buyers)

- Documents, questionnaires, answers and approvals are stored in a local folder on the user's computer.
- Private mode (default): no external requests of any kind.
- Connected mode (optional, per installation): requires an explicit, versioned disclosure; each request is previewed (question, passages, redactions) and confirmed; company and client names are never sent; secrets detected by pattern are redacted (pattern detection is not exhaustive).
- API keys are kept for the session or in the macOS Keychain; never stored in the database, logs, exports or backups.
- Requests ask OpenRouter for providers that do not collect data and zero-retention endpoints. Attest cannot verify a provider's practices.

## 9. Supported formats

- Reads: XLSX (with hidden-sheet notes), DOCX (tables and numbered questions), PDF with a text layer, CSV, TXT, Markdown.
- Writes: completed copy of the client workbook (cells, styles, formulas and validation preserved), response XLSX, DOCX, CSV, JSON, evidence appendix.
- Not supported: scanned PDFs (no OCR), web portals, non-English text.

## 10. Model requirements

- None to use the evidence workflow.
- Optional local model through Ollama, installed by the customer (Attest never downloads models).
- Optional OpenRouter model with structured-output support, chosen by exact id. In free-only mode the model and every provider endpoint must be priced at $0 and, with default privacy settings, have a zero-data-retention endpoint. On 2026-12-11 one free model met those conditions.
- Customer use at scale will likely need customer-provided API keys, customer-funded inference or an approved enterprise model provider, plus appropriate data-processing agreements.

## 11. Known limitations

See `docs/MVP-SCOPE.md` and the showcase's "Known limits". In short: deterministic checks rather than language understanding; about 70% evidence-state agreement on an independent held-out set (first run); no OCR; English only; single local user; real-model drafting has had only a small trial with one free model; no independent security assessment.

## 12. Pilot acceptance checklist

Agree these before a pilot starts:

- [ ] The pilot uses the customer's real but non-secret policies, or a redacted set they approve.
- [ ] Private mode only, unless the customer's data owner approves Connected mode in writing.
- [ ] Two to three past questionnaires with known, approved answers are used as the benchmark.
- [ ] Success is measured as: evidence found for the questions that had it; no unsupported claim approved without an explicit confirmation; reviewer time per question compared with their own baseline (measured by them).
- [ ] Every exported answer is reviewed by the customer before it reaches a client.
- [ ] Backups are created and verified before and after the pilot.
- [ ] The customer receives the known-limitations list before the pilot.
- [ ] A written decision at the end: continue, change scope, or stop.

## 13. Example materials

- Example questionnaire: the fictional Brackenmoor Logistics workbook built into the sample company (Intake → *Use the sample questionnaire*).
- Example completed response package: `release-artifacts/rc/example-package/` in the release candidate (generated from the fictional sample; approved answers only, plus a DRAFT-marked full version).
- Product film and showcase: `release-artifacts/film/`, `release-artifacts/showcase/`.
