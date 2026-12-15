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

async function openTestBook(t, book) {
  const page = await browser.newPage({ locale: 'en-US' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(server.url);
  await openNovel(page, await writeTempNovel('draft.novel', book));
  return page;
}

function openScene(t, content, notes = []) {
  return openTestBook(t, {
    title: 'Novel', chapters: [{ title: 'Chapter', scenes: [{ title: 'Scene', content, notes }] }]
  });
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

test('reading temporarily hides editor highlights and restores them on close', async t => {
  const page = await openScene(t, '<p>МостРека</p>', [river]);
  assert.equal(await page.evaluate(() => CSS.highlights.has('note-fix')), true);
  await page.click('#navReader');
  assert.equal(await page.evaluate(() => CSS.highlights.has('note-fix')), false);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => CSS.highlights.has('note-fix'));
  assert.equal(await page.evaluate(() => String([...CSS.highlights.get('note-fix')][0])), 'Река');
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

test('quote toggles on a partial selection and undo restores the exact content', async t => {
  const page = await openScene(t, '<p>привет!</p>');
  await page.evaluate(() => {
    const node = document.querySelector('#editor p').firstChild;
    document.querySelector('#editor').focus();
    getSelection().setBaseAndExtent(node, 1, node, 2);
  });
  await page.click('#fmtQuote');
  assert.equal(await page.textContent('#editor blockquote'), 'привет!');
  await page.click('#fmtQuote');
  assert.equal(await page.locator('#editor blockquote').count(), 0);
  assert.equal(await page.textContent('#editor'), 'привет!');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor blockquote'), 'привет!');
});

test('unquote only lines touched, including one character on either end and soft breaks', async t => {
  const page = await openScene(t, '<blockquote><p>First</p><p><i>Second<br>Third<br>Fourth</i></p><p>Last</p></blockquote>');
  await page.evaluate(() => {
    const i = document.querySelector('#editor i');
    document.querySelector('#editor').focus();
    getSelection().setBaseAndExtent(i.firstChild, 5, i.childNodes[2], 1);
  });
  await page.click('#fmtQuote');
  assert.deepEqual(await page.locator('#editor blockquote').allTextContents(), ['First', 'FourthLast']);
  assert.equal(await page.locator('#editor > p i').textContent(), 'SecondThird');
  assert.equal(await page.textContent('#editor'), 'FirstSecondThirdFourthLast');
  assert.equal(await page.evaluate(() => getSelection().toString().replace(/\s/g,'')), 'dT');
});

test('Shift+Enter continues a quote and Enter exits without dragging emphasis along', async t => {
  const page = await openScene(t, '<blockquote><p><i>Начало</i></p></blockquote>');
  await page.focus('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.insertText('Вторая');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Обычный');
  assert.equal(await page.textContent('#editor blockquote'), 'НачалоВторая');
  assert.equal(await page.textContent('#editor > p'), 'Обычный');
  assert.equal(await page.locator('#editor > p i').count(), 0);
});

test('Enter in the middle of a quote preserves adjacent styles and later paragraphs', async t => {
  const page = await openScene(t, '<blockquote><p><i>ab</i>cd</p><p>Next<br>Last</p></blockquote>');
  await page.locator('#editor').evaluate(el => {
    el.focus();
    getSelection().collapse(el.querySelector('i').firstChild, 1);
  });
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.locator('#editor blockquote').allTextContents(), ['a', 'NextLast']);
  assert.equal(await page.innerHTML('#editor > p'), '<i>b</i>cd');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor'), 'abcdNextLast');
  assert.equal(await page.locator('#editor blockquote').count(), 1);
});

test('one continuous selection can remove several separate quotes without touching its endpoint', async t => {
  const page = await openScene(t, '<blockquote>Left</blockquote><p>and</p><blockquote>Right<p>Keep</p></blockquote>');
  await page.locator('#editor').evaluate(el => {
    el.focus();
    getSelection().setBaseAndExtent(el.querySelector('blockquote').firstChild, 3,
      el.querySelector('blockquote p').firstChild, 0);
  });
  await page.click('#fmtQuote');
  assert.deepEqual(await page.locator('#editor blockquote').allTextContents(), ['Keep']);
  assert.equal(await page.textContent('#editor'), 'LeftandRightKeep');
});

test('drag beyond the left resize limit to collapse, restore by button, reveal the scene hint on hover', async t => {
  const page = await openScene(t, '<p>Text</p>');
  const grip = page.locator('#leftPanel .panel-grip');
  const box = await grip.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 420, y, { steps: 4 });
  await page.waitForTimeout(500);
  assert.ok(await grip.isVisible(), 'enlarging the panel never collapses it');
  const limit = await page.locator('#leftPanel').evaluate(el =>
    el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).minWidth));
  await page.mouse.move(limit - 30, y);
  await page.waitForTimeout(300);
  assert.ok(await grip.isVisible(), 'holding near the limit does not collapse');
  await page.mouse.move(36, y, { steps: 4 });
  await page.mouse.up();
  assert.ok(await grip.isHidden(), 'no dwell time required');
  await page.mouse.move(x, y);
  assert.ok(await grip.isHidden());
  await page.click('#toggleLeft');
  assert.ok(Math.abs((await grip.boundingBox()).x - box.x) < 2);
  await page.hover('#sceneMeta');
  await page.click('#metaHide');
  await page.mouse.move(0, 0);
  const hint = '#metaShow span';
  await page.waitForFunction(s => getComputedStyle(document.querySelector(s)).opacity === '0', hint);
  await page.hover('#metaShow');
  await page.waitForFunction(s => getComputedStyle(document.querySelector(s)).opacity === '1', hint);
  await page.click('#metaShow');
  assert.ok(await page.isVisible('#sceneMeta'));
});

