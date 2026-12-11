/**
 * OpenRouter integration through a CONTROLLED MOCK transport. No network request is made, no API key exists,
 * and nothing is spent. These tests check Attest's safeguards, not any real model's behaviour.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, unzipSync } from 'fflate';
import { rmSync } from 'node:fs';
import { scratchDir } from './scratch.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main.ts';
import { createApp } from '../src/http/app.ts';
import type { Transport } from '../src/providers/openrouter.ts';
import { CredentialStore } from '../src/providers/credentials.ts';
import { createBackup } from '../src/backup/backup.ts';

const FAKE_KEY = 'sk-or-v1-FAKEfakeFAKEfake0123456789abcdefFAKE';
type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
const calls: Call[] = [];
type Reply = () => { status: number; body: string; headers?: Record<string, string> };
let replies: Reply[] = [];
/** Per-model endpoint pricing served by the mock (metadata requests are answered here, not from the reply queue). */
const ENDPOINTS: Record<string, Record<string, string>[]> = {
  'acme/fictional-free:free': [{ prompt: '0', completion: '0', request: '0', image: '0' }, { prompt: '0', completion: '0' }],
  'acme/fictional-model': [{ prompt: '0.0000005', completion: '0.0000015' }],
  'acme/sneaky:free': [{ prompt: '0', completion: '0' }, { prompt: '0.000001', completion: '0.000002' }],
  'acme/no-json': [{ prompt: '0', completion: '0' }],
  'acme/fictional-embed:free': [{ prompt: '0', completion: '0' }],
};
const EMBED_CATALOG = { data: [
  { id: 'acme/fictional-embed:free', name: 'Fictional embeddings', pricing: { prompt: '0', completion: '0' } },
  { id: 'acme/paid-embed', name: 'Paid embeddings', pricing: { prompt: '0.00000002', completion: '0' } },
] };
const metadata = (url: string): ReturnType<Reply> | null => {
  const m = url.match(/\/api\/v1\/models\/(.+)\/endpoints$/);
  if (m) {
    const eps = ENDPOINTS[m[1]!];
    return eps ? { status: 200, body: JSON.stringify({ data: { id: m[1], endpoints: eps.map((pricing, i) => ({ provider_name: `Provider${i + 1}`, pricing, status: 0 })) } }) } : { status: 404, body: JSON.stringify({ error: { code: 404, message: 'Model not found' } }) };
  }
  if (url.endsWith('/api/v1/embeddings/models')) return { status: 200, body: JSON.stringify(EMBED_CATALOG) };
  if (url.endsWith('/api/v1/endpoints/zdr')) return { status: 200, body: JSON.stringify({ data: Object.keys(ENDPOINTS).map((model_id) => ({ model_id, provider_name: 'Provider1', safety_retention: false })) }) };
  return null;
};
const transport: Transport = async (url, init) => {
  calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
  if (init.signal.aborted) throw new Error('aborted');
  const r = metadata(url) ?? (replies.shift() ?? ((): ReturnType<Reply> => ({ status: 500, body: '{}' })))();
  return { status: r.status, headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null }, text: async () => r.body };
};
const ok = (content: unknown, usage: Record<string, unknown> = { prompt_tokens: 900, completion_tokens: 120, cost: 0 }): Reply => () => ({ status: 200, body: JSON.stringify({ id: 'gen-fictional-1', provider: 'FictionalHost', model: (calls.at(-1)?.body as { model?: string } | null)?.model ?? 'acme/fictional-model', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(content) } }], usage }) });
const CATALOG = { data: [
  { id: 'acme/fictional-model', name: 'Fictional', context_length: 32000, pricing: { prompt: '0.0000005', completion: '0.0000015' }, supported_parameters: ['structured_outputs', 'response_format'] },
  { id: 'acme/fictional-free:free', name: 'Fictional free', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['structured_outputs', 'reasoning'] },
  { id: 'acme/no-json', name: 'No JSON', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['temperature'] },
  { id: 'acme/fictional-embed:free', name: 'Fictional embeddings', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['structured_outputs'] },
] };

