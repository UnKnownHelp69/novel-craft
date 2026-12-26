import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, pace, recordWords, streak } from '../src/js/lib/progress.js';
import { themes } from '../src/js/lib/themes.js';
import { literalPattern } from '../src/js/lib/search.js';

test('themes supply complete light and dark palettes with readable text and buttons', () => {
  const keys = ['chrome','panel','bg','card','field','text','dim','accent','line','ink'];
  function light(hex) {
    const [r, g, b] = hex.match(/\w\w/g).map(v => parseInt(v, 16) / 255)
      .map(v => v < .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b;
  }
  assert.ok(Object.keys(themes).length >= 5);
  for (const { label, light: day, dark } of Object.values(themes)) {
    assert.ok(light(day.bg) > light(dark.bg));
    for (const p of [day, dark]) {
      for (const key of keys) assert.match(p[key], /^#[0-9a-f]{6}$/i);
      for (const [a,b] of [['text','bg'], ['dim','panel'], ['accent','ink']]) {
        const [low, high] = [light(p[a]), light(p[b])].sort((a,b) => a - b);
        assert.ok((high + .05) / (low + .05) >= 4.5, label + ' ' + a + '/' + b);
      }
    }
  }
});

test('net progress uses local calendar dates, a missed day breaks a streak, today can still qualify', () => {
  const settings = { dailyTarget: 3 };
  const date = new Date(2026, 0, 1, 0, 5);
  assert.equal(dayKey(date), '2026-01-01');
  recordWords(settings, 4, new Date(2025, 11, 31, 23, 55));
  recordWords(settings, -1, date);
  assert.equal(streak(settings, date), 1);
  recordWords(settings, 4, date);
  assert.equal(settings.history['2026-01-01'], 3);
  assert.equal(streak(settings, date), 2);
  assert.equal(streak(settings, new Date(2026, 0, 3)), 0);
});

test('deadline pace counts inclusive local days with optional days off', () => {
  const start = new Date(2026, 11, 11, 22); // Friday
  const settings = { wordGoal: 100, deadline: '2026-12-21', daysOff: [0,6] };
  assert.equal(pace(settings, 30, start), 10);
  settings.deadline = '2026-12-14';
  assert.equal(pace(settings, 31, start), 35);
  settings.deadline = '2026-12-10';
  assert.equal(pace(settings, 99, start), Infinity);
  assert.equal(pace(settings, 101, start), 0);
  assert.equal(pace({}, 30, start), null);
});

test('whole word search treats Cyrillic letters as word characters and escapes regex syntax', () => {
  assert.deepEqual('Мир, мирный мир'.match(literalPattern('мир', false, true)), ['Мир', 'мир']);
  assert.deepEqual('Мир, мирный мир'.match(literalPattern('мир', true, true)), ['мир']);
  assert.deepEqual('[.*] abc'.match(literalPattern('[.*]', false, false)), ['[.*]']);
});

test('rest days bridge a streak, optional writing counts and a missed workday breaks it', () => {
  const settings = { dailyTarget: 10, daysOff: [6, 0], history: { '2026-01-02': 10 } };
  const monday = new Date(2026, 0, 5);
  assert.equal(streak(settings, monday), 1);
  settings.history['2026-01-04'] = 15;
  assert.equal(streak(settings, monday), 2);
  assert.equal(streak(settings, new Date(2026, 0, 6)), 0);
  settings.daysOff = [0, 1, 2, 3, 4, 5, 6];
  assert.equal(streak(settings, monday), 1);
  assert.equal(pace({ deadline: '2026-02-31', wordGoal: 24 }, 1, monday), null);
});
