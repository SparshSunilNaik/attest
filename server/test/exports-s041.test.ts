// Session 04.1 regression tests: export purposes (no internal information in client files), explicit evidence
// selection, fail-closed workbook fidelity and metadata safeguards. Fictional data only.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, strFromU8, unzipSync } from 'fflate';
import ExcelJS from 'exceljs';
import { approveExplicitly, makeEnv, type TestEnv } from './helpers.ts';
import * as writeback from '../src/export/writeback.ts';
import { exportFile } from '../src/export/service.ts';

let env: TestEnv;
let ws: string;
let proj: string;
const POLICY = '# Security Policy\n\n## Encryption\n\nCustomer data is encrypted at rest with AES-256.\n\n## Retention\n\nCustomer data is deleted 30 days after contract termination.\n\n## Backups\n\nBackups are taken daily and kept for 35 days.';
const REVIEWER = 'Riley Reviewer';
const DECISION_NOTE = 'Discussed with counsel; keep vague';
const QUESTION_NOTE = 'Waiting on: Security lead (asked 2026-12-01)';
const DRAFT_TEXT = 'Backups are kept for 35 days and also mirrored to a second region.';

/** All visible text of a DOCX/XLSX (XML text nodes) or the raw text of CSV/JSON. */
function textOf(bytes: Uint8Array, kind: string): string {
  if (kind === 'csv' || kind === 'json') return strFromU8(bytes);
  const files = unzipSync(bytes);
  return Object.entries(files).filter(([n]) => /\.xml$/.test(n) && !/styles|theme|settings|fontTable|webSettings|\[Content_Types\]|_rels|app\.xml|core\.xml/.test(n))
    .map(([, b]) => strFromU8(b).replace(/<[^>]+>/g, ' ')).join(' ');
}
const download = async (id: string) => new Uint8Array(exportFile(env.ctx, ws, id).bytes);

let approvedId: string, draftId: string, retentionId: string;
beforeAll(async () => {
  env = makeEnv();
  ws = (await env.req('POST', '/api/workspaces', { name: 'Larkspur Analytics (fictional)', reviewerName: REVIEWER })).body.id;
  await env.upload(`/api/workspaces/${ws}/documents`, 'security-policy.md', strToU8(POLICY), { authority: 'approved_policy' });
  await env.idle();
  // A client workbook (extracted questions; one question's own wording contains "TBD", which is the client's text).
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Questions');
  s.getRow(1).values = ['ID', 'Question', 'Answer'];
  s.getRow(2).values = ['1', 'How is customer data encrypted at rest?', null];
  s.getRow(3).values = ['2', 'How long after termination is customer data deleted?', null];
  s.getRow(4).values = ['3', 'How long are backups kept (write TBD if not yet defined)?', null];
  proj = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Security review', client: 'Brackenmoor Logistics (fictional)' })).body.id;
  await env.upload(`/api/workspaces/${ws}/projects/${proj}/questionnaire`, 'client.xlsx', new Uint8Array(await wb.xlsx.writeBuffer()));
  await env.idle();
  const qs = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/questions`)).body;
  expect(qs.length).toBe(3);
  [approvedId, retentionId, draftId] = [qs[0].id, qs[1].id, qs[2].id];
  for (const id of [approvedId, retentionId]) {
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${id}/draft`, { mode: 'extractive' })).body.current;
    const r = await approveExplicitly(env, ws, id, d);
    expect(r.status).toBe(200);
  }
  // A decision note on an approval, a question note and an unapproved draft: none may reach a client file.
  const cur = (await env.req('GET', `/api/workspaces/${ws}/questions/${retentionId}/answer`)).body.current;
  await env.req('PATCH', `/api/workspaces/${ws}/questions/${retentionId}`, { notes: QUESTION_NOTE });
  await env.req('POST', `/api/workspaces/${ws}/questions/${retentionId}/decision`, { revisionId: cur.id, textHash: cur.textHash, decision: 'approved', note: DECISION_NOTE, acknowledge: ['not_fully_supported', 'possible_note', ...cur.verification.warnings.map((w: any) => w.code)] });
  await env.req('POST', `/api/workspaces/${ws}/questions/${draftId}/revisions`, { text: DRAFT_TEXT });
});
afterAll(() => env.close());

