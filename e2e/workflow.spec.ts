import { expect, test } from '@playwright/test';
import { importSampleQuestionnaire, openQuestion, openSample } from './helpers.ts';

test('owner acceptance: knowledge → intake → evidence → draft → unsupported warning → edit → approve → export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // 1–2. Open the sample company and inspect its knowledge.
  await openSample(page);
  await expect(page.getByRole('heading', { name: /Knowledge sources/ })).toContainText('8');
  await page.getByRole('button', { name: /Data Retention Policy v2\.0/ }).click();
  await expect(page.getByLabel('Source detail', { exact: true })).toContainText('Superseded');
  await page.locator('#ev-q').fill('customer data deleted after termination');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const firstHit = page.locator('aside[aria-label="Evidence search panel"] ol li button').first();
  await expect(firstHit).toBeVisible();
  await expect(page.getByLabel('Evidence search panel')).not.toContainText('Data Retention Policy v2.0'); // superseded excluded

  // 3–4. Import the questionnaire and view extracted questions.
  await importSampleQuestionnaire(page, 'Brackenmoor review');
  await expect(page.getByText('Hidden sheet "Scoring" was skipped')).toBeVisible();
  await page.getByRole('button', { name: 'Open Response Studio' }).click();

  // 5–7. Choose a question, see evidence, draft without AI.
  await openQuestion(page, 'B.3');
  await expect(page.getByLabel('Evidence', { exact: true })).toContainText('What the knowledge vault says');
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await expect(page.getByText(/quoted from evidence \(no AI\)/)).toBeVisible();

  // 8. Inspect a cited passage: clicking the citation opens the source at that location.
  await page.getByRole('button', { name: 'Open source 1' }).click();
  await expect(page.getByRole('button', { name: 'Back to evidence' })).toBeVisible();
  await expect(page.locator('[data-ord].bg-hl\\/60').first()).toBeVisible();
  await page.getByRole('button', { name: 'Back to evidence' }).click();

  // 9–10. Edit: add an unsupported commitment and see the warning, then fix it.
  await page.getByRole('button', { name: 'Edit answer' }).click();
  const original = await page.locator('#answer-text').inputValue();
  await page.locator('#answer-text').fill(`${original} We are ISO 27001 certified.`);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByLabel('Checks', { exact: true })).toContainText('Blocks approval');
  await expect(page.getByLabel('Checks', { exact: true })).toContainText('ISO 27001');
  await page.getByRole('button', { name: 'Edit answer' }).click();
  await page.locator('#answer-text').fill(original);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await expect(page.getByText(/^Your answer · revision 3/)).toBeVisible();

  // 11. Approve the exact revision.
  await page.getByRole('button', { name: 'Approve revision 3' }).click();
  const dialog = page.getByRole('dialog');
  for (const cb of await dialog.getByRole('checkbox').all()) await cb.check();
  await dialog.getByRole('button', { name: 'Approve revision 3' }).click();
  await expect(page.getByRole('img', { name: /Approved: revision 3/ })).toBeVisible();

  // Editing again revokes approval for the new revision.
  await page.getByRole('button', { name: 'Edit answer' }).click();
  await page.locator('#answer-text').fill(`${original} `);
  await page.locator('#answer-text').press('End');
  await page.locator('#answer-text').type('Deletion is confirmed in writing.');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('NOT', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('img', { name: /Approved: revision/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Approve revision 4' }).click();
  for (const cb of await page.getByRole('dialog').getByRole('checkbox').all()) await cb.check();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve revision 4' }).click();
  await expect(page.getByRole('img', { name: /Approved: revision 4/ })).toBeVisible();

  // 12. Export reviewed responses: exclusions are visible before download.
  await page.getByRole('button', { name: 'Delivery' }).click();
  await expect(page.getByText('1 of 30 answers approved')).toBeVisible();
  await expect(page.getByRole('tab', { name: /Left blank \(29\)/ })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Completed copy of the client’s workbook/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/completed\.xlsx$/);
  await expect(page.getByText('Fidelity check passed')).toBeVisible();
  const csv = page.waitForEvent('download');
  await page.getByRole('radio', { name: /Draft/ }).check();
  await page.getByRole('button', { name: /Answers \(CSV\)/ }).click();
  expect((await csv).suggestedFilename()).toMatch(/^DRAFT-/);

  expect(errors).toEqual([]);
});

test('AI unavailable: drafting with a model is explained, everything else works', async ({ page }) => {
  await openSample(page);
  await expect(page.getByRole('button', { name: /AI off — Ollama not running/ })).toBeVisible();
  await importSampleQuestionnaire(page, 'No-AI review');
  await page.getByRole('button', { name: 'Open Response Studio' }).click();
  const modelBtn = page.getByRole('button', { name: 'Draft with local model' });
  await expect(modelBtn).toBeDisabled();
  await expect(page.getByText(/Local AI drafting is unavailable: Ollama is not running/)).toBeVisible();
  await page.getByRole('button', { name: 'Write manually' }).click();
  await page.locator('#answer-text').fill('Velloran Software Ltd.');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText(/written by a person/)).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText(/Attest never downloads models/)).toBeVisible();
});

test('conflicting sources are surfaced side by side', async ({ page }) => {
  await openSample(page);
  await importSampleQuestionnaire(page, 'Conflict review');
  await page.getByRole('button', { name: 'Open Response Studio' }).click();
  await openQuestion(page, 'B.4');
  const ev = page.getByLabel('Evidence', { exact: true });
  await expect(ev.getByText('Sources conflict')).toBeVisible();
  await expect(ev).toContainText('48 hours');
  await expect(ev).toContainText('72 hours');
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await expect(page.getByLabel('Case file', { exact: true })).toContainText('our sources disagree');
});
