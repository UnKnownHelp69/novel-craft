import { validDate } from './timeline.js';

// Local calendar dates avoid a UTC rollover in the middle of a writing session.
export function dayKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export function recordWords(settings, delta, date) {
  if (!delta) return;
  const key = dayKey(date);
  settings.history = { ...settings.history, [key]: (settings.history?.[key] || 0) + delta };
}

export function streak(settings, date = new Date()) {
  const { history = {}, dailyTarget } = settings;
  const day = new Date(date);
  const met = () => (history[dayKey(day)] || 0) >= (dailyTarget || 1);
  // Today's unfinished target does not break yesterday's streak.
  if (!met()) day.setDate(day.getDate() - 1);
  const daysOff = new Set(settings.daysOff);
  // A rest day neither costs a streak nor earns one without writing.
  // If all days are off, only consecutive days actually written count.
  let count = 0;
  while (true) {
    if (met()) count++;
    else if (daysOff.size === 7 || !daysOff.has(day.getDay())) break;
    day.setDate(day.getDate() - 1);
  }
  return count;
}

export function pace(settings, words, date = new Date()) {
  const { wordGoal, deadline, daysOff = [] } = settings;
  if (!validDate(deadline)) return null;
  if (words >= wordGoal) return 0;
  const days = 1 + (Date.parse(deadline) - Date.parse(dayKey(date))) / 86400000;
  if (!(days > 0)) return Infinity;
  let writing = Math.floor(days / 7) * (7 - daysOff.length);
  for (let i = 0; i < days % 7; i++) {
    if (!daysOff.includes((date.getDay() + i) % 7)) writing++;
  }
  return Math.ceil((wordGoal - words) / writing);
}