describe('client submission never carries internal information', () => {
  for (const kind of ['csv', 'xlsx', 'docx', 'json', 'xlsx_writeback']) {
    it(`client ${kind}`, async () => {
      const e = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind, purpose: 'client' });
      expect(e.status, JSON.stringify(e.body)).toBe(201);
      expect(e.body.fileName).not.toMatch(/INTERNAL|DRAFT/);
      const text = textOf(await download(e.body.id), kind);
      expect(text).toMatch(/AES-256/); // the approved answer is there
      for (const secret of [DRAFT_TEXT, 'mirrored to a second region', REVIEWER, DECISION_NOTE, 'Waiting on', 'Security lead', 'security-policy', 'Approved by', 'Needs evidence', 'insufficient', 'Evidence appendix', 'Exclusions', 'Not approved', 'DRAFT', 'INTERNAL', 'Confirmation needed', '[1]'])
        expect(text, `${kind} must not contain "${secret}"`).not.toContain(secret);
    });
  }
  it('the legacy approved-only policy is the client submission', async () => {
    const e = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', policy: 'approved_only' })).body;
    expect(e.purpose).toBe('client');
    expect(textOf(await download(e.id), 'docx')).not.toContain(REVIEWER);
  });
  it('the client preview shows no internal reasons or approvers', async () => {
    const pre = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?purpose=client`)).body;
    expect(pre.preview.every((r: any) => r.excludedReason === null && r.approvedBy === null)).toBe(true);
  });
});

describe('evidence package: only explicitly selected citations', () => {
  it('refuses an empty selection and citations that do not belong to an approved answer', async () => {
    const none = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'evidence', evidence: [] });
    expect(none.status).toBe(400);
    const foreign = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'evidence', evidence: [{ questionId: draftId, ord: 1 }] });
    expect(foreign.status).toBe(400);
  });
  it('contains the selected citation and not the unselected one', async () => {
    const pre = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?purpose=evidence`)).body;
    const enc = pre.citations.find((c: any) => c.questionId === approvedId);
    const ret = pre.citations.find((c: any) => c.questionId === retentionId);
    expect(enc && ret).toBeTruthy();
    for (const kind of ['docx', 'xlsx', 'json']) {
      const e = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind, purpose: 'evidence', evidence: [{ questionId: enc.questionId, ord: enc.ord }] });
      expect(e.status, JSON.stringify(e.body)).toBe(201);
      const text = textOf(await download(e.body.id), kind);
      expect(text).toContain('Customer data is encrypted at rest with AES-256'); // the selected quote
      expect(text).not.toContain('Backups are taken daily'); // never cited by an approved answer
      expect(e.body.summary.citations).toBe(1);
      for (const secret of [DRAFT_TEXT, REVIEWER, DECISION_NOTE, 'Waiting on', 'Approved by', 'INTERNAL']) expect(text).not.toContain(secret);
    }
  });
  it('the write-back is not an evidence format', async () => {
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'xlsx_writeback', purpose: 'evidence', evidence: [] })).status).toBe(400);
  });
});

describe('internal review package is labelled and complete', () => {
  it('marks drafts and says INTERNAL', async () => {
    for (const kind of ['docx', 'xlsx', 'csv']) {
      const e = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind, purpose: 'internal' })).body;
      expect(e.fileName).toMatch(/^INTERNAL-/);
      const text = textOf(await download(e.id), kind);
      expect(text).toMatch(/INTERNAL/);
      expect(text).toContain('mirrored to a second region');
      expect(text).toMatch(/DRAFT/);
    }
  });
});

