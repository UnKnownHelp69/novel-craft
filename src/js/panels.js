import { goalMetrics, inUnit } from './lib/volume.js';
import { loadPrefs, savePrefs } from './settings.js';
import { renderProgress } from './statistics.js';
import { scheduleNotesRender } from './notes.js';
import { $, editor, mdEditor } from './dom.js';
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
  const c = currentChapter();
  const chapWords = c ? chapterWordCount(c) : 0;
  const total = novel ? novel.chapters.reduce((s, x) => s + chapterWordCount(x), 0) : 0;
  // the character counts are for the scene in the editor, read live from whichever view is shown
  const txt = stripHtml(currentScene()?.content || '').replace(/[\r\n]/g, '');
  const chars = Array.from(txt).length;
  $('#statChapWords').textContent = $('#detailChap').textContent = fmtNumber(chapWords);
  $('#sheets').textContent = fmtNumber(inUnit(chars, 'sheets'));
  $('#statTotalWords').textContent = $('#detailTotal').textContent = fmtNumber(total);
  $('#statChars').textContent = chars;
  $('#statCharsNs').textContent = Array.from(txt.replace(/\s/g, '')).length;
  const metrics = novel ? goalMetrics(novel, total) : { count: 0, goal: 80000, unit: 'words' };
  if (novel) renderProgress(metrics);
  const pct = metrics.count >= metrics.goal ? 100 : Math.min(99, Math.round((metrics.count / metrics.goal) * 100));
  $('#progressBar').style.width = pct + '%';
  $('#goalLabel').textContent = t('panels.goalProgress', { pct, goal: fmtNumber(inUnit(metrics.goal, metrics.unit)) });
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
  else if (on && document.activeElement instanceof HTMLElement && document.activeElement.closest('#topbar, #leftPanel, #rightPanel')) document.activeElement.blur();
}

// The saved width is a preference. Flexbox can still shrink either panel
// when the window narrows, keeping the writing column usable.
function resizable(panel, side) {
  const grip = $('.panel-grip', panel);
  const direction = side === 'Left' ? 1 : -1;
  const key = side.toLowerCase() + 'Width';
  const min = parseInt(getComputedStyle(panel).minWidth, 10);
  const preferredMax = () => Math.max(min, parseFloat(getComputedStyle(panel).maxWidth));
  const max = () => {
    if (getComputedStyle(panel).position === 'absolute') return Math.min(preferredMax(), innerWidth - $('#rail').offsetWidth);
    const editor = $('#editorArea');
    return Math.min(preferredMax(), panel.offsetWidth + editor.offsetWidth - parseFloat(getComputedStyle(editor).minWidth));
  };
  const apply = width => {
    panel.style.width = width == null ? '' : Math.max(min, Math.min(max(), Math.round(width))) + 'px';
  };
  const persist = () => {
    const prefs = loadPrefs();
    if (panel.style.width) prefs[key] = parseInt(panel.style.width, 10);
    else delete prefs[key];
    savePrefs(prefs);
  };
  const saved = loadPrefs()[key];
  if (Number.isFinite(saved)) panel.style.width = Math.max(min, Math.min(preferredMax(), saved)) + 'px';
  grip.setAttribute('aria-valuemin', min);
  const measure = new ResizeObserver(() => {
    $('#toggle' + side).setAttribute('aria-expanded', panel.offsetWidth > 0);
    if (!panel.offsetWidth) return;
    grip.setAttribute('aria-valuemax', Math.round(max()));
    grip.setAttribute('aria-valuenow', panel.offsetWidth);
  });
  measure.observe(panel);
  measure.observe($('#editorArea'));
  let drag;
  const finish = commit => {
    if (!drag) return;
    if (!commit) panel.style.width = drag.original;
    else if (panel.style.width !== drag.original) persist();
    const id = drag.id;
    drag = null;
    grip.classList.remove('resizing');
    document.body.classList.remove('resizing-panel');
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
  };
  grip.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary) return;
    drag = { id: e.pointerId, start: e.clientX, width: panel.offsetWidth, original: panel.style.width };
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('resizing');
    document.body.classList.add('resizing-panel');
  };
  grip.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const requested = drag.width + direction * (e.clientX - drag.start);
    // Collapse after dragging through a quarter of the minimum panel.
    // A stationary pointer at the resize limit can never close the panel.
    if (requested < min * 0.75) {
      finish(false);
      if (panel.offsetWidth) $('#toggle' + side).click();
    } else apply(requested);
  };
  grip.onpointerup = e => { if (drag?.id === e.pointerId) finish(true); };
  grip.onlostpointercapture = grip.onpointercancel = () => finish(false);
  window.addEventListener('blur', () => finish(false));
  grip.ondblclick = () => { apply(null); persist(); };
  grip.onkeydown = e => {
    if (e.key === 'Escape' && drag) finish(false);
    else if (e.key === 'Enter') apply(null);
    else if (e.key === 'Home') apply(min);
    else if (e.key === 'End') apply(max());
    else if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      apply(panel.offsetWidth + (e.key === 'ArrowRight' ? 1 : -1) * direction * (e.shiftKey ? 40 : 10));
    } else return;
    e.preventDefault();
    persist();
  };
}

export function init() {
  $('#btnGoal').addEventListener('click', () => {
    if (!novel) return;
    if (novel.settings.goalUnit && novel.settings.goalUnit !== 'words') { $('#statsButton').click(); return; }
    promptModal(t('panels.wordGoal'), t('panels.wordGoalPrompt'), String(novel.settings.wordGoal), v => {
      const n = Number(v);
      if (Number.isSafeInteger(n) && n > 0 && n !== novel.settings.wordGoal) {
        novel.settings.wordGoal = n;
        updateCounters();
        markDirty();
      }
    });
  });
  for (const side of ['Left', 'Right']) {
    const panel = $('#' + side.toLowerCase() + 'Panel');
    resizable(panel, side);
    const btn = $('#toggle' + side);
    btn.onclick = () => {
      if (corkboardOpen) document.body.classList.toggle('board-' + side);
      else {
        panel.classList.toggle('collapsed');
        panel.toggleAttribute('data-user-closed', panel.classList.contains('collapsed'));
      }
      btn.setAttribute('aria-expanded', panel.offsetWidth > 0);
    };
  }
  // Typewriter mode changes the padding without resizing the content box.
  // Margin dots are positioned relative to the outside of that padding.
  new ResizeObserver(() => {
    scheduleNotesRender();
    scheduleTypewriter();
  }).observe($('#editorWrap'), { box: 'border-box' });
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
