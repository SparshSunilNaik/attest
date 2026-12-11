import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import ExcelJS from 'exceljs';
import { AlignmentType, Document, Footer, Header, HeadingLevel, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import type { Ctx } from '../context.ts';
import { j, pj } from '../db/index.ts';
import { audit } from '../audit.ts';
import type { SourceLoc } from '../ingest/types.ts';
import { answerView } from '../review/service.ts';
import { getProject, listQuestions } from '../services/projects.ts';
import { requireWorkspace } from '../services/documents.ts';
import { AppError, badRequest, notFound } from '../util/errors.ts';
import { newId, nowIso, sha256 } from '../util/ids.ts';
import { writeBackXlsx, type CellWrite } from './writeback.ts';
import { SCHEMA_VERSION } from '../db/migrations.ts';

export const EXPORT_KINDS = ['csv', 'xlsx', 'docx', 'json', 'xlsx_writeback'] as const;
export const EXPORT_POLICIES = ['approved_only', 'draft'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export type ExportPolicy = (typeof EXPORT_POLICIES)[number];

const YESNO_LABEL: Record<string, string> = { yes: 'Yes', no: 'No', partial: 'Partially', needs_confirmation: 'Needs confirmation' };
const STATE_LABEL: Record<string, string> = { unanswered: 'Unanswered', draft: 'Draft', needs_evidence: 'Needs evidence', needs_review: 'Needs review', approved: 'Approved', revision_requested: 'Revision requested' };

export const POLICY_TEXT = {
  approved_only: 'Approved only: every question keeps its original ID and order, but an answer is written only when its current revision carries an unrevoked approval whose hash matches the text. All other answers are left blank and listed as exclusions.',
  draft: 'Draft: the current revision of every answered question is included, whatever its review state. Every file is marked DRAFT and must not be submitted as final.',
};

export const fmtLoc = (l: SourceLoc): string => {
  const parts: string[] = [];
  if (l.sheet) parts.push(`sheet "${l.sheet}"`);
  if (l.cells) parts.push(`cells ${l.cells}`); else if (l.cell) parts.push(`cell ${l.cell}`); else if (l.row) parts.push(`row ${l.row}`);
  if (l.page) parts.push(`page ${l.page}${(l as { pageEnd?: number }).pageEnd ? `–${(l as { pageEnd?: number }).pageEnd}` : ''}`);
  if (l.table !== undefined) parts.push(`table ${l.table + 1}${l.tableRow !== undefined ? `, row ${l.tableRow + 1}` : ''}`);
  if (l.line) parts.push(`line ${l.line}`);
  if (l.headingPath?.length) parts.push(`§ ${l.headingPath[l.headingPath.length - 1]}`);
  return parts.join(', ') || 'location not recorded';
};

export const stripCitations = (t: string) => t.replace(/\s*\[\d{1,2}\]/g, '').replace(/[ \t]+\n/g, '\n').trim();

interface Row {
  questionId: string; ref: string | null; section: string | null; question: string; type: string; answerLoc: SourceLoc | null;
  included: boolean; excludedReason: string | null; state: string; supportState: string | null; answer: string; yesNo: string | null;
  approvedBy: string | null; approvedAt: string | null; revno: number | null; revisionId: string | null;
  blockers: string[]; needsConfirmation: string[];
  sources: { ord: number; documentName: string; loc: SourceLoc; quote: string; removed: boolean; role: string }[];
}

function buildRows(ctx: Ctx, workspaceId: string, projectId: string, policy: ExportPolicy): Row[] {
  return listQuestions(ctx, workspaceId, projectId).map((q) => {
    const v = answerView(ctx, workspaceId, q.id);
    const cur = v.current;
    const approval = cur?.decisions.filter((d) => d.decision === 'approved' && !d.revokedAt && d.hashMatches).at(-1) ?? null;
    let included = false;
    let excludedReason: string | null = null;
    if (!cur) excludedReason = 'Unanswered';
    else if (policy === 'draft') included = true;
    else if (v.approved && approval) included = true;
    else excludedReason = q.staleReason ? `Not approved (approval revoked: ${q.staleReason})` : `Not approved (${STATE_LABEL[q.reviewState] ?? q.reviewState})`;
    return {
      questionId: q.id, ref: q.ref, section: q.section, question: q.text, type: q.type, answerLoc: q.answerLoc,
      included, excludedReason, state: q.reviewState, supportState: cur?.supportState ?? null,
      answer: included && cur ? stripCitations(cur.text) : '', yesNo: included && cur && q.type === 'yes_no' ? cur.yesNo : null, // a Yes/No label only ever belongs to a Yes/No question
      approvedBy: approval?.reviewer ?? null, approvedAt: approval?.at ?? null, revno: cur?.revno ?? null, revisionId: cur?.id ?? null,
      blockers: cur ? cur.verification.warnings.filter((w) => w.severity === 'blocker').map((w) => w.message) : [],
      needsConfirmation: cur?.needsConfirmation ?? [],
      sources: included && cur ? cur.evidence.filter((e) => e.role === 'cited').map((e) => ({ ord: e.ord, documentName: e.documentName, loc: e.loc, quote: e.quote, removed: e.removed, role: e.role })) : [],
    };
  });
}

export function deliveryPreflight(ctx: Ctx, workspaceId: string, projectId: string, policy: ExportPolicy) {
  const p = getProject(ctx, workspaceId, projectId);
  const rows = buildRows(ctx, workspaceId, projectId, policy);
  const qdoc = p.questionnaire_document_id ? ctx.db.get<{ format: string }>('SELECT r.format FROM documents d JOIN document_revisions r ON r.id = d.current_revision_id WHERE d.id = ?', p.questionnaire_document_id) : undefined;
  const mapped = rows.filter((r) => r.answerLoc?.sheet && r.answerLoc.cell).length;
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
  return {
    policy, policyText: POLICY_TEXT[policy], total: rows.length, included: rows.filter((r) => r.included).length,
    counts,
    excluded: rows.filter((r) => !r.included).map((r) => ({ questionId: r.questionId, ref: r.ref, question: r.question, reason: r.excludedReason })),
    unresolved: rows.filter((r) => r.supportState === 'insufficient' || r.supportState === 'conflicting' || r.state === 'needs_evidence').map((r) => ({ questionId: r.questionId, ref: r.ref, question: r.question, supportState: r.supportState, state: r.state })),
    blockers: rows.filter((r) => r.included && r.blockers.length).map((r) => ({ questionId: r.questionId, ref: r.ref, question: r.question, blockers: r.blockers })),
    // Exactly the answer text each export would carry, for the package preview (same function the exporters use).
    preview: rows.map((r) => ({ questionId: r.questionId, ref: r.ref, section: r.section, question: r.question, included: r.included, excludedReason: r.excludedReason, answer: r.included ? answerCellText(r) : '', state: r.state, sources: r.sources.filter((x) => x.role === 'cited').length, approvedBy: r.approvedBy, approvedAt: r.approvedAt, revno: r.revno })),
    meta: { client: p.client, project: p.name },
    writeBack: qdoc?.format === 'xlsx'
      ? { available: mapped > 0, mappedQuestions: mapped, note: 'Answers are written into a COPY of the imported workbook, only into the detected answer cells. The original is never modified. A fidelity check compares every other cell, formula, merge, validation and style afterwards.' }
      : { available: false, mappedQuestions: 0, note: qdoc ? `Write-back is only available for XLSX questionnaires (this one is ${qdoc.format.toUpperCase()}). Use the response workbook or document instead.` : 'No questionnaire file is attached.' },
  };
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  // Formula-injection guard for spreadsheet apps.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const answerCellText = (r: Row) => {
  const yn = r.yesNo ? YESNO_LABEL[r.yesNo] ?? r.yesNo : '';
  if (!r.answer) return yn;
  if (!yn || new RegExp(`^${yn}\\b`, 'i').test(r.answer)) return r.answer;
  return `${yn}. ${r.answer}`;
};

function makeCsv(rows: Row[], policy: ExportPolicy): Buffer {
  const head = ['Question ID', 'Section', 'Question', 'Answer type', 'Yes/No', 'Answer', 'Review status', 'Evidence', 'Approved by', 'Approved at', 'Sources', 'Export policy'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([r.ref ?? '', r.section ?? '', r.question, r.type, r.yesNo ? YESNO_LABEL[r.yesNo] : '', r.answer, r.included ? STATE_LABEL[r.state] : `EXCLUDED: ${r.excludedReason}`, r.supportState ?? '',
      r.approvedBy ?? '', r.approvedAt ?? '', r.sources.map((s) => `[${s.ord}] ${s.documentName} (${fmtLoc(s.loc)})`).join('; '), policy === 'draft' ? 'DRAFT - NOT APPROVED' : 'Approved only'].map(csvCell).join(','));
  }
  return Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8');
}

async function makeXlsx(rows: Row[], policy: ExportPolicy, meta: { company: string; project: string; client: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Attest';
  wb.created = new Date();
  const ws = wb.addWorksheet('Responses', { views: [{ state: 'frozen', ySplit: policy === 'draft' ? 3 : 2 }] });
  ws.columns = [
    { key: 'ref', width: 10 }, { key: 'section', width: 22 }, { key: 'question', width: 60 }, { key: 'yesno', width: 14 }, { key: 'answer', width: 80 },
    { key: 'status', width: 22 }, { key: 'evidence', width: 14 }, { key: 'approvedBy', width: 18 }, { key: 'approvedAt', width: 22 }, { key: 'sources', width: 50 },
  ];
  let r = 1;
  if (policy === 'draft') {
    ws.mergeCells(r, 1, r, 10);
    const c = ws.getCell(r, 1);
    c.value = 'DRAFT — NOT APPROVED FOR SUBMISSION. Answers below may be unreviewed or unsupported.';
    c.font = { bold: true, color: { argb: 'FFB42318' }, size: 12 };
    r++;
  }
  ws.mergeCells(r, 1, r, 10);
  ws.getCell(r, 1).value = `${meta.company} — ${meta.project}${meta.client ? ` for ${meta.client}` : ''} — exported ${new Date().toISOString().slice(0, 10)} — policy: ${policy === 'draft' ? 'draft (all current answers)' : 'approved answers only'}`;
  ws.getCell(r, 1).font = { italic: true, color: { argb: 'FF555555' } };
  r++;
  const header = ws.getRow(r);
  header.values = ['ID', 'Section', 'Question', 'Yes/No', 'Answer', 'Review status', 'Evidence', 'Approved by', 'Approved at', 'Sources'];
  header.font = { bold: true };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEAE2' } }; });
  for (const row of rows) {
    const x = ws.addRow([row.ref ?? '', row.section ?? '', row.question, row.yesNo ? YESNO_LABEL[row.yesNo] : '', row.answer, row.included ? STATE_LABEL[row.state] : `Excluded: ${row.excludedReason}`,
      row.supportState ?? '', row.approvedBy ?? '', row.approvedAt ?? '', row.sources.map((s) => `[${s.ord}] ${s.documentName}`).join('; ')]);
    x.alignment = { vertical: 'top', wrapText: true };
  }
  const ev = wb.addWorksheet('Evidence appendix');
  ev.columns = [{ header: 'Question ID', width: 12 }, { header: 'Source #', width: 9 }, { header: 'Document', width: 34 }, { header: 'Location', width: 36 }, { header: 'Quoted passage', width: 100 }, { header: 'Source status', width: 18 }];
  ev.getRow(1).font = { bold: true };
  for (const row of rows) for (const s of row.sources) {
    const x = ev.addRow([row.ref ?? '', s.ord, s.documentName, fmtLoc(s.loc), s.quote.slice(0, 2000), s.removed ? 'Removed / replaced' : 'Current']);
    x.alignment = { vertical: 'top', wrapText: true };
  }
  const ex = wb.addWorksheet('Exclusions');
  ex.columns = [{ header: 'Question ID', width: 12 }, { header: 'Question', width: 70 }, { header: 'Reason', width: 50 }];
  ex.getRow(1).font = { bold: true };
  for (const row of rows.filter((x) => !x.included)) ex.addRow([row.ref ?? '', row.question, row.excludedReason ?? '']);
  ex.addRow([]);
  ex.addRow(['Policy', POLICY_TEXT[policy]]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function makeDocx(rows: Row[], policy: ExportPolicy, meta: { company: string; project: string; client: string }): Promise<Buffer> {
  const draft = policy === 'draft';
  const children: Paragraph[] = [];
  if (draft) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'DRAFT — NOT APPROVED FOR SUBMISSION', bold: true, color: 'B42318', size: 28 })] }));
  children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(`${meta.project}`)] }));
  children.push(new Paragraph({ children: [new TextRun({ text: `${meta.company}${meta.client ? ` — prepared for ${meta.client}` : ''}`, color: '555555' })] }));
  children.push(new Paragraph({ children: [new TextRun({ text: `Exported ${new Date().toISOString().slice(0, 10)}. ${POLICY_TEXT[policy]}`, italics: true, size: 18, color: '555555' })] }));
  let section: string | null = '\u0000';
  for (const r of rows) {
    if (r.section !== section) {
      section = r.section;
      if (section) children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(section)] }));
    }
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(`${r.ref ? r.ref + '  ' : ''}${r.question}`)] }));
    if (r.included) {
      const text = answerCellText(r);
      for (const para of text.split(/\n+/)) children.push(new Paragraph({ children: [new TextRun(para)] }));
      const marker = r.approvedBy ? `Approved by ${r.approvedBy} on ${r.approvedAt?.slice(0, 10)} (locally recorded approval, not external certification).` : `Status: ${STATE_LABEL[r.state]}${r.supportState ? `; evidence ${r.supportState}` : ''}.`;
      children.push(new Paragraph({ children: [new TextRun({ text: marker + (r.sources.length ? ` Sources: ${r.sources.map((s) => `[${s.ord}]`).join(' ')} (see appendix).` : ''), size: 16, color: '777777' })] }));
    } else {
      children.push(new Paragraph({ children: [new TextRun({ text: `No answer included — ${r.excludedReason}.`, italics: true, color: '9A6700' })] }));
    }
  }
  children.push(new Paragraph({ children: [new PageBreak()] }));
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Evidence appendix')] }));
  children.push(new Paragraph({ children: [new TextRun({ text: 'Each included answer lists the company source passages it cites, with their location in the original file. Quotes are verbatim extracts as indexed by Attest.', size: 18, color: '555555' })] }));
  for (const r of rows.filter((x) => x.sources.length)) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(`${r.ref ?? ''} ${r.question}`.trim())] }));
    for (const s of r.sources) {
      children.push(new Paragraph({ children: [new TextRun({ text: `[${s.ord}] ${s.documentName} — ${fmtLoc(s.loc)}${s.removed ? ' (source since removed or replaced)' : ''}`, bold: true, size: 18 })] }));
      children.push(new Paragraph({ indent: { left: 360 }, children: [new TextRun({ text: s.quote.slice(0, 1200), size: 18, color: '444444' })] }));
    }
  }
  const doc = new Document({
    creator: 'Attest', title: `${meta.project}${draft ? ' (DRAFT)' : ''}`, description: 'Questionnaire response exported from Attest',
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: draft ? 'DRAFT — NOT APPROVED' : `${meta.company} — ${meta.project}`, color: draft ? 'B42318' : '888888', size: 16, bold: draft })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Prepared with Attest. Approvals are recorded locally by the responding company and are not third-party certification.', size: 14, color: '888888' })] })] }) },
      children,
    }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

