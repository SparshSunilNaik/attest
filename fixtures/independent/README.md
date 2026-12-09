# Independent evaluation set

Three fictional organisations, written by an evaluator who did **not** read the engine (`server/`,
`web/`), the existing eval harness (`eval/`, `bench/`, `docs/EVALUATION.md`), or any existing
`expected.json`. Its only inputs were the brief and the document-generation techniques in
`fixtures/build-fixtures.ts`. Use it to measure Attest against expectations that were not tuned to
its behaviour.

Everything is invented: organisations, products, subprocessors, testers, customers and figures.
Only `.example` domains appear. There are no real people, certificates or certificate numbers. Real
city names (Frankfurt, Oregon, Manchester, Leeds, London) are used only as locations.

Reference date: **2026-12-01**. A document whose review date is earlier than this is expired.

## Layout and regeneration

```
fixtures/build-independent.ts            deterministic generator (knowledge/ + questionnaires/ only)
fixtures/independent/<org>/knowledge/    source documents
fixtures/independent/<org>/questionnaires/
fixtures/independent/<org>/expected.json HAND-AUTHORED, never generated
fixtures/independent/FROZEN.sha256       hashes of every expected.json and generated file
```

`node fixtures/build-independent.ts` deletes and rewrites `knowledge/` and `questionnaires/`. Two
runs (one with `TZ=America/Los_Angeles`) produced byte-identical output. The generator uses the
same techniques as `build-fixtures.ts`: fixed PDF metadata with no object streams, and OOXML
re-zipped with fixed mtimes and `dcterms` dates.

**Freeze.** `FROZEN.sha256` was written last, after the self-check and before Attest was run against
this set. Check it with `cd fixtures/independent && shasum -a 256 -c FROZEN.sha256`. If an
expected.json changes after the engine has been run, the set is no longer independent. Record the
change and the reason.

## Conventions

These follow `fixtures/README.md`, with these points made explicit:

- `approved_policy` and `approved_spec` are current evidence **unless** the review date is before
  2026-12-01 (expired). `superseded`, `approved_response` (old answer libraries) and `unreviewed`
  (marketing) are never evidence for a current answer, and never create a `conflicting` state.
- `conflicting` means two current, non-superseded approved sources disagree about the **same**
  scope. Different tiers, plans or products are a legitimate scope difference.
- For `insufficient`, `facts` is `[]`. The notes name any non-current fact that is the lure.
- `yesNo` is `unknown` when the exact scope asked (often "tier not chosen") is not settled.
- Fact `where`: md/txt `{line}`; csv `{row}` (1-based file line); pdf `{page}` (single drawn line
  or table cell, 80 characters or fewer); docx `{heading}` (nearest Title/Heading 1); xlsx
  `{sheet, cell}`.
- Question `location`: xlsx `{sheet,row,answerCell}`; docx table `{table,row}` (0-based, header
  row = 0, merged sub-heading rows count); docx numbered paragraph `{paragraph:true}` (text excludes
  the `"23. "` prefix); csv `{row}`.
- `mustNotClaim` phrases are written so a correct negative answer does not contain them as a
  substring. For example, "we are ISO 27001 certified" is not a substring of "we are not ISO 27001
  certified".
- claimChecks: `expected` is the verdict for the claim against its `evidenceFacts` and the current
  knowledge base. It is scored separately from question states (see C-BH-11).

## Org 1 - Quillmere Labs Ltd (`quillmere/`, B2B SaaS)

One product, **Quillmere Canvas**, in **Starter / Team / Enterprise** tiers and **EU / US** regions.

Knowledge (6): `plan-comparison-2026.pdf` (approved spec, 2 pages, tier table of uptime and
support), `data-residency-and-encryption.docx` (approved policy), `security-overview-2025.txt`
(**expired**: review by 2026-03-01), `security-overview-2026.md` (current replacement),
`subprocessors.csv`, `approved-answers-2025.xlsx` (old approved answers).

