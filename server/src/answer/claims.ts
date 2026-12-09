/**
 * Deterministic claim analysis. These are heuristics that flag risk for a human reviewer;
 * they are NOT proof of correctness and are labelled as such in the interface.
 */
import { contentTerms, stem, SYNONYMS, tokenize } from '../retrieval/query.ts';

/** Commitments Attest must never invent. Each has a detector used on questions, answers and evidence. */
export const HIGH_RISK: { id: string; label: string; re: RegExp }[] = [
  { id: 'soc2', label: 'SOC 2 report or attestation', re: /\bSOC\s*-?\s*2\b|\bSOC2\b/i },
  { id: 'iso27001', label: 'ISO 27001 certification', re: /\bISO\s*\/?\s*(IEC\s*)?27001\b/i },
  { id: 'iso_other', label: 'other ISO certification', re: /\bISO\s*\/?\s*(IEC\s*)?(9001|27017|27018|27701|22301)\b/i },
  { id: 'gdpr', label: 'GDPR compliance', re: /\bGDPR\b|general data protection regulation/i },
  { id: 'hipaa_pci', label: 'HIPAA / PCI DSS compliance', re: /\bHIPAA\b|\bPCI[\s-]?DSS\b/i },
  { id: 'residency', label: 'data residency', re: /data residency|\b(stored|hosted|located|resides?|processed)\s+(only\s+)?(in|within)\s+(the\s+)?(EU|European Union|US|United States|UK|EEA|Germany|Ireland|India|Australia|Canada|[A-Z][a-z]+ region)\b|\b(eu|us|uk)-(west|east|central|north|south)-?\d?\b/i },
  { id: 'encryption', label: 'encryption implementation', re: /\bencrypt(ed|ion|s)?\b|\bAES[-\s]?\d{3}\b|\bTLS\s*1\.\d\b|\bat rest\b|\bin transit\b/i },
  { id: 'pentest', label: 'penetration testing', re: /penetration test|pen[\s-]?test/i },
  { id: 'audit', label: 'audit completion', re: /\baudit(ed|s)?\b(?! log)|\bauditor\b|\bassessment report\b/i },
  { id: 'uptime', label: 'uptime / availability guarantee', re: /\b\d{2}(\.\d+)?\s*%\s*(uptime|availability)?|\buptime\b|\bavailability (target|guarantee|commitment)\b/i },
  { id: 'sla', label: 'service-level agreement', re: /\bSLA\b|service[\s-]level (agreement|commitment|credit)|service credits?/i },
  { id: 'incident', label: 'incident response commitment', re: /incident response|notify (you|customers|affected)|notification within|breach notification|within \d+\s*(hours|days) of (discovery|becoming aware)/i },
  { id: 'dr', label: 'disaster recovery objective', re: /\bRPO\b|\bRTO\b|recovery (point|time) objective|disaster recovery/i },
  { id: 'pricing', label: 'pricing', re: /[$€£]\s?\d|\b(monthly|annual|licen[cs]e|subscription|setup|one-off) fees?\b|\bfees?\b|\bcosts?\b|\b\d+\s?(USD|EUR|GBP)\b|\bpric(e|es|ing)\b|\bper (seat|user|month|year)\b|\bdiscount/i },
  { id: 'contract', label: 'contract terms', re: /\bliabilit(y|ies)\b|\bindemnif|\bwarrant(y|ies)\b|\btermination (for|fee)|contract(ual)? (term|commitment)/i },
  { id: 'references', label: 'customer references', re: /customer references?|reference customers?|case stud(y|ies)|\bclients? (include|such as)\b/i },
  { id: 'insurance', label: 'insurance coverage', re: /\binsurance\b|\bcoverage of\b/i },
];

export const categoriesIn = (text: string): string[] => HIGH_RISK.filter((c) => c.re.test(text)).map((c) => c.id);
export const categoryLabel = (id: string) => HIGH_RISK.find((c) => c.id === id)?.label ?? id;