function makeJson(ctx: Ctx, workspaceId: string, projectId: string, rows: Row[], policy: ExportPolicy): Buffer {
  const p = getProject(ctx, workspaceId, projectId);
  // Approved only means approved only: the approved wording, who approved it and its cited evidence; no drafts,
  // history, notes or decision notes (Session 04 review). The full record is the DRAFT-policy export.
  if (policy === 'approved_only') return Buffer.from(JSON.stringify({
    format: 'attest-project-export', formatVersion: 1, schemaVersion: SCHEMA_VERSION, exportedAt: nowIso(), policy, policyText: POLICY_TEXT[policy],
    project: { name: p.name, client: p.client },
    summary: { total: rows.length, included: rows.filter((r) => r.included).length },
    answers: rows.filter((r) => r.included).map((r) => ({ ref: r.ref, section: r.section, question: r.question, yesNo: r.yesNo, answer: r.answer, approvedBy: r.approvedBy, approvedAt: r.approvedAt, revision: r.revno })),
    leftBlank: rows.filter((r) => !r.included).map((r) => ({ ref: r.ref, question: r.question })),
  }, null, 2));
  const questions = listQuestions(ctx, workspaceId, projectId, { includeRemoved: true }).map((q) => {
    const v = answerView(ctx, workspaceId, q.id);
    const revisions = ctx.db.all<{ id: string }>('SELECT id FROM answer_revisions WHERE question_id = ? ORDER BY revno', q.id);
    return { question: q, approved: v.approved, revisions: revisions.map((r) => ({ id: r.id, ...ctx.db.get('SELECT revno, text, text_hash, yes_no, origin, model, support_state, created_by, created_at FROM answer_revisions WHERE id = ?', r.id), evidence: ctx.db.all('SELECT ord, passage_id, document_id, revision_id, document_name, loc, quote, role, source_removed FROM evidence_links WHERE answer_revision_id = ? ORDER BY ord', r.id), decisions: ctx.db.all('SELECT decision, reviewer, note, acknowledged, text_hash, at, revoked_at, revoked_reason FROM approvals WHERE answer_revision_id = ? ORDER BY at', r.id) })) };
  });
  return Buffer.from(JSON.stringify({
    format: 'attest-project-export', formatVersion: 1, schemaVersion: SCHEMA_VERSION, exportedAt: nowIso(), policy, policyText: POLICY_TEXT[policy],
    project: { id: p.id, name: p.name, client: p.client, productScope: p.product_scope, dueDate: p.due_date, extraction: pj(p.extraction, {}) },
    summary: { total: rows.length, included: rows.filter((r) => r.included).length },
    questions,
  }, null, 2));
}

