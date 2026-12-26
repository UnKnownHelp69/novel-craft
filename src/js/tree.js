import { updateTreeTransfer, finishTreeTransfer, cancelTransfer, closePaneButton, syncGrid } from './grid.js';
import { paint, ui } from './ui.js';
import { syncSequence } from './sequence.js';
/* The scene/chapter tree in the left panel. A chapter is a container of scenes. A scene is
   the writing unit that the editor edits; it carries content, per-scene metadata, and margin
   notes. */
import { $, $$, chapterList, editor, mdEditor } from './dom.js';
import { countWords, uuid } from './lib/text.js';
import { mountScene, stripHtml } from './lib/html.js';
import { trimAutomaticHistory } from './lib/versions.js';
import { blankChapter, blankScene } from './lib/model.js';
import {
  currentChapterId, currentSceneId, dirty, isLoadingContent, novel, setCurrentChapterId,
  setCurrentSceneId, setLoadingContent
} from './state.js';
import { rememberPosition } from './library.js';
import { rememberSelection } from './history.js';
import { markDirty } from './dirty.js';
import { nvTitle } from './novel-file.js';
import { mdMode } from './editor.js';
import { htmlToMd, sceneSourceToHtml, sourceForScene } from './lib/markdown.js';
import { updateCounters } from './panels.js';
import { promptModal, toast, toastAction } from './dialogs.js';
import { localBackup } from './autosave.js';
import {
  closeAddNote, reconcileNotes, renderNoteCard, renderNotes, setOpenNoteId
} from './notes.js';
import { corkboardOpen, renderCorkboard } from './corkboard.js';
import { icon } from './icons.js';
import { setPicker, closePicker } from './scene-picker.js';
import { detectLanguage, NOVEL_LANGUAGES } from './lib/language.js';
import { t, fmtDate, fmtNumber, locale } from './i18n/index.js';

// [id stored in the file, label key, icon]; ids the file may hold that are not listed fall back
// to the last entry ('unknown') in timeMeta(). The label is t(key), looked up where it is shown
// (timeLabel), so it follows the interface language.
export const TIME_OF_DAY = [
  ['morning', 'tree.timeMorning', 'sunrise'], ['afternoon', 'tree.timeAfternoon', 'sun'], ['evening', 'tree.timeEvening', 'sunset'],
  ['night', 'tree.timeNight', 'moon'], ['dawn', 'tree.timeDawn', 'sunrise'], ['dusk', 'tree.timeDusk', 'sunset'], ['unknown', 'tree.timeUnknown', 'clock']
];
// [id, label key, colour]; unknown ids fall back to 'draft' in statusMeta().
export const SCENE_STATUS = [
  ['draft', 'tree.statusDraft', '#8f887c'], ['review', 'tree.statusReview', '#e6b422'], ['done', 'tree.statusDone', '#5cb85c']
];
export function timeMeta(id) { return TIME_OF_DAY.find(x => x[0] === id) || TIME_OF_DAY[6]; }
export function statusMeta(id) { return SCENE_STATUS.find(s => s[0] === id) || SCENE_STATUS[0]; }
export function timeLabel(id) { return t(timeMeta(id)[1]); }
export function statusLabel(id) { return t(statusMeta(id)[1]); }

/* currentChapter/currentScene derive from currentSceneId so a stale
   currentChapterId (after a drag/move) can never disagree with the loaded scene. */
export function currentChapter() {
  if (!novel) return null;
  if (currentSceneId) { const f = findScene(currentSceneId); if (f) return f.chapter; }
  return novel.chapters.find(c => c.id === currentChapterId) || novel.chapters[0];
}
export function currentScene() {
  if (!novel) return null;
  if (currentSceneId) { const f = findScene(currentSceneId); if (f) return f.scene; }
  const c = novel.chapters.find(c => c.id === currentChapterId) || novel.chapters[0];
  return c ? (c.scenes[0] || null) : null;
}
export function findScene(id) {
  if (!novel) return null;
  for (const c of novel.chapters) {
    const s = (c.scenes || []).find(x => x.id === id);
    if (s) return { chapter: c, scene: s };
  }
  return null;
}
export function findChapter(id) { return novel ? novel.chapters.find(c => c.id === id) : null; }
export function chapterWordCount(c) { return (c.scenes || []).reduce((s, x) => s + (x.wordCount || 0), 0); }
export function renumber() {
  if (!novel) return;
  novel.chapters.forEach((c, i) => { c.order = i; (c.scenes || []).forEach((s, j) => (s.order = j)); });
}