describe('workbook write-back fails closed', () => {
  it('a failed fidelity check produces no file, no export record and no download; approvals are unchanged', async () => {
    const before = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/exports`)).body.length;
    const exportDir = join(env.dir, 'exports', ws);
    const filesBefore = readdirSync(exportDir).length;
    const spy = vi.spyOn(writeback, 'writeBackXlsx').mockImplementationOnce(async (original) => ({ bytes: original, written: [], skipped: [], reduced: [], fidelity: { ok: false, checks: [{ name: 'formulas', ok: false, detail: '1 formula cell differs (forced by the test)' }] } }));
    const r = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'xlsx_writeback', purpose: 'client' });
    spy.mockRestore();
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('fidelity_failed');
    expect(r.body.error.message).toMatch(/not created.*answers and approvals are unchanged/i);
    expect((await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/exports`)).body.length).toBe(before);
    expect(readdirSync(exportDir).length).toBe(filesBefore);
    expect(readdirSync(exportDir).some((f) => f.endsWith('.partial'))).toBe(false);
    expect((await env.req('GET', `/api/workspaces/${ws}/questions/${approvedId}/answer`)).body.approved).toBe(true);
    // A retry after the problem is gone succeeds.
    const ok = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'xlsx_writeback', purpose: 'client' });
    expect(ok.status).toBe(201);
    expect(ok.body.summary.fidelity.ok).toBe(true);
  });
  it('the fidelity check detects a changed non-answer cell, formula, merge, validation and hidden sheet', async () => {
    const make = async (mut?: (s: ExcelJS.Worksheet, wb: ExcelJS.Workbook) => void) => {
      const wb = new ExcelJS.Workbook();
      const s = wb.addWorksheet('Q');
      s.getRow(1).values = ['ID', 'Question', 'Answer'];
      s.getRow(2).values = ['1', 'Question one?', null];
      s.mergeCells('E1:F1');
      s.getCell('G1').value = { formula: 'LEN(B2)', result: 13 };
      s.getCell('C2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No"'] };
      const h = wb.addWorksheet('H'); h.state = 'hidden';
      mut?.(s, wb);
      return new Uint8Array(await wb.xlsx.writeBuffer());
    };
    const original = await make();
    expect((await writeback.checkFidelity(original, original, [])).ok).toBe(true);
    const cases: [string, (s: ExcelJS.Worksheet, wb: ExcelJS.Workbook) => void][] = [
      ['untouched cells', (s) => { s.getCell('B2').value = 'Changed?'; }],
      ['formulas', (s) => { s.getCell('G1').value = { formula: 'LEN(A2)', result: 1 }; }],
      ['merged cells', (s) => { s.unMergeCells('E1:F1'); }],
      ['data validation', (s) => { s.getCell('C2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"A,B"'] }; }],
      ['sheets', (_s, wb) => { wb.getWorksheet('H')!.state = 'visible'; }],
    ];
    for (const [check, mut] of cases) {
      const rep = await writeback.checkFidelity(original, await make(mut), []);
      expect(rep.ok, check).toBe(false);
      expect(rep.checks.find((c) => c.name === check)?.ok, check).toBe(false);
    }
  });
});

