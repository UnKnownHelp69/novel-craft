import { renderProgress } from './statistics.js';
import { scheduleNotesRender } from './notes.js';
import { $, $$, editor, mdEditor } from './dom.js';
import { stripHtml } from './lib/html.js';
import { novel } from './state.js';
import { markDirty } from './dirty.js';
import { chapterWordCount, currentChapter } from './tree.js';
import { mdMode, scheduleTypewriter } from './editor.js';
import { currentScene } from './tree.js';
import { promptModal } from './dialogs.js';
import { corkboardOpen } from './corkboard.js';
import { fmtNumber, t } from './i18n/index.js';

export let focusMode = false;

export function updateCounters() {
  const goal = novel ? (novel.settings.wordGoal || 80000) : 80000;
  const c = currentChapter();
  const chapWords = c ? chapterWordCount(c) : 0;
  const total = novel ? novel.chapters.reduce((s, x) => s + chapterWordCount(x), 0) : 0;
  // the character counts are for the scene in the editor, read live from whichever view is shown
  const txt = stripHtml(currentScene()?.content || '');
  $('#statChapWords').textContent = $('#detailChap').textContent = fmtNumber(chapWords);
  $('#sheets').textContent = fmtNumber(Math.round(txt.length / 400) / 100);
  $('#statTotalWords').textContent = $('#detailTotal').textContent = fmtNumber(total);
  $('#statChars').textContent = txt.length;
  $('#statCharsNs').textContent = txt.replace(/\s/g, '').length;
  if (novel) renderProgress(total, goal);
  const pct = Math.min(100, Math.round((total / goal) * 100));
  $('#progressBar').style.width = pct + '%';
  $('#goalLabel').textContent = t('panels.goalProgress', { pct, goal: fmtNumber(goal) });
}

/* ---- focus mode ---- */
export function setFocus(on) {
  if (on && !novel) return;
  focusMode = on;
  scheduleTypewriter();
  scheduleNotesRender();
  document.body.classList.toggle('focus', on);
  // focus mode hides the top bar (and its Focus button): the exit button is the mouse way out
  const exit = $('#exitFocus');
  exit.classList.toggle('hidden', !on);
  exit.classList.remove('peek');
  if (on && !corkboardOpen) (mdMode ? mdEditor : editor).focus();
  else if (on && document.activeElement && document.activeElement.closest('#topbar, #leftPanel, #rightPanel')) document.activeElement.blur();
}

export function init() {
  $('#btnGoal').addEventListener('click', () => {
    if (!novel) return;
    promptModal(t('panels.wordGoal'), t('panels.wordGoalPrompt'), String(novel.settings.wordGoal), v => {
      const n = parseInt(v, 10);
      if (n > 0 && n !== novel.settings.wordGoal) {
        novel.settings.wordGoal = n;
        updateCounters();
        markDirty();
      }
    });
  });
  for (const side of ['Left', 'Right']) {
    const panel = $('#' + side.toLowerCase() + 'Panel');
    const btn = $('#toggle' + side);
    btn.onclick = () => {
      if (corkboardOpen) document.body.classList.toggle('board-' + side);
      else panel.classList.toggle('collapsed');
      btn.setAttribute('aria-expanded', panel.offsetWidth > 0);
    };
  }
  new ResizeObserver(scheduleNotesRender).observe($('#editorWrap'));
  $('#btnFocus').addEventListener('click', () => setFocus(!focusMode));
  $('#exitFocus').addEventListener('click', () => setFocus(false));
  $('#exitFocus').addEventListener('mousedown', e => e.preventDefault());   // the caret stays where it was
  /* The exit button peeks in when the pointer reaches the top 8px of the window and stays while
     the pointer is within its own height + 8px, so moving onto it does not hide it again. */
  document.addEventListener('mousemove', e => {
    if (!focusMode) return;
    const exit = $('#exitFocus');
    exit.classList.toggle('peek', e.clientY < (exit.classList.contains('peek') ? exit.offsetHeight + 8 : 8));
  });
}
