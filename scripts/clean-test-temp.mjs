// Inventory and (optionally) remove leftover Attest TEST folders from the system temporary folder (Session 04.1).
//   node scripts/clean-test-temp.mjs              dry run: prints the inventory, deletes nothing
//   node scripts/clean-test-temp.mjs --json f     also writes the inventory as JSON to file f
//   node scripts/clean-test-temp.mjs --delete     removes only the folders the dry run marks "eligible"
//
// A folder is eligible only if ALL of these hold; anything else is reported and left untouched:
//  1. it sits directly in os.tmpdir() and its name is a known Attest test prefix plus a 6-character mkdtemp suffix
//     (or the old fixed, EMPTY "attest-verify" folder);
//  2. it is a real directory (not a symbolic link), owned by the current user, whose real path is inside tmpdir;
//  3. no process has it (or anything inside it) open or as its working directory (lsof), and it is not a registered
//     git worktree of this repository;
//  4. it was last modified more than 2 hours ago (never races a running test);
//  5. its contents look like an Attest test folder: the .attest-scratch.json marker, an Attest data folder
//     (attest.sqlite, workspaces/, exports/, backups/), Attest backup archives, a checkout of this repository
//     (verify worktrees), or nothing at all; and any symbolic link inside points inside the folder itself.
// Nothing outside tmpdir is ever considered. The Trash is not touched.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const PREFIXES = ['attest-test', 'attest-inject', 'attest-disagree', 'attest-bks', 'attest-free', 'attest-parts', 'attest-bk', 'attest-restore', 'attest-sec2', 'attest-or', 'attest-e2e', 'attest-e2e-or', 'attest-ux', 'attest-film', 'attest-eval', 'attest-bench', 'attest-example', 'attest-verify', 'attest-verify-backup'];
const NAME = new RegExp(`^(${PREFIXES.map((p) => p.replace(/-/g, '\\-')).join('|')})-[A-Za-z0-9]{6}$`);
const args = process.argv.slice(2);
const DELETE = args.includes('--delete');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const TMP = realpathSync(tmpdir());
const UID = userInfo().uid;
const MIN_AGE_MS = 2 * 60 * 60 * 1000;

// Paths open by any process (files, cwd), once.
let open = [];
try { open = execFileSync('lsof', ['-n', '-P', '-Fn', '+c', '0'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1)); }
catch (e) { if (e.stdout) open = String(e.stdout).split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1)); else { console.error('lsof is unavailable: refusing to judge what is in use.'); process.exit(2); } }
const openReal = open.map((p) => { try { return realpathSync(p); } catch { return p; } });
let worktrees = [];
try { worktrees = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => { const p = l.slice(9); try { return realpathSync(p); } catch { return p; } }); } catch { /* not a repo */ }

function walk(dir, top, acc) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    acc.bytes += st.size;
    if (st.isSymbolicLink()) {
      const target = resolve(dirname(p), readlinkSync(p));
      if (!(target === top || target.startsWith(top + sep))) acc.outsideLinks.push(`${p} -> ${readlinkSync(p)}`);
      acc.links++;
    } else if (st.isDirectory()) walk(p, top, acc);
    else acc.files++;
  }
  return acc;
}

// Exact fixtures written by specific tests (identified from the test source; names and, where small, contents):
//  server/test/backup-stream.test.ts  → attest-bks-*: {a.zip, big.bin} and {keep.txt = "owner data"} (a test string)
//  server/test/security-s02.test.ts   → attest-sec2-*: {static/index.html, static/worker.mjs} with the test's content
function fixture(real, name, top) {
  const read = (f) => { try { return execFileSync('cat', [join(real, f)], { encoding: 'utf8' }); } catch { return null; } };
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  if (name.startsWith('attest-bks-') && same(top, ['a.zip', 'big.bin'])) return true;
  if (name.startsWith('attest-bks-') && same(top, ['keep.txt'])) return read('keep.txt') === 'owner data';
  if (name.startsWith('attest-sec2-') && same(top, ['static'])) {
    const inner = readdirSync(join(real, 'static'));
    return same(inner, ['index.html', 'worker.mjs']) && read('static/index.html') === '<!doctype html><title>t</title>' && read('static/worker.mjs') === 'export {};';
  }
  return false;
}

