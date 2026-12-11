import { approvalBarrier, isPlaceholder } from '../answer/verify.ts';
import type { Ctx } from '../context.ts';
import { j, pj } from '../db/index.ts';
import { audit } from '../audit.ts';
import { extractQuestions, inferType, type QuestionDraft, type QuestionType } from '../intake/extract.ts';
import type { SourceLoc } from '../ingest/types.ts';
import { badRequest, notFound } from '../util/errors.ts';
import { newId, nowIso } from '../util/ids.ts';
import { importDocument, onDocumentParsed, requireWorkspace, type DocumentRow } from './documents.ts';

export interface ProjectRow {
  id: string; workspace_id: string; name: string; client: string; product_scope: string | null; tier_scope: string | null; region_scope: string | null; due_date: string | null;
  questionnaire_document_id: string | null; extraction: string; created_at: string; updated_at: string;
}
export interface QuestionRow {
  id: string; project_id: string; workspace_id: string; ord: number; ref: string | null; section: string | null; text: string; original_text: string | null;
  type: QuestionType; options: string; required: number | null; explanation_required: number; conditional_on: string | null; scope: string; answer_loc: string | null; source_loc: string | null; notes: string;
  origin: 'extracted' | 'manual' | 'split' | 'merged'; extraction: string; status: 'active' | 'removed'; current_answer_id: string | null;
  review_state: ReviewState; stale_reason: string | null; created_at: string; updated_at: string;
}
export type ReviewState = 'unanswered' | 'draft' | 'needs_evidence' | 'needs_review' | 'approved' | 'revision_requested';
export const QUESTION_TYPES: QuestionType[] = ['yes_no', 'short_text', 'long_text', 'multiple_choice', 'numeric', 'date', 'attachment'];

/** Hook so the review module can revoke approvals when a question's wording changes. */
type QuestionChangedHook = (ctx: Ctx, q: QuestionRow, reason: string) => void;
const qHooks: QuestionChangedHook[] = [];
export const onQuestionChanged = (h: QuestionChangedHook) => { qHooks.push(h); };

export function getProject(ctx: Ctx, workspaceId: string, projectId: string): ProjectRow {
  const p = ctx.db.get<ProjectRow>('SELECT * FROM projects WHERE id = ? AND workspace_id = ?', projectId, workspaceId);
  if (!p) throw notFound('Project');
  return p;
}

export function getQuestion(ctx: Ctx, workspaceId: string, questionId: string): QuestionRow {
  const q = ctx.db.get<QuestionRow>('SELECT * FROM questions WHERE id = ? AND workspace_id = ?', questionId, workspaceId);
  if (!q) throw notFound('Question');
  return q;
}

export function createProject(ctx: Ctx, workspaceId: string, input: { name: string; client?: string; productScope?: string | null; tierScope?: string | null; regionScope?: string | null; dueDate?: string | null }) {
  requireWorkspace(ctx, workspaceId);
  const name = input.name.trim().slice(0, 200);
  if (!name) throw badRequest('A project name is required.');
  const id = newId('prj');
  const now = nowIso();
  ctx.db.run('INSERT INTO projects (id, workspace_id, name, client, product_scope, tier_scope, region_scope, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, workspaceId, name, (input.client ?? '').slice(0, 200), input.productScope || null, input.tierScope?.trim().slice(0, 120) || null, input.regionScope?.trim().slice(0, 120) || null, input.dueDate || null, now, now);
  audit(ctx.db, { workspaceId, action: 'project.created', entityType: 'project', entityId: id });
  return presentProject(ctx, getProject(ctx, workspaceId, id));
}

export function updateProject(ctx: Ctx, workspaceId: string, projectId: string, patch: { name?: string; client?: string; productScope?: string | null; tierScope?: string | null; regionScope?: string | null; dueDate?: string | null }) {
  const p = getProject(ctx, workspaceId, projectId);
  ctx.db.run('UPDATE projects SET name = ?, client = ?, product_scope = ?, tier_scope = ?, region_scope = ?, due_date = ?, updated_at = ? WHERE id = ?',
    (patch.name ?? p.name).slice(0, 200), (patch.client ?? p.client).slice(0, 200), patch.productScope !== undefined ? patch.productScope || null : p.product_scope,
    patch.tierScope !== undefined ? patch.tierScope || null : p.tier_scope, patch.regionScope !== undefined ? patch.regionScope || null : p.region_scope,
    patch.dueDate !== undefined ? patch.dueDate || null : p.due_date, nowIso(), p.id);
  return presentProject(ctx, getProject(ctx, workspaceId, projectId));
}

export function deleteProject(ctx: Ctx, workspaceId: string, projectId: string) {
  const p = getProject(ctx, workspaceId, projectId);
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM projects WHERE id = ?', p.id);
    audit(ctx.db, { workspaceId, action: 'project.deleted', entityType: 'project', entityId: p.id });
  });
  return { deleted: true };
}

