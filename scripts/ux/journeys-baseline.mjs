// Baseline scripted walkthroughs of the Session 03 interface (fd1eb9c). See lib.mjs for counting rules.
//   pnpm build && node scripts/ux/make-pack.ts && node scripts/ux/journeys-baseline.mjs [out.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, startServer, user, table, PACK, SAMPLE } from './lib.mjs';

const OUT = process.argv[2] ?? join(PACK, '..', 'baseline.json');
const auth = JSON.parse(readFileSync(join(PACK, 'authorities.json'), 'utf8'));
const LABEL = { approved_policy: 'Approved policy', approved_spec: 'Approved specification', approved_response: 'Past approved answer', unreviewed: 'Unreviewed', superseded: 'Superseded' };
const kfile = (f) => join(PACK, 'knowledge', f);
const results = [];
const srv = await startServer({ port: 4361 });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true });
const page = await ctx.newPage();
const nav = (name) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });
const idle = (t) => page.getByText('Indexing…').first().waitFor({ state: 'detached', timeout: t }).catch(() => undefined);

async function journey(id, name, fn) {
  const u = user(page);
  const t = Date.now();
  let ok = true, error = null;
  try { await u.start(); await fn(u); } catch (e) { ok = false; error = String(e.message ?? e).split('\n')[0].slice(0, 160); }
  results.push({ id, name, ok, error, ms: Date.now() - t, c: u.c });
  console.log(`${id}. ${name}: ${ok ? 'ok' : 'FAILED ' + error}`);
}

async function importBatch(u, files, authority) {
  await u.click(page.getByRole('button', { name: 'Import sources' }).first());
  const dlg = page.getByRole('dialog', { name: 'Import knowledge sources' });
  await u.files(dlg.locator('input[type=file]'), files.map(kfile));
  if (authority !== 'unreviewed') await u.choose(dlg.getByRole('radio', { name: new RegExp(`^${LABEL[authority]}`) }));
  await u.click(dlg.getByRole('button', { name: /^Import \d+ files?/ }));
  await u.wait((t) => dlg.getByText(/imported|Imported|indexing|queued/i).first().waitFor({ timeout: t }).catch(() => undefined));
  await u.click(dlg.getByRole('button', { name: 'Close' }).first());
}

await page.goto(srv.base + '/');
await page.waitForTimeout(600);

await journey(1, 'First launch', async (u) => {
  // What a first-time user sees and must do before any document can be imported.
  u.note('unclear', 'Home offers "New company workspace" and "Open the sample company"; nothing says documents can be dropped or what a workspace is for.');
  u.note('decision', 'A workspace must be created (and named) before anything can be imported.');
  await u.click(page.getByRole('button', { name: 'New company workspace' }));
});

await journey(2, 'Create a workspace', async (u) => {
  await u.fill(page.getByLabel('Company name'), 'Larkspur Analytics (fictional)');
  await u.fill(page.getByLabel('Your name as reviewer'), 'Sam Reviewer');
  await u.click(page.getByRole('button', { name: 'Create workspace' }));
  await page.waitForURL(/knowledge/);
  u.note('repeat', 'Products and tiers are asked for up front although the documents name them.');
});

await journey(3, 'Import one knowledge document', async (u) => {
  await importBatch(u, ['information-security-policy.md'], 'approved_policy');
  await u.wait((t) => idle(t));
});

await journey(4, 'Import multiple knowledge documents (21, five classifications)', async (u) => {
  const groups = {};
  for (const [f, a] of Object.entries(auth)) if (f !== 'information-security-policy.md') (groups[a] ??= []).push(f);
  for (const [a, files] of Object.entries(groups)) await importBatch(u, files, a);
  await u.wait((t) => idle(t));
  u.note('repeat', 'One authority per dialog: five dialog rounds to classify 21 files correctly.');
});

await journey(5, 'Find evidence', async (u) => {
  await u.fill(page.locator('#vault-q'), 'breach notification hours');
  await u.click(page.getByRole('button', { name: 'Search', exact: true }).first());
  const panel = page.getByLabel('Evidence search', { exact: true });
  await u.wait((t) => panel.locator('ol li button').first().waitFor({ timeout: t }));
  await u.click(panel.locator('ol li button').first());
  u.note('context', 'Opening a result replaces the shelf with the reader; the search panel stays but the list position is lost.');
});

