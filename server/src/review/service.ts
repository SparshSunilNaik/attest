import type { Ctx } from '../context.ts';
import { j, pj } from '../db/index.ts';
import { audit } from '../audit.ts';
import type { SourceLoc } from '../ingest/types.ts';
import { ACK_NOT_FULLY_SUPPORTED, ACK_POSSIBLE_NOTE, approvalBarrier, BARRIER_TEXT, isPlaceholder, possibleNotes, verifyAnswer, type EvidenceItem, type Verification } from '../answer/verify.ts';
import { questionFrame } from '../answer/scope.ts';
import type { SupportState } from '../answer/assess.ts';
import { getQuestion, getProject, onQuestionChanged, presentQuestion, type QuestionRow, type ReviewState } from '../services/projects.ts';
import { onEvidenceChanged, passageText, requireWorkspace } from '../services/documents.ts';
import { buildFtsQuery } from '../retrieval/query.ts';
import { AppError, badRequest, conflict, notFound } from '../util/errors.ts';
import { newId, normaliseText, nowIso, sha256 } from '../util/ids.ts';

export type YesNo = 'yes' | 'no' | 'partial' | 'needs_confirmation' | null;
export type Origin = 'manual' | 'model' | 'extractive' | 'library';

export interface AnswerRevisionRow {
  id: string; question_id: string; workspace_id: string; revno: number; parent_revision_id: string | null; text: string; text_hash: string;
  yes_no: YesNo; origin: Origin; model: string | null; model_ms: number | null; support_state: SupportState; verification: string;
  needs_confirmation: string; created_by: string; created_at: string;
}

interface EvidenceLinkRow {
  id: number; answer_revision_id: string; ord: number; passage_id: number | null; document_id: string | null; revision_id: string | null;
  document_name: string; loc: string; quote: string; role: 'cited' | 'conflict' | 'context'; source_removed: number;
}

/** Evidence to attach to a new revision: a live passage, or a snapshot carried over from an earlier revision. */
export type EvidenceInput =
  | { passageId: number; role?: 'cited' | 'conflict' | 'context' }
  | { snapshot: { passageId: number | null; documentId: string | null; revisionId: string | null; documentName: string; loc: SourceLoc; quote: string; role: 'cited' | 'conflict' | 'context'; removed: boolean } };

export const hashAnswer = (text: string, yesNo: YesNo) => sha256(`${normaliseText(text)}\u0000${yesNo ?? ''}`);

interface LivePassage { id: number; workspace_id: string; document_id: string; revision_id: string; seg_start: number; seg_end: number; loc: string; indexed: number; name: string; authority: string; scope: string | null; review_date: string | null }

function livePassage(ctx: Ctx, workspaceId: string, passageId: number): LivePassage | undefined {
  return ctx.db.get<LivePassage>(
    `SELECT p.id, p.workspace_id, p.document_id, p.revision_id, p.seg_start, p.seg_end, p.loc, p.indexed, d.name, d.authority, d.scope, d.review_date
     FROM passages p JOIN documents d ON d.id = p.document_id WHERE p.id = ? AND p.workspace_id = ?`, passageId, workspaceId);
}

/** Resolve evidence inputs to stored snapshots. Unknown or cross-workspace passage ids are rejected. */
function resolveEvidence(ctx: Ctx, workspaceId: string, inputs: EvidenceInput[]) {
  const out: { passageId: number | null; documentId: string | null; revisionId: string | null; documentName: string; loc: SourceLoc; quote: string; role: 'cited' | 'conflict' | 'context'; removed: boolean }[] = [];
  const seen = new Set<string>();
  for (const e of inputs) {
    if ('passageId' in e) {
      const p = livePassage(ctx, workspaceId, e.passageId);
      if (!p) throw badRequest(`Evidence passage ${e.passageId} does not exist in this workspace.`);
      const key = `p${p.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ passageId: p.id, documentId: p.document_id, revisionId: p.revision_id, documentName: p.name, loc: pj<SourceLoc>(p.loc, {}), quote: passageText(ctx, p).slice(0, 2400), role: e.role ?? 'cited', removed: !p.indexed });
    } else {
      const s = e.snapshot;
      const key = s.passageId ? `p${s.passageId}` : `s${s.quote.slice(0, 80)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...s, quote: s.quote.slice(0, 2400) });
    }
  }
  return out.slice(0, 20);
}