export function presentProject(ctx: Ctx, p: ProjectRow) {
  const counts = ctx.db.all<{ review_state: ReviewState; n: number }>("SELECT review_state, COUNT(*) AS n FROM questions WHERE project_id = ? AND status = 'active' GROUP BY review_state", p.id);
  const byState = Object.fromEntries(counts.map((c) => [c.review_state, c.n])) as Partial<Record<ReviewState, number>>;
  const total = counts.reduce((n, c) => n + c.n, 0);
  const qdoc = p.questionnaire_document_id
    ? ctx.db.get<DocumentRow & { parse_status: string | null; format: string | null; revno: number | null; original_name: string | null; rev_id: string | null }>(
      `SELECT d.*, r.parse_status, r.format, r.revno, r.original_name, r.id AS rev_id FROM documents d
       LEFT JOIN document_revisions r ON r.document_id = d.id WHERE d.id = ? ORDER BY r.revno DESC LIMIT 1`, p.questionnaire_document_id)
    : undefined;
  return {
    id: p.id, name: p.name, client: p.client, productScope: p.product_scope, tierScope: p.tier_scope, regionScope: p.region_scope, dueDate: p.due_date,
    questionnaire: qdoc ? { documentId: qdoc.id, name: qdoc.name, format: qdoc.format, revno: qdoc.revno, revisionId: qdoc.rev_id, originalName: qdoc.original_name, parseStatus: qdoc.parse_status } : null,
    extraction: pj<Record<string, unknown>>(p.extraction, {}),
    counts: { total, ...byState },
    createdAt: p.created_at, updatedAt: p.updated_at,
  };
}

export function listProjects(ctx: Ctx, workspaceId: string) {
  requireWorkspace(ctx, workspaceId);
  return ctx.db.all<ProjectRow>('SELECT * FROM projects WHERE workspace_id = ? ORDER BY updated_at DESC', workspaceId).map((p) => presentProject(ctx, p));
}

export function attachQuestionnaire(ctx: Ctx, workspaceId: string, projectId: string, fileName: string, bytes: Uint8Array) {
  const p = getProject(ctx, workspaceId, projectId);
  const res = importDocument(ctx, { workspaceId, role: 'questionnaire', fileName, bytes, ...(p.questionnaire_document_id ? { replaceDocumentId: p.questionnaire_document_id } : {}) });
  ctx.db.run('UPDATE projects SET questionnaire_document_id = ?, updated_at = ? WHERE id = ?', res.document.id, nowIso(), p.id);
  if (res.deduplicated && !p.questionnaire_document_id) {
    // Same questionnaire bytes already imported (e.g. into another project): re-run extraction for this project from the stored copy.
    ctx.jobs.enqueue('extract', { projectId: p.id, revisionId: res.revision.id }, workspaceId);
  }
  return res;
}

function insertDrafts(ctx: Ctx, p: ProjectRow, drafts: QuestionDraft[]) {
  const now = nowIso();
  drafts.forEach((d, i) => {
    ctx.db.run(
      `INSERT INTO questions (id, project_id, workspace_id, ord, ref, section, text, original_text, type, options, required, explanation_required, conditional_on, answer_loc, source_loc, notes, origin, extraction, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'extracted', ?, ?, ?)`,
      newId('q'), p.id, p.workspace_id, (i + 1) * 10, d.ref, d.section, d.text, d.text, d.type, j(d.options), d.required === null ? null : d.required ? 1 : 0,
      d.explanationRequired ? 1 : 0, d.conditionalOn, d.answerLoc ? j(d.answerLoc) : null, j(d.sourceLoc), d.notes, j(d.extraction), now, now,
    );
  });
}

