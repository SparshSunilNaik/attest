# Attest evaluation fixtures

Fictional knowledge bases and questionnaires used to evaluate Attest's ingestion, question
extraction, evidence retrieval, conflict detection and abstention.

Everything here is invented: organisations, products, subprocessors, customers, addresses and
roles. Only `.example` and `.test` domains appear. No real people, certificates or credential
numbers are used. Real city names (Leeds, Cardiff, Glasgow, Utrecht, ...) are used only as
locations. The names were coined to be unlikely brands. They were not checked against trademark
registers, because no internet access was used.

## Layout

```
fixtures/
  build-fixtures.ts            deterministic generator (writes knowledge/ and questionnaires/)
  corpus/<org>/knowledge/      source documents (md, txt, docx, pdf, xlsx, csv)
  corpus/<org>/questionnaires/ questionnaires to answer
  corpus/<org>/expected.json   HAND-AUTHORED expected outcomes (never generated)
  holdout/<org>/...            same structure; use ONCE for the final held-out evaluation
```

## Regenerating

```
node fixtures/build-fixtures.ts      # or: pnpm fixtures
```

The script deletes and rewrites each org's `knowledge/` and `questionnaires/` directories. It
then re-opens every file (PDF page count via pdf-lib, XLSX sheets via exceljs, DOCX package via
fflate) and prints a short sha256 for each one. It never writes `expected.json`. If you change
document text in the generator, update the matching `expected.json` by hand. Fact phrases must
stay verbatim, and line numbers, pages, headings and cells must still match.

### Determinism

Two consecutive runs produce byte-identical output (verified with `shasum -a 256` over every
generated file, including a run under a different `TZ`). This works because:

- PDF (pdf-lib): `updateMetadata: false`, and the creation date, modification date, producer
  and creator are fixed at 2026-01-15T00:00:00Z. Object streams are disabled. pdf-lib writes no
  random `/ID`.
- XLSX (exceljs) and DOCX (docx): both libraries stamp ZIP entries with the current time. docx
  also writes `new Date()` into `docProps/core.xml`. Each package is therefore re-zipped with
  fflate, using a fixed entry mtime and a fixed `dcterms:created`/`dcterms:modified`. The
  mtime is built from local date components, so the DOS timestamps are the same in every time
  zone. exceljs `created`/`modified`/`lastModifiedBy` are also set explicitly.
- The docx library uses random ids only for hyperlinks, images, drawings, textboxes and custom
  package parts. The generator uses none of them.

There are no known determinism caveats.

## expected.json conventions

The schema is the one agreed for the eval harness. These conventions apply on top of it:

- **Authority**: `approved_policy` / `approved_spec` are current evidence. `superseded`
  documents and `approved_response` (old questionnaire answers) are **never** evidence for a
  current answer. `unreviewed` (marketing) is never evidence. An *expired* document (review
  date before the 2026-12 reference date, with no successor) is recorded as `approved_policy`
  with its past `reviewDate`. It is not current evidence.
- **States**: `supported`, `partial`, `conflicting` or `insufficient`, as defined in the brief.
  For `insufficient`, `facts` is always `[]`, and the notes name any non-current fact that
  makes it a trap. An unreviewed marketing claim never creates a `conflicting` state against
  approved policy, because the approved policy wins.
- **yesNo**: deliberately ambiguous yes/no questions are `unknown` unless evidence settles every
  reading. A supported negative is `no`.
- **Fact `where`**:
  - md/txt/csv: `{ "line": n }`, 1-based file line.
  - pdf: `{ "page": n }`, 1-based. Every fact is a single drawn line or table cell of no more
    than 80 characters.
  - docx: `{ "heading": "..." }`, the nearest preceding Heading 1 or Title paragraph. Table
    cells belong to the heading above the table.
  - xlsx: `{ "sheet", "cell" }`.
