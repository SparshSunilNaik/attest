import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';

let env: TestEnv;
let ws: string;
let project: string;
let questions: { id: string; ref: string; reviewState: string; currentAnswerId: string | null }[];

beforeAll(async () => {
  env = makeEnv();
  ws = (await env.req('POST', '/api/workspaces/sample')).body.workspace.id;
  await env.idle();
  project = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Batch review' })).body.id;
  await env.req('POST', `/api/workspaces/${ws}/projects/${project}/questionnaire/sample`);
  await env.idle();
  questions = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/questions`)).body;
});
afterAll(() => env.close());

const plan = async (filter = 'unanswered', mode = 'extractive') => (await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches/plan`, { mode, filter })).body;
const view = async (id: string) => (await env.req('GET', `/api/workspaces/${ws}/batches/${id}`)).body;

describe('batch drafting (no AI)', () => {
  it('refuses to start when the questionnaire changed after it was reviewed', async () => {
    const p = await plan();
    await env.req('POST', `/api/workspaces/${ws}/questions/${questions[0]!.id}/revisions`, { text: 'Velloran Software Ltd.' });
    const r = await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unanswered', confirmHash: p.confirmHash });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('plan_changed');
  });

  it('drafts every unanswered question once, never touches approved or edited answers, and can be paused and resumed', async () => {
    // Approve one answer first: it must never be redrafted.
    const a = (await env.req('GET', `/api/workspaces/${ws}/questions/${questions[0]!.id}/answer`)).body.current;
    await env.req('POST', `/api/workspaces/${ws}/questions/${questions[0]!.id}/decision`, { revisionId: a.id, textHash: a.textHash, decision: 'approved', acknowledge: a.verification.warnings.filter((w: any) => w.severity === 'blocker').map((w: any) => w.code) });
    const p = await plan();
    expect(p.questions).toBe(questions.length - 1);
    expect(p.blockers).toEqual([]);
    const b = (await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unanswered', confirmHash: p.confirmHash })).body;
    expect(b.total).toBe(questions.length - 1);
    // Pause straight away, edit one pending question by hand, then resume.
    await env.req('POST', `/api/workspaces/${ws}/batches/${b.id}/pause`);
    await env.idle();
    let v = await view(b.id);
    expect(v.status).toBe('paused');
    const pending = v.items.filter((i: any) => i.status === 'pending');
    expect(pending.length).toBeGreaterThan(1);
    const edited = pending.at(-1).questionId;
    await env.req('POST', `/api/workspaces/${ws}/questions/${edited}/revisions`, { text: 'Written by a person while the batch was paused.' });
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unanswered', confirmHash: p.confirmHash })).body.error.code).toBe('conflict');
    await env.req('POST', `/api/workspaces/${ws}/batches/${b.id}/resume`);
    await env.idle();
    v = await view(b.id);
    expect(v.status).toBe('completed');
    const skipped = v.items.find((i: any) => i.questionId === edited);
    expect(skipped.status).toBe('skipped');
    expect(skipped.error).toMatch(/answer changed/);
    expect(v.counts.done).toBe(questions.length - 2);
    // The hand-written answer and the approved answer are untouched; nothing the batch drafted is approved.
    expect((await env.req('GET', `/api/workspaces/${ws}/questions/${edited}/answer`)).body.current.text).toBe('Written by a person while the batch was paused.');
    const approvedView = (await env.req('GET', `/api/workspaces/${ws}/questions/${questions[0]!.id}/answer`)).body;
    expect(approvedView.approved).toBe(true);
    expect(approvedView.current.id).toBe(a.id);
    const after = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/questions`)).body;
    expect(after.filter((q: any) => q.reviewState === 'approved').length).toBe(1);
    // Each drafted question got exactly one new revision.
    for (const i of v.items.filter((x: any) => x.status === 'done')) {
      expect((await env.req('GET', `/api/workspaces/${ws}/questions/${i.questionId}/answer`)).body.history.length).toBe(1);
    }
  });

  it('cancels a batch and leaves remaining items undrafted', async () => {
    const p = await plan('unapproved');
    const b = (await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unapproved', confirmHash: p.confirmHash })).body;
    await env.req('POST', `/api/workspaces/${ws}/batches/${b.id}/cancel`);
    await env.idle();
    const v = await view(b.id);
    expect(v.status).toBe('cancelled');
    expect((v.counts.cancelled ?? 0) + (v.counts.done ?? 0) + (v.counts.skipped ?? 0)).toBe(v.total);
    expect(v.counts.pending ?? 0).toBe(0);
  });

  it('recovers after a restart without drafting an interrupted item twice', async () => {
    const p = await plan('unapproved');
    const b = (await env.req('POST', `/api/workspaces/${ws}/projects/${project}/batches`, { mode: 'extractive', filter: 'unapproved', confirmHash: p.confirmHash })).body;
    await env.req('POST', `/api/workspaces/${ws}/batches/${b.id}/pause`);
    await env.idle();
    // Simulate a crash mid-item: one item left 'running' whose answer had already changed, one untouched.
    const items = env.ctx.db.all<{ id: number; question_id: string }>("SELECT id, question_id FROM batch_items WHERE batch_id = ? AND status = 'pending' ORDER BY ord LIMIT 2", b.id);
    expect(items.length).toBe(2);
    env.ctx.db.run("UPDATE batch_items SET status = 'running' WHERE id IN (?, ?)", items[0]!.id, items[1]!.id);
    await env.req('POST', `/api/workspaces/${ws}/questions/${items[0]!.question_id}/revisions`, { text: 'Saved just before the crash.' });
    await env.req('POST', `/api/workspaces/${ws}/batches/${b.id}/resume`);
    await env.idle();
    const v = await view(b.id);
    expect(v.status).toBe('completed');
    expect(v.items.find((i: any) => i.questionId === items[0]!.question_id).status).toBe('skipped');
    expect(v.items.find((i: any) => i.questionId === items[1]!.question_id).status).toBe('done');
  });

  it('refuses model batches when no AI provider is configured, without contacting anything', async () => {
    const p = await plan('unanswered', 'model');
    expect(p.blockers.join(' ')).toMatch(/No AI provider is selected/);
  });
});
