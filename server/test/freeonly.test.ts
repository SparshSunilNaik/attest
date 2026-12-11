/**
 * Strict free-only enforcement, through a CONTROLLED MOCK transport (no network, no key, no spend).
 * Covers the bypass routes the Session 03 brief names: retries, batches, stale metadata, model changes,
 * embeddings, restart recovery and unexpected charges.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { rmSync } from 'node:fs';
import { scratchDir } from './scratch.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main.ts';
import { createApp } from '../src/http/app.ts';
import type { Transport } from '../src/providers/openrouter.ts';
import { zeroPricing, FREE_CHECK_TTL_MS } from '../src/providers/freepolicy.ts';

const FAKE_KEY = 'sk-or-v1-FAKEfreeonlyFAKE0123456789abcdefFAKE';
type Call = { url: string; method: string; headers: Record<string, string>; body: any };
type Reply = { status: number; body: string; headers?: Record<string, string> };
const calls: Call[] = [];
let replies: (() => Reply)[] = [];
let endpoints: Record<string, Record<string, unknown>[]> = {};
let zdr: string[] = [];
const transport: Transport = async (url, init) => {
  calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
  const m = url.match(/\/api\/v1\/models\/(.+)\/endpoints$/);
  let r: Reply;
  if (m) {
    const eps = endpoints[m[1]!];
    r = eps ? { status: 200, body: JSON.stringify({ data: { id: m[1], endpoints: eps.map((pricing, i) => ({ provider_name: `P${i + 1}`, pricing })) } }) } : { status: 404, body: '{}' };
  } else if (url.endsWith('/endpoints/zdr')) {
    r = { status: 200, body: JSON.stringify({ data: zdr.map((model_id) => ({ model_id, provider_name: 'P1', safety_retention: true })) }) };
  } else if (url.endsWith('/embeddings/models')) {
    r = { status: 200, body: JSON.stringify({ data: [{ id: 'acme/embed-free:free', pricing: { prompt: '0', completion: '0' } }, { id: 'acme/embed-paid', pricing: { prompt: '0.00000002', completion: '0' } }] }) };
  } else r = (replies.shift() ?? (() => ({ status: 500, body: '{}' })))();
  return { status: r.status, headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null }, text: async () => r.body };
};
const chat = (content: unknown, extra: Record<string, unknown> = {}) => (): Reply => ({ status: 200, body: JSON.stringify({ id: 'gen-x', provider: 'P1', model: calls.at(-1)?.body?.model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0 }, ...extra }) });
const answer = { abstain: false, yes_no: 'yes', claims: [{ text: 'Customer data is encrypted at rest with AES-256.', evidence: ['E1'] }], needs_confirmation: [] };
const chats = () => calls.filter((c) => c.url.endsWith('/chat/completions'));

let dir: string;
let ctx: ReturnType<typeof createContext>;
let app: ReturnType<typeof createApp>;
let ws: string;
let proj: string;
let qid: string;
async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(`http://127.0.0.1:4317${path}`, { method, headers: { host: '127.0.0.1:4317', 'x-attest-request': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await res.text();
  let j: any = t; try { j = JSON.parse(t); } catch { /* text */ }
  return { status: res.status, body: j };
}
async function draft(q = qid) {
  const p = (await req('POST', `/api/workspaces/${ws}/questions/${q}/draft/preview`)).body;
  return req('POST', `/api/workspaces/${ws}/questions/${q}/draft`, { mode: 'model', previewHash: p.hash, acknowledgeSensitive: true });
}
const connect = async () => {
  const st = (await req('GET', '/api/ai/status')).body;
  await req('PUT', '/api/ai/settings', { provider: 'openrouter', mode: 'connected', acceptConsentVersion: st.consent.textVersion, openrouter: { model: 'acme/free:free', dailyRequestLimit: 1000 } });
};

