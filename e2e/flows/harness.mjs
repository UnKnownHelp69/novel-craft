import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { launchChromium, serveApp, writeTempNovel, openNovel } from '../support.mjs';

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
  const r = await page.evaluate(async t => {
    const ed = document.getElementById('editor');
    // Lay out the newly opened scene and wait for its fonts before measuring
    // glyphs. A font swap mid-drag changes which characters the mouse crosses.
    ed.getBoundingClientRect();
    await document.fonts.ready;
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


/* What of the frame is on screen: side-panel widths (a collapsed panel keeps only its 1px
   border, reported as 0) and whether the top bar is in view. */
const layoutOf = page => page.evaluate(() => {
  const w = id => { const r = document.getElementById(id).getBoundingClientRect().width; return r > 1 ? Math.round(r) : 0; };
  return { left: w('leftPanel'), right: w('rightPanel'), top: document.getElementById('topbar').getBoundingClientRect().bottom > 1 };
});

export {
  layoutOf,
  activeScene, answerPrompt, appReady, breadcrumb, ch, chapterRow, confirmModal,
  contextMenu, downloadOf, drag, editorHTML, editorText, eventually, expectIndicator,
  expectShown, expectText, fieldAfter, flow, indicator, isShown, novelOf,
  openFixture, openSceneFromTree, openTool, outline, pt, save, sc,
  sceneIn, sceneRow, scenesOf, selectInEditor, textOf, treeNumbers, treeOutline,
  typeAtEnd
};
