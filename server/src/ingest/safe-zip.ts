import { inflateRawSync } from 'node:zlib';
import { ParseError } from './types.ts';

/**
 * Minimal, defensive ZIP reader for OOXML packages and backups.
 * - Reads the central directory only; never trusts local headers for sizes.
 * - Enforces entry-count, per-entry and total uncompressed limits BEFORE inflating,
 *   and again DURING inflation (zlib maxOutputLength), so lying size fields cannot bomb memory.
 * - Rejects encrypted entries, path traversal and absolute paths.
 */
export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  encrypted: boolean;
}

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxRatio: number;
}

export const OOXML_LIMITS: ZipLimits = {
  maxEntries: 4000,
  maxEntryBytes: 120 * 1024 * 1024,
  maxTotalBytes: 300 * 1024 * 1024,
  maxRatio: 250,
};

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function findEocd(buf: Buffer): number {
  const min = Math.max(0, buf.length - 0xffff - 22);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new ParseError('zip_invalid', 'The package is not a valid ZIP archive (no end-of-central-directory record).');
}

export function listZip(bytes: Uint8Array, limits: ZipLimits = OOXML_LIMITS): ZipEntry[] {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 22) throw new ParseError('zip_invalid', 'The package is too small to be a ZIP archive.');
  const eocd = findEocd(buf);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ParseError('zip_invalid', 'ZIP64 packages are not supported.');
  if (count > limits.maxEntries) throw new ParseError('zip_limits', `The package has too many entries (${count}).`);
  if (cdOffset + cdSize > buf.length) throw new ParseError('zip_invalid', 'The ZIP central directory is truncated.');

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) throw new ParseError('zip_invalid', 'The ZIP central directory is corrupt.');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;

    if (name.includes('\0') || name.startsWith('/') || name.startsWith('\\') || /(^|[\\/])\.\.([\\/]|$)/.test(name) || /^[A-Za-z]:/.test(name)) {
      throw new ParseError('zip_traversal', 'The package contains an unsafe entry path.');
    }
    const encrypted = (flags & 0x1) === 1;
    if (encrypted) throw new ParseError('zip_encrypted', 'The package contains encrypted entries. Encrypted documents are not supported.');
    if (method !== 0 && method !== 8) throw new ParseError('zip_method', `Unsupported ZIP compression method ${method}.`);
    if (size > limits.maxEntryBytes) throw new ParseError('zip_limits', 'A package entry exceeds the uncompressed size limit.');
    if (compressedSize > 0 && size / compressedSize > limits.maxRatio && size > 4 * 1024 * 1024) {
      throw new ParseError('zip_bomb', 'A package entry has a suspicious compression ratio (possible ZIP bomb).');
    }
    total += size;
    if (total > limits.maxTotalBytes) throw new ParseError('zip_limits', 'The package exceeds the total uncompressed size limit.');
    entries.push({ name, method, compressedSize, size, localOffset, encrypted });
  }
  return entries;
}

export function readEntry(bytes: Uint8Array, entry: ZipEntry, limits: ZipLimits = OOXML_LIMITS): Buffer {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== LOC_SIG) throw new ParseError('zip_invalid', 'A ZIP local header is corrupt.');
  const nameLen = buf.readUInt16LE(p + 26);
  const extraLen = buf.readUInt16LE(p + 28);
  const start = p + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > buf.length) throw new ParseError('zip_invalid', 'A ZIP entry is truncated.');
  const data = buf.subarray(start, end);
  if (entry.method === 0) {
    if (data.length !== entry.size) throw new ParseError('zip_invalid', 'A stored ZIP entry has an inconsistent size.');
    return Buffer.from(data);
  }
  try {
    // Cap at the declared size (+1 byte so a lying header is detected) and the global entry cap.
    const cap = Math.min(entry.size + 1, limits.maxEntryBytes);
    const out = inflateRawSync(data, { maxOutputLength: Math.max(cap, 1) });
    if (out.length !== entry.size) throw new ParseError('zip_invalid', 'A ZIP entry inflated to a different size than declared.');
    return out;
  } catch (err) {
    if (err instanceof ParseError) throw err;
    if (err instanceof RangeError || /maxOutputLength|buffer/i.test(String(err))) throw new ParseError('zip_bomb', 'A package entry inflated beyond its declared size (possible ZIP bomb).');
    throw new ParseError('zip_invalid', 'A package entry could not be decompressed.');
  }
}

/** Read all entries (subject to limits) into a name → bytes map. */
export function readZip(bytes: Uint8Array, filter: (name: string) => boolean = () => true, limits: ZipLimits = OOXML_LIMITS): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const e of listZip(bytes, limits)) {
    if (e.name.endsWith('/') || !filter(e.name)) continue;
    out.set(e.name, readEntry(bytes, e, limits));
  }
  return out;
}

/** OOXML never needs DTDs or entities; refusing them blocks XXE and entity-expansion attacks outright. */
export function assertSafeXml(xml: string, part: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml.slice(0, 4096)) || /<!ENTITY/i.test(xml)) {
    throw new ParseError('xml_dtd', `The package part ${part} declares a DTD or entities, which are not allowed.`);
  }
}
