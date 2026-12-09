# Attest — Product Thesis

"Every answer. Backed by evidence."

Status: working thesis, 2026-12-09. Nothing here has been validated with customers. Competitor facts are in `COMPETITOR-LANDSCAPE.md`.

## 1. The problem

Small B2B companies get asked the same questions over and over: in RFPs, RFIs, security questionnaires (SIG, CAIQ, custom spreadsheets) and vendor due-diligence forms. The answers already exist, scattered across policies, SOC 2 or ISO material, architecture notes, past questionnaires and the heads of two or three people.

The hard part is usually not writing. It is:

- **Finding** the right source quickly, and knowing it is current.
- **Not overclaiming.** A confident "Yes, we encrypt all data at rest with customer-managed keys" that is only partly true becomes a contractual and reputational liability.
- **Staying consistent** with what was told to the last customer and with what the policies actually say.
- **Knowing what was signed off.** Weeks later, being able to say who approved this exact wording, and on what basis.

Generic chat assistants make the first step faster and the other three worse: they produce fluent answers with no visible link to evidence. Enterprise response platforms address all four, but at a price, setup cost and cloud footprint sized for teams with a proposal function.

## 2. Target-customer hypotheses (unvalidated)

Each of these is a guess to be tested, not a known segment.

- **H1: Small B2B SaaS (roughly 5–80 staff)** selling to mid-market or regulated buyers. Security questionnaires are answered by a founder, CTO or the one security-minded engineer. Perhaps 5–30 questionnaires a year.
- **H2: Agencies and IT consultancies** that answer client RFPs and supplier-onboarding forms, often under NDA, and are uneasy about uploading client or internal material to yet another SaaS.
- **H3: Small presales teams (1–3 people)** inside larger-but-not-enterprise vendors, where a Loopio or Responsive contract has not been approved and won't be.
- **H4: Privacy-constrained organisations** (public sector suppliers, defence-adjacent, health and legal services) where cloud AI is prohibited or slow to approve.

Cross-cutting assumption: these buyers own a laptop, can install a desktop app, and have their source documents as files (PDF, DOCX, XLSX, Markdown) rather than only inside SaaS systems.

## 3. Why a smaller customer may not need an enterprise response platform

- **Volume.** Enterprise platforms pay off through library reuse across hundreds of responses a year. At 10 a year, curation overhead can exceed the time saved.
- **Price floor.** The lowest publicly visible commercial entry points are about $10k a year with an annual commitment (AutoRFP Scale $833/mo, Inventive from $830/mo, Responsive Emerging from $10k). Others are quote-only.
- **Collaboration they don't have.** Assignment, routing, SME queues and multi-stage approval matter when 20 people contribute. With two people, they are friction.
- **Integrations they don't use.** CRM-triggered intake, Slack bots and portal agents assume a sales-ops stack that small teams often lack.
- **Procurement irony.** Buying a cloud tool to answer vendor-risk questionnaires means running a vendor-risk review on that tool.

Counter-point: AutoRFP explicitly targets "founder-led teams without a proposal writer", and cheaper tools may appear. The gap is narrowing at the bottom of the market. It is not empty.

## 4. Problems worth solving (in rough priority)

1. **Grounded drafting with visible evidence.** Every claim in an answer links to the passage that supports it.
2. **Evidence-state labelling.** Each answer and claim is marked supported, partially supported, conflicting or unsupported, so the reviewer knows where to look.
3. **Abstention.** When the documents don't support an answer, say so ("No evidence found in your documents") instead of drafting one.
4. **Conflict detection.** Surface when two sources disagree (an old policy says 90-day retention, a new one says 30) before the answer goes out.
5. **Revision-bound approval.** A human approves an exact text revision. Any edit invalidates the approval until it is re-approved. The record shows who, when, which revision and which evidence.
6. **Faithful import and export.** Get questions out of the buyer's spreadsheet or document and answers back in without breaking their format.

Lower value for this segment, at least initially: go/no-go scoring, win-rate analytics, Trust Center, CRM sync, portal autofill.

