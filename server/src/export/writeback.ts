import { zipSync, type Zippable } from 'fflate';
import ExcelJS from 'exceljs';
import { assertSafeXml, listZip, readEntry } from '../ingest/safe-zip.ts';
import { colNumber, expandRange, parseRef } from '../ingest/parsers/xlsx.ts';

export interface CellWrite { sheet: string; cell: string; text: string; dropdown?: boolean }
export interface WriteBackResult {
  bytes: Uint8Array;
  written: CellWrite[];
  skipped: { sheet: string; cell: string; reason: string }[];
  fidelity: FidelityReport;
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
  const skipped: WriteBackResult['skipped'] = [];
  const written: CellWrite[] = [];
  const bySheet = new Map<string, CellWrite[]>();
  for (const w of writes) bySheet.set(w.sheet, [...(bySheet.get(w.sheet) ?? []), w]);

  for (const [sheet, ws] of bySheet) {
    const path = targets.get(sheet);
    if (!path || !files.has(path)) { for (const w of ws) skipped.push({ sheet, cell: w.cell, reason: 'Sheet not found in the workbook' }); continue; }
    let xml = files.get(path)!.toString('utf8');
    assertSafeXml(xml, path);
    const merges = [...xml.matchAll(/<mergeCell\b[^>]*\bref="([^"]+)"/g)].map((m) => m[1]!);
    for (const w of ws) {
      const ref = w.cell.toUpperCase();
      const { col, row } = parseRef(ref);
      const merge = merges.find((m) => expandRange(m).includes(ref));
      if (merge && merge.split(':')[0] !== ref) { skipped.push({ sheet, cell: ref, reason: `Inside merged range ${merge} but not its first cell` }); continue; }
      let text = w.text;
      if (text.length > 32_000) text = text.slice(0, 31_990) + ' […]';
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
  return { bytes, written, skipped, fidelity };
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
