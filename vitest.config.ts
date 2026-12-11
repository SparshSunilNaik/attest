import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['server/**/*.test.ts', 'web/**/*.test.ts', 'eval/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
    // Batch pacing for free-model rate limits is real time; tests use a mock transport and do not need it.
    env: { ATTEST_REMOTE_SPACING_MS: '0' },
  },
});
