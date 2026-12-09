import ExcelJS from 'exceljs';
import { listZip } from '../safe-zip.ts';
import { ParseError, type CellInfo, type ParsedDoc, type ParsedStructure, type SheetInfo } from '../types.ts';
import { SegmentBuilder, clean } from './common.ts';

const MAX_CELLS = 400_000;

export function colLetter(n: number): string {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
export function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function parseRef(ref: string): { col: number; row: number } {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref.trim());
  if (!m) throw new Error(`Bad cell reference ${ref}`);
  return { col: colNumber(m[1]!), row: Number(m[2]) };
}
export function expandRange(range: string): string[] {
  const [a, b] = range.split(':');
  if (!b) return [a!];
  const s = parseRef(a!), e = parseRef(b);
  const out: string[] = [];
  for (let r = s.row; r <= e.row && out.length < 5000; r++) for (let c = s.col; c <= e.col; c++) out.push(`${colLetter(c)}${r}`);
  return out;
}

function listValues(formula: string | undefined): string[] {
  if (!formula) return [];
  const m = /^"(.*)"$/.exec(formula.trim());
  if (!m) return [];
  return m[1]!.split(',').map((s) => s.trim()).filter(Boolean);
}

export async function parseXlsx(bytes: Uint8Array): Promise<ParsedDoc> {
  const entries = listZip(bytes);
  const warnings: string[] = [];
  if (entries.some((e) => e.name.startsWith('xl/externalLinks/'))) warnings.push('The workbook links to external workbooks. Links were not followed and linked values were not refreshed.');
  if (entries.some((e) => e.name.startsWith('xl/embeddings/') || e.name.startsWith('xl/activeX/'))) warnings.push('The workbook contains embedded objects or controls. They were ignored and never executed.');

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    throw new ParseError('xlsx_invalid', 'The workbook could not be read. It may be corrupt or use unsupported features.');
  }

  const b = new SegmentBuilder();
  const sheets: NonNullable<ParsedStructure['sheets']> = [];
  let cellCount = 0;
  let hiddenSheets = 0;
  let formulaCells = 0;

  for (const ws of wb.worksheets) {
    const state = (ws.state ?? 'visible') as SheetInfo['state'];
    const merges: string[] = ((ws.model as unknown as { merges?: string[] }).merges ?? []).slice();
    const validations: Record<string, string[]> = {};
    const dvModel = (ws as unknown as { dataValidations?: { model?: Record<string, { type?: string; formulae?: string[] }> } }).dataValidations?.model ?? {};
    for (const [addr, dv] of Object.entries(dvModel)) {
      if (dv?.type !== 'list') continue;
      const values = listValues(dv.formulae?.[0]);
      if (!values.length) continue;
      for (const a of addr.split(/\s+/)) for (const ref of a.includes(':') ? expandRange(a.replace(/^range:/, '')) : [a]) validations[ref] = values;
    }
    const mergeMaster = new Map<string, string>();
    for (const m of merges) { const cells = expandRange(m); for (const c of cells) mergeMaster.set(c, m); }

    const rows: { row: number; hidden: boolean; cells: CellInfo[] }[] = [];
    const hiddenRows: number[] = [];
    let colCount = 0;
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: CellInfo[] = [];
      row.eachCell({ includeEmpty: false }, (cell, colNum) => {
        if (++cellCount > MAX_CELLS) throw new ParseError('limits', `The workbook has more than ${MAX_CELLS} non-empty cells.`);
        if (cell.type === ExcelJS.ValueType.Merge) return; // slave of a merged range; master holds the value
        const isFormula = cell.type === ExcelJS.ValueType.Formula;
        if (isFormula) formulaCells++;
        let text: string;
        try { text = clean(cell.text ?? ''); } catch { text = ''; }
        if (!text) return;
        colCount = Math.max(colCount, colNum);
        const info: CellInfo = { ref: cell.address, col: colNum, text, isFormula };
        const m = mergeMaster.get(cell.address);
        if (m) info.merged = m;
        cells.push(info);
      });
      if (row.hidden) hiddenRows.push(rowNumber);
      if (cells.length) rows.push({ row: rowNumber, hidden: !!row.hidden, cells });
    });
    const info: SheetInfo = { name: ws.name, state, rowCount: ws.rowCount, colCount, merges, validations, hiddenRows };
    sheets.push({ info, rows });

    if (state !== 'visible') {
      hiddenSheets++;
      warnings.push(`Hidden sheet "${ws.name}" (${rows.length} non-empty rows) was not indexed. Unhide it in the source workbook if it should be evidence.`);
      continue;
    }
    if (hiddenRows.length) warnings.push(`Sheet "${ws.name}" has ${hiddenRows.length} hidden row(s); they were not indexed.`);

    b.heading(ws.name, 1, { sheet: ws.name });
    // Header row: first row among the first 15 with >= 2 short text cells, followed by data rows.
    let header: Map<number, string> | null = null;
    let headerRow = -1;
    for (const r of rows.slice(0, 15)) {
      const short = r.cells.filter((c) => c.text.length <= 40 && !c.merged && !/^\d+([.,]\d+)?$/.test(c.text));
      if (short.length >= 2 && short.length === r.cells.length && rows.some((o) => o.row > r.row)) {
        header = new Map(r.cells.map((c) => [c.col, c.text]));
        headerRow = r.row;
        break;
      }
    }
    for (const r of rows) {
      if (r.hidden || r.row === headerRow) continue;
      const first = r.cells[0]!;
      // A single merged cell spanning several columns acts as a section label.
      if (r.cells.length === 1 && first.merged && first.text.length <= 120) {
        b.heading(first.text, 2, { sheet: ws.name, row: r.row, cell: first.ref, cells: first.merged });
        continue;
      }
      const parts = r.cells.map((c) => (header && r.row > headerRow && header.get(c.col) ? `${header.get(c.col)}: ${c.text}` : c.text));
      const lastRef = r.cells[r.cells.length - 1]!.ref;
      b.add('sheet_row', parts.join(' | '), { sheet: ws.name, row: r.row, cells: `${first.ref}:${lastRef}` });
    }
  }
  if (formulaCells) warnings.push(`${formulaCells} formula cell(s) were read using their cached results; formulas were never recalculated or executed.`);
  if (!b.segments.length) warnings.push('No visible cell content was found.');
  return {
    format: 'xlsx',
    parser: 'attest-xlsx@1 (exceljs)',
    segments: b.segments,
    warnings,
    stats: { sheets: sheets.length, hiddenSheets, cells: cellCount, formulaCells },
    structure: { sheets },
  };
}
