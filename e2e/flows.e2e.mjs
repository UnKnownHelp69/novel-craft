/* UI-flow regression suite: the real app (src/index.html, under the desktop CSP) in Chromium,
 * driven the way a user drives it. Run with
 *   node --test e2e/flows.e2e.mjs
 *
 * A safety net for refactoring the frontend (src/js/): every test is black-box. It seeds a novel by
 * opening a .novel fixture through the app's own Open flow, acts through clicks, double-clicks,
 * context menus, real keystrokes and pointer drags, and observes only the DOM and the files the
 * app hands out (a browser-mode Save downloads the .novel JSON, which is the main oracle).
 * Nothing here reads or calls the app's internals, so the suite must keep passing unchanged
 * across any refactor of the modules.
 *
 * Tests marked { todo: 'bug: …' } assert the correct behaviour of something that is broken
 * today; node:test runs them and reports them without failing the run.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { launchChromium, serveApp, writeTempNovel, openNovel } from './support.mjs';

/* Chromium on Linux names a download in the locale's charset: under a POSIX/C locale a Cyrillic
   name ("Роман.novel") comes out as "download". Run the browser under a UTF-8 locale. */
if (!/utf-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || '')) process.env.LC_ALL = 'C.UTF-8';

let browser;
test.before(async () => { browser = await launchChromium(); });
test.after(async () => { if (browser) await browser.close(); });

/* ------------------------------------------------------------------ harness */

async function appPage() {
  const server = await serveApp({ csp: true });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(server.url);
  await appReady(page);
  return { page, errors, close: async () => { await context.close(); await server.close(); } };
}
/* The app has started once its start screen (the empty state) is up. */
const appReady = page => page.locator('#emptyState').waitFor({ state: 'visible' });

/* One test = one fresh page; every flow also has to run without page errors or CSP violations. */
function flow(name, fn, opts = {}) {
  test(name, opts, async () => {
    const app = await appPage();
    try {
      await fn(app.page, app);
      assert.deepStrictEqual(app.errors, [], 'page errors');
      assert.deepStrictEqual(await app.page.evaluate(() => window.__csp), [], 'CSP violations');
    } finally { await app.close(); }
  });
}

/* Poll a reader until it returns `expected` (deep equality), else fail with the last value. */
async function eventually(read, expected, msg, timeout = 5000) {
  const t0 = Date.now();
  let actual;
  for (;;) {
    actual = await read();
    if (isDeepStrictEqual(actual, expected)) return;
    if (Date.now() - t0 > timeout) break;
    await new Promise(r => setTimeout(r, 40));
  }
  assert.deepStrictEqual(actual, expected, msg);
}
const textOf = (page, sel) => page.evaluate(s => { const el = document.querySelector(s); return el ? el.textContent.trim() : null; }, sel);
const expectText = (page, sel, expected, msg) => eventually(() => textOf(page, sel), expected, msg || sel);
const indicator = page => textOf(page, '#saveIndicator');
const expectIndicator = (page, v) => eventually(() => indicator(page), v, 'save indicator');
const isShown = (page, sel) => page.evaluate(s => {
  const el = document.querySelector(s);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && r.width > 0 && r.height > 0;
}, sel);
const expectShown = (page, sel, v = true) => eventually(() => isShown(page, sel), v, `${sel} ${v ? 'shown' : 'hidden'}`);

/* ------------------------------------------------------------------ fixtures */

const sc = (id, title, content = '', extra = {}) => ({ id, title, content, notes: [], ...extra });
const ch = (id, title, ...scenes) => ({ id, title, scenes });
const novelOf = (chapters, extra = {}) => ({
  version: '1.0', title: 'Роман', chapters, characters: [], locations: [], races: [], ...extra
});
async function openFixture(page, novel, name = 'fixture.novel') {
  await openNovel(page, await writeTempNovel(name, novel));
  await expectIndicator(page, 'Saved');
}

/* ------------------------------------------------------------------ files */

async function readDownload(download) { return readFile(await download.path(), 'utf8'); }
async function downloadOf(page, action) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), action()]);
  return { name: download.suggestedFilename(), text: await readDownload(download) };
}
/* Save (Ctrl+S by default, or the status bar button) and return the parsed .novel. */
async function save(page, how = 'shortcut') {
  const { name, text } = await downloadOf(page, () => how === 'button' ? page.click('#statusSave') : page.keyboard.press('Control+s'));
  await expectIndicator(page, 'Saved');
  return { name, data: JSON.parse(text) };
}
const scenesOf = data => data.chapters.flatMap(c => c.scenes);
const sceneIn = (data, title) => {
  const s = scenesOf(data).find(x => x.title === title);
  assert.ok(s, `scene "${title}" missing from the saved file`);
  return s;
};
const outline = data => data.chapters.map(c => [c.title, c.scenes.map(s => s.title)]);

/* ------------------------------------------------------------------ tree */

const sceneRow = (page, title) => page.locator(`#chapterList .tree-scene:has(.ts-title:text-is("${title}"))`);
const chapterRow = (page, title) => page.locator(`#chapterList .tc-row:has(.tc-title:text-is("${title}"))`);
const treeOutline = page => page.evaluate(() => [...document.querySelectorAll('#chapterList .tree-chapter')].map(c => [
  c.querySelector('.tc-title').textContent, [...c.querySelectorAll('.tree-scene .ts-title')].map(s => s.textContent)
]));
const treeNumbers = page => page.evaluate(() => [...document.querySelectorAll('#chapterList .tc-num')].map(n => n.textContent));
const activeScene = page => textOf(page, '#chapterList .tree-scene.active .ts-title');
const breadcrumb = page => page.evaluate(() => [...document.querySelectorAll('#breadcrumb .bc-part')].map(b => b.textContent));
async function openSceneFromTree(page, title) {
  await sceneRow(page, title).click();
  await eventually(() => activeScene(page), title, 'active scene');
}
async function contextMenu(page, row, item) {
  await row.click({ button: 'right' });
  await expectShown(page, '#ctxMenu');
  await page.locator('#ctxMenu > button', { hasText: new RegExp(`^${item}$`) }).click();
}

/* ------------------------------------------------------------------ editor */

const editorText = page => page.evaluate(() => document.getElementById('editor').innerText.trim());
const editorHTML = page => page.evaluate(() => document.getElementById('editor').innerHTML);
async function typeAtEnd(page, text) {
  await page.click('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}
/* Select `text` in the editor with a mouse drag across its glyphs (single line). */
async function selectInEditor(page, text) {
  const r = await page.evaluate(t => {
    const ed = document.getElementById('editor');
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const i = n.data.indexOf(t);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(n, i); range.setEnd(n, i + t.length);
      const rects = range.getClientRects(), a = rects[0], b = rects[rects.length - 1];
      return { x1: a.left, y1: a.top + a.height / 2, x2: b.right, y2: b.top + b.height / 2 };
    }
    return null;
  }, text);
  assert.ok(r, `"${text}" is not in the editor`);
  await page.mouse.move(r.x1 + 1, r.y1);
  await page.mouse.down();
  await page.mouse.move(r.x2 - 1, r.y2, { steps: 6 });
  await page.mouse.up();
  await eventually(() => page.evaluate(() => getSelection().toString()), text, 'editor selection');
  return { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
}

/* ------------------------------------------------------------------ modals */

async function answerPrompt(page, value, title) {
  await expectShown(page, '#modalOverlay');
  if (title) await expectText(page, '#modalTitle', title);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'modalInput');
  await page.keyboard.press('Control+A');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expectShown(page, '#modalOverlay', false);
}
async function confirmModal(page, title) {
  await expectShown(page, '#modalOverlay');
  if (title) await expectText(page, '#modalTitle', title);
  await page.click('#modalOk');
  await expectShown(page, '#modalOverlay', false);
}
async function openTool(page, key) {
  if (key === 'settings') {
    await page.click('#settingsButton');
    return page.locator('#preferences');
  }
  await page.click(key === 'notes' ? '#tab-notes' : '#tab-chars');
  return page.locator(key === 'notes' ? '#pane-notes' : `[data-entity="${key}"]`);
}
/* The form control right after a field label inside `scope` (entity cards, panels). */
const fieldAfter = (scope, label) => scope.locator(`xpath=.//label[normalize-space(.)="${label}"]/following-sibling::*[1]`);

/* ------------------------------------------------------------------ drags */

const pt = (box, fy = 0.5, fx = 0.5) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + (to.y > from.y ? 8 : -8), { steps: 2 });   // past the 5px threshold
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

/* ================================================================== flows */

flow('typing persists across scene switches; the save indicator tracks edits and saves', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава 1', sc('a', 'Сцена A'), sc('b', 'Сцена B'))]));
  assert.equal(await indicator(page), 'Saved', 'a freshly opened file is saved');
  assert.equal(await activeScene(page), 'Сцена A');

  // switching scenes without editing is not an edit
  await openSceneFromTree(page, 'Сцена B');
  await openSceneFromTree(page, 'Сцена A');
  assert.equal(await indicator(page), 'Saved', 'switching scenes must not mark the novel dirty');

  await typeAtEnd(page, 'Первый текст, first.');
  await expectIndicator(page, 'Unsaved');
  await openSceneFromTree(page, 'Сцена B');
  assert.equal(await editorText(page), '', 'scene B starts empty');
  await expectText(page, '#breadcrumb .bc-scene', 'Сцена B');
  await typeAtEnd(page, 'Второй текст');
  await openSceneFromTree(page, 'Сцена A');
  assert.equal(await editorText(page), 'Первый текст, first.');
  await openSceneFromTree(page, 'Сцена B');
  assert.equal(await editorText(page), 'Второй текст');
  assert.equal(await indicator(page), 'Unsaved');

  const { name, data } = await save(page);
  assert.equal(name, 'Роман.novel');
  assert.match(sceneIn(data, 'Сцена A').content, /Первый текст, first\./);
  assert.match(sceneIn(data, 'Сцена B').content, /Второй текст/);
  assert.equal(sceneIn(data, 'Сцена A').wordCount, 3);
  assert.equal(sceneIn(data, 'Сцена B').wordCount, 2);
  // each scene's Markdown twin (what Markdown mode loads) is saved current too
  assert.match(sceneIn(data, 'Сцена A').markdownContent, /Первый текст, first\./, 'switched-away scene markdownContent');
  assert.match(sceneIn(data, 'Сцена B').markdownContent, /Второй текст/, 'open scene markdownContent');

  // an edit after the save is unsaved again; the button saves as well
  await typeAtEnd(page, ' ещё');
  await expectIndicator(page, 'Unsaved');
  const again = await save(page, 'button');
  assert.match(sceneIn(again.data, 'Сцена B').content, /Второй текст ещё/);
  assert.match(sceneIn(again.data, 'Сцена B').markdownContent, /Второй текст ещё/, 'the open scene is flushed into the save');
});

flow('Markdown mode: source typed in one scene survives a scene switch and saves as HTML', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('a', 'Сцена A', '<p>Альфа</p>'), sc('b', 'Сцена B', '<p>Бета</p>'))]));
  const source = () => page.inputValue('#mdEditor');
  async function typeSource(text) {
    await page.click('#mdEditor');
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
  }
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#mdEditor');
  assert.equal(await source(), 'Альфа');
  assert.equal(await indicator(page), 'Saved', 'switching to the source view is not an edit');

  await typeSource('\n\nНовый **жирный** абзац');
  await expectIndicator(page, 'Unsaved');
  // the next scene opens in the source view as well
  await openSceneFromTree(page, 'Сцена B');
  await eventually(source, 'Бета', 'scene B source');
  await typeSource('\n\nЕщё *курсив*');

  // saved while still in the source view: the scene switched away from and the open one are
  // both stored as HTML (and as Markdown)
  const { data } = await save(page);
  const a = sceneIn(data, 'Сцена A'), b = sceneIn(data, 'Сцена B');
  assert.match(a.content, /Новый <b>жирный<\/b> абзац/, 'switched-away scene content');
  assert.match(b.content, /Ещё <i>курсив<\/i>/, 'open scene content');
  assert.match(a.markdownContent, /Новый \*\*жирный\*\* абзац/);
  assert.match(b.markdownContent, /Ещё \*курсив\*/);
  assert.deepEqual([a.wordCount, b.wordCount], [4, 3]);

  // both sources come back on a switch, which is not an edit
  await openSceneFromTree(page, 'Сцена A');
  await eventually(source, 'Альфа\n\nНовый **жирный** абзац', 'scene A source kept');
  await openSceneFromTree(page, 'Сцена B');
  await eventually(source, 'Бета\n\nЕщё *курсив*', 'scene B source kept');
  assert.equal(await indicator(page), 'Saved', 'scene switches in the source view are not edits');
  // and the visual editor shows the formatting
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#editor');
  assert.match(await editorHTML(page), /Ещё <i>курсив<\/i>/);
  assert.equal(await indicator(page), 'Saved');
});

flow('Markdown mode: backslashes, asterisks and a line-start hash survive round trips through the source', async page => {
  // issue #94: every visual -> source -> edited -> visual round trip used to double the backslashes
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('a', 'Сцена', '<p>C:\\notes\\draft *не курсив*</p><p># не заголовок</p>'))]));
  for (let round = 1; round <= 2; round++) {
    await page.click('#btnMarkdownMode');
    await expectShown(page, '#mdEditor');
    await page.click('#mdEditor');
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' ' + round);
    await page.click('#btnMarkdownMode');
    await expectShown(page, '#editor');
  }
  const { data } = await save(page);
  const html = sceneIn(data, 'Сцена').content;
  assert.match(html, /<p>C:\\notes\\draft \*не курсив\*<\/p>/, html);
  assert.match(html, /<p># не заголовок 1 2<\/p>/, html);
  assert.doesNotMatch(html, /\\\\|<i>|<h1>/, html);
});

flow('opening another novel over unsaved work asks first', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s', 'Сцена', '<p>Старый</p>'))]));
  await typeAtEnd(page, ' черновик');
  await expectIndicator(page, 'Unsaved');
  await page.keyboard.press('Control+o');
  await expectShown(page, '#modalOverlay');
  await expectText(page, '#modalTitle', 'Unsaved changes');
  await page.keyboard.press('Escape');
  await expectShown(page, '#modalOverlay', false);
  assert.equal(await editorText(page), 'Старый черновик', 'Cancel keeps the open novel');

  const file = await writeTempNovel('other.novel', novelOf([ch('c9', 'Другая глава', sc('z', 'Другая сцена', '<p>Новый</p>'))], { title: 'Другой' }));
  await page.click('#fileButton');
  await page.click('#btnOpen');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), confirmModal(page, 'Unsaved changes')]);
  await chooser.setFiles(file);
  await eventually(() => editorText(page), 'Новый', 'the other novel is open');
  await expectText(page, '#novelTitle', 'Другой');
  await expectIndicator(page, 'Saved');
});

flow('a new novel from the start screen can be written and saved', async page => {
  await expectShown(page, '#editor', false);
  await expectShown(page, '#fmtBold', false);
  await expectShown(page, '#esOpen');
  await page.click('#esNew');
  await expectIndicator(page, 'Not saved to a file yet');
  await expectShown(page, '#filePathIndicator', false);
  await expectShown(page, '#emptyState', false);
  await expectText(page, '#novelTitle', 'Untitled Novel');
  assert.deepEqual(await treeOutline(page), [['Chapter 1', ['Scene 1']]]);
  assert.deepEqual(await breadcrumb(page), ['Untitled Novel', 'Chapter 1', 'Scene 1']);
  await typeAtEnd(page, 'Hello, мир');
  await expectIndicator(page, 'Unsaved');
  const { name, data } = await save(page);
  assert.equal(name, 'Untitled Novel.novel');
  assert.equal(data.title, 'Untitled Novel');
  assert.match(data.chapters[0].scenes[0].content, /Hello, мир/);
});

