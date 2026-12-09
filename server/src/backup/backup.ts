import { chmodSync, createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Ctx } from '../context.ts';
import { ZipFileReader, ZipStreamWriter, type ZipFileLimits } from './zipstream.ts';
import { SCHEMA_VERSION } from '../db/migrations.ts';
import { AppError, badRequest, notFound } from '../util/errors.ts';
import { newId } from '../util/ids.ts';

const BACKUP_LIMITS: ZipFileLimits = { maxEntries: 200_000, maxEntryBytes: 2 * 1024 ** 3, maxTotalBytes: 8 * 1024 ** 3, maxRatio: 10_000 };

export interface Manifest {
  format: 'attest-backup';
  formatVersion: 1;
  createdAt: string;
  schemaVersion: number;
  files: { path: string; sha256: string; size: number }[];
  counts: Record<string, number>;
}

function walk(dir: string, base: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, base, out);
    else if (st.isFile()) out.push(relative(base, p));
  }
  return out;
}

/**
 * Snapshot the whole local data store into one ZIP with a SHA-256 manifest, streaming every file so memory stays
 * bounded. Written to a temporary ".partial" file and renamed only when complete; a failure or cancellation
 * removes the partial file and the temporary database snapshot. Contains private data: keep it private.
 * API keys are never in the data folder (session memory, Keychain or environment only), so never in a backup.
 */
export async function createBackup(ctx: Ctx, outDir?: string, signal?: AbortSignal) {
  const dataDir = ctx.config.dataDir;
  const tmp = join(dataDir, 'tmp', newId('bk'));
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const dir = outDir ? resolve(outDir) : join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const createdAt = new Date().toISOString();
  const name = `attest-${createdAt.replace(/[:.]/g, '-')}.attest-backup.zip`;
  const path = join(dir, name);
  const partial = `${path}.partial`;
  let fh: Awaited<ReturnType<typeof open>> | null = null;
  try {
    const snap = join(tmp, 'attest.sqlite');
    ctx.db.raw.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
    const manifest: Manifest = { format: 'attest-backup', formatVersion: 1, createdAt, schemaVersion: SCHEMA_VERSION, files: [], counts: {} };
    fh = await open(partial, 'wx', 0o600);
    const zip = new ZipStreamWriter(fh, signal);
    const add = async (entry: string, source: string, level: number) => {
      const r = await zip.add(entry, source, level);
      manifest.files.push({ path: entry, sha256: r.sha256, size: r.size });
    };
    await add('attest.sqlite', snap, 6);
    for (const rel of walk(join(dataDir, 'workspaces'), dataDir)) await add(rel.split(sep).join('/'), join(dataDir, rel), 1);
    for (const rel of walk(join(dataDir, 'exports'), dataDir)) await add(rel.split(sep).join('/'), join(dataDir, rel), 1);
    for (const t of ['workspaces', 'documents', 'questions', 'answer_revisions', 'approvals', 'library_entries']) manifest.counts[t] = ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)!.n;
    await zip.add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)), 6);
    const size = await zip.finish();
    await fh.sync();
    await fh.close();
    fh = null;
    renameSync(partial, path);
    chmodSync(path, 0o600);
    return { name, path, size, sha256: await fileSha256(path), files: manifest.files.length, counts: manifest.counts };
  } catch (e) {
    if (fh) await fh.close().catch(() => undefined);
    rmSync(partial, { force: true });
    throw e;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function fileSha256(path: string) {
  const h = createHash('sha256');
  for await (const c of createReadStream(path, { highWaterMark: 1024 * 1024 })) h.update(c as Buffer);
  return h.digest('hex');
}

export function listBackups(ctx: Ctx) {
  const dir = join(ctx.config.dataDir, 'backups');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.endsWith('.attest-backup.zip')).sort().reverse().map((n) => ({ name: n, size: statSync(join(dir, n)).size, createdAt: statSync(join(dir, n)).mtime.toISOString() }));
}

function resolveBackup(ctx: Ctx, name: string): string {
  if (!/^[A-Za-z0-9._-]+\.attest-backup\.zip$/.test(name)) throw badRequest('Invalid backup name.');
  const path = join(ctx.config.dataDir, 'backups', name);
  if (!existsSync(path)) throw notFound('Backup');
  return path;
}

