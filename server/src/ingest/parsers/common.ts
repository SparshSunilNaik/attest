import type { SegmentDraft, SegmentKind, SourceLoc } from '../types.ts';

export const MAX_SEGMENT_CHARS = 1100;

export const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t  -​]+/g, ' ').trim();

/** Split overly long text at sentence (or whitespace) boundaries into bounded pieces. */
export function splitBounded(text: string, max = MAX_SEGMENT_CHARS): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?;]+[.!?;]+["')\]]*\s*|[^.!?;]+$/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      out.push(cur.trim());
      cur = '';
    }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) {
        const piece = s.slice(i, i + max);
        if (cur) { out.push(cur.trim()); cur = ''; }
        out.push(piece.trim());
      }
      continue;
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/** Helper that tracks the heading path while emitting segments. */
export class SegmentBuilder {
  readonly segments: SegmentDraft[] = [];
  private path: { level: number; text: string }[] = [];

  heading(text: string, level: number, loc: SourceLoc) {
    const t = clean(text);
    if (!t) return;
    this.path = this.path.filter((h) => h.level < level);
    this.path.push({ level, text: t });
    this.segments.push({ kind: 'heading', text: t, heading: t, level, loc: { ...loc, headingPath: this.headingPath() } });
  }

  headingPath(): string[] {
    return this.path.map((h) => h.text);
  }

  currentHeading(): string | null {
    return this.path.length ? this.path[this.path.length - 1]!.text : null;
  }

  add(kind: SegmentKind, text: string, loc: SourceLoc) {
    const t = kind === 'table_row' || kind === 'sheet_row' ? text.trim() : clean(text);
    if (!t) return;
    for (const piece of splitBounded(t)) {
      this.segments.push({ kind, text: piece, heading: this.currentHeading(), loc: { ...loc, headingPath: this.headingPath() } });
    }
  }
}
