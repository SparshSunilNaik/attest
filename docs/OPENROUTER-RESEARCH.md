# OpenRouter API research for an optional Attest provider

Status: desk research from documentation only. No OpenRouter API endpoint was called, no account was created and no key was used. Every statement below comes from a documentation page, cited inline as `[S#]` (see Sources at the end). Where the docs did not answer a question, this says **Not found in docs**. Where two pages disagree, both are quoted and the conflict is flagged.

Access date for all sources: 2026-12-10. The docs say the API "changes continuously" and that non-breaking changes "ship without prior notice" [S9]. Re-check everything below before shipping.

---

## 1. Endpoint, authentication, headers, request body

### Base URL and endpoint
- Production server: `https://openrouter.ai/api/v1` (OpenAPI `servers` entry) [S2].
- Chat Completions: `POST /api/v1/chat/completions`, full URL `https://openrouter.ai/api/v1/chat/completions` [S1][S2]. OpenRouter also offers a Responses API (`POST /api/v1/responses`) and an Anthropic-style Messages API (`/api/v1/messages`) [S1]. This note covers Chat Completions only.
- Regional hostnames `https://eu.openrouter.ai` and `https://us.openrouter.ai` process prompts and completions in-region, but only on the **Business and Enterprise** plans [S3][S13].

### Authentication
- `Authorization: Bearer <credential>`. API keys look like `sk-or-v1-` followed by 64 lowercase hex characters, 73 characters in total [S5].
- Exact header format: "Send exactly `Authorization: Bearer <OPENROUTER_API_KEY>`, with one space and no quotes" [S5].
- `x-api-key` is also accepted, but only for clients built on the Anthropic SDK [S5].
- Known 401 messages include `Invalid API key: this is not an OpenRouter API key`, `No API key in the Authorization header`, `Missing Authentication header`, `Malformed authentication credential`, `API key expired`, and `Invalid API key` / `User not found.` [S5].
- The docs recommend a credit limit on every key: "A key with no limit lets a leaked key or a runaway agent spend your entire balance, including any auto top-ups" [S5].

### Attribution headers (optional)
- The API overview lists them as **optional**: `HTTP-Referer` ("Identifies your app on openrouter.ai") and `X-OpenRouter-Title` ("`X-Title` also accepted") [S1]. `X-OpenRouter-Categories` is also optional [S1][S6].
- The App Attribution page calls `HTTP-Referer` "required", but only **for app attribution**: "Without it, no app page will be created and your usage will not appear in rankings." `X-OpenRouter-Title` alone does not create an app page [S6].
- `X-OpenRouter-App-Visibility: hidden` creates a **new** app hidden from public rankings and the marketplace. It has no effect on an app that already exists [S6].
- **For Attest:** send no attribution headers by default. Nothing in the docs makes them necessary for inference [S1].

### Request body fields we care about (Chat Completions)
| Field | What the docs say | Source |
|---|---|---|
| `model` | String. "If `model` is unspecified, uses the user's default." | S1 |
| `messages` | Array, `minItems: 1`. "Either `messages` or `prompt` is required." | S1, S2 |
| `max_tokens` | Integer, range [1, context_length). The OpenAPI spec marks it "deprecated, use max_completion_tokens" and notes "some providers enforce a minimum of 16". Setting it also makes OpenRouter "only route to providers that support a response of that length". For reasoning models it covers reasoning plus visible output, so a small value can return `finish_reason: "length"` with empty content. | S1, S2, S4, S7 |
| `max_completion_tokens` | Integer, "Maximum tokens in completion". | S2 |
| `temperature` | Float, 0 to 2. If you leave a sampling parameter out, "OpenRouter omits it upstream" and the provider uses its own default. | S7 |
| `seed` | Integer. "Determinism is not guaranteed for some models." | S7 |
| `response_format` | Takes `{type:"json_object"}`, `{type:"json_schema", json_schema:{name, strict, schema, description?}}`, or `text` / `grammar` / `python`. With `json_object`: "you should also instruct the model to produce JSON yourself". | S2, S7, S8 |
| `stream` | Boolean, default `false`. | S2 |
| `provider` | A `ProviderPreferences` object (see §3). | S2, S4 |
| `models` / `route` | Model-fallback list and the deprecated `route`. **Avoid**: a fallback can land on a different (possibly paid) model. | S2, S12 |
| `user`, `session_id`, `metadata` | `user`: "A stable identifier for your end-users". `session_id`: sticky routing plus observability grouping, max 256 characters. **Avoid**: Attest should not send identifiers. | S1, S2 |
| `plugins` | For example `response-healing` (see §2). | S1, S8b |
| `debug.echo_upstream_body` | Streaming only. Docs: "should **not be used in production**". | S1, S10 |

