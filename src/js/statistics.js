import { SHEET, chapterChars, inUnit } from './lib/volume.js';
import { $, $$ } from './dom.js';
import { novel } from './state.js';
import { markDirty } from './dirty.js';
import { currentScene, currentChapter } from './tree.js';
import { dayKey, pace, streak } from './lib/progress.js';
import { fmtDate, fmtNumber, t } from './i18n/index.js';
import { updateCounters } from './panels.js';

export function renderProgress({ count: total, goal, unit }) {
  const settings = novel.settings;
  const today = settings.history?.[dayKey()] || 0;
  const change = (today > 0 ? '+' : '') + fmtNumber(today);
  const daily = change + (settings.dailyTarget ? ' / ' + fmtNumber(settings.dailyTarget) : '');
  const ring = $('#dailyProgress');
  ring.hidden = !settings.dailyTarget;
  if (!ring.hidden) ring.style.setProperty('--progress', Math.max(0, Math.min(1, today / settings.dailyTarget)) + 'turn');
  $('#dailyWords').textContent = daily;
  $('#dailyWords').classList.toggle('negative', today < 0);
  $('#totalWords').textContent = fmtNumber(inUnit(total, unit));
  $('#goalWords').textContent = fmtNumber(inUnit(goal, unit)) + (unit === 'words' ? '' : ' ' + t(unit === 'chars' ? 'volume.charsShort' : 'volume.sheetsShort'));
  $('#streak').textContent = t('studio.streak', { n: streak(settings) });
  const scene = currentScene();
  const words = scene.wordCount;
  $('#statScene').textContent = $('#sceneWords').textContent = fmtNumber(words);
  $('#readTime').textContent = t('studio.read', { n: Math.ceil(words / 250) });
  $('#focusCount').textContent = t('cork.wordCount', { n: words }) + ' · ' + t('studio.today') + ' ' + change;
  $('#sceneProgress').style.width = (scene.target ? Math.min(100, words * 100 / scene.target) : 0) + '%';
  $('#sceneProgress').classList.toggle('done', !!scene.target && words >= scene.target);
  if (!$('#statistics').classList.contains('hidden')) renderDetails(total, goal, unit);
}

function renderDetails(total, goal, unit) {
  const settings = novel.settings;
  const chars = novel.chapters.reduce((n, ch) => n + chapterChars(ch), 0);
  $('#chapterChars').textContent = fmtNumber(chapterChars(currentChapter()));
  $('#novelChars').textContent = fmtNumber(chars);
  $('#novelSheets').textContent = fmtNumber(inUnit(chars, 'sheets'));
  const perDay = pace({ ...settings, wordGoal: goal }, total);
  $('#pace').textContent = perDay === null ? '' : isFinite(perDay)
    ? t(unit === 'words' ? 'studio.pace' : 'volume.pace', { count: fmtNumber(perDay) }) : t('studio.noDays');
  const chart = $('#dailyChart');
  chart.replaceChildren();
  const day = new Date();
  day.setDate(day.getDate() - 13);
  const days = Array.from({ length: 14 }, () => {
    const count = settings.history?.[dayKey(day)] || 0;
    const label = fmtDate(day, { day: 'numeric', month: 'short' });
    day.setDate(day.getDate() + 1);
    return { count, label };
  });
  const max = Math.max(1, ...days.map(d => Math.abs(d.count)));
  for (const { count, label } of days) {
    const bar = document.createElement('span');
    bar.style.setProperty('--value', (Math.abs(count) / max * 80 + 2) + 'px');
    bar.classList.toggle('negative', count < 0);
    bar.title = label + ' · ' + fmtNumber(count);
    bar.textContent = label;
    bar.setAttribute('aria-label', bar.title);
    chart.append(bar);
  }
}

export function init() {
  function showGoal() {
    const settings = novel.settings;
    const unit = settings.goalUnit || 'words';
    $('#goalUnit').value = unit;
    const input = $('#wordTarget');
    input.step = input.min = unit === 'sheets' ? String(1 / SHEET) : '1';
    input.value = unit === 'words' ? settings.wordGoal : (settings.characterGoal || 400000) / (unit === 'sheets' ? SHEET : 1);
  }
  $('#goalUnit').onchange = e => {
    novel.settings.goalUnit = e.target.value;
    showGoal();
    markDirty();
    updateCounters();
  };
  const show = () => {
    if (!novel) return;
    $('#statistics').classList.remove('hidden');
    const settings = novel.settings;
    showGoal();
    $('#dailyTarget').value = settings.dailyTarget || '';
    $('#deadline').value = settings.deadline || '';
    $('#daysOff').replaceChildren(t('studio.daysOff'));
    for (let i = 1; i <= 7; i++) {
      const b = document.createElement('button');
      b.textContent = fmtDate(new Date(2024, 0, i), { weekday: 'short' });
      b.setAttribute('aria-pressed', String(!!settings.daysOff?.includes(i % 7)));
      b.onclick = () => {
        const off = new Set(novel.settings.daysOff);
        if (!off.delete(i % 7)) off.add(i % 7);
        b.setAttribute('aria-pressed', String(off.has(i % 7)));
        novel.settings.daysOff = [...off];
        markDirty();
        updateCounters();
      };
      $('#daysOff').append(b);
    }
    updateCounters();
  };
  $('#goalsButton').onclick = $('#statsButton').onclick = show;
  for (const input of $$('#statistics input')) input.onchange = () => {
    const unit = novel.settings.goalUnit || 'words';
    const key = input.id !== 'wordTarget' ? input.id : unit === 'words' ? 'wordGoal' : 'characterGoal';
    let value = input.type === 'date' ? input.value : Number(input.value);
    if (input.id === 'wordTarget' && unit === 'sheets') value = Math.round(value * SHEET);
    if (input.id === 'wordTarget' && (!input.validity.valid || !Number.isSafeInteger(value) || value <= 0)) {
      showGoal();
      return;
    }
    if (!input.validity.valid || (key === 'dailyTarget' && !Number.isSafeInteger(value))) {
      input.value = novel.settings[key] ?? '';
      return;
    }
    if (novel.settings[key] === value) return;
    novel.settings[key] = value;
    markDirty();
    updateCounters();
  };
  let date = dayKey();
  setInterval(() => {
    if (dayKey() !== date) {
      date = dayKey();
      updateCounters();
    }
  }, 30000);
}
