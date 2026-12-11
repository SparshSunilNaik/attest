import type { Claim, Question } from './types.ts';

/** The review-by-exception queue (Session 04). Every bucket comes from stored state; nothing is a guessed confidence. */
export type Filter = 'all' | 'not_started' | 'ready' | 'missing' | 'conflict' | 'clarify' | 'approved';

export function bucketOf(q: Question): Exclude<Filter, 'all'> {
  if (q.reviewState === 'approved') return 'approved';
  if (!q.answer || q.reviewState === 'unanswered') return 'not_started';
  if (q.answer.supportState === 'conflicting') return 'conflict';
  const b = q.answer.barrier;
  if (q.answer.supportState === 'insufficient' || q.answer.confirmationOnly || b === 'not_an_answer' || b === 'contains_team_note' || b === 'contains_placeholder') return 'missing';
  if (b === 'yes_no_undecided') return 'clarify';
  if (q.answer.supportState === 'partial' || q.answer.scopeQuestion || q.answer.blockers > 0 || q.reviewState === 'revision_requested') return 'clarify';
  return 'ready';
}

/** One wording for statement counts everywhere (Studio, dialog): supported / needs review / unsupported. */
export function statementSummary(claims: Claim[]): string {
  const facts = claims.filter((c) => c.label !== 'abstention' && c.reasonCode !== 'yes_no');
  const n = (l: string) => facts.filter((c) => c.label === l).length;
  const parts = [facts.length ? `${n('supported')} of ${facts.length} statement${facts.length === 1 ? '' : 's'} backed by current evidence` : 'No factual statements to check'];
  if (n('weak')) parts.push(`${n('weak')} need${n('weak') === 1 ? 's' : ''} your judgement`);
  if (n('unsupported') + n('invalid_citation')) parts.push(`${n('unsupported') + n('invalid_citation')} without a source`);
  const asks = claims.filter((c) => c.label === 'abstention').length;
  if (asks) parts.push(`${asks} request${asks === 1 ? '' : 's'} for confirmation`);
  return `${parts.join(', ')}.`;
}