### Usage-accounting options
- "On Chat Completions, the `usage: { include: true }` and `stream_options: { include_usage: true }` parameters are deprecated and have no effect … Full usage details are always included automatically in every response" [S11]. No request flag is needed.

---

## 2. Structured outputs

- **How to request it (Chat Completions):**
  ```json
  "response_format": {
    "type": "json_schema",
    "json_schema": { "name": "…", "strict": true, "schema": { … } }
  }
  ```
  [S8]. In the schema, `name` is required and limited to "a-z, A-Z, 0-9, underscores, dashes, max 64 chars". `strict` is a nullable boolean. `description` is optional [S2].
- **What `strict` guarantees:** "Enforcement varies by provider: some guarantee schema-conforming output, while others translate your schema into their own structured-output format or treat it as a strong hint, so exact compliance is not guaranteed on every endpoint. Strict modes may also restrict which JSON Schema features you can use." [S8]
- **Which models support it:** "Structured outputs are supported by select models." Support is "determined per endpoint, not just per model … Endpoint support can also change over time." [S8] The docs give no fixed list. It is discovered at runtime.
- **How to detect support:**
  - `GET /api/v1/models?supported_parameters=structured_outputs` filters the catalog [S14].
  - Each model's `supported_parameters` array includes `structured_outputs` ("JSON schema enforcement") and `response_format` [S15].
  - The per-provider list comes from `GET /api/v1/models/{author}/{slug}/endpoints`. Each endpoint has its own `supported_parameters` [S14].
- **What happens if it is unsupported — the docs conflict:**
  - Structured Outputs page: "Model doesn't support structured outputs: The request will fail with an error indicating lack of support" [S8].
  - Provider Routing page: even without `require_parameters`, the response format is a soft preference. "If none of a model's providers support the parameter, the request is still routed to that model and the parameter is ignored" [S4].
  - Without `require_parameters`, providers "will receive only the parameters they support, and ignore the rest" [S2].
  - **Conclusion:** do not rely on an error. Send `require_parameters: true` and also validate the output locally.
- **`require_parameters`:** "Only use providers that support all parameters in your request." Default `false`. When `true`, "the request won't even be routed to that provider" [S4]. The Structured Outputs page explicitly recommends it [S8].
- **Response Healing plugin:** repairs malformed JSON for **non-streaming** `json_schema` / `json_object` requests when `plugins` includes response-healing [S8][S8b]. Attest should not rely on server-side repair. Validating locally and failing closed is clearer and easier to audit.
- **Streaming with structured outputs** is supported and streams partial JSON [S8]. Not needed for Attest.

---

## 3. Provider routing preferences (`provider` object)

The `provider` object has `additionalProperties: false` in the OpenAPI schema [S2]. Whether a misspelled key returns 400: **not explicitly stated in docs**. Verify manually.

