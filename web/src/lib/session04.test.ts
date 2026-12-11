import { describe, expect, it } from 'vitest';
import { approvalBarrier, isPlaceholder, possibleNotes } from '../../../server/src/answer/verify.ts';
import { bucketOf, statementSummary } from './queue.ts';
import { suggest, suggestAll } from './workflow.ts';
import type { Claim, Question } from './types.ts';

const claim = (label: Claim['label'], reasonCode = 'ok', sentence = 'x'): Claim => ({ index: 0, sentence, citations: [], label, reasonCode, reasons: [], categories: [], method: 'none', props: [], checks: [] } as unknown as Claim);

describe('confirmation-only drafts are never approvable', () => {
  it('all abstentions in note form', () => expect(isPlaceholder({ claims: ([claim('abstention', 'abstention', 'Confirmation needed: the retention period.')]) as never })).toBe(true));
  it('an ordinary sentence the verifier reads as a request is not a note', () => expect(isPlaceholder({ claims: ([claim('abstention', 'abstention', 'Confirmation is required before an account is deleted.')]) as never })).toBe(false));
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

describe('approval barriers (server rule): certain notes and placeholders are refused; likely ones need an explicit acknowledgement; ordinary prose passes', () => {
  const b = (text: string, questionType = 'long_text', yesNo: string | null = null) => approvalBarrier({ questionType, yesNo, text, claims: [] });
  it.each([
    'Note: confirmation needed from IT before sending.',
    '(Confirmation needed: the retention period.)',
    '- Confirmation needed: whether backups are encrypted.',
    'Backups are encrypted, confirmation needed from IT.',
    'Con­firmation needed for the EU region.',
    'Pending confirmation from the security team.',
    'Awaiting confirmation from Dana.',
    'Retention is to be confirmed.',
    'Retention is To\nbe confirmed.',
    'Not yet confirmed.',
    'Need to confirm with security team.',
    'Internal note: check with Dave before sending.',
    'Note for reviewer: verify MFA.',
  ])('team note (refused): %s', (t) => expect(b(t)).toBe('contains_team_note'));
  it.each([
    'The RTO is TBD.', 'The RTO is tbd.', 'The RTO is _TBD_.', 'Several TBDs remain.', 'The RTO is T.B.D.', 'todo: add MFA detail', 'Fixme.', 'Lorem ipsum dolor.',
    'Data is deleted after <insert number> days.', 'Signed on [Insert date here].', 'Signed on {insert date}.',
    'The RTO is T⁡BD.', 'The RTO is T‎BD.', 'The RTO is ТBD.', 'Data is deleted after ‹insert date›.',
  ])('placeholder (refused): %s', (t) => expect(b(t)).toBe('contains_placeholder'));
  it.each([
    'Contracts are signed by [Company Name].', 'Contracts are signed by [company].', 'Signed on {date}.', 'Signed on 〈date〉.',
    'Data is deleted after XX days.', 'Masked as ××.', 'Logs are kept for ??? days.', 'Please confirm with legal before sending.',
    'Check with Priya.', 'Needs confirmation from IT.', 'Internal: ask Sam before sending.', 'Pending sign-off.', 'Numbers are TBA.',
  ])('likely note or placeholder (acknowledgement needed): %s', (t) => { expect(b(t)).toBeNull(); expect(possibleNotes(t).length).toBeGreaterThan(0); });
  it.each([
    'All deletions require review by a second engineer.',
    'Confirmation is required before an account is deleted.',
    'Account deletion needs confirmation from the account owner.',
    'Customer data is encrypted at rest with AES-256 [1].',
    'The recovery time objective is <4 hours [2].',
    'The RTO is < four hours and the RPO is > one hour.',
    'We alert on 5xx error rates.',
    'Our internal note-taking tool is not used for customer data.',
    'Admins must confirm with MFA before changes.',
    'Retention periods are to be determined by the customer contract.',
    'We hold a SOC 2 Type II report covering 2025.',
  ])('ordinary answer (never refused): %s', (t) => expect(b(t)).toBeNull());
  it('the "needs confirmation" label is refused for any question type', () => {
    expect(b('Customer data is encrypted at rest.', 'short_text', 'needs_confirmation')).toBe('yes_no_undecided');
    expect(b('Customer data is encrypted at rest.', 'yes_no', 'yes')).toBeNull();
  });
});