/** Called inside the ingest transaction when a questionnaire revision is parsed. */
export function applyExtraction(ctx: Ctx, p: ProjectRow, revisionId: string, parsed: Parameters<typeof extractQuestions>[0]) {
  const report = extractQuestions(parsed);
  const answered = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM questions WHERE project_id = ? AND current_answer_id IS NOT NULL", p.id)?.n ?? 0;
  const summary = {
    revisionId, method: report.method, questions: report.questions.length, warnings: report.warnings, skipped: report.skipped.slice(0, 200), sections: report.sections,
    explicit: report.questions.filter((q) => q.extraction.confidence === 'explicit').length,
    inferred: report.questions.filter((q) => q.extraction.confidence === 'inferred').length,
    applied: answered === 0, at: nowIso(),
  };
  if (answered === 0) {
    ctx.db.run("DELETE FROM questions WHERE project_id = ?", p.id);
    insertDrafts(ctx, p, report.questions);
  } else {
    summary.warnings = [...summary.warnings, 'The questionnaire was replaced, but questions were NOT re-extracted because answers already exist. Edit questions manually to match the new version.'];
  }
  ctx.db.run('UPDATE projects SET extraction = ?, updated_at = ? WHERE id = ?', j(summary), nowIso(), p.id);
  audit(ctx.db, { workspaceId: p.workspace_id, actor: 'system', action: 'questions.extracted', entityType: 'project', entityId: p.id, detail: { count: report.questions.length, applied: answered === 0 } });
}

onDocumentParsed((ctx, doc, rev, parsed) => {
  if (doc.role !== 'questionnaire') return;
  for (const p of ctx.db.all<ProjectRow>('SELECT * FROM projects WHERE questionnaire_document_id = ?', doc.id)) applyExtraction(ctx, p, rev.id, parsed);
});

export function presentQuestion(q: QuestionRow) {
  return {
    id: q.id, projectId: q.project_id, ord: q.ord, ref: q.ref, section: q.section, text: q.text, originalText: q.original_text, type: q.type,
    options: pj<string[]>(q.options, []), required: q.required === null ? null : !!q.required,
    explanationRequired: !!q.explanation_required, conditionalOn: q.conditional_on, scope: pj<{ product?: string | null; tier?: string | null; region?: string | null }>(q.scope, {}),
    answerLoc: pj<SourceLoc | null>(q.answer_loc, null), sourceLoc: pj<SourceLoc | null>(q.source_loc, null),
    notes: q.notes, origin: q.origin, extraction: pj<QuestionDraft['extraction'] | Record<string, never>>(q.extraction, {}), status: q.status,
    currentAnswerId: q.current_answer_id, reviewState: q.review_state, staleReason: q.stale_reason, updatedAt: q.updated_at,
  };
}

export function listQuestions(ctx: Ctx, workspaceId: string, projectId: string, opts: { includeRemoved?: boolean } = {}) {
  getProject(ctx, workspaceId, projectId);
  const rows = ctx.db.all<QuestionRow & { a_support: string | null; a_ver: string | null; a_yes_no: string | null; a_text: string | null }>(
    `SELECT q.*, a.support_state AS a_support, a.verification AS a_ver, a.yes_no AS a_yes_no, a.text AS a_text FROM questions q LEFT JOIN answer_revisions a ON a.id = q.current_answer_id
     WHERE q.project_id = ? ${opts.includeRemoved ? '' : "AND q.status = 'active'"} ORDER BY q.ord, q.created_at`, projectId);
  // A compact summary of the current answer, so the review queue can sort by real verification state.
  return rows.map((r) => {
    const ver = r.a_ver ? pj<{ claims?: { label: string; reasonCode: string; sentence: string }[]; warnings?: { severity: string }[] }>(r.a_ver, {}) : null;
    const claims = ver?.claims ?? [];
    const answer = r.a_support ? {
      supportState: r.a_support,
      blockers: (ver?.warnings ?? []).filter((w) => w.severity === 'blocker').length,
      confirmationOnly: isPlaceholder({ claims: claims as never }),
      barrier: approvalBarrier({ questionType: r.type, yesNo: r.a_yes_no, text: r.a_text ?? '', claims: claims as never }),
      scopeQuestion: claims.some((c) => ['scope_unverified', 'answers_other_scope', 'scope_mismatch'].includes(c.reasonCode)),
    } : null;
    return { ...presentQuestion(r), answer };
  });
}