/* Rebuilds the whole sidebar tree. That detaches every row element, so it must not run while a
   pointer gesture still needs its row (between the two presses of a double-click on a chapter:
   see setChapterCollapsed). Also rewrites every `order` to match the array positions. */
export function renderTree() {
  syncSequence();
  chapterList.replaceChildren();
  if (!novel) return;
  renumber();
  const selected = findScene(currentSceneId);
  if (selected) setCurrentChapterId(selected.chapter.id);
  novel.chapters.forEach((c, ci) => {
    c.wordCount = chapterWordCount(c);
    const chLi = document.createElement('li');
    chLi.className = 'tree-chapter' + (c.collapsed ? ' collapsed' : '') + (c.id === currentChapterId ? ' active' : '');
    chLi.dataset.chapterId = c.id;
    chLi.setAttribute('role', 'none');
    paint(chLi, ui`<div class="tc-row" role="treeitem" tabindex="-1" aria-level="1" aria-labelledby="chapterTitle-${ci}" aria-owns="chapterScenes-${ci}" aria-expanded="${!c.collapsed}">
         <button class="tc-caret" tabindex="-1" aria-label="${t('tree.expandCollapse')}" title="${t('tree.expandCollapse')}">${icon('chevron-down')}</button>
         <span class="tc-num">${ci + 1}.</span>
         <span class="tc-title" id="chapterTitle-${ci}"></span>
         <span class="tc-words">${fmtNumber(c.wordCount)}</span>
         <button class="tc-add" tabindex="-1" aria-label="${t('tree.addSceneToChapter')}" title="${t('tree.addSceneToChapter')}">${icon('plus')}</button>
       </div>
       <ul id="chapterScenes-${ci}" role="group" class="tc-scenes"></ul>`);
    $('.tc-row', chLi).dataset.chapterId = c.id;
    const title = $('.tc-title', chLi);
    title.textContent = c.title;
    title.title = c.title;
    const sceneUl = $('.tc-scenes', chLi);
    (c.scenes || []).forEach(s => {
      const st = statusMeta(s.status);   // the colour is a constant, never file data, so safe unescaped below
      const li = document.createElement('li');
      li.className = 'tree-scene' + (s.id === currentSceneId ? ' active' : '');
      li.dataset.sceneId = s.id;
      li.dataset.chapterId = c.id;
      li.tabIndex = s.id === currentSceneId && !c.collapsed ? 0 : -1;
      li.setAttribute('aria-level', '2');
      li.setAttribute('aria-label', s.title + ' · ' + t(st[1]));
      li.setAttribute('role', 'treeitem');
      li.setAttribute('aria-selected', String(s.id === currentSceneId));
      paint(li, ui`<span class="ts-title"></span>
         <span class="ts-words">${fmtNumber(s.wordCount || 0)}</span>
         <span class="ts-status" style="--sc:${st[2]}" title="${t(st[1])}"></span>`);
      const sceneTitle = $('.ts-title', li);
      sceneTitle.textContent = s.title;
      sceneTitle.title = s.title;
      sceneUl.appendChild(li);
    });
    if (c.id === currentChapterId && c.collapsed) $('.tc-row', chLi).tabIndex = 0;
    chapterList.appendChild(chLi);
  });
  if (!$('[role=treeitem][tabindex="0"]', chapterList)) $('.tc-row', chapterList)?.setAttribute('tabindex', '0');
  syncGrid();
}

