import { zipSync, type Zippable } from 'fflate';
import ExcelJS from 'exceljs';
import { assertSafeXml, listZip, readEntry } from '../ingest/safe-zip.ts';
import { colNumber, expandRange, parseRef } from '../ingest/parsers/xlsx.ts';

export interface CellWrite { sheet: string; cell: string; text: string }
export interface WriteBackResult {
  bytes: Uint8Array;
  written: CellWrite[];
  skipped: { sheet: string; cell: string; reason: string }[];
  /** Cells whose drop-down list only accepts certain values: the matching value was written, the rest was not. */
  reduced: { sheet: string; cell: string; kept: string; reason: string }[];
  fidelity: FidelityReport;
}

const xmlDecode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Reads the allowed values of list validations: literal lists, and lists that point at cells (another sheet, the
 * same sheet or a defined name), resolved from the workbook itself. null when they cannot be read. */
function listResolver(files: Map<string, Buffer>, targets: Map<string, string>) {
  const shared: string[] = [];
  const sst = files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  for (const si of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(xmlDecode([...si[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const wbXml = files.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const names = new Map<string, string>();
  for (const m of wbXml.matchAll(/<definedName\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/definedName>/g)) names.set(xmlDecode(m[1]!).toLowerCase(), xmlDecode(m[2]!).trim());
  const cellValue = (sheetXml: string, ref: string): string | null => {
    const c = new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*?(?:/>|>([\\s\\S]*?)</c>)`).exec(sheetXml);
    if (!c || !c[1]) return null;
    const type = /\bt="([^"]+)"/.exec(c[0])?.[1];
    if (type === 'inlineStr') return xmlDecode([...c[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
    const v = /<v>([\s\S]*?)<\/v>/.exec(c[1])?.[1];
    if (v === undefined) return null;
    return type === 's' ? shared[Number(v)] ?? null : xmlDecode(v);
  };
  const resolve = (formula: string, sheetXml: string, depth = 0): string[] | null => {
    const f = xmlDecode(formula).trim().replace(/^=/, '');
    const lit = /^"([\s\S]*)"$/.exec(f);
    if (lit) return lit[1]!.split(',').map((v) => v.trim()).filter(Boolean);
    if (depth < 2 && names.has(f.toLowerCase())) return resolve(names.get(f.toLowerCase())!, sheetXml, depth + 1);
    const m = /^(?:(?:'((?:[^']|'')+)'|([^!'"]+))!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(f);
    if (!m) return null;
    const sheetName = m[1]?.replace(/''/g, "'") ?? m[2];
    const xml = sheetName ? (targets.get(sheetName) && files.get(targets.get(sheetName)!)?.toString('utf8')) : sheetXml;
    if (!xml) return null;
    const c1 = colNumber(m[3]!.toUpperCase()), r1 = Number(m[4]), c2 = m[5] ? colNumber(m[5].toUpperCase()) : c1, r2 = m[6] ? Number(m[6]) : r1;
    if ((Math.abs(c2 - c1) + 1) * (Math.abs(r2 - r1) + 1) > 500) return null;
    const out: string[] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
      let col = '', n = c; while (n > 0) { col = String.fromCharCode(65 + ((n - 1) % 26)) + col; n = Math.floor((n - 1) / 26); }
      const v = cellValue(xml, `${col}${r}`); if (v !== null && v.trim()) out.push(v.trim());
    }
    return out.length ? out : null;
  };
  return (sheetXml: string) => [
    ...[...sheetXml.matchAll(/<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g)]
      .filter((m) => /\btype="list"/.test(m[1]!))
      .map((m) => ({ refs: (/\bsqref="([^"]+)"/.exec(m[1]!)?.[1] ?? '').split(/\s+/).filter(Boolean), values: resolve(/<formula1>([\s\S]*?)<\/formula1>/.exec(m[2]!)?.[1] ?? '', sheetXml) })),
    // Excel 2010+ stores cross-sheet lists in the sheet's extension list (x14:dataValidation with xm:f / xm:sqref).
    ...[...sheetXml.matchAll(/<(\w+):dataValidation\b([^>]*)>([\s\S]*?)<\/\1:dataValidation>/g)]
      .filter((m) => /\btype="list"/.test(m[2]!))
      .map((m) => ({
        refs: (/<\w+:sqref>([\s\S]*?)<\/\w+:sqref>/.exec(m[3]!)?.[1] ?? /\bsqref="([^"]+)"/.exec(m[2]!)?.[1] ?? '').trim().split(/\s+/).filter(Boolean),
        values: resolve(/<\w+:formula1>[\s\S]*?<\w+:f>([\s\S]*?)<\/\w+:f>/.exec(m[3]!)?.[1] ?? /<\w+:formula1>([\s\S]*?)<\/\w+:formula1>/.exec(m[3]!)?.[1] ?? '', sheetXml),
      })),
  ];
}
function inRange(range: string, col: number, row: number): boolean {
  const [a, b] = range.toUpperCase().split(':');
  const p = parseRef(a!); const q = b ? parseRef(b) : p;
  return col >= Math.min(p.col, q.col) && col <= Math.max(p.col, q.col) && row >= Math.min(p.row, q.row) && row <= Math.max(p.row, q.row);
}
/** The list value an answer starts with ("Yes. Customer data…" → "Yes"; "Partially" → "Partial"), longest first. */
function listValueFor(text: string, values: string[]): string | null {
  const t = text.trim().toLowerCase();
  const exact = values.find((v) => v.toLowerCase() === t);
  if (exact) return exact;
  const pre = values.filter((v) => v && (t.startsWith(v.toLowerCase()) && !/[a-z0-9]/.test(t.charAt(v.length)) || (v.toLowerCase() === 'partial' && t.startsWith('partially')))).sort((a, b) => b.length - a.length);
  return pre[0] ?? null;
}
export interface FidelityReport {
  ok: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
}

const xmlEscape = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function sheetTargets(files: Map<string, Buffer>): Map<string, string> {
  const wb = files.get('xl/workbook.xml')!.toString('utf8');
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  assertSafeXml(wb, 'xl/workbook.xml');
  const relMap = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) relMap.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const out = new Map<string, string>();
  for (const m of wb.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[0])?.[1];
    const rid = /\br:id="([^"]+)"/.exec(m[0])?.[1];
    if (name && rid && relMap.has(rid)) out.set(name.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"), relMap.get(rid)!.replace(/\/\.\//g, '/'));
  }
  return out;
}

/**
 * Write answers into a COPY of the original workbook by patching only the target cells' XML.
 * Every other package part is carried over byte-for-byte (after decompression), so styles, formulas,
 * data validation, merged cells, hidden sheets and defined names are untouched. The imported original
 * is never modified. A fidelity check compares original and output afterwards.
 */
export async function writeBackXlsx(original: Uint8Array, writes: CellWrite[]): Promise<WriteBackResult> {
  const entries = listZip(original);
  const files = new Map<string, Buffer>();
  for (const e of entries) if (!e.name.endsWith('/')) files.set(e.name, readEntry(original, e));
  const targets = sheetTargets(files);
  const listValidations = listResolver(files, targets);
  const skipped: WriteBackResult['skipped'] = [];
  const reduced: WriteBackResult['reduced'] = [];
  const written: CellWrite[] = [];
  const violations: string[] = [];
  const bySheet = new Map<string, CellWrite[]>();
  for (const w of writes) bySheet.set(w.sheet, [...(bySheet.get(w.sheet) ?? []), w]);

  for (const [sheet, ws] of bySheet) {
    const path = targets.get(sheet);
    if (!path || !files.has(path)) { for (const w of ws) skipped.push({ sheet, cell: w.cell, reason: 'Sheet not found in the workbook' }); continue; }
    let xml = files.get(path)!.toString('utf8');
    assertSafeXml(xml, path);
    const merges = [...xml.matchAll(/<mergeCell\b[^>]*\bref="([^"]+)"/g)].map((m) => m[1]!);
    const lists = listValidations(xml);
    for (const w of ws) {
      const ref = w.cell.toUpperCase();
      const { col, row } = parseRef(ref);
      const merge = merges.find((m) => expandRange(m).includes(ref));
      if (merge && merge.split(':')[0] !== ref) { skipped.push({ sheet, cell: ref, reason: `Inside merged range ${merge} but not its first cell` }); continue; }
      let text = w.text;
      if (text.length > 32_000) text = text.slice(0, 31_990) + ' […]';
      // A drop-down cell keeps only an allowed value (Session 04.1 review): never a sentence the list would reject.
      const list = lists.find((l) => l.refs.some((r) => inRange(r, col, row)));
      if (list && !list.values) { skipped.push({ sheet, cell: ref, reason: 'The cell has a drop-down whose allowed values Attest cannot read; enter this answer by hand' }); continue; }
      if (list?.values) {
        // An unapproved answer cannot carry its DRAFT marker in a drop-down cell, so it is not written there at all.
        if (/^\[DRAFT – not approved\]/.test(text)) { skipped.push({ sheet, cell: ref, reason: 'Unapproved answer not written into a drop-down cell (it could not be marked DRAFT there)' }); continue; }
        const v = listValueFor(text, list.values);
        if (!v) { skipped.push({ sheet, cell: ref, reason: `The cell only accepts ${list.values.join(', ')}; the answer does not start with one of them` }); continue; }
        if (v !== text) reduced.push({ sheet, cell: ref, kept: v, reason: `The cell only accepts ${list.values.join(', ')}; the rest of the answer was not written` });
        text = v;
      }
      const rowRe = new RegExp(`<row\\b[^>]*\\br="${row}"[^>]*?(?:/>|>([\\s\\S]*?)</row>)`);
      const rm = rowRe.exec(xml);
      const newCell = (style: string) => `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
      if (rm) {
        const rowXml = rm[0];
        const cellRe = new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`);
        const cm = cellRe.exec(rowXml);
        let nextRow: string;
        if (cm) {
          if (/<f[\s>]/.test(cm[0])) { skipped.push({ sheet, cell: ref, reason: 'The answer cell contains a formula; it was left unchanged' }); continue; }
          const style = /\bs="(\d+)"/.exec(cm[0]);
          nextRow = rowXml.replace(cm[0], newCell(style ? ` s="${style[1]}"` : ''));
        } else {
          const open = rowXml.endsWith('/>') ? rowXml.slice(0, -2) + '>' : rowXml.slice(0, rowXml.indexOf('>') + 1);
          const inner = rowXml.endsWith('/>') ? '' : rowXml.slice(open.length, -'</row>'.length);
          const cells = [...inner.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)];
          const after = cells.find((c) => colNumber(c[1]!) > col);
          const rowStyle = /\bs="(\d+)"[^>]*\bcustomFormat="1"/.exec(open);
          const cellXml = newCell(rowStyle ? ` s="${rowStyle[1]}"` : '');
          const newInner = after ? inner.slice(0, after.index) + cellXml + inner.slice(after.index) : inner + cellXml;
          nextRow = `${open}${newInner}</row>`;
        }
        xml = xml.slice(0, rm.index) + nextRow + xml.slice(rm.index + rowXml.length);
      } else {
        const rows = [...xml.matchAll(/<row\b[^>]*\br="(\d+)"/g)];
        const after = rows.find((r) => Number(r[1]) > row);
        const rowXml = `<row r="${row}">${newCell('')}</row>`;
        if (after) xml = xml.slice(0, after.index) + rowXml + xml.slice(after.index);
        else if (/<sheetData\s*\/>/.test(xml)) xml = xml.replace(/<sheetData\s*\/>/, `<sheetData>${rowXml}</sheetData>`);
        else xml = xml.replace('</sheetData>', `${rowXml}</sheetData>`);
      }
      written.push({ sheet, cell: ref, text });
      const after = lists.find((l) => l.refs.some((r) => inRange(r, col, row)));
      if (after && !(after.values ?? []).includes(text)) violations.push(`${sheet}!${ref}`);
    }
    files.set(path, Buffer.from(xml, 'utf8'));
  }

  const zippable: Zippable = {};
  for (const e of entries) {
    if (e.name.endsWith('/')) continue;
    zippable[e.name] = [new Uint8Array(files.get(e.name)!), { level: 6, mtime: new Date('2026-01-01T00:00:00Z') }];
  }
  const bytes = zipSync(zippable);
  const fidelity = await checkFidelity(original, bytes, written);
  fidelity.checks.push({ name: 'drop-down answers', ok: violations.length === 0, detail: violations.length ? `${violations.length} written cell(s) hold a value their drop-down list does not allow: ${violations.slice(0, 5).join(', ')}` : 'Every answer written into a drop-down cell is one of its allowed values.' });
  fidelity.ok = fidelity.checks.every((c) => c.ok);
  return { bytes, written, skipped, reduced, fidelity };
}

/** Compare original and written workbooks: only the written cells may differ. */
export async function checkFidelity(original: Uint8Array, output: Uint8Array, written: CellWrite[]): Promise<FidelityReport> {
  const checks: FidelityReport['checks'] = [];
  const a = new ExcelJS.Workbook();
  const b = new ExcelJS.Workbook();
  try {
    await a.xlsx.load(Buffer.from(original) as unknown as ArrayBuffer);
    await b.xlsx.load(Buffer.from(output) as unknown as ArrayBuffer);
  } catch {
    return { ok: false, checks: [{ name: 'opens', ok: false, detail: 'The written workbook could not be re-opened.' }] };
  }
  checks.push({ name: 'opens', ok: true, detail: 'The written workbook re-opens.' });
  const names = (wb: ExcelJS.Workbook) => wb.worksheets.map((w) => `${w.name}:${w.state}`).join('|');
  checks.push({ name: 'sheets', ok: names(a) === names(b), detail: `Sheets and visibility: ${names(b)}` });
  const targets = new Set(written.map((w) => `${w.sheet}!${w.cell}`));
  let cellDiffs = 0, formulaDiffs = 0, mergeDiffs = 0, dvDiffs = 0, styleDiffs = 0, formulas = 0;
  for (const wa of a.worksheets) {
    const wbSheet = b.getWorksheet(wa.name);
    if (!wbSheet) continue;
    const ma = JSON.stringify(((wa.model as unknown as { merges?: string[] }).merges ?? []).slice().sort());
    const mb = JSON.stringify(((wbSheet.model as unknown as { merges?: string[] }).merges ?? []).slice().sort());
    if (ma !== mb) mergeDiffs++;
    const dva = JSON.stringify((wa as unknown as { dataValidations: { model: unknown } }).dataValidations.model);
    const dvb = JSON.stringify((wbSheet as unknown as { dataValidations: { model: unknown } }).dataValidations.model);
    if (dva !== dvb) dvDiffs++;
    const seen = new Set<string>();
    const compare = (addr: string) => {
      if (seen.has(addr)) return;
      seen.add(addr);
      if (targets.has(`${wa.name}!${addr}`)) return;
      const ca = wa.getCell(addr), cb = wbSheet.getCell(addr);
      if (ca.type === ExcelJS.ValueType.Formula) { formulas++; if (ca.formula !== cb.formula && JSON.stringify(ca.value) !== JSON.stringify(cb.value)) formulaDiffs++; }
      if (JSON.stringify(ca.value) !== JSON.stringify(cb.value)) cellDiffs++;
      if (JSON.stringify(ca.style ?? {}) !== JSON.stringify(cb.style ?? {})) styleDiffs++;
    };
    wa.eachRow({ includeEmpty: false }, (row) => row.eachCell({ includeEmpty: false }, (c) => compare(c.address)));
    wbSheet.eachRow({ includeEmpty: false }, (row) => row.eachCell({ includeEmpty: false }, (c) => compare(c.address)));
  }
  checks.push({ name: 'untouched cells', ok: cellDiffs === 0, detail: cellDiffs ? `${cellDiffs} non-target cell(s) differ` : 'All non-target cell values are identical.' });
  checks.push({ name: 'formulas', ok: formulaDiffs === 0, detail: `${formulas} formula cell(s) compared; ${formulaDiffs} differ.` });
  checks.push({ name: 'merged cells', ok: mergeDiffs === 0, detail: mergeDiffs ? `${mergeDiffs} sheet(s) have different merges` : 'Merged ranges identical.' });
  checks.push({ name: 'data validation', ok: dvDiffs === 0, detail: dvDiffs ? `${dvDiffs} sheet(s) have different validation` : 'Data validation identical.' });
  checks.push({ name: 'styles', ok: styleDiffs === 0, detail: styleDiffs ? `${styleDiffs} non-target cell style(s) differ` : 'Non-target cell styles identical.' });
  let valueOk = 0;
  for (const w of written) {
    const v = b.getWorksheet(w.sheet)?.getCell(w.cell).text ?? '';
    if (v === w.text) valueOk++;
  }
  checks.push({ name: 'answers written', ok: valueOk === written.length, detail: `${valueOk}/${written.length} answer cells read back exactly.` });
  return { ok: checks.every((c) => c.ok), checks };
}