| Field | Type / default | Semantics (quoted or close paraphrase) | Source |
|---|---|---|---|
| `order` | string[] | "List of provider slugs to try in order". Falls through to other providers unless fallbacks are disabled. | S4 |
| `only` | string[] | "List of provider slugs to allow for this request". Merged with the account-wide allowlist. "If no provider satisfies both, the request fails with a 404." | S4, S2 |
| `ignore` | string[] | "List of provider slugs to skip". Merged with the account-wide ignore list. | S4 |
| `allow_fallbacks` | boolean, default `true` | `false`: "use only the primary/custom provider, and return the upstream error if it's unavailable." "Without `order`, the request is served only by the top-ranked provider." | S2, S4 |
| `require_parameters` | boolean, default `false` | See §2. | S4 |
| `data_collection` | `"allow"` \| `"deny"`, default `"allow"` | `allow`: "allow providers which store user data non-transiently and may train on it". `deny`: "use only providers which do not collect user data". The OpenAPI description adds: "If no available model provider meets the requirement, your request will return an error." Data Policy tags are "not a definitive source of third party data policies, but represents our best knowledge." | S4, S2 |
| `zdr` | boolean | "Restrict routing to only ZDR (Zero Data Retention) endpoints." **Caveat:** Safety Retention endpoints "are also eligible unless your privacy settings or guardrail are set to **ZDR only**." It combines as an OR with account and guardrail ZDR, so it can only add enforcement, never remove it. | S4, S16 |
| `sort` | `"price"` \| `"throughput"` \| `"latency"`, or `{by, partition}` | Bypasses default load-balanced routing. | S4 |
| `max_price` | object `{prompt, completion, request, image, audio}` | **USD per million tokens** for prompt and completion, USD per request, USD per image. The OpenAPI types are strings; the guide example uses numbers (`{"prompt": 1, "completion": 2}`). Unlike the latency/throughput preferences, `max_price` "will prevent your request from running if the price is not available". | S4, S2 |
| `quantizations` | string[] | `int4`, `int8`, `fp4`, `mxfp4`, `nvfp4`, `fp6`, `fp8`, `mxfp8`, `fp16`, `bf16`, `fp32`, `unknown`. | S4 |
| `preferred_min_throughput` / `preferred_max_latency` | number or percentile object | Soft preferences only; they "should therefore never prevent your request from being executed". | S4 |
| `enforce_distillable_text`, `tee` | boolean | Not relevant to Attest. `tee` restricts routing to TEE endpoints. | S4, S2 |

### Failing closed when no provider satisfies the policy
- Errors page: **503** — "There is no available model provider that meets your routing requirements" [S10].
- Provider Routing page: **404** when the request's `only` and the account allowlist leave no provider [S4]. The Embeddings page also documents a 404 "No endpoints found that support …" for an unsupported input shape [S17].
- FAQ: "If you specify provider routing in your request, but none of the providers match the level of privacy specified in your account settings, you will get an error and your request will not complete." No status code is given [S18].
- **Treat both 404 and 503 (and any non-2xx) as a policy failure that ends the request.** Never retry with relaxed preferences automatically.

---

## 4. Models listing

- **URL and auth:** `GET https://openrouter.ai/api/v1/models`. Auth is **Optional** [S14].
  - `GET /api/v1/models/user` is **Required** (bearer). It returns the catalog filtered by the key's provider preferences, privacy settings and guardrails [S14][S19].
  - Also available: `GET /api/v1/model/{author}/{slug}` and `GET /api/v1/models/{author}/{slug}/endpoints`, both with optional auth [S14].
- **Default modality:** only text-output models are returned unless you pass `output_modalities` [S14][S15].
- **Query parameters:** `output_modalities`, `input_modalities`, `endpoints`, `supported_parameters`, `sort`, `min_price` / `max_price` (**$/M tokens**), `context`, `zdr=true`, `region`, `q`, `offset`, `limit` (max 1000) [S14].
  - The `zdr=true` filter "filters the catalog only; it doesn't restrict routing" [S14].
- **Root response:** `{ data: Model[], total_count, links: { next } }` [S15].
- **Model fields** [S15]:
  - Identity and description: `id`, `canonical_slug` ("never changes"), `name`, `created`, `description`.
  - Limits and capabilities: `context_length`, `architecture`, `pricing`, `top_provider`, `per_request_limits`, `supported_parameters`, `default_parameters`, `expiration_date`, `benchmarks`.
  - `architecture`: `input_modalities[]`, `output_modalities[]`, `tokenizer`, `instruct_type`.
  - `top_provider`: `context_length`, `max_completion_tokens`, `is_moderated`.
- **Pricing units — strings, USD per token:**
  - "All pricing values are in USD per token/request/unit. A value of `"0"` indicates the feature is free." [S15]
  - Fields: `prompt`, `completion`, `request`, `image`, `web_search`, `internal_reasoning`, `input_cache_read`, `input_cache_write`, and an optional `overrides[]` [S15].
  - Example: `"prompt": "0.0000025"` means $2.50 per million tokens [S15].
  - `overrides` can make price depend on prompt length or on UTC time window and day [S15].
  - Sentinel values: `"-1"` for dynamic routers such as `openrouter/auto`, and `"0"` for `:free` models [S14].
  - **Unit mismatch:** the catalog prices per token, while `provider.max_price` and the `min_price` / `max_price` catalog filters use $/M tokens [S2][S4][S14].