const rows = [];
for (const name of readdirSync(TMP).filter((n) => n.startsWith('attest'))) {
  const path = join(TMP, name);
  const r = { name, path, verdict: 'ambiguous', reason: '', bytes: 0 };
  rows.push(r);
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) { r.reason = 'symbolic link'; continue; }
    if (!st.isDirectory()) { r.reason = 'not a directory'; continue; }
    if (st.uid !== UID) { r.reason = 'owned by another user'; continue; }
    const real = realpathSync(path);
    if (dirname(real) !== TMP) { r.reason = 'resolves outside the temporary folder'; continue; }
    const fixedVerify = name === 'attest-verify';
    if (!NAME.test(name) && !fixedVerify) { r.reason = 'name is not a known Attest test prefix with a mkdtemp suffix'; continue; }
    const acc = walk(real, real, { bytes: st.size, files: 0, links: 0, outsideLinks: [] });
    r.bytes = acc.bytes; r.files = acc.files; r.links = acc.links;
    if (openReal.some((p) => p === real || p.startsWith(real + sep))) { r.verdict = 'in_use'; r.reason = 'open by a running process'; continue; }
    if (worktrees.includes(real)) { r.verdict = 'in_use'; r.reason = 'registered git worktree'; continue; }
    const age = Date.now() - st.mtimeMs;
    r.ageHours = +(age / 3600000).toFixed(1);
    if (age < MIN_AGE_MS) { r.verdict = 'too_recent'; r.reason = 'modified in the last 2 hours'; continue; }
    if (acc.outsideLinks.length) { r.reason = `symbolic link pointing outside: ${acc.outsideLinks[0]}`; continue; }
    const top = readdirSync(real);
    if (fixedVerify && top.length) { r.reason = 'fixed-name folder is not empty'; continue; }
    const looksAttest = top.length === 0 || top.includes('.attest-scratch.json') || top.includes('attest.sqlite')
      || (top.some((t) => ['workspaces', 'exports', 'backups'].includes(t)) && top.every((t) => /^(attest\.sqlite(-wal|-shm)?|workspaces|exports|backups|tmp|blobs|logs|data|\.attest-scratch\.json)$/.test(t)))
      || (top.length > 0 && top.every((t) => /\.attest-backup\.zip(\.partial)?$|^data$|^restored$/.test(t)))
      || (top.includes('package.json') && top.includes('server') && top.includes('web'))
      || fixture(real, name, top);
    if (!looksAttest) { r.reason = `unrecognised contents: ${top.slice(0, 5).join(', ')}`; continue; }
    r.verdict = 'eligible'; r.reason = 'Attest test folder';
  } catch (e) { r.reason = `could not inspect: ${e.code ?? e.message}`; }
}

const by = (v) => rows.filter((r) => r.verdict === v);
const mb = (n) => (n / 1048576).toFixed(1);
const prefixOf = (n) => (n === 'attest-verify' ? 'attest-verify (fixed)' : n.replace(/-[A-Za-z0-9]{6}$/, ''));
const summary = {};
for (const r of rows) { const k = `${r.verdict}\t${prefixOf(r.name)}`; summary[k] ??= { n: 0, bytes: 0 }; summary[k].n++; summary[k].bytes += r.bytes; }
console.log(`Temporary folder: ${TMP}`);
console.log(`Candidates named attest*: ${rows.length}`);
for (const [k, v] of Object.entries(summary).sort()) console.log(`  ${k.padEnd(48)} ${String(v.n).padStart(5)} folders  ${mb(v.bytes).padStart(8)} MB`);
const eligible = by('eligible');
console.log(`Eligible: ${eligible.length} folders, ${mb(eligible.reduce((n, r) => n + r.bytes, 0))} MB. Left untouched: ${rows.length - eligible.length}.`);
for (const r of rows.filter((x) => x.verdict !== 'eligible')) console.log(`  kept ${r.name}: ${r.verdict} (${r.reason})`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ tmp: TMP, at: new Date().toISOString(), rows }, null, 2));

if (DELETE) {
  // Fresh in-use snapshot immediately before removal (the inventory's snapshot may be minutes old).
  let nowOpen = [];
  try { nowOpen = execFileSync('lsof', ['-n', '-P', '-Fn', '+c', '0'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1)); }
  catch (e) { if (e.stdout) nowOpen = String(e.stdout).split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1)); else { console.error('lsof is unavailable: nothing removed.'); process.exit(2); } }
  const nowReal = nowOpen.map((x) => { try { return realpathSync(x); } catch { return x; } });
  let removed = 0, bytes = 0, failed = 0;
  for (const r of eligible) {
    try {
      // Re-check each folder: still a real directory in tmpdir, not a link, not open, still old enough.
      const st = lstatSync(r.path);
      const real = realpathSync(r.path);
      if (st.isSymbolicLink() || !st.isDirectory() || dirname(real) !== TMP) { console.log(`  skipped ${r.name}: changed since inventory`); continue; }
      if (nowReal.some((x) => x === real || x.startsWith(real + sep))) { console.log(`  skipped ${r.name}: now in use`); continue; }
      if (Date.now() - st.mtimeMs < MIN_AGE_MS) { console.log(`  skipped ${r.name}: modified since inventory`); continue; }
      rmSync(r.path, { recursive: true, force: false }); // rm never follows symbolic links
      removed++; bytes += r.bytes;
    } catch (e) { failed++; console.log(`  could not remove ${r.name}: ${e.code ?? e.message} (left in place)`); }
  }
  console.log(`Removed ${removed} folders, ${mb(bytes)} MB.${failed ? ` ${failed} could not be removed.` : ''}`);
}
