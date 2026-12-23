import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'coverage/', '.claude/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // SPEC §10.2: the engine is pure
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(\\./)*\\.\\./(.*/)?(db|sources|jobs|addon|admin)(/|$)',
              message: 'src/engine/ is pure: no database, source, job, addon or admin imports.',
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
