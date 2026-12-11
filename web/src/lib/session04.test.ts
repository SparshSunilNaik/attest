import { describe, expect, it } from 'vitest';
import { approvalBarrier, isPlaceholder } from '../../../server/src/answer/verify.ts';
import { bucketOf, statementSummary } from './queue.ts';
import { suggest, suggestAll } from './workflow.ts';
import type { Claim, Question } from './types.ts';

const claim = (label: Claim['label'], reasonCode = 'ok', sentence = 'x'): Claim => ({ index: 0, sentence, citations: [], label, reasonCode, reasons: [], categories: [], method: 'none', props: [], checks: [] } as unknown as Claim);

describe('confirmation-only drafts are never approvable', () => {
  it('all abstentions', () => expect(isPlaceholder({ claims: ([claim('abstention')]) as never })).toBe(true));
  it('a confirmation request followed by an unsupported remark (the reviewer P0)', () => {
    expect(isPlaceholder({ claims: [claim('abstention', 'abstention', 'Confirmation needed: the incident notification period.'), claim('unsupported', 'no_evidence', 'That is not current, approved evidence.')] as never })).toBe(true);
  });
  it('a real answer that also asks a question is not a placeholder', () => {
    expect(isPlaceholder({ claims: [claim('abstention', 'abstention', 'Confirmation needed: the region.'), claim('supported')] as never })).toBe(false);
    expect(isPlaceholder({ claims: [claim('supported'), claim('abstention')] as never })).toBe(false);
  });
  it('no claims is not a placeholder (handled as no checkable statements)', () => expect(isPlaceholder({ claims: [] as never })).toBe(false));
});

describe('review queue buckets come only from stored state', () => {
  const q = (reviewState: Question['reviewState'], answer: Question['answer']) => ({ reviewState, answer } as Question);
  const a = (supportState: NonNullable<Question['answer']>['supportState'], extra: Partial<NonNullable<Question['answer']>> = {}) => ({ supportState, blockers: 0, confirmationOnly: false, scopeQuestion: false, ...extra });
  it('approved wins', () => expect(bucketOf(q('approved', a('conflicting')))).toBe('approved'));
  it('no answer is not started', () => expect(bucketOf(q('unanswered', null))).toBe('not_started'));
  it('conflict', () => expect(bucketOf(q('draft', a('conflicting')))).toBe('conflict'));
  it('missing evidence, including confirmation-only drafts', () => {
    expect(bucketOf(q('draft', a('insufficient')))).toBe('missing');
    expect(bucketOf(q('draft', a('supported', { confirmationOnly: true })))).toBe('missing');
  });
  it('scope questions, blockers and requested changes need clarification', () => {
    expect(bucketOf(q('draft', a('supported', { scopeQuestion: true })))).toBe('clarify');
    expect(bucketOf(q('draft', a('supported', { blockers: 1 })))).toBe('clarify');
    expect(bucketOf(q('revision_requested', a('supported')))).toBe('clarify');
    expect(bucketOf(q('draft', a('partial')))).toBe('clarify');
  });
  it('ready only when supported with nothing outstanding', () => expect(bucketOf(q('needs_review', a('supported')))).toBe('ready'));
  it('answers the server will refuse are never "ready"', () => {
    expect(bucketOf(q('draft', a('supported', { barrier: 'yes_no_undecided' })))).toBe('clarify');
    expect(bucketOf(q('draft', a('supported', { barrier: 'contains_team_note' })))).toBe('missing');
    expect(bucketOf(q('draft', a('supported', { barrier: 'contains_placeholder' })))).toBe('missing');
  });
});

describe('one statement summary everywhere', () => {
  it('counts facts, separates judgement, missing sources and confirmation requests', () => {
    expect(statementSummary([claim('supported'), claim('weak'), claim('unsupported'), claim('abstention'), claim('supported', 'yes_no')]))
      .toBe('1 of 3 statements backed by current evidence, 1 needs your judgement, 1 without a source, 1 request for confirmation.');
  });
  it('a draft that only asks for confirmation says so instead of "0 of 0"', () => {
    expect(statementSummary([claim('abstention')])).toBe('No factual statements to check, 1 request for confirmation.');
  });
});

describe('import suggestions (file name only; never applied silently by the tray)', () => {
  it.each([
    ['larkspur-120-question-security-review.xlsx', 'questionnaire'],
    ['Vendor Security Questionnaire 2026.xlsx', 'questionnaire'],
    ['information-security-policy.md', 'approved_policy'],
    ['customer-terms-security-schedule.md', 'approved_spec'],
    ['product-faq-draft.md', 'unreviewed'],
    ['approved-answers-2025.md', 'approved_response'],
  ])('%s → %s', (name, dest) => expect(suggest(name)?.dest).toBe(dest));
  it('unknown names get no suggestion', () => expect(suggest('notes.txt')).toBeNull());
});

describe('batch suggestions', () => {
  it('an older version in the same batch is suggested as superseded', () => {
    const [v3, v4] = suggestAll(['data-retention-policy-v3.md', 'data-retention-policy-v4.md']);
    expect(v3).toEqual({ dest: 'superseded', why: 'an older version of data-retention-policy-v4.md' });
    expect(v4?.dest).toBe('approved_policy');
  });
});

describe('approval barriers (server rule): reworded notes and placeholders are caught; ordinary prose is not', () => {
  const b = (text: string, questionType = 'long_text', yesNo: string | null = null) => approvalBarrier({ questionType, yesNo, text, claims: [] });
  it.each([
    'Note: confirmation needed from IT before sending.',
    '(Confirmation needed: the retention period.)',
    '- Confirmation needed: whether backups are encrypted.',
    'Backups are encrypted, confirmation needed from IT.',
    'Con\u00ADfirmation needed for the EU region.',
    'Please confirm with legal before sending.',
    'Pending confirmation from the security team.',
    'Internal note: check with Dave before sending.',
    'Retention is to be confirmed.',
  ])('team note: %s', (t) => expect(b(t)).toBe('contains_team_note'));
  it.each([
    'Data is deleted after <insert number> days.',
    'Contracts are signed by [Company Name].',
    'Data is deleted after XX days.',
    'FIXME: add the number.',
    'Logs are kept for ??? days.',
    'The RTO is TBD.',
  ])('placeholder: %s', (t) => expect(b(t)).toBe('contains_placeholder'));
  it.each([
    'All deletions require review by a second engineer.',
    'Confirmation is required before an account is deleted.',
    'Each deletion request needs confirmation from the account owner.',
    'Customer data is encrypted at rest with AES-256 [1].',
    'The recovery time objective is <4 hours for the XXL plan [2].',
    'We hold a SOC 2 Type II report [SOC 2] covering 2025.',
  ])('ordinary answer: %s', (t) => expect(b(t)).toBeNull());
  it('the "needs confirmation" label is refused for any question type', () => {
    expect(b('Customer data is encrypted at rest.', 'short_text', 'needs_confirmation')).toBe('yes_no_undecided');
    expect(b('Customer data is encrypted at rest.', 'yes_no', 'yes')).toBeNull();
  });
});
