import assert from 'node:assert/strict';
import {
  flow, eventually, expectText, expectIndicator, isShown, expectShown, sc,
  ch, novelOf, openFixture, save, scenesOf, sceneIn, outline,
  sceneRow, chapterRow, treeOutline, treeNumbers, activeScene, breadcrumb, openSceneFromTree,
  contextMenu, editorText, typeAtEnd, openTool
} from './harness.mjs';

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
