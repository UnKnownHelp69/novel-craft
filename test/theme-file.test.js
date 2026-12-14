import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themes } from '../src/js/lib/themes.js';
import { encodeTheme, decodeTheme, savedThemes, contrast, weakPair, maxThemeBytes } from '../src/js/lib/theme-file.js';
import { newNovel } from '../src/js/lib/model.js';

test('export and import both palettes without sharing references or accepting additional properties', () => {
  for (const family of Object.values(themes)) {
    const file = JSON.parse(encodeTheme('  Лес  ', family));
    file.id = 'graphite';
    file.dark.extra = 'background-image';
    const entry = decodeTheme(JSON.stringify(file));
    assert.deepEqual(entry, { name: 'Лес', dark: family.dark, light: family.light });
    assert.notEqual(family.dark, entry.dark);
    assert.ok(!weakPair(entry.light) && !weakPair(entry.dark));
  }
});

test('reject incomplete, oversized, malformed and unsupported theme data', () => {
  const valid = JSON.parse(encodeTheme('Paper', themes.gold));
  for (const overrides of [{ format: 'book' }, { version: 2 }, { name: ' ' }, { name: 18 },
    { name: 'x'.repeat(41) }, { light: null }, { dark: {} }, { light: { ...valid.light, bg: 'url(file:foo)' } }]) {
    assert.throws(() => decodeTheme(JSON.stringify({ ...valid, ...overrides })));
  }
  assert.throws(() => decodeTheme(' '.repeat(maxThemeBytes) + JSON.stringify(valid)));
  assert.throws(() => decodeTheme('{'));
});

test('unreadable or corrupt local palettes cannot replace built-in themes or hide the valid ones', () => {
  const entry = { ...themes.graphite, id: 'custom-' + crypto.randomUUID(), name: 'Ink' };
  const broken = { ...entry, id: 'custom-' + crypto.randomUUID(), light: { ...entry.light, text: entry.light.bg } };
  assert.deepEqual(weakPair(broken.light), ['text', 'bg']);
  assert.equal(contrast('#ffffff', '#000000'), 21);
  const local = savedThemes([null, broken, { ...entry, id: 'gold' }, { ...entry, id: '__proto__' }, entry]);
  assert.deepEqual([...local.keys()], [entry.id]);
  assert.equal(savedThemes({}).size, 0);
});

test('a fresh project always starts with one empty scene and no example material', () => {
  const book = newNovel('New');
  assert.equal(book.chapters.length, 1);
  assert.equal(book.chapters[0].scenes.length, 1);
  const [scene] = book.chapters[0].scenes;
  assert.equal(scene.content + scene.markdownContent + scene.synopsis, '');
  assert.deepEqual([scene.notes, book.characters, book.locations, book.races], [[], [], [], []]);
});
