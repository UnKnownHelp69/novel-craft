import assert from 'node:assert/strict';
import {
  flow, eventually, expectText, indicator, expectIndicator, expectShown, sc,
  ch, novelOf, openFixture, save, sceneIn, sceneRow, openSceneFromTree,
  editorText, editorHTML, typeAtEnd, selectInEditor, answerPrompt, confirmModal, openTool
} from './harness.mjs';

flow('scene metadata bar: POV, location, time of day, status', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Первая'), sc('s2', 'Вторая'))], {
    characters: [{ id: 'anna', name: 'Анна' }, { id: 'boris', name: 'Борис' }],
    locations: [{ id: 'town', name: 'Город' }]
  }));
  await expectShown(page, '#sceneMeta');
  // every field is an edit on its own: from a clean novel it marks it unsaved, and a save
  // makes it clean again for the next one
  for (const [sel, label] of [['#metaStatus', 'Review'], ['#metaPov', 'Анна'], ['#metaLoc', 'Город'], ['#metaTime', 'Night']]) {
    assert.equal(await indicator(page), 'Saved', `clean before ${sel}`);
    await page.click(sel);
    await page.getByRole('option', { name: label, exact: true }).click();
    await eventually(() => indicator(page), 'Unsaved', `${sel} alone marks the novel unsaved`);
    await save(page);
  }

  // the tree's status dot follows
  const dot = title => sceneRow(page, title).locator('.ts-status').evaluate(d => ({ title: d.title, bg: getComputedStyle(d).backgroundColor }));
  await eventually(() => dot('Первая'), { title: 'Review', bg: 'rgb(230, 180, 34)' }, 'review dot');
  assert.deepEqual(await dot('Вторая'), { title: 'Draft', bg: 'rgb(143, 136, 124)' });

  // the bar shows each scene's own values
  await openSceneFromTree(page, 'Вторая');
  const metaLabels = () => page.evaluate(() => ['#metaPov', '#metaLoc', '#metaTime', '#metaStatus'].map(s => { return document.querySelector(s).textContent; }));
  await eventually(metaLabels, ['No POV', 'No location', 'Unknown', 'Draft'], 'second scene metadata');
  await page.click('#metaStatus');
  await page.getByRole('option', { name: 'Done', exact: true }).click();
  await eventually(() => dot('Вторая'), { title: 'Done', bg: 'rgb(92, 184, 92)' }, 'done dot');
  await openSceneFromTree(page, 'Первая');
  await eventually(metaLabels, ['Анна', 'Город', 'Night', 'Review'], 'first scene metadata');

  // the bar hides and comes back
  await page.click('#metaHide');
  await expectShown(page, '#sceneMeta', false);
  await page.click('#metaShow');
  await expectShown(page, '#sceneMeta');

  // the corkboard card carries the same metadata
  await page.click('#btnCorkboard');
  await expectShown(page, '#corkboard');
  const card = page.locator('.cork-card:not(.cork-ghost)', { has: page.locator('.cc-title:text-is("Первая")') });
  const cardText = await card.innerText();
  for (const s of ['Анна', 'Город', 'Night', 'Review']) assert.ok(cardText.includes(s), `card shows ${s}: ${cardText}`);
  await page.click('#corkBack');
  await expectShown(page, '#corkboard', false);

  const { data } = await save(page);
  const first = sceneIn(data, 'Первая');
  assert.deepEqual([first.povCharacter, first.location, first.timeOfDay, first.status], ['anna', 'town', 'night', 'review']);
  const second = sceneIn(data, 'Вторая');
  assert.deepEqual([second.povCharacter, second.location, second.timeOfDay, second.status], [null, null, 'unknown', 'done']);
});

