// Product film: records the REAL application (production build) driving the fictional sample company, then
// encodes a 1920x1080 H.264 film, a teaser, a poster, captions (SRT + WebVTT) and a transcript.
//
//   pnpm build && node scripts/film/make-film.mjs
//
// Requirements: the repo's Playwright Chromium (already used by the browser tests) and an ffmpeg on PATH. Nothing is
// downloaded. The server runs on an isolated, temporary data folder (never the owner's), in Private mode: every
// draft in the film is "quoted from evidence (no AI)". Output goes to release-artifacts/film/ (git-ignored).
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync, renameSync, statSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const OUT = join(ROOT, 'release-artifacts', 'film');
const PORT = 4340;
const BASE = `http://127.0.0.1:${PORT}`;
const W = 1920, H = 1080;

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'attest-film-'));
const server = spawn(process.execPath, ['server/src/main.ts', '--static', 'dist'], { cwd: ROOT, env: { ...process.env, ATTEST_DATA_DIR: data, ATTEST_PORT: String(PORT), ATTEST_OPENROUTER_API_KEY: '' }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* starting */ } await sleep(250); }

const captions = [];
let t0 = 0;
const now = () => (Date.now() - t0) / 1000;

const CARD_CSS = `html,body{margin:0;height:100%;background:#0f1a1f;color:#e9ece6;font-family:"Schibsted Grotesk",system-ui,sans-serif}
.wrap{height:100%;display:grid;place-items:center;text-align:center}
.mark{width:84px;height:84px;border-radius:50%;border:3px solid #8fd3e8;display:grid;place-items:center;margin:0 auto 28px}
.mark i{width:22px;height:22px;border-radius:50%;background:#8fd3e8;display:block}
h1{font-family:"Source Serif 4",Georgia,serif;font-weight:400;font-size:78px;margin:0;letter-spacing:-.5px}
p{font-size:30px;color:#b8c0bb;margin:18px 0 0}
small{display:block;margin-top:46px;font-size:20px;color:#7f8a86}`;

