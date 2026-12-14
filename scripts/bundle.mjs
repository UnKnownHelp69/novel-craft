import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

const entries = {
  ui: "export { html, render } from 'lit-html'; export { default as purify } from 'dompurify';",
  tauri: `export { invoke, isTauri } from '@tauri-apps/api/core';
    export { listen } from '@tauri-apps/api/event';
    export { getCurrentWindow } from '@tauri-apps/api/window';`,
  zip: "export { zipSync } from 'fflate';",
  pdf: `export { PDFDocument } from 'pdf-lib';
    export { default as fontkit } from '@pdf-lib/fontkit';`
};
await mkdir('src/vendor', { recursive: true });
for (const [name, contents] of Object.entries(entries)) {
  await copyFile('types/vendor/' + name + '.d.ts', 'src/vendor/' + name + '.d.ts');
  await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true, minify: true, format: 'esm', target: 'es2021',
    outfile: 'src/vendor/' + name + '.js', legalComments: 'eof'
  });
}
for (const name of ['lit-html', 'dompurify', 'fflate', '@tauri-apps/api', 'pdf-lib', '@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako', 'tslib']) {
  const license = name === '@tauri-apps/api' ? 'LICENSE_MIT' :
    ['pdf-lib', '@pdf-lib/standard-fonts'].includes(name) ? 'LICENSE.md' : name === 'tslib' ? 'LICENSE.txt' : 'LICENSE';
  await copyFile('node_modules/' + name + '/' + license, 'src/vendor/' + name.replace('/', '-') + '.txt');
}

// PDF.js is loaded only for local reference documents. Use .js because
// webviews and our offline asset server must agree on the module MIME type.
for (const [source, target] of [
  ['legacy/build/pdf.min.mjs', 'viewer.js'],
  ['legacy/build/pdf.worker.min.mjs', 'viewer-worker.js'],
  ['legacy/build/pdf.d.mts', 'viewer.d.ts'],
  ['LICENSE', 'pdfjs-dist.txt']
]) await copyFile('node_modules/pdfjs-dist/' + source, 'src/vendor/' + target);
await copyFile('types/vendor/viewer-worker.d.ts', 'src/vendor/viewer-worker.d.ts');
