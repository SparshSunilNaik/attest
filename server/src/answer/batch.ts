/**
 * Durable batch drafting. A batch is a row plus one item per question; a job works through the items in order.
 *
 * Guarantees:
 * - Never touches an approved answer, and never overwrites an answer that changed after the batch was planned
 *   (each item records the answer revision it was planned against; a mismatch skips the item).
 * - Pause, resume, cancel and retry are explicit; a restart resumes from the stored items (no duplicates: an item
 *   interrupted mid-draft whose answer has since changed is skipped, never drafted twice).
 * - OpenRouter batches need Connected mode and an explicit confirmation of the WHOLE batch: the per-question
 *   request hashes shown at confirmation are stored, and a request that would differ at send time is skipped
 *   rather than sent. Spending limits are checked before each request; reaching one pauses the batch.
 * - Systemic failures (no key, Private mode, limits, provider outage) pause the batch instead of failing every item.
 */
import { createHash } from 'node:crypto';
import type { Ctx } from '../context.ts';
import type { JobContext } from '../jobs/runner.ts';
import { j, pj } from '../db/index.ts';
import { AppError, badRequest, conflict, notFound } from '../util/errors.ts';
import { newId, nowIso } from '../util/ids.ts';
import { getProject, getQuestion } from '../services/projects.ts';
import { audit } from '../audit.ts';
import { usageSummary } from '../providers/spend.ts';
import { getAiSettings } from '../providers/settings.ts';
import { draftExtractive, draftWithModel, previewModelDraft } from './draft.ts';

export type BatchMode = 'extractive' | 'model';
export type BatchFilter = 'unanswered' | 'unapproved';
const MAX_ITEMS = 500;
/** Minimum spacing between remote batch requests (OpenRouter free models: 20 requests per minute). */
export const REMOTE_SPACING_MS = Number(process.env.ATTEST_REMOTE_SPACING_MS ?? 3_500);
const pace = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (ms <= 0 || signal.aborted) return resolve();
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});
/** Errors that say "stop and ask a person", not "this one question failed". */
const SYSTEMIC = new Set([
  'private_mode', 'not_configured', 'no_key', 'policy_blocked', 'sensitive_content', 'preview_required', 'budget_exceeded', // Attest's own gates
  'not_free', 'free_check_failed', 'halted', 'network', // free-only enforcement and connectivity: never push on to the next question
  'rate_limited', 'insufficient_credits', 'invalid_key', 'forbidden', 'no_provider', 'timeout', 'unsupported_structured_outputs', // OpenRouter
  'model_unavailable', 'model_missing', 'model_not_configured', // local model
]);

interface BatchRow { id: string; workspace_id: string; project_id: string; mode: BatchMode; provider: string | null; model: string | null; status: string; total: number; estimate: string; job_id: string | null; created_at: string; updated_at: string }
interface ItemRow { id: number; batch_id: string; question_id: string; ord: number; status: string; base_answer_id: string | null; result_answer_id: string | null; attempts: number; error: string | null; updated_at: string }
interface Estimate { filter: BatchFilter; requests: number; chars: number; usd: number | null; unknownCost: number; sensitive: number; hashes: Record<string, string>; blockers: string[]; acknowledgeSensitive?: boolean; pauseReason?: string | null }

function candidates(ctx: Ctx, workspaceId: string, projectId: string, filter: BatchFilter) {
  getProject(ctx, workspaceId, projectId);
  const rows = ctx.db.all<{ id: string; current_answer_id: string | null; review_state: string; ord: number }>(
    "SELECT id, current_answer_id, review_state, ord FROM questions WHERE project_id = ? AND workspace_id = ? AND status = 'active' ORDER BY ord", projectId, workspaceId);
  return rows.filter((q) => q.review_state !== 'approved' && (filter === 'unapproved' || !q.current_answer_id)).slice(0, MAX_ITEMS);
}

const hashOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** Plan a batch without side effects: what would be drafted, how, and (for OpenRouter) what it could cost. */
export async function planBatch(ctx: Ctx, workspaceId: string, projectId: string, mode: BatchMode, filter: BatchFilter) {
  const qs = candidates(ctx, workspaceId, projectId, filter);
  const s = getAiSettings(ctx.db);
  const est: Estimate = { filter, requests: 0, chars: 0, usd: 0, unknownCost: 0, sensitive: 0, hashes: {}, blockers: [] };
  let provider: string | null = null;
  if (mode === 'model') {
    provider = s.provider;
    if (s.provider === 'none') est.blockers.push('No AI provider is selected. Draft from evidence instead, or choose a provider in Settings.');
    if (s.provider === 'openrouter') {
      if (s.mode !== 'connected') est.blockers.push('Private mode is on: nothing can be sent to OpenRouter. Turn on Connected mode in Settings first.');
      else {
        for (const q of qs) {
          const p = await previewModelDraft(ctx, workspaceId, q.id);
          est.hashes[q.id] = p.hash;
          est.requests++;
          est.chars += p.chars;
          if (p.estimate.usd === null) est.unknownCost++; else est.usd = (est.usd ?? 0) + p.estimate.usd;
          if (p.sensitive) est.sensitive++;
          for (const b of p.blockers) if (!est.blockers.includes(b) && !/daily request limit|session budget/.test(b)) est.blockers.push(b);
        }
        const spentToday = usageSummary(ctx.db, ctx.ai.startedAt).todayRequests;
        if (spentToday + est.requests > s.openrouter.dailyRequestLimit) est.blockers.push(`This batch needs ${est.requests} requests, but only ${Math.max(0, s.openrouter.dailyRequestLimit - spentToday)} remain under today's limit of ${s.openrouter.dailyRequestLimit}. Narrow the batch or raise the limit.`);
        if (est.usd !== null && est.usd > s.openrouter.sessionBudgetUsd) est.blockers.push(`The estimated cost (≈$${est.usd.toFixed(4)}) is above the session budget of $${s.openrouter.sessionBudgetUsd}.`);
      }
    }
  }
  return {
    mode, filter, provider, model: mode === 'model' && provider === 'openrouter' ? s.openrouter.model : null, questions: qs.length,
    estimate: { requests: est.requests, chars: est.chars, usd: est.usd !== null ? Math.round(est.usd * 1e6) / 1e6 : null, unknownCost: est.unknownCost, sensitive: est.sensitive },
    blockers: est.blockers, confirmHash: hashOf({ mode, filter, ids: qs.map((q) => [q.id, q.current_answer_id]), hashes: est.hashes }),
    _internal: est,
  };
}