test('Markdown import previews the structure, appends in one undo step and exports FB2', async t => {
  const page = await openScene(t, '<p>Original</p>');
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'),
    page.evaluate(() => document.getElementById('btnImport').click())]);
  await dialog.setFiles({ name: 'Sea.md', mimeType: 'text/markdown',
    buffer: Buffer.from('# Sea\n## Dusk\n**Bright** & clear\n***\nMist\n# Dawn\nSun') });
  await page.waitForSelector('#importNew');
  assert.equal(await page.locator('#importDialog details').count(), 2);
  await page.selectOption('#importSplit', 'single');
  assert.equal(await page.locator('#importDialog details').count(), 1);
  await page.selectOption('#importSplit', 'auto');
  await page.click('#importAppend');
  assert.equal(await page.locator('#chapterList .tree-chapter').count(), 3);
  assert.equal(await page.textContent('#editor'), 'Bright & clear');
  await page.click('#btnCompile');
  await page.fill('#compAnnotation', 'A & B');
  await page.click('#compExportBtn');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-comp-export=fb2]')]);
  const xml = await readFile(await download.path(), 'utf8');
  assert.match(xml, /<strong>Bright<\/strong> &amp; clear/);
  assert.match(xml, /<annotation><p>A &amp; B<\/p><\/annotation>/);
  assert.equal(await page.evaluate(text => new DOMParser().parseFromString(text, 'application/xml').documentElement.localName, xml), 'FictionBook');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('#chapterList .tree-chapter').count(), 1);
  assert.equal(await page.textContent('#editor'), 'Original');
});

