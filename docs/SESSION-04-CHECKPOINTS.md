# Session 04 checkpoint register

Session 04 ("Project Effortless") refines interaction and wording without changing the visual identity, the evidence rules or the evaluation expectations. Each row is a commit. Rows were checked with typecheck and unit tests at the time; browser tests (Chromium) were run per batch as noted. **The full gate** (`node scripts/verify.mjs --full`: typecheck, unit and integration tests, all evaluation sets, production build, Chromium and WebKit browser tests in a clean worktree) runs on the release-candidate commit before pushing; its result is recorded at the end.

## Baseline (2026-12-11)

| Item | Value |
| --- | --- |
| Starting commit | `fd1eb9c` (Session 03 final, 0.3.0-rc.1), pushed after `verify --full` |
| Git identity | Sparsh Sunil Naik (local config); hooks via `core.hooksPath=.githooks` |
| UX baseline | 20 scripted walkthroughs on `fd1eb9c`'s interface: 112 interactions, 11 dialogs, 14 screen changes ([UX-BASELINE.md](UX-BASELINE.md)) |
| Benchmark | Session 03 figures: retrieval p50 3.3 ms / p95 9.3 ms (18,152 passages); Studio open p50 5.4 ms; draft 500 (no AI) 3,327 ms |
| Owner data | `~/Library/Application Support/Attest` (schema 4) not opened or modified during development. Session 04 has **no schema change**. |
| Testing data | Isolated temporary data folders with fictional data only (Larkspur pack, Velloran sample). No real AI provider, no API key, no network requests beyond 127.0.0.1. |

## Checkpoints

| # | Commit | Change |
| --- | --- | --- |
| 1 | `207e61a` | docs(ux): Session 04 usability baseline: 20 scripted walkthroughs with measured interaction counts |
| 2 | `0cbd073` | fix(review): a confirmation request followed by remarks is never approvable |
| 3 | `83ed20a` | feat(ui): toasts can carry an Undo action; plain confirmations clear when you change screen |
| 4 | `0729a92` | feat(studio): review by exception, question search, approve-and-next, drafts kept on this device |
| 5 | `79e3e57` | feat(workflow): one import for knowledge and questionnaires, drag and drop, resume, task-named areas |
| 6 | `792f515` | feat(export): recommended export in one click (completed workbook when possible); exclusions grouped by reason |
| 7 | `da5abc6` | feat(settings): advanced AI limits and the optional embedding model behind disclosures |
| 8 | `cd098a6` | test: Session 04 queue, placeholder, summary and import-suggestion tests; e2e updated for direct and dialog approval |
| 9 | `4d00370` | feat(studio): footer fits at 1024 px; review an unreviewed source where it is cited; no-evidence questions lead with writing |
| 10 | `1d402cc` | feat(ui): keyboard shortcut list on ?; remaining area names follow the workflow (Export) |
| 11 | `871dff6` | feat(import): older versions in the same batch suggested as superseded; select rows and set their type together |
| 12 | `810ac7d` | fix(studio): restore a kept draft on unanswered questions too; e2e covers leave, reload and Resume |
| 13 | `d40be76` | fix(ui): keep the approval confirmation visible when 'Approve and next' moves to the next question |
| 14 | `9d13c59` | feat(import): import a questionnaire straight from the empty Questionnaire area; Import files also in the document reader |
| 15 | `ac986a8` | test(ux): final walkthroughs (same 20 tasks and counting rules), reviewer-session measurement on both builds, comparison |
| 16 | `12ff4d1` | fix(a11y): workspace list is a labelled region only when it has items; axe and no-scroll checks for first launch, every empty area, the import tray and the shortcut list |
| 17 | `b6ef52c` | perf(bench): time the review-queue question list; skip confirmation-only drafts when approving (they are refused by design) |
| 18 | `8927d6b` | docs(ux): friction audit (P0–P3 with repro, safety and acceptance per finding) and before/after results, including the missed interaction target |
| 19 | `dfe7afc` | docs: user guide, design system interaction model and skills record for Session 04 |
| 20 | `75815f6` | fix(ui): no '0 of 0 statements' on confirmation-only drafts; identical toasts shown once; first launch offers each start once |
| 21 | `c124173` | docs(showcase): Session 04 screenshots from the fictional sample (reproducible capture script); showcase and film follow the renamed areas and direct approval |
| 22 | `c44a0e8` | fix(review): server refuses undecided Yes/No, team notes and placeholders; partial support needs explicit acknowledgement |
| 23 | `459e7d9` | fix(studio): one-click approval only for fully supported answers; choose Yes/No in place; dialog confirms weak statements and partial support; batch drafting restored; keyboard focus kept |
| 24 | `d065b16` | fix(export): approved-but-weak answers are listed as in the file, not as left out; ask for the company name before exporting from a provisional workspace; draft Yes/No rows always marked; sample questionnaire in one click |
| 25 | `e62ca3d` | test(ux): re-measured after the review fixes: 112 → 87 interactions, 11 → 6 dialogs; reviewer session 45 → 23 with no dialogs |
| 26 | `6708d56` | docs: final independent review findings (R1–R16) with status; design audit round 4 |
| 27 | `f0493d9` | test(e2e): undecided Yes/No is never offered for approval; choosing Yes in place saves a new revision |
| 28 | `534779d` | fix(review): 'needs confirmation' label never approvable or exported for any question type; reworded team notes and placeholders caught; every draft cell marked; company name required for every export |
| 29 | `101d8f1` | fix(ui): focus kept after the review dialog and Yes/No choices; Questionnaire map not a tab trap; approval toasts name the question and replace older ones; certification status in words; Check count includes answers in the file that are not fully backed |
| 30 | `74fbfa8` | fix(review): two-tier note detection, stale evidence and approved-only JSON (third independent check) |

