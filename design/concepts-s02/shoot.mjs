import { chromium } from '@playwright/test';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
for (const f of ['a-evidence-studio', 'b-intelligence-desk', 'c-verification-chamber']) {
  await p.goto('file://' + new URL(`./${f}.html`, import.meta.url).pathname);
  await p.waitForTimeout(300);
  await p.screenshot({ path: new URL(`./${f}.png`, import.meta.url).pathname });
}
await b.close();
