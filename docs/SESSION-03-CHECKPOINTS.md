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
| 1 | `f09cf39` | Baseline register | — | — | — |
| 2 | `6ae7e69` | Strict free-only mode, per-attempt budget, charge circuit breaker | Unit tests (108), typecheck | **Schema 4** (usage-ledger columns); the owner backup from the baseline covers it | Revert, then restore the backup into a new folder to run schema 3 builds |
| 3 | `5cb9c17` | ZDR compatibility check for free models | Unit tests | — | Revert |
| 4 | `9c448af` | Sentence-level region, tier and product scope | Unit tests and all eval sets (no state regressions) | — | Revert |
| 5 | `d919276` | Real-model harness and screening fixtures | Dry run against the trial server (no requests) | — | Revert |
| 6 | `0aedd25` | Multi-part questions and actionable requests | Unit tests and eval sets | — | Revert |
| 7 | `9a04cd7` | Disagreements in search results | Unit tests | — | Revert |
| 8 | `9dbc82e` | Acronym and wording synonyms | Eval retrieval | — | Revert |
| 9 | `8b21f55` | Prompt-injection flags; weak-source certification blocker | Unit tests | — | Revert |
| 10 | `c08db6e` | Connected-mode settings experience | Unit tests. **Note:** a broad `git add` also swept the held-out generator, documents and expected outcomes into this commit; they are byte-identical to the frozen set committed in #11 and had not been run | — | Revert (keep the fixtures) |
| 11 | `d70f1ef` | Frozen final held-out set (README, FROZEN.sha256) | `shasum -c` 29/29 | — | — |
| 12 | `d62bcce` | Preparation views, topic coverage, e2e mock price checks | **verify --full passed; pushed (stable)** | — | Stable checkpoint |
| 13 | `b44322e` | Free-only checks for embedding models | Unit tests | — | Revert |
| 14 | `a24ae2a` | Studio: question parts and requests | Typecheck, e2e | — | Revert |
| 15 | `2f5f624` | OpenRouter integration document | — | — | — |
| 16 | `22218db` | Phone Intake, scrollable sheets, pill width | e2e at 390 and 320 px | — | Revert |
| 17 | `e0400ad` | Performance: combined cached name patterns | Benchmark below baseline; eval unchanged | — | Revert |
| 18 | `5ac1e3b` | First held-out run recorded verbatim; harness fix | — | — | — |
| 19 | `9fefd98` | Bounded fix round from held-out failures | Unit tests (142); eval (held-out now tuning) | — | Revert |
| 20 | `5ee0207` | Design review round 3 fixes | **verify --full passed; pushed (stable)** | — | Stable checkpoint |
| 21 | `b39ca60` | Film tooling and static showcase | Film encoded and decoded; showcase checked in a browser | — | Revert |
| 22 | `779cf14` | `fflate` 0.8.3, `unzipper` 0.12.4 | Unit tests, eval gate, licence audit, `pnpm audit --prod` | Lockfile change | Revert |
| 23 | `bfa42a3` | Documentation, sales kit, example package, release scripts, version 0.3.0-rc.1 | — | — | — |
| 24 | `08fc8cf` | Merge facts quoted by two sources; final screenshots | Unit and e2e tests | — | Revert |
| 25 | `eab821c` | Handover | **verify --full passed; pushed (stable)**; release candidate built from this commit | — | Stable checkpoint |
| 26 | `c1906e0` | Real-model integration fixes (reasoning, closed schema, provider reasons, inline labels, harness pacing) | **verify --full passed; pushed (stable)** | — | Stable checkpoint |
| 27 | (final) | Real-model results and documentation updates | See `docs/HANDOVER.md` | — | — |

## Rollback

All rollback is non-destructive: `git revert <sha>` for an isolated change, or check out a stable commit into a new worktree to compare. No reset, clean or force push is used against owner work. A schema migration is forward-only; to return to an earlier build after a migration, restore the backup listed for that checkpoint into a new folder (`node server/src/cli/backup.ts restore <file> <emptyDir>`) and start the older build with `ATTEST_DATA_DIR` pointing there.

## Decisions and failed approaches

- **Multi-part detection, first attempt:** splitting every topic named in a question into parts lowered accuracy on six tuning questions (generic "retention" alongside a specific retention topic; "hosted" read as a location question). Narrowed before committing: generic topics give way to specific ones, "hosted" alone is not a location question, and only questions built from several parts are split.
- **Off-topic rule, first attempt:** any passage with structured statements on other topics stopped counting as proof; that broke three correct answers. Narrowed to sibling topics (in transit vs at rest, RTO vs RPO, and so on).
- **Regional-data audience pattern:** "stored in UK data centres" was first read as "UK data" (an audience); corrected so a phrase after the storage verb is a location.
- **Held-out discipline:** one bounded fix round only; the re-run is labelled tuning evidence.
