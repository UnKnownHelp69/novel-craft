import { checkpoint, trimAutomaticHistory } from './lib/versions.js';
/* Bounded undo history for the open novel. Snapshots share unchanged branches and
   strings. Ordinary typing copies only the edited scene and its path to the root. */
import { currentSceneId, novel, setDirty, setNovel } from './state.js';
import { editor, mdEditor } from './dom.js';
import { currentChapter, currentScene } from './tree.js';
import { refreshUI } from './novel-file.js';
import { refreshSaveIndicator } from './dirty.js';
import { clearBackup } from './autosave.js';
import { mdMode } from './editor.js';
import { corkboardOpen, renderCorkboard } from './corkboard.js';
import { graphOpen, openGraph } from './graph.js';
import { mapOpen, openMap } from './map.js';
import { compOpen, openCompile } from './compile.js';

// Undo/redo replaces the entire live model but stays in the same file session.
export let historySession = 0;
export function currentRevision() { return entries[index]; }
let entries = [], index = -1, saved = null, group = null;
let pendingWrite = null;
const savedScenes = new Map();
let selectedScene = null, beforeCaret = null;
const LIMIT = 80;

// Novel data is a JSON tree. Reuse the previous immutable node when every child matches.
function snapshot(value, old) {
  if (value === null || typeof value !== 'object') return value;
  const keys = Object.keys(value);
  let same = old != null && typeof old === 'object' && Array.isArray(value) === Array.isArray(old) &&
    Object.keys(old).length === keys.length;
  const children = keys.map(key => {
    const child = snapshot(value[key], old?.[key]);
    if (!Object.hasOwn(old ?? {}, key) || child !== old[key]) same = false;
    return [key, child];
  });
  if (same) return old;
  return Array.isArray(value) ? children.map(([, child]) => child) : Object.fromEntries(children);
}

function sceneSnapshot(scene, previous) {
  const chapter = currentChapter();
  const ci = novel.chapters.indexOf(chapter), si = chapter.scenes.indexOf(scene);
  const oldChapter = previous.chapters[ci];
  if (oldChapter?.scenes[si]?.id !== scene.id) return snapshot(novel, previous);
  const changed = snapshot(scene, oldChapter.scenes[si]);
  if (changed === oldChapter.scenes[si]) return previous;
  const scenes = oldChapter.scenes.slice();
  scenes[si] = changed;
  const chapters = previous.chapters.slice();
  chapters[ci] = { ...oldChapter, wordCount: chapter.wordCount, scenes };
  // Text edits also replace the per-day word ledger. Include it in the same undo step.
  const settings = { ...previous.settings, history: snapshot(novel.settings.history, previous.settings.history) };
  return { ...previous, chapters, settings };
}

export function resetHistory() {
  historySession++;
  pendingWrite = null;
  entries = [{ model: snapshot(novel), sceneId: currentSceneId }];
  index = 0;
  saved = entries[0];
  selectedScene = currentSceneId;
  group = null;
}

export function finishTyping() { group = null; }
export function rememberSelection() {
  finishTyping();
  selectedScene = currentSceneId;
}
export function forgetSavedHistory() { saved = null; savedScenes.clear(); }

function caretPosition() {
  if (mdMode && document.activeElement === mdEditor) return { source: mdEditor.selectionEnd };
  const sel = getSelection();
  if (mdMode || !sel.focusNode || !editor.contains(sel.focusNode)) return null;
  const path = [];
  for (let node = sel.focusNode; node !== editor; node = node.parentNode) {
    path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
  }
  return { path, offset: sel.focusOffset };
}
export function rememberCaret() { beforeCaret = caretPosition(); }

