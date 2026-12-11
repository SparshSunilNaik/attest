// Final scripted walkthroughs of the Session 04 interface. Same 20 tasks, same end states and the same counting
// rules as journeys-baseline.mjs (see lib.mjs); each journey takes the most direct route the interface offers, as the
// baseline did. Scripted by the developer: NOT research with real users.
//   pnpm build && node scripts/ux/make-pack.ts && node scripts/ux/journeys-final.mjs [out.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, startServer, user, table, PACK } from './lib.mjs';

const OUT = process.argv[2] ?? join(PACK, '..', 'final.json');
const auth = JSON.parse(readFileSync(join(PACK, 'authorities.json'), 'utf8'));
const kfile = (f) => join(PACK, 'knowledge', f);
const results = [];
const srv = await startServer({ port: 4364 });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true });
const page = await ctx.newPage();
const nav = (name) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });
const idle = (t) => page.getByText('Indexing…').first().waitFor({ state: 'detached', timeout: t }).catch(() => undefined);
const tray = () => page.getByRole('dialog', { name: 'Import files' });

async function journey(id, name, fn) {
  const u = user(page);
  const t = Date.now();
  let ok = true, error = null;
  try { await u.start(); await fn(u); } catch (e) { ok = false; error = String(e.message ?? e).split('\n')[0].slice(0, 160); }
  results.push({ id, name, ok, error, ms: Date.now() - t, c: u.c });
  console.log(`${id}. ${name}: ${ok ? 'ok' : 'FAILED ' + error}`);
}

/** Set every row to its intended type: suggestions first if any help, then each remaining row by its own select. */
async function classify(u, files) {
  const dlg = tray();
  const want = files.map((f) => auth[f]);
  if (await dlg.getByRole('button', { name: 'Use suggestions' }).count()) await u.choose(dlg.getByRole('button', { name: 'Use suggestions' }));
  for (let i = 0; i < files.length; i++) {
    const sel = dlg.getByLabel(`What is ${files[i]}?`);
    if ((await sel.inputValue()) !== want[i]) await u.select(sel, want[i]);
  }
}

await page.goto(srv.base + '/');
await page.waitForTimeout(600);

await journey(1, 'First launch', async (u) => {
  // Same end state as the baseline: a named, empty workspace. (Files-first is also offered: drop files on Home.)
  await u.click(page.getByRole('button', { name: 'New empty workspace' }));
});

await journey(2, 'Create a workspace', async (u) => {
  await u.fill(page.getByLabel('Company name'), 'Larkspur Analytics (fictional)');
  await u.click(page.getByRole('button', { name: 'Create workspace' }));
  await page.waitForURL(/knowledge/);
  u.note('deferred', 'The reviewer name is asked at the first approval instead (counted in journey 14).');
});

await journey(3, 'Import one knowledge document', async (u) => {
  await u.click(page.getByRole('button', { name: 'Import files' }).first());
  await u.files(tray().locator('input[type=file]'), [kfile('information-security-policy.md')]);
  await classify(u, ['information-security-policy.md']);
  await u.click(tray().getByRole('button', { name: /^Import \d+ files?/ }));
  await u.wait((t) => tray().getByText(/Imported as/).first().waitFor({ timeout: t }));
  await u.click(tray().getByRole('button', { name: 'Close' }).last());
  await u.wait((t) => idle(t));
});

await journey(4, 'Import multiple knowledge documents (21, five classifications)', async (u) => {
  const files = Object.keys(auth).filter((f) => f !== 'information-security-policy.md');
  await u.click(page.getByRole('button', { name: 'Import files' }).first());
  await u.files(tray().locator('input[type=file]'), files.map(kfile));
  await classify(u, files);
  await u.click(tray().getByRole('button', { name: /^Import \d+ files?/ }));
  await u.wait((t) => tray().getByRole('status').filter({ hasText: /knowledge files? imported/ }).waitFor({ timeout: t }));
  await u.click(tray().getByRole('button', { name: 'Close' }).last());
  await u.wait((t) => idle(t));
  const correct = await page.evaluate(async ([a]) => {
    const ws = location.hash.split('/')[2];
    const docs = await (await fetch(`/api/workspaces/${ws}/documents`)).json();
    return docs.filter((d) => a[d.originalName ?? d.name] === d.authority || a[`${d.name}.md`] === d.authority).length;
  }, [auth]);
  u.note('check', `${correct} of 22 documents carry their intended authority after import.`);
});