- **`:free` variants:**
  - A catalog variant, listed as its own entry with its own pricing, context and endpoints. It only exists for models that list one [S20][S14].
  - "Free variants … may have different rate limits or availability compared to paid versions." [S20]
  - A `models` fallback array containing a paid model is billed if the request falls back [S20].
  - Rate limits: **20 requests/minute**, and **50 requests/day** if under 10 credits purchased all-time or **1000/day** with at least 10 [S21]. FAQ: free models "are usually not suitable for production use" [S18].
  - A negative credit balance can produce 402 "including for free models" [S21].
- **Can free status change?** "Free model availability changes frequently" [S22]. Models in general "are added and removed by providers independently" [S9]. A model that is free today cannot be assumed free tomorrow.
- **Free models and data policy:** account settings for training have "separate settings for paid and free models" [S23]. A documented per-free-model data policy: **not found in docs**. Assume free endpoints may log or train unless the routing filters exclude them.

---

## 5. Embeddings — documented

- **Endpoint:** `POST https://openrouter.ai/api/v1/embeddings`. Catalog at `GET /api/v1/embeddings/models` (auth Optional) or `GET /api/v1/models?output_modalities=embeddings` [S1][S14][S17].
- **Request** (required: `model`, `input`) [S24]:
  - `input`: a string, string[], token arrays, multimodal content parts, or `string[][]` for contextual document chunks.
  - Optional: `dimensions`, `encoding_format` (`float` | `base64`), `input_type`, `provider` (the same `ProviderPreferences` schema), `user`, `session_id`.
- **Response:** `{ object: "list", data: [{ object: "embedding", embedding: number[] | base64 string, index, document_index? }], model, usage: { prompt_tokens, total_tokens, cost?, cost_details? } }` [S24].
- **Example models named in the docs:** `openai/text-embedding-3-small`, `openai/text-embedding-3-large`, `perplexity/pplx-embed-v1-0.6b`, `cohere/embed-5-fast` [S17]. The live list comes from the catalog.
- **Limitations:**
  - No streaming.
  - Error list includes 400, 401, 402, 404, 429 and 529 "Provider Overloaded" [S17].
  - The guide's provider example shows `data_collection: "deny"` [S17].
  - Whether `zdr` filters embedding providers the same way as chat: **not explicitly stated in docs**, although the shared schema includes the field. Verify manually.

---

## 6. Usage and cost

### `usage` object on Chat Completions responses [S1][S11]
- `prompt_tokens`, `completion_tokens`, `total_tokens`.
- `prompt_tokens_details`: `cached_tokens`, `cache_write_tokens`, `audio_tokens`, `video_tokens`.
- `completion_tokens_details`: `reasoning_tokens`, plus others.
- `cost` ("Cost in credits"; the usage guide calls it "The total amount charged to your account"), `is_byok`.
- `cost_details`: `upstream_inference_cost`, `upstream_inference_prompt_cost`, `upstream_inference_completions_cost`, `server_tool_cost`.
- Credits are USD-denominated: "OpenRouter uses a credit system where the base currency is US dollars" [S18].
- Token counts use the model's native tokenizer [S1].

### Generation stats
- `GET /api/v1/generation?id=gen-…` [S25][S1].
- The `id` must match `^gen-[0-9A-Za-z-]+$`, max 128 characters [S25].
- `data` fields include:
  - Cost: `total_cost` (USD), `usage` (USD), `upstream_inference_cost`, `is_byok`, `cache_discount`.
  - Tokens: `tokens_prompt`, `tokens_completion`, `native_tokens_prompt`, `native_tokens_completion`, `native_tokens_reasoning`, `native_tokens_cached`.
  - Routing and timing: `provider_name`, `model`, `finish_reason`, `native_finish_reason`, `latency`, `generation_time`, `streamed`, `cancelled`, `data_region`.
  - Attribution: `http_referer`, `app_id`, `user_agent`, `session_id`, `external_user`.
- Through this endpoint, `upstream_inference_cost` is only populated for BYOK requests [S11].

### Key info
- `GET https://openrouter.ai/api/v1/key` [S21].
- `data` fields [S21]:
  - Key limit: `label`, `limit` (null = unlimited), `limit_reset`, `limit_remaining`, `include_byok_in_limit`.
  - Budgets: `budgets[]`, `effective_budget`.
  - Usage: `usage`, `usage_daily`, `usage_weekly`, `usage_monthly`, and the matching `byok_usage*` fields.
  - Free tier: `is_free_tier` ("Whether the user has paid for credits before"), `free_model_daily_requests: {used, limit, remaining}`.
