import test from 'node:test';
import assert from 'node:assert/strict';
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

async function manuscript(t, width = 900, height = 500) {
  const page = await browser.newPage({ locale: 'ru', viewport: { width, height }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  const chapters = Array.from({ length: 5 }, (_, i) => ({
    id: 'c' + i, title: 'Глава ' + i,
    scenes: Array.from({ length: 10 }, (_, j) => ({
      id: 'c' + i + 's' + j, title: 'Очень длинное название сцены ' + j, content: '<p>Текст</p>'
    }))
  }));
  await page.goto(server.url);
  await openNovel(page, await writeTempNovel('draft.novel', { title: 'Роман '.repeat(24), chapters }));
  return page;
}

test('one Tab reaches a long manuscript, arrows enter chapters and Home/End reach its edges', async t => {
  const page = await manuscript(t);
  const key = name => page.keyboard.press(name);
  const active = page.locator('#chapterList [role=treeitem]:focus');
  assert.equal(await page.locator('#chapterList [tabindex="0"]').count(), 1);
  assert.ok(await page.locator('#filePathIndicator').evaluate(el => el.clientWidth >= 48));
  assert.equal(await page.locator('#metaShow span').evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  await page.focus('#btnAddChapter');
  await key('Tab');
  assert.equal(await active.getAttribute('data-scene-id'), 'c0s0');
  assert.notEqual(await active.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await key('End');
  assert.equal(await active.getAttribute('data-scene-id'), 'c4s9');
  await key('ArrowLeft');
  await key('ArrowLeft');
  assert.equal(await active.getAttribute('aria-expanded'), 'false');
  await key('Home');
  assert.equal(await active.getAttribute('data-chapter-id'), 'c0');
  await key('End');
  assert.equal(await active.getAttribute('data-chapter-id'), 'c4');
  await key('ArrowRight');
  await key('ArrowRight');
  assert.equal(await active.getAttribute('data-scene-id'), 'c4s0');
  await key('Tab');
  assert.equal(await page.locator('#chapterList :focus').count(), 0);
  await key('Shift+Tab');
  await key('ArrowLeft');
  await key('Tab');
  assert.equal(await page.locator('.tc-add:focus').count(), 1);
  await key('Enter');
  assert.equal(await page.locator('.tree-scene').count(), 51);
  assert.equal(await active.getAttribute('aria-selected'), 'true');
});

test('keyboard rename traps focus and restores the edited row, including after a tree rebuild', async t => {
  const page = await manuscript(t, 1366, 768);
  const key = name => page.keyboard.press(name);
  await page.focus('.tree-scene.active');
  await key('ArrowDown');
  await key('F2');
  const input = page.locator('#modalInput');
  assert.equal(await input.getAttribute('aria-labelledby'), 'modalBody');
  await key('Control+Shift+f');
  assert.equal(await page.locator('body.focus').count(), 0);
  await key('Shift+Tab');
  assert.equal(await page.locator('#modalOk:focus').count(), 1);
  await key('Tab');
  await input.fill('Особая сцена');
  await key('Enter');
  assert.equal(await page.textContent('.tree-scene:focus .ts-title'), 'Особая сцена');
  assert.equal(await page.locator('.tree-scene.active').getAttribute('data-scene-id'), 'c0s0');
  await key('ArrowLeft');
  await key('F2');
  await input.fill('Отмена');
  await key('Escape');
  assert.equal(await page.textContent('.tc-row:focus .tc-title'), 'Глава 0');
  await key('Control+PageDown');
  assert.equal(await page.textContent('.bc-scene'), 'Особая сцена');
  await key('Control+PageUp');
  assert.equal(await page.locator('.tree-scene.active').getAttribute('data-scene-id'), 'c0s0');
});

test('route deletion confirmation stays above the editor and returns focus on cancel', async t => {
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  t.after(() => page.close());
  await page.goto(server.url);
  await openNovel(page, await writeTempNovel('map.novel', {
    title: 'Journey', chapters: [{ title: 'Chapter', scenes: [{ title: 'Departure' }] }],
    locations: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    settings: { worldMap: {
      locations: { a: { x: 0.25, y: 0.5 }, b: { x: 0.75, y: 0.5 } },
      routes: [{ id: 'route', name: 'Road', fromLocationId: 'a', toLocationId: 'b' }]
    } }
  }));
  await page.click('#navMap');
  const box = await page.locator('#mapCanvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 11);
  await page.click('#rfDelete', { timeout: 5000 });
  await page.click('#modalCancel', { timeout: 3000 });
  assert.equal(await page.locator('#rfDelete:focus').count(), 1);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#modalOk:focus').count(), 1);
  await page.keyboard.press('Enter');
  assert.equal(await page.isVisible('#routeOverlay'), false);
  assert.equal(await page.isVisible('#mapOverlay'), true);
});