function restoreCaret(caret) {
  if (mdMode) {
    mdEditor.focus();
    const offset = caret?.source ?? mdEditor.value.length;
    mdEditor.setSelectionRange(offset, offset);
    return;
  }
  editor.focus();
  const node = caret?.path?.reduce((parent, i) => parent?.childNodes[i], editor);
  if (node) {
    getSelection().collapse(node, Math.min(caret.offset, node.nodeType === 3 ? node.length : node.childNodes.length));
  } else {
    getSelection().selectAllChildren(editor);
    getSelection().collapseToEnd();
  }
}
// Capture before a write starts so further typing won't coalesce into the
// revision being written. Only a successful write advances the saved pointer.
function captureSavePoint() {
  const entry = currentRevision();
  if (!entry) return;
  finishTyping();
  entry.model = snapshot(novel, entry.model);
  return entry;
}
// Compare the live tree with the immutable save point. This also catches
// changes made by flushNovel() without serializing every image a second time.
export function matchesWrite(point) {
  return !!point && snapshot(novel, point.model) === point.model;
}
export function beginHistoryWrite() {
  pendingWrite = captureSavePoint();
  return pendingWrite;
}
export function cancelHistoryWrite() {
  if (pendingWrite && currentRevision() === saved && pendingWrite !== saved) {
    setDirty(false);
    clearBackup();
  }
  pendingWrite = null;
}
export function saveHistory(point = captureSavePoint()) {
  pendingWrite = null;
  saved = point;
  savedScenes.clear();
  for (const chapter of point?.model?.chapters || []) {
    for (const scene of chapter.scenes) savedScenes.set(scene.id, scene);
  }
  return point?.model;
}
export function recordHistory(scene) {
  if (!novel || index < 0) return;
  const previous = entries[index].model;
  // Only checkpoint the first content change after a save, including bulk edits.
  let added = false;
  if (novel.settings.autoVersions !== false) {
    const remember = sc => {
      const baseline = savedScenes.get(sc.id);
      if (baseline && baseline.content !== sc.content && checkpoint(sc, baseline)) added = true;
    };
    if (scene) remember(scene);
    else {
      const prior = new Map(previous.chapters.flatMap(ch => ch.scenes.map(s => [s.id, s.content])));
      for (const chapter of novel.chapters) for (const sc of chapter.scenes) {
        if (prior.get(sc.id) !== sc.content) remember(sc);
      }
    }
  }
  const pruned = added && trimAutomaticHistory(novel);
  const model = scene && !pruned ? sceneSnapshot(scene, previous) : snapshot(novel, previous);
  if (model === previous) return;
  const now = performance.now();
  const extend = scene && group?.scene === scene && group.mode === mdMode && now - group.time < 750;
  const entry = { model, sceneId: currentSceneId, undoScene: extend ? entries[index].undoScene : selectedScene };
  if (scene) {
    entry.beforeCaret = extend ? entries[index].beforeCaret : beforeCaret;
    entry.afterCaret = caretPosition();
  }
  beforeCaret = null;
  selectedScene = currentSceneId;
  if (extend) entries[index] = entry;
  else {
    entries.splice(index + 1, entries.length, entry);
    if (entries.length > LIMIT) entries.shift();
    index = entries.length - 1;
  }
  group = scene ? { scene, mode: mdMode, time: now } : null;
}

// A native menu accelerator can arrive while a dialog button has focus.
// Never replay a manuscript edit behind a dialog, even through beforeinput.
export function historyTarget() {
  const field = document.activeElement;
  const overlay = '.modal-overlay:not(.hidden), dialog[open], #notePopup:not(.hidden)';
  const modal = document.querySelector(overlay);
  if (modal && !field?.closest(overlay)) return 'blocked';
  if (field !== editor && field !== mdEditor) {
    if (field instanceof HTMLElement && field.isContentEditable) return 'field';
    if (field instanceof HTMLTextAreaElement) return 'field';
    if (field instanceof HTMLInputElement) {
      return field.selectionStart !== null || field.type === 'number' ? 'field' : 'blocked';
    }
    if (field instanceof HTMLSelectElement) return 'blocked';
  }
  return modal || !novel ? 'blocked' : 'manuscript';
}

export function stepHistory(redo) {
  const next = index + (redo ? 1 : -1);
  if (next < 0 || next >= entries.length) return;
  const focused = document.activeElement === editor || document.activeElement === mdEditor;
  finishTyping();
  const action = redo ? entries[next] : entries[index];
  const sceneId = redo ? action.sceneId : action.undoScene;
  const caret = redo ? action.afterCaret : action.beforeCaret;
  index = next;
  const entry = entries[index];
  setNovel(structuredClone(entry.model));
  refreshUI(sceneId);
  selectedScene = currentSceneId;
  if (corkboardOpen) renderCorkboard();
  if (graphOpen) openGraph();
  if (mapOpen) openMap();
  if (compOpen) openCompile();
  // Undo during a write may select yesterday's disk version just before it
  // is replaced. Keep the close/discard guard active until that write settles.
  const clean = entry === saved && (!pendingWrite || entry === pendingWrite);
  setDirty(!clean);
  if (clean) clearBackup();
  refreshSaveIndicator(true);
  if (focused && currentScene()) restoreCaret(caret);
}