- The old `rate_limit` object is "deprecated … safe to ignore". The per-minute free limit is not reported [S21].
- Per-IP burst limits apply to `/key` and `/credits` [S21].

### Credits
- `GET /api/v1/credits` returns `{ data: { total_credits, total_usage } }` [S26].
- **It needs a Management key.** A normal inference key gets 403 "Only management keys can perform this operation" [S26]. Attest should not ask for a management key.

### Are per-key credit limits hard, provider-enforced limits?
- The limit is enforced by **OpenRouter**, not by the model provider: "Once a key has used its credit limit, requests with it are rejected" [S5]. Budget errors are returned "before it reaches a provider" [S10][S21].
- It is **not documented as a precise hard cap on spend.** The documented 403 example reads "$52.00 of $50.00 used" [S10][S21], which suggests a request already running can push spend past the limit.
- The in-flight spending budget estimates cost up front, but only for some prepaid accounts [S21].
- **The docs give two status codes for an exhausted key limit:**
  - **402** with `limit_source: "openrouter_key_limit"` in the Credit limits section [S21].
  - **403** with the same `limit_source` in Budget errors [S10][S21].
  - Handle both.

---

## 7. Errors

- **Body shape:** `{ "error": { "code": number, "message": string, "metadata"?: object } }`. The HTTP status matches `error.code` when the request is invalid or out of credits [S10].
- **A 200 response can still be an error:**
  - After a provider accepts the request, "the returned HTTP response status will be `200` and any error … will be emitted in the response body". A non-streaming request can then receive "a `200 OK` whose JSON body holds only an `error` object and no `choices`" [S10].
  - **Always check for `error` in the body.**
- **Status codes** [S10][S2]:
  - **400** bad request.
  - **401** invalid credentials.
  - **402** insufficient credits, or in-flight budget (`limit_source` is `openrouter_in_flight_budget`, `openrouter_credits` or `openrouter_key_limit`).
  - **403** forbidden: guardrail block, moderation flag, budget exhausted, `content_policy_violation`, `refusal`.
  - **404** model or resource not found.
  - **408** timed out.
  - **413** payload too large.
  - **422** unprocessable.
  - **429** rate limited.
  - **500** server error (message masked).
  - **502** "Your chosen model is down or we received an invalid response from it".
  - **503** "no available model provider that meets your routing requirements". The `error_type` table also maps 503 to `provider_overloaded`.
  - **504** `timeout` (`error_type` table).
  - **524** edge timeout and **529** provider overloaded (OpenAPI).
- **Moderation metadata (403):** `reasons[]`, `flagged_input` (truncated to 100 characters), `provider_name`, `model_slug` [S10]. `flagged_input` echoes part of the prompt back. Attest must not log it carelessly.
- **Typed errors:** `error.metadata.error_type` is the documented stable field to branch on. Values include `context_length_exceeded`, `authentication`, `payment_required`, `rate_limit_exceeded`, `provider_overloaded`, `provider_unavailable`, `invalid_request`, `content_policy_violation`, `refusal`, `timeout`, `server`, `unmapped` [S10].
- **Retry guidance:**
  - `Retry-After` may appear on 429, on 503, and on 402 when the source is `openrouter_in_flight_budget`.
  - "A `402` without the header is not a wait-and-retry case."
  - For 429: "Retry with exponential backoff … Honor the `Retry-After` header when present."
  - Budget 403s carry no `Retry-After`; the wait "is usually hours or days".
  - Sources: [S10][S21].
- **Rate limits:**
  - Free models: 20 rpm; 50/day or 1000/day [S21].
  - OpenRouter-issued 429s for free models carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. Successful responses do not include them [S21].
  - "Making additional accounts or API keys will not affect your rate limits" [S21].
  - Paid models have "no platform-level request cap", but upstream providers can still return 429 [S21].
- **Reasoning models and `max_tokens`:** a 200 with `finish_reason: "length"` and empty content means reasoning used the whole budget. "Retrying does not help" [S10].
- **Prompt charges without output:** "you may still be charged for the prompt processing cost by the upstream provider, even if no content is generated" [S10].

---

## 8. Privacy and data policy

Quoted carefully. These are OpenRouter's own statements; this note does not verify them.