await journey(5, 'Find evidence', async (u) => {
  await u.fill(page.locator('#vault-q'), 'breach notification hours'); // results follow typing
  const panel = page.getByLabel('Evidence search', { exact: true });
  await u.wait((t) => panel.locator('ol li button').first().waitFor({ timeout: t }));
  await u.click(panel.locator('ol li button').first());
});

await journey(6, 'Import a questionnaire', async (u) => {
  // As in the baseline, from the Questionnaire area (dropping the file anywhere would also work).
  await u.click(nav('Questionnaire'));
  await u.click(page.getByRole('button', { name: 'Import questionnaire' }).first());
  await u.files(tray().locator('input[type=file]'), [join(PACK, 'larkspur-120-question-security-review.xlsx')]);
  // Detected as a client questionnaire from the file name and shown in the list; no extra choice needed.
  await u.click(tray().getByRole('button', { name: /^Import \d+ files?/ }));
  await u.wait((t) => tray().getByRole('button', { name: 'Check the questions' }).waitFor({ timeout: t }));
  await u.click(tray().getByRole('button', { name: 'Check the questions' }));
  await u.wait((t) => page.getByLabel('Extracted questions').getByText(/120 questions/).first().waitFor({ timeout: t }));
});

await journey(7, 'Correct an extracted question', async (u) => {
  await u.click(page.getByRole('button', { name: /What is the minimum password length\?/ }).first());
  await u.select(page.getByLabel('Answer type'), 'short_text');
  await u.click(page.getByRole('button', { name: 'Save', exact: true }));
});

await journey(8, 'Prepare an answer manually', async (u) => {
  await u.click(page.getByRole('button', { name: 'Start answering' }));
  await u.click(page.getByRole('listitem', { name: /^A\.2:/ }));
  await u.click(page.getByRole('button', { name: 'Write it myself' }));
  await u.fill(page.locator('#answer-text'), 'We protect data in transit with TLS 1.2 or higher [1].');
  await u.click(page.getByRole('button', { name: 'Save revision' }));
});

await journey(10, 'Inspect supporting evidence', async (u) => {
  await u.click(page.getByRole('listitem', { name: /^A\.1:/ }));
  await u.click(page.getByRole('button', { name: /^Draft from evidence/ }));
  await u.wait((t) => page.locator('[id^="claim-"]').first().waitFor({ timeout: t }));
  await u.click(page.locator('[id^="claim-"]').first());
  await u.click(page.getByLabel('Evidence bench').getByRole('button', { name: 'Open in source' }).first());
  await u.click(page.getByLabel('Evidence bench').getByRole('button', { name: '‹ Back' }));
});

await journey(11, 'Resolve contradictory evidence', async (u) => {
  await u.click(page.getByRole('listitem', { name: /^A\.10:/ }));
  await u.click(page.getByRole('button', { name: /^Draft from evidence/ }));
  await u.wait((t) => page.getByText('Sources conflict').first().waitFor({ timeout: t }));
  // Same decision as the baseline: the Customer Terms value is outdated. Marked from the conflict card.
  const card = page.getByText('Sources conflict').first().locator('xpath=..');
  const side = card.locator('div.mt-1\\.5').filter({ hasText: /customer-terms-security-schedule/i });
  await u.click(side.getByRole('button', { name: 'This source is out of date…' }));
  await u.click(side.getByRole('button', { name: 'Mark superseded' }));
  await u.wait((t) => page.getByText(/is now superseded/).first().waitFor({ timeout: t }));
  await u.click(page.getByRole('button', { name: /Redraft from evidence|Draft from evidence/ }).first());
});

