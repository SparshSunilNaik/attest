import { categoriesIn, categoryLabel, certStatus, coverage, figureIn, figures, keyTerms, QUALIFIERS, splitSentences } from './claims.ts';
import type { SupportState } from './assess.ts';
import { tokenize, stem } from '../retrieval/query.ts';
import { buildLexicon, describeScope, emptyScope, extractPropositions, parseDurations, regionWithin, scopeFit, scopeIsEmpty, valueConsistent, type Lexicon, type Proposition, type Scope } from './propositions.ts';

export interface EvidenceItem {
  ord: number;
  passageId: number | null;
  documentName: string;
  authority: string;
  expired: boolean;
  removed: boolean;
  scope: string | null;
  text: string;
  role: 'cited' | 'conflict' | 'context';
  heading?: string | null;
}

export type ClaimLabel = 'supported' | 'weak' | 'unsupported' | 'invalid_citation' | 'abstention';
export type ReasonCode = 'ok' | 'near_verbatim' | 'lexical_only' | 'scope_mismatch' | 'scope_unverified' | 'value_mismatch' | 'value_unverified' | 'negated' | 'conditional_omitted'
  | 'certification_unsupported' | 'no_matching_statement' | 'no_evidence' | 'weak_source' | 'invalid_citation' | 'abstention' | 'yes_no' | 'qualifier_dropped' | 'category_missing' | 'answers_other_scope' | 'conflicting_sources';

/** Machine-readable view of one structured statement in a claim, for the UI's claim inspector. */
export interface PropView {
  predicate: string;
  subject: string | null;
  value: string | null;
  comparator: string;
  polarity: string;
  modality: string;
  condition: string | null;
  scope: string;
  scopeExplicit: boolean;
}

export interface EvidenceCheck {
  ord: number;
  predicate: string;
  statement: string;
  scope: string;
  /** 'narrower': the evidence states this only for a named tier/region/product; the claim does not say it is limited. */
  fit: 'applies' | 'universal' | 'other_scope' | 'unstated' | 'narrower';
  value: boolean | null;
  polarity: boolean;
  modality: boolean;
  cert: boolean | null;
  /** Value implied but not equal (e.g. claim "within 90 days", evidence "within 30 days"). */
  inexact: boolean;
  passes: boolean;
}

export interface ClaimCheck {
  index: number;
  sentence: string;
  citations: number[];
  label: ClaimLabel;
  reasonCode: ReasonCode;
  reasons: string[];
  categories: string[];
  /** 'structured' when propositions were matched field by field; 'lexical' when only wording could be compared. */
  method: 'structured' | 'lexical' | 'none';
  props: PropView[];
  checks: EvidenceCheck[];
  /** Evidence ordinals that actually support this claim (empty when unsupported). */
  supportedBy: number[];
  limitations: string[];
}

export interface Warning {
  code: string;
  severity: 'blocker' | 'caution' | 'info';
  message: string;
  claim?: number;
}

export interface Verification {
  supportState: SupportState;
  claims: ClaimCheck[];
  warnings: Warning[];
  summary: string;
  method: string;
}

const ABSTAIN = /\b(confirmation (is )?(needed|required)|needs? confirmation|cannot (currently )?confirm|unable to confirm|not (able|possible) to confirm|to be confirmed|TBC|no (current )?evidence|requires? (human |further )?(review|confirmation)|sources disagree)\b/i;
const CITE = /\[(\d{1,2})\]/g;
const STRONG_AUTH = new Set(['approved_policy', 'approved_spec']);

const view = (p: Proposition): PropView => ({
  predicate: p.predicate, subject: p.subject, value: p.value === null ? null : `${p.value}${p.unit && p.unit !== 'frequency' && p.unit !== 'region' && p.unit !== 'tls' && p.unit !== '%' ? ` ${p.unit}` : p.unit === '%' ? '%' : ''}`,
  comparator: p.comparator, polarity: p.polarity, modality: p.modality, condition: p.condition, scope: describeScope(p.scope), scopeExplicit: p.scopeExplicit,
});

const family = (p: string) => (p === 'retention' || p === 'deletion' ? 'retention*' : p);
const samePredicate = (a: Proposition, b: Proposition) => a.predicate === b.predicate || (family(a.predicate) === family(b.predicate) && a.event === b.event);

