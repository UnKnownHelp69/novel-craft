import test from 'node:test';
import assert from 'node:assert/strict';
import { chronology, validDate, validTime } from '../src/js/lib/timeline.js';
import { analyze } from '../src/js/lib/analysis.js';

test('calendar values survive leap days but reject malformed or impossible dates', () => {
  assert.ok(validDate('2024-02-29'));
  for (const day of ['2100-02-29', '2022-13-01', '0000-01-01', null, [], '']) assert.ok(!validDate(day));
  assert.ok(validTime('00:00') && validTime('23:59'));
  for (const time of ['24:00', '00:60', '9:15', {}]) assert.ok(!validTime(time));
});

test('story dates order the view only, breaking ties in manuscript order', () => {
  const day = '1987-09-04';
  const entries = [{}, { storyDate: day, timeOfDay: 'night' }, { storyDate: day, storyTime: '00:10' },
    { storyDate: day, storyTime: '00:10' }, { storyDate: '1901-10-10' }, { storyTime: '03:00' },
    { storyDate: day, timeOfDay: 'morning' }].map((scene, i) => ({ scene, i }));
  assert.deepEqual(chronology(entries).map(e => e.i), [4, 2, 3, 6, 1, 0, 5]);
  assert.deepEqual(entries.map(e => e.i), [0, 1, 2, 3, 4, 5, 6]);
});

test('analysis preserves offsets across mixed scripts, case, punctuation and paragraph boundaries', () => {
  const text = '𝄞 Парус парус! Кто-то. Кто-то...';
  const r = analyze([{ text, runIndex: 6 }, { text: 'Кто-то won’t', runIndex: 7 }]);
  assert.deepEqual([r.words, r.unique, r.sentences, r.repeats], [6, 3, 4, 1]);
  assert.equal(r.frequent[0].word, 'кто-то');
  assert.equal(r.frequent[0].count, 3);
  const hit = r.repeated[0];
  assert.equal(text.slice(hit.index, hit.index + hit.length), 'Парус парус');
  assert.equal(hit.runIndex, 6);
});

test('analysis highlights sentences over thirty words and caps large result lists', () => {
  const r = analyze([{ text: 'word '.repeat(30) + '. ' + 'word '.repeat(200) + '!' }]);
  assert.equal(r.long, 1);
  assert.equal(r.lengthy[0].count, 200);
  assert.equal(r.repeats, 228);
  assert.equal(r.repeated.length, 100);
});
