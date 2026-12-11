# Real-model evaluation (Session 03)

## Status: blocked, no real inference performed

The owner authorised real OpenRouter inference with free models only. **No real model request was sent in Session 03**, because no OpenRouter API key was configured. The owner was asked, inside the session, to save a key through the isolated trial instance's Settings (never in the conversation). It had not been saved when the session ended. No model was downloaded, no key was used, no paid request was possible, and nothing was spent.

What *did* contact OpenRouter (public metadata only, no key, no document content):

| Request | When | Why |
| --- | --- | --- |
| `GET /api/v1/models?supported_parameters=structured_outputs` (via the trial server's "Fetch the model list") | 2026-12-11 | Find candidate models |
| `GET /api/v1/models/{id}/endpoints` for three free candidates and two free embedding models | 2026-12-11 | Verify every endpoint is priced at $0 |
| `GET /api/v1/endpoints/zdr` | 2026-12-11 | Check zero-data-retention eligibility |
| `GET /api/v1/models`, `GET /api/v1/embeddings/models` | 2026-12-11 | Count all free models, including those without structured outputs |

## Candidate models (2026-12-11)

See `OPENROUTER-INTEGRATION.md`. Of 370 structured-output models, three were priced at zero on every endpoint. Only **`meta/muse-ember-1.1:free`** has a free endpoint on OpenRouter's zero-data-retention list (Google, with safety retention), so it is the only candidate usable under Attest's default privacy settings. `liquid/lfm-3-1.7b:free` and `nvidia/nemotron-3.5-super-vl:free` would need the owner's separate, explicit authorisation for a less restrictive, synthetic-only experiment; that was not requested in a blocking way and not done.

## What is ready

- **Isolated trial instance:** `.data/run-trial.sh` starts Attest on port 4330 with its own data folder (`.data/model-trial`, git-ignored), fictional workspaces only, OpenRouter selected, Connected mode on, free-only on, model `meta/muse-ember-1.1:free`. The owner's workspace is untouched and stays in Private mode.
- **Harness:** `eval/real-model/run.ts` drives that server over its HTTP API, so the key never reaches the harness. Every request passes the product's own gates (preview hash, free-only price check, ZDR check, request budget per attempt, charge circuit breaker). It checks outbound previews for canary leaks (reviewer name, company name, local paths), keeps a session budget file (default cap 100 generation requests), and scores the **raw model output** separately from the **verified draft**: schema validity, citations rejected, uncited claims, forbidden claims asserted by the model versus caught by verification versus undetected, abstention, conflict recognition, prompt-injection compliance, evidence-state and yes/no agreement, latency, tokens and reported cost.
- **Fixtures:** Stage B screening set `eval/real-model/fixtures/screening/northstar` (9 questions, fictional Northstar Example, written before any model was run, including a prompt-injection document). Stage C can use the tuning sets; Stage D the final held-out set (`fixtures/final`), which is now tuning evidence for the deterministic engine but has never been seen by any model.
- **Dry run:** completed with no requests sent; every outbound preview was within budget and leak-free.

## How to run it (owner)

1. Create an OpenRouter key with the smallest credit limit the site allows; keep no credit balance on the account if possible.
2. `.data/run-trial.sh`, open http://127.0.0.1:4330 → Settings → AI and privacy → save the key in the macOS Keychain.
3. In Settings, press **Test the connection** (Stage A; fixed fictional text) and **Check key limits**.
4. `node eval/real-model/run.ts --set eval/real-model/fixtures/screening --model meta/muse-ember-1.1:free --stage B --max 9`
5. If useful, `--set fixtures/final --stage D --max 30`, staying under the free daily limit (50 requests per day for accounts that have bought fewer than 10 credits).
6. Summaries are written to `eval/real-model/reports/` (no key, no request bodies); full results stay in `.data/real-model-runs/`.
7. Compare OpenRouter's activity page with the usage ledger; Attest's figures are OpenRouter's reports, not your invoice.

## Results

None yet. No model has been selected; manual and evidence-quoted drafting remain the recommended mode.