/** Certification claims: a "Type II" or "certified" claim needs evidence that the same thing was achieved. */
function certOk(claim: Proposition, ev: Proposition): boolean | null {
  if (!claim.predicate.startsWith('cert:')) return null;
  const achieved = (c: Proposition) => c.cert === 'certified' || c.cert === 'type1' || c.cert === 'type2';
  if (claim.polarity === 'negative' || claim.cert === 'not_certified' || claim.cert === 'planned' || claim.cert === 'in_progress') {
    return ev.cert === claim.cert || (ev.polarity === 'negative' && claim.polarity === 'negative') || (!achieved(ev) && ev.cert !== null);
  }
  if (!achieved(ev)) return false;
  if (claim.value === 'Type II' && !(ev.cert === 'type2' || ev.value === 'Type II')) return false;
  if (claim.value === 'Type I' && ev.cert === 'type2') return true;
  return true;
}

/** Data-location values: every place the claim names must be (or contain) a place the evidence names. */
function regionValueConsistent(claim: Proposition, ev: Proposition): boolean {
  const split = (v: unknown) => String(v ?? '').split(/,\s*/).filter(Boolean);
  const c = split(claim.value), e = split(ev.value);
  return c.length > 0 && c.every((x) => e.some((y) => regionWithin(y, x)));
}

function checkProp(claim: Proposition, ev: Proposition, ord: number, multiProduct: boolean): EvidenceCheck {
  // A claim about everyone ("all products", "all customers") needs evidence that is itself universal.
  const evNamed = ev.scope.products.length + ev.scope.tiers.length + ev.scope.regions.length;
  // An unscoped claim backed only by a statement made for a specific tier, region (or, with several products,
  // product) generalises it: that needs review rather than counting as support.
  const evNarrow = ev.scopeExplicit && !ev.scope.universal && (ev.scope.tiers.length > 0 || ev.scope.regions.length > 0 || (multiProduct && ev.scope.products.length > 0));
  const fit: EvidenceCheck['fit'] = claim.scope.universal && !claim.scope.products.length && !claim.scope.tiers.length && !claim.scope.regions.length
    ? (ev.scope.universal ? 'universal' : evNamed ? 'other_scope' : 'unstated')
    : scopeIsEmpty(claim.scope) ? (evNarrow ? 'narrower' : 'applies')
    // "on every tier" with a named product: a statement for one tier or region still cannot prove it.
    : claim.scope.universal && !ev.scope.universal && (ev.scope.tiers.length > 0 || ev.scope.regions.length > 0) && ev.scopeExplicit ? 'other_scope'
    : scopeFit(claim.scope, ev.scope);
  const value = claim.norm === null ? null : ev.norm === null ? null : claim.unit === 'region' && ev.unit === 'region' ? regionValueConsistent(claim, ev) : valueConsistent(claim, ev);
  const polarity = claim.polarity === ev.polarity || (claim.predicate.startsWith('cert:') && certOk(claim, ev) === true);
  const modality = !(claim.modality === 'unconditional' && ['addon', 'conditional', 'planned', 'optional'].includes(ev.modality));
  const cert = certOk(claim, ev);
  const passes = (fit === 'applies' || fit === 'universal') && polarity && modality && value !== false && cert !== false && !(claim.norm !== null && ev.norm === null);
  const inexact = value === true && typeof claim.norm === 'number' && typeof ev.norm === 'number' && Math.abs(claim.norm - ev.norm) > Math.max(1e-6, Math.abs(ev.norm) * 0.015);
  return { ord, predicate: ev.predicate, statement: ev.text.slice(0, 220), scope: describeScope(ev.scope), fit, value, polarity, modality, cert, inexact, passes };
}

