# OpenRouter integration (Session 03)

How Attest uses OpenRouter, and the free-only rules it enforces. Session 02's desk research is in `OPENROUTER-RESEARCH.md`; this document records what was re-checked on **2026-12-11** against the current official documentation and the live public metadata endpoints, and what changed in Attest as a result.

## Documentation inspected (2026-12-11)

| Topic | Page | What it changed in Attest |
| --- | --- | --- |
| Authentication | https://openrouter.ai/docs/api-reference/authentication | `Authorization: Bearer <key>` only. No attribution headers are sent (they are optional). |
| Model list | https://openrouter.ai/docs/api-reference/list-available-models | Prices are USD-per-token strings with more fields than prompt/completion (`request`, `image`, `web_search`, `internal_reasoning`, cache fields, `discount`). Routers publish `-1`. Attest now checks **every** published price field. |
| Per-model endpoints | `GET /api/v1/models/{author}/{slug}/endpoints` (same page) | Used before sending to confirm every provider endpoint serving the exact model id is priced at zero. |
| ZDR endpoints | https://openrouter.ai/docs/guides/features/zdr and `GET /api/v1/endpoints/zdr` | Used to tell, before sending, whether any free endpoint of the model meets the zero-data-retention setting. |
| Provider routing | https://openrouter.ai/docs/guides/routing/provider-selection | `allow_fallbacks: false`, `require_parameters: true`, `data_collection: "deny"`, `zdr: true`, `max_price`. The docs do **not** say that `max_price` 0 restricts routing to free endpoints, so Attest sends it as defence in depth and does not rely on it. |
| Model fallbacks and free variants | https://openrouter.ai/docs/guides/routing/model-fallbacks, https://openrouter.ai/docs/guides/routing/model-variants/free | Fallback happens only when a `models` list is sent; a `:free` model **can** fall back to a paid one through that list. Attest never sends `models`. |
| Free router | https://openrouter.ai/docs/guides/routing/routers/free-router | `openrouter/free` picks a free model at random. Attest refuses all router aliases: the model must be an exact, explicitly chosen id. |
| Limits | https://openrouter.ai/docs/api-reference/limits | Free models: 20 requests per minute; 50 per day with fewer than 10 credits ever purchased, 1,000 per day otherwise. A negative balance can return 402 even for free models. Attest paces batches (≥3.5 s apart) and defaults to 25 requests a day. |
| Usage accounting | https://openrouter.ai/docs/use-cases/usage-accounting | Usage and cost are now returned automatically; `usage.include` is deprecated and was removed from requests. |
| Key report | `GET /api/v1/key` (Limits page) | Shown in Settings: limit, remaining, usage, daily usage, free-tier flag, free-model daily allowance. |
| Errors | https://openrouter.ai/docs/api-reference/errors | 400/401/402/403/408/429/502/503 mapped to typed, safe messages; `Retry-After` honoured on 429; errors inside a 200 body are failures. |
| Structured outputs | https://openrouter.ai/docs/features/structured-outputs | `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}` with `require_parameters: true`. The docs note strict compliance is not guaranteed on every endpoint, so Attest validates the JSON again locally. |
| Embeddings | `POST /api/v1/embeddings`, `GET /api/v1/embeddings/models` | Checked for a verifiably free embedding model (see "Embeddings" below). |
| Guardrails and key limits | https://openrouter.ai/docs/guides/features/guardrails | Owner-side controls (below). |

Pages that moved: `/docs/api-reference/get-current-api-key` now returns 404 (the content is under `/docs/api/api-reference/api-keys/`). The docs say the API changes continuously; re-check before relying on any detail here.

## Free-only enforcement

Free-only mode is **on by default** and cannot be combined with "allow paid models". Before every remote request (single drafts, each batch item, every retry, connection tests and embeddings), Attest:

1. Refuses router aliases (`openrouter/*`, `~…`) and any id that is not an exact model id.
2. Re-checks pricing when the last check is older than 15 minutes, or was made with different privacy settings:
   - fetches `/models/{id}/endpoints` (metadata only, no key) and requires **every** endpoint to publish `prompt` and `completion` of exactly `0`, and every other price field (`request`, `image`, `web_search`, `internal_reasoning`, cache fields, …) to be `0` or absent; `-1`, unparseable, missing or conditional (`overrides`) prices fail;
   - a `:free` suffix alone is never enough (a mocked `acme/sneaky:free` with one paid endpoint is refused in tests);
   - if the check cannot be completed, nothing is sent (`free_check_failed`).
