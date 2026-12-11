# Session 03 handover (2026-12-11)

**Version 0.3.0-rc.1, a local release candidate.** Recommended status: **internal beta / assisted manual workflow**. Engineering freeze is recommended for features; the open items are measurement (a larger real-model run, and another untouched held-out set), verifier tuning for real model wording, and owner decisions.

## Where everything is

| Item | Location |
| --- | --- |
| Running application (your data, Private mode) | http://127.0.0.1:4317 |
| Isolated real-model trial instance (fictional data only) | http://127.0.0.1:4330, restart with `.data/run-trial.sh`, data in `.data/model-trial` (git-ignored) |
| Real-model evaluation results | `docs/REAL-MODEL-EVALUATION.md` (39 real requests to one free model on fictional data, $0 reported); harness `eval/real-model/run.ts`; sanitised reports in `eval/real-model/reports/` |
| Independent evaluation results | `docs/EVALUATION.md` (Session 03); verbatim first run `docs/evaluation/final-heldout-run1-2026-12-11.txt`; after-fix run (tuning evidence) `docs/evaluation/final-heldout-after-fixes-2026-12-11.txt`; frozen set `fixtures/final/` |
| Sanitised usage report | `docs/REAL-MODEL-EVALUATION.md` (summary table) and `eval/real-model/reports/*.json` |
| OpenRouter documentation review and free-only rules | `docs/OPENROUTER-INTEGRATION.md` |
| Design audit | `docs/DESIGN-AUDIT.md` (rounds 1–3) |
| Before and after screenshots | Before: `docs/screenshots/*.png` (Session 02). After: `docs/screenshots/session-03/*.png` |
| Product film, teaser, poster, captions, transcript | `release-artifacts/film/` (git-ignored); details in `FILM-INFO.json` |
| Showcase | `release-artifacts/showcase/` (static; open `index.html` through any static server); source in `showcase/` |
| Sales kit | `docs/sales/SALES-KIT.md` |
| Release candidate | `release-artifacts/rc/attest-0.3.0-rc.1/` |
| Checksum manifest | `release-artifacts/rc/attest-0.3.0-rc.1/SHA256SUMS` (also `release-artifacts/showcase/SHA256SUMS`) |
| Owner acceptance checklist | `docs/OWNER-ACCEPTANCE.md` (52 items, each with its status) |
| Checkpoint register | `docs/SESSION-03-CHECKPOINTS.md` |
| User and installation guides | `docs/USER-GUIDE.md`, `docs/INSTALL.md` |
| Your backups | `~/Library/Application Support/Attest/backups/` (Session 03 pre-migration backup `attest-2026-12-11T14-12-53-996Z.attest-backup.zip`, verified) |

## State at handover

- Git: every Session 03 commit is authored and committed by Sparsh Sunil Naik, with no AI attribution. The final commit was verified with `verify --full` and pushed to `origin/main`.
- Tests: 143 unit and integration tests in 18 files; 28 browser tests (14 in Chromium, 14 in WebKit); the evaluation integrity gate passes on the default set. Firefox cannot be launched on this machine (one attempt).
- Real-model trial: the key was removed from the trial server after the run; the trial instance is in Private mode.
- Your workspace: upgraded from schema 3 to 4 after the migration was checked on an isolated copy of the backup; Private mode; provider unchanged; no key.

## What you may want to do next

1. **Revoke the OpenRouter key you pasted into the conversation.** It was used only in memory on the trial server and has been removed, but it appears in the conversation transcript. To test further, create a new key with a credit limit and follow `docs/REAL-MODEL-EVALUATION.md`.
2. Decide whether a **synthetic-only, less private** experiment with the two other free models is acceptable (it needs your explicit approval).
3. Commission another untouched held-out set before quoting accuracy externally.
4. Decide pricing and pilot terms (the sales kit leaves both open).
