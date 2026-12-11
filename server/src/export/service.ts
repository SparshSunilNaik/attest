import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
import { ACK_METADATA, metadataIssues } from './metadata.ts';
import { SCHEMA_VERSION } from '../db/migrations.ts';

export const EXPORT_KINDS = ['csv', 'xlsx', 'docx', 'json', 'xlsx_writeback'] as const;
export const EXPORT_POLICIES = ['approved_only', 'draft'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export type ExportPolicy = (typeof EXPORT_POLICIES)[number];

/**
 * Export purposes (Session 04.1). The purpose decides what may appear in the file; it is enforced here, not in the UI.
 * - client:   the default. Client questions (ID, section, wording) and approved answers. No review state, diagnostics,
 *             evidence, approver names, notes or drafts.
 * - evidence: as client, plus only the supporting citations the user explicitly selected.
 * - internal: everything for the team (drafts identified as such, review state, evidence, diagnostics, approval
 *             history), labelled INTERNAL throughout.
 */
export const EXPORT_PURPOSES = ['client', 'evidence', 'internal'] as const;
export type ExportPurpose = (typeof EXPORT_PURPOSES)[number];
export const PURPOSE_KINDS: Record<ExportPurpose, readonly ExportKind[]> = { client: EXPORT_KINDS, evidence: ['docx', 'xlsx', 'json'], internal: EXPORT_KINDS };
export const PURPOSE_TEXT: Record<ExportPurpose, string> = {
  client: 'Client submission: the client\'s questions and the approved answers only. Unapproved questions are left blank. No review status, evidence, approver names, notes or drafts.',
  evidence: 'Evidence package: the client submission plus only the supporting citations you selected, each with its document and location.',
  internal: 'Internal review package: every current answer (drafts marked), review status, evidence, verification diagnostics and approval history. Not for the client.',
};
const policyOf = (purpose: ExportPurpose): ExportPolicy => (purpose === 'internal' ? 'draft' : 'approved_only');
/** Older callers sent a policy; approved-only now means the clean client submission, draft the internal package. */
export const purposeFromPolicy = (policy: ExportPolicy): ExportPurpose => (policy === 'draft' ? 'internal' : 'client');
export interface EvidenceSelection { questionId: string; ord: number }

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
  sources: { ord: number; documentName: string; loc: SourceLoc; quote: string; removed: boolean; role: string; current: boolean }[];
}

function buildRows(ctx: Ctx, workspaceId: string, projectId: string, policy: ExportPolicy, selection?: EvidenceSelection[]): Row[] {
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
      sources: included && cur ? cur.evidence.filter((e) => e.role === 'cited' && (!selection || selection.some((x) => x.questionId === q.id && x.ord === e.ord))).map((e) => ({ ord: e.ord, documentName: e.documentName, loc: e.loc, quote: e.quote, removed: e.removed, role: e.role, current: !e.removed && !e.expired && (e.authority === 'approved_policy' || e.authority === 'approved_spec') })) : [],
    };
  });
}