await journey(6, 'Import a questionnaire', async (u) => {
  await u.click(nav('Intake'));
  await u.click(page.getByRole('button', { name: 'New', exact: true }));
  await u.fill(page.getByLabel('Name', { exact: true }), 'Larkspur 120-question review');
  await u.click(page.getByRole('button', { name: 'Create questionnaire' }));
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import questionnaire' }).first().click(); u.c.click++;
  await (await chooser).setFiles(join(PACK, 'larkspur-120-question-security-review.xlsx')); u.c.input++;
  await u.wait((t) => page.getByLabel('Extracted questions').getByText(/120 questions/).first().waitFor({ timeout: t }));
  u.note('repeat', 'A questionnaire must be created and named before its file can be chosen; the file name already says what it is.');
});

await journey(7, 'Correct an extracted question', async (u) => {
  await u.click(page.getByRole('button', { name: /What is the minimum password length\?/ }).first());
  await u.select(page.getByLabel('Answer type'), 'short_text');
  await u.click(page.getByRole('button', { name: 'Save', exact: true }));
});

await journey(8, 'Prepare an answer manually', async (u) => {
  await u.click(page.getByRole('button', { name: 'Answer in Response Studio' }));
  await u.click(page.getByRole('listitem', { name: /^A\.2:/ }));
  await u.click(page.getByRole('button', { name: 'Write it myself' }));
  await u.fill(page.locator('#answer-text'), 'We protect data in transit with TLS 1.2 or higher [1].');
  await u.click(page.getByRole('button', { name: 'Save revision' }));
  u.note('mistake', 'Leaving the question before pressing Save revision discards the typed answer.');
});

await journey(10, 'Inspect supporting evidence', async (u) => {
  await u.click(page.getByRole('listitem', { name: /^A\.1:/ }));
  await u.click(page.getByRole('button', { name: 'Draft from evidence (no AI)' }));
  await u.wait((t) => page.locator('[id^="claim-"]').first().waitFor({ timeout: t }));
  await u.click(page.locator('[id^="claim-"]').first());
  await u.click(page.getByLabel('Evidence bench').getByRole('button', { name: 'Open in source' }).first());
  await u.click(page.getByLabel('Evidence bench').getByRole('button', { name: '‹ Back' }));
});

await journey(11, 'Resolve contradictory evidence', async (u) => {
  await u.click(page.getByRole('listitem', { name: /^A\.10:/ }));
  await u.click(page.getByRole('button', { name: 'Draft from evidence (no AI)' }));
  await u.wait((t) => page.getByText('Sources conflict').first().waitFor({ timeout: t }));
  // Decide the Customer Terms value is outdated: mark that source superseded, then redraft.
  await u.click(nav('Knowledge'));
  await u.click(page.getByRole('button', { name: /customer-terms-security-schedule|Customer Terms, Security Schedule/i }).first());
  await u.click(page.getByRole('button', { name: 'Edit details…' }));
  await u.choose(page.getByRole('dialog').getByRole('radio', { name: /^Superseded/ }));
  await u.click(page.getByRole('dialog').getByRole('button', { name: /^Save/ }));
  await u.click(nav('Response Studio'));
  await u.click(page.getByRole('listitem', { name: /^A\.10:/ }));
  await u.click(page.getByRole('button', { name: /Redraft from evidence|Draft from evidence/ }).first());
  u.note('context', 'Resolving a conflict means leaving the question for the vault, finding the source, editing it in a dialog and finding the question again.');
});

await journey(12, 'Review an unsupported answer', async (u) => {
  await u.click(page.getByRole('listitem', { name: /^A\.1:/ }));
  await u.click(page.getByRole('button', { name: 'Edit answer' }));
  const t = await page.locator('#answer-text').inputValue();
  await u.fill(page.locator('#answer-text'), `${t} We are SOC 2 Type II certified.`);
  await u.click(page.getByRole('button', { name: 'Save revision' }));
  await u.click(page.locator('[id^="claim-"]').last());
  u.note('language', 'Reasons use internal terms such as "certification_unsupported", "lexical_only" and "scope not stated".');
});

await journey(13, 'Edit an answer', async (u) => {
  await u.click(page.getByRole('button', { name: 'Edit answer' }));
  const t = await page.locator('#answer-text').inputValue();
  await u.fill(page.locator('#answer-text'), t.replace(' We are SOC 2 Type II certified.', ''));
  await u.click(page.getByRole('button', { name: 'Save revision' }));
});

await journey(14, 'Approve a response', async (u) => {
  await u.click(page.getByRole('button', { name: /^Approve revision/ }));
  const dlg = page.getByRole('dialog');
  for (const cb of await dlg.getByRole('checkbox').all()) await u.check(cb);
  await u.click(dlg.getByRole('button', { name: /^Approve revision \d+$/ }));
  u.note('dialog', 'Approval always opens a dialog, even with no blockers; there is no "approve and go to next".');
});

