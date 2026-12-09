// Dependency licence audit. Lists every production dependency (server runtime) and every package bundled
// into the browser build, flags unknown or copyleft licences, and writes web/public/THIRD-PARTY-NOTICES.txt
// (shipped with the app) containing each package's licence text.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const prod = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], { encoding: 'utf8', maxBuffer: 64 << 20 }));
const all = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--json'], { encoding: 'utf8', maxBuffer: 64 << 20 }));
// Browser bundle: React runtime and fonts (dev dependencies that end up in dist/).
const BUNDLED = new Set(['react', 'react-dom', 'scheduler', '@fontsource-variable/schibsted-grotesk', '@fontsource-variable/source-serif-4', '@fontsource/jetbrains-mono']);

const rows = [];
const add = (src, scope) => { for (const [license, pkgs] of Object.entries(src)) for (const p of pkgs) if (scope === 'runtime' || BUNDLED.has(p.name)) rows.push({ name: p.name, versions: p.versions ?? [p.version], license, path: (p.paths ?? [p.path])[0], scope }); };
add(prod, 'runtime');
add(all, 'browser bundle');

const COPYLEFT = /GPL|AGPL|LGPL|SSPL|EUPL|CC-BY-SA/i;
const issues = [];
for (const r of rows) {
  if (/unknown/i.test(r.license)) issues.push(`${r.name}@${r.versions.join(',')}: no licence declared in the published package (${r.scope}).`);
  else if (COPYLEFT.test(r.license) && !/\bOR\b/.test(r.license)) issues.push(`${r.name}: copyleft licence ${r.license} (${r.scope}).`);
}
const licenceText = (dir) => {
  if (!dir || !existsSync(dir)) return null;
  const f = readdirSync(dir).find((n) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(n));
  return f ? readFileSync(join(dir, f), 'utf8').trim() : null;
};
let out = 'Attest — third-party notices\n\nAttest itself is proprietary software. It includes or depends on the open-source packages below, each under its own licence.\nWhere a package is dual-licensed (e.g. "MIT OR GPL-3.0-or-later"), Attest uses it under the permissive option (MIT).\n\n';
for (const r of rows.sort((a, b) => a.name.localeCompare(b.name))) {
  out += `================================================================\n${r.name} ${r.versions.join(', ')} — ${r.license} (${r.scope})\n----------------------------------------------------------------\n${licenceText(r.path) ?? '(No licence file is included in the published package.)'}\n\n`;
}
writeFileSync('web/public/THIRD-PARTY-NOTICES.txt', out);
const summary = {};
for (const r of rows) summary[r.license] = (summary[r.license] ?? 0) + 1;
console.log(`Packages audited: ${rows.length} (${rows.filter((r) => r.scope === 'runtime').length} runtime, ${rows.filter((r) => r.scope !== 'runtime').length} bundled in the browser build)`);
console.log('By licence:', JSON.stringify(summary));
console.log(issues.length ? `Issues:\n- ${issues.join('\n- ')}` : 'No licence issues found.');
console.log('Wrote web/public/THIRD-PARTY-NOTICES.txt');
