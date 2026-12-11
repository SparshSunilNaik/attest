/**
 * Optional semantic retrieval. Off by default; lexical search always works without it.
 *
 * One embedding index per workspace (table `embedding_indexes`) records the provider, model and vector
 * dimension it was built with. Vectors from different models or dimensions are never mixed: building with a
 * different embedder is refused until the index is deleted, and a vector of the wrong dimension stops the build.
 *
 * Providers:
 * - Local (Ollama): nothing leaves the computer.
 * - OpenRouter: only in Connected mode, with an exact embedding model ID, an API key, and a SEPARATE consent
 *   (`remote_embeddings`) because it sends every indexed passage, and each search query while in use.
 *   Never started automatically. Spending limits apply; usage is recorded in the local ledger.
 */
import type { Ctx } from '../context.ts';
import type { JobContext } from '../jobs/runner.ts';
import { passageText } from '../services/documents.ts';
import { AppError, badRequest } from '../util/errors.ts';
import { nowIso } from '../util/ids.ts';
import { audit } from '../audit.ts';
import { EMBEDDINGS_CONSENT_TEXT, EMBEDDINGS_CONSENT_VERSION, getAiSettings, hasConsent, recordConsent } from '../providers/settings.ts';
import { assertRequestBudget, catalogEntry, toAppError } from '../providers/service.ts';
import { assertFreeEligible, inspectResponse } from '../providers/freepolicy.ts';
import { recordUsage, usageSummary } from '../providers/spend.ts';
import { redact } from '../providers/outbound.ts';

export type EmbedProvider = 'ollama' | 'openrouter';
export interface Embedder { provider: EmbedProvider; model: string }
interface IndexRow { workspace_id: string; provider: EmbedProvider; model: string; dims: number | null; status: 'building' | 'ready' | 'stale'; created_at: string; updated_at: string }

/** Vectors are keyed by provider so a local and a remote model with the same name can never collide. */
const vectorKey = (e: Embedder) => (e.provider === 'ollama' ? e.model : `openrouter:${e.model}`);
const indexRow = (ctx: Ctx, ws: string) => ctx.db.get<IndexRow>('SELECT * FROM embedding_indexes WHERE workspace_id = ?', ws) ?? null;

function remoteGate(ctx: Ctx): { ok: boolean; reason: string | null; model: string | null } {
  const s = getAiSettings(ctx.db);
  const model = s.openrouter.embedModel;
  if (s.provider !== 'openrouter' || s.mode !== 'connected') return { ok: false, reason: 'Remote embeddings need OpenRouter in Connected mode.', model };
  if (!model) return { ok: false, reason: 'No OpenRouter embedding model is set.', model };
  if (!hasConsent(ctx.db, 'remote_embeddings')) return { ok: false, reason: 'Remote embeddings need their own consent.', model };
  return { ok: true, reason: null, model };
}

