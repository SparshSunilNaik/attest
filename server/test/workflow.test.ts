import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveExplicitly, makeEnv, type TestEnv } from './helpers.ts';

let env: TestEnv;
let ws: string;
let project: string;
let questions: any[];

beforeAll(async () => {
  env = makeEnv();
  const r = await env.req('POST', '/api/workspaces/sample');
  expect(r.status).toBe(201);
  ws = r.body.workspace.id;
  await env.idle();
});
afterAll(() => env.close());

describe('end-to-end workflow on the fictional sample company', () => {
  it('ingests every knowledge source', async () => {
    const docs = (await env.req('GET', `/api/workspaces/${ws}/documents`)).body;
    expect(docs.length).toBe(8);
    for (const d of docs) {
      expect(d.parseStatus, d.name + ' ' + d.error).toBe('parsed');
      expect(d.passages).toBeGreaterThan(0);
    }
  });

  it('extracts questions from the XLSX questionnaire', async () => {
    const p = await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Brackenmoor vendor review', client: 'Brackenmoor (fictional)' });
    project = p.body.id;
    const a = await env.req('POST', `/api/workspaces/${ws}/projects/${project}/questionnaire/sample`);
    expect(a.status).toBe(202);
    await env.idle();
    questions = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/questions`)).body;
    expect(questions.length).toBeGreaterThanOrEqual(28);
    expect(questions[0].answerLoc.sheet).toBeTruthy();
  });

  it('stores product, tier and region scope when a questionnaire is created', async () => {
    const p = await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Scoped review', tierScope: 'Enterprise', regionScope: 'EU', productScope: null });
    expect(p.status).toBe(201);
    expect([p.body.tierScope, p.body.regionScope]).toEqual(['Enterprise', 'EU']);
    expect((await env.req('DELETE', `/api/workspaces/${ws}/projects/${p.body.id}`)).status).toBe(200);
  });

  it('searches evidence with diagnostics', async () => {
    const s = (await env.req('GET', `/api/workspaces/${ws}/search?q=${encodeURIComponent('encryption at rest')}`)).body;
    expect(s.hits.length).toBeGreaterThan(0);
    expect(s.diagnostics.fts).toContain('"encryption"');
    expect(s.hits[0].text.toLowerCase()).toContain('encrypt');
  });

  it('drafts without AI, verifies, edits, approves and exports', async () => {
    const q = questions.find((x) => /encrypt/i.test(x.text)) ?? questions[0];
    const d = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' });
    expect(d.status).toBe(200);
    expect(d.body.current.origin).toBe('extractive');
    const model = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'model' });
    expect(model.status).toBeGreaterThanOrEqual(409);
    const edited = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: d.body.current.text + ' We are SOC 2 Type II certified.', yesNo: q.type === 'yes_no' ? 'needs_confirmation' : null, parentRevisionId: d.body.current.id });
    expect(edited.status).toBe(200);
    expect(edited.body.current.verification.warnings.some((w: any) => w.code === 'unsupported_commitment')).toBe(true);
    const undecided = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: d.body.current.text, yesNo: q.type === 'yes_no' ? 'needs_confirmation' : null, parentRevisionId: edited.body.current.id })).body.current;
    if (q.type === 'yes_no') {
      // A Yes/No answer still marked "needs confirmation" can never be approved, whatever is acknowledged.
      const refused = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: undecided.id, textHash: undecided.textHash, decision: 'approved', acknowledge: ['not_fully_supported', ...undecided.verification.warnings.map((w: any) => w.code)] });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('yes_no_undecided');
    }
    const fix = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: d.body.current.text, yesNo: q.type === 'yes_no' ? 'yes' : null, parentRevisionId: undecided.id });
    const cur = fix.body.current;
    const ok = await approveExplicitly(env, ws, q.id, cur);
    expect(ok.status).toBe(200);
    expect(ok.body.approved).toBe(true);
    const pre = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/delivery?policy=approved_only`)).body;
    expect(pre.included).toBe(1);
    // The package preview carries exactly the text that is exported, and nothing for excluded questions.
    expect(pre.preview.length).toBe(pre.total);
    expect(pre.preview.filter((r: any) => r.included).length).toBe(1);
    // Client preview: excluded questions carry no answer and no internal reason; the internal preview keeps the reasons.
    expect(pre.preview.filter((r: any) => !r.included).every((r: any) => r.answer === '' && r.excludedReason === null)).toBe(true);
    const internal = (await env.req('GET', `/api/workspaces/${ws}/projects/${project}/delivery?purpose=internal`)).body;
    expect(internal.preview.filter((r: any) => !r.included).every((r: any) => r.excludedReason)).toBe(true);
    for (const kind of ['csv', 'xlsx', 'docx', 'json', 'xlsx_writeback']) {
      const e = await env.req('POST', `/api/workspaces/${ws}/projects/${project}/exports`, { kind, policy: 'approved_only' });
      expect(e.status, kind + JSON.stringify(e.body)).toBe(201);
      if (kind === 'xlsx_writeback') expect(e.body.summary.fidelity.ok, JSON.stringify(e.body.summary.fidelity)).toBe(true);
    }
  });
});
