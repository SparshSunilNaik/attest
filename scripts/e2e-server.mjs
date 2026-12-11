// Starts a production-mode Attest server for browser tests on its own port with a throw-away data directory.
import { makeScratch, removeScratch } from './lib/scratch.mjs';
import { spawn } from 'node:child_process';

const dir = makeScratch('attest-e2e-', 'e2e-server');
const p = spawn(process.execPath, ['server/src/main.ts', '--static', 'dist'], {
  stdio: 'inherit',
  env: { ...process.env, ATTEST_DATA_DIR: dir, ATTEST_PORT: process.env.ATTEST_E2E_PORT ?? '4320', ATTEST_TODAY: '2026-12-09', ATTEST_OLLAMA_URL: 'http://127.0.0.1:9' },
});
// Stop the server first (bounded), then remove its data folder; never touches any other process.
let stopping = false;
const stop = (code) => {
  if (stopping) return; stopping = true;
  const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 3000);
  p.once('exit', () => { clearTimeout(t); removeScratch(dir); process.exit(code); });
  try { p.kill('SIGTERM'); } catch { removeScratch(dir); process.exit(code); }
};
process.removeAllListeners('SIGINT'); process.removeAllListeners('SIGTERM'); process.removeAllListeners('SIGHUP');
process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));
process.on('SIGHUP', () => stop(129));
p.on('exit', (c) => { if (!stopping) { removeScratch(dir); process.exit(c ?? 0); } });
