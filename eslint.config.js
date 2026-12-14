import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['src/vendor/**', 'src-tauri/target/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{mjs,js}'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module' },
    rules: {
      'no-unused-vars': ['error', { caughtErrors: 'none', argsIgnorePattern: '^_' }],
      'no-empty': 'error',
      'no-constant-binary-expression': 'error',
      'no-self-compare': 'error',
      'no-template-curly-in-string': 'error'
    }
  },
  { files: ['src/js/**/*.js', 'e2e/native-check.js'], languageOptions: { globals: globals.browser } },
  { files: ['src/pdf-worker.js'], languageOptions: { globals: globals.worker } },
  { files: ['scripts/**/*.mjs', 'test/**/*.js'], languageOptions: { globals: globals.node } },
  {
    files: ['e2e/**/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser, app: 'readonly' } }
  }
];