flow('chapters and scenes: add, rename, numbering, breadcrumb, saved order', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава 1', sc('s1', 'Начало', '<p>Текст</p>'))]));
  assert.deepEqual(await treeNumbers(page), ['1.']);

  // top "+" adds a chapter (with its first scene) and opens it
  await page.click('#btnAddChapter');
  await eventually(() => treeOutline(page), [['Глава 1', ['Начало']], ['Chapter 2', ['Scene 1']]], 'after add chapter');
  assert.deepEqual(await treeNumbers(page), ['1.', '2.']);
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Chapter 2', 'Scene 1']);
  assert.equal(await activeScene(page), 'Scene 1');
  await expectIndicator(page, 'Unsaved');

  // chapter-row "+" adds a scene to that chapter
  await chapterRow(page, 'Chapter 2').hover();
  await chapterRow(page, 'Chapter 2').locator('.tc-add').dblclick();
  await eventually(() => treeOutline(page), [['Глава 1', ['Начало']], ['Chapter 2', ['Scene 1', 'Scene 2']]], 'after row +');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Chapter 2', 'Scene 2']);

  // context menu "Add Scene" on another chapter
  await contextMenu(page, chapterRow(page, 'Глава 1'), 'Add Scene');
  await eventually(() => treeOutline(page), [['Глава 1', ['Начало', 'Scene 2']], ['Chapter 2', ['Scene 1', 'Scene 2']]], 'after ctx Add Scene');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Глава 1', 'Scene 2']);

  // rename a scene by double-click -> prompt -> Enter
  await sceneRow(page, 'Scene 2').first().dblclick();
  await answerPrompt(page, 'Развязка', 'Rename scene');
  await eventually(() => treeOutline(page), [['Глава 1', ['Начало', 'Развязка']], ['Chapter 2', ['Scene 1', 'Scene 2']]], 'after scene rename');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Глава 1', 'Развязка']);

  // rename a chapter through its context menu
  await contextMenu(page, chapterRow(page, 'Chapter 2'), 'Rename');
  await answerPrompt(page, 'Глава 2', 'Rename chapter');
  await eventually(() => treeOutline(page), [['Глава 1', ['Начало', 'Развязка']], ['Глава 2', ['Scene 1', 'Scene 2']]], 'after chapter rename');

  // the breadcrumb's scene part renames the open scene too
  await page.click('#breadcrumb .bc-scene');
  await answerPrompt(page, 'Финал', 'Rename scene');
  await eventually(() => breadcrumb(page), ['Роман', 'Глава 1', 'Финал'], 'breadcrumb after rename');

  // save here, so the title rename below has to mark the novel unsaved on its own
  const mid = await save(page);
  assert.equal(mid.name, 'Роман.novel');
  assert.deepEqual(outline(mid.data), [['Глава 1', ['Начало', 'Финал']], ['Глава 2', ['Scene 1', 'Scene 2']]]);
  // confirming the title unchanged is not an edit
  await page.dblclick('#novelTitle');
  await page.keyboard.press('Enter');
  await expectText(page, '#novelTitle', 'Роман');
  assert.equal(await indicator(page), 'Saved', 'an unchanged novel title is not an edit');

  // the novel title is renamed in place in the top bar
  await page.dblclick('#novelTitle');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Сага');
  await page.keyboard.press('Enter');
  await expectText(page, '#novelTitle', 'Сага');
  await eventually(() => indicator(page), 'Unsaved', 'a novel title rename alone marks the novel unsaved');
  await eventually(() => page.title(), 'NovelCraft · Сага', 'window title after novel rename');

  const { name, data } = await save(page);
  assert.equal(name, 'Сага.novel');
  assert.equal(data.title, 'Сага');
  assert.deepEqual(outline(data), [['Глава 1', ['Начало', 'Финал']], ['Глава 2', ['Scene 1', 'Scene 2']]]);
  assert.deepEqual(data.chapters.map(c => c.order), [0, 1]);
  assert.deepEqual(data.chapters[1].scenes.map(s => s.order), [0, 1]);
  assert.match(sceneIn(data, 'Начало').content, /Текст/);
});

flow('renaming the novel in the top bar updates the breadcrumb', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава 1', sc('s1', 'Сцена')), ch('c2', 'Глава вторая', sc('s2', 'Начало'), sc('s3', 'Вторая'))]));
  const rename = async title => {
    await page.dblclick('#novelTitle');
    await page.keyboard.press('Control+A');
    await page.keyboard.type(title);
  };
  await rename('Сага');
  await page.keyboard.press('Enter');
  await expectText(page, '#novelTitle', 'Сага');
  await eventually(() => breadcrumb(page), ['Сага', 'Глава 1', 'Сцена'], 'breadcrumb after novel rename');

  // a rename committed by the press on another breadcrumb part: that click still lands, even
  // though the new title is much longer (or shorter) and the parts after it move
  await openSceneFromTree(page, 'Вторая');
  const press = async sel => {
    const b = await page.locator(sel).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.up();
  };
  await rename('Очень длинное название романа о драконах');
  await press('#breadcrumb .bc-chapter');   // selects the chapter: its first scene opens
  await eventually(() => activeScene(page), 'Начало', 'the chapter part was clicked');
  assert.deepEqual(await breadcrumb(page), ['Очень длинное название романа о драконах', 'Глава вторая', 'Начало']);
  await rename('X');
  await press('#breadcrumb .bc-scene');
  await expectShown(page, '#modalOverlay');
  await expectText(page, '#modalTitle', 'Rename scene');
  await page.click('#modalCancel');
  assert.deepEqual(await breadcrumb(page), ['X', 'Глава вторая', 'Начало']);
  const { data } = await save(page);
  assert.equal(data.title, 'X');
});

flow('double-clicking a chapter row renames the chapter', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава 1', sc('s1', 'Сцена'))]));
  await chapterRow(page, 'Глава 1').dblclick();
  await answerPrompt(page, 'Пролог', 'Rename chapter');
  await eventually(() => treeOutline(page), [['Пролог', ['Сцена']]], 'tree after chapter rename');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Пролог', 'Сцена']);
  const { data } = await save(page);
  assert.equal(data.chapters[0].title, 'Пролог');
});

flow('a chapter row: a click collapses it, a double-click renames it with the tree scrolled to its end', async page => {
  // a long novel, so the tree scrolls; at its end, collapsing a chapter shortens the list and the
  // clamped scroll slides the rows under the pointer
  await openFixture(page, novelOf(Array.from({ length: 15 }, (_, i) =>
    ch(`c${i}`, `Глава ${i + 1}`, ...[1, 2, 3].map(j => sc(`s${i}_${j}`, `Сцена ${i + 1}.${j}`))))));
  await chapterRow(page, 'Глава 1').hover();
  await page.mouse.wheel(0, 10000);
  await eventually(() => page.locator('#chapterList').evaluate(el => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1),
    true, 'tree scrolled to its end');

  await chapterRow(page, 'Глава 15').dblclick();
  await answerPrompt(page, 'Эпилог', 'Rename chapter');
  await eventually(async () => (await treeOutline(page)).at(-1), ['Эпилог', ['Сцена 15.1', 'Сцена 15.2', 'Сцена 15.3']], 'last chapter renamed');
  assert.equal(await activeScene(page), 'Сцена 1.1', 'the double-click opens no scene');
  assert.equal(await page.locator('#chapterList .tree-scene:visible').count(), 45, 'the double-click leaves every chapter expanded');

  // a slow double-click (300 ms between the presses: still a double-click to the OS, but the first
  // click has collapsed the chapter by then and slid another row under the pointer)
  const row = await chapterRow(page, 'Глава 13').boundingBox();
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await answerPrompt(page, 'Предпоследняя', 'Rename chapter');
  await eventually(async () => (await treeOutline(page)).at(-3)[0], 'Предпоследняя', 'slow double-click renamed Глава 13');
  assert.equal(await activeScene(page), 'Сцена 1.1', 'the slow double-click opens no scene');
  assert.equal(await page.locator('#chapterList .tree-scene:visible').count(), 45, 'the slow double-click leaves Глава 13 expanded');

  await chapterRow(page, 'Глава 14').click();
  await eventually(() => page.locator('#chapterList .tree-scene:visible').count(), 42, 'a click collapses Глава 14');
  assert.equal(await activeScene(page), 'Сцена 1.1', 'a click on a chapter row opens no scene');
  const { data } = await save(page);
  assert.equal(data.chapters[14].title, 'Эпилог');
  assert.equal(data.chapters[12].title, 'Предпоследняя');
  assert.deepEqual(data.chapters.map(c => c.collapsed), data.chapters.map((c, i) => i === 13));
});

flow('a chapter row: a press right after a click still drags; a double-click elsewhere renames nothing', async page => {
  await openFixture(page, novelOf([ch('c1', 'Один', sc('a1', 'A1'), sc('a2', 'A2')), ch('c2', 'Два', sc('b1', 'B1')), ch('c3', 'Три', sc('c1s', 'C1'))]));
  const center = async loc => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  // click Один (it collapses), then at once press it again - a double-click to the OS - and drag it below Три
  const from = await center(chapterRow(page, 'Один'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(150);
  await page.mouse.down({ clickCount: 2 });
  // the drop goes after a chapter in the lower half of its whole block (row + scenes)
  const tri = await page.locator('#chapterList .tree-chapter:has(> .tc-row .tc-title:text-is("Три"))').boundingBox();
  await page.mouse.move(from.x, from.y + 8, { steps: 2 });
  await page.mouse.move(tri.x + tri.width / 2, tri.y + tri.height - 4, { steps: 10 });
  await page.mouse.up({ clickCount: 2 });
  await eventually(() => treeOutline(page), [['Два', ['B1']], ['Три', ['C1']], ['Один', ['A1', 'A2']]], 'Один dragged below Три');
  assert.equal(await isShown(page, '#modalOverlay'), false, 'a drag opens no rename prompt');
  const collapsed = () => page.locator('#chapterList .tree-chapter.collapsed .tc-title').allTextContents();
  assert.deepEqual(await collapsed(), ['Один'], 'the click collapsed Один, the drag moved it');

  // click Два (it collapses), then double-click a context-menu item over the tree: that is not a
  // double-click on Два
  await chapterRow(page, 'Два').click();
  await eventually(collapsed, ['Два', 'Один'], 'Два collapsed');
  await sceneRow(page, 'C1').click({ button: 'right' });
  await expectShown(page, '#ctxMenu');
  const dup = await center(page.locator('#ctxMenu > button', { hasText: /^Duplicate$/ }));
  await page.mouse.move(dup.x, dup.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(120);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await eventually(() => page.locator('#chapterList .tree-scene .ts-title', { hasText: 'C1 (copy)' }).count(), 1, 'C1 duplicated');
  assert.equal(await isShown(page, '#modalOverlay'), false, 'no rename prompt for Два');
  assert.ok((await collapsed()).includes('Два'), 'Два stays collapsed');   // (the second press acts on whatever row it lands on)

  // likewise when the first press of the double-click was anywhere else outside the tree
  await chapterRow(page, 'Два').click();   // expands Два, and is a pending chapter click again
  await page.click('#editor');
  const b1 = await center(sceneRow(page, 'B1'));
  await page.mouse.move(b1.x, b1.y);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(150);
  assert.equal(await isShown(page, '#modalOverlay'), false, 'a press outside the tree ends the pending chapter click');

  // a triple-click renames: the third press keeps the caret in the prompt
  const dva = await center(chapterRow(page, 'Два'));
  await page.mouse.move(dva.x, dva.y);
  for (const n of [1, 2, 3]) {   // ~70 ms apart: the third press comes after the prompt has taken focus
    await page.mouse.down({ clickCount: n });
    await page.mouse.up({ clickCount: n });
    await page.waitForTimeout(70);
  }
  await expectShown(page, '#modalOverlay');
  await expectText(page, '#modalTitle', 'Rename chapter');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'modalInput');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Второй');
  await page.keyboard.press('Enter');
  await eventually(() => treeOutline(page).then(o => o.map(c => c[0])), ['Второй', 'Три', 'Один'], 'renamed by a triple-click');
});

flow('pointer drags reorder scenes and chapters in the tree', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Один', sc('s1', 'S1', '<p>Первая сцена</p>'), sc('s2', 'S2'), sc('s3', 'S3')),
    ch('c2', 'Два', sc('t1', 'T1'), sc('t2', 'T2'))
  ]));
  const box = async loc => loc.boundingBox();

  // scene above another scene
  await drag(page, pt(await box(sceneRow(page, 'S3'))), pt(await box(sceneRow(page, 'S1')), 0.25));
  await eventually(() => treeOutline(page), [['Один', ['S3', 'S1', 'S2']], ['Два', ['T1', 'T2']]], 'S3 dropped above S1');
  await expectIndicator(page, 'Unsaved');

  // scene onto another chapter's row: moves into that chapter (appended)
  await drag(page, pt(await box(sceneRow(page, 'S1'))), pt(await box(chapterRow(page, 'Два'))));
  await eventually(() => treeOutline(page), [['Один', ['S3', 'S2']], ['Два', ['T1', 'T2', 'S1']]], 'S1 dropped into Два');
  // the open scene stays open and follows its chapter
  assert.equal(await activeScene(page), 'S1');
  assert.equal(await editorText(page), 'Первая сцена');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Два', 'S1']);

  // scene below a scene of another chapter
  await drag(page, pt(await box(sceneRow(page, 'T1'))), pt(await box(sceneRow(page, 'S2')), 0.8));
  await eventually(() => treeOutline(page), [['Один', ['S3', 'S2', 'T1']], ['Два', ['T2', 'S1']]], 'T1 dropped below S2');

  // a chapter above another chapter
  await drag(page, pt(await box(chapterRow(page, 'Два'))), pt(await box(chapterRow(page, 'Один')), 0.25));
  await eventually(() => treeOutline(page), [['Два', ['T2', 'S1']], ['Один', ['S3', 'S2', 'T1']]], 'Два dropped above Один');
  assert.deepEqual(await treeNumbers(page), ['1.', '2.']);

  // a plain click (no movement) is still a selection, not a drag
  await openSceneFromTree(page, 'T2');
  assert.deepEqual(await treeOutline(page), [['Два', ['T2', 'S1']], ['Один', ['S3', 'S2', 'T1']]]);

  const { data } = await save(page);
  assert.deepEqual(outline(data), [['Два', ['T2', 'S1']], ['Один', ['S3', 'S2', 'T1']]]);
  assert.deepEqual(data.chapters.map(c => c.id), ['c2', 'c1']);
  assert.deepEqual(data.chapters.map(c => c.order), [0, 1]);
  assert.deepEqual(data.chapters[1].scenes.map(s => s.order), [0, 1, 2]);
  assert.match(sceneIn(data, 'S1').content, /Первая сцена/);
});