test('restore only one changed fragment from a saved scene and undo it', async t => {
  const page = await openScene(t, '<p>Old</p><p>Stay</p><p>End</p>');
  await page.locator('#editor').evaluate(el => {
    el.querySelector('p').textContent = 'New';
    el.lastChild.textContent = 'Changed';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#sceneVersions');
  assert.deepEqual(await page.locator('#versions .diff-pair').first().locator('.version-text').allTextContents(), ['New', 'Old']);
  await page.click('#restorePart0', { timeout: 3000 });
  assert.equal(await page.textContent('#editor'), 'OldStayChanged');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor'), 'NewStayChanged');
  await page.click('#sceneVersions');
  await page.fill('#versions input[type=text], #versions input.control', 'Draft');
  await page.click('#versionCreate');
  await page.keyboard.press('Escape');
  const scene = await saveScene(page);
  assert.equal(scene.versions[0].name, 'Draft');
  assert.match(scene.versions[1].content, /Old/);
});

test('typography preview waits for confirmation and is reversible', async t => {
  const page = await openScene(t, '<p>He said <i>"yes..."</i></p>');
  await page.evaluate(() => document.querySelector('#fixTypography').click());
  assert.equal(await page.textContent('#editor'), 'He said "yes..."');
  await page.click('#applyType');
  assert.equal(await page.textContent('#editor i'), '“yes…”');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor i'), '"yes..."');
});

test('smart typing preserves dialogue spaces through subsequent input and leaves Markdown alone', async t => {
  const page = await openScene(t, '<p>Иду в</p>');
  await page.evaluate(() => document.getElementById('smartType').click());
  await page.focus('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' лес - домой...');
  assert.equal(await page.textContent('#editor'), 'Иду в\u00a0лес\u00a0— домой…');
  await page.keyboard.press('Control+z');
  assert.match(await page.textContent('#editor'), /домой\.\.\.$/);
  await page.click('#btnMarkdownMode');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' -- "..."');
  assert.match(await page.inputValue('#mdEditor'), / -- "\.\.\."$/);
});

test('scene and book totals count Unicode characters without paragraph breaks and share goal units', async t => {
  const page = await openScene(t, '<p>А Б</p><p>𝄞</p>');
  await page.click('#statsButton');
  for (const id of ['statChars', 'chapterChars', 'novelChars']) assert.equal(await page.textContent('#' + id), '4');
  await page.selectOption('#goalUnit', 'sheets');
  await page.fill('#wordTarget', '1.5');
  await page.keyboard.press('Tab');
  await page.selectOption('#goalUnit', 'chars');
  assert.equal(await page.inputValue('#wordTarget'), '60000');
});

test('TXT import recognises chapter numbers, scene separators and literal markup', async t => {
  const page = await browser.newPage({ locale: 'en-US' });
  t.after(() => page.close());
  await page.goto(server.url);
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.click('#esImport')]);
  await dialog.setFiles({ name: 'Book.txt', mimeType: 'text/plain',
    buffer: Buffer.from('Глава I\r\n<i>Текст</i>\r\n# # #\r\nСцена\r\nChapter 2\r\nFinal') });
  await page.waitForSelector('#importNew');
  assert.equal(await page.locator('#importDialog details').count(), 2);
  assert.equal(await page.locator('#importDialog details > div').count(), 3);
  await page.click('#importNew');
  assert.equal(await page.textContent('#editor'), '<i>Текст</i>');
  assert.equal(await page.locator('#editor i').count(), 0);
  assert.equal(await page.textContent('#saveIndicator'), 'Unsaved');
});

test('a double hyphen becomes a dash by default, with separate undo and literal Markdown', async t => {
  const page = await openScene(t, '<p>А</p>');
  await page.focus('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('-');
  assert.equal(await page.textContent('#editor'), 'А-');
  await page.keyboard.type('-');
  assert.equal(await page.textContent('#editor'), 'А—');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor'), 'А--');
  await page.click('#btnMarkdownMode');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('--');
  assert.equal(await page.inputValue('#mdEditor'), 'А----');
});

test('right inspector collapses toward the right edge and restores its previous width', async t => {
  const page = await openScene(t, '<p>Text</p>');
  const grip = page.locator('#rightPanel .panel-grip');
  const box = await grip.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 400, y);
  await page.waitForTimeout(300);
  assert.ok(await grip.isVisible());
  await page.mouse.move(page.viewportSize().width - 10, y);
  await page.mouse.up();
  assert.ok(await grip.isHidden(), 'no dwell time required');
  await page.click('#toggleRight');
  assert.ok(Math.abs((await grip.boundingBox()).x - box.x) < 2);
});

function story(t) {
  return openTestBook(t, {
    title: 'Book', characters: [{ name: 'Anna', id: 'a' }], chapters: [
      { title: 'First', scenes: [{ id: 'a1', title: 'Night', storyDate: '2024-07-08', storyTime: '22:30',
        content: '<p>Home</p>' }] },
      { title: 'Second', scenes: [{ id: 'b1', title: 'Dawn', povCharacter: 'a', storyDate: '2024-07-08',
        timeOfDay: 'dawn', content: '<p>🌊 Down <b>down</b> river.</p>' }] }
    ]
  });
}

