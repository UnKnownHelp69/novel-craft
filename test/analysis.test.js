import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/js/lib/analysis.js';

function report(...runs) {
  return analyze(runs.map((text, runIndex) => ({ scene: 1, runIndex, text })));
}

test('repetition patterns keep precise source positions, including combining marks and emoji', () => {
  const text = '🌘 Дождь опять дождь. Дождь шумит. Дождь стучит.';
  const { groups } = report(text, 'Дождь опять дождь.');
  assert.equal(groups.paragraphs.count, 1);
  assert.equal(groups.phrases.count, 1);
  assert.equal(groups.openings.count, 2);
  assert.equal(groups.shortRun.count, 1);
  const hit = groups.nearby.items[0];
  assert.deepEqual(hit.pair, [5, 12]);
  assert.equal(text.slice(hit.index, hit.index + hit.length), 'Дождь опять дождь');
  assert.equal(report('café cafe\u0301').repeated[0].length, 10);
  assert.equal(report('море ' + 'и '.repeat(11) + 'море').groups.nearby.count, 1);
  assert.equal(report('море ' + 'и '.repeat(12) + 'море').groups.nearby.count, 0);
});

test('local patterns and paired punctuation stop at scene boundaries, repeated phrases span the scope', () => {
  const { groups } = analyze([{ scene: 1, text: '«Снег идёт. Снег идёт с утра.' },
    { scene: 2, text: 'Снег идёт с утра.»' }]);
  assert.equal(groups.openings.count, 0);
  assert.equal(groups.paragraphs.count, 0);
  assert.equal(groups.shortRun.count, 0);
  assert.equal(groups.unpaired.count, 2);
  assert.equal(groups.phrases.count, 1);
  assert.equal(report('дождь и', 'снег идёт', 'и снег идёт').groups.phrases.count, 0);
  assert.equal(report('«Кто там?', 'Я (это я)»').groups.unpaired.count, 0);
});

test('punctuation and rhythm use sentence boundaries and preserve numerals and initials', () => {
  const r = report('А. С. Пушкин. Dr. Smith paid 3.14. Я. Я тут?! “Yes…” ... [', 'А, б, в, г; д.');
  assert.equal(r.sentences, 6);
  assert.equal(r.groups.clauses.count, 1);
  assert.equal(r.groups.emphatic.count, 1);
  assert.equal(r.groups.ellipses.count, 2);
  assert.equal(r.groups.unpaired.items[0].text, '[');
  const sentence = n => 'вот '.repeat(n) + '.';
  assert.deepEqual(report(...[5, 6, 15, 16, 30, 31].map(sentence)).lengths.map(x => x.count), [1, 2, 2, 1]);
  assert.equal(report(sentence(120), sentence(121)).groups.dense.count, 1);
});

test('MATTR-50 averages complete sliding windows and excludes fragments across scenes', () => {
  const words = Array.from({ length: 50 }, (_, i) => 'word' + i);
  assert.equal(report(words.join(' ')).mattr, 1);
  assert.equal(report(words.join(' '), 'word49').mattr, 0.99);
  assert.equal(report('вода '.repeat(50)).mattr, 0.02);
  assert.equal(analyze([1, 2].map(scene => ({ scene, text: 'sun '.repeat(49) }))).mattr, null);
  assert.equal(report('').mattr, null);
});