- **OpenRouter's own storage** [S27]:
  - "OpenRouter does not store your prompts or responses, *unless* you opt in to one or both of the following, or content is flagged as potential CSAM."
  - The two opt-ins are Private Input & Output Logging and "OpenRouter Use of Inputs/Outputs" (a 1% discount). Both are "Off by default".
- **CSAM screening** [S27][S16]:
  - "OpenRouter will screen inference requests, including ZDR traffic, for child sexual abuse material (CSAM) in flight. Content flagged as potential CSAM may be retained for human review, reporting, and preservation where required by law."
- **Anonymous categorization** [S27]:
  - "OpenRouter samples a small number of prompts for categorization to power our reporting and model ranking. If you are not opted in … any categorization of your prompts is stored completely anonymously and never associated with your account or user ID. The categorization is done by model with a zero-data-retention policy."
  - This means some prompt content is processed by OpenRouter beyond routing even without opt-in. The docs say only the categorization is stored, anonymously.
- **Metadata:** "OpenRouter does store metadata (e.g. number of prompt and completion tokens, latency, etc) for each request" [S27]. FAQ: "We do zero logging of your prompts/completions, even if an error occurs, unless you opt-in" [S18].
- **If Input & Output Logging is enabled** [S28]:
  - "Data is retained for a minimum of 3 months, and may be retained beyond 3 months at OpenRouter's discretion unless you request deletion."
  - Org admins can view all logged content.
  - Attest should tell the owner to keep this **off**, or to exclude the Attest key with the "Excluded API Keys" filter.
- **Providers: training and retention** [S23]:
  - Each provider has its own policy, which OpenRouter reflects per endpoint.
  - "If you opt out of training in your account settings, OpenRouter will not route to providers that train."
  - There are "separate settings for paid and free models".
  - Where OpenRouter cannot establish a policy, it "take[s] a conservative stance and assume[s] that the endpoint both retains and trains on data" [S16].
- **Three data-policy tiers** [S16]:
  - ZDR: "No routine storage after processing".
  - Safety Retention: "OpenRouter or a provider may retain prompts and responses from any request, whether flagged or not, only to detect, investigate, and prevent abuse". Not used for training.
  - Retention and Training.
- **ZDR enforcement** [S16][S4][S23]:
  - Can be set per request (`provider.zdr: true`), at account level per model group, or by guardrail.
  - **Default:** "If you haven't chosen, self-serve accounts allow Safety Retention and enterprise accounts use ZDR only." So `zdr: true` from a self-serve account can still reach Safety Retention endpoints unless the owner sets **ZDR only** in privacy settings.
- **ZDR scope:**
  - It "only applies to provider routing for inference requests. It does not apply to plugins and tools" [S16].
  - In-memory prompt caching is "*not* considered 'retaining' data" [S16].
- **ZDR endpoint list:** `GET /api/v1/endpoints/zdr` (auth Optional). Each entry has a `safety_retention` boolean [S16][S14][S29].
- **Conflicting default for data collection:**
  - FAQ: providers that log "will not be routed to unless the model training toggle is switched on" [S18].
  - Provider Routing: the per-request `data_collection` default is `"allow"` [S4].
  - Send `data_collection: "deny"` explicitly rather than trusting either default.

---

## 9. Base URL stability, redirects, streaming cancellation

- **Versioning** [S9]:
  - "a single stable version, `v1`, selected by the URL path". There are no version headers and no date pinning.
  - Breaking changes are announced in the changelog under a **Breaking** tag.
  - Non-breaking changes ship without notice: new fields, new status codes, new enum values. "Write clients defensively: ignore response fields you don't recognize, and don't fail on unknown enum values."
- **HTTP redirects of the API base URL:** **Not found in docs.**
  - The only "redirect" mentioned is model-slug alias resolution, for example `anthropic/claude-3-5-sonnet` resolves to `anthropic/claude-3.5-sonnet` [S15].
  - Recommendation: pin `https://openrouter.ai/api/v1` and do not follow cross-host redirects automatically, because they would carry the bearer key.
- **Streaming cancellation** [S30]:
  - "Streaming requests can be cancelled by aborting the connection. For supported providers, this immediately stops model processing and billing."
  - "For non-streaming requests or unsupported providers, the model will continue processing and you will be billed for the complete response."
  - Streams include `: OPENROUTER PROCESSING` keep-alive comment lines, which parsers must skip.
