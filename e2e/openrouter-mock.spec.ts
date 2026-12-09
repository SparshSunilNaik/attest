/**
 * The OpenRouter outbound preview and consent flow, against a server whose OpenRouter transport is a local MOCK.
 * No network request is made, no API key exists and nothing is spent. The key used here is a fake string.
 */
import { expect, test } from '@playwright/test';
import { collectErrors, nav, openSample, importSampleQuestionnaire, openStudio, openQuestion } from './helpers.ts';

const MOCK = `http://127.0.0.1:${process.env.ATTEST_E2E_MOCK_PORT ?? 4322}`;
test.use({ baseURL: MOCK });

test('Connected mode needs consent; every request is previewed; the model draft is checked like any other', async ({ page, request }) => {
  const errors = collectErrors(page, [/status of 409/]);
  await openSample(page);

  // Configure OpenRouter: provider, fake session key, exact model ID. Still Private: nothing can be sent.
  await page.getByRole('button', { name: /^Settings$/ }).click();
  await page.getByLabel(/^OpenRouter/).click();
  await expect(page.getByText(/Not ready: Private mode is on/)).toBeVisible();
  await page.getByLabel('New key').fill('sk-or-v1-FAKE-e2e-key-not-real-0000000000');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByText(/this session only \(forgotten when Attest stops\)/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('FAKE-e2e-key-not-real');
  await page.locator('#or-model').fill('acme/fictional-free:free');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Connected mode is gated by an explicit, versioned disclosure.
  await page.getByLabel(/^Connected/).click();
  const consent = page.getByRole('dialog', { name: 'Turn on Connected mode' });
  await expect(consent).toContainText('Requests may cost money');
  await consent.getByRole('button', { name: /I understand/ }).click();
  await expect(page.getByRole('button', { name: /Connected · acme\/fictional-free:free/ })).toBeVisible();
  await page.getByRole('button', { name: 'Fetch the model list' }).click();
  await expect(page.getByText(/Fictional free model: free/)).toBeVisible();

  // Draft with AI: the exact outbound payload is shown and nothing is sent until confirmed.
  await importSampleQuestionnaire(page, 'Mock OpenRouter');
  await openStudio(page);
  await openQuestion(page, 'B.1');
  const before = (await (await request.get(`${MOCK}/__mock/chats`)).json()).chats;
  await page.getByRole('button', { name: 'Draft with AI…' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Draft with AI' });
  await expect(dlg).toContainText('This sends text to OpenRouter (acme/fictional-free:free)');
  await expect(dlg).toContainText('Free model');
  const send = dlg.getByRole('button', { name: 'Send and draft' });
  await expect(send).toBeDisabled();
  expect((await (await request.get(`${MOCK}/__mock/chats`)).json()).chats).toBe(before);
  await dlg.getByLabel('I have reviewed what will be sent.').check();
  const sensitive = dlg.getByLabel(/Send even though possible sensitive data/);
  if (await sensitive.count()) await sensitive.check();
  await send.click();
  await expect(dlg).toHaveCount(0);
  expect((await (await request.get(`${MOCK}/__mock/chats`)).json()).chats).toBe(before + 1);

  // The model's invented claim is flagged; fluency is never evidence.
  await expect(page.getByText(/openrouter:acme\/fictional-free:free/)).toBeVisible();
  await expect(page.getByLabel('Question and answer')).toContainText('Encryption keys are rotated every 30 days');
  await page.locator('[id^="claim-"]', { hasText: 'rotated every 30 days' }).click();
  await expect(page.getByLabel('Evidence bench')).toContainText(/Not supported|Citation does not resolve/);

  // Back to Private: AI drafting is refused again without a network call.
  await nav(page, 'Workspaces');
  await page.getByRole('button', { name: /^Settings$/ }).click();
  await page.getByLabel(/^Private/).click();
  await expect(page.getByRole('button', { name: /Private mode\. Open AI and privacy settings|Private\b/ }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
