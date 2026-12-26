import assert from 'node:assert/strict';
import {
  appReady, flow, eventually, expectText, expectIndicator, isShown, expectShown,
  sc, ch, novelOf, openFixture, downloadOf, save, sceneIn,
  outline, treeOutline, openSceneFromTree, editorText, editorHTML, typeAtEnd, selectInEditor,
  answerPrompt, openTool, pt, drag
} from './harness.mjs';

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

flow('compile: a partial outline follows the selection without leaking other scenes or chapter spoilers', async page => {
  const chapter = ch('c', 'Chapter', sc('a', 'First', '<p>Private prose</p>', { synopsis: 'Selected summary' }),
    sc('b', 'Secret', '<p>Secret prose</p>', { synopsis: 'Omitted summary' }));
  await openFixture(page, novelOf([{ ...chapter, synopsis: 'Spoiler' }]));
  await page.click('#btnCompile');
  await page.locator('#compOrder .co-scene .co-x').last().click();
  await page.locator('#compOrder .co-title').dblclick();
  await answerPrompt(page, 'Renamed', 'Rename in compilation');
  for (const [kind, suffix] of [['outline', 'md'], ['outlineTxt', 'txt']]) {
    await page.click('#compExportBtn');
    const { name, text } = await downloadOf(page, () => page.click('#compExportMenu [data-comp-export="' + kind + '"]'));
    assert.ok(name.endsWith('-outline.' + suffix));
    assert.match(text, /Chapter[\s\S]*Renamed[\s\S]*Selected summary/);
    assert.doesNotMatch(text, /First|Spoiler|Omitted|Private|Secret/);
  }
});
