import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_MODULES, exposeApp, launchChromium, serveApp } from './support.mjs';

let browser, server;
test.before(async () => { browser = await launchChromium(); server = await serveApp({ csp: true }); });
test.after(async () => { await browser?.close(); await server?.close(); });

async function graph(t, characters) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(server.url);
  await page.evaluate(exposeApp, APP_MODULES);
  await page.evaluate(list => {
    const n = app.newNovel('Graph');
    n.characters = list;
    app.setCurrentNovel(n, 'graph.novel');
    app.openGraph();
  }, characters);
  await page.waitForFunction(() => document.getElementById('graphCanvas').width > 300);
  return page;
}

const positions = page => page.evaluate(() => JSON.parse(app.serializeNovel(app.novel)).characters.map(c => c.graphPosition));
const char = (id, x) => ({ id, name: id, graphPosition: { x, y: 0 } });

test('graph: saving, closing or undoing during auto-arrange uses one final layout', async t => {
  const page = await graph(t, [char('a', -80), char('b', 80)]);
  const initial = await positions(page);
  const saved = await page.evaluate(() => {
    const select = document.getElementById('graphLayout');
    select.value = 'auto';
    select.dispatchEvent(new Event('change'));
    const snapshot = JSON.parse(app.serializeNovel(app.novel));
    app.closeGraph();
    return snapshot.characters;
  });
  assert.equal(saved.some(c => '_target' in c), false);
  const final = saved.map(c => c.graphPosition);
  assert.notDeepEqual(final, initial);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.deepEqual(await positions(page), final);
  await page.evaluate(() => app.stepHistory(false));
  assert.deepEqual(await positions(page), initial);
  await page.evaluate(() => app.stepHistory(true));
  assert.deepEqual(await positions(page), final);
});

test('graph: Escape cancels a drag and moving the mouse on reopen cannot mutate a character', async t => {
  const page = await graph(t, [char('a', 0)]);
  const initial = await positions(page);
  const r = await page.locator('#graphCanvas').boundingBox();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.press('Control+g');
  await page.mouse.move(x + 250, y);
  assert.deepEqual(await positions(page), initial);
  assert.equal(await page.evaluate(() => app.dirty), false);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y);
  await page.mouse.up();
  assert.deepEqual(await positions(page), [{ x: 50, y: 0 }]);
  await page.evaluate(() => app.stepHistory(false));
  assert.deepEqual(await positions(page), initial);
});

test('graph: missing Y coordinate and invalid relationship strength do not break interaction', async t => {
  const page = await graph(t, [
    { ...char('a', 0), graphPosition: { x: 0 }, relationships: [{ targetCharacterId: 'b', strength: 15 }] },
    char('b', -200)
  ]);
  assert.ok(Number.isFinite((await positions(page))[0].y));
  const r = await page.locator('#graphCanvas').boundingBox();
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
  assert.equal(await page.inputValue('#relStrength', { timeout: 2000 }), '10');
});

test('graph: distant nodes are visible and a filtered reset leaves excluded characters alone', async t => {
  const page = await graph(t, [
    { ...char('a', -1250), role: 'main', color: '#ab12cd' },
    { ...char('b', 1250), role: 'minor' }
  ]);
  assert.equal(await page.locator('#graphCanvas').evaluate(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 0xab && data[i + 1] === 0x12 && data[i + 2] === 0xcd) return true;
    }
    return false;
  }), true, 'the left character has a visible marker');
  await page.selectOption('#graphFilter', 'withrel');
  await page.click('#graphReset');
  assert.deepEqual(await positions(page), [{ x: -1250, y: 0 }, { x: 1250, y: 0 }]);
  assert.equal(await page.evaluate(() => app.dirty), false);
  await page.selectOption('#graphFilter', 'main');
  await page.click('#graphReset');
  const [a, b] = await positions(page);
  assert.notEqual(a.x, -1250);
  assert.deepEqual(b, { x: 1250, y: 0 });
});

test('graph: Escape closes only the topmost context menu, then the open panel, then the graph', async t => {
  const page = await graph(t, [char('a', 0)]);
  const canvas = page.locator('#graphCanvas');
  await canvas.dblclick();
  assert.ok(await page.isVisible('#graphPanel'));
  await canvas.click({ button: 'right' });
  assert.ok(await page.isVisible('#ctxMenu'));
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#ctxMenu'), false);
  assert.ok(await page.isVisible('#graphPanel'));
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#graphPanel'), false);
  assert.ok(await page.isVisible('#graphOverlay'));
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#graphOverlay'), false);
});