beforeAll(async () => {
  dir = scratchDir('attest-free-');
  ctx = createContext({ dataDir: dir, port: 4317, today: '2026-12-11', ollamaUrl: 'http://127.0.0.1:9' }, { openrouterTransport: transport, keychain: false, env: {} });
  ctx.jobs.start();
  app = createApp(ctx);
  ws = (await req('POST', '/api/workspaces', { name: 'Fictional Lantern Co', reviewerName: 'R' })).body.id;
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(strToU8('# Security\n\nCustomer data is encrypted at rest with AES-256.\n'))]), 'security.md');
  fd.append('authority', 'approved_policy');
  await app.request(`http://127.0.0.1:4317/api/workspaces/${ws}/documents`, { method: 'POST', body: fd, headers: { host: '127.0.0.1:4317', 'x-attest-request': '1' } });
  await ctx.jobs.whenIdle();
  proj = (await req('POST', `/api/workspaces/${ws}/projects`, { name: 'P' })).body.id;
  qid = (await req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text: 'Is customer data encrypted at rest?', type: 'yes_no' })).body.id;
  await req('POST', '/api/ai/key', { key: FAKE_KEY, storage: 'session' });
});
beforeEach(async () => {
  replies = [];
  endpoints = { 'acme/free:free': [{ prompt: '0', completion: '0', request: '0' }], 'acme/logs:free': [{ prompt: '0', completion: '0' }], 'acme/embed-free:free': [{ prompt: '0', completion: '0' }], 'acme/embed-paid': [{ prompt: '0.00000002', completion: '0' }] };
  zdr = ['acme/free:free', 'acme/logs']; // the paid variant of acme/logs is ZDR; its free variant is not
  ctx.db.run("DELETE FROM settings WHERE key IN ('openrouter.freecheck', 'openrouter.halt')");
  await connect();
});
afterAll(async () => { await ctx.jobs.stop(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('zeroPricing (strict price parsing)', () => {
  it('accepts only prices that are all exactly zero', () => {
    expect(zeroPricing({ prompt: '0', completion: '0' }).zero).toBe(true);
    expect(zeroPricing({ prompt: '0', completion: '0', request: '0', image: '0', web_search: '0', internal_reasoning: '0', discount: 0.5 }).zero).toBe(true);
    expect(zeroPricing({ prompt: '0', completion: '0', overrides: {} }).zero).toBe(true);
  });
  it('rejects paid, variable, missing, unparseable and conditional prices, whatever the name says', () => {
    const no = (p: unknown) => expect(zeroPricing(p).zero).toBe(false);
    no(undefined);
    no({});
    no({ prompt: '0' });
    no({ prompt: '0', completion: '0.000001' });
    no({ prompt: '-1', completion: '-1' });
    no({ prompt: '0', completion: '0', request: '0.002' });
    no({ prompt: '0', completion: '0', web_search: '0.004' });
    no({ prompt: '0', completion: '0', image: 'abc' });
    no({ prompt: '0', completion: '0', input_cache_read: null });
    no({ prompt: '0', completion: '0', overrides: { tier: { prompt: '0.1' } } });
  });
});

describe('free-only enforcement at send time', () => {
  it('re-checks pricing when the cached result is stale, and refuses when a model has become paid', async () => {
    replies.push(chat(answer));
    expect((await draft()).status).toBe(200);
    const checks = () => calls.filter((c) => c.url.includes('/endpoints')).length;
    const n = checks();
    replies.push(chat(answer));
    expect((await draft()).status).toBe(200);
    expect(checks()).toBe(n); // fresh cache: no extra metadata request
    // Age the cached check past the TTL and change the published price.
    const raw = JSON.parse(ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'openrouter.freecheck'")!.value);
    raw['chat:acme/free:free'].checkedAt = new Date(Date.now() - FREE_CHECK_TTL_MS - 1000).toISOString();
    ctx.db.run("UPDATE settings SET value = ? WHERE key = 'openrouter.freecheck'", JSON.stringify(raw));
    endpoints['acme/free:free'] = [{ prompt: '0.0000001', completion: '0' }];
    const before = chats().length;
    const r = await draft();
    expect(r.body.error.code).toBe('not_free');
    expect(checks()).toBe(n + 1);
    expect(chats().length).toBe(before);
  });

  it('refuses a free model with no zero-data-retention endpoint when ZDR is required, without relaxing the setting', async () => {
    await req('PUT', '/api/ai/settings', { openrouter: { model: 'acme/logs:free' } });
    const before = chats().length;
    const r = await draft();
    expect(r.body.error.code).toBe('no_provider');
    expect(r.body.error.message).toMatch(/zero data retention/);
    expect(chats().length).toBe(before);
    const st = (await req('GET', '/api/ai/status')).body;
    expect(st.openrouter.zeroDataRetention).toBe(true);
    expect(st.freeCheck.privacy).toMatchObject({ zdrRequired: true, compatible: false });
    await req('PUT', '/api/ai/settings', { openrouter: { model: 'acme/free:free' } });
  });

  it('counts every retry against the request budget and stops before an attempt that would exceed it', async () => {
    const used = (await req('GET', '/api/ai/status')).body.usage.todayRequests;
    await req('PUT', '/api/ai/settings', { openrouter: { dailyRequestLimit: used + 1, retries: 1 } });
    replies.push(() => ({ status: 429, body: '{}', headers: { 'retry-after': '0' } }), chat(answer));
    const before = chats().length;
    const r = await draft();
    expect(r.body.error.code).toBe('budget_exceeded');
    expect(chats().length).toBe(before + 1); // the retry was never sent
    const st = (await req('GET', '/api/ai/status')).body;
    expect(st.usage.todayRequests).toBe(used + 1);
    expect(st.usage.recent[0]).toMatchObject({ status: 'error', error_code: 'rate_limited', attempt: 1 });
    await req('PUT', '/api/ai/settings', { openrouter: { dailyRequestLimit: 1000 } });
  });

  it('a reported charge stops all remote requests, returns to Private mode and saves nothing until a person clears it', async () => {
    const revs = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM answer_revisions')!.n;
    replies.push(chat(answer, { usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0004 } }));
    const r = await draft();
    expect(r.body.error.code).toBe('halted');
    expect(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM answer_revisions')!.n).toBe(revs);
    const st = (await req('GET', '/api/ai/status')).body;
    expect(st.mode).toBe('private');
    expect(st.halt.reason).toMatch(/reported a cost of \$0.0004/);
    // Connected mode cannot be re-enabled while stopped; nothing is sent.
    const before = calls.length;
    expect((await req('PUT', '/api/ai/settings', { mode: 'connected' })).body.error.code).toBe('halted');
    expect(calls.length).toBe(before);
    await req('POST', '/api/ai/halt/clear');
    expect((await req('GET', '/api/ai/status')).body.halt).toBeNull();
  });

  it('a response from a different model family stops remote requests (no silent substitution)', async () => {
    replies.push(() => ({ status: 200, body: JSON.stringify({ model: 'other-lab/paid-model', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }], usage: { cost: 0 } }) }));
    expect((await draft()).body.error.code).toBe('halted');
    expect((await req('GET', '/api/ai/status')).body.halt.reason).toMatch(/different model/);
  });

  it('a queued batch re-verifies the price before every request and pauses when a model stops being free', async () => {
    const qs: string[] = [];
    for (const t of ['Is data encrypted at rest with AES-256?', 'Which cipher protects customer data at rest?']) qs.push((await req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text: t })).body.id);
    const plan = (await req('POST', `/api/workspaces/${ws}/projects/${proj}/batches/plan`, { mode: 'model', filter: 'unanswered' })).body;
    // The price changes after the batch was confirmed but before it runs (e.g. a restart days later).
    ctx.db.run("DELETE FROM settings WHERE key = 'openrouter.freecheck'");
    endpoints['acme/free:free'] = [{ prompt: '0', completion: '0' }, { prompt: '0.000003', completion: '0.000004' }];
    const before = chats().length;
    const b = (await req('POST', `/api/workspaces/${ws}/projects/${proj}/batches`, { mode: 'model', filter: 'unanswered', confirmHash: plan.confirmHash, acknowledgeSensitive: true })).body;
    await ctx.jobs.whenIdle();
    const v = (await req('GET', `/api/workspaces/${ws}/batches/${b.id}`)).body;
    expect(v.status).toBe('paused');
    expect(v.pauseReason).toMatch(/Free-only mode/);
    expect(chats().length).toBe(before);
    await req('POST', `/api/workspaces/${ws}/batches/${b.id}/cancel`);
  });

  it('remote embeddings follow the same rule: a paid embedding model is refused before any text is sent', async () => {
    await req('PUT', '/api/ai/settings', { openrouter: { embedModel: 'acme/embed-paid' } });
    const st = (await req('GET', `/api/workspaces/${ws}/embeddings`)).body;
    const before = calls.filter((c) => c.url.endsWith('/embeddings')).length;
    await req('POST', `/api/workspaces/${ws}/embeddings/build`, { provider: 'openrouter', acceptConsentVersion: st.consent.version });
    await ctx.jobs.whenIdle();
    expect(calls.filter((c) => c.url.endsWith('/embeddings')).length).toBe(before);
    const fc = (await req('GET', '/api/ai/status')).body.embedFreeCheck;
    expect(fc).toMatchObject({ eligible: false, kind: 'embedding' });
    await req('DELETE', `/api/workspaces/${ws}/embeddings`);
    await req('PUT', '/api/ai/settings', { openrouter: { embedModel: null } });
  });
});