/** Embed texts with the index's provider. Remote calls are gated, limited and recorded. */
async function embedTexts(ctx: Ctx, ws: string, e: Embedder, texts: string[], purpose: 'embeddings' | 'search query', signal?: AbortSignal): Promise<number[][]> {
  if (e.provider === 'ollama') return (await ctx.ollama.embed(e.model, texts, signal ? { signal } : {})) as number[][];
  const gate = remoteGate(ctx);
  if (!gate.ok || gate.model !== e.model) throw new AppError(409, 'private_mode', gate.reason ?? 'The remote embedding model changed; rebuild the index.');
  const s = getAiSettings(ctx.db);
  assertRequestBudget(ctx);
  const spent = usageSummary(ctx.db, ctx.ai.startedAt);
  if (s.openrouter.freeOnly) await assertFreeEligible(ctx, e.model, 'embedding', Math.min(s.openrouter.timeoutMs, 20_000), signal, s.openrouter.zeroDataRetention);
  else {
    const info = catalogEntry(ctx, e.model);
    const pricing = info ? (info.free ? 'free' : info.pricePromptPerM === null ? 'unknown' : 'paid') : 'unknown';
    if (pricing !== 'free' && !s.openrouter.allowPaid) throw new AppError(409, 'policy_blocked', 'This embedding model is paid or has an unknown price, and paid inference is not allowed in Settings.');
    if (spent.sessionUsd >= s.openrouter.sessionBudgetUsd && s.openrouter.sessionBudgetUsd > 0) throw new AppError(409, 'policy_blocked', `The session budget of $${s.openrouter.sessionBudgetUsd} has been reached.`);
  }
  const key = await ctx.ai.credentials.resolve(s.openrouter.keyStorage === 'keychain');
  if (!key) throw new AppError(409, 'no_key', 'No OpenRouter API key is configured.');
  // The same secret redaction as drafting requests: detected keys, tokens and passwords never leave in clear.
  const outbound = s.openrouter.redactSecrets ? texts.map((t) => redact(t, { personal: false })) : texts;
  const chars = outbound.reduce((n, t) => n + t.length, 0);
  const t0 = Date.now();
  try {
    const r = await ctx.ai.openrouter.embed(key.key, e.model, outbound, { denyDataCollection: s.openrouter.denyDataCollection, zeroDataRetention: s.openrouter.zeroDataRetention }, s.openrouter.timeoutMs, signal, s.openrouter.freeOnly);
    recordUsage(ctx.db, { workspaceId: ws, provider: 'openrouter', model: e.model, purpose, status: 'ok', requestChars: chars, usage: r.usage, ms: Date.now() - t0, responseModel: r.model ?? null });
    const anomaly = inspectResponse(ctx, e.model, { model: r.model ?? e.model, usage: r.usage }, s.openrouter.freeOnly).anomaly;
    if (anomaly === 'charged' || anomaly === 'different_model') throw new AppError(409, 'halted', 'The embedding response was not what free-only mode allows. Remote requests are stopped; see Settings.');
    return r.vectors;
  } catch (err) {
    recordUsage(ctx.db, { workspaceId: ws, provider: 'openrouter', model: e.model, purpose, status: 'error', requestChars: chars, errorCode: (err as { code?: string }).code ?? 'unknown' });
    const ae = toAppError(err);
    throw new AppError(ae.status, ae.code, await ctx.ai.credentials.scrub(ae.message, s.openrouter.keyStorage === 'keychain'), ae.details);
  }
}

export async function semanticRank(ctx: Ctx, workspaceId: string, query: string, pool: number): Promise<{ used: boolean; reason: string; ranked: { passageId: number; similarity: number }[]; model: string | null }> {
  const row = indexRow(ctx, workspaceId);
  const local = ctx.ollama.embeddingModel();
  if (!row) return { used: false, reason: local ? 'No semantic index has been built for this workspace yet.' : 'Semantic retrieval is off (no embedding index).', ranked: [], model: null };
  const e: Embedder = { provider: row.provider, model: row.model };
  if (e.provider === 'ollama' && local !== e.model) return { used: false, reason: 'The local embedding model that built this index is not selected; lexical results only.', ranked: [], model: e.model };
  if (e.provider === 'openrouter') {
    const gate = remoteGate(ctx);
    if (!gate.ok || gate.model !== e.model) return { used: false, reason: `The remote semantic index is not used now (${gate.reason ?? 'the embedding model changed'}); lexical results only.`, ranked: [], model: e.model };
  }
  const rows = ctx.db.all<{ passage_id: number; vec: Uint8Array; dim: number }>(
    `SELECT v.passage_id, v.vec, v.dim FROM passage_vectors v JOIN passages p ON p.id = v.passage_id
     WHERE p.workspace_id = ? AND p.indexed = 1 AND v.model = ?`, workspaceId, vectorKey(e));
  if (!rows.length) return { used: false, reason: 'No passages have been embedded yet.', ranked: [], model: e.model };
  let q: number[];
  try {
    [q] = (await embedTexts(ctx, workspaceId, e, [query.slice(0, 2000)], 'search query')) as [number[]];
  } catch {
    return { used: false, reason: 'The embedding model is unavailable; lexical results only.', ranked: [], model: e.model };
  }
  if (row.dims && q.length !== row.dims) return { used: false, reason: 'The query vector has a different dimension than the index; lexical results only.', ranked: [], model: e.model };
  const qn = norm(q);
  const scored = rows.filter((r) => r.dim === q.length).map((r) => {
    const v = new Float32Array(r.vec.buffer, r.vec.byteOffset, r.dim);
    let dot = 0;
    for (let i = 0; i < r.dim; i++) dot += v[i]! * (q[i] ?? 0);
    return { passageId: r.passage_id, similarity: qn ? dot / (qn * norm(v)) : 0 };
  });
  scored.sort((a, b) => b.similarity - a.similarity || a.passageId - b.passageId);
  return { used: true, reason: `Semantic ranks (${e.provider === 'ollama' ? 'local' : 'OpenRouter'} ${e.model}) fused with lexical ranks.`, ranked: scored.slice(0, pool), model: e.model };
}

