import { XMLParser } from 'fast-xml-parser';
import { assertSafeXml, readZip } from '../safe-zip.ts';
import { ParseError, type ParsedDoc, type TableStructure } from '../types.ts';
import { SegmentBuilder, clean } from './common.ts';

type XNode = Record<string, unknown>;

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: false,
});

const tagOf = (n: XNode): string => Object.keys(n).find((k) => k !== ':@') ?? '';
const kids = (n: XNode): XNode[] => (n[tagOf(n)] as XNode[] | undefined) ?? [];
const attrs = (n: XNode): Record<string, string> => (n[':@'] as Record<string, string> | undefined) ?? {};
const child = (n: XNode, tag: string): XNode | undefined => kids(n).find((c) => tagOf(c) === tag);

function parseXml(files: Map<string, Buffer>, name: string): XNode[] | null {
  const buf = files.get(name);
  if (!buf) return null;
  const xml = buf.toString('utf8');
  assertSafeXml(xml, name);
  return parser.parse(xml) as XNode[];
}

interface NumLevel { fmt: string; text: string; start: number }

function loadNumbering(files: Map<string, Buffer>): Map<string, NumLevel[]> {
  const doc = parseXml(files, 'word/numbering.xml');
  const out = new Map<string, NumLevel[]>();
  if (!doc) return out;
  const root = doc.find((n) => tagOf(n) === 'w:numbering');
  if (!root) return out;
  const abstract = new Map<string, NumLevel[]>();
  for (const n of kids(root)) {
    if (tagOf(n) === 'w:abstractNum') {
      const levels: NumLevel[] = [];
      for (const lvl of kids(n)) {
        if (tagOf(lvl) !== 'w:lvl') continue;
        const i = Number(attrs(lvl)['w:ilvl'] ?? 0);
        levels[i] = {
          fmt: attrs(child(lvl, 'w:numFmt') ?? {})['w:val'] ?? 'decimal',
          text: attrs(child(lvl, 'w:lvlText') ?? {})['w:val'] ?? `%${i + 1}.`,
          start: Number(attrs(child(lvl, 'w:start') ?? {})['w:val'] ?? 1),
        };
      }
      abstract.set(attrs(n)['w:abstractNumId'] ?? '', levels);
    }
  }
  for (const n of kids(root)) {
    if (tagOf(n) === 'w:num') {
      const absId = attrs(child(n, 'w:abstractNumId') ?? {})['w:val'] ?? '';
      out.set(attrs(n)['w:numId'] ?? '', abstract.get(absId) ?? []);
    }
  }
  return out;
}

function loadStyles(files: Map<string, Buffer>): Map<string, { name: string; outline: number | null }> {
  const doc = parseXml(files, 'word/styles.xml');
  const out = new Map<string, { name: string; outline: number | null }>();
  const root = doc?.find((n) => tagOf(n) === 'w:styles');
  if (!root) return out;
  for (const s of kids(root)) {
    if (tagOf(s) !== 'w:style') continue;
    const id = attrs(s)['w:styleId'] ?? '';
    const name = attrs(child(s, 'w:name') ?? {})['w:val'] ?? id;
    const ppr = child(s, 'w:pPr');
    const ol = ppr ? child(ppr, 'w:outlineLvl') : undefined;
    out.set(id, { name, outline: ol ? Number(attrs(ol)['w:val']) : null });
  }
  return out;
}

const roman = (n: number): string => {
  const m: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let r = '';
  for (const [v, s] of m) while (n >= v) { r += s; n -= v; }
  return r;
};
function fmtNum(n: number, fmt: string): string {
  switch (fmt) {
    case 'lowerLetter': return String.fromCharCode(96 + (((n - 1) % 26) + 1));
    case 'upperLetter': return String.fromCharCode(64 + (((n - 1) % 26) + 1));
    case 'lowerRoman': return roman(n);
    case 'upperRoman': return roman(n).toUpperCase();
    case 'bullet': case 'none': return '';
    default: return String(n);
  }
}