## 5. Where local-first operation differentiates

- **Data never leaves the machine.** Source documents, drafts and the model all stay local. This is easy to explain and easy to check (it works offline).
- **No account, no tenant, no subprocessor list.** It can be adopted without a vendor-risk review or procurement cycle.
- **Works under client confidentiality.** Consultancies can process client-specific material without a data-processing agreement.
- **Cost structure.** No per-query inference cost, so a non-subscription price is possible.

Limits: local models are generally weaker than frontier cloud models, hardware varies, and many buyers already accept cloud tools with SOC 2 reports. Local-first is a strong reason to choose Attest for some buyers and irrelevant to others. It must not be the only reason.

## 6. How answer quality should be evaluated

There is no single "AI accuracy" number. Vendor figures such as "95% accuracy" bundle different failure modes and come without methodology. Attest should measure each of the following separately, on a fixed, versioned test set of real-world-style questionnaires and document corpora with human-labelled ground truth. Each metric should be reported by questionnaire type and by model.

| Metric | Question it answers | How to measure |
|---|---|---|
| **Citation validity** | Does each cited passage exist and say what the citation claims? | Share of citations whose passage is present in the source and entails the attached claim (human-labelled sample plus automated existence checks) |
| **Supported-claim accuracy** | When Attest says a claim is supported, is it correct? | Precision of "supported" labels against ground truth |
| **Unsupported-claim rate** | How often does a drafted answer contain claims with no evidence? | Unsupported claims ÷ total claims in drafted answers. Target is near zero, and every one must be labelled, never silent |
| **Correct abstention** | Does it decline when it should, and answer when it can? | Abstention precision and recall against questions labelled "answerable / not answerable from corpus" |
| **Conflict detection** | Does it find contradictions that exist and avoid inventing ones that don't? | Precision and recall against seeded conflicts in the corpus |
| **Extraction precision/recall** | Were all questions pulled from the source file, and only questions? | Per-file precision and recall of extracted question units, including multi-part and merged-cell cases |
| **Export fidelity** | Does the returned file match the buyer's format? | Answers in the right cells or paragraphs, formatting and formulas preserved, no rows shifted. Diff-based checks per fixture |
| **Approval integrity** | Is every "approved" answer exactly the revision a human approved? | Invariant tests: any edit after approval clears approval. Export flags any unapproved answer. Audit log is complete. Target 100%, as a correctness property, not a statistic |

Rules: publish the test-set composition alongside any number. Never collapse these into one headline figure. Track regressions per release and per model. Report failures honestly in-product, for example "this answer has 2 unsupported claims".

## 7. How Attest could be sold (options, not decisions)

- **A. One-time licence per company**, with paid major upgrades. Simple, fits "no subscription" buyers, but revenue is lumpy.
- **B. Modest annual licence per company** (not per seat), with the app continuing to work if the licence lapses but no longer getting updates. Predictable revenue, and still far below the enterprise floor.
- **C. Free single-user tier plus a paid company licence**, for adoption through individual engineers and founders.
- **D. Services-assisted onboarding.** A paid one-off session to import past questionnaires, structure the document set and tune for the first live RFP. Suits consultancies, and may matter more than the licence price.
- **E. Partner channel.** Licences sold through security consultancies or vCISO firms that answer questionnaires for many small clients.

Distribution: a signed desktop app (macOS first, then Windows). Ollama optional, with Attest still useful for retrieval and evidence linking without a model. Licence checks should work offline.

Open questions: what is the price ceiling for H1 and H2? Is a per-company licence enforceable without accounts? Do consultancies (H2, E) need multi-client separation from day one?

## 8. What would invalidate the thesis

Concrete signals that should cause a pivot or a stop:

