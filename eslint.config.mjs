import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier/flat';

export default defineConfig([
  js.configs.recommended,
  ...nextVitals,
  ...nextTypescript,
  prettier,
  {
    rules: {
      // React Compiler is not enabled; keep the structural Hooks checks without compiler-only memoization diagnostics.
      'react-hooks/preserve-manual-memoization': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'dist/**',
    'runtime/**',
    'public/pdfjs/**',
    'next-env.d.ts',
    '.tools/**',
    '.venv-engineering/**',
    'public/lab/neo-reference/**',
  ]),
]);