export function parseDocx(bytes: Uint8Array): ParsedDoc {
  const files = readZip(bytes, (n) => /^word\/(document|numbering|styles)\.xml$|^word\/_rels\/document\.xml\.rels$|^word\/media\//.test(n));
  const warnings: string[] = [];
  const doc = parseXml(files, 'word/document.xml');
  if (!doc) throw new ParseError('docx_invalid', 'The document body could not be read.');
  const rels = files.get('word/_rels/document.xml.rels')?.toString('utf8') ?? '';
  if (/TargetMode="External"/i.test(rels)) warnings.push('The document references external resources (links or templates). They were not fetched.');
  const mediaCount = [...files.keys()].filter((k) => k.startsWith('word/media/')).length;
  if (mediaCount) warnings.push(`${mediaCount} embedded image(s) were not analysed (no OCR); text inside images is not indexed.`);

  const numbering = loadNumbering(files);
  const styles = loadStyles(files);
  const counters = new Map<string, number[]>();
  const b = new SegmentBuilder();
  const tables: TableStructure[] = [];
  let paragraphIndex = 0;
  let trackedChanges = false;

  const textOf = (n: XNode): string => {
    let out = '';
    const walk = (x: XNode) => {
      const t = tagOf(x);
      if (t === '#text') { out += String(x['#text']); return; }
      if (t === 'w:del' || t === 'w:delText' || t === 'w:instrText' || t === 'w:rPr' || t === 'w:pPr' || t === 'mc:Fallback') { if (t === 'w:del') trackedChanges = true; return; }
      if (t === 'w:ins') trackedChanges = true;
      if (t === 'w:tab') { out += '\t'; return; }
      if (t === 'w:br' || t === 'w:cr') { out += ' '; return; }
      if (t === 'w:noBreakHyphen') { out += '-'; return; }
      for (const c of kids(x)) walk(c);
    };
    walk(n);
    return out;
  };

  const headingLevel = (p: XNode): number | null => {
    const ppr = child(p, 'w:pPr');
    if (!ppr) return null;
    const ol = child(ppr, 'w:outlineLvl');
    if (ol) { const v = Number(attrs(ol)['w:val']); if (v < 9) return v + 1; }
    const sid = attrs(child(ppr, 'w:pStyle') ?? {})['w:val'];
    if (!sid) return null;
    const st = styles.get(sid);
    const name = (st?.name ?? sid).toLowerCase();
    if (name === 'title') return 1;
    const m = /heading\s*(\d)/.exec(name) ?? /^heading(\d)$/i.exec(sid);
    if (m) return Number(m[1]);
    if (st?.outline != null && st.outline < 9) return st.outline + 1;
    return null;
  };

  const numberLabel = (p: XNode): { label: string; bullet: boolean } | null => {
    const ppr = child(p, 'w:pPr');
    const numPr = ppr ? child(ppr, 'w:numPr') : undefined;
    if (!numPr) return null;
    const numId = attrs(child(numPr, 'w:numId') ?? {})['w:val'] ?? '';
    const ilvl = Number(attrs(child(numPr, 'w:ilvl') ?? {})['w:val'] ?? 0);
    if (numId === '0') return null;
    const levels = numbering.get(numId) ?? [];
    const c = counters.get(numId) ?? [];
    for (let i = 0; i <= ilvl; i++) if (c[i] === undefined) c[i] = (levels[i]?.start ?? 1) - 1;
    c[ilvl] = (c[ilvl] ?? 0) + 1;
    c.length = ilvl + 1;
    counters.set(numId, c);
    const lvl = levels[ilvl];
    if (!lvl || lvl.fmt === 'bullet') return { label: '', bullet: true };
    const label = lvl.text.replace(/%(\d)/g, (_, d: string) => fmtNum(c[Number(d) - 1] ?? 1, levels[Number(d) - 1]?.fmt ?? 'decimal'));
    return { label, bullet: false };
  };

  const handleParagraph = (p: XNode) => {
    const idx = paragraphIndex++;
    const text = clean(textOf(p).replace(/\t/g, ' '));
    const level = headingLevel(p);
    const num = numberLabel(p);
    if (!text) return;
    if (level !== null) {
      b.heading((num?.label ? `${num.label} ` : '') + text, level, { paragraph: idx });
      return;
    }
    if (num) {
      b.add('list_item', (num.label ? `${num.label} ` : '') + text, { paragraph: idx });
      return;
    }
    b.add('paragraph', text, { paragraph: idx });
  };

  const handleTable = (tbl: XNode) => {
    const index = tables.length;
    const rows: { cells: string[] }[] = [];
    for (const tr of kids(tbl)) {
      if (tagOf(tr) !== 'w:tr') continue;
      const cells: string[] = [];
      for (const tc of kids(tr)) {
        if (tagOf(tc) !== 'w:tc' && tagOf(tc) !== 'w:sdt') continue;
        const paras: string[] = [];
        const collect = (x: XNode) => {
          for (const c of kids(x)) {
            const t = tagOf(c);
            if (t === 'w:p') { const s = clean(textOf(c).replace(/\t/g, ' ')); if (s) paras.push(s); }
            else if (t === 'w:tbl' || t === 'w:sdt' || t === 'w:sdtContent' || t === 'w:tc' || t === 'w:tr') collect(c);
          }
        };
        collect(tc);
        cells.push(paras.join(' / '));
      }
      rows.push({ cells });
    }
    tables.push({ index, rows, afterParagraph: paragraphIndex - 1 });
    const header = rows[0]?.cells ?? [];
    const looksHeader = rows.length > 1 && header.length > 1 && header.every((h) => h.length > 0 && h.length < 50);
    rows.forEach((r, ri) => {
      if (ri === 0 && looksHeader) return;
      const parts = r.cells.map((c, ci) => (c ? (looksHeader && header[ci] ? `${header[ci]}: ${c}` : c) : '')).filter(Boolean);
      if (parts.length) b.add('table_row', parts.join(' | '), { table: index, tableRow: ri });
    });
  };

  const walkBody = (nodes: XNode[]) => {
    for (const n of nodes) {
      const t = tagOf(n);
      if (t === 'w:p') handleParagraph(n);
      else if (t === 'w:tbl') handleTable(n);
      else if (t === 'w:sdt' || t === 'w:sdtContent' || t === 'w:customXml') walkBody(kids(n));
    }
  };

  const root = doc.find((n) => tagOf(n) === 'w:document');
  const body = root ? child(root, 'w:body') : undefined;
  if (!body) throw new ParseError('docx_invalid', 'The document has no body.');
  walkBody(kids(body));
  if (trackedChanges) warnings.push('The document contains tracked changes: insertions were included, deletions were ignored.');
  if (!b.segments.length) warnings.push('No text content was found in the document body.');
  return {
    format: 'docx',
    parser: 'attest-docx@1',
    segments: b.segments,
    warnings,
    stats: { paragraphs: paragraphIndex, tables: tables.length, images: mediaCount },
    structure: { tables },
  };
}
