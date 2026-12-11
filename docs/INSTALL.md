# Installing, building and upgrading Attest (0.3.0-rc.3)

Attest is a local application: a Node.js server bound to `127.0.0.1` that serves the web interface. Nothing is deployed anywhere.

## Requirements

- macOS (verified on Apple silicon). Linux should work but is not verified.
- Node.js ≥ 24.6 (developed and verified on 26.15) and pnpm 12.
- Optional: Ollama with a model you install yourself; an OpenRouter account and key.

## Install from the release candidate source

```bash
tar -xzf attest-0.3.0-rc.3-source.tar.gz
cd attest-0.3.0-rc.3
pnpm install --frozen-lockfile     # exact versions from pnpm-lock.yaml
pnpm hooks:install                 # only if you will commit
pnpm build                         # production web build into dist/
pnpm migrate                       # create or upgrade the database in the data folder
pnpm start                         # http://127.0.0.1:4317
```

`attest-0.3.0-rc.3-web-dist.tar.gz` contains the same production web build, if you prefer not to rebuild.

## Data folder

`~/Library/Application Support/Attest` (or `ATTEST_DATA_DIR`). It holds the SQLite database, managed copies of imported files, exports and backups. It is never inside the repository.

## Upgrading an existing installation

1. Stop Attest.
2. **Back up first:** `pnpm backup` (or Settings → Backups → Create), then `node server/src/cli/backup.ts verify <file>`.
3. Install the new version, then `pnpm migrate`. Migrations are forward-only. 0.3.0-rc.2 and 0.3.0-rc.3 have **no schema change** (still schema 4), so `pnpm migrate` reports nothing to do when coming from 0.3.0-rc.1 or later. 0.3.0-rc.1 added schema version 4 (four columns on the provider usage ledger: generation id, serving provider, returned model, attempt number). Existing data is unchanged.
4. Start Attest and check the workspace list and one answer.

To go back to an earlier version after migrating, restore the backup into a new, empty folder and start the earlier version with `ATTEST_DATA_DIR` pointing there:

```bash
node server/src/cli/backup.ts restore <backup.zip> <empty-folder>
ATTEST_DATA_DIR=<empty-folder> pnpm start
```

## Verifying a build

`node scripts/verify.mjs --full` checks out the current commit into a temporary worktree and runs install (offline), type check, unit and integration tests, the evaluation integrity gates, the production build and the Chromium and WebKit browser tests. The release candidate's `BUILD-INFO.json` records the verified commit; `shasum -a 256 -c SHA256SUMS` checks every file.
