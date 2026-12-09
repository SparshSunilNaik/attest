import { expect, test, type Page } from '@playwright/test';
import { axe, controlsReachable, headerIntact, importSampleQuestionnaire, nav, noPageScroll, openSample, openStudio } from './helpers.ts';

// Every desktop and tablet size from the brief: the document never scrolls; panes do.
const DESK = [[1920, 1080], [1440, 900], [1366, 768], [1280, 760], [1280, 720], [1024, 768], [768, 1024]] as const;

async function visitAll(page: Page, label: string, withAxe: boolean) {
  const check = async (where: string) => { await noPageScroll(page, `${label} ${where}`); await headerIntact(page, `${label} ${where}`); if (withAxe) await axe(page, `${label} ${where}`); };
  await nav(page, 'Knowledge');
  await expect(page.getByRole('heading', { name: /Knowledge vault/ })).toBeVisible();
  await check('Knowledge');
  await controlsReachable(page, `${label} Knowledge`, ['Import sources', 'Search']);
  await nav(page, 'Intake');
  await expect(page.getByLabel('Extracted questions')).toBeVisible();
  await check('Intake');
  await nav(page, 'Response Studio');
  await expect(page.getByLabel('Question and answer')).toBeVisible();
  await check('Studio');
  await controlsReachable(page, `${label} Studio`, [/^Approve revision/, 'Edit answer']);
  await nav(page, 'Delivery');
  await expect(page.getByLabel('Readiness')).toContainText('answers approved');
  await check('Delivery');
  await page.getByRole('button', { name: /^Settings$/ }).click();
  await expect(page.getByRole('heading', { name: 'AI and privacy' })).toBeVisible();
  await check('Settings');
  await nav(page, 'Workspaces');
  await expect(page.getByRole('heading', { name: /Every answer/ })).toBeVisible();
  await check('Workspaces');
  // Back into the workspace through its dossier, as a person would.
  await page.getByRole('article').first().getByRole('button', { name: 'Knowledge', exact: true }).click();
}

test('no page scrolling or clipping at every desktop and tablet size; accessible at 1440 and 1024', async ({ page }) => {
  test.setTimeout(240_000);
  // Entrance animations are decorative; measure the settled interface.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSample(page);
  await importSampleQuestionnaire(page, 'Layout');
  await openStudio(page);
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await expect(page.getByText(/quoted from evidence/)).toBeVisible();
  for (const [w, h] of DESK) {
    await page.setViewportSize({ width: w, height: h });
    await visitAll(page, `${w}×${h}`, w === 1440 || w === 1024);
  }
});

test('tablet: the question list and evidence bench open as sheets', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await openSample(page);
  await importSampleQuestionnaire(page, 'Tablet');
  await openStudio(page);
  await page.getByRole('button', { name: 'Questions', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Questions' })).toBeVisible();
  await page.getByRole('listitem', { name: /^B\.4:/ }).click();
  await expect(page.getByLabel('Question and answer')).toContainText('B.4');
  await page.getByRole('button', { name: 'Evidence', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Evidence bench' })).toContainText('Sources conflict');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Evidence bench' })).toHaveCount(0);
});

for (const [w, h] of [[390, 844], [320, 640]] as const) {
  test(`small screens (${w}px) fall back to normal scrolling with no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openSample(page);
    for (const area of ['Knowledge', 'Intake', 'Workspaces']) {
      await nav(page, area);
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, iw: window.innerWidth }));
      expect(m.sw, `${area} at ${w}px must not scroll sideways`).toBeLessThanOrEqual(m.iw + 1);
    }
    await expect(page.getByRole('button', { name: /Open AI and privacy settings/ })).toBeVisible();
  });
}

test('reduced motion: decorative animations are effectively disabled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSample(page);
  const d = await page.evaluate(() => { const el = document.createElement('div'); el.className = 'rise'; document.body.appendChild(el); const v = getComputedStyle(el).animationDuration; el.remove(); return v; });
  expect(parseFloat(d)).toBeLessThan(0.01);
});
