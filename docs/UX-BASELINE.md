# UX baseline (Session 04)

**What this is:** scripted usability walkthroughs of the Session 03 interface (`fd1eb9c`), run by the developer with Playwright against the production build on an isolated, temporary data folder with fictional data. **It is not research with real users**, and the timings are machine timings, not human task times. Every number below is measured by `scripts/ux/journeys-baseline.mjs`; the counting rules are in `scripts/ux/lib.mjs` and are identical for the final run.

Data: the fictional *Larkspur Analytics* pack (`scripts/ux/make-pack.ts`: 22 knowledge documents in five classifications and a 120-question XLSX in four sections, with tiers, regions, a genuine conflict and a superseded policy). Journeys 9 and 18 use the fictional sample company on a server whose AI provider is a local mock; no external request is made.

Counting rules: *click* = pointer click on a control; *input* = typed text, file choice or select change; *decision* = a choice between alternatives; *key* = keyboard shortcut; *dialog* = a modal or sheet that opened; *screen* = a change of main area or opened document; *waiting* = measured time waiting for the application.

## Results

| Journey | Clicks | Inputs | Decisions | Keys | Dialogs | Screens | Waiting (s) | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1. First launch | 1 | 0 | 0 | 0 | 0 | 0 | 0.0 | completed |
| 2. Create a workspace | 1 | 2 | 0 | 0 | 0 | 1 | 0.0 | completed |
| 3. Import one knowledge document | 4 | 1 | 1 | 0 | 1 | 0 | 1.3 | completed |
| 4. Import multiple knowledge documents (21, five classifications) | 19 | 5 | 4 | 0 | 5 | 0 | 1.3 | completed |
| 5. Find evidence | 2 | 1 | 0 | 0 | 0 | 1 | 0.0 | completed |
| 6. Import a questionnaire | 4 | 2 | 0 | 0 | 0 | 1 | 1.3 | completed |
| 7. Correct an extracted question | 2 | 1 | 1 | 0 | 0 | 0 | 0.0 | completed |
| 8. Prepare an answer manually | 4 | 1 | 0 | 0 | 0 | 1 | 0.0 | completed |
| 9. Generate an answer with the mock provider | 5 | 0 | 1 | 0 | 1 | 1 | 0.0 | completed |
| 10. Inspect supporting evidence | 5 | 0 | 0 | 0 | 0 | 0 | 0.0 | completed |
| 11. Resolve contradictory evidence | 10 | 0 | 1 | 0 | 1 | 3 | 0.0 | completed |
| 12. Review an unsupported answer | 4 | 1 | 0 | 0 | 0 | 0 | 0.0 | completed |
| 13. Edit an answer | 2 | 1 | 0 | 0 | 0 | 0 | 0.0 | completed |
| 14. Approve a response | 2 | 0 | 0 | 0 | 1 | 0 | 0.0 | completed |
| 15. Navigate a large questionnaire (find D.27 of 120) | 9 | 0 | 0 | 0 | 0 | 0 | 0.0 | completed |
| 16. Export reviewed answers | 3 | 0 | 0 | 0 | 0 | 1 | 0.0 | completed |
| 17. Resume interrupted work (unsaved edit, then reload) | 5 | 1 | 0 | 0 | 0 | 2 | 0.0 | completed |
| 18. Configure a mock AI provider | 5 | 2 | 2 | 1 | 1 | 1 | 0.0 | completed |
| 19. Recover from an import failure | 4 | 1 | 0 | 0 | 1 | 1 | 0.0 | completed |
| 20. Return to an existing project after restarting | 1 | 0 | 0 | 0 | 0 | 1 | 0.0 | completed |
| **Total** | **92** | **19** | **10** | **1** | **11** | **14** | | |

## Where friction appeared

Recorded while scripting each journey (the walkthrough script contains the same notes):

- **J1 Next action unclear:** Home offers "New company workspace" and "Open the sample company"; nothing says documents can be dropped or what a workspace is for.
- **J1 Forced decision:** A workspace must be created (and named) before anything can be imported.
- **J2 Repeated or premature entry:** Products and tiers are asked for up front although the documents name them.
- **J4 Repeated or premature entry:** One authority per dialog: five dialog rounds to classify 21 files correctly.
- **J5 Context lost:** Opening a result replaces the shelf with the reader; the search panel stays but the list position is lost.
- **J6 Repeated or premature entry:** A questionnaire must be created and named before its file can be chosen; the file name already says what it is.
- **J8 Possible user mistake:** Leaving the question before pressing Save revision discards the typed answer.
- **J11 Context lost:** Resolving a conflict means leaving the question for the vault, finding the source, editing it in a dialog and finding the question again.
- **J12 Terminology:** Reasons use internal terms such as "certification_unsupported", "lexical_only" and "scope not stated".
- **J14 Avoidable dialog:** Approval always opens a dialog, even with no blockers; there is no "approve and go to next".
- **J15 Unnecessary effort:** No question search or section jump: the list is paged ten at a time.
- **J17 Data loss:** The unsaved answer text was lost.
- **J18 Overload:** Basic setup shows spending limits, timeouts, context budget and privacy toggles at once.
- **J19 Recovery difficulty:** The failure appears on a document card; recovery (replace or delete) is inside the document view.
- **J20 Continuity:** After a restart the app opens on Workspaces; the last question is not restored.

## Per-journey observations not captured by counts

- **Waiting:** imports and extraction of the 120-question workbook took about 1–2 s each on this machine; no journey was dominated by waiting.
- **Points where the next action is unclear:** first launch (J1); after importing knowledge (no hint to import a questionnaire next); after extraction ("Answer in Response Studio" is the only route onward); after approving (no "next" action); after export (no follow-up).
- **Context loss:** opening a search result (J5); resolving a conflict (J11, 3 screen changes); leaving an unsaved edit (J8, J17).
- **Potential mistakes:** classifying documents (one authority for a whole batch, so mixed batches are either misclassified or need several rounds); unsaved answers lost on navigation; a reviewer name must be entered before anything can be approved.
- **Recovery difficulty:** a failed import is shown on its card; recovery is inside the document view (J19).
