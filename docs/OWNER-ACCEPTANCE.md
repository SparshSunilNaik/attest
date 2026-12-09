# Owner acceptance

Everything in the sample is fictional. "Velloran Software", "Brackenmoor Logistics" and every person, product and figure are invented.

## Start

```bash
pnpm install && pnpm build && pnpm start      # http://127.0.0.1:4317
```

To try it without touching your normal data, run `ATTEST_DATA_DIR=/tmp/attest-demo pnpm start`.

## Walkthrough (about 10 minutes)

Tick each step as you go.

- [ ] **1. Open a sample company.** On Home, choose *Open the sample company*. Eight sources are indexed within seconds.
- [ ] **2. Inspect its knowledge.** In Knowledge:
  - Open *Data Retention Policy v2.0* and note that it is marked **Superseded**.
  - Open *Information Security Policy* and see page labels next to each passage.
  - Search for "breach notification", click a result, and the source opens at the highlighted passage.
  - Click *Show query diagnostics* to see the terms, synonyms, the FTS expression and the ranks.
- [ ] **3. Import a questionnaire.** In Intake, create a project and choose *Use the sample questionnaire*. You can also choose *Import questionnaire* and pick `fixtures/corpus/velloran/questionnaires/brackenmoor-vendor-security-questionnaire.xlsx`.
- [ ] **4. View the extracted questions.** You should see 30 questions. The hidden "Scoring" sheet and the Instructions sheet were skipped, and that is stated. Section headings are listed under *Check what was left out*. Try editing, splitting or reordering a question; the edit history records it.
- [ ] **5. Choose a question.** Click *Open Response Studio*, then use J and K to move between questions.
- [ ] **6. See the retrieved evidence.** The right-hand pane shows "What the knowledge vault says". Each passage carries its authority, location and age, and a label such as "Can support an answer" or "Related — not proof on its own".
- [ ] **7. Draft an answer.** Click *Draft from evidence (no AI)*. *Draft with local model* stays disabled while Ollama has no model, and the reason is shown.
- [ ] **8. Inspect the cited passages.** Click a citation number in the answer. The source opens at the cited passage.
- [ ] **9. See an unsupported-claim warning.** Edit the answer, add "We are ISO 27001 certified.", and save. The sentence gets a wavy red underline, and Checks shows "Blocks approval".
- [ ] **10. Edit the answer.** Remove the sentence and save. You get a new revision; History lets you compare revisions word by word.
- [ ] **11. Approve the revision.** Click *Approve revision N*. If any blockers remain, tick each acknowledgement. The cobalt seal appears with the revision, date, reviewer and hash. Edit again and the seal disappears for the new revision.
- [ ] **12. Export the reviewed responses.** In Delivery:
  - Check *Left blank*, *Evidence gaps* and *Included with blockers*.
  - Choose *Completed copy of the client's workbook*. Under *Recent exports*, the fidelity check should pass.
  - Switch to *Draft*, export a CSV, and check that the file name starts with `DRAFT-`.

### Also worth trying

- Question **B.4** (breach notification) shows **Sources conflict**: 48 hours against 72 hours, quoted side by side.
- Question **C.6** (annual penetration tests) is "Not enough evidence". The 2024 approved answer says "Yes", but it is not current proof.
- Settings → Backups: *Create backup now*, then *Verify*.
- Knowledge → *Replace file* on a cited source. Approvals that relied on it are revoked, and the answer shows "Needs review again".

## Acceptance checklist

- [ ] The app runs locally on 127.0.0.1 with no account and no internet connection
- [ ] Every step of the walkthrough works without a local model
- [ ] Unsupported and conflicting evidence is visible and is never silently answered
- [ ] Approval applies to an exact revision and is revoked by edits and by source changes
- [ ] The exports open in Excel and Word or Pages, and the write-back copy keeps the original layout
- [ ] Your data folder is outside the repository (Settings shows its path)
