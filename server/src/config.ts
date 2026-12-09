import { homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

/** Runtime configuration. Everything is local: loopback only, private data dir outside the repository. */
export interface AttestConfig {
  host: string;
  port: number;
  dataDir: string;
  staticDir: string | null;
  maxUploadBytes: number;
  parseTimeoutMs: number;
  parseMemoryMb: number;
  ollamaUrl: string;
  /** Fixed "today" for deterministic tests (ISO date); null = real clock. */
  today: string | null;
}

export function defaultDataDir(): string {
  if (process.env.ATTEST_DATA_DIR) return resolve(process.env.ATTEST_DATA_DIR);
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Attest');
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'attest');
}

export const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

export function loadConfig(overrides: Partial<AttestConfig> = {}): AttestConfig {
  const host = overrides.host ?? process.env.ATTEST_HOST ?? '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing to bind to ${host}: Attest only listens on loopback (127.0.0.1, ::1, localhost).`);
  }
  return {
    host,
    port: overrides.port ?? Number(process.env.ATTEST_PORT ?? 4317),
    dataDir: overrides.dataDir ?? defaultDataDir(),
    staticDir: overrides.staticDir ?? null,
    maxUploadBytes: overrides.maxUploadBytes ?? Number(process.env.ATTEST_MAX_UPLOAD_MB ?? 40) * 1024 * 1024,
    parseTimeoutMs: overrides.parseTimeoutMs ?? 120_000,
    parseMemoryMb: overrides.parseMemoryMb ?? 768,
    ollamaUrl: overrides.ollamaUrl ?? process.env.ATTEST_OLLAMA_URL ?? 'http://127.0.0.1:11434',
    today: overrides.today ?? process.env.ATTEST_TODAY ?? null,
  };
}
