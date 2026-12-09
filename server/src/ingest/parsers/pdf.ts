import { ParseError, type ParsedDoc, type PdfLine } from '../types.ts';
import { SegmentBuilder, clean } from './common.ts';

const MAX_PAGES = 1500;

interface Run { x0: number; x1: number; text: string; size: number }
interface Line { y: number; size: number; runs: Run[] }

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;
const loadPdfjs = () => (pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs'));

function groupLines(items: { str: string; transform: number[]; width: number; height: number }[]): Line[] {
  const glyphs = items
    .filter((i) => i.str && i.str.trim() !== '')
    .map((i) => {
      const size = Math.abs(i.height) || Math.hypot(i.transform[2] ?? 0, i.transform[3] ?? 0) || 10;
      return { x: i.transform[4] ?? 0, y: i.transform[5] ?? 0, w: i.width, size, str: i.str };
    })
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; size: number; g: typeof glyphs }[] = [];
  for (const g of glyphs) {
    const line = lines.find((l) => Math.abs(l.y - g.y) <= Math.max(2, 0.45 * Math.min(l.size, g.size)));
    if (line) line.g.push(g);
    else lines.push({ y: g.y, size: g.size, g: [g] });
  }
  return lines
    .map((l) => {
      const gs = l.g.sort((a, b) => a.x - b.x);
      const runs: Run[] = [];
      for (const g of gs) {
        const last = runs[runs.length - 1];
        const gap = last ? g.x - last.x1 : Infinity;
        if (last && gap < Math.max(g.size * 1.2, 6)) {
          last.text += (gap > g.size * 0.15 && !last.text.endsWith(' ') && !g.str.startsWith(' ') ? ' ' : '') + g.str;
          last.x1 = Math.max(last.x1, g.x + g.w);
        } else runs.push({ x0: g.x, x1: g.x + g.w, text: g.str, size: g.size });
      }
      for (const r of runs) r.text = clean(r.text);
      const size = Math.max(...gs.map((g) => g.size));
      return { y: l.y, size, runs: runs.filter((r) => r.text) };
    })
    .filter((l) => l.runs.length)
    .sort((a, b) => b.y - a.y);
}

