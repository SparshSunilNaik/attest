// Test scratch folders: marked, tracked and removed after the test file (pass or fail) and at process exit.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dirs = new Set<string>();
export function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(dir, '.attest-scratch.json'), JSON.stringify({ tool: 'vitest', pid: process.pid, createdAt: new Date().toISOString() }));
  dirs.add(dir);
  return dir;
}
export function cleanupScratch() { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs.clear(); }
process.on('exit', cleanupScratch);