3. With "zero data retention only" on, confirms from the public ZDR list that at least one endpoint of that exact id is ZDR; otherwise refuses (`no_provider`) without relaxing the setting.
4. Sends `provider: { allow_fallbacks: false, require_parameters: true, data_collection: "deny", zdr: true, max_price: { prompt: 0, completion: 0, request: 0, image: 0 } }`, and never `models`, `plugins`, `tools` or `route`.
5. Counts each attempt (including retries) against the daily request limit before it is sent.
6. After a response, a reported `usage.cost` above zero, or a response from a different model family, **stops all remote requests**, switches to Private mode and keeps the result unsaved. Only a person can clear the stop (Settings → AI and privacy).

Batches re-run steps 1–6 for every item, so a queued batch resumed after a restart or a price change pauses instead of sending.

These checks run on the owner's computer. They are not a billing guarantee. The stronger controls are on OpenRouter's side:

- **Give the key a credit limit** when creating it (Settings → Keys on openrouter.ai). The docs do not say whether a $0 limit still allows free models; the smallest positive limit is the safe choice if $0 is refused.
- **Keep no credit balance** on an account used only for free models, so paid requests fail with 402.
- Optional: a **guardrail** with a model allowlist, assigned to the key.

Attest never changes account settings.

## Candidate models found on 2026-12-11

From the live catalogue (no key needed): 370 models support structured outputs; **3** have every published price at zero:

| Model id | Endpoints (all $0) | ZDR endpoint for the free id | Usable under Attest's default privacy settings |
| --- | --- | --- | --- |
| `meta/muse-ember-1.1:free` | Google, Meta | Google (with safety retention) | **Yes** (routed to the ZDR endpoint) |
| `liquid/lfm-3-1.7b:free` | Liquid | none | No: refused before sending |
| `nvidia/nemotron-3.5-super-vl:free` | Nvidia (status −5) | none | No: refused before sending |

Eleven more models are priced at zero but do not support structured outputs, which Attest requires. Free availability changes often; the model is therefore a setting, not a constant.

Note on "safety retention": OpenRouter lists the Google endpoint as ZDR with safety retention, meaning prompts may be retained only to prevent abuse, not for training. Attest's ZDR setting accepts such endpoints because OpenRouter's `zdr` routing does. It cannot verify any provider's practice.

## API key

Unchanged from Session 02 and re-verified: session-only, the `ATTEST_OPENROUTER_API_KEY` environment variable, or the macOS Keychain (written via `security -i` on stdin). Never stored in the database, logs, backups, exports, evaluation artifacts or responses to the browser; scrubbed from error messages. A configured key does not permit sending anything: Connected mode with its versioned consent and a per-request preview is still required.

## Embeddings

See `EVALUATION.md` (Session 03) for the decision. Remote embeddings remain optional, need their own consent, and are subject to the same free-only checks against `/embeddings/models`.

### Embeddings check (2026-12-11)

The public embedding catalogue lists 42 models; two are priced at zero (`nvidia/nemotron-3.5-embed-1b:free`, `nvidia/nemotron-3.5-embed-8b:free`, each served by one Nvidia endpoint at $0). Neither free id has an endpoint on OpenRouter's zero-data-retention list. Under Attest's default privacy settings a remote index would therefore be refused before any text is sent, and relaxing the setting is not something Attest does on its own. **Decision: remote embeddings stay disabled; retrieval remains local SQLite FTS5 with the lexical improvements made in Session 03.** Embedding the owner's vault was never considered. The free-only check now applies the same endpoint and ZDR tests to embedding models as to chat models.

## Findings from the first real requests (2026-12-11)

See `REAL-MODEL-EVALUATION.md`. In short: `meta/muse-ember-1.1:free` is a reasoning model, so requests to reasoning-capable models now ask for `reasoning: {effort: "low", exclude: true}` and allow 4,096 output tokens. Its Google endpoint requires closed schemas (`additionalProperties: false`). It writes evidence labels into its prose (now removed). Every successful response reported `usage.cost` 0 and was served by Google, the ZDR endpoint. The free endpoint returned 429 after a few requests even at 20 s spacing.