/** Words that weaken or negate a commitment. If evidence carries them and the answer does not, flag it. */
export const QUALIFIERS = /\b(not|no longer|never|planned|plans? to|roadmap|in progress|working towards?|aligned with|pursuing|intend(s|ed)? to|target(s|ed)? for|expected (in|by)|aim(s)? to|optional|on request|upon request|beta|pilot|only (for|in|on)|except|excluding|does not|do not|is not|are not|isn't|aren't|cannot|can't|unavailable|not yet)\b/i;

/** Positive certification status words. */
const CERT_POSITIVE = /\b(certified|certification (was |has been )?(achieved|obtained|awarded|issued|maintained)|holds? (an? |the )?(current |valid )?(ISO|SOC)|attest(ed|ation)|report (is )?available|successfully completed|audited annually)\b/i;
const CERT_NEGATIVE = /\b(not (yet )?certified|planned|in progress|working towards?|aligned with|pursuing|roadmap|intend(s)? to|target(s|ed)?|preparing for|readiness|gap assessment|no (formal )?certification)\b/i;

export function certStatus(sentence: string): 'positive' | 'negative' | null {
  if (!/\bISO\b|\bSOC\b|certif|attest/i.test(sentence)) return null;
  if (CERT_NEGATIVE.test(sentence)) return 'negative';
  if (CERT_POSITIVE.test(sentence)) return 'positive';
  return null;
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(\[])|\n+|(?<=;)\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/* ------------------------------- Facets (for conflict detection) ------------------------------- */

const TOPICS: { id: string; re: RegExp }[] = [
  { id: 'retention', re: /\b(retain(ed|s)?|retention|delet(e|ed|es|ion)|purg(e|ed)|eras(e|ed|ure)|destroy(ed)?|kept for)\b/i },
  { id: 'breach_notification', re: /\b(notif(y|ied|ication)|inform)\b.*\b(breach|incident)|\b(breach|incident)\b.*\b(notif(y|ied|ication)|inform)/i },
  { id: 'rpo', re: /\bRPO\b|recovery point/i },
  { id: 'rto', re: /\bRTO\b|recovery time/i },
  { id: 'backup_frequency', re: /\bbackups?\b.*\b(every|daily|hourly|weekly)\b|\b(every|daily|hourly|weekly)\b.*\bbackups?\b/i },
  { id: 'backup_retention', re: /\bbackups?\b.*\b(retain(ed)?|kept|stored) for\b/i },
  { id: 'uptime', re: /\buptime|availability|\bSLA\b/i },
  { id: 'pentest_frequency', re: /penetration test|pen[\s-]?test/i },
  { id: 'support_response', re: /\b(response|respond)\b.*\b(support|ticket|priority|P1|severity)\b|\b(support|ticket|P1|severity)\b.*\b(response|respond)/i },
  { id: 'log_retention', re: /\blogs?\b.*\b(retain(ed)?|kept|stored|retention)\b|\b(retain(ed)?|retention)\b.*\blogs?\b/i },
];

const OBJECTS: { id: string; re: RegExp }[] = [
  { id: 'logs', re: /\b(audit )?logs?\b/i },
  { id: 'backups', re: /\bbackups?\b/i },
  { id: 'personal data', re: /\bpersonal data\b|\bPII\b/i },
  { id: 'customer data', re: /\bcustomer (data|content|records)\b|\bclient data\b|\btenant data\b/i },
  { id: 'account data', re: /\baccount (data|information)\b/i },
  { id: 'tickets', re: /\b(support )?tickets?\b/i },
];

export interface Facet { topic: string; object: string | null; event: string; value: string; norm: number | string; sentence: string; names: string[] }

function durationHours(n: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u.startsWith('minute')) return n / 60;
  if (u.startsWith('hour')) return n;
  if (u.startsWith('business day')) return n * 24 * 1.4;
  if (u.startsWith('day')) return n * 24;
  if (u.startsWith('week')) return n * 24 * 7;
  if (u.startsWith('month')) return n * 24 * 30;
  if (u.startsWith('year')) return n * 24 * 365;
  return n;
}

const NUMWORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fourteen: 14, thirty: 30, sixty: 60, ninety: 90 };

/** Product / tier / plan names mentioned in a text: capitalised two-word names (e.g. "Vigil Advanced") plus known product names. */
export function namesIn(text: string, known: string[] = []): string[] {
  const out = new Set<string>();
  for (const k of known) if (k && text.toLowerCase().includes(k.toLowerCase())) out.add(k.toLowerCase());
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,}) ([A-Z][a-z]{2,})\b/g)) {
    if (/^(The|This|Our|We|All|Each|Data|Customer|Service|Security|Information|Section|Part|Priority|Review|Version|Head|Incident|Policy|United|European)$/.test(m[1]!)) continue;
    out.add(`${m[1]} ${m[2]}`.toLowerCase());
  }
  return [...out];
}

/** Topic of the QUESTION, used to restrict conflict detection to what is being asked. */
export function topicsOf(text: string): string[] {
  return TOPICS.filter((t) => t.re.test(text)).map((t) => t.id);
}

