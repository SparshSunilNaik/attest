// Experienced-reviewer session (Session 04): 20 consecutive questions of the 120-question pack, 22 documents.
// Setup is done through the API and is not counted (identical for both builds): workspace with a reviewer name,
// documents with their intended authorities, the questionnaire, and an evidence-only draft for questions 1–20.
// Measured: reviewing those 20 in order. A question is approved in BOTH builds only if it is in the set the final
// build approves directly (every statement backed by current evidence, nothing to confirm); every other question is
// skipped with the same key (J) in both. Counting rules: lib.mjs.
//   node scripts/ux/session-review.mjs final  [root]   → writes .data/ux-pack/session-final.json
//   node scripts/ux/session-review.mjs baseline <root-of-baseline-build>  (reads the final run's approved list)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, startServer, user, PACK, ROOT } from './lib.mjs';

const variant = process.argv[2] ?? 'final';
const root = process.argv[3] ?? ROOT;
const N = 20;
const auth = JSON.parse(readFileSync(join(PACK, 'authorities.json'), 'utf8'));
const srv = await startServer({ port: 4366, root });
const H = { 'x-attest-request': '1' };
const call = async (method, path, body) => {
  const r = await fetch(`${srv.base}/api${path}`, { method, headers: body instanceof FormData ? H : { ...H, 'content-type': 'application/json' }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
const upload = (path, file, fields = {}) => { const f = new FormData(); f.set('file', new Blob([readFileSync(file)]), file.split('/').pop()); for (const [k, v] of Object.entries(fields)) f.set(k, v); return call('POST', path, f); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ws = await call('POST', '/workspaces', { name: 'Larkspur Analytics (fictional)', reviewerName: 'Sam Reviewer' });
for (const f of readdirSync(join(PACK, 'knowledge'))) await upload(`/workspaces/${ws.id}/documents`, join(PACK, 'knowledge', f), { authority: auth[f] });
const proj = await call('POST', `/workspaces/${ws.id}/projects`, { name: 'Larkspur 120-question review' });
await upload(`/workspaces/${ws.id}/projects/${proj.id}/questionnaire`, join(PACK, 'larkspur-120-question-security-review.xlsx'));
let qs = [];
for (let i = 0; i < 120 && qs.length < 120; i++) { await sleep(500); qs = await call('GET', `/workspaces/${ws.id}/projects/${proj.id}/questions`).catch(() => []); }
for (let i = 0; i < 40; i++) { const docs = await call('GET', `/workspaces/${ws.id}/documents`); if (docs.every((d) => !['pending', 'parsing', 'indexing'].includes(d.revision?.parseStatus ?? d.parseStatus))) break; await sleep(500); }
await sleep(1500);
const first = qs.slice(0, N);
for (const q of first) await call('POST', `/workspaces/${ws.id}/questions/${q.id}/draft`, { mode: 'extractive' }).catch(() => undefined);

const planFile = join(PACK, '..', 'session-final.json');
const planned = variant === 'baseline' ? JSON.parse(readFileSync(planFile, 'utf8')) : null;
const plan = planned?.approved ?? null;
const planYesNo = planned?.yesNo ?? [];
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })).newPage();
await page.goto(`${srv.base}/#/w/${ws.id}/studio/${proj.id}/${first[0].id}`);
const qa = page.getByLabel('Question and answer');
await qa.waitFor();
await page.waitForTimeout(800);
const u = user(page); await u.start();
const t0 = Date.now();
const approved = [];
const yesNo = []; // Yes/No questions approved as "Yes": the choice is recorded explicitly in both builds
for (let i = 0; i < N; i++) {
  const ref = first[i].ref;
  await page.waitForURL(new RegExp(`${first[i].id}$`));
  await page.waitForTimeout(400);
  const nextRef = first[i + 1]?.ref;
  if (variant === 'final') {
    const yn = page.getByRole('group', { name: 'Choose the Yes or No answer' });
    let chose = false;
    if (await yn.count()) { await u.choose(yn.getByRole('button', { name: 'Yes', exact: true })); chose = true; await page.waitForTimeout(700); }
    const direct = page.getByRole('button', { name: /^Approve revision \d+ and next$/ });
    if (await direct.count()) { await u.click(direct); approved.push(ref); if (chose) yesNo.push(ref); if (nextRef) await page.waitForURL((url) => !url.toString().endsWith(first[i].id), { timeout: 10000 }); }
    else if (nextRef) await u.key('j');
  } else if (plan.includes(ref)) {
    if (planYesNo.includes(ref)) {
      // Baseline route to the same end state: edit, choose Yes, save a new revision.
      await u.click(page.getByRole('button', { name: 'Edit answer' }));
      await u.choose(page.getByRole('group', { name: 'Yes or no' }).getByText('Yes', { exact: true }));
      await u.click(page.getByRole('button', { name: 'Save revision' }));
      await page.waitForTimeout(700);
      yesNo.push(ref);
    }
    await u.click(page.getByRole('button', { name: /^Approve revision \d+/ }).first());
    const dlg = page.getByRole('dialog');
    for (const cb of await dlg.getByRole('checkbox').all()) await u.check(cb);
    await u.click(dlg.getByRole('button', { name: /^Approve revision \d+$/ }));
    await page.getByRole('img', { name: /Approved: revision/ }).waitFor();
    approved.push(ref);
    if (nextRef) await u.key('j');
  } else if (nextRef) await u.key('j');
}
const ms = Date.now() - t0;
const c = u.c;
const out = { variant, questions: N, approved, yesNo, interactions: c.click + c.input + c.key, ...c, ms };
writeFileSync(join(PACK, '..', `session-${variant}.json`), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ variant, approved: approved.length, interactions: out.interactions, clicks: c.click, keys: c.key, decisions: c.decision, dialogs: c.dialog, seconds: (ms / 1000).toFixed(1) }));
await browser.close(); await srv.stop(); srv.cleanup();
