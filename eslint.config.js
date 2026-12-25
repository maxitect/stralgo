import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', '.claude/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // Served to the browser as it is
    files: ['src/**/*.client.js'],
    languageOptions: {
      // Put into the page one after another, so that a name declared in one is global to the next
      sourceType: 'script',
      globals: Object.fromEntries(
        [
          'AbortController',
          'URLSearchParams',
          'Image',
          'addEventListener',
          'clearTimeout',
          'document',
          'fetch',
          'localStorage',
          'location',
          'setTimeout',
        ].map((name) => [name, 'readonly']),
      ),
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
              regex: '^(\\./)*\\.\\./(.*/)?(sources|jobs|addon|admin)(/|$)',
              message: 'src/engine/ is pure: no source, job, addon or admin imports.',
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
