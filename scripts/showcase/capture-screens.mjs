// Screenshots of the REAL application (production build) with the fictional sample company, for the docs and the
// showcase. Isolated temporary data folder, Private mode, drafts quoted from evidence (no AI).
//   pnpm build && node scripts/showcase/capture-screens.mjs   → docs/screenshots/session-04/
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, startServer, ROOT } from '../ux/lib.mjs';

const OUT = join(ROOT, 'docs', 'screenshots', 'session-04');
mkdirSync(OUT, { recursive: true });
const srv = await startServer({ port: 4367 });
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 1 })).newPage();
const shot = async (name) => { await page.waitForTimeout(600); await page.screenshot({ path: join(OUT, `${name}.png`) }); console.log(name); };
const nav = (n) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: n, exact: true });
try {
  await page.goto(`${srv.base}/`);
  await shot('01-first-launch-1440');
  await page.getByRole('button', { name: /sample company/i }).first().click();
  await page.waitForURL(/knowledge/);
  await page.getByText('Indexing…').first().waitFor({ state: 'detached', timeout: 30000 }).catch(() => undefined);
  await shot('02-vault-sample-1440');
  await page.locator('#vault-q').fill('breach notification hours');
  await page.waitForTimeout(900);
  await shot('03-vault-live-search-disagreement-1440');
  await page.getByRole('button', { name: 'Close' }).first().click();
  await nav('Questionnaire').click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Brackenmoor security review');
  await page.getByLabel('Client', { exact: true }).fill('Brackenmoor Logistics (fictional)');
  await page.getByRole('button', { name: 'Create questionnaire' }).click();
  await page.getByRole('button', { name: 'Use the sample questionnaire' }).click();
  await page.getByLabel('Extracted questions').getByText('30 questions').first().waitFor({ timeout: 30000 });
  await shot('04-questionnaire-1440');
  await page.getByRole('button', { name: 'Start answering' }).click();
  await page.getByRole('listitem', { name: /^B\.3:/ }).click();
  await page.getByRole('button', { name: /^Draft from evidence/ }).click();
  await page.locator('[id^="claim-"]').first().click();
  await shot('05-answers-claim-thread-1440');
  await page.getByRole('listitem', { name: /^B\.4:/ }).click();
  await page.getByRole('button', { name: /^Draft from evidence/ }).first().click();
  await page.waitForTimeout(900);
  await page.getByRole('tab', { name: 'Evidence' }).click().catch(() => undefined);
  await shot('06-answers-conflict-in-place-1440');
  await page.locator('#q-filter').selectOption('ready').catch(() => undefined);
  await shot('07-answers-review-queue-1440');
  await page.locator('#q-filter').selectOption('all').catch(() => undefined);
  await page.getByRole('listitem', { name: /^B\.3:/ }).click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await shot('08-answers-1024');
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav('Export').click();
  await shot('09-export-1440');
  await nav('Knowledge').click();
  await page.getByRole('button', { name: 'Import files' }).first().click();
  await page.getByRole('dialog', { name: 'Import files' }).locator('input[type=file]').setInputFiles([
    { name: 'data-retention-policy-v3.md', mimeType: 'text/markdown', buffer: Buffer.from('# Retention v3') },
    { name: 'data-retention-policy-v4.md', mimeType: 'text/markdown', buffer: Buffer.from('# Retention v4') },
    { name: 'product-faq-draft.md', mimeType: 'text/markdown', buffer: Buffer.from('# FAQ') },
    { name: 'vendor-security-questionnaire-2026.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK') },
  ]);
  await page.getByRole('button', { name: 'Use suggestions' }).click();
  await shot('10-import-tray-1440');
} finally {
  await browser.close(); await srv.stop(); srv.cleanup();
}
