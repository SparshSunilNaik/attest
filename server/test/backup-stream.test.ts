/** Streaming backups: bounded memory, cancellation, cleanup, and hostile or damaged archives. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cleanupScratch, scratchDir } from './scratch.ts';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { strToU8 } from 'fflate';
import { makeEnv, type TestEnv } from './helpers.ts';
import { createBackup, restoreBackup, verifyBackupFile } from '../src/backup/backup.ts';
import { ZipFileReader, ZipStreamWriter } from '../src/backup/zipstream.ts';

afterAll(cleanupScratch);

let env: TestEnv;
const scratch = () => scratchDir('attest-bks-');

beforeAll(async () => {
  env = makeEnv();
  const ws = (await env.req('POST', '/api/workspaces', { name: 'Fictional Backup Co' })).body.id;
  await env.upload(`/api/workspaces/${ws}/documents`, 'policy.md', strToU8('# Policy\n\nBackups run every 4 hours and are kept for 35 days.\n'));
  await env.idle();
});
afterAll(() => env.close());

/** Build a ZIP by hand so tests can produce archives a correct writer never would. */
function craftZip(entries: { name: string; data: Buffer; declaredSize?: number; method?: number }[]) {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(e.data), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(e.declaredSize ?? e.data.length, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc32(e.data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(e.declaredSize ?? e.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

describe('streaming backup writer and reader', () => {
  it('round-trips a large file chunk by chunk with matching hashes and CRCs', async () => {
    const dir = scratch();
    const big = Buffer.alloc(9 * 1024 * 1024 + 123);
    for (let i = 0; i < big.length; i += 4096) big.writeUInt32LE((i * 2654435761) >>> 0, i);
    writeFileSync(join(dir, 'big.bin'), big);
    const fh = await open(join(dir, 'a.zip'), 'w');
    const w = new ZipStreamWriter(fh);
    const r = await w.add('data/big.bin', join(dir, 'big.bin'), 1);
    await w.add('small.txt', Buffer.from('hello'), 6);
    await w.finish();
    await fh.close();
    expect(r.size).toBe(big.length);
    const zr = await ZipFileReader.open(join(dir, 'a.zip'), { maxEntries: 10, maxEntryBytes: 1 << 30, maxTotalBytes: 1 << 30, maxRatio: 10_000 });
    const parts: Buffer[] = [];
    let maxChunk = 0;
    await zr.stream(zr.entries[0]!, (c) => { parts.push(c); maxChunk = Math.max(maxChunk, c.length); });
    await zr.close();
    expect(Buffer.concat(parts).equals(big)).toBe(true);
    expect(maxChunk).toBeLessThanOrEqual(1024 * 1024); // streamed in bounded chunks, never as one buffer
  });

  it('creates a backup that verifies and restores, leaving no temporary or partial files', async () => {
    const b = await createBackup(env.ctx);
    expect((await verifyBackupFile(b.path, join(env.dir, 'tmp'))).ok).toBe(true);
    expect(readdirSync(join(env.dir, 'backups')).some((n) => n.endsWith('.partial'))).toBe(false);
    expect(readdirSync(join(env.dir, 'tmp')).filter((n) => n.startsWith('bk_'))).toEqual([]);
    const target = join(scratch(), 'restored');
    const r = await restoreBackup(b.path, target);
    expect(r.ok).toBe(true);
    expect(existsSync(join(target, 'attest.sqlite'))).toBe(true);
  });

  it('cancels cleanly: no backup and no partial file remain', async () => {
    const out = scratch();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(createBackup(env.ctx, out, ctrl.signal)).rejects.toThrow(/cancelled/);
    expect(readdirSync(out).filter((f) => f !== '.attest-scratch.json')).toEqual([]); // the scratch marker is the test's own
  });

  it('never includes credentials: no key-like strings in the archive', async () => {
    const b = await createBackup(env.ctx);
    const text = readFileSync(b.path).toString('latin1');
    expect(text).not.toMatch(/sk-or-v1-[A-Za-z0-9]{8,}/);
  });
});

describe('hostile and damaged archives are refused', () => {
  const verify = (buf: Buffer) => { const p = join(scratch(), 'x.attest-backup.zip'); writeFileSync(p, buf); return verifyBackupFile(p, join(env.dir, 'tmp')); };
  let good: Buffer;
  beforeAll(async () => { good = readFileSync((await createBackup(env.ctx)).path); });

  it('a truncated archive', async () => {
    await expect(verify(good.subarray(0, good.length - 1000))).rejects.toThrow(/truncated/);
    await expect(verify(good.subarray(0, Math.floor(good.length / 2)))).rejects.toThrow(/truncated|end record/);
  });

  it('a corrupted byte inside an entry', async () => {
    const bad = Buffer.from(good);
    bad[200] = bad[200]! ^ 0xff;
    let failed = false;
    try { failed = !(await verify(bad)).ok; } catch { failed = true; }
    expect(failed).toBe(true);
  });

  it('path traversal, absolute paths and duplicate names', async () => {
    const manifest = Buffer.from(JSON.stringify({ format: 'attest-backup', formatVersion: 1, files: [] }));
    await expect(verify(craftZip([{ name: '../escape.txt', data: Buffer.from('x') }, { name: 'manifest.json', data: manifest }]))).rejects.toThrow(/unsafe/);
    await expect(verify(craftZip([{ name: '/etc/passwd', data: Buffer.from('x') }, { name: 'manifest.json', data: manifest }]))).rejects.toThrow(/unsafe/);
    await expect(verify(craftZip([{ name: 'a.txt', data: Buffer.from('x') }, { name: 'a.txt', data: Buffer.from('y') }, { name: 'manifest.json', data: manifest }]))).rejects.toThrow(/duplicate/);
  });

  it('a decompression bomb and lying size fields', async () => {
    const manifest = Buffer.from(JSON.stringify({ format: 'attest-backup', formatVersion: 1, files: [{ path: 'z.bin', sha256: 'x', size: 10 }] }));
    // Declares 10 bytes but inflates to 50 MB: stopped as soon as output passes the declared size.
    await expect(verify(craftZip([{ name: 'z.bin', data: Buffer.alloc(50 * 1024 * 1024), declaredSize: 10 }, { name: 'manifest.json', data: manifest }]))).rejects.toThrow(/beyond its declared size/);
    // Declares a size above the per-entry limit: refused from the directory, before any decompression.
    await expect(verify(craftZip([{ name: 'z.bin', data: Buffer.from('tiny'), declaredSize: 3 * 1024 ** 3 }, { name: 'manifest.json', data: manifest }]))).rejects.toThrow(/larger than allowed/);
    // An impossible compression ratio (100 MB from a few bytes): refused before decompression.
    await expect(verify(craftZip([{ name: 'z.bin', data: Buffer.alloc(16), declaredSize: 100 * 1024 * 1024 }, { name: 'manifest.json', data: manifest }]))).rejects.toThrow(/ratio/);
    // Honest but highly compressible data streams in bounded chunks and is judged by its hash, not trusted.
    const honest = await verify(craftZip([{ name: 'z.bin', data: Buffer.alloc(64 * 1024 * 1024) }, { name: 'manifest.json', data: manifest }]));
    expect(honest.ok).toBe(false);
    expect(honest.problems.join(' ')).toMatch(/Hash mismatch for z.bin/);
  });

  it('not a backup at all, or missing its manifest or database', async () => {
    await expect(verify(Buffer.from('definitely not a zip file, just text'))).rejects.toThrow(/end record|too small/);
    await expect(verify(craftZip([{ name: 'a.txt', data: Buffer.from('x') }]))).rejects.toThrow(/no manifest/);
    const onlyManifest = craftZip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'attest-backup', formatVersion: 1, files: [] })) }]);
    const r = await verify(onlyManifest);
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/Database file missing/);
  });

  it('restore refuses a non-empty target and never writes outside it', async () => {
    const p = join(scratch(), 'g.attest-backup.zip');
    writeFileSync(p, good);
    const target = scratch();
    writeFileSync(join(target, 'keep.txt'), 'owner data');
    await expect(restoreBackup(p, target)).rejects.toThrow(/empty/);
    expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('owner data');
  });
});
