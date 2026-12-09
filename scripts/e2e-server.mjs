// Starts a production-mode Attest server for browser tests on its own port with a throw-away data directory.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'attest-e2e-'));
const p = spawn(process.execPath, ['server/src/main.ts', '--static', 'dist'], {
  stdio: 'inherit',
  env: { ...process.env, ATTEST_DATA_DIR: dir, ATTEST_PORT: process.env.ATTEST_E2E_PORT ?? '4320', ATTEST_TODAY: '2026-12-09', ATTEST_OLLAMA_URL: 'http://127.0.0.1:9' },
});
const stop = () => p.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
p.on('exit', (c) => process.exit(c ?? 0));
