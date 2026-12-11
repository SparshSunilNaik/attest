// Instrumented scripted walkthroughs (Session 04). These are scripted usability walkthroughs by the developer, NOT
// research with real users. Every counted action is a real browser action against the real production build,
// running on an isolated temporary data folder with fictional data.
//
// Counting rules (identical for baseline and final runs):
//   click     a pointer click or tap on a control (buttons, links, rows, tabs, radios, checkboxes)
//   input     a typed text entry, a file selection, or a select-box change
//   decision  a choice between alternatives (radio, select, checkbox, choosing a classification)
//   key       a keyboard shortcut used instead of a click
//   dialog    a modal dialog or sheet that opened
//   screen    a change of main area (Workspaces, Knowledge, Intake, Studio, Delivery, Settings) or of the opened document
//   waitMs    time spent waiting for the application (imports, extraction, drafting), measured, not estimated
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import { makeScratch } from '../lib/scratch.mjs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
export const { chromium } = require('@playwright/test');
export const ROOT = resolve(new URL('../..', import.meta.url).pathname);
export const PACK = join(ROOT, '.data', 'ux-pack', 'larkspur');
export const SAMPLE = join(ROOT, 'fixtures', 'corpus', 'velloran');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startServer({ port, dataDir, mock = false, root = ROOT }) {
  // Never measure against a leftover server: the port must be free.
  try { await fetch(`http://127.0.0.1:${port}/api/health`); throw new Error(`port ${port} is already in use; stop the leftover server first`); } catch (e) { if (String(e.message).includes('already in use')) throw e; }
  const dir = dataDir ?? makeScratch('attest-ux-', 'ux-walkthrough');
  const args = mock ? ['scripts/e2e-mock-openrouter.ts'] : ['server/src/main.ts', '--static', 'dist'];
  const env = { ...process.env, ATTEST_DATA_DIR: dir, ATTEST_PORT: String(port), ATTEST_E2E_MOCK_PORT: String(port), ATTEST_OPENROUTER_API_KEY: '' };
  const proc = spawn(process.execPath, args, { cwd: root, env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break; } catch { /* starting */ } await sleep(150); }
  return { dir, base: `http://127.0.0.1:${port}`, stop: async () => { proc.kill('SIGTERM'); await sleep(400); }, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A measured user. Each journey gets a fresh counter set. */
export function user(page) {
  const c = { click: 0, input: 0, decision: 0, key: 0, dialog: 0, screen: 0, waitMs: 0, notes: [] };
  let openDialogs = 0;
  let where = '';
  const area = () => page.evaluate(() => { const h = location.hash.split('/'); return `${h[3] ?? (h[1] === 'settings' ? 'settings' : 'home')}|${(h[3] === 'knowledge' && h[4]) || ''}`; });
  const settle = async () => {
    await page.waitForTimeout(120);
    const n = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"], dialog[open]')].filter((d) => (d.tagName !== 'DIALOG' || d.open) && d.getClientRects().length).length);
    if (n > openDialogs) c.dialog += n - openDialogs;
    openDialogs = n;
    const a = await area();
    if (where && a !== where) c.screen++;
    where = a;
  };
  const u = {
    c,
    async start() { where = await area(); openDialogs = 0; },
    async click(loc) { await loc.click(); c.click++; await settle(); },
    async choose(loc) { await loc.click(); c.click++; c.decision++; await settle(); },
    async check(loc) { await loc.check(); c.click++; c.decision++; await settle(); },
    async fill(loc, text) { await loc.fill(text); c.input++; await settle(); },
    async select(loc, value) { await loc.selectOption(value); c.input++; c.decision++; await settle(); },
    async files(loc, paths) { await loc.setInputFiles(paths); c.input++; await settle(); },
    async key(k) { await page.keyboard.press(k); c.key++; await settle(); },
    async wait(fn, timeout = 60_000) { const t = Date.now(); await fn(timeout); c.waitMs += Date.now() - t; await settle(); },
    note(kind, text) { c.notes.push({ kind, text }); },
  };
  return u;
}

export function table(results) {
  const rows = results.map((r) => `| ${r.id}. ${r.name} | ${r.c.click} | ${r.c.input} | ${r.c.decision} | ${r.c.key} | ${r.c.dialog} | ${r.c.screen} | ${(r.c.waitMs / 1000).toFixed(1)} | ${(r.ms / 1000).toFixed(1)} | ${r.ok ? 'completed' : `**failed:** ${r.error}`} |`);
  return ['| Journey | Clicks | Inputs | Decisions | Keys | Dialogs | Screens | Waiting (s) | Total (s) | Result |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}
