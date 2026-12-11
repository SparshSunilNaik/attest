import type { Ctx } from '../context.ts';
import { normaliseForChecks, noteLevel } from '../answer/verify.ts';

// Labels people put on their own working text. Checked only in fields a person typed or edited (never in the client's
// wording, never in answers): certain ones block a client export, likely ones need a tick.
const META_CERTAIN = /\b(internal only|internal draft|not for (the )?clients?|do not send|don'?t send|not to be sent)\b|^\s*waiting on\s*:/i;
const META_LIKELY = [/\bDRAFT\b/, /\bINTERNAL\b/, /\bWIP\b/, /\bpending (legal |security |internal )?(review|sign-?off|approval)\b/i, /\bwaiting on\b/i, /\bfor internal use\b/i];
export function metaLevel(text: string): 'certain' | 'likely' | null {
  const t = normaliseForChecks(text);
  const base = noteLevel(text);
  if (base === 'certain' || META_CERTAIN.test(t)) return 'certain';
  if (base === 'likely' || META_LIKELY.some((re) => re.test(t))) return 'likely';
  return null;
}

/**
 * Text other than answers that reaches a client-facing file (Session 04.1): the company, questionnaire and client
 * names in headings, and each question's ID, section and wording. Wording taken from the client's own questionnaire is
 * theirs and is never flagged or changed; only what a person typed or edited in Attest is checked, with the same
 * conservative policy as answers (certain → blocked; likely → explicit acknowledgement).
 */
export interface MetadataIssue { field: string; value: string; level: 'certain' | 'likely'; questionId: string | null; ref: string | null }
export const ACK_METADATA = 'metadata_possible_note';

interface QRow { id: string; ref: string | null; section: string | null; text: string; origin: string }
export function metadataIssues(ctx: Ctx, ws: { name: string }, project: { id: string; name: string; client: string }, questions: QRow[]): MetadataIssue[] {
  const out: MetadataIssue[] = [];
  const check = (field: string, value: string | null, questionId: string | null = null, ref: string | null = null) => {
    if (!value) return;
    const level = metaLevel(value);
    if (level) out.push({ field, value: value.slice(0, 160), level, questionId, ref });
  };
  check('Company name', ws.name);
  check('Questionnaire name', project.name);
  check('Client name', project.client);
  // Fields a person changed in Attest (manual questions: every field). Extracted, unedited fields are the client's.
  const edits = ctx.db.all<{ question_id: string; before: string; after: string }>('SELECT question_id, before, after FROM question_edits WHERE project_id = ? AND question_id IS NOT NULL', project.id);
  const edited = new Map<string, Set<string>>();
  for (const e of edits) {
    let b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
    try { b = JSON.parse(e.before ?? '{}') ?? {}; a = JSON.parse(e.after ?? '{}') ?? {}; } catch { /* unreadable history: treat as edited */ b = { x: 1 }; a = { x: 2 }; }
    const set = edited.get(e.question_id) ?? new Set<string>();
    for (const k of ['ref', 'section', 'text']) if (JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null)) set.add(k);
    edited.set(e.question_id, set);
  }
  const seenSections = new Set<string>();
  for (const q of questions) {
    const own = q.origin !== 'extracted';
    const changed = edited.get(q.id) ?? new Set<string>();
    if (own || changed.has('ref')) check('Question ID', q.ref, q.id, q.ref);
    if ((own || changed.has('section')) && q.section && !seenSections.has(q.section)) { seenSections.add(q.section); check('Section heading', q.section, q.id, q.ref); }
    if (own || changed.has('text')) check('Question wording', q.text, q.id, q.ref);
  }
  return out;
}