/** Find a vertical gutter that separates two text columns (not a table). Returns its x or null. */
function findGutter(lines: Line[], width: number): number | null {
  if (lines.length < 8) return null;
  let best: { x: number; both: number } | null = null;
  for (let x = width * 0.3; x <= width * 0.7; x += 3) {
    let crossing = 0;
    let both = 0;
    for (const l of lines) {
      if (l.runs.some((r) => r.x0 < x - 1 && r.x1 > x + 1)) crossing++;
      const left = l.runs.filter((r) => r.x1 <= x);
      const right = l.runs.filter((r) => r.x0 >= x);
      if (left.length === 1 && right.length === 1 && left[0]!.text.length >= 12 && right[0]!.text.length >= 12) both++;
    }
    const sideLines = lines.length - crossing;
    if (both >= 6 && both >= sideLines * 0.35 && crossing <= lines.length * 0.35 && (!best || both > best.both)) best = { x, both };
  }
  if (!best) return null;
  const many = lines.filter((l) => l.runs.length >= 3).length;
  return many > lines.length * 0.25 ? null : best.x;
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedDoc> {
  const pdfjs = await loadPdfjs();
  const warnings: string[] = [];
  let doc;
  let task: ReturnType<PdfJs['getDocument']> | null = null;
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      disableFontFace: true,
      useSystemFonts: false,
      disableAutoFetch: true,
      disableStream: true,
      stopAtErrors: false,
      verbosity: 0,
      enableXfa: false,
    });
    doc = await task.promise;
  } catch (err) {
    const name = (err as { name?: string }).name ?? '';
    if (name === 'PasswordException') throw new ParseError('pdf_encrypted', 'The PDF is password-protected. Remove the password and import it again.');
    throw new ParseError('pdf_invalid', 'The PDF could not be read. It may be corrupt.');
  }
  const pages = doc.numPages;
  if (pages > MAX_PAGES) throw new ParseError('limits', `The PDF has ${pages} pages; the limit is ${MAX_PAGES}.`);

  const b = new SegmentBuilder();
  const pdfLines: PdfLine[] = [];
  const allSizes: number[] = [];
  const perPage: { page: number; lines: Line[]; width: number }[] = [];
  let chars = 0;
  let twoColumnPages = 0;
  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const lines = groupLines(content.items as unknown as { str: string; transform: number[]; width: number; height: number }[]);
    for (const l of lines) { for (const r of l.runs) { chars += r.text.length; allSizes.push(l.size); } }
    perPage.push({ page: p, lines, width: viewport.width });
    page.cleanup();
  }
  await task.destroy();

  // Running headers and footers: short lines repeated at the top or bottom of most pages (digits ignored,
  // so "Page 1 of 2" and "Page 2 of 2" match). They are dropped so they do not pollute evidence.
  let furniture = 0;
  if (perPage.length >= 2) {
    const key = (l: Line) => l.runs.map((r) => r.text).join(' ').toLowerCase().replace(/\d+/g, '#').trim();
    const edgeCount = new Map<string, number>();
    for (const pg of perPage) {
      const edges = new Set([...pg.lines.slice(0, 2), ...pg.lines.slice(-2)].map(key));
      for (const k of edges) edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
    }
    const repeated = new Set([...edgeCount].filter(([k, n]) => n >= Math.max(2, Math.ceil(perPage.length * 0.5)) && k.length <= 120).map(([k]) => k));
    for (const pg of perPage) {
      const edgeLines = new Set([...pg.lines.slice(0, 2), ...pg.lines.slice(-2)]);
      const before = pg.lines.length;
      pg.lines = pg.lines.filter((l) => !(edgeLines.has(l) && repeated.has(key(l))));
      furniture += before - pg.lines.length;
    }
  }
  const sorted = allSizes.slice().sort((a, c) => a - c);
  const body = sorted[Math.floor(sorted.length / 2)] ?? 10;

  for (const { page, lines, width } of perPage) {
    const gutter = findGutter(lines, width);
    if (gutter !== null) twoColumnPages++;
    // Order lines: full-width lines separate blocks; inside a block read the left column then the right column.
    type L = { y: number; size: number; runs: Run[]; column: PdfLine['column'] };
    const ordered: L[] = [];
    if (gutter === null) for (const l of lines) ordered.push({ ...l, column: 'full' });
    else {
      let left: L[] = [], right: L[] = [];
      const flush = () => { ordered.push(...left, ...right); left = []; right = []; };
      for (const l of lines) {
        const crosses = l.runs.some((r) => r.x0 < gutter - 1 && r.x1 > gutter + 1);
        const lr = l.runs.filter((r) => r.x1 <= gutter + 1);
        const rr = l.runs.filter((r) => r.x0 >= gutter - 1);
        // Lines with several runs on one side are table rows spanning the page, not column text.
        if (crosses || lr.length > 1 || rr.length > 1) { flush(); ordered.push({ ...l, column: 'full' }); continue; }
        if (lr.length) left.push({ y: l.y, size: l.size, runs: lr, column: 'left' });
        if (rr.length) right.push({ y: l.y, size: l.size, runs: rr, column: 'right' });
      }
      flush();
    }

    let tableHeader: string[] | null = null;
    let para: string[] = [];
    let paraMeta: { column: PdfLine['column']; y: number; size: number } | null = null;
    const flushPara = () => {
      if (para.length && paraMeta) b.add('paragraph', joinLines(para), { page, ...(paraMeta.column !== 'full' ? { column: paraMeta.column } : {}) });
      para = []; paraMeta = null;
    };
    for (const l of ordered) {
      const text = l.runs.map((r) => r.text).join(' ');
      pdfLines.push({ page, y: Math.round(l.y), x: Math.round(l.runs[0]!.x0), text, size: Math.round(l.size * 10) / 10, column: l.column, cells: l.runs.map((r) => r.text) });
      const isTableRow = l.runs.length >= 3 || (l.runs.length === 2 && gutter === null && l.runs[1]!.x0 - l.runs[0]!.x1 > 18);
      const isHeading = l.size >= body * 1.18 && text.length <= 120 && l.runs.length <= 2;
      if (isHeading) { flushPara(); tableHeader = null; b.heading(text, l.size >= body * 1.6 ? 1 : 2, { page }); continue; }
      if (isTableRow) {
        flushPara();
        const cells = l.runs.map((r) => r.text);
        // A run of table rows with the same column count: the first row is treated as the header, and later rows
        // carry "Header: value" labels so each row passage is self-describing.
        const looksHeader: boolean = !tableHeader && cells.every((c) => c.length <= 40 && !/\d{2,}/.test(c));
        if (tableHeader && tableHeader.length === cells.length) {
          b.add('table_row', cells.map((c, i) => `${tableHeader![i]}: ${c}`).join(' | '), { page, ...(l.column !== 'full' ? { column: l.column } : {}) });
        } else {
          b.add('table_row', cells.join(' | '), { page, ...(l.column !== 'full' ? { column: l.column } : {}) });
          tableHeader = looksHeader ? cells : null;
        }
        continue;
      }
      tableHeader = null;
      const gapOk = paraMeta && paraMeta.column === l.column && Math.abs(paraMeta.size - l.size) < 0.6 && paraMeta.y - l.y <= l.size * 1.75 && paraMeta.y > l.y;
      const listStart = /^(\d{1,3}(\.\d{1,3})*[.)]?|[a-z][.)]|[-•●▪])\s+\S/.test(text);
      if (!gapOk || listStart) flushPara();
      if (!paraMeta) paraMeta = { column: l.column, y: l.y, size: l.size };
      para.push(text);
      paraMeta.y = l.y;
    }
    flushPara();
  }

  const avgCharsPerPage = pages ? chars / pages : 0;
  const ocrNeeded = pages > 0 && avgCharsPerPage < 25;
  if (ocrNeeded) {
    warnings.push(`No usable text layer was found (${Math.round(avgCharsPerPage)} characters per page on average). This looks like a scanned or image-only PDF. OCR is not available in this version, so its content was NOT extracted and cannot be used as evidence.`);
  }
  if (furniture) warnings.push(`${furniture} repeated header/footer line(s) (e.g. page numbers) were left out of the indexed text.`);
  if (twoColumnPages) warnings.push(`${twoColumnPages} page(s) used a multi-column layout; text was re-ordered column by column. Check the source preview for reading-order errors.`);
  return {
    format: 'pdf',
    parser: 'attest-pdf@1 (pdf.js text layer)',
    segments: ocrNeeded ? [] : b.segments,
    warnings,
    stats: { pages, characters: chars, ocrNeeded, twoColumnPages },
    structure: { pdfLines: ocrNeeded ? [] : pdfLines },
  };
}

/** Join wrapped lines, repairing end-of-line hyphenation. */
function joinLines(lines: string[]): string {
  let out = '';
  for (const l of lines) {
    if (!out) { out = l; continue; }
    if (/[a-z]-$/.test(out) && /^[a-z]/.test(l)) out = out.slice(0, -1) + l;
    else out += ' ' + l;
  }
  return out;
}
