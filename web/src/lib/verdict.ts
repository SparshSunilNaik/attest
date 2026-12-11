import type { Claim, EvidenceCheck } from './types.ts';

/**
 * How the per-source check tiles read (Session 04.1). Individual checks compare one statement with one source; the
 * overall verdict also depends on things the tiles do not show (whether the source states a value at all, the source's
 * authority, the question's scope, conflicts). So:
 * - a passing check is shown as "passed", and green only when the overall verdict is "supported";
 * - an unassessed check ("no value to compare") is never shown as passed;
 * - when every shown check passed but the verdict is not "supported", a sentence says why.
 */
export type TileState = 'pass' | 'pass_neutral' | 'fail' | 'unknown';
export interface Tile { key: 'scope' | 'value' | 'affirmation' | 'commitment' | 'certification'; label: string; state: TileState; note?: string }
export interface VerdictView { tiles: Tile[]; heading: string; explanation: string | null }

/**
 * When the verdict was decided by something a tile is about (the question's scope, a certification, a value), that
 * tile shows the verdict's finding instead of the narrower source comparison (Session 04.1 review).
 */
const OVERRIDE: Record<string, { key: Tile['key']; state: TileState; note: string }> = {
  answers_other_scope: { key: 'scope', state: 'fail', note: 'Matches the source, but about a different product, plan or region than the question asks' },
  scope_mismatch: { key: 'scope', state: 'fail', note: 'The source applies to a different scope' },
  scope_unverified: { key: 'scope', state: 'unknown', note: 'Not established for the scope the question asks about' },
  certification_unsupported: { key: 'certification', state: 'fail', note: 'Not shown as achieved by current, approved evidence' },
  value_mismatch: { key: 'value', state: 'fail', note: 'The figure or unit differs from the source' },
  value_unverified: { key: 'value', state: 'unknown', note: 'The source states no comparable value' },
  negated: { key: 'affirmation', state: 'fail', note: 'The source says the opposite' },
  conditional_omitted: { key: 'commitment', state: 'fail', note: 'The source makes this conditional' },
};

export function verdictView(claim: Pick<Claim, 'label' | 'reasons'> & { reasonCode?: string }, check: EvidenceCheck): VerdictView {
  const supported = claim.label === 'supported';
  const st = (ok: boolean | null): TileState => (ok === null ? 'unknown' : !ok ? 'fail' : supported ? 'pass' : 'pass_neutral');
  const tiles: Tile[] = [
    { key: 'scope', label: 'Scope', state: check.fit === 'unstated' ? 'unknown' : st(check.fit === 'applies' || check.fit === 'universal') },
    { key: 'value', label: 'Value', state: st(check.value) },
    { key: 'affirmation', label: 'Affirmation', state: st(check.polarity) },
    { key: 'commitment', label: 'Commitment', state: st(check.modality) },
    ...(check.cert !== null ? [{ key: 'certification' as const, label: 'Certification', state: st(check.cert) }] : []),
  ];
  const o = !supported && claim.reasonCode ? OVERRIDE[claim.reasonCode] : undefined;
  if (o) {
    const t = tiles.find((x) => x.key === o.key);
    if (t) { t.state = o.state; t.note = o.note; }
    else if (o.key === 'certification') tiles.push({ key: 'certification', label: 'Certification', state: o.state, note: o.note });
  }
  const passed = tiles.filter((t) => t.state === 'pass' || t.state === 'pass_neutral').map((t) => t.label.toLowerCase());
  const unknown = tiles.filter((t) => t.state === 'unknown').map((t) => t.label.toLowerCase());
  const failed = tiles.some((t) => t.state === 'fail');
  let explanation: string | null = null;
  if (!supported && !failed) {
    // The reason that decided the verdict, not the positive finding that may precede it.
    const decisive = claim.reasons.filter((r) => !/^(matches a cited statement|logically implied)/i.test(r)).at(-1);
    const why = decisive ? ` ${decisive.replace(/\.?$/, '.')}` : '';
    explanation = `${cap(list(passed))} ${passed.length === 1 ? 'check' : 'checks'} passed${unknown.length ? ` (${list(unknown)} could not be compared)` : ''}, but the cited source does not establish this statement on its own.${why}`;
  }
  return { tiles, heading: supported ? 'Checks against source' : 'Individual checks against source (not the overall verdict)', explanation };
}

const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? 'no') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const cap = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