function evidenceItems(ctx: Ctx, workspaceId: string, rows: { ord: number; passageId: number | null; documentId: string | null; documentName: string; quote: string; role: EvidenceItem['role']; removed: boolean }[]): EvidenceItem[] {
  const today = ctx.today();
  return rows.map((r) => {
    const p = r.passageId ? livePassage(ctx, workspaceId, r.passageId) : undefined;
    const doc = r.documentId ? ctx.db.get<{ authority: string; review_date: string | null; scope: string | null }>('SELECT authority, review_date, scope FROM documents WHERE id = ?', r.documentId) : undefined;
    return {
      ord: r.ord, passageId: r.passageId, documentName: r.documentName,
      authority: doc?.authority ?? 'superseded', expired: !!(doc?.review_date && doc.review_date < today), scope: doc?.scope ?? null,
      removed: r.removed || !doc || (p ? !p.indexed : true), text: r.quote, role: r.role,
    };
  });
}

/**
 * Whether the evidence a revision cites is still current and approved. The support state is computed when the
 * revision is saved; if a cited source is later removed, superseded, unreviewed or past its review date, the stored
 * "supported" no longer holds and approval needs the explicit not-fully-supported acknowledgement.
 */
export function citedEvidenceCurrent(ctx: Ctx, workspaceId: string, revisionId: string): boolean {
  const links = ctx.db.all<EvidenceLinkRow>('SELECT * FROM evidence_links WHERE answer_revision_id = ? ORDER BY ord', revisionId);
  const items = evidenceItems(ctx, workspaceId, links.map((l) => ({ ord: l.ord, passageId: l.passage_id, documentId: l.document_id, documentName: l.document_name, quote: l.quote, role: l.role, removed: !!l.source_removed })));
  return items.filter((i) => i.role === 'cited').every((i) => !i.removed && !i.expired && (i.authority === 'approved_policy' || i.authority === 'approved_spec'));
}

export interface SaveRevisionInput {
  text: string;
  yesNo?: YesNo;
  origin: Origin;
  model?: string | null;
  modelMs?: number | null;
  evidence: EvidenceInput[];
  needsConfirmation?: string[];
  parentRevisionId?: string | null;
  conflicts?: { summary: string; severity: string }[];
  author?: string;
  /** The model's own structured output before verification (kept so raw and verified results can be compared). */
  modelOutput?: unknown;
}

