/**
 * Streaming ZIP writer and file-based ZIP reader for backups. Memory stays bounded (about one 1 MiB chunk per
 * stream) however large the data folder is: files are read, compressed, hashed and written chunk by chunk, and
 * archives are verified or restored by reading entries at their offsets instead of loading the whole file.
 *
 * Limits (deliberate): no ZIP64, so each entry and the whole archive must stay below 4 GiB; only "stored" and
 * "deflate" methods; no encryption. Every untrusted size is checked before and during decompression.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { crc32, createDeflateRaw, createInflateRaw } from 'node:zlib';
import { AppError } from '../util/errors.ts';

const LIMIT_32 = 0xffffffff;
const CHUNK = 1024 * 1024;

export class BackupAborted extends AppError {
  constructor() { super(499, 'cancelled', 'The backup was cancelled.'); }
}
const bad = (code: string, message: string) => new AppError(400, code, message);
/** Wait for a stream to accept more input, but stop waiting (and surface the error) if its consumer has failed. */
const writable = (stream: NodeJS.EventEmitter, consumer: Promise<void>) => Promise.race([new Promise<void>((res) => stream.once('drain', res)), consumer]);

interface CentralRecord { name: Buffer; crc: number; csize: number; usize: number; offset: number; method: number }

/** Writes entries sequentially to a file handle with data descriptors (sizes and CRC follow each entry's data). */
export class ZipStreamWriter {
  private fh: FileHandle;
  private offset = 0;
  private records: CentralRecord[] = [];
  private signal: AbortSignal | undefined;
  constructor(fh: FileHandle, signal?: AbortSignal) { this.fh = fh; this.signal = signal; }

  private async write(buf: Buffer) {
    let done = 0;
    while (done < buf.length) {
      const { bytesWritten } = await this.fh.write(buf, done, buf.length - done, this.offset);
      done += bytesWritten;
      this.offset += bytesWritten;
    }
    if (this.offset > LIMIT_32) throw bad('backup_too_large', 'The backup would exceed 4 GiB, which this format does not support.');
  }

  /** Add one entry from a file path or a buffer. Returns the SHA-256 and size of the uncompressed content. */
  async add(name: string, source: string | Buffer, level: number): Promise<{ sha256: string; size: number }> {
    if (this.signal?.aborted) throw new BackupAborted();
    const nameBuf = Buffer.from(name, 'utf8');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0808, 6); // bit 3: data descriptor follows; bit 11: UTF-8 names
    header.writeUInt16LE(8, 8); // deflate
    header.writeUInt16LE(0, 10); header.writeUInt16LE(0x21, 12); // fixed DOS time/date: archives stay byte-stable for identical input
    header.writeUInt16LE(nameBuf.length, 26);
    const offset = this.offset;
    await this.write(Buffer.concat([header, nameBuf]));
    const hash = createHash('sha256');
    let crc = 0, usize = 0, csize = 0;
    const deflate = createDeflateRaw({ level });
    const drain = (async () => { for await (const c of deflate) { csize += (c as Buffer).length; await this.write(c as Buffer); } })();
    const feed = async (chunk: Buffer) => {
      if (this.signal?.aborted) { deflate.destroy(); throw new BackupAborted(); }
      crc = crc32(chunk, crc);
      hash.update(chunk);
      usize += chunk.length;
      if (usize > LIMIT_32) { deflate.destroy(); throw bad('backup_too_large', `${name} is larger than 4 GiB, which backups do not support.`); }
      if (!deflate.write(chunk)) await writable(deflate, drain);
    };
    try {
      if (typeof source === 'string') { for await (const chunk of createReadStream(source, { highWaterMark: CHUNK })) await feed(chunk as Buffer); }
      else for (let i = 0; i < source.length; i += CHUNK) await feed(source.subarray(i, i + CHUNK));
      deflate.end();
      await drain;
    } catch (e) {
      deflate.destroy();
      await drain.catch(() => undefined);
      throw e;
    }
    const desc = Buffer.alloc(16);
    desc.writeUInt32LE(0x08074b50, 0); desc.writeUInt32LE(crc >>> 0, 4); desc.writeUInt32LE(csize, 8); desc.writeUInt32LE(usize, 12);
    await this.write(desc);
    this.records.push({ name: nameBuf, crc: crc >>> 0, csize, usize, offset, method: 8 });
    return { sha256: hash.digest('hex'), size: usize };
  }

  async finish() {
    const start = this.offset;
    for (const r of this.records) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(r.method, 10);
      c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(r.crc, 16); c.writeUInt32LE(r.csize, 20); c.writeUInt32LE(r.usize, 24);
      c.writeUInt16LE(r.name.length, 28); c.writeUInt32LE((0o100600 << 16) >>> 0, 38); c.writeUInt32LE(r.offset, 42);
      await this.write(Buffer.concat([c, r.name]));
    }
    if (this.records.length > 0xfffe) throw bad('backup_too_large', 'Too many files for one backup archive.');
    const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(this.records.length, 8); e.writeUInt16LE(this.records.length, 10);
    e.writeUInt32LE(this.offset - start, 12); e.writeUInt32LE(start, 16);
    await this.write(e);
    return this.offset;
  }
}

export interface ZipFileEntry { name: string; method: number; crc: number; compressedSize: number; size: number; localOffset: number }
export interface ZipFileLimits { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number; maxRatio: number }

