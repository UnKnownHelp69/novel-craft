/* Browser-mode regression suite: the real app (src/index.html) in Chromium, driven by
 * playwright-core. Run with `npm run test:e2e`.
 *
 * Covers what the node unit tests cannot: the DOM side of the HTML sanitizer, the editor's
 * paste and keyboard handling, typing speed on a long scene, and the app running under the
 * same Content-Security-Policy as the desktop build (read from tauri.conf.json).
 */
import test from 'node:test';
import { writingProbe } from './writing-probe.mjs';
import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { launchChromium, serveApp, writeTempNovel, openNovel, craftedNovel, exposeApp, APP_MODULES } from './support.mjs';

let browser;
test.before(async () => { browser = await launchChromium(); });
test.after(async () => { if (browser) await browser.close(); });

async function appPage({ csp = false, initScript } = {}) {
  const server = await serveApp({ csp });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  if (initScript) await page.addInitScript(initScript);
  await page.goto(server.url);
  await page.evaluate(exposeApp, APP_MODULES);
  return { page, errors, close: async () => { await context.close(); await server.close(); } };
}

const plainNovel = (content, extra = {}) => ({
  version: '1.0', title: 'Тест',
  chapters: [{ id: 'c1', title: 'Глава 1', scenes: [{ id: 's1', title: 'Сцена 1', content, notes: [] }] }],
  characters: [{ id: 'a', name: 'Анна' }, { id: 'b', name: 'Борис' }], locations: [{ id: 'l', name: 'Город' }], races: [],
  ...extra
});

test('UI binds plain data even if a nested JSON value resembles a template', async () => {
  const { page, close } = await appPage();
  try {
    const result = await page.evaluate(async () => {
      const { paint, ui } = await import('./js/ui.js');
      const host = document.createElement('div');
      const label = '"><i>Chapter & 1</i>';
      const fake = { _$litType$: 1, strings: ['<b>data</b>'], values: [] };
      paint(host, ui`<span title=${label}>${label}${[fake, ui`<em>ok</em>`]}</span>`);
      return host.children.length === 1 && host.firstElementChild.title === label &&
        host.textContent === label + JSON.stringify(fake) + 'ok' &&
        host.querySelectorAll('*').length === 2 && !!host.querySelector('em');
    });
    assert.ok(result);
  } finally { await close(); }
});

test('a crafted .novel cannot run script anywhere its data is rendered', async () => {
  const { page, close } = await appPage();   // no CSP: the sanitizer and escaping alone must hold
  try {
    await openNovel(page, await writeTempNovel('crafted.novel', craftedNovel()));
    // visit every view that renders file data
    await page.evaluate(() => {
      document.querySelectorAll('.accordion').forEach(a => a.classList.add('open'));
      app.openNoteCard('n1');
      app.openCompile(); app.loadPreset(app.novel.settings.compilationPresets[0].id); document.getElementById('compPreviewBtn').click(); app.closeCompile();
      app.openGraph(); app.openCharPanel(app.novel.characters[0]); app.closeGraph();
      app.toggleCorkboard(); app.toggleCorkboard();
      app.toggleMarkdownMode(); app.toggleMarkdownMode();
    });
    await page.waitForTimeout(800);
    const state = await page.evaluate(() => ({
      pwn: window.__pwn || null,
      editor: document.getElementById('editor').innerHTML,
      wordCount: app.novel.chapters[0].scenes[0].wordCount,
      exported: app.buildExport('html', app.novel),
      bodyDisplay: getComputedStyle(document.body).display
    }));
    assert.strictEqual(state.pwn, null, 'payloads ran: ' + JSON.stringify(state.pwn));
    assert.match(state.editor, /<b>жирный<\/b>/, 'formatting must survive');
    assert.doesNotMatch(state.editor, /onerror|<svg|<math|<script|<noscript|<style|<iframe|javascript:/i);
    assert.strictEqual(state.wordCount, 5, 'a word count from the file must be recounted');
    assert.doesNotMatch(state.exported, /onerror|javascript:|<script/i, 'HTML export must be sanitized too');
    assert.notStrictEqual(state.bodyDisplay, 'none');
  } finally { await close(); }
});

