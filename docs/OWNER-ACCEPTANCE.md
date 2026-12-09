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
