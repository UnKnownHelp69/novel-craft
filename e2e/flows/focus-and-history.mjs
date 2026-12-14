import assert from 'node:assert/strict';
import {
  layoutOf, flow, eventually, expectIndicator, expectShown, sc, ch, novelOf,
  openFixture, save, sceneIn, treeOutline, openSceneFromTree, editorText, editorHTML,
  typeAtEnd, openTool
} from './harness.mjs';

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