function norm(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i]! * v[i]!;
  return Math.sqrt(s) || 1;
}

export function embeddingStatus(ctx: Ctx, ws: string) {
  const row = indexRow(ctx, ws);
  const total = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passages WHERE workspace_id = ? AND indexed = 1', ws)!.n;
  const embedded = row ? ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passage_vectors v JOIN passages p ON p.id = v.passage_id WHERE p.workspace_id = ? AND p.indexed = 1 AND v.model = ?', ws, vectorKey({ provider: row.provider, model: row.model }))!.n : 0;
  const gate = remoteGate(ctx);
  return {
    index: row ? { provider: row.provider, model: row.model, dims: row.dims, status: row.status, updatedAt: row.updated_at } : null,
    embedded, total,
    local: ctx.ollama.embeddingModel(),
    remote: { model: getAiSettings(ctx.db).openrouter.embedModel, allowed: gate.ok, reason: gate.reason },
    consent: { granted: hasConsent(ctx.db, 'remote_embeddings'), version: EMBEDDINGS_CONSENT_VERSION, text: EMBEDDINGS_CONSENT_TEXT },
  };
}

/** Start (or continue) building the workspace index. Explicit only; remote building needs its own consent. */
export function buildIndex(ctx: Ctx, ws: string, input: { provider: EmbedProvider; acceptConsentVersion?: string }) {
  let e: Embedder;
  if (input.provider === 'ollama') {
    const m = ctx.ollama.embeddingModel();
    if (!m) throw badRequest('Select a local embedding model and turn on semantic search in Settings first.');
    e = { provider: 'ollama', model: m };
  } else {
    const s = getAiSettings(ctx.db);
    if (s.provider !== 'openrouter' || s.mode !== 'connected') throw new AppError(409, 'private_mode', 'Remote embeddings need OpenRouter in Connected mode.');
    if (!s.openrouter.embedModel) throw badRequest('Set an OpenRouter embedding model ID in Settings first.');
    if (!hasConsent(ctx.db, 'remote_embeddings')) {
      if (input.acceptConsentVersion !== EMBEDDINGS_CONSENT_VERSION) throw new AppError(409, 'consent_required', 'Read and accept the remote-embeddings disclosure first.', { text: EMBEDDINGS_CONSENT_TEXT, version: EMBEDDINGS_CONSENT_VERSION });
      recordConsent(ctx.db, 'remote_embeddings', true, { workspace: ws });
    }
    e = { provider: 'openrouter', model: s.openrouter.embedModel };
  }
  const row = indexRow(ctx, ws);
  if (row && (row.provider !== e.provider || row.model !== e.model)) {
    throw new AppError(409, 'index_mismatch', `This workspace's semantic index was built with ${row.provider === 'ollama' ? 'the local model' : 'OpenRouter'} ${row.model}. Delete it before building one with ${e.model}: vectors from different models cannot be mixed.`);
  }
  const now = nowIso();
  if (!row) ctx.db.run("INSERT INTO embedding_indexes (workspace_id, provider, model, dims, status, created_at, updated_at) VALUES (?, ?, ?, NULL, 'building', ?, ?)", ws, e.provider, e.model, now, now);
  else ctx.db.run("UPDATE embedding_indexes SET status = 'building', updated_at = ? WHERE workspace_id = ?", now, ws);
  const revs = ctx.db.all<{ id: string }>("SELECT current_revision_id AS id FROM documents WHERE workspace_id = ? AND role = 'knowledge' AND current_revision_id IS NOT NULL", ws);
  const jobs = revs.map((r) => ctx.jobs.enqueue('embed', { revisionId: r.id, provider: e.provider, model: e.model }, ws));
  audit(ctx.db, { workspaceId: ws, action: 'embeddings.build_started', entityType: 'workspace', entityId: ws, detail: { provider: e.provider, model: e.model, revisions: revs.length } });
  return { ...embeddingStatus(ctx, ws), jobs };
}

