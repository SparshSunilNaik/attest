import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Create the fictional sample workspace through the UI and wait until its sources are indexed. */
export async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the sample company' }).first().click();
  await page.waitForURL(/#\/w\/ws_[a-z0-9]+\/knowledge/);
  await expect(page.getByRole('heading', { name: /Knowledge vault/ })).toContainText('8 sources', { timeout: 30_000 });
  await expect(page.getByText('Indexing…')).toHaveCount(0, { timeout: 30_000 });
  return page.url().match(/#\/w\/(ws_[a-z0-9]+)/)![1]!;
}

export async function importSampleQuestionnaire(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Client', { exact: true }).fill('Brackenmoor Logistics (fictional)');
  await page.getByRole('button', { name: 'Create questionnaire' }).click();
  await page.getByRole('button', { name: 'Use the sample questionnaire' }).click();
  await expect(page.getByLabel('Extracted questions')).toContainText('30 questions', { timeout: 30_000 });
}

export async function openStudio(page: Page) {
  await page.getByRole('button', { name: 'Answer in Response Studio' }).click();
  await expect(page.getByLabel('Question and answer')).toBeVisible();
}

/** Open a question in the studio by its reference via the progress ledger. */
export async function openQuestion(page: Page, ref: string) {
  await page.getByRole('listitem', { name: new RegExp(`^${ref.replace('.', '\\.')}:`) }).click();
  await expect(page.getByLabel('Question and answer')).toContainText(ref);
}

export const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true }).click();

export function collectErrors(page: Page, allow: RegExp[] = []) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !allow.some((r) => r.test(m.text()))) errors.push(m.text()); });
  return errors;
}

/** Desktop and tablet: the document never scrolls (panes do), never scrolls sideways, and nothing is silently clipped. */
export async function noPageScroll(page: Page, label: string) {
  const m = await page.evaluate(() => ({ sh: document.scrollingElement!.scrollHeight, ih: window.innerHeight, sw: document.scrollingElement!.scrollWidth, iw: window.innerWidth }));
  expect(m.sh, `${label}: page must not scroll vertically`).toBeLessThanOrEqual(m.ih + 1);
  expect(m.sw, `${label}: page must not scroll horizontally`).toBeLessThanOrEqual(m.iw + 1);
  const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => {
    const cs = getComputedStyle(el);
    if (!(cs.overflowY === 'hidden' || cs.overflowX === 'hidden') || el.clientHeight === 0) return false;
    if (/line-clamp|sr-only|truncate|rounded-full/.test(el.className.toString()) || el.tagName === 'svg' || el.closest('[aria-hidden="true"]')) return false;
    return el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2;
  }).map((el) => `${el.tagName}.${el.className.toString().slice(0, 60)}`));
  expect(clipped, `${label}: clipped containers`).toEqual([]);
}

/** Every primary control is inside the viewport (reachable without page scrolling). */
export async function controlsReachable(page: Page, label: string, names: (string | RegExp)[]) {
  for (const n of names) {
    const el = page.getByRole('button', { name: n }).first();
    await expect(el, `${label}: ${String(n)}`).toBeVisible();
    const box = await el.boundingBox();
    const vp = page.viewportSize()!;
    expect(box && box.y >= 0 && box.y + box.height <= vp.height + 1 && box.x >= 0 && box.x + box.width <= vp.width + 1, `${label}: ${String(n)} is inside the viewport`).toBe(true);
  }
}

export async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${label}: ${v.id} — ${v.help} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