function recordEdit(ctx: Ctx, projectId: string, questionId: string | null, op: string, before: unknown, after: unknown) {
  ctx.db.run('INSERT INTO question_edits (project_id, question_id, op, before, after, at) VALUES (?, ?, ?, ?, ?, ?)', projectId, questionId, op, j(before), j(after), nowIso());
}

export interface QuestionPatch { text?: string; ref?: string | null; section?: string | null; type?: QuestionType; options?: string[]; required?: boolean | null; notes?: string; explanationRequired?: boolean; conditionalOn?: string | null; scope?: { product?: string | null; tier?: string | null; region?: string | null } }

export function updateQuestion(ctx: Ctx, workspaceId: string, questionId: string, patch: QuestionPatch) {
  const q = getQuestion(ctx, workspaceId, questionId);
  if (patch.type && !QUESTION_TYPES.includes(patch.type)) throw badRequest('Unknown question type.');
  if (patch.text !== undefined && !patch.text.trim()) throw badRequest('Question text cannot be empty.');
  ctx.db.tx(() => {
    const next = {
      text: patch.text?.trim().slice(0, 4000) ?? q.text,
      ref: patch.ref !== undefined ? (patch.ref || null) : q.ref,
      section: patch.section !== undefined ? (patch.section || null) : q.section,
      type: patch.type ?? q.type,
      options: patch.options ? j(patch.options.map((o) => o.trim()).filter(Boolean).slice(0, 30)) : q.options,
      required: patch.required !== undefined ? (patch.required === null ? null : patch.required ? 1 : 0) : q.required,
      notes: patch.notes !== undefined ? patch.notes.slice(0, 4000) : q.notes,
      explanation_required: patch.explanationRequired !== undefined ? (patch.explanationRequired ? 1 : 0) : q.explanation_required,
      conditional_on: patch.conditionalOn !== undefined ? (patch.conditionalOn || null) : q.conditional_on,
      scope: patch.scope !== undefined ? j({ product: patch.scope.product || null, tier: patch.scope.tier || null, region: patch.scope.region || null }) : q.scope,
    };
    ctx.db.run('UPDATE questions SET text = ?, ref = ?, section = ?, type = ?, options = ?, required = ?, notes = ?, explanation_required = ?, conditional_on = ?, scope = ?, updated_at = ? WHERE id = ?',
      next.text, next.ref, next.section, next.type, next.options, next.required, next.notes, next.explanation_required, next.conditional_on, next.scope, nowIso(), q.id);
    recordEdit(ctx, q.project_id, q.id, 'edit', presentQuestion(q), next);
    if (next.text !== q.text || next.type !== q.type || next.scope !== q.scope) for (const h of qHooks) h(ctx, getQuestion(ctx, workspaceId, q.id), 'The question wording or type was edited after this answer was reviewed.');
  });
  return presentQuestion(getQuestion(ctx, workspaceId, questionId));
}

function ordBetween(ctx: Ctx, projectId: string, afterOrd: number | null): number {
  if (afterOrd === null) {
    const first = ctx.db.get<{ ord: number }>('SELECT MIN(ord) AS ord FROM questions WHERE project_id = ?', projectId)?.ord;
    return first === undefined || first === null ? 10 : first - 10;
  }
  const next = ctx.db.get<{ ord: number | null }>('SELECT MIN(ord) AS ord FROM questions WHERE project_id = ? AND ord > ?', projectId, afterOrd)?.ord;
  return next === null || next === undefined ? afterOrd + 10 : (afterOrd + next) / 2;
}

