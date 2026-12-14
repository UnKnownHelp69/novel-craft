import assert from 'node:assert/strict';
import {
  flow, eventually, expectText, indicator, expectIndicator, expectShown, sc,
  ch, novelOf, openFixture, save, scenesOf, outline, sceneRow,
  chapterRow, activeScene, breadcrumb, editorText, answerPrompt, confirmModal, openTool,
  fieldAfter, layoutOf
} from './harness.mjs';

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