/* ---- selection / editor sync ---- */
export function selectScene(sceneId, saveFirst = true) {
  if (saveFirst) saveCurrentScene();
  const f = findScene(sceneId);
  if (!f) return;
  setCurrentChapterId(f.chapter.id);
  setCurrentSceneId(sceneId);
  rememberSelection();
  rememberPosition();
  setOpenNoteId(null);
  closeAddNote();
  loadSceneIntoEditor();
  renderTree();
  updateCounters();
  renderNotes();
  renderNoteCard();
  if (dirty) localBackup();   // a clean novel matches disk; backing it up would plant a stale recovery offer
}
function selectChapter(id) {
  const c = findChapter(id);
  if (!c) return;
  c.collapsed = false;
  if (c.scenes && c.scenes.length) selectScene(c.scenes[0].id);
  else { setCurrentChapterId(id); renderTree(); }
}
export function loadSceneIntoEditor() {
  const wasLoading = isLoadingContent;   // restored, not cleared: refreshUI() holds the flag across its whole pass
  setLoadingContent(true);
  const s = currentScene();
  if (!s) { editor.replaceChildren(); mdEditor.value = ''; }
  else if (mdMode) mdEditor.value = sourceForScene(s);
  else { mountScene(editor, s.content); reconcileNotes(s); }
  $('.editor-scroll').scrollTop = 0;
  mdEditor.scrollTop = 0;
  updateBreadcrumb();
  updateSceneMeta();
  setLoadingContent(wasLoading);
}
export function saveCurrentScene() {
  const s = currentScene();
  if (!s) return;
  const before = s.content;
  // The HTML -> Markdown -> HTML round trip is lossy (fonts, alignment, …), so the HTML is only
  // regenerated when the Markdown was actually edited.
  if (mdMode) { 
    if (mdEditor.value !== htmlToMd(s.content)) {
      s.content = sceneSourceToHtml(mdEditor.value);
    }
    s.markdownContent = mdEditor.value; 
  }
  else { s.content = editor.innerHTML; s.markdownContent = htmlToMd(s.content); }
  s.wordCount = countWords(stripHtml(s.content));
  if (s.content !== before) s.modifiedAt = new Date().toISOString();
  const c = currentChapter();
  if (c) c.wordCount = chapterWordCount(c);
}

/* ---- scene CRUD ---- */
export function addScene(chapterId) {
  const c = chapterId ? findChapter(chapterId) : currentChapter();
  if (!c) return null;
  saveCurrentScene();
  const s = blankScene((c.scenes || []).length);
  c.scenes.push(s);
  c.collapsed = false;
  setCurrentChapterId(c.id);
  setCurrentSceneId(s.id);
  setOpenNoteId(null);
  loadSceneIntoEditor();
  renderTree();
  updateCounters();
  renderNotes();
  renderNoteCard();
  markDirty();
  toast(t('tree.sceneAdded'));
  return s;
}
// Copies have independent notes and version lists. Version text is immutable,
// but pruning the automatic history tracks each snapshot by object identity.
function cloneScene(scene) {
  const copy = { ...scene, id: uuid(), notes: scene.notes.map(n => ({ ...n, id: uuid() })) };
  if (scene.versions) copy.versions = scene.versions.map(v => ({ ...v }));
  return copy;
}
export function duplicateScene(sceneId) {
  saveCurrentScene();
  const f = findScene(sceneId);
  if (!f) return;
  const now = new Date().toISOString();
  const copy = { ...cloneScene(f.scene), title: t('tree.copyTitle', { title: f.scene.title }), createdAt: now, modifiedAt: now };
  const idx = f.chapter.scenes.findIndex(s => s.id === sceneId);
  f.chapter.scenes.splice(idx + 1, 0, copy);
  if (copy.versions?.length) trimAutomaticHistory(novel);
  renderTree();
  markDirty();
  toast(t('tree.sceneDuplicated'));
}
/* Re-render everything a structural change (delete / undo) can affect. */
function refreshAfterStructureChange() {
  setOpenNoteId(null);
  loadSceneIntoEditor();
  renderTree();
  updateCounters();
  renderNotes();
  renderNoteCard();
  if (corkboardOpen) renderCorkboard();
}
/* Deleting is immediate and undoable from the toast (no "cannot be undone" prompt). The
   undo puts the very same object back where it was, so ids, notes and compile items stay
   intact; it does nothing once another novel has been opened. Only the latest deletion can
   be undone: a new one retires the previous Undo, so nothing comes back out of order or into
   a chapter that is gone. */
