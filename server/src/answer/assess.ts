import type { Ctx } from '../context.ts';
import { search, type SearchHit, type SearchResult } from '../retrieval/search.ts';
import type { QuestionRow } from '../services/projects.ts';
import { categoriesIn, categoryLabel, certStatus, coverage, keyTerms, splitSentences } from './claims.ts';
import { stem, SYNONYMS, tokenize } from '../retrieval/query.ts';
import { describeScope, hasQuestionTopic, regionWithin, extractPropositions, scopeFit, scopeIsEmpty, type Proposition, type Scope } from './propositions.ts';
import { inheritedScope, questionFrame } from './scope.ts';

export type SupportState = 'supported' | 'partial' | 'conflicting' | 'insufficient';

export type EvidenceFlag = 'expired' | 'historical_answer' | 'unreviewed' | 'superseded' | 'product_specific' | 'low_coverage' | 'qualified'
  | 'other_scope' | 'scope_unstated' | 'conditional' | 'no_matching_statement' | 'negative';

/** Each signal is kept separate so the interface can explain WHY a relevant passage is or is not sufficient. */
export interface Qualification {
  relevance: number;
  authority: 'strong' | 'weak';
  applicability: 'applies' | 'universal' | 'other_scope' | 'unstated' | 'not_assessed';
  current: boolean;
  specific: boolean;
  statements: { text: string; predicate: string; value: string | null; scope: string; polarity: string; modality: string }[];
}

export interface Candidate extends SearchHit {
  /** Relevance (retrieval) and sufficiency are different: `strength` says whether this passage could stand as proof. */
  strength: 'strong' | 'weak' | 'context';
  flags: EvidenceFlag[];
  keyCoverage: number;
  qualification: Qualification;
}

export interface Conflict {
  topic: string;
  object: string | null;
  severity: 'conflict' | 'caution';
  kind: 'value' | 'polarity' | 'condition' | 'certification';
  summary: string;
  sides: { passageId: number; documentName: string; authority: string; value: string; sentence: string; scope: string; effectiveDate: string | null }[];
}

export interface ScopeDifference { topic: string; summary: string; sides: { passageId: number; documentName: string; value: string; scope: string }[] }

/** One part of a multi-part question, judged on its own (Session 03). */
export interface QuestionPart { label: string; predicates: string[]; status: 'supported' | 'unresolved' | 'other_scope'; passageIds: number[] }

export interface Assessment {
  state: SupportState;
  reasons: string[];
  /** Parts of the question (one per topic asked about) and which are covered by current, approved evidence. */
  parts: QuestionPart[];
  /** Actionable requests for missing information ("confirm X with the infrastructure team"). */
  requests: string[];
  categories: { id: string; label: string }[];
  scope: { asked: string; products: string[]; tiers: string[]; regions: string[] };
  predicates: string[];
  candidates: Candidate[];
  conflicts: Conflict[];
  scopeDifferences: ScopeDifference[];
  diagnostics: SearchResult['diagnostics'];
}

const STRONG_AUTH = new Set(['approved_policy', 'approved_spec']);
/** Closely related topics: a statement about one is not evidence for the other, however similar the wording. */
const SIBLINGS: string[][] = [['encryption_at_rest', 'encryption_in_transit'], ['backup_frequency', 'backup_retention'], ['rto', 'rpo'], ['support_hours', 'support_response'], ['sso', 'scim', 'mfa'], ['retention', 'deletion', 'log_retention', 'backup_retention']];
const TOPIC_LABEL: Record<string, string> = {
  retention: 'data retention period', deletion: 'deletion period after contract end', breach_notification: 'breach notification time', rpo: 'recovery point objective', rto: 'recovery time objective',
  backup_frequency: 'backup frequency', backup_retention: 'backup retention', uptime: 'uptime / availability figure', pentest: 'penetration testing', support_response: 'support response time',
  log_retention: 'log retention', encryption_at_rest: 'encryption at rest', encryption_in_transit: 'encryption in transit', residency: 'data location', mfa: 'multi-factor authentication', sso: 'single sign-on',
  'cert:soc2': 'SOC 2 status', key_rotation: 'encryption key rotation', 'cert:iso27001': 'ISO 27001 status', on_premises: 'on-premises deployment', password_length: 'password length', vuln_remediation: 'vulnerability remediation time',
};
export const label = (p: string) => TOPIC_LABEL[p] ?? p.replace(/[_:]/g, ' ');