flow('tree context menu: duplicate scene and chapter, collapse and expand all', async page => {
  const note = (id, word, start) => ({ id, typeId: 'fix', content: 'Заметка ' + word, selectedText: word, startOffset: start, endOffset: start + word.length, createdAt: '2024-01-15T10:00:00Z' });
  await openFixture(page, novelOf([
    ch('c1', 'Один', sc('s1', 'S1', '<p>Текст один</p>', { notes: [note('n1', 'один', 6)] }), sc('s2', 'S2')),
    ch('c2', 'Два', sc('t1', 'T1', '<p>Текст два</p>', { notes: [note('n2', 'два', 6)] }))
  ]));
  await contextMenu(page, sceneRow(page, 'S1'), 'Duplicate');
  await eventually(() => treeOutline(page), [['Один', ['S1', 'S1 (copy)', 'S2']], ['Два', ['T1']]], 'scene duplicated');
  await openSceneFromTree(page, 'S1 (copy)');
  assert.equal(await editorText(page), 'Текст один');

  // the copy carries the note as a note of its own: resolving it leaves the original's open
  await openTool(page, 'notes');
  const noteCards = () => page.evaluate(() => [...document.querySelectorAll('#noteList .note-lcard')].map(c =>
    [c.querySelector('.nl-quote').textContent, !!c.querySelector('.nl-check')]));
  await eventually(noteCards, [['“один”', false]], 'the copy has the note');
  await page.locator('#noteList .note-lcard').first().click();
  await expectShown(page, '#noteCard');
  await page.click('#ncResolve');
  await eventually(noteCards, [], 'the copy\'s note resolved (hidden)');
  await page.keyboard.press('Escape');
  await expectShown(page, '#noteCard', false);
  await openSceneFromTree(page, 'S1');
  await eventually(noteCards, [['“один”', false]], 'the original\'s note is still open');
  await eventually(() => page.locator('#marginNotes .note-dot').count(), 1, 'the original\'s margin dot');

  await contextMenu(page, chapterRow(page, 'Два'), 'Duplicate');
  await eventually(() => treeOutline(page), [['Один', ['S1', 'S1 (copy)', 'S2']], ['Два', ['T1']], ['Два (copy)', ['T1']]], 'chapter duplicated');
  assert.deepEqual(await treeNumbers(page), ['1.', '2.', '3.']);

  const visibleScenes = () => page.locator('#chapterList .tree-scene:visible').count();
  await contextMenu(page, chapterRow(page, 'Один'), 'Collapse All');
  await eventually(visibleScenes, 0, 'no scene visible after Collapse All');
  await contextMenu(page, chapterRow(page, 'Два'), 'Expand All');
  await eventually(visibleScenes, 5, 'every scene visible after Expand All');

  // the caret collapses a single chapter
  await chapterRow(page, 'Один').locator('.tc-caret').click();
  await eventually(visibleScenes, 2, 'only Один collapsed');
  await chapterRow(page, 'Один').locator('.tc-caret').click();
  await eventually(visibleScenes, 5, 'Один expanded again');

  const { data } = await save(page);
  assert.deepEqual(outline(data), [['Один', ['S1', 'S1 (copy)', 'S2']], ['Два', ['T1']], ['Два (copy)', ['T1']]]);
  assert.match(data.chapters[0].scenes[1].content, /Текст один/);
  assert.match(data.chapters[2].scenes[0].content, /Текст два/);
  const ids = [...data.chapters.map(c => c.id), ...scenesOf(data).map(s => s.id)];
  assert.equal(new Set(ids).size, ids.length, 'duplicates get fresh ids');
  assert.deepEqual(data.chapters.map(c => c.collapsed), [false, false, false]);
  // notes are copied with the scenes, each with an id and a state of its own
  assert.deepEqual(scenesOf(data).map(s => [s.title, s.notes.map(n => [n.selectedText, !!n.resolved])]), [
    ['S1', [['один', false]]], ['S1 (copy)', [['один', true]]], ['S2', []], ['T1', [['два', false]]], ['T1', [['два', false]]]
  ]);
  const noteIds = scenesOf(data).flatMap(s => s.notes.map(n => n.id));
  assert.equal(new Set(noteIds).size, noteIds.length, 'copied notes get fresh ids');
});

flow('tree context menu: Move to Chapter ▸ moves the scene to the end of the picked chapter', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Один', sc('s1', 'S1'), sc('s2', 'S2', '<p>Вторая сцена</p>')),
    ch('c2', 'Два', sc('t1', 'T1')),
    ch('c3', 'Три', sc('u1', 'U1'))
  ]));
  await openSceneFromTree(page, 'S2');
  await sceneRow(page, 'S2').click({ button: 'right' });
  await expectShown(page, '#ctxMenu');
  await page.locator('#ctxMenu .ctx-sub-head').hover();
  // the submenu offers every other chapter
  assert.deepEqual(await page.locator('#ctxMenu .ctx-sub-menu button').allTextContents(), ['Два', 'Три']);
  // this exercises what the item does; the next test checks that a user can see and hit it
  await page.locator('#ctxMenu .ctx-sub-menu button', { hasText: 'Два' }).click();
  await eventually(() => treeOutline(page), [['Один', ['S1']], ['Два', ['T1', 'S2']], ['Три', ['U1']]], 'S2 moved to the end of Два');
  await expectShown(page, '#ctxMenu', false);
  await expectIndicator(page, 'Unsaved');
  // the moved scene stays open and the breadcrumb follows it
  assert.equal(await activeScene(page), 'S2');
  assert.equal(await editorText(page), 'Вторая сцена');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Два', 'S2']);
  await expectText(page, '.tree-chapter.active > .tc-row .tc-title', 'Два');

  const { data } = await save(page);
  assert.deepEqual(outline(data), [['Один', ['S1']], ['Два', ['T1', 'S2']], ['Три', ['U1']]]);
  assert.deepEqual(data.chapters[1].scenes.map(s => [s.id, s.order]), [['t1', 0], ['s2', 1]]);
  await contextMenu(page, chapterRow(page, 'Один'), 'Delete');
  assert.equal(await activeScene(page), 'S2');
});

flow('tree context menu: the Move to Chapter ▸ submenu can be seen and clicked', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Один', sc('s1', 'S1'), sc('s2', 'S2')),
    ch('c2', 'Два', sc('t1', 'T1'))
  ]));
  await sceneRow(page, 'S2').click({ button: 'right' });
  await expectShown(page, '#ctxMenu');
  await page.locator('#ctxMenu .ctx-sub-head').hover();
  // clicking the ▸ head itself leaves the menu up (its submenu opens on hover)
  await page.locator('#ctxMenu .ctx-sub-head').click();
  assert.equal(await isShown(page, '#ctxMenu'), true, 'a click on the ▸ head closed the menu');
  const item = page.locator('#ctxMenu .ctx-sub-menu button', { hasText: 'Два' });
  // the submenu must be reachable: what is under its centre is the item itself
  const hit = await item.evaluate(b => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; });
  assert.equal(hit, true, 'the "Move to Chapter" submenu is hidden behind the clipped context menu');
  await item.click({ timeout: 3000 });
  await eventually(() => treeOutline(page), [['Один', ['S1']], ['Два', ['T1', 'S2']]], 'S2 moved to Два');
  const { data } = await save(page);
  assert.deepEqual(outline(data), [['Один', ['S1']], ['Два', ['T1', 'S2']]]);
});

flow('tree context menu: a straight line from Move to Chapter ▸ to a lower item keeps the submenu open', async page => {
  const names = ['Один', 'Два', 'Три', 'Четыре', 'Пять', 'Шесть'];
  await openFixture(page, novelOf(names.map((n, i) => i ? ch('c' + i, n, sc('s' + i, 'S' + i)) : ch('c0', n, sc('s0', 'S0'), sc('s0b', 'S0b')))));
  await sceneRow(page, 'S0').click({ button: 'right' });
  await expectShown(page, '#ctxMenu');
  const head = await page.locator('#ctxMenu .ctx-sub-head').boundingBox();
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
  const target = page.locator('#ctxMenu .ctx-sub-menu button', { hasText: 'Пять' });
  const box = await target.boundingBox();
  // the direct path leaves the head below the menu before it reaches the submenu
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
  await page.mouse.down();
  await page.mouse.up();
  await eventually(() => treeOutline(page), [['Один', ['S0b']], ['Два', ['S1']], ['Три', ['S2']], ['Четыре', ['S3']], ['Пять', ['S4', 'S0']], ['Шесть', ['S5']]],
    'S0 moved to Пять');
});

flow('context menu: a ▸ submenu at the right edge of the window opens to the left and can be reached with the mouse', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена'))], {
    locations: [{ id: 'town', name: 'Город', type: 'city' }]
  }));
  await openTool(page, 'locs');
  await page.click('#btnWorldMap');
  await expectShown(page, '#mapOverlay');
  // right-click the empty map at its right edge: no room left for the Place Location ▸ submenu on the right
  const cv = await page.locator('#mapCanvas').boundingBox();
  await page.mouse.click(cv.x + cv.width - 5, cv.y + 60, { button: 'right' });
  await expectShown(page, '#ctxMenu');
  const head = await page.locator('#ctxMenu .ctx-sub-head').boundingBox();
  const y = head.y + head.height / 2;
  await page.mouse.move(head.x + head.width / 2, y);
  const sub = await page.locator('#ctxMenu .ctx-sub-menu').boundingBox();
  assert.ok(sub.x >= 0 && sub.x + sub.width <= page.viewportSize().width, 'the submenu runs off the window');
  const item = page.locator('#ctxMenu .ctx-sub-menu button', { hasText: 'Город' });
  const box = await item.boundingBox();
  // walk the pointer over into the submenu a pixel at a time: no gap on the way closes it
  await page.mouse.move(box.x + box.width / 2, y, { steps: Math.ceil(Math.abs(box.x + box.width / 2 - head.x - head.width / 2)) });
  assert.equal(await item.isVisible(), true, 'the submenu closed on the way in');
  await item.click({ timeout: 3000 });
  await expectShown(page, '#ctxMenu', false);
  await eventually(() => page.locator('#mapLocList .map-loc-row .mlr-place').count(), 0, 'Город placed');
  await page.keyboard.press('Escape');
  await expectShown(page, '#mapOverlay', false);
  const { data } = await save(page);
  assert.deepEqual(Object.keys(data.settings.worldMap.locations), ['town']);
});

flow('tree context menu: near the bottom of the window the menu and its ▸ submenu move up into it', async page => {
  const chapters = [];
  for (let i = 1; i <= 15; i++) chapters.push(ch('c' + i, 'Глава ' + i, sc('a' + i, 'Сцена ' + i), sc('b' + i, 'Ещё ' + i)));
  await openFixture(page, novelOf(chapters));
  // right-click the lowest scene row the window shows
  const vh = page.viewportSize().height;
  const rows = page.locator('#chapterList .tree-scene');
  const n = (await rows.evaluateAll(els => els.map(e => e.getBoundingClientRect().bottom <= e.closest('#chapterList').getBoundingClientRect().bottom))).lastIndexOf(true);
  const title = await rows.nth(n).locator('.ts-title').textContent();
  const row = await rows.nth(n).boundingBox();
  await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2, { button: 'right' });
  await expectShown(page, '#ctxMenu');
  const menu = await page.locator('#ctxMenu').boundingBox();
  assert.ok(menu.y + menu.height <= vh, 'the menu runs off the bottom of the window');
  const head = await page.locator('#ctxMenu .ctx-sub-head').boundingBox();
  const y = head.y + head.height / 2;
  await page.mouse.move(head.x + head.width / 2, y);
  const sub = await page.locator('#ctxMenu .ctx-sub-menu').boundingBox();
  assert.ok(sub.y >= 0 && sub.y + sub.height <= vh, 'the submenu runs off the bottom of the window');
  // into the submenu, scroll its 14 chapters to the end: the last one can be hit
  await page.mouse.move(sub.x + sub.width / 2, y, { steps: 10 });
  await page.mouse.wheel(0, 2000);
  const last = page.locator('#ctxMenu .ctx-sub-menu button').last();
  await eventually(() => last.evaluate(b => {   // once the (smooth) scroll has come to its end
    const l = b.parentElement, r = b.getBoundingClientRect();
    return l.scrollTop + l.clientHeight >= l.scrollHeight - 1 && r.bottom <= innerHeight &&
      document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b;
  }), true, 'the last chapter in the submenu is out of reach');
  assert.equal(await last.textContent(), 'Глава 15');
  const box = await last.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expectShown(page, '#ctxMenu', false);
  const { data } = await save(page);
  assert.deepEqual(outline(data).at(-1), ['Глава 15', ['Сцена 15', 'Ещё 15', title]]);
});

flow('deleting a scene or chapter is immediate, and Undo brings it back where it was', async page => {
  const note = { id: 'n1', typeId: 'fix', content: 'Заметка', selectedText: 'Вторая', startOffset: 0, endOffset: 6, createdAt: '2024-01-15T10:00:00Z' };
  await openFixture(page, novelOf([
    ch('c1', 'Один', sc('s1', 'S1', '<p>Первая</p>'), sc('s2', 'S2', '<p>Вторая</p>', { notes: [note] }), sc('s3', 'S3', '<p>Третья</p>')),
    ch('c2', 'Два', sc('t1', 'T1', '<p>Четвёртая</p>'))
  ]));
  const undoButtons = page.locator('#toastHost .toast-action.show .toast-btn');   // a retired toast fades out without .show
  const undo = async () => {
    await undoButtons.click();
    await eventually(() => undoButtons.count(), 0, 'Undo is spent');
  };
  await openSceneFromTree(page, 'S2');
  await typeAtEnd(page, ' правка');
  await save(page);   // so each Undo below has to mark the novel unsaved on its own

  // the open scene: gone at once, no confirmation; the scene before it opens
  await contextMenu(page, sceneRow(page, 'S2'), 'Delete');
  await eventually(() => treeOutline(page), [['Один', ['S1', 'S3']], ['Два', ['T1']]], 'S2 deleted');
  assert.equal(await isShown(page, '#modalOverlay'), false, 'no confirmation');
  assert.equal(await activeScene(page), 'S1');
  assert.equal(await editorText(page), 'Первая');
  await expectText(page, '#toastHost .toast-action.show span', 'Scene “S2” deleted');
  const deleted = await save(page);
  assert.deepEqual(outline(deleted.data), [['Один', ['S1', 'S3']], ['Два', ['T1']]]);
  await undo();
  await eventually(() => treeOutline(page), [['Один', ['S1', 'S2', 'S3']], ['Два', ['T1']]], 'S2 back in its place');
  assert.equal(await activeScene(page), 'S2', 'the scene that was open opens again');
  assert.equal(await editorText(page), 'Вторая правка');
  await expectIndicator(page, 'Unsaved');
  let { data } = await save(page);
  assert.deepEqual(outline(data), [['Один', ['S1', 'S2', 'S3']], ['Два', ['T1']]]);
  assert.match(sceneIn(data, 'S2').content, /Вторая правка/);
  assert.deepEqual(sceneIn(data, 'S2').notes.map(n => [n.id, n.content]), [['n1', 'Заметка']], 'with its notes');
  assert.equal(sceneIn(data, 'S2').id, 's2');

  // the open chapter: the other one opens; Undo puts it back first, with every scene
  await contextMenu(page, chapterRow(page, 'Один'), 'Delete');
  await eventually(() => treeOutline(page), [['Два', ['T1']]], 'chapter Один deleted');
  assert.equal(await activeScene(page), 'T1');
  await undo();
  await eventually(() => treeOutline(page), [['Один', ['S1', 'S2', 'S3']], ['Два', ['T1']]], 'chapter Один back first');
  assert.equal(await activeScene(page), 'S2');
  assert.deepEqual(await treeNumbers(page), ['1.', '2.']);
  await expectIndicator(page, 'Unsaved');

  // the last scene of a chapter stays
  await contextMenu(page, sceneRow(page, 'T1'), 'Delete');
  await expectText(page, '#toastHost .toast:last-child', 'A chapter must keep at least one scene');
  assert.deepEqual(await treeOutline(page), [['Один', ['S1', 'S2', 'S3']], ['Два', ['T1']]]);

  // only the latest deletion can be undone, so nothing comes back out of order
  await contextMenu(page, sceneRow(page, 'S1'), 'Delete');
  await contextMenu(page, sceneRow(page, 'S3'), 'Delete');
  await eventually(() => undoButtons.count(), 1, 'one live Undo');
  await expectText(page, '#toastHost .toast-action.show span', 'Scene “S3” deleted');
  await undo();
  await eventually(() => treeOutline(page), [['Один', ['S2', 'S3']], ['Два', ['T1']]], 'S3 back, S1 stays deleted');

  // a corkboard card's Delete is undoable too
  await page.click('#btnCorkboard');
  await expectShown(page, '#corkboard');
  const cards = () => page.evaluate(() => [...document.querySelectorAll('#corkGrid .cork-card:not(.cork-ghost) .cc-title')].map(t => t.textContent));
  await eventually(cards, ['S2', 'S3', 'T1'], 'cards');
  const card = page.locator('#corkGrid .cork-card:not(.cork-ghost)', { has: page.locator('.cc-title:text-is("S3")') });
  await card.hover();
  await card.locator('.cc-del').click();
  await eventually(cards, ['S2', 'T1'], 'card deleted');
  await undo();
  await eventually(cards, ['S2', 'S3', 'T1'], 'card back');
  await page.keyboard.press('Escape');

  ({ data } = await save(page));
  assert.deepEqual(outline(data), [['Один', ['S2', 'S3']], ['Два', ['T1']]]);
  assert.deepEqual(data.chapters[0].scenes.map(s => [s.id, s.order]), [['s2', 0], ['s3', 1]]);
});