test('the sanitizer keeps editor formatting, strips the rest, and is idempotent', async () => {
  const { page, close } = await appPage();
  try {
    const res = await page.evaluate(() => {
      const cases = [
        ['<p>a <b>b</b> <i>i</i> <u>u</u> <s>s</s></p>', '<p>a <b>b</b> <i>i</i> <u>u</u> <s>s</s></p>'],
        ['<h1>T</h1><h2>S</h2><h3>s</h3><p><br></p>', '<h1>T</h1><h2>S</h2><h3>s</h3><p><br></p>'],
        ['<p><font face="\'Lora\', serif">f</font></p>', '<p><font face="\'Lora\', serif">f</font></p>'],
        ['<div>line</div><div><br></div>', '<div>line</div><div><br></div>'],
        ['<ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote>', '<ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote>'],
        ['<p class="MsoNormal" style="color:red;font-weight:bold">x</p>', '<p style="font-weight: bold;">x</p>'],
        ['<span style="font-family: Lora, serif; background: url(https://t/x)">y</span>', '<span style="font-family: Lora, serif;">y</span>'],
        ['<p>a<a href="https://x">link</a><o:p></o:p></p>', '<p>alink</p>'],
        ['<p>x<img src="https://tracker/p.gif">y</p>', '<p>xy</p>'],
        ['<p><img src="data:image/png;base64,iVBORw0KGgo=" onerror="1" alt="m"></p>', '<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="m"></p>'],
        ['<table><tr><td>c</td></tr></table>', '<table><tbody><tr><td>c</td></tr></tbody></table>'],
        ['<!-- c --><p>t</p>', '<p>t</p>'],
        ['<title>t</title><meta charset="x"><p>k</p>', '<p>k</p>'],
        ['<p style="text-align: center;">* * *</p>', '<p style="text-align: center;">* * *</p>'],
        ['<p align="center" dir="rtl">x</p><center>c</center>', '<p align="center" dir="rtl">x</p><center>c</center>'],
        ['<p><ruby>漢字<rt>かんじ</rt></ruby>を読む</p>', '<p><ruby>漢字<rt>かんじ</rt></ruby>を読む</p>'],
        ['<table><tr><td colspan="2" rowspan="x">c</td></tr></table>', '<table><tbody><tr><td colspan="2">c</td></tr></tbody></table>'],
        ['<span style="white-space: pre; color: #000;">\t</span>', '<span style="white-space: pre;">\t</span>'],
        ['', ''], ['plain text', 'plain text'], ['a &lt;b&gt; c', 'a &lt;b&gt; c']
      ];
      const nasty = [
        '<p><button><p>x</p></button></p>', '<noscript><p title="</noscript><img src=x onerror=1>"></p></noscript>',
        '<svg><p><style><img src=x onerror=1></style></p></svg>', '<form><math><mtext></form><form><mglyph><style></math><img src onerror=1>',
        '<a><table><a>x</a></table></a>', '<p>a<div>b</div>c</p>', '<template><img src=x onerror=1></template>', '</div></div><img src=x onerror=1>'
      ];
      return {
        cases: cases.map(([i, want]) => ({ i, want, got: app.sanitizeSceneHTML(i) })),
        idem: [...cases.map(c => c[0]), ...nasty].map(i => { const once = app.sanitizeSceneHTML(i); return { i, once, twice: app.sanitizeSceneHTML(once) }; }),
        nasty: nasty.map(i => app.sanitizeSceneHTML(i))
      };
    });
    for (const c of res.cases) assert.strictEqual(c.got, c.want, `sanitize(${c.i})`);
    for (const c of res.idem) assert.strictEqual(c.twice, c.once, `not idempotent: ${c.i}`);
    for (const out of res.nasty) assert.doesNotMatch(out, /onerror|<img|<style|<svg|<math|<template/i, out);
    await page.waitForTimeout(300);
    assert.strictEqual(await page.evaluate(() => window.__pwn || null), null);
  } finally { await close(); }
});

test('pasted HTML is cleaned before it reaches the scene', async () => {
  const { page, close } = await appPage();
  try {
    await openNovel(page, await writeTempNovel('paste.novel', plainNovel('<p>Начало</p>')));
    const html = await page.evaluate(() => {
      const ed = document.getElementById('editor');
      ed.focus();
      getSelection().selectAllChildren(ed); getSelection().collapseToEnd();
      const dt = new DataTransfer();
      dt.setData('text/html', '<html><body><!--StartFragment--><p class="MsoNormal" style="color:red"><span lang="RU">Вставка <b>жирная</b></span><a href="https://x">ссылка</a></p><img src="https://t/p.gif" onerror="window.__pwn=1"><!--EndFragment--></body></html>');
      dt.setData('text/plain', 'Вставка жирная ссылка');
      ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return ed.innerHTML;
    });
    assert.match(html, /Вставка/);
    assert.match(html, /<b>жирная<\/b>/);
    assert.doesNotMatch(html, /MsoNormal|lang=|href=|<img|color/i, html);
    assert.strictEqual(await page.evaluate(() => window.__pwn || null), null);
    assert.strictEqual(await page.evaluate(() => document.getElementById('saveIndicator').textContent), 'Unsaved');
  } finally { await close(); }
});

test('shortcuts work on a Russian keyboard layout', async () => {
  const { page, close } = await appPage();
  try {
    await openNovel(page, await writeTempNovel('keys.novel', plainNovel('<p>Текст</p>')));
    const press = (key, code, opts = {}) => page.evaluate(([key, code, opts]) =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: true, bubbles: true, cancelable: true, ...opts })), [key, code, opts]);
    // Ctrl+S → browser-mode save is a download
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), press('ы', 'KeyS')]);
    assert.strictEqual(JSON.parse(await readFile(await download.path(), 'utf8')).title, 'Тест', 'Ctrl+S');
    // Ctrl+G → character graph
    await press('п', 'KeyG');
    assert.strictEqual(await page.evaluate(() => !document.getElementById('graphOverlay').classList.contains('hidden')), true, 'Ctrl+G');
    await page.evaluate(() => app.closeGraph());
    // Ctrl+\ and Ctrl+/ (the '/' key types '.' on a Russian layout) → panels
    await press('\\', 'Backslash');
    assert.strictEqual(await page.evaluate(() => document.getElementById('leftPanel').classList.contains('collapsed')), true, 'Ctrl+\\');
    await press('.', 'Slash');
    assert.strictEqual(await page.evaluate(() => document.getElementById('rightPanel').classList.contains('collapsed')), true, 'Ctrl+/');
    // Ctrl+Shift+F → focus mode
    await press('А', 'KeyF', { shiftKey: true });
    assert.strictEqual(await page.evaluate(() => document.body.classList.contains('focus')), true, 'Ctrl+Shift+F');
  } finally { await close(); }
});

