/* Dirty tracking and the save indicator; the rules are under "Dirty-flag discipline" in
   CLAUDE.md. */
import { recordHistory, saveHistory } from './history.js';
import { $ } from './dom.js';
import { TEXT_BLOCK_TAGS } from './lib/html.js';
import { diskConflict, dirty, isLoadingContent, novel, setDirty } from './state.js';
import { locale, t } from './i18n/index.js';

export let savedContent = {};         // sceneId -> normalizeHTML() snapshot at last save/load
export let savedMd = {};              // sceneId -> markdown snapshot at last save/load

export function markDirty(scene) {
  if (isLoadingContent) return;   // ignore mutations caused by programmatic loads
  recordHistory(scene);
  setDirty(true);
  $('#savedTime').textContent = '';
  $('#statusSave').classList.remove('saved');
  const ind = $('#saveIndicator');
  ind.textContent = t(diskConflict ? 'conflict.paused' : 'status.unsaved');
  ind.classList.remove('saving');
}
let hasSavedFile = false;
let savedAt = null;
export function setSaved(hasFile = true, time = null, current = true) {
  savedAt = time;
  hasSavedFile = hasFile;
  setDirty(!current);
  const ind = $('#saveIndicator');
  ind.classList.remove('saving');
  refreshSaveIndicator();
}

/* Canonical form of scene HTML for the "is this a real edit?" comparison against savedContent.
   contenteditable re-serializes markup it did not change (attribute order, whitespace between
   blocks, <br> spelling, a trailing empty <p> left after deleting everything), and none of that
   may count as an edit. Only for comparing: scene content itself is never normalized. */
export function normalizeHTML(html) {
  try {
    const doc = new DOMParser().parseFromString('<div id="__r">' + (html || '') + '</div>', 'text/html');
    const root = doc.getElementById('__r');
    root.querySelectorAll('*').forEach(el => {
      // Ignore indentation between blocks. A space between inline elements can
      // be the only separator between two words and must trigger a save.
      const gap = el.previousSibling;
      if (TEXT_BLOCK_TAGS.has(el.nodeName) && gap?.nodeType === 3 &&
          TEXT_BLOCK_TAGS.has(gap.previousSibling?.nodeName) && !gap.textContent.trim()) gap.remove();
      // Re-add attributes in sorted order.
      const names = [...el.attributes].map(a => a.name).sort();
      const vals = {};
      names.forEach(n => (vals[n] = el.getAttribute(n)));
      names.forEach(n => el.removeAttribute(n));
      names.forEach(n => el.setAttribute(n, vals[n]));
    });
    let s = root.innerHTML;
    s = s.replace(/<br\s*\/?>/gi, '<br/>');
    s = s.replace(/(?:<p>(?:\s|<br\/>)*<\/p>)+$/i, '');
    return s.trim();
  } catch { return (html || '').trim(); }
}
/* The baseline later edits are compared against, per scene; retaken on every save (manual or
   auto) and every load. */
export function snapshotSaved(point) {
  const written = saveHistory(point);
  savedContent = {};
  savedMd = {};
  if (!written) return;
  written.chapters.forEach(c => (c.scenes || []).forEach(s => {
    savedContent[s.id] = normalizeHTML(s.content);
    savedMd[s.id] = s.markdownContent || '';
  }));
}
/* The indicator's text again, in the current interface language (after a language switch). */
export function refreshSaveIndicator(finished = false) {
  const ind = $('#saveIndicator');
  if (finished) ind.classList.remove('saving');
  ind.hidden = !novel;
  const saved = !diskConflict && !!novel && !dirty && hasSavedFile && !ind.classList.contains('saving');
  $('#statusSave').classList.toggle('saved', saved);
  $('#savedTime').textContent = saved && savedAt ? savedAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '';
  $('#statusSave').classList.toggle('conflicted', !!diskConflict);
  ind.textContent = t(diskConflict ? 'conflict.paused' : ind.classList.contains('saving') ? 'status.saving' : dirty ? 'status.unsaved' : hasSavedFile ? 'status.saved' : 'status.noFile');
}
export function setSaving() {
  const ind = $('#saveIndicator');
  ind.classList.add('saving');
  refreshSaveIndicator();
}
