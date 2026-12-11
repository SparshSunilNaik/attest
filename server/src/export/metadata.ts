import type { Ctx } from '../context.ts';
import { certainKind, normaliseForChecks, noteLevel } from '../answer/verify.ts';

// Labels people put on their own working text. Checked only in fields a person typed or edited (never in the client's
// wording, never in answers). Separators and curly apostrophes are normalised first ("Internal-only", "Don’t send").
const META_CERTAIN = /\b(internal (use )?only|for internal use( only)?|internal draft|not for (the )?clients?|not for (external )?(use|distribution|circulation)|not for external|do ?n[o']?t (send|share|distribute|circulate)|not to be (sent|shared)|waiting on ?:)/i;
const META_LIKELY = [/\bdraft(s|\d+)?\b/i, /\binternal\b/i, /\bwip\b/i, /\bpending (legal |security |internal )?(review|sign ?off|approval)\b/i, /\bwaiting on\b/i];
const NAME_FIELDS = new Set(['Company name', 'Client name', 'Questionnaire name']);
const prep = (t: string) => normaliseForChecks(t.replace(/[\u2018\u2019\u02BC\u2032\u00B4`]/g, "'")).replace(/[-_\u2010-\u2015\u2800\u3000\u00A0]+/g, ' ').replace(/\s+/g, ' ');
export function metaLevel(text: string, field = ''): 'certain' | 'likely' | null {
  const t = prep(text);
  const kind = certainKind(text) ?? certainKind(t);
  // A proper name can legitimately contain "TBC" or "Todo" ("TBC Bank"): a placeholder match in a name needs a tick.
  if (kind === 'note' || META_CERTAIN.test(t)) return 'certain';
  if (kind === 'placeholder') {
    const rest = t.replace(/(?<![a-z])(t\.? ?b\.? ?[dca]\.?|todo|fixme)s?(?![a-z])/gi, ' ');
    return NAME_FIELDS.has(field) && /[A-Za-z]{2,}/.test(rest) ? 'likely' : 'certain';
  }
  if (noteLevel(text) === 'likely' || noteLevel(t) === 'likely' || META_LIKELY.some((re) => re.test(t))) return 'likely';
  return null;
}

export interface MetadataIssue { field: string; value: string; level: 'certain' | 'likely'; questionId: string | null; ref: string | null }
export const ACK_METADATA = 'metadata_possible_note';

interface QRow { id: string; ref: string | null; section: string | null; text: string; origin: string; originalText?: string | null }
export function metadataIssues(ctx: Ctx, ws: { name: string }, project: { id: string; name: string; client: string }, questions: QRow[]): MetadataIssue[] {
  const out: MetadataIssue[] = [];
  const check = (field: string, value: string | null, questionId: string | null = null, ref: string | null = null) => {
    if (!value) return;
    const level = metaLevel(value, field);
    if (level) out.push({ field, value: value.slice(0, 160), level, questionId, ref });
  };
  check('Company name', ws.name);
  check('Questionnaire name', project.name);
  check('Client name', project.client);
  // Fields a person changed in Attest (manual questions: every field). Extracted, unedited fields are the client's.
  const edits = ctx.db.all<{ question_id: string; before: string; after: string }>("SELECT question_id, before, after FROM question_edits WHERE project_id = ? AND question_id IS NOT NULL AND op = 'edit'", project.id);
  const edited = new Map<string, Set<string>>();
  for (const e of edits) {
    let b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
    try { b = JSON.parse(e.before ?? '{}') ?? {}; a = JSON.parse(e.after ?? '{}') ?? {}; } catch { /* unreadable history: treat as edited */ b = { x: 1 }; a = { x: 2 }; }
    const set = edited.get(e.question_id) ?? new Set<string>();
    for (const k of ['ref', 'section', 'text']) if (JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null)) set.add(k);
    edited.set(e.question_id, set);
  }
  const seenSections = new Set<string>();
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
  const mergedFrom = new Map<string, string>();
  for (const e of ctx.db.all<{ question_id: string; before: string; after: string }>("SELECT question_id, before, after FROM question_edits WHERE project_id = ? AND op = 'merge'", project.id)) {
    try { const b = JSON.parse(e.before) as { text: string }[]; mergedFrom.set(e.question_id, b.map((x) => x.text).join(' ')); } catch { /* unreadable: treated as typed */ }
  }
  for (const q of questions) {
    // The client's wording stays the client's after a split or merge, unless a person typed new text.
    const own = q.origin === 'manual'
      || (q.origin === 'split' && !(q.originalText && norm(q.originalText).includes(norm(q.text))))
      || (q.origin === 'merged' && norm(mergedFrom.get(q.id) ?? '\u0000') !== norm(q.text));
    const changed = edited.get(q.id) ?? new Set<string>();
    if (own || changed.has('ref')) check('Question ID', q.ref, q.id, q.ref);
    if ((own || changed.has('section')) && q.section && !seenSections.has(q.section)) { seenSections.add(q.section); check('Section heading', q.section, q.id, q.ref); }
    if (own || changed.has('text')) check('Question wording', q.text, q.id, q.ref);
  }
  return out;
}
