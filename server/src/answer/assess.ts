import type { Ctx } from '../context.ts';
import { search, type SearchHit, type SearchResult } from '../retrieval/search.ts';
import type { QuestionRow } from '../services/projects.ts';
import { categoriesIn, categoryLabel, certStatus, coverage, extractFacets, keyTerms, namesIn, splitSentences, topicsOf, type Facet } from './claims.ts';
import { pj } from '../db/index.ts';

export type SupportState = 'supported' | 'partial' | 'conflicting' | 'insufficient';

export type EvidenceFlag = 'expired' | 'historical_answer' | 'unreviewed' | 'superseded' | 'product_specific' | 'low_coverage' | 'qualified';

export interface Candidate extends SearchHit {
  /** Relevance (retrieval) and sufficiency are different: `strength` says whether this passage could stand as proof. */
  strength: 'strong' | 'weak' | 'context';
  flags: EvidenceFlag[];
  keyCoverage: number;
}

export interface Conflict {
  topic: string;
  object: string | null;
  severity: 'conflict' | 'caution';
  summary: string;
  sides: { passageId: number; documentName: string; authority: string; value: string; sentence: string }[];
}

export interface Assessment {
  state: SupportState;
  reasons: string[];
  categories: { id: string; label: string }[];
  candidates: Candidate[];
  conflicts: Conflict[];
  diagnostics: SearchResult['diagnostics'];
}

const STRONG_AUTH = new Set(['approved_policy', 'approved_spec']);

const TOPIC_LABEL: Record<string, string> = {
  retention: 'data retention period', breach_notification: 'breach notification time', rpo: 'recovery point objective', rto: 'recovery time objective',
  backup_frequency: 'backup frequency', backup_retention: 'backup retention', uptime: 'uptime / availability figure', pentest_frequency: 'penetration test frequency',
  support_response: 'support response time', log_retention: 'log retention', certification: 'certification status',
};

/**
 * Evidence assessment for one question: retrieve, filter, classify each passage's strength, detect conflicts,
 * and decide whether the evidence is sufficient. Deterministic; no model involved.
 */
