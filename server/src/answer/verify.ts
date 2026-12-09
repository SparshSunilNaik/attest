import { categoriesIn, categoryLabel, certStatus, coverage, figureIn, figures, keyTerms, QUALIFIERS, splitSentences } from './claims.ts';
import type { SupportState } from './assess.ts';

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
}

export type ClaimLabel = 'supported' | 'weak' | 'unsupported' | 'invalid_citation' | 'abstention';

export interface ClaimCheck {
  index: number;
  sentence: string;
  citations: number[];
  label: ClaimLabel;
  reasons: string[];
  categories: string[];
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

/**
 * Deterministic verification of an answer against its linked evidence. It checks citation validity,
 * lexical support, exact figures, high-risk categories and qualifiers. It cannot prove semantic truth;
 * results are explanatory flags for the human reviewer.
 */
export function verifyAnswer(input: { text: string; yesNo: string | null; questionText: string; questionType: string; evidence: EvidenceItem[]; conflicts?: { summary: string; severity: string }[] }): Verification {
  const cited = input.evidence.filter((e) => e.role !== 'context');
  const byOrd = new Map(cited.map((e) => [e.ord, e]));
  const warnings: Warning[] = [];
  const claims: ClaimCheck[] = [];
  const sentences = splitSentences(input.text);

  sentences.forEach((sentence, index) => {
    const markers = [...sentence.matchAll(CITE)].map((m) => Number(m[1]));
    const plain = sentence.replace(CITE, '').trim();
    const reasons: string[] = [];
    const cats = categoriesIn(plain);
    if (!plain || /^(yes|no|n\/a|not applicable)[.!]?$/i.test(plain)) {
      claims.push({ index, sentence, citations: markers, label: 'supported', reasons: ['Short yes/no statement; judged with the yes/no value below'], categories: [] });
      return;
    }
    // An abstention may quote the disagreeing figures ("sources disagree: A states 48 hours, B states 72 hours").
    if (ABSTAIN.test(plain) && (!figures(plain).length || /\b(disagree|conflict)/i.test(plain))) {
      claims.push({ index, sentence, citations: markers, label: 'abstention', reasons: ['States that confirmation is needed'], categories: cats });
      return;
    }
    const invalid = markers.filter((m) => !byOrd.has(m));
    if (invalid.length) {
      claims.push({ index, sentence, citations: markers, label: 'invalid_citation', reasons: [`Citation ${invalid.map((m) => `[${m}]`).join(', ')} does not resolve to a linked source passage`], categories: cats });
      warnings.push({ code: 'invalid_citation', severity: 'blocker', message: `Sentence ${index + 1} cites a source that is not linked to this answer.`, claim: index });
      return;
    }
    const pool = markers.length ? markers.map((m) => byOrd.get(m)!) : cited.filter((e) => e.role === 'cited');
    const usable = pool.filter((e) => !e.removed);
    const evidenceText = usable.map((e) => e.text).join('\n');
    let label: ClaimLabel;
    if (!usable.length) {
      label = 'unsupported';
      reasons.push(pool.length ? 'The cited source has been deleted' : 'No evidence is linked to this answer');
    } else {
      const terms = keyTerms(plain);
      const cov = coverage(terms, evidenceText);
      label = cov >= 0.5 ? 'supported' : cov >= 0.25 ? 'weak' : 'unsupported';
      reasons.push(`${Math.round(cov * 100)}% of the sentence's key terms appear in ${markers.length ? 'the cited' : 'the linked'} evidence`);
      if (!markers.length) reasons.push('No citation marker; checked against all linked evidence');
      for (const f of figures(plain)) {
        if (!figureIn(f, evidenceText)) { label = 'unsupported'; reasons.push(`The figure "${f}" does not appear in the evidence`); }
      }
      for (const c of cats) {
        if (!usable.some((e) => categoriesIn(e.text).includes(c))) { label = 'unsupported'; reasons.push(`Mentions ${categoryLabel(c)}, which the evidence does not mention`); }
      }
      const cs = certStatus(plain);
      if (cs === 'positive') {
        const evidenceStatuses = splitSentences(evidenceText).map(certStatus).filter(Boolean);
        if (!evidenceStatuses.includes('positive')) { label = 'unsupported'; reasons.push('Claims a certification or attestation that the evidence does not state as achieved'); }
        if (evidenceStatuses.includes('negative')) reasons.push('The evidence describes this certification as planned / not achieved');
      }
      const evQualified = splitSentences(evidenceText).filter((s) => coverage(terms, s) >= 0.4 && QUALIFIERS.test(s));
      if (evQualified.length && !QUALIFIERS.test(plain)) {
        if (label === 'supported') label = 'weak';
        reasons.push(`The evidence qualifies this ("${(evQualified[0]!.match(QUALIFIERS) ?? [''])[0]}"); the answer states it without the qualifier`);
      }
      if (label !== 'unsupported' && usable.every((e) => e.expired || e.authority === 'approved_response' || e.authority === 'superseded' || e.authority === 'unreviewed')) {
        label = 'weak';
        reasons.push('Only expired, superseded, unreviewed or historical-answer sources back this');
      }
    }
    if ((label === 'unsupported' || label === 'weak') && cats.length) {
      warnings.push({ code: 'unsupported_commitment', severity: label === 'unsupported' ? 'blocker' : 'caution', message: `Sentence ${index + 1} makes a ${cats.map(categoryLabel).join(' / ')} claim that the evidence does not fully support.`, claim: index });
    } else if (label === 'unsupported') {
      warnings.push({ code: 'unsupported_claim', severity: 'caution', message: `Sentence ${index + 1} is not supported by the linked evidence.`, claim: index });
    }
    claims.push({ index, sentence, citations: markers, label, reasons, categories: cats });
  });

  const factual = claims.filter((c) => c.label !== 'abstention');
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
  else if (!factual.length || factual.every((c) => c.label === 'unsupported' || c.label === 'invalid_citation')) supportState = conflicts.length ? 'conflicting' : 'insufficient';
  else if (factual.every((c) => c.label === 'supported') && !abstained) supportState = 'supported';
  else supportState = 'partial';

  if (input.questionType === 'yes_no') {
    if (!input.yesNo) warnings.push({ code: 'yes_no_missing', severity: 'caution', message: 'This is a yes/no question but no Yes/No value is selected.' });
    else if ((input.yesNo === 'yes' || input.yesNo === 'no') && supportState !== 'supported') {
      warnings.push({ code: 'yes_no_unsupported', severity: 'blocker', message: `A definite "${input.yesNo}" is selected, but the evidence is ${supportState}. Choose "Needs confirmation" or "Partially", or link evidence.` });
    }
  }
  const counts = { supported: 0, weak: 0, unsupported: 0, invalid_citation: 0, abstention: 0 } as Record<ClaimLabel, number>;
  for (const c of claims) counts[c.label]++;
  const summary = `${claims.length} statement(s): ${counts.supported} supported, ${counts.weak} weakly supported, ${counts.unsupported} unsupported${counts.invalid_citation ? `, ${counts.invalid_citation} with invalid citations` : ''}${counts.abstention ? `, ${counts.abstention} asking for confirmation` : ''}.`;
  return { supportState, claims, warnings, summary, method: 'attest-deterministic-checks@1 (lexical overlap, exact figures, risk categories, qualifiers; not semantic proof)' };
}