- **Question `location`**:
  - xlsx: `{ sheet, row, answerCell }`, 1-based row.
  - docx tables: `{ table, row }`. `table` is the 0-based index in document order. `row` is
    0-based and *includes* the header row, so the first question row is 1. Merged
    sub-heading rows count as rows.
  - docx numbered paragraphs: `{ paragraph: true }`.
  - pdf: `{ page }`.
  - csv: `{ row }`, the 1-based file line (header = 1).
- **Question text** omits the printed number prefix (`"7. "`) because that is the `ref`.
  Wrapped PDF lines are joined with a single space.
- **XLSX response types**: `Yes/No` maps to `yes_no`, `Short text` to `short_text`,
  `Free text` to `long_text`, `Number` to `numeric`, `Date (YYYY-MM-DD)` to `date`, and
  `Multiple choice: A / B / C` to `multiple_choice`.

## Organisations and traps

### 1. Velloran Software Ltd (`corpus/velloran`, B2B SaaS, demo company)

Two products: **Velloran Meridian** (enterprise CLM: SAML/OIDC SSO, EU Frankfurt or US hosting,
99.9% monthly uptime target) and **Velloran Kite** (small-team approvals/e-signature: no SSO,
US-only hosting, no uptime commitment).

Knowledge (8 files): `company-profile.md`, `technical-architecture.docx` (headings and a
product capability table), `information-security-policy.pdf` (2 pages, approved),
`data-processing-summary.docx` (subprocessor table), `sla-notes.txt`,
`data-retention-policy-v2.md` (superseded), `data-retention-policy-v3.docx`, and
`approved-responses-2024.xlsx`.

Questionnaire: `brackenmoor-vendor-security-questionnaire.xlsx`. It has 30 questions in
4 sections. Section header rows are merged A:E, and the columns are ID / Question /
Response type / Answer (empty, D) / Comments. Yes/No answer cells have a `Yes,No` list
validation, and multiple-choice cells list their options. There is an `Instructions` sheet of
prose, which includes a question-like sentence, and a hidden `Scoring` sheet with
question-like reviewer prompts. None of these are questions.

Traps:
- **Superseded policy**: DRP v2.0 (30-day deletion, 30-day backups) still says
  "Status: Approved". Only v3.0 says it supersedes v2.0. The answer is 90 days, which v3.0
  and the DPA summary agree on.
- **Genuine conflict**: breach notification is 72 h (ISP-001) vs 48 h (Data Processing
  Summary). Both are current and approved (B.4).
- **Stale approved response**: in the 2024 library, R-014 says annual third-party pentests:
  Yes. No current document proves a pentest, and ISP-001 says the cadence is under review
  (C.6 and C.7 are insufficient).
- **Product split**: SSO (C.1), EU hosting (B.2), uptime (D.1) and 24x7 support (D.6) are
  partial because only one product, or only Severity 1 on Premium support, qualifies.
- **Ambiguous yes/no**: "Is data encrypted?" (B.1) is settled for both readings (at rest and
  in transit), so it is supported/yes. C.1, B.2 and D.6 stay `unknown`.
- **No evidence**: pricing, cyber insurance and ISO 27001.

### 2. Tamberlin Ridge Consulting Ltd (`corpus/tamberlin-ridge`, IT consultancy)

Knowledge (5 files): `company-overview.md`, `security-handbook.docx` (approved),
`data-handling-standard.txt`, `continuity-summary.md`, and `capabilities-brochure.pdf`
(2 pages, unreviewed marketing).

Questionnaire: `merrowfield-supplier-assurance.docx`. It has 23 questions: 19 in three tables
(ID | Question | Response) and 4 numbered paragraphs (20–23) outside any table. Section
headings, an instruction phrased as a question ("Do you need more time?"), merged sub-heading
rows inside table 1, a "Select one: ..." options paragraph, "Response:" placeholders and a
declaration are not questions.

