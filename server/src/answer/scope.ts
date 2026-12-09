import type { Ctx } from '../context.ts';
import { pj } from '../db/index.ts';
import type { QuestionRow } from '../services/projects.ts';
import { buildLexicon, frameQuestion, scopeOf, type Lexicon, type QuestionFrame, type Scope } from './propositions.ts';

/**
 * Scope vocabulary for a workspace: configured products, tiers and regions plus plan/tier names discovered in
 * the current knowledge sources at import time (stored in the revision stats, so this is cheap).
 */
export function workspaceLexicon(ctx: Ctx, workspaceId: string): Lexicon {
  const ws = ctx.db.get<{ products: string; tiers: string; regions: string }>('SELECT products, tiers, regions FROM workspaces WHERE id = ?', workspaceId);
  const discovered: string[] = [];
  for (const r of ctx.db.all<{ stats: string }>("SELECT r.stats FROM documents d JOIN document_revisions r ON r.id = d.current_revision_id WHERE d.workspace_id = ? AND d.role = 'knowledge' AND d.authority != 'superseded'", workspaceId)) {
    discovered.push(...pj<{ scopeTerms?: string[] }>(r.stats, {}).scopeTerms ?? []);
  }
  const lex = buildLexicon({ products: pj<string[]>(ws?.products, []), tiers: pj<string[]>(ws?.tiers, []), regions: pj<string[]>(ws?.regions, []) });
  // Discovered names are plan/tier names used in the documents ("Enterprise customers", "Silver plan").
  for (const t of discovered) if (!lex.tiers.includes(t) && !lex.products.includes(t) && !lex.regions.includes(t)) lex.tiers.push(t);
  return lex;
}

export interface QuestionScopeOverride { product?: string | null; tier?: string | null; region?: string | null }

/** The scope a question asks about: its own wording, then the project scope, then any manual override. */
export function questionFrame(ctx: Ctx, workspaceId: string, q: Pick<QuestionRow, 'text'> & { scope?: string | null }, project?: { product_scope: string | null; tier_scope?: string | null; region_scope?: string | null } | null): { frame: QuestionFrame; lex: Lexicon; override: QuestionScopeOverride } {
  const lex = workspaceLexicon(ctx, workspaceId);
  const frame = frameQuestion(q.text, lex);
  const add = (dim: keyof Omit<Scope, 'universal'>, v: string | null | undefined) => { if (v && !frame.scope[dim].some((x) => x.toLowerCase() === v.toLowerCase())) frame.scope[dim].push(v); };
  if (project) {
    if (!frame.scope.products.length) add('products', project.product_scope);
    if (!frame.scope.tiers.length) add('tiers', project.tier_scope ?? null);
    if (!frame.scope.regions.length) add('regions', project.region_scope ?? null);
  }
  const override = pj<QuestionScopeOverride>(q.scope ?? '{}', {});
  if (override.product) frame.scope.products = [override.product];
  if (override.tier) frame.scope.tiers = [override.tier];
  if (override.region) frame.scope.regions = [override.region];
  return { frame, lex, override };
}

/** Scope inherited by a passage from its document scope and section heading. */
export function inheritedScope(lex: Lexicon, docScope: string | null, heading: string | null): Scope {
  const s = heading ? scopeOf(heading, lex) : { products: [], tiers: [], regions: [], universal: false };
  if (docScope && !s.products.includes(docScope)) s.products.push(docScope);
  return s;
}
