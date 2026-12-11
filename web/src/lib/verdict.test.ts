import { describe, expect, it } from 'vitest';
import { verdictView } from './verdict.ts';
import type { EvidenceCheck } from './types.ts';

const check = (o: Partial<EvidenceCheck> = {}): EvidenceCheck => ({ ord: 1, predicate: 'p', statement: 's', scope: 'scope not stated', fit: 'applies', value: true, polarity: true, modality: true, cert: null, inexact: false, passes: true, ...o });

describe('verification indicators agree with the overall verdict', () => {
  it('the Session 04 contradiction: "Not supported" with every tile passing shows no green tile and says why', () => {
    const v = verdictView({ label: 'unsupported', reasons: ['No cited statement matches this claim'] }, check({ passes: false }));
    expect(v.tiles.some((t) => t.state === 'pass')).toBe(false);
    expect(v.tiles.every((t) => t.state === 'pass_neutral')).toBe(true);
    expect(v.heading).toMatch(/not the overall verdict/);
    expect(v.explanation).toMatch(/^Scope, value, affirmation and commitment checks passed, but the cited source does not establish this statement/);
    expect(v.explanation).toContain('No cited statement matches this claim.');
  });
  it('an unassessed check is never shown as passed', () => {
    const v = verdictView({ label: 'weak', reasons: ['The evidence discusses this but states no comparable value'] }, check({ value: null, passes: false }));
    expect(v.tiles.find((t) => t.key === 'value')!.state).toBe('unknown');
    expect(v.explanation).toMatch(/\(value could not be compared\)/);
  });
  it('supported: passing tiles are green and nothing extra is said', () => {
    const v = verdictView({ label: 'supported', reasons: [] }, check());
    expect(v.tiles.every((t) => t.state === 'pass')).toBe(true);
    expect(v.explanation).toBeNull();
  });
  it('a failed check stays visible as failed; the reason is the verdict itself', () => {
    const v = verdictView({ label: 'unsupported', reasons: ['The cited evidence states the opposite'] }, check({ polarity: false, passes: false }));
    expect(v.tiles.find((t) => t.key === 'affirmation')!.state).toBe('fail');
    expect(v.explanation).toBeNull();
  });
  it('certification appears only when assessed', () => {
    expect(verdictView({ label: 'supported', reasons: [] }, check()).tiles.some((t) => t.key === 'certification')).toBe(false);
    expect(verdictView({ label: 'unsupported', reasons: [] }, check({ cert: false })).tiles.find((t) => t.key === 'certification')!.state).toBe('fail');
  });
  it('review round 1: a scope downgrade shows on the Scope tile and the explanation quotes the decisive reason', () => {
    const v = verdictView({ label: 'unsupported', reasonCode: 'answers_other_scope', reasons: ['Matches a cited statement field by field (log retention)', 'This sentence is about Enterprise tier, but the question asks about Starter tier'] }, check());
    expect(v.tiles.find((t) => t.key === 'scope')).toMatchObject({ state: 'fail' });
    expect(v.explanation ?? '').not.toMatch(/Matches a cited statement/);
    expect(v.tiles.every((t) => t.state !== 'pass')).toBe(true);
  });
  it('review round 1: certification not shown as achieved fails the Certification tile even when the comparison passed', () => {
    const v = verdictView({ label: 'unsupported', reasonCode: 'certification_unsupported', reasons: ['The evidence does not show this certification or report as achieved'] }, check({ cert: true }));
    expect(v.tiles.find((t) => t.key === 'certification')!.state).toBe('fail');
  });
  it('an unstated scope is not assessed, not failed', () => {
    expect(verdictView({ label: 'weak', reasons: [] }, check({ fit: 'unstated' })).tiles.find((t) => t.key === 'scope')!.state).toBe('unknown');
  });
});
