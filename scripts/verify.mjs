// Complete local verification of the exact committed tree.
//
// HEAD is checked out into a temporary Git worktree, dependencies are
// installed from the frozen lockfile (offline, from the local store), and
// every step runs there. Uncommitted or untracked files in the main checkout
// cannot influence the result. The result is written to
// .git/attest-verify.json; the pre-push hook only allows pushing a tree
// whose hash matches a passing record.
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from './git/policy.mjs';

const full = process.argv.includes('--full');
const keep = process.argv.includes('--keep');
const head = git('rev-parse', 'HEAD');
const tree = git('rev-parse', 'HEAD^{tree}');
const stampPath = join(git('rev-parse', '--absolute-git-dir'), 'attest-verify.json');
const dir = mkdtempSync(join(tmpdir(), 'attest-verify-'));
const run = (cmd, cwd = dir) => execSync(cmd, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, env: { ...process.env, FORCE_COLOR: '0', CI: '1' } });

console.log(`Verifying ${head.slice(0, 10)} (tree ${tree.slice(0, 10)}) in an isolated worktree…`);
const results = [];
let failed = null;
try {
  git('worktree', 'add', '--detach', dir, head);
  const hasE2E = existsSync(join(dir, 'e2e')) && readdirSync(join(dir, 'e2e')).some((f) => f.endsWith('.spec.ts'));
  const hasEval = existsSync(join(dir, 'eval', 'run-eval.ts'));
  const steps = [
    ['Install (frozen lockfile, offline)', 'pnpm install --frozen-lockfile --offline --ignore-scripts'],
    ['Type check', 'pnpm -s typecheck'],
    ['Unit and integration tests', 'pnpm -s test'],
    ...(hasEval ? [['Evaluation harness (integrity gates)', 'pnpm -s eval --gate']] : []),
    ['Production build', 'pnpm -s build'],
    ...(hasE2E ? [[full ? 'Browser tests (Chromium, WebKit)' : 'Browser tests (Chromium)', full ? 'pnpm -s test:e2e' : 'pnpm -s test:e2e:chromium']] : []),
  ];
  for (const [name, cmd] of steps) {
    const t = Date.now();
    process.stdout.write(`▸ ${name}… `);
    try {
      run(cmd);
      results.push({ name, ok: true, ms: Date.now() - t });
      console.log(`ok (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    } catch (e) {
      console.log('FAILED');
      console.error(String(e.stdout ?? '').slice(-8000));
      console.error(String(e.stderr ?? '').slice(-4000));
      failed = name;
      break;
    }
  }
} finally {
  if (!keep) {
    try { git('worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); }
  }
}
writeFileSync(stampPath, JSON.stringify({ result: failed ? 'fail' : 'pass', tree, head, full, at: new Date().toISOString(), failed, steps: results }, null, 2));
if (failed) {
  console.error(`✖ Verification failed at: ${failed}`);
  process.exit(1);
}
console.log(`✓ Verified tree ${tree.slice(0, 10)}${full ? ' (full)' : ''}. This exact tree may now be pushed.`);