function judgeProp(claim: Proposition, checks: EvidenceCheck[]): { label: ClaimLabel; code: ReasonCode; reason: string } {
  if (!checks.length) return { label: 'unsupported', code: 'no_matching_statement', reason: `No cited passage makes a statement about ${claim.predicate.replace(/_/g, ' ')}` };
  if (checks.some((c) => c.passes && !c.inexact)) return { label: 'supported', code: 'ok', reason: `Matches a cited statement field by field (${claim.predicate.replace(/_/g, ' ')})` };
  if (checks.some((c) => c.passes)) return { label: 'weak', code: 'value_mismatch', reason: `Logically implied by the evidence but states a different value than the committed one (${checks.filter((c) => c.passes).map((c) => c.statement.slice(0, 70)).join(' / ')}). Quote the committed value.` };
  // Explain the most informative failure. Order: negation, scope, value, condition, certification, unverifiable.
  const inScope = checks.filter((c) => c.fit === 'applies' || c.fit === 'universal' || c.fit === 'narrower');
  if (inScope.some((c) => !c.polarity)) return { label: 'unsupported', code: 'negated', reason: 'The cited evidence states the opposite' };
  if (checks.every((c) => c.fit === 'other_scope')) return { label: 'unsupported', code: 'scope_mismatch', reason: `The evidence applies to ${[...new Set(checks.map((c) => c.scope))].join('; ')}, not to ${describeScope(claim.scope)}` };
  if (checks.some((c) => c.fit === 'narrower' && c.polarity && c.modality && c.value !== false && c.cert !== false)) {
    return { label: 'weak', code: 'scope_unverified', reason: `The evidence states this only for ${[...new Set(checks.filter((c) => c.fit === 'narrower').map((c) => c.scope))].join('; ')}; the answer does not say which customers it applies to` };
  }
  if (inScope.some((c) => c.value === false)) return { label: 'unsupported', code: 'value_mismatch', reason: `The value or unit differs from the evidence (${claim.value ?? '?'} ${claim.unit ?? ''} vs ${inScope.filter((c) => c.value === false).map((c) => c.statement.slice(0, 60)).join(' / ')})` };
  if (inScope.some((c) => !c.modality)) return { label: 'unsupported', code: 'conditional_omitted', reason: 'The evidence makes this conditional (an add-on, a requirement or a plan); the answer states it unconditionally' };
  if (inScope.some((c) => c.cert === false)) return { label: 'unsupported', code: 'certification_unsupported', reason: 'The evidence does not show this certification or report as achieved' };
  if (checks.some((c) => c.fit === 'unstated' && c.polarity && c.modality && c.value !== false && c.cert !== false)) {
    return { label: 'weak', code: 'scope_unverified', reason: `The evidence does not say whether it applies to ${describeScope(claim.scope)}; missing scope is not assumed universal` };
  }
  if (inScope.some((c) => c.value === null && claim.norm !== null)) return { label: 'weak', code: 'value_unverified', reason: 'The evidence discusses this but states no comparable value' };
  return { label: 'unsupported', code: 'no_matching_statement', reason: 'No cited statement matches this claim' };
}

const RANK: Record<ClaimLabel, number> = { supported: 3, weak: 2, unsupported: 1, invalid_citation: 0, abstention: 4 };

/** Near-verbatim: (almost) all content words present AND most word pairs appear in the same order in the evidence. */
function nearVerbatim(sentence: string, evidence: string): boolean {
  const s = tokenize(sentence).map(stem);
  const e = tokenize(evidence).map(stem);
  if (s.length < 3) return false;
  const pairs = new Set<string>();
  for (let i = 0; i < e.length - 1; i++) pairs.add(`${e[i]} ${e[i + 1]}`);
  let hit = 0;
  for (let i = 0; i < s.length - 1; i++) if (pairs.has(`${s[i]} ${s[i + 1]}`)) hit++;
  return hit / Math.max(1, s.length - 1) >= 0.7;
}

/** A revision that only asks for confirmation ("Confirmation needed: …") is a note to the team, not an answer. */
export const isPlaceholder = (v: Pick<Verification, 'claims'>) => v.claims.length > 0 && (
  // Every sentence asks for confirmation and at least one is in note form ("Confirmation needed …"). An ordinary
  // sentence such as "Confirmation is required before an account is deleted." is not a note (Session 04 review).
  (v.claims.every((c) => c.label === 'abstention') && v.claims.some((c) => NOTE_FORM.test(c.sentence)))
  // Attest's own "Confirmation needed: …" note, even when it runs on into further sentences, is not an answer
  // unless some statement in it is actually supported.
  || (v.claims[0]!.label === 'abstention' && /^\s*confirmation needed\b/i.test(v.claims[0]!.sentence) && !v.claims.some((c) => c.label === 'supported')));
const NOTE_FORM = /^\s*(confirmation (is )?(needed|pending)\b|confirmation required\s*:|needs confirmation\s*[:.]|tbc\b|to be confirmed\b)/i;

/**
 * Things that can never be approved, whatever is acknowledged (Session 04 review P0s). Enforced by the decision
 * endpoint; the UI and the scripts that approve use the same function.
 * - not_an_answer: only asks for confirmation (isPlaceholder).
 * - yes_no_undecided: a Yes/No question whose choice is still "needs confirmation" (the client would see that label).
 * - contains_team_note: a sentence that is Attest's own note to the team ("Confirmation needed: …", "To be confirmed").
 * - contains_placeholder: placeholder text such as TBD, TODO, [insert …] or lorem ipsum.
 */
