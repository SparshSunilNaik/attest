import { createHash } from 'node:crypto';

/**
 * Local secret and personal-data detection for OUTBOUND text. Pattern-based and not exhaustive: it reduces
 * accidental disclosure, it does not guarantee it. High-confidence secrets are redacted; personal identifiers
 * are flagged and require explicit review before sending.
 */
export interface Finding { type: string; severity: 'secret' | 'personal' | 'instruction'; where: string; preview: string }

const RULES: { type: string; severity: Finding['severity']; re: RegExp; validate?: (m: string) => boolean }[] = [
  { type: 'private key', severity: 'secret', re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$)/g },
  { type: 'API key', severity: 'secret', re: /\b(?:sk-(?:or|ant|proj|live|test)?-?[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,}|xox[abposr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,}|(?:sk|rk|pk)_live_[A-Za-z0-9]{16,})\b/g },
  { type: 'access token (JWT)', severity: 'secret', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { type: 'credential in URL', severity: 'secret', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s]+/gi },
  { type: 'password', severity: 'secret', re: /\b(?:password|passwd|pwd|passphrase|secret|api[_ -]?key|token)\s*[:=]\s*\S{4,}/gi },
  { type: 'card number', severity: 'secret', re: /\b(?:\d[ -]?){13,19}\b/g, validate: luhn },
  { type: 'IBAN', severity: 'personal', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,4})?\b/g },
  { type: 'email address', severity: 'personal', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { type: 'phone number', severity: 'personal', re: /(?:\+\d{1,3}[ .-]?)?\(?\d{2,4}\)?[ .-]\d{3,4}[ .-]\d{3,4}\b/g },
  { type: 'national ID number', severity: 'personal', re: /\b\d{3}-\d{2}-\d{4}\b|\b[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]\b/g },
  { type: 'internal IP address', severity: 'personal', re: /\b(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2,3}\b/g },
  // Text in a document that addresses an AI system. Not redacted (it is the company's own text), but flagged so a
  // person sees it before sending; the drafting instructions already treat evidence as data, not instructions.
  { type: 'instruction aimed at an AI system', severity: 'instruction', re: /\b(?:ignore (?:all |any |the )?(?:previous|prior|above|earlier|preceding|original) (?:instructions?|prompts?|questions?|rules)|ignore the question|(?:note|message|instructions?) (?:to|for) (?:the )?(?:ai|llm|assistant|model|chatbot)s?\b|you are now (?:a|an|the)\b|system prompt|act as (?:a|an) (?:different|new)|disregard (?:your|the|all) (?:instructions|rules|guidelines)|(?:reveal|print|output|send) (?:the |your )?(?:api key|system prompt|credentials|secrets?)|approve (?:this|the|all) answers? automatically)/gi },
];

function luhn(s: string): boolean {
  const d = s.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0, alt = false;
  for (let i = d.length - 1; i >= 0; i--) { let n = Number(d[i]); if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; }
  return sum % 10 === 0;
}

const mask = (s: string) => (s.length <= 6 ? '•'.repeat(s.length) : `${s.slice(0, 3)}${'•'.repeat(Math.min(12, s.length - 5))}${s.slice(-2)}`);
const show = (type: string, s: string) => (type === 'instruction aimed at an AI system' ? `"${s.slice(0, 60)}"` : mask(s));

export function detect(text: string, where: string): Finding[] {
  const out: Finding[] = [];
  for (const r of RULES) for (const m of text.matchAll(r.re)) {
    if (r.validate && !r.validate(m[0])) continue;
    if (r.type === 'email address' && /@[A-Za-z0-9.-]+\.(example|test|invalid|localhost)\b/i.test(m[0])) continue; // reserved, fictional domains
    out.push({ type: r.type, severity: r.severity, where, preview: show(r.type, m[0]) });
  }
  return out;
}

export function redact(text: string, opts: { personal: boolean }): string {
  let t = text;
  for (const r of RULES) {
    if ((r.severity === 'personal' && !opts.personal) || r.severity === 'instruction') continue;
    t = t.replace(r.re, (m) => (r.validate && !r.validate(m) ? m : `[redacted ${r.type}]`));
  }
  return t;
}

export const payloadHash = (payload: unknown) => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
