import { $, $$ } from './dom.js';
import { novel } from './state.js';
import { markDirty } from './dirty.js';
import { currentScene } from './tree.js';
import { dayKey, pace, streak } from './lib/progress.js';
import { fmtDate, fmtNumber, t } from './i18n/index.js';
import { updateCounters } from './panels.js';

export function renderProgress(total, goal) {
  const settings = novel.settings;
  const today = settings.history?.[dayKey()] || 0;
  const change = (today > 0 ? '+' : '') + fmtNumber(today);
  const daily = change + (settings.dailyTarget ? ' / ' + fmtNumber(settings.dailyTarget) : '');
  $('#dailyWords').textContent = daily;
  $('#dailyWords').classList.toggle('negative', today < 0);
  $('#totalWords').textContent = fmtNumber(total);
  $('#goalWords').textContent = fmtNumber(goal);
  $('#streak').textContent = t('studio.streak', { n: streak(settings) });
  const scene = currentScene();
  const words = scene.wordCount;
  $('#statScene').textContent = $('#sceneWords').textContent = fmtNumber(words);
  $('#readTime').textContent = t('studio.read', { n: Math.ceil(words / 250) });
  $('#focusCount').textContent = t('cork.wordCount', { n: words }) + ' · ' + t('studio.today') + ' ' + change;
  $('#sceneProgress').style.width = (scene.target ? Math.min(100, words * 100 / scene.target) : 0) + '%';
  $('#sceneProgress').classList.toggle('done', !!scene.target && words >= scene.target);
  if (!$('#statistics').classList.contains('hidden')) renderDetails(total);
}

function renderDetails(total) {
  const settings = novel.settings;
  const perDay = pace(settings, total);
  $('#pace').textContent = perDay === null ? '' : isFinite(perDay)
    ? t('studio.pace', { count: fmtNumber(perDay) }) : t('studio.noDays');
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
  const show = () => {
    if (!novel) return;
    $('#statistics').classList.remove('hidden');
    const settings = novel.settings;
    $('#wordTarget').value = settings.wordGoal;
    $('#dailyTarget').value = settings.dailyTarget || '';
    $('#deadline').value = settings.deadline || '';
    $('#daysOff').replaceChildren(t('studio.daysOff'));
    for (let i = 1; i <= 7; i++) {
      const b = document.createElement('button');
      b.textContent = fmtDate(new Date(2024, 0, i), { weekday: 'short' });
      b.setAttribute('aria-pressed', !!settings.daysOff?.includes(i % 7));
      b.onclick = () => {
        const off = new Set(novel.settings.daysOff);
        if (!off.delete(i % 7)) off.add(i % 7);
        b.setAttribute('aria-pressed', off.has(i % 7));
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
    const key = input.id === 'wordTarget' ? 'wordGoal' : input.id;
    const value = input.type === 'date' ? input.value : Number(input.value);
    if (!input.validity.valid || (key === 'wordGoal' && value < 1)) {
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
