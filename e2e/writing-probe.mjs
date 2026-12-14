// Runs in Chromium, WebKitGTK, WebView2 and WKWebView. Keep this function
// self-contained so the WebDriver suite can also run it in the packaged app.
// These events test the DOM contract, not the availability of OS dictionaries.
export function writingProbe({ newNovel, setCurrentNovel, currentScene } = app) {
  const check = (value, message) => { if (!value) throw Error(message); };
  const editor = document.getElementById('editor');
  const book = newNovel('Typing');
  Object.assign(book.settings, { language: 'ru', smartType: true });
  const chapter = book.chapters[0];
  const content = '<blockquote><p>' + 'слово '.repeat(999) + 'текст</p></blockquote>';
  chapter.scenes = Array.from({ length: 150 }, (_, order) => ({
    ...chapter.scenes[0], id: 's' + order, title: 'Scene ' + order, order, content, notes: []
  }));
  const start = performance.now();
  setCurrentNovel(book, null);
  const loadMs = Math.round(performance.now() - start);
  const words = chapter.scenes.reduce((n, scene) => n + scene.wordCount, 0);
  check(words === 150000, 'Wrong initial word count ' + words);
  check(editor.lang === 'ru' && editor.spellcheck, 'Rich text spellcheck or language');
  check(!document.getElementById('mdEditor').spellcheck, 'Markdown spellcheck');
  editor.focus();
  const text = editor.querySelector('p').firstChild;
  const input = (data, inputType = 'insertText', remove = 0) => {
    text.replaceData(text.length - remove, remove, data);
    getSelection().collapse(text, text.length);
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data }));
  };
  editor.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  input('-');
  input('-');
  for (const key of ['Enter', 'k']) {
    const event = new KeyboardEvent('keydown', {
      key, ctrlKey: key === 'k', bubbles: true, cancelable: true
    });
    check(editor.dispatchEvent(event), 'Shortcut consumed candidate ' + key);
  }
  check(text.data.endsWith('--') && editor.contains(text), 'IME text modified');
  editor.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '--' }));
  input(' слово', 'insertReplacementText', 2);
  check(currentScene().content.includes('текст слово'), 'Replacement not recorded');
  input('-');
  input('-');
  input(' ');
  input('"');
  check(text.data.endsWith('слово— «'), 'Dash or quote correction failed');
  const samples = [];
  for (let i = 0; i < 31; i++) {
    const before = performance.now();
    input('я');
    editor.getBoundingClientRect(); // include synchronous layout
    samples.push(performance.now() - before);
  }
  check(currentScene().content.includes('«' + 'я'.repeat(samples.length)), 'Lost editor input');
  samples.sort((a, b) => a - b);
  const p95Ms = Math.round(samples[Math.ceil(samples.length * 0.95) - 1]);
  check(p95Ms < 150, 'Slow typing on a 150k-word novel, p95 ' + p95Ms + ' ms');
  return { words, loadMs, p95Ms, medianMs: Math.round(samples[15]) };
}
