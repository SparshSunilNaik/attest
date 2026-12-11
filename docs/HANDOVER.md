# Handover (Session 04.1, 2026-12-12)

**Version 0.3.0-rc.3, the final local release candidate. Engineering frozen — internal beta / assisted human-reviewed workflow.** See `PROJECT-STATUS.md` for the freeze record, limitations, priorities and conditions for any commercial release.

## Session 04.1 (closing session)

- **Exports have a purpose** (`docs/EXPORTS.md`): the default *client submission* holds the client's questions and approved answers only; the *evidence package* adds only the citations you tick; the *internal review package* holds everything, labelled INTERNAL. The server enforces this for every format.
- **A completed workbook that fails its integrity check is not created**; nothing is listed or downloaded, and your answers are untouched.
- **Verification tiles** no longer look green under a "Not supported" verdict; a sentence explains why individual checks passed but the statement is not established.
- **Names and question fields you typed or edited** are checked for notes and placeholders before a client export; the client's own wording is never flagged.
- **Temporary test folders:** 1,385 leftovers (953 MB) removed safely; test runs now clean up after themselves (`scripts/clean-test-temp.mjs`).

## Session 04 (usability), for reference

- The areas are named for the work: **Knowledge → Questionnaire → Answers → Export**. Press `?` for keyboard shortcuts.
- **One import** for everything, by button or by dropping files: each file gets its own type (Unreviewed until you choose; suggestions only on request), and a client questionnaire in the batch becomes a questionnaire.
- **Answers:** a review queue (Not started, Ready to review, Missing evidence, Conflicting sources, Needs clarification, Approved), find (`/`), next unresolved (`n`), **Approve and next** for answers whose every statement is backed by current evidence (anything flagged still needs the dialog), drafts kept on this computer until saved, conflicts and unreviewed sources resolved where they appear, plain explanations of every check, and "Waiting on" for expert requests.
- **Export:** one button for the completed workbook.
- **Resume** returns to where you last worked.
- Fixed a P0 found in the audit: a draft that only asks for confirmation could be approved when followed by a remark. It cannot now (server and UI).

Measured on scripted walkthroughs with fictional data (not research with real users): dialogs −45% (target met), interactions −22% across 20 tasks (target −30% **not met**), and −49% interactions with no dialogs in a 20-question review session. Details: `docs/UX-RESULTS.md`; audit: `docs/UX-FRICTION-AUDIT.md`; register: `docs/SESSION-04-CHECKPOINTS.md`.

## Where everything is

| Item | Location |
| --- | --- |
| Running application (your data, Private mode) | http://127.0.0.1:4317 |
| Isolated real-model trial instance (fictional data only) | Not running in Session 04 (no real requests were made); restart with `.data/run-trial.sh` (port 4330), data in `.data/model-trial` (git-ignored) |
| Real-model evaluation results | `docs/REAL-MODEL-EVALUATION.md` (39 real requests to one free model on fictional data, $0 reported); harness `eval/real-model/run.ts`; sanitised reports in `eval/real-model/reports/` |
| Independent evaluation results | `docs/EVALUATION.md` (Session 03); verbatim first run `docs/evaluation/final-heldout-run1-2026-12-11.txt`; after-fix run (tuning evidence) `docs/evaluation/final-heldout-after-fixes-2026-12-11.txt`; frozen set `fixtures/final/` |
| Sanitised usage report | `docs/REAL-MODEL-EVALUATION.md` (summary table) and `eval/real-model/reports/*.json` |
| OpenRouter documentation review and free-only rules | `docs/OPENROUTER-INTEGRATION.md` |
| Design audit | `docs/DESIGN-AUDIT.md` (rounds 1–4) |
| UX baseline, audit and results | `docs/UX-BASELINE.md`, `docs/UX-FRICTION-AUDIT.md`, `docs/UX-RESULTS.md`; scripts in `scripts/ux/` |
| Screenshots | Session 02: `docs/screenshots/*.png`; Session 03: `docs/screenshots/session-03/`; Session 04: `docs/screenshots/session-04/` (reproduce with `scripts/showcase/capture-screens.mjs`) |
| Product film, teaser, poster, captions, transcript | `release-artifacts/film/` (git-ignored; shows **0.3.0-rc.2**: the Export screen has since gained the evidence and internal packages); the Session 03 film is kept in `release-artifacts/film-0.3.0-rc.1/` |
| Showcase | `release-artifacts/showcase/` (static; open `index.html` through any static server); source in `showcase/`; the Session 03 build is kept in `release-artifacts/showcase-0.3.0-rc.1/` |
| Sales kit | `docs/sales/SALES-KIT.md` |
| Release candidate | `release-artifacts/rc/attest-0.3.0-rc.3/` (rc.2 and rc.1 kept alongside) |
| Checksum manifest | `release-artifacts/rc/attest-0.3.0-rc.3/SHA256SUMS` (also `release-artifacts/showcase/SHA256SUMS`) |
| Owner acceptance checklist | `docs/OWNER-ACCEPTANCE.md` (52 items, each with its status) |
| Checkpoint registers | `docs/SESSION-04.1-CHECKPOINTS.md` (closing session), `docs/SESSION-04-CHECKPOINTS.md`, `docs/SESSION-03-CHECKPOINTS.md` |
| Project status and freeze | `PROJECT-STATUS.md` |
| Export purposes | `docs/EXPORTS.md` |
| User and installation guides | `docs/USER-GUIDE.md`, `docs/INSTALL.md` |
| Your backups | `~/Library/Application Support/Attest/backups/` (Session 03 pre-migration backup `attest-2026-12-11T14-12-53-996Z.attest-backup.zip`, verified) |

## State at handover

- Git: every commit is authored and committed by Sparsh Sunil Naik, with no AI attribution; `main` = `origin/main` at the verified release commit (`docs/SESSION-04.1-CHECKPOINTS.md`).
- Tests: 250 unit and integration tests; 34 browser tests (17 Chromium, 17 WebKit); evaluation integrity gates pass with stored evidence and claim metrics unchanged from Session 03. Firefox is not tested on this machine.
- Your workspace: schema 4 (unchanged); Private mode; provider none; no key. Backed up and verified at the start of Session 04.1 (`attest-2026-12-11T19-37-47-272Z.attest-backup.zip`) and restarted on the final build at http://127.0.0.1:4317.
- No real AI requests, model downloads, spending or deployment in Sessions 04 and 04.1.

## What you may want to do next

Engineering is frozen. Before any further development or commercial use, see `PROJECT-STATUS.md` (priorities and conditions). If you have not already, revoke the OpenRouter key pasted during Session 03 (it was not used afterwards).
