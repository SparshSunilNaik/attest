# Session 04.1 checkpoint register

Session 04.1 is the closing maintenance session: five fixes, verification, release candidate 0.3.0-rc.3 and an engineering freeze. No new capabilities beyond the approved export separation; no change to evidence thresholds, expected evaluation outcomes or the database schema.

## Baseline (2026-12-12)

| Item | Value |
| --- | --- |
| Starting commit | `e7d36a9` (0.3.0-rc.2), `main` = `origin/main`, clean tree |
| Baseline verification | `node scripts/verify.mjs --full` passed on `e7d36a9` (tree `58ebe96777`) |
| Release candidates present | `release-artifacts/rc/attest-0.3.0-rc.1/`, `attest-0.3.0-rc.2/` (rc.2: 56 files, all checksums OK) |
| Owner data | App on 4317 stopped; backup `attest-2026-12-11T19-37-47-272Z.attest-backup.zip` created with the CLI and verified (integrity ok, schema 4); contents not opened; app restarted in Private mode, provider none |
| Outstanding issues (Session 04) | N3/T6 internal content in response XLSX/DOCX; T8 write-back with failed fidelity still produced a file; R11 "Not supported" with four green tiles; T7 section/reference text not checked; ~1,750 `attest-*` temporary folders |

## Checkpoints

| # | Commit | Change | Rollback |
| --- | --- | --- | --- |
| 1 | `8045409` | docs(session-04.1): baseline register: verified starting point, owner backup, outstanding issues | Docs only |
| 2 | `e8ff376` | fix(studio): verification tiles agree with the overall verdict | Revert (presentation only) |
| 3 | `6b5a4b0` | fix(test): temporary folders and test servers are removed after passing, failing and interrupted runs | Revert (test harness only) |
| 4 | `085a72d` | feat(export): separate client, evidence and internal exports; fail closed on workbook fidelity; check names and edited question fields | Revert restores rc.2 export behaviour (internal content in response XLSX/DOCX; no fail-closed); no data change |
| 5 | `17b1528` | chore(test): inventory and safe removal of leftover Attest test folders | Script only |
| 6 | `29d035f` | fix: bounded-review findings on the five fixes | Revert to the previous commit |
| 7 | `82edbcc` | fix(export): re-review findings: working labels in any form, drop-downs that point at cells, superseded sources in evidence packages | Revert to the previous commit |

No commit changes the database schema or stored data; every rollback is a code revert. Exports made with rc.3 are files on disk and are unaffected by a revert.

## Verification log

| When | What ran | Result |
| --- | --- | --- |
| Baseline (`e7d36a9`) | `verify --full` | Passed |
| After the five fixes | Unit tests; Chromium e2e; WebKit e2e; `pnpm eval` | 241 passed; 17 passed; 17 passed; integrity gates pass, 0 stored-metric differences from the last Session 03 run |
| After review round 1 fixes | Unit tests; Chromium e2e | 246 passed; 17 passed |
| After review round 2 fixes | Unit tests; Chromium e2e; `pnpm eval` | 248 passed (21 in the Session 04.1 export suite); 17 passed; gates pass, 0 stored-metric differences |
| Temporary folders | Count of `attest-*` in the temporary folder before and after a full unit run and a full Chromium run | Unchanged (no new folders); no listening test servers afterwards |

## Documented expectation changes (export policy, not intelligence)

- The draft policy's files are the internal review package: prefixed `INTERNAL-`, CSV column "INTERNAL - DRAFT, NOT APPROVED".
- The approved-only policy is the client submission: no approver names, statuses, evidence appendix or exclusion reasons; the client JSON has `responses` instead of `answers`.
- The evaluation's sample write-back writes 10 of 29 answers (13 in rc.2): three approved answers aimed at drop-down cells do not start with an allowed value and are skipped with a reason instead of filling the client's list cells with sentences. Integrity gates and all stored evidence, citation and claim metrics are unchanged.

## Release

| Item | Value |
| --- | --- |
| Verified release commit | `6068fbe` (tree `ee0a9a44de`): `verify --full` passed; pushed (`e7d36a9..6068fbe`) |
| Release candidate | `release-artifacts/rc/attest-0.3.0-rc.3/`: 59 files, all checksums OK; rc.2 (56) and rc.1 (52) preserved and still pass |
| Owner data | Backed up and verified at the start (`attest-2026-12-11T19-37-47-272Z`) and again before the final restart (`attest-2026-12-11T20-24-21-379Z`, integrity ok, schema 4); contents never opened; no migration |
| Owner app | Restarted on the rc.3 build at http://127.0.0.1:4317, Private mode, provider none |
| Test processes | None left running; no test server listening |

## Temporary folder cleanup (2026-12-12)

`node scripts/clean-test-temp.mjs` dry run, then `--delete`: 1,826 candidates named `attest*` in the user's temporary folder; 1,385 removed (953 MB of files; the temporary folder shrank by 1,009 MB); 441 left because they were modified within two hours (created by this session's earlier test runs); none ambiguous after matching the backup-stream and security test fixtures; none open by a process; nothing outside the temporary folder considered. The Trash was not touched. A second run at the end of the session removed 29 more that had passed the two-hour mark: **1,414 folders, 978.6 MB in total**. 412 remain, all created by this session's own test runs before the teardown fix and younger than two hours; `node scripts/clean-test-temp.mjs --delete` removes them safely later.

## Independent review

| Round | Scope | Findings | Outcome |
| --- | --- | --- | --- |
| 1 | The five fixes, adversarial | No leak of system-generated internal information in client exports. Defects: typed working labels not caught; inspector explanation quoted the positive reason; sentences written into drop-down cells; replaced passages offered for evidence; minor items | Fixed (`29d035f`) |
| 2 | Affected paths | Tiles and literal drop-downs confirmed fixed. Remaining: separator/case/curly-apostrophe variants of labels; drop-downs pointing at cells; superseded (not replaced) sources in evidence | Fixed (`82edbcc`) |
| 3 | The three round-2 items | Evidence: confirmed fixed (superseded, unreviewed, replaced, expired). Metadata: confirmed for every listed case; minor gaps found (acute-accent apostrophe, braille-blank separators, some phrasings). Write-back: **release-blocking**: Excel 2010+ cross-sheet lists (x14:dataValidation) not read | Fixed (`55769b1`): x14 lists resolved; listed metadata gaps closed. Remaining known gaps documented in `PROJECT-STATUS.md` (an ASCII look-alike such as a lowercase “l” for “I”; phrasings outside the list) |
