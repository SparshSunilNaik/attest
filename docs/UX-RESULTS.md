# UX results (Session 04)

**What this is:** the same 20 scripted walkthroughs as [UX-BASELINE.md](UX-BASELINE.md), run on the Session 04 build with the same counting rules (`scripts/ux/lib.mjs`), the same fictional data and the same end states, plus a reviewer-session measurement run on both builds. Scripted by the developer with Playwright; **not research with real users**. Machine timings are not human task times.

Reproduce: `pnpm build && node scripts/ux/make-pack.ts && node scripts/ux/journeys-final.mjs && node scripts/ux/compare.mjs docs/ux/baseline-measurements.json docs/ux/final-measurements.json`. Raw data: `docs/ux/baseline-measurements.json`, `docs/ux/final-measurements.json`, `docs/ux/session-*.json`.

**Interactions** = clicks + inputs + keyboard shortcuts. A decision is a property of a click or input and is not counted twice. No journey was dropped or re-scoped; each takes the most direct route its build offers, as in the baseline.

## Twenty journeys

| Journey | Interactions before → after | Dialogs before → after | Screens before → after | Completed |
| --- | --- | --- | --- | --- |
| 1. First launch | 1 → 1 | 0 → 0 | 0 → 0 | yes → yes |
| 2. Create a workspace | 3 → 2 | 0 → 0 | 1 → 1 | yes → yes |
| 3. Import one knowledge document | 5 → 5 | 1 → 1 | 0 → 0 | yes → yes |
| 4. Import multiple knowledge documents (21, five classifications) | 24 → 14 | 5 → 1 | 0 → 0 | yes → yes |
| 5. Find evidence | 3 → 2 | 0 → 0 | 1 → 1 | yes → yes |
| 6. Import a questionnaire | 6 → 5 | 0 → 1 | 1 → 1 | yes → yes |
| 7. Correct an extracted question | 3 → 3 | 0 → 0 | 0 → 0 | yes → yes |
| 8. Prepare an answer manually | 5 → 5 | 0 → 0 | 1 → 1 | yes → yes |
| 9. Generate an answer with the mock provider | 5 → 5 | 1 → 1 | 1 → 1 | yes → yes |
| 10. Inspect supporting evidence | 5 → 5 | 0 → 0 | 0 → 0 | yes → yes |
| 11. Resolve contradictory evidence | 10 → 5 | 1 → 0 | 3 → 0 | yes → yes |
| 12. Review an unsupported answer | 5 → 5 | 0 → 0 | 0 → 0 | yes → yes |
| 13. Edit an answer | 3 → 3 | 0 → 0 | 0 → 0 | yes → yes |
| 14. Approve a response | 2 → 3 | 1 → 0 | 0 → 0 | yes → yes |
| 15. Navigate a large questionnaire (find D.27 of 120) | 9 → 2 | 0 → 0 | 0 → 0 | yes → yes |
| 16. Export reviewed answers | 3 → 2 | 0 → 0 | 1 → 1 | yes → yes |
| 17. Resume interrupted work (unsaved edit, then reload) | 6 → 5 | 0 → 0 | 2 → 2 | yes → yes |
| 18. Configure a mock AI provider | 8 → 8 | 1 → 1 | 1 → 1 | yes → yes |
| 19. Recover from an import failure | 5 → 5 | 1 → 1 | 1 → 1 | yes → yes |
| 20. Return to an existing project after restarting | 1 → 1 | 0 → 0 | 1 → 1 | yes → yes |
| **All 20** | **112 → 86 (−23%)** | **11 → 6 (−45%)** | **14 → 11 (−21%)** | |

Clicks 92 → 60; inputs 19 → 24; keys 1 → 2; decisions 10 → 15.

### Against the targets

| Target | Result | Met? |
| --- | --- | --- |
| At least 30% fewer avoidable interactions | 23% fewer interactions in total across the 20 journeys (112 → 86); 51% fewer in the reviewer session (39 → 19) | **Not met on the 20 journeys.** Met on the repeated-review measurement. The 20-journey total counts every interaction, avoidable or not; no separate "avoidable" classification was applied after seeing the data. |
| At least 40% fewer unnecessary dialogs | 45% fewer dialogs (11 → 6); reviewer session 10 → 0 | Met |

Where the remaining interactions are: journey 4 still needs 9 type choices for files whose names give no hint (they stay Unreviewed rather than being guessed); journeys 9 and 18 (AI drafting and setup) are unchanged because their confirmations are deliberate privacy gates; journey 14 rises by one because the reviewer name is now entered at the first approval instead of at workspace creation; journeys 3, 7, 8, 10, 12, 13, 19 and 20 were already short.

Inputs rose (19 → 24) because per-file type choices in journey 4 are select changes where the baseline used radio clicks in five separate dialogs.

## Experienced-reviewer session

20 consecutive questions of the 120-question pack (22 documents), each already drafted from evidence (set up through the API, not counted, identical for both builds). A question is approved in **both** builds only if the final build offers direct approval for it (every statement backed by current evidence, nothing to confirm); the others are skipped with the same key in both. Both builds approved the same 10 answers: A.1–A.5, A.11–A.14, A.18.

| Build | Interactions | Clicks | Keys | Dialogs | Machine time |
| --- | --- | --- | --- | --- | --- |
| Baseline (`207e61a`) | 39 | 20 | 19 | 10 | 13.5 s |
| Session 04 | 19 | 10 | 9 | 0 | 10.9 s |

## Defects found by measuring

- The final walkthrough's journey 17 showed that a kept draft was not restored on an unanswered question (fixed in `810ac7d`, now covered by an e2e test).
- The reviewer session showed the approval confirmation disappearing as "Approve and next" moved on (fixed in `d40be76`).
- A leftover server once answered a baseline session run; the harness now refuses an occupied port and both sessions were re-run on clean servers.

## Acceptance walkthroughs

- **First-time user** (journeys 1–8 and 16 on an empty install): files-first and named-workspace starts both reach a populated vault and an extracted 120-question questionnaire; the next step is offered after each stage (import results → "Check the questions" → "Start answering" → "Download the completed workbook").
- **Experienced user** (22 documents, 120 questions): review queue, find (`/`), next unresolved (`n`), approve and next, in-place conflict resolution and kept drafts, measured above.
- Not claimed: human usability validation, task-time improvements for people, or accessibility conformance (see the accessibility section of the checkpoint register for what was actually tested).
