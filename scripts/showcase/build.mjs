// Assembles the static showcase into release-artifacts/showcase/ (self-contained; no network requests).
//   node scripts/showcase/build.mjs        (run scripts/film/make-film.mjs first for the film and poster)
import { cpSync, existsSync, mkdirSync, rmSync, readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, relative } from 'node:path';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const OUT = join(ROOT, 'release-artifacts', 'showcase');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'assets', 'fonts'), { recursive: true });
for (const f of ['index.html', 'showcase.css', 'showcase.js']) cpSync(join(ROOT, 'showcase', f), join(OUT, f));
cpSync(join(ROOT, 'showcase', 'assets', 'mark.svg'), join(OUT, 'assets', 'mark.svg'));
// Fonts: the same OFL-licensed files the application bundles.
const fonts = { 'schibsted-grotesk.woff2': '@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2', 'source-serif-4.woff2': '@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2' };
for (const [to, from] of Object.entries(fonts)) cpSync(join(ROOT, 'node_modules', from), join(OUT, 'assets', 'fonts', to));
cpSync(join(ROOT, 'node_modules/@fontsource-variable/schibsted-grotesk/LICENSE'), join(OUT, 'assets', 'fonts', 'LICENSE-schibsted-grotesk.txt'));
cpSync(join(ROOT, 'node_modules/@fontsource-variable/source-serif-4/LICENSE'), join(OUT, 'assets', 'fonts', 'LICENSE-source-serif-4.txt'));
// Real screenshots of the fictional sample (Session 04; scripts/showcase/capture-screens.mjs).
const shots = { 'studio-thread.png': '05-answers-claim-thread-1440.png', 'studio-conflict.png': '06-answers-conflict-in-place-1440.png', 'vault.png': '02-vault-sample-1440.png', 'intake.png': '04-questionnaire-1440.png', 'delivery.png': '09-export-1440.png' };
for (const [to, from] of Object.entries(shots)) cpSync(join(ROOT, 'docs', 'screenshots', 'session-04', from), join(OUT, 'assets', to));
// Film, poster and captions from the film build, if present.
const film = join(ROOT, 'release-artifacts', 'film');
for (const [to, from] of Object.entries({ 'attest-product-film.mp4': 'attest-product-film.mp4', 'film-poster.png': 'attest-poster.png', 'attest-product-film.vtt': 'attest-product-film.vtt' })) {
  if (existsSync(join(film, from))) cpSync(join(film, from), join(OUT, 'assets', to)); else console.warn(`missing ${from}: run scripts/film/make-film.mjs first`);
}
writeFileSync(join(OUT, 'HOSTING.md'), `# Hosting the Attest showcase

This folder is a complete static site: open index.html from any static host (or locally with a simple file server).
It makes no network requests beyond its own files, sets no cookies and has no analytics.

- Serve the folder as-is; keep the relative paths.
- A strict Content-Security-Policy is set in index.html (self only). If a host adds headers, keep them at least as strict.
- MP4 is H.264/yuv420p with faststart, so it streams from any static host.
- Fonts: Schibsted Grotesk and Source Serif 4 (SIL Open Font License; licences in assets/fonts/).
- Not deployed by Attest's development process; deploying it is an owner decision.
`);
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
walk(OUT);
writeFileSync(join(OUT, 'SHA256SUMS'), files.filter((f) => !f.endsWith('SHA256SUMS')).map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${relative(OUT, f)}`).join('\n') + '\n');
console.log(`Showcase built: ${OUT} (${files.length} files)`);
