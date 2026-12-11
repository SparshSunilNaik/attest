import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.ATTEST_E2E_PORT ?? 4320);
const MOCK_PORT = Number(process.env.ATTEST_E2E_MOCK_PORT ?? 4322);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results',
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure', viewport: { width: 1440, height: 900 } },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
  ],
  // Two throw-away servers: the real application, and one whose OpenRouter transport is a local MOCK (no network,
  // no key, no cost) for the outbound-preview flow. They start in order, so the build exists before the second.
  webServer: [
    {
      command: 'pnpm -s exec vite build --logLevel error && node scripts/e2e-server.mjs',
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Let the launcher stop its server and remove its data folder (scripts/lib/scratch.mjs).
      gracefulShutdown: { signal: 'SIGTERM', timeout: 8000 },
    },
    {
      command: 'node scripts/e2e-mock-openrouter.ts',
      url: `http://127.0.0.1:${MOCK_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 8000 },
      env: { ATTEST_E2E_MOCK_PORT: String(MOCK_PORT) },
    },
  ],
});
