// Throw-away data folders for test and tooling processes (Session 04.1). Each folder carries a marker file so that
// cleanup can positively identify it, and is removed when the process exits, fails or is interrupted (SIGINT,
// SIGTERM, SIGHUP). A SIGKILL or power loss cannot run handlers: scripts/clean-test-temp.mjs finds those leftovers.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const MARKER = '.attest-scratch.json';
const dirs = new Set();
let hooked = false;
const cleanup = () => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } dirs.clear(); };

export function makeScratch(prefix, tool = prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(dir, MARKER), JSON.stringify({ tool, pid: process.pid, createdAt: new Date().toISOString() }));
  dirs.add(dir);
  if (!hooked) {
    hooked = true;
    process.on('exit', cleanup);
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { cleanup(); process.exit(sig === 'SIGINT' ? 130 : 143); });
    process.on('uncaughtException', (e) => { cleanup(); console.error(e); process.exit(1); });
  }
  return dir;
}
export const removeScratch = (dir) => { dirs.delete(dir); rmSync(dir, { recursive: true, force: true }); };
