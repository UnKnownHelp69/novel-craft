// Copied only into the isolated smoke build, after normal startup finishes.
import { writingProbe } from './writing-probe.js';
import { invoke } from './bridge.js';
import { newNovel } from './lib/model.js';
import { setCurrentNovel } from './novel-file.js';
import { currentScene } from './tree.js';
import { renderBookPdf } from './compile-export.js';

function check(value, message) { if (!value) throw Error(message); }
const report = { engine: navigator.userAgent, passed: false };
try {
  check(!window.__TAURI__, 'Global Tauri API exposed');
  check(currentScene()?.title === 'Opening' && document.querySelector('#editor').textContent === 'Launched with a novel',
    'Opening a .novel supplied on the command line');
  const book = newNovel('CI');
  book.chapters[0].scenes[0].content = '<blockquote><p>Первый</p><p>Второй</p></blockquote>';
  setCurrentNovel(book, null);
  const editor = document.querySelector('#editor');
  editor.focus();
  const select = node => {
    const range = document.createRange();
    range.setStart(node, 1);
    range.setEnd(node, 3);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };
  select(editor.querySelector('p').firstChild);
  document.querySelector('#fmtQuote').click();
  check(editor.querySelector('blockquote')?.textContent === 'Второй', 'Partial unquote');
  select(editor.querySelector('p').firstChild);
  document.querySelector('#fmtBold').click();
  check(editor.textContent === 'ПервыйВторой' && /<(b|strong|span)\b/i.test(currentScene().content), 'Inline style or text loss');
  const md = document.querySelector('#btnMarkdownMode');
  md.click();
  md.click();
  check(editor.textContent === 'ПервыйВторой', 'Markdown round trip');
  const { bytes, missing } = await renderBookPdf([{ type: 'scene', html: '<p>Привет</p>' }], {});
  check(bytes.length > 1000 && !missing.size, 'Cyrillic PDF');
  report.writing = writingProbe({ newNovel, setCurrentNovel, currentScene });
  report.passed = true;
} catch (error) {
  report.error = String(error) + ' ' + error.stack;
}
await invoke('autosave', { content: JSON.stringify(report) });
