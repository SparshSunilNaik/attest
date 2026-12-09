import { expect, type Page } from '@playwright/test';

/** Create the fictional sample workspace through the UI and wait until its sources are indexed. */
export async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the sample company' }).click();
  await page.waitForURL(/#\/w\/ws_[a-z0-9]+\/knowledge/);
  await expect(page.getByRole('heading', { name: /Knowledge sources/ })).toContainText('(8)', { timeout: 30_000 });
  await expect(page.getByText(/\d+ passages/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Indexing…')).toHaveCount(0, { timeout: 30_000 });
  return page.url().match(/#\/w\/(ws_[a-z0-9]+)/)![1]!;
}

export async function importSampleQuestionnaire(page: Page, name: string) {
  await page.getByRole('button', { name: 'Intake' }).click();
  await page.getByLabel('Project name').fill(name);
  await page.getByLabel('Client').fill('Brackenmoor Logistics (fictional)');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'Use the sample questionnaire' }).click();
  await expect(page.getByText(/30 questions in review/)).toBeVisible({ timeout: 30_000 });
}

/** Open a question in the studio by its reference via the progress ledger. */
export async function openQuestion(page: Page, ref: string) {
  await page.getByRole('listitem', { name: new RegExp(`^${ref.replace('.', '\\.')}:`) }).click();
  await expect(page.getByLabel('Case file', { exact: true })).toContainText(ref);
}
