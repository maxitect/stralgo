import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', '.claude/', '.private/', 'learner/.venv/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // The front end takes types from the server's side, and no code but the rules a form repeats
    files: ['web/src/**/*.{ts,tsx}'],
    ignores: ['web/src/**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@schema/|/src/(?!auth/limits)',
              allowTypeImports: true,
              message: 'web/ takes only `import type` from src/.',
            },
          ],
        },
      ],
    },
  },
  {
    // SPEC §10.3: these connections go past the policies that keep households apart. The files that may use them: signing
    // in and joining, the households themselves, the scheduler's queue, migrations, and what removes old data of every
    // household at once
    files: ['src/**/*.ts', 'scripts/**/*.ts', 'curator/**/*.ts'],
    ignores: [
      'src/engine/**',
      '**/*.test.ts',
      'src/**/test-*.ts',
      'src/auth/auth.ts',
      'src/db/accounts.ts',
      'src/db/households.ts',
      'src/db/job-requests.ts',
      'src/db/migrate.ts',
      'src/db/prune.ts',
      'src/db/removal.ts',
      'src/db/tmdb-data.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '/index\\.js$',
              importNames: ['createDb', 'instanceDb', 'getAuthDb'],
              allowTypeImports: true,
              message: 'It reaches every household: take `householdDb`, or name the file in eslint.config.js with its reason.',
            },
          ],
        },
      ],
    },
  },
  {
    // SPEC §10.2: the engine is pure
    files: ['src/engine/**/*.ts'],
    rules: {
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(\\./)*\\.\\./(.*/)?db(/|$)',
              allowTypeImports: true,
              message: 'src/engine/ is pure: only `import type` from src/db/.',
            },
            {
              regex: '^(\\./)*\\.\\./(.*/)?(sources|jobs|addon|api|auth)(/|$)',
              message: 'src/engine/ is pure: no source, job, addon, API or account imports.',
            },
            { regex: '^@?hono(/|$)', message: 'src/engine/ is pure: no Hono imports.' },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: 'src/engine/ is pure: no dynamic imports.' },
      ],
    },
  },
);
