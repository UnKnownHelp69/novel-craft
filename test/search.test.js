import test from 'node:test';
import assert from 'node:assert/strict';
import { literalPattern } from '../src/js/lib/search.js';

test('whole-word replacements respect apostrophes, hyphens and quotes', () => {
  const match = (text, query) => text.match(literalPattern(query, false, true));
  assert.deepEqual(match("до-мира Мир-мир 'мир' мир. Мир", 'мир'), ['мир', 'мир', 'Мир']);
  assert.deepEqual(match("can't can’t ‘can’ 'can'", 'can'), ['can', 'can']);
  assert.deepEqual(match('кое-кто Кто-то кто', 'кто'), ['кто']);
  assert.deepEqual(match('чей-то чей-то-то', 'чей-то'), ['чей-то']);
});
