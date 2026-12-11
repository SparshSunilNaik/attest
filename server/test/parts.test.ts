/** Multi-part questions: each part is judged on its own, and missing parts produce an actionable request. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { rmSync } from 'node:fs';
import { scratchDir } from './scratch.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main.ts';
import { createWorkspace } from '../src/services/workspaces.ts';
import { importDocument } from '../src/services/documents.ts';
import { addQuestion, createProject } from '../src/services/projects.ts';
import { assessForQuestion, draftExtractive } from '../src/answer/draft.ts';

let dir: string;
let ctx: ReturnType<typeof createContext>;
let ws: string;
let proj: string;
beforeAll(async () => {
  dir = scratchDir('attest-parts-');
  ctx = createContext({ dataDir: dir, port: 4317, today: '2026-12-11', ollamaUrl: 'http://127.0.0.1:9' });
  ctx.jobs.start();
  ws = createWorkspace(ctx, { name: 'Fictional Harbourline Ltd', reviewerName: 'R' }).id;
  importDocument(ctx, { workspaceId: ws, role: 'knowledge', fileName: 'security.md', bytes: strToU8('# Security\n\nMulti-factor authentication is mandatory for all administrative access.\n\nCustomer data is encrypted in transit with TLS 1.2 or higher.\n'), authority: 'approved_policy' });
  await ctx.jobs.whenIdle();
  proj = createProject(ctx, ws, { name: 'P' }).id;
});
afterAll(async () => { await ctx.jobs.stop(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('multi-part questions', () => {
  it('marks a two-part question partial when only one part is evidenced, and asks for the missing part', async () => {
    const q = addQuestion(ctx, ws, proj, { text: 'Do you enforce multi-factor authentication for administrators and perform annual third-party penetration tests?', type: 'yes_no' }).id;
    const { assessment } = await assessForQuestion(ctx, ws, q);
    expect(assessment.state).toBe('partial');
    expect(assessment.parts.map((p) => [p.label, p.status])).toEqual([['penetration testing', 'unresolved'], ['multi-factor authentication', 'supported']]);
    expect(assessment.requests[0]).toMatch(/establishes multi-factor authentication but does not establish penetration testing\. Confirm penetration testing with the security team/);
    const draft = await draftExtractive(ctx, ws, q);
    expect(draft.current!.text).toMatch(/Multi-factor authentication is mandatory/);
    expect(draft.current!.text).toMatch(/Confirmation needed: Current documentation establishes multi-factor authentication but does not establish penetration testing/);
  });
  it('an unanswerable question gets a request naming the owner', async () => {
    const q = addQuestion(ctx, ws, proj, { text: 'Is customer data encrypted at rest?', type: 'yes_no' }).id;
    const { assessment } = await assessForQuestion(ctx, ws, q);
    expect(assessment.state).not.toBe('supported');
    expect(assessment.requests.join(' ')).toMatch(/encryption at rest.*infrastructure team/);
  });
  it('a single-topic question is not split', async () => {
    const q = addQuestion(ctx, ws, proj, { text: 'What is the minimum TLS version for data in transit?' }).id;
    const { assessment } = await assessForQuestion(ctx, ws, q);
    expect(assessment.parts).toHaveLength(1);
    expect(assessment.state).toBe('supported');
  });
});

describe('vault topic coverage', () => {
  it('reports which routine topics have a statement in a current, approved source, from the vault itself', async () => {
    const { vaultCoverage } = await import('../src/services/coverage.ts');
    const cov = vaultCoverage(ctx, ws);
    const byId = Object.fromEntries(cov.topics.map((t) => [t.id, t.status]));
    expect(byId.access).toBe('evidenced');
    expect(byId.encryption).toBe('evidenced'); // in transit
    expect(byId.backup).toBe('missing');
    expect(cov.topics.find((t) => t.id === 'backup')!.owner).toBe('infrastructure team');
    expect(cov.sources).toMatchObject({ total: 1, currentApproved: 1 });
  });
});
