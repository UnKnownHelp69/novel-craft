/* Exercise the editor through ordinary user actions and the saved .novel file. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { launchChromium, openNovel, serveApp, writeTempNovel } from './support.mjs';

let browser, server;
test.before(async () => {
  browser = await launchChromium();
  server = await serveApp({ csp: true });
});
test.after(async () => {
  await browser?.close();
  await server?.close();
});

async function openScene(t, content, notes = []) {
  const page = await browser.newPage({ locale: 'en-US' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(server.url);
  await openNovel(page, await writeTempNovel('draft.novel', {
    title: 'Novel', chapters: [{ title: 'Chapter', scenes: [{ title: 'Scene', content, notes }] }]
  }));
  return page;
}

async function saveScene(page) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  return JSON.parse(await readFile(await file.path(), 'utf8')).chapters[0].scenes[0];
}

const river = { id: 'river', typeId: 'fix', selectedText: 'Река', startOffset: 4, endOffset: 8, content: 'Проверить' };

test('deleting the entire Markdown source of a scene without cached Markdown is a real edit', async t => {
  const page = await openScene(t, '<p>Текст</p>');
  await page.click('#btnMarkdownMode');
  assert.equal(await page.inputValue('#mdEditor'), 'Текст');
  assert.equal(await page.textContent('#saveIndicator'), 'Saved');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  assert.equal(await page.inputValue('#mdEditor'), '');
  assert.equal(await page.textContent('#saveIndicator'), 'Unsaved');
  await page.keyboard.press('Control+z');
  assert.equal(await page.inputValue('#mdEditor'), 'Текст');
  assert.equal(await page.textContent('#saveIndicator'), 'Saved');
});

test('a note at the first character of a paragraph belongs on that line', async t => {
  const page = await openScene(t, '<p>Мост</p><p><b>Река</b></p>', [river]);
  const dot = await page.locator('.note-dot').boundingBox();
  const word = await page.locator('#editor b').boundingBox();
  assert.ok(dot.y >= word.y - 2 && dot.y < word.y + word.height, 'marker follows the annotated word');
});

test('saving from Markdown writes note offsets in the rendered text, including inline styles', async t => {
  const page = await openScene(t, '<p>Мост</p><p>Река</p>', [river]);
  await page.click('#btnMarkdownMode');
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('**Тихий** ');
  const { notes } = await saveScene(page);
  assert.deepEqual([notes[0].startOffset, notes[0].endOffset], [10, 14]);
});

test('auto-resolving a note after an edit updates the inspector immediately', async t => {
  const page = await openScene(t, '<p>МостРека</p>', [river]);
  await page.click('#settingsButton');
  await page.check('#autoResolveEdit');
  await page.click('#preferencesClose');
  await page.click('#tab-notes');
  await page.click('#editor');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('МостПоле');
  assert.equal(await page.textContent('#noteCount'), '');
  assert.equal(await page.locator('.note-lcard').count(), 0);
  assert.equal((await saveScene(page)).notes[0].resolved, true);
});

test('deleting the only space between differently formatted words must prompt to save', async t => {
  const page = await openScene(t, '<p><i>Над</i> <b>рекой</b></p>');
  await page.locator('#editor').evaluate(el => {
    el.focus();
    getSelection().collapse(el.querySelector('p').childNodes[1], 1);
  });
  await page.keyboard.press('Backspace');
  assert.equal(await page.textContent('#editor'), 'Надрекой');
  assert.equal(await page.textContent('#saveIndicator'), 'Unsaved');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor'), 'Над рекой');
});

test('a replaced phrase loses its highlight and regains it on undo', async t => {
  const page = await openScene(t, '<p>МостРека</p>', [river]);
  const highlighted = () => page.evaluate(() => [...(CSS.highlights.get('note-fix') || [])].map(String));
  assert.deepEqual(await highlighted(), ['Река']);
  await page.keyboard.press('Control+h');
  await page.fill('#commandQuery', 'Река');
  await page.fill('#replacement', 'Поле');
  await page.click('#replaceOne');
  assert.equal(await page.textContent('#editor'), 'МостПоле');
  assert.deepEqual(await highlighted(), []);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await highlighted(), ['Река']);
});
