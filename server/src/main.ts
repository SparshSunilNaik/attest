import { serve } from '@hono/node-server';
import { resolve } from 'node:path';
import { loadConfig, type AttestConfig } from './config.ts';
import { openDb } from './db/index.ts';
import { BlobStore } from './storage/blobs.ts';
import { JobRunner } from './jobs/runner.ts';
import { OllamaClient } from './answer/ollama.ts';
import { makeToday, type Ctx } from './context.ts';
import { createApp } from './http/app.ts';
import { ingestJob } from './services/documents.ts';
import { extractJob } from './services/projects.ts';
import { embedJob } from './retrieval/semantic.ts';
import { batchJob } from './answer/batch.ts';
import './review/service.ts';
import { CredentialStore, type SecurityRunner } from './providers/credentials.ts';
import { OpenRouterAdapter, type Transport } from './providers/openrouter.ts';

/** Build a fully wired context (used by the server, CLIs and tests). */
export interface ContextExtras { openrouterTransport?: Transport; securityRunner?: SecurityRunner; keychain?: boolean; env?: Record<string, string | undefined> }

export function createContext(overrides: Partial<AttestConfig> = {}, extras: ContextExtras = {}): Ctx {
  const config = loadConfig(overrides);
  const db = openDb(config.dataDir);
  const jobs = new JobRunner(db);
  const ai = {
    credentials: new CredentialStore({ ...(extras.securityRunner ? { runner: extras.securityRunner } : {}), ...(extras.keychain !== undefined ? { keychain: extras.keychain } : {}), ...(extras.env ? { env: extras.env } : {}) }),
    openrouter: new OpenRouterAdapter(extras.openrouterTransport),
    startedAt: new Date().toISOString(),
  };
  const ctx: Ctx = { config, db, blobs: new BlobStore(config.dataDir), jobs, ollama: new OllamaClient(config.ollamaUrl, db), ai, today: makeToday(config) };
  jobs.register('ingest', 'ingest', (job) => ingestJob(ctx, job));
  jobs.register('extract', 'ingest', (job) => extractJob(ctx, job.payload as { projectId: string; revisionId: string }));
  jobs.register('embed', 'model', (job) => embedJob(ctx, job));
  // Batch drafting: evidence-only batches run beside imports; model batches share the single model lane.
  jobs.register('batch_extractive', 'misc', (job) => batchJob(ctx, job));
  jobs.register('batch_model', 'model', (job) => batchJob(ctx, job));
  return ctx;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const staticIdx = process.argv.indexOf('--static');
  const ctx = createContext(staticIdx > 0 ? { staticDir: resolve(process.argv[staticIdx + 1] ?? 'dist') } : {});
  const recovered = ctx.jobs.recover();
  ctx.jobs.start();
  const app = createApp(ctx);
  const server = serve({ fetch: app.fetch, hostname: ctx.config.host, port: ctx.config.port }, (info) => {
    console.log(`Attest listening on http://${ctx.config.host}:${info.port}${ctx.config.staticDir ? '' : ' (API only)'}`);
    console.log(`Data directory: ${ctx.config.dataDir}`);
    if (recovered) console.log(`Recovered ${recovered} interrupted job(s).`);
  });
  const shutdown = async () => {
    server.close();
    await ctx.jobs.stop();
    ctx.db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