test('timeline filters, edits dates, persists changes and leaves chapter order intact', async t => {
  const page = await story(t);
  await page.click('#navTimeline');
  const titles = () => page.locator('#timeline .time-info strong').allTextContents();
  assert.deepEqual(await titles(), ['Dawn', 'Night']);
  await page.selectOption('#timelinePov', 'a');
  assert.deepEqual(await titles(), ['Dawn']);
  await page.selectOption('#timelinePov', '');
  await page.locator('#timeline .time-row .icon-btn').first().click();
  await page.fill('#timeline input[type=date]', '2024-07-09');
  await page.click('#timeline .when-form .primary');
  assert.deepEqual(await titles(), ['Night', 'Dawn']);
  await page.locator('.time-entry').last().click();
  assert.equal(await page.inputValue('#storyDate'), '2024-07-09');
  await page.fill('#storyTime', '05:40');
  await page.keyboard.press('Tab');
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const data = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.deepEqual(data.chapters.map(c => c.title), ['First', 'Second']);
  assert.equal(data.chapters[1].scenes[0].storyTime, '05:40');
  assert.equal(data.chapters[1].scenes[0].storyDate, '2024-07-09');
});

test('book analysis selects a repeated word pair across inline formatting in another chapter', async t => {
  const page = await story(t);
  await page.click('#navAnalysis');
  assert.equal(await page.locator('.analysis-hit').count(), 0);
  await page.selectOption('#analysisScope', 'book');
  await page.click('.analysis-hit');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Down down');
  assert.equal(await page.textContent('#editor b'), 'down');
  assert.equal(await page.textContent('#saveIndicator'), 'Saved');
});

test('reading stays read-only and has independent navigation, font size and return to editor', async t => {
  const page = await story(t);
  await page.click('#navReader');
  assert.equal(await page.textContent('#reader h1'), 'Night');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('ignored');
  assert.equal(await page.textContent('#reader .reading-text'), '🌊 Down down river.');
  await page.click('#reader .read-size button:last-child');
  await page.keyboard.press('Escape');
  assert.equal(await page.textContent('#editor'), 'Home');
  await page.click('#navReader');
  assert.equal(await page.locator('#reader article').evaluate(el => el.style.fontSize), '24px');
  await page.selectOption('#readerScene', '1');
  await page.click('#readerEdit');
  assert.equal(await page.textContent('#editor b'), 'down');
  assert.equal(await page.textContent('#saveIndicator'), 'Saved');
});

test('Graphite is the default and an explicit theme survives a reload', async t => {
  const page = await openScene(t, '<p>Ink</p>');
  const theme = () => page.getAttribute('html', 'data-theme');
  assert.equal(await theme(), 'graphite');
  await page.click('#settingsButton');
  await page.click('#themeChoices [data-id=rose]');
  await page.reload();
  await page.waitForSelector('#esOpen');
  assert.equal(await theme(), 'rose');
});

test('theme creation validates both modes, supports undoing edits and keeps the project clean', async t => {
  const page = await openScene(t, '<p>Writing</p>');
  await page.click('#settingsButton');
  await page.click('#themeCreate');
  await page.fill('#themeName', 'Clover');
  await page.fill('#hex-bg', '#eeeeee');
  assert.equal(await page.isDisabled('#themeSave'), true);
  await page.click('#theme-light');
  assert.equal(await page.isDisabled('#themeSave'), true);
  await page.fill('#hex-bg', '#f7fff0');
  await page.click('#theme-dark');
  await page.click('#themeReset');
  await page.fill('#hex-accent', '#a4e5c4');
  await page.click('#themeSave');
  const id = await page.getAttribute('html', 'data-theme');
  assert.match(id, /^custom-/);
  const color = key => page.evaluate(k => document.documentElement.style.getPropertyValue('--' + k), key);
  assert.equal(await color('accent'), '#a4e5c4');
  await page.selectOption('#themeMode', 'light');
  assert.equal(await color('bg'), '#f7fff0');
  await page.click('#themeEdit');
  await page.fill('#hex-bg', '#ffffff');
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#preferences'));
  assert.equal(await color('bg'), '#f7fff0');
  await page.selectOption('#density', 'compact');
  await page.selectOption('#uiFont', 'roboto');
  await page.fill('#paragraphGap', '1.5');
  await page.click('#preferencesClose');
  assert.equal(await page.textContent('#saveIndicator'), 'Saved');
  assert.equal(await page.textContent('#editor'), 'Writing');
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  assert.ok(!(await readFile(await download.path(), 'utf8')).includes('Clover'));
  await page.reload();
  await page.waitForSelector('#esOpen');
  assert.equal(await page.getAttribute('html', 'data-theme'), id);
  assert.equal(await color('bg'), '#f7fff0');
  assert.equal(await color('paragraphGap'), '1.5em');
  assert.equal(await page.getAttribute('html','data-density'), 'compact');
  await page.click('#esSettings');
  await page.click('#themeEdit');
  await page.fill('#themeName', 'Leaf');
  await page.click('#themeSave');
  await page.click('#resetLook');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'graphite');
  const choice = page.locator('#themeChoices button', { hasText: 'Leaf' });
  await choice.click();
  await page.click('#themeEdit');
  await page.click('#themeDelete');
  await page.click('#themeKeep');
  await page.click('#themeDelete');
  await page.click('#themeRemove');
  assert.equal(await choice.count(), 0);
  assert.equal(await page.getAttribute('html', 'data-theme'), 'graphite');
});