describe('metadata safeguards', () => {
  it('the client\'s own wording is never flagged (question 3 contains "TBD" from the client file)', async () => {
    const pre = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?purpose=client`)).body;
    expect(pre.metadataIssues).toEqual([]);
  });
  it('a note typed into a section blocks client exports; a likely placeholder needs acknowledgement; internal is unaffected', async () => {
    await env.req('PATCH', `/api/workspaces/${ws}/questions/${approvedId}`, { section: 'Internal note: ask Dana about this section' });
    // Editing the section does not touch the approval, but it cannot reach the client either.
    expect((await env.req('GET', `/api/workspaces/${ws}/questions/${approvedId}/answer`)).body.approved).toBe(true);
    const blocked = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'client', acknowledge: ['metadata_possible_note'] });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('metadata_unsafe');
    expect(blocked.body.error.message).toContain('Section heading');
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'csv', purpose: 'internal' })).status).toBe(201);
    await env.req('PATCH', `/api/workspaces/${ws}/questions/${approvedId}`, { section: null, ref: '[Ref]' });
    const likely = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'client' });
    expect(likely.status).toBe(409);
    expect(likely.body.error.code).toBe('metadata_unacknowledged');
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'client', acknowledge: ['metadata_possible_note'] })).status).toBe(201);
    await env.req('PATCH', `/api/workspaces/${ws}/questions/${approvedId}`, { ref: '1' });
  });
  it('working labels typed by a person are caught (review round 1), in names and edited question fields', async () => {
    const { metaLevel } = await import('../src/export/metadata.ts');
    for (const t of ['Waiting on: Security lead (asked 2026-12-01)', 'Security review 2026 (INTERNAL DRAFT)', 'INTERNAL ONLY - do not send', 'Not for the client: pending legal review', 'Do not send yet']) expect(metaLevel(t), t).toBe('certain');
    // Round 2 of the review: separators, curly apostrophes, case and look-alike letters.
    for (const t of ['Internal-only', 'internal-draft', 'Internal_draft', 'internal\u2014only', 'Do-not-send', 'not-for-the-client', 'Don\u2019t send', 'Internal use only', '\u0406nternal only', '\u0399\u039D\u03A4\u0395R\u039D\u0391L ONLY', 'Acme (Waiting on: legal)', 'Don\u00B4t send', 'Do\u2800not\u2800send', 'Not for distribution', 'Do not share', 'Not for external use']) expect(metaLevel(t), t).toBe('certain');
    for (const t of ['A.4 DRAFT', 'Section 2 (WIP)', 'Pending legal review', 'INTERNAL', 'Draft', 'draft', 'Q3 review (draft)', 'Internal', 'wip', 'Pending-review', 'Internal controls', 'DRAFTS', 'Draft2']) expect(metaLevel(t), t).toBe('likely');
    // Proper names that contain placeholder-like words need a tick, never a hard block.
    expect(metaLevel('TBD', 'Client name')).toBe('certain');
    for (const [t, f] of [['TBC Bank', 'Client name'], ['Todo Mundo SA', 'Company name'], ['TBA Group', 'Client name'], ['XX Holdings', 'Client name'], ['Acme [UK] Ltd', 'Client name']] as [string, string][]) expect(metaLevel(t, f), t).toBe('likely');
    for (const t of ['Security review 2026', 'Data Protection and Privacy', 'Brackenmoor Logistics (fictional)', 'A.4', 'Access control']) expect(metaLevel(t), t).toBeNull();
    await env.req('PATCH', `/api/workspaces/${ws}/projects/${proj}`, { name: 'Security review 2026 (INTERNAL DRAFT)' });
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'client', acknowledge: ['metadata_possible_note'] })).body.error.code).toBe('metadata_unsafe');
    await env.req('PATCH', `/api/workspaces/${ws}/projects/${proj}`, { name: 'Security review' });
    await env.req('PATCH', `/api/workspaces/${ws}/questions/${approvedId}`, { section: 'Waiting on: Security lead (asked 2026-12-01)' });
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'csv', purpose: 'client', acknowledge: ['metadata_possible_note'] })).body.error.code).toBe('metadata_unsafe');
    await env.req('PATCH', `/api/workspaces/${ws}/questions/${approvedId}`, { section: null });
  });
  it('merging the client\'s own questions keeps their wording the client\'s (review round 2)', async () => {
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet('Q');
    sh.getRow(1).values = ['ID', 'Question', 'Answer'];
    sh.getRow(2).values = ['1', 'DRAFT: Describe your encryption.', null];
    sh.getRow(3).values = ['2', 'Note this section is not for the client to edit. Describe key rotation.', null];
    const p = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Merge check' })).body.id;
    await env.upload(`/api/workspaces/${ws}/projects/${p}/questionnaire`, 'merge.xlsx', new Uint8Array(await wb.xlsx.writeBuffer()));
    await env.idle();
    const qs = (await env.req('GET', `/api/workspaces/${ws}/projects/${p}/questions`)).body;
    await env.req('POST', `/api/workspaces/${ws}/projects/${p}/questions/merge`, { questionIds: qs.map((q: any) => q.id) });
    expect((await env.req('GET', `/api/workspaces/${ws}/projects/${p}/delivery?purpose=client`)).body.metadataIssues).toEqual([]);
  });
  it('names in headings are checked; ordinary business names pass', async () => {
    await env.req('PATCH', `/api/workspaces/${ws}/projects/${proj}`, { client: 'TBD' });
    expect((await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'docx', purpose: 'client' })).body.error.code).toBe('metadata_unsafe');
    await env.req('PATCH', `/api/workspaces/${ws}/projects/${proj}`, { client: 'Brackenmoor Logistics (fictional)' });
    expect((await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?purpose=client`)).body.metadataIssues).toEqual([]);
  });
});