test('AltGr letters are typed, not taken as shortcuts; Ctrl+- is not Ctrl+/', async () => {
  const { page, close } = await appPage();
  try {
    await openNovel(page, await writeTempNovel('altgr.novel', plainNovel('<p>Текст</p>')));
    let downloads = 0, choosers = 0;
    page.on('download', () => downloads++);
    page.on('filechooser', () => choosers++);
    // Windows reports AltGr as Ctrl+Alt; dispatch on the editor like a real keystroke would.
    const prevented = await page.evaluate(() => [['ś', 'KeyS'], ['Ś', 'KeyS'], ['ó', 'KeyO'], ['ģ', 'KeyG'], ['ß', 'KeyS']].map(([key, code]) =>
      !document.getElementById('editor').dispatchEvent(new KeyboardEvent('keydown',
        { key, code, ctrlKey: true, altKey: true, shiftKey: key === 'Ś', bubbles: true, cancelable: true }))));
    await page.waitForTimeout(500);
    assert.deepStrictEqual(prevented, [false, false, false, false, false], 'AltGr keystrokes must not be swallowed');
    assert.strictEqual(downloads + choosers, 0, 'AltGr+S/O must not save or open');
    assert.strictEqual(await page.evaluate(() => document.getElementById('graphOverlay').classList.contains('hidden')), true, 'AltGr+G');
    const toggled = await page.evaluate(() => ['-', '!'].map(key => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, code: 'Slash', ctrlKey: true, bubbles: true }));
      return document.getElementById('rightPanel').classList.contains('collapsed');
    }));
    assert.deepStrictEqual(toggled, [false, false], 'Ctrl+- / Ctrl+! must not toggle the tools panel');
  } finally { await close(); }
});