/** Verify every file hash, every entry's CRC and declared size, and the database's integrity, streaming each entry. */
export async function verifyBackupFile(path: string, scratchDir: string, signal?: AbortSignal) {
  const zip = await ZipFileReader.open(path, BACKUP_LIMITS);
  try {
    const byName = new Map(zip.entries.map((e) => [e.name, e]));
    const m = byName.get('manifest.json');
    if (!m) throw new AppError(400, 'backup_invalid', 'The backup has no manifest.');
    let manifest: Manifest;
    try { manifest = JSON.parse((await zip.readSmall(m)).toString('utf8')) as Manifest; } catch (e) { if (e instanceof AppError) throw e; throw new AppError(400, 'backup_invalid', 'The backup manifest is not valid JSON.'); }
    if (manifest.format !== 'attest-backup' || !Array.isArray(manifest.files)) throw new AppError(400, 'backup_invalid', 'Not an Attest backup.');
    const problems: string[] = [];
    let integrity = 'not checked';
    mkdirSync(scratchDir, { recursive: true, mode: 0o700 });
    for (const f of manifest.files) {
      const e = byName.get(f.path);
      if (!e) { problems.push(`Missing ${f.path}`); continue; }
      const h = createHash('sha256');
      if (f.path === 'attest.sqlite') {
        // Stream the database to a private scratch file and check it read-only.
        const tmp = join(scratchDir, `${newId('verify')}.sqlite`);
        const out = await open(tmp, 'wx', 0o600);
        try {
          let pos = 0;
          try { await zip.stream(e, async (c) => { h.update(c); await out.write(c, 0, c.length, pos); pos += c.length; }, signal); } finally { await out.close(); }
          if (h.digest('hex') !== f.sha256) problems.push('Hash mismatch for attest.sqlite');
          else {
            const db = new DatabaseSync(tmp, { readOnly: true });
            try { integrity = String((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check); } finally { db.close(); }
            if (integrity !== 'ok') problems.push(`Database integrity check: ${integrity}`);
          }
        } finally { rmSync(tmp, { force: true }); }
        continue;
      }
      await zip.stream(e, (c) => { h.update(c); }, signal);
      if (h.digest('hex') !== f.sha256) problems.push(`Hash mismatch for ${f.path}`);
    }
    if (!manifest.files.some((f) => f.path === 'attest.sqlite')) problems.push('Database file missing');
    const extra = zip.entries.filter((e) => e.name !== 'manifest.json' && !manifest.files.some((f) => f.path === e.name));
    if (extra.length) problems.push(`${extra.length} unexpected file(s) in the archive`);
    if (manifest.schemaVersion > SCHEMA_VERSION) problems.push(`Backup schema ${manifest.schemaVersion} is newer than this build (${SCHEMA_VERSION}).`);
    return { ok: problems.length === 0, problems, files: manifest.files.length, schemaVersion: manifest.schemaVersion, createdAt: manifest.createdAt, counts: manifest.counts, integrity };
  } finally { await zip.close(); }
}

export async function verifyBackup(ctx: Ctx, name: string) {
  return { name, ...(await verifyBackupFile(resolveBackup(ctx, name), join(ctx.config.dataDir, 'tmp'))) };
}

/** Restore into an EMPTY directory (never over live data). Verifies everything first, then streams each file out. */
export async function restoreBackup(path: string, targetDir: string) {
  const target = resolve(targetDir);
  if (existsSync(target) && readdirSync(target).length) throw new Error('The restore target must be an empty or new directory. Attest never restores over existing data.');
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const check = await verifyBackupFile(path, join(target, 'tmp'));
  if (!check.ok) throw new Error(`Backup verification failed: ${check.problems.join('; ')}`);
  const zip = await ZipFileReader.open(path, BACKUP_LIMITS);
  try {
    for (const e of zip.entries) {
      if (e.name === 'manifest.json' || e.name.endsWith('/')) continue;
      const out = resolve(target, e.name);
      if (!out.startsWith(target + sep)) throw new Error('Unsafe path in backup.');
      mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
      const fh = await open(out, 'wx', 0o600);
      let pos = 0;
      try { await zip.stream(e, async (c) => { await fh.write(c, 0, c.length, pos); pos += c.length; }); } finally { await fh.close(); }
    }
  } finally { await zip.close(); }
  for (const d of ['exports', 'backups', 'tmp', 'workspaces']) mkdirSync(join(target, d), { recursive: true, mode: 0o700 });
  return { restoredTo: target, ...check, file: basename(path) };
}
