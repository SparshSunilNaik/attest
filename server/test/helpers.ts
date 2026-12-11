import { rmSync } from 'node:fs';
import { scratchDir } from './scratch.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main.ts';
import { createApp } from '../src/http/app.ts';
import type { Ctx } from '../src/context.ts';
import type { AttestConfig } from '../src/config.ts';

export interface TestEnv {
  ctx: Ctx;
  dir: string;
  req: <T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; body: T; headers: Headers }>;
  upload: <T = any>(path: string, name: string, bytes: Uint8Array, fields?: Record<string, string>) => Promise<{ status: number; body: T }>;
  idle: () => Promise<void>;
  close: () => Promise<void>;
}

export function makeEnv(overrides: Partial<AttestConfig> = {}): TestEnv {
  const dir = scratchDir('attest-test-');
  const ctx = createContext({ dataDir: dir, port: 4317, today: '2026-12-09', ollamaUrl: 'http://127.0.0.1:9', parseTimeoutMs: 60_000, ...overrides });
  ctx.jobs.start();
  const app = createApp(ctx);
  const base = `http://127.0.0.1:${ctx.config.port}`;
  const req: TestEnv['req'] = async (method, path, body, headers = {}) => {
    const init: RequestInit = { method, headers: { host: `127.0.0.1:${ctx.config.port}`, 'x-attest-request': '1', ...headers } };
    if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)['content-type'] = 'application/json'; }
    const res = await app.request(base + path, init);
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* binary or text */ }
    return { status: res.status, body: parsed as any, headers: res.headers };
  };
  const upload: TestEnv['upload'] = async (path, name, bytes, fields = {}) => {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(bytes)]), name);
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const res = await app.request(base + path, { method: 'POST', body: fd, headers: { host: `127.0.0.1:${ctx.config.port}`, 'x-attest-request': '1' } });
    return { status: res.status, body: (await res.json()) as any };
  };
  return {
    ctx, dir, req, upload,
    idle: () => ctx.jobs.whenIdle(),
    // Wait for background jobs to stop before closing the database and removing the folder.
    close: async () => { await ctx.jobs.stop(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

/**
 * Approve the way a person does in the review dialog: acknowledge every blocker and, when the answer is not fully
 * supported, that too (the server lists what it needs in a 409). Never used to bypass a barrier (those stay 409).
 */
export async function approveExplicitly(env: { req: (m: string, p: string, b?: unknown) => Promise<{ status: number; body: any }> }, ws: string, qid: string, cur: { id: string; textHash: string; verification: { warnings: { severity: string; code: string }[] } }) {
  const base = { revisionId: cur.id, textHash: cur.textHash, decision: 'approved' };
  const first = await env.req('POST', `/api/workspaces/${ws}/questions/${qid}/decision`, { ...base, acknowledge: cur.verification.warnings.filter((w) => w.severity === 'blocker').map((w) => w.code) });
  if (first.status === 409 && first.body.error?.code === 'blockers_unacknowledged') return env.req('POST', `/api/workspaces/${ws}/questions/${qid}/decision`, { ...base, acknowledge: [...first.body.error.details.blockers, ...cur.verification.warnings.filter((w) => w.severity === 'blocker').map((w) => w.code)] });
  return first;
}