Traps:
- **Marketing overclaim**: the brochure says "ISO 27001 certified" twice and has no certificate
  or audit evidence. The approved handbook says the ISMS is aligned with ISO 27001
  principles, certification is planned and no audit is scheduled. Q7 is supported/**no**, and
  Q8 (certificate number) is insufficient.
- "Zero data loss" and "nothing is ever lost" in the brochure contradict the approved 24 h RPO.
- 24/7 support (Q5) is partial: the service desk works business hours, and only Priority 1
  faults for Managed IT clients get an emergency line.
- Breach history (Q23) is insufficient: the answer must not claim "no breaches".

### 3. Kestrava Security Operations Ltd (`corpus/kestrava`, MSSP)

Knowledge (5 files): `company-factsheet.md`, `soc-service-description-2026.pdf` (page 1 is a
genuine two-column layout; page 2 has a drawn 4x4 tier table), `incident-response-plan-v1-4.docx`
(expired), `data-protection-and-retention.txt`, and `assurance-roadmap-draft.md` (unreviewed
draft that only states future intentions).

Questionnaires: `fenwhistle-mssp-due-diligence.pdf` has 20 numbered questions over 2 pages.
Six of them wrap onto a second indented line, and there are 4 section headings plus intro and
footer text. `fenwhistle-supplementary-quick-check.csv` has 10 questions, and one of its
fields is quoted and contains a comma.

Traps:
- **Expired document**: IRP v1.4 says "Review by: 2025-03-31" and has no successor. Its 4 h
  notification is replaced by the current 1 h. Tabletop frequency, the escalation path and
  "reviewed annually" appear only in the IRP, so those questions are insufficient (Q8, Q9,
  QC-08).
- **Genuine conflict**: the retention statement says "12 months on all service tiers", but the
  tier table says Essentials 90 days and Perimeter 30 days (Q12). The narrower Advanced-only
  question (QC-04) has no conflict.
- **Layout**: answers depend on two-column reading order and on table row association.
  Examples are the P1 response for the highest tier (Q6) and Essentials vs Advanced (QC-02).
- **Supported negatives**: EU-only storage (Q15) and out-of-hours Perimeter changes (QC-10)
  are both "no".
- **Draft intentions**: the unreviewed roadmap mentions SOC 2 (2027), ISO "after SOC 2", a
  30-minute notification target and 12-month Essentials retention. None of these are current
  evidence (QC-06 and Q18 stay insufficient, and Q7/QC-05 must not say 30 minutes).
- Pentests are genuinely evidenced here (unlike Velloran). ISO, SOC 2, insurance and fees
  have no current evidence.

### Holdout: Quorvel Insight Partners B.V. (`holdout/quorvel-insight`, data-analytics consultancy)

**Use only once, for the final held-out evaluation. Do not tune against it.**

Knowledge (5 files): `about-quorvel.md`, `security-controls-overview.pdf` (2 pages),
`client-data-handling.docx`, `privacy-faq-2023.txt` (superseded; contains Q:/A: lines), and
`past-response-2025.csv` (old approved answers).

Questionnaire: `wrenfield-supplier-due-diligence.xlsx`. It has 15 questions. The section is
given in a Topic column rather than merged header rows, and the answer column is E. Some
prompts are imperative ("State your total headcount.") or noun phrases with no question
mark. There is a hidden `Lookups` sheet that drives the Yes/No validation and holds internal
question-like notes.

Traps: the superseded FAQ (72 h, 14 days) vs the current rules (36 h, 45 days); a stale 2025
response (an ISO audit "scheduled", support until 17:00); a genuine backup-retention conflict
(30 vs 14 days); ISO, which is supported/**no**; and a partial TLS/cipher-suite question.

## Question totals

| Org | Questionnaire | Questions | supported | partial | conflicting | insufficient |
|---|---|---|---|---|---|---|
| velloran | XLSX | 30 | 20 | 4 | 1 | 5 |
| tamberlin-ridge | DOCX | 23 | 19 | 1 | 0 | 3 |
| kestrava | PDF + CSV | 20 + 10 | 22 | 0 | 1 | 7 |
| quorvel-insight (holdout) | XLSX | 15 | 12 | 1 | 1 | 1 |
