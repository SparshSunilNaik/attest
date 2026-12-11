/** Deterministic query normalisation for lexical retrieval. */
export const STOPWORDS = new Set(`a about above after again all also am an and any are as at be been before being below between both but by can could did do does doing done down during each either else ever every for from further had has have having he her here hers how i if in into is it its itself just may me might more most must my no nor not of off on once only or other our ours out over own per please provide provided same shall she should so some such than that the their theirs them then there these they this those through to too under until up upon us very via was we were what when where whether which while who whom why will with within would you your yours describe explain detail details list confirm indicate state specify company organisation organization vendor supplier service services solution solutions currently applicable relevant use used using`.split(/\s+/));

/** Small, explicit synonym map (security-questionnaire vocabulary). Each key expands to extra query terms. */
export const SYNONYMS: Record<string, string[]> = {
  encrypt: ['encryption', 'encrypted', 'aes', 'tls'],
  encrypted: ['encryption', 'aes'],
  encryption: ['encrypted', 'aes', 'tls'],
  mfa: ['multi-factor', 'multifactor', '2fa', 'two-factor'],
  '2fa': ['mfa', 'multi-factor'],
  sso: ['saml', 'single sign-on', 'oidc'],
  saml: ['sso'],
  pentest: ['penetration test', 'penetration testing'],
  penetration: ['pentest', 'pen test'],
  dr: ['disaster recovery'],
  rpo: ['recovery point objective'],
  rto: ['recovery time objective'],
  uptime: ['availability', 'sla'],
  availability: ['uptime', 'sla'],
  sla: ['service level', 'uptime', 'availability'],
  retention: ['retain', 'retained', 'deletion', 'deleted'],
  retain: ['retention'],
  delete: ['deletion', 'deleted', 'retention'],
  subprocessor: ['sub-processor', 'subprocessors', 'third-party processors'],
  subprocessors: ['sub-processor', 'subprocessor'],
  breach: ['incident', 'notification'],
  incident: ['breach', 'notify', 'notification'],
  residency: ['region', 'hosted', 'location', 'data center', 'datacenter'],
  hosted: ['hosting', 'region'],
  backup: ['backups', 'restore'],
  backups: ['backup', 'restore'],
  gdpr: ['data protection', 'dpa'],
  soc: ['soc 2', 'soc2'],
  iso: ['iso 27001', '27001'],
  vulnerability: ['vulnerabilities', 'patching', 'scanning'],
  logging: ['logs', 'audit log', 'monitoring'],
  logs: ['logging', 'audit log'],
  training: ['awareness'],
  insurance: ['cyber insurance', 'liability'],
  price: ['pricing', 'cost', 'fee'],
  p1: ['priority 1'],
  capacity: ['processor', 'controller'],
  legal: ['registered', 'ltd', 'limited'],
  priority: ['p1', 'severity'],
  founded: ['established', 'incorporated'],
  headquartered: ['headquarters', 'head office'],
  staff: ['employees', 'people', 'headcount'],
  employ: ['employees', 'people', 'staff'],
  pricing: ['price', 'cost', 'fee'],
  // Session 03: common questionnaire acronyms and wording variants.
  cmk: ['customer-managed', 'byok'],
  byok: ['customer-managed', 'cmk'],
  kms: ['key management'],
  scim: ['provisioning'],
  provisioning: ['scim'],
  idp: ['identity provider'],
  rbac: ['role-based', 'roles'],
  pii: ['personal data', 'personal information'],
  dpa: ['data processing agreement', 'data processing addendum'],
  siem: ['security monitoring', 'log monitoring'],
  edr: ['endpoint detection'],
  dlp: ['data loss prevention'],
  waf: ['web application firewall'],
  ddos: ['denial of service'],
  bcp: ['business continuity'],
  continuity: ['bcp', 'disaster recovery'],
  hsm: ['hardware security module'],
  kept: ['retained', 'retention'],
  purge: ['deleted', 'deletion', 'purged'],
  purged: ['deleted', 'deletion'],
  certified: ['certification', 'attestation', 'audit'],
  certification: ['certified', 'attestation'],
  centre: ['center'],
  center: ['centre'],
  region: ['hosted', 'residency'],
  notice: ['notify', 'notification'],
};

export function tokenize(text: string): string[] {
  return (text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]+(?:[-.][a-z0-9]+)*/g) ?? []).map((t) => t.replace(/\.$/, ''));
}

/** Content terms of a question: lower-cased, stop-words removed, de-duplicated, order kept. */
export function contentTerms(text: string): string[] {
  const out: string[] = [];
  for (const t of tokenize(text)) {
    if (t.length < 2 && !/\d/.test(t)) continue;
    if (STOPWORDS.has(t)) continue;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** Light stem used for overlap measures (not for FTS, which has its own Porter stemmer). */
export function stem(t: string): string {
  return t.replace(/(ations?|ions?|ings?|edly|ed|es|s|ly|ment|ments)$/, '').slice(0, 7) || t;
}

export interface BuiltQuery { terms: string[]; expanded: string[]; fts: string }

const quote = (t: string) => `"${t.replace(/"/g, '""')}"`;

/** Build a safe FTS5 expression: every term is a quoted string (no operator injection), joined with OR. */
export function buildFtsQuery(text: string, maxTerms = 24): BuiltQuery | null {
  const terms = contentTerms(text).slice(0, maxTerms);
  if (!terms.length) return null;
  const expanded: string[] = [];
  for (const t of terms) for (const s of SYNONYMS[t] ?? []) if (!terms.includes(s) && !expanded.includes(s)) expanded.push(s);
  const parts = [...terms, ...expanded.slice(0, 16)].map((t) => {
    const pieces = tokenize(t);
    return pieces.length > 1 ? quote(pieces.join(' ')) : quote(pieces[0] ?? t);
  });
  return { terms, expanded, fts: parts.join(' OR ') };
}
