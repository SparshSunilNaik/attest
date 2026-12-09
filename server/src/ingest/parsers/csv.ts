import { decodeText } from '../sniff.ts';
import { ParseError, type ParsedDoc } from '../types.ts';
import { SegmentBuilder } from './common.ts';

/** RFC 4180 CSV parser (quotes, escaped quotes, embedded newlines). Auto-detects comma/semicolon/tab. */
export function parseCsvRows(text: string, maxRows = 200_000): string[][] {
  const first = text.split('\n', 1)[0] ?? '';
  const counts = { ',': 0, ';': 0, '\t': 0 } as Record<string, number>;
  let q = false;
  for (const ch of first) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]!++; }
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[1] ?? 0) > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0] : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') { inQ = true; continue; }
    if (c === delim) { row.push(field); field = ''; continue; }
    if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
      if (rows.length > maxRows) throw new ParseError('limits', `CSV has more than ${maxRows} rows.`);
      continue;
    }
    field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function parseCsv(bytes: Uint8Array): ParsedDoc {
  const text = decodeText(bytes).replace(/^﻿/, '');
  const rows = parseCsvRows(text);
  const b = new SegmentBuilder();
  const warnings: string[] = [];
  const header = rows[0] ?? [];
  const looksHeader = header.length > 1 && header.every((h) => h.trim().length > 0 && h.trim().length < 60) && rows.length > 1;
  rows.forEach((r, idx) => {
    if (idx === 0 && looksHeader) return;
    const parts = r.map((c, ci) => {
      const v = c.trim().replace(/\s+/g, ' ');
      if (!v) return '';
      return looksHeader && header[ci]?.trim() ? `${header[ci]!.trim()}: ${v}` : v;
    }).filter(Boolean);
    if (parts.length) b.add('table_row', parts.join(' | '), { row: idx + 1 });
  });
  if (!rows.length) warnings.push('The CSV file has no rows.');
  return { format: 'csv', parser: 'attest-csv@1', segments: b.segments, warnings, stats: { rows: rows.length, headerRow: looksHeader }, structure: { csvRows: rows } };
}