export function saveRevision(ctx: Ctx, workspaceId: string, questionId: string, input: SaveRevisionInput) {
  const q = getQuestion(ctx, workspaceId, questionId);
  const text = normaliseText(input.text ?? '');
  if (!text) throw badRequest('Answer text cannot be empty.');
  if (text.length > 20_000) throw badRequest('Answer text is too long (20,000 characters maximum).');
  const yesNo = (input.yesNo ?? null) as YesNo;
  if (yesNo && !['yes', 'no', 'partial', 'needs_confirmation'].includes(yesNo)) throw badRequest('Invalid yes/no value.');
  if (input.parentRevisionId && input.parentRevisionId !== q.current_answer_id) {
    throw conflict('This answer changed since you opened it (someone saved a newer revision). Reload to see the latest revision.');
  }
  const ev = resolveEvidence(ctx, workspaceId, input.evidence);
  const prevConflicts = q.current_answer_id ? pj<{ conflicts?: { summary: string; severity: string }[] }>(ctx.db.get<{ verification: string }>('SELECT verification FROM answer_revisions WHERE id = ?', q.current_answer_id)?.verification, {}).conflicts : undefined;
  const conflicts = input.conflicts ?? prevConflicts ?? [];
  const items = evidenceItems(ctx, workspaceId, ev.map((e, i) => ({ ord: i + 1, passageId: e.passageId, documentId: e.documentId, documentName: e.documentName, quote: e.quote, role: e.role, removed: e.removed })));
  const { frame, lex } = questionFrame(ctx, workspaceId, q, getProject(ctx, workspaceId, q.project_id));
  const verification: Verification & { conflicts?: unknown; modelOutput?: unknown } = { ...verifyAnswer({ text, yesNo, questionText: q.text, questionType: q.type, evidence: items, conflicts, lex, questionScope: frame.scope }), conflicts, ...(input.modelOutput !== undefined ? { modelOutput: input.modelOutput } : {}) };
  const ws = requireWorkspace(ctx, workspaceId);
  const id = newId('ans');
  const now = nowIso();
  ctx.db.tx(() => {
    const revno = (ctx.db.get<{ n: number | null }>('SELECT MAX(revno) AS n FROM answer_revisions WHERE question_id = ?', q.id)?.n ?? 0) + 1;
    ctx.db.run(
      `INSERT INTO answer_revisions (id, question_id, workspace_id, revno, parent_revision_id, text, text_hash, yes_no, origin, model, model_ms, support_state, verification, needs_confirmation, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, q.id, workspaceId, revno, q.current_answer_id, text, hashAnswer(text, yesNo), yesNo, input.origin, input.model ?? null, input.modelMs ?? null,
      verification.supportState, j(verification), j((input.needsConfirmation ?? []).slice(0, 20)), input.author ?? (input.origin === 'manual' ? ws.reviewer_name || 'local user' : 'Attest'), now,
    );
    ev.forEach((e, i) => {
      ctx.db.run(
        'INSERT INTO evidence_links (answer_revision_id, ord, passage_id, document_id, revision_id, document_name, loc, quote, role, source_removed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, i + 1, e.passageId, e.documentId, e.revisionId, e.documentName, j(e.loc), e.quote, e.role, e.removed ? 1 : 0,
      );
    });
    // A new revision is never approved: approval belongs to an exact earlier revision.
    // Insufficient or conflicting evidence is visible immediately as "needs evidence", not hidden among drafts.
    const state = verification.supportState === 'insufficient' || verification.supportState === 'conflicting' ? 'needs_evidence' : 'draft';
    ctx.db.run('UPDATE questions SET current_answer_id = ?, review_state = ?, stale_reason = NULL, updated_at = ? WHERE id = ?', id, state, now, q.id);
    audit(ctx.db, { workspaceId, actor: input.origin === 'manual' ? ws.reviewer_name || 'local user' : 'Attest', action: 'answer.revision_saved', entityType: 'question', entityId: q.id, detail: { revision: revno, origin: input.origin, model: input.model ?? null, supportState: verification.supportState, evidence: ev.length } });
  });
  return answerView(ctx, workspaceId, q.id);
}

/** Copy the current revision's evidence so a manual rewrite keeps provenance. */
export function carriedEvidence(ctx: Ctx, revisionId: string | null): EvidenceInput[] {
  if (!revisionId) return [];
  return ctx.db.all<EvidenceLinkRow>('SELECT * FROM evidence_links WHERE answer_revision_id = ? ORDER BY ord', revisionId).map((e) => ({
    snapshot: { passageId: e.passage_id, documentId: e.document_id, revisionId: e.revision_id, documentName: e.document_name, loc: pj<SourceLoc>(e.loc, {}), quote: e.quote, role: e.role, removed: !!e.source_removed },
  }));
}

function currentApproval(ctx: Ctx, revisionId: string | null) {
  if (!revisionId) return null;
  return ctx.db.get<{ id: string; decision: string; reviewer: string; note: string; acknowledged: string; text_hash: string; at: string; revoked_at: string | null; revoked_reason: string | null }>(
    'SELECT * FROM approvals WHERE answer_revision_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', revisionId) ?? null;
}

export function presentRevision(ctx: Ctx, workspaceId: string, r: AnswerRevisionRow) {
  const links = ctx.db.all<EvidenceLinkRow>('SELECT * FROM evidence_links WHERE answer_revision_id = ? ORDER BY ord', r.id);
  const items = evidenceItems(ctx, workspaceId, links.map((l) => ({ ord: l.ord, passageId: l.passage_id, documentId: l.document_id, documentName: l.document_name, quote: l.quote, role: l.role, removed: !!l.source_removed })));
  const decisions = ctx.db.all<{ id: string; decision: string; reviewer: string; note: string; acknowledged: string; text_hash: string; at: string; revoked_at: string | null; revoked_reason: string | null }>(
    'SELECT * FROM approvals WHERE answer_revision_id = ? ORDER BY at, rowid', r.id);
  return {
    id: r.id, revno: r.revno, parentRevisionId: r.parent_revision_id, text: r.text, textHash: r.text_hash, yesNo: r.yes_no, origin: r.origin,
    model: r.model, modelMs: r.model_ms, supportState: r.support_state, verification: pj<Verification & { conflicts?: { summary: string; severity: string }[] }>(r.verification, { supportState: r.support_state, claims: [], warnings: [], summary: '', method: '' }),
    needsConfirmation: pj<string[]>(r.needs_confirmation, []), createdBy: r.created_by, createdAt: r.created_at,
    // Why this exact revision can never be approved as it stands (null when it can); the decision endpoint enforces it.
    possibleNotes: possibleNotes(r.text),
    evidenceCurrent: citedEvidenceCurrent(ctx, workspaceId, r.id),
    barrier: approvalBarrier({ questionType: ctx.db.get<{ type: string }>('SELECT type FROM questions WHERE id = ?', r.question_id)?.type ?? '', yesNo: r.yes_no, text: r.text, claims: pj<Verification>(r.verification, { supportState: r.support_state, claims: [], warnings: [], summary: '', method: '' }).claims }),
    evidence: links.map((l, i) => ({
      ord: l.ord, passageId: l.passage_id, documentId: l.document_id, revisionId: l.revision_id, documentName: l.document_name, loc: pj<SourceLoc>(l.loc, {}),
      quote: l.quote, role: l.role, removed: items[i]!.removed, authority: items[i]!.authority, expired: items[i]!.expired, scope: items[i]!.scope,
    })),
    claimLinks: ctx.db.all<{ claim_index: number; evidence_ord: number; decision: string; note: string; reviewer: string; at: string }>('SELECT * FROM claim_links WHERE answer_revision_id = ?', r.id)
      .map((l) => ({ claim: l.claim_index, evidenceOrd: l.evidence_ord, decision: l.decision, note: l.note, reviewer: l.reviewer, at: l.at })),
    decisions: decisions.map((d) => ({ id: d.id, decision: d.decision, reviewer: d.reviewer, note: d.note, acknowledged: pj<string[]>(d.acknowledged, []), at: d.at, revokedAt: d.revoked_at, revokedReason: d.revoked_reason, hashMatches: d.text_hash === r.text_hash })),
  };
}

export function answerView(ctx: Ctx, workspaceId: string, questionId: string) {
  const q = getQuestion(ctx, workspaceId, questionId);
  const revs = ctx.db.all<AnswerRevisionRow>('SELECT * FROM answer_revisions WHERE question_id = ? ORDER BY revno DESC', q.id);
  const current = revs.find((r) => r.id === q.current_answer_id) ?? null;
  const approval = currentApproval(ctx, q.current_answer_id);
  const approved = !!(approval && approval.decision === 'approved' && !approval.revoked_at && current && approval.text_hash === current.text_hash);
  return {
    question: presentQuestion(q),
    current: current ? presentRevision(ctx, workspaceId, current) : null,
    approved,
    history: revs.map((r) => ({ id: r.id, revno: r.revno, origin: r.origin, model: r.model, supportState: r.support_state, createdAt: r.created_at, createdBy: r.created_by, textPreview: r.text.slice(0, 160), yesNo: r.yes_no })),
  };
}

export function revisionDetail(ctx: Ctx, workspaceId: string, revisionId: string) {
  const r = ctx.db.get<AnswerRevisionRow>('SELECT * FROM answer_revisions WHERE id = ? AND workspace_id = ?', revisionId, workspaceId);
  if (!r) throw notFound('Answer revision');
  return presentRevision(ctx, workspaceId, r);
}

export function submitForReview(ctx: Ctx, workspaceId: string, questionId: string) {
  const q = getQuestion(ctx, workspaceId, questionId);
  if (!q.current_answer_id) throw badRequest('There is no answer to submit.');
  const r = ctx.db.get<AnswerRevisionRow>('SELECT * FROM answer_revisions WHERE id = ?', q.current_answer_id)!;
  const state: ReviewState = r.support_state === 'insufficient' || r.support_state === 'conflicting' ? 'needs_evidence' : 'needs_review';
  ctx.db.run('UPDATE questions SET review_state = ?, updated_at = ? WHERE id = ?', state, nowIso(), q.id);
  audit(ctx.db, { workspaceId, action: 'answer.submitted', entityType: 'question', entityId: q.id, detail: { revision: r.revno, state } });
  return answerView(ctx, workspaceId, q.id);
}

export interface DecisionInput {
  revisionId: string;
  textHash: string;
  decision: 'approved' | 'revision_requested';
  note?: string;
  acknowledge?: string[];
}

/**
 * Record a human decision on an EXACT revision. The client must send the hash of the text it displayed;
 * blockers must be explicitly acknowledged. Approval never transfers to later revisions.
 */
export function decide(ctx: Ctx, workspaceId: string, questionId: string, input: DecisionInput) {
  const q = getQuestion(ctx, workspaceId, questionId);
  const ws = requireWorkspace(ctx, workspaceId);
  if (!ws.reviewer_name.trim()) throw new AppError(400, 'reviewer_required', 'Set a reviewer name for this workspace before recording decisions.');
  if (!q.current_answer_id || q.current_answer_id !== input.revisionId) throw conflict('Only the current revision can be reviewed. The answer has changed; reload it.');
  const r = ctx.db.get<AnswerRevisionRow>('SELECT * FROM answer_revisions WHERE id = ?', input.revisionId)!;
  if (r.text_hash !== input.textHash) throw conflict('The text you reviewed does not match the saved revision. Reload before deciding.');
  const ver = pj<Verification>(r.verification, { supportState: r.support_state, claims: [], warnings: [], summary: '', method: '' });
  const blockers = [...new Set(ver.warnings.filter((w) => w.severity === 'blocker').map((w) => w.code))];
  const ack = input.acknowledge ?? [];
  const fullySupported = r.support_state === 'supported' && citedEvidenceCurrent(ctx, workspaceId, r.id);
  const required = [...blockers, ...(fullySupported ? [] : [ACK_NOT_FULLY_SUPPORTED]), ...(possibleNotes(r.text).length ? [ACK_POSSIBLE_NOTE] : [])];
  if (input.decision === 'approved') {
    const barrier = approvalBarrier({ questionType: q.type, yesNo: r.yes_no, text: r.text, claims: ver.claims });
    if (barrier) throw new AppError(409, barrier, BARRIER_TEXT[barrier]);
    // Anything short of full support is approved only with an explicit acknowledgement (the review dialog), never in one click.
    const missing = required.filter((b) => !ack.includes(b));
    if (missing.length) throw new AppError(409, 'blockers_unacknowledged', missing.every((m) => m === ACK_NOT_FULLY_SUPPORTED || m === ACK_POSSIBLE_NOTE) ? 'This answer needs an explicit decision in the review dialog (not every statement is backed by current evidence, or the text looks like it contains a note or placeholder).' : 'This revision has unresolved verification blockers. Acknowledge each one explicitly to approve anyway.', { blockers: missing });
    if (input.decision === 'approved' && !q.text.trim()) throw badRequest('Question text is empty.');
  }
  const id = newId('apr');
  ctx.db.tx(() => {
    ctx.db.run('INSERT INTO approvals (id, answer_revision_id, question_id, decision, reviewer, note, acknowledged, text_hash, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, r.id, q.id, input.decision, ws.reviewer_name, (input.note ?? '').slice(0, 2000), j(ack.filter((a) => required.includes(a))), r.text_hash, nowIso());
    ctx.db.run('UPDATE questions SET review_state = ?, stale_reason = NULL, updated_at = ? WHERE id = ?', input.decision === 'approved' ? 'approved' : 'revision_requested', nowIso(), q.id);
    audit(ctx.db, { workspaceId, actor: ws.reviewer_name, action: input.decision === 'approved' ? 'answer.approved' : 'answer.revision_requested', entityType: 'question', entityId: q.id, detail: { revision: r.revno, textHash: r.text_hash, acknowledged: ack } });
  });
  return answerView(ctx, workspaceId, q.id);
}

/** Revoke approvals and flag answers/library entries whose evidence came from a changed document. */
function invalidateForDocument(ctx: Ctx, workspaceId: string, documentId: string, reason: string) {
  const affected = ctx.db.all<QuestionRow>(
    `SELECT DISTINCT q.* FROM questions q JOIN evidence_links e ON e.answer_revision_id = q.current_answer_id
     WHERE q.workspace_id = ? AND e.document_id = ?`, workspaceId, documentId);
  for (const q of affected) markStale(ctx, q, reason);
  const entries = ctx.db.all<{ id: string }>(
    `SELECT DISTINCT l.id FROM library_entries l JOIN library_evidence e ON e.library_entry_id = l.id WHERE l.workspace_id = ? AND e.document_id = ? AND l.status = 'active'`, workspaceId, documentId);
  for (const e of entries) ctx.db.run("UPDATE library_entries SET status = 'needs_review', stale_reason = ?, updated_at = ? WHERE id = ?", reason, nowIso(), e.id);
  if (affected.length || entries.length) audit(ctx.db, { workspaceId, actor: 'system', action: 'evidence.changed', entityType: 'document', entityId: documentId, detail: { answers: affected.length, libraryEntries: entries.length } });
}

function markStale(ctx: Ctx, q: QuestionRow, reason: string) {
  const now = nowIso();
  if (q.current_answer_id) ctx.db.run('UPDATE approvals SET revoked_at = ?, revoked_reason = ? WHERE answer_revision_id = ? AND revoked_at IS NULL AND decision = ?', now, reason, q.current_answer_id, 'approved');
  const next: ReviewState = q.review_state === 'approved' ? 'needs_review' : q.review_state;
  ctx.db.run('UPDATE questions SET review_state = ?, stale_reason = ?, updated_at = ? WHERE id = ?', next, reason, now, q.id);
}

onEvidenceChanged(invalidateForDocument);
onQuestionChanged((ctx, q, reason) => { if (q.current_answer_id && (q.review_state === 'approved' || q.review_state === 'needs_review')) markStale(ctx, q, reason); });

/* ------------------------------------ Answer library ------------------------------------ */

export function saveToLibrary(ctx: Ctx, workspaceId: string, questionId: string, input: { scope?: string | null; variants?: string[] } = {}) {
  const view = answerView(ctx, workspaceId, questionId);
  if (!view.current || !view.approved) throw badRequest('Only an approved revision can be saved to the answer library.');
  const q = getQuestion(ctx, workspaceId, questionId);
  const project = getProject(ctx, workspaceId, q.project_id);
  const approval = view.current.decisions.filter((d) => d.decision === 'approved' && !d.revokedAt).at(-1)!;
  const existing = ctx.db.get<{ id: string }>('SELECT id FROM library_entries WHERE source_answer_revision_id = ?', view.current.id);
  if (existing) return libraryEntry(ctx, workspaceId, existing.id);
  const id = newId('lib');
  const now = nowIso();
  ctx.db.tx(() => {
    ctx.db.run(`INSERT INTO library_entries (id, workspace_id, question_text, variants, answer_text, yes_no, scope, source_answer_revision_id, approved_at, approved_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, workspaceId, q.text, j([...(input.variants ?? [])].slice(0, 20)), view.current!.text, view.current!.yesNo,
      input.scope !== undefined ? input.scope || null : project.product_scope, view.current!.id, approval.at, approval.reviewer, now, now);
    for (const e of view.current!.evidence.filter((x) => x.role === 'cited')) {
      ctx.db.run('INSERT INTO library_evidence (library_entry_id, passage_id, document_id, revision_id, document_name, loc, quote) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, e.passageId, e.documentId, e.revisionId, e.documentName, j(e.loc), e.quote);
    }
    const rowid = ctx.db.get<{ rowid: number }>('SELECT rowid FROM library_entries WHERE id = ?', id)!.rowid;
    ctx.db.run('INSERT INTO library_fts (rowid, question) VALUES (?, ?)', rowid, [q.text, ...(input.variants ?? [])].join('\n'));
    audit(ctx.db, { workspaceId, action: 'library.saved', entityType: 'library_entry', entityId: id, detail: { question: q.id, revision: view.current!.revno } });
  });
  return libraryEntry(ctx, workspaceId, id);
}

interface LibraryRow { id: string; workspace_id: string; question_text: string; variants: string; answer_text: string; yes_no: YesNo; scope: string | null; source_answer_revision_id: string | null; approved_at: string; approved_by: string; status: string; stale_reason: string | null; created_at: string; updated_at: string; rowid: number }

export function libraryEntry(ctx: Ctx, workspaceId: string, id: string) {
  const l = ctx.db.get<LibraryRow>('SELECT rowid, * FROM library_entries WHERE id = ? AND workspace_id = ?', id, workspaceId);
  if (!l) throw notFound('Library entry');
  return presentLibrary(ctx, l);
}

function presentLibrary(ctx: Ctx, l: LibraryRow) {
  const evidence = ctx.db.all<{ passage_id: number | null; document_id: string | null; revision_id: string | null; document_name: string; loc: string; quote: string }>('SELECT * FROM library_evidence WHERE library_entry_id = ?', l.id);
  return {
    id: l.id, questionText: l.question_text, variants: pj<string[]>(l.variants, []), answerText: l.answer_text, yesNo: l.yes_no, scope: l.scope,
    sourceRevisionId: l.source_answer_revision_id, approvedAt: l.approved_at, approvedBy: l.approved_by, status: l.status, staleReason: l.stale_reason,
    evidence: evidence.map((e) => {
      const live = e.passage_id ? ctx.db.get<{ indexed: number }>('SELECT indexed FROM passages WHERE id = ?', e.passage_id) : undefined;
      return { passageId: e.passage_id, documentId: e.document_id, revisionId: e.revision_id, documentName: e.document_name, loc: pj<SourceLoc>(e.loc, {}), quote: e.quote, current: !!live?.indexed };
    }),
    createdAt: l.created_at, updatedAt: l.updated_at,
  };
}

export function listLibrary(ctx: Ctx, workspaceId: string, query?: string) {
  requireWorkspace(ctx, workspaceId);
  if (query?.trim()) return suggestLibrary(ctx, workspaceId, query, 30);
  return ctx.db.all<LibraryRow>("SELECT rowid, * FROM library_entries WHERE workspace_id = ? AND status != 'retired' ORDER BY updated_at DESC", workspaceId).map((l) => presentLibrary(ctx, l));
}

export function suggestLibrary(ctx: Ctx, workspaceId: string, questionText: string, limit = 3) {
  const built = buildFtsQuery(questionText);
  if (!built) return [];
  let rows: LibraryRow[] = [];
  try {
    rows = ctx.db.all<LibraryRow>(
      `SELECT l.rowid, l.* FROM (SELECT rowid, bm25(library_fts) AS s FROM library_fts WHERE library_fts MATCH ?) f JOIN library_entries l ON l.rowid = f.rowid
       WHERE l.workspace_id = ? AND l.status != 'retired' ORDER BY f.s LIMIT ?`, built.fts, workspaceId, limit);
  } catch { rows = []; }
  return rows.map((l) => presentLibrary(ctx, l));
}

export function retireLibraryEntry(ctx: Ctx, workspaceId: string, id: string) {
  const l = libraryEntry(ctx, workspaceId, id);
  const row = ctx.db.get<{ rowid: number }>('SELECT rowid FROM library_entries WHERE id = ?', l.id)!;
  ctx.db.tx(() => {
    ctx.db.run("UPDATE library_entries SET status = 'retired', updated_at = ? WHERE id = ?", nowIso(), l.id);
    ctx.db.run('DELETE FROM library_fts WHERE rowid = ?', row.rowid);
    audit(ctx.db, { workspaceId, action: 'library.retired', entityType: 'library_entry', entityId: l.id });
  });
  return { retired: true };
}

/** Reuse never approves: it creates a new, unapproved revision that is re-verified against current evidence. */
export function useLibraryEntry(ctx: Ctx, workspaceId: string, questionId: string, entryId: string) {
  const l = libraryEntry(ctx, workspaceId, entryId);
  if (l.status === 'retired') throw badRequest('This library entry is retired.');
  const evidence: EvidenceInput[] = l.evidence.map((e) =>
    e.passageId && e.current
      ? { passageId: e.passageId }
      : { snapshot: { passageId: e.passageId, documentId: e.documentId, revisionId: e.revisionId, documentName: e.documentName, loc: e.loc, quote: e.quote, role: 'cited' as const, removed: true } });
  const view = saveRevision(ctx, workspaceId, questionId, { text: l.answerText, yesNo: l.yesNo, origin: 'library', evidence, needsConfirmation: l.status === 'needs_review' ? [`Library answer needs review: ${l.staleReason ?? 'its evidence changed'}`] : [] });
  audit(ctx.db, { workspaceId, action: 'library.reused', entityType: 'library_entry', entityId: l.id, detail: { question: questionId } });
  return view;
}

/** A reviewer confirms or rejects one claim-to-evidence link. Recorded for audit; it never changes the deterministic label. */
export function recordClaimLink(ctx: Ctx, workspaceId: string, revisionId: string, claimIndex: number, input: { evidenceOrd: number; decision: 'confirmed' | 'rejected'; note?: string }) {
  const r = ctx.db.get<AnswerRevisionRow>('SELECT * FROM answer_revisions WHERE id = ? AND workspace_id = ?', revisionId, workspaceId);
  if (!r) throw notFound('Answer revision');
  if (!ctx.db.get('SELECT 1 FROM evidence_links WHERE answer_revision_id = ? AND ord = ?', revisionId, input.evidenceOrd)) throw badRequest('That evidence is not linked to this revision.');
  const ws = requireWorkspace(ctx, workspaceId);
  ctx.db.run(`INSERT INTO claim_links (answer_revision_id, claim_index, evidence_ord, decision, note, reviewer, at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(answer_revision_id, claim_index, evidence_ord) DO UPDATE SET decision = excluded.decision, note = excluded.note, reviewer = excluded.reviewer, at = excluded.at`,
    revisionId, claimIndex, input.evidenceOrd, input.decision, (input.note ?? '').slice(0, 500), ws.reviewer_name || 'local user', nowIso());
  audit(ctx.db, { workspaceId, action: `claim_link.${input.decision}`, entityType: 'answer_revision', entityId: revisionId, detail: { claim: claimIndex, evidence: input.evidenceOrd } });
  return presentRevision(ctx, workspaceId, r);
}
