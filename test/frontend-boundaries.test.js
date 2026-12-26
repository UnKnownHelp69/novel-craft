import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ESLint } from 'eslint';
import ts from 'typescript';

test('UI templates prohibit inline event attributes, including mixed case and interpolated values', async () => {
  const lint = new ESLint();
  const [result] = await lint.lintText(`import { ui } from './ui.js';
    ui\`<button onclick="run()">\`;
    ui\`<img src="\${location.href}" onError = \${alert}>\`;
    ui\`<span data-online="true">\${document.title}</span>\`;
  `, { filePath: 'src/js/example.js' });
  assert.deepEqual(result.messages.map(m => [m.ruleId, m.line]), [
    ['no-restricted-syntax', 2], ['no-restricted-syntax', 3]
  ]);
});

test('library imports stay acyclic and independent of UI modules', () => {
  const lib = new URL('../src/js/lib/', import.meta.url);
  const external = ['../i18n/', '../../vendor/'].map(path => new URL(path, lib).href);
  const visited = new Set();

  function visit(file, stack) {
    if (visited.has(file.href)) return;
    const name = file.href.slice(lib.href.length);
    assert.ok(!stack.includes(name), 'Import cycle: ' + [...stack, name].join(' -> '));
    // Include re-exports and literal dynamic imports without executing any UI code.
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName } of importedFiles) {
      const target = new URL(fileName, file);
      if (external.some(prefix => target.href.startsWith(prefix))) continue;
      assert.ok(target.href.startsWith(lib.href), name + ' imports ' + fileName);
      visit(target, [...stack, name]);
    }
    visited.add(file.href);
  }

  for (const name of readdirSync(lib, { recursive: true })) {
    if (name.endsWith('.js')) visit(new URL(name, lib), []);
  }
});