flow('scene metadata bar: POV, location, time of day, status', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Первая'), sc('s2', 'Вторая'))], {
    characters: [{ id: 'anna', name: 'Анна' }, { id: 'boris', name: 'Борис' }],
    locations: [{ id: 'town', name: 'Город' }]
  }));
  await expectShown(page, '#sceneMeta');
  // every field is an edit on its own: from a clean novel it marks it unsaved, and a save
  // makes it clean again for the next one
  for (const [sel, label] of [['#metaStatus', 'Review'], ['#metaPov', 'Анна'], ['#metaLoc', 'Город'], ['#metaTime', 'Night']]) {
    assert.equal(await indicator(page), 'Saved', `clean before ${sel}`);
    await page.click(sel);
    await page.getByRole('option', { name: label, exact: true }).click();
    await eventually(() => indicator(page), 'Unsaved', `${sel} alone marks the novel unsaved`);
    await save(page);
  }

  // the tree's status dot follows
  const dot = title => sceneRow(page, title).locator('.ts-status').evaluate(d => ({ title: d.title, bg: getComputedStyle(d).backgroundColor }));
  await eventually(() => dot('Первая'), { title: 'Review', bg: 'rgb(230, 180, 34)' }, 'review dot');
  assert.deepEqual(await dot('Вторая'), { title: 'Draft', bg: 'rgb(143, 136, 124)' });

  // the bar shows each scene's own values
  await openSceneFromTree(page, 'Вторая');
  const metaLabels = () => page.evaluate(() => ['#metaPov', '#metaLoc', '#metaTime', '#metaStatus'].map(s => { return document.querySelector(s).textContent; }));
  await eventually(metaLabels, ['No POV', 'No location', 'Unknown', 'Draft'], 'second scene metadata');
  await page.click('#metaStatus');
  await page.getByRole('option', { name: 'Done', exact: true }).click();
  await eventually(() => dot('Вторая'), { title: 'Done', bg: 'rgb(92, 184, 92)' }, 'done dot');
  await openSceneFromTree(page, 'Первая');
  await eventually(metaLabels, ['Анна', 'Город', 'Night', 'Review'], 'first scene metadata');

  // the bar hides and comes back
  await page.click('#metaHide');
  await expectShown(page, '#sceneMeta', false);
  await page.click('#metaShow');
  await expectShown(page, '#sceneMeta');

  // the corkboard card carries the same metadata
  await page.click('#btnCorkboard');
  await expectShown(page, '#corkboard');
  const card = page.locator('.cork-card:not(.cork-ghost)', { has: page.locator('.cc-title:text-is("Первая")') });
  const cardText = await card.innerText();
  for (const s of ['Анна', 'Город', 'Night', 'Review']) assert.ok(cardText.includes(s), `card shows ${s}: ${cardText}`);
  await page.click('#corkBack');
  await expectShown(page, '#corkboard', false);

  const { data } = await save(page);
  const first = sceneIn(data, 'Первая');
  assert.deepEqual([first.povCharacter, first.location, first.timeOfDay, first.status], ['anna', 'town', 'night', 'review']);
  const second = sceneIn(data, 'Вторая');
  assert.deepEqual([second.povCharacter, second.location, second.timeOfDay, second.status], [null, null, 'unknown', 'done']);
});

flow('word and character counters follow typing; the word goal comes from its prompt', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Первая', sc('a', 'A', '<p>один два три</p>'), sc('b', 'B', '<p>четыре пять</p>')),
    ch('c2', 'Вторая', sc('c', 'C', '<p>шесть</p>'))
  ]));
  const counters = () => page.evaluate(() => ['#statChapWords', '#statTotalWords', '#statChars', '#statCharsNs'].map(s => document.querySelector(s).textContent));
  const treeWords = () => page.evaluate(() => [...document.querySelectorAll('#chapterList .tree-chapter')].map(c => [
    c.querySelector('.tc-words').textContent, [...c.querySelectorAll('.ts-words')].map(w => w.textContent)
  ]));
  const chars = s => [String(s.length), String(s.replace(/\s/g, '').length)];
  await eventually(counters, ['5', '6', ...chars('один два три')], 'counters on open');
  assert.deepEqual(await treeWords(page), [['5', ['3', '2']], ['1', ['1']]]);

  await typeAtEnd(page, ' семь восемь');
  await eventually(counters, ['7', '8', ...chars('один два три семь восемь')], 'counters after typing');
  await eventually(treeWords, [['7', ['5', '2']], ['1', ['1']]], 'tree word counts after typing');

  // another chapter's counters
  await openSceneFromTree(page, 'C');
  await eventually(counters, ['1', '8', ...chars('шесть')], 'counters in chapter 2');

  // goal: Settings › Word goal ⚙ → prompt
  await expectText(page, '#goalLabel', '0% of 80,000');
  await openTool(page, 'settings');
  await page.click('#btnGoal');
  await answerPrompt(page, '16', 'Word goal');
  await expectText(page, '#goalLabel', '50% of 16');
  assert.equal(await page.evaluate(() => document.getElementById('progressBar').style.width), '50%');

  await page.click('#preferencesClose');
  const { data } = await save(page);
  assert.equal(data.settings.wordGoal, 16);
  assert.equal(sceneIn(data, 'A').wordCount, 5);
  assert.equal(data.chapters[0].wordCount, 7);
});

flow('formatting: bold, italic, heading, and the Markdown round trip', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Alpha beta gamma</p><p>Second line</p>'))]));

  await selectInEditor(page, 'beta');
  await page.click('#fmtBold');
  await eventually(async () => /<b>beta<\/b>/.test(await editorHTML(page)), true, 'bold applied');
  await expectIndicator(page, 'Unsaved');
  await selectInEditor(page, 'gamma');
  await page.click('#fmtItalic');
  await eventually(async () => /<i>gamma<\/i>/.test(await editorHTML(page)), true, 'italic applied');

  // selection in the second paragraph → Paragraph style: Heading 2
  await selectInEditor(page, 'Second');
  await page.selectOption('#styleSelect', 'H2');
  await eventually(async () => /<h2>Second line<\/h2>/.test(await editorHTML(page)), true, 'heading applied');

  // Markdown source view shows the same structure
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#mdEditor');
  await expectShown(page, '#editor', false);
  const md = await page.inputValue('#mdEditor');
  assert.match(md, /Alpha \*\*beta\*\* \*gamma\*/);
  assert.match(md, /^## Second line$/m);

  // edit in Markdown, switch back: formatted HTML
  await page.click('#mdEditor');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\nNew **strong** and *soft* line');
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#editor');
  const html = await editorHTML(page);
  assert.match(html, /<b>beta<\/b>/);
  assert.match(html, /<i>gamma<\/i>/);
  assert.match(html, /<h2>Second line<\/h2>/);
  assert.match(html, /New <b>strong<\/b> and <i>soft<\/i> line/);

  const { data } = await save(page);
  const s = sceneIn(data, 'Сцена');
  assert.match(s.content, /<b>beta<\/b>/);
  assert.match(s.content, /<i>gamma<\/i>/);
  assert.match(s.content, /<h2>Second line<\/h2>/);
  assert.match(s.content, /New <b>strong<\/b> and <i>soft<\/i> line/);
  assert.match(s.markdownContent, /New \*\*strong\*\* and \*soft\* line/);
});

flow('margin notes: add, filter, resolve, edit, delete', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена',
    '<p>Старый замок стоял на холме.</p><p>Внизу текла река.</p>'))]));
  await openTool(page, 'notes');
  const cards = () => page.evaluate(() => [...document.querySelectorAll('#noteList .note-lcard')].map(c => ({
    quote: c.querySelector('.nl-quote').textContent, body: c.querySelector('.nl-body').textContent, resolved: !!c.querySelector('.nl-check')
  })));
  const dots = () => page.locator('#marginNotes .note-dot').count();
  const pills = () => page.evaluate(() => [...document.querySelectorAll('#noteFilters .filter-pill')].map(p => p.textContent.trim()));
  const card = quote => page.locator('#noteList .note-lcard', { has: page.locator(`.nl-quote:text-is("“${quote}”")`) });

  // 1) select → right-click → Add Note
  const at = await selectInEditor(page, 'замок');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expectShown(page, '#editorCtx');
  await page.click('#editorCtx [data-ectx="addnote"]');
  await expectShown(page, '#notePopup');
  await page.selectOption('#npType', { label: 'Fix' });
  await page.click('#npContent');
  await page.keyboard.type('Проверить архитектуру');
  await page.click('#npAdd');
  await expectShown(page, '#notePopup', false);
  await expectIndicator(page, 'Unsaved');
  await eventually(dots, 1, 'one margin dot');
  await eventually(cards, [{ quote: '“замок”', body: 'Проверить архитектуру', resolved: false }], 'first note listed');

  // 2) select → Ctrl+Shift+M
  await selectInEditor(page, 'река');
  await page.keyboard.press('Control+Shift+M');
  await expectShown(page, '#notePopup');
  await page.selectOption('#npType', { label: 'Idea' });
  await page.click('#npContent');
  await page.keyboard.type('Добавить мост');
  await page.click('#npAdd');
  await eventually(dots, 2, 'two margin dots');
  await eventually(pills, ['All (2)', 'Fix (1)', 'Idea (1)'], 'filter pills');

  // filter pills
  await page.locator('#noteFilters .filter-pill', { hasText: 'Idea' }).click();
  await eventually(async () => (await cards()).map(c => c.quote), ['“река”'], 'Idea filter');
  await page.locator('#noteFilters .filter-pill', { hasText: 'All' }).click();
  await eventually(async () => (await cards()).map(c => c.quote), ['“замок”', '“река”'], 'All filter');

  // resolve: hidden by "Hide resolved", back with "Show resolved"
  await card('замок').click();
  await expectShown(page, '#noteCard');
  await page.click('#ncResolve');
  await eventually(async () => (await cards()).map(c => c.quote), ['“река”'], 'resolved note hidden');
  await eventually(dots, 1, 'resolved dot hidden');
  await page.keyboard.press('Escape');
  await expectShown(page, '#noteCard', false);
  await page.selectOption('#noteResolvedFilter', 'show');
  await eventually(cards, [
    { quote: '“замок”', body: 'Проверить архитектуру', resolved: true },
    { quote: '“река”', body: 'Добавить мост', resolved: false }
  ], 'Show resolved');
  await page.selectOption('#noteResolvedFilter', 'only');
  await eventually(async () => (await cards()).map(c => c.quote), ['“замок”'], 'Only resolved');
  await page.selectOption('#noteResolvedFilter', 'show');

  // edit
  await card('река').click();
  await expectShown(page, '#noteCard');
  await page.click('#ncEdit');
  await page.click('#ncEditBody');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Добавить мост и мельницу');
  await page.click('#ncSaveEdit');
  await eventually(async () => (await cards()).map(c => c.body), ['Проверить архитектуру', 'Добавить мост и мельницу'], 'edited note');
  await page.keyboard.press('Escape');

  // a third note, then delete it
  await selectInEditor(page, 'холме');
  await page.keyboard.press('Control+Shift+M');
  await expectShown(page, '#notePopup');
  await page.keyboard.type('Лишняя');   // the shortcut puts the caret in the note box
  await page.click('#npAdd');
  await eventually(async () => (await cards()).length, 3, 'third note');
  await card('холме').click();
  await page.click('#ncDelete');
  await confirmModal(page, 'Delete note');
  await eventually(async () => (await cards()).map(c => c.quote), ['“замок”', '“река”'], 'third note deleted');

  const { data } = await save(page);
  const notes = sceneIn(data, 'Сцена').notes.map(n => ({ typeId: n.typeId, selectedText: n.selectedText, content: n.content, resolved: n.resolved }));
  assert.deepEqual(notes, [
    { typeId: 'fix', selectedText: 'замок', content: 'Проверить архитектуру', resolved: true },
    { typeId: 'idea', selectedText: 'река', content: 'Добавить мост и мельницу', resolved: false }
  ]);
  const n0 = sceneIn(data, 'Сцена').notes[0];
  assert.equal('Старый замок стоял на холме.'.slice(n0.startOffset, n0.endOffset), 'замок');
});

flow('Ctrl+Shift+M always puts the caret in the new note\'s text box', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Старый замок стоял на холме.</p><p>Внизу текла река.</p>'))]));
  const words = ['замок', 'холме', 'река', 'Старый'];
  for (let i = 0; i < 12; i++) {
    const w = words[i % words.length];
    await selectInEditor(page, w);
    await page.keyboard.press('Control+Shift+M');
    await expectShown(page, '#notePopup');
    // no waiting for the caret: whatever is typed next has to land in the note, not the scene
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'npContent', `focus after Ctrl+Shift+M #${i + 1} on "${w}"`);
    await page.keyboard.type('заметка ' + i);
    await page.click('#npAdd');
    await expectShown(page, '#notePopup', false);
  }
  // nothing typed for a note leaked into the scene
  assert.equal(await editorText(page), 'Старый замок стоял на холме.\n\nВнизу текла река.');
});

