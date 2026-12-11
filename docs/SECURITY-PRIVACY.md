# Security and privacy

Attest processes confidential company documents and security answers on one computer. This document covers the threat model, the controls in place and how each one was verified.

## Data handling

- **Local only by default.** The server binds to 127.0.0.1 and refuses any non-loopback interface. In the default **Private mode** it makes no outbound connections apart from an optional Ollama on the same machine, which is validated as loopback. There is no telemetry, analytics, remote font loading or CDN.
- **Connected mode (optional, Session 02).** OpenRouter is the only remote service Attest can contact, at the fixed base URL `https://openrouter.ai/api/v1`, with redirects refused. Connected mode requires OpenRouter as the provider and acceptance of a versioned disclosure; switching provider or removing the key returns to Private mode. Each drafting request is shown in full before sending (passages, detected sensitive items, size, cost estimate) and is sent only with the exact preview hash. A batch is confirmed as a whole; every request it sends must equal the request shown at confirmation, otherwise that question is skipped. Remote embeddings need their own consent and are only started by a person. Company and client names are never sent; document names are omitted by default; detected secrets are redacted.
- **API keys** are write-only: kept for the session in memory, in the macOS Keychain (written through `security -i` on stdin, never as a process argument) or read from `ATTEST_OPENROUTER_API_KEY`. A key is never written to the database, logs, audit events, exports or backups, never returned to the browser after saving, and is scrubbed from provider error messages.
- **Spending.** Paid and unknown-price models are refused unless paid inference is allowed explicitly; a session budget and a daily request limit are enforced before each request; every request (and refusal) is recorded in a local usage ledger. Attest never falls back to a different model or provider.
- **Storage.** Data lives in `~/Library/Application Support/Attest` or `ATTEST_DATA_DIR`. Directories are `0700` and files `0600`: the database, WAL, managed copies, exports and backups. Imported originals are stored content-addressed per workspace and are never modified.
- **Encryption.** Attest does not encrypt data at rest. Protection relies on macOS account permissions and FileVault. The UI and README state this plainly.
- **Deletion.** Deleting a source removes its revisions, segments, passages, index entries and managed file (if nothing else uses it). Answers that cited it keep a bounded quote for audit and go back to review. Deleting a workspace removes all of its rows, its managed files and its audit events.
- **Backups** contain private data. They are streamed in bounded memory into a `.partial` file that is renamed only when complete (`0600`, private folder) and carry a SHA-256 manifest plus per-entry CRCs. Verification and restore stream each entry and refuse truncated, oversized, duplicate-path, traversal and bomb-like archives. Restore only ever writes into an empty folder. Keys are never in a backup because they never live in the data folder.
- **Logs** contain the method, path and error class only. Document content and request bodies are never logged.

## Threats and controls

