import type { Ctx } from '../context.ts';
import type { JobContext } from '../jobs/runner.ts';
import { passageText } from '../services/documents.ts';

/** Optional semantic retrieval via a LOCAL Ollama embedding model. Vectors are stored as Float32 BLOBs. */
export async function semanticRank(ctx: Ctx, workspaceId: string, query: string, pool: number): Promise<{ used: boolean; reason: string; ranked: { passageId: number; similarity: number }[]; model: string | null }> {
  const model = ctx.ollama.embeddingModel();
  if (!model) return { used: false, reason: 'Semantic retrieval is off (no local embedding model configured).', ranked: [], model: null };
  const rows = ctx.db.all<{ passage_id: number; vec: Uint8Array; dim: number }>(
    `SELECT v.passage_id, v.vec, v.dim FROM passage_vectors v JOIN passages p ON p.id = v.passage_id
     WHERE p.workspace_id = ? AND p.indexed = 1 AND v.model = ?`, workspaceId, model);
  if (!rows.length) return { used: false, reason: 'No passages have been embedded yet.', ranked: [], model };
  let q: number[];
  try {
    [q] = (await ctx.ollama.embed(model, [query])) as [number[]];
  } catch {
    return { used: false, reason: 'The local embedding model is unavailable; lexical results only.', ranked: [], model };
  }
  const qn = norm(q);
  const scored = rows.map((r) => {
    const v = new Float32Array(r.vec.buffer, r.vec.byteOffset, r.dim);
    let dot = 0;
    for (let i = 0; i < r.dim; i++) dot += v[i]! * (q[i] ?? 0);
    return { passageId: r.passage_id, similarity: qn ? dot / (qn * norm(v)) : 0 };
  });
  scored.sort((a, b) => b.similarity - a.similarity || a.passageId - b.passageId);
  return { used: true, reason: 'Semantic ranks fused with lexical ranks.', ranked: scored.slice(0, pool), model };
}

function norm(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i]! * v[i]!;
  return Math.sqrt(s) || 1;
}

export async function embedJob(ctx: Ctx, job: JobContext) {
  const model = ctx.ollama.embeddingModel();
  if (!model) return;
  const revisionId = String(job.payload.revisionId);
  const passages = ctx.db.all<{ id: number; revision_id: string; seg_start: number; seg_end: number }>(
    'SELECT p.id, p.revision_id, p.seg_start, p.seg_end FROM passages p LEFT JOIN passage_vectors v ON v.passage_id = p.id AND v.model = ? WHERE p.revision_id = ? AND p.indexed = 1 AND v.passage_id IS NULL', model, revisionId);
  for (let i = 0; i < passages.length; i += 16) {
    if (job.signal.aborted) return;
    const batch = passages.slice(i, i + 16);
    const vecs = await ctx.ollama.embed(model, batch.map((p) => passageText(ctx, p).slice(0, 2000)), { signal: job.signal });
    ctx.db.tx(() => {
      batch.forEach((p, k) => {
        const still = ctx.db.get<{ indexed: number }>('SELECT indexed FROM passages WHERE id = ?', p.id);
        if (!still?.indexed) return; // stale: passage was de-indexed meanwhile
        const f = Float32Array.from(vecs[k]!);
        ctx.db.run('INSERT OR REPLACE INTO passage_vectors (passage_id, model, dim, vec) VALUES (?, ?, ?, ?)', p.id, model, f.length, new Uint8Array(f.buffer));
      });
    });
    job.progress((i + batch.length) / passages.length, 'Embedding passages');
  }
}
