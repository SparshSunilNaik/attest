# Session 04 handover (2026-12-12)

**Version 0.3.0-rc.2, a local release candidate.** Recommended status is unchanged: **internal beta / assisted manual workflow**. Session 04 made the existing workflow easier to use; it did not widen what the intelligence engine does, change evidence thresholds or evaluation expectations, or change the database schema.

## What changed for you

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
| Product film, teaser, poster, captions, transcript | `release-artifacts/film/` (git-ignored; re-recorded for the new interface); the Session 03 film is kept in `release-artifacts/film-0.3.0-rc.1/` |
| Showcase | `release-artifacts/showcase/` (static; open `index.html` through any static server); source in `showcase/`; the Session 03 build is kept in `release-artifacts/showcase-0.3.0-rc.1/` |
| Sales kit | `docs/sales/SALES-KIT.md` |
| Release candidate | `release-artifacts/rc/attest-0.3.0-rc.2/` (rc.1 kept in `release-artifacts/rc/attest-0.3.0-rc.1/`) |
| Checksum manifest | `release-artifacts/rc/attest-0.3.0-rc.2/SHA256SUMS` (also `release-artifacts/showcase/SHA256SUMS`) |
| Owner acceptance checklist | `docs/OWNER-ACCEPTANCE.md` (52 items, each with its status) |
| Checkpoint registers | `docs/SESSION-04-CHECKPOINTS.md` (this session), `docs/SESSION-03-CHECKPOINTS.md` |
| User and installation guides | `docs/USER-GUIDE.md`, `docs/INSTALL.md` |
| Your backups | `~/Library/Application Support/Attest/backups/` (Session 03 pre-migration backup `attest-2026-12-11T14-12-53-996Z.attest-backup.zip`, verified) |

## State at handover

- Git: every Session 04 commit is authored and committed by Sparsh Sunil Naik, with no AI attribution, pushed to `origin/main` after `verify --full` (see `docs/SESSION-04-CHECKPOINTS.md`).
- Tests: 220 unit and integration tests; 34 browser tests (17 in Chromium, 17 in WebKit); evaluation integrity gates pass with stored evidence and claim metrics unchanged from Session 03. Firefox cannot be launched on this machine (not re-investigated).
- Independent review: three rounds by separate review agents on the finished build. Every P0 found was fixed and re-tested; open items are listed in `docs/UX-FRICTION-AUDIT.md` (notably: the response XLSX/DOCX include an evidence appendix and review columns, an owner decision; a statement can read "Not supported" while its four check tiles are green).
- Approval rules are stricter than in rc.1: undecided Yes/No answers, Attest's notes and certain placeholders can never be approved; likely notes or placeholders, partial support and evidence that changed after saving need explicit acknowledgement in the review dialog. Approved-only JSON now holds approved answers only.
- Your workspace: no schema change (still schema 4); Private mode; provider unchanged; no key. The app on port 4317 was restarted on the rc.2 build after a verified backup (see the checkpoint register).
- No real AI requests, no API key, no downloads of models, no spending in this session.

## What you may want to do next

1. Decide whether the response XLSX/DOCX formats should keep their evidence appendix and review columns when sent to a client (`docs/UX-FRICTION-AUDIT.md`, N3/T6). The recommended export, the client's own workbook, contains answers only.
2. Try the new flow on a real questionnaire of your own: drop the files on the first screen, review with the queue, and note anything that still takes too many steps. The interaction target (−30%) was not met on the scripted tasks (−22%).
3. If you have not already, revoke the OpenRouter key pasted during Session 03 (it was not used in Session 04).
4. Commission another untouched held-out evaluation set before quoting accuracy externally.
