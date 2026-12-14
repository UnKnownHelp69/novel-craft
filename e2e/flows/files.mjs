import assert from 'node:assert/strict';
import { writeTempNovel } from '../support.mjs';
import {
  flow, eventually, expectText, indicator, expectIndicator, expectShown, sc,
  ch, novelOf, openFixture, save, sceneIn, treeOutline, activeScene,
  breadcrumb, openSceneFromTree, editorText, editorHTML, typeAtEnd, confirmModal
} from './harness.mjs';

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