let dir: string;
let ctx: ReturnType<typeof createContext>;
let app: ReturnType<typeof createApp>;
let ws: string;
let qid: string;
const keychainCalls: { args: string[]; stdin?: string }[] = [];
const outbound: string[] = [];
const realFetch = globalThis.fetch;

async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(`http://127.0.0.1:4317${path}`, { method, headers: { host: '127.0.0.1:4317', 'x-attest-request': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await res.text();
  let j: any = t; try { j = JSON.parse(t); } catch { /* text */ }
  return { status: res.status, body: j, raw: t };
}

beforeAll(async () => {
  // Any fetch to a non-loopback host fails the suite (the adapter must only use the injected transport).
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) { outbound.push(u.href); throw new Error('external fetch blocked in test'); }
    return realFetch(input, init);
  }) as typeof fetch;
  dir = scratchDir('attest-or-');
  ctx = createContext({ dataDir: dir, port: 4317, today: '2026-12-09', ollamaUrl: 'http://127.0.0.1:9' }, {
    openrouterTransport: transport, keychain: true, env: {},
    securityRunner: async (args, stdin) => { keychainCalls.push({ args, ...(stdin !== undefined ? { stdin } : {}) }); return { code: 0, stdout: args[0] === 'find-generic-password' ? '' : '' }; },
  });
  ctx.jobs.start();
  app = createApp(ctx);
  ws = (await req('POST', '/api/workspaces', { name: 'Fictional Widgets Ltd', reviewerName: 'R' })).body.id;
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(strToU8('# Security\n\nCustomer data is encrypted at rest with AES-256.\n\nThe staging database password: hunter2-staging is rotated monthly.\n'))]), 'security-policy.md');
  fd.append('authority', 'approved_policy');
  await app.request('http://127.0.0.1:4317/api/workspaces/' + ws + '/documents', { method: 'POST', body: fd, headers: { host: '127.0.0.1:4317', 'x-attest-request': '1' } });
  await ctx.jobs.whenIdle();
  const proj = (await req('POST', `/api/workspaces/${ws}/projects`, { name: 'P' })).body.id;
  qid = (await req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text: 'Is customer data encrypted at rest?', type: 'yes_no' })).body.id;
});
afterEach(() => { replies = []; });
afterAll(async () => { globalThis.fetch = realFetch; await ctx.jobs.stop(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('private mode (default)', () => {
  it('makes no external request on startup, import, search or no-AI drafting', async () => {
    await req('GET', '/api/ai/status');
    await req('GET', `/api/workspaces/${ws}/search?q=encryption`);
    await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'extractive' });
    expect(calls).toEqual([]);
    expect(outbound).toEqual([]);
    const s = (await req('GET', '/api/ai/status')).body;
    expect(s.mode).toBe('private');
    expect(s.provider).toBe('none');
  });
  it('refuses model discovery and remote drafting in private mode', async () => {
    expect((await req('POST', '/api/ai/catalog/refresh')).status).toBe(409);
    await req('PUT', '/api/ai/settings', { provider: 'openrouter', openrouter: { model: 'acme/fictional-model' } });
    const d = await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model' });
    expect(d.status).toBe(409);
    expect(calls).toEqual([]);
  });
  it('requires explicit consent to enable connected mode and rejects router aliases', async () => {
    expect((await req('PUT', '/api/ai/settings', { mode: 'connected' })).body.error.code).toBe('consent_required');
    expect((await req('PUT', '/api/ai/settings', { openrouter: { model: 'openrouter/auto' } })).status).toBe(400);
    expect((await req('PUT', '/api/ai/settings', { openrouter: { model: 'not a model' } })).status).toBe(400);
  });
});

describe('API key handling', () => {
  it('is write-only, masked, and never stored in the database, backups or responses', async () => {
    const s = (await req('POST', '/api/ai/key', { key: FAKE_KEY, storage: 'session' })).body;
    expect(s.key).toEqual({ configured: true, source: 'session', masked: 'sk-or…FAKE' });
    expect(JSON.stringify(s)).not.toContain(FAKE_KEY);
    ctx.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(readFileSync(join(dir, 'attest.sqlite')).includes(Buffer.from(FAKE_KEY))).toBe(false);
    const b = await createBackup(ctx);
    const files = unzipSync(new Uint8Array(readFileSync(b.path)));
    for (const [, bytes] of Object.entries(files)) expect(Buffer.from(bytes).includes(Buffer.from(FAKE_KEY))).toBe(false);
    expect((await req('POST', '/api/ai/key', { key: 'short', storage: 'session' })).status).toBe(400);
  });
  it('stores keychain keys through stdin, never as a process argument', async () => {
    const store = new CredentialStore({ keychain: true, env: {}, runner: async (args, stdin) => { keychainCalls.push({ args, ...(stdin !== undefined ? { stdin } : {}) }); return { code: 0, stdout: '' }; } });
    await store.saveToKeychain(FAKE_KEY);
    const last = keychainCalls.at(-1)!;
    expect(last.args).toEqual(['-i']);
    expect(last.args.join(' ')).not.toContain(FAKE_KEY);
    expect(last.stdin).toContain(FAKE_KEY);
  });
});

describe('connected mode with a mock transport', () => {
  beforeAll(async () => {
    const st = (await req('GET', '/api/ai/status')).body;
    await req('PUT', '/api/ai/settings', { provider: 'openrouter', mode: 'connected', acceptConsentVersion: st.consent.textVersion });
  });

  it('fetches the catalogue only on request, from the fixed base URL, without a key', async () => {
    replies.push(() => ({ status: 200, body: JSON.stringify(CATALOG) }));
    const r = await req('POST', '/api/ai/catalog/refresh');
    expect(r.body.count).toBe(4);
    const c = calls.at(-1)!;
    expect(c.url).toBe('https://openrouter.ai/api/v1/models?supported_parameters=structured_outputs');
    expect(c.headers.authorization).toBeUndefined();
    const cat = (await req('GET', '/api/ai/catalog?q=free')).body;
    expect(cat.models[0].id).toBe('acme/fictional-free:free');
  });

  it('requires a preview, flags sensitive content and redacts secrets before sending', async () => {
    await req('PUT', '/api/ai/settings', { openrouter: { model: 'acme/fictional-free:free' } });
    const before = calls.length;
    expect((await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model' })).body.error.code).toBe('preview_required');
    const p = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
    expect(p.pricing).toBe('free');
    expect(p.sensitive).toBe(true);
    expect(p.findings.some((f: any) => f.type === 'password')).toBe(true);
    const sent = JSON.stringify(p.messages);
    expect(sent).not.toContain('hunter2-staging');
    expect(sent).toContain('[redacted password]');
    expect(sent).not.toContain('security-policy'); // no document names by default
    expect(sent).not.toContain('Fictional Widgets'); // no company name
    expect((await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model', previewHash: p.hash })).body.error.code).toBe('sensitive_content');
    expect(calls.length).toBe(before);
  });

  it('sends the documented request shape and saves a verified, unapproved revision with usage', async () => {
    const p = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
    replies.push(ok({ abstain: false, yes_no: 'yes', claims: [{ text: 'Customer data is encrypted at rest with AES-256.', evidence: ['E1'] }, { text: 'We are SOC 2 Type II certified.', evidence: ['E7'] }], needs_confirmation: [] }));
    const r = await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model', previewHash: p.hash, acknowledgeSensitive: true });
    expect(r.status).toBe(200);
    const c = calls.at(-1)!;
    expect(c.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(c.headers.authorization).toBe(`Bearer ${FAKE_KEY}`);
    const b = c.body as any;
    expect(b.provider).toMatchObject({ data_collection: 'deny', zdr: true, require_parameters: true, allow_fallbacks: false });
    // Free-only: a zero price ceiling, and nothing that could route to another model or a paid feature.
    expect(b.provider.max_price).toEqual({ prompt: 0, completion: 0, request: 0, image: 0 });
    for (const k of ['models', 'plugins', 'tools', 'usage', 'route']) expect(b).not.toHaveProperty(k);
    // Reasoning models spend output tokens thinking: ask for low effort and leave reasoning text out (found in the first real run).
    expect(b.reasoning).toEqual({ effort: 'low', exclude: true });
    expect(b.response_format.type).toBe('json_schema');
    expect(b.response_format.json_schema.strict).toBe(true);
    expect(b.stream).toBe(false);
    // The exact model was verified free (every endpoint priced at zero) right before sending, without the key.
    const check = calls.findLast((x) => x.url.endsWith('/models/acme/fictional-free:free/endpoints'))!;
    expect(check.headers.authorization).toBeUndefined();
    expect(calls.indexOf(check)).toBeLessThan(calls.indexOf(c));
    expect(r.body.current.origin).toBe('model');
    expect(r.body.current.model).toBe('openrouter:acme/fictional-free:free');
    expect(r.body.rejectedCitations).toEqual(['E7']);
    expect(r.body.approved).toBe(false);
    const st = (await req('GET', '/api/ai/status')).body;
    expect(st.usage.sessionRequests).toBe(1);
    expect(st.usage.recent[0]).toMatchObject({ cost_usd: 0, cost_estimated: 0, provider_name: 'FictionalHost', response_model: 'acme/fictional-free:free', attempt: 1 });
    expect(st.freeCheck).toMatchObject({ eligible: true, fresh: true });
    expect(st.freeCheck.endpoints).toHaveLength(2);
  });

  it('free-only mode (default): refuses paid, unknown, partly paid and unpublished models before sending anything', async () => {
    const st0 = (await req('GET', '/api/ai/status')).body;
    expect(st0.openrouter.freeOnly).toBe(true);
    expect(st0.openrouter.allowPaid).toBe(false);
    // Paid inference cannot be allowed underneath free-only mode.
    expect((await req('PUT', '/api/ai/settings', { openrouter: { allowPaid: true } })).status).toBe(400);
    const chats = () => calls.filter((c) => c.url.endsWith('/chat/completions')).length;
    const attempt = async (model: string) => {
      await req('PUT', '/api/ai/settings', { openrouter: { model } });
      const p = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
      return { p, r: await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model', previewHash: p.hash, acknowledgeSensitive: true }) };
    };
    const n0 = chats();
    // Catalogue says paid: blocked at preview.
    const paid = await attempt('acme/fictional-model');
    expect(paid.p.blockers.join(' ')).toMatch(/non-zero or unknown price/);
    expect(paid.r.body.error.code).toBe('policy_blocked');
    // A ":free" name with one paid endpoint: the live endpoint check refuses it.
    const sneaky = await attempt('acme/sneaky:free');
    expect(sneaky.r.body.error.code).toBe('not_free');
    expect(sneaky.r.body.error.message).toMatch(/Provider2/);
    // Unknown to OpenRouter: the price cannot be confirmed, so nothing is sent.
    const unknown = await attempt('acme/unknown-model');
    expect(unknown.r.body.error.code).toBe('free_check_failed');
    expect(chats()).toBe(n0);
    // The refusal is remembered (and shown in the next preview) until it is re-checked.
    expect((await attempt('acme/sneaky:free')).p.blockers.join(' ')).toMatch(/could not be confirmed as free/);
    await req('PUT', '/api/ai/settings', { openrouter: { model: 'acme/fictional-free:free' } });
  });

  it('with free-only mode explicitly off, paid models still need permission and respect the session budget', async () => {
    await req('PUT', '/api/ai/settings', { openrouter: { freeOnly: false, model: 'acme/unknown-model' } });
    const p = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
    expect(p.pricing).toBe('unknown');
    expect(p.blockers.join(' ')).toMatch(/cannot be determined/);
    await req('PUT', '/api/ai/settings', { openrouter: { model: 'acme/fictional-model', allowPaid: true, sessionBudgetUsd: 0.000001 } });
    const p2 = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
    expect(p2.estimate.usd).toBeGreaterThan(0);
    expect(p2.blockers.join(' ')).toMatch(/session budget/);
    const before = calls.length;
    expect((await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model', previewHash: p2.hash, acknowledgeSensitive: true })).body.error.code).toBe('policy_blocked');
    expect(calls.length).toBe(before);
    // Turning free-only back on withdraws paid permission.
    const st = (await req('PUT', '/api/ai/settings', { openrouter: { freeOnly: true, model: 'acme/fictional-free:free', sessionBudgetUsd: 0 } })).body;
    expect(st.openrouter).toMatchObject({ freeOnly: true, allowPaid: false });
  });

  it('maps documented failures, never saves partial output and scrubs the key from errors', async () => {
    const run = async (reply: () => { status: number; body: string; headers?: Record<string, string> }) => {
      const p = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
      replies.push(reply);
      return req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model', previewHash: p.hash, acknowledgeSensitive: true });
    };
    const revBefore = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM answer_revisions')!.n;
    expect((await run(() => ({ status: 401, body: JSON.stringify({ error: { code: 401, message: `invalid key ${FAKE_KEY}` } }) }))).body.error.code).toBe('invalid_key');
    expect((await run(() => ({ status: 402, body: JSON.stringify({ error: { code: 402, message: 'Insufficient credits' } }) }))).body.error.code).toBe('insufficient_credits');
    expect((await run(() => ({ status: 404, body: '{}' }))).body.error.code).toBe('no_provider');
    expect((await run(() => ({ status: 503, body: '{}' }))).body.error.code).toBe('no_provider');
    expect((await run(() => ({ status: 302, body: '', headers: { location: 'https://evil.example/' } }))).body.error.code).toBe('redirect_refused');
    expect((await run(() => ({ status: 200, body: JSON.stringify({ error: { message: 'upstream' } }) }))).body.error.code).toBe('provider_error');
    expect((await run(() => ({ status: 200, body: JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"abstain":' } }] }) }))).body.error.code).toBe('truncated');
    expect((await run(() => ({ status: 200, body: 'not json' }))).body.error.code).toBe('malformed_response');
    expect((await run(ok('not the schema' as unknown as object))).status).toBe(502);
    expect(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM answer_revisions')!.n).toBe(revBefore);
    const all = JSON.stringify(ctx.db.all('SELECT * FROM provider_usage'));
    expect(all).not.toContain(FAKE_KEY);
  });

  it('retries 429 once using Retry-After, then succeeds; does not retry other errors', async () => {
    const p = (await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft/preview`)).body;
    replies.push(() => ({ status: 429, body: '{}', headers: { 'retry-after': '0' } }));
    replies.push(ok({ abstain: true, yes_no: 'needs_confirmation', claims: [], needs_confirmation: ['Confirm the scope.'] }));
    const n = calls.length;
    const r = await req('POST', `/api/workspaces/${ws}/questions/${qid}/draft`, { mode: 'model', previewHash: p.hash, acknowledgeSensitive: true });
    expect(r.status).toBe(200);
    expect(calls.length - n).toBe(2);
  });

  it('runs a confirmed batch: nothing is sent while planning, changed requests are skipped, a rate limit pauses it', async () => {
    await req('PUT', '/api/ai/settings', { openrouter: { model: 'acme/fictional-free:free', allowPaid: false, dailyRequestLimit: 1000, sessionBudgetUsd: 1 } });
    const proj = (await req('POST', `/api/workspaces/${ws}/projects`, { name: 'Batch' })).body.id;
    const qs: string[] = [];
    for (const t of ['Is data encrypted at rest?', 'Which algorithm protects data at rest?', 'Is customer data encrypted?']) qs.push((await req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text: t })).body.id);
    const before = calls.length;
    const plan = (await req('POST', `/api/workspaces/${ws}/projects/${proj}/batches/plan`, { mode: 'model', filter: 'unanswered' })).body;
    expect(calls.length).toBe(before); // planning never contacts the provider
    expect(plan.questions).toBe(3);
    expect(plan.estimate.requests).toBe(3);
    expect(plan.blockers).toEqual([]);
    expect(plan.estimate.sensitive).toBeGreaterThan(0);
    const create = (extra: Record<string, unknown>) => req('POST', `/api/workspaces/${ws}/projects/${proj}/batches`, { mode: 'model', filter: 'unanswered', confirmHash: plan.confirmHash, ...extra });
    expect((await create({})).body.error.code).toBe('sensitive_content');
    expect(calls.length).toBe(before);
    // First request succeeds; the second is rate limited twice (one retry), which pauses the batch.
    const claim = { abstain: false, yes_no: 'yes', claims: [{ text: 'Customer data is encrypted at rest with AES-256.', evidence: ['E1'] }], needs_confirmation: [] };
    const limited: Reply = () => ({ status: 429, body: JSON.stringify({ error: { code: 429, message: 'Rate limited' } }), headers: { 'retry-after': '0' } });
    replies.push(ok(claim), limited, limited);
    const b = (await create({ acknowledgeSensitive: true })).body;
    await ctx.jobs.whenIdle();
    let v = (await req('GET', `/api/workspaces/${ws}/batches/${b.id}`)).body;
    expect(v.status).toBe('paused');
    expect(v.pauseReason).toMatch(/Rate limited/);
    expect(v.counts.done).toBe(1);
    expect(v.counts.pending).toBe(2);
    // While paused, one question's evidence-facing request changes (a new source): that item must be skipped, not sent.
    expect((await req('PATCH', `/api/workspaces/${ws}/questions/${qs[2]}`, { text: 'Is customer data encrypted in transit?' })).status).toBe(200);
    replies.push(ok(claim));
    const sentBefore = calls.filter((c) => c.url.endsWith('/chat/completions')).length;
    await req('POST', `/api/workspaces/${ws}/batches/${b.id}/resume`);
    await ctx.jobs.whenIdle();
    v = (await req('GET', `/api/workspaces/${ws}/batches/${b.id}`)).body;
    expect(v.status).toBe('completed');
    expect(v.counts.done).toBe(2);
    expect(v.items.find((i: any) => i.questionId === qs[2]).status).toBe('skipped');
    expect(v.items.find((i: any) => i.questionId === qs[2]).error).toMatch(/differ from the one you confirmed/);
    expect(calls.filter((c) => c.url.endsWith('/chat/completions')).length).toBe(sentBefore + 1);
    for (const id of qs.slice(0, 2)) expect((await req('GET', `/api/workspaces/${ws}/questions/${id}/answer`)).body.approved).toBe(false);
  });

  it('builds a remote semantic index only on request with separate consent, never mixes models, and never extends it on import', async () => {
    const vec = (n: number, seed: number) => Array.from({ length: n }, (_, i) => Math.sin(seed + i));
    const embedReply = (dims: number): Reply => () => {
      const last = calls.at(-1)!;
      const input = (last.body as { input: string[] }).input;
      return { status: 200, body: JSON.stringify({ data: input.map((t, i) => ({ index: i, embedding: vec(dims, t.length + i) })), usage: { prompt_tokens: 10, cost: 0 } }) };
    };
    await req('PUT', '/api/ai/settings', { openrouter: { embedModel: 'acme/fictional-embed:free', dailyRequestLimit: 1000 } });
    const before = calls.length;
    // Status and search never contact the provider; building needs its own, versioned consent.
    const st = (await req('GET', `/api/workspaces/${ws}/embeddings`)).body;
    expect(st.index).toBeNull();
    expect(st.remote.allowed).toBe(false);
    const refused = await req('POST', `/api/workspaces/${ws}/embeddings/build`, { provider: 'openrouter' });
    expect(refused.body.error.code).toBe('consent_required');
    expect(refused.body.error.details.version).toBe('remote-embeddings-v1');
    expect(calls.length).toBe(before);
    for (let i = 0; i < 6; i++) replies.push(embedReply(8));
    const built = (await req('POST', `/api/workspaces/${ws}/embeddings/build`, { provider: 'openrouter', acceptConsentVersion: st.consent.version })).body;
    expect(built.index).toMatchObject({ provider: 'openrouter', model: 'acme/fictional-embed:free' });
    await ctx.jobs.whenIdle();
    const after = (await req('GET', `/api/workspaces/${ws}/embeddings`)).body;
    expect(after.index.status).toBe('ready');
    expect(after.index.dims).toBe(8);
    expect(after.embedded).toBe(after.total);
    const embedCall = calls.filter((c) => c.url.endsWith('/embeddings')).at(-1)!;
    expect(embedCall.body).toMatchObject({ model: 'acme/fictional-embed:free', provider: { data_collection: 'deny', zdr: true, allow_fallbacks: false } });
    // Passages are redacted exactly like drafting requests before they are embedded remotely.
    const sentText = JSON.stringify(calls.filter((c) => c.url.endsWith('/embeddings')).map((c) => c.body));
    expect(sentText).not.toContain('hunter2-staging');
    expect(sentText).toContain('[redacted password]');
    // Search now embeds the query remotely and fuses semantic ranks.
    replies.push(embedReply(8));
    const s1 = (await req('GET', `/api/workspaces/${ws}/search?q=${encodeURIComponent('encryption at rest')}`)).body;
    expect(s1.diagnostics.semantic.used).toBe(true);
    // A different embedding model is refused until the index is deleted: vectors are never mixed.
    await req('PUT', '/api/ai/settings', { openrouter: { embedModel: 'acme/fictional-free:free' } });
    expect((await req('POST', `/api/workspaces/${ws}/embeddings/build`, { provider: 'openrouter' })).body.error.code).toBe('index_mismatch');
    const s2 = (await req('GET', `/api/workspaces/${ws}/search?q=${encodeURIComponent('encryption at rest')}`)).body;
    expect(s2.diagnostics.semantic.used).toBe(false); // model changed: lexical only, no request
    await req('PUT', '/api/ai/settings', { openrouter: { embedModel: 'acme/fictional-embed:free' } });
    // A new import is NOT sent automatically; the remote index becomes stale instead.
    const callsBeforeImport = calls.length;
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(strToU8('# Keys\n\nEncryption keys are rotated yearly.\n'))]), 'keys.md');
    await app.request(`http://127.0.0.1:4317/api/workspaces/${ws}/documents`, { method: 'POST', body: fd, headers: { host: '127.0.0.1:4317', 'x-attest-request': '1' } });
    await ctx.jobs.whenIdle();
    expect(calls.length).toBe(callsBeforeImport);
    expect((await req('GET', `/api/workspaces/${ws}/embeddings`)).body.index.status).toBe('stale');
    // Deleting removes every vector and the index record.
    const del = (await req('DELETE', `/api/workspaces/${ws}/embeddings`)).body;
    expect(del.index).toBeNull();
    expect(ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM passage_vectors WHERE model LIKE 'openrouter:%'")!.n).toBe(0);
    // In Private mode nothing is used or sent, even with consent on record.
    await req('PUT', '/api/ai/settings', { mode: 'private' });
    const c0 = calls.length;
    await req('GET', `/api/workspaces/${ws}/search?q=encryption`);
    expect(calls.length).toBe(c0);
    const st2 = (await req('GET', '/api/ai/status')).body;
    await req('PUT', '/api/ai/settings', { mode: 'connected', acceptConsentVersion: st2.consent.textVersion });
  });

  it('every transport call used the fixed base URL', () => {
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) expect(c.url.startsWith('https://openrouter.ai/api/v1/')).toBe(true);
    expect(outbound).toEqual([]);
  });

  it('removing the key returns to private mode', async () => {
    const s = (await req('DELETE', '/api/ai/key')).body;
    expect(s.key.configured).toBe(false);
    expect(s.mode).toBe('private');
  });
});
