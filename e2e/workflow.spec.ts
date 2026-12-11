import { expect, test } from '@playwright/test';
import { collectErrors, importSampleQuestionnaire, nav, openQuestion, openSample, openStudio } from './helpers.ts';

test('owner acceptance: knowledge → intake → evidence → draft → claim thread → unsupported warning → approve → export', async ({ page }) => {
  const errors = collectErrors(page);

  // 1–2. Open the sample company, inspect a superseded source, search evidence.
  await openSample(page);
  await page.getByRole('button', { name: /Data Retention Policy v2\.0/ }).click();
  await expect(page.getByLabel('Source details')).toContainText('Superseded');
  await expect(page.getByRole('tab', { name: 'Extracted text' })).toHaveAttribute('aria-selected', 'true');
  await page.locator('#vault-q').fill('customer data deleted after termination');
  await page.locator('#vault-q').press('Enter');
  const panel = page.getByLabel('Evidence search', { exact: true });
  await expect(panel.locator('ol li button').first()).toBeVisible();
  await expect(panel.getByLabel('Search results')).not.toContainText('Data Retention Policy v2.0'); // superseded excluded by default
  await panel.locator('ol li button').first().click();
  await expect(page.locator('[data-focus="1"]').first()).toBeVisible();

  // 3–4. Import the questionnaire and view extracted questions.
  await importSampleQuestionnaire(page, 'Brackenmoor review');
  await page.getByText(/import notes/).click();
  await expect(page.getByText('Hidden sheet "Scoring" was skipped')).toBeVisible();
  await openStudio(page);

  // 5–7. Choose a question, see evidence, draft without AI.
  await openQuestion(page, 'B.3');
  await expect(page.getByLabel('Evidence bench')).toContainText('What the knowledge vault says');
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await expect(page.getByText(/quoted from evidence \(no AI\)/)).toBeVisible();

  // 8. Select a statement: the inspector shows its proof, and the thread connects it to the cited passage.
  const claim = page.locator('[id^="claim-"]').first();
  await claim.click();
  await expect(claim).toHaveAttribute('aria-pressed', 'true');
  const bench = page.getByLabel('Evidence bench');
  await expect(bench.getByLabel('Verdict ladder')).toBeVisible();
  await expect(page.locator('svg[aria-hidden="true"] path.thread-draw')).toHaveCount(1);
  await bench.getByRole('button', { name: 'This proves it' }).first().click();
  await expect(bench).toContainText(/Confirmed by/);
  await bench.getByRole('button', { name: 'Open in source' }).first().click();
  await expect(bench.locator('[data-focus="1"]').first()).toBeVisible();
  await bench.getByRole('button', { name: '‹ Back' }).click();

  // 9–10. Edit: add an unsupported commitment and see the warning and the 'no source' stub, then fix it.
  await page.getByRole('button', { name: 'Edit answer' }).click();
  const original = await page.locator('#answer-text').inputValue();
  await page.locator('#answer-text').fill(`${original} We are ISO 27001 certified.`);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByLabel('Checks', { exact: true })).toContainText('Must be confirmed to approve');
  await page.locator('[id^="claim-"]').last().click();
  await expect(bench).toContainText('Not supported by the evidence');
  await expect(page.getByTestId('no-source')).toBeVisible();
  await expect(page.locator('svg[aria-hidden="true"] path.thread-draw')).toHaveCount(0); // no thread without a source
  await page.getByRole('button', { name: 'Edit answer' }).click();
  await page.locator('#answer-text').fill(original);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await expect(page.getByText(/^Revision 3 ·/)).toBeVisible();

  // 11. Every statement is backed by current evidence: approve the exact revision directly (no dialog).
  await expect(page.getByRole('button', { name: /^Review and approve/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve revision 3 and next' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve revision 3 only' }).click();
  await expect(page.getByRole('img', { name: /Approved: revision 3/ })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Editing again means the new revision is not approved.
  await page.getByRole('button', { name: 'Edit answer' }).click();
  await page.locator('#answer-text').fill(`${original} Deletion is confirmed in writing.`);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('img', { name: /Approved: revision/ })).toHaveCount(0);
  // An unsupported sentence: approval goes through the dialog, which states what approval does not establish
  // and requires each unsupported statement to be acknowledged.
  await expect(page.getByRole('button', { name: /^Approve revision 4 and next/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Review and approve revision 4/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('It does not establish');
  await expect(dialog.getByRole('button', { name: 'Approve revision 4', exact: true })).toBeDisabled();
  for (const cb of await dialog.getByRole('checkbox').all()) await cb.check();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve revision 4', exact: true }).click();
  await expect(page.getByRole('img', { name: /Approved: revision 4/ })).toBeVisible();

  // 12. Export: the client submission is the default; its preview shows no internal reasons or approvers.
  await nav(page, 'Export');
  await expect(page.getByLabel('Readiness')).toContainText('1 of 30 answers approved');
  await expect(page.getByRole('radio', { name: 'Client submission' })).toBeChecked();
  await expect(page.getByRole('tab', { name: /Check \(29\)/ })).toBeVisible();
  const preview = page.getByLabel('Package preview');
  await expect(preview).toContainText('No response provided.');
  await expect(preview).not.toContainText(/Left blank|Approved by|Not approved/);
  await page.getByRole('tab', { name: 'All formats' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Completed copy of the client’s workbook/ }).click();
  expect((await download).suggestedFilename()).toMatch(/completed\.xlsx$/);
  await expect(page.getByText(/Fidelity check passed/)).toBeVisible();
  // Evidence package: nothing is included until a citation is selected explicitly.
  await page.getByRole('radio', { name: 'Evidence package' }).check();
  await expect(page.getByRole('button', { name: 'Download the evidence package (DOCX)' })).toBeDisabled();
  await page.getByRole('tab', { name: /Select evidence/ }).click();
  await page.getByRole('list', { name: 'Citations to include' }).getByRole('checkbox').first().check();
  await expect(preview).toContainText('1 supporting citation');
  const ev = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the evidence package (DOCX)' }).click();
  expect((await ev).suggestedFilename()).toMatch(/evidence-package\.docx$/);
  // Internal review package: clearly labelled, drafts marked.
  await page.getByRole('radio', { name: 'Internal review' }).check();
  await expect(preview).toContainText('INTERNAL REVIEW PACKAGE: not for the client.');
  await page.getByRole('tab', { name: 'All formats' }).click();
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: /Answers \(CSV\)/ }).click();
  expect((await csv).suggestedFilename()).toMatch(/^INTERNAL-/);

  expect(errors).toEqual([]);
});

test('no AI configured: drafting with AI is explained and nothing is sent; everything else works', async ({ page }) => {
  await openSample(page);
  await expect(page.getByRole('button', { name: /Private mode\. Open AI and privacy settings/ })).toBeVisible();
  await importSampleQuestionnaire(page, 'No-AI review');
  await openStudio(page);
  await page.getByRole('button', { name: 'Draft with AI…' }).click();
  await expect(page.getByRole('dialog')).toContainText('No AI provider is selected, so nothing is sent anywhere');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Write it myself' }).click();
  await page.locator('#answer-text').fill('Velloran Software Ltd.');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText(/written by a person/)).toBeVisible();
  await page.getByRole('button', { name: /^Settings$/ }).click();
  await page.getByRole('button', { name: /Local model/ }).click();
  await expect(page.getByText(/Attest never downloads or installs models/)).toBeVisible();
});

