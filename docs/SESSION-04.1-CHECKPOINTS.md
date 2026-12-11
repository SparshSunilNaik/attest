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