export function deliveryPreflight(ctx: Ctx, workspaceId: string, projectId: string, policyOrPurpose: ExportPolicy | ExportPurpose) {
  const purpose: ExportPurpose = (EXPORT_PURPOSES as readonly string[]).includes(policyOrPurpose) ? policyOrPurpose as ExportPurpose : purposeFromPolicy(policyOrPurpose as ExportPolicy);
  const policy = policyOf(purpose);
  const p = getProject(ctx, workspaceId, projectId);
  const rows = buildRows(ctx, workspaceId, projectId, policy);
  const qdoc = p.questionnaire_document_id ? ctx.db.get<{ format: string }>('SELECT r.format FROM documents d JOIN document_revisions r ON r.id = d.current_revision_id WHERE d.id = ?', p.questionnaire_document_id) : undefined;
  const mapped = rows.filter((r) => r.answerLoc?.sheet && r.answerLoc.cell).length;
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
  return {
    purpose, purposeText: PURPOSE_TEXT[purpose], policy, policyText: POLICY_TEXT[policy], total: rows.length, included: rows.filter((r) => r.included).length,
    counts,
    excluded: rows.filter((r) => !r.included).map((r) => ({ questionId: r.questionId, ref: r.ref, question: r.question, reason: r.excludedReason })),
    unresolved: rows.filter((r) => r.supportState === 'insufficient' || r.supportState === 'conflicting' || r.state === 'needs_evidence').map((r) => ({ questionId: r.questionId, ref: r.ref, question: r.question, supportState: r.supportState, state: r.state })),
    blockers: rows.filter((r) => r.included && r.blockers.length).map((r) => ({ questionId: r.questionId, ref: r.ref, question: r.question, blockers: r.blockers })),
    // Exactly the answer text each export would carry, for the package preview (same function the exporters use).
    // Exactly what each row will carry for this purpose: a client or evidence file never shows review reasons.
    preview: rows.map((r) => ({ questionId: r.questionId, ref: r.ref, section: r.section, question: r.question, included: r.included, excludedReason: purpose === 'internal' ? r.excludedReason : null, answer: r.included ? answerCellText(r) : '', state: purpose === 'internal' ? r.state : (r.included ? 'approved' : 'unanswered'), sources: r.sources.filter((x) => x.role === 'cited').length, approvedBy: purpose === 'internal' ? r.approvedBy : null, approvedAt: purpose === 'internal' ? r.approvedAt : null, revno: purpose === 'internal' ? r.revno : null })),
    // Citations that may be selected for an evidence package (approved answers only), with the exact quoted text.
    citations: purpose === 'evidence' ? rows.filter((r) => r.included).flatMap((r) => r.sources.filter((s) => s.current).map((s) => ({ questionId: r.questionId, ref: r.ref, ord: s.ord, documentName: s.documentName, location: fmtLoc(s.loc), quote: s.quote.slice(0, 1200), removed: s.removed }))) : [],
    meta: { client: p.client, project: p.name },
    // Text a person entered that would reach a client file and looks like a note or placeholder (internal: not checked).
    metadataIssues: purpose === 'internal' ? [] : metadataIssues(ctx, requireWorkspace(ctx, workspaceId), { id: p.id, name: p.name, client: p.client }, listQuestions(ctx, workspaceId, projectId)),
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

function makeCsv(rows: Row[], policy: ExportPolicy, purpose: ExportPurpose): Buffer {
  if (purpose !== 'internal') {
    const lines = [['Question ID', 'Section', 'Question', 'Yes/No', 'Answer'].map(csvCell).join(',')];
    for (const r of rows) lines.push([r.ref ?? '', r.section ?? '', r.question, r.yesNo ? YESNO_LABEL[r.yesNo] : '', r.answer].map(csvCell).join(','));
    return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
  }
  const head = ['Question ID', 'Section', 'Question', 'Answer type', 'Yes/No', 'Answer', 'Review status', 'Evidence', 'Approved by', 'Approved at', 'Sources', 'Internal review package'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([r.ref ?? '', r.section ?? '', r.question, r.type, r.yesNo ? YESNO_LABEL[r.yesNo] : '', r.answer, r.included ? STATE_LABEL[r.state] : `EXCLUDED: ${r.excludedReason}`, r.supportState ?? '',
      r.approvedBy ?? '', r.approvedAt ?? '', r.sources.map((s) => `[${s.ord}] ${s.documentName} (${fmtLoc(s.loc)})`).join('; '), r.included && r.state !== 'approved' ? 'INTERNAL - DRAFT, NOT APPROVED' : 'INTERNAL'].map(csvCell).join(','));
  }
  return Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8');
}

async function makeXlsx(rows: Row[], policy: ExportPolicy, meta: { company: string; project: string; client: string }, purpose: ExportPurpose): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Attest';
  wb.created = new Date();
  if (purpose !== 'internal') {
    const ws = wb.addWorksheet('Responses', { views: [{ state: 'frozen', ySplit: 2 }] });
    ws.columns = [{ key: 'ref', width: 10 }, { key: 'section', width: 22 }, { key: 'question', width: 60 }, { key: 'yesno', width: 14 }, { key: 'answer', width: 80 }];
    ws.mergeCells(1, 1, 1, 5);
    ws.getCell(1, 1).value = `${meta.company} — ${meta.project}${meta.client ? ` — prepared for ${meta.client}` : ''} — ${new Date().toISOString().slice(0, 10)}`;
    ws.getCell(1, 1).font = { italic: true, color: { argb: 'FF555555' } };
    const header = ws.getRow(2);
    header.values = ['ID', 'Section', 'Question', 'Yes/No', 'Answer'];
    header.font = { bold: true };
    for (const row of rows) ws.addRow([row.ref ?? '', row.section ?? '', row.question, row.yesNo ? YESNO_LABEL[row.yesNo] : '', row.answer]).alignment = { vertical: 'top', wrapText: true };
    if (purpose === 'evidence') {
      const ev = wb.addWorksheet('Supporting evidence');
      ev.columns = [{ header: 'Question ID', width: 12 }, { header: 'Reference', width: 10 }, { header: 'Document', width: 34 }, { header: 'Location', width: 36 }, { header: 'Quoted passage', width: 100 }];
      ev.getRow(1).font = { bold: true };
      for (const row of rows) for (const s of row.sources) ev.addRow([row.ref ?? '', `[${s.ord}]`, s.documentName, fmtLoc(s.loc), s.quote.slice(0, 2000)]).alignment = { vertical: 'top', wrapText: true };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  const ws = wb.addWorksheet('Responses', { views: [{ state: 'frozen', ySplit: policy === 'draft' ? 3 : 2 }] });
  ws.columns = [
    { key: 'ref', width: 10 }, { key: 'section', width: 22 }, { key: 'question', width: 60 }, { key: 'yesno', width: 14 }, { key: 'answer', width: 80 },
    { key: 'status', width: 22 }, { key: 'evidence', width: 14 }, { key: 'approvedBy', width: 18 }, { key: 'approvedAt', width: 22 }, { key: 'sources', width: 50 },
  ];
  let r = 1;
  if (policy === 'draft') {
    ws.mergeCells(r, 1, r, 10);
    const c = ws.getCell(r, 1);
    c.value = 'INTERNAL REVIEW PACKAGE — NOT FOR THE CLIENT. Drafts are included and marked; answers may be unreviewed or unsupported.';
    c.font = { bold: true, color: { argb: 'FFB42318' }, size: 12 };
    r++;
  }
  ws.mergeCells(r, 1, r, 10);
  ws.getCell(r, 1).value = `${meta.company} — ${meta.project}${meta.client ? ` for ${meta.client}` : ''} — exported ${new Date().toISOString().slice(0, 10)} — internal review package`;
  ws.getCell(r, 1).font = { italic: true, color: { argb: 'FF555555' } };
  r++;
  const header = ws.getRow(r);
  header.values = ['ID', 'Section', 'Question', 'Yes/No', 'Answer', 'Review status', 'Evidence', 'Approved by', 'Approved at', 'Sources'];
  header.font = { bold: true };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEAE2' } }; });
  for (const row of rows) {
    const x = ws.addRow([row.ref ?? '', row.section ?? '', row.question, row.yesNo ? YESNO_LABEL[row.yesNo] : '', row.included && row.state !== 'approved' ? `[DRAFT – not approved] ${row.answer}` : row.answer, row.included ? STATE_LABEL[row.state] : `Excluded: ${row.excludedReason}`,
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

async function makeDocx(rows: Row[], policy: ExportPolicy, meta: { company: string; project: string; client: string }, purpose: ExportPurpose): Promise<Buffer> {
  if (purpose !== 'internal') return makeClientDocx(rows, meta, purpose === 'evidence');
  const draft = policy === 'draft';
  const children: Paragraph[] = [];
  if (draft) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'INTERNAL REVIEW PACKAGE — NOT FOR THE CLIENT', bold: true, color: 'B42318', size: 28 })] }));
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
      const text = r.state !== 'approved' ? `[DRAFT – not approved] ${answerCellText(r)}` : answerCellText(r);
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
    creator: 'Attest', title: `${meta.project}${draft ? ' (INTERNAL)' : ''}`, description: 'Internal review package exported from Attest',
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: draft ? 'INTERNAL — NOT FOR THE CLIENT' : `${meta.company} — ${meta.project}`, color: draft ? 'B42318' : '888888', size: 16, bold: draft })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Prepared with Attest. Approvals are recorded locally by the responding company and are not third-party certification.', size: 14, color: '888888' })] })] }) },
      children,
    }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

