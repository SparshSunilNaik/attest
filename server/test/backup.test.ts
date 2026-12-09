import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8 } from 'fflate';
import { makeEnv } from './helpers.ts';
import { createContext } from '../src/main.ts';
import { createBackup, restoreBackup, verifyBackupFile } from '../src/backup/backup.ts';
import { currentVersion, Db, migrate } from '../src/db/index.ts';
import { SCHEMA_VERSION } from '../src/db/migrations.ts';

describe('persistence, migrations, backup and restore', () => {
  it('migrations are idempotent and refuse newer schemas', () => {
    const db = new Db(':memory:');
    expect(migrate(db)).toEqual(Array.from({ length: SCHEMA_VERSION }, (_, i) => i + 1));
    expect(migrate(db)).toEqual([]);
    expect(currentVersion(db)).toBe(SCHEMA_VERSION);
    db.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', 999, 'future', 'x');
    expect(() => migrate(db)).toThrow(/newer than this build/);
  });

  it('data survives a restart; a backup verifies, detects tampering and restores into an empty folder', async () => {
    const env = makeEnv();
    const ws = (await env.req('POST', '/api/workspaces', { name: 'Backup Co', reviewerName: 'R' })).body.id;
    await env.upload(`/api/workspaces/${ws}/documents`, 'p.md', strToU8('# Policy\n\nBackups are taken every 4 hours and kept for 35 days.'), { authority: 'approved_policy' });
    await env.idle();
    const proj = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'P' })).body.id;
    const q = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text: 'How often are backups taken?' })).body;
    const d = (await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/draft`, { mode: 'extractive' })).body;
    await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/decision`, { revisionId: d.current.id, textHash: d.current.textHash, decision: 'approved', acknowledge: d.current.verification.warnings.filter((w: any) => w.severity === 'blocker').map((w: any) => w.code) });

    // Restart: a new context on the same directory sees the same data.
    const ctx2 = createContext({ dataDir: env.dir, today: '2026-12-09' });
    expect(ctx2.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved'")!.n).toBe(1);
    ctx2.db.close();

    const b = await createBackup(env.ctx);
    const check = await verifyBackupFile(b.path, join(env.dir, 'tmp'));
    expect(check.ok).toBe(true);
    expect(check.integrity).toBe('ok');

    // Tampering is detected.
    const bad = join(mkdtempSync(join(tmpdir(), 'attest-bk-')), 'bad.attest-backup.zip');
    const bytes = readFileSync(b.path);
    const i = bytes.indexOf(Buffer.from('attest.sqlite'));
    bytes[bytes.length - 200] = bytes[bytes.length - 200]! ^ 0xff;
    void i;
    writeFileSync(bad, bytes);
    let tampered = false;
    try { tampered = !(await verifyBackupFile(bad, join(env.dir, 'tmp'))).ok; } catch { tampered = true; }
    expect(tampered).toBe(true);

    // Restore into an empty folder and open it.
    const target = join(mkdtempSync(join(tmpdir(), 'attest-restore-')), 'data');
    const r = await restoreBackup(b.path, target);
    expect(r.ok).toBe(true);
    await expect(restoreBackup(b.path, target)).rejects.toThrow(/empty/);
    const ctx3 = createContext({ dataDir: target, today: '2026-12-09' });
    expect(ctx3.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved'")!.n).toBe(1);
    const rev = ctx3.db.get<{ blob_path: string }>('SELECT blob_path FROM document_revisions LIMIT 1')!;
    expect(ctx3.blobs.read(rev.blob_path).toString()).toContain('every 4 hours');
    ctx3.db.close();
    env.close();
  });

  it('deleting a workspace removes its managed files and rows', async () => {
    const env = makeEnv();
    const ws = (await env.req('POST', '/api/workspaces', { name: 'Gone Co' })).body.id;
    await env.upload(`/api/workspaces/${ws}/documents`, 'a.txt', strToU8('Some evidence text here.'));
    await env.idle();
    const blob = env.ctx.db.get<{ blob_path: string }>('SELECT blob_path FROM document_revisions WHERE workspace_id = ?', ws)!.blob_path;
    expect((await env.req('DELETE', `/api/workspaces/${ws}`)).status).toBe(200);
    expect(() => env.ctx.blobs.read(blob)).toThrow();
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passages WHERE workspace_id = ?', ws)!.n).toBe(0);
    env.close();
  });
});