export async function createExport(ctx: Ctx, workspaceId: string, projectId: string, kind: ExportKind, policy: ExportPolicy) {
  const ws = requireWorkspace(ctx, workspaceId);
  // Every format is headed with the company name; a provisional name (files-first start) must be replaced first.
  if (/^Untitled workspace\b/.test(ws.name)) throw new AppError(409, 'company_name_required', 'Give the company its name before exporting: the response is headed with it. Settings → Workspace, or the field on the Export screen.');
  const p = getProject(ctx, workspaceId, projectId);
  const rows = buildRows(ctx, workspaceId, projectId, policy);
  const meta = { company: ws.name, project: p.name, client: p.client };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = `${policy === 'draft' ? 'DRAFT-' : ''}${p.name.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'responses'}-${stamp}`;
  let bytes: Buffer;
  let fileName: string;
  let mime: string;
  const extra: Record<string, unknown> = {};
  switch (kind) {
    case 'csv': bytes = makeCsv(rows, policy); fileName = `${base}.csv`; mime = 'text/csv; charset=utf-8'; break;
    case 'xlsx': bytes = await makeXlsx(rows, policy, meta); fileName = `${base}-responses.xlsx`; mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; break;
    case 'docx': bytes = await makeDocx(rows, policy, meta); fileName = `${base}-response.docx`; mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; break;
    case 'json': bytes = makeJson(ctx, workspaceId, projectId, rows, policy); fileName = `${base}.json`; mime = 'application/json'; break;
    case 'xlsx_writeback': {
      if (!p.questionnaire_document_id) throw badRequest('No questionnaire is attached to this project.');
      const rev = ctx.db.get<{ blob_path: string; format: string; original_name: string; sha256: string }>('SELECT r.blob_path, r.format, r.original_name, r.sha256 FROM documents d JOIN document_revisions r ON r.id = d.current_revision_id WHERE d.id = ?', p.questionnaire_document_id);
      if (!rev || rev.format !== 'xlsx') throw badRequest('Write-back is only available for XLSX questionnaires.');
      const original = new Uint8Array(ctx.blobs.read(rev.blob_path));
      const writes: CellWrite[] = [];
      for (const r of rows) {
        const loc = r.answerLoc;
        if (!loc?.sheet || !loc.cell || !r.included) continue;
        const isYesNo = r.type === 'yes_no';
        if (isYesNo && loc.commentCell) {
          // Keep Yes/No drop-down cells valid: the decision goes in the answer cell, the explanation in the comments cell.
          if (r.yesNo === 'yes' || r.yesNo === 'no') writes.push({ sheet: loc.sheet, cell: loc.cell, text: YESNO_LABEL[r.yesNo]! });
          if (r.answer) writes.push({ sheet: loc.sheet, cell: loc.commentCell, text: r.yesNo && r.yesNo !== 'yes' && r.yesNo !== 'no' ? `${YESNO_LABEL[r.yesNo]}. ${r.answer}` : r.answer });
        } else writes.push({ sheet: loc.sheet, cell: loc.cell, text: answerCellText(r) });
      }
      if (policy === 'draft') extra.draftNote = 'Draft write-back: the workbook copy contains unapproved answers. The file name is prefixed DRAFT-.';
      // Every cell in a DRAFT copy is marked, Yes/No drop-down cells included: the comment cell may be a formula or
      // merged and then cannot carry the marker (Session 04 review). A draft copy is not meant to pass validation.
      if (policy === 'draft') for (const w of writes) w.text = `[DRAFT – not approved] ${w.text}`;
      const res = await writeBackXlsx(original, writes);
      bytes = Buffer.from(res.bytes);
      fileName = `${base}-${rev.original_name.replace(/\.xlsx$/i, '').replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 60)}-completed.xlsx`;
      mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      Object.assign(extra, { written: res.written.length, skipped: res.skipped, fidelity: res.fidelity, originalSha256: rev.sha256, originalUnchanged: sha256(ctx.blobs.read(rev.blob_path)) === rev.sha256 });
      break;
    }
  }
  const dir = join(ctx.config.dataDir, 'exports', workspaceId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = newId('exp');
  const path = join(dir, `${id}`);
  writeFileSync(path, bytes, { mode: 0o600 });
  chmodSync(path, 0o600);
  const summary = { included: rows.filter((r) => r.included).length, total: rows.length, excluded: rows.filter((r) => !r.included).map((r) => ({ ref: r.ref, reason: r.excludedReason })), mime, ...extra };
  ctx.db.run('INSERT INTO exports (id, workspace_id, project_id, kind, policy, file_name, path, sha256, size, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, workspaceId, projectId, kind, policy, fileName, join('exports', workspaceId, id), sha256(bytes), bytes.length, j(summary), nowIso());
  audit(ctx.db, { workspaceId, action: 'export.created', entityType: 'project', entityId: projectId, detail: { kind, policy, included: summary.included, total: summary.total } });
  return { id, kind, policy, fileName, size: bytes.length, sha256: sha256(bytes), summary };
}

export function listExports(ctx: Ctx, workspaceId: string, projectId: string) {
  getProject(ctx, workspaceId, projectId);
  return ctx.db.all<{ id: string; kind: string; policy: string; file_name: string; size: number; sha256: string; summary: string; created_at: string }>(
    'SELECT * FROM exports WHERE project_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 50', projectId, workspaceId)
    .map((e) => ({ id: e.id, kind: e.kind, policy: e.policy, fileName: e.file_name, size: e.size, sha256: e.sha256, summary: pj(e.summary, {}), createdAt: e.created_at }));
}

export function exportFile(ctx: Ctx, workspaceId: string, exportId: string) {
  const e = ctx.db.get<{ path: string; file_name: string; summary: string }>('SELECT * FROM exports WHERE id = ? AND workspace_id = ?', exportId, workspaceId);
  if (!e) throw notFound('Export');
  const root = resolve(ctx.config.dataDir, 'exports');
  const abs = resolve(ctx.config.dataDir, e.path);
  if (!abs.startsWith(root + sep)) throw notFound('Export');
  if (!existsSync(abs)) throw notFound('Export file');
  return { bytes: readFileSync(abs), fileName: e.file_name, mime: pj<{ mime?: string }>(e.summary, {}).mime ?? 'application/octet-stream' };
}
