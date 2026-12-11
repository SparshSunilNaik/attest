/** Session 02 security regression: new routes, the AI boundary, and what the real server must never expose. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cleanupScratch, scratchDir } from './scratch.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEnv, type TestEnv } from './helpers.ts';

afterAll(cleanupScratch);

let env: TestEnv;
let ws: string;
let project: string;
const outbound: string[] = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Any request to a non-loopback host is recorded and refused: Private mode must not contact anything.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) { outbound.push(u.href); throw new Error('blocked'); }
    return realFetch(input, init);
  }) as typeof fetch;
  const dir = scratchDir('attest-sec2-');
  mkdirSync(join(dir, 'static'));
  writeFileSync(join(dir, 'static', 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(dir, 'static', 'worker.mjs'), 'export {};');
  env = makeEnv({ staticDir: join(dir, 'static') });
  ws = (await env.req('POST', '/api/workspaces/sample')).body.workspace.id;
  await env.idle();
  project = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Sec' })).body.id;
  await env.req('POST', `/api/workspaces/${ws}/projects/${project}/questionnaire/sample`);
  await env.idle();
});
afterAll(() => { globalThis.fetch = realFetch; env.close(); });

describe('Session 02 boundaries', () => {
  it('every new write route requires the CSRF header and rejects foreign origins', async () => {
    const routes: [string, string, unknown][] = [
      ['POST', `/api/workspaces/${ws}/projects/${project}/batches/plan`, { mode: 'extractive', filter: 'unanswered' }],
      ['POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unanswered', confirmHash: 'x'.repeat(64) }],
      ['POST', `/api/workspaces/${ws}/embeddings/build`, { provider: 'ollama' }],
      ['DELETE', `/api/workspaces/${ws}/embeddings`, undefined],
      ['PUT', '/api/ai/settings', { provider: 'openrouter' }],
      ['POST', '/api/ai/key', { key: 'sk-or-v1-0000000000000000', storage: 'session' }],
      ['POST', '/api/ai/catalog/refresh', undefined],
      ['POST', `/api/workspaces/${ws}/answers/x/claims/0/links`, { evidenceOrd: 1, decision: 'confirmed' }],
    ];
    for (const [m, path, body] of routes) {
      expect((await env.req(m, path, body, { 'x-attest-request': '0' })).status, `${m} ${path} without CSRF header`).toBe(403);
      expect((await env.req(m, path, body, { origin: 'https://evil.example' })).status, `${m} ${path} cross-origin`).toBe(403);
    }
    expect((await env.req('GET', '/api/ai/status')).body.key.configured).toBe(false); // the refused key was not stored
  });

  it('Private mode: opening, importing, searching, drafting and batch drafting make no external request', async () => {
    const before = outbound.length;
    await env.req('GET', '/api/workspaces');
    await env.req('GET', `/api/workspaces/${ws}/documents`);
    await env.req('GET', `/api/workspaces/${ws}/search?q=${encodeURIComponent('breach notification')}`);
    await env.req('GET', `/api/workspaces/${ws}/embeddings`);
    await env.req('GET', '/api/ai/status');
    const qs = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/questions`)).body;
    await env.req('POST', `/api/workspaces/${ws}/questions/${qs[0].id}/draft`, { mode: 'extractive' });
    const plan = (await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches/plan`, { mode: 'extractive', filter: 'unanswered' })).body;
    await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unanswered', confirmHash: plan.confirmHash });
    await env.idle();
    // Model-backed paths are refused, not attempted.
    expect((await env.req('POST', `/api/workspaces/${ws}/questions/${qs[1].id}/draft`, { mode: 'model' })).status).toBe(409);
    expect((await env.req('POST', `/api/workspaces/${ws}/questions/${qs[1].id}/draft/preview`)).status).toBe(409);
    expect((await env.req('POST', '/api/ai/catalog/refresh')).status).toBe(409);
    expect((await env.req('POST', `/api/workspaces/${ws}/embeddings/build`, { provider: 'openrouter' })).status).toBe(409);
    expect(outbound.slice(before)).toEqual([]);
  });

  it('Connected mode cannot be enabled without OpenRouter and the versioned disclosure', async () => {
    expect((await env.req('PUT', '/api/ai/settings', { mode: 'connected' })).status).toBe(400);
    await env.req('PUT', '/api/ai/settings', { provider: 'openrouter' });
    const r = await env.req('PUT', '/api/ai/settings', { mode: 'connected', acceptConsentVersion: 'connected-mode-v0' });
    expect(r.body.error.code).toBe('consent_required');
    expect((await env.req('GET', '/api/ai/status')).body.mode).toBe('private');
    await env.req('PUT', '/api/ai/settings', { provider: 'none' });
  });

  it('the API key is write-only: never echoed by any response', async () => {
    const key = 'sk-or-v1-UNIQUEsentinel0123456789abcdef';
    const set = await env.req('POST', '/api/ai/key', { key, storage: 'session' });
    expect(JSON.stringify(set.body)).not.toContain('UNIQUEsentinel');
    for (const p of ['/api/ai/status', '/api/system', `/api/workspaces/${ws}/audit`, `/api/workspaces/${ws}/embeddings`]) {
      const r = await env.req('GET', p);
      expect(JSON.stringify(r.body), p).not.toContain('UNIQUEsentinel');
    }
    expect(JSON.stringify(env.ctx.db.all('SELECT * FROM settings'))).not.toContain('UNIQUEsentinel');
    expect(JSON.stringify(env.ctx.db.all('SELECT * FROM audit_events'))).not.toContain('UNIQUEsentinel');
    await env.req('DELETE', '/api/ai/key');
  });

  it('serves the pdf.js worker as JavaScript with nosniff and the strict CSP; test-only mock routes do not exist', async () => {
    const w = await env.req('GET', '/worker.mjs');
    expect(w.headers.get('content-type')).toMatch(/text\/javascript/);
    expect(w.headers.get('x-content-type-options')).toBe('nosniff');
    const page = await env.req('GET', '/');
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/default-src 'self'/);
    expect(csp).not.toMatch(/unsafe-eval/);
    expect(csp).not.toMatch(/https?:/); // no remote origins at all
    expect((await env.req('GET', '/__mock/chats')).body).not.toMatchObject({ chats: expect.anything() });
  });

  it('batch and embedding routes cannot reach another workspace', async () => {
    const other = (await env.req('POST', '/api/workspaces', { name: 'Other Co' })).body.id;
    const b = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/batches`)).body[0];
    expect((await env.req('GET', `/api/workspaces/${other}/batches/${b.id}`)).status).toBe(404);
    expect((await env.req('POST', `/api/workspaces/${other}/batches/${b.id}/cancel`)).status).toBe(404);
    expect((await env.req('POST', `/api/workspaces/${other}/projects/${project}/batches/plan`, { mode: 'extractive', filter: 'unanswered' })).status).toBe(404);
  });
});
