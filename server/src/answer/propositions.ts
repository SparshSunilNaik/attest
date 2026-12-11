/**
 * Structured propositions: a deterministic, conservative representation of what a sentence states.
 *
 * A proposition records the predicate (what kind of statement), subject, value and unit, comparator,
 * polarity, modality (unconditional / conditional / add-on / planned) and SCOPE (products, tiers, regions).
 * Unknown fields stay null. Extraction is rule-based and incomplete by design: callers must treat
 * "no proposition found" as "cannot verify structurally", never as "verified".
 */
import { splitSentences } from './claims.ts';

export type Modality = 'unconditional' | 'conditional' | 'addon' | 'planned' | 'optional';
export type Comparator = '=' | '<=' | '>=';
export type CertStatus = 'certified' | 'type1' | 'type2' | 'in_progress' | 'planned' | 'not_certified' | null;

export interface Scope {
  products: string[];
  tiers: string[];
  regions: string[];
  /** Explicitly applies to everyone ("all plans", "every customer"). */
  universal: boolean;
}

export interface Proposition {
  text: string;
  predicate: string;
  subject: string | null;
  value: number | string | null;
  unit: string | null;
  /** Value normalised to a canonical unit (hours for durations, percent, etc.). */
  norm: number | string | null;
  comparator: Comparator;
  polarity: 'positive' | 'negative';
  modality: Modality;
  condition: string | null;
  cert: CertStatus;
  event: 'ongoing' | 'after_exit';
  scope: Scope;
  /** True when the scope came from the sentence itself (not inherited from a heading or document). */
  scopeExplicit: boolean;
}

export interface Lexicon {
  products: string[];
  tiers: string[];
  regions: string[];
}

/* ---------------------------------------------------------------- lexicon */

export const TIER_WORDS = ['Free', 'Starter', 'Basic', 'Essentials', 'Standard', 'Team', 'Teams', 'Business', 'Professional', 'Pro', 'Plus', 'Premium', 'Advanced', 'Growth', 'Scale', 'Enterprise', 'Platinum', 'Gold', 'Silver', 'Bronze', 'Elite', 'Ultimate', 'Core', 'Lite'];
export const REGION_WORDS = ['EU', 'EEA', 'European Union', 'US', 'USA', 'United States', 'UK', 'United Kingdom', 'APAC', 'Asia-Pacific', 'Canada', 'Australia', 'India', 'Germany', 'Frankfurt', 'Ireland', 'Dublin', 'Netherlands', 'Amsterdam', 'France', 'Paris', 'London', 'Virginia', 'Oregon', 'Ohio', 'California', 'Singapore', 'Sydney', 'Melbourne', 'Tokyo', 'Japan', 'Switzerland', 'Zurich', 'Nordics', 'Sweden', 'Stockholm', 'Norway', 'Denmark', 'Finland', 'Spain', 'Madrid', 'Italy', 'Milan', 'Poland', 'Warsaw', 'Belgium', 'Austria', 'Vienna', 'Brazil', 'São Paulo', 'Mexico', 'New Zealand', 'South Africa', 'UAE', 'Dubai', 'Saudi Arabia', 'Hong Kong', 'South Korea', 'Seoul', 'Mumbai', 'Toronto', 'Montreal', 'Europe', 'North America', 'Middle East', 'LATAM'];

/**
 * Different names for the same place map to one canonical name, so "Australian customers" and "the Australia
 * region" are the same scope, and "United States" equals "US".
 */
export const REGION_ALIASES: Record<string, string> = {
  'European Union': 'EU', USA: 'US', 'United States': 'US', 'United Kingdom': 'UK', 'Asia-Pacific': 'APAC', 'Asia Pacific': 'APAC',
  Australian: 'Australia', German: 'Germany', American: 'US', British: 'UK', Singaporean: 'Singapore', Japanese: 'Japan', Canadian: 'Canada',
  Indian: 'India', Irish: 'Ireland', French: 'France', Dutch: 'Netherlands', Swiss: 'Switzerland', Swedish: 'Sweden', Nordic: 'Nordics',
  Norwegian: 'Norway', Danish: 'Denmark', Finnish: 'Finland', Spanish: 'Spain', Italian: 'Italy', Polish: 'Poland', Belgian: 'Belgium',
  Austrian: 'Austria', Brazilian: 'Brazil', Mexican: 'Mexico', 'New Zealander': 'New Zealand', 'South African': 'South Africa', Emirati: 'UAE',
  'Saudi': 'Saudi Arabia', Korean: 'South Korea', 'European': 'Europe', 'North American': 'North America',
};
export const canonicalRegion = (r: string) => REGION_ALIASES[r] ?? r;