flow('word and character counters follow typing; the word goal comes from its prompt', async page => {
  await openFixture(page, novelOf([
    ch('c1', 'Первая', sc('a', 'A', '<p>один два три</p>'), sc('b', 'B', '<p>четыре пять</p>')),
    ch('c2', 'Вторая', sc('c', 'C', '<p>шесть</p>'))
  ]));
  const counters = () => page.evaluate(() => ['#statChapWords', '#statTotalWords', '#statChars', '#statCharsNs'].map(s => document.querySelector(s).textContent));
  const treeWords = () => page.evaluate(() => [...document.querySelectorAll('#chapterList .tree-chapter')].map(c => [
    c.querySelector('.tc-words').textContent, [...c.querySelectorAll('.ts-words')].map(w => w.textContent)
  ]));
  const chars = s => [String(s.length), String(s.replace(/\s/g, '').length)];
  await eventually(counters, ['5', '6', ...chars('один два три')], 'counters on open');
  assert.deepEqual(await treeWords(page), [['5', ['3', '2']], ['1', ['1']]]);

  await typeAtEnd(page, ' семь восемь');
  await eventually(counters, ['7', '8', ...chars('один два три семь восемь')], 'counters after typing');
  await eventually(treeWords, [['7', ['5', '2']], ['1', ['1']]], 'tree word counts after typing');

  // another chapter's counters
  await openSceneFromTree(page, 'C');
  await eventually(counters, ['1', '8', ...chars('шесть')], 'counters in chapter 2');

  // goal: Settings › Word goal ⚙ → prompt
  await expectText(page, '#goalLabel', '0% of 80,000');
  await openTool(page, 'settings');
  await page.click('#btnGoal');
  await answerPrompt(page, '16', 'Word goal');
  await expectText(page, '#goalLabel', '50% of 16');
  assert.equal(await page.evaluate(() => document.getElementById('progressBar').style.width), '50%');

  await page.click('#preferencesClose');
  const { data } = await save(page);
  assert.equal(data.settings.wordGoal, 16);
  assert.equal(sceneIn(data, 'A').wordCount, 5);
  assert.equal(data.chapters[0].wordCount, 7);
});

flow('formatting: bold, italic, heading, and the Markdown round trip', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Alpha beta gamma</p><p>Second line</p>'))]));

  await selectInEditor(page, 'beta');
  await page.click('#fmtBold');
  await eventually(async () => /<b>beta<\/b>/.test(await editorHTML(page)), true, 'bold applied');
  await expectIndicator(page, 'Unsaved');
  await selectInEditor(page, 'gamma');
  await page.click('#fmtItalic');
  await eventually(async () => /<i>gamma<\/i>/.test(await editorHTML(page)), true, 'italic applied');

  // selection in the second paragraph → Paragraph style: Heading 2
  await selectInEditor(page, 'Second');
  await page.selectOption('#styleSelect', 'H2');
  await eventually(async () => /<h2>Second line<\/h2>/.test(await editorHTML(page)), true, 'heading applied');

  // Markdown source view shows the same structure
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#mdEditor');
  await expectShown(page, '#editor', false);
  const md = await page.inputValue('#mdEditor');
  assert.match(md, /Alpha \*\*beta\*\* \*gamma\*/);
  assert.match(md, /^## Second line$/m);

  // edit in Markdown, switch back: formatted HTML
  await page.click('#mdEditor');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\nNew **strong** and *soft* line');
  await page.click('#btnMarkdownMode');
  await expectShown(page, '#editor');
  const html = await editorHTML(page);
  assert.match(html, /<b>beta<\/b>/);
  assert.match(html, /<i>gamma<\/i>/);
  assert.match(html, /<h2>Second line<\/h2>/);
  assert.match(html, /New <b>strong<\/b> and <i>soft<\/i> line/);

  const { data } = await save(page);
  const s = sceneIn(data, 'Сцена');
  assert.match(s.content, /<b>beta<\/b>/);
  assert.match(s.content, /<i>gamma<\/i>/);
  assert.match(s.content, /<h2>Second line<\/h2>/);
  assert.match(s.content, /New <b>strong<\/b> and <i>soft<\/i> line/);
  assert.match(s.markdownContent, /New \*\*strong\*\* and \*soft\* line/);
});

