import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import ExcelJS from 'exceljs';
import { makeEnv, type TestEnv } from './helpers.ts';

let env: TestEnv;
let ws: string;
let proj: string;
let docId: string;
const POLICY = `# Security Policy\n\n## Encryption\n\nCustomer data is encrypted at rest with AES-256 and in transit with TLS 1.2 or higher.\n\n## Retention\n\nCustomer data is deleted 30 days after contract termination.\n`;

beforeAll(async () => {
  env = makeEnv();
  ws = (await env.req('POST', '/api/workspaces', { name: 'Integrity Co', reviewerName: 'Riley Reviewer' })).body.id;
  docId = (await env.upload(`/api/workspaces/${ws}/documents`, 'policy.md', strToU8(POLICY), { authority: 'approved_policy' })).body.documentId;
  proj = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Review' })).body.id;
  await env.idle();
});
afterAll(() => env.close());

const addQ = async (text: string, type?: string) => (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text, ...(type ? { type } : {}) })).body;

describe('approval integrity', () => {
  it('Session 04 round 3: stale evidence and possible notes need explicit acknowledgement; approved-only JSON holds approved answers only', async () => {
    const doc = (await env.upload(`/api/workspaces/${ws}/documents`, 'mfa.md', strToU8('# Access\n\n## MFA\n\nMulti-factor authentication is required for all administrator accounts.'), { authority: 'approved_policy' })).body.documentId;
    await env.idle();
    const q = await addQ('Which accounts require multi-factor authentication (stale test)?', 'long_text');
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' })).body.current;
    expect(d.supportState).toBe('supported');
    expect(d.evidenceCurrent).toBe(true);
    // The cited source is superseded after the answer was saved: the stored "supported" no longer holds.
    await env.req('PATCH', `/api/workspaces/${ws}/documents/${doc}`, { authority: 'superseded' });
    const v = (await env.req('GET', `/api/workspaces/${ws}/questions/${q.id}/answer`)).body.current;
    expect(v.evidenceCurrent).toBe(false);
    const quick = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: v.id, textHash: v.textHash, decision: 'approved', acknowledge: [] });
    expect(quick.status, JSON.stringify(quick.body)).toBe(409);
    expect(quick.body.error.details?.blockers, JSON.stringify(quick.body)).toContain('not_fully_supported');
    // A likely placeholder needs its own acknowledgement.
    const q2 = await addQ('Who signs contracts (note test)?', 'long_text');
    const r = (await env.req('POST', `/api/workspaces/${ws}/questions/${q2.id}/revisions`, { text: 'Contracts are signed by [Company Name].' })).body.current;
    expect(r.possibleNotes.length).toBeGreaterThan(0);
    const without = await env.req('POST', `/api/workspaces/${ws}/questions/${q2.id}/decision`, { revisionId: r.id, textHash: r.textHash, decision: 'approved', acknowledge: ['not_fully_supported'] });
    expect(without.status, JSON.stringify(without.body)).toBe(409);
    expect(without.body.error.details.blockers).toContain('possible_note');
    const withAck = await env.req('POST', `/api/workspaces/${ws}/questions/${q2.id}/decision`, { revisionId: r.id, textHash: r.textHash, decision: 'approved', acknowledge: ['not_fully_supported', 'possible_note'] });
    expect(withAck.body.approved).toBe(true);
    // Client JSON (approved-only maps to the client submission): approved wording only, no revisions, drafts, notes or approvers.
    const e = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'json', policy: 'approved_only' })).body;
    const dl = (await env.req('GET', `/api/workspaces/${ws}/exports/${e.id}/download`)).body;
    const json = typeof dl === 'string' ? JSON.parse(dl) : dl;
    expect(json.questions).toBeUndefined();
    expect(json.purpose).toBe('client');
    expect(json.responses.filter((r: any) => r.answer !== null).every((r: any) => typeof r.answer === 'string' && !('approvedBy' in r))).toBe(true);
    expect(JSON.stringify(json)).not.toMatch(/needs_confirmation|Confirmation needed/);
  });

  it('Session 04 barriers: undecided Yes/No, team notes and placeholders are never approvable; partial support needs explicit acknowledgement', async () => {
    const decide = (q: any, cur: any, acknowledge: string[] = []) => env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: cur.id, textHash: cur.textHash, decision: 'approved', acknowledge });
    const save = async (q: any, text: string, yesNo: string | null = null) => (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text, yesNo })).body.current;
    const everything = (cur: any) => ['not_fully_supported', ...cur.verification.warnings.map((w: any) => w.code)];
    const yn = await addQ('Is customer data encrypted at rest (barrier test)?', 'yes_no');
    const undecided = await save(yn, 'Customer data is encrypted at rest with AES-256.', 'needs_confirmation');
    expect((await decide(yn, undecided, everything(undecided))).body.error.code).toBe('yes_no_undecided');
    const q = await addQ('How long is customer data kept after termination (barrier test)?');
    const note = await save(q, 'Customer data is deleted 30 days after contract termination. Confirmation needed: the evidence covers this only partly.');
    expect((await decide(q, note, everything(note))).body.error.code).toBe('contains_team_note');
    const tbd = await save(q, 'Customer data is deleted TBD days after contract termination.');
    expect((await decide(q, tbd, everything(tbd))).body.error.code).toBe('contains_placeholder');
    const insert = await save(q, 'Customer data is deleted [insert number] days after termination.');
    expect((await decide(q, insert, everything(insert))).body.error.code).toBe('contains_placeholder');
    // "N/A" with nothing cited: a person may approve it, but only by acknowledging that it is not backed by evidence.
    const na = await save(q, 'N/A');
    expect(na.supportState).not.toBe('supported');
    const quick = await decide(q, na, na.verification.warnings.filter((w: any) => w.severity === 'blocker').map((w: any) => w.code));
    expect(quick.status).toBe(409);
    expect(quick.body.error.details.blockers).toContain('not_fully_supported');
    const explicit = await decide(q, na, everything(na));
    expect(explicit.body.approved).toBe(true);
    expect(explicit.body.current.decisions.at(-1).acknowledged).toContain('not_fully_supported');
    // An ordinary sentence that mentions review is not mistaken for a team note.
    const ok = await save(q, 'Customer data is deleted 30 days after contract termination [1]. All deletions require review by a second engineer.');
    expect((await decide(q, ok, everything(ok))).body.error?.code ?? 'approved').not.toMatch(/contains_team_note|contains_placeholder/);
  });

  it('approval binds to the exact revision; edits revoke it; history stays auditable', async () => {
    const q = await addQ('Is customer data encrypted at rest?', 'yes_no');
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' })).body;
    expect(d.current.supportState).toBe('supported');
    expect(d.current.yesNo).toBe('needs_confirmation'); // the no-AI draft never decides yes/no
    const yes = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: 'Yes. Customer data is encrypted at rest with AES-256 [1].', yesNo: 'yes', parentRevisionId: d.current.id })).body;
    expect(yes.current.supportState).toBe('supported');
    expect(yes.current.evidence.length).toBeGreaterThan(0); // provenance carried over
    const bad = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: yes.current.id, textHash: d.current.textHash, decision: 'approved' });
    expect(bad.status).toBe(409);
    const stale = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: d.current.id, textHash: d.current.textHash, decision: 'approved' });
    expect(stale.status).toBe(409);
    const ok = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: yes.current.id, textHash: yes.current.textHash, decision: 'approved' });
    expect(ok.body.approved).toBe(true);
    const conflictSave = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: 'x', parentRevisionId: d.current.id });
    expect(conflictSave.status).toBe(409);
    const edit = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: 'Yes. Customer data is encrypted at rest using AES-256 [1].', yesNo: 'yes', parentRevisionId: yes.current.id })).body;
    expect(edit.approved).toBe(false);
    expect(edit.question.reviewState).toBe('draft');
    expect(edit.history.length).toBe(3);
    const old = (await env.req('GET', `/api/workspaces/${ws}/answers/${yes.current.id}`)).body;
    expect(old.decisions[0].decision).toBe('approved');
  });

  it('unsupported commitments are blockers that must be explicitly acknowledged', async () => {
    const q = await addQ('Do you hold SOC 2 Type II?', 'yes_no');
    const r = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: 'Yes, we hold a SOC 2 Type II report.', yesNo: 'yes' })).body;
    const codes = r.current.verification.warnings.map((w: any) => w.code);
    expect(codes).toContain('yes_no_unsupported');
    expect(r.current.supportState).toBe('insufficient');
    const no = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: r.current.id, textHash: r.current.textHash, decision: 'approved' });
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe('blockers_unacknowledged');
    const blockers = no.body.error.details.blockers;
    const yes = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: r.current.id, textHash: r.current.textHash, decision: 'approved', acknowledge: blockers });
    expect(yes.body.approved).toBe(true);
    expect(yes.body.current.decisions.at(-1).acknowledged).toEqual(blockers);
  });

  it('replacing a cited source revokes approvals and flags library entries; reuse is never auto-approved', async () => {
    const q = await addQ('How long after termination is customer data deleted?');
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' })).body;
    expect(d.current.text).toMatch(/30 days/);
    const ap = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: d.current.id, textHash: d.current.textHash, decision: 'approved', acknowledge: d.current.verification.warnings.filter((w: any) => w.severity === 'blocker').map((w: any) => w.code) })).body;
    expect(ap.approved).toBe(true);
    const lib = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/library`, {});
    expect(lib.status).toBe(201);
    const q2 = await addQ('After contract end, when do you delete customer data?');
    const sug = (await env.req('GET', `/api/workspaces/${ws}/questions/${q2.id}/library-suggestions`)).body;
    expect(sug.length).toBe(1);
    const used = (await env.req('POST', `/api/workspaces/${ws}/library/${lib.body.id}/use`, { questionId: q2.id })).body;
    expect(used.current.origin).toBe('library');
    expect(used.approved).toBe(false);
    // Replace the source document with a new revision.
    await env.upload(`/api/workspaces/${ws}/documents`, 'policy.md', strToU8(POLICY.replace('30 days', '60 days')), { replaceDocumentId: docId });
    await env.idle();
    const after = (await env.req('GET', `/api/workspaces/${ws}/questions/${q.id}/answer`)).body;
    expect(after.approved).toBe(false);
    expect(after.question.staleReason).toMatch(/replaced/);
    expect(after.current.decisions[0].revokedAt).toBeTruthy();
    const entry = (await env.req('GET', `/api/workspaces/${ws}/library`)).body.find((l: any) => l.id === lib.body.id);
    expect(entry.status).toBe('needs_review');
    // The old revision's passages are no longer searchable; the new value is.
    const s = (await env.req('GET', `/api/workspaces/${ws}/search?q=deleted%20after%20termination`)).body;
    expect(s.hits[0].text).toMatch(/60 days/);
  });

  it('approved-only export excludes unapproved answers; draft export is marked; CSV is injection-safe', async () => {
    const q = await addQ('=HYPERLINK("http://evil.example","click")');
    await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: '@SUM(A1) +cmd' });
    const pre = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?policy=approved_only`)).body;
    expect(pre.excluded.some((x: any) => x.questionId === q.id)).toBe(true);
    const csv = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'csv', policy: 'draft' })).body;
    expect(csv.fileName).toMatch(/^INTERNAL-/); // the draft policy is now the internal review package
    const file = await env.req('GET', `/api/workspaces/${ws}/exports/${csv.id}/download`);
    expect(file.headers.get('content-disposition')).toMatch(/^attachment;/);
    const text = String(file.body);
    expect(text).toContain(`"'=HYPERLINK(`);
    expect(text).toContain("'@SUM(A1) +cmd");
    expect(text).toContain('INTERNAL - DRAFT, NOT APPROVED');
    const x = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'xlsx', policy: 'approved_only' })).body;
    expect(x.summary.excluded.length).toBeGreaterThan(0);
  });
});