test('pasting a copied image keeps the bitmap; an empty paste keeps the selection', async () => {
  const { page, close } = await appPage();
  try {
    await openNovel(page, await writeTempNovel('pimg.novel', plainNovel('<p>Портрет: [сюда] конец.</p>')));
    const selectMarker = () => page.evaluate(() => {
      const ed = document.getElementById('editor');
      const t = ed.querySelector('p').firstChild, i = t.data.indexOf('[сюда]');
      const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 6);
      ed.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
    });
    // a clipboard with nothing usable must not delete the selected text
    await selectMarker();
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/html', '<img src="https://example.com/x.png">');
      document.getElementById('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    assert.match(await page.evaluate(() => document.getElementById('editor').innerHTML), /\[сюда\]/);
    // "Copy image": remote <img> in the HTML plus the bitmap itself
    await selectMarker();
    await page.evaluate(async () => {
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.setData('text/html', '<img src="https://example.com/portrait.png">');
      dt.items.add(new File([png], 'image.png', { type: 'image/png' }));
      document.getElementById('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.getElementById('editor').querySelector('img'));
    const html = await page.evaluate(() => document.getElementById('editor').innerHTML);
    assert.match(html, /<img src="data:image\/png;base64,/);
    assert.doesNotMatch(html, /example\.com|\[сюда\]/);
  } finally { await close(); }
});

test('an HTML paste with nothing readable left falls back to its plain text', async () => {
  const { page, close } = await appPage();
  try {
    await openNovel(page, await writeTempNovel('pplain.novel', plainNovel('<p>Формула: [здесь] конец.</p>')));
    const pasteOver = (html, text) => page.evaluate(([html, text]) => {
      const ed = document.getElementById('editor');
      const t = ed.querySelector('p').firstChild, i = t.data.indexOf('[здесь]');
      const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 7);
      ed.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
      const dt = new DataTransfer();
      dt.setData('text/html', html); dt.setData('text/plain', text);
      ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      const out = ed.innerHTML;
      ed.innerHTML = '<p>Формула: [здесь] конец.</p>';
      return out;
    }, [html, text]);
    // an emoji rendered as a remote <img alt> (VK, Discord…): only text/plain carries it
    assert.match(await pasteOver('<img src="https://cdn.example/1f602.png" alt="😂">', '😂'), /Формула: 😂 конец\./);
    // a display formula from Wikipedia sanitizes to bare structure; its text must win
    assert.match(await pasteOver('<dl><dd><span class="mwe-math-element"><img src="https://wiki.example/f.svg" alt="E=mc^2"></span></dd></dl><br class="Apple-interchange-newline">', 'E=mc^2'),
      /Формула: E=mc\^2 конец\./);
  } finally { await close(); }
});

test('word counts ignore a hyphen typed as a dash', async () => {
  const { page, close } = await appPage();
  try {
    // wordCount 7 is what earlier versions stored for this text (they counted each " - ")
    const n = plainNovel('<p>Он сказал - нет - и ушёл.</p>');
    n.chapters[0].scenes[0].wordCount = 7;
    await openNovel(page, await writeTempNovel('wc.novel', n));
    assert.strictEqual(await page.textContent('#statChapWords'), '5');
    assert.strictEqual(await page.textContent('.ts-words'), '5');
  } finally { await close(); }
});

test('composition, spellcheck and corrections in a 150k-word novel', async t => {
  const { page, errors, close } = await appPage({ csp: true });
  try {
    t.diagnostic(JSON.stringify(await page.evaluate(writingProbe)));
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Chromium commits an IME candidate exactly once and resumes smart typing', async () => {
  const { page, errors, close } = await appPage({ csp: true });
  try {
    await page.evaluate(() => {
      app.setCurrentNovel(app.newNovel('IME'), null);
      document.getElementById('editor').focus();
    });
    const cdp = await page.context().newCDPSession(page);
    for (const text of ['に', '日本']) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      assert.equal(await page.locator('#editor').textContent(), text);
    }
    await cdp.send('Input.insertText', { text: '日本' });
    await page.keyboard.type('--');
    assert.equal(await page.locator('#editor').textContent(), '日本—');
    assert.match(await page.evaluate(() => app.currentScene().content), /日本—/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('typing stays responsive in a 30,000-word scene', async () => {
  const { page, close } = await appPage();
  try {
    const para = '<p>Он шёл по дороге и думал о том, что завтра всё будет иначе, и ветер шумел в листве.</p>';
    await openNovel(page, await writeTempNovel('long.novel', plainNovel(para.repeat(1900))));
    const median = await page.evaluate(() => {
      const ed = document.getElementById('editor');
      const times = [];
      for (let i = 0; i < 15; i++) {
        ed.lastElementChild.append(document.createTextNode('а'));
        const t0 = performance.now();
        ed.dispatchEvent(new Event('input'));
        times.push(performance.now() - t0);
      }
      return times.sort((a, b) => a - b)[7];
    });
    // ~400 ms before the stripHtml fix; tens of milliseconds after. Generous for slow CI.
    assert.ok(median < 150, `input handler median ${median.toFixed(1)} ms on a 30k-word scene`);
  } finally { await close(); }
});

test('PDF export remains available in a WebView without module workers', async () => {
  const { page, close } = await appPage({ csp: true });
  try {
    const header = await page.evaluate(async () => {
      window.Worker = undefined;
      const { bytes } = await app.renderBookPdf([{ type: 'scene', html: '<p>Тест</p>' }], {});
      return new TextDecoder().decode(bytes.subarray(0, 5));
    });
    assert.equal(header, '%PDF-');
  } finally { await close(); }
});

test('the app runs under the desktop CSP without violations', async () => {
  const { page, errors, close } = await appPage({ csp: true });
  try {
    await openNovel(page, await writeTempNovel('csp.novel', plainNovel('<p>Привет, <b>мир</b> — <i>тест</i>.</p><h2>Заголовок</h2><p><font face="Georgia, serif">шрифт</font></p>', {
      settings: { customNoteTypes: [{ id: 'x', name: 'Своя', color: '#336699', icon: '★' }] }
    })));
    await page.evaluate(() => {
      document.querySelectorAll('.accordion').forEach(a => a.classList.add('open'));
      const ed = document.getElementById('editor');
      app.openAddNote({ start: 0, end: 6, text: 'Привет', rect: ed.getBoundingClientRect() });
      document.getElementById('npContent').value = 'заметка';
      app.confirmAddNote();
      app.openNoteCard(app.currentScene().notes[0].id);
      app.toggleCorkboard(); app.toggleCorkboard();
      app.openGraph(); app.closeGraph();
      app.openMap(); app.closeMap();
      app.openCompile(); document.getElementById('compPreviewBtn').click();
    });
    let workerStarted = false, fallback = false;
    page.on('worker', worker => { if (worker.url().endsWith('/pdf-worker.js')) workerStarted = true; });
    page.on('console', msg => { if (msg.text().includes('foreground PDF')) fallback = true; });
    const signature = { pdf: '%PDF-', epub: 'PK', docx: 'PK', html: '<!DOCTYPE html>', txt: 'ТЕСТ' };
    for (const [kind, head] of Object.entries(signature)) {
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.evaluate(k => app.doCompExport(k), kind)]);
      const bytes = await readFile(await download.path());
      assert.strictEqual(bytes.subarray(0, Buffer.byteLength(head)).toString('utf8'), head, kind + ' export');
    }
    assert.ok(workerStarted && !fallback, 'PDF ran in its own worker');
    assert.equal(await page.locator('#compExportBtn').isDisabled(), false);
    const state = await page.evaluate(() => ({
      violations: window.__csp,
      highlightRules: document.getElementById('noteHiliteStyles').sheet.cssRules.length,
      badgeColor: getComputedStyle(document.querySelector('.note-badge')).getPropertyValue('--nc').trim()
    }));
    assert.deepStrictEqual(state.violations, [], 'CSP violations: ' + JSON.stringify(state.violations));
    assert.strictEqual(await page.evaluate(() => document.getElementById('updateSettings').classList.contains('hidden')), true,
      'the browser build has no updater: its settings are hidden');
    assert.ok(state.highlightRules > 0, 'injected <style> rules must apply');
    assert.notStrictEqual(state.badgeColor, '', 'style attributes must apply');
    assert.deepStrictEqual(errors, []);
  } finally { await close(); }
});

const [windowConfig] = JSON.parse(await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url))).app.windows;
test('long project titles leave the toolbar usable at minimum desktop size', async () => {
  const { page, close } = await appPage({ csp: true });
  try {
    await page.setViewportSize({ width: windowConfig.minWidth, height: windowConfig.minHeight });
    const results = await page.evaluate(async () => {
      const language = document.getElementById('uiLanguage');
      language.value = 'ru';
      language.dispatchEvent(new Event('change'));
      document.getElementById('winControls').style.display = 'flex';
      const title = 'Рассказы о прошлом и будущем, где мы мечтаем до рассвета и ждём письма';
      app.setCurrentNovel(app.newNovel(title), '/novels/' + title + '.novel');
      document.documentElement.dataset.density = 'roomy';
      await document.fonts.ready;
      const button = document.getElementById('btnCompile');
      const rect = id => document.getElementById(id).getBoundingClientRect();
      return [
        rect('commandButton').right <= rect('btnCompile').left,
        rect('btnCompile').right <= rect('winControls').left,
        rect('winControls').right <= innerWidth,
        button.clientWidth > 0 && button.scrollWidth <= button.clientWidth + 1
      ];
    });
    assert.deepEqual(results, [true, true, true, true]);
  } finally { await close(); }
});

for (const width of [windowConfig.minWidth, Math.floor(1366 / 1.25)])
for (const lang of ['en', 'ru']) test(`at ${width}px the save indicator stays visible (${lang})`, async () => {
  const { page, close } = await appPage();
  try {
    await page.setViewportSize({ width, height: windowConfig.minHeight });
    const m = await page.evaluate(lang => {
      const sel = document.getElementById('uiLanguage');
      sel.value = lang; sel.dispatchEvent(new Event('change'));
      document.getElementById('winControls').style.display = 'flex';   // as in the desktop app
      app.setCurrentNovel({ title: 'Война и мир. Том первый', chapters: [{ title: 'Глава', scenes: [{ title: 'Сцена', content: '<p>x</p>' }] }] },
        '/novels/Война и мир — черновик 3.novel');
      app.markDirty();   // the longest status text ("Unsaved" / «Не сохранено»)
      const el = document.getElementById('saveIndicator');
      const ind = el.getBoundingClientRect();
      const center = document.querySelector('#statusBar').getBoundingClientRect();
      const tall = [...document.querySelectorAll('.topbar-right button')].filter(b => b.getBoundingClientRect().height > 32).length;
      return { visible: Math.min(ind.right, center.right) - Math.max(ind.left, center.left), text: el.scrollWidth, tall };
    }, lang);
    assert.ok(Math.round(m.visible) >= m.text, `save indicator: ${m.visible}px of ${m.text}px visible`);
    assert.strictEqual(m.tall, 0, 'top-bar buttons must not wrap');
  } finally { await close(); }
});

test('a deleted scene or chapter comes back with Undo, in place and with its edits', async () => {
  const { page, errors, close } = await appPage();
  try {
    const scene = (id, title, text, notes = []) => ({ id, title, content: `<p>${text}</p>`, notes });
    const fixture = plainNovel('', {
      chapters: [
        { id: 'c1', title: 'Глава 1', scenes: [
          scene('s1', 'Сцена 1', 'Первая.'),
          scene('s2', 'Сцена 2', 'Вторая.', [{ id: 'n1', typeId: 'fix', content: 'заметка', selectedText: 'Вторая', startOffset: 0, endOffset: 6 }]),
          scene('s3', 'Сцена 3', 'Третья.')] },
        { id: 'c2', title: 'Глава 2', scenes: [scene('s4', 'Сцена 4', 'Четвёртая.')] }]
    });
    await openNovel(page, await writeTempNovel('undo.novel', fixture));
    const titles = () => page.$$eval('.tree-scene .ts-title', els => els.map(e => e.textContent));
    const chapters = () => page.$$eval('.tc-title', els => els.map(e => e.textContent));
    const state = () => page.evaluate(() => ({ current: app.currentSceneId, dirty: app.dirty, text: document.getElementById('editor').textContent }));
    const toastUndo = () => page.locator('.toast-action.show .toast-btn');   // a retired toast fades out without .show
    const del = async sel => { await page.click(sel, { button: 'right' }); await page.click('#ctxMenu button.danger'); };
    // Undo right after a save (Ctrl+S) must leave the novel unsaved again
    const undo = async () => {
      await page.evaluate(() => app.setSaved());
      await toastUndo().click();
      await toastUndo().waitFor({ state: 'detached' });   // Undo is spent: its toast goes away
      assert.strictEqual((await state()).dirty, true, 'Undo marks the novel unsaved');
    };

    await page.click('.tree-scene[data-scene-id="s2"]');
    await page.click('#editor p');
    await page.keyboard.press('End');
    await page.keyboard.type(' Правка.');

    // delete the open scene: no confirmation, the previous scene opens, a toast offers Undo
    await del('.tree-scene[data-scene-id="s2"]');
    assert.deepStrictEqual(await titles(), ['Сцена 1', 'Сцена 3', 'Сцена 4']);
    assert.strictEqual((await state()).current, 's1');
    assert.match(await page.textContent('.toast-action'), /Сцена 2/);
    await undo();
    assert.deepStrictEqual(await titles(), ['Сцена 1', 'Сцена 2', 'Сцена 3', 'Сцена 4']);
    let s = await state();
    assert.strictEqual(s.current, 's2');
    assert.strictEqual(s.text, 'Вторая. Правка.', 'the typing done just before the delete survives');
    assert.strictEqual(await page.evaluate(() => app.findScene('s2').scene.notes.length), 1);

    // a scene that is not open: the open one stays open
    await del('.tree-scene[data-scene-id="s3"]');
    assert.strictEqual((await state()).current, 's2');
    await undo();
    assert.deepStrictEqual(await titles(), ['Сцена 1', 'Сцена 2', 'Сцена 3', 'Сцена 4']);
    assert.strictEqual((await state()).current, 's2');

    // the open chapter: it goes, the remaining one opens; Undo restores it first, with its scenes
    await del('.tc-row[data-chapter-id="c1"]');
    assert.deepStrictEqual(await chapters(), ['Глава 2']);
    assert.strictEqual((await state()).current, 's4');
    await undo();
    assert.deepStrictEqual(await chapters(), ['Глава 1', 'Глава 2']);
    assert.deepStrictEqual(await titles(), ['Сцена 1', 'Сцена 2', 'Сцена 3', 'Сцена 4']);
    s = await state();
    assert.strictEqual(s.current, 's2');
    assert.strictEqual(s.text, 'Вторая. Правка.');

    // only the latest deletion can be undone, so nothing comes back out of order
    await del('.tree-scene[data-scene-id="s1"]');
    await del('.tree-scene[data-scene-id="s3"]');
    await page.locator('.toast-action', { hasText: 'Сцена 1' }).waitFor({ state: 'detached' });
    await undo();
    assert.deepStrictEqual(await titles(), ['Сцена 2', 'Сцена 3', 'Сцена 4']);

    // Undo after another novel was opened must not touch it, even one with the same ids
    await del('.tree-scene[data-scene-id="s2"]');
    await page.evaluate(() => app.setCurrentNovel({ title: 'Другой', chapters: [{ id: 'c1', title: 'Икс', scenes: [{ id: 'y', title: 'Игрек', content: '<p>y</p>' }, { id: 'z', title: 'Зет', content: '<p>z</p>' }] }] }, null));
    await toastUndo().click();
    assert.deepStrictEqual(await titles(), ['Игрек', 'Зет']);
    await page.evaluate(n => app.setCurrentNovel(n, null), fixture);
    await del('.tc-row[data-chapter-id="c2"]');
    await page.evaluate(() => app.setCurrentNovel({ title: 'Третий', chapters: [{ id: 'b', title: 'Бэ', scenes: [{ id: 'b1', title: 'Бэ 1', content: '<p>b</p>' }] }] }, null));
    await toastUndo().click();
    assert.deepStrictEqual(await chapters(), ['Бэ']);
    assert.deepStrictEqual(errors, []);
  } finally { await close(); }
});

test('the interface switches to Russian in place, keeps the work, and remembers the choice', async () => {
  const { page, errors, close } = await appPage();
  try {
    const n = plainNovel('<p>Текст</p>', { settings: { customNoteTypes: [] } });
    n.chapters[0].scenes[0].notes = [{ id: 'n1', typeId: 'fix', content: 'проверить', selectedText: 'Текст', startOffset: 0, endOffset: 5 }];
    await openNovel(page, await writeTempNovel('lang.novel', n));
    await page.click('#editor p');
    await page.keyboard.press('End');
    await page.keyboard.type(' правка');
    const setLang = code => page.evaluate(c => {
      const sel = document.getElementById('uiLanguage');
      sel.value = c; sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, code);
    await setLang('ru');
    // English strings from the dictionary that are still on screen (visible text of leaf-ish elements)
    const leftovers = () => page.evaluate(async () => {
      const { LOCALES } = await import(new URL('js/i18n/index.js', location.href).href);
      const en = LOCALES.en.dict, ru = LOCALES.ru.dict;
      const english = new Set(Object.keys(en).filter(k => typeof en[k] === 'string' && en[k] !== ru[k] && /[A-Za-z]{3}/.test(en[k])).map(k => en[k].trim()));
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
        const own = [...el.childNodes].filter(c => c.nodeType === 3).map(c => c.data).join('').trim();
        if (own && english.has(own)) out.push(own);
        for (const a of ['title', 'placeholder']) if (el.getAttribute(a) && english.has(el.getAttribute(a).trim())) out.push(`${a}=${el.getAttribute(a)}`);
      }
      return [...new Set(out)];
    });
    assert.deepStrictEqual(await leftovers(), [], 'English left after switching to Russian');
    // every view that renders its own UI, opened in Russian
    for (const [name, open, shut] of [
      ['note card', () => app.openNoteCard('n1'), () => app.closeNoteCard()],
      ['corkboard', () => app.toggleCorkboard(), () => app.toggleCorkboard()],
      ['graph', () => app.openGraph(), () => app.closeGraph()],
      ['map', () => app.openMap(), () => app.closeMap()],
      ['compile', () => { app.openCompile(); document.getElementById('compPreviewBtn').click(); }, () => app.closeCompile()]
    ]) {
      await page.evaluate(open);
      await page.waitForTimeout(200);
      assert.deepStrictEqual(await leftovers(), [], `English left in the ${name}`);
      await page.evaluate(shut);
    }
    const state = await page.evaluate(() => ({
      lang: document.documentElement.lang, indicator: document.getElementById('saveIndicator').textContent,
      text: document.getElementById('editor').textContent, dirty: app.dirty, current: app.currentSceneId,
      language: document.querySelector('[data-i18n="ui.settings.language"]').textContent
    }));
    assert.deepStrictEqual(state, { lang: 'ru', indicator: 'Не сохранено', text: 'Текст правка', dirty: true, current: 's1', language: 'Язык интерфейса' });
    // dynamic UI built after the switch is Russian too: the scene context menu
    await page.click('.tree-scene[data-scene-id="s1"]', { button: 'right' });
    assert.match(await page.textContent('#ctxMenu'), /Переименовать/);
    await page.keyboard.press('Escape');
    // the choice survives a reload; back to English restores the original text
    await page.reload();
    await page.evaluate(exposeApp, APP_MODULES);
    assert.strictEqual(await page.evaluate(() => document.getElementById('uiLanguage').value), 'ru');
    assert.strictEqual(await page.textContent('[data-i18n="ui.settings.language"]'), 'Язык интерфейса');
    await setLang('en');
    assert.strictEqual(await page.textContent('[data-i18n="ui.settings.language"]'), 'Interface language');
    assert.deepStrictEqual(errors, []);
  } finally { await close(); }
});

test('Shift-paste inserts the text flavour even when the clipboard offers rich text', async () => {
  const { page, close } = await appPage();
  try {
    await openNovel(page, await writeTempNovel('plain.novel', plainNovel('')));
    const html = await page.locator('#editor').evaluate(ed => {
      ed.focus();
      ed.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', ctrlKey: true, shiftKey: true }));
      const dt = new DataTransfer();
      dt.setData('text/html', '<b>rich</b>');
      dt.setData('text/plain', 'plain');
      ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, cancelable: true }));
      return ed.innerHTML;
    });
    assert.equal(html, 'plain');
  } finally { await close(); }
});

