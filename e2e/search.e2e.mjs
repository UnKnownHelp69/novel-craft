import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchChromium, openNovel, serveApp, writeTempNovel } from './support.mjs';

let server, browser;
test.before(async () => {
  server = await serveApp({ csp: true });
  browser = await launchChromium();
});
test.after(async () => {
  await browser?.close();
  await server?.close();
});

async function searchPage(t, content = '<p>Здесь.</p>') {
  const page = await browser.newPage({ locale: 'en-US' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(server.url);
  await openNovel(page, await writeTempNovel('search.novel', {
    title: 'Search', chapters: [
      { title: 'Берег', scenes: [{ title: 'Утро', content }] },
      { title: 'Порт', collapsed: true, scenes: [
        { title: 'Утро', content: '<p>Ут<b>ро</b> у причала.</p>' },
        { title: 'Развязка', content: '<p>А потом вечер.</p>' }
      ] }
    ]
  }));
  return page;
}

test('Find includes titles, identifies same-named scenes and only edits manuscript matches', async t => {
  const page = await searchPage(t);
  await page.keyboard.press('Control+f');
  await page.fill('#commandQuery', 'утро');
  assert.equal(await page.isChecked('#everywhere'), true);
  assert.deepEqual(await page.locator('#results mark').allTextContents(), ['Утро', 'Утро', 'Утро']);
  assert.deepEqual(await page.locator('#results small').allTextContents(), ['Берег', 'Порт', 'Порт · Утро']);
  assert.equal(await page.isDisabled('#replaceOne'), true);
  await page.fill('#replacement', 'Вечер');
  await page.click('#replaceAll');
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const { chapters } = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.deepEqual(chapters.map(c => c.scenes[0].title), ['Утро', 'Утро']);
  assert.match(chapters[1].scenes[0].content, /Вечер/);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+f');
  await page.fill('#commandQuery', 'Порт');
  assert.equal(await page.isDisabled('#replaceAll'), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.isVisible('.tree-scene.active'), true);
  assert.equal(await page.textContent('#editor'), 'Утро у причала.');
});

test('results after the first hundred are reachable and replace targets the chosen occurrence', async t => {
  const page = await searchPage(t, '<p>' + 'мир '.repeat(103) + '</p>');
  await page.keyboard.press('Control+h');
  assert.equal(await page.isChecked('#everywhere'), false);
  await page.fill('#commandQuery', 'мир');
  assert.equal(await page.locator('#results button').count(), 100);
  await page.click('#resultPages button:last-child');
  assert.equal(await page.locator('#results button').count(), 3);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#results .active').getAttribute('data-match'), '99');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.fill('#replacement', 'дом');
  await page.click('#replaceOne');
  assert.equal(await page.textContent('#editor'), 'мир '.repeat(101) + 'дом мир ');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'дом');
});

test('palette abbreviations and manuscript jumps preserve fresh edits in both writing modes', async t => {
  const page = await searchPage(t);
  await page.fill('#editor', 'Перемена погоды.');
  await page.keyboard.press('Control+k');
  await page.fill('#commandQuery', 'рзвзк');
  await page.keyboard.press('Enter');
  assert.equal(await page.textContent('.bc-scene'), 'Развязка');
  await page.click('#btnMarkdownMode');
  await page.fill('#mdEditor', 'Снег **растаял**.');
  await page.keyboard.press('Control+f');
  await page.fill('#commandQuery', 'погоды');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'погоды');
  await page.keyboard.press('Control+k');
  await page.fill('#commandQuery', 'растаял');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'растаял');
  assert.equal(await page.textContent('#editor'), 'Снег растаял.');
});

test('command palette opens interface language and exports EPUB', async t => {
  const page = await searchPage(t);
  await page.keyboard.press('Control+k');
  await page.fill('#commandQuery', 'Interface language');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'uiLanguage');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.fill('#commandQuery', 'epub');
  const [book] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  assert.match(book.suggestedFilename(), /\.epub$/);
});

test('bulk replacement treats dollars and brackets literally beyond the displayed page', async t => {
  const page = await searchPage(t, '<p>' + 'sun '.repeat(500) + '</p><p>s<b>un</b></p>');
  await page.keyboard.press('Control+h');
  await page.fill('#commandQuery', 'sun');
  await page.fill('#replacement', '<$&>');
  await page.click('#replaceAll');
  assert.equal(await page.textContent('#editor'), '<$&> '.repeat(500) + '<$&>');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor'), 'sun '.repeat(500) + 'sun');
  assert.equal(await page.textContent('#editor b'), 'un');
});

test('undo in the native menu cannot change which occurrence Replace will edit', async t => {
  const page = await browser.newPage({ locale: 'en-US' });
  t.after(() => page.close());
  await page.addInitScript(() => {
    window.isTauri = true;
    const callbacks = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: callback => callbacks.push(callback) - 1,
      async invoke(cmd, args) {
        if (cmd === 'plugin:event|listen' && args.event === 'menu') window.menuEvent = callbacks[args.handler];
        if (cmd === 'take_requested_book') return '/book.novel';
        if (cmd === 'read_novel') return {
          content: JSON.stringify({ title: 'Book', chapters: [{ scenes: [{ content: '<p>box one, box two</p>' }] }] }),
          revision: 'original'
        };
        return null;
      }
    };
  });
  await page.goto(server.url);
  await page.waitForFunction(() => window.menuEvent && document.querySelector('#editor').textContent === 'box one, box two',
    null, { timeout: 5000 });
  await page.fill('#editor', 'box two');
  await page.keyboard.press('Control+h');
  await page.fill('#commandQuery', 'box');
  await page.focus('#replacement');
  await page.keyboard.type('chest');
  const menu = payload => page.evaluate(payload => window.menuEvent({ payload }), payload);
  await menu('undo');
  assert.equal(await page.inputValue('#replacement'), '');
  await menu('redo');
  assert.equal(await page.inputValue('#replacement'), 'chest');
  await page.focus('#replaceOne');
  await menu('undo');
  await page.keyboard.press('Control+z');
  const blocked = await page.evaluate(() => !document.activeElement.dispatchEvent(new InputEvent('beforeinput',
    { bubbles: true, cancelable: true, inputType: 'historyUndo' })));
  assert.equal(blocked, true);
  assert.equal(await page.textContent('#editor'), 'box two');
  await page.click('#replaceOne');
  assert.equal(await page.textContent('#editor'), 'chest two');
  await menu('undo');
  assert.equal(await page.textContent('#editor'), 'box two');
});