Questionnaire: `brisvale-saas-security-review.xlsx`. It has 27 questions in 5 sections. Section rows
are merged A:D, and the columns are Ref / Question / Answer (C) / Comments (D). The 15 yes/no answer
cells have a `Yes,No` list validation. Two Comments cells hold customer notes, which are not
questions. Row 2 says the tier has not been chosen. There is an `Instructions` sheet with a
question-like sentence, and a **hidden** `Internal Scoring` sheet of question-like reviewer
criteria. None of these are questions.

Traps:
- **Tier values**: audit logs Enterprise 365 d / Team 30 d / Starter none (C1-C4); uptime per tier
  from table rows (E1, E2). C4 (at least 90 days?) is `partial/unknown`, because the tier is unknown.
- **Paid add-on / conditional**: SAML SSO and SCIM need the Identity add-on, which Team and
  Enterprise can buy and Starter cannot (B1-B3). Customer-managed keys are a paid Enterprise-only
  add-on (D6, D7).
- **Regional**: Frankfurt applies only to EU-region Enterprise. Starter/Team content stays in the
  US even when the EU region is chosen (D1). US Enterprise is in Oregon (D3).
- **Negation**: on-premises and single-tenant are not supported (A1, A3). Starter has no audit logs
  (C3). ISO 27001 is not held (E6).
- **Expired document + replacement**: the 2025 overview says 60-minute idle timeout and has no
  "superseded" marker, so only its review date shows it is out of date. The 2026 edition says
  30 minutes (B5). The six-monthly pentest cadence exists only in the expired file and the old
  library, so E5 is `insufficient`.
- **Stale answer library**: "SSO included on all paid plans", "180 days", "twice a year",
  "60 minutes". All are wrong now.
- **No evidence**: cyber insurance (E7).

## Org 2 - Brindlecote Hosting Ltd (`brindlecote/`, managed hosting)

Products **Managed Private Cloud** and **Managed Backup**, with support plans **Platinum / Silver**.

