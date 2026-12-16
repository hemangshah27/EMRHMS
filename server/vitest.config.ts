import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The tests share one test database, so files run one after another.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