let dismissUndo = null;
function offerUndo(msg, onUndo) {
  if (dismissUndo) dismissUndo();
  dismissUndo = toastAction(msg, t('tree.undo'), onUndo);
}
export function deleteScene(sceneId) {
  const f = findScene(sceneId);
  if (!f) return;
  const c = f.chapter;
  if (c.scenes.length === 1) { toast(t('tree.keepOneScene')); return; }
  const owner = novel;
  const wasCurrent = currentSceneId === sceneId;
  if (wasCurrent) saveCurrentScene();          // what Undo brings back includes the latest typing
  const idx = c.scenes.findIndex(s => s.id === sceneId);
  const [removed] = c.scenes.splice(idx, 1);
  if (wasCurrent) { setCurrentSceneId(c.scenes[Math.max(0, idx - 1)].id); setCurrentChapterId(c.id); }
  refreshAfterStructureChange();
  markDirty();
  offerUndo(t('tree.sceneDeleted', { title: removed.title }), () => {
    if (novel !== owner || findScene(removed.id) || !findChapter(c.id)) return;
    c.scenes.splice(Math.min(idx, c.scenes.length), 0, removed);
    if (wasCurrent) selectScene(removed.id); else refreshAfterStructureChange();
    if (corkboardOpen) renderCorkboard();
    markDirty();
  });
}
export function renameScene(sceneId) {
  const f = findScene(sceneId);
  if (!f) return;
  promptModal(t('tree.renameScene'), t('tree.newTitle'), f.scene.title, v => {
    if (!v || v === f.scene.title) return;
    f.scene.title = v;
    renderTree(); updateBreadcrumb();
    if (corkboardOpen) renderCorkboard();
    markDirty();
  });
}
export function moveSceneToChapter(sceneId, chapterId) {
  const f = findScene(sceneId);
  const dest = findChapter(chapterId);
  if (!f || !dest || f.chapter.id === chapterId) return;
  if (f.chapter.scenes.length === 1) { toast(t('tree.keepOneScene')); return; }
  const idx = f.chapter.scenes.findIndex(s => s.id === sceneId);
  const [moved] = f.chapter.scenes.splice(idx, 1);
  dest.scenes.push(moved);
  dest.collapsed = false;
  renderTree(); updateBreadcrumb(); updateCounters();
  if (corkboardOpen) renderCorkboard();
  markDirty();
  toast(t('tree.sceneMovedTo', { title: dest.title }));
}

/* ---- chapter CRUD ---- */
function addChapter() {
  if (!novel) return;
  saveCurrentScene();
  const c = blankChapter(novel.chapters.length);
  novel.chapters.push(c);
  setCurrentChapterId(c.id);
  setCurrentSceneId(c.scenes[0].id);
  setOpenNoteId(null);
  loadSceneIntoEditor();
  renderTree();
  updateCounters();
  renderNotes();
  renderNoteCard();
  markDirty();
  toast(t('tree.chapterAdded'));
}
export function duplicateChapter(id) {
  saveCurrentScene();
  const src = findChapter(id);
  if (!src) return;
  const copy = { ...src, id: uuid(), title: t('tree.copyTitle', { title: src.title }) };
  copy.scenes = src.scenes.map(cloneScene);
  const idx = novel.chapters.findIndex(c => c.id === id);
  novel.chapters.splice(idx + 1, 0, copy);
  if (copy.scenes.some(s => s.versions?.length)) trimAutomaticHistory(novel);
  renderTree();
  markDirty();
  toast(t('tree.chapterDuplicated'));
}
export function deleteChapter(id) {
  if (novel.chapters.length === 1) { toast(t('tree.cannotDeleteLastChapter')); return; }
  const idx = novel.chapters.findIndex(c => c.id === id);
  if (idx === -1) return;
  const owner = novel;
  const wasCurrent = currentChapterId === id;
  const prevSceneId = currentSceneId;
  if (wasCurrent) saveCurrentScene();
  const [removed] = novel.chapters.splice(idx, 1);
  if (wasCurrent) {
    const nc = novel.chapters[Math.max(0, idx - 1)];
    setCurrentChapterId(nc.id);
    setCurrentSceneId(nc.scenes[0].id);
  }
  refreshAfterStructureChange();
  markDirty();
  offerUndo(t('tree.chapterDeleted', { title: removed.title }), () => {
    if (novel !== owner || findChapter(removed.id)) return;
    novel.chapters.splice(Math.min(idx, novel.chapters.length), 0, removed);
    if (wasCurrent && findScene(prevSceneId)) selectScene(prevSceneId); else refreshAfterStructureChange();
    if (corkboardOpen) renderCorkboard();
    markDirty();
  });
}
export function renameChapter(id) {
  const c = findChapter(id);
  if (!c) return;
  promptModal(t('tree.renameChapter'), t('tree.newTitle'), c.title, val => {
    if (!val || val === c.title) return;
    c.title = val;
    renderTree(); updateBreadcrumb();
    if (corkboardOpen) renderCorkboard();
    markDirty();
  });
}
export function setAllCollapsed(v) { if (!novel) return; novel.chapters.forEach(c => (c.collapsed = v)); renderTree(); }

