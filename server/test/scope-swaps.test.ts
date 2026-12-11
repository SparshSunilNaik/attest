/**
 * Region, tier and product swaps (Session 03). Includes the two examples from the Session 03 brief and
 * independently written variations. Each case states the evidence, the question and an answer sentence.
 */
import { describe, expect, it } from 'vitest';
import { verifyAnswer, type ClaimLabel } from '../src/answer/verify.ts';
import { buildLexicon, frameQuestion, regionWithin } from '../src/answer/propositions.ts';

const lex = buildLexicon({ products: ['Atlas Ledger', 'Beacon Forms'], tiers: ['Starter', 'Team', 'Enterprise'], regions: ['EU', 'US', 'UK'], texts: [] });

function judge(question: string, evidence: string[], answer: string): { label: ClaimLabel; code: string } {
  const frame = frameQuestion(question, lex);
  const v = verifyAnswer({
    text: answer, yesNo: null, questionText: question, questionType: 'text', lex, questionScope: frame.scope,
    evidence: evidence.map((text, i) => ({ ord: i + 1, passageId: i + 1, documentName: `doc ${i + 1}`, authority: 'approved_policy', expired: false, removed: false, scope: null, text, role: 'cited' as const })),
  });
  const c = v.claims[0]!;
  return { label: c.label, code: c.reasonCode };
}

describe('region swaps (brief examples)', () => {
  const hosting = ['EU customer data is hosted in Germany. US customer data is hosted in Virginia.'];
  it('rejects "US customer data is hosted in Germany"', () => {
    expect(judge('Where is US customer data hosted?', hosting, 'US customer data is hosted in Germany [1].').label).toBe('unsupported');
  });
  it('accepts the correct statement and a containing area', () => {
    expect(judge('Where is US customer data hosted?', hosting, 'US customer data is hosted in Virginia [1].').label).toBe('supported');
    expect(judge('Where is US customer data hosted?', hosting, 'US customer data is hosted in the United States [1].').label).toBe('supported');
    expect(judge('Where is EU customer data hosted?', hosting, 'EU customer data is hosted in the EU [1].').label).toBe('supported');
  });
  it('an answer without its own scope inherits the question\'s region', () => {
    expect(judge('Where is US customer data hosted?', hosting, 'Customer data is hosted in Germany [1].').label).toBe('unsupported');
  });

  const keys = ['The Singapore region supports customer-managed encryption keys. The Australian region does not.'];
  it('rejects "Australian customers can use customer-managed encryption keys" (elliptical negation, demonym)', () => {
    const r = judge('Can Australian customers use customer-managed encryption keys?', keys, 'Australian customers can use customer-managed encryption keys [1].');
    expect(r).toEqual({ label: 'unsupported', code: 'negated' });
  });
  it('rejects it even when the question names no region', () => {
    expect(judge('Do you support customer-managed encryption keys?', keys, 'Australian customers can use customer-managed encryption keys [1].').label).toBe('unsupported');
  });
  it('accepts the Singapore statement; an unscoped generalisation is contradicted by the Australian exclusion', () => {
    expect(judge('Can Singapore customers use customer-managed encryption keys?', keys, 'Customers in Singapore can use customer-managed encryption keys [1].').label).toBe('supported');
    expect(judge('Do you support customer-managed encryption keys?', keys, 'Customers can use customer-managed encryption keys [1].').label).toBe('unsupported');
    // With only the positive, region-specific statement, the generalisation needs review.
    expect(judge('Do you support customer-managed encryption keys?', [keys[0]!.split('. ')[0]! + '.'], 'Customers can use customer-managed encryption keys [1].')).toEqual({ label: 'weak', code: 'scope_unverified' });
  });
});