export type ApprovalBarrier = 'not_an_answer' | 'yes_no_undecided' | 'contains_team_note' | 'contains_placeholder';
// Text is checked after normalising: compatibility forms, invisible and combining characters removed, common
// look-alike letters and brackets mapped to ASCII, whitespace collapsed.
const LOOKALIKE: Record<string, string> = { 'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', '‹': '<', '›': '>', '〈': '<', '〉': '>', '⟨': '<', '⟩': '>', '«': '<', '»': '>', '×': 'x', '［': '[', '］': ']', '｛': '{', '｝': '}', 'І': 'I', 'і': 'i', 'Ј': 'J', 'Ѕ': 'S', 'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T', 'Υ': 'Y', 'Χ': 'X', 'ο': 'o' };
export const normaliseForChecks = (t: string) => t.normalize('NFKD').replace(/[\p{Cf}\p{Mn}᠎͏]/gu, '').replace(/[^\x00-\x7F]/g, (c) => LOOKALIKE[c] ?? c).replace(/\s+/g, ' ');
// Certain: Attest's own note phrasing and unmistakable placeholders. Never approvable.
const NOTE_CERTAIN = /\b(confirmation (is )?(needed|pending)|pending confirmation|awaiting confirmation|to be confirmed|not yet confirmed|needs? to (be )?confirm(ed)? with)\b|\b(internal note|note to (self|team|reviewers?)|notes? for (the )?(reviewers?|team))\s*(:|\s[-–—])/i;
const PLACEHOLDER_CERTAIN = /(?<![a-z])(t\.? ?b\.? ?[dc]\.?|todo|fixme)s?(?![a-z])|\blorem ipsum\b|[[<{(]\s*(insert|add|enter|fill in|placeholder|tbd|tbc|todo)\b/i;
// Likely: needs an explicit acknowledgement in the review dialog, never one click (ordinary prose can match these).
const POSSIBLE_NOTE: RegExp[] = [
  /\bneeds? confirmation\b/i, /\bplease (confirm|check|verify)\b/i, /\b([Cc]heck|[Cc]onfirm|[Vv]erify|[Aa]sk) with [A-Z][a-z]+/, /\binternal\s*:/i,
  /\bpending sign-?off\b/i, /\bto be (determined|advised|announced)\b/i, /\bTBA\b/, /\[[A-Za-z][A-Za-z .'-]*\]/, /<\s*[A-Za-z][^<>]{0,40}>/,
  /\{\{?[A-Za-z][^{}]{0,40}\}\}?/, /(?<![0-9a-z])x{2,}(?![a-z])/i, /\?{2,}/,
];
/** Phrases that look like a placeholder or a note to the team but might be meant for the client. */
export function possibleNotes(text: string): string[] {
  const t = normaliseForChecks(text);
  const out: string[] = [];
  for (const re of POSSIBLE_NOTE) { const m = re.exec(t); if (m) out.push(t.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20).trim()); }
  return [...new Set(out)].slice(0, 5);
}
/** Which certain rule matched: Attest-style notes, or placeholders (TBD/TODO/[insert …]). */
export function certainKind(text: string): 'note' | 'placeholder' | null {
  const t = normaliseForChecks(text);
  return NOTE_CERTAIN.test(t) ? 'note' : PLACEHOLDER_CERTAIN.test(t) ? 'placeholder' : null;
}
/** The same conservative policy for any other text that can reach a client file: certain, likely or clean. */
export function noteLevel(text: string): 'certain' | 'likely' | null {
  const t = normaliseForChecks(text);
  if (NOTE_CERTAIN.test(t) || PLACEHOLDER_CERTAIN.test(t)) return 'certain';
  return possibleNotes(text).length ? 'likely' : null;
}
/** Approving text with possible notes or placeholders needs this explicit acknowledgement. */
export const ACK_POSSIBLE_NOTE = 'possible_note';
export const BARRIER_TEXT: Record<ApprovalBarrier, string> = {
  not_an_answer: 'This revision only asks for confirmation; it is a note to your team, not an answer for the client. Write or draft an answer first.',
  yes_no_undecided: 'Choose Yes, No or Partial before approving: the client sees that choice.',
  contains_team_note: 'This revision still contains a note for your team (such as "Confirmation needed …"). It would be sent to the client: remove it or replace it with the answer before approving.',
  contains_placeholder: 'This revision contains placeholder text (such as TBD, TODO or [insert …]). Replace it before approving.',
};
export function approvalBarrier(input: { questionType: string; yesNo: string | null; text: string; claims: Verification['claims'] }): ApprovalBarrier | null {
  if (isPlaceholder(input)) return 'not_an_answer';
  // The "needs confirmation" label is never sent, whatever the question type says now (types can change after drafting).
  if ((input.questionType === 'yes_no' && !['yes', 'no', 'partial'].includes(input.yesNo ?? '')) || input.yesNo === 'needs_confirmation') return 'yes_no_undecided';
  const text = normaliseForChecks(input.text);
  if (NOTE_CERTAIN.test(text)) return 'contains_team_note';
  if (PLACEHOLDER_CERTAIN.test(text)) return 'contains_placeholder';
  return null;
}
/** Approving a revision whose overall support is not "supported" needs this explicit acknowledgement as well. */
export const ACK_NOT_FULLY_SUPPORTED = 'not_fully_supported';

export interface VerifyInput {
  text: string;
  yesNo: string | null;
  questionText: string;
  questionType: string;
  evidence: EvidenceItem[];
  conflicts?: { summary: string; severity: string }[];
  lex?: Lexicon;
  /** Scope the question asks about (product/tier/region); answers inherit it when they do not state one. */
  questionScope?: Scope;
}

/**
 * Structured verification of an answer against its linked evidence. Statements about security controls,
 * retention, residency, SLAs, recovery objectives, deadlines, capabilities, tiers and certifications are compared
 * field by field (scope, polarity, condition, value and unit, certification status). Other sentences can only be
 * "near-verbatim" or "shares wording". This is deterministic checking, not natural-language entailment.
 */
export function verifyAnswer(input: VerifyInput): Verification {
  const lex = input.lex ?? buildLexicon({ texts: input.evidence.map((e) => e.text) });
  const qScope = input.questionScope ?? emptyScope();
  const cited = input.evidence.filter((e) => e.role !== 'context');
  const byOrd = new Map(cited.map((e) => [e.ord, e]));
  const evProps = new Map<number, Proposition[]>(cited.filter((e) => !e.removed).map((e) => [e.ord, extractPropositions(e.text, { lex, inheritedScope: e.scope ? { ...emptyScope(), products: [e.scope] } : null })]));
  const warnings: Warning[] = [];
  const claims: ClaimCheck[] = [];
  const base = (index: number, sentence: string, citations: number[], categories: string[]): Omit<ClaimCheck, 'label' | 'reasonCode' | 'reasons'> => ({ index, sentence, citations, categories, method: 'none', props: [], checks: [], supportedBy: [], limitations: [] });

  splitSentences(input.text).forEach((sentence, index) => {
    const markers = [...sentence.matchAll(CITE)].map((m) => Number(m[1]));
    const plain = sentence.replace(CITE, '').trim();
    const cats = categoriesIn(plain);
    if (!plain || /^(yes|no|n\/a|not applicable|partially)[.!]?$/i.test(plain)) {
      claims.push({ ...base(index, sentence, markers, []), label: 'supported', reasonCode: 'yes_no', reasons: ['Short yes/no statement; judged with the yes/no value'] });
      return;
    }
    if (ABSTAIN.test(plain) && (!figures(plain).length || /\b(disagree|conflict)/i.test(plain))) {
      claims.push({ ...base(index, sentence, markers, cats), label: 'abstention', reasonCode: 'abstention', reasons: ['States that confirmation is needed'] });
      return;
    }
    const invalid = markers.filter((m) => !byOrd.has(m));
    if (invalid.length) {
      claims.push({ ...base(index, sentence, markers, cats), label: 'invalid_citation', reasonCode: 'invalid_citation', reasons: [`Citation ${invalid.map((m) => `[${m}]`).join(', ')} does not resolve to a linked source passage`] });
      warnings.push({ code: 'invalid_citation', severity: 'blocker', message: `Sentence ${index + 1} cites a source that is not linked to this answer.`, claim: index });
      return;
    }
    const pool = markers.length ? markers.map((m) => byOrd.get(m)!) : cited.filter((e) => e.role === 'cited');
    const usable = pool.filter((e) => !e.removed);
    const evidenceText = usable.map((e) => e.text).join('\n');
    const limitations: string[] = [];
    if (!markers.length && usable.length) limitations.push('No citation marker: checked against all linked evidence.');
    if (!usable.length) {
      claims.push({ ...base(index, sentence, markers, cats), label: 'unsupported', reasonCode: 'no_evidence', reasons: [pool.length ? 'The cited source has been deleted or replaced' : 'No evidence is linked to this answer'], limitations });
      if (cats.length) warnings.push({ code: 'unsupported_commitment', severity: 'blocker', message: `Sentence ${index + 1} makes a ${cats.map(categoryLabel).join(' / ')} claim with no linked evidence.`, claim: index });
      else warnings.push({ code: 'unsupported_claim', severity: 'caution', message: `Sentence ${index + 1} has no linked evidence.`, claim: index });
      return;
    }

    // The answer speaks to the question's scope unless the sentence names its own.
    const claimProps = extractPropositions(plain, { lex, inheritedScope: scopeIsEmpty(qScope) ? null : qScope });
    let label: ClaimLabel;
    let code: ReasonCode;
    const reasons: string[] = [];
    let method: ClaimCheck['method'];
    const checks: EvidenceCheck[] = [];
    const supportedBy = new Set<number>();

    if (claimProps.length) {
      method = 'structured';
      let worst: { label: ClaimLabel; code: ReasonCode; reason: string } | null = null;
      for (const cp of claimProps) {
        const cs: EvidenceCheck[] = [];
        for (const e of usable) for (const ep of evProps.get(e.ord) ?? []) if (samePredicate(cp, ep) && (!cp.subject || !ep.subject || cp.subject === ep.subject || ep.subject === 'customer data')) cs.push(checkProp(cp, ep, e.ord, lex.products.length > 1));
        checks.push(...cs);
        for (const c of cs) if (c.passes && !c.inexact) supportedBy.add(c.ord);
        const j = judgeProp(cp, cs);
        if (!worst || RANK[j.label] < RANK[worst.label]) worst = j;
      }
      label = worst!.label; code = worst!.code; reasons.push(worst!.reason);
      if (label === 'supported') {
        for (const cp of claimProps) {
          const same = checks.filter((c) => c.predicate === cp.predicate);
          // Another current, approved source for the same audience states a different value: the sources conflict.
          const contra = same.filter((c) => (c.fit === 'applies' || c.fit === 'universal') && c.value === false && c.polarity && STRONG_AUTH.has(byOrd.get(c.ord)?.authority ?? '') && !byOrd.get(c.ord)?.expired);
          if (contra.length && same.some((c) => c.passes)) {
            label = 'unsupported'; code = 'conflicting_sources';
            reasons.push(`Another current, approved source states a different value (${contra.map((c) => c.statement.slice(0, 80)).join(' / ')}). Resolve the conflict before stating either.`);
            break;
          }
          // "Every user / every tier": a named exception in the cited evidence (a tier, region or product where it is
          // optional, conditional, different or not offered) contradicts the universal claim.
          if (cp.scope.universal) {
            const exceptions = same.filter((c) => !c.passes && c.fit === 'other_scope' && (c.value === false || !c.polarity || !c.modality));
            if (exceptions.length) {
              label = 'unsupported'; code = 'scope_mismatch';
              reasons.push(`The claim says this applies to everyone, but the evidence names an exception (${exceptions.map((c) => `${c.scope}: ${c.statement.slice(0, 70)}`).join(' / ')}).`);
              break;
            }
          }
        }
      }
      // Population: "all users" is not established by a statement about administrators or privileged accounts only.
      if ((label === 'supported' || label === 'weak') && /\b(every|all|each) (users?|staff|employees|accounts?|people|members|personnel)\b/i.test(plain)) {
        const supportText = usable.filter((e) => supportedBy.size === 0 || supportedBy.has(e.ord)).map((e) => e.text).join(' ');
        if (/\b(administrat\w*|admins?|privileged|engineering staff|operators?)\b/i.test(supportText) && !/\b(every|all|each) (users?|staff|employees|accounts?|people|members|personnel)\b/i.test(supportText)) {
          label = 'unsupported'; code = 'scope_mismatch';
          reasons.push('The evidence states this for administrators or privileged accounts only, not for every user');
        }
      }
      // Presence-only statements ("audit logs are available") confirm that something exists, not its attributes
      // ("immutable and cryptographically signed"). Extra details must also appear in the supporting passage.
      if (label === 'supported' && claimProps.every((p) => p.norm === null && p.cert === null)) {
        const supportText = usable.filter((e) => supportedBy.has(e.ord)).map((e) => e.text).join(' ');
        const cov = coverage(keyTerms(plain), supportText);
        if (cov < 0.6) { label = 'weak'; code = 'lexical_only'; reasons.push(`The evidence confirms the ${claimProps[0]!.predicate.replace(/_/g, ' ')} capability but not all stated details (${Math.round(cov * 100)}% of key terms present)`); }
      }
      // An explicitly scoped statement that is not about the scope the question asks for is answering something else.
      if (!scopeIsEmpty(qScope)) for (const cp of claimProps) if (cp.scopeExplicit && scopeFit(qScope, cp.scope) === 'other_scope') {
        label = 'unsupported'; code = 'answers_other_scope';
        reasons.push(`This statement is about ${describeScope(cp.scope)}, but the question asks about ${describeScope(qScope)}`);
      }
      if (cats.length && claimProps.every((p) => !p.predicate.startsWith('cert:')) && cats.some((c) => c.startsWith('soc') || c.startsWith('iso'))) {
        label = 'unsupported'; code = 'certification_unsupported'; reasons.push('Mentions a certification that was not checked structurally');
      }
    } else {
      method = 'lexical';
      const terms = keyTerms(plain);
      const cov = coverage(terms, evidenceText);
      reasons.push(`${Math.round(cov * 100)}% of the sentence's key terms appear in the evidence`);
      if (nearVerbatim(plain, evidenceText) && cov >= 0.8) { label = 'supported'; code = 'near_verbatim'; reasons.push('Near-verbatim to a cited passage'); for (const e of usable) if (nearVerbatim(plain, e.text)) supportedBy.add(e.ord); }
      else if (cov >= 0.5) { label = 'weak'; code = 'lexical_only'; reasons.push('Shares wording with the evidence; its meaning was not verified structurally'); }
      else { label = 'unsupported'; code = 'no_matching_statement'; reasons.push('The evidence does not discuss this'); }
      limitations.push('No structured statement recognised in this sentence: only wording could be compared.');
      // Durations are compared with their units ("240 minutes" equals "4 hours"; "30 hours" is not "30 days").
      const claimDur = parseDurations(plain);
      const evDur = parseDurations(evidenceText);
      for (const d of claimDur) {
        if (!evDur.some((e) => Math.abs(e.hours - d.hours) <= Math.max(1e-6, e.hours * 0.015))) { label = 'unsupported'; code = 'value_mismatch'; reasons.push(`"${d.raw}" does not match any period stated in the evidence${evDur.length ? ` (${evDur.map((e) => e.raw).join(', ')})` : ''}`); }
      }
      const durationText = new Set(claimDur.map((d) => String(d.value)));
      for (const f of figures(plain)) if (!durationText.has(f) && !figureIn(f, evidenceText)) { label = 'unsupported'; code = 'value_mismatch'; reasons.push(`The figure "${f}" does not appear in the evidence`); }
      for (const c of cats) if (!usable.some((e) => categoriesIn(e.text).includes(c))) { label = 'unsupported'; code = 'category_missing'; reasons.push(`Mentions ${categoryLabel(c)}, which the evidence does not mention`); }
      if (certStatus(plain) === 'positive' && !splitSentences(evidenceText).map(certStatus).includes('positive')) { label = 'unsupported'; code = 'certification_unsupported'; reasons.push('Claims a certification the evidence does not state as achieved'); }
      const evQualified = splitSentences(evidenceText).filter((s) => coverage(terms, s) >= 0.4 && QUALIFIERS.test(s));
      if (label === 'supported' && evQualified.length && !QUALIFIERS.test(plain)) { label = 'weak'; code = 'qualifier_dropped'; reasons.push(`The evidence qualifies this ("${(evQualified[0]!.match(QUALIFIERS) ?? [''])[0]}"); the answer drops the qualifier`); }
    }
    // An "only" restriction in the supporting passage ("the sandbox environment only") must survive in the answer.
    if (label === 'supported') {
      const support = usable.filter((e) => supportedBy.size === 0 || supportedBy.has(e.ord)).map((e) => e.text).join(' ');
      for (const sent of splitSentences(support)) {
        if (coverage(keyTerms(plain), sent) < 0.4) continue;
        const m = /\b(?:the )?([a-z][a-z-]{2,}) (?:environment|region|tier|plan|product|edition|site|data cent(?:er|re))? ?only\b|\bonly (?:in|on|for|to|within) (?:the )?([a-z][a-z-]{2,})/i.exec(sent);
        const word = (m?.[1] ?? m?.[2])?.toLowerCase();
        if (word && !['is', 'are', 'be', 'and', 'the', 'not', 'one', 'used', 'available', 'customers', 'users'].includes(word) && !plain.toLowerCase().includes(word)) {
          label = 'unsupported'; code = 'qualifier_dropped';
          reasons.push(`The evidence limits this to "${word}" only; the answer does not`);
          break;
        }
      }
    }
    if (label === 'supported' && [...supportedBy].length && [...supportedBy].every((o) => { const e = byOrd.get(o)!; return e.expired || !STRONG_AUTH.has(e.authority); })) {
      label = 'weak'; code = 'weak_source'; reasons.push('Only expired, superseded, unreviewed or historical-answer sources back this');
    }
    if (label === 'supported' && !supportedBy.size && method === 'lexical') for (const e of usable) supportedBy.add(e.ord);
    if ((label === 'unsupported' || label === 'weak') && (cats.length || method === 'structured')) {
      // A certification backed only by unreviewed, historical or expired text must be confirmed before approval.
      const certOnWeakSource = code === 'weak_source' && cats.some((c) => c.startsWith('soc') || c.startsWith('iso'));
      warnings.push({ code: 'unsupported_commitment', severity: label === 'unsupported' || certOnWeakSource ? 'blocker' : 'caution', message: `Sentence ${index + 1}: ${reasons[reasons.length - 1]}.`, claim: index });
    } else if (label === 'unsupported') {
      warnings.push({ code: 'unsupported_claim', severity: 'caution', message: `Sentence ${index + 1} is not supported by the linked evidence.`, claim: index });
    }
    claims.push({ index, sentence, citations: markers, label, reasonCode: code, reasons, categories: cats, method, props: claimProps.map(view), checks: checks.slice(0, 12), supportedBy: [...supportedBy].sort((a, b) => a - b), limitations });
  });

  const factual = claims.filter((c) => c.label !== 'abstention' && c.reasonCode !== 'yes_no');
  const abstained = claims.some((c) => c.label === 'abstention');
  const removed = input.evidence.filter((e) => e.removed);
  if (removed.length) warnings.push({ code: 'source_removed', severity: 'caution', message: `${removed.length} linked source passage(s) were deleted or replaced; the stored quotes remain for audit.` });
  for (const e of cited) {
    if (e.expired) warnings.push({ code: 'expired_source', severity: 'caution', message: `"${e.documentName}" is past its review date.` });
    if (e.authority === 'approved_response') warnings.push({ code: 'historical_source', severity: 'caution', message: `"${e.documentName}" is a previous questionnaire answer, not current proof.` });
    if (e.authority === 'unreviewed') warnings.push({ code: 'unreviewed_source', severity: 'info', message: `"${e.documentName}" has not been approved as a source.` });
  }
  const conflicts = (input.conflicts ?? []).filter((c) => c.severity === 'conflict');
  const mentionsConflict = /\b(disagree|conflict|inconsistent|differ)/i.test(input.text) || abstained;
  if (conflicts.length && !mentionsConflict) warnings.push({ code: 'unaddressed_conflict', severity: 'blocker', message: 'The evidence conflicts and the answer does not acknowledge it. Resolve the conflict before approving.' });

  let supportState: SupportState;
  if (conflicts.length && !mentionsConflict) supportState = 'conflicting';
  else if (!factual.length) supportState = conflicts.length ? 'conflicting' : abstained ? 'insufficient' : 'insufficient';
  else if (factual.every((c) => c.label === 'unsupported' || c.label === 'invalid_citation')) supportState = 'insufficient';
  else if (factual.every((c) => c.label === 'supported') && !abstained) supportState = 'supported';
  else supportState = 'partial';

  if (input.questionType === 'yes_no') {
    if (!input.yesNo) warnings.push({ code: 'yes_no_missing', severity: 'caution', message: 'This is a yes/no question but no Yes/No value is selected.' });
    else if ((input.yesNo === 'yes' || input.yesNo === 'no') && supportState !== 'supported') {
      warnings.push({ code: 'yes_no_unsupported', severity: 'blocker', message: `A definite "${input.yesNo}" is selected, but the evidence is ${supportState}. Choose "Needs confirmation" or "Partially", or link evidence.` });
    }
  }
  if (factual.some((c) => c.method === 'lexical')) warnings.push({ code: 'lexical_limitation', severity: 'info', message: 'Some sentences contain no recognised structured statement, so only their wording could be compared with the evidence.' });
  const counts = { supported: 0, weak: 0, unsupported: 0, invalid_citation: 0, abstention: 0 } as Record<ClaimLabel, number>;
  for (const c of claims) counts[c.label]++;
  const summary = `${claims.length} statement(s): ${counts.supported} supported, ${counts.weak} need review, ${counts.unsupported} unsupported${counts.invalid_citation ? `, ${counts.invalid_citation} with invalid citations` : ''}${counts.abstention ? `, ${counts.abstention} asking for confirmation` : ''}.`;
  return { supportState, claims, warnings, summary, method: 'attest-structured-checks@2: scope, polarity, condition, value/unit, certification status; wording comparison where no structured statement is recognised. Deterministic, not natural-language entailment.' };
}
