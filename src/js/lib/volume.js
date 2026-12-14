import { stripHtml } from './html.js';

export const SHEET = 40000;
const counts = new WeakMap();

// Only reparse changed scenes. Character counts exclude paragraph separators.
export function characters(scene) {
  const cached = counts.get(scene);
  if (cached && cached.html === scene.content) return cached.length;
  const length = Array.from(stripHtml(scene.content).replace(/[\r\n]/g, '')).length;
  counts.set(scene, { html: scene.content, length });
  return length;
}
export function chapterChars(chapter) {
  return chapter.scenes.reduce((n, scene) => n + characters(scene), 0);
}
export function goalMetrics(book, words) {
  const unit = book.settings.goalUnit || 'words';
  if (unit === 'words') return { unit, count: words, goal: book.settings.wordGoal };
  const count = book.chapters.reduce((n, ch) => n + chapterChars(ch), 0);
  return { unit, count, goal: book.settings.characterGoal || 400000 };
}
export function inUnit(value, unit) {
  return unit === 'sheets' ? Math.round(value / SHEET * 1000) / 1000 : value;
}