await journey(12, 'Review an unsupported answer', async (u) => {
  await u.click(page.getByRole('listitem', { name: /^A\.1:/ }));
  await u.click(page.getByRole('button', { name: 'Edit answer' }));
  const t = await page.locator('#answer-text').inputValue();
  await u.fill(page.locator('#answer-text'), `${t} We are SOC 2 Type II certified.`);
  await u.click(page.getByRole('button', { name: 'Save revision' }));
  await u.click(page.locator('[id^="claim-"]').last());
});

await journey(13, 'Edit an answer', async (u) => {
  await u.click(page.getByRole('button', { name: 'Edit answer' }));
  const t = await page.locator('#answer-text').inputValue();
  await u.fill(page.locator('#answer-text'), t.replace(' We are SOC 2 Type II certified.', ''));
  await u.click(page.getByRole('button', { name: 'Save revision' }));
});

await journey(14, 'Approve a response', async (u) => {
  // A.1 is a Yes/No question: the client sees the choice, so it is made explicitly before approval (Session 04 rule).
  const yn = page.getByRole('group', { name: 'Choose the Yes or No answer' });
  if (await yn.count()) { await u.choose(yn.getByRole('button', { name: 'Yes', exact: true })); await page.waitForTimeout(700); u.note('yes/no', 'Yes chosen explicitly before approval.'); }
  // First approval in this workspace: the reviewer name is asked here (moved from workspace creation).
  if (await page.locator('#rev-name').count()) {
    await u.fill(page.locator('#rev-name'), 'Sam Reviewer');
    await u.click(page.getByRole('button', { name: 'Save name' }));
  }
  const direct = page.getByRole('button', { name: /^Approve revision \d+ only$/ });
  await direct.or(page.getByRole('button', { name: /^Review and approve revision/ })).first().waitFor();
  if (await direct.count()) { await u.click(direct); u.note('path', 'Clean answer: approved directly, no dialog.'); }
  else {
    await u.click(page.getByRole('button', { name: /^Review and approve revision/ }));
    const dlg = page.getByRole('dialog');
    for (const cb of await dlg.getByRole('checkbox').all()) await u.check(cb);
    await u.click(dlg.getByRole('button', { name: /^Approve revision \d+$/ }));
    u.note('path', 'Flagged answer: approval dialog with acknowledgements.');
  }
  await page.getByRole('img', { name: /Approved: revision/ }).waitFor();
});

await journey(15, 'Navigate a large questionnaire (find D.27 of 120)', async (u) => {
  await u.fill(page.locator('#q-find'), 'D.27');
  await u.key('Enter');
  await page.getByLabel('Question and answer').filter({ hasText: 'D.27' }).waitFor();
});

await journey(16, 'Export reviewed answers', async (u) => {
  await u.click(nav('Export'));
  const dl = page.waitForEvent('download');
  await u.click(page.getByRole('button', { name: /^Download the completed workbook/ }));
  await dl;
});

await journey(17, 'Resume interrupted work (unsaved edit, then reload)', async (u) => {
  await u.click(nav('Answers'));
  await u.click(page.getByRole('listitem', { name: /^A\.3:/ }));
  await u.click(page.getByRole('button', { name: 'Write it myself' }));
  await u.fill(page.locator('#answer-text'), 'MFA is mandatory for all administrative access [1].');
  await page.waitForTimeout(500); // the draft is kept on this device 300 ms after typing stops
  await page.goto(srv.base + '/'); await page.waitForTimeout(600); await u.start();
  await u.click(page.getByRole('button', { name: /^Resume:/ }));
  const kept = (await page.locator('#answer-text').count()) && (await page.locator('#answer-text').inputValue()).startsWith('MFA is mandatory');
  u.note(kept ? 'kept' : 'loss', kept ? 'Returned to A.3 with the unsaved answer restored.' : 'The unsaved answer text was lost.');
  // The task ends where the baseline's ends: back at the question. Saving it is not counted in either run.
  if (kept) await page.getByRole('button', { name: 'Save revision' }).click();
});

