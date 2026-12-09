import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS, SCHEMA_VERSION } from './migrations.ts';

export type Row = Record<string, SQLInputValue>;

/** Thin wrapper around node:sqlite with WAL, foreign keys, statement cache and transactions. */
export class Db {
  readonly raw: DatabaseSync;
  readonly path: string;
  private cache = new Map<string, StatementSync>();
  private writeCache = new Map<string, StatementSync>();
  private txDepth = 0;

  constructor(path: string) {
    this.path = path;
    this.raw = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA synchronous = NORMAL;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA temp_store = MEMORY;');
    if (path !== ':memory:') {
      for (const suffix of ['', '-wal', '-shm']) {
        try { chmodSync(path + suffix, 0o600); } catch { /* -wal/-shm may not exist yet */ }
      }
    }
  }

  stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }
  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }
  /**
   * Execute a write. Results are read as BigInt and converted, because FTS5 contentless-delete
   * shadow tables can produce rowids above 2^53, which node:sqlite refuses to return as numbers.
   */
  run(sql: string, ...params: SQLInputValue[]): { changes: number; lastInsertRowid: number } {
    let s = this.writeCache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      s.setReadBigInts(true);
      this.writeCache.set(sql, s);
    }
    const r = s.run(...params);
    const id = BigInt(r.lastInsertRowid);
    return { changes: Number(r.changes), lastInsertRowid: id <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(id) : -1 };
  }

  /** Nested-safe transaction (savepoints for inner levels). */
  tx<T>(fn: () => T): T {
    const name = `sp${this.txDepth}`;
    if (this.txDepth === 0) this.raw.exec('BEGIN IMMEDIATE');
    else this.raw.exec(`SAVEPOINT ${name}`);
    this.txDepth++;
    try {
      const out = fn();
      this.txDepth--;
      if (this.txDepth === 0) this.raw.exec('COMMIT');
      else this.raw.exec(`RELEASE ${name}`);
      return out;
    } catch (err) {
      this.txDepth--;
      if (this.txDepth === 0) this.raw.exec('ROLLBACK');
      else this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw err;
    }
  }

  close() {
    this.cache.clear();
    this.writeCache.clear();
    this.raw.close();
  }
}

export function currentVersion(db: Db): number {
  db.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const row = db.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations');
  return row?.v ?? 0;
}

/** Apply pending migrations atomically, one transaction per migration. Returns applied versions. */
export function migrate(db: Db): number[] {
  const from = currentVersion(db);
  if (from > SCHEMA_VERSION) {
    throw new Error(`Database schema ${from} is newer than this build (${SCHEMA_VERSION}). Refusing to open it.`);
  }
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (m.version <= from) continue;
    // PRAGMA foreign_keys cannot change inside a transaction, so rebuild migrations switch it off around the
    // transaction and verify referential integrity before switching it back on (SQLite's documented procedure).
    if (m.rebuild) db.raw.exec('PRAGMA foreign_keys = OFF');
    try {
      db.tx(() => {
        db.raw.exec(m.sql);
        if (m.rebuild) {
          const bad = db.raw.prepare('PRAGMA foreign_key_check').all();
          if (bad.length) throw new Error(`Migration ${m.version} would break ${bad.length} foreign key reference(s); rolled back.`);
        }
        db.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', m.version, m.name, new Date().toISOString());
      });
    } finally {
      if (m.rebuild) db.raw.exec('PRAGMA foreign_keys = ON');
    }
    applied.push(m.version);
  }
  return applied;
}

/** Creates the private data directory layout with owner-only permissions. */
export function ensureDataDir(dataDir: string): { dbPath: string } {
  for (const dir of [dataDir, join(dataDir, 'workspaces'), join(dataDir, 'exports'), join(dataDir, 'backups'), join(dataDir, 'tmp')]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); } catch { /* best effort */ }
  }
  return { dbPath: join(dataDir, 'attest.sqlite') };
}

export function openDb(dataDir: string): Db {
  const { dbPath } = ensureDataDir(dataDir);
  const db = new Db(dbPath);
  migrate(db);
  return db;
}

/** JSON helpers for TEXT columns. */
export const j = (v: unknown): string => JSON.stringify(v ?? null);
export function pj<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string' || s === '') return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}
