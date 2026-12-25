import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Database test files share one database
    fileParallelism: false,
    include: ['src/**/*.test.ts', 'curator/**/*.test.ts', 'web/src/**/*.test.ts'],
  },
});
