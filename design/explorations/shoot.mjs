import { chromium } from '@playwright/test';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
for (const f of ['a-evidence-chamber', 'b-editorial-desk', 'c-intelligence-console']) {
  await p.goto('file://' + new URL(`./${f}.html`, import.meta.url).pathname);
  await p.waitForTimeout(300);
  await p.screenshot({ path: new URL(`./${f}.png`, import.meta.url).pathname });
}
await b.close();