test('compiled blocks separate list items, nested quotes and table rows', async () => {
  const { page, close } = await appPage();
  try {
    const blocks = await page.evaluate(() => app.htmlToBlocks(
      '<ol><li><p>one</p></li><li><b>two</b></li></ol>' +
      '<blockquote><p>A</p><p>B</p></blockquote><table><tr><td>C</td><td>D</td></tr></table>'));
    assert.deepEqual(blocks.map(b => b.runs.map(r => r.text).join('')), ['1. one', '2. two', 'A', 'B', 'C\tD']);
    assert.equal(blocks[1].runs.at(-1).b, true);
  } finally { await close(); }
});

test('a delayed save keeps newer recovery data and cannot switch another novel’s path', async () => {
  const { page, close } = await appPage({ initScript: () => {
    window.writes = [];
    window.recovery = [];
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: () => 1,
      async invoke(cmd, args) {
        if (cmd === 'save_novel') return new Promise(resolve => window.writes.push(resolve));
        if (cmd === 'autosave') window.recovery.push(JSON.parse(args.content));
        if (cmd === 'clear_autosave') window.recovery.length = 0;
        return null;
      }
    };
  } });
  try {
    await page.evaluate(() => {
      app.setCurrentNovel({ title: 'First' }, '/first.novel');
      window.saving = app.doSave();
    });
    await page.waitForFunction(() => window.writes.length === 1);
    await page.locator('#editor').fill('newer');
    assert.equal(await page.evaluate(() => { window.writes.shift()(); return window.saving; }), false);
    assert.match(await page.evaluate(() => window.recovery.at(-1).novel.chapters[0].scenes[0].content), /newer/);
    await page.evaluate(() => { window.saving = app.doSave(); });
    await page.waitForFunction(() => window.writes.length === 1);
    await page.evaluate(() => {
      app.setCurrentNovel({ title: 'Second' }, '/second.novel');
      window.writes.shift()();
      return window.saving;
    });
    assert.equal(await page.evaluate(() => app.currentFilePath), '/second.novel');
  } finally { await close(); }
});