flow('corkboard: cards, status badge, filter, sort, open a scene', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Глава 1',
      sc('al', 'Альфа', '<p>раз два три</p>'),
      sc('be', 'Бета', '<p>один</p>', { status: 'review' }),
      sc('ga', 'Гамма', '<p>a b c d e</p>', { status: 'done' })),
    ch('c2', 'Глава 2', sc('de', 'Дельта', '<p>Текст дельты</p>'))
  ]));
  await page.click('#btnCorkboard');
  await expectShown(page, '#corkboard');
  await expectShown(page, '.editor-scroll', false);
  const board = () => page.evaluate(() => [...document.querySelectorAll('#corkGrid .cork-group')].map(g => [
    g.querySelector('.cork-chap').firstChild.textContent.trim(),
    [...g.querySelectorAll('.cork-card:not(.cork-ghost) .cc-title')].map(t => t.textContent)
  ]));
  const cardOf = title => page.locator('#corkGrid .cork-card:not(.cork-ghost)', { has: page.locator(`.cc-title:text-is("${title}")`) });
  await eventually(board, [['Глава 1', ['Альфа', 'Бета', 'Гамма']], ['Глава 2', ['Дельта']]], 'cards in order');
  assert.match(await cardOf('Гамма').innerText(), /5 words/);

  // badge cycles Draft → Review → Done → Draft
  const badge = title => cardOf(title).locator('.cc-badge').innerText().then(t => t.trim());
  assert.equal(await badge('Альфа'), 'Draft');
  await cardOf('Альфа').locator('.cc-badge').click();
  await eventually(() => badge('Альфа'), 'Review', 'badge cycled to Review');
  await expectIndicator(page, 'Unsaved');
  assert.equal(await sceneRow(page, 'Альфа').locator('.ts-status').getAttribute('title'), 'Review');
  await cardOf('Дельта').locator('.cc-badge').click();
  await cardOf('Дельта').locator('.cc-badge').click();
  await cardOf('Дельта').locator('.cc-badge').click();
  await eventually(() => badge('Дельта'), 'Draft', 'badge wrapped around to Draft');

  // filter by status
  await page.selectOption('#corkStatus', 'review');
  await eventually(board, [['Глава 1', ['Альфа', 'Бета']], ['Глава 2', []]], 'review filter');
  await page.selectOption('#corkStatus', 'done');
  await eventually(board, [['Глава 1', ['Гамма']], ['Глава 2', []]], 'done filter');
  await page.selectOption('#corkStatus', 'all');

  // sort
  await page.selectOption('#corkSort', 'words');
  await eventually(board, [['Глава 1', ['Гамма', 'Альфа', 'Бета']], ['Глава 2', ['Дельта']]], 'sorted by words');
  await page.selectOption('#corkSort', 'status');
  await eventually(board, [['Глава 1', ['Альфа', 'Бета', 'Гамма']], ['Глава 2', ['Дельта']]], 'sorted by status');
  await page.selectOption('#corkSort', 'order');

  // Escape and Back both close. A double-click on the title opens the scene.
  await page.keyboard.press('Escape');
  await expectShown(page, '#corkboard', false);
  await page.click('#btnCorkboard');
  await expectShown(page, '#corkboard');
  await cardOf('Дельта').locator('.cc-title').dblclick();
  await expectShown(page, '#corkboard', false);
  await eventually(() => editorText(page), 'Текст дельты', 'Дельта opened from its card');
  assert.equal(await activeScene(page), 'Дельта');
  assert.deepEqual(await breadcrumb(page), ['Роман', 'Глава 2', 'Дельта']);

  const { data } = await save(page);
  assert.deepEqual(scenesOf(data).map(s => s.status), ['review', 'review', 'done', 'draft']);
  assert.deepEqual(outline(data), [['Глава 1', ['Альфа', 'Бета', 'Гамма']], ['Глава 2', ['Дельта']]], 'sorting the board does not reorder the novel');
});

flow('the corkboard follows chapter renames and moves made in the tree; focus mode over it', async page => {
  await openFixture(page, novelOf([ch('c1', 'Один', sc('a1', 'A1'), sc('a2', 'A2')), ch('c2', 'Два', sc('b1', 'B1'))]));
  await page.click('#btnCorkboard');
  await expectShown(page, '#corkboard');
  const board = () => page.evaluate(() => [...document.querySelectorAll('#corkGrid .cork-group')].map(g => [
    g.querySelector('.cork-chap').firstChild.textContent.trim(),
    [...g.querySelectorAll('.cork-card:not(.cork-ghost) .cc-title')].map(t => t.textContent)
  ]));
  await eventually(board, [['Один', ['A1', 'A2']], ['Два', ['B1']]], 'cards');
  await page.click('#toggleLeft');
  await chapterRow(page, 'Два').dblclick();
  await answerPrompt(page, 'Второй', 'Rename chapter');
  await eventually(board, [['Один', ['A1', 'A2']], ['Второй', ['B1']]], 'the board shows the renamed chapter');
  await sceneRow(page, 'A2').click({ button: 'right' });
  await expectShown(page, '#ctxMenu');
  await page.locator('#ctxMenu .ctx-sub-head').hover();
  await page.locator('#ctxMenu .ctx-sub-menu button', { hasText: 'Второй' }).click();
  await eventually(board, [['Один', ['A1']], ['Второй', ['B1', 'A2']]], 'the board shows the moved scene');

  // focus mode entered over the board leaves no hidden control focused: Enter does not leave it
  await page.click('#btnFocus');
  await eventually(() => layoutOf(page), { left: 0, right: 0, top: false }, 'focus mode on');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  assert.deepEqual(await layoutOf(page), { left: 0, right: 0, top: false }, 'Enter left focus mode');
  await page.keyboard.press('Control+Shift+F');
  await eventually(() => layoutOf(page), { left: 256, right: 0, top: true }, 'focus mode off');
});

flow('characters, locations and races: add, edit, delete', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена'))], { characters: [{ id: 'old', name: 'Старик' }] }));
  const names = list => page.evaluate(l => [...document.querySelectorAll(`${l} .entity-head`)].map(h => [h.querySelector('.ename').textContent, h.querySelector('.erole').textContent]), list);

  // character
  const chars = await openTool(page, 'chars');
  await chars.locator('#btnAddChar').click();
  const anna = page.locator('#charList .entity').last();
  await eventually(() => names('#charList'), [['Старик', ''], ['(unnamed)', 'Main']], 'new character card');
  await fieldAfter(anna, 'Name').click();
  await page.keyboard.type('Анна');
  await eventually(() => names('#charList'), [['Старик', ''], ['Анна', 'Main']], 'name updates the header live');
  await expectIndicator(page, 'Unsaved');
  await fieldAfter(anna, 'Role').selectOption('supporting');
  await eventually(() => names('#charList'), [['Старик', ''], ['Анна', 'Supporting']], 'role updates the header');
  await fieldAfter(anna, 'Age').click();
  await page.keyboard.type('27');
  await fieldAfter(anna, 'Motivation').click();
  await page.keyboard.type('Найти брата');
  // the POV picker knows her at once
  await page.click('#metaPov');
  assert.ok((await page.locator('#sceneChoices [role=option]').allTextContents()).includes('Анна'));
  await page.keyboard.press('Escape');

  // location
  const locs = await openTool(page, 'locs');
  await locs.locator('#btnAddLoc').click();
  const fort = page.locator('#locList .entity').last();
  await fieldAfter(fort, 'Name').click();
  await page.keyboard.type('Крепость');
  await fieldAfter(fort, 'Type').selectOption('building');
  await fieldAfter(fort, 'Atmosphere').click();
  await page.keyboard.type('Сырость');
  await eventually(() => names('#locList'), [['Крепость', 'Building']], 'location card');
  await page.click('#metaLoc');
  assert.ok((await page.locator('#sceneChoices [role=option]').allTextContents()).includes('Крепость'));
  await page.keyboard.press('Escape');

  // race
  const races = await openTool(page, 'races');
  await races.locator('#btnAddRace').click();
  const elves = page.locator('#raceList .entity').last();
  await fieldAfter(elves, 'Name').click();
  await page.keyboard.type('Эльфы');
  await fieldAfter(elves, 'Special Traits').click();
  await page.keyboard.type('Долгая жизнь');
  await eventually(() => names('#raceList'), [['Эльфы', '']], 'race card');

  // collapse/expand an entity card by its header
  await page.locator('#charList .entity-head', { hasText: 'Анна' }).click();
  await expectShown(page, '#charList .entity:last-child .entity-body', false);
  await page.locator('#charList .entity-head', { hasText: 'Анна' }).click();
  await expectShown(page, '#charList .entity:last-child .entity-body');

  // delete through the confirm modal
  await page.locator('#charList .entity-head', { hasText: 'Старик' }).click();
  await page.locator('#charList .entity', { has: page.locator('.ename:text-is("Старик")') }).locator('.entity-del').click();
  await expectText(page, '#modalBody', 'Delete "Старик"?');
  await confirmModal(page, 'Delete');
  await eventually(() => names('#charList'), [['Анна', 'Supporting']], 'character deleted');

  const { data } = await save(page);
  assert.equal(data.characters.length, 1);
  assert.deepEqual([data.characters[0].name, data.characters[0].role, data.characters[0].age, data.characters[0].motivation], ['Анна', 'supporting', '27', 'Найти брата']);
  assert.deepEqual(data.locations.map(l => [l.name, l.type, l.atmosphere]), [['Крепость', 'building', 'Сырость']]);
  assert.deepEqual(data.races.map(r => [r.name, r.traits]), [['Эльфы', 'Долгая жизнь']]);
});

flow('character graph: add a character and a relationship; legend; Escape closes', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена'))], {
    characters: [{ id: 'anna', name: 'Анна', role: 'main' }, { id: 'boris', name: 'Борис', role: 'supporting' }]
  }));
  await page.keyboard.press('Control+g');
  await expectShown(page, '#graphOverlay');
  // the characters have no saved positions yet; placing them is not an edit (issue #97)
  await page.waitForTimeout(300);
  assert.equal(await indicator(page), 'Saved', 'opening the graph is not an edit');

  await page.click('#graphAddChar');
  await answerPrompt(page, 'Вера', 'Add character');
  await expectIndicator(page, 'Unsaved');
  assert.deepEqual(await page.locator('#charList .ename').allTextContents(), ['Анна', 'Борис', 'Вера']);

  // legend: eight relationship types; it folds away and back
  assert.deepEqual(await page.locator('#legendBody .lg-row').allTextContents(), ['Family', 'Friend', 'Enemy', 'Romance', 'Colleague', 'Mentor', 'Rival', 'Custom']);
  await page.click('#legendToggle');
  await expectShown(page, '#legendBody', false);
  await expectText(page, '#legendToggle', 'Legend ▴');
  await page.click('#legendToggle');
  await expectShown(page, '#legendBody');
  await expectText(page, '#legendToggle', 'Legend ▾');
  // folded, it no longer covers the bottom of the side panel (see the todo test below)
  await page.click('#legendToggle');
  await expectShown(page, '#legendBody', false);

  await page.click('#graphAddRel');
  await expectShown(page, '#graphPanel');
  const label = sel => page.locator(sel).evaluate(s => s.options[s.selectedIndex].textContent);
  assert.equal(await label('#relA'), 'Анна');
  assert.equal(await label('#relB'), 'Борис');
  await page.selectOption('#relB', { label: 'Вера' });
  await page.selectOption('#relType', { label: 'Mentor' });
  await page.click('#relSubtype');
  await page.keyboard.type('наставница');
  await page.selectOption('#relStatus', { label: 'Secret' });
  await page.click('#relSave');
  await expectShown(page, '#graphPanel', false);

  // a character cannot be related to itself
  await page.click('#graphAddRel');
  await page.selectOption('#relB', { label: 'Анна' });
  await page.click('#relSave');
  await expectShown(page, '#graphPanel');   // refused: stays open
  await page.click('#relCancel');
  await expectShown(page, '#graphPanel', false);

  // Escape closes the side panel first, then the graph; Ctrl+G toggles it
  await page.click('#graphAddRel');
  await expectShown(page, '#graphPanel');
  await page.keyboard.press('Escape');
  await expectShown(page, '#graphPanel', false);
  await expectShown(page, '#graphOverlay');
  await page.keyboard.press('Escape');
  await expectShown(page, '#graphOverlay', false);
  await page.keyboard.press('Control+g');
  await expectShown(page, '#graphOverlay');
  await page.keyboard.press('Control+g');
  await expectShown(page, '#graphOverlay', false);
  await openTool(page, 'chars');
  await page.click('#btnGraphView');
  await expectShown(page, '#graphOverlay');
  await page.click('#graphClose');
  await expectShown(page, '#graphOverlay', false);

  const { data } = await save(page);
  const vera = data.characters.find(c => c.name === 'Вера');
  assert.ok(vera, 'Вера saved');
  const anna = data.characters.find(c => c.id === 'anna');
  assert.equal(anna.relationships.length, 1);
  const r = anna.relationships[0];
  assert.deepEqual([r.targetCharacterId, r.type, r.subtype, r.status, r.strength], [vera.id, 'mentor', 'наставница', 'secret', 5]);
  for (const c of data.characters) assert.equal(typeof c.graphPosition.x, 'number', 'graph positions are kept');
});

flow('the graph legend does not cover the relationship panel', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена'))], {
    characters: [{ id: 'anna', name: 'Анна' }, { id: 'boris', name: 'Борис' }]
  }));
  await page.keyboard.press('Control+g');
  await expectShown(page, '#graphOverlay');
  await expectShown(page, '#legendBody');   // the legend starts expanded
  await page.click('#graphAddRel');
  await expectShown(page, '#graphPanel');
  const covered = await page.evaluate(() => ['relNotes', 'relCancel', 'relSave'].filter(id => {
    const r = document.getElementById(id).getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(el && el.closest('#' + id));
  }));
  assert.deepEqual(covered, [], 'panel controls hidden under the legend');
  await page.click('#relSave', { timeout: 3000 });
  await expectShown(page, '#graphPanel', false);
});

/* Centres of map pins found by their fill colour on the canvas (pins are filled with the
   location-type colour: city #4a90d9, natural #5cb85c, other #8f887c). */
async function findPins(page, colors) {
  return page.evaluate(cols => {
    const cv = document.getElementById('mapCanvas');
    const k = cv.width / cv.clientWidth;
    const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    const want = cols.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
    const box = want.map(() => null);
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
      const o = (y * cv.width + x) * 4;
      want.forEach((c, i) => {
        if (Math.abs(data[o] - c[0]) <= 2 && Math.abs(data[o + 1] - c[1]) <= 2 && Math.abs(data[o + 2] - c[2]) <= 2) {
          const b = box[i] || (box[i] = { x0: x, y0: y, x1: x, y1: y });
          b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
        }
      });
    }
    const r = cv.getBoundingClientRect();
    return box.map(b => b && { x: r.left + (b.x0 + b.x1) / 2 / k, y: r.top + (b.y0 + b.y1) / 2 / k });
  }, colors);
}

