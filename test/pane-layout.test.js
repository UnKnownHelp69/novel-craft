import test from 'node:test';
import assert from 'node:assert/strict';
import { layouts, countPanes, zone, planDrop } from '../src/js/lib/pane-layout.js';

test('pane drop zones follow the edges even in very wide or tall editors', () => {
  for (const [width, height] of [[1200, 250], [240, 680]]) {
    const rect = { left: 325, top: 50, width, height };
    for (const [x, y, expected] of [[.5,.5,'center'],[.05,.5,'left'],[.96,.5,'right'],[.5,.1,'top'],[.5,.88,'bottom']]) {
      assert.equal(zone(rect, rect.left + width * x, rect.top + height * y), expected);
    }
  }
});

test('splitting a row preserves independent widths, while a centre drop swaps or replaces', () => {
  const rows = [['a','b'], ['c']];
  assert.deepEqual(planDrop(rows, 'd', 'c', 'left'), [['a','b'], ['d','c']]);
  assert.deepEqual(planDrop(rows, 'b', 'c', 'center'), [['a','c'], ['b']]);
  assert.deepEqual(planDrop(rows, 'd', 'b', 'center'), [['a','d'], ['c']]);
  assert.deepEqual(planDrop(rows, 'c', 'b', 'right'), [['a','b','c']]);
  assert.deepEqual(planDrop([['a','b']], 'c', 'a', 'top'), [['c'],['a','b']]);
  assert.equal(planDrop([['a','b','c'], ['d','e','f']], 'g', 'f', 'left'), null);
});

test('every successful movement fits a menu layout and never loses an unrelated pane', () => {
  const allowed = new Set(layouts.map(shape => shape.join()));
  assert.equal(allowed.size, 12);
  for (const shape of layouts) {
    let n = 0;
    const rows = shape.map(size => Array.from({ length:size }, () => ++n));
    assert.equal(n, countPanes(shape));
    const original = structuredClone(rows);
    for (const edge of ['left','right','top','bottom','center']) {
      for (const source of [0, ...rows.flat()]) {
        for (const target of rows.flat()) {
          const next = planDrop(rows, source, target, edge);
          assert.deepEqual(rows, original);
          if (!next) continue;
          assert.ok(allowed.has(next.map(row => row.length).join()));
          const replaced = !source && edge === 'center';
          const expected = new Set([...original.flat(), source]);
          if (replaced) expected.delete(target);
          assert.equal(next.flat().length, expected.size);
          assert.deepEqual(new Set(next.flat()), expected);
        }
      }
    }
  }
});
