import { decodeText } from '../sniff.ts';
import type { ParsedDoc } from '../types.ts';
import { SegmentBuilder, clean } from './common.ts';

/** Plain text and Markdown: headings (Markdown `#`, setext, or short ALL-CAPS/colon lines in TXT), paragraphs, list items. */
export function parseText(bytes: Uint8Array, format: 'txt' | 'md'): ParsedDoc {
  const text = decodeText(bytes).replace(/^﻿/, '');
  const lines = text.split('\n');
  const b = new SegmentBuilder();
  const warnings: string[] = [];
  let para: string[] = [];
  let paraLine = 0;
  let inFence = false;
  const flush = () => {
    if (para.length) b.add('paragraph', para.join(' '), { line: paraLine });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const line = raw.trimEnd();
    const n = i + 1;
    if (format === 'md' && /^\s*(```|~~~)/.test(line)) { flush(); inFence = !inFence; continue; }
    if (inFence) { if (line.trim()) b.add('paragraph', line, { line: n }); continue; }
    if (!line.trim()) { flush(); continue; }
    const md = format === 'md' ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line) : null;
    if (md) { flush(); b.heading(stripMd(md[2]!), md[1]!.length, { line: n }); continue; }
    const next = lines[i + 1] ?? '';
    if (format === 'md' && para.length === 0 && /^(=+|-+)\s*$/.test(next) && next.trim().length >= 3) {
      flush(); b.heading(stripMd(line), next.startsWith('=') ? 1 : 2, { line: n }); i++; continue;
    }
    if (format === 'txt' && para.length === 0 && isTxtHeading(line, next)) { flush(); b.heading(line.replace(/:$/, ''), 2, { line: n }); continue; }
    const list = /^\s*([-*+•]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (list) { flush(); b.add('list_item', (/\d/.test(list[1]!) ? list[1] + ' ' : '') + (format === 'md' ? stripMd(list[2]!) : list[2]!), { line: n }); continue; }
    if (format === 'md' && /^\s*\|.*\|\s*$/.test(line)) {
      flush();
      if (/^\s*\|?\s*:?-{2,}/.test(line)) continue;
      b.add('table_row', line.split('|').map((c) => clean(stripMd(c))).filter(Boolean).join(' | '), { line: n });
      continue;
    }
    if (!para.length) paraLine = n;
    para.push(format === 'md' ? stripMd(line.trim()) : line.trim());
  }
  flush();
  if (b.segments.length === 0) warnings.push('No text content was found.');
  return { format, parser: `attest-${format}@1`, segments: b.segments, warnings, stats: { lines: lines.length }, structure: {} };
}

function isTxtHeading(line: string, next: string): boolean {
  const t = line.trim();
  if (t.length > 70 || t.length < 3 || /[.?!;,]$/.test(t)) return false;
  if (/^[A-Z0-9][A-Z0-9 &/\-–()]+:?$/.test(t) && /[A-Z]{3}/.test(t)) return true;
  void next;
  return /:$/.test(t) && t.split(' ').length <= 6;
}

/** Strip inline Markdown formatting; never interpret HTML (it stays as literal text). */
export function stripMd(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(\S.*?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}