flow('world map: place locations, add a layer and a drawing, add a route, Escape closes', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена'))], {
    locations: [{ id: 'town', name: 'Город', type: 'city' }, { id: 'wood', name: 'Лес', type: 'natural' }, { id: 'port', name: 'Порт', type: 'other' }]
  }));
  await openTool(page, 'locs');
  await page.click('#btnWorldMap');
  await expectShown(page, '#mapOverlay');
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#mapLocList .map-loc-row')].map(r => [r.querySelector('.mlr-name').textContent, !!r.querySelector('.mlr-place')]));
  await eventually(rows, [['Город', true], ['Лес', true], ['Порт', true]], 'all unplaced');

  await page.locator('#mapLocList .map-loc-row', { hasText: 'Город' }).locator('.mlr-place').click();
  await eventually(rows, [['Город', false], ['Лес', true], ['Порт', true]], 'Город placed');
  await expectIndicator(page, 'Unsaved');
  await page.click('#mapPlaceAll');
  await eventually(rows, [['Город', false], ['Лес', false], ['Порт', false]], 'all placed');

  assert.equal(await page.locator('#mapLocSearch, .map-side input[type=text]').count(), 0);

  // a drawing layer; draw a stroke on it
  await page.click('#mapAddLayer');
  await eventually(() => page.locator('#mapLayerList .map-layer-row:not(.base) .ml-name').allTextContents(), ['Layer 1'], 'layer row');
  assert.ok((await page.locator('#mapActiveLayer option').allTextContents()).includes('Layer 1'));
  await page.locator('#mapLayerList .map-layer-row:not(.base) .ml-draw').click();
  await expectShown(page, '#mapDrawTools');
  const cv = await page.locator('#mapCanvas').boundingBox();
  await page.mouse.move(cv.x + cv.width * 0.2, cv.y + cv.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(cv.x + cv.width * 0.25, cv.y + cv.height * 0.25, { steps: 5 });
  await page.mouse.move(cv.x + cv.width * 0.3, cv.y + cv.height * 0.2, { steps: 5 });
  await page.mouse.up();
  await page.locator('#mapLayerList .map-layer-row:not(.base) .ml-draw').click();   // back to move/place
  await expectShown(page, '#mapDrawTools', false);

  // a route: Add Route → click Лес → click Порт → name it
  await page.click('#mapAddRoute');
  await expectShown(page, '#mapHint');
  const [, wood, port] = await findPins(page, ['#4a90d9', '#5cb85c', '#8f887c']);
  assert.ok(wood && port, 'pins are drawn on the canvas');
  await page.mouse.click(wood.x, wood.y);
  await eventually(() => textOf(page, '#mapHint'), 'Add Route: click the destination location  (Esc to cancel)', 'route source picked');
  await page.mouse.click(port.x, port.y);
  await expectShown(page, '#routeOverlay');
  await page.click('#rfName');
  await page.keyboard.type('Тракт');
  await page.click('#rfSave');
  await expectShown(page, '#routeOverlay', false);

  await page.keyboard.press('Escape');
  await expectShown(page, '#mapOverlay', false);

  const { data } = await save(page);
  const wm = data.settings.worldMap;
  assert.deepEqual(Object.keys(wm.locations).sort(), ['port', 'town', 'wood']);
  assert.deepEqual([wm.locations.town.x, wm.locations.town.y].map(v => Math.round(v * 100) / 100), [0.5, 0.5]);
  assert.deepEqual(wm.layers.map(l => [l.name, l.drawings.length, l.drawings[0] && l.drawings[0].tool]), [['Layer 1', 1, 'pen']]);
  assert.deepEqual(wm.routes.map(r => [r.fromLocationId, r.toLocationId, r.name]), [['wood', 'port', 'Тракт']]);
});

flow('compile: part divider, section break, drag reorder, rename, preview, TXT export', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Начало', sc('p', 'Пролог', '<p>Текст пролога.</p>'), sc('m', 'Встреча', '<p>Они встретились.</p>')),
    ch('c2', 'Конец', sc('f', 'Финал', '<p>Всё закончилось.</p>'))
  ], { title: 'Книга' }));
  await page.click('#btnCompile');
  await expectShown(page, '#compileOverlay');
  await expectText(page, '#compPages', '~1 page');
  const order = () => page.evaluate(() => [...document.querySelectorAll('#compOrder .co-item')].map(r =>
    (r.querySelector('.co-title, .co-part-t, .co-break-t') || r).textContent.trim()));
  await eventually(order, ['Пролог', 'Встреча', 'Финал'], 'default order');
  assert.deepEqual(await page.locator('#compAvailable .ca-t').allTextContents(), ['Пролог', 'Встреча', 'Финал']);

  await page.click('#compAddPart');
  await answerPrompt(page, 'Часть первая', 'Add part divider');
  await page.click('#compAddBreak');
  await eventually(order, ['Пролог', 'Встреча', 'Финал', 'Часть первая', 'Section break'], 'appended');

  const rowAt = i => page.locator('#compOrder .co-item').nth(i);
  // the part to the top, the break before Финал
  await drag(page, pt(await rowAt(3).boundingBox()), pt(await rowAt(0).boundingBox(), 0.2));
  await eventually(order, ['Часть первая', 'Пролог', 'Встреча', 'Финал', 'Section break'], 'part moved to the top');
  await drag(page, pt(await rowAt(4).boundingBox()), pt(await rowAt(3).boundingBox(), 0.2));
  await eventually(order, ['Часть первая', 'Пролог', 'Встреча', 'Section break', 'Финал'], 'break moved before Финал');

  // rename for the compilation only
  await page.locator('#compOrder .co-title:text-is("Встреча")').dblclick();
  await answerPrompt(page, 'Встреча у реки', 'Rename in compilation');
  await eventually(order, ['Часть первая', 'Пролог', 'Встреча у реки', 'Section break', 'Финал'], 'renamed');

  // show scene titles in the output
  await page.selectOption('#compSettingsBody select[data-cs="sceneTitles"]', 'yes');

  await page.click('#compPreviewBtn');
  await expectShown(page, '#compPreview');
  const preview = await page.locator('#compPreview').innerText();
  const inOrder = (text, parts, what) => {
    let at = -1;
    for (const p of parts) {
      const i = text.indexOf(p, at + 1);
      assert.ok(i > at, `${what}: "${p}" missing or out of order in:\n${text}`);
      at = i;
    }
  };
  inOrder(preview, ['Книга', 'Часть первая', 'Глава 1: Начало', 'Пролог', 'Текст пролога.', 'Встреча у реки', 'Они встретились.', '* * *', 'Глава 2: Конец', 'Финал', 'Всё закончилось.'], 'preview');
  await page.click('#compPreviewBtn');
  await expectShown(page, '#compOrder');

  await page.click('#compExportBtn');
  const { name, text } = await downloadOf(page, () => page.click('#compExportMenu [data-comp-export="txt"]'));
  assert.equal(name, 'Книга.txt');
  inOrder(text, ['КНИГА', 'ЧАСТЬ ПЕРВАЯ', 'ГЛАВА 1: НАЧАЛО', 'Пролог', 'Текст пролога.', 'Встреча у реки', 'Они встретились.', '* * *', 'ГЛАВА 2: КОНЕЦ', 'Финал', 'Всё закончилось.'], 'TXT export');

  await page.keyboard.press('Escape');
  await expectShown(page, '#compileOverlay', false);
  // the compilation rename did not touch the novel
  assert.deepEqual(await treeOutline(page), [['Начало', ['Пролог', 'Встреча']], ['Конец', ['Финал']]]);
  const { data } = await save(page);
  assert.deepEqual(outline(data), [['Начало', ['Пролог', 'Встреча']], ['Конец', ['Финал']]]);
});

/* What of the frame is on screen: side-panel widths (a collapsed panel keeps only its 1px
   border, reported as 0) and whether the top bar is in view. */
const layoutOf = page => page.evaluate(() => {
  const w = id => { const r = document.getElementById(id).getBoundingClientRect().width; return r > 1 ? Math.round(r) : 0; };
  return { left: w('leftPanel'), right: w('rightPanel'), top: document.getElementById('topbar').getBoundingClientRect().bottom > 1 };
});

flow('focus mode hides the panels and Escape leaves it; panel toggles', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Текст</p>'))]));
  const layout = () => layoutOf(page);
  await eventually(layout, { left: 256, right: 301, top: true }, 'normal layout');

  await page.click('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Shift+F');
  await eventually(layout, { left: 0, right: 0, top: false }, 'focus mode via Ctrl+Shift+F');
  await expectShown(page, '#sceneMeta', false);
  await page.keyboard.type(' в фокусе');   // the caret stays in the editor
  await page.keyboard.press('Escape');
  await eventually(layout, { left: 256, right: 301, top: true }, 'Escape leaves focus mode');
  await expectShown(page, '#sceneMeta');

  await page.click('#btnFocus');
  await eventually(layout, { left: 0, right: 0, top: false }, 'focus mode via the Focus button');
  await page.keyboard.press('Escape');
  await eventually(layout, { left: 256, right: 301, top: true }, 'Escape again');

  // ◀ / ▶ buttons
  await page.click('#toggleLeft');
  await eventually(layout, { left: 0, right: 301, top: true }, 'left collapsed');
  assert.equal(await page.getAttribute('#toggleLeft', 'aria-expanded'), 'false');
  await page.click('#toggleLeft');
  await eventually(layout, { left: 256, right: 301, top: true }, 'left restored');
  assert.equal(await page.getAttribute('#toggleLeft', 'aria-expanded'), 'true');
  await page.click('#toggleRight');
  await eventually(layout, { left: 256, right: 0, top: true }, 'right collapsed');
  assert.equal(await page.getAttribute('#toggleRight', 'aria-expanded'), 'false');
  await page.click('#toggleRight');
  await eventually(layout, { left: 256, right: 301, top: true }, 'right restored');
  assert.equal(await page.getAttribute('#toggleRight', 'aria-expanded'), 'true');

  // Ctrl+\ and Ctrl+/
  await page.keyboard.press('Control+Backslash');
  await eventually(layout, { left: 0, right: 301, top: true }, 'Ctrl+\\');
  await page.keyboard.press('Control+Slash');
  await eventually(layout, { left: 0, right: 0, top: true }, 'Ctrl+/');
  await page.keyboard.press('Control+Backslash');
  await page.keyboard.press('Control+Slash');
  await eventually(layout, { left: 256, right: 301, top: true }, 'both back');

  const { data } = await save(page);
  assert.match(sceneIn(data, 'Сцена').content, /Текст в фокусе/);
});

flow('focus mode can be left with the mouse (Exit Focus button)', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Текст</p>'))]));
  await expectShown(page, '#exitFocus', false);   // only focus mode has it
  await page.click('#editor');
  await page.keyboard.press('Control+End');
  await page.click('#btnFocus');
  await eventually(() => layoutOf(page), { left: 0, right: 0, top: false }, 'focus mode on');
  const area = await page.locator('#editorArea').boundingBox();
  // over the text the button stays out of the way (above the window)
  const exitBottom = () => page.locator('#exitFocus').evaluate(b => b.getBoundingClientRect().bottom);
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.waitForTimeout(300);   // past the button's slide transition
  assert.ok(await exitBottom() <= 0, 'the Exit Focus button covers the text');
  await page.mouse.move(area.x + area.width / 2, area.y + 2);   // the top edge reveals the exit button
  await page.locator('#exitFocus').click({ timeout: 3000 });
  await eventually(() => layoutOf(page), { left: 256, right: 301, top: true }, 'focus mode off');
  await expectShown(page, '#exitFocus', false);
  // the caret is still in the scene (ASCII: real key events, which go to the focused element)
  await page.keyboard.type(' more');
  await eventually(() => editorText(page), 'Текст more', 'typing right after the mouse exit');
});

flow('focus mode from the Markdown source view keeps typing in the source', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Текст</p>'))]));
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#mdEditor');
  await page.click('#mdEditor');
  await page.keyboard.press('Control+End');
  await page.click('#btnFocus');
  await eventually(() => layoutOf(page), { left: 0, right: 0, top: false }, 'focus mode on');
  await page.keyboard.type(' more');   // ASCII: real key events, which go to the focused element
  await eventually(() => page.inputValue('#mdEditor'), 'Текст more', 'typing in focus mode');
  await page.keyboard.press('Escape');
  await eventually(() => layoutOf(page), { left: 256, right: 301, top: true }, 'focus mode off');
});

async function seedRecoverable(page, text) {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('a', 'Сцена A', '<p>Начало</p>'), sc('b', 'Сцена B'))]));
  await typeAtEnd(page, text);
  await expectIndicator(page, 'Unsaved');
}
const backupHas = (page, text) => page.evaluate(t => Object.keys(localStorage).some(k => (localStorage.getItem(k) || '').includes(t)), text);

flow('recovery: the periodic backup of unsaved work is offered and restored after a reload', async page => {
  await seedRecoverable(page, ' и восстановленный текст');
  // the 10-second backup runs on its own while the novel is dirty
  await eventually(() => backupHas(page, 'восстановленный текст'), true, 'periodic backup written', 15000);
  await page.reload();
  await appReady(page);
  await expectShown(page, '#modalOverlay');
  await expectText(page, '#modalTitle', 'Recover unsaved work');
  await page.click('#modalOk');
  await expectShown(page, '#modalOverlay', false);
  await expectShown(page, '#emptyState', false);
  assert.deepEqual(await treeOutline(page), [['Глава', ['Сцена A', 'Сцена B']]]);
  await eventually(() => editorText(page), 'Начало и восстановленный текст', 'recovered text');
  await expectIndicator(page, 'Unsaved');   // recovered work is not on disk yet
  const { data } = await save(page);
  assert.match(sceneIn(data, 'Сцена A').content, /Начало и восстановленный текст/);

  // once saved there is nothing left to recover
  await page.reload();
  await appReady(page);
  await page.waitForTimeout(300);   // startup's recovery check runs right after the first render
  assert.equal(await isShown(page, '#modalOverlay'), false, 'no recovery offer after a save');
});

flow('recovery: Cancel keeps the start screen and the backup', async page => {
  await seedRecoverable(page, ' — несохранённое');
  await openSceneFromTree(page, 'Сцена B');   // switching scenes with unsaved work backs it up at once
  await eventually(() => backupHas(page, 'несохранённое'), true, 'backup on scene switch');
  await page.reload();
  await appReady(page);
  await expectText(page, '#modalTitle', 'Recover unsaved work');
  await page.click('#modalCancel');
  await expectShown(page, '#modalOverlay', false);
  await expectShown(page, '#emptyState');
  assert.deepEqual(await treeOutline(page), []);
  // declined, not discarded: offered again on the next start
  await page.reload();
  await appReady(page);
  await expectText(page, '#modalTitle', 'Recover unsaved work');
  await expectShown(page, '#modalOverlay');
});

