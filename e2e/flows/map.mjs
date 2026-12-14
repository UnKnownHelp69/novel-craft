import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  flow, eventually, textOf, expectText, expectIndicator, expectShown, sc,
  ch, novelOf, openFixture, save, openTool
} from './harness.mjs';

/* Centres of map pins found by their fill colour on the canvas (pins are filled with the
   location-type colour: city #4a90d9, natural #5cb85c, other #8f887c). */
async function findPins(page, colors) {
  return page.evaluate(cols => {
    const cv = document.getElementById('mapCanvas');
    const k = cv.width / cv.clientWidth;
    const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    const want = cols.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
    const box = want.map(() => null);
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
      const o = (y * cv.width + x) * 4;
      want.forEach((c, i) => {
        if (Math.abs(data[o] - c[0]) <= 2 && Math.abs(data[o + 1] - c[1]) <= 2 && Math.abs(data[o + 2] - c[2]) <= 2) {
          const b = box[i] || (box[i] = { x0: x, y0: y, x1: x, y1: y });
          b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
        }
      });
    }
    const r = cv.getBoundingClientRect();
    return box.map(b => b && { x: r.left + (b.x0 + b.x1) / 2 / k, y: r.top + (b.y0 + b.y1) / 2 / k });
  }, colors);
}

