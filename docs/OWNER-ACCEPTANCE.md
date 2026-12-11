# Owner acceptance

Everything in the sample is fictional. "Velloran Software", "Brackenmoor Logistics" and every person, product and figure are invented.

## Start

```bash
pnpm install && pnpm build && pnpm start      # http://127.0.0.1:4317
```

To try it without touching your normal data, run `ATTEST_DATA_DIR=/tmp/attest-demo pnpm start`.

## Walkthrough (about 15 minutes)

Tick each step as you go. No AI, no key and no internet are needed.

- [ ] **1. Open the sample company.** On Workspaces, choose *Open the sample company*. Its dossier appears with real counts; eight sources are indexed within seconds.
- [ ] **2. Inspect its knowledge.** In Knowledge, the shelf shows each document's real opening text, grouped by authority (try *Group by: Product* and the *List* view).
  - Open *Data Retention Policy v2.0* and note **Superseded**.
  - Open *Information Security Policy*: the extracted text is shown page by page; try *Find in this document*, then the *Original PDF* tab (rendered on this computer).
  - Search for "breach notification". The inspector shows results with authority, location and age; try the authority, product and date filters, then *Show query diagnostics*. Click a result and the source opens at the highlighted passage.
- [ ] **3. Import a questionnaire.** In Intake, choose *New*, create a questionnaire (optionally with a tier and region), then *Use the sample questionnaire*. A progress bar shows the real import job.
- [ ] **4. Check the extracted questions.** 30 questions; a map shows every question by section and answer type. Open the import notes: the hidden "Scoring" sheet was skipped. Use the *Check* filters; edit a question's type, scope or "applies only if"; split, merge or reorder.
- [ ] **5. Open Response Studio** (*Answer in Response Studio*). Move with J and K.
- [ ] **6. See the evidence.** The bench's *Evidence* tab says what the vault supports, with conflicts and scope differences shown separately.
- [ ] **7. Draft without AI.** *Draft from evidence (no AI)*. *Draft with AI…* explains that no provider is selected and that nothing is sent.
- [ ] **8. Follow a claim to its proof.** Click a statement in the answer. A thread connects it to the cited passage on the bench; the claim inspector shows the verdict ladder (scope, value, affirmation, commitment). Click *This proves it* to record the check.
- [ ] **9. See an unsupported claim.** *Edit answer*, add "We are ISO 27001 certified.", save. The sentence gets a wavy underline, the thread becomes a dashed "no source" stub, and Checks shows "Blocks approval".
- [ ] **10. Fix it.** Remove the sentence and save: a new revision. *History* compares revisions word by word.
- [ ] **11. Approve.** *Approve revision N…*: the dialog quotes the exact text and fingerprint and says what approval records and what it does not establish. Tick any blockers. The seal stamps in. Edit again and the seal is gone for the new revision.
- [ ] **12. Draft many.** In the question rail, *Draft many questions…*, *From evidence (no AI)*, *Unanswered only*. Pause and resume it; approved answers are never touched.
- [ ] **13. Deliver.** In Delivery, read the package preview (blanks show why). Switch to *Everything, marked DRAFT* and see the watermark. Under *Export*, choose *Completed copy of the client's workbook*; under *History* the fidelity check passes.

### Also worth trying

- Question **B.4** shows **Sources conflict**: 48 hours against 72 hours, side by side.
- Settings → *AI and privacy*: choose OpenRouter. Attest stays in Private mode and says "Not ready"; turning on Connected mode shows the disclosure first. **Do not enter a real key unless you intend to use it.**
- Settings → *Backups*: *Create backup now*, then *Verify*.
- Knowledge → *Import sources* with a scanned (image-only) PDF: it is reported as having no text layer, with what to do, and is never treated as evidence.
- Knowledge → *Replace file* on a cited source: approvals that relied on it are revoked.

## Acceptance checklist

- [ ] The app runs locally on 127.0.0.1 with no account and no internet connection
- [ ] Every step of the walkthrough works without any model and without an API key
- [ ] The privacy pill shows **Private mode**; nothing is sent anywhere unless Connected mode is enabled and a request is confirmed
- [ ] Unsupported and conflicting evidence is visible and is never silently answered
- [ ] Approval applies to an exact revision and is revoked by edits and by source changes
- [ ] No page scrolls as a whole on a laptop or tablet; panes scroll instead
- [ ] The exports open in Excel and Word or Pages, and the write-back copy keeps the original layout
- [ ] Your data folder is outside the repository (shown on the Workspaces screen)