export async function createBatch(ctx: Ctx, workspaceId: string, projectId: string, input: { mode: BatchMode; filter: BatchFilter; confirmHash: string; acknowledgeSensitive?: boolean }) {
  const active = ctx.db.get<{ id: string }>("SELECT id FROM batches WHERE project_id = ? AND status IN ('queued','running','paused')", projectId);
  if (active) throw conflict('This questionnaire already has an unfinished batch. Resume or cancel it first.', { batchId: active.id });
  const plan = await planBatch(ctx, workspaceId, projectId, input.mode, input.filter);
  if (plan.confirmHash !== input.confirmHash) throw new AppError(409, 'plan_changed', 'The questionnaire or its evidence changed since you reviewed the batch. Review it again.');
  if (plan.blockers.length) throw new AppError(409, 'policy_blocked', plan.blockers.join(' '));
  if (!plan.questions) throw badRequest('There is nothing to draft for this selection.');
  if (plan.estimate.sensitive && !input.acknowledgeSensitive) throw new AppError(409, 'sensitive_content', `${plan.estimate.sensitive} request(s) may contain sensitive material. Confirm before sending.`);
  const id = newId('bat');
  const now = nowIso();
  const qs = candidates(ctx, workspaceId, projectId, input.filter);
  const est: Estimate = { ...plan._internal, acknowledgeSensitive: !!input.acknowledgeSensitive, pauseReason: null };
  ctx.db.tx(() => {
    ctx.db.run('INSERT INTO batches (id, workspace_id, project_id, mode, provider, model, status, total, estimate, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, workspaceId, projectId, input.mode, plan.provider, plan.model, 'queued', qs.length, j(est), now, now);
    qs.forEach((q, i) => ctx.db.run('INSERT INTO batch_items (batch_id, question_id, ord, status, base_answer_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, q.id, i, 'pending', q.current_answer_id, now));
    audit(ctx.db, { workspaceId, action: 'batch.created', entityType: 'project', entityId: projectId, detail: { batch: id, mode: input.mode, provider: plan.provider, model: plan.model, items: qs.length, estimateUsd: plan.estimate.usd } });
  });
  enqueue(ctx, id);
  return batchView(ctx, workspaceId, id);
}

function enqueue(ctx: Ctx, batchId: string) {
  const b = getBatch(ctx, batchId);
  const job = ctx.jobs.enqueue(b.mode === 'model' ? 'batch_model' : 'batch_extractive', { batchId }, b.workspace_id);
  ctx.db.run("UPDATE batches SET job_id = ?, status = 'queued', updated_at = ? WHERE id = ?", job, nowIso(), batchId);
}

function getBatch(ctx: Ctx, batchId: string, workspaceId?: string): BatchRow {
  const b = ctx.db.get<BatchRow>('SELECT * FROM batches WHERE id = ?', batchId);
  if (!b || (workspaceId && b.workspace_id !== workspaceId)) throw notFound('Batch');
  return b;
}

function setPause(ctx: Ctx, b: BatchRow, reason: string | null, status = 'paused') {
  const est = pj<Estimate>(b.estimate, {} as Estimate);
  est.pauseReason = reason;
  ctx.db.run('UPDATE batches SET status = ?, estimate = ?, updated_at = ? WHERE id = ?', status, j(est), nowIso(), b.id);
}

export function pauseBatch(ctx: Ctx, workspaceId: string, batchId: string) {
  const b = getBatch(ctx, batchId, workspaceId);
  if (!['queued', 'running'].includes(b.status)) throw conflict('Only a queued or running batch can be paused.');
  setPause(ctx, b, 'Paused by you.');
  audit(ctx.db, { workspaceId, action: 'batch.paused', entityType: 'project', entityId: b.project_id, detail: { batch: b.id } });
  return batchView(ctx, workspaceId, batchId);
}

export function resumeBatch(ctx: Ctx, workspaceId: string, batchId: string) {
  const b = getBatch(ctx, batchId, workspaceId);
  if (b.status !== 'paused' && b.status !== 'failed') throw conflict('Only a paused batch can be resumed.');
  if (b.job_id) { const job = ctx.jobs.get(b.job_id); if (job && (job.status === 'running' || job.status === 'queued')) throw conflict('The batch is still stopping. Try again in a moment.'); }
  setPause(ctx, b, null, 'queued');
  enqueue(ctx, batchId);
  audit(ctx.db, { workspaceId, action: 'batch.resumed', entityType: 'project', entityId: b.project_id, detail: { batch: b.id } });
  return batchView(ctx, workspaceId, batchId);
}

export function cancelBatch(ctx: Ctx, workspaceId: string, batchId: string) {
  const b = getBatch(ctx, batchId, workspaceId);
  if (['completed', 'cancelled'].includes(b.status)) throw conflict('This batch has already finished.');
  ctx.db.tx(() => {
    ctx.db.run("UPDATE batches SET status = 'cancelled', updated_at = ? WHERE id = ?", nowIso(), b.id);
    ctx.db.run("UPDATE batch_items SET status = 'cancelled', updated_at = ? WHERE batch_id = ? AND status = 'pending'", nowIso(), b.id);
  });
  if (b.job_id) ctx.jobs.cancel(b.job_id);
  audit(ctx.db, { workspaceId, action: 'batch.cancelled', entityType: 'project', entityId: b.project_id, detail: { batch: b.id } });
  return batchView(ctx, workspaceId, batchId);
}

/** Put failed items back in the queue (their answers are re-checked for staleness when they run). */
export function retryBatch(ctx: Ctx, workspaceId: string, batchId: string) {
  const b = getBatch(ctx, batchId, workspaceId);
  if (!['completed', 'paused', 'failed'].includes(b.status)) throw conflict('Retry failed items once the batch is paused or finished.');
  const n = ctx.db.run("UPDATE batch_items SET status = 'pending', attempts = 0, error = NULL, updated_at = ? WHERE batch_id = ? AND status = 'failed'", nowIso(), b.id).changes;
  if (!n) throw badRequest('There are no failed items to retry.');
  ctx.db.run("UPDATE batches SET status = 'paused', updated_at = ? WHERE id = ?", nowIso(), b.id);
  return resumeBatch(ctx, workspaceId, batchId);
}

export function batchView(ctx: Ctx, workspaceId: string, batchId: string) {
  const b = getBatch(ctx, batchId, workspaceId);
  const est = pj<Estimate>(b.estimate, {} as Estimate);
  const counts: Record<string, number> = {};
  for (const r of ctx.db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM batch_items WHERE batch_id = ? GROUP BY status', b.id)) counts[r.status] = r.n;
  const items = ctx.db.all<ItemRow & { ref: string | null; text: string }>('SELECT i.*, q.ref, q.text FROM batch_items i JOIN questions q ON q.id = i.question_id WHERE i.batch_id = ? ORDER BY i.ord', b.id);
  const job = b.job_id ? ctx.jobs.get(b.job_id) : undefined;
  return {
    id: b.id, projectId: b.project_id, mode: b.mode, provider: b.provider, model: b.model, status: b.status, total: b.total, counts,
    estimate: { requests: est.requests ?? 0, usd: est.usd ?? null, unknownCost: est.unknownCost ?? 0, sensitive: est.sensitive ?? 0 },
    pauseReason: est.pauseReason ?? null, message: job?.message ?? '', createdAt: b.created_at, updatedAt: b.updated_at,
    items: items.map((i) => ({ questionId: i.question_id, ref: i.ref, question: i.text.slice(0, 160), status: i.status, attempts: i.attempts, error: i.error, resultAnswerId: i.result_answer_id })),
  };
}

export function listBatches(ctx: Ctx, workspaceId: string, projectId: string) {
  return ctx.db.all<{ id: string }>('SELECT id FROM batches WHERE workspace_id = ? AND project_id = ? ORDER BY created_at DESC LIMIT 10', workspaceId, projectId).map((b) => {
    const v = batchView(ctx, workspaceId, b.id);
    return { ...v, items: undefined };
  });
}

/** The job: one question at a time, re-reading the batch row between items so pause and cancel take effect. */
export async function batchJob(ctx: Ctx, job: JobContext) {
  const batchId = String(job.payload.batchId);
  let b = getBatch(ctx, batchId);
  if (b.status === 'cancelled' || b.status === 'completed' || b.status === 'paused') return;
  ctx.db.run("UPDATE batches SET status = 'running', updated_at = ? WHERE id = ?", nowIso(), b.id);
  // Items interrupted mid-draft (crash or restart): retry only if the answer is untouched, otherwise skip.
  for (const it of ctx.db.all<ItemRow>("SELECT * FROM batch_items WHERE batch_id = ? AND status = 'running'", b.id)) {
    const q = getQuestion(ctx, b.workspace_id, it.question_id);
    if (q.current_answer_id === it.base_answer_id) ctx.db.run("UPDATE batch_items SET status = 'pending', updated_at = ? WHERE id = ?", nowIso(), it.id);
    else ctx.db.run("UPDATE batch_items SET status = 'skipped', error = ?, updated_at = ? WHERE id = ?", 'Interrupted; the answer had changed, so it was not drafted again.', nowIso(), it.id);
  }
  const est = pj<Estimate>(b.estimate, {} as Estimate);
  for (;;) {
    if (job.signal.aborted) return;
    b = getBatch(ctx, batchId);
    if (b.status !== 'running') return; // paused or cancelled by a person
    const it = ctx.db.get<ItemRow>("SELECT * FROM batch_items WHERE batch_id = ? AND status = 'pending' ORDER BY ord LIMIT 1", b.id);
    if (!it) break;
    const done = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM batch_items WHERE batch_id = ? AND status NOT IN ('pending','running')", b.id)!.n;
    job.progress(done / Math.max(1, b.total), `Drafting ${done + 1} of ${b.total}`);
    const q = getQuestion(ctx, b.workspace_id, it.question_id);
    const skip = (why: string) => ctx.db.run("UPDATE batch_items SET status = 'skipped', error = ?, updated_at = ? WHERE id = ?", why, nowIso(), it.id);
    if (q.status !== 'active') { skip('The question was removed from the questionnaire.'); continue; }
    if (q.review_state === 'approved') { skip('Approved answers are never redrafted.'); continue; }
    if (q.current_answer_id !== it.base_answer_id) { skip('The answer changed after the batch was planned, so it was left as it is.'); continue; }
    ctx.db.run("UPDATE batch_items SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?", nowIso(), it.id);
    try {
      let view;
      if (b.mode === 'extractive') view = await draftExtractive(ctx, b.workspace_id, q.id);
      else {
        const s = getAiSettings(ctx.db);
        if (s.provider !== b.provider || (b.provider === 'openrouter' && s.openrouter.model !== b.model)) throw new AppError(409, 'not_configured', 'The AI provider or model changed after the batch was confirmed. Review a new batch.');
        if (b.provider === 'openrouter') {
          const approved = est.hashes?.[q.id];
          const now = await previewModelDraft(ctx, b.workspace_id, q.id);
          if (!approved || now.hash !== approved) { skip('The request would differ from the one you confirmed (evidence or settings changed). Draft this question individually.'); continue; }
          view = await draftWithModel(ctx, b.workspace_id, q.id, { signal: job.signal, previewHash: approved, ...(est.acknowledgeSensitive ? { acknowledgeSensitive: true } : {}) });
        } else view = await draftWithModel(ctx, b.workspace_id, q.id, { signal: job.signal });
      }
      ctx.db.run("UPDATE batch_items SET status = 'done', result_answer_id = ?, error = NULL, updated_at = ? WHERE id = ?", (view as { current?: { id: string } | null }).current?.id ?? null, nowIso(), it.id);
      // Free models allow about 20 requests a minute: pace remote requests instead of flooding and retrying.
      if (b.mode === 'model' && b.provider === 'openrouter') await pace(REMOTE_SPACING_MS, job.signal);
    } catch (e) {
      if (job.signal.aborted) { ctx.db.run("UPDATE batch_items SET status = 'pending', updated_at = ? WHERE id = ? AND status = 'running'", nowIso(), it.id); return; }
      const code = (e as AppError).code ?? 'error';
      const msg = (e as Error).message.slice(0, 400);
      if (SYSTEMIC.has(code)) {
        ctx.db.run("UPDATE batch_items SET status = 'pending', attempts = attempts - 1, updated_at = ? WHERE id = ?", nowIso(), it.id);
        setPause(ctx, getBatch(ctx, batchId), msg);
        audit(ctx.db, { workspaceId: b.workspace_id, action: 'batch.paused', entityType: 'project', entityId: b.project_id, detail: { batch: b.id, reason: code } });
        return;
      }
      ctx.db.run("UPDATE batch_items SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", msg, nowIso(), it.id);
    }
  }
  const failed = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM batch_items WHERE batch_id = ? AND status = 'failed'", batchId)!.n;
  ctx.db.run("UPDATE batches SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'running'", nowIso(), batchId);
  job.progress(1, failed ? `Finished with ${failed} failed item(s)` : 'Finished');
  audit(ctx.db, { workspaceId: b.workspace_id, action: 'batch.completed', entityType: 'project', entityId: b.project_id, detail: { batch: b.id, failed } });
}
