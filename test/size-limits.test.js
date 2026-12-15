import assert from 'node:assert/strict';
import test from 'node:test';
import { dataUrlBytes, materialBytes, usedBytes, FILE_LIMIT, MATERIAL_LIMIT,
  BOOK_LIMIT, exceedsBookLimit } from '../src/js/lib/size-limits.js';

test('binary admission counts prefix and padding before FileReader runs', () => {
  for (const n of [0, 1, 2, 3, 4, 8, 1024]) {
    const data = 'data:image/png;base64,' + Buffer.alloc(n).toString('base64');
    assert.equal(dataUrlBytes(n, 'image/png'), materialBytes({ type: 'image', data }));
  }
  assert.ok(2 * dataUrlBytes(FILE_LIMIT, 'application/pdf') > MATERIAL_LIMIT);
});

test('Markdown cost follows JSON and UTF-8 bytes, including escaped characters', () => {
  const item = { type: 'md', data: 'Привет, "🌳"\n\t\\' };
  const expected = Buffer.byteLength(JSON.stringify(item.data)) - 2;
  assert.equal(usedBytes([item, item]), 2 * expected);
  item.data = '\u0000';
  assert.equal(materialBytes(item), 6);
  assert.equal(exceedsBookLimit(item.data), false);
  assert.equal(exceedsBookLimit('x'.repeat(BOOK_LIMIT + 1)), true);
});