test('conflicting sources are surfaced side by side, and a scope difference is not a conflict', async ({ page }) => {
  await openSample(page);
  await importSampleQuestionnaire(page, 'Conflict review');
  await openStudio(page);
  await openQuestion(page, 'B.4');
  const ev = page.getByLabel('Evidence bench');
  await expect(ev.getByText('Sources conflict')).toBeVisible();
  await expect(ev).toContainText('48 hours');
  await expect(ev).toContainText('72 hours');
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await expect(page.getByLabel('Question and answer')).toContainText('our sources disagree');
});

test('keyboard: J/K move between questions, [ ] move between statements, E edits, Escape cancels', async ({ page }) => {
  await openSample(page);
  await importSampleQuestionnaire(page, 'Keyboard');
  await openStudio(page);
  await expect(page.getByLabel('Question and answer')).toContainText('A.1');
  await page.keyboard.press('j');
  await expect(page.getByLabel('Question and answer')).toContainText('A.2');
  await page.keyboard.press('k');
  await expect(page.getByLabel('Question and answer')).toContainText('A.1');
  await openQuestion(page, 'D.1');
  await page.getByRole('button', { name: 'Draft from evidence (no AI)' }).click();
  await expect(page.locator('[id^="claim-"]').first()).toBeVisible();
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press(']');
  await expect(page.locator('[id^="claim-"][aria-pressed="true"]')).toHaveCount(1);
  await page.keyboard.press('e');
  await expect(page.locator('#answer-text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#answer-text')).toHaveCount(0);
});

test('an answer being typed survives leaving the question and reloading, and Resume returns to it', async ({ page }) => {
  await openSample(page);
  await importSampleQuestionnaire(page, 'Draft keeping');
  await openStudio(page);
  await openQuestion(page, 'A.3');
  await page.getByRole('button', { name: /^(Write it myself|Edit answer)$/ }).first().click();
  await page.locator('#answer-text').fill('Typed but not saved yet.');
  await page.waitForTimeout(500);
  await page.goto('/');
  await page.getByRole('button', { name: /^Resume:/ }).click();
  await expect(page.locator('#answer-text')).toHaveValue('Typed but not saved yet.');
  await expect(page.getByRole('status').filter({ hasText: /Restored your unsaved answer/ })).toBeVisible();
  // Nothing was saved or approved by restoring it.
  await expect(page.getByText(/^Revision \d+ ·/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.reload();
  await expect(page.locator('#answer-text')).toHaveCount(0);
});

test('a Yes/No answer is never approvable while it reads "Needs confirmation"; choosing Yes in place makes a new revision', async ({ page }) => {
  await openSample(page);
  await importSampleQuestionnaire(page, 'Yes/No choice');
  await openStudio(page);
  await openQuestion(page, 'B.1');
  await page.getByRole('button', { name: /^Draft from evidence/ }).first().click();
  const choose = page.getByRole('group', { name: 'Choose the Yes or No answer' });
  await expect(choose).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Approve revision|Review and approve)/ })).toHaveCount(0);
  await choose.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(page.getByText(/^Revision 2 ·/)).toBeVisible();
  await expect(choose).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Approve revision 2|Review and approve revision 2)/ }).first()).toBeVisible();
});