flow('settings: a custom note type appears in the Add Note type list', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Герой нашёл ключ.</p>'))]));
  await openTool(page, 'settings');
  const typeRows = () => page.evaluate(() => [...document.querySelectorAll('#noteTypeList .nt-row')].map(r => [r.querySelector('.nt-icon').textContent, r.querySelector('.nt-name').textContent, r.querySelector('.nt-color').value]));
  assert.equal((await typeRows()).length, 5, 'five default types');
  await page.click('#btnAddNoteType');
  await page.locator('#noteTypeList .ntf-name').click();
  await page.keyboard.type('Сюжет');
  await page.locator('#noteTypeList .ntf-color').fill('#123456');
  await page.locator('#noteTypeList .ntf-icon').click();
  await page.keyboard.type('★');
  await page.locator('#noteTypeList .ntf-save').click();
  await eventually(async () => (await typeRows()).at(-1), ['★', 'Сюжет', '#123456'], 'custom type row');
  await expectIndicator(page, 'Unsaved');

  await page.click('#preferencesClose');
  await selectInEditor(page, 'ключ');
  await page.keyboard.press('Control+Shift+M');
  await expectShown(page, '#notePopup');
  assert.ok((await page.locator('#npType option').allTextContents()).includes('★ Сюжет'));
  await page.selectOption('#npType', { label: '★ Сюжет' });
  await page.click('#npContent');
  await page.keyboard.type('Откуда ключ?');
  await page.click('#npAdd');
  await openTool(page, 'notes');
  await eventually(() => page.locator('#noteList .nl-type').allTextContents().then(t => t.map(s => s.trim())), ['★ Сюжет'], 'note of the custom type');
  assert.ok((await page.locator('#noteFilters .filter-pill').allTextContents()).map(s => s.trim()).includes('★ Сюжет (1)'));
  const dotColor = await page.locator('#marginNotes .note-dot').evaluate(d => getComputedStyle(d).backgroundColor);
  assert.equal(dotColor, 'rgb(18, 52, 86)');

  const { data } = await save(page);
  assert.equal(data.settings.customNoteTypes.length, 1);
  const t = data.settings.customNoteTypes[0];
  assert.deepEqual([t.name, t.color, t.icon], ['Сюжет', '#123456', '★']);
  assert.equal(sceneIn(data, 'Сцена').notes[0].typeId, t.id);
});

flow('export menu: TXT, HTML and Markdown carry the text; notes export TXT and MD', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Глава первая', sc('s1', 'Утро', '<p>Он проснулся <b>рано</b> и <i>тихо</i> встал.</p>', {
      notes: [{ id: 'n1', typeId: 'fix', content: 'Уточнить время', selectedText: 'рано', startOffset: 12, endOffset: 16, createdAt: '2024-01-15T10:00:00Z' }]
    })),
    ch('c2', 'Глава вторая', sc('s2', 'Вечер', '<p>Наступил вечер.</p>'))
  ], { title: 'Повесть' }));
  await typeAtEnd(page, ' Конец сцены.');   // unsaved text is exported too

  const exportVia = async attr => {
    await page.click('#fileButton');
    await page.click('#btnExport');
    await expectShown(page, '#exportMenu');
    return downloadOf(page, () => page.click(`#exportMenu [${attr}]`));
  };
  const txt = await exportVia('data-export="txt"');
  assert.equal(txt.name, 'Повесть.txt');
  assert.match(txt.text, /^ГЛАВА ПЕРВАЯ\n\nОн проснулся рано и тихо встал\. Конец сцены\.\n\n\nГЛАВА ВТОРАЯ\n\nНаступил вечер\.$/);

  const html = await exportVia('data-export="html"');
  assert.equal(html.name, 'Повесть.html');
  assert.match(html.text, /^<!DOCTYPE html><html lang="ru">/);
  assert.match(html.text, /<h1>Глава первая<\/h1>[\s\S]*<h2>Утро<\/h2>[\s\S]*<b>рано<\/b>[\s\S]*<i>тихо<\/i>[\s\S]*Конец сцены\.[\s\S]*<h1>Глава вторая<\/h1>[\s\S]*<h2>Вечер<\/h2>[\s\S]*Наступил вечер\./);

  const md = await exportVia('data-export="md"');
  assert.equal(md.name, 'Повесть.md');
  assert.match(md.text, /^# Глава первая\n\n## Утро\n\nОн проснулся \*\*рано\*\* и \*тихо\* встал\. Конец сцены\.\n\n---\n\n# Глава вторая\n\n## Вечер\n\nНаступил вечер\.$/);

  const ntxt = await exportVia('data-export-notes="txt"');
  assert.equal(ntxt.name, 'Повесть-notes.txt');
  assert.match(ntxt.text, /^NOTES FOR: Глава первая › Утро\n─+\n\[Fix\] “рано” · Уточнить время \(.+\)/);

  const nmd = await exportVia('data-export-notes="md"');
  assert.equal(nmd.name, 'Повесть-notes.md');
  assert.match(nmd.text, /^# Notes\n\n## Глава первая › Утро\n\n- \*\*\[Fix\]\*\* “рано” · Уточнить время _\(.+\)_/);

  await expectIndicator(page, 'Unsaved');   // exporting is not saving
});

flow('Markdown edits retain rich blocks and paragraph boundaries on disk', async page => {
  const rich = '<p><u>Underline</u></p><ul><li>one</li><li>two</li></ul>' +
    '<blockquote><p>Quote</p></blockquote><p style="text-align: center;">* * *</p>' +
    '<p><img alt="map" src="data:image/png;base64,iVBORw0KGgo="></p>';
  await openFixture(page, novelOf([ch('c', 'Chapter', sc('s', 'Scene', rich + '<p>End.</p>'))]));
  const original = await editorHTML(page);
  await page.click('#btnMarkdownMode');
  await page.locator('#mdEditor').press('Control+End');
  await page.keyboard.type('!');
  const { data } = await save(page);
  assert.equal(sceneIn(data, 'Scene').content, original.replace('End.', 'End.!'));
  await page.click('#btnMarkdownMode');
  assert.equal(await editorHTML(page), sceneIn(data, 'Scene').content);
});

flow('typewriter keeps the visual caret centered without changing the saved scene', async page => {
  const content = Array.from({ length: 60 }, (_, i) => '<p>Line ' + i + '</p>').join('');
  await openFixture(page, novelOf([ch('c', 'Chapter', sc('s', 'Scene', content))]));
  await openTool(page, 'settings');
  await page.check('#typewriterToggle');
  await page.click('#preferencesClose');
  await page.locator('#editor p').nth(30).click();
  await eventually(() => page.evaluate(() => {
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    const s = document.querySelector('.editor-scroll').getBoundingClientRect();
    return CSS.highlights.has('typewriter-dim') && Math.abs((r.y + r.height / 2 - s.y) / s.height - 0.45) < 0.04;
  }), true, 'current line is centered');
  await expectIndicator(page, 'Saved');
  assert.equal((await save(page)).data.chapters[0].scenes[0].content, content);
});

flow('history across scenes and editor modes restores text, structure and the saved state', async page => {
  await openFixture(page, novelOf([ch('c', 'Chapter', sc('a', 'A', '<p>First</p>'), sc('b', 'B', '<p>Second</p>'))]));
  await typeAtEnd(page, ' edit');
  await openSceneFromTree(page, 'B');
  await openSceneFromTree(page, 'A');
  await page.locator('#editor').press('Control+z');
  assert.equal(await editorText(page), 'First');
  await expectIndicator(page, 'Saved');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await editorText(page), 'First edit');
  await page.click('#btnMarkdownMode');
  await page.locator('#mdEditor').press('Control+End');
  await page.keyboard.type(' **bold**');
  await page.click('#btnMarkdownMode');
  await page.locator('#editor').press('Control+z');
  assert.equal(await editorText(page), 'First edit');
  await page.keyboard.press('Control+Shift+z');
  assert.match(await editorHTML(page), /<b>bold<\/b>/);
  await save(page);
  await page.click('#btnAddChapter');
  await page.keyboard.press('Control+z');
  assert.equal((await treeOutline(page)).length, 1);
  await expectIndicator(page, 'Saved');
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await treeOutline(page)).length, 2);
  const { data } = await save(page);
  assert.match(sceneIn(data, 'A').content, /<b>bold<\/b>/);
  await openSceneFromTree(page, 'B');
  await typeAtEnd(page, ' other');
  await openSceneFromTree(page, 'A');
  await page.keyboard.press('Control+z');
  assert.equal(await editorText(page), 'Second');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await editorText(page), 'Second other');
});

flow('studio: recent novels resume a saved scene, themes persist without editing the novel', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('a','Утро'),sc('b','Вечер','<p>Закат</p>'))]));
  await page.click('#settingsButton');
  for (const id of ['forest','tide','rose','graphite','gold']) {
    await page.click(`#themeChoices [data-id="${id}"]`);
    for (const mode of ['light','dark']) {
      await page.selectOption('#themeMode', mode);
      assert.equal(await page.locator('html').getAttribute('data-theme'), id);
      assert.equal(await page.locator('html').getAttribute('data-mode'), mode);
    }
  }
  await page.click('#themeChoices [data-id=forest]');
  await page.keyboard.press('Escape');
  await page.click('#themeSwitch');
  await expectIndicator(page, 'Saved');
  await page.keyboard.press('Control+PageDown');
  await expectText(page, '.bc-scene', 'Вечер');
  await typeAtEnd(page, ' на море');
  await save(page);
  assert.match(await textOf(page, '#savedTime'), /\d+:\d+/);
  await page.click('#fileButton');
  await page.click('#homeButton');
  await page.reload();
  await page.locator('.recent').first().click({ timeout: 5000 });
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'forest');
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'light');
  await expectText(page, '.bc-scene', 'Вечер');
  assert.equal(await editorText(page), 'Закат на море');
});

flow('studio: inspector, board, outline, downloads and word targets share a scene', async page => {
  await page.click('#esNew');
  await page.fill('#synopsis', 'Выход в море');
  await page.fill('#sceneTarget', '1500');
  await page.click('#statusOptions button:nth-child(2)');
  assert.equal(await page.locator('#metaStatus').evaluate(el => el.value), 'review');
  await page.click('#btnCorkboard');
  assert.equal(await page.inputValue('.card-summary'), 'Выход в море');
  await page.dblclick('.card-summary');
  await page.fill('.card-summary', 'На рассвете');
  await page.click('#outlineToggle');
  assert.equal(await page.inputValue('td .card-summary'), 'На рассвете');
  assert.equal(await page.locator('#corkGrid th').count(), 6);
  assert.equal(await page.locator('#corkGrid input[type=number]').count(), 0);
  await page.fill('td .card-summary', 'На закате');
  const plan = await downloadOf(page, () => page.click('#outlineDownload'));
  assert.ok(plan.text.includes('На закате'));
  await page.click('#corkBack');
  assert.equal(await page.inputValue('#synopsis'), 'На закате');
  assert.equal(await page.inputValue('#sceneTarget'), '1500');
  await typeAtEnd(page, 'Один два три');
  await expectText(page, '#dailyWords', '+3');
  await page.keyboard.press('Control+z');
  await expectText(page, '#dailyWords', '0');
  await page.keyboard.press('Control+y');
  await expectText(page, '#dailyWords', '+3');
  await page.click('#goalsButton');
  await page.fill('#dailyTarget', '3');
  await page.click('#statisticsClose');
  const { data } = await save(page);
  const scene = data.chapters[0].scenes[0];
  assert.deepEqual([scene.target, scene.synopsis, scene.status], [1500, 'На закате', 'review']);
  assert.equal(data.settings.dailyTarget, 3);
  assert.deepEqual(Object.values(data.settings.history), [3]);
});

flow('studio: command and manuscript search, undoable replace across inline formatting and scenes', async page => {
  const first = '<p>Ми<b>р</b> и <u>мирный</u></p><p>Ми</p><p>р</p>';
  const last = '<ul><li>Мир</li><li>мир</li></ul>';
  await openFixture(page, novelOf([ch('c','Война',sc('a','Пролог',first),sc('b','Финал',last))]));
  await page.keyboard.press('Control+k');
  await page.fill('#commandQuery', 'финал');
  await page.keyboard.press('Enter');
  await expectText(page, '.bc-scene', 'Финал');
  await page.keyboard.press('Control+k');
  await page.fill('#commandQuery', 'мирный');
  await page.keyboard.press('Enter');
  await expectText(page, '.bc-scene', 'Пролог');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'мирный');
  await page.keyboard.press('Control+h');
  await page.fill('#commandQuery', 'мир');
  await page.check('#wholeWord');
  await page.check('#everywhere');
  await expectText(page, '#matchCount', 'Matches • 3');
  await page.fill('#replacement', '<дом>');
  await page.click('#replaceAll');
  await expectIndicator(page, 'Unsaved');
  const edited = await save(page);
  assert.match(sceneIn(edited.data, 'Пролог').content, /&lt;дом&gt;.*<u>мирный<\/u>/);
  assert.equal(sceneIn(edited.data, 'Финал').content, '<ul><li>&lt;дом&gt;</li><li>&lt;дом&gt;</li></ul>');
  await page.keyboard.press('Control+z');
  const restored = await save(page);
  assert.deepEqual(scenesOf(restored.data).map(s => s.content), [first, last]);
});

flow('studio: a dropped file respects unsaved work, and a selection opens the note toolbar', async page => {
  await page.keyboard.press('Control+n');
  await typeAtEnd(page, 'На старом маяке');
  const drop = () => page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['{"title":"Storm"}'], 'storm.novel'));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer }));
  });
  await drop();
  await page.click('#modalCancel');
  await selectInEditor(page, 'маяке');
  await page.click('#fmtNote');
  await page.fill('#npContent', 'Название');
  await page.click('#npAdd');
  await page.click('#tab-notes');
  await expectText(page, '.nl-body', 'Название');
  await drop();
  await page.click('#modalOk');
  await expectText(page, '#novelTitle', 'Storm');
});

flow('Markdown keeps spaces in an unwrapped first paragraph containing adjacent inline styles', async page => {
  const line = 'До <b>порта</b> <i>две</i> мили.';
  await openFixture(page, novelOf([ch('c', 'Chapter', sc('s', 'Scene', line + '<p>End.</p>'))]));
  await page.click('#btnMarkdownMode');
  assert.equal(await page.inputValue('#mdEditor'), 'До **порта** *две* мили.\n\nEnd.');
  await page.locator('#mdEditor').press('Control+End');
  await page.keyboard.type('!');
  const { data } = await save(page);
  assert.equal(sceneIn(data, 'Scene').content, '<p>' + line + '</p><p>End.!</p>');
});

flow('replace changes the match chosen with the arrow keys', async page => {
  await openFixture(page, novelOf([ch('c', 'Chapter', sc('s', 'Scene', '<p>Там и там</p>'))]));
  await page.keyboard.press('Control+h');
  await page.fill('#commandQuery', 'там');
  await page.keyboard.press('ArrowDown');
  await page.fill('#replacement', 'здесь');
  await page.click('#replaceOne');
  assert.equal(await editorHTML(page), '<p>Там и здесь</p>');
});

flow('keyboard tree navigation resumes the last scene without saving an edit', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('a','Утро'),sc('b','Вечер','<p>Закат</p>'))]));
  await page.locator('.tree-scene.active').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expectText(page, '.bc-scene', 'Вечер');
  await expectIndicator(page, 'Saved');
  await page.click('#fileButton');
  await page.click('#homeButton');
  await page.locator('.recent').first().click();
  await expectText(page, '.bc-scene', 'Вечер');
  await page.locator('.tree-scene.active').focus();
  await page.keyboard.press('Alt+ArrowUp');
  assert.deepEqual(await treeOutline(page), [['День', ['Вечер', 'Утро']]]);
  await page.keyboard.press('F2');
  await page.fill('#modalInput', 'Сумерки');
  await page.keyboard.press('Enter');
  await expectText(page, '.bc-scene', 'Сумерки');
});

flow('a palette jump by scene title hands the next key to the visible editor', async page => {
  await openFixture(page, novelOf([ch('c', 'Chapter', sc('a', 'Morning'), sc('b', 'Evening'))]));
  for (const id of ['editor', 'mdEditor']) {
    if (id === 'mdEditor') await page.click('#btnMarkdownMode');
    await page.locator('#' + id).focus();
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), id);
    await page.keyboard.press('Control+k');
    await page.fill('#commandQuery', id === 'editor' ? 'Evening' : 'Morning');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), id);
    await page.keyboard.type('Next');
    assert.equal(id === 'editor' ? await editorText(page) : await page.inputValue('#mdEditor'), 'Next');
  }
});