/** The client-facing response document: questions and approved answers; with an evidence package, selected citations. */
async function makeClientDocx(rows: Row[], meta: { company: string; project: string; client: string }, withEvidence: boolean): Promise<Buffer> {
  const children: Paragraph[] = [];
  children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(meta.project)] }));
  children.push(new Paragraph({ children: [new TextRun({ text: `${meta.company}${meta.client ? ` — prepared for ${meta.client}` : ''}`, color: '555555' })] }));
  children.push(new Paragraph({ children: [new TextRun({ text: new Date().toISOString().slice(0, 10), size: 18, color: '555555' })] }));
  let section: string | null = '\u0000';
  for (const r of rows) {
    if (r.section !== section) { section = r.section; if (section) children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(section)] })); }
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(`${r.ref ? r.ref + '  ' : ''}${r.question}`)] }));
    if (r.included) {
      for (const para of answerCellText(r).split(/\n+/)) children.push(new Paragraph({ children: [new TextRun(para)] }));
      if (withEvidence && r.sources.length) children.push(new Paragraph({ children: [new TextRun({ text: `Supporting references: ${r.sources.map((s) => `[${s.ord}] ${s.documentName}`).join('; ')}.`, size: 16, color: '777777' })] }));
    } else children.push(new Paragraph({ children: [new TextRun({ text: 'No response provided.', italics: true, color: '777777' })] }));
  }
  if (withEvidence) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Supporting evidence')] }));
    for (const r of rows.filter((x) => x.sources.length)) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(`${r.ref ?? ''} ${r.question}`.trim())] }));
      for (const s of r.sources) {
        children.push(new Paragraph({ children: [new TextRun({ text: `[${s.ord}] ${s.documentName} — ${fmtLoc(s.loc)}`, bold: true, size: 18 })] }));
        children.push(new Paragraph({ indent: { left: 360 }, children: [new TextRun({ text: s.quote.slice(0, 1200), size: 18, color: '444444' })] }));
      }
    }
  }
  const doc = new Document({
    creator: meta.company, title: meta.project, description: withEvidence ? 'Questionnaire response with supporting evidence' : 'Questionnaire response',
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `${meta.company} — ${meta.project}`, color: '888888', size: 16 })] })] }) },
      children,
    }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