/* ---- breadcrumb (top bar) ---- */
export function updateBreadcrumb() {
  const bc = $('#breadcrumb');
  if (!bc) return;
  bc.replaceChildren();
  const c = currentChapter(), s = currentScene();
  if (!novel || !c) return;
  const sep = () => { const x = document.createElement('span'); x.className = 'bc-sep'; x.textContent = '›'; return x; };
  const part = (text, cls, handler) => {
    const b = document.createElement('button');
    b.className = 'bc-part ' + cls;
    b.textContent = text;
    b.title = text;
    // A title edit still in progress is committed here, not on mousedown (see the breadcrumb
    // mousedown listener near nvTitle).
    if (handler) b.onclick = () => { if (document.activeElement === nvTitle) nvTitle.blur(); handler(); };
    return b;
  };
  bc.appendChild(part(novel.title || t('model.untitledNovel'), 'bc-novel', () => { if (novel) nvTitle.dispatchEvent(new MouseEvent('dblclick')); }));
  bc.appendChild(sep());
  const label = t('model.chapterN', { n: novel.chapters.indexOf(c) + 1 });
  const chapterLabel = document.createElement('span');
  chapterLabel.className = 'chapter-label';
  if (c.title !== label) {
    const prefix = document.createElement('span');
    prefix.textContent = label + ' · ';
    chapterLabel.append(prefix);
  }
  chapterLabel.append(part(c.title, 'bc-chapter', () => selectChapter(c.id)));
  bc.append(chapterLabel, closePaneButton());
  if (s) { bc.appendChild(sep()); bc.appendChild(part(s.title, 'bc-scene', () => renameScene(s.id))); }
}

/* ---- scene metadata bar ---- */
export function fillSelect(sel, opts, val) {
  if (!sel) return;
  sel.replaceChildren();
  opts.forEach(([v, t]) => {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    if (v === val) o.selected = true;
    sel.appendChild(o);
  });
}
export function sceneChoices(field) {
  switch (field) {
    case 'Pov':
      return [['', t('tree.povNone'), 'user-round'], ...novel.characters.map(c =>
        [c.id, c.name || t('entities.unnamed'), 'user-round'])];
    case 'Loc':
      return [['', t('tree.locationNone'), 'map-pin'], ...novel.locations.map(c =>
        [c.id, c.name || t('entities.unnamed'), 'map-pin'])];
    case 'Time':
      return TIME_OF_DAY.map(([id, key, glyph]) => [id, t(key), glyph]);
    case 'Status':
      return SCENE_STATUS.map(([id, key, color]) => [id, t(key), null, color]);
  }
}

export function updateSceneMeta() {
  closePicker();
  const s = currentScene();
  if (!s || !novel) return;
  $('#sceneMeta').classList.toggle('hidden', metaHidden);
  $('#metaShow').classList.toggle('hidden', !metaHidden);
  const fields = {
    Pov: s.povCharacter, Loc: s.location, Time: timeMeta(s.timeOfDay)[0], Status: statusMeta(s.status)[0]
  };
  for (const [field, value] of Object.entries(fields)) {
    const choices = sceneChoices(field);
    setPicker($('#meta' + field), choices, value);
    if (field !== 'Status') setPicker($('#side' + field), choices, value);
  }
  $('#statusOptions').replaceChildren(...SCENE_STATUS.map(([id, key, color]) => {
    const b = document.createElement('button');
    b.style.setProperty('--sc', color);
    b.textContent = t(key);
    b.setAttribute('aria-pressed', String(id === statusMeta(s.status)[0]));
    b.onclick = () => {
      $('#metaStatus').value = id;
      $('#metaStatus').dispatchEvent(new Event('change'));
      $('#statusOptions button[aria-pressed=true]').focus({ preventScroll: true });
    };
    return b;
  }));
  $('#synopsis').value = s.synopsis || '';
  $('#sceneTarget').value = s.target || '';
  $('#storyDate').value = s.storyDate || '';
  $('#storyTime').value = s.storyTime || '';
  const date = value => fmtDate(value, { day: 'numeric', month: 'short' });
  $('#sceneDates').textContent = t('studio.dates', { start: date(s.createdAt), end: date(s.modifiedAt) });
  const lang = novel.settings.language || detectLanguage({ chapters: [{ scenes: [s] }] }) || locale;
  editor.lang = lang;
  $('#editorLanguage').textContent = NOVEL_LANGUAGES.find(([code]) => code === lang)?.[1] || lang;
}