## Session 03 final acceptance checklist (0.3.0-rc.1)

Status key: **Auto** = covered by an automated test that passed in the final `verify --full` run. **Done** = performed and checked in this session (how is stated). **Not performed** = not done, with the reason. Nothing unperformed is marked as passed.

| # | Check | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Open the application without an AI key | Auto | `e2e/workflow.spec.ts` (no AI configured) |
| 2 | Create a fictional workspace | Auto | e2e `openSample`; `server/test/workflow.test.ts` |
| 3 | Import knowledge | Auto | e2e; `workflow.test.ts`; eval ingestion |
| 4 | Import a questionnaire | Auto | e2e; eval extraction on 4 sets |
| 5 | Correct extracted questions | Auto | `integrity.test.ts` (edit, split, merge, reorder, remove, restore); phone Intake e2e (type change) |
| 6 | Search evidence locally | Auto | e2e search; `disagreements.test.ts` |
| 7 | Configure a provider securely | Auto | e2e mock (session key never shown); Keychain via stdin (`openrouter.test.ts`, mocked runner) |
| 8 | Reject paid models | Auto | `freeonly.test.ts`, `openrouter.test.ts` (mock); the live catalogue check refused nothing that was free |
| 9 | Reject unknown-price models | Auto | `freeonly.test.ts` (`free_check_failed`, unpublished and variable prices) |
| 10 | Reject incompatible privacy routing | Auto + Done | `freeonly.test.ts` (no ZDR endpoint is refused); live metadata on 2026-12-11: two real free models correctly reported as having no ZDR endpoint |
| 11 | Preview outbound evidence | Auto | `e2e/openrouter-mock.spec.ts` |
| 12 | Perform real free inference if eligible | Done | 22 successful requests to `meta/muse-ember-1.1:free` on fictional data (`docs/REAL-MODEL-EVALUATION.md`) |
| 13 | Validate structured output | Auto + Done | Mock tests; real model 22/22 valid after two fixes found by the real run |
| 14 | Resolve citations | Auto | eval: 100% of citations resolve on every set |
| 15 | Inspect claim-level evidence | Auto | e2e claim thread and verdict ladder |
| 16 | Detect unsupported certifications | Auto | eval traps; `injection.test.ts` |
| 17 | Detect product-swapped claims | Auto | `scope-swaps.test.ts` |
| 18 | Detect tier-swapped claims | Auto | `scope-swaps.test.ts` |
| 19 | Detect region-swapped claims | Auto | `scope-swaps.test.ts` (both brief examples) |
| 20 | Detect numeric and unit mismatches | Auto | `scope-swaps.test.ts`, eval traps |
| 21 | Surface genuine contradictions | Auto | e2e conflict test; `disagreements.test.ts` |
| 22 | Avoid false conflicts caused by scope differences | Auto | `disagreements.test.ts` (7-day Standard vs 90-day Enterprise) |
| 23 | Preserve correct abstention | Auto | eval abstention; confirmation-only drafts cannot be approved |
| 24 | Edit a draft | Auto | e2e |
| 25 | Approve the exact revision | Auto | e2e; `integrity.test.ts` |
| 26 | Revoke approval after editing | Auto | e2e; `integrity.test.ts`; eval approval integrity |
| 27 | Revoke affected approvals after source changes | Auto | `integrity.test.ts` (replacing a cited source) |
| 28 | Resume interrupted batch work | Auto | `batch.test.ts` (restart recovery) |
| 29 | Cancel batch work | Auto | `batch.test.ts` |
| 30 | Enforce the request budget | Auto | `freeonly.test.ts` (retries counted) |
| 31 | Reject paid fallback | Auto | requests carry no `models` list and `max_price` 0 (`openrouter.test.ts`); free re-check per batch item |
| 32 | Export approved responses | Auto | e2e; `integrity.test.ts` |
| 33 | Preserve original XLSX documents | Auto | `integrity.test.ts`; eval write-back `originalUnchanged` |
| 34 | Generate and restore a backup | Auto | `backup.test.ts`, `backup-stream.test.ts` |
| 35 | Exclude credentials from backups | Auto | `openrouter.test.ts` (the fake key is absent from database and backup) |
| 36 | Private mode makes no external requests | Auto | `openrouter.test.ts`, `freeonly.test.ts` (no transport call in Private mode) |
| 37 | No owner data transmitted | Done (by procedure) | All OpenRouter traffic came from the isolated trial server with fictional workspaces only; outbound previews were checked for canary leaks (none); the owner's data folder was only backed up, migrated and served locally |
| 38 | No model downloads | Done | No Ollama pull or start, and no model or embedding download in the session |
| 39 | Reported inference cost is zero where available | Done | `usage.cost` was 0 on every successful response; OpenRouter's lifetime usage for the key was unchanged ($0.19134955 before and after) |
| 40 | No expenditure authorised or initiated | Done | Free-only checks passed before each request; no paid endpoint called; no purchase; reported cost $0 |
| 41 | Supported desktop and tablet viewports | Auto | `layout-a11y.spec.ts` at 7 sizes (Chromium, WebKit) |
| 42 | Mobile Intake | Auto | `layout-a11y.spec.ts` at 390 and 320 px |
| 43 | Keyboard navigation | Auto | e2e keyboard test |
| 44 | Accessibility | Auto (automated only) | axe at 1440 and 1024 on populated screens; no full conformance claim; Safari with VoiceOver not tested |
| 45 | Complete regression tests | Auto | Final counts in `docs/HANDOVER.md` |
| 46 | Independent evaluation | Done | `docs/EVALUATION.md`, Session 03 (target not met; reported) |
| 47 | Product film playback | Done | Decoded end to end with ffmpeg and played in Chromium; see `docs/HANDOVER.md` |
| 48 | Static showcase | Done | Served locally; zero external requests, no console errors, no sideways scroll at 1440 or 390 |
| 49 | Release artifact checksums | Done | `shasum -a 256 -c SHA256SUMS` in the release folder |
| 50 | Git authorship | Done | Every Session 03 commit is by Sparsh Sunil Naik (checked by the push hook and `git log`) |
| 51 | No AI attribution | Done | Push hook; `git log` search |
| 52 | Remote main matches the final verified commit | Done | `docs/HANDOVER.md` |

