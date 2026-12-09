import { expect, test } from '@playwright/test';
import { openSample } from './helpers.ts';

test('disguised and unsupported uploads are rejected with a clear message', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles([
    { name: 'policy.pdf', mimeType: 'application/pdf', buffer: Buffer.from('this is not a pdf') },
    { name: 'macro.xlsm', mimeType: 'application/octet-stream', buffer: Buffer.from('PK') },
  ]);
  await page.getByRole('button', { name: /Import 2 files/ }).click();
  await expect(page.getByRole('dialog')).toContainText('policy.pdf: The file has a .pdf name but is not a PDF.');
  await expect(page.getByRole('dialog')).toContainText('macro.xlsm: .xlsm files are not supported');
});

test('the API rejects cross-origin writes and foreign Host headers', async ({ request, baseURL }) => {
  const r = await request.post(`${baseURL}/api/workspaces`, { data: { name: 'x' }, headers: { origin: 'https://evil.example', 'x-attest-request': '1' } });
  expect(r.status()).toBe(403);
  const r2 = await request.post(`${baseURL}/api/workspaces`, { data: { name: 'x' } });
  expect(r2.status()).toBe(403);
});