flow('studio: file search, direct scene choices, keyboard navigation and cancellation', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('a','Река','<p>А — Б</p>'))]));
  assert.deepEqual(await page.locator('#rail > button').evaluateAll(nodes => nodes.slice(0, 5).map(b => b.id)),
    ['corkBack', 'navNotes', 'navPeople', 'btnCorkboard', 'navMap']);
  await page.click('#fileButton');
  await page.fill('#fileSearch', 'export');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expectShown(page, '#exportMenu');
  await page.keyboard.press('Escape');
  await expectShown(page, '#fileMenu');
  await expectShown(page, '#exportMenu', false);
  await page.fill('#fileSearch', 'settings');
  await page.keyboard.press('Enter');
  await expectShown(page, '#preferences');
  await page.keyboard.press('Escape');
  await page.click('#metaStatus');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expectIndicator(page, 'Saved');
  await page.click('#metaTime');
  assert.equal(await page.locator('#scenePicker input').count(), 0);
  assert.equal(await page.getByRole('option').count(), 7);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'sceneChoices');
  await page.keyboard.press('End');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expectText(page, '#sideTime', 'Night');
  await page.click('#sideTime');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expectText(page, '#metaTime', 'Dawn');
  const {data} = await save(page);
  assert.match(scenesOf(data)[0].content, /А — Б/);
  assert.equal(scenesOf(data)[0].status, 'draft');
});

flow('studio: panel widths and hidden goal persist locally without editing the book', async page => {
  await openFixture(page, novelOf([ch('c', 'День', sc('a', 'Утро'))]));
  await expectShown(page, '#goalsButton');
  await page.click('#settingsButton');
  await page.uncheck('#showGoal');
  await page.keyboard.press('Escape');
  await expectShown(page, '#goalsButton', false);
  await page.click('#statsButton');
  await expectShown(page, '#statistics');
  await page.keyboard.press('Escape');
  const sizes = [];
  for (const [id, delta] of [['left', 90], ['right', -70]]) {
    const grip = page.locator('#' + id + 'Panel .panel-grip');
    const start = pt(await grip.boundingBox());
    await drag(page, start, { ...start, x: start.x + delta });
    const moved = pt(await grip.boundingBox()).x;
    assert.ok(Math.abs(moved - start.x - delta) <= 1);
    sizes.push({grip, moved, start});
  }
  await expectIndicator(page, 'Saved');
  await page.reload();
  await page.locator('.recent').first().click({ timeout: 5000 });
  await expectShown(page, '#goalsButton', false);
  for (const {grip, moved, start} of sizes) {
    assert.ok(Math.abs(moved - pt(await grip.boundingBox()).x) <= 1);
    await grip.dblclick();
    assert.ok(Math.abs(start.x - pt(await grip.boundingBox()).x) <= 1);
  }
  await page.click('#settingsButton');
  assert.equal(await page.isChecked('#showGoal'), false);
  await page.check('#showGoal');
  await page.keyboard.press('Escape');
  await expectShown(page, '#goalsButton');
});

flow('corkboard: a dragged synopsis follows the pointer, only a double click unlocks it', async page => {
  await openFixture(page, novelOf([
    ch('c1','Утро',sc('a','Парк','',{synopsis:'Шум реки'}),sc('b','Мост')),
    ch('c2','Вечер',sc('d','Закат'),sc('e','Сумерки'))
  ]));
  await page.click('#btnCorkboard');
  const card = id => page.locator('#corkGrid .cork-card[data-scene-id=' + id + ']');
  const summary = card('a').locator('.card-summary');
  const start = pt(await summary.boundingBox(), .4, .3);
  const original = await card('a').boundingBox();
  const target = await card('d').boundingBox();
  const next = await card('e').boundingBox();
  const x = (target.x + target.width + next.x) / 2;
  const y = target.y + target.height / 2;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(x, y, {steps: 10});
  const copy = await page.locator('.cork-floating').boundingBox();
  assert.ok(Math.abs(copy.x - original.x - x + start.x) <= 1);
  assert.ok(Math.abs(copy.y - original.y - y + start.y) <= 1);
  await page.mouse.up();
  await expectShown(page, '#corkboard');
  assert.equal(await page.locator('.cork-floating, #corkGrid textarea:read-write').count(), 0);
  await summary.click();
  assert.equal(await summary.isEditable(), false);
  await summary.dblclick();
  await summary.fill('Река — серебро');
  await page.keyboard.press('Escape');
  await expectShown(page, '#corkboard');
  assert.equal(await summary.isEditable(), false);
  const back = pt(await summary.boundingBox());
  await page.mouse.move(back.x, back.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y, {steps: 8});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expectShown(page, '#corkboard');
  await card('a').locator('.cc-title').dblclick();
  await expectShown(page, '#corkboard', false);
  const { data } = await save(page);
  assert.deepEqual(outline(data), [['Утро', ['Мост']], ['Вечер', ['Закат', 'Парк', 'Сумерки']]]);
  assert.equal(sceneIn(data, 'Парк').synopsis, 'Река — серебро');
});

flow('world map: edit by double clicking list entries, only show details on the canvas', async page => {
  await openFixture(page, novelOf([ch('c', 'День', sc('a', 'Двор', '', {location:'l'}))], {
    locations: [{id:'l', name:'Дом', type:'city', pinColor:'red;display:none'}]
  }));
  await page.click('#navMap');
  const dot = page.locator('.mlr-dot');
  await dot.click();
  await expectShown(page, '#pinEditor', false);
  await page.dblclick('.mlr-name');
  assert.equal(await page.inputValue('#pinHex'), '#4a90d9');
  await page.click('#pinSwatches button:nth-child(3)');
  await page.keyboard.press('Escape');
  await expectShown(page, '#mapOverlay');
  await expectIndicator(page, 'Saved');
  await page.locator('.mlr-location').press('Enter');
  await page.fill('#pinHex', '#AB12CD');
  await page.fill('#pinName', 'Старый дом');
  await page.click('#pinSave');
  await expectText(page, '.mlr-name', 'Старый дом');
  await page.click('.mlr-place');
  const [pin] = await findPins(page, ['#ab12cd']);
  assert.ok(pin);
  await page.mouse.click(pin.x, pin.y);
  await expectShown(page, '#mapDetails');
  await page.mouse.dblclick(pin.x, pin.y);
  await expectShown(page, '#pinEditor', false);
  await expectShown(page, '#mapDetails');
  await page.dblclick('.mlr-name');
  await expectShown(page, '#pinEditor');
  assert.equal(await page.inputValue('#pinColor'), '#ab12cd');
  await page.click('#pinSwatches button:nth-child(3)');
  await page.click('#pinSave');
  assert.ok((await findPins(page, ['#5cb85c']))[0]);
  await page.keyboard.press('Escape');
  await expectText(page, '#metaLoc', 'Старый дом');
  const {data} = await save(page);
  assert.equal(data.locations[0].pinColor, '#5cb85c');
  const placed = data.settings.worldMap.locations.l;
  assert.deepEqual([placed.x, placed.y], [.5, .5]);
  await page.reload();
  await openFixture(page, data, 'pin.novel');
  await page.click('#navMap');
  await dot.dblclick();
  assert.equal(await page.inputValue('#pinHex'), '#5cb85c');
  await page.click('#pinDefault');
  await page.click('#pinSave');
  assert.ok((await findPins(page, ['#4a90d9']))[0]);
  await page.keyboard.press('Escape');
  const reset = (await save(page)).data;
  assert.equal(reset.locations[0].pinColor, undefined);
  assert.deepEqual(reset.settings.worldMap.locations.l, placed);
});

flow('PNG: map and graph ask for a destination, cancellation never starts a download', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('a','Река'))], {title: 'Море: остров'}));
  const downloads = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.evaluate(() => {
    window.writes = [];
    window.showSaveFilePicker = async options => {
      window.suggestion = options.suggestedName;
      if (window.cancelPick) throw new DOMException('Cancel', 'AbortError');
      return { createWritable: async () => ({
        write: async blob => window.writes.push([...new Uint8Array(await blob.slice(0, 8).arrayBuffer())]),
        close: async () => window.writes.push('closed')
      }) };
    };
  });
  const result = () => page.evaluate(() => [window.suggestion, window.writes]);
  const png = [[137,80,78,71,13,10,26,10], 'closed'];
  await page.click('#navMap');
  await page.click('#mapExport');
  await eventually(result, ['Море_ остров-map.png', png], 'the chosen map file contains PNG bytes');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+g');
  await page.evaluate(() => { window.cancelPick = true; });
  await page.click('#graphExport');
  await eventually(result, ['Море_ остров-graph.png', png], 'cancelled graph did not write');
  await page.evaluate(() => { window.cancelPick = false; });
  await page.click('#graphExport');
  await eventually(result, ['Море_ остров-graph.png', [...png, ...png]], 'the graph uses the same picker');
  await page.evaluate(() => { window.showSaveFilePicker = undefined; });
  await page.click('#graphExport');
  await expectShown(page, '#modalOverlay');
  await page.click('#modalCancel');
  assert.deepEqual(downloads, []);
  await page.click('#graphExport');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#modalOk')]);
  assert.deepEqual([...(await readFile(await file.path())).subarray(0, 8)], png[0]);
  assert.equal(downloads.length, 1);
});

flow('typewriter padding never shifts a margin dot away from its annotated line', async page => {
  const note = { id: 'n', typeId: 'fix', content: 'Проверить', selectedText: 'Река', startOffset: 0, endOffset: 4 };
  await openFixture(page, novelOf([ch('c','День',sc('a','Мост','<p>Река у моста.</p>',{notes:[note]}))]));
  const aligned = () => page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#editor p'));
    const line = range.getBoundingClientRect();
    const dot = document.querySelector('.note-dot')?.getBoundingClientRect();
    return !!dot && dot.top >= line.top - 2 && dot.top <= line.bottom;
  });
  await eventually(aligned, true, 'initial dot');
  for (const enabled of [true, false]) {
    await page.click('#settingsButton');
    await page.setChecked('#typewriterToggle', enabled);
    await page.click('#preferencesClose');
    await eventually(aligned, true, 'dot follows typewriter padding ' + enabled);
  }
  await expectIndicator(page, 'Saved');
});

flow('world map: cancelling a route or rejecting equal endpoints leaves the file unchanged', async page => {
  const book = novelOf([ch('c','День',sc('a','Река'))], {
    locations: [{id:'a',name:'А',type:'city'}, {id:'b',name:'Б',type:'natural'}],
    settings: {worldMap: { locations:{a:{x:.25,y:.5}, b:{x:.75,y:.5}} }}
  });
  await openFixture(page, book);
  await page.click('#navMap');
  await expectShown(page, '#mapEmptyHint', false);
  const [a, b] = await findPins(page, ['#4a90d9','#5cb85c']);
  assert.ok(a && b);
  const begin = async () => {
    await page.click('#mapAddRoute');
    await page.mouse.click(a.x,a.y);
    await page.mouse.click(b.x,b.y);
    await expectShown(page, '#routeOverlay');
  };
  await begin();
  await page.fill('#rfName','Черновик');
  await page.keyboard.press('Escape');
  await expectIndicator(page, 'Saved');
  await begin();
  await page.fill('#rfName','Берег');
  await page.click('#rfSave');
  await page.keyboard.press('Escape');
  const routes = (await save(page)).data.settings.worldMap.routes;
  assert.equal(routes.length, 1);
  assert.equal(routes[0].name, 'Берег');
  await page.click('#navMap');
  const box = await page.locator('#mapCanvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 11);
  await expectShown(page, '#routeOverlay');
  await page.fill('#rfName','Отменённая правка');
  await page.selectOption('#rfTo', 'a');
  await page.click('#rfSave');
  await expectShown(page, '#routeOverlay');
  await page.click('#rfCancel');
  await page.click('#mapClose');
  assert.deepEqual((await save(page)).data.settings.worldMap.routes, routes);
});

flow('world map: the list survives drawing mode, a hidden pin cannot be dragged, Esc drops a pending drag', async page => {
  await page.setViewportSize({width:1100,height:600});
  await openFixture(page, novelOf([ch('c','День',sc('a','Река'))], {
    locations: Array.from({length:10}, (_,i) => ({id:'l'+i,name:'Берег '+i,type:'city'}))
  }));
  await page.click('#navMap');
  await expectShown(page, '#mapEmptyHint');
  await page.locator('.mlr-place').first().click();
  await expectShown(page, '#mapEmptyHint', false);
  await page.click('#mapAddLayer');
  await page.click('.ml-draw');
  assert.ok((await page.locator('#mapLocList').boundingBox()).height >= 100);
  await page.click('.ml-draw');
  const [p] = await findPins(page, ['#4a90d9']);
  const toggle = page.locator('#mapLayerList .base .ml-eye').nth(1);
  await toggle.click();
  await page.mouse.click(p.x, p.y);
  await expectShown(page, '#mapDetails', false);
  await toggle.click();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x+80, p.y+40, {steps: 4});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.click('#navMap');
  await page.mouse.move(p.x+110, p.y+90);
  await page.click('#mapClose');
  const pin = (await save(page)).data.settings.worldMap.locations.l0;
  assert.deepEqual([pin.x,pin.y], [.5,.5]);
});

flow('world map: a broken background fails without erasing a valid one, malformed drawings stay editable', async page => {
  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>';
  await openFixture(page, novelOf([ch('c','День',sc('a','Река'))], {
    settings:{worldMap:{backgroundImage:image, layers:[null, {drawings:[null,{tool:'pen',points:[null,{x:20,y:10}]}]}], routes:[null]}}
  }));
  await page.click('#navMap');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.click('#mapUpload')]);
  await picker.setFiles({ name:'broken.png', mimeType:'image/png', buffer:Buffer.from('bad') });
  await page.getByText('Unable to read the image.', {exact:false}).waitFor({timeout:3000});
  await page.click('#mapClose');
  await expectIndicator(page, 'Saved');
  const map = (await save(page)).data.settings.worldMap;
  assert.equal(map.backgroundImage, image);
  assert.deepEqual(map.layers[0].drawings[0].points, [{x:20,y:10}]);
});

flow('world map: automatic placement leaves earlier pins reachable and details clear of the label', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('s','Море'))], {
    locations: [
      {id:'a',name:'Маяк на Чаячьей скале',type:'city'},
      {id:'b',name:'Лес',type:'natural'},
      {id:'c',name:'Солтмер',type:'other'}
    ]
  }));
  await page.click('#navMap');
  await page.locator('.mlr-place').first().click();
  await page.locator('.mlr-place').first().click();
  await page.click('#mapPlaceAll');
  const pins = await findPins(page, ['#4a90d9','#5cb85c','#8f887c']);
  assert.ok(pins.every(Boolean), 'all three pins are visible');
  for (const [i,p] of pins.entries()) {
    await page.mouse.click(p.x, p.y);
    await expectText(page, '.md-name', ['Маяк на Чаячьей скале', 'Лес', 'Солтмер'][i]);
    const card = await page.locator('#mapDetails').boundingBox();
    assert.ok(card.y > p.y + 32 || card.y + card.height < p.y - 10 ||
      card.x > p.x + 82 || card.x + card.width < p.x - 82, 'details clear the label');
    await page.click('.md-x');
  }
});