| Threat | Control | Verified by |
| --- | --- | --- |
| Network exposure | Loopback bind only; non-loopback host refused at startup | `security.test.ts` |
| DNS rebinding | Host header must be a loopback host:port, otherwise 421 | `security.test.ts` |
| CSRF / cross-origin writes | Required `X-Attest-Request` header plus same-origin `Origin`; no CORS headers | `security.test.ts`, `e2e/hostile.spec.ts` |
| XSS / Markdown and HTML injection | React escapes all text; Markdown is stripped to plain text and HTML stays literal; CSP `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` | CSP enforced in browser tests (they caught inlined fonts) |
| Disguised or unsupported files | Extension must match magic bytes or structure; legacy, macro-enabled, encrypted and VBA packages rejected; text must be UTF-8 without NUL | `security.test.ts`, `e2e/hostile.spec.ts` |
| ZIP bombs / traversal | Central-directory limits, ratio check, inflation capped at declared size, unsafe paths rejected | `security.test.ts` (lying-size ZIP) |
| XXE / entity expansion | Any DTD or ENTITY in package XML is rejected | `security.test.ts` |
| Malicious document payloads | Parsing in a worker with timeout and heap limit; macros, scripts, ActiveX, external links and templates never executed or followed; pdf.js in Node with fonts disabled and no network | `jobs.test.ts` (timeout) |
| Path traversal | Blob paths derived only from validated ids and hex hashes, then resolved and checked against the root; file names sanitised; export and backup names validated | `security.test.ts` |
| Formula injection in CSV | Cells starting with `= + - @ TAB CR` are prefixed with `'` | `integrity.test.ts` |
| Unsafe spreadsheet links | External links reported, never refreshed; write-back writes plain inline strings only | parser warnings |
| SSRF / remote inference | Ollama URL must be loopback; redirects refused; cloud-proxied models refused | `security.test.ts`, `model.test.ts` |
| Prompt injection inside documents | Evidence is quoted in delimited blocks and the prompt declares it untrusted data; output is schema-validated; citations must be server IDs; claims are verified deterministically; yes/no downgraded when unsupported; a human approves | `model.test.ts` (mock model; a real model's resistance is untested) |
| FTS query injection | Every query term is quoted | `security.test.ts` |
| Cross-workspace leakage | Every query is scoped by workspace; evidence from another workspace is rejected when citing | `security.test.ts` |
| Unsafe downloads | `Content-Disposition: attachment`, sanitised names, `nosniff`, `no-store` | `integrity.test.ts` |
| Stale or forged approvals | Approval bound to revision id plus text hash; client must echo the hash; blockers acknowledged explicitly | `integrity.test.ts`, eval approval checks |
| Silent remote transmission | Private mode by default; Connected mode needs the provider and a versioned disclosure; per-request preview hash; batch-level confirmed hashes; remote embeddings need separate consent and never extend automatically on import | `openrouter.test.ts`, `security-s02.test.ts`, `e2e/openrouter-mock.spec.ts` (all with a mock transport and external fetch blocked) |
| Secrets sent to a provider | Pattern-based secret and personal-data detection; redaction before drafting **and** embedding (a test caught and fixed an embedding path that skipped redaction); sensitive findings must be acknowledged | `openrouter.test.ts` |
| Credential leakage | Write-only key; never in DB, logs, audit, exports, backups or responses; scrubbed from errors; Keychain via stdin | `openrouter.test.ts`, `security-s02.test.ts` |
| Runaway spending | No paid or unknown-price models unless allowed; session budget; daily request limit; batch plan checks the whole batch up front; systemic errors pause a batch | `openrouter.test.ts`, `batch.test.ts` |
| Model output mixing / poisoned index | One semantic index per workspace pinned to provider, model and dimension; mismatches refused | `openrouter.test.ts` |
| Hostile backup archives | Streaming reader with directory limits, CRC and declared-size enforcement during inflation | `backup-stream.test.ts` |
| CSRF on new routes | Batch, embedding, AI, key, catalogue and claim-link writes all require the CSRF header and same origin | `security-s02.test.ts` |

## Known gaps

- No authentication. Anyone who can use this macOS account, or reach its loopback port, can use Attest. There is a single local user by design.
- No at-rest encryption beyond FileVault.
- BM25 statistics are global across workspaces. Ranking scores can therefore be influenced, in principle, by another workspace's vocabulary. No content or identifiers cross workspaces.
- Resistance to prompt injection has not been tested with a real model. No real OpenRouter request was made in Session 02; provider-side behaviour (data-collection and zero-retention routing, actual billing) is documented from OpenRouter's documentation but not observed.
- Secret detection is pattern-based and will miss some secrets; the preview exists so a person can check.
- Not externally penetration-tested. No third-party security review.

## Session 03 additions (2026-12-11)

| Risk | Control | Test |
| --- | --- | --- |
| Paid inference despite "free" naming | Free-only mode (default, cannot be combined with paid): before every request, the exact model and every provider endpoint must publish $0 for every price field; unknown, variable, missing or conditional prices fail; the check is repeated when older than 15 minutes; requests carry `max_price` 0 and no fallback `models`, `plugins` or `tools` | `freeonly.test.ts` (paid, partly paid `:free`, unknown, stale, batch re-check, embeddings) |
| Charges discovered after the fact | A reported cost above zero, or a response from another model family, stops all remote requests, switches to Private mode and keeps the response unsaved; only a person clears it | `freeonly.test.ts` |
| Retries multiplying requests | Each attempt is checked against the daily limit before sending and recorded with its attempt number | `freeonly.test.ts` |
| Privacy weakened to make a free model work | A free model with no zero-data-retention endpoint is refused before sending when ZDR is required; the setting is never relaxed automatically | `freeonly.test.ts` |
| Stale queued batch requests | Every batch item re-runs consent, preview hash, price and ZDR checks; a price change pauses the batch; requests are paced (≥3.5 s) to respect free-model rate limits | `freeonly.test.ts`, `openrouter.test.ts` |
| Prompt injection in imported documents | AI-directed instructions are flagged in the outbound preview and need acknowledgement; drafting rules state that evidence and questions are data and that the model has no tools and cannot approve; a fabricated citation is dropped; a certification backed only by unreviewed text is a blocker; settings cannot be changed by model output | `injection.test.ts` |
| Approving a note instead of an answer | Confirmation-only revisions cannot be approved (server-side `not_an_answer`) | eval approval-integrity check 7 |
| Dependency advisories | `fflate` patched to 0.8.3 (ZIP64 loop); ExcelJS's `unzipper` pinned to 0.12.4 (Zip Slip fix; still no unlicensed `buffers`); two moderate advisories remain inside ExcelJS (`uuid` with caller-supplied buffers, `glob` ignore patterns), with no user-controlled path | `pnpm audit --prod` (2026-12-11) |
| Public metadata requests | Price, endpoint and ZDR checks send no key and no document content, and only in Connected mode or at send time | `openrouter.test.ts` (no authorization header on metadata requests) |
| Owner data | Real-model testing used only an isolated data folder (`.data/model-trial`) with fictional workspaces; the owner's workspace stayed in Private mode and was never opened or transmitted | session record |

Unchanged and re-verified by the full test suite: DNS-rebinding and cross-site request protection, cross-workspace isolation, upload limits and archive bomb protection, malicious XML, formula-injection escaping, credential exclusion from backups and exports, redirect refusal and provider error sanitisation.

Limits: application-side price checks are not a billing guarantee (use a key credit limit); secret and instruction detection is pattern-based; OpenRouter's privacy routing is a request Attest cannot verify.
