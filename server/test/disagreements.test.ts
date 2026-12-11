/** Search results that disagree are flagged and classified, never resolved by rank (Session 03, review item M8). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { rmSync } from 'node:fs';
import { scratchDir } from './scratch.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main.ts';
import { createApp } from '../src/http/app.ts';
import { createWorkspace } from '../src/services/workspaces.ts';
import { importDocument, type Authority } from '../src/services/documents.ts';

let dir: string;
let ctx: ReturnType<typeof createContext>;
let app: ReturnType<typeof createApp>;
let ws: string;
const add = (name: string, text: string, authority: Authority) => importDocument(ctx, { workspaceId: ws, role: 'knowledge', fileName: name, bytes: strToU8(text), authority });
const search = async (q: string, extra = '') => (await (await app.request(`http://127.0.0.1:4317/api/workspaces/${ws}/search?q=${encodeURIComponent(q)}${extra}`, { headers: { host: '127.0.0.1:4317', 'x-attest-request': '1' } })).json()) as { disagreements: { kind: string; summary: string; sides: { value: string; documentName: string }[] }[] };

beforeAll(async () => {
  dir = scratchDir('attest-disagree-');
  ctx = createContext({ dataDir: dir, port: 4317, today: '2026-12-11', ollamaUrl: 'http://127.0.0.1:9' });
  ctx.jobs.start();
  app = createApp(ctx);
  ws = createWorkspace(ctx, { name: 'Fictional Ostler Systems', reviewerName: 'R', tiers: ['Standard', 'Enterprise'] }).id;
  add('incident-policy.md', '# Incidents\n\nCustomers are notified of a confirmed security incident within 72 hours.\n', 'approved_policy');
  add('sla.md', '# SLA\n\nCustomers are notified of a confirmed security incident within 48 hours.\n', 'approved_spec');
  add('plans.md', '# Plans\n\nStandard plan customers have audit logs retained for 7 days.\n', 'approved_policy');
  add('enterprise.md', '# Enterprise\n\nEnterprise plan customers have audit logs retained for 90 days.\n', 'approved_spec');
  add('brochure.md', '# Brochure\n\nOur team notifies customers of any security incident within 24 hours.\n', 'unreviewed');
  add('old-logs.md', '# Logs 2024\n\nStandard plan customers have audit logs retained for 30 days.\n', 'superseded');
  await ctx.jobs.whenIdle();
});
afterAll(async () => { await ctx.jobs.stop(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('disagreements in search results', () => {
  it('flags two current approved sources that disagree as a conflict, and an unreviewed one as a possible conflict', async () => {
    const r = await search('how quickly are customers notified of a security incident');
    const conflict = r.disagreements.find((d) => d.kind === 'conflict')!;
    expect(conflict.sides.map((s) => s.value).sort()).toEqual(['within 48 hours', 'within 72 hours']);
    expect(r.disagreements.some((d) => d.kind === 'potential' && d.sides.some((s) => s.documentName === 'brochure'))).toBe(true);
  });
  it('a 7-day Standard and a 90-day Enterprise retention are a scope difference, not a conflict', async () => {
    const r = await search('audit logs retained');
    expect(r.disagreements.map((d) => d.kind)).toEqual(['scope_difference']);
  });
  it('a superseded source is labelled superseded when included, and ignored otherwise', async () => {
    expect((await search('Standard plan audit logs retained')).disagreements.some((d) => d.kind === 'superseded')).toBe(false);
    expect((await search('Standard plan audit logs retained', '&superseded=1')).disagreements.some((d) => d.kind === 'superseded')).toBe(true);
  });
});
