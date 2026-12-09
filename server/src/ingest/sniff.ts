import { ParseError, type DocFormat } from './types.ts';
import { listZip } from './safe-zip.ts';

const EXT: Record<string, DocFormat> = {
  pdf: 'pdf', docx: 'docx', xlsx: 'xlsx', csv: 'csv', txt: 'txt', md: 'md', markdown: 'md', text: 'txt',
};

const REJECTED_EXT = new Set(['xlsm', 'xlsb', 'xls', 'doc', 'docm', 'dotm', 'xltm', 'pptm', 'exe', 'js', 'html', 'htm', 'svg', 'zip', 'rtf']);

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  return m ? m[1]!.toLowerCase() : '';
}

/** Make a filename safe for display and storage metadata (no paths, no control characters). */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const clean = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  return (clean || 'file').slice(0, 180);
}

/**
 * Determine the format from the declared extension AND the actual bytes. Disguised content is rejected:
 * the extension must agree with the magic bytes / container structure.
 */
export function sniffFormat(name: string, bytes: Uint8Array): DocFormat {
  const ext = extensionOf(name);
  if (REJECTED_EXT.has(ext)) {
    throw new ParseError('unsupported_type', `.${ext} files are not supported. Supported: PDF, DOCX, XLSX, CSV, TXT, Markdown. Macro-enabled and legacy Office formats are rejected.`);
  }
  const declared = EXT[ext];
  if (!declared) throw new ParseError('unsupported_type', `Unsupported file type ".${ext || '(none)'}". Supported: PDF, DOCX, XLSX, CSV, TXT, Markdown.`);
  if (bytes.length === 0) throw new ParseError('empty', 'The file is empty.');

  const head = Buffer.from(bytes.subarray(0, 8));
  const isPdf = head.subarray(0, 5).toString('latin1') === '%PDF-';
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const isOle = head.readUInt32BE(0) === 0xd0cf11e0;

  if (declared === 'pdf') {
    if (!isPdf) throw new ParseError('disguised', 'The file has a .pdf name but is not a PDF.');
    return 'pdf';
  }
  if (declared === 'docx' || declared === 'xlsx') {
    if (isOle) throw new ParseError('disguised', 'This looks like an encrypted or legacy (OLE) Office file. Save it as a standard, unencrypted .docx/.xlsx.');
    if (!isZip) throw new ParseError('disguised', `The file has a .${declared} name but is not an Office Open XML package.`);
    const names = new Set(listZip(bytes).map((e) => e.name));
    if (names.has('word/vbaProject.bin') || names.has('xl/vbaProject.bin')) {
      throw new ParseError('macro', 'The package contains a VBA macro project. Macro-enabled documents are rejected (macros are never executed).');
    }
    if (declared === 'docx' && !names.has('word/document.xml')) throw new ParseError('disguised', 'The .docx package has no word/document.xml.');
    if (declared === 'xlsx' && !names.has('xl/workbook.xml')) throw new ParseError('disguised', 'The .xlsx package has no xl/workbook.xml.');
    return declared;
  }
  // Text formats: must be valid UTF-8 (BOM allowed), no NUL bytes, not a known binary.
  if (isPdf || isZip || isOle) throw new ParseError('disguised', `The file has a .${ext} name but contains binary content.`);
  if (bytes.includes(0)) throw new ParseError('disguised', 'Text files must not contain NUL bytes.');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ParseError('encoding', 'Text files must be UTF-8 encoded.');
  }
  return declared;
}

export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes).replace(/\r\n?/g, '\n');
}