function makeJson(ctx: Ctx, workspaceId: string, projectId: string, rows: Row[], policy: ExportPolicy, purpose: ExportPurpose): Buffer {
  const p = getProject(ctx, workspaceId, projectId);
  // Client and evidence: the client's questions and approved wording only (plus selected citations for evidence).
  if (purpose !== 'internal') return Buffer.from(JSON.stringify({
    format: 'attest-response', formatVersion: 2, exportedAt: nowIso(), purpose,
    project: { name: p.name, client: p.client },
    responses: rows.map((r) => ({ ref: r.ref, section: r.section, question: r.question, yesNo: r.yesNo, answer: r.included ? r.answer : null,
      ...(purpose === 'evidence' && r.sources.length ? { supportingEvidence: r.sources.map((s) => ({ ref: s.ord, document: s.documentName, location: fmtLoc(s.loc), quote: s.quote.slice(0, 2000) })) } : {}) })),
  }, null, 2));
  const questions = listQuestions(ctx, workspaceId, projectId, { includeRemoved: true }).map((q) => {
    const v = answerView(ctx, workspaceId, q.id);
    const revisions = ctx.db.all<{ id: string }>('SELECT id FROM answer_revisions WHERE question_id = ? ORDER BY revno', q.id);
    return { question: q, approved: v.approved, revisions: revisions.map((r) => ({ id: r.id, ...ctx.db.get('SELECT revno, text, text_hash, yes_no, origin, model, support_state, created_by, created_at FROM answer_revisions WHERE id = ?', r.id), evidence: ctx.db.all('SELECT ord, passage_id, document_id, revision_id, document_name, loc, quote, role, source_removed FROM evidence_links WHERE answer_revision_id = ? ORDER BY ord', r.id), decisions: ctx.db.all('SELECT decision, reviewer, note, acknowledged, text_hash, at, revoked_at, revoked_reason FROM approvals WHERE answer_revision_id = ? ORDER BY at', r.id) })) };
  });
  return Buffer.from(JSON.stringify({
    format: 'attest-project-export', formatVersion: 1, schemaVersion: SCHEMA_VERSION, exportedAt: nowIso(), purpose, internal: 'INTERNAL REVIEW PACKAGE — NOT FOR THE CLIENT', policy, policyText: POLICY_TEXT[policy],
    project: { id: p.id, name: p.name, client: p.client, productScope: p.product_scope, dueDate: p.due_date, extraction: pj(p.extraction, {}) },
    summary: { total: rows.length, included: rows.filter((r) => r.included).length },
    questions,
  }, null, 2));
}