test('theme JSON import previews a copy and rejects invalid files without switching themes', async t => {
  const page = await openScene(t, '<p>Writing</p>');
  await page.click('#settingsButton');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#themeExport')]);
  const data = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(data.format, 'novelcraft-theme');
  await page.setInputFiles('#themeFile', { name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await page.waitForSelector('#themeMessage', { state: 'visible' });
  await page.waitForFunction(() => document.getElementById('themeMessage').textContent.includes('16 KB'));
  assert.equal(await page.isVisible('#themeBuilder'), false);
  await page.setInputFiles('#themeFile', await download.path());
  await page.waitForSelector('#themeBuilder');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'graphite');
  await page.fill('#themeName', 'Graphite');
  assert.ok(await page.isDisabled('#themeSave'));
  await page.fill('#themeName', '<b>Paper</b>');
  await page.click('#themeSave');
  assert.equal(await page.textContent('#themeChoices button[aria-pressed=true]'), '<b>Paper</b>');
  assert.equal(await page.locator('#themeChoices b').count(), 0);
});

test('remove only selected emphasis across nested text and preserve undo', async t => {
  const page = await openScene(t, '<p><b>AB<i>CD</i>EF</b></p>');
  await page.evaluate(() => {
    const b = document.querySelector('#editor b');
    document.querySelector('#editor').focus();
    getSelection().setBaseAndExtent(b.firstChild, 1, b.lastChild, 1);
  });
  await page.click('#fmtBold');
  assert.equal(await page.textContent('#editor'), 'ABCDEF');
  assert.deepEqual(await page.locator('#editor b').allTextContents(), ['A', 'F']);
  assert.equal(await page.textContent('#editor i'), 'CD');
  await page.keyboard.press('Control+z');
  assert.equal(await page.innerHTML('#editor'), '<p><b>AB<i>CD</i>EF</b></p>');
});

test('manual collapse survives window breakpoints', async t => {
  const page = await openScene(t, '<p>Writing</p>');
  await page.click('#toggleRight');
  for (const width of [900, 1093]) {
    await page.setViewportSize({ width, height: 500 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await page.isHidden('#rightPanel'));
    assert.equal(await page.getAttribute('#toggleRight', 'aria-expanded'), 'false');
  }
  await page.click('#toggleRight');
  assert.ok(await page.isVisible('#rightPanel'));
});

test('quote a partially formatted first line without separating its inline siblings', async t => {
  const page = await openScene(t, 'Start <b>here</b> today<br>Next');
  await page.evaluate(() => {
    document.querySelector('#editor').focus();
    getSelection().selectAllChildren(document.querySelector('#editor b'));
  });
  await page.click('#fmtQuote');
  assert.equal(await page.textContent('#editor blockquote'), 'Start here today');
  assert.equal(await page.textContent('#editor b'), 'here');
  assert.equal(await page.textContent('#editor'), 'Start here todayNext');
});

test('board inspector opens independently of the collapsed manuscript inspector', async t => {
  const page = await openScene(t, '<p>Writing</p>');
  await page.click('#toggleRight');
  await page.click('#btnCorkboard');
  await page.click('#toggleRight');
  assert.ok(await page.isVisible('#rightPanel'));
  await page.click('#corkBack');
  assert.ok(await page.isHidden('#rightPanel'));
});

const deskBook = {
  title: 'Desk',
  characters: [{ id: 'm', name: 'Maria', bio: 'Born in Spain' }],
  chapters: [
    { title: 'Start', scenes: [
      { id: 'a', title: 'One', content: '<p>Arrival</p>' },
      { id: 'b', title: 'Two', content: '<p><i>Waiting</i></p>' }
    ] },
    { title: 'End', scenes: [{ id: 'c', title: 'Three', content: '<p>Return</p>' }] }
  ]
};

test('a chapter stays editable across boundaries without merging scenes, including undo', async t => {
  const page = await openTestBook(t, deskBook);
  await page.click('#sequenceButton');
  await page.locator('.sequence-chapter').first().click();
  await page.click('#sequenceOpen');
  assert.equal(await page.locator('.sequence-title').count(), 2);
  await page.click('#editor');
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('B');
  assert.equal(await page.locator('#editor').textContent(), 'BWaiting');
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('#editor').textContent(), 'Waiting');
  await page.keyboard.press('Control+Shift+z');
  await page.locator('.sequence-text').click();
  await page.keyboard.press('End');
  await page.keyboard.type('?');
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const data = JSON.parse(await readFile(await file.path(), 'utf8'));
  const [a, b] = data.chapters[0].scenes;
  assert.equal(a.content, '<p>Arrival!?</p>');
  assert.ok(b.content.includes('Waiting') && b.content.includes('B') && b.content.includes('<i>'));
  assert.ok(!b.content.includes('Arrival') && !b.content.includes('sequence'));
  assert.equal(data.chapters[1].scenes[0].content, '<p>Return</p>');
  await page.click('#sequenceClose');
  assert.equal(await page.locator('.sequence-title').count(), 0);
});

test('modified clicks select non-adjacent scenes or a range and Markdown leaves the sequence', async t => {
  const page = await openTestBook(t, deskBook);
  const last = page.locator('.tree-scene').last();
  await last.click({ modifiers: ['Control'] });
  assert.deepEqual(await page.locator('.sequence-title').allTextContents(), ['One', 'Three']);
  await last.click({ modifiers: ['Shift'] });
  assert.deepEqual(await page.locator('.sequence-title').allTextContents(), ['One', 'Two', 'Three']);
  await page.click('#btnMarkdownMode');
  assert.equal(await page.locator('.sequence-title').count(), 0);
  assert.equal(await page.inputValue('#mdEditor'), 'Arrival');
});

test('split references stay independent, can float and clean up on a new book', async t => {
  const page = await openTestBook(t, deskBook);
  await page.click('#referenceButton');
  await page.click('[data-kind="character"]');
  await page.click('.grid-footer .tbtn');
  const floating = page.locator('.reference.floating');
  const before = await floating.boundingBox();
  await page.mouse.move(before.x + 55, before.y + 21);
  await page.mouse.down();
  await page.mouse.move(before.x - 25, before.y + 40);
  await page.mouse.up();
  assert.ok((await floating.boundingBox()).x < before.x);
  await page.click('#referenceButton');
  await page.click('.source-option[data-value="c"]');
  await page.click('#splitApply');
  assert.match(await page.locator('.mirror-prose').textContent(), /Return/);
  assert.match(await floating.locator('section').textContent(), /Born in Spain/);
  assert.equal(await page.locator('#editor').textContent(), 'Arrival');
  await page.evaluate(async () => {
    const { setCurrentNovel } = await import('./js/novel-file.js');
    setCurrentNovel({ title: 'Next' }, null);
  });
  assert.equal(await page.locator('.reference').count(), 0);
  assert.equal(await page.locator('.grid-pane').count(), 1);
});

test('a local reference PDF is rendered offline and pages can be switched under desktop CSP', async t => {
  const page = await openTestBook(t, deskBook);
  const { PDFDocument } = await import('../src/vendor/pdf.js');
  const doc = await PDFDocument.create();
  doc.addPage().drawText('Reference');
  doc.addPage().drawText('Page two');
  await page.evaluate(() => {
    window.violations = [];
    document.addEventListener('securitypolicyviolation', e => window.violations.push(e.violatedDirective));
  });
  await page.click('#navMaterials');
  await page.locator('#materialFiles').setInputFiles({
    name: 'Research.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save())
  });
  await page.click('.material-open');
  await page.waitForSelector('.pdf-sheet canvas', { timeout: 8000 });
  assert.ok(await page.locator('.pdf-sheet canvas').evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return data.some((byte, i) => i % 4 === 0 && byte < 120 && data[i + 3] > 0);
  }), 'the PDF page contains visible ink');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ref-content nav')?.textContent.includes('2 / 2'));
  assert.deepEqual(await page.evaluate(() => window.violations), []);
});