export function addQuestion(ctx: Ctx, workspaceId: string, projectId: string, input: { text: string; afterQuestionId?: string | null; ref?: string | null; section?: string | null; type?: QuestionType; sourceLoc?: SourceLoc | null }) {
  const p = getProject(ctx, workspaceId, projectId);
  const text = input.text.trim();
  if (!text) throw badRequest('Question text is required.');
  const after = input.afterQuestionId ? getQuestion(ctx, workspaceId, input.afterQuestionId) : null;
  const lastOrd = after ? after.ord : ctx.db.get<{ ord: number | null }>('SELECT MAX(ord) AS ord FROM questions WHERE project_id = ?', p.id)?.ord ?? null;
  const ord = ordBetween(ctx, p.id, lastOrd);
  const id = newId('q');
  const now = nowIso();
  const type = input.type ?? inferType(text).type;
  ctx.db.tx(() => {
    ctx.db.run(`INSERT INTO questions (id, project_id, workspace_id, ord, ref, section, text, type, source_loc, origin, extraction, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`, id, p.id, workspaceId, ord, input.ref ?? null, input.section ?? after?.section ?? null, text, type,
      input.sourceLoc ? j(input.sourceLoc) : null, j({ method: 'manual', confidence: 'explicit', reasons: ['Added by a person'] }), now, now);
    recordEdit(ctx, p.id, id, 'add', null, { text });
  });
  return presentQuestion(getQuestion(ctx, workspaceId, id));
}

export function removeQuestion(ctx: Ctx, workspaceId: string, questionId: string, restore = false) {
  const q = getQuestion(ctx, workspaceId, questionId);
  ctx.db.tx(() => {
    ctx.db.run('UPDATE questions SET status = ?, updated_at = ? WHERE id = ?', restore ? 'active' : 'removed', nowIso(), q.id);
    recordEdit(ctx, q.project_id, q.id, restore ? 'restore' : 'remove', { status: q.status }, { status: restore ? 'active' : 'removed' });
  });
  return presentQuestion(getQuestion(ctx, workspaceId, questionId));
}

export function splitQuestion(ctx: Ctx, workspaceId: string, questionId: string, parts: string[]) {
  const q = getQuestion(ctx, workspaceId, questionId);
  const clean = parts.map((s) => s.trim()).filter(Boolean);
  if (clean.length < 2) throw badRequest('Provide at least two parts to split into.');
  if (q.current_answer_id) throw badRequest('This question already has an answer. Remove the answer history first or add a new question instead.');
  const created: string[] = [];
  ctx.db.tx(() => {
    const next = ctx.db.get<{ ord: number | null }>('SELECT MIN(ord) AS ord FROM questions WHERE project_id = ? AND ord > ?', q.project_id, q.ord)?.ord ?? q.ord + 10;
    const step = (next - q.ord) / (clean.length + 1);
    clean.forEach((text, i) => {
      const id = newId('q');
      created.push(id);
      const now = nowIso();
      ctx.db.run(`INSERT INTO questions (id, project_id, workspace_id, ord, ref, section, text, original_text, type, options, required, answer_loc, source_loc, notes, origin, extraction, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'split', ?, ?, ?)`, id, q.project_id, workspaceId, q.ord + step * i, q.ref ? `${q.ref}${String.fromCharCode(97 + i)}` : null, q.section, text, q.original_text ?? q.text,
        q.type, q.options, q.required, q.answer_loc, q.source_loc, q.notes, j({ method: 'split', confidence: 'explicit', reasons: [`Split from ${q.ref ?? 'a question'} by a person`] }), now, now);
    });
    ctx.db.run("UPDATE questions SET status = 'removed', notes = ?, updated_at = ? WHERE id = ?", `${q.notes ? q.notes + '\n' : ''}Split into ${clean.length} questions.`, nowIso(), q.id);
    recordEdit(ctx, q.project_id, q.id, 'split', { text: q.text }, { parts: clean, ids: created });
  });
  return created.map((id) => presentQuestion(getQuestion(ctx, workspaceId, id)));
}