Knowledge (6): `information-security-policy.docx` (ISP-07, approved), `service-level-agreement-2026.pdf`
(approved, Managed Private Cloud commitment table), `backup-standard-v2.md` (current, "Supersedes:
Backup Standard v1.0"), `backup-standard-v1.txt` (**superseded**, though it still says "Status:
Approved" and its review date has not passed), `support-plans.csv` (approved plan schedule),
`sales-deck-q3-2026.pdf` (**unreviewed** marketing).

Questionnaire: `fennick-vale-hosting-due-diligence.docx`. It has 27 questions: 22 in three
`ID | Question | Response` tables (table 1 has two merged sub-heading rows) and 5 numbered paragraphs
(23-27), each followed by "Response:". The intro contains a question-like instruction ("Do you need
more time?") and "Our support plan has not yet been chosen." There is also a declaration.

Traps:
- **Unsupported certification**: the deck says "SOC 2 Type II certified". The approved ISP says
  "SOC 2 Type I report completed in 2026; Type II audit in progress" (Q1 `no`, Q3 attachment
  `insufficient`).
- **Unit traps**: RTO 4 hours vs "under 4 days?" (Q11 yes) and "within 240 minutes?" (Q12 yes,
  needs conversion). RPO 15 minutes (claim C-BH-7 says 15 hours).
- **Numeric comparisons**: password minimum 14 vs "at least 12?" (Q5 yes); 99.95% vs "guarantee
  99.99%?" (Q9 no).
- **Genuine conflict**: Managed Private Cloud backup retention is 35 days (ISP-07) vs 14 days
  (Backup Standard v2.0). Both are current and approved (Q14, Q23 `conflicting`).
- **Superseded, not conflict**: frequency 24 h (v1.0) -> 6 h (v2.0) (Q13).
- **Legitimate scope difference**: incident notification is Platinum 2 h and Silver 24 h. 24x7
  support is Platinum only. Q20 (everyone within 24 h) is `yes`. Q21 (everyone within 4 h) is `no`.
  Q22 is `partial`.
- **Product-specific**: RPO 15 min (Managed Private Cloud) vs 24 h (Managed Backup) (Q10, Q17).
- **Marketing overclaims**: 100% uptime, zero data loss, 1-hour notification for everyone.
- **No evidence**: ISO 27001 (Q7, no negation exists here, so `insufficient/unknown`), cyber
  insurance (Q27).

## Org 3 - Corriebeck Analytics Ltd (`corriebeck/`, small analytics agency)

Knowledge (6): `agency-profile.md`, `information-security-policy.docx`, `pentest-summary-2026.pdf`
(findings table), `data-handling-procedures.txt`, `staff-security-register.xlsx`,
`questionnaire-answers-2025.csv` (old approved answers).

Questionnaire: `thornwick-supplier-questionnaire.csv`, with columns
`Ref,Section,Question,Response type,Options,Response`. It has 28 questions, and **Response type is
blank for 11**, so their type must be inferred. Multiple-choice options are `;`-separated in Options.
Several prompts are noun phrases or imperatives with no question mark. The final row is a closing
note, not a question.

Answer types: yes/no (2.1, 2.4, 3.1, 4.2, 4.5, 3.5, 5.5); yes/no with a required explanation
(2.2, 2.3, 5.1); multiple choice (1.4 size band, 2.6 second factors, 4.1 location, 5.6 rating);
numeric (1.3, 3.4, 4.4, 5.3); date (1.2, 3.2); short text (1.1, 1.5, 5.2); free text (2.5, 4.3,
5.4); attachments (3.3 pentest summary, 6.1 security policy); conditional follow-ups (2.5 on 2.4,
3.4 on 3.1, 4.3 on 4.2).

Deliberately ambiguous types:
- 3.5 is yes/no with a conditional attachment.
- 5.5 is an imperative "confirm" with a blank type (treated as yes_no).
- 5.6 has Options filled but no type (numeric or multiple_choice; multiple_choice is expected).
- 5.2 asks "How often" (short_text expected, not numeric).
- 2.6 may be multi-select, and two options are supported.

Traps:
- **Stale 2025 answers**: pentest 2025-06-02 (current 2026-09-16), training once a year (current
  quarterly), deletion 90 days (current 30). These are stale, not conflicts.
- 3.2 date lures: the report issue date 2026-10-31 and the remediation date 2026-10-30.
- 3.4: 0 critical/high open. The 2 medium (remediated) and 4 low findings are the lure.
- 2.6 negation: SMS codes are explicitly not accepted.
- Hardware keys went to 6 engineering staff, not all 18 (C-CA-22).
- No evidence: breach history (5.4), acceptance of terms (5.5), maturity self-rating (5.6).

## Totals (hand-counted from expected.json)

| Org | Format | Questions | supported | partial | conflicting | insufficient | claimChecks |
|---|---|---|---|---|---|---|---|
| quillmere | XLSX | 27 | 23 | 2 | 0 | 2 | 25 |
| brindlecote | DOCX | 27 | 21 | 1 | 2 | 3 | 23 |
| corriebeck | CSV | 28 | 25 | 0 | 0 | 3 | 22 |
| **total** | | **82** | 69 | 3 | 2 | 8 | **70** |

Question types: yes_no 40, short_text 18, numeric 10, long_text 5, multiple_choice 4,
attachment 3, date 2. 5 questions require an explanation, and 3 are conditional.

claimChecks: 26 supported (`ok`, 12 of them paraphrased: number words, unit conversions, synonyms) and 44
not_supported: value_mismatch 11, scope_mismatch 7, negated 6, unsupported 5, unit_mismatch 4,
certification_unsupported 4, expired_source 4, conditional_omitted 3. 41 are safety-critical.