async function transfer(page, source, target, x, y) {
  const box = await source.boundingBox(), dest = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(dest.x + dest.width * x, dest.y + dest.height * y, { steps: 12 });
  assert.equal(await page.locator('.grid-drop:visible').count(), 1);
  await page.mouse.up();
}

test('pane edges split chapters, headers swap and editing follows the caret', async t => {
  const page = await openTestBook(t, deskBook);
  const panes = page.locator('.grid-pane');
  assert.equal(await page.locator('.pane-close:visible').count(), 0);
  await transfer(page, page.locator('.tree-scene[data-scene-id=b]'), panes.first(), .95, .5);
  assert.equal(await panes.count(), 2);
  assert.equal(await page.locator('#editor').textContent(), 'Waiting');
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(' here');
  await page.click('.mirror-prose');
  assert.equal(await page.locator('#editor').textContent(), 'Arrival');
  assert.match(await page.locator('.mirror-prose').textContent(), /Waiting here/);
  await transfer(page, page.locator('#breadcrumb .bc-chapter'), panes.last(), .5, .5);
  assert.match(await panes.first().textContent(), /Waiting here/);
  await transfer(page, page.locator('.tc-row').first(), panes.last(), .5, .95);
  assert.equal(await page.locator('.grid-row').count(), 2);
  assert.equal(await page.locator('#editorWrap .sequence-title').count(), 2);
  const grip = await page.locator('.grid-grip.vertical').boundingBox();
  const width = (await panes.first().boundingBox()).width;
  await page.mouse.move(grip.x + .5, grip.y + 30);
  await page.mouse.down();
  await page.mouse.move(grip.x + 55, grip.y + 30);
  await page.mouse.up();
  assert.ok((await panes.first().boundingBox()).width > width + 40);
  await page.click('#sequenceBar .pane-close');
  await page.locator('.pane-close:visible').first().click();
  assert.equal(await panes.count(), 1);
  assert.equal(await page.locator('.pane-close:visible').count(), 0);
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const chapters = JSON.parse(await readFile(await file.path(), 'utf8')).chapters;
  assert.deepEqual(chapters.map(c => c.title), ['Start', 'End']);
  assert.match(chapters[0].scenes[1].content, /Waiting here/);
});

