// Local release candidate (never published). Requires a clean tree whose HEAD passed `node scripts/verify.mjs --full`.
//   pnpm build && node scripts/film/make-film.mjs && node scripts/showcase/build.mjs && node scripts/release/make-rc.mjs
// Output: release-artifacts/rc/attest-<version>/ (git-ignored) with BUILD-INFO.json and SHA256SUMS.
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const git = (...a) => execFileSync('git', a, { cwd: ROOT }).toString().trim();
const head = git('rev-parse', 'HEAD');
const tree = git('rev-parse', 'HEAD^{tree}');
if (git('status', '--porcelain')) throw new Error('The working tree is not clean. Commit first.');
const stamp = JSON.parse(readFileSync(join(git('rev-parse', '--absolute-git-dir'), 'attest-verify.json'), 'utf8'));
if (stamp.result !== 'pass' || stamp.tree !== tree || !stamp.full) throw new Error('HEAD has not passed `node scripts/verify.mjs --full`.');

const name = `attest-${pkg.version}`;
const OUT = join(ROOT, 'release-artifacts', 'rc', name);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'docs'), { recursive: true });

// Source (exactly the verified commit) and the production web build.
execFileSync('git', ['archive', '--format=tar.gz', `--prefix=${name}/`, '-o', join(OUT, `${name}-source.tar.gz`), head], { cwd: ROOT });
execSync(`tar -czf ${JSON.stringify(join(OUT, `${name}-web-dist.tar.gz`))} -C ${JSON.stringify(ROOT)} dist`);
cpSync(join(ROOT, 'pnpm-lock.yaml'), join(OUT, 'pnpm-lock.yaml'));
cpSync(join(ROOT, 'web', 'public', 'THIRD-PARTY-NOTICES.txt'), join(OUT, 'THIRD-PARTY-NOTICES.txt'));
for (const d of ['README.md', 'docs/USER-GUIDE.md', 'docs/INSTALL.md', 'docs/SECURITY-PRIVACY.md', 'docs/EVALUATION.md', 'docs/REAL-MODEL-EVALUATION.md', 'docs/MVP-SCOPE.md', 'docs/OWNER-ACCEPTANCE.md', 'docs/OPENROUTER-INTEGRATION.md', 'docs/THIRD-PARTY-LICENCES.md', 'docs/sales/SALES-KIT.md', 'docs/SESSION-03-CHECKPOINTS.md', 'docs/SESSION-04-CHECKPOINTS.md', 'docs/SESSION-04.1-CHECKPOINTS.md', 'docs/EXPORTS.md', 'PROJECT-STATUS.md', 'docs/UX-BASELINE.md', 'docs/UX-FRICTION-AUDIT.md', 'docs/UX-RESULTS.md', 'docs/PERFORMANCE.md', 'docs/DESIGN-AUDIT.md', 'docs/HANDOVER.md']) {
  if (existsSync(join(ROOT, d))) cpSync(join(ROOT, d), join(OUT, 'docs', d.split('/').pop()));
  else console.warn(`missing ${d}`);
}
// Example package, film and showcase.
execFileSync(process.execPath, ['scripts/release/example-package.ts', join(OUT, 'example-package')], { cwd: ROOT, stdio: 'inherit' });
for (const [from, to] of [['release-artifacts/film', 'film'], ['release-artifacts/showcase', 'showcase']]) {
  if (existsSync(join(ROOT, from))) cpSync(join(ROOT, from), join(OUT, to), { recursive: true }); else console.warn(`missing ${from}`);
}

cpSync(join(ROOT, 'docs', 'HANDOVER.md'), join(ROOT, 'release-artifacts', 'HANDOVER.md'));
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
walk(OUT);
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const info = {
  product: 'Attest', version: pkg.version, status: 'local release candidate (not published, not deployed)',
  commit: head, tree, verified: { at: stamp.at, full: stamp.full, steps: stamp.steps.map((s) => `${s.name}: ${s.ok ? 'ok' : 'FAILED'}`) },
  builtAt: new Date().toISOString(), node: process.version, pnpm: execSync('pnpm --version', { cwd: ROOT }).toString().trim(), platform: `${process.platform}-${process.arch}`,
  schemaVersion: (await import('../../server/src/db/migrations.ts')).SCHEMA_VERSION,
  contents: files.map((f) => relative(OUT, f)).sort(),
  realModelInference: 'See docs/REAL-MODEL-EVALUATION.md',
};
writeFileSync(join(OUT, 'BUILD-INFO.json'), JSON.stringify(info, null, 2));
files.push(join(OUT, 'BUILD-INFO.json'));
writeFileSync(join(OUT, 'SHA256SUMS'), files.map((f) => `${sha(f)}  ${relative(OUT, f)}`).sort((a, b) => a.slice(66).localeCompare(b.slice(66))).join('\n') + '\n');
console.log(`Release candidate: ${OUT}\n${files.length} files; verify with: cd ${OUT} && shasum -a 256 -c SHA256SUMS`);
