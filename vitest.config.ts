import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // As in web/vite.config.ts
  resolve: { alias: { '@': fileURLToPath(new URL('./web/src', import.meta.url)) } },
  test: {
    // Database test files share one database
    fileParallelism: false,
    include: ['src/**/*.test.ts', 'curator/**/*.test.ts', 'web/src/**/*.test.ts'],
  },
});