function delayedFilePage() {
  return appPage({ initScript: () => {
    window.reads = {};
    window.writes = [];
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: () => 1,
      async invoke(cmd, args) {
        if (cmd === 'read_novel') return new Promise(resolve => window.reads[args.path] = content => resolve({ content, revision: 'original' }));
        if (cmd === 'read_backup') return new Promise(resolve => window.reads[args.path] = resolve);
        if (cmd === 'save_novel') return new Promise((resolve, reject) => window.writes.push({ content: args.content, resolve, reject }));
        if (cmd === 'list_backups') return [{ name: 'copy', created: 1, size: 40 }];
        if (cmd === 'autosave') window.recovery = JSON.parse(args.content).novel;
        if (cmd === 'clear_autosave') window.recovery = null;
        return null;
      }
    };
  } });
}

test('undo during an autosave keeps the editor dirty until redo returns to the written version', async () => {
  const { page, close } = await delayedFilePage();
  try {
    await page.evaluate(n => app.setCurrentNovel(n, '/a.novel'), plainNovel('Initial'));
    await page.fill('#editor', 'Saved edit');
    await page.evaluate(() => { window.saving = app.doSave(false, true); });
    await page.waitForFunction(() => window.writes.length === 1);
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => app.dirty), true, 'do not close without asking while a write is pending');
    await page.evaluate(() => { window.writes[0].resolve(); return window.saving; });
    assert.equal(await page.textContent('#editor'), 'Initial');
    assert.equal(await page.evaluate(() => app.dirty), true);
    assert.equal(await page.evaluate(() => window.recovery.chapters[0].scenes[0].content), 'Initial');
    assert.equal(await page.textContent('#saveIndicator'), 'Unsaved');
    await page.keyboard.press('Control+y');
    assert.equal(await page.textContent('#editor'), 'Saved edit');
    assert.equal(await page.evaluate(() => app.dirty), false);
    assert.equal(await page.evaluate(() => window.recovery), null);
  } finally { await close(); }
});

