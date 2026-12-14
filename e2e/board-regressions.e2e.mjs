import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, openNovel, serveApp, writeTempNovel } from './support.mjs';

test('card previews fit whole lines, edit controls clear long titles and the drop point stays visible', async t => {
  const server = await serveApp({ csp: true });
  t.after(() => server.close());
  const browser = await launchChromium();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU' });
  await page.goto(server.url);
  await page.waitForSelector('#emptyState');
  const title = 'Длинное название сцены '.repeat(4);
  const synopsis = 'Сильный ветер на берегу моря. '.repeat(30);
  const scenes = ['a', 'b', 'c'].map(id => ({ id, title, synopsis, content: '', povCharacter: 'p' }));
  await openNovel(page, await writeTempNovel('board.novel', {
    title: 'История', chapters: [{ id: 'one', title: 'Глава', scenes }],
    characters: [{ id: 'p', name: 'Мара Пенроуз' }]
  }));
  await page.click('#btnCorkboard');
  await page.evaluate(() => document.fonts.ready);
  const card = page.locator('#corkGrid .cork-card[data-scene-id=a]');
  const text = card.locator('.card-summary');
  for (const viewport of [{ width: 900, height: 500 }, { width: 1093, height: 614 }, { width: 1400, height: 900 }]) {
    await page.setViewportSize(viewport);
    const heading = await page.locator('.cork-toolbar h2').boundingBox();
    const add = await page.locator('#boardAdd').boundingBox();
    assert.ok(add.y < heading.y + heading.height, 'the add button is on the first row');
    for (const density of [0, 1, 2]) {
      await page.locator('#corkZoom').evaluate((input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }, density);
      const lines = await text.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
      assert.ok(Number.isInteger(lines) && lines > 1, 'previews show only whole lines');
      assert.equal(await text.evaluate(el => getComputedStyle(el).overflowY), 'hidden');
      await card.hover();
      const label = await card.locator('.cc-title').boundingBox();
      const actions = await card.locator('.cc-actions').boundingBox();
      assert.ok(label.x + label.width <= actions.x);
      assert.ok((await card.locator('.cc-title').getAttribute('title')).includes(title));
    }
  }
  await text.dblclick();
  assert.equal(await text.evaluate(el => getComputedStyle(el).overflowY), 'auto');
  await page.keyboard.press('Escape');
  const from = await text.boundingBox();
  const to = await page.locator('#corkGrid [data-scene-id=c]').boundingBox();
  await page.mouse.move(from.x + 8, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + 8, to.y + 8, { steps: 6 });
  const marker = await page.locator('.cork-insert').boundingBox();
  assert.ok(marker.x < to.x && marker.y < to.y && marker.y + marker.height > to.y + to.height);
  assert.equal(await page.locator('.cork-floating').evaluate(el => getComputedStyle(el).opacity), '1');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.locator('.cork-insert').count(), 0);
});