export function mergeQuestions(ctx: Ctx, workspaceId: string, questionIds: string[], text?: string) {
  if (questionIds.length < 2) throw badRequest('Select at least two questions to merge.');
  const qs = questionIds.map((id) => getQuestion(ctx, workspaceId, id)).sort((a, b) => a.ord - b.ord);
  if (new Set(qs.map((q) => q.project_id)).size !== 1) throw badRequest('Questions must belong to the same project.');
  if (qs.some((q) => q.current_answer_id)) throw badRequest('Answered questions cannot be merged.');
  const first = qs[0]!;
  const merged = (text?.trim() || qs.map((q) => q.text).join(' ')).slice(0, 4000);
  ctx.db.tx(() => {
    ctx.db.run("UPDATE questions SET text = ?, origin = 'merged', extraction = ?, updated_at = ? WHERE id = ?", merged,
      j({ method: 'merge', confidence: 'explicit', reasons: [`Merged from ${qs.length} extracted items by a person`] }), nowIso(), first.id);
    for (const q of qs.slice(1)) ctx.db.run("UPDATE questions SET status = 'removed', notes = ?, updated_at = ? WHERE id = ?", `${q.notes ? q.notes + '\n' : ''}Merged into ${first.ref ?? first.id}.`, nowIso(), q.id);
    recordEdit(ctx, first.project_id, first.id, 'merge', qs.map((q) => ({ id: q.id, text: q.text })), { text: merged });
  });
  return presentQuestion(getQuestion(ctx, workspaceId, first.id));
}

export function moveQuestion(ctx: Ctx, workspaceId: string, questionId: string, afterQuestionId: string | null) {
  const q = getQuestion(ctx, workspaceId, questionId);
  const after = afterQuestionId ? getQuestion(ctx, workspaceId, afterQuestionId) : null;
  if (after && after.project_id !== q.project_id) throw badRequest('Questions must belong to the same project.');
  const ord = after
    ? (() => {
      const next = ctx.db.get<{ ord: number | null }>('SELECT MIN(ord) AS ord FROM questions WHERE project_id = ? AND ord > ? AND id != ?', q.project_id, after.ord, q.id)?.ord;
      return next === null || next === undefined ? after.ord + 10 : (after.ord + next) / 2;
    })()
    : (ctx.db.get<{ ord: number | null }>('SELECT MIN(ord) AS ord FROM questions WHERE project_id = ? AND id != ?', q.project_id, q.id)?.ord ?? 10) - 10;
  ctx.db.tx(() => {
    ctx.db.run('UPDATE questions SET ord = ?, updated_at = ? WHERE id = ?', ord, nowIso(), q.id);
    recordEdit(ctx, q.project_id, q.id, 'move', { ord: q.ord }, { ord });
  });
  return presentQuestion(getQuestion(ctx, workspaceId, questionId));
}

export function questionEdits(ctx: Ctx, workspaceId: string, projectId: string) {
  getProject(ctx, workspaceId, projectId);
  return ctx.db.all<{ id: number; question_id: string | null; op: string; before: string; after: string; at: string }>('SELECT * FROM question_edits WHERE project_id = ? ORDER BY id DESC LIMIT 200', projectId)
    .map((e) => ({ id: e.id, questionId: e.question_id, op: e.op, before: pj(e.before, null), after: pj(e.after, null), at: e.at }));
}

/** Extraction job used when a questionnaire's bytes were de-duplicated against an earlier import. */
export async function extractJob(ctx: Ctx, payload: { projectId: string; revisionId: string }) {
  const p = ctx.db.get<ProjectRow>('SELECT * FROM projects WHERE id = ?', payload.projectId);
  const rev = ctx.db.get<{ blob_path: string; format: string; parse_status: string }>('SELECT blob_path, format, parse_status FROM document_revisions WHERE id = ?', payload.revisionId);
  if (!p || !rev) return;
  const { parseIsolated } = await import('../ingest/parse.ts');
  const parsed = await parseIsolated(new Uint8Array(ctx.blobs.read(rev.blob_path)), rev.format as 'xlsx', { timeoutMs: ctx.config.parseTimeoutMs, memoryMb: ctx.config.parseMemoryMb });
  ctx.db.tx(() => applyExtraction(ctx, p, payload.revisionId, parsed));
}