- **For Attest:** with non-streaming requests, a user's "Cancel" only stops Attest waiting for the answer; billing still happens. Say so in the UI.

---

## 10. Implications for Attest

### Recommended request shape (non-streaming, fail closed)
```jsonc
POST https://openrouter.ai/api/v1/chat/completions
Authorization: Bearer <user-supplied key>
Content-Type: application/json
// no HTTP-Referer / X-OpenRouter-Title by default (optional per S1)

{
  "model": "<user-selected id, pinned, never ~alias, never openrouter/auto or openrouter/free>",
  "messages": [
    { "role": "system", "content": "<instructions; answer only from passages; output per schema>" },
    { "role": "user", "content": "<selected question(s) + selected evidence passages>" }
  ],
  "max_tokens": 1024,             // max_completion_tokens is the newer name; verify which the chosen model honours
  "temperature": 0,
  "seed": 42,                      // best effort; determinism not guaranteed (S7)
  "stream": false,
  "response_format": {
    "type": "json_schema",
    "json_schema": { "name": "attest_answer", "strict": true, "schema": { /* additionalProperties:false, all required */ } }
  },
  "provider": {
    "data_collection": "deny",
    "zdr": true,
    "require_parameters": true,
    "allow_fallbacks": false,
    "max_price": { "prompt": "<$/M>", "completion": "<$/M>" }   // optional, $ per MILLION tokens
  }
}
```
Do not send `models`, `route`, `user`, `session_id`, `metadata`, `plugins` or `debug`.