## Sessions 04 and 04.1 (0.3.0-rc.3)

| # | Item | Status | How to check |
| --- | --- | --- | --- |
| 53 | Files-first start, one import list, Resume | Done | First screen → **Start with your files**; reload → **Resume** |
| 54 | Review queue, find (`/`), next unresolved (`n`), **Approve and next** only for fully supported answers | Done | Answers; `docs/UX-RESULTS.md` |
| 55 | Undecided Yes/No, team notes and placeholders cannot be approved; partial support and changed evidence need the dialog | Done | Server tests `server/test/integrity.test.ts`; try approving "TBD" |
| 56 | Client submission contains questions and approved answers only | Done | Export → Client submission; tests `server/test/exports-s041.test.ts` (17 kinds of internal content, every format) |
| 57 | Evidence package contains only the citations you tick | Done | Export → Evidence package → Select evidence |
| 58 | Internal review package is labelled INTERNAL and marks drafts | Done | Export → Internal review |
| 59 | A completed workbook that fails its integrity check is not created | Done | Forced-failure test in `server/test/exports-s041.test.ts` |
| 60 | Verification tiles never look green under a "Not supported" verdict | Done | `web/src/lib/verdict.test.ts`; select an unsupported statement |
| 61 | Names and edited question fields are checked before client exports; the client's own wording is not flagged | Done | `server/test/exports-s041.test.ts` (metadata) |
| 62 | Test runs leave no temporary folders; old test folders cleaned safely | Done | `node scripts/clean-test-temp.mjs` (dry run) |
| 63 | No real AI requests, model downloads or spending in Sessions 04 and 04.1 | Done | `docs/SESSION-04-CHECKPOINTS.md`, `docs/SESSION-04.1-CHECKPOINTS.md` |
| 64 | Engineering frozen; status internal beta / assisted human-reviewed workflow | Done | `PROJECT-STATUS.md` |