test('only the latest request may open a book, and cannot discard edits made while reading', async () => {
  const { page, close } = await delayedFilePage();
  try {
    await page.evaluate(() => {
      app.setCurrentNovel({ title: 'Initial' }, '/initial');
      window.first = app.loadFromPath('/first');
      window.second = app.loadFromPath('/second');
    });
    await page.evaluate(() => { window.reads['/second']('{"title":"Second"}'); return window.second; });
    await page.evaluate(() => { window.reads['/first']('{"title":"First"}'); return window.first; });
    assert.equal(await page.evaluate(() => app.novel.title), 'Second');
    await page.evaluate(() => { window.third = app.loadFromPath('/third'); });
    await page.fill('#editor', 'Just typed');
    await page.evaluate(() => { window.reads['/third']('{"title":"Third"}'); return window.third; });
    assert.equal(await page.textContent('#editor'), 'Just typed');
    assert.equal(await page.evaluate(() => app.currentFilePath), '/second');
    assert.equal(await page.evaluate(() => app.dirty), true);
  } finally { await close(); }
});

test('an unfinished backup restore cannot take over a different book', async () => {
  const { page, close } = await delayedFilePage();
  try {
    await page.evaluate(() => { app.setCurrentNovel({ title: 'Original' }, '/a'); return app.openBackups(); });
    await page.click('#backupList button');
    await page.evaluate(n => {
      app.setCurrentNovel({ title: 'Second' }, '/b');
      window.reads['/a'](JSON.stringify(n));
    }, plainNovel('backup'));
    assert.equal(await page.evaluate(() => app.currentFilePath), '/b');
    assert.equal(await page.evaluate(() => app.novel.title), 'Second');
  } finally { await close(); }
});