export async function createExport(ctx: Ctx, workspaceId: string, projectId: string, kind: ExportKind, purposeOrPolicy: ExportPurpose | ExportPolicy, opts: { evidence?: EvidenceSelection[]; acknowledge?: string[] } = {}) {
  const purpose: ExportPurpose = (EXPORT_PURPOSES as readonly string[]).includes(purposeOrPolicy) ? purposeOrPolicy as ExportPurpose : purposeFromPolicy(purposeOrPolicy as ExportPolicy);
  const policy = policyOf(purpose);
  if (!PURPOSE_KINDS[purpose].includes(kind)) throw badRequest(`${kind.toUpperCase()} is not available for this export purpose.`);
  const ws = requireWorkspace(ctx, workspaceId);
  // Every format is headed with the company name; a provisional name (files-first start) must be replaced first.
  if (/^Untitled workspace\b/.test(ws.name)) throw new AppError(409, 'company_name_required', 'Give the company its name before exporting: the response is headed with it. Settings → Workspace, or the field on the Export screen.');
  const p = getProject(ctx, workspaceId, projectId);
  if (purpose !== 'internal') {
    // Names, headings and question fields a person entered must not carry notes or placeholders to the client.
    const issues = metadataIssues(ctx, ws, { id: p.id, name: p.name, client: p.client }, listQuestions(ctx, workspaceId, projectId));
    const certain = issues.filter((i) => i.level === 'certain');
    if (certain.length) throw new AppError(409, 'metadata_unsafe', `Fix these before a client export: ${certain.map((i) => `${i.field}${i.ref ? ` (${i.ref})` : ''}: “${i.value}”`).join('; ')}.`, { issues: certain });
    if (issues.length && !(opts.acknowledge ?? []).includes(ACK_METADATA)) throw new AppError(409, 'metadata_unacknowledged', `Check these before a client export; they may be notes or placeholders: ${issues.map((i) => `${i.field}${i.ref ? ` (${i.ref})` : ''}: “${i.value}”`).join('; ')}.`, { issues });
  }
  let selection: EvidenceSelection[] | undefined;
  if (purpose === 'evidence') {
    // Only citations the user explicitly selected, and only ones an included (approved) answer actually cites.
    const all = buildRows(ctx, workspaceId, projectId, policy);
    const allowed = new Set(all.filter((r) => r.included).flatMap((r) => r.sources.filter((s) => s.current).map((s) => `${r.questionId}#${s.ord}`)));
    selection = (opts.evidence ?? []).filter((x) => allowed.has(`${x.questionId}#${x.ord}`));
    if (!selection.length) throw badRequest('Select at least one supporting citation for the evidence package.');
    if (selection.length !== (opts.evidence ?? []).length) throw badRequest('Some selected citations do not belong to an approved answer or their source is no longer current and approved (replaced, superseded, unreviewed or past its review date). Reload the Export screen and select again.');
  }
  const rows = buildRows(ctx, workspaceId, projectId, policy, purpose === 'evidence' ? selection : purpose === 'client' ? [] : undefined);
  const meta = { company: ws.name, project: p.name, client: p.client };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = `${purpose === 'internal' ? 'INTERNAL-' : ''}${p.name.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'responses'}-${stamp}`;
  let bytes: Buffer;
  let fileName: string;
  let mime: string;
  const extra: Record<string, unknown> = {};
  switch (kind) {
    case 'csv': bytes = makeCsv(rows, policy, purpose); fileName = `${base}.csv`; mime = 'text/csv; charset=utf-8'; break;
    case 'xlsx': bytes = await makeXlsx(rows, policy, meta, purpose); fileName = `${base}${purpose === 'evidence' ? '-evidence-package' : '-responses'}.xlsx`; mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; break;
    case 'docx': bytes = await makeDocx(rows, policy, meta, purpose); fileName = `${base}${purpose === 'evidence' ? '-evidence-package' : '-response'}.docx`; mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; break;
    case 'json': bytes = makeJson(ctx, workspaceId, projectId, rows, policy, purpose); fileName = `${base}.json`; mime = 'application/json'; break;
    case 'xlsx_writeback': {
      if (!p.questionnaire_document_id) throw badRequest('No questionnaire is attached to this project.');
      const rev = ctx.db.get<{ blob_path: string; format: string; original_name: string; sha256: string }>('SELECT r.blob_path, r.format, r.original_name, r.sha256 FROM documents d JOIN document_revisions r ON r.id = d.current_revision_id WHERE d.id = ?', p.questionnaire_document_id);
      if (!rev || rev.format !== 'xlsx') throw badRequest('Write-back is only available for XLSX questionnaires.');
      const original = new Uint8Array(ctx.blobs.read(rev.blob_path));
      const writes: CellWrite[] = [];
      for (const r of rows) {
        const loc = r.answerLoc;
        if (!loc?.sheet || !loc.cell || !r.included) continue;
        const first = writes.length;
        const isYesNo = r.type === 'yes_no';
        if (isYesNo && loc.commentCell) {
          // Keep Yes/No drop-down cells valid: the decision goes in the answer cell, the explanation in the comments cell.
          if (r.yesNo === 'yes' || r.yesNo === 'no') writes.push({ sheet: loc.sheet, cell: loc.cell, text: YESNO_LABEL[r.yesNo]! });
          if (r.answer) writes.push({ sheet: loc.sheet, cell: loc.commentCell, text: r.yesNo && r.yesNo !== 'yes' && r.yesNo !== 'no' ? `${YESNO_LABEL[r.yesNo]}. ${r.answer}` : r.answer });
        } else writes.push({ sheet: loc.sheet, cell: loc.cell, text: answerCellText(r) });
        if (policy === 'draft' && r.state !== 'approved') for (const w of writes.slice(first)) w.text = `[DRAFT – not approved] ${w.text}`;
      }
      if (policy === 'draft') extra.draftNote = 'Internal write-back: the workbook copy contains unapproved answers, each marked. The file name is prefixed INTERNAL-.';
      // Every cell in a DRAFT copy is marked, Yes/No drop-down cells included: the comment cell may be a formula or
      // merged and then cannot carry the marker (Session 04 review). A draft copy is not meant to pass validation.
      // (applied per row above: only answers that are not approved carry the marker)
      const res = await writeBackXlsx(original, writes);
      // Fail closed: the copy is built and validated in memory; a workbook that fails its fidelity check is never
      // stored, listed or downloadable. Answers and approvals are untouched; the original is never written.
      const originalUnchanged = sha256(ctx.blobs.read(rev.blob_path)) === rev.sha256;
      if (!res.fidelity.ok || !originalUnchanged) {
        const failed = res.fidelity.checks.filter((c) => !c.ok).map((c) => `${c.name} (${c.detail})`);
        audit(ctx.db, { workspaceId, action: 'export.failed', entityType: 'project', entityId: projectId, detail: { kind, purpose, failed, originalUnchanged } });
        throw new AppError(422, 'fidelity_failed', `The completed workbook failed its integrity check, so it was not created: ${failed.join('; ') || 'the original workbook changed'}. Your answers and approvals are unchanged. Try again, or export the response document (DOCX) or workbook (XLSX) instead.`, { failed, skipped: res.skipped });
      }
      bytes = Buffer.from(res.bytes);
      fileName = `${base}-${rev.original_name.replace(/\.xlsx$/i, '').replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 60)}-completed.xlsx`;
      mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      Object.assign(extra, { written: res.written.length, skipped: res.skipped, reduced: res.reduced, fidelity: res.fidelity, originalSha256: rev.sha256, originalUnchanged });
      break;
    }
  }
  const dir = join(ctx.config.dataDir, 'exports', workspaceId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = newId('exp');
  const path = join(dir, `${id}`);
  // Staged write: only a complete file under its final name is ever recorded.
  const staging = `${path}.partial`;
  try { writeFileSync(staging, bytes, { mode: 0o600 }); chmodSync(staging, 0o600); renameSync(staging, path); }
  catch (e) { rmSync(staging, { force: true }); throw e; }
  const summary = { purpose, included: rows.filter((r) => r.included).length, total: rows.length, excluded: rows.filter((r) => !r.included).map((r) => ({ ref: r.ref, reason: r.excludedReason })), ...(selection ? { citations: selection.length } : {}), mime, ...extra };
  ctx.db.run('INSERT INTO exports (id, workspace_id, project_id, kind, policy, file_name, path, sha256, size, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, workspaceId, projectId, kind, purpose, fileName, join('exports', workspaceId, id), sha256(bytes), bytes.length, j(summary), nowIso());
  audit(ctx.db, { workspaceId, action: 'export.created', entityType: 'project', entityId: projectId, detail: { kind, purpose, included: summary.included, total: summary.total } });
  return { id, kind, purpose, policy: purpose, fileName, size: bytes.length, sha256: sha256(bytes), summary };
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