/** Reads a ZIP from disk by offsets: the central directory once, then each entry streamed on demand. */
export class ZipFileReader {
  readonly entries: ZipFileEntry[] = [];
  private fh: FileHandle;
  private size: number;
  private limits: ZipFileLimits;
  private constructor(fh: FileHandle, size: number, limits: ZipFileLimits) { this.fh = fh; this.size = size; this.limits = limits; }

  static async open(path: string, limits: ZipFileLimits) {
    const fh = await open(path, 'r');
    try {
      const r = new ZipFileReader(fh, (await fh.stat()).size, limits);
      await r.readDirectory();
      return r;
    } catch (e) { await fh.close(); throw e; }
  }

  async close() { await this.fh.close(); }

  private async read(pos: number, len: number) {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await this.fh.read(buf, 0, len, pos);
    if (bytesRead !== len) throw bad('backup_truncated', 'The backup file is truncated.');
    return buf;
  }

  private async readDirectory() {
    if (this.size < 22) throw bad('backup_invalid', 'The file is too small to be a backup archive.');
    const tailLen = Math.min(this.size, 0xffff + 22);
    const tail = await this.read(this.size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw bad('backup_truncated', 'The backup archive has no end record; it is truncated or not a ZIP file.');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === LIMIT_32) throw bad('backup_invalid', 'ZIP64 archives are not supported.');
    if (count > this.limits.maxEntries) throw bad('backup_limits', `The archive has too many entries (${count}).`);
    if (cdSize > 64 * 1024 * 1024 || cdOffset + cdSize > this.size) throw bad('backup_truncated', 'The archive directory is truncated or corrupt.');
    const cd = await this.read(cdOffset, cdSize);
    const seen = new Set<string>();
    let p = 0, total = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw bad('backup_invalid', 'The archive directory is corrupt.');
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      const compressedSize = cd.readUInt32LE(p + 20);
      const size = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      if (p + 46 + nameLen > cd.length) throw bad('backup_invalid', 'The archive directory is corrupt.');
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      p += 46 + nameLen + extraLen + commentLen;
      if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(name) || /^[A-Za-z]:/.test(name)) throw bad('backup_unsafe', 'The archive contains an unsafe file path.');
      if (seen.has(name)) throw bad('backup_unsafe', 'The archive contains duplicate file names.');
      seen.add(name);
      if (flags & 0x1) throw bad('backup_invalid', 'Encrypted archives are not supported.');
      if (method !== 0 && method !== 8) throw bad('backup_invalid', `Unsupported compression method ${method}.`);
      if (size > this.limits.maxEntryBytes) throw bad('backup_limits', 'An archive entry is larger than allowed.');
      if (compressedSize > 0 && size > 4 * 1024 * 1024 && size / compressedSize > this.limits.maxRatio) throw bad('backup_bomb', 'An archive entry has a suspicious compression ratio.');
      total += size;
      if (total > this.limits.maxTotalBytes) throw bad('backup_limits', 'The archive is larger than allowed when uncompressed.');
      if (localOffset + 30 + compressedSize > this.size) throw bad('backup_truncated', `The archive entry ${name} is truncated.`);
      this.entries.push({ name, method, crc, compressedSize, size, localOffset });
    }
  }

  /** Stream one entry's uncompressed bytes to `onChunk`, enforcing the declared size and CRC. */
  async stream(e: ZipFileEntry, onChunk: (c: Buffer) => void | Promise<void>, signal?: AbortSignal) {
    const lh = await this.read(e.localOffset, 30);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw bad('backup_invalid', `The archive entry ${e.name} has a corrupt header.`);
    const start = e.localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    if (start + e.compressedSize > this.size) throw bad('backup_truncated', `The archive entry ${e.name} is truncated.`);
    let out = 0, crc = 0;
    const emit = async (c: Buffer) => {
      out += c.length;
      if (out > e.size) throw bad('backup_bomb', `The archive entry ${e.name} expands beyond its declared size.`);
      crc = crc32(c, crc);
      await onChunk(c);
    };
    const inflate = e.method === 8 ? createInflateRaw() : null;
    const drain = inflate ? (async () => { for await (const c of inflate) await emit(c as Buffer); })() : null;
    try {
      for (let pos = 0; pos < e.compressedSize; pos += CHUNK) {
        if (signal?.aborted) throw new BackupAborted();
        const chunk = await this.read(start + pos, Math.min(CHUNK, e.compressedSize - pos));
        if (inflate) { if (!inflate.write(chunk)) await writable(inflate, drain!); }
        else await emit(chunk);
      }
      if (inflate) { inflate.end(); await drain; }
    } catch (err) {
      inflate?.destroy();
      await drain?.catch(() => undefined);
      if (err instanceof AppError) throw err;
      throw bad('backup_corrupt', `The archive entry ${e.name} could not be decompressed.`);
    }
    if (out !== e.size) throw bad('backup_corrupt', `The archive entry ${e.name} has a different size than recorded.`);
    if ((crc >>> 0) !== e.crc) throw bad('backup_corrupt', `The archive entry ${e.name} failed its checksum.`);
  }

  async readSmall(e: ZipFileEntry, max = 16 * 1024 * 1024) {
    if (e.size > max) throw bad('backup_limits', `${e.name} is unexpectedly large.`);
    const parts: Buffer[] = [];
    await this.stream(e, (c) => { parts.push(c); });
    return Buffer.concat(parts);
  }
}
