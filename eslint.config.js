import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', '.claude/', 'learner/.venv/']),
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
