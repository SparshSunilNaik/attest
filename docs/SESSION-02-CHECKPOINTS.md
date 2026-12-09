# Session 02: checkpoint register

Each significant checkpoint lists its SHA, its scope, how it was verified, and what to know before rolling back. Git checkpoints do not replace application-data backups; owner-data backups are listed separately.

## Owner data protection

| When | Action | Result |
| --- | --- | --- |
| 2026-12-10, before any change | Backup of `~/Library/Application Support/Attest` made through the running app (`POST /api/backups`), then verified | `attest-2026-12-09T19-25-08-138Z.attest-backup.zip` (UTC timestamp), 2 files, SHA-256 checks and `PRAGMA integrity_check` OK. Owner store holds 1 workspace and 1 document at schema 1. It is kept in the private folder `backups/` and is never committed. |

Owner documents are never opened, used for screenshots, used for evaluation, or sent anywhere. Every design screenshot and test uses isolated data folders containing fictional data.

## Baseline: Session 01 release (`255eb7f`)

| Measure | Baseline |
| --- | --- |
| Unit and integration tests | 33/33 |
| Browser tests | 9/9 Chromium, 9/9 WebKit (Firefox does not launch on this machine) |
| Evaluation, corpus (tuning) | Extraction P/R 100%; evidence-state 70–90%; integrity gates pass |
| Evaluation, Session 01 holdout | Evidence state 60% (9/15); conflict 0/1; type 73.3%. **This set has now been inspected, so it is relabelled as tuning evidence.** |
| Retrieval over 18,152 passages | p50 3.3 ms, p95 9.3 ms |
| Studio question open (API) | p50 ≈ 5 ms |
| 500-answer write-back | 91 ms |
| Benchmark peak RSS | ≈ 0.5 GB |
| JS / CSS bundle | 324 KB / 33 KB (95 KB gzip JS) |
| Server start to `/api/health` | ≈ 0.3 s |

**Interaction counts (Session 01 UI)**

| Task | Interactions |
| --- | --- |
| Approve an evidence draft | 4 + 1 per blocker: Studio, Draft, Approve, tick blockers, confirm |
| Jump from a claim to its source | 1: citation number |
| Export the approved workbook | 2: Delivery, export button |
| Import one knowledge file | 4: Import, choose file, authority, Import |

## Checkpoints

| SHA | Milestone | Description | Verification | Rollback notes |
| --- | --- | --- | --- | --- |
| `255eb7f` | Session 01 | Pre-redesign baseline (Session 01 release) | `pnpm verify --full` | Stable reference |
