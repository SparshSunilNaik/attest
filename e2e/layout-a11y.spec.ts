import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { importSampleQuestionnaire, openSample } from './helpers.ts';

async function noPageScroll(page: Page, label: string) {
  const m = await page.evaluate(() => ({ sh: document.scrollingElement!.scrollHeight, ih: window.innerHeight, sw: document.scrollingElement!.scrollWidth, iw: window.innerWidth }));
  expect(m.sh, `${label}: page must not scroll vertically`).toBeLessThanOrEqual(m.ih + 1);
  expect(m.sw, `${label}: page must not scroll horizontally`).toBeLessThanOrEqual(m.iw + 1);
  // Content must not be clipped: any element that hides overflow must not hold more than it shows.
  const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => {
    const cs = getComputedStyle(el);
    return (cs.overflowY === 'hidden' || cs.overflowX === 'hidden') && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0 && !/line-clamp|sr-only/.test(el.className.toString()) && el.tagName !== 'svg';
  }).map((el) => `${el.tagName}.${el.className.toString().slice(0, 60)}`));
  expect(clipped, `${label}: clipped containers`).toEqual([]);
}

async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${label}: ${v.id} — ${v.help} (${v.nodes.length})`)).toEqual([]);
}

for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 760 }]) {
  test(`full-height workspaces without page scrolling at ${vp.width}×${vp.height}, and accessible`, async ({ page }) => {
    await page.setViewportSize(vp);
    await openSample(page);
    await noPageScroll(page, 'Knowledge'); await axe(page, 'Knowledge');
    await importSampleQuestionnaire(page, `Layout ${vp.width}`);
    await noPageScroll(page, 'Intake'); await axe(page, 'Intake');
    await page.getByRole('button', { name: 'Open Response Studio' }).click();
    await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
    await expect(page.getByText(/quoted from evidence/)).toBeVisible();
    await noPageScroll(page, 'Studio'); await axe(page, 'Studio');
    await page.getByRole('button', { name: 'Delivery' }).click();
    await expect(page.getByText(/answers approved/)).toBeVisible();
    await noPageScroll(page, 'Delivery'); await axe(page, 'Delivery');
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByText('Local model').first()).toBeVisible();
    await noPageScroll(page, 'Settings'); await axe(page, 'Settings');
  });
}

test('small screens fall back to normal scrolling with everything reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openSample(page);
  const m = await page.evaluate(() => ({ sh: document.scrollingElement!.scrollHeight, ih: window.innerHeight, w: window.innerWidth }));
  expect(m.sh, JSON.stringify(m)).toBeGreaterThan(m.ih);
  const sw = await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth + 1);
  expect(sw).toBe(true);
});

test('keyboard: J/K move between questions, E edits, Escape cancels', async ({ page }) => {
  await openSample(page);
  await importSampleQuestionnaire(page, 'Keyboard');
  await page.getByRole('button', { name: 'Open Response Studio' }).click();
  await expect(page.getByLabel('Case file')).toContainText('A.1');
  await page.keyboard.press('j');
  await expect(page.getByLabel('Case file')).toContainText('A.2');
  await page.keyboard.press('k');
  await expect(page.getByLabel('Case file')).toContainText('A.1');
  await page.keyboard.press('e');
  await expect(page.locator('#answer-text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#answer-text')).toHaveCount(0);
});
