import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { DatabaseSync } from 'node:sqlite';
import type { Ctx } from '../context.ts';
import { listZip, readEntry, type ZipLimits } from '../ingest/safe-zip.ts';
import { SCHEMA_VERSION } from '../db/migrations.ts';
import { AppError, badRequest, notFound } from '../util/errors.ts';
import { newId, sha256 } from '../util/ids.ts';

const BACKUP_LIMITS: ZipLimits = { maxEntries: 200_000, maxEntryBytes: 2 * 1024 ** 3, maxTotalBytes: 8 * 1024 ** 3, maxRatio: 10_000 };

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

/** Snapshot the whole local data store into one ZIP with a SHA-256 manifest. Contains private data: keep it private. */
export async function createBackup(ctx: Ctx, outDir?: string) {
  const dataDir = ctx.config.dataDir;
  const tmp = join(dataDir, 'tmp', newId('bk'));
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    const snap = join(tmp, 'attest.sqlite');
    ctx.db.raw.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
    const files: Zippable = {};
    const manifest: Manifest = { format: 'attest-backup', formatVersion: 1, createdAt: new Date().toISOString(), schemaVersion: SCHEMA_VERSION, files: [], counts: {} };
    const add = (path: string, bytes: Uint8Array) => {
      files[path] = [bytes, { level: path.endsWith('.sqlite') ? 6 : 1 }];
      manifest.files.push({ path, sha256: sha256(bytes), size: bytes.byteLength });
    };
    add('attest.sqlite', readFileSync(snap));
    for (const rel of walk(join(dataDir, 'workspaces'), dataDir)) add(rel.split(sep).join('/'), readFileSync(join(dataDir, rel)));
    for (const rel of walk(join(dataDir, 'exports'), dataDir)) add(rel.split(sep).join('/'), readFileSync(join(dataDir, rel)));
    for (const t of ['workspaces', 'documents', 'questions', 'answer_revisions', 'approvals', 'library_entries']) manifest.counts[t] = ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)!.n;
    files['manifest.json'] = [Buffer.from(JSON.stringify(manifest, null, 2)), { level: 6 }];
    const zip = zipSync(files);
    const dir = outDir ? resolve(outDir) : join(dataDir, 'backups');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = `attest-${manifest.createdAt.replace(/[:.]/g, '-')}.attest-backup.zip`;
    const path = join(dir, name);
    writeFileSync(path, zip, { mode: 0o600 });
    chmodSync(path, 0o600);
    return { name, path, size: zip.byteLength, sha256: sha256(zip), files: manifest.files.length, counts: manifest.counts };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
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

/** Verify every file hash and the database's integrity, without touching live data. */
export function verifyBackupFile(path: string, scratchDir: string) {
  const bytes = new Uint8Array(readFileSync(path));
  const entries = listZip(bytes, BACKUP_LIMITS);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const m = byName.get('manifest.json');
  if (!m) throw new AppError(400, 'backup_invalid', 'The backup has no manifest.');
  const manifest = JSON.parse(readEntry(bytes, m, BACKUP_LIMITS).toString('utf8')) as Manifest;
  if (manifest.format !== 'attest-backup') throw new AppError(400, 'backup_invalid', 'Not an Attest backup.');
  const problems: string[] = [];
  for (const f of manifest.files) {
    const e = byName.get(f.path);
    if (!e) { problems.push(`Missing ${f.path}`); continue; }
    if (sha256(readEntry(bytes, e, BACKUP_LIMITS)) !== f.sha256) problems.push(`Hash mismatch for ${f.path}`);
  }
  const extra = entries.filter((e) => e.name !== 'manifest.json' && !manifest.files.some((f) => f.path === e.name));
  if (extra.length) problems.push(`${extra.length} unexpected file(s) in the archive`);
  let integrity = 'not checked';
  const dbEntry = byName.get('attest.sqlite');
  if (dbEntry) {
    mkdirSync(scratchDir, { recursive: true, mode: 0o700 });
    const tmp = join(scratchDir, `${newId('verify')}.sqlite`);
    writeFileSync(tmp, readEntry(bytes, dbEntry, BACKUP_LIMITS), { mode: 0o600 });
    try {
      const db = new DatabaseSync(tmp, { readOnly: true });
      integrity = String((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check);
      db.close();
    } finally { rmSync(tmp, { force: true }); }
    if (integrity !== 'ok') problems.push(`Database integrity check: ${integrity}`);
  } else problems.push('Database file missing');
  if (manifest.schemaVersion > SCHEMA_VERSION) problems.push(`Backup schema ${manifest.schemaVersion} is newer than this build (${SCHEMA_VERSION}).`);
  return { ok: problems.length === 0, problems, files: manifest.files.length, schemaVersion: manifest.schemaVersion, createdAt: manifest.createdAt, counts: manifest.counts, integrity };
}

export async function verifyBackup(ctx: Ctx, name: string) {
  return { name, ...verifyBackupFile(resolveBackup(ctx, name), join(ctx.config.dataDir, 'tmp')) };
}

/** Restore into an EMPTY directory (never over live data). Verifies hashes first. */
export function restoreBackup(path: string, targetDir: string) {
  const target = resolve(targetDir);
  if (existsSync(target) && readdirSync(target).length) throw new Error('The restore target must be an empty or new directory. Attest never restores over existing data.');
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const check = verifyBackupFile(path, join(target, 'tmp'));
  if (!check.ok) throw new Error(`Backup verification failed: ${check.problems.join('; ')}`);
  const bytes = new Uint8Array(readFileSync(path));
  for (const e of listZip(bytes, BACKUP_LIMITS)) {
    if (e.name === 'manifest.json' || e.name.endsWith('/')) continue;
    const out = resolve(target, e.name);
    if (!out.startsWith(target + sep)) throw new Error('Unsafe path in backup.');
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
    writeFileSync(out, readEntry(bytes, e, BACKUP_LIMITS), { mode: 0o600 });
  }
  for (const d of ['exports', 'backups', 'tmp', 'workspaces']) mkdirSync(join(target, d), { recursive: true, mode: 0o700 });
  return { restoredTo: target, ...check, file: basename(path) };
}