/** Who usually owns the missing fact, for an actionable request. */
export function ownerFor(predicate: string): string {
  if (/^cert:/.test(predicate)) return 'compliance team';
  if (['encryption_at_rest', 'encryption_in_transit', 'cmk', 'key_rotation', 'residency', 'backup_frequency', 'backup_retention', 'rpo', 'rto', 'on_premises'].includes(predicate)) return 'infrastructure team';
  if (['pentest', 'vuln_remediation', 'breach_notification', 'audit_logs', 'log_retention'].includes(predicate)) return 'security team';
  if (['mfa', 'sso', 'scim', 'access_review', 'password_length'].includes(predicate)) return 'IT or identity team';
  if (['retention', 'deletion'].includes(predicate)) return 'data protection team';
  if (['uptime', 'support_response', 'support_hours'].includes(predicate)) return 'customer support or service team';
  return 'responsible team';
}
const CERT_WORDS: Record<string, string> = { type1: 'held', type2: 'held', achieved: 'held', certified: 'held', in_progress: 'in progress', planned: 'planned', expired: 'expired', not_held: 'not held' };
export const fmtVal = (p: Proposition) => (p.predicate.startsWith('cert:') ? `${p.value ? p.value + ' ' : ''}${p.cert ? CERT_WORDS[p.cert] ?? p.cert.replace(/_/g, ' ') : (p.polarity === 'negative' ? 'not held' : 'mentioned')}` : p.value === null ? (p.polarity === 'negative' ? 'not offered' : p.modality !== 'unconditional' ? p.modality : 'offered') : `${p.comparator === '<=' ? 'within ' : p.comparator === '>=' ? 'at least ' : ''}${p.value}${p.unit && !['frequency', 'region', 'tls', '%'].includes(p.unit) ? ' ' + p.unit : p.unit === '%' ? '%' : ''}`);

export const sameSubject = (a: Proposition, b: Proposition) => (a.subject === 'subprocessor' || b.subject === 'subprocessor' ? a.subject === b.subject : !a.subject || !b.subject || a.subject === b.subject);

/** Statements about the same thing for the same audience that cannot both be true. */
export function contradicts(a: Proposition, b: Proposition): Conflict['kind'] | null {
  if (a.predicate.startsWith('cert:')) {
    const pos = (p: Proposition) => p.cert === 'certified' || p.cert === 'type2' || p.cert === 'type1';
    if (a.cert && b.cert && pos(a) !== pos(b)) return 'certification';
    return null;
  }
  if (a.polarity !== b.polarity && a.norm === null && b.norm === null) return 'polarity';
  if (a.unit === 'region' && b.unit === 'region' && a.polarity === b.polarity) {
    // Locations are sets: "EU (Frankfurt) or US" and "EU or US" overlap and do not contradict; disjoint sets do.
    // A place and the area it lies in ("Frankfurt" and "EU") also overlap.
    const sa = String(a.value ?? '').split(/,\s*/).filter(Boolean), sb = String(b.value ?? '').split(/,\s*/).filter(Boolean);
    return sb.some((x) => sa.some((y) => regionWithin(x, y) || regionWithin(y, x))) ? null : 'value';
  }
  if (a.norm !== null && b.norm !== null && a.polarity === b.polarity) {
    if (typeof a.norm === 'number' && typeof b.norm === 'number') {
      const tol = a.unit === '%' ? 1e-9 : Math.abs(b.norm) * 0.015;
      if (Math.abs(a.norm - b.norm) > tol && !(a.comparator !== '=' && b.comparator !== '=' && a.comparator !== b.comparator)) return 'value';
    } else if (String(a.norm).toLowerCase() !== String(b.norm).toLowerCase()) return 'value';
  }
  if (a.modality !== b.modality && (a.modality === 'unconditional' || b.modality === 'unconditional') && a.polarity === b.polarity && (a.norm === b.norm || a.norm === null || b.norm === null)) return 'condition';
  return null;
}

