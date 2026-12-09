# Attest

**Every answer. Backed by evidence.**

Attest is a local-first workspace for answering RFPs, RFIs and security or vendor due-diligence questionnaires from your company's own documents. For every answer it shows what evidence supports it, what is uncertain or conflicting, and whether a person approved that exact wording. It runs entirely on one computer. AI drafting through a local Ollama model is optional, and Attest is fully usable without it.

> Status: Session 01 local MVP, verified on macOS (Apple silicon). It is not commercially production-ready. See `docs/MVP-SCOPE.md` for what is and is not done.
> Attest is proprietary software. No licence is granted.

## Quick start

Requirements: Node.js ≥ 24.6 (developed on 26.15) and pnpm 12. No Python, Docker or global installs are needed.

```bash
pnpm install                 # dependencies (pinned, lockfile)
pnpm hooks:install           # repository-local Git hooks (owner identity, no AI attribution, verified pushes)
pnpm migrate                 # create/upgrade the local database
pnpm build && pnpm start     # production build, served at http://127.0.0.1:4317
```

Open http://127.0.0.1:4317 and choose **Open the sample company**. It creates the entirely fictional "Velloran Software" workspace. See `docs/OWNER-ACCEPTANCE.md` for the guided walkthrough.

## Commands

| Task | Command |
| --- | --- |
| Install dependencies | `pnpm install` |
| Database migration | `pnpm migrate` |
| Development (API with reload + Vite on :5317) | `pnpm dev` |
| Production build | `pnpm build` |
| Local production preview (build + serve on :4317) | `pnpm preview` |
| Start the built app | `pnpm start` |
| Check Ollama availability (read-only, never pulls models) | `pnpm ollama:check` |
| Seed the fictional demo company from the command line | `pnpm seed:demo` |
| Unit and integration tests (Vitest) | `pnpm test` |
| Evaluation harness (corpus) | `pnpm eval` · held-out: `pnpm eval --set holdout` |
| Browser tests (Chromium + WebKit) | `pnpm test:e2e` (requires `pnpm exec playwright install chromium webkit` once) |
| Performance benchmark | `pnpm bench` |
| Create / verify a backup | `pnpm backup` · `node server/src/cli/backup.ts verify <file>` |
| Restore a backup into an empty folder | `node server/src/cli/backup.ts restore <file> <empty-folder>` |
| Dependency licence audit | `pnpm licences` |
| Full verification gate (isolated worktree) | `pnpm verify` |

## Where data lives

All private data stays in `~/Library/Application Support/Attest` on macOS, or in `ATTEST_DATA_DIR` if that is set. That includes the SQLite database (WAL), managed copies of imported files, exports and backups. Folders are created `0700` and files `0600`. **Data is not encrypted by Attest.** Use FileVault for disk encryption. Nothing is stored in the repository, and nothing leaves the machine. The server binds to `127.0.0.1` only.

## Configuration (environment variables)

`ATTEST_PORT` (default 4317) · `ATTEST_DATA_DIR` · `ATTEST_OLLAMA_URL` (default `http://127.0.0.1:11434`; loopback only) · `ATTEST_MAX_UPLOAD_MB` (default 40) · `ATTEST_TODAY` (fixed date for tests).

## Documentation

- `docs/PRODUCT-THESIS.md`: problem, unvalidated customer hypotheses, what would invalidate the thesis
- `docs/COMPETITOR-LANDSCAPE.md`: Loopio, Responsive, Conveyor, Vanta, Inventive AI, AutoRFP.ai
- `docs/MVP-SCOPE.md`: milestone coverage, deferred work, known limitations
- `docs/ARCHITECTURE-DECISIONS.md`: architecture and the reasons for each choice
- `docs/DESIGN.md`: three explored directions and the selected one
- `docs/EVALUATION.md`: measured results, per capability
- `docs/SECURITY-PRIVACY.md`: threat model and controls
- `docs/PERFORMANCE.md`: observed benchmark results
- `docs/OWNER-ACCEPTANCE.md`: demo walkthrough and acceptance checklist
- `docs/THIRD-PARTY-LICENCES.md`: dependency licence audit
