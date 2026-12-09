import type { Db } from '../db/index.ts';
import { j, pj } from '../db/index.ts';
import { newId, nowIso } from '../util/ids.ts';

export interface JobRow {
  id: string;
  workspace_id: string | null;
  kind: string;
  payload: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  error: string | null;
  attempts: number;
  cancel_requested: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface JobContext {
  id: string;
  workspaceId: string | null;
  payload: Record<string, unknown>;
  signal: AbortSignal;
  progress(fraction: number, message?: string): void;
}

export type JobHandler = (job: JobContext) => Promise<void>;

/** Jobs that must be serialised (local model inference) go to the 'model' lane with concurrency 1. */
const LANES: Record<string, { concurrency: number }> = { ingest: { concurrency: 2 }, model: { concurrency: 1 }, misc: { concurrency: 1 } };
const MAX_ATTEMPTS = 3;

export class CancelledError extends Error {
  constructor() { super('Cancelled'); }
}

/**
 * Durable, in-process job queue backed by SQLite.
 * Crash safety: jobs are rows; on startup `recover()` re-queues jobs that were running when the
 * process died. Handlers must be idempotent and must guard their writes (see ingest stale checks).
 */
export class JobRunner {
  private handlers = new Map<string, { lane: string; fn: JobHandler }>();
  private running = new Map<string, { lane: string; ctrl: AbortController }>();
  private idleWaiters: (() => void)[] = [];
  private stopped = false;
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  register(kind: string, lane: keyof typeof LANES, fn: JobHandler) {
    this.handlers.set(kind, { lane, fn });
  }

  enqueue(kind: string, payload: Record<string, unknown>, workspaceId: string | null): string {
    const id = newId('job');
    this.db.run('INSERT INTO jobs (id, workspace_id, kind, payload, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, workspaceId, kind, j(payload), 'queued', nowIso());
    queueMicrotask(() => this.pump());
    return id;
  }

  get(id: string): JobRow | undefined {
    return this.db.get<JobRow>('SELECT * FROM jobs WHERE id = ?', id);
  }

  list(workspaceId: string, limit = 50): JobRow[] {
    return this.db.all<JobRow>('SELECT * FROM jobs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?', workspaceId, limit);
  }

  cancel(id: string): boolean {
    const job = this.get(id);
    if (!job) return false;
    if (job.status === 'queued') {
      this.db.run("UPDATE jobs SET status = 'cancelled', finished_at = ?, message = 'Cancelled before start' WHERE id = ? AND status = 'queued'", nowIso(), id);
      return true;
    }
    if (job.status === 'running') {
      this.db.run('UPDATE jobs SET cancel_requested = 1 WHERE id = ?', id);
      this.running.get(id)?.ctrl.abort();
      return true;
    }
    return false;
  }

  /** Re-queue work interrupted by a crash or restart. */
  recover(): number {
    const stuck = this.db.all<JobRow>("SELECT * FROM jobs WHERE status = 'running'");
    for (const job of stuck) {
      if (job.cancel_requested) this.db.run("UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ?", nowIso(), job.id);
      else if (job.attempts >= MAX_ATTEMPTS) this.db.run("UPDATE jobs SET status = 'failed', error = 'Interrupted too many times', finished_at = ? WHERE id = ?", nowIso(), job.id);
      else this.db.run("UPDATE jobs SET status = 'queued', message = 'Recovered after restart' WHERE id = ?", job.id);
    }
    queueMicrotask(() => this.pump());
    return stuck.length;
  }

  start() {
    this.stopped = false;
    this.pump();
  }

  async stop() {
    this.stopped = true;
    for (const r of this.running.values()) r.ctrl.abort();
    await this.whenIdle();
  }

  /** Resolves when no job is queued or running. */
  whenIdle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((res) => this.idleWaiters.push(res));
  }

  private isIdle(): boolean {
    if (this.running.size) return false;
    if (this.stopped) return true;
    const kinds = [...this.handlers.keys()];
    if (!kinds.length) return true;
    const q = this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued' AND kind IN (${kinds.map(() => '?').join(',')})`, ...kinds);
    return (q?.n ?? 0) === 0;
  }

  private notifyIdle() {
    if (!this.isIdle()) return;
    const w = this.idleWaiters;
    this.idleWaiters = [];
    for (const res of w) res();
  }

  private pump() {
    if (this.stopped) { this.notifyIdle(); return; }
    for (const [lane, { concurrency }] of Object.entries(LANES)) {
      const kinds = [...this.handlers.entries()].filter(([, h]) => h.lane === lane).map(([k]) => k);
      if (!kinds.length) continue;
      let busy = [...this.running.values()].filter((r) => r.lane === lane).length;
      while (busy < concurrency) {
        const next = this.db.get<JobRow>(`SELECT * FROM jobs WHERE status = 'queued' AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY created_at, rowid LIMIT 1`, ...kinds);
        if (!next) break;
        const claimed = this.db.run("UPDATE jobs SET status = 'running', attempts = attempts + 1, started_at = ? WHERE id = ? AND status = 'queued'", nowIso(), next.id);
        if (!claimed.changes) continue;
        busy++;
        void this.execute(next, lane);
      }
    }
    this.notifyIdle();
  }

  private async execute(job: JobRow, lane: string) {
    const handler = this.handlers.get(job.kind)!;
    const ctrl = new AbortController();
    this.running.set(job.id, { lane, ctrl });
    const ctx: JobContext = {
      id: job.id,
      workspaceId: job.workspace_id,
      payload: pj(job.payload, {}),
      signal: ctrl.signal,
      progress: (fraction, message) => {
        this.db.run('UPDATE jobs SET progress = ?, message = COALESCE(?, message) WHERE id = ?', Math.max(0, Math.min(1, fraction)), message ?? null, job.id);
      },
    };
    try {
      await handler.fn(ctx);
      const cancelled = ctrl.signal.aborted;
      this.db.run(`UPDATE jobs SET status = ?, progress = 1, finished_at = ? WHERE id = ?`, cancelled ? 'cancelled' : 'succeeded', nowIso(), job.id);
    } catch (err) {
      const cancelled = ctrl.signal.aborted || err instanceof CancelledError || (err as { code?: string }).code === 'cancelled';
      const message = err instanceof Error ? err.message : String(err);
      this.db.run('UPDATE jobs SET status = ?, error = ?, finished_at = ? WHERE id = ?', cancelled ? 'cancelled' : 'failed', cancelled ? null : message.slice(0, 500), nowIso(), job.id);
    } finally {
      this.running.delete(job.id);
      queueMicrotask(() => this.pump());
    }
  }
}