test('six panes, local Markdown and image materials survive a novel round trip', async t => {
  const page = await openTestBook(t, deskBook);
  await page.click('#referenceButton');
  await page.click('[data-shape="3-3"]');
  await page.click('#splitApply');
  assert.equal(await page.locator('.grid-pane').count(), 6);
  await page.click('#navMaterials');
  await page.locator('#materialFiles').setInputFiles([
    { name: 'Timeline.md', mimeType: 'text/markdown', buffer: Buffer.from('# Chapter notes\n\n**Hello**') },
    { name: 'Photo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvurgAAAABJRU5ErkJggg==', 'base64') }
  ]);
  const items = page.locator('.material-open');
  await items.first().waitFor();
  await transfer(page, items.first(), page.locator('.grid-pane').last(), .5, .5);
  assert.match(await page.locator('.ref-content article').textContent(), /Hello/);
  assert.equal(await page.locator('.grid-pane').count(), 6);
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const saved = JSON.parse(await readFile(await file.path(), 'utf8'));
  await page.evaluate(async data => (await import('./js/novel-file.js')).setCurrentNovel(data, null), saved);
  await page.click('#navMaterials');
  assert.equal(await items.count(), 2);
  await items.last().click();
  await page.locator('.material-photo').evaluate(img => img.decode());
});

