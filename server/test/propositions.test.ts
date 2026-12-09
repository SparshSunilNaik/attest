import { describe, expect, it } from 'vitest';
import { buildLexicon, extractPropositions, frameQuestion, parseDurations, scopeFit, valueConsistent } from '../src/answer/propositions.ts';

const SRC = 'Enterprise customers receive 90-day audit log retention. Standard customers receive 7-day retention.';
const lex = buildLexicon({ texts: [SRC, 'Team workspaces retain audit logs for 30 days.'] });

describe('propositions', () => {
  it('learns tiers from text and scopes each sentence separately', () => {
    expect(lex.tiers).toEqual(expect.arrayContaining(['Enterprise', 'Standard', 'Team']));
    const ps = extractPropositions(SRC, { lex });
    const ent = ps.find((p) => p.scope.tiers.includes('Enterprise'))!;
    const std = ps.find((p) => p.scope.tiers.includes('Standard'))!;
    expect(ent.predicate).toBe('log_retention');
    expect(ent.norm).toBe(90 * 24);
    expect(std.norm).toBe(7 * 24);
  });

  it('never applies an Enterprise statement to Standard (scope swap)', () => {
    const q = frameQuestion('Does Standard provide 90-day audit log retention?', lex);
    expect(q.scope.tiers).toEqual(['Standard']);
    const ps = extractPropositions(SRC, { lex });
    const ent = ps.find((p) => p.scope.tiers.includes('Enterprise'))!;
    expect(scopeFit(q.scope, ent.scope)).toBe('other_scope');
    const std = ps.find((p) => p.scope.tiers.includes('Standard'))!;
    expect(scopeFit(q.scope, std.scope)).toBe('applies');
    expect(valueConsistent({ norm: 90 * 24, comparator: '=' }, std)).toBe(false);
  });

  it('does not assume missing scope means universal', () => {
    const [p] = extractPropositions('Audit logs are retained for 30 days.', { lex });
    expect(scopeFit({ products: [], tiers: ['Standard'], regions: [], universal: false }, p!.scope)).toBe('unstated');
    const [u] = extractPropositions('Audit logs are retained for 30 days on all plans.', { lex });
    expect(scopeFit({ products: [], tiers: ['Standard'], regions: [], universal: false }, u!.scope)).toBe('universal');
  });

  it('splits clauses so each tier keeps its own value', () => {
    const ps = extractPropositions('Enterprise workspaces retain audit logs for 365 days; Team workspaces retain audit logs for 30 days.', { lex });
    expect(ps.map((p) => [p.scope.tiers[0], p.norm])).toEqual([['Enterprise', 8760], ['Team', 720]]);
  });

  it('reads negation, add-ons, conditions and plans', () => {
    expect(extractPropositions('We do not support on-premises deployment.', { lex })[0]!.polarity).toBe('negative');
    expect(extractPropositions('Breach notification occurs no later than 72 hours after confirmation.', { lex })[0]!.polarity).toBe('positive');
    expect(extractPropositions('Customer-managed keys are available as a paid add-on for Enterprise.', { lex })[0]!.modality).toBe('addon');
    expect(extractPropositions('SSO is available when the Identity add-on is purchased.', { lex })[0]!.modality).toBe('addon');
    expect(extractPropositions('SSO is available when the customer enables it.', { lex })[0]!.modality).toBe('conditional');
    expect(extractPropositions('ISO 27001 certification is planned for 2027.', { lex })[0]!.cert).toBe('planned');
    const soc = extractPropositions('A SOC 2 Type I report was completed in 2026; the Type II audit is in progress.', { lex });
    expect(soc.map((p) => p.cert)).toEqual(['type1', 'in_progress']);
  });

  it('normalises units and honours comparators', () => {
    expect(parseDurations('one year')[0]!.hours).toBe(8760);
    expect(parseDurations('365 days')[0]!.hours).toBe(8760);
    const rto = extractPropositions('Our RTO is 4 hours.', { lex })[0]!;
    expect(valueConsistent({ norm: 96, comparator: '<=' }, rto)).toBe(true); // "under 4 days" is true when RTO is 4 hours
    expect(valueConsistent({ norm: 4 * 24, comparator: '=' }, rto)).toBe(false); // "RTO is 4 days" is not
    const notif = extractPropositions('Customers are notified within 72 hours of a confirmed breach.', { lex })[0]!;
    expect(notif.comparator).toBe('<=');
    expect(valueConsistent({ norm: 48, comparator: '<=' }, notif)).toBe(false); // promising 48h is stronger than evidence
    expect(valueConsistent({ norm: 72, comparator: '=' }, notif)).toBe(true);
    const up = extractPropositions('Meridian has a 99.9% monthly uptime target.', { lex })[0]!;
    expect(valueConsistent({ norm: 99.95, comparator: '=', unit: '%' }, up)).toBe(false);
    expect(valueConsistent({ norm: 99.9, comparator: '=', unit: '%' }, up)).toBe(true);
    const sup = extractPropositions('Support is available 24x7.', { lex });
    expect(sup.every((p) => p.unit !== 'hours')).toBe(true); // coverage, not a 24-hour duration
    expect(sup[0]!.value).toBe('24x7');
  });

  it('carries table-row scope to every cell', () => {
    const tl = buildLexicon({ texts: ['Service tier: Vigil Essentials | P1 response: Within 60 minutes, 24x7 | Log retention: Logs retained for 90 days'] });
    const ps = extractPropositions('Service tier: Vigil Essentials | P1 response: Within 60 minutes, 24x7 | Log retention: Logs retained for 90 days', { lex: tl });
    const logs = ps.find((p) => p.predicate === 'log_retention')!;
    expect(logs.scope.tiers.join()).toMatch(/Essentials/);
    expect(logs.norm).toBe(90 * 24);
  });

  it('frames question predicates leniently (Session 01 miss: "For how many days are backups kept?")', () => {
    expect(frameQuestion('For how many days are backups kept?', lex).predicates).toContain('backup_retention');
  });
});

describe('capability matrices and ambiguous scope', () => {
  const lx = buildLexicon({ products: ['Velloran Meridian', 'Velloran Kite'] });
  it('reads matrix rows per product column', () => {
    const ps = extractPropositions('Capability: Single sign-on (SSO) | Velloran Meridian: SAML 2.0 and OpenID Connect single sign-on | Velloran Kite: Not supported; email and password sign-in only', { lex: lx });
    const kite = ps.find((p) => p.scope.products.includes('Velloran Kite'))!;
    const mer = ps.find((p) => p.scope.products.includes('Velloran Meridian'))!;
    expect(kite.predicate).toBe('sso');
    expect(kite.polarity).toBe('negative');
    expect(mer.polarity).toBe('positive');
  });
  it('does not merge two products into one scope', () => {
    const ps = extractPropositions('Velloran Meridian and Velloran Kite are our products; customer data is encrypted at rest with AES-256.', { lex: lx });
    expect(ps.find((p) => p.predicate === 'encryption_at_rest')!.scopeExplicit).toBe(false);
  });
});