/** Same audience: identical explicit scope, or one statement is explicitly universal, or neither names a scope. */
export function sameAudience(a: Scope, b: Scope): 'same' | 'different' | 'unclear' {
  const named = (s: Scope) => [...s.products, ...s.tiers, ...s.regions].map((x) => x.toLowerCase()).sort().join('|');
  const na = named(a), nb = named(b);
  if (na === nb) return 'same';
  if ((a.universal && !na) || (b.universal && !nb)) return 'same';
  if (!na || !nb) return 'unclear';
  const sa = new Set(na.split('|')), sb = new Set(nb.split('|'));
  return [...sa].some((x) => sb.has(x)) ? 'unclear' : 'different';
}

/**
 * Evidence assessment for one question: retrieve, then qualify each passage separately for relevance, authority,
 * applicability (product/tier/region), currency, specificity and contradiction, then decide sufficiency.
 * Deterministic and conservative: relevant is not the same as sufficient.
 */
export async function assessQuestion(ctx: Ctx, workspaceId: string, q: Pick<QuestionRow, 'text' | 'type'> & { scope?: string | null }, opts: { scope: string | null; tierScope?: string | null; regionScope?: string | null; limit?: number }): Promise<Assessment> {
  const { frame, lex } = questionFrame(ctx, workspaceId, q, { product_scope: opts.scope, tier_scope: opts.tierScope ?? null, region_scope: opts.regionScope ?? null });
  const result = await search(ctx, workspaceId, q.text, { limit: opts.limit ?? 8, scope: opts.scope });
  const terms = keyTerms(q.text);
  const qCats = categoriesIn(q.text);
  const reasons: string[] = [];
  const wantsScope = !scopeIsEmpty(frame.scope);
  const propsByPassage = new Map<number, Proposition[]>();
  // Questions asking for a value (number, date, duration) are only answered by statements that state one.
  const needsValue = q.type === 'numeric' || q.type === 'date' || /\b(how (many|long|often|much)|what (date|percentage|is the (maximum|minimum|limit))|when (was|did|is|were)|on what date|within how many|for how many)\b/i.test(q.text);
  const matchesQuestion = (p: Proposition) => frame.predicates.includes(p.predicate) || (frame.predicates.includes('retention') && p.predicate === 'deletion') || (frame.predicates.includes('deletion') && p.predicate === 'retention');

  // The thing a "which/what X" question asks for ("which offices", "what is the maximum duration"): a passage that
  // never mentions it cannot answer the question, however many other words it shares.
  const focus = (() => {
    const m = /\b(?:which|what)\s+(?:is|are|was|were)?\s*(?:the\s+|your\s+|our\s+)?(?:[A-Z][\w-]+\s+)*?(?:maximum|minimum|exact|latest|current|total|typical)?\s*([a-z][a-z-]{3,})/.exec(q.text);
    const w = m?.[1];
    if (!w || ['type', 'kind', 'sort', 'level', 'extent', 'process', 'steps', 'happens', 'controls', 'measures', 'information', 'data', 'details', 'does', 'will', 'should', 'version'].includes(w)) return null;
    // The focus word or a known synonym ("capacity" is answered by "processor" or "controller").
    return [stem(w), ...(SYNONYMS[w] ?? []).flatMap((x) => tokenize(x).map(stem))];
  })();
  const candidates: Candidate[] = result.hits.map((h) => {
    const flags: EvidenceFlag[] = [];
    if (h.expired) flags.push('expired');
    if (h.authority === 'approved_response') flags.push('historical_answer');
    if (h.authority === 'unreviewed') flags.push('unreviewed');
    if (h.authority === 'superseded') flags.push('superseded');
    if (h.scope && !opts.scope) flags.push('product_specific');
    const keyCoverage = Math.round(coverage(terms, h.text + ' ' + (h.heading ?? '')) * 100) / 100;
    if (keyCoverage < 0.5) flags.push('low_coverage');
    const props = extractPropositions(h.text, { lex, inheritedScope: inheritedScope(lex, h.scope, h.heading) });
    propsByPassage.set(h.passageId, props);
    const relevant = frame.predicates.length ? props.filter(matchesQuestion) : [];
    const hCats = categoriesIn(h.text + ' ' + (h.heading ?? ''));
    // A structured statement that answers one part of the question qualifies even when the passage does not
    // mention the question's other risk categories (multi-part questions).
    const categoryOk = !qCats.length || qCats.some((c) => hCats.includes(c)) || relevant.length > 0;
    if (!categoryOk && !flags.includes('low_coverage')) flags.push('low_coverage');

    let applicability: Qualification['applicability'] = 'not_assessed';
    let specific = keyCoverage >= 0.5;
    if (frame.predicates.length && relevant.length) {
      specific = !needsValue || relevant.some((p) => p.norm !== null) || /\b(19|20)\d{2}-\d{2}-\d{2}\b|\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) (19|20)\d{2}\b/.test(h.text);
      if (!specific) flags.push('no_matching_statement');
      const fits = relevant.map((p) => (wantsScope ? scopeFit(frame.scope, p.scope) : 'applies'));
      applicability = fits.includes('applies') ? 'applies' : fits.includes('universal') ? 'universal' : fits.includes('unstated') ? 'unstated' : 'other_scope';
      if (applicability === 'other_scope') flags.push('other_scope');
      if (applicability === 'unstated') flags.push('scope_unstated');
      const usable = relevant.filter((_, i) => fits[i] !== 'other_scope');
      if (usable.length && usable.every((p) => p.modality !== 'unconditional')) flags.push('conditional');
      // Planned or "under review" statements are not commitments: they cannot stand as proof.
      if (usable.length && usable.every((p) => p.modality === 'planned')) specific = false;
      if (usable.length && usable.every((p) => p.polarity === 'negative')) flags.push('negative');
    } else if (frame.predicates.length) {
      flags.push('no_matching_statement');
      // The passage makes structured statements, but about something else (e.g. encryption in transit when the
      // question asks about encryption at rest): shared wording is not proof.
      if (props.some((pr) => SIBLINGS.some((g) => g.includes(pr.predicate) && frame.predicates.some((fp) => g.includes(fp))))) specific = false;
      // Passage-level scope (document scope or heading) still decides applicability for unrecognised statements.
      if (wantsScope) {
        const fit = scopeFit(frame.scope, inheritedScope(lex, h.scope, h.heading));
        if (fit === 'other_scope') { flags.push('other_scope'); applicability = 'other_scope'; }
      }
    }
    const relevantSentences = splitSentences(h.text).filter((s) => coverage(terms, s) > 0);
    if (relevantSentences.some((s) => /\b(planned|roadmap|in progress|not (yet )?(available|supported|certified)|only (for|in|on))\b/i.test(s))) flags.push('qualified');
    const authorityStrong = STRONG_AUTH.has(h.authority);
    const current = !h.expired && h.authority !== 'superseded';
    if (!frame.predicates.length && focus && !tokenize(h.text + ' ' + (h.heading ?? '')).map(stem).some((t) => focus.includes(t))) { specific = false; if (!flags.includes('no_matching_statement')) flags.push('no_matching_statement'); }
    const applies = applicability === 'applies' || applicability === 'universal' || (applicability === 'not_assessed' && (!wantsScope || !h.scope || frame.scope.products.includes(h.scope)));
    const strong = categoryOk && authorityStrong && current && specific && applies;
    const isRelevant = categoryOk && applicability !== 'other_scope' && (keyCoverage >= 0.34 || h.termCoverage >= 0.5 || relevant.length > 0);
    const qualification: Qualification = {
      relevance: keyCoverage, authority: authorityStrong ? 'strong' : 'weak', applicability, current, specific,
      statements: relevant.slice(0, 4).map((p) => ({ text: p.text.slice(0, 200), predicate: p.predicate, value: p.value === null ? null : fmtVal(p), scope: describeScope(p.scope), polarity: p.polarity, modality: p.modality })),
    };
    return { ...h, keyCoverage, flags, strength: strong ? 'strong' : isRelevant ? 'weak' : 'context', qualification };
  });

  /* -------------------------------------------------------- contradictions */
  const conflicts: Conflict[] = [];
  const scopeDifferences: ScopeDifference[] = [];
  const pool: { p: Proposition; c: Candidate }[] = [];
  if (frame.predicates.length) for (const c of candidates) {
    if (c.authority === 'superseded' || c.strength === 'context') continue;
    for (const p of propsByPassage.get(c.passageId) ?? []) {
      if (!matchesQuestion(p)) continue;
      // Statements about a different audience than the question asks are not part of this question's conflict.
      if (wantsScope && scopeFit(frame.scope, p.scope) === 'other_scope') continue;
      pool.push({ p, c });
    }
  }
  const seen = new Set<string>();
  for (let i = 0; i < pool.length; i++) for (let k = i + 1; k < pool.length; k++) {
    const a = pool[i]!, b = pool[k]!;
    if (a.p.predicate !== b.p.predicate || a.p.event !== b.p.event || !sameSubject(a.p, b.p)) continue;
    const kind = contradicts(a.p, b.p);
    if (!kind) continue;
    const audience = sameAudience(a.p.scope, b.p.scope);
    // Within one document, differing statements are scope differences (tiers, products) unless proven otherwise.
    if (a.c.documentId === b.c.documentId && audience !== 'different') continue;
    const key = [a.c.passageId, b.c.passageId].sort().join('-') + a.p.predicate;
    if (seen.has(key)) continue;
    seen.add(key);
    if (audience === 'different') {
      scopeDifferences.push({ topic: a.p.predicate, summary: `${label(a.p.predicate)} differs by scope: ${fmtVal(a.p)} for ${describeScope(a.p.scope)}; ${fmtVal(b.p)} for ${describeScope(b.p.scope)}. That is a scope difference, not a contradiction.`, sides: [a, b].map((s) => ({ passageId: s.c.passageId, documentName: s.c.documentName, value: fmtVal(s.p), scope: describeScope(s.p.scope) })) });
      continue;
    }
    const bothStrong = [a, b].every((s) => STRONG_AUTH.has(s.c.authority) && !s.c.expired);
    const severity: Conflict['severity'] = bothStrong && audience === 'same' && kind !== 'condition' ? 'conflict' : 'caution';
    const why = audience === 'unclear' ? ' The sources do not make clear whether they describe the same customers.' : kind === 'condition' ? ' One statement is conditional and the other is not.' : '';
    conflicts.push({
      topic: a.p.predicate, object: a.p.subject, severity, kind,
      summary: `Sources give different ${label(a.p.predicate)}${a.p.subject ? ` for ${a.p.subject}` : ''}${a.p.event === 'after_exit' ? ' after contract end' : ''}: ${fmtVal(a.p)} ("${a.c.documentName}") vs ${fmtVal(b.p)} ("${b.c.documentName}").${why}`,
      sides: [a, b].map((s) => ({ passageId: s.c.passageId, documentName: s.c.documentName, authority: s.c.authority, value: fmtVal(s.p), sentence: s.p.text, scope: describeScope(s.p.scope), effectiveDate: s.c.effectiveDate })),
    });
  }
  // Certification claims in marketing vs policy (sentence level, beyond extracted propositions).
  if (qCats.some((c) => c === 'iso27001' || c === 'soc2' || c === 'iso_other') && !conflicts.some((c) => c.kind === 'certification')) {
    const st: { c: Candidate; s: 'positive' | 'negative'; sentence: string }[] = [];
    for (const c of candidates.filter((x) => x.authority !== 'superseded')) for (const s of splitSentences(c.text)) {
      const v = certStatus(s);
      if (v && qCats.some((cat) => categoriesIn(s).includes(cat))) st.push({ c, s: v, sentence: s });
    }
    const pos = st.find((s) => s.s === 'positive'), neg = st.find((s) => s.s === 'negative');
    if (pos && neg && pos.c.documentId !== neg.c.documentId) {
      const bothStrong = [pos, neg].every((s) => STRONG_AUTH.has(s.c.authority) && !s.c.expired);
      conflicts.push({
        topic: 'certification', object: null, severity: bothStrong ? 'conflict' : 'caution', kind: 'certification',
        summary: `Sources disagree about certification status: "${pos.c.documentName}" claims it, "${neg.c.documentName}" says it is not (yet) achieved.`,
        sides: [pos, neg].map((s) => ({ passageId: s.c.passageId, documentName: s.c.documentName, authority: s.c.authority, value: s.s === 'positive' ? 'claims certification' : 'not certified / planned', sentence: s.sentence, scope: 'scope not stated', effectiveDate: s.c.effectiveDate })),
      });
    }
  }

  /* -------------------------------------------------------- sufficiency */
  const strong = candidates.filter((c) => c.strength === 'strong');
  const weak = candidates.filter((c) => c.strength === 'weak');
  const otherScope = candidates.filter((c) => c.flags.includes('other_scope') && STRONG_AUTH.has(c.authority));
  let state: SupportState;
  const hard = conflicts.filter((c) => c.severity === 'conflict');
  if (hard.length) {
    state = 'conflicting';
    reasons.push(...hard.map((c) => c.summary));
  } else if (strong.length) {
    state = 'supported';
    reasons.push(`${strong.length} current, approved passage(s) address the question${wantsScope ? ` for ${describeScope(frame.scope)}` : ''}.`);
    if (!wantsScope && strong.every((c) => c.flags.includes('product_specific'))) {
      state = 'partial';
      reasons.push(`The supporting evidence applies only to ${[...new Set(strong.map((c) => c.scope))].join(', ')}; the project has no product scope, so confirm which product the client means.`);
    }
    // Several products in the workspace, but the evidence only affirms some of them: the answer depends on the product.
    if (!wantsScope) {
      const stmts = candidates.filter((c) => c.strength !== 'context' && STRONG_AUTH.has(c.authority) && !c.expired).flatMap((c) => (propsByPassage.get(c.passageId) ?? []).filter(matchesQuestion));
      const positive = stmts.filter((p) => p.polarity === 'positive' && p.modality === 'unconditional');
      // Only an explicitly universal statement ("all plans", "every customer") covers everyone; unscoped is not universal.
      const universal = stmts.some((p) => p.scope.universal && p.polarity === 'positive');
      for (const dim of ['products', 'tiers'] as const) {
        const known = lex[dim].length;
        const affirmed = new Set(positive.flatMap((p) => p.scope[dim]));
        // Several products/tiers exist but the evidence only affirms some of them: the answer depends on which.
        if (!universal && affirmed.size && (known > affirmed.size || positive.every((p) => p.scope[dim].length))) {
          if (known > 1 || dim === 'tiers') {
            state = 'partial';
            reasons.push(`The evidence affirms this for ${[...affirmed].join(', ')}${dim === 'tiers' ? ' (tier)' : ''} only. Confirm which ${dim === 'tiers' ? 'tier or plan' : 'product'} the client means.`);
            break;
          }
        }
      }
    }
    const narrowed = strong.flatMap((c) => c.qualification.statements).filter((st) => st.scope !== 'scope not stated' && st.scope !== 'all customers');
    if (!wantsScope && !scopeDifferences.length && narrowed.length && strong.every((c) => c.qualification.statements.length && c.qualification.statements.every((st) => st.scope !== 'scope not stated' && st.scope !== 'all customers'))) {
      state = 'partial';
      reasons.push(`The evidence is stated for ${[...new Set(narrowed.map((st) => st.scope))].join('; ')} only. Confirm the scope the client means.`);
    }
    if (!wantsScope && scopeDifferences.length) {
      state = 'partial';
      reasons.push(`The answer depends on product, tier or region: ${scopeDifferences[0]!.summary} Set the project or question scope, or answer per scope.`);
    }
    if (strong.every((c) => c.flags.includes('conditional'))) {
      state = 'partial';
      reasons.push('The evidence makes this conditional (an add-on, a requirement or a plan). Confirm the exact position.');
    } else if (strong.every((c) => c.flags.includes('qualified')) && qCats.length) {
      state = 'partial';
      reasons.push('The evidence qualifies the commitment (e.g. "planned", "not yet", "only for"). Confirm the exact position.');
    }
    const multi = (q.text.match(/\?/g) ?? []).length >= 2 || /\band (which|what|describe|explain|provide|list|name)\b/i.test(q.text);
    if (multi && strong.length === 1 && strong[0]!.keyCoverage < 0.75) { state = 'partial'; reasons.push('The question has several parts; only some appear to be covered.'); }
  } else if (otherScope.length && !weak.length) {
    state = 'insufficient';
    reasons.push(`The only approved evidence covers ${[...new Set(otherScope.flatMap((c) => c.qualification.statements.map((s) => s.scope)))].join('; ') || 'another product or tier'}, not ${describeScope(frame.scope)}. It cannot be used for this scope.`);
  } else if (weak.length) {
    const onlyHistorical = weak.every((c) => c.flags.includes('historical_answer') || c.flags.includes('expired') || c.flags.includes('superseded'));
    const onlyUnreviewed = weak.every((c) => c.flags.includes('unreviewed') || c.flags.includes('historical_answer') || c.flags.includes('expired'));
    const unstated = weak.filter((c) => c.flags.includes('scope_unstated') && STRONG_AUTH.has(c.authority) && !c.expired);
    if (onlyHistorical) {
      state = 'insufficient';
      reasons.push('Only a previous questionnaire answer or an expired document mentions this. That is not current proof.');
    } else if (onlyUnreviewed && qCats.length) {
      state = 'insufficient';
      reasons.push(`Only unreviewed material mentions this, and it involves a high-risk commitment (${qCats.map(categoryLabel).join(', ')}). It needs approved evidence.`);
    } else if (unstated.length) {
      state = 'partial';
      reasons.push(`Approved evidence exists but does not say whether it applies to ${describeScope(frame.scope)}. Confirm the scope before answering.`);
    } else {
      state = 'partial';
      reasons.push('Related passages exist but none is approved, current, applicable and specific to this question.');
    }
  } else {
    state = 'insufficient';
    reasons.push('No passage in the knowledge vault addresses this question.');
  }
  /* -------------------------------------------------------- parts and requests */
  // Topics that belong together are one part (retention questions also match deletion statements, etc.).
  const PART_GROUPS: string[][] = [['retention', 'deletion'], ['log_retention', 'audit_logs']];
  const partPreds: string[][] = [];
  let partTopics = frame.predicates.slice();
  // Generic retention wording is part of a specific retention topic when one is asked ("backups ... retention").
  if (partTopics.some((p) => p === 'log_retention' || p === 'backup_retention')) partTopics = partTopics.filter((p) => p !== 'retention' && p !== 'deletion');
  // "hosted" or "located" alone does not make data location a separate part of the question.
  if (partTopics.length > 1 && !/\b(where|which (country|countries|region)|residency|stored in|processed in|located in|location)\b/i.test(q.text)) partTopics = partTopics.filter((p) => p !== 'residency');
  // Only questions that are built from several parts ("X and Y", "X, Y", two questions) are split.
  if (!/\band\b|,|;|\?[^?]+\?/i.test(q.text)) partTopics = partTopics.slice(0, 1);
  for (const p of partTopics) {
    const g = PART_GROUPS.find((x) => x.includes(p));
    const existing = g ? partPreds.find((x) => x.some((y) => g.includes(y))) : undefined;
    if (existing) existing.push(p); else partPreds.push([p]);
  }
  const parts: QuestionPart[] = partPreds.map((preds) => {
    const supporting = strong.filter((c) => (propsByPassage.get(c.passageId) ?? []).some((pr) => preds.includes(pr.predicate) && (!wantsScope || ['applies', 'universal'].includes(scopeFit(frame.scope, pr.scope)))));
    const elsewhere = candidates.filter((c) => c.flags.includes('other_scope') && (propsByPassage.get(c.passageId) ?? []).some((pr) => preds.includes(pr.predicate)));
    return { label: label(preds[0]!), predicates: preds, status: supporting.length ? 'supported' : elsewhere.length ? 'other_scope' : 'unresolved', passageIds: supporting.map((c) => c.passageId) };
  });
  // Requested items with no structured topic ("the testing firm's name", "a certificate of deletion"): each listed
  // item must appear in a current, approved passage that addresses the question.
  if (/,|\band\b|\bincluding\b/i.test(q.text)) {
    // "including X" is a list of required items only when it lists several ("including frequency, the firm's name
    // and the date"); a single "including public holidays" qualifies the question instead.
    const incl = /\bincluding\s+([^?]+)/i.exec(q.text)?.[1] ?? '';
    const base = incl && !/,|\band\b/.test(incl) ? q.text.replace(/,?\s*including\s+[^?]+/i, '') : q.text;
    const segments = base.replace(/\?/g, '').split(/,\s*(?:and\s+)?|\s+and\s+(?:will you\s+|do you\s+|the\s+)?|\bincluding\s+|;\s*|\bif (?:yes|so),?\s*/i).map((x) => x.trim()).filter(Boolean);
    const GENERIC = new Set(['name', 'names', 'state', 'provide', 'details', 'detail', 'describe', 'explain', 'specify', 'give', 'please', 'list', 'confirm', 'indicate']);
    for (const seg of segments.slice(1)) {
      // Requests to attach or send documents are not facts the vault can evidence.
      if (/^(please\s+)?(attach|upload|enclose|provide (a|the) cop(y|ies)|send|share)\b/i.test(seg)) continue;
      const terms = keyTerms(seg).filter((t) => !GENERIC.has(t));
      if (terms.length < 2 || hasQuestionTopic(seg)) continue;
      const hit = strong.some((c) => coverage(terms, c.text + ' ' + (c.heading ?? '')) >= 0.5);
      parts.push({ label: seg.replace(/^(the|a|an|any|whether|how|what|which)\s+/i, '').replace(/[.]+$/, '').slice(0, 70), predicates: [], status: hit ? 'supported' : 'unresolved', passageIds: [] });
    }
  }
  // "All users" / "every tier" questions: a narrower statement or a named exception means the answer depends on who.
  if (frame.scope.universal && state === 'supported') {
    const stmts = candidates.filter((c) => STRONG_AUTH.has(c.authority) && !c.expired && c.authority !== 'superseded').flatMap((c) => (propsByPassage.get(c.passageId) ?? []).filter(matchesQuestion));
    const exception = stmts.find((p) => p.scopeExplicit && !p.scope.universal && (p.polarity === 'negative' || p.modality !== 'unconditional'));
    const narrowAudience = strong.every((c) => /\b(administrat\w*|admins?|privileged)\b/i.test(c.text) && !/\b(all|every) (users?|staff|employees|accounts?)\b/i.test(c.text.replace(/\bon (all|every) tiers?\b/gi, '')));
    if (exception || narrowAudience) {
      state = 'partial';
      reasons.push(exception ? `The question asks about everyone, but the evidence names an exception (${describeScope(exception.scope)}: ${fmtVal(exception)}).` : 'The question asks about all users, but the evidence covers administrators or privileged accounts only.');
    }
  }
  const requests: string[] = [];
  const covered = parts.filter((p) => p.status === 'supported');
  const missing = parts.filter((p) => p.status !== 'supported');
  if (parts.length >= 2 && covered.length && missing.length && state === 'supported') {
    state = 'partial';
    reasons.push(`The question has ${parts.length} parts; current evidence covers ${covered.map((p) => p.label).join(' and ')} but not ${missing.map((p) => p.label).join(' or ')}.`);
  }
  if (state !== 'supported') {
    const scopeText = wantsScope ? ` for ${describeScope(frame.scope)}` : '';
    if (covered.length && missing.length) {
      requests.push(`Current documentation establishes ${covered.map((p) => p.label).join(' and ')} but does not establish ${missing.map((p) => p.label).join(' or ')}${scopeText}. ${missing.map((p) => `Confirm ${p.label} with the ${ownerFor(p.predicates[0] ?? '')}`).join('; ')}.`);
    } else if (state === 'conflicting') {
      requests.push(`Sources disagree about ${[...new Set(hard.map((c) => label(c.topic)))].join(' and ')}. Ask the ${ownerFor(hard[0]?.topic ?? '')} which value is current, then update or retire the other document.`);
    } else if (missing.length) {
      for (const p of missing) requests.push(p.status === 'other_scope'
        ? `The evidence about ${p.label} covers a different product, tier or region. Confirm ${p.label}${scopeText} with the ${ownerFor(p.predicates[0] ?? '')}.`
        : `No current, approved document states ${p.label}${scopeText}. Confirm it with the ${ownerFor(p.predicates[0] ?? '')} and add the approved source to the knowledge vault.`);
    } else if (state === 'insufficient') {
      requests.push(`No current, approved document answers this question${scopeText}. Ask the responsible team for an approved source and add it to the knowledge vault.`);
    }
  }
  if (otherScope.length && state !== 'insufficient') reasons.push(`${otherScope.length} passage(s) describe another product or tier and were not used.`);
  if (scopeDifferences.length && wantsScope) reasons.push(`Scope differences noted (not conflicts): ${scopeDifferences.map((s) => s.summary).join(' ')}`);
  const cautions = conflicts.filter((c) => c.severity === 'caution');
  if (cautions.length) reasons.push(...cautions.map((c) => `Caution: ${c.summary}`));
  if (result.diagnostics.excludedByScope) reasons.push(`${result.diagnostics.excludedByScope} passage(s) from other products' documents were excluded by the project scope.`);
  return {
    state, reasons, parts, requests, categories: qCats.map((id) => ({ id, label: categoryLabel(id) })),
    scope: { asked: describeScope(frame.scope), products: frame.scope.products, tiers: frame.scope.tiers, regions: frame.scope.regions },
    predicates: frame.predicates, candidates, conflicts, scopeDifferences, diagnostics: result.diagnostics,
  };
}