let metaHidden = false;
function bindSceneMeta() {
  function set(key, val) {
    const scene = currentScene();
    if (!scene || scene[key] === val) return;
    scene[key] = val;
    scene.modifiedAt = new Date().toISOString();
    if (['synopsis', 'target', 'storyDate', 'storyTime'].includes(key)) {
      if (key === 'target') updateCounters();
      markDirty(scene);
    } else {
      markDirty();
      renderTree();
      updateSceneMeta();
    }
    if (corkboardOpen) renderCorkboard();
  }
  for (const [id, key] of Object.entries({ Pov: 'povCharacter', Loc: 'location', Time: 'timeOfDay', Status: 'status' })) {
    for (const el of $$('#meta' + id + ',#side' + id)) el.onchange = () => set(key, el.value || null);
  }
  $('#synopsis').oninput = e => set('synopsis', e.target.value);
  for (const key of ['storyDate', 'storyTime']) {
    const field = $('#' + key);
    field.onchange = () => { if (field.validity.valid) set(key, field.value); };
    field.onblur = () => { field.value = currentScene()?.[key] || ''; };
  }
  $('#sceneTarget').oninput = e => {
    if (e.target.validity.valid && Number.isSafeInteger(+e.target.value)) set('target', +e.target.value);
  };
  $('#metaHide').onclick = () => { metaHidden = true; updateSceneMeta(); };
  $('#metaShow').onclick = () => { metaHidden = false; updateSceneMeta(); };
}

/* Reordering uses mousedown/mousemove/mouseup, not the HTML5 Drag API, which is unreliable in
   the WebView2/Chromium webview under the global `user-select: none`. A press becomes a drag
   only after 5px of movement; below that it is a click (select a scene / toggle a chapter).
   move/up listen on document so a release outside the sidebar still ends the drag. */
let treeDrag = null;
/* A click on a chapter row collapses or expands it; a double-click renames it. The first click has
   toggled the chapter by the time the second press comes (the OS allows ~500 ms), and with the tree
   scrolled to its end the shorter list slides another row under the pointer. So on the release of
   the second press (unless it turned into a drag) that click's toggle is undone and the chapter
   that was clicked is renamed, whatever is under the pointer now; the click/dblclick events that
   follow are swallowed. */
