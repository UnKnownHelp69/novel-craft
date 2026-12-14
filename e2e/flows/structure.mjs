import assert from 'node:assert/strict';
import {
  flow, eventually, expectText, indicator, expectIndicator, isShown, expectShown,
  sc, ch, novelOf, openFixture, save, sceneIn, outline,
  sceneRow, chapterRow, treeOutline, treeNumbers, activeScene, breadcrumb, openSceneFromTree,
  contextMenu, editorText, answerPrompt, pt, drag
} from './harness.mjs';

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
