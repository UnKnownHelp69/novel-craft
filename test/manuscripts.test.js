import test from 'node:test';
import assert from 'node:assert/strict';
import { trimAutomaticHistory, checkpoint, hunks } from '../src/js/lib/versions.js';
import { typographyChanges } from '../src/js/lib/typography.js';
import { wordArchive, IMPORT_LIMIT } from '../src/js/lib/word-archive.js';
import { buildFb2 } from '../src/js/lib/fb2.js';
import { wordFixture } from '../e2e/docx-fixture.mjs';

test('named versions survive automatic rotation without recursive copies', () => {
  const scene = { content: 'first', markdownContent: '*first*' };
  checkpoint(scene, scene, 'Draft');
  for (let i = 0; i < 12; i++) {
    scene.content = 'v' + i;
    checkpoint(scene, scene);
    checkpoint(scene, scene);
  }
  assert.equal(scene.versions.length, 11);
  assert.equal(scene.versions.at(-1).markdownContent, '*first*');
  assert.equal(scene.versions.at(-2).content, 'v2');
  assert.ok(scene.versions.every(version => !version.versions));
});

test('applying all fragments restores insertions and deletions, with bounded large diffs', () => {
  const old = ['before', 'same', 'old', 'after', 'last'];
  const current = ['same', 'new', 'after', 'last', 'tail'];
  const diffs = hunks(old, current);
  assert.equal(diffs.length, 3);
  for (const diff of diffs.reverse()) current.splice(diff.from, diff.to - diff.from, ...diff.old);
  assert.deepEqual(current, old);
  assert.deepEqual(hunks(old, current), []);
  assert.equal(hunks(Array(2000).fill('a'), Array(2000).fill('b')).length, 1);
});

test('typography respects quote nesting, apostrophes, hyphens and repeated passes', () => {
  function convert(text, lang = 'ru') {
    for (const { index, length, value } of typographyChanges(text, lang).reverse()) {
      text = text.slice(0, index) + value + text.slice(index + length);
    }
    return text;
  }
  const russian = '«Он сказал „привет“»\u00a0— в\u00a0саду…';
  assert.equal(convert('"Он сказал "привет"" - в саду...'), russian);
  assert.equal(convert(russian), russian);
  assert.equal(convert('"It\'s blue-green..."', 'en'), '“It’s blue-green…”');
});

test('Word import verifies compressed data and limits expanded bytes before decompression', async () => {
  const zip = wordFixture();
  const part = 'word/document.xml';
  assert.match(new TextDecoder().decode(await wordArchive(zip)(part)), /Берег/);
  const central = zip.readUInt32LE(zip.length - 6);
  zip[central + 16] ^= 1;
  await assert.rejects(wordArchive(zip)(part), /Damaged/);
  zip.writeUInt32LE(IMPORT_LIMIT + 1, central + 24);
  await assert.rejects(wordArchive(zip)(part), RangeError);
  assert.throws(() => wordArchive(zip.subarray(0, 5)), /Unsupported/);
});

test('FB2 escapes metadata and preserves images, emphasis and paragraph boundaries', () => {
  const xml = buildFb2([{ type: 'chapter', title: 'Starts' }, { type: 'scene' }],
    { titleText: 'A & B', language: 'en', author: '<Name>' },
    () => [{ tag: 'p', runs: [{ text: 'X\nY', i: true }, { image: 'data:image/png;base64,QQ==' }] }],
    { id: 'one', date: '2026-01-01', cover: 'data:image/jpeg;base64,QQ==' });
  assert.match(xml, /<book-title>A &amp; B<\/book-title>/);
  assert.match(xml, /&lt;Name&gt;/);
  assert.match(xml, /<coverpage><image l:href="#img0"\/><\/coverpage>/);
  assert.match(xml, /<emphasis>X<\/emphasis><\/p><p><emphasis>Y<\/emphasis><image l:href="#img1"/);
  assert.equal(xml.match(/<binary /g).length, 2);
});

test('automatic history shares a UTF-8 byte budget across chapters, preserving named points', () => {
  const older = { content: 'Я'.repeat(100), at: '2025' };
  const newer = { content: 'hello', markdownContent: 'Я'.repeat(100), at: '2026' };
  const manual = { ...older, name: 'My draft' };
  const a = { versions: [manual, older] }, b = { versions: [newer] };
  const book = { chapters: [{ scenes: [a] }, { scenes: [b] }] };
  assert.ok(trimAutomaticHistory(book, 350));
  assert.deepEqual(a.versions, [manual]);
  assert.deepEqual(b.versions, [newer]);
  assert.ok(!trimAutomaticHistory(book, 350));
});