flow('world map: place locations, add a layer and a drawing, add a route, Escape closes', async page => {
  await openFixture(page, novelOf([ch('c1', 'Глава', sc('s1', 'Сцена'))], {
    locations: [{ id: 'town', name: 'Город', type: 'city' }, { id: 'wood', name: 'Лес', type: 'natural' }, { id: 'port', name: 'Порт', type: 'other' }]
  }));
  await openTool(page, 'locs');
  await page.click('#btnWorldMap');
  await expectShown(page, '#mapOverlay');
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#mapLocList .map-loc-row')].map(r => [r.querySelector('.mlr-name').textContent, !!r.querySelector('.mlr-place')]));
  await eventually(rows, [['Город', true], ['Лес', true], ['Порт', true]], 'all unplaced');

  await page.locator('#mapLocList .map-loc-row', { hasText: 'Город' }).locator('.mlr-place').click();
  await eventually(rows, [['Город', false], ['Лес', true], ['Порт', true]], 'Город placed');
  await expectIndicator(page, 'Unsaved');
  await page.click('#mapPlaceAll');
  await eventually(rows, [['Город', false], ['Лес', false], ['Порт', false]], 'all placed');

  assert.equal(await page.locator('#mapLocSearch, .map-side input[type=text]').count(), 0);

  // a drawing layer; draw a stroke on it
  await page.click('#mapAddLayer');
  await eventually(() => page.locator('#mapLayerList .map-layer-row:not(.base) .ml-name').allTextContents(), ['Layer 1'], 'layer row');
  assert.ok((await page.locator('#mapActiveLayer option').allTextContents()).includes('Layer 1'));
  await page.locator('#mapLayerList .map-layer-row:not(.base) .ml-draw').click();
  await expectShown(page, '#mapDrawTools');
  const cv = await page.locator('#mapCanvas').boundingBox();
  await page.mouse.move(cv.x + cv.width * 0.2, cv.y + cv.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(cv.x + cv.width * 0.25, cv.y + cv.height * 0.25, { steps: 5 });
  await page.mouse.move(cv.x + cv.width * 0.3, cv.y + cv.height * 0.2, { steps: 5 });
  await page.mouse.up();
  await page.locator('#mapLayerList .map-layer-row:not(.base) .ml-draw').click();   // back to move/place
  await expectShown(page, '#mapDrawTools', false);

  // a route: Add Route → click Лес → click Порт → name it
  await page.click('#mapAddRoute');
  await expectShown(page, '#mapHint');
  const [, wood, port] = await findPins(page, ['#4a90d9', '#5cb85c', '#8f887c']);
  assert.ok(wood && port, 'pins are drawn on the canvas');
  await page.mouse.click(wood.x, wood.y);
  await eventually(() => textOf(page, '#mapHint'), 'Add Route: click the destination location  (Esc to cancel)', 'route source picked');
  await page.mouse.click(port.x, port.y);
  await expectShown(page, '#routeOverlay');
  await page.click('#rfName');
  await page.keyboard.type('Тракт');
  await page.click('#rfSave');
  await expectShown(page, '#routeOverlay', false);

  await page.keyboard.press('Escape');
  await expectShown(page, '#mapOverlay', false);

  const { data } = await save(page);
  const wm = data.settings.worldMap;
  assert.deepEqual(Object.keys(wm.locations).sort(), ['port', 'town', 'wood']);
  assert.deepEqual([wm.locations.town.x, wm.locations.town.y].map(v => Math.round(v * 100) / 100), [0.5, 0.5]);
  assert.deepEqual(wm.layers.map(l => [l.name, l.drawings.length, l.drawings[0] && l.drawings[0].tool]), [['Layer 1', 1, 'pen']]);
  assert.deepEqual(wm.routes.map(r => [r.fromLocationId, r.toLocationId, r.name]), [['wood', 'port', 'Тракт']]);
});

flow('world map: edit by double clicking list entries, only show details on the canvas', async page => {
  await openFixture(page, novelOf([ch('c', 'День', sc('a', 'Двор', '', {location:'l'}))], {
    locations: [{id:'l', name:'Дом', type:'city', pinColor:'red;display:none'}]
  }));
  await page.click('#navMap');
  const dot = page.locator('.mlr-dot');
  await dot.click();
  await expectShown(page, '#pinEditor', false);
  await page.dblclick('.mlr-name');
  assert.equal(await page.inputValue('#pinHex'), '#4a90d9');
  await page.click('#pinSwatches button:nth-child(3)');
  await page.keyboard.press('Escape');
  await expectShown(page, '#mapOverlay');
  await expectIndicator(page, 'Saved');
  await page.locator('.mlr-location').press('Enter');
  await page.fill('#pinHex', '#AB12CD');
  await page.fill('#pinName', 'Старый дом');
  await page.click('#pinSave');
  await expectText(page, '.mlr-name', 'Старый дом');
  await page.click('.mlr-place');
  const [pin] = await findPins(page, ['#ab12cd']);
  assert.ok(pin);
  await page.mouse.click(pin.x, pin.y);
  await expectShown(page, '#mapDetails');
  await page.mouse.dblclick(pin.x, pin.y);
  await expectShown(page, '#pinEditor', false);
  await expectShown(page, '#mapDetails');
  await page.dblclick('.mlr-name');
  await expectShown(page, '#pinEditor');
  assert.equal(await page.inputValue('#pinColor'), '#ab12cd');
  await page.click('#pinSwatches button:nth-child(3)');
  await page.click('#pinSave');
  assert.ok((await findPins(page, ['#5cb85c']))[0]);
  await page.keyboard.press('Escape');
  await expectText(page, '#metaLoc', 'Старый дом');
  const {data} = await save(page);
  assert.equal(data.locations[0].pinColor, '#5cb85c');
  const placed = data.settings.worldMap.locations.l;
  assert.deepEqual([placed.x, placed.y], [.5, .5]);
  await page.reload();
  await openFixture(page, data, 'pin.novel');
  await page.click('#navMap');
  await dot.dblclick();
  assert.equal(await page.inputValue('#pinHex'), '#5cb85c');
  await page.click('#pinDefault');
  await page.click('#pinSave');
  assert.ok((await findPins(page, ['#4a90d9']))[0]);
  await page.keyboard.press('Escape');
  const reset = (await save(page)).data;
  assert.equal(reset.locations[0].pinColor, undefined);
  assert.deepEqual(reset.settings.worldMap.locations.l, placed);
});

flow('PNG: map and graph ask for a destination, cancellation never starts a download', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('a','Река'))], {title: 'Море: остров'}));
  const downloads = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.evaluate(() => {
    window.writes = [];
    window.showSaveFilePicker = async options => {
      window.suggestion = options.suggestedName;
      if (window.cancelPick) throw new DOMException('Cancel', 'AbortError');
      return { createWritable: async () => ({
        write: async blob => window.writes.push([...new Uint8Array(await blob.slice(0, 8).arrayBuffer())]),
        close: async () => window.writes.push('closed')
      }) };
    };
  });
  const result = () => page.evaluate(() => [window.suggestion, window.writes]);
  const png = [[137,80,78,71,13,10,26,10], 'closed'];
  await page.click('#navMap');
  await page.click('#mapExport');
  await eventually(result, ['Море_ остров-map.png', png], 'the chosen map file contains PNG bytes');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+g');
  await page.evaluate(() => { window.cancelPick = true; });
  await page.click('#graphExport');
  await eventually(result, ['Море_ остров-graph.png', png], 'cancelled graph did not write');
  await page.evaluate(() => { window.cancelPick = false; });
  await page.click('#graphExport');
  await eventually(result, ['Море_ остров-graph.png', [...png, ...png]], 'the graph uses the same picker');
  await page.evaluate(() => { window.showSaveFilePicker = undefined; });
  await page.click('#graphExport');
  await expectShown(page, '#modalOverlay');
  await page.click('#modalCancel');
  assert.deepEqual(downloads, []);
  await page.click('#graphExport');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#modalOk')]);
  assert.deepEqual([...(await readFile(await file.path())).subarray(0, 8)], png[0]);
  assert.equal(downloads.length, 1);
});