Trade-off: privacy comes from the `zdr` and `data_collection` filters, not from `allow_fallbacks`. With `allow_fallbacks: false` and no `order`, only the top-ranked provider is tried [S4]. That makes the result predictable, but a single provider outage becomes a hard failure. Keep it `false` (the brief's choice). If reliability suffers, a later option is to allow fallbacks inside the filtered pool. Whether fallbacks honour the filters is implied by the docs but not stated outright; verify before relaxing.

### Must be user-configured (never hard-coded)
1. The API key: stored locally in the OS keychain and never logged. Recommend that the owner sets a per-key credit limit [S5].
2. The model id: chosen from `GET /api/v1/models?supported_parameters=structured_outputs`, then checked against that model's `/endpoints` [S14].
3. Spend caps: a local per-run cap in USD, computed from per-token catalog prices times prompt tokens plus `max_tokens`, with optional `max_price` in $/M.
4. Account-side settings Attest cannot set per request. Show them as a checklist:
   - Privacy: **ZDR only** (to exclude Safety Retention) and training opt-out for paid and free models.
   - Observability: Input & Output Logging **off**, or the Attest key excluded.
   - Broadcast: off.
   - "OpenRouter Use of Inputs/Outputs": off.

### Must fail closed
- Any non-2xx response, specifically 404 or 503 for no eligible provider. Never retry with weaker `provider` settings.
- A 200 whose body contains `error`, or a missing or empty `choices` [S10].
- `finish_reason` other than `stop`, for example `length`, `content_filter` or `error`, or a message with `refusal` [S1][S10].
- Content that does not parse as JSON or fails **local** validation against the same schema. Strict mode is not guaranteed on every endpoint [S8].
- A chosen model that is `:free`, priced `"-1"`, or whose price changed above the user's cap since it was selected.
- 402 or 403 budget errors: stop the batch and show `limit_source` without retrying, except 402 `openrouter_in_flight_budget` with `Retry-After` [S21].
- 429: back off using `Retry-After`, with a small capped number of retries, then stop [S10][S21].
- Never log `error.metadata.flagged_input` or raw provider payloads (`metadata.raw`), because they can contain prompt text [S10].

### Open questions to verify manually once the owner has a key
1. Which status and `error_type` are returned when `zdr: true` plus `data_collection: "deny"` plus `require_parameters: true` leaves no endpoint: 404 or 503?
2. Does an unknown or misspelled `provider` field return 400 (`additionalProperties: false`) or get ignored?
3. Does `max_price` accept numbers as well as strings?
4. Does the chosen model honour `max_tokens`, `max_completion_tokens`, or both?
5. Do `allow_fallbacks: true` retries stay inside the `zdr` / `data_collection` filtered pool? (Implied, not stated.)
6. The account's Safety Retention setting: confirm "ZDR only" is selected, and check `safety_retention` for the chosen endpoints via `/api/v1/endpoints/zdr`.
7. Is an exhausted per-key limit reported as 402 or 403? How far can one request overshoot it?
8. Does `zdr` filter embeddings routing (if Attest ever uses remote embeddings)?
9. Does `GET /api/v1/models/user` reflect the account privacy settings well enough to filter the model picker?
10. Does `usage.cost` match `GET /api/v1/generation` `total_cost` for the same id? Is the generation lookup needed at all? (It adds another call that carries metadata.)

---

## Sources (all accessed 2026-12-10)
- [S1] API Reference overview — https://openrouter.ai/docs/api_reference/overview.md
- [S2] Create a chat completion (OpenAPI) — https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion.md
- [S3] In-region note within Provider Routing / Provider Logging — https://openrouter.ai/docs/guides/routing/provider-selection.md ; https://openrouter.ai/docs/guides/privacy/provider-logging.md
- [S4] Provider Routing — https://openrouter.ai/docs/guides/routing/provider-selection.md
- [S5] Authentication — https://openrouter.ai/docs/api_reference/authentication.md
- [S6] App Attribution — https://openrouter.ai/docs/app-attribution.md
- [S7] Parameters — https://openrouter.ai/docs/api_reference/parameters.md
- [S8] Structured Outputs — https://openrouter.ai/docs/guides/features/structured-outputs.md
- [S8b] Response Healing plugin — https://openrouter.ai/docs/guides/features/plugins/response-healing.md
- [S9] API Versioning — https://openrouter.ai/docs/api_reference/versioning.md
- [S10] Errors and Debugging — https://openrouter.ai/docs/api_reference/errors-and-debugging.md
- [S11] Usage Accounting — https://openrouter.ai/docs/cookbook/administration/usage-accounting.md
- [S12] Model Fallbacks — https://openrouter.ai/docs/guides/routing/model-fallbacks.md (linked from S4/S20; not fetched directly — the claim cited here comes from S20's billing warning)
- [S13] In-Region Routing — https://openrouter.ai/docs/guides/features/in-region-routing.md (not fetched directly — the plan requirement is quoted from S4 and S23)
- [S14] Models API guide — https://openrouter.ai/docs/api_reference/models.md
- [S15] Models overview (schema) — https://openrouter.ai/docs/guides/overview/models.md
- [S16] Zero Data Retention — https://openrouter.ai/docs/guides/features/zdr.md
- [S17] Embeddings guide — https://openrouter.ai/docs/api_reference/embeddings.md
- [S18] FAQ — https://openrouter.ai/docs/faq.md
- [S19] List models filtered by user preferences (OpenAPI) — https://openrouter.ai/docs/api/api-reference/models/list-models-filtered-by-user-provider-preferences-privacy-settings-and-guardrails.md
- [S20] Free Variant — https://openrouter.ai/docs/guides/routing/model-variants/free.md
- [S21] Limits — https://openrouter.ai/docs/api_reference/limits.md
- [S22] Free Models Router — https://openrouter.ai/docs/guides/routing/routers/free-router.md
- [S23] Provider Logging — https://openrouter.ai/docs/guides/privacy/provider-logging.md
- [S24] Submit an embedding request (OpenAPI) — https://openrouter.ai/docs/api/api-reference/embeddings/submit-an-embedding-request.md
- [S25] Get request & usage metadata for a generation (OpenAPI) — https://openrouter.ai/docs/api/api-reference/generations/get-request-&-usage-metadata-for-a-generation.md
- [S26] Get remaining credits (OpenAPI) — https://openrouter.ai/docs/api/api-reference/credits/get-remaining-credits.md
- [S27] Data Collection — https://openrouter.ai/docs/guides/privacy/data-collection.md
- [S28] Input & Output Logging — https://openrouter.ai/docs/guides/features/input-output-logging.md
- [S29] Preview the impact of ZDR on the available endpoints (OpenAPI) — https://openrouter.ai/docs/api/api-reference/endpoints/preview-the-impact-of-zdr-on-the-available-endpoints.md
- [S30] Streaming — https://openrouter.ai/docs/api_reference/streaming.md
- Index used for discovery — https://openrouter.ai/docs/llms.txt , https://openrouter.ai/docs/_llms/docs.txt , https://openrouter.ai/docs/_llms/api-reference.txt
