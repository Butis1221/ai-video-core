import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
    // Renders are CPU heavy: one file at a time (LOW profile = concurrency 1).
    fileParallelism: false,
    pool: 'forks',
  },
});
