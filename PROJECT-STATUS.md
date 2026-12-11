# Attest: project status

**Engineering frozen — internal beta / assisted human-reviewed workflow.**

Attest is not ready for commercial production use. Every answer must be reviewed and approved by a person; approval is recorded locally and is not third-party certification.

## Final verified version

| Item | Value |
| --- | --- |
| Version | 0.3.0-rc.3 (local release candidate; not published, not deployed) |
| Final commit | Recorded in `release-artifacts/rc/attest-0.3.0-rc.3/BUILD-INFO.json` (commit and tree) and in `docs/SESSION-04.1-CHECKPOINTS.md` |
| Verification | `node scripts/verify.mjs --full`: frozen offline install, typecheck, unit and integration tests, evaluation integrity gates, production build, Chromium and WebKit browser tests in an isolated worktree |
| Database schema | 4 (unchanged since 0.3.0-rc.1) |

## Start the application

```bash
cd ~/Documents/project/attest
pnpm install --frozen-lockfile     # first time only
pnpm build
pnpm start                          # http://127.0.0.1:4317 (127.0.0.1 only)
```

Data lives in `~/Library/Application Support/Attest` (or `ATTEST_DATA_DIR`). Private mode is the default and makes no external requests. Full instructions: `docs/INSTALL.md`.

## Release artifacts (local, git-ignored)

| Item | Location |
| --- | --- |
| Release candidates | `release-artifacts/rc/attest-0.3.0-rc.3/` (current), `attest-0.3.0-rc.2/`, `attest-0.3.0-rc.1/` |
| Checksums | `SHA256SUMS` in each release folder: `shasum -a 256 -c SHA256SUMS` |
| Build record | `BUILD-INFO.json` in each release folder |
| Product film and showcase | `release-artifacts/film/`, `release-artifacts/showcase/` (footage and screenshots show 0.3.0-rc.2; see "Film and showcase" below); rc.1 versions in `*-0.3.0-rc.1/` |

## Backup and restore

```bash
# Stop Attest first, then:
pnpm backup                                             # writes to <data>/backups/
node server/src/cli/backup.ts verify <backup.zip>       # integrity check (uses a private temporary folder, removed afterwards)
node server/src/cli/backup.ts restore <backup.zip> <empty-folder>
ATTEST_DATA_DIR=<empty-folder> pnpm start               # run on the restored copy
```

Backups contain private data and are not encrypted by Attest; keep them on an encrypted disk (FileVault).

## Product classification

Internal beta for an assisted, human-reviewed workflow: drafting from evidence, checking each statement against current approved sources, and exporting only what a person approved. Suitable for internal use on a company's own questionnaires with mandatory review. Not suitable for unreviewed or automated submission.

## Known limitations (preserved)

- **Evidence-state accuracy:** about **70.5%** on the independent held-out set (first run; `docs/EVALUATION.md`). Answers are checked, not guaranteed.
- **Real-model evaluation is limited:** one free model, 39 requests on fictional data (`docs/REAL-MODEL-EVALUATION.md`).
- **Free-provider availability and rate limits:** the optional OpenRouter mode is free-only; free models and zero-data-retention endpoints may disappear or be rate-limited.
- **No OCR:** image-only PDFs are detected and reported, not read.
- **English-only intelligence.**
- **No actual customer usability validation:** usability work was scripted walkthroughs and agent reviews on fictional data, not studies with real users.
- **No independent professional security assessment.**
- The interaction-reduction target of Session 04 (−30%) was not met on the scripted tasks (−22%); dialogs fell 45%.
- Drafts can include sentences about other plans or regions; the reviewer must remove them.
- 1024 px layouts are dense; Firefox could not be tested on the development machine.
- Exports: drop-down lists are read from literal values, cell ranges (up to 500 cells), defined names and Excel 2010+ extension lists; any other list (for example INDIRECT) makes Attest skip that cell with a reason. The check of names and edited question fields for working labels is pattern-based: it covers common forms (separators, case, curly apostrophes, many look-alike letters) but not every possible phrasing or ASCII look-alike (for example a lowercase “l” for “I”); the client's own wording is never checked; an answer saved to the answer library after its source was replaced can stay "active" in the library (reuse re-checks it and needs approval again); a literal `_x000D_` in an answer is shown by Excel as a line break.
- A small number of test folders created during the final session remain in the system temporary folder until they are two hours old; `node scripts/clean-test-temp.mjs --delete` removes them safely afterwards.

## Future development priorities (not started; engineering is frozen)

1. A new untouched held-out evaluation set, and evidence-state accuracy work measured on it.
2. Usability sessions with real reviewers on real (consented) questionnaires.
3. An independent security assessment of the local server, exports and backups.
4. OCR for scanned PDFs; additional languages.
5. Broader real-model evaluation within a budget the owner approves.

## Conditions before any commercial release

- Independent professional security assessment with findings resolved.
- Evidence-state accuracy measured on a new untouched set and accepted by the owner.
- Usability validated with real users.
- Legal review of terms, liability for answers, and data handling; a decision on licensing (the project currently has no licence).
- Support, update and backup procedures for customers.
- A signed, reproducible distribution and installation path.

## Film and showcase

The product film and the showcase were produced in Session 04 and show **0.3.0-rc.2**. In 0.3.0-rc.3 the Export screen also offers the evidence and internal packages and the client submission shows "No response provided." for unapproved questions; the rest of the footage is current. They were not re-recorded in the closing session.
