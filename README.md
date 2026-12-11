# Attest

**Every answer. Backed by evidence.**

Attest is a local-first workspace for answering RFPs, RFIs and security or vendor due-diligence questionnaires from your company's own documents. For every answer it shows what evidence supports it, what is uncertain or conflicting, and whether a person approved that exact wording. It runs on one computer. AI drafting is optional, and Attest is fully usable without it: drafts can come straight from quoted evidence, from a local Ollama model, or (only after you turn on Connected mode and confirm each request) from a model on OpenRouter.

> Status: **0.3.0-rc.1, local release candidate (Session 03)**, verified on macOS (Apple silicon). Recommended status: **internal beta / assisted manual workflow**. It is not commercially production-ready: on an independent held-out set its evidence judgement matched the expected outcome for about 70% of questions on the first run, and real-model drafting has had one bounded run with a free model on fictional data (`docs/REAL-MODEL-EVALUATION.md`). See `docs/MVP-SCOPE.md` and `docs/EVALUATION.md`.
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
| Evaluation harness (corpus) | `pnpm eval` · `pnpm eval --set holdout` · `pnpm eval --set independent` · `pnpm eval --set final` |
| Real-model evaluation (isolated trial server, fictional data) | `node eval/real-model/run.ts --set eval/real-model/fixtures/screening --model <exact id>` (see `docs/REAL-MODEL-EVALUATION.md`) |
| Product film, showcase, release candidate | `node scripts/film/make-film.mjs` · `node scripts/showcase/build.mjs` · `node scripts/release/make-rc.mjs` (outputs to the git-ignored `release-artifacts/`) |
| Browser tests (Chromium + WebKit) | `pnpm test:e2e` (requires `pnpm exec playwright install chromium webkit` once). OpenRouter is tested against a local mock server; no request leaves the machine. |
| Performance benchmark | `pnpm bench` |
| Create / verify a backup | `pnpm backup` · `node server/src/cli/backup.ts verify <file>` |
| Restore a backup into an empty folder | `node server/src/cli/backup.ts restore <file> <empty-folder>` |
| Dependency licence audit | `pnpm run licences` |
| Full verification gate (isolated worktree) | `pnpm verify` |

## Where data lives

All private data stays in `~/Library/Application Support/Attest` on macOS, or in `ATTEST_DATA_DIR` if that is set. That includes the SQLite database (WAL), managed copies of imported files, exports and backups. Folders are created `0700` and files `0600`. **Data is not encrypted by Attest.** Use FileVault for disk encryption. Nothing is stored in the repository. The server binds to `127.0.0.1` only. In the default **Private mode** nothing leaves the machine; **Connected mode** (OpenRouter) is off until you enable it, and every request is previewed before it is sent. API keys are never stored in the data folder.

## Configuration (environment variables)

`ATTEST_PORT` (default 4317) · `ATTEST_DATA_DIR` · `ATTEST_OLLAMA_URL` (default `http://127.0.0.1:11434`; loopback only) · `ATTEST_OPENROUTER_API_KEY` (optional; read at runtime, never stored) · `ATTEST_MAX_UPLOAD_MB` (default 40) · `ATTEST_TODAY` (fixed date for tests).

## Documentation

- `docs/PRODUCT-THESIS.md`: problem, unvalidated customer hypotheses, what would invalidate the thesis
- `docs/COMPETITOR-LANDSCAPE.md`: Loopio, Responsive, Conveyor, Vanta, Inventive AI, AutoRFP.ai
- `docs/MVP-SCOPE.md`: milestone coverage, deferred work, known limitations
- `docs/ARCHITECTURE-DECISIONS.md`: architecture and the reasons for each choice
- `docs/DESIGN.md`: Session 01 design; `docs/DESIGN-CONCEPTS.md`, `design-system/MASTER.md` and `docs/DESIGN-AUDIT.md`: the Session 02 Evidence Studio concepts, design system and independent review
- `docs/USER-GUIDE.md` and `docs/INSTALL.md`: using Attest; building, installing, migrating and backing up
- `docs/OPENROUTER-RESEARCH.md` (Session 02) and `docs/OPENROUTER-INTEGRATION.md` (Session 03): the OpenRouter API, free-only enforcement and current candidate models
- `docs/REAL-MODEL-EVALUATION.md` and `docs/REAL-MODEL-ACCEPTANCE.md`: real-model evaluation status, harness and first-run checklist
- `docs/sales/SALES-KIT.md`: positioning, demonstration script, objections, pilot checklist (no invented claims)
- `docs/SESSION-02-CHECKPOINTS.md`, `docs/SESSION-03-CHECKPOINTS.md`: commits, verification and rollback notes
- `docs/HANDOVER.md`: where everything from Session 03 is
- `docs/EVALUATION.md`: measured results, per capability
- `docs/SECURITY-PRIVACY.md`: threat model and controls
- `docs/PERFORMANCE.md`: observed benchmark results
- `docs/OWNER-ACCEPTANCE.md`: demo walkthrough and acceptance checklist
- `docs/THIRD-PARTY-LICENCES.md`: dependency licence audit