flow('world map: cancelling a route or rejecting equal endpoints leaves the file unchanged', async page => {
  const book = novelOf([ch('c','День',sc('a','Река'))], {
    locations: [{id:'a',name:'А',type:'city'}, {id:'b',name:'Б',type:'natural'}],
    settings: {worldMap: { locations:{a:{x:.25,y:.5}, b:{x:.75,y:.5}} }}
  });
  await openFixture(page, book);
  await page.click('#navMap');
  await expectShown(page, '#mapEmptyHint', false);
  const [a, b] = await findPins(page, ['#4a90d9','#5cb85c']);
  assert.ok(a && b);
  const begin = async () => {
    await page.click('#mapAddRoute');
    await page.mouse.click(a.x,a.y);
    await page.mouse.click(b.x,b.y);
    await expectShown(page, '#routeOverlay');
  };
  await begin();
  await page.fill('#rfName','Черновик');
  await page.keyboard.press('Escape');
  await expectIndicator(page, 'Saved');
  await begin();
  await page.fill('#rfName','Берег');
  await page.click('#rfSave');
  await page.keyboard.press('Escape');
  const routes = (await save(page)).data.settings.worldMap.routes;
  assert.equal(routes.length, 1);
  assert.equal(routes[0].name, 'Берег');
  await page.click('#navMap');
  const box = await page.locator('#mapCanvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 11);
  await expectShown(page, '#routeOverlay');
  await page.fill('#rfName','Отменённая правка');
  await page.selectOption('#rfTo', 'a');
  await page.click('#rfSave');
  await expectShown(page, '#routeOverlay');
  await page.click('#rfCancel');
  await page.click('#mapClose');
  assert.deepEqual((await save(page)).data.settings.worldMap.routes, routes);
});

flow('world map: the list survives drawing mode, a hidden pin cannot be dragged, Esc drops a pending drag', async page => {
  await page.setViewportSize({width:900,height:500});
  await openFixture(page, novelOf([ch('c','День',sc('a','Река'))], {
    locations: Array.from({length:10}, (_,i) => ({id:'l'+i,name:'Берег '+i,type:'city'}))
  }));
  await page.click('#navMap');
  await expectShown(page, '#mapEmptyHint');
  await page.locator('.mlr-place').first().click();
  await expectShown(page, '#mapEmptyHint', false);
  await page.click('#mapAddLayer');
  await page.click('.ml-draw');
  assert.ok((await page.locator('#mapLocList').boundingBox()).height >= 100);
  await page.click('.ml-draw');
  const [p] = await findPins(page, ['#4a90d9']);
  const toggle = page.locator('#mapLayerList .base .ml-eye').nth(1);
  await toggle.click();
  await page.mouse.click(p.x, p.y);
  await expectShown(page, '#mapDetails', false);
  await toggle.click();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x+80, p.y+40, {steps: 4});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.click('#navMap');
  await page.mouse.move(p.x+110, p.y+90);
  await page.click('#mapClose');
  const pin = (await save(page)).data.settings.worldMap.locations.l0;
  assert.deepEqual([pin.x,pin.y], [.5,.5]);
});

flow('world map: a broken background fails without erasing a valid one, malformed drawings stay editable', async page => {
  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>';
  await openFixture(page, novelOf([ch('c','День',sc('a','Река'))], {
    settings:{worldMap:{backgroundImage:image, layers:[null, {drawings:[null,{tool:'pen',points:[null,{x:20,y:10}]}]}], routes:[null]}}
  }));
  await page.click('#navMap');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.click('#mapUpload')]);
  await picker.setFiles({ name:'broken.png', mimeType:'image/png', buffer:Buffer.from('bad') });
  await page.getByText('Unable to read the image.', {exact:false}).waitFor({timeout:3000});
  await page.click('#mapClose');
  await expectIndicator(page, 'Saved');
  const map = (await save(page)).data.settings.worldMap;
  assert.equal(map.backgroundImage, image);
  assert.deepEqual(map.layers[0].drawings[0].points, [{x:20,y:10}]);
});

flow('world map: automatic placement leaves earlier pins reachable and details clear of the label', async page => {
  await openFixture(page, novelOf([ch('c','День',sc('s','Море'))], {
    locations: [
      {id:'a',name:'Маяк на Чаячьей скале',type:'city'},
      {id:'b',name:'Лес',type:'natural'},
      {id:'c',name:'Солтмер',type:'other'}
    ]
  }));
  await page.click('#navMap');
  await page.locator('.mlr-place').first().click();
  await page.locator('.mlr-place').first().click();
  await page.click('#mapPlaceAll');
  const pins = await findPins(page, ['#4a90d9','#5cb85c','#8f887c']);
  assert.ok(pins.every(Boolean), 'all three pins are visible');
  for (const [i,p] of pins.entries()) {
    await page.mouse.click(p.x, p.y);
    await expectText(page, '.md-name', ['Маяк на Чаячьей скале', 'Лес', 'Солтмер'][i]);
    const card = await page.locator('#mapDetails').boundingBox();
    assert.ok(card.y > p.y + 32 || card.y + card.height < p.y - 10 ||
      card.x > p.x + 82 || card.x + card.width < p.x - 82, 'details clear the label');
    await page.click('.md-x');
  }
});
