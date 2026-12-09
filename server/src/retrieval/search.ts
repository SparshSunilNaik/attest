import type { Ctx } from '../context.ts';
import { pj } from '../db/index.ts';
import type { SourceLoc } from '../ingest/types.ts';
import { passageText, type Authority } from '../services/documents.ts';
import { buildFtsQuery, contentTerms, stem, tokenize } from './query.ts';
import { semanticRank } from './semantic.ts';

export const RRF_K = 60;

export interface SearchOptions {
  limit?: number;
  /** Only these authorities (e.g. approved_policy). */
  authorities?: string[];
  /** Search within one source document. */
  documentId?: string | null;
  /** Effective-date window (YYYY-MM-DD, inclusive). Documents without a date are kept unless a bound excludes them explicitly. */
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  /** Keep passages whose text or document scope names this tier (or that name no tier). */
  tier?: string | null;
  /** Project product scope: documents scoped to a DIFFERENT product are excluded. */
  scope?: string | null;
  includeSuperseded?: boolean;
  semantic?: boolean;
}

export interface SearchHit {
  passageId: number;
  documentId: string;
  documentName: string;
  revisionId: string;
  revno: number;
  authority: Authority;
  scope: string | null;
  effectiveDate: string | null;
  reviewDate: string | null;
  importedAt: string;
  expired: boolean;
  ageDays: number | null;
  heading: string | null;
  loc: SourceLoc;
  text: string;
  matchedTerms: string[];
  termCoverage: number;
  lexical: { rank: number; score: number } | null;
  semantic: { rank: number; similarity: number } | null;
  fused: number;
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  diagnostics: {
    terms: string[];
    expanded: string[];
    fts: string | null;
    lexicalCandidates: number;
    semantic: { used: boolean; reason: string; candidates: number; model: string | null };
    excludedByScope: number;
    excludedSuperseded: number;
    excludedByFilter: number;
    fusion: string;
    ms: number;
  };
}

interface CandRow {
  id: number; document_id: string; revision_id: string; seg_start: number; seg_end: number; heading: string | null; loc: string;
  name: string; authority: Authority; scope: string | null; effective_date: string | null; review_date: string | null; revno: number; imported_at: string; s: number;
}

const AUTH_ORDER: Record<Authority, number> = { approved_policy: 0, approved_spec: 1, approved_response: 2, unreviewed: 3, superseded: 4 };