describe('connection test and key status', () => {
  it('sends only the fixed fictional text and reports schema validity, correctness, provider and cost', async () => {
    replies.push(() => ({ status: 200, body: JSON.stringify({ id: 'gen-t', provider: 'P1', model: 'acme/free:free', choices: [{ finish_reason: 'stop', message: { content: '{"retention_days":7,"subject":"standard audit logs"}' } }], usage: { prompt_tokens: 40, completion_tokens: 12, cost: 0 } }) }));
    const r = (await req('POST', '/api/ai/test')).body;
    expect(r).toMatchObject({ schemaValid: true, correct: true, provider: 'P1', responseModel: 'acme/free:free', anomaly: null });
    expect(r.usage.costUsd).toBe(0);
    const sent = JSON.stringify(chats().at(-1)!.body.messages);
    expect(sent).toContain('Northstar Example');
    expect(sent).not.toContain('Lantern'); // no workspace data
    expect(sent).not.toContain('AES-256');
  });
  it('reports the key limits from OpenRouter without ever returning the key', async () => {
    replies.push(() => ({ status: 200, body: JSON.stringify({ data: { label: 'attest', limit: 0, limit_remaining: 0, usage: 0, usage_daily: 0, is_free_tier: true, free_model_daily_requests: { used: 3, limit: 50, remaining: 47 } } }) }));
    const r = await req('POST', '/api/ai/key/status');
    expect(r.body).toMatchObject({ usage: 0, isFreeTier: true, freeDaily: { used: 3, limit: 50, remaining: 47 } });
    expect(JSON.stringify(r.body)).not.toContain(FAKE_KEY);
    expect(calls.at(-1)!.url).toBe('https://openrouter.ai/api/v1/key');
    expect(calls.at(-1)!.headers.authorization).toBe(`Bearer ${FAKE_KEY}`);
  });
  it('none of this is possible in Private mode, and no request is made', async () => {
    await req('PUT', '/api/ai/settings', { mode: 'private' });
    const before = calls.length;
    for (const path of ['/api/ai/test', '/api/ai/key/status', '/api/ai/free-check']) expect((await req('POST', path)).body.error.code).toBe('private_mode');
    expect(calls.length).toBe(before);
  });
});
