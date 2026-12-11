import type { Ctx } from '../context.ts';
import { contradicts, fmtVal, label, sameAudience, sameSubject } from '../answer/assess.ts';
import { describeScope, extractPropositions, type Proposition } from '../answer/propositions.ts';
import { inheritedScope, workspaceLexicon } from '../answer/scope.ts';
import type { SearchHit } from './search.ts';

/**
 * Disagreements among search results (Session 03). Statements from different documents about the same topic and
 * subject are compared field by field. Nothing is resolved here and no side is preferred: the result says what
 * kind of difference it is so a person can decide.
 *
 *  - conflict:          two current, approved sources make incompatible statements for the same audience.
 *  - potential:         incompatible, but the audience is unclear, a side is unreviewed/historical/expired, or
 *                       one statement is conditional. Needs review.
 *  - scope_difference:  different values for explicitly different products, tiers or regions. Not a conflict.
 *  - superseded:        a superseded document differs from a current one (shown only when superseded sources are included).
 */
export type DisagreementKind = 'conflict' | 'potential' | 'scope_difference' | 'superseded';
export interface Disagreement {
  kind: DisagreementKind;
  topic: string;
  summary: string;
  sides: { passageId: number; documentName: string; authority: string; current: boolean; value: string; scope: string; effectiveDate: string | null; sentence: string }[];
}

const STRONG = new Set(['approved_policy', 'approved_spec']);
const ORDER: Record<DisagreementKind, number> = { conflict: 0, potential: 1, scope_difference: 2, superseded: 3 };

export function findDisagreements(ctx: Ctx, workspaceId: string, hits: SearchHit[]): Disagreement[] {
  if (hits.length < 2) return [];
  const lex = workspaceLexicon(ctx, workspaceId);
  const pool: { p: Proposition; h: SearchHit }[] = [];
  for (const h of hits.slice(0, 12)) {
    for (const p of extractPropositions(h.text, { lex, inheritedScope: inheritedScope(lex, h.scope, h.heading) })) pool.push({ p, h });
  }
  const out: Disagreement[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < pool.length; i++) for (let k = i + 1; k < pool.length; k++) {
    const a = pool[i]!, b = pool[k]!;
    if (a.h.documentId === b.h.documentId) continue;
    if (a.p.predicate !== b.p.predicate || a.p.event !== b.p.event || !sameSubject(a.p, b.p)) continue;
    const kind = contradicts(a.p, b.p);
    if (!kind) continue;
    const key = [a.h.passageId, b.h.passageId].sort().join('-') + a.p.predicate;
    if (seen.has(key)) continue;
    seen.add(key);
    const audience = sameAudience(a.p.scope, b.p.scope);
    const current = (h: SearchHit) => h.authority !== 'superseded' && !h.expired;
    let d: DisagreementKind;
    if (a.h.authority === 'superseded' || b.h.authority === 'superseded') d = 'superseded';
    else if (audience === 'different') d = 'scope_difference';
    else if (audience === 'same' && kind !== 'condition' && [a, b].every((s) => STRONG.has(s.h.authority) && current(s.h))) d = 'conflict';
    else d = 'potential';
    const why = d === 'scope_difference' ? 'They describe different products, tiers or regions, so both can be true.'
      : d === 'superseded' ? 'One source is superseded; it is shown because superseded sources are included.'
      : d === 'conflict' ? 'Both sources are current and approved and describe the same customers.'
      : audience === 'unclear' ? 'The sources do not make clear whether they describe the same customers.'
      : kind === 'condition' ? 'One statement is conditional and the other is not.'
      : 'At least one source is unreviewed, historical or past its review date.';
    out.push({
      kind: d, topic: a.p.predicate,
      summary: `${label(a.p.predicate)}${a.p.subject ? ` for ${a.p.subject}` : ''}: ${fmtVal(a.p)} ("${a.h.documentName}") vs ${fmtVal(b.p)} ("${b.h.documentName}"). ${why}`,
      sides: [a, b].map((s) => ({ passageId: s.h.passageId, documentName: s.h.documentName, authority: s.h.authority, current: current(s.h), value: fmtVal(s.p), scope: describeScope(s.p.scope), effectiveDate: s.h.effectiveDate, sentence: s.p.text.slice(0, 220) })),
    });
  }
  return out.sort((x, y) => ORDER[x.kind] - ORDER[y.kind]).slice(0, 8);
}
