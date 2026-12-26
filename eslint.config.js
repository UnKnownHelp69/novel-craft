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
  {
    files: ['src/js/**/*.js', 'src/pdf-worker.js'],
    rules: {
      'no-restricted-syntax': ['error',
        ...['name', 'value'].flatMap(field => [
          {
            selector: `AssignmentExpression[left.type='MemberExpression'][left.property.${field}=/^(innerHTML|outerHTML|srcdoc)$/]`,
            message: 'Use DOM nodes, ui templates or mountScene for manuscript content.'
          },
          {
            selector: `CallExpression[callee.property.${field}=/^(insertAdjacentHTML|setHTMLUnsafe|createContextualFragment)$/]`,
            message: 'Insert DOM nodes instead of parsing dynamic HTML.'
          },
          {
            selector: `CallExpression[callee.object.name='document'][callee.property.${field}=/^write(ln)?$/]`,
            message: 'Do not write markup to the document.'
          }
        ]),
        {
          selector: "TaggedTemplateExpression[tag.name='ui'] > TemplateLiteral > TemplateElement[value.cooked=/(^|[\\s\\x2f])\\.?on[a-z0-9]+\\s*=/i]",
          message: 'Bind event handlers with addEventListener instead of inline attributes.'
        },
        { selector: "CallExpression[callee.name='ui']", message: 'Use a static tagged template.' }
      ]
    }
  },
  { files: ['src/pdf-worker.js'], languageOptions: { globals: globals.worker } },
  { files: ['scripts/**/*.mjs', 'test/**/*.js'], languageOptions: { globals: globals.node } },
  {
    files: ['e2e/**/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser, app: 'readonly' } }
  }
];