async function card(page, html, ms) {
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${CARD_CSS}</style><div class="wrap"><div>${html}</div></div>`);
  await sleep(ms);
}

/** A film caption (lower third) laid over the real UI; also written to SRT/VTT. */
async function caption(page, text, ms) {
  const start = now();
  await page.evaluate((t) => {
    let el = document.getElementById('film-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'film-caption';
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;left:50%;bottom:44px;transform:translateX(-50%);z-index:99999;max-width:1300px;padding:16px 28px;border-radius:14px;background:rgba(8,14,17,.88);border:1px solid rgba(143,211,232,.45);color:#eef2ee;font:500 30px/1.35 "Schibsted Grotesk",system-ui,sans-serif;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5);pointer-events:none';
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
  await sleep(ms);
  captions.push({ start, end: now(), text });
}
const clearCaption = (page) => page.evaluate(() => document.getElementById('film-caption')?.remove());

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: { width: W, height: H } }, reducedMotion: 'no-preference' });
const page = await ctx.newPage();
t0 = Date.now();
try {
  // 1. Title
  await card(page, '<div class="mark"><i></i></div><h1>A security questionnaire just arrived.</h1><p>Thirty questions. Every answer has to be true.</p><small>Fictional company · real application footage</small>', 4200);
  captions.push({ start: 0, end: now(), text: 'A security questionnaire just arrived. Thirty questions. Every answer has to be true.' });

  // 2. The company's knowledge
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: 'Open the sample company' }).first().click();
  await page.waitForURL(/knowledge/);
  await page.getByText('Indexing…').first().waitFor({ state: 'detached', timeout: 30000 }).catch(() => undefined);
  await sleep(1200);
  await caption(page, 'Attest keeps the company’s own documents, each marked approved, superseded or unreviewed.', 4200);
  await page.locator('#vault-q').fill('breach notification hours');
  await page.locator('#vault-q').press('Enter');
  await sleep(900);
  await caption(page, 'Search shows where sources disagree. It never picks a winner for you.', 4600);
  await page.getByRole('button', { name: 'Close' }).first().click();
  await clearCaption(page);

  // 3. Intake
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Brackenmoor security review');
  await page.getByLabel('Client', { exact: true }).fill('Brackenmoor Logistics (fictional)');
  await page.getByRole('button', { name: 'Create questionnaire' }).click();
  await page.getByRole('button', { name: 'Use the sample questionnaire' }).click();
  await page.getByLabel('Extracted questions').getByText('30 questions').first().waitFor({ timeout: 30000 }).catch(() => undefined);
  await sleep(600);
  await caption(page, 'The client’s workbook is read in place: 30 questions, each tied to its exact answer cell.', 4600);

  // 4. Response Studio: draft from evidence and follow the thread
  await page.getByRole('button', { name: 'Answer in Response Studio' }).click();
  await page.getByRole('listitem', { name: /^B\.3:/ }).click();
  await sleep(700);
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await sleep(900);
  await page.locator('[id^="claim-"]').first().click();
  await sleep(600);
  await caption(page, 'Every sentence links to the passage that proves it, checked for scope, value and commitment.', 5200);

  // 5. An unsupported claim is caught
  await page.getByRole('button', { name: 'Edit answer' }).click();
  const original = await page.locator('#answer-text').inputValue();
  await page.locator('#answer-text').fill(`${original} We are ISO 27001 certified.`);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await sleep(700);
  await page.locator('[id^="claim-"]').last().click();
  await sleep(500);
  await caption(page, 'A claim with no current, approved source is flagged before anyone can approve it.', 4800);

  // 6. Correct it and approve the exact revision
  await page.getByRole('button', { name: 'Edit answer' }).click();
  await page.locator('#answer-text').fill(original);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await sleep(600);
  await page.getByRole('button', { name: /^Approve revision/ }).click();
  const dlg = page.getByRole('dialog');
  await sleep(900);
  await caption(page, 'A person approves the exact wording. Editing it later withdraws the approval.', 3600);
  for (const cb of await dlg.getByRole('checkbox').all()) await cb.check();
  await dlg.getByRole('button', { name: /^Approve revision \d+$/ }).click();
  await sleep(1400);
  await clearCaption(page);

  // 7. A real conflict becomes a request
  await page.getByRole('listitem', { name: /^B\.4:/ }).click();
  await sleep(700);
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await sleep(1000);
  await caption(page, 'When approved sources conflict, Attest says so, and writes the request to the team that owns the answer.', 5200);

  // 8. Delivery
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Delivery' }).click();
  await sleep(1200);
  await caption(page, 'The package contains only approved answers. Everything else is left blank and listed.', 4600);
  await clearCaption(page);

  // 9. End card
  await card(page, '<div class="mark"><i></i></div><h1>Attest</h1><p>Every answer. Backed by evidence.</p><small>Runs on your computer · AI optional · drafts in this film are quoted from evidence, no AI</small>', 4600);
  const endStart = captions.at(-1).end;
  captions.push({ start: endStart, end: now(), text: 'Attest. Every answer. Backed by evidence.' });
} finally {
  await page.close();
  await ctx.close();
  await browser.close();
  server.kill('SIGTERM');
  setTimeout(() => rmSync(data, { recursive: true, force: true }), 500);
}

// Encode: the recorded WebM -> H.264 MP4 (yuv420p, 30 fps, faststart). Captions are already in the picture; SRT/VTT
// carry the same text for players and accessibility.
const webm = readdirSync(OUT).filter((f) => f.endsWith('.webm')).map((f) => join(OUT, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const raw = join(OUT, 'attest-film-raw.webm');
renameSync(webm, raw);
const mp4 = join(OUT, 'attest-product-film.mp4');
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
ff(['-i', raw, '-vf', `scale=${W}:${H}:flags=lanczos,fps=30,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-profile:v', 'high', '-level', '4.1', '-movflags', '+faststart', '-an', mp4]);
// Teaser: the claim-to-evidence, the flagged claim and the end card (about 20 s).
const at = (txt) => captions.find((c) => c.text.startsWith(txt));
const tA = at('Every sentence links').start - 0.4, tB = at('A claim with no current').end;
const end = captions.at(-1);
const teaser = join(OUT, 'attest-teaser.mp4');
ff(['-ss', String(tA), '-to', String(tB), '-i', mp4, '-ss', String(end.start), '-to', String(end.end), '-i', mp4,
  '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]', '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-movflags', '+faststart', teaser]);
// Poster: a frame from the claim-to-evidence moment.
ff(['-ss', String(at('Every sentence links').start + 2), '-i', mp4, '-frames:v', '1', join(OUT, 'attest-poster.png')]);

const ts = (s, sep) => { const ms = Math.max(0, Math.round(s * 1000)); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60, r = ms % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}${sep}${String(r).padStart(3, '0')}`; };
writeFileSync(join(OUT, 'attest-product-film.srt'), captions.map((c, i) => `${i + 1}\n${ts(c.start, ',')} --> ${ts(c.end, ',')}\n${c.text}\n`).join('\n'));
writeFileSync(join(OUT, 'attest-product-film.vtt'), `WEBVTT\n\n${captions.map((c) => `${ts(c.start, '.')} --> ${ts(c.end, '.')}\n${c.text}\n`).join('\n')}`);
writeFileSync(join(OUT, 'TRANSCRIPT.md'), `# Attest product film: transcript\n\nThe film has no voice-over or music. These are its on-screen captions, in order. All footage is the real Attest application (production build) using the fictional sample company; every draft is quoted from evidence without AI.\n\n${captions.map((c) => `- [${ts(c.start, '.').slice(3, 8)}] ${c.text}`).join('\n')}\n`);
rmSync(raw, { force: true });

const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,avg_frame_rate,pix_fmt', '-of', 'json', f]).toString());
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const info = Object.fromEntries(['attest-product-film.mp4', 'attest-teaser.mp4', 'attest-poster.png'].map((f) => [f, { ...probe(join(OUT, f)), sha256: sha(join(OUT, f)) }]));
writeFileSync(join(OUT, 'FILM-INFO.json'), JSON.stringify({ made: new Date().toISOString(), captions: captions.length, files: info }, null, 2));
console.log(JSON.stringify(info, null, 2));