flow('margin notes: add, filter, resolve, edit, delete', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена',
    '<p>Старый замок стоял на холме.</p><p>Внизу текла река.</p>'))]));
  await openTool(page, 'notes');
  const cards = () => page.evaluate(() => [...document.querySelectorAll('#noteList .note-lcard')].map(c => ({
    quote: c.querySelector('.nl-quote').textContent, body: c.querySelector('.nl-body').textContent, resolved: !!c.querySelector('.nl-check')
  })));
  const dots = () => page.locator('#marginNotes .note-dot').count();
  const pills = () => page.evaluate(() => [...document.querySelectorAll('#noteFilters .filter-pill')].map(p => p.textContent.trim()));
  const card = quote => page.locator('#noteList .note-lcard', { has: page.locator(`.nl-quote:text-is("“${quote}”")`) });

  // 1) select → right-click → Add Note
  const at = await selectInEditor(page, 'замок');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expectShown(page, '#editorCtx');
  await page.click('#editorCtx [data-ectx="addnote"]');
  await expectShown(page, '#notePopup');
  await page.selectOption('#npType', { label: 'Fix' });
  await page.click('#npContent');
  await page.keyboard.type('Проверить архитектуру');
  await page.click('#npAdd');
  await expectShown(page, '#notePopup', false);
  await expectIndicator(page, 'Unsaved');
  await eventually(dots, 1, 'one margin dot');
  await eventually(cards, [{ quote: '“замок”', body: 'Проверить архитектуру', resolved: false }], 'first note listed');

  // 2) select → Ctrl+Shift+M
  await selectInEditor(page, 'река');
  await page.keyboard.press('Control+Shift+M');
  await expectShown(page, '#notePopup');
  await page.selectOption('#npType', { label: 'Idea' });
  await page.click('#npContent');
  await page.keyboard.type('Добавить мост');
  await page.click('#npAdd');
  await eventually(dots, 2, 'two margin dots');
  await eventually(pills, ['All (2)', 'Fix (1)', 'Idea (1)'], 'filter pills');

  // filter pills
  await page.locator('#noteFilters .filter-pill', { hasText: 'Idea' }).click();
  await eventually(async () => (await cards()).map(c => c.quote), ['“река”'], 'Idea filter');
  await page.locator('#noteFilters .filter-pill', { hasText: 'All' }).click();
  await eventually(async () => (await cards()).map(c => c.quote), ['“замок”', '“река”'], 'All filter');

  // resolve: hidden by "Hide resolved", back with "Show resolved"
  await card('замок').click();
  await expectShown(page, '#noteCard');
  await page.click('#ncResolve');
  await eventually(async () => (await cards()).map(c => c.quote), ['“река”'], 'resolved note hidden');
  await eventually(dots, 1, 'resolved dot hidden');
  await page.keyboard.press('Escape');
  await expectShown(page, '#noteCard', false);
  await page.selectOption('#noteResolvedFilter', 'show');
  await eventually(cards, [
    { quote: '“замок”', body: 'Проверить архитектуру', resolved: true },
    { quote: '“река”', body: 'Добавить мост', resolved: false }
  ], 'Show resolved');
  await page.selectOption('#noteResolvedFilter', 'only');
  await eventually(async () => (await cards()).map(c => c.quote), ['“замок”'], 'Only resolved');
  await page.selectOption('#noteResolvedFilter', 'show');

  // edit
  await card('река').click();
  await expectShown(page, '#noteCard');
  await page.click('#ncEdit');
  await page.click('#ncEditBody');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Добавить мост и мельницу');
  await page.click('#ncSaveEdit');
  await eventually(async () => (await cards()).map(c => c.body), ['Проверить архитектуру', 'Добавить мост и мельницу'], 'edited note');
  await page.keyboard.press('Escape');

  // a third note, then delete it
  await selectInEditor(page, 'холме');
  await page.keyboard.press('Control+Shift+M');
  await expectShown(page, '#notePopup');
  await page.keyboard.type('Лишняя');   // the shortcut puts the caret in the note box
  await page.click('#npAdd');
  await eventually(async () => (await cards()).length, 3, 'third note');
  await card('холме').click();
  await page.click('#ncDelete');
  await confirmModal(page, 'Delete note');
  await eventually(async () => (await cards()).map(c => c.quote), ['“замок”', '“река”'], 'third note deleted');

  const { data } = await save(page);
  const notes = sceneIn(data, 'Сцена').notes.map(n => ({ typeId: n.typeId, selectedText: n.selectedText, content: n.content, resolved: n.resolved }));
  assert.deepEqual(notes, [
    { typeId: 'fix', selectedText: 'замок', content: 'Проверить архитектуру', resolved: true },
    { typeId: 'idea', selectedText: 'река', content: 'Добавить мост и мельницу', resolved: false }
  ]);
  const n0 = sceneIn(data, 'Сцена').notes[0];
  assert.equal('Старый замок стоял на холме.'.slice(n0.startOffset, n0.endOffset), 'замок');
});

flow('Ctrl+Shift+M always puts the caret in the new note\'s text box', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена', '<p>Старый замок стоял на холме.</p><p>Внизу текла река.</p>'))]));
  const words = ['замок', 'холме', 'река', 'Старый'];
  for (let i = 0; i < 12; i++) {
    const w = words[i % words.length];
    await selectInEditor(page, w);
    await page.keyboard.press('Control+Shift+M');
    await expectShown(page, '#notePopup');
    // no waiting for the caret: whatever is typed next has to land in the note, not the scene
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'npContent', `focus after Ctrl+Shift+M #${i + 1} on "${w}"`);
    await page.keyboard.type('заметка ' + i);
    await page.click('#npAdd');
    await expectShown(page, '#notePopup', false);
  }
  // nothing typed for a note leaked into the scene
  assert.equal(await editorText(page), 'Старый замок стоял на холме.\n\nВнизу текла река.');
});
