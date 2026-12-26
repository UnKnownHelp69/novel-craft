import assert from 'node:assert/strict';
import {
  flow, textOf, expectText, expectIndicator, expectShown, sc, ch,
  novelOf, openFixture, downloadOf, save, scenesOf, sceneIn, outline,
  treeOutline, editorText, editorHTML, typeAtEnd, selectInEditor, pt, drag
} from './harness.mjs';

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
  await page.selectOption('#goalUnit', 'chars');
  await page.fill('#wordTarget', '1');
  await page.locator('#wordTarget').blur();
  await page.selectOption('#goalUnit', 'sheets');
  assert.equal(await page.inputValue('#wordTarget'), '0.000025');
  await page.selectOption('#goalUnit', 'words');
  await page.click('#statisticsClose');
  const { data } = await save(page);
  const scene = data.chapters[0].scenes[0];
  assert.deepEqual([scene.target, scene.synopsis, scene.status], [1500, 'На закате', 'review']);
  assert.equal(data.settings.dailyTarget, 3);
  assert.equal(data.settings.characterGoal, 1);
  assert.equal(await page.locator('#dailyProgress').evaluate(el => el.style.getPropertyValue('--progress')), '1turn');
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
