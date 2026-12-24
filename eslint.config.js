// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'docs/screenshots/**',
      'goapp/assets/htmx.min.js',
      'goapp/license/static/qr.min.js',
    ],
  },
  js.configs.recommended,
  {
    files: ['load-tests/k6-*.js'],
    languageOptions: { globals: { __ENV: 'readonly', open: 'readonly' } },
  },
  {
    files: ['goapp/owner/*.js', 'goapp/license/static/vendor.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  ...tseslint.configs.recommended,
  {
    // Playwright CLI run-code consumes a standalone callback expression.
    files: ['goapp/owner/evidence/*.js'],
    languageOptions: { globals: { ...globals.browser } },
    rules: { '@typescript-eslint/no-unused-expressions': 'off' },
  },
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
    },
  },
  {
    files: ['apps/desktop/src/**/*.{ts,tsx}', 'apps/admin-web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The renderer must never reach Node/Electron directly; everything goes through window.pharmacy.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'electron', message: 'Renderer code must use the typed preload bridge.' },
            { name: 'node:sqlite', message: 'SQLite is owned by the Electron main process.' },
          ],
          patterns: ['node:*'],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', '**/*.config.{js,mjs,ts}'],
    rules: { 'no-console': 'off' },
  },
);