/** Delete the workspace's vectors and index record (lexical search is unaffected). */
export function deleteIndex(ctx: Ctx, ws: string) {
  const row = indexRow(ctx, ws);
  if (row) {
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM passage_vectors WHERE model = ? AND passage_id IN (SELECT id FROM passages WHERE workspace_id = ?)', vectorKey({ provider: row.provider, model: row.model }), ws);
      ctx.db.run('DELETE FROM embedding_indexes WHERE workspace_id = ?', ws);
    });
    for (const j of ctx.jobs.list(ws)) if (j.kind === 'embed' && (j.status === 'queued' || j.status === 'running')) ctx.jobs.cancel(j.id);
    audit(ctx.db, { workspaceId: ws, action: 'embeddings.deleted', entityType: 'workspace', entityId: ws, detail: { provider: row.provider, model: row.model } });
  }
  return embeddingStatus(ctx, ws);
}

export async function embedJob(ctx: Ctx, job: JobContext) {
  const revisionId = String(job.payload.revisionId);
  const ws = job.workspaceId;
  // Legacy payloads (no provider) and new imports re-embed with whatever the workspace index uses.
  const row = ws ? indexRow(ctx, ws) : null;
  const e: Embedder | null = job.payload.provider ? { provider: job.payload.provider as EmbedProvider, model: String(job.payload.model) } : row ? { provider: row.provider, model: row.model } : null;
  if (!ws || !e || !row || row.provider !== e.provider || row.model !== e.model) return; // index deleted or replaced: stale job
  const key = vectorKey(e);
  const passages = ctx.db.all<{ id: number; revision_id: string; seg_start: number; seg_end: number }>(
    'SELECT p.id, p.revision_id, p.seg_start, p.seg_end FROM passages p LEFT JOIN passage_vectors v ON v.passage_id = p.id AND v.model = ? WHERE p.revision_id = ? AND p.indexed = 1 AND v.passage_id IS NULL', key, revisionId);
  for (let i = 0; i < passages.length; i += 16) {
    if (job.signal.aborted) return;
    const batch = passages.slice(i, i + 16);
    const vecs = await embedTexts(ctx, ws, e, batch.map((p) => passageText(ctx, p).slice(0, 2000)), 'embeddings', job.signal);
    ctx.db.tx(() => {
      const current = indexRow(ctx, ws);
      if (!current || current.provider !== e.provider || current.model !== e.model) return; // deleted meanwhile
      let dims = current.dims;
      batch.forEach((p, k) => {
        const still = ctx.db.get<{ indexed: number }>('SELECT indexed FROM passages WHERE id = ?', p.id);
        if (!still?.indexed) return; // stale: passage was de-indexed meanwhile
        const f = Float32Array.from(vecs[k]!);
        if (dims === null) { dims = f.length; ctx.db.run('UPDATE embedding_indexes SET dims = ? WHERE workspace_id = ?', dims, ws); }
        if (f.length !== dims) throw new AppError(409, 'dimension_mismatch', `The embedding model returned ${f.length}-dimensional vectors, but this index uses ${dims}. Delete and rebuild the index.`);
        ctx.db.run('INSERT OR REPLACE INTO passage_vectors (passage_id, model, dim, vec) VALUES (?, ?, ?, ?)', p.id, key, f.length, new Uint8Array(f.buffer));
      });
    });
    job.progress((i + batch.length) / passages.length, 'Embedding passages');
  }
  const missing = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passages p LEFT JOIN passage_vectors v ON v.passage_id = p.id AND v.model = ? WHERE p.workspace_id = ? AND p.indexed = 1 AND v.passage_id IS NULL', key, ws)!.n;
  if (!missing) ctx.db.run("UPDATE embedding_indexes SET status = 'ready', updated_at = ? WHERE workspace_id = ? AND provider = ? AND model = ?", nowIso(), ws, e.provider, e.model);
}
