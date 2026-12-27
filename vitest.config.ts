import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // As in web/vite.config.ts
  resolve: { alias: { '@': fileURLToPath(new URL('./web/src', import.meta.url)) } },
  test: {
    include: ['src/**/*.test.ts', 'curator/**/*.test.ts', 'scripts/**/*.test.ts', 'web/src/**/*.test.ts'],
    // Files run side by side, each worker on its own database. Half the cores on a machine that has other work, and
    // never more than five, for the database server's connections; a runner of CI is the run's alone
    maxWorkers: process.env.GITHUB_ACTIONS ? availableParallelism() : Math.min(5, Math.max(1, Math.floor(availableParallelism() / 2))),
    globalSetup: 'src/db/test-global.ts',
    setupFiles: 'src/db/test-setup.ts',
    // As in CI
    env: { TZ: 'UTC' },
  },
});