export async function search(ctx: Ctx, workspaceId: string, query: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const t0 = performance.now();
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 50);
  const built = buildFtsQuery(query);
  const pool = 60;
  let lexical: CandRow[] = [];
  if (built) {
    try {
      lexical = ctx.db.all<CandRow>(
        `SELECT p.id, p.document_id, p.revision_id, p.seg_start, p.seg_end, p.heading, p.loc,
                d.name, d.authority, d.scope, d.effective_date, d.review_date, r.revno, r.imported_at, f.s
         FROM (SELECT rowid, bm25(passages_fts, 1.0, 0.4) AS s FROM passages_fts WHERE passages_fts MATCH ?) f
         JOIN passages p ON p.id = f.rowid
         JOIN documents d ON d.id = p.document_id
         JOIN document_revisions r ON r.id = p.revision_id
         WHERE p.workspace_id = ? AND p.indexed = 1 AND d.role = 'knowledge' AND d.workspace_id = ?
         ORDER BY f.s, p.id LIMIT ?`, built.fts, workspaceId, workspaceId, pool * 3);
    } catch {
      lexical = [];
    }
  }
  let excludedByScope = 0;
  let excludedSuperseded = 0;
  let excludedByFilter = 0;
  const keep = (r: CandRow) => {
    if (opts.scope && r.scope && r.scope !== opts.scope) { excludedByScope++; return false; }
    if (!opts.includeSuperseded && r.authority === 'superseded') { excludedSuperseded++; return false; }
    if (opts.authorities?.length && !opts.authorities.includes(r.authority)) { excludedByFilter++; return false; }
    if (opts.documentId && r.document_id !== opts.documentId) { excludedByFilter++; return false; }
    if (opts.effectiveFrom && r.effective_date && r.effective_date < opts.effectiveFrom) { excludedByFilter++; return false; }
    if (opts.effectiveTo && r.effective_date && r.effective_date > opts.effectiveTo) { excludedByFilter++; return false; }
    return true;
  };
  lexical = lexical.filter(keep).slice(0, pool);

  const sem = opts.semantic === false ? { used: false, reason: 'Disabled for this query', ranked: [] as { passageId: number; similarity: number }[], model: null as string | null } : await semanticRank(ctx, workspaceId, query, pool);
  const byId = new Map<number, CandRow>();
  for (const r of lexical) byId.set(r.id, r);
  const semRows = new Map<number, { rank: number; similarity: number }>();
  let semCount = 0;
  if (sem.used) {
    const extraIds = sem.ranked.map((s) => s.passageId).filter((id) => !byId.has(id));
    for (const id of extraIds) {
      const r = ctx.db.get<CandRow>(
        `SELECT p.id, p.document_id, p.revision_id, p.seg_start, p.seg_end, p.heading, p.loc, d.name, d.authority, d.scope, d.effective_date, d.review_date, r.revno, r.imported_at, 0 AS s
         FROM passages p JOIN documents d ON d.id = p.document_id JOIN document_revisions r ON r.id = p.revision_id
         WHERE p.id = ? AND p.workspace_id = ? AND p.indexed = 1 AND d.role = 'knowledge'`, id, workspaceId);
      if (r && keep(r)) byId.set(r.id, r);
    }
    let rank = 0;
    for (const s of sem.ranked) {
      if (!byId.has(s.passageId)) continue;
      semRows.set(s.passageId, { rank: ++rank, similarity: Math.round(s.similarity * 1000) / 1000 });
      semCount++;
    }
  }
  const lexRank = new Map<number, { rank: number; score: number }>();
  lexical.forEach((r, i) => lexRank.set(r.id, { rank: i + 1, score: Math.round(-r.s * 1000) / 1000 }));

  const qTerms = contentTerms(query);
  const qStems = new Set(qTerms.map(stem));
  const today = ctx.today();
  const hits: SearchHit[] = [...byId.values()].map((r) => {
    const lx = lexRank.get(r.id) ?? null;
    const sm = semRows.get(r.id) ?? null;
    const fused = (lx ? 1 / (RRF_K + lx.rank) : 0) + (sm ? 1 / (RRF_K + sm.rank) : 0);
    const text = passageText(ctx, r);
    const pStems = new Set(tokenize(text + ' ' + (r.heading ?? '')).map(stem));
    const matched = qTerms.filter((t) => pStems.has(stem(t)));
    const dateRef = r.effective_date ?? r.imported_at.slice(0, 10);
    return {
      passageId: r.id, documentId: r.document_id, documentName: r.name, revisionId: r.revision_id, revno: r.revno,
      authority: r.authority, scope: r.scope, effectiveDate: r.effective_date, reviewDate: r.review_date, importedAt: r.imported_at,
      expired: !!(r.review_date && r.review_date < today),
      ageDays: dateRef ? Math.max(0, Math.round((Date.parse(today) - Date.parse(dateRef)) / 86_400_000)) : null,
      heading: r.heading, loc: pj<SourceLoc>(r.loc, {}), text, matchedTerms: matched,
      termCoverage: qStems.size ? Math.round((matched.length / qStems.size) * 100) / 100 : 0,
      lexical: lx, semantic: sm, fused: Math.round(fused * 1e6) / 1e6,
    };
  });
  // Deterministic ordering: fused score, then authority, then passage id.
  hits.sort((a, b) => b.fused - a.fused || AUTH_ORDER[a.authority] - AUTH_ORDER[b.authority] || a.passageId - b.passageId);
  let tierFiltered = hits;
  if (opts.tier) {
    const t = opts.tier.toLowerCase();
    const tierWords = /\b(starter|basic|essentials|standard|team|business|professional|pro|plus|premium|advanced|enterprise|platinum|gold|silver|bronze)\b/i;
    tierFiltered = hits.filter((h) => h.text.toLowerCase().includes(t) || !tierWords.test(h.text));
    excludedByFilter += hits.length - tierFiltered.length;
  }
  return {
    query,
    hits: tierFiltered.slice(0, limit),
    diagnostics: {
      terms: built?.terms ?? [], expanded: built?.expanded ?? [], fts: built?.fts ?? null,
      lexicalCandidates: lexical.length,
      semantic: { used: sem.used, reason: sem.reason, candidates: semCount, model: sem.model },
      excludedByScope, excludedSuperseded, excludedByFilter,
      fusion: sem.used ? `Reciprocal rank fusion (k=${RRF_K}) of BM25 and cosine-similarity ranks` : 'BM25 only (semantic retrieval not active)',
      ms: Math.round(performance.now() - t0),
    },
  };
}