- **Volume too low.** Interviewed target customers answer fewer than about 5 questionnaires or RFPs a year, and say the pain is "annoying, not costly".
- **Privacy is not a buying reason.** Fewer than about 1 in 5 qualified prospects cite data locality as material, and most say "we'd happily use a SOC 2 cloud tool".
- **Chat assistants are good enough.** Prospects already get acceptable results pasting documents into a general assistant, and don't value per-claim evidence or approval records when shown side by side.
- **Cheap cloud competitors arrive.** A credible cloud tool reaches the segment at under about $1,000 a year with comparable evidence features.
- **Local quality is insufficient.** On the evaluation set, local models on typical target hardware cannot reach acceptable citation validity and unsupported-claim rates, for example unsupported-claim rate stays above a few percent after reasonable effort, or drafting is too slow for a 300-question questionnaire.
- **Extraction and export dominate.** Most user effort and failures sit in spreadsheet and portal handling, not answering, and portals turn out to be the main channel for the segment.
- **Collaboration is table stakes.** Most target customers need two or more contributors per questionnaire and won't accept a single-user workflow.
- **No willingness to pay.** Pilot users decline to pay even a modest licence after using it on a live questionnaire.

## 9. Risks

- **Quality risk.** Small local models may hallucinate citations or mislabel support. The whole positioning depends on evidence labels being trustworthy, and one confidently wrong "supported" label undermines it.
- **Liability perception.** Customers may treat "approved with evidence" as a guarantee. Attest must be clear that a human approves and is responsible for the answer.
- **Segment economics.** Small customers mean small contracts, and support cost per customer (installs, hardware, file-format edge cases) could exceed revenue.
- **Hardware variance.** Performance on an 8 GB laptop and on a workstation will differ widely, and users will blame the product.
- **Format long tail.** Questionnaire spreadsheets are messy (merged cells, dropdowns, multiple tabs, embedded instructions). Fidelity work could absorb most of the engineering effort.
- **Feature convergence.** Competitors already claim citations, abstention and conflict detection. Attest's lead may come down to revision-bound approval, per-claim evidence states and local operation, and the first two can be copied.
- **Data-loss risk.** A single-machine design puts backup on the user. Losing a curated library would be damaging.
- **Distribution.** There is no built-in network effect or viral loop. Reaching small B2B teams cheaply is unproven.

## 10. Non-goals (for now)

These are deliberately out of scope until the core thesis is validated:

- Trust Center or public security pages.
- CRM, Slack, Teams or ticketing integrations.
- Browser extension for procurement portals.
- Multi-user real-time collaboration and SSO.
- Cloud sync or hosted backup.
- Go/no-go scoring and win-rate analytics.
- Any cloud LLM path, including an optional one.

Each of these is a real gap compared with competitors (see `COMPETITOR-LANDSCAPE.md`). Leaving them out is a bet on focus, not a claim that they don't matter.

## 11. Key assumptions and how to test them

| Assumption | Cheapest test | Signal that it holds |
|---|---|---|
| Small teams answer enough questionnaires to feel the pain | Interviews: count of questionnaires/RFPs in last 12 months | Median of 8 or more per year in H1/H2 |
| Overclaiming is a felt risk, not just a theoretical one | Ask for a story of a wrong or regretted answer | Unprompted examples from at least a third of interviewees |
| Per-claim evidence changes reviewer behaviour | Side-by-side test: plain draft vs evidence-labelled draft | Reviewers catch more seeded errors, faster |
| Revision-bound approval is valued | Show the audit record; ask who would use it | Requests to export or keep it for customers or auditors |
| Local models are good enough | Evaluation set on 16 GB and 32 GB laptops | Unsupported-claim rate and citation validity at agreed thresholds |
| Buyers pay without a subscription | Price-sensitivity questions plus pilot conversion | At least 2 of 5 pilots convert at the tested price |

## 12. Next steps implied by this thesis

1. Run 10–15 problem interviews across H1–H4. Record volume, current method, privacy stance and willingness to pay.
2. Build the evaluation set (Section 6) before tuning prompts or models, and publish its composition internally.
3. Pilot with 3–5 users on a live questionnaire each. Measure time spent, errors caught and whether they would pay.
