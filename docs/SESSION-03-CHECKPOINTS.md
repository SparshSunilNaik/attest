# Session 03 checkpoint register

Session 03 covers real free-model inference, intelligence reliability, product refinement and the release candidate. Each row is a commit that can be checked out and verified on its own. **Stable** rows passed `node scripts/verify.mjs --full` (typecheck, unit/integration tests, evaluation gates, production build, Chromium and WebKit browser tests in a clean worktree) and were pushed.

## Baseline (2026-12-11)

| Item | Value |
| --- | --- |
| Starting commit | `1906f24` (Session 02 final), `main` = `origin/main`, clean tree |
| Git identity | Sparsh Sunil Naik, local config; hooks via `core.hooksPath=.githooks` |
| Baseline verification | `verify --full` passed on `1906f24` (tests 96, e2e Chromium + WebKit) |
| Baseline benchmark | retrieval p50 3.3 ms / p95 9.3 ms (18,152 passages); Studio open p50 5.4 ms; 500-answer write-back 103 ms; assessment of 100 questions 526 ms; draft 500 (no AI) 3,327 ms |
| Owner data | `~/Library/Application Support/Attest` at schema 3. Backup `attest-2026-12-11T14-12-53-996Z.attest-backup.zip` created with the CLI while the app was stopped, verified (integrity ok, schema 3). Contents were not opened. |
| Real-model testing | Only in an isolated data folder (`.data/model-trial`, git-ignored) with fictional data. The owner's workspace stays in Private mode. |

## Checkpoints

| # | Commit | Change | Verification | Migration / backup | Rollback |
| --- | --- | --- | --- | --- | --- |
| 1 | (this file) | Baseline register | — | — | — |

## Rollback

All rollback is non-destructive: `git revert <sha>` for an isolated change, or check out a stable commit into a new worktree to compare. No reset, clean or force push is used against owner work. A schema migration is forward-only; to return to an earlier build after a migration, restore the backup listed for that checkpoint into a new folder (`node server/src/cli/backup.ts restore <file> <emptyDir>`) and start the older build with `ATTEST_DATA_DIR` pointing there.