await journey(15, 'Navigate a large questionnaire (find D.27 of 120)', async (u) => {
  // Through the visible question list (the progress ticks are 8-pixel targets a person cannot read).
  const list = page.getByRole('list', { name: 'Question list' });
  for (let i = 0; i < 20; i++) {
    if (await list.getByRole('button', { name: /^D\.27/ }).count()) break;
    await u.click(page.getByRole('navigation', { name: 'Question list pages' }).getByRole('button', { name: /next page/ }));
  }
  await u.click(list.getByRole('button', { name: /^D\.27/ }));
  u.note('effort', 'No question search or section jump: the list is paged ten at a time.');
});

await journey(16, 'Export reviewed answers', async (u) => {
  await u.click(nav('Delivery'));
  await u.click(page.getByRole('tab', { name: 'Export' }));
  const dl = page.waitForEvent('download');
  await u.click(page.getByRole('button', { name: /Completed copy of the client’s workbook/ }));
  await dl;
});

await journey(17, 'Resume interrupted work (unsaved edit, then reload)', async (u) => {
  await u.click(nav('Response Studio'));
  await u.click(page.getByRole('listitem', { name: /^A\.3:/ }));
  await u.click(page.getByRole('button', { name: 'Write it myself' }));
  await u.fill(page.locator('#answer-text'), 'MFA is mandatory for all administrative access [1].');
  await page.goto(srv.base + '/'); await page.waitForTimeout(600); await u.start();
  // Get back to the question.
  await u.click(page.getByRole('article').first().getByRole('button').first());
  if (!(await page.getByLabel('Question and answer').count())) await u.click(nav('Response Studio'));
  if (!(await page.getByLabel('Question and answer').filter({ hasText: 'A.3' }).count())) await u.click(page.getByRole('listitem', { name: /^A\.3:/ }));
  const lost = !(await page.locator('#answer-text').count());
  if (lost) u.note('loss', 'The unsaved answer text was lost.');
});

await journey(19, 'Recover from an import failure', async (u) => {
  await u.click(nav('Knowledge'));
  await u.click(page.getByRole('button', { name: 'Import sources' }).first());
  const dlg = page.getByRole('dialog', { name: 'Import knowledge sources' });
  await u.files(dlg.locator('input[type=file]'), [{ name: 'vendor-terms.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('this is not really a docx file') }]);
  await u.click(dlg.getByRole('button', { name: /^Import \d+ files?/ }));
  await page.waitForTimeout(1500);
  await u.click(dlg.getByRole('button', { name: 'Close' }).first());
  u.note('recovery', 'The failure appears on a document card; recovery (replace or delete) is inside the document view.');
});

await journey(20, 'Return to an existing project after restarting', async (u) => {
  await srv.stop();
  const again = await startServer({ port: 4361, dataDir: srv.dir });
  await page.goto(again.base + '/'); await page.waitForTimeout(800); await u.start();
  await u.click(page.getByRole('article').first().getByRole('button').first());
  if (!(await page.getByLabel('Question and answer').count())) await u.click(nav('Response Studio'));
  u.note('continuity', 'After a restart the app opens on Workspaces; the last question is not restored.');
  srv.stop = again.stop;
});

// Mock-provider journeys on a separate server whose OpenRouter transport is a local mock (no network, fake key).
const mock = await startServer({ port: 4362, mock: true });
const mpage = await ctx.newPage();
await mpage.goto(mock.base + '/'); await mpage.waitForTimeout(500);
await mpage.getByRole('button', { name: 'Open the sample company' }).first().click();
await mpage.waitForURL(/knowledge/); await mpage.getByText('Indexing…').first().waitFor({ state: 'detached', timeout: 30000 }).catch(() => undefined);
const mnav = (name) => mpage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });
await mnav('Intake').click(); await mpage.getByRole('button', { name: 'New', exact: true }).click();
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
    u.note('density', 'Basic setup shows spending limits, timeouts, context budget and privacy toggles at once.');
  } catch (e) { ok = false; error = String(e.message ?? e).split('\n')[0]; }
  results.push({ id: 18, name: 'Configure a mock AI provider', ok, error, ms: Date.now() - t, c: u.c });
}
{
  const u = user(mpage); const t = Date.now(); let ok = true, error = null;
  try {
    await u.start();
    await u.click(mnav('Response Studio'));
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
writeFileSync(OUT, JSON.stringify({ variant: 'baseline', at: new Date().toISOString(), results }, null, 2));
console.log(table(results));