test('changing novels closes stale tools and normalizes old graph state', async () => {
  const { page, close } = await appPage();
  try {
    const data = await page.evaluate(() => {
      app.setCurrentNovel({title:'One'}, null);
      app.openMap();
      app.setCurrentNovel({title:'Two'}, null);
      app.openGraph();
      app.setCurrentNovel({title:'Three', characters:[{name:'I', _target: {x: 2}, relationships: [null, 2, {strength: 500}, {strength:-1}]}]}, null);
      return [app.mapOpen, app.graphOpen, app.novel.characters[0].relationships.map(r => r.strength), '_target' in app.novel.characters[0]];
    });
    assert.deepEqual(data, [false, false, [10, 1], false]);
  } finally { await close(); }
});

test('failed save after undo retains the previous disk baseline', async () => {
  const { page, close } = await delayedFilePage();
  try {
    await page.evaluate(n => app.setCurrentNovel(n, '/a.novel'), plainNovel('Old'));
    await page.fill('#editor', 'New');
    await page.evaluate(() => { window.saving = app.doSave(); });
    await page.waitForFunction(() => window.writes.length === 1);
    await page.keyboard.press('Control+z');
    await page.evaluate(() => { window.writes[0].reject('disk full'); return window.saving; });
    assert.equal(await page.textContent('#editor'), 'Old');
    assert.equal(await page.evaluate(() => app.dirty), false);
    await page.keyboard.press('Control+y');
    assert.equal(await page.evaluate(() => app.dirty), true);
  } finally { await close(); }
});

test('an unreadable recovery copy survives subsequent backup and clear operations', async () => {
  const { page, close } = await appPage({ initScript: () => localStorage.setItem('novelcraft:autosave', '{broken') });
  try {
    await page.waitForSelector('#modalOverlay:not(.hidden)');
    await page.click('#modalOk');
    await page.evaluate(() => {
      app.setCurrentNovel({ title: 'New' });
      app.localBackup();
      app.clearBackup();
    });
    assert.equal(await page.evaluate(() => localStorage.getItem('novelcraft:autosave')), '{broken');
  } finally { await close(); }
});

test('older materials over budget survive a round trip and oversized books are refused before reading', async () => {
  const { page, close, errors } = await appPage({ csp: true });
  try {
    const result = await page.evaluate(async () => {
      const book = app.newNovel('Archive');
      const data = 'x'.repeat(app.MATERIAL_LIMIT + 1);
      book.settings.materials = [{ id: 'm', name: 'archive.md', type: 'md', data }];
      app.setCurrentNovel(book, null);
      app.showMaterials(true);
      let read = false;
      await app.openBrowserFile({ size: app.BOOK_LIMIT + 1, text() { read = true; return '{}'; } });
      const saved = JSON.parse(app.serializeNovel(app.novel));
      return [read, saved.title, saved.settings.materials[0].data === data,
        document.querySelector('#materialBudget').classList.contains('over-budget')];
    });
    assert.deepStrictEqual(result, [false, 'Archive', true, true]);
    assert.deepStrictEqual(errors, []);
  } finally { await close(); }
});