describe('write-back respects drop-down lists (review round 1)', () => {
  it('a Yes/No answer with an explanation writes only the allowed value; internal marks only unapproved rows', async () => {
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet('Questions');
    sh.getRow(1).values = ['ID', 'Question', 'Answer'];
    sh.getRow(2).values = ['1', 'Is customer data encrypted at rest?', null];
    sh.getRow(3).values = ['2', 'How long are backups kept?', null];
    sh.getCell('C2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No,Partial"'] };
    const p = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Dropdowns', client: 'Brackenmoor Logistics (fictional)' })).body.id;
    await env.upload(`/api/workspaces/${ws}/projects/${p}/questionnaire`, 'dropdown.xlsx', new Uint8Array(await wb.xlsx.writeBuffer()));
    await env.idle();
    const qs = (await env.req('GET', `/api/workspaces/${ws}/projects/${p}/questions`)).body;
    const yn = qs.find((q: any) => /encrypted/.test(q.text));
    expect(yn.type).toBe('yes_no');
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${yn.id}/draft`, { mode: 'extractive' })).body.current;
    const yes = (await env.req('POST', `/api/workspaces/${ws}/questions/${yn.id}/revisions`, { text: `Yes. ${d.text}`, yesNo: 'yes', parentRevisionId: d.id })).body.current;
    expect((await approveExplicitly(env, ws, yn.id, yes)).status).toBe(200);
    const other = qs.find((q: any) => /backups/.test(q.text));
    await env.req('POST', `/api/workspaces/${ws}/questions/${other.id}/revisions`, { text: 'Backups are kept for 35 days.' });
    const e = await env.req('POST', `/api/workspaces/${ws}/projects/${p}/exports`, { kind: 'xlsx_writeback', purpose: 'client' });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    expect(e.body.summary.fidelity.ok).toBe(true);
    expect(e.body.summary.reduced).toEqual([expect.objectContaining({ cell: 'C2', kept: 'Yes' })]);
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(exportFile(env.ctx, ws, e.body.id).bytes as never);
    expect(back.getWorksheet('Questions')!.getCell('C2').text).toBe('Yes');
    expect(back.getWorksheet('Questions')!.getCell('C3').text).toBe(''); // not approved: not in the client file
    const i = (await env.req('POST', `/api/workspaces/${ws}/projects/${p}/exports`, { kind: 'xlsx_writeback', purpose: 'internal' })).body;
    expect(i.summary.fidelity.ok).toBe(true);
    const ib = new ExcelJS.Workbook();
    await ib.xlsx.load(exportFile(env.ctx, ws, i.id).bytes as never);
    expect(ib.getWorksheet('Questions')!.getCell('C3').text).toMatch(/^\[DRAFT – not approved\] Backups/);
    // The approved drop-down answer is an allowed value, unmarked; a marked value would violate the list.
    expect(ib.getWorksheet('Questions')!.getCell('C2').text).toBe('Yes');
  });
});

describe('write-back resolves drop-downs that point at cells (review round 2)', () => {
  it('a list on a hidden sheet, a same-sheet range and a defined name: only allowed values; an unreadable list is skipped', async () => {
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet('Questions');
    const lists = wb.addWorksheet('Lists'); lists.state = 'hidden';
    lists.getCell('A1').value = 'Yes'; lists.getCell('A2').value = 'No'; lists.getCell('A3').value = 'Partial';
    sh.getRow(1).values = ['ID', 'Question', 'Answer'];
    sh.getRow(2).values = ['1', 'Is customer data encrypted at rest?', null];
    sh.getCell('C2').dataValidation = { type: 'list', allowBlank: true, formulae: ['Lists!$A$1:$A$3'] };
    const p = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'Range lists', client: 'Brackenmoor Logistics (fictional)' })).body.id;
    await env.upload(`/api/workspaces/${ws}/projects/${p}/questionnaire`, 'ranges.xlsx', new Uint8Array(await wb.xlsx.writeBuffer()));
    await env.idle();
    const q = (await env.req('GET', `/api/workspaces/${ws}/projects/${p}/questions`)).body[0];
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' })).body.current;
    const yes = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: `Yes. ${d.text}`, yesNo: 'yes', parentRevisionId: d.id })).body.current;
    expect((await approveExplicitly(env, ws, q.id, yes)).status).toBe(200);
    const e = (await env.req('POST', `/api/workspaces/${ws}/projects/${p}/exports`, { kind: 'xlsx_writeback', purpose: 'client' })).body;
    expect(e.summary.fidelity.ok, JSON.stringify(e.summary)).toBe(true);
    expect(e.summary.reduced).toEqual([expect.objectContaining({ cell: 'C2', kept: 'Yes' })]);
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(exportFile(env.ctx, ws, e.id).bytes as never);
    expect(back.getWorksheet('Questions')!.getCell('C2').text).toBe('Yes');
    // Unit-level: an unresolvable list is never written blind.
    const w2 = new ExcelJS.Workbook();
    const s2 = w2.addWorksheet('Q');
    s2.getCell('C2').dataValidation = { type: 'list', allowBlank: true, formulae: ['INDIRECT("x")'] };
    const r = await writeback.writeBackXlsx(new Uint8Array(await w2.xlsx.writeBuffer()), [{ sheet: 'Q', cell: 'C2', text: 'Yes. Something.' }]);
    expect(r.written).toEqual([]);
    expect(r.skipped[0]!.reason).toMatch(/cannot read/);
  });
});

describe('evidence packages use current, approved sources only (review round 2)', () => {
  it('a source changed to superseded is no longer offered or accepted, even after re-approval', async () => {
    const docs = (await env.req('GET', `/api/workspaces/${ws}/documents`)).body;
    const doc = docs.find((d: any) => /security-policy/.test(d.name) || /security-policy/.test(d.originalName ?? ''));
    const before = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?purpose=evidence`)).body.citations;
    const enc = before.find((c: any) => c.questionId === approvedId);
    expect(enc).toBeTruthy();
    await env.req('PATCH', `/api/workspaces/${ws}/documents/${doc.id}`, { authority: 'superseded' });
    const cur = (await env.req('GET', `/api/workspaces/${ws}/questions/${approvedId}/answer`)).body.current;
    expect((await approveExplicitly(env, ws, approvedId, cur)).status).toBe(200); // re-approved with acknowledgement
    const after = (await env.req('GET', `/api/workspaces/${ws}/projects/${proj}/delivery?purpose=evidence`)).body.citations;
    expect(after.some((c: any) => c.questionId === approvedId)).toBe(false);
    const r = await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/exports`, { kind: 'json', purpose: 'evidence', evidence: [{ questionId: approvedId, ord: enc.ord }] });
    expect(r.status).toBe(400);
    await env.req('PATCH', `/api/workspaces/${ws}/documents/${doc.id}`, { authority: 'approved_policy' });
  });
});

describe('write-back reads Excel 2010+ cross-sheet lists (review round 3)', () => {
  it('an x14:dataValidation list in the extension list is respected', async () => {
    const { unzipSync, zipSync } = await import('fflate');
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet('Q');
    const lists = wb.addWorksheet('Lists'); lists.state = 'hidden';
    lists.getCell('A1').value = 'Yes'; lists.getCell('A2').value = 'No'; lists.getCell('A3').value = 'Partial';
    sh.getCell('B6').value = 'Are backups taken?';
    const files = unzipSync(new Uint8Array(await wb.xlsx.writeBuffer()));
    const name = Object.keys(files).find((f) => /xl\/worksheets\/sheet1\.xml$/.test(f))!;
    const ext = '<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main" count="1"><x14:dataValidation type="list" allowBlank="1"><x14:formula1><xm:f>Lists!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>D6</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>';
    files[name] = strToU8(strFromU8(files[name]!).replace('</worksheet>', `${ext}</worksheet>`));
    const original = zipSync(files);
    const r = await writeback.writeBackXlsx(original, [{ sheet: 'Q', cell: 'D6', text: 'Yes. Production databases are backed up every 4 hours.' }]);
    expect(r.written).toEqual([expect.objectContaining({ cell: 'D6', text: 'Yes' })]);
    expect(r.reduced).toEqual([expect.objectContaining({ cell: 'D6', kept: 'Yes' })]);
    expect(r.fidelity.checks.find((c) => c.name === 'drop-down answers')!.ok).toBe(true);
  });
});
