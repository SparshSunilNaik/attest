import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { makeEnv } from './helpers.ts';
import { createContext } from '../src/main.ts';
import { importDocument } from '../src/services/documents.ts';
import { createWorkspace } from '../src/services/workspaces.ts';

describe('jobs: crash recovery, cancellation and stale results', () => {
  it('re-queues jobs interrupted by a crash and finishes them after restart', async () => {
    const env = makeEnv();
    const w = createWorkspace(env.ctx, { name: 'Crash Co' });
    await env.ctx.jobs.stop();
    const r = importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'a.md', bytes: strToU8('# A\n\nBackups run daily.') });
    // Simulate a crash mid-run.
    env.ctx.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", r.jobId!);
    env.ctx.db.run("UPDATE document_revisions SET parse_status = 'parsing' WHERE id = ?", r.revision.id);
    const ctx2 = createContext({ dataDir: env.dir, today: '2026-12-09' });
    expect(ctx2.jobs.recover()).toBe(1);
    ctx2.jobs.start();
    await ctx2.jobs.whenIdle();
    expect(ctx2.db.get<{ parse_status: string }>('SELECT parse_status FROM document_revisions WHERE id = ?', r.revision.id)!.parse_status).toBe('parsed');
    await ctx2.jobs.stop();
    ctx2.db.close();
    env.close();
  });

  it('cancels queued jobs and never lets an older revision overwrite a newer one', async () => {
    const env = makeEnv();
    const w = createWorkspace(env.ctx, { name: 'Stale Co' });
    await env.ctx.jobs.stop();
    const r1 = importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'p.md', bytes: strToU8('# P\n\nRetention is 30 days.') });
    const r2 = importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'p.md', bytes: strToU8('# P\n\nRetention is 90 days.'), replaceDocumentId: r1.document.id });
    // Process the NEWER revision first, then the older one: the older result must be discarded.
    env.ctx.db.run("UPDATE jobs SET created_at = '2000-01-01' WHERE id = ?", r2.jobId!);
    env.ctx.jobs.start();
    await env.ctx.jobs.whenIdle();
    const doc = env.ctx.db.get<{ current_revision_id: string }>('SELECT current_revision_id FROM documents WHERE id = ?', r1.document.id)!;
    expect(doc.current_revision_id).toBe(r2.revision.id);
    expect(env.ctx.db.get<{ parse_status: string }>('SELECT parse_status FROM document_revisions WHERE id = ?', r1.revision.id)!.parse_status).toBe('superseded');
    const hits = env.ctx.db.all('SELECT p.id FROM passages p WHERE p.document_id = ? AND p.indexed = 1', r1.document.id);
    expect(hits.length).toBe(1);
    await env.ctx.jobs.stop();
    const r3 = importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'q.md', bytes: strToU8('# Q\n\nx') });
    expect(env.ctx.jobs.cancel(r3.jobId!)).toBe(true);
    expect(env.ctx.jobs.get(r3.jobId!)!.status).toBe('cancelled');
    env.close();
  });

  it('does not treat an image-only PDF as a successful import', async () => {
    const env = makeEnv();
    const w = createWorkspace(env.ctx, { name: 'Scan Co' });
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]).drawRectangle({ x: 50, y: 50, width: 400, height: 600 });
    const r = importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'scan.pdf', bytes: await pdf.save() });
    await env.idle();
    const rev = env.ctx.db.get<{ parse_status: string; warnings: string; stats: string; error: string }>('SELECT * FROM document_revisions WHERE id = ?', r.revision.id)!;
    expect(rev.parse_status).toBe('failed');
    expect(rev.error).toMatch(/no text layer.*does not run OCR/);
    expect(JSON.parse(rev.stats)).toMatchObject({ ocrNeeded: true, noText: true, segments: 0 });
    expect(env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passages WHERE revision_id = ?', r.revision.id)!.n).toBe(0);
    // The original file is kept and can still be viewed.
    expect((await env.req('GET', `/api/workspaces/${w.id}/revisions/${r.revision.id}/original`)).status).toBe(200);
    env.close();
  });

  it('a scanned replacement leaves the readable revision in use', async () => {
    const env = makeEnv();
    const w = createWorkspace(env.ctx, { name: 'Scan Co 2' });
    const first = importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'policy.txt', bytes: strToU8('Backups are encrypted with AES-256 and kept for 35 days.') });
    await env.idle();
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]);
    importDocument(env.ctx, { workspaceId: w.id, role: 'knowledge', fileName: 'policy-scan.pdf', bytes: await pdf.save(), replaceDocumentId: first.document.id });
    await env.idle();
    const doc = env.ctx.db.get<{ current_revision_id: string }>('SELECT current_revision_id FROM documents WHERE id = ?', first.document.id)!;
    expect(doc.current_revision_id).toBe(first.revision.id);
    expect(env.ctx.db.get<{ parse_status: string }>('SELECT parse_status FROM document_revisions WHERE id = ?', first.revision.id)!.parse_status).toBe('parsed');
    const hits = (await env.req('GET', `/api/workspaces/${w.id}/search?q=backups%20encrypted`)).body.hits;
    expect(hits.length).toBeGreaterThan(0);
    env.close();
  });

  it('kills a parser that exceeds its time limit', async () => {
    const { parseIsolated } = await import('../src/ingest/parse.ts');
    const big = strToU8(('word '.repeat(200) + '\n').repeat(20000));
    await expect(parseIsolated(big, 'txt', { timeoutMs: 5, memoryMb: 256 })).rejects.toThrow(/longer than|stopped/);
  });
});
