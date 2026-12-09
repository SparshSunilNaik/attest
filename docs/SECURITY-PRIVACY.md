# Security and privacy

Attest processes confidential company documents and security answers on one computer. This document covers the threat model, the controls in place and how each one was verified.

## Data handling

- **Local only.** The server binds to 127.0.0.1 and refuses any non-loopback interface. It makes no outbound connections apart from an optional Ollama on the same machine, which is validated as loopback. There is no telemetry, analytics, remote font loading or CDN.
- **Storage.** Data lives in `~/Library/Application Support/Attest` or `ATTEST_DATA_DIR`. Directories are `0700` and files `0600`: the database, WAL, managed copies, exports and backups. Imported originals are stored content-addressed per workspace and are never modified.
- **Encryption.** Attest does not encrypt data at rest. Protection relies on macOS account permissions and FileVault. The UI and README state this plainly.
- **Deletion.** Deleting a source removes its revisions, segments, passages, index entries and managed file (if nothing else uses it). Answers that cited it keep a bounded quote for audit and go back to review. Deleting a workspace removes all of its rows, its managed files and its audit events.
- **Backups** contain private data. They are written `0600` in the private folder and carry a SHA-256 manifest. Restore only ever writes into an empty folder.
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

## Known gaps

- No authentication. Anyone who can use this macOS account, or reach its loopback port, can use Attest. There is a single local user by design.
- No at-rest encryption beyond FileVault.
- BM25 statistics are global across workspaces. Ranking scores can therefore be influenced, in principle, by another workspace's vocabulary. No content or identifiers cross workspaces.
- Resistance to prompt injection has not been tested with a real model.
- Not externally penetration-tested. No third-party security review.