let chapterClick = null;        // { id, was, scrollTop } of the last click on a chapter row, until the next press
let chapterRename = null;       // that click again, while the second press of its double-click is down
let swallowTreeClicks = false;
function setChapterCollapsed(c, v) {
  c.collapsed = v;
  // in place: rebuilding the tree would detach the row under the pointer
  const li = chapterList.querySelector(`.tree-chapter[data-chapter-id="${CSS.escape(String(c.id))}"]`);
  if (!li) return renderTree();
  li.classList.toggle('collapsed', v);
  const row = $('.tc-row', li);
  row.setAttribute('aria-expanded', !v);
  if (v && $('.tree-scene[tabindex="0"]', li)) setTreeStop(row);
}
function clearTreeDrop() { $$('.tree-scene,.tree-chapter').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-into')); }
// The tree and the board both move scenes in manuscript order, including
// scenes hidden by a board filter. A chapter must keep at least one scene.
export function applySceneDrop(sceneId, target) {
  const source = findScene(sceneId);
  if (!source || (target.kind === 'scene' && target.id === sceneId)) return;
  const from = source.chapter;
  const anchor = target.kind === 'scene' ? findScene(target.id) : null;
  const dest = target.kind === 'chapter-into' ? findChapter(target.id) : anchor?.chapter;
  if (!dest) return;
  if (from !== dest && from.scenes.length === 1) { toast(t('tree.keepOneScene')); return; }
  const index = from.scenes.indexOf(source.scene);
  let insert = anchor ? dest.scenes.indexOf(anchor.scene) + (target.after ? 1 : 0) : dest.scenes.length;
  if (from === dest && insert > index) insert--;
  if (from === dest && insert === index) return;
  from.scenes.splice(index, 1);
  dest.scenes.splice(insert, 0, source.scene);
  if (from !== dest) dest.collapsed = false;
  // selection stays on whatever scene was open (currentChapter derives from it)
  renderTree();
  updateBreadcrumb();
  updateCounters();
  if (corkboardOpen) renderCorkboard();
  markDirty();
}
function applyChapterDrop(chapterId, target) {
  if (target.kind !== 'chapter' || target.id === chapterId) return;
  const from = novel.chapters.findIndex(c => c.id === chapterId);
  const [moved] = novel.chapters.splice(from, 1);
  let to = novel.chapters.findIndex(c => c.id === target.id);
  if (target.after) to += 1;
  novel.chapters.splice(to, 0, moved);
  renderTree(); updateBreadcrumb();
  if (corkboardOpen) renderCorkboard();
  markDirty();
}

// The manuscript is one Tab stop regardless of book length. While a chapter
// has focus, its add-scene button is also reachable with Tab.
function setTreeStop(item) {
  for (const old of $$('[tabindex="0"]', chapterList)) old.tabIndex = -1;
  item.tabIndex = 0;
  const add = $('.tc-add', item);
  if (add) add.tabIndex = 0;
}

export function restoreTreeFocus(item) {
  // Renaming, reordering and opening a scene rebuild the tree.
  const { chapterId, sceneId } = item.dataset;
  const row = $$('[role=treeitem]', chapterList).find(el =>
    el.dataset.chapterId === chapterId && el.dataset.sceneId === sceneId);
  (row || $('[role=treeitem][tabindex="0"]', chapterList))?.focus();
}

function treeKey(e) {
  const item = e.target.closest('[role=treeitem]');
  if (!item || e.target.closest('button')) return;
  const { sceneId, chapterId } = item.dataset;
  const chapter = findChapter(chapterId);
  const rows = $$('[role=treeitem]', chapterList).filter(el => el.offsetHeight);
  const dir = e.key === 'ArrowUp' ? -1 : 1;
  let focus = item;
  switch (e.key) {
    case 'Home': focus = rows[0]; break;
    case 'End': focus = rows.at(-1); break;
    case 'ArrowUp':
    case 'ArrowDown':
      if (!e.altKey) { focus = rows[rows.indexOf(item) + dir]; break; }
      if (sceneId) {
        const sibling = chapter.scenes[chapter.scenes.findIndex(s => s.id === sceneId) + dir];
        if (sibling) applySceneDrop(sceneId, { kind: 'scene', id: sibling.id, after: dir > 0 });
      } else {
        const sibling = novel.chapters[novel.chapters.indexOf(chapter) + dir];
        if (sibling) applyChapterDrop(chapterId, { kind: 'chapter', id: sibling.id, after: dir > 0 });
      }
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
      if (!sceneId && e.key === 'ArrowRight' && !chapter.collapsed) {
        focus = $('.tree-scene', item.closest('.tree-chapter'));
      } else if (!sceneId) setChapterCollapsed(chapter, e.key === 'ArrowLeft');
      else if (e.key === 'ArrowLeft') focus = item.closest('.tree-chapter').querySelector('.tc-row');
      break;
    case 'Enter':
      if (sceneId) selectScene(sceneId);
      else setChapterCollapsed(chapter, !chapter.collapsed);
      break;
    case 'F2': sceneId ? renameScene(sceneId) : renameChapter(chapterId); break;
    case 'Delete': sceneId ? deleteScene(sceneId) : deleteChapter(chapterId); break;
    default: return;
  }
  e.preventDefault();
  if (!item.isConnected) restoreTreeFocus(item);
  else focus?.focus();
}

export function init() {
  chapterList.addEventListener('keydown', treeKey);
  chapterList.addEventListener('focusin', e => {
    const row = e.target.closest('[role=treeitem]');
    if (row) setTreeStop(row);
  });
  chapterList.addEventListener('focusout', e => {
    if (!chapterList.contains(e.relatedTarget)) $('.tc-add[tabindex="0"]', chapterList)?.setAttribute('tabindex', '-1');
  });
  /* ---- tree interaction: caret / add / select / pointer drag ---- */
  let lastAdd = null;
  chapterList.addEventListener('click', e => {
    if (swallowTreeClicks) return;
    const caret = e.target.closest('.tc-caret');
    if (caret) { const c = findChapter(caret.closest('.tree-chapter').dataset.chapterId); if (c) { c.collapsed = !c.collapsed; renderTree(); } return; }
    const add = e.target.closest('.tc-add');
    if (add) {
      const id = add.closest('.tree-chapter').dataset.chapterId;
      // Rendering replaces the button, so some webviews restart the click count at one.
      const repeated = e.detail && lastAdd?.id === id && e.timeStamp - lastAdd.time < 450;
      lastAdd = { id, time: e.timeStamp };
      if (!repeated) {
        addScene(id);
        if (!e.detail) $('.tree-scene.active', chapterList)?.focus();
      }
    } else lastAdd = null;
  });
  chapterList.addEventListener('dblclick', e => {   // chapters are renamed on the second press (below)
    if (swallowTreeClicks) { swallowTreeClicks = false; return; }
    const sc = e.target.closest('.tree-scene');
    if (sc) renameScene(sc.dataset.sceneId);
  });
  // a press anywhere else ends a pending chapter click: a double-click that began elsewhere (say on a
  // context-menu item over the tree) is not a double-click on that chapter
  document.addEventListener('mousedown', e => { if (!chapterList.contains(e.target)) chapterClick = null; }, true);
  chapterList.addEventListener('mousedown', e => {
    const click = chapterClick;
    chapterClick = null;
    if (e.button !== 0) return;
    swallowTreeClicks = false;
    chapterRename = e.detail > 1 && click ? click : null;   // second press of a double-click on a chapter row
    if (chapterRename) e.preventDefault();
    if (e.target.closest('.tc-caret') || e.target.closest('.tc-add')) return;   // buttons handled on click
    const sceneEl = e.target.closest('.tree-scene');
    const chapRow = e.target.closest('.tc-row');
    if (sceneEl) treeDrag = { type: 'scene', id: sceneEl.dataset.sceneId, el: sceneEl, startX: e.clientX, startY: e.clientY, started: false, target: null };
    else if (chapRow) treeDrag = { type: 'chapter', id: chapRow.dataset.chapterId, el: chapRow.closest('.tree-chapter'), startX: e.clientX, startY: e.clientY, started: false, target: null };
  });
  document.addEventListener('mousemove', e => {
    if (!treeDrag) return;
    if (!treeDrag.started) {
      if (Math.abs(e.clientX - treeDrag.startX) < 5 && Math.abs(e.clientY - treeDrag.startY) < 5) return;
      treeDrag.started = true;
      treeDrag.el.classList.add('dragging');
      chapterRename = null;   // a press that drags is a drag, double-click or not
    }
    e.preventDefault();
    clearTreeDrop();
    treeDrag.target = null;
    if (updateTreeTransfer(treeDrag, e)) return;
    // Hit-testing is by Y only (the tree is one column). A scene drops before/after the scene row
    // under it, or at the end of a chapter whose header row is under it; a chapter drops
    // before/after another chapter's whole block (header and scenes).
    if (treeDrag.type === 'scene') {
      const over = $$('.tree-scene').find(x => { const r = x.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
      if (over && over !== treeDrag.el) {
        const r = over.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        over.classList.add(after ? 'drop-after' : 'drop-before');
        treeDrag.target = { kind: 'scene', id: over.dataset.sceneId, after };
      } else {
        const overCh = $$('.tc-row').find(x => { const r = x.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
        if (overCh) { overCh.closest('.tree-chapter').classList.add('drop-into'); treeDrag.target = { kind: 'chapter-into', id: overCh.dataset.chapterId }; }
      }
    } else {
      const over = $$('.tree-chapter').find(x => { const r = x.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
      if (over && over !== treeDrag.el) {
        const r = over.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        over.classList.add(after ? 'drop-after' : 'drop-before');
        treeDrag.target = { kind: 'chapter', id: over.dataset.chapterId, after };
      }
    }
  });
  document.addEventListener('mouseup', e => {
    const d = treeDrag;
    treeDrag = null;
    if (d) { clearTreeDrop(); d.el.classList.remove('dragging'); }
    if (chapterRename) {
      const click = chapterRename;
      chapterRename = null;
      swallowTreeClicks = true;
      const c = findChapter(click.id);
      if (c) { setChapterCollapsed(c, click.was); chapterList.scrollTop = click.scrollTop; renameChapter(c.id); }
      return;
    }
    if (!d) return;
    if (!d.started) {                                   // under the drag threshold -> click
      if (d.type === 'scene') { if (d.id !== currentSceneId || $('#writingSurface').hidden) selectScene(d.id); }
      else {
        const c = findChapter(d.id);
        // remembers the state before this toggle, for a double-click to restore
        if (c) { chapterClick = { id: c.id, was: !!c.collapsed, scrollTop: chapterList.scrollTop }; setChapterCollapsed(c, !c.collapsed); }
      }
      return;
    }
    if (finishTreeTransfer(d, e) || !d.target) return;
    if (d.type === 'scene') applySceneDrop(d.id, d.target);
    else applyChapterDrop(d.id, d.target);
  });
  const cancelDrag = () => {
    if (!treeDrag) return;
    treeDrag.el.classList.remove('dragging');
    treeDrag = chapterRename = null;
    clearTreeDrop();
    cancelTransfer();
  };
  window.addEventListener('blur', cancelDrag);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') cancelDrag(); });
  /* "+" add-chapter button */
  $('#btnAddChapter').addEventListener('click', addChapter);
  bindSceneMeta();
}