## Verification log

| When | What ran | Result |
| --- | --- | --- |
| After #8 | Unit tests; Chromium e2e (14) | 161 passed; 14 passed |
| After #11 | Unit tests; Chromium e2e (14) | 162 passed; 14 passed (one layout test updated because "Write it myself" is now the primary action on a question without evidence) |
| After #15 | Final walkthroughs (20 journeys) and reviewer session on both builds | All 20 completed in both builds; see [UX-RESULTS.md](UX-RESULTS.md). Two defects found and fixed (#12, #13) |
| After #17 | `pnpm eval` (corpus); `pnpm bench` | Integrity gates all passed; zero metric differences from the last Session 03 corpus run. Bench within noise of Session 03; 5% of synthetic drafts are now refused as confirmation-only (by design) |
| After #20 | Unit tests; Chromium e2e (16) | 163 passed; 16 passed |
| After #21 | WebKit e2e (16) | 16 passed |
| After #24 (review fixes) | Unit tests; Chromium e2e; `pnpm eval`; `pnpm bench` | 165 passed; 16 passed; integrity gates all pass, stored evidence and claim metrics unchanged. The harness now expects undecided Yes/No, team-note and placeholder drafts to be **refused** (as it already did for confirmation-only drafts) and acknowledges partial support explicitly, so its export check approves fewer sample answers (Velloran write-back 20/29 → 13/29). No expected evidence state, citation or claim outcome was changed. Bench approves 70/100 and 350/500 synthetic drafts (the rest are refused by design) |
| After #26 | Re-measured walkthroughs and reviewer session | 112 → 87 interactions; 11 → 6 dialogs; session 45 → 23, 10 → 0 dialogs |
| After #27 | WebKit e2e (16); new Yes/No e2e test | 16 passed; passed |
| After #29 (repeat-review fixes) | Unit tests; Chromium e2e (17); WebKit e2e (17); `pnpm eval` | 187 passed; 17 passed; 17 passed; gates pass, stored metrics unchanged from Session 03 |
| After #30 (round-3 fixes) | Unit tests; Chromium e2e (17); `pnpm eval`; walkthroughs and reviewer session re-run | 220 passed; 17 passed; gates pass, 0 stored-metric differences from the last Session 03 run; 112 → 87 interactions, 11 → 6 dialogs, session 45 → 23 (unchanged) |

## Release

| Item | Value |
| --- | --- |
| Verified commit | `2a4251e` (tree `f4b4da55c2`): `node scripts/verify.mjs --full` passed (frozen offline install, typecheck, unit and integration tests, evaluation integrity gates, production build, Chromium and WebKit browser tests in an isolated worktree) and was pushed to `origin/main` (`fd1eb9c..2a4251e`) |
| Release candidate | `release-artifacts/rc/attest-0.3.0-rc.2/` (git-ignored): 56 files, `shasum -a 256 -c SHA256SUMS` all OK; BUILD-INFO.json records commit, tree and verification. `attest-0.3.0-rc.1/` preserved and still passes its checksums |
| Film and showcase | Re-recorded for the renamed areas and direct approval (`release-artifacts/film/`, `release-artifacts/showcase/`); rc.1 versions kept in `release-artifacts/film-0.3.0-rc.1/` and `release-artifacts/showcase-0.3.0-rc.1/` |
| Owner data | App on 4317 stopped; backup `attest-2026-12-11T19-25-20-432Z.attest-backup.zip` created with the CLI and verified (integrity ok, schema 4); contents not opened. No migration (schema unchanged) |
| Owner app | Restarted on the rc.2 build at http://127.0.0.1:4317 (`node server/src/main.ts --static dist`), Private mode, provider none |

## Incidents

- **Leftover servers.** A timed-out browser-test run left its test servers running; a later measurement run briefly reached a leftover server. The leftovers were stopped (the owner's app on port 4317 was not touched), the UX harness now refuses an occupied port, and every measurement was re-run on clean servers.
- **Dependencies removed by a worktree cleanup.** The baseline measurement used a temporary git worktree whose `node_modules` was a symlink to the project's; removing the worktree with `--force` deleted part of the project's `node_modules`. Restored with `pnpm install --frozen-lockfile --offline` (local store only, no download); typecheck, unit tests and build were re-run afterwards. Tracked files were unaffected.
- **Second dependency incident, and its cause.** The re-measurement extracted the baseline commit into a scratch folder with the same `node_modules` symlink. Running `pnpm build` there made pnpm relink the shared `node_modules` relative to the scratch folder, so the project's package links pointed into it (this is the likely cause of the first incident as well). Found when a script could not load Playwright; `node_modules` was moved aside and reinstalled offline from the local store, no links to the scratch folder remained, and typecheck, the 165 unit tests and the build were re-run. Rule adopted: never share `node_modules` with another checkout.