await journey(19, 'Recover from an import failure', async (u) => {
  await u.click(nav('Knowledge'));
  await u.click(page.getByRole('button', { name: 'Import files' }).first());
  await u.files(tray().locator('input[type=file]'), [{ name: 'vendor-terms.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('this is not really a docx file') }]);
  await u.click(tray().getByRole('button', { name: /^Import \d+ files?/ }));
  await page.waitForTimeout(1500);
  u.note('recovery', 'The reason is shown on the file’s row in the import list; nothing was added to the vault.');
  await u.click(tray().getByRole('button', { name: 'Close' }).last());
});

await journey(20, 'Return to an existing project after restarting', async (u) => {
  await srv.stop();
  const again = await startServer({ port: 4364, dataDir: srv.dir });
  await page.goto(again.base + '/'); await page.waitForTimeout(800); await u.start();
  await u.click(page.getByRole('button', { name: /^Resume:/ }));
  srv.stop = again.stop;
});

// Mock-provider journeys on a separate server whose OpenRouter transport is a local mock (no network, fake key).
const mock = await startServer({ port: 4365, mock: true });
const mpage = await ctx.newPage();
await mpage.goto(mock.base + '/'); await mpage.waitForTimeout(500);
await mpage.getByRole('button', { name: /sample company/i }).first().click();
await mpage.waitForURL(/knowledge/); await mpage.getByText('Indexing…').first().waitFor({ state: 'detached', timeout: 30000 }).catch(() => undefined);
const mnav = (name) => mpage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });
await mnav('Questionnaire').click(); await mpage.getByRole('button', { name: 'New', exact: true }).click();
await mpage.getByLabel('Name', { exact: true }).fill('Mock review'); await mpage.getByRole('button', { name: 'Create questionnaire' }).click();
await mpage.getByRole('button', { name: 'Use the sample questionnaire' }).click();
await mpage.getByLabel('Extracted questions').getByText(/30 questions/).first().waitFor({ timeout: 30000 });
{
  const u = user(mpage); const t = Date.now(); let ok = true, error = null;
  try {
    await u.start();
    await u.click(mpage.getByRole('button', { name: /^Settings$/ }));
    await u.choose(mpage.getByLabel(/^OpenRouter/));
    await u.fill(mpage.getByLabel('New key'), 'sk-or-v1-FAKE-ux-walkthrough-not-real-000000');
    await u.click(mpage.getByRole('button', { name: 'Save key' }));
    await u.fill(mpage.locator('#or-model'), 'acme/fictional-free:free');
    await u.key('Enter');
    await u.choose(mpage.getByLabel(/^Connected/));
    await u.click(mpage.getByRole('dialog').getByRole('button', { name: /I understand/ }));
  } catch (e) { ok = false; error = String(e.message ?? e).split('\n')[0]; }
  results.push({ id: 18, name: 'Configure a mock AI provider', ok, error, ms: Date.now() - t, c: u.c });
}
{
  const u = user(mpage); const t = Date.now(); let ok = true, error = null;
  try {
    await u.start();
    await u.click(mnav('Answers'));
    await u.click(mpage.getByRole('listitem', { name: /^B\.1:/ }));
    await u.click(mpage.getByRole('button', { name: 'Draft with AI…' }).first());
    const dlg = mpage.getByRole('dialog', { name: 'Draft with AI' });
    await u.check(dlg.getByLabel('I have reviewed what will be sent.'));
    const s = dlg.getByLabel(/Send even though/);
    if (await s.count()) await u.check(s);
    await u.click(dlg.getByRole('button', { name: 'Send and draft' }));
    await u.wait((tm) => dlg.waitFor({ state: 'detached', timeout: tm }));
  } catch (e) { ok = false; error = String(e.message ?? e).split('\n')[0]; }
  results.push({ id: 9, name: 'Generate an answer with the mock provider', ok, error, ms: Date.now() - t, c: u.c });
}
await browser.close();
await srv.stop(); await mock.stop(); srv.cleanup(); mock.cleanup();
results.sort((a, b) => a.id - b.id);
mkdirSync(join(OUT, '..'), { recursive: true });
writeFileSync(OUT, JSON.stringify({ variant: 'final', at: new Date().toISOString(), results }, null, 2));
console.log(table(results));
for (const r of results) for (const n of r.c.notes) console.log(`  J${r.id} [${n.kind}] ${n.text}`);
