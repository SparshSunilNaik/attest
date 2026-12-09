import type { AttestConfig } from './config.ts';
import type { Db } from './db/index.ts';
import { BlobStore } from './storage/blobs.ts';
import type { JobRunner } from './jobs/runner.ts';
import type { OllamaClient } from './answer/ollama.ts';
import type { CredentialStore } from './providers/credentials.ts';
import type { OpenRouterAdapter } from './providers/openrouter.ts';

/** Everything a request handler or job needs. One per process (or per test). */
export interface Ctx {
  config: AttestConfig;
  db: Db;
  blobs: BlobStore;
  jobs: JobRunner;
  ollama: OllamaClient;
  /** Optional remote inference. Credentials live only here (memory/keychain/env), never in the database. */
  ai: { credentials: CredentialStore; openrouter: OpenRouterAdapter; startedAt: string };
  /** Today's date (YYYY-MM-DD); fixed in tests for expiry logic. */
  today(): string;
}

export function makeToday(config: AttestConfig): () => string {
  return () => config.today ?? new Date().toISOString().slice(0, 10);
}