describe('question corrections', () => {
  it('edits, splits, merges, reorders, removes and restores without losing the original', async () => {
    const a = await addQ('Do you encrypt data? Describe key management.');
    expect(a.extraction.reasons ?? a.extraction).toBeTruthy();
    const parts = (await env.req('POST', `/api/workspaces/${ws}/questions/${a.id}/split`, { parts: ['Do you encrypt data?', 'Describe key management.'] })).body;
    expect(parts.length).toBe(2);
    const merged = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/questions/merge`, { questionIds: parts.map((p: any) => p.id) })).body;
    expect(merged.text).toBe('Do you encrypt data? Describe key management.');
    const ed = (await env.req('PATCH', `/api/workspaces/${ws}/questions/${merged.id}`, { text: 'Do you encrypt customer data?', type: 'yes_no' })).body;
    expect(ed.type).toBe('yes_no');
    await env.req('POST', `/api/workspaces/${ws}/questions/${merged.id}/move`, { afterQuestionId: null });
    const list = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/questions`)).body;
    expect(list[0].id).toBe(merged.id);
    await env.req('POST', `/api/workspaces/${ws}/questions/${merged.id}/remove`);
    expect((await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/questions`)).body.some((q: any) => q.id === merged.id)).toBe(false);
    await env.req('POST', `/api/workspaces/${ws}/questions/${merged.id}/restore`);
    const edits = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/edits`)).body;
    expect(edits.map((e: any) => e.op)).toEqual(expect.arrayContaining(['split', 'merge', 'edit', 'move', 'remove', 'restore']));
  });
});