const AFTER_EXIT = /terminat|contract (exit|end)|on exit|end of (the )?(contract|engagement|agreement|subscription)|offboard|cancell?ation|after (the )?(contract|engagement|agreement)|account clos/i;

/**
 * Facts with comparable values (durations, percentages, frequencies) tied to a topic, an object and an event.
 * Clauses are split on sentences AND table cells, and a value only binds to a topic keyword in the same clause.
 */
export function extractFacets(text: string, known: string[] = []): Facet[] {
  const out: Facet[] = [];
  for (const sentence of splitSentences(text)) {
    const names = namesIn(sentence, known);
    const event = AFTER_EXIT.test(sentence) ? 'after_exit' : 'ongoing';
    const obj = OBJECTS.find((o) => o.re.test(sentence))?.id ?? null;
    for (const clause of sentence.split(/\s\|\s/)) {
      const topics = TOPICS.filter((t) => t.re.test(clause)).map((t) => t.id);
      if (!topics.length) continue;
      const durations = [...clause.matchAll(/\b(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen|thirty|sixty|ninety)[\s-]*(minutes?|hours?|business days?|days?|weeks?|months?|years?)\b/gi)];
      const percents = [...clause.matchAll(/\b(\d{2}(?:\.\d{1,3})?)\s*%/g)];
      const freq = /\b(annual(ly)?|once a year|every year|yearly)\b/i.test(clause) ? 'annual' : /\b(quarterly|every quarter)\b/i.test(clause) ? 'quarterly' : /\b(monthly|every month)\b/i.test(clause) ? 'monthly' : /\b(bi-?annual(ly)?|twice a year|every six months)\b/i.test(clause) ? 'semiannual' : null;
      for (const topic of topics) {
        const base = { topic, object: topic === 'retention' || topic === 'log_retention' ? (OBJECTS.find((o) => o.re.test(clause))?.id ?? obj) : null, event, sentence, names };
        if (topic === 'uptime') { for (const m of percents) out.push({ ...base, value: `${m[1]}%`, norm: Number(m[1]) }); continue; }
        if (topic === 'pentest_frequency' || topic === 'backup_frequency') {
          if (freq) out.push({ ...base, value: freq, norm: freq });
          continue;
        }
        for (const m of durations) {
          const n = NUMWORDS[m[1]!.toLowerCase()] ?? Number(m[1]);
          out.push({ ...base, value: `${m[1]} ${m[2]}`, norm: Math.round(durationHours(n, m[2]!) * 100) / 100 });
        }
      }
    }
  }
  return out;
}

/* ------------------------------- Overlap helpers ------------------------------- */

const GENERIC = new Set(['data', 'customer', 'customers', 'information', 'system', 'systems', 'process', 'processes', 'policy', 'policies', 'support', 'supports', 'provide', 'product', 'products', 'platform', 'service', 'offer', 'offered', 'available', 'ensure', 'yes', 'no', 'ensure', 'organisation', 'organization', 'team', 'staff', 'access']);

export function keyTerms(text: string): string[] {
  const terms = contentTerms(text);
  const specific = terms.filter((t) => !GENERIC.has(t));
  return specific.length ? specific : terms;
}

export function stemSet(text: string): Set<string> {
  return new Set(tokenize(text).map(stem));
}

/** Fraction of `terms` (stemmed) present in `text`. */
export function coverage(terms: string[], text: string): number {
  if (!terms.length) return 0;
  const s = stemSet(text);
  const has = (t: string) => s.has(stem(t)) || (SYNONYMS[t] ?? []).some((syn) => tokenize(syn).every((w) => s.has(stem(w))));
  return terms.filter(has).length / terms.length;
}

/** Numbers, percentages and versions that appear in a sentence (for exact-figure checks). */
export function figures(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b\d+(?:\.\d+)?\s*%|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\b/g)) {
    const v = m[0].replace(/\s+/g, '').replace(/,/g, '');
    if (/^(19|20)\d{2}$/.test(v) && !/%/.test(v)) continue; // years are dates, checked separately
    out.add(v);
  }
  return [...out];
}

export function figureIn(fig: string, text: string): boolean {
  const norm = text.replace(/(\d),(\d{3})/g, '$1$2').replace(/(\d)\s+%/g, '$1%');
  const re = new RegExp(`(^|[^\\d.])${fig.replace(/[.%]/g, (c) => (c === '.' ? '\\.' : '%'))}(?![\\d])`);
  if (re.test(norm)) return true;
  const n = Number(fig.replace('%', ''));
  const words = Object.entries(NUMWORDS).filter(([, v]) => v === n).map(([w]) => w);
  return words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
}