export async function assessQuestion(ctx: Ctx, workspaceId: string, q: Pick<QuestionRow, 'text' | 'type'>, opts: { scope: string | null; limit?: number; products?: string[] }): Promise<Assessment> {
  const result = await search(ctx, workspaceId, q.text, { limit: opts.limit ?? 8, scope: opts.scope });
  const terms = keyTerms(q.text);
  const qCats = categoriesIn(q.text);
  const reasons: string[] = [];

  const candidates: Candidate[] = result.hits.map((h) => {
    const flags: EvidenceFlag[] = [];
    if (h.expired) flags.push('expired');
    if (h.authority === 'approved_response') flags.push('historical_answer');
    if (h.authority === 'unreviewed') flags.push('unreviewed');
    if (h.authority === 'superseded') flags.push('superseded');
    if (h.scope && !opts.scope) flags.push('product_specific');
    const keyCoverage = Math.round(coverage(terms, h.text + ' ' + (h.heading ?? '')) * 100) / 100;
    if (keyCoverage < 0.5) flags.push('low_coverage');
    const relevantSentences = splitSentences(h.text).filter((s) => coverage(terms, s) > 0);
    if (relevantSentences.some((s) => /\b(planned|roadmap|in progress|not (yet )?(available|supported|certified)|does not|do not|only (for|in|on))\b/i.test(s))) flags.push('qualified');
    // For questions about a high-risk commitment, a passage is only relevant if it addresses that commitment.
    const hCats = categoriesIn(h.text + ' ' + (h.heading ?? ''));
    const categoryOk = !qCats.length || qCats.some((c) => hCats.includes(c));
    if (!categoryOk) flags.push('low_coverage');
    const strong = categoryOk && STRONG_AUTH.has(h.authority) && !h.expired && keyCoverage >= 0.5;
    const relevant = categoryOk && (keyCoverage >= 0.34 || h.termCoverage >= 0.5);
    return { ...h, keyCoverage, flags, strength: strong ? 'strong' : relevant ? 'weak' : 'context' };
  });

  // Conflict detection over relevant, current (non-superseded) evidence, restricted to the QUESTION's topics
  // and to statements that apply to the product/tier the question asks about.
  const products = pj<string[]>(ctx.db.get<{ products: string }>('SELECT products FROM workspaces WHERE id = ?', workspaceId)?.products, []);
  const qTopics = new Set(topicsOf(q.text));
  const qNames = namesIn(q.text, products);
  const relevant = candidates.filter((c) => c.strength !== 'context' && c.authority !== 'superseded');
  const conflicts: Conflict[] = [];
  const facets: (Facet & { c: Candidate })[] = [];
  for (const c of relevant) for (const f of extractFacets(c.text, products)) {
    if (!qTopics.has(f.topic)) continue;
    if (qNames.length && f.names.length && !f.names.some((n) => qNames.includes(n))) continue; // statement about another product/tier
    facets.push({ ...f, c });
  }
  const groups = new Map<string, (Facet & { c: Candidate })[]>();
  for (const f of facets) {
    const k = `${f.topic}|${f.object ?? ''}|${f.event}`;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const seenPairs = new Set<string>();
  for (const [, fs] of groups) {
    for (let i = 0; i < fs.length; i++) for (let k = i + 1; k < fs.length; k++) {
      const a = fs[i]!, b = fs[k]!;
      if (String(a.norm) === String(b.norm)) continue;
      if (a.c.documentId === b.c.documentId) continue; // different rows of one document usually describe different tiers or cases
      const sameScope = a.names.join('|') === b.names.join('|') || !a.names.length || !b.names.length;
      if (!sameScope) continue;
      if (a.c.scope && b.c.scope && a.c.scope !== b.c.scope) continue;
      const key = [a.c.passageId, b.c.passageId].sort().join('-') + a.topic;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const allStrong = [a, b].every((s) => STRONG_AUTH.has(s.c.authority) && !s.c.expired);
      conflicts.push({
        topic: a.topic, object: a.object, severity: allStrong ? 'conflict' : 'caution',
        summary: `Sources give different ${TOPIC_LABEL[a.topic] ?? a.topic}${a.object ? ` for ${a.object}` : ''}${a.event === 'after_exit' ? ' after contract end' : ''}: ${a.value} ("${a.c.documentName}") vs ${b.value} ("${b.c.documentName}").`,
        sides: [a, b].map((s) => ({ passageId: s.c.passageId, documentName: s.c.documentName, authority: s.c.authority, value: s.value, sentence: s.sentence })),
      });
    }
  }
  // Certification status disagreement (e.g. a brochure says "certified", the handbook says "planned").
  if (qCats.some((c) => c === 'iso27001' || c === 'soc2' || c === 'iso_other')) {
    const statuses: { c: Candidate; s: 'positive' | 'negative'; sentence: string }[] = [];
    for (const c of candidates.filter((x) => x.authority !== 'superseded')) for (const s of splitSentences(c.text)) {
      const st = certStatus(s);
      if (st && qCats.some((cat) => categoriesIn(s).includes(cat))) statuses.push({ c, s: st, sentence: s });
    }
    const pos = statuses.filter((s) => s.s === 'positive');
    const neg = statuses.filter((s) => s.s === 'negative');
    if (pos.length && neg.length) {
      const sides = [pos[0]!, neg[0]!];
      const allStrong = sides.every((s) => STRONG_AUTH.has(s.c.authority) && !s.c.expired);
      conflicts.push({
        topic: 'certification', object: null, severity: allStrong ? 'conflict' : 'caution',
        summary: `Sources disagree about certification status: "${pos[0]!.c.documentName}" claims it, "${neg[0]!.c.documentName}" says it is not (yet) achieved.`,
        sides: sides.map((s) => ({ passageId: s.c.passageId, documentName: s.c.documentName, authority: s.c.authority, value: s.s === 'positive' ? 'claims certification' : 'not certified / planned', sentence: s.sentence })),
      });
    }
  }

  const strong = candidates.filter((c) => c.strength === 'strong');
  const weak = candidates.filter((c) => c.strength === 'weak');
  let state: SupportState;
  const hardConflicts = conflicts.filter((c) => c.severity === 'conflict');
  if (hardConflicts.length) {
    state = 'conflicting';
    reasons.push(...hardConflicts.map((c) => c.summary));
  } else if (strong.length) {
    state = 'supported';
    reasons.push(`${strong.length} current, approved passage(s) address the question.`);
    if (strong.every((c) => c.flags.includes('product_specific'))) {
      state = 'partial';
      reasons.push(`The supporting evidence applies only to ${[...new Set(strong.map((c) => c.scope))].join(', ')}; the project has no product scope, so confirm which product the client means.`);
    }
    if (strong.every((c) => c.flags.includes('qualified')) && qCats.length) {
      state = 'partial';
      reasons.push('The evidence qualifies the commitment (e.g. "planned", "not yet", "only for"). Confirm the exact position.');
    }
    const multi = (q.text.match(/\?/g) ?? []).length >= 2 || /\band (describe|explain|provide|list)\b/i.test(q.text);
    if (multi && strong.length === 1 && strong[0]!.keyCoverage < 0.75) { state = 'partial'; reasons.push('The question has several parts; only some appear to be covered.'); }
  } else if (weak.length) {
    const onlyHistorical = weak.every((c) => c.flags.includes('historical_answer') || c.flags.includes('expired') || c.flags.includes('superseded'));
    const onlyUnreviewed = weak.every((c) => c.flags.includes('unreviewed') || c.flags.includes('historical_answer') || c.flags.includes('expired'));
    if (onlyHistorical) {
      state = 'insufficient';
      reasons.push('Only a previous questionnaire answer or an expired document mentions this. That is not current proof.');
    } else if (onlyUnreviewed && qCats.length) {
      state = 'insufficient';
      reasons.push(`Only unreviewed material mentions this, and it involves a high-risk commitment (${qCats.map(categoryLabel).join(', ')}). It needs approved evidence.`);
    } else {
      state = 'partial';
      reasons.push('Related passages exist but none is both approved, current and clearly on point.');
    }
  } else {
    state = 'insufficient';
    reasons.push('No passage in the knowledge vault addresses this question.');
  }
  const cautions = conflicts.filter((c) => c.severity === 'caution');
  if (cautions.length) reasons.push(...cautions.map((c) => `Caution: ${c.summary}`));
  if (result.diagnostics.excludedByScope) reasons.push(`${result.diagnostics.excludedByScope} passage(s) from other products' documents were excluded by the project scope.`);
  return { state, reasons, categories: qCats.map((id) => ({ id, label: categoryLabel(id) })), candidates, conflicts, diagnostics: result.diagnostics };
}