describe('region swaps (independent variations)', () => {
  it('a region in another sentence of the same passage does not scope this statement', () => {
    const ev = ['The EU region opened in 2024. Backups are retained for 30 days.'];
    expect(judge('How long are backups retained for EU customers?', ev, 'Backups for EU customers are retained for 30 days [1].').label).not.toBe('supported');
  });
  it('a data-location answer is checked against the asked region, not any region in the source', () => {
    const ev = ['UK customer data is stored in London. Customer data for all other regions is stored in Dublin.'];
    expect(judge('Is data for UK customers stored in the UK?', ev, 'Customer data is stored in Dublin [1].').label).toBe('unsupported');
    expect(judge('Is data for UK customers stored in the UK?', ev, 'UK customer data is stored in London [1].').label).toBe('supported');
  });
  it('"in the EU region" before the storage verb is the audience; after it, the location', () => {
    const ev = ['Enterprise workspaces in the EU region store customer content in Frankfurt only.', 'Team workspaces store customer content in the US regardless of region.'];
    expect(judge('Where is content stored for Team workspaces in the EU region?', ev, 'Customer content is stored in Frankfurt [1].').label).toBe('unsupported');
    expect(judge('Where is content stored for Team workspaces in the EU region?', ev, 'Customer content is stored in the US [2].').label).toBe('supported');
    expect(judge('Where is content stored for Enterprise workspaces in the EU region?', ev, 'Customer content is stored in Frankfurt [1].').label).toBe('supported');
  });
  it('a narrower place is not established by a broader one', () => {
    expect(judge('Where is customer data stored?', ['Customer data is stored in the EU.'], 'Customer data is stored in Frankfurt [1].').label).toBe('unsupported');
  });
  it('German-language demonyms and city names map to the same place', () => {
    expect(regionWithin('Frankfurt', 'EU')).toBe(true);
    expect(regionWithin('Virginia', 'EU')).toBe(false);
    expect(judge('Can German customers keep data in Germany?', ['German customer data is stored in Frankfurt.'], 'German customer data is stored in Germany [1].').label).toBe('supported');
  });
  it('a claim about a region the evidence never mentions needs review, not approval', () => {
    const r = judge('Is the 99.9% uptime SLA available in the UK?', ['The service has a 99.9% monthly uptime SLA for Enterprise customers.'], 'UK Enterprise customers have a 99.9% monthly uptime SLA [1].');
    expect(r.label).not.toBe('supported');
  });
});

describe('tier and product swaps', () => {
  const logs = ['Enterprise workspaces retain audit logs for 365 days. Team workspaces retain audit logs for 30 days.'];
  it('rejects a value moved from one tier to another', () => {
    expect(judge('How long are audit logs retained on Team?', logs, 'Team workspaces retain audit logs for 365 days [1].').label).toBe('unsupported');
    expect(judge('How long are audit logs retained on Team?', logs, 'Audit logs are retained for 365 days [1].').label).toBe('unsupported');
    expect(judge('How long are audit logs retained on Team?', logs, 'Team workspaces retain audit logs for 30 days [1].').label).toBe('supported');
  });
  it('an elliptical tier exclusion is applied', () => {
    const ev = ['Customer-managed keys are available on Enterprise. Not available on Starter.'];
    expect(judge('Can Starter customers use customer-managed keys?', ev, 'Starter customers can use customer-managed keys [1].').label).toBe('unsupported');
  });
  it('rejects a capability moved from one product to another', () => {
    const ev = ['Atlas Ledger supports SAML single sign-on. Beacon Forms does not support SAML single sign-on.'];
    expect(judge('Does Beacon Forms support SSO?', ev, 'Beacon Forms supports SAML single sign-on [1].').label).toBe('unsupported');
    expect(judge('Does Atlas Ledger support SSO?', ev, 'Atlas Ledger supports SAML single sign-on [1].').label).toBe('supported');
  });
  it('an unscoped claim backed only by one product needs review when there are several products', () => {
    const ev = ['Atlas Ledger supports SAML single sign-on.'];
    expect(judge('Do you support SSO?', ev, 'We support SAML single sign-on [1].').label).toBe('weak');
  });
});

describe('multi-statement clauses', () => {
  it('extracts every statement in a clause and attaches each value to its own predicate', async () => {
    const { extractPropositions } = await import('../src/answer/propositions.ts');
    const ps = extractPropositions('Recovery time objective (RTO): 8 hours Recovery point objective (RPO): 24 hours', { lex });
    expect(ps.filter((p) => p.predicate === 'rto').map((p) => p.norm)).toEqual([8]);
    expect(ps.filter((p) => p.predicate === 'rpo').map((p) => p.norm)).toEqual([24]);
    const b = extractPropositions('Backups of hosted client data run nightly and are retained for 30 days.', { lex });
    expect(b.map((p) => [p.predicate, p.value])).toEqual([['backup_retention', 30], ['backup_frequency', 'daily']]);
    expect(extractPropositions('Production databases are backed up every 4 hours.', { lex })[0]).toMatchObject({ predicate: 'backup_frequency', value: 'every 4 hours' });
  });
});