/** Which larger area each place lies in (used only to compare data-location VALUES, never scope). */
const REGION_PARENT: Record<string, string[]> = {
  Frankfurt: ['Germany'], Germany: ['EU'], Dublin: ['Ireland'], Ireland: ['EU'], Amsterdam: ['Netherlands'], Netherlands: ['EU'], Paris: ['France'], France: ['EU'],
  Stockholm: ['Sweden'], Sweden: ['EU', 'Nordics'], Finland: ['EU', 'Nordics'], Denmark: ['EU', 'Nordics'], Norway: ['Nordics', 'EEA', 'Europe'], Madrid: ['Spain'], Spain: ['EU'],
  Milan: ['Italy'], Italy: ['EU'], Warsaw: ['Poland'], Poland: ['EU'], Belgium: ['EU'], Vienna: ['Austria'], Austria: ['EU'], EU: ['EEA', 'Europe'], EEA: ['Europe'],
  Zurich: ['Switzerland'], Switzerland: ['Europe'], London: ['UK'], UK: ['Europe'],
  Virginia: ['US'], Oregon: ['US'], Ohio: ['US'], California: ['US'], US: ['North America'], Toronto: ['Canada'], Montreal: ['Canada'], Canada: ['North America'],
  Sydney: ['Australia'], Melbourne: ['Australia'], Australia: ['APAC'], Singapore: ['APAC'], Tokyo: ['Japan'], Japan: ['APAC'], Mumbai: ['India'], India: ['APAC'],
  Seoul: ['South Korea'], 'South Korea': ['APAC'], 'Hong Kong': ['APAC'], 'New Zealand': ['APAC'], Dubai: ['UAE'], UAE: ['Middle East'], 'Saudi Arabia': ['Middle East'],
  'São Paulo': ['Brazil'], Brazil: ['LATAM'], Mexico: ['LATAM', 'North America'],
};
/** True when place `inner` is `outer` or lies within it ("Frankfurt" lies within "EU"). */
export function regionWithin(inner: string, outer: string): boolean {
  const a = canonicalRegion(inner), b = canonicalRegion(outer);
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const seen = new Set<string>();
  const stack = [...(REGION_PARENT[a] ?? [])];
  while (stack.length) {
    const x = stack.pop()!;
    if (x.toLowerCase() === b.toLowerCase()) return true;
    if (!seen.has(x)) { seen.add(x); stack.push(...(REGION_PARENT[x] ?? [])); }
  }
  return false;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Compiled-pattern cache: scope and region matching builds the same patterns for every clause. Non-global only. */
const RX = new Map<string, RegExp>();
/**
 * All names from a list that occur in text as whole words, with one combined pattern per list (cached). Longer names
 * are tried first so "United States" wins over a shorter overlapping name; every occurrence is collected.
 */
function matchNames(text: string, names: string[], tail = '', lettersOnly = false): string[] {
  if (!names.length) return [];
  const edge = lettersOnly ? 'A-Za-z' : 'A-Za-z0-9';
  const key = `${edge}|${tail}|${names.join('\u0001')}`;
  let re = NAMES.get(key);
  if (!re) { re = new RegExp(`(?<![${edge}])(${[...names].sort((a, b) => b.length - a.length).map(esc).join('|')})(?![${edge}])${tail}`, 'g'); NAMES.set(key, re); }
  const out = new Set<string>();
  for (const m of text.matchAll(re)) out.add(m[1]!);
  return names.filter((n) => out.has(n));
}
const NAMES = new Map<string, RegExp>();
const rx = (src: string, flags = ''): RegExp => { const k = `${flags}/${src}`; let r = RX.get(k); if (!r) { r = new RegExp(src, flags); RX.set(k, r); } return r; };
const uniq = <T,>(a: T[]) => [...new Set(a)];

/**
 * Learn plan/tier names from text. Strong tier nouns ("plan", "tier", "edition", "package", "subscription") accept any
 * capitalised name; weak nouns ("customers", "workspaces", "accounts") only accept known tier words, so phrases like
 * "Affected customers" are not mistaken for a tier.
 */
const STRONG_TIER_NOUNS = '(?i:plans?|tiers?|editions?|packages?|subscriptions?|support plans?|service tiers?|licen[cs]es?)';
const WEAK_TIER_NOUNS = '(?i:customers?|workspaces?|subscribers?|accounts?|clients?|users?|support)';
export function discoverTiers(text: string): string[] {
  const out = new Set<string>();
  const skip = /^(The|This|That|These|All|Each|Every|Any|Our|Your|Their|New|Existing|Some|Other|Customer|Client|End|Data|Admin|Affected|Paying|Current|Former|Selected|Eligible|Standard Contractual|Service|Support|Pricing|Price|Subscription|Product|Feature|Response|Monitoring|Coverage)$/;
  for (const m of text.matchAll(new RegExp(`\\b([A-Z][a-zA-Z0-9]{2,}(?: [A-Z][a-zA-Z0-9]{2,})?) (?:${STRONG_TIER_NOUNS})\\b`, 'g'))) {
    if (!skip.test(m[1]!) && !skip.test(m[1]!.split(' ')[0]!)) out.add(m[1]!);
  }
  for (const m of text.matchAll(new RegExp(`\\b([A-Z][a-zA-Z0-9]{2,}) (?:${WEAK_TIER_NOUNS})\\b`, 'g'))) {
    if (TIER_WORDS.includes(m[1]!)) out.add(m[1]!);
  }
  for (const m of text.matchAll(/\b(?:tier|plan|edition|package)\s*:\s*([A-Z][\w-]+(?: [A-Z][\w-]+)?)/g)) out.add(m[1]!);
  return [...out];
}

export function buildLexicon(opts: { products?: string[]; tiers?: string[]; regions?: string[]; texts?: string[] }): Lexicon {
  const discovered = (opts.texts ?? []).flatMap(discoverTiers);
  const tiers = uniq([...(opts.tiers ?? []), ...TIER_WORDS.filter((t) => discovered.some((d) => d === t || d.endsWith(` ${t}`))), ...discovered.filter((d) => !REGION_WORDS.includes(d))]);
  return { products: uniq(opts.products ?? []), tiers, regions: uniq([...(opts.regions ?? []), ...REGION_WORDS, ...Object.keys(REGION_ALIASES)]) };
}

const UNIVERSAL = /\b(all|every|each|any) (?:of our )?(customers?|plans?|tiers?|service tiers?|subscriptions?|editions?|products?|accounts?|workspaces?|clients?|regions?|users?|staff|employees)\b|\bregardless of (plan|tier|edition|region|product)\b|\bon all (service )?(tiers|plans|editions)\b|\bacross all (tiers|plans|products|regions)\b|\bcompany-wide\b/i;

/** Products are often named by their distinctive last word ("Meridian" for "Velloran Meridian"). */
function productAliases(products: string[]): Map<string, string> {
  const m = new Map<string, string>();
  const lastWords = products.map((p) => p.split(/\s+/).pop()!);
  for (const p of products) {
    m.set(p, p);
    const last = p.split(/\s+/).pop()!;
    if (last.length >= 4 && /^[A-Z]/.test(last) && lastWords.filter((w) => w === last).length === 1 && !TIER_WORDS.includes(last)) m.set(last, p);
  }
  return m;
}

export function scopeOf(text: string, lex: Lexicon): Scope {
  const has = (name: string) => rx(`(^|[^A-Za-z0-9])${esc(name)}(?![A-Za-z0-9])`, name.length <= 3 ? '' : 'i').test(text);
  const products = [...new Set([...productAliases(lex.products)].filter(([alias]) => rx(`(^|[^A-Za-z0-9])${esc(alias)}(?![A-Za-z0-9])`).test(text) || (alias.includes(' ') && has(alias))).map(([, p]) => p))];
  // A tier word only counts when it is used as a plan name (capitalised, or before a tier noun).
  const tiers = lex.tiers.filter((t) => rx(`(^|[^A-Za-z0-9])${esc(t)}(?![A-Za-z0-9])`).test(text) && !products.some((p) => p.includes(t)));
  // "UK time" or "UK public holidays" describe a clock, not an audience.
  const regions = uniq(matchNames(text, lex.regions, '(?! (time|public holidays?|business hours|hours|dollars?|pounds?|euros?))').map(canonicalRegion));
  return { products, tiers, regions, universal: UNIVERSAL.test(text) };
}

export const emptyScope = (): Scope => ({ products: [], tiers: [], regions: [], universal: false });
export const scopeIsEmpty = (s: Scope) => !s.products.length && !s.tiers.length && !s.regions.length && !s.universal;

/* ---------------------------------------------------------------- predicates */

interface PredicateDef { id: string; re: RegExp; value: 'duration' | 'percent' | 'frequency' | 'tls' | 'aes' | 'count' | 'cert' | 'region' | 'none' }

/** Order matters: the first matching predicate wins for a clause (more specific first). */
export const PREDICATES: PredicateDef[] = [
  { id: 'rpo', re: /\bRPO\b|recovery point objective/i, value: 'duration' },
  { id: 'rto', re: /\bRTO\b|recovery time objective/i, value: 'duration' },
  { id: 'breach_notification', re: /\b(notif(y|ied|ies|ication)|inform(ed)?|alert(ed)?|tell)\b[^.]{0,80}\b(breach|incident|security event)|\b(breach|incident)\b[^.]{0,80}\b(notif(y|ied|ication)|inform(ed)?)\b/i, value: 'duration' },
  { id: 'backup_retention', re: /\bbackups?\b[^.]{0,60}\b(kept|retained|stored|held|overwritten|retention|deleted|purged|expired?|destroyed|erased)\b|\b(retain|retention of|keep)\b[^.]{0,30}\bbackups?\b/i, value: 'duration' },
  { id: 'backup_frequency', re: /\bbackups?\b[^.]{0,40}\b(daily|hourly|weekly|nightly|every \S+ (minutes?|hours?)|taken|run|performed)\b|\b(daily|hourly|weekly|nightly)\b[^.]{0,20}\bbackups?\b|\bbacked up\b[^.]{0,30}\b(daily|hourly|weekly|nightly|every|each|once|twice|continuously)\b/i, value: 'frequency' },
  { id: 'log_retention', re: /\b(audit )?logs?\b[^.]{0,60}\b(retain(ed)?|retention|kept|stored for|deleted)\b|\b(retain|retention)\b[^.]{0,40}\b(audit )?logs?\b|\blog retention\b/i, value: 'duration' },
  { id: 'deletion', re: /\b(delet(e|ed|es|ion)|destroy(ed)?|purg(e|ed)|eras(e|ed)|return(ed)?)\b[^.]{0,80}\b(after|following|within|upon|on|of)\b[^.]{0,40}\b(terminat\w*|exit|end|clos(e|ure)|cancell?ation|contract|engagement|offboarding)/i, value: 'duration' },
  { id: 'retention', re: /\b(retain(ed|s)?|retention|kept for|stored for|held for)\b/i, value: 'duration' },
  { id: 'uptime', re: /\buptime\b|\bavailability (target|commitment|guarantee|sla)\b|\b\d{2}(\.\d+)?\s*%\s*(monthly |annual )?(uptime|availability)\b|\bservice level\b[^.]{0,40}%/i, value: 'percent' },
  { id: 'support_response', re: /\b(response|respond|acknowledge)\b[^.]{0,60}\b(P[1-4]|priority|severity|ticket|support|alert)\b|\b(P[1-4]|priority \d|severity \d)\b[^.]{0,60}\b(response|respond|within)\b/i, value: 'duration' },
  { id: 'support_hours', re: /\bsupport (hours|is available|desk|covers|coverage)\b|\b(service desk|helpdesk) hours\b|\b24\s*[x×\/]\s*7\b|\b24 hours a day\b|\bround[- ]the[- ]clock\b/i, value: 'none' },
  { id: 'pentest', re: /penetration test|pen[\s-]?test/i, value: 'frequency' },
  { id: 'vuln_remediation', re: /\b(critical|high)\b[^.]{0,40}\b(vulnerabilit\w+|patch\w*)\b[^.]{0,40}\bwithin\b/i, value: 'duration' },
  { id: 'access_review', re: /\baccess reviews?\b/i, value: 'frequency' },
  { id: 'cert:soc2_type2', re: /\bSOC\s*-?\s*2\b[^.]{0,20}\bType\s*(II|2)\b/i, value: 'cert' },
  { id: 'cert:soc2', re: /\bSOC\s*-?\s*2\b|\bSOC2\b/i, value: 'cert' },
  { id: 'cert:iso27001', re: /\bISO\s*\/?\s*(IEC\s*)?27001\b/i, value: 'cert' },
  { id: 'cert:iso', re: /\bISO\s*\/?\s*(IEC\s*)?(9001|27017|27018|27701|22301)\b/i, value: 'cert' },
  { id: 'encryption_at_rest', re: /\b(encrypt\w*)\b[^.]{0,60}\bat rest\b|\bat rest\b[^.]{0,40}\bencrypt\w*|\bAES[-\s]?\d{3}\b/i, value: 'aes' },
  { id: 'encryption_in_transit', re: /\b(encrypt\w*)\b[^.]{0,60}\bin transit\b|\bin transit\b[^.]{0,40}\b(encrypt\w*|TLS)\b|\bTLS\s*v?1\.\d\b/i, value: 'tls' },
  { id: 'mfa', re: /\bmulti-?factor\b|\bMFA\b|\b2FA\b|\btwo-factor\b/i, value: 'none' },
  { id: 'sso', re: /\bsingle sign-?on\b|\bSSO\b|\bSAML\b|\bOIDC\b|\bOpenID Connect\b/i, value: 'none' },
  { id: 'scim', re: /\bSCIM\b/i, value: 'none' },
  { id: 'key_rotation', re: /\b(?:encryption |data |master |signing )?keys?\b[^.]{0,50}\brotat\w*|\brotat\w*\b[^.]{0,40}\b(?:encryption |data |master |signing )?keys?\b|\bkey rotation\b/i, value: 'frequency' },
  { id: 'cmk', re: /\bcustomer-managed (encryption )?keys?\b|\bBYOK\b|\bbring your own key\b/i, value: 'none' },
  { id: 'on_premises', re: /\bon-?prem(ises)?\b|\bself-hosted\b/i, value: 'none' },
  { id: 'residency', re: /\b(data residency|hosted (only )?(in|within|out of)|stored (only |exclusively )?(in|within)|processed (only )?(in|within)|data cent(er|re)s? (in|located)|located in|(data|hosting|storage|processing) region)\b|^region\s*:/i, value: 'region' },
  { id: 'password_length', re: /\bpasswords?\b[^.]{0,50}\b\d+\s*characters?\b/i, value: 'count' },
  { id: 'audit_logs', re: /\baudit (logs?|events?|trail)\b|\bSIEM\b/i, value: 'none' },
];

// "Enterprise workspaces store customer content in Frankfurt": a storage verb followed by a known place.
PREDICATES.find((p) => p.id === 'residency')!.re = new RegExp(`${PREDICATES.find((p) => p.id === 'residency')!.re.source}|\\b(stor(e|es|ing)|keeps?|kept|held|hosts?|host(ed|ing)|process(es|ing)?|resides?|replicated|copied)\\b[^.]{0,50}\\b(in|within|to) (the )?(${REGION_WORDS.map(esc).join('|')})(?![A-Za-z])`, 'i');

/** A generic predicate is dropped when a more specific one matches the same clause. */
const SUPERSEDED_BY: Record<string, string[]> = { retention: ['backup_retention', 'log_retention', 'deletion'], audit_logs: ['log_retention'], 'cert:soc2': ['cert:soc2_type2'], 'cert:iso': ['cert:iso27001'] };
/** Distinguishing keyword of each duration predicate, used to attach values to the right statement. */
const ANCHOR: Record<string, RegExp> = {
  rto: /\bRTO\b|recovery time/i, rpo: /\bRPO\b|recovery point/i, backup_retention: /\b(retain\w*|retention|kept|held|overwritten|purged|expire\w*|deleted|destroyed|erased)\b/i,
  log_retention: /\b(retain\w*|retention|kept|stored for)\b/i, breach_notification: /\bnotif\w*|\binform\w*/i, support_response: /\b(respon\w*|acknowledg\w*)/i,
  vuln_remediation: /\b(patch\w*|remediat\w*|fix\w*)/i, deletion: /\b(delet\w*|destroy\w*|purg\w*|eras\w*|return\w*)/i, retention: /\b(retain\w*|retention|kept for|stored for|held for)\b/i,
};

const WORDNUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, eighteen: 18, thirty: 30, sixty: 60, ninety: 90, hundred: 100, 'twenty-four': 24 };
const UNIT_HOURS: [RegExp, number, string][] = [
  [/^min/i, 1 / 60, 'minutes'], [/^h(ou)?rs?/i, 1, 'hours'], [/^business days?/i, 24 * 1.4, 'business days'], [/^working days?/i, 24 * 1.4, 'business days'],
  [/^d(ays?)?$/i, 24, 'days'], [/^days?/i, 24, 'days'], [/^weeks?/i, 168, 'weeks'], [/^months?/i, 730, 'months'], [/^years?/i, 8760, 'years'],
];
const DURATION_RE = /\b(\d{1,4}(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|thirty|sixty|ninety)[\s-]*(minutes?|mins?|hours?|hrs?|business days?|working days?|days?|weeks?|months?|years?)\b/gi;

export function parseDurations(text: string): { raw: string; value: number; unit: string; hours: number; index: number }[] {
  const out: { raw: string; value: number; unit: string; hours: number; index: number }[] = [];
  for (const m of text.matchAll(DURATION_RE)) {
    const n = WORDNUM[m[1]!.toLowerCase()] ?? Number(m[1]);
    if (!Number.isFinite(n)) continue;
    const u = UNIT_HOURS.find(([re]) => re.test(m[2]!));
    if (!u) continue;
    // "24x7" and "24 hours a day" describe coverage, not a duration commitment.
    if (/^(24|twenty-four)$/.test(m[1]!) && /^h/i.test(m[2]!) && /\b(a day|per day|7 days a week|x ?7|×7)/i.test(text.slice(m.index!, m.index! + 30))) continue;
    out.push({ raw: m[0], value: n, unit: u[2], hours: Math.round(n * u[1] * 1000) / 1000, index: m.index! });
  }
  return out;
}

const FREQ: [RegExp, string, number][] = [
  [/\b(continuous(ly)?|real-time)\b/i, 'continuous', 0], [/\bevery (\d+) minutes?\b/i, 'minutes', 0], [/\bhourly\b|\bevery hour\b/i, 'hourly', 1],
  [/\bevery (\d+|two|four|six|twelve) hours?\b/i, 'hours', 0], [/\b(daily|every day|each day|nightly)\b/i, 'daily', 24], [/\b(weekly|every week)\b/i, 'weekly', 168],
  [/\bevery (\d+|two|three|four|six|nine|twelve|eighteen|twenty-four) months\b/i, 'months', 0],
  [/\b(monthly|every month)\b/i, 'monthly', 730], [/\b(quarterly|every quarter|every three months)\b/i, 'quarterly', 2190],
  [/\b(twice a year|semi-?annual(ly)?|bi-?annual(ly)?|every six months)\b/i, 'semiannual', 4380], [/\b(annual(ly)?|yearly|every year|once a year|each year|at least once a year)\b/i, 'annual', 8760],
];

function frequencyOf(text: string): { value: string; hours: number } | null {
  for (const [re, name, h] of FREQ) {
    const m = re.exec(text);
    if (!m) continue;
    if (name === 'hours' || name === 'minutes' || name === 'months') {
      const n = WORDNUM[m[1]!.toLowerCase()] ?? Number(m[1]);
      if (name === 'months') return { value: n === 12 ? 'annual' : n === 6 ? 'semiannual' : n === 3 ? 'quarterly' : `every ${n} months`, hours: n * 730 };
      return { value: `every ${n} ${name}`, hours: name === 'hours' ? n : n / 60 };
    }
    return { value: name, hours: h };
  }
  return null;
}

function comparatorBefore(text: string, index: number): Comparator {
  const before = text.slice(Math.max(0, index - 40), index).toLowerCase();
  if (/(within|no later than|up to|at most|maximum of|max\.?|no more than|under|less than|not exceed(ing)?|before|inside|in under|below)\s*(of\s*)?(the\s*)?$/.test(before.trimEnd() + ' ') || /(within|no later than|up to|at most|no more than|under|less than|below)\s+$/.test(before)) return '<=';
  if (/(at least|minimum of|min\.?|no less than|more than|over|exceed(s|ing)?|above|greater than)\s+$/.test(before)) return '>=';
  return '=';
}

/** Negation of the predicate within the clause. "No later than"/"no more than" are comparators, not negation. */
const NEG = /\b(not|never|no|cannot|can't|isn't|aren't|doesn't|don't|won't|does not|do not|is not|are not|without|unavailable|excluded|lacks?)\b/i;
function polarityOf(clause: string): 'positive' | 'negative' {
  const c = clause.replace(/\bno (later|more|less|longer than|fewer) than\b/gi, '').replace(/\bnot (exceed|later than|more than|less than)\b/gi, '').replace(/\bnot only\b/gi, '').replace(/\bwhether or not\b/gi, '');
  return NEG.test(c) ? 'negative' : 'positive';
}

const ADDON = /\badd-?ons?\b|\bfor an additional (fee|charge|cost)\b|\bat (additional|extra) (cost|charge)\b|\bpaid (option|extra|upgrade)\b|\bpurchased separately\b|\bsold separately\b|\bextra charge\b/i;
const PLANNED = /\b(planned|roadmap|will (be|become|support|offer)|expected (in|by)|in progress|working towards?|scheduled (for|in)|targeted for|target date|pursuing|intend(s|ed)? to|aims? to|coming soon|preparing for|readiness|under review|being reviewed|to be (determined|confirmed|decided)|not yet (decided|defined))\b/i;
/** A condition on the CUSTOMER's side (purchase, enablement, request). "Access requires MFA" is a requirement, not a condition. */
const CONDITIONAL = /\b(if|when|where|provided that|subject to|unless|only (when|if|after|for customers who))\b[^.;]{0,70}\b(purchas\w*|enabl\w*|configur\w*|request\w*|opt(s|ed)?[- ]in|subscrib\w*|upgrad\w*|chooses?|selects?|contract\w*|agreed|order\w*|bought|activat\w*|turn\w* on)\b|\b(upon|on) (written )?request\b|\bavailable on request\b|\bsubject to (a |an )?(separate|additional) (agreement|contract|fee)\b/i;
const OPTIONAL = /\b(optional(ly)?|can be (enabled|configured|turned on)|may (enable|configure|choose))\b/i;

function modalityOf(clause: string): { modality: Modality; condition: string | null } {
  if (ADDON.test(clause)) return { modality: 'addon', condition: (clause.match(ADDON) ?? [''])[0] };
  if (PLANNED.test(clause)) return { modality: 'planned', condition: (clause.match(PLANNED) ?? [''])[0] };
  const c = CONDITIONAL.exec(clause);
  if (c) {
    const cond = clause.slice(c.index, c.index + 90).split(/[.;,]/)[0]!.trim();
    return { modality: 'conditional', condition: cond };
  }
  if (OPTIONAL.test(clause)) return { modality: 'optional', condition: (clause.match(OPTIONAL) ?? [''])[0] };
  return { modality: 'unconditional', condition: null };
}

export function certStatusOf(clause: string): CertStatus {
  if (/\bnot (yet |currently )?(certified|attested|held)\b|\bno (formal |current |valid )?(security )?(certification|certificate|attestation|report)\b|\b(do|does|did) not (currently |yet )?(hold|have|maintain|possess)\b|\bnot ISO\b|\bnot (currently )?(an? )?(ISO|SOC)/i.test(clause)) return 'not_certified';
  if (/\b(planned|roadmap|intend|preparing for|readiness|target(ed)?|pursuing|working towards?|scheduled)\b/i.test(clause)) return 'planned';
  if (/\b(in progress|underway|ongoing audit|audit period (began|started)|observation period)\b/i.test(clause)) return 'in_progress';
  if (/\bType\s*(II|2)\b/i.test(clause) && /\b(report|attest|completed|issued|holds?|received|obtained|certified|audited|available)\b/i.test(clause)) return 'type2';
  if (/\bType\s*(I|1)\b(?!I)/i.test(clause) && /\b(report|attest|completed|issued|holds?|received|obtained|audited|available)\b/i.test(clause)) return 'type1';
  if (/\b(certified|certification (is |was |has been )?(achieved|obtained|awarded|issued|held|maintained)|holds? (an? |the )?(current |valid )?(ISO|SOC)|attest(ed|ation)|report (is )?available|successfully completed|we are (ISO|SOC))/i.test(clause)) return 'certified';
  return null;
}

const SUBJECTS: [RegExp, string][] = [
  [/\baudit logs?\b|\baudit trail\b/i, 'audit logs'], [/\b(application |system |security |access )?logs?\b/i, 'logs'], [/\bbackups?\b/i, 'backups'],
  [/\bpersonal data\b|\bPII\b/i, 'personal data'], [/\b(customer|client|tenant|workspace) (data|content|datasets?|records)\b/i, 'customer data'],
  [/\b(support )?tickets?\b/i, 'tickets'], [/\bemails?\b/i, 'email'], [/\btelemetry\b/i, 'telemetry'], [/\bpasswords?\b/i, 'passwords'],
];

function subjectOf(clause: string): string | null {
  // Where a subprocessor or vendor is located is not where customer data is stored.
  if (/\bsub-?processors?\b|\bvendor\b|\bthird[- ]part(y|ies)\b|^Subprocessor:|\| Service:/i.test(clause)) return 'subprocessor';
  return SUBJECTS.find(([re]) => re.test(clause))?.[1] ?? null;
}

function regionsIn(clause: string, lex: Lexicon): string[] {
  const found = uniq(matchNames(clause, lex.regions, '', true).map(canonicalRegion));
  // "Frankfurt (Germany)" names one place: keep the most specific name of a nested pair.
  return found.filter((r) => !found.some((o) => o !== r && regionWithin(o, r)));
}

/**
 * Regions that say WHOSE data a location statement is about ("EU customers", "the EU region", "customers in the
 * EU", "for US tenants"), as opposed to WHERE the data is ("stored in Frankfurt").
 */
function audienceRegions(clause: string, lex: Lexicon): string[] {
  const out: string[] = [];
  for (const r of lex.regions) {
    const e = esc(r);
    const res = [
      rx(`(^|[^A-Za-z])${e}(-| )region\\b`, 'i'),
      rx(`\\b(customers?|tenants?|clients?|users?|accounts?|organi[sz]ations?) (located |based )?(in|from) (the )?${e}(?![A-Za-z])`, 'i'),
      rx(`(^|[^A-Za-z])${e}(-based| based)? (customers?|tenants?|clients?|users?|accounts?|workspaces?|organi[sz]ations?|subscribers?|deployments?|instances?)\\b`),
      rx(`(^|[^A-Za-z])${e} (?:[a-z]+ )?(data|content|records|information|backups?)\\b(?! cent(?:re|er)s?)(?! hall)`),
      rx(`\\bfor (the )?${e}(?![A-Za-z])`, 'i'),
    ];
    const hit = res.some((re, i) => {
      const m = re.exec(clause);
      if (!m) return false;
      // "stored in the EU or US region" names locations; "workspaces in the EU region store ... in Frankfurt" names an
      // audience. An "in the X region" phrase AFTER the storage verb is a location.
      if ((i === 0 || i === 3) && /\b(in|within|into|to)\b[^.;]{0,30}$/i.test(clause.slice(0, m.index + (m[1]?.length ?? 0)))) {
        const verbAt = clause.search(/\b(stor(e|ed|es|ing)|kept|keeps?|host(s|ed|ing)?|process(ed|es|ing)?|resides?|located|residency)\b/i);
        if (verbAt < 0 || m.index > verbAt) return false;
      }
      return true;
    });
    if (hit) out.push(canonicalRegion(r));
  }
  return uniq(out);
}

/** Clauses: sentences, then ";" and table-cell boundaries. Table rows share a row-level scope taken from tier/plan/region cells. */
function clausesOf(text: string): { clause: string; sentence: string; rowScopeText: string | null }[] {
  const out: { clause: string; sentence: string; rowScopeText: string | null }[] = [];
  for (const sentence of splitSentences(text)) {
    const isRow = sentence.includes(' | ');
    if (isRow) {
      const cells = sentence.split(' | ');
      const scopeCells = cells.filter((c) => /^(service )?(tier|plan|edition|product|package|region|level|support plan|subscription)\s*:/i.test(c));
      const rowScopeText = scopeCells.length ? scopeCells.join(' ') : cells[0]!.length < 40 ? cells[0]! : null;
      for (const c of cells) out.push({ clause: c, sentence, rowScopeText });
      continue;
    }
    for (const c of sentence.split(/;\s+|,\s+(?:while|whereas|but)\s+|\s+(?:while|whereas)\s+/)) out.push({ clause: c, sentence, rowScopeText: null });
  }
  return out.filter((c) => c.clause.trim().length > 2);
}

export interface ExtractOptions { lex: Lexicon; inheritedScope?: Scope | null }

/** Extract propositions from a text (evidence passage or answer). Unknown values stay null. */
/** A scope that names more than one product, tier or region is ambiguous for a single statement. */
const multiScope = (s: Scope) => s.products.length > 1 || s.tiers.length > 1 || s.regions.length > 1;

/** A clause that continues the previous statement for another scope. */
const ELLIPSIS = /\b(does not|do not|is not|are not|isn't|aren't|doesn't|don't|cannot|can't|will not|won't|has not|have not|nor)\b\.?\s*$|^\W*(but )?not\b|\bnot (supported|available|offered|included|provided)\b|\bunavailable\b|\b(likewise|also|as well|too)\b\.?\s*$|\bthe same applies\b|\bso (does|do|is|are)\b/i;

/** Is region r named as a location ("in Frankfurt", "hosted in the EU") rather than only as an audience? */
function locationNamed(clause: string, r: string, lex: Lexicon): boolean {
  const names = [r, ...Object.entries(REGION_ALIASES).filter(([, v]) => v === r).map(([k]) => k)].filter((n) => lex.regions.includes(n) || n === r);
  return names.some((n) => rx(`\\b(in|within|out of|at) (the )?${esc(n)}(?![A-Za-z])`).test(clause));
}

/**
 * Capability matrix rows ("Capability: SSO | Meridian: SAML 2.0 | Kite: Not supported") become one proposition
 * per scope column, so a value for one product never applies to another.
 */
function matrixPropositions(sentence: string, opts: ExtractOptions, emit: (clause: string, scope: Scope) => void): boolean {
  if (!sentence.includes(' | ')) return false;
  const cells = sentence.split(' | ').map((c) => { const m = /^([^:]{1,60}):\s*(.*)$/.exec(c); return m ? { head: m[1]!.trim(), val: m[2]!.trim() } : { head: '', val: c.trim() }; });
  const scoped = cells.filter((c) => c.head && !scopeIsEmpty(scopeOf(c.head, opts.lex)) && !multiScope(scopeOf(c.head, opts.lex)));
  if (scoped.length < 2) return false;
  const subjectCells = cells.filter((c) => !scoped.includes(c));
  const subject = subjectCells.map((c) => c.val).join(' ');
  if (!PREDICATES.some((p) => p.re.test(subject))) return false;
  for (const c of scoped) emit(`${subject}: ${c.val}`, scopeOf(c.head, opts.lex));
  return true;
}

export function extractPropositions(text: string, opts: ExtractOptions): Proposition[] {
  const out: Proposition[] = [];
  const handledRows = new Set<string>();
  for (const sentence of splitSentences(text)) {
    if (!sentence.includes(' | ')) continue;
    const ok = matrixPropositions(sentence, opts, (clause, scope) => {
      const negative = /^(no|none|not (supported|available|offered|included)|unavailable|n\/a)\b/i.test(clause.split(': ').pop() ?? '') || polarityOf(clause.split(': ').pop() ?? '') === 'negative';
      for (const p of extractPropositions(clause, { lex: opts.lex, inheritedScope: null })) out.push({ ...p, text: clause, scope, scopeExplicit: true, polarity: negative ? 'negative' : p.polarity });
    });
    if (ok) handledRows.add(sentence);
  }
  let lastSentence = '';
  let sentenceCert: PredicateDef | null = null;
  // The previous statement, for elliptical follow-ups ("The Singapore region supports X. The Australian region does not.").
  let prev: { def: PredicateDef; sentence: string } | null = null;
  let prevSentence = '';
  for (const { clause, sentence, rowScopeText } of clausesOf(text)) {
    if (handledRows.has(sentence)) continue;
    // Clauses separated by ";" belong to the same statement; a full stop starts a new one.
    if (sentence !== lastSentence) { if (!lastSentence.trimEnd().endsWith(';')) sentenceCert = null; prevSentence = lastSentence; lastSentence = sentence; }
    let defs = PREDICATES.filter((p) => p.re.test(clause));
    // "A SOC 2 Type I report was completed; the Type II audit is in progress": later clauses inherit the certification.
    if (!defs.length && sentenceCert && /\bType\s*(I{1,2}|[12])\b|\baudit\b|\bcertif\w*|\breport\b/i.test(clause)) defs = [sentenceCert];
    // Ellipsis: a clause that names its own scope but no predicate continues the previous statement
    // ("The Australian region does not.", "Not available for Starter.", "The same applies to the UK.").
    let elliptical = false;
    if (!defs.length && prev && (prev.sentence === sentence || prev.sentence === prevSentence) && ELLIPSIS.test(clause) && !scopeIsEmpty(scopeOf(clause, opts.lex))) {
      defs = [prev.def];
      elliptical = true;
    }
    if (!defs.length) continue;
    prev = { def: defs[0]!, sentence };
    if (defs[0]!.id.startsWith('cert:')) sentenceCert = defs[0]!.id === 'cert:soc2_type2' ? PREDICATES.find((p) => p.id === 'cert:soc2')! : defs[0]!;
    const isResidency = defs[0]!.id === 'residency';
    // Clause scope, else row scope, else sentence scope, else inherited (question scope for answers; heading or
    // document scope for evidence). For data-location statements, place names are the stated VALUE ("stored in
    // Frankfurt"); only audience regions ("EU customers", "the EU region") are scope.
    const scopeFrom = (t: string): Scope => { const x = scopeOf(t, opts.lex); return isResidency ? { ...x, regions: audienceRegions(t, opts.lex) } : x; };
    let scope = scopeFrom(clause);
    let explicit = !scopeIsEmpty(scope);
    if (!explicit && rowScopeText) { scope = scopeFrom(rowScopeText); explicit = !scopeIsEmpty(scope); }
    if (!explicit) {
      const ss = scopeFrom(sentence);
      // A sentence naming several products or tiers does not tell us which one this clause is about.
      if (!multiScope(ss)) { scope = ss; explicit = !scopeIsEmpty(scope); }
    }
    if (!explicit && opts.inheritedScope) scope = { ...opts.inheritedScope, products: [...opts.inheritedScope.products], tiers: [...opts.inheritedScope.tiers], regions: [...opts.inheritedScope.regions] };
    else if (explicit && opts.inheritedScope) {
      // A statement that names only some dimensions keeps the inherited ones it does not name
      // ("Team workspaces store content in the US" in an answer about the EU region stays about the EU region).
      for (const d of ['products', 'tiers', 'regions'] as const) if (!scope[d].length && !scope.universal) scope[d] = [...opts.inheritedScope[d]];
    }
    const scopeRegions = isResidency ? scope.regions : [];
    const polarity = polarityOf(clause);
    const { modality, condition } = modalityOf(clause);
    const subject = /\bsub-?processors?\b/i.test(sentence) ? 'subprocessor' : subjectOf(clause);
    const event: Proposition['event'] = /terminat|contract (exit|end)|on exit|end of (the )?(contract|engagement|agreement|subscription)|offboard|cancell?ation|after (the )?(contract|engagement|agreement|project)|project closure|account clos/i.test(clause) ? 'after_exit' : 'ongoing';
    // Every distinct statement in the clause is extracted ("backups run nightly and are retained for 30 days" is a
    // frequency AND a retention statement). A generic predicate gives way to a more specific one.
    const chosen = defs.filter((d, i) => defs.findIndex((o) => o.id === d.id) === i && !(SUPERSEDED_BY[d.id] ?? []).some((x) => defs.some((o) => o.id === x)));
    // Several duration statements in one clause ("RTO: 8 hours RPO: 24 hours"): each value belongs to the nearest
    // preceding predicate keyword.
    const durDefs = chosen.filter((d) => d.value === 'duration');
    const anchors = durDefs.map((d) => ({ id: d.id, at: clause.search(ANCHOR[d.id] ?? d.re) }));
    const ownerOf = (index: number) => {
      if (durDefs.length < 2) return durDefs[0]?.id;
      const before = anchors.filter((a) => a.at >= 0 && a.at <= index).sort((a, b) => b.at - a.at)[0];
      return (before ?? anchors.filter((a) => a.at >= 0).sort((a, b) => a.at - b.at)[0])?.id;
    };
    for (const def of chosen.slice(0, 4)) {
    const base = { text: clause.trim(), predicate: def.id, subject, polarity, modality, condition, event, scope, scopeExplicit: explicit, cert: null as CertStatus, comparator: '=' as Comparator, value: null as number | string | null, unit: null as string | null, norm: null as number | string | null };
    if (def.id.startsWith('cert:')) {
      const cs = certStatusOf(clause);
      out.push({ ...base, predicate: def.id === 'cert:soc2_type2' ? 'cert:soc2' : def.id, cert: polarity === 'negative' && (cs === 'certified' || cs === 'type1' || cs === 'type2' || cs === null) ? 'not_certified' : cs, value: /Type\s*(II|2)\b/i.test(clause) ? 'Type II' : /Type\s*(I|1)\b(?!I)/i.test(clause) ? 'Type I' : null });
      continue;
    }
    switch (def.value) {
      case 'duration': {
        const ds = parseDurations(clause).filter((d) => ownerOf(d.index) === def.id);
        if (!ds.length) { out.push(base); break; }
        for (const d of ds) out.push({ ...base, value: d.value, unit: d.unit, norm: d.hours, comparator: comparatorBefore(clause, d.index) });
        break;
      }
      case 'percent': {
        const ps = [...clause.matchAll(/\b(\d{2}(?:\.\d{1,3})?)\s*%/g)];
        if (!ps.length) { out.push(base); break; }
        for (const p of ps) out.push({ ...base, value: Number(p[1]), unit: '%', norm: Number(p[1]), comparator: comparatorBefore(clause, p.index!) === '<=' ? '<=' : /at least|minimum|no less than/i.test(clause) ? '>=' : '=' });
        break;
      }
      case 'frequency': {
        const f = frequencyOf(clause);
        out.push(f ? { ...base, value: f.value, unit: 'frequency', norm: f.hours } : base);
        break;
      }
      case 'tls': {
        const m = /\bTLS\s*v?(1\.[0-3])\b/i.exec(clause);
        out.push(m ? { ...base, value: `TLS ${m[1]}`, unit: 'tls', norm: Number(m[1]), comparator: /\b(or (higher|above|later|newer)|\+|minimum|at least)/i.test(clause) ? '>=' : '=' } : base);
        break;
      }
      case 'aes': {
        const m = /\bAES[-\s]?(\d{3})\b/i.exec(clause);
        out.push(m ? { ...base, predicate: 'encryption_at_rest', value: `AES-${m[1]}`, unit: 'bits', norm: Number(m[1]) } : base);
        break;
      }
      case 'count': {
        const m = /\b(\d+)\s*characters?\b/i.exec(clause);
        // "At least 14" is a lower bound; "the minimum length is 10" states the minimum itself (an equality).
        out.push(m ? { ...base, value: Number(m[1]), unit: 'characters', norm: Number(m[1]), comparator: /\bat least\b|\bminimum of\b|\bno (fewer|less) than\b|\bor (more|longer)\b/i.test(clause) ? '>=' : '=' } : base);
        break;
      }
      case 'region': {
        const audience = audienceRegions(clause, opts.lex);
        // A region that names the audience is not a location, unless it is also named as one ("US data stays in the US").
        const regs = regionsIn(clause, opts.lex).filter((r) => !((audience.includes(r) || scopeRegions.includes(r)) && !locationNamed(clause, r, opts.lex)));
        out.push({ ...base, value: regs.length ? regs.join(', ') : null, unit: regs.length ? 'region' : null, norm: regs.length ? regs.map((r) => r.toLowerCase()).sort().join('|') : null });
        break;
      }
      default:
        if (def.id === 'support_hours') {
          const h24 = /\b24\s*[x×\/]\s*7\b|\b24 hours a day,? (7|seven) days a week\b|\bround[- ]the[- ]clock\b|\b24\/7\/365\b/i.test(clause);
          const bh = /\b\d{1,2}[:.]\d{2}\s*(to|-|–)\s*\d{1,2}[:.]\d{2}\b|\bbusiness hours\b|\bMonday to Friday\b/i.exec(clause);
          out.push(h24 ? { ...base, value: '24x7', unit: 'coverage', norm: '24x7' } : bh ? { ...base, value: 'business hours', unit: 'coverage', norm: 'business hours' } : base);
          break;
        }
        out.push(base);
    }
    }
  }
  return out;
}

/* ---------------------------------------------------------------- questions */

/** Predicate families a question asks about (keyword-based and lenient, unlike evidence extraction). */
const QUESTION_TOPICS: [RegExp, string[]][] = [
  [/\bRPO\b|recovery point/i, ['rpo']], [/\bRTO\b|recovery time/i, ['rto']],
  [/\b(notif\w*|inform\w*|tell us|alert us)\b[^?]*\b(breach|incident)|\b(breach|incident)\b[^?]*\b(notif\w*|inform\w*)/i, ['breach_notification']],
  [/\bbackups?\b[^?]*\b(kept|retain\w*|retention|stored|how long|for how many|overwritten)|\b(how long|retention)\b[^?]*\bbackups?/i, ['backup_retention']],
  [/\bbackups?\b[^?]*\b(how often|frequency|daily|hourly|taken|run)|\bhow often\b[^?]*\bbackups?/i, ['backup_frequency']],
  [/\blogs?\b[^?]*\b(retain\w*|retention|kept|how long)|\b(retain\w*|retention|how long)\b[^?]*\blogs?\b/i, ['log_retention']],
  [/\b(delet\w*|destroy\w*|purg\w*|return\w*|erase\w*)\b[^?]*\b(terminat\w*|exit|end|closure|cancel\w*|contract|engagement)/i, ['deletion', 'retention']],
  [/\b(retain\w*|retention|how long)\b/i, ['retention', 'deletion']],
  [/\buptime|availability|\bSLA\b|service level/i, ['uptime']],
  [/\b(response|respond)\b[^?]*\b(P[1-4]|priority|severity|ticket|alert)|\b(P[1-4]|priority \d|severity \d)\b[^?]*\b(respon\w*|acknowledg\w*|within|how (quickly|fast|soon))\b|\b(how (quickly|fast|soon)|within how)\b[^?]*\b(P[1-4]|priority|severity)\b/i, ['support_response']],
  [/\bsupport hours|\bhours of (operation|support)|\breach (your|the) support|\b24\s*[x×\/]\s*7\b|\bservice desk hours/i, ['support_hours']],
  [/penetration test|pen[\s-]?test/i, ['pentest']],
  [/\bpatch\w*|\bvulnerabilit\w+/i, ['vuln_remediation']],
  [/\baccess reviews?/i, ['access_review']],
  [/\bSOC\s*-?\s*2\b|\bSOC2\b/i, ['cert:soc2']], [/\bISO\s*\/?\s*(IEC\s*)?27001\b/i, ['cert:iso27001']], [/\bISO\s*\/?\s*(IEC\s*)?(9001|27017|27018|27701|22301)\b/i, ['cert:iso']],
  [/\bat rest\b|\bencrypt\w*\b(?![^?]*in transit)/i, ['encryption_at_rest']], [/\bin transit\b|\bTLS\b/i, ['encryption_in_transit']],
  [/\bmulti-?factor|\bMFA\b|\b2FA\b|two-factor/i, ['mfa']], [/\bsingle sign-?on|\bSSO\b|\bSAML\b/i, ['sso']], [/\bSCIM\b/i, ['scim']],
  [/\brotat\w*\b[^?]*\bkeys?\b|\bkeys?\b[^?]*\brotat\w*|\bkey rotation\b/i, ['key_rotation']],
  [/\bcustomer-managed|\bBYOK\b|own (encryption )?keys?/i, ['cmk']], [/\bon-?prem|\bself-hosted/i, ['on_premises']],
  [/\b(where|which (country|countries|region)|residency|hosted|located|stored in|processed in)\b/i, ['residency']],
  [/\bpasswords?\b[^?]*\b(length|characters)/i, ['password_length']], [/\baudit (logs?|events?|trail)|\bSIEM\b/i, ['audit_logs', 'log_retention']],
];

export interface QuestionFrame {
  predicates: string[];
  scope: Scope;
  /** Value the question asks to confirm, if any ("Is RTO under 4 days?"). */
  asked: { norm: number; comparator: Comparator; raw: string } | null;
  subject: string | null;
}

export function frameQuestion(text: string, lex: Lexicon, projectScope?: string | null): QuestionFrame {
  const predicates = uniq(QUESTION_TOPICS.filter(([re]) => re.test(text)).flatMap(([, p]) => p));
  const scope = scopeOf(text, lex);
  if (projectScope && !scope.products.includes(projectScope) && lex.products.includes(projectScope)) scope.products.push(projectScope);
  const d = parseDurations(text)[0];
  const asked = d ? { norm: d.hours, comparator: /\b(under|less than|within|no more than|at most|below)\b/i.test(text.slice(Math.max(0, d.index - 30), d.index)) ? '<=' as const : /\b(at least|more than|over|minimum)\b/i.test(text.slice(Math.max(0, d.index - 30), d.index)) ? '>=' as const : '=' as const, raw: d.raw } : null;
  return { predicates, scope, asked, subject: subjectOf(text) };
}

/* ---------------------------------------------------------------- comparison */

export type ScopeFit = 'applies' | 'universal' | 'other_scope' | 'unstated';

/**
 * Does a statement with scope `ev` apply to the scope `want`? Missing scope is NOT assumed universal:
 * an unscoped statement is "unstated" when a specific product/tier/region is wanted.
 */
export function scopeFit(want: Scope, ev: Scope): ScopeFit {
  const dims: ('products' | 'tiers' | 'regions')[] = ['products', 'tiers', 'regions'];
  let unstated = false;
  for (const d of dims) {
    if (!want[d].length) continue;
    if (ev[d].length) {
      if (!want[d].some((w) => ev[d].some((e) => e.toLowerCase() === w.toLowerCase()))) return 'other_scope';
    } else if (!ev.universal) unstated = true;
  }
  if (unstated) return 'unstated';
  if (ev.universal) return 'universal';
  return 'applies';
}

/** Is the claimed value consistent with the evidence value, given both comparators? */
export function valueConsistent(claim: Pick<Proposition, 'norm' | 'comparator'> & { unit?: string | null }, ev: Pick<Proposition, 'norm' | 'comparator'> & { unit?: string | null }): boolean | null {
  if (claim.norm === null || ev.norm === null) return null;
  if (typeof claim.norm === 'string' || typeof ev.norm === 'string') return String(claim.norm).toLowerCase() === String(ev.norm).toLowerCase();
  const c = claim.norm, e = ev.norm;
  // Percentages and counts must match exactly; durations allow 1.5% (so "one month" ≈ "30 days", "one year" = "365 days").
  const exact = ev.unit === '%' || claim.unit === '%' || ev.unit === 'characters' || ev.unit === 'bits' || ev.unit === 'tls' || (ev.unit === undefined && c < 100.0001 && c % 1 !== 0);
  const eq = Math.abs(c - e) <= (exact ? 1e-9 : Math.max(1e-6, Math.abs(e) * 0.015));
  if (claim.comparator === '=') return eq;
  // Claim "within / under X": true if the evidence guarantees a value at most X.
  if (claim.comparator === '<=') return ev.comparator !== '>=' && e <= c + 1e-6;
  // Claim "at least X": true if the evidence guarantees at least X.
  return ev.comparator !== '<=' && e >= c - 1e-6;
}

export function describeScope(s: Scope): string {
  const parts = [...s.products, ...s.tiers.map((t) => `${t} tier`), ...s.regions];
  return parts.length ? parts.join(', ') : s.universal ? 'all customers' : 'scope not stated';
}

/** Does this text ask about any recognised structured topic? */
export const hasQuestionTopic = (text: string) => QUESTION_TOPICS.some(([re]) => re.test(text));