describe('XLSX write-back fidelity', () => {
  it('writes into a copy, preserving formulas, merges, validation, hidden sheets and styles', async () => {
    const wb = new ExcelJS.Workbook();
    const s = wb.addWorksheet('Questions');
    s.mergeCells('A1:D1'); s.getCell('A1').value = 'Vendor questionnaire';
    s.getRow(2).values = ['ID', 'Question', 'Answer', 'Comments'];
    s.getRow(3).values = ['1', 'Is customer data encrypted at rest?', null, null];
    s.getRow(4).values = ['2', 'How long after termination is customer data deleted?', null, null];
    s.getCell('C3').dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No"'] };
    s.getCell('F3').value = { formula: 'LEN(B3)', result: 34 };
    s.getCell('B3').font = { bold: true, color: { argb: 'FF112233' } };
    const h = wb.addWorksheet('Hidden'); h.state = 'hidden'; h.getCell('A1').value = 'internal';
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const p2 = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Writeback' })).body.id;
    await env.upload(`/api/workspaces/${ws}/projects/${p2}/questionnaire`, 'vendor.xlsx', bytes);
    await env.idle();
    const qs = (await env.req('GET', `/api/workspaces/${ws}/projects/${p2}/questions`)).body;
    expect(qs.length).toBe(2);
    expect(qs[0].type).toBe('yes_no');
    expect(qs[0].answerLoc).toMatchObject({ sheet: 'Questions', cell: 'C3', commentCell: 'D3' });
    for (const q of qs) {
      const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' })).body;
      let cur = d.current;
      if (q.type === 'yes_no') cur = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: 'Customer data is encrypted at rest with AES-256 [1].', yesNo: 'yes', parentRevisionId: cur.id })).body.current;
      await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: cur.id, textHash: cur.textHash, decision: 'approved', acknowledge: cur.verification.warnings.filter((w: any) => w.severity === 'blocker').map((w: any) => w.code) });
    }
    const e = (await env.req('POST', `/api/workspaces/${ws}/projects/${p2}/exports`, { kind: 'xlsx_writeback', policy: 'approved_only' })).body;
    expect(e.summary.fidelity.ok).toBe(true);
    expect(e.summary.originalUnchanged).toBe(true);
    const out = await env.req('GET', `/api/workspaces/${ws}/exports/${e.id}/download`);
    void out;
    const f = env.ctx.db.get<{ path: string }>('SELECT path FROM exports WHERE id = ?', e.id)!;
    const back = new ExcelJS.Workbook();
    await back.xlsx.readFile(`${env.dir}/${f.path}`);
    const q1 = back.getWorksheet('Questions')!;
    expect(q1.getCell('C3').text).toBe('Yes');
    expect(q1.getCell('D3').text).toMatch(/AES-256/);
    expect(q1.getCell('C4').text).toMatch(/30 days|60 days/);
    expect(q1.getCell('F3').formula).toBe('LEN(B3)');
    expect(back.getWorksheet('Hidden')!.state).toBe('hidden');
    expect(q1.getCell('B3').font?.bold).toBe(true);
  });
});
