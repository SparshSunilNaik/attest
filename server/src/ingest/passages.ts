import type { SegmentDraft, SourceLoc } from './types.ts';

export interface PassageDraft {
  segStart: number;
  segEnd: number;
  heading: string | null;
  loc: SourceLoc;
  body: string;
}

export const PASSAGE_TARGET = 900;

/**
 * Build bounded retrieval windows over ordered segments.
 * - Table and sheet rows are self-contained: one passage each (keeps cell provenance exact).
 * - Prose is grouped within a section up to ~900 characters, with a one-segment overlap
 *   between consecutive windows so facts at a boundary are retrievable from either side.
 * - Passages never cross a heading.
 */
export function buildPassages(segments: SegmentDraft[]): PassageDraft[] {
  const out: PassageDraft[] = [];
  let win: number[] = [];
  const emit = () => {
    if (!win.length) return;
    const first = segments[win[0]!]!;
    const last = segments[win[win.length - 1]!]!;
    const loc: SourceLoc = { ...first.loc };
    if (last.loc.page && first.loc.page && last.loc.page !== first.loc.page) (loc as SourceLoc & { pageEnd?: number }).pageEnd = last.loc.page;
    out.push({ segStart: win[0]!, segEnd: win[win.length - 1]!, heading: first.heading, loc, body: win.map((i) => segments[i]!.text).join('\n') });
  };
  const len = (w: number[]) => w.reduce((n, i) => n + segments[i]!.text.length + 1, 0);
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    if (s.kind === 'heading') {
      emit();
      win = [];
      continue;
    }
    if (s.kind === 'table_row' || s.kind === 'sheet_row') {
      emit();
      win = [i];
      emit();
      win = [];
      continue;
    }
    const sameSection = win.length === 0 || segments[win[0]!]!.heading === s.heading;
    if (win.length && (!sameSection || len(win) + s.text.length > PASSAGE_TARGET)) {
      emit();
      const lastIdx = win[win.length - 1]!;
      const carry = sameSection && win.length >= 2 && segments[lastIdx]!.text.length < 400 ? [lastIdx] : [];
      win = carry;
    }
    win.push(i);
  }
  emit();
  return out;
}
