import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/node_modules/**', '**/next-env.d.ts', '**/.angular/**', 'artifacts/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  {
    files: ['**/*.tsx', '**/*.jsx', 'packages/react/**/*.ts'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // The core must not touch the DOM.
    files: ['packages/core/src/**'],
    rules: {
      'no-restricted-globals': ['error', 'window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'fetch'],
    },
  },
  {
    // Dependency boundaries: no UI frameworks or GIS packages in the core or DOM adapter.
    files: ['packages/core/src/**', 'packages/dom/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['react*', 'next*', '@arcgis/*', '*arcgis*', '@m.magd/*', '!@m.magd/widget-manager-core'] },
      ],
    },
  },
  {
    files: ['packages/angular/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['react*', 'next*', 'rxjs*', '@arcgis/*', '*arcgis*', '@m.magd/*', '!@m.magd/widget-manager-core'] },
      ],
    },
  },
);