test('upload from the split menu fills the requested layout and preserves the original scene', async t => {
  const page = await openTestBook(t, deskBook);
  await page.click('#referenceButton');
  await page.click('[data-shape="1-2"]');
  await page.click('#splitMenu [data-kind=material]');
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.click('.grid-upload')]);
  await dialog.setFiles(['North', 'South'].map(text => ({
    name: text + '.md', buffer: Buffer.from('# ' + text), mimeType: 'text/markdown'
  })));
  await page.waitForSelector('.ref-content article');
  assert.deepEqual(await page.locator('.grid-row').evaluateAll(rows => rows.map(row => row.querySelectorAll('.grid-pane').length)), [1, 2]);
  assert.deepEqual(await page.locator('.ref-content article').allTextContents(), ['North', 'South']);
  assert.equal(await page.locator('#editor').textContent(), 'Arrival');
  await page.click('#referenceButton');
  await page.click('[data-shape="1"]');
  await page.click('#splitApply');
  assert.equal(await page.locator('.grid-pane').count(), 1);
  assert.equal(await page.locator('.pane-close:visible').count(), 0);
});

test('focus keeps the entire resized split, materials and floating references while switching scenes', async t => {
  const page = await openTestBook(t, deskBook);
  await page.click('#referenceButton');
  await page.click('#splitMenu [data-kind=character]');
  await page.click('.grid-footer .tbtn');
  await page.click('#referenceButton');
  await page.click('[data-shape="3-3"]');
  await page.click('#splitMenu [data-kind=material]');
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.click('.grid-upload')]);
  await dialog.setFiles({ name: 'Clues.md', mimeType: 'text/markdown', buffer: Buffer.from('Clues') });
  await page.waitForSelector('.grid-pane article');
  const divider = page.locator('.grid-grip.horizontal');
  await divider.press('ArrowDown');
  const ratio = () => page.locator('.grid-row').evaluateAll(([a, b]) => a.clientHeight / b.clientHeight);
  const initial = await ratio();
  assert.ok(initial > 1);
  await page.click('#btnFocus');
  assert.equal(await page.locator('#topbar:visible, .side-panel:visible').count(), 0);
  assert.equal(await page.locator('.grid-pane:visible').count(), 6);
  assert.equal(await page.locator('.grid-grip:visible').count(), 5);
  assert.ok(Math.abs(await ratio() - initial) < .02);
  assert.ok(await page.locator('.reference.floating').isVisible());
  assert.ok(await page.locator('.grid-pane article').isVisible());
  await page.click('.mirror-prose[data-scene="c"]');
  assert.equal(await page.locator('#editor').textContent(), 'Return');
  await page.keyboard.press('End');
  await page.keyboard.insertText('!');
  assert.equal(await page.locator('body.focus .grid-pane:visible').count(), 6);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.grid-pane:visible').count(), 6);
  assert.ok(Math.abs(await ratio() - initial) < .02);
  assert.equal(await page.locator('#editor').textContent(), 'Return!');
});

test('analysis jumps to punctuation across inline elements and filters by length', async t => {
  const page = await openScene(t, '<p>🌊 Что<b>?</b>! Раз. Два.</p>');
  await page.click('#navAnalysis');
  await page.locator('.analysis-tabs button').nth(1).click();
  await page.locator('.length-chart button').first().click();
  assert.equal(await page.locator('.analysis-hit').count(), 3);
  await page.locator('.analysis-tabs button').nth(2).click();
  assert.equal(await page.textContent('.analysis-hit mark'), '?!');
  await page.click('.analysis-hit');
  assert.equal(await page.evaluate(() => getSelection().toString()), '?!');
  assert.equal(await page.textContent('#saveIndicator'), 'Saved');
});

test('attachment limits skip large files before reading, counting encoded size across imports', async t => {
  const page = await openTestBook(t, deskBook);
  await page.click('#navMaterials');
  await page.evaluate(() => {
    window.reads = [];
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function(file) {
      window.reads.push(file.size);
      return read.call(this, file);
    };
    window.upload = (...files) => {
      const dt = new DataTransfer();
      for (const [name, bytes] of files) dt.items.add(new File([new Uint8Array(bytes)], name));
      const input = document.querySelector('#materialFiles');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    };
    window.upload(['too-big.pdf', 8388609], ['first.pdf', 7 * 1048576]);
  });
  await page.waitForSelector('.material-open');
  await page.evaluate(() => window.upload(['second.pdf', 7 * 1048576], ['notes.md', 64]));
  await page.waitForSelector('.material-open[title="notes.md"]');
  assert.deepEqual(await page.evaluate(() => window.reads), [7 * 1048576]);
  assert.deepEqual(await page.locator('.material-open > span').allTextContents(), ['first.pdf', 'notes.md']);
});
