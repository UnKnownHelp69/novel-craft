import { BOOK_LIMIT, MIB, exceedsBookLimit, isSizeError } from './lib/size-limits.js';
import { validDate, validTime } from './lib/timeline.js';
import { hideCtx } from './context-menu.js';
import { icon } from './icons.js';
import { beginBrowserBook, browserFileName, lastScene, rememberBook, renderLibrary } from './library.js';
import { closeCorkboard, corkboardOpen } from './corkboard.js';
import { clearBackup } from './autosave.js';
/* The open novel as a file (one .novel file = one novel): new, open, load with migration of
   older files, recent files and the title in the top bar. */
import { currentRevision, historySession, resetHistory } from './history.js';
import { closeMap, mapOpen } from './map.js';
import { closeGraph, graphOpen } from './graph.js';
import { hasTauri, invoke, pickPath } from './bridge.js';
import { $, editor } from './dom.js';
import { countWords, uuid } from './lib/text.js';
import { parseInert, sanitizeChildren, stripHtml, textFromNode } from './lib/html.js';
import { blankChapter, blankScene, blankWorldMap, newNovel, nowISO } from './lib/model.js';
import {
  currentFilePath, dirty, novel, setCurrentChapterId, setCurrentFilePath, setCurrentSceneId,
  setLoadingContent, setNovel
} from './state.js';
import { markDirty, setSaved, snapshotSaved } from './dirty.js';
import { loadSceneIntoEditor, renderTree, saveCurrentScene } from './tree.js';
import { applyDocFont, applyFontSize } from './editor.js';
import { renderEntities } from './entities.js';
import { updateCounters } from './panels.js';
import { confirmModal, toast } from './dialogs.js';
import { downloadFile } from './export.js';
import {
  closeAddNote, ensureHighlightStyles, renderNoteCard, renderNotes, renderNoteTypeSettings,
  setOpenNoteId
} from './notes.js';
import { closeCompile, compOpen, setComp } from './compile.js';
import { t } from './i18n/index.js';

export function baseName(p) { return p ? p.replace(/\\/g, '/').split('/').pop() : ''; }
export function updateWindowTitle() {
  const title = novel ? (novel.title || t('file.untitledNovel')) : t('file.noNovel');
  document.title = 'NovelCraft · ' + title;
  if (hasTauri) { invoke('set_window_title', { title }).catch(console.warn); }
}
export function updateFilePathIndicator() {
  const el = $('#filePathIndicator');
  const name = novel && (currentFilePath || (!hasTauri && browserFileName));
  el.textContent = baseName(name);
  el.title = name || '';
  el.hidden = !name;
}
export function flushNovel() { if (novel) saveCurrentScene(); }   // editor -> current scene, before serializing

/* Render the whole UI for the current `novel` (or the empty state) and select its first scene.
   isLoadingContent is held for the whole pass, so nothing it fills in marks the novel dirty. */
export function refreshUI(sceneId = null) {
  const has = !!novel;
  if (!has) document.dispatchEvent(new Event('bookchange'));
  document.body.classList.toggle('no-novel', !has);
  setLoadingContent(true);
  editor.setAttribute('contenteditable', has ? 'true' : 'false');
  $('#emptyState').classList.toggle('hidden', has);
  $('#chaptersSection').classList.toggle('hidden', !has);
  $('#novelTitle').textContent = has ? (novel.title || t('file.untitledNovel')) : '';
  if (has) {
    const chapter = novel.chapters.find(c => c.scenes.some(s => s.id === sceneId)) || novel.chapters[0];
    setCurrentChapterId(chapter.id);
    setCurrentSceneId(chapter.scenes.find(s => s.id === sceneId)?.id ?? chapter.scenes[0].id);
    applyFontSize(novel.settings.fontSize || 18);
    applyDocFont(novel.settings.defaultFont || 'Georgia, serif');
  } else {
    setCurrentChapterId(null);
    setCurrentSceneId(null);
  }
  $('#smartType').checked = novel?.settings.smartType === true;
  loadSceneIntoEditor();
  renderTree();
  renderEntities('characters');
  renderEntities('locations');
  renderEntities('races');
  updateCounters();
  updateWindowTitle();
  updateFilePathIndicator();
  setOpenNoteId(null);
  closeAddNote();
  ensureHighlightStyles();
  renderNoteTypeSettings();
  renderNotes();
  renderNoteCard();
  setLoadingContent(false);
}

/* Only the file keys are written: anything else migrateNovel() carried over from the loaded
   object (e.g. a library-era `id`) stays in memory and is dropped on save. */
function toFileObject(n) {
  return {
    version: '1.0',
    title: n.title || 'Untitled Novel',
    settings: n.settings,
    chapters: n.chapters,
    characters: n.characters,
    locations: n.locations,
    races: n.races
  };
}
export function serializeNovel(n) { return JSON.stringify(toFileObject(n), null, 2); }

/* --- migrate-novel:start --- test/migrate-novel.test.js lifts this block and runs it with
   Node stand-ins for its DOM-bound helpers (stripHtml, toast) and the real t(). --- */
/* Backward-compat: files that stored a Russian default-type name as the typeId. */
const RU_NOTE_NAME_TO_ID = {
  'Исправить': 'fix', 'Проверить факт': 'factcheck', 'Развить мысль': 'expand',
  'Перенести': 'move', 'Идея': 'idea'
};
/* Colours from a file end up in style attributes and <style> rules; only #rrggbb gets there
   (which is all <input type=color> ever produces). */
export function safeColor(c, fallback) { return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : fallback; }
/* Normalize any loaded object (current, older or hand-edited file) into a valid in-memory
   novel. Fills defaults and validates what later code interpolates (colours, counts); scene
   HTML is not touched here, sanitizeNovelHTML() does that. */
function migrateNovel(d) {
  d = d || {};
  const base = newNovel(d.title);
  const n = { ...base, ...d };
  n.version = '1.0';
  const nameText = (value, fallback) => {
    if (value == null || value === '') return fallback;
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  };
  n.title = nameText(d.title, 'Untitled Novel');
  n.settings = { ...base.settings, ...(d.settings || {}) };
  const prefs = n.settings;
  if ('materials' in prefs) {
    const ids = new Set();
    prefs.materials = (Array.isArray(prefs.materials) ? prefs.materials : []).filter(item => {
      if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) ||
          typeof item.name !== 'string' || typeof item.data !== 'string') return false;
      ids.add(item.id);
      if (item.type === 'md') return true;
      if (item.type === 'pdf') return item.data.startsWith('data:application/pdf;base64,');
      return item.type === 'image' && /^data:image\/(png|jpeg|gif|webp|avif);base64,/.test(item.data);
    });
  }
  if (!Number.isSafeInteger(prefs.wordGoal) || prefs.wordGoal <= 0) prefs.wordGoal = 80000;
  if (typeof prefs.language !== 'string') prefs.language = null;
  if (!['words', 'chars', 'sheets'].includes(prefs.goalUnit)) delete prefs.goalUnit;
  if (!Number.isSafeInteger(prefs.characterGoal) || prefs.characterGoal < 1) delete prefs.characterGoal;
  if (!Number.isSafeInteger(prefs.dailyTarget) || prefs.dailyTarget < 0) prefs.dailyTarget = 0;
  if (!validDate(prefs.deadline)) delete prefs.deadline;
  prefs.daysOff = Array.from({ length: 7 }, (_, i) => i).filter(i => Array.isArray(prefs.daysOff) && prefs.daysOff.includes(i));
  prefs.history = Object.fromEntries(Object.entries(prefs.history || {}).filter(([day, count]) =>
    /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isSafeInteger(count)));
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const records = values => Array.isArray(values) ? values.filter(record) : [];
  n.settings.customNoteTypes = records(n.settings.customNoteTypes);
  if (!n.settings.noteTypeColors || typeof n.settings.noteTypeColors !== 'object') n.settings.noteTypeColors = {};
  n.settings.customNoteTypes.forEach(type => {
    if (!type.id) type.id = uuid();
    type.name = nameText(type.name, '');
    type.color = safeColor(type.color, '#c9a96e');
  });
  Object.keys(n.settings.noteTypeColors).forEach(k => {
    if (!safeColor(n.settings.noteTypeColors[k], null)) delete n.settings.noteTypeColors[k];
  });
  const wm = { ...blankWorldMap(), ...(n.settings.worldMap || {}) };
  // Invalid points should not make a whole map (or the rest of the novel) unreadable.
  const point = value => Number.isFinite(value?.x) && Number.isFinite(value?.y);
  const fraction = v => Math.max(0, Math.min(1, v));
  wm.locations = Object.fromEntries(Object.entries(wm.locations || {}).filter(([, p]) => point(p))
    .map(([id, p]) => [id, { ...p, x: fraction(p.x), y: fraction(p.y) }]));
  wm.routes = Array.isArray(wm.routes) ? wm.routes.filter(record) : [];
  wm.layers = Array.isArray(wm.layers) ? wm.layers.filter(record) : [];
  wm.baseLayers = { ...blankWorldMap().baseLayers, ...(wm.baseLayers || {}) };
  wm.layers.forEach((l, i) => {
    l.id = l.id || uuid();
    l.name = nameText(l.name, t('map.layerDefaultName', { n: i + 1 }));
    if (typeof l.visible !== 'boolean') l.visible = true;
    l.opacity = Number.isFinite(l.opacity) ? fraction(l.opacity) : 1;
    l.drawings = Array.isArray(l.drawings) ? l.drawings.filter(record) : [];
    for (const drawing of l.drawings) {
      drawing.points = Array.isArray(drawing.points) ? drawing.points.filter(point) : [];
    }
  });
  wm.routes.forEach(r => {
    r.id = r.id || uuid();
    if (!Array.isArray(r.characterIds)) r.characterIds = [];
    for (const field of ['name', 'terrain']) r[field] = nameText(r[field], '');
    r.color = safeColor(r.color, '#c9a96e');
    if (typeof r.bidirectional !== 'boolean') r.bidirectional = true;
  });
  n.settings.worldMap = wm;
  n.settings.compilationPresets = records(n.settings.compilationPresets);
  // Presets may still name the retired 'word' numbering ("Chapter One"); its nearest equivalent is "Chapter 1".
  n.settings.compilationPresets.forEach(p => {
    if (p && p.settings && p.settings.numberChapters === 'word') p.settings.numberChapters = 'arabic';
  });
  // Unset (null) means "auto-detect from the text" — files older than the setting get that
  // too, rather than being pinned to English just for predating it.
  if (typeof n.settings.language !== 'string' || !n.settings.language) n.settings.language = null;
  if (!Array.isArray(n.chapters) || !n.chapters.length) n.chapters = [blankChapter(0)];
  let migratedToScenes = false;
  const normNote = nt => {
    nt.id = nt.id || uuid();
    if (nt.typeId && RU_NOTE_NAME_TO_ID[nt.typeId]) nt.typeId = RU_NOTE_NAME_TO_ID[nt.typeId];
    nt.typeId = nt.typeId || 'idea';
    nt.content = nameText(nt.content, '');
    nt.selectedText = nameText(nt.selectedText, '');
    // offsets into the scene's plain text (editor.textContent); reconcileNotes() re-finds selectedText when they drift
    nt.startOffset = nt.startOffset || 0;
    nt.endOffset = nt.endOffset || 0;
    nt.createdAt = nt.createdAt || nowISO();
    nt.resolved = !!nt.resolved;
  };
  const normScene = (s, j) => {
    s.id = s.id || uuid();
    s.title = nameText(s.title, `Scene ${j + 1}`);
    s.order = j;
    s.synopsis = typeof s.synopsis === 'string' ? s.synopsis : '';
    s.target = Number.isSafeInteger(s.target) && s.target > 0 ? s.target : 0;
    s.content = s.content || '';
    s.markdownContent = typeof s.markdownContent === 'string' ? s.markdownContent : '';
    // a stored count is only a cache: anything but a positive integer is recounted
    s.wordCount = Number.isInteger(s.wordCount) && s.wordCount > 0 ? s.wordCount : countWords(stripHtml(s.content));
    if (s.povCharacter === undefined) s.povCharacter = null;
    if (s.location === undefined) s.location = null;
    s.timeOfDay = s.timeOfDay || 'unknown';
    s.status = s.status || 'draft';
    if (!validDate(s.storyDate)) delete s.storyDate;
    if (!validTime(s.storyTime)) delete s.storyTime;
    if ('versions' in s) {
      s.versions = records(s.versions).filter(v => typeof v.content === 'string').map(v => ({
        name: typeof v.name === 'string' ? v.name : '',
        at: typeof v.at === 'string' && Number.isFinite(Date.parse(v.at)) ? v.at : '',
        content: v.content, markdownContent: typeof v.markdownContent === 'string' ? v.markdownContent : ''
      }));
    }
    s.notes = records(s.notes);
    s.notes.forEach(normNote);
    s.createdAt = s.createdAt || nowISO();
    s.modifiedAt = s.modifiedAt || nowISO();
  };
  n.chapters.forEach((c, i) => {
    c.id = c.id || uuid();
    c.order = i;
    c.synopsis = typeof c.synopsis === 'string' ? c.synopsis : '';
    c.title = nameText(c.title, `Chapter ${i + 1}`);
    if (typeof c.collapsed !== 'boolean') c.collapsed = false;
    if (!Array.isArray(c.scenes) || !c.scenes.length) {
      // legacy chapter: wrap its content (+notes) into a single default scene
      const s = blankScene(0);
      s.title = 'Scene 1';
      s.content = c.content || '';
      s.markdownContent = c.markdownContent || '';
      s.wordCount = countWords(stripHtml(s.content));
      s.notes = Array.isArray(c.notes) ? c.notes : [];
      c.scenes = [s];
      migratedToScenes = true;
    } else if (Array.isArray(c.notes) && c.notes.length) {
      // Chapter-level notes left on a chapter that has scenes go to its first scene, as in
      // the legacy wrap above, rather than being lost to the delete below.
      const dest = c.scenes[0];
      if (!Array.isArray(dest.notes)) dest.notes = [];
      dest.notes.push(...c.notes);
    }
    delete c.content; delete c.markdownContent; delete c.notes;
    c.scenes.forEach(normScene);
    c.wordCount = c.scenes.reduce((sum, s) => sum + (s.wordCount || 0), 0);
  });
  if (migratedToScenes) setTimeout(() => toast(t('file.migratedToScenes')), 400);
  ['characters', 'locations', 'races'].forEach(k => {
    n[k] = records(n[k]);
    n[k].forEach(e => {
      if (!e.id) e.id = uuid();
      e.name = nameText(e.name, '');
    });
  });
  n.locations.forEach(l => {
    if (typeof l.pinColor === 'string' && safeColor(l.pinColor, null)) l.pinColor = l.pinColor.toLowerCase();
    else delete l.pinColor;
  });
  // Relationship graph data. graphPosition null = not placed yet (the graph lays it out);
  // strength is 1-10.
  n.characters.forEach(ch => {
    // older files keep `relationships` as free text: it moves to relationshipNotes
    if (typeof ch.relationships === 'string') { ch.relationshipNotes = ch.relationships; ch.relationships = []; }
    delete ch._target; // transient coordinates leaked by an old graph layout
    if (!Array.isArray(ch.relationships)) ch.relationships = [];
    ch.relationships = ch.relationships.filter(r => r && typeof r === 'object' && !Array.isArray(r));
    ch.relationships.forEach(r => {
      r.id = r.id || uuid();
      r.type = r.type || 'friend';
      r.strength = Number.isFinite(r.strength) ? Math.min(10, Math.max(1, Math.round(r.strength))) : 5;
      r.status = r.status || 'active';
    });
    if (!ch.graphPosition || !point(ch.graphPosition)) ch.graphPosition = null;
    if (ch.hiddenInGraph === undefined) ch.hiddenInGraph = false;
    if (ch.color !== undefined && !safeColor(ch.color, null)) delete ch.color;
  });
  return n;
}
/* --- migrate-novel:end --- */

/* Clean every scene's HTML (see sanitizeSceneHTML). This is the one gate all file content
   passes on its way in — opening, recovery and library splits — so the editor, previews and
   exports only ever see allowlisted markup. */
function sanitizeNovelHTML(n) {
  (n.chapters || []).forEach(c => (c.scenes || []).forEach(sc => {
    const root = parseInert(sc.content);
    sanitizeChildren(root);
    sc.content = root.innerHTML;
    for (const version of sc.versions || []) {
      const archived = parseInert(version.content);
      sanitizeChildren(archived);
      version.content = archived.innerHTML;
    }
    // Every scene is recounted: a stored count is only a cache, and the file may have been
    // written by a version that counted words by other rules.
    sc.wordCount = countWords(textFromNode(root));
  }));
  return n;
}

/* Put a loaded novel object into the UI as the current file. */
export function setCurrentNovel(n, path, hasFile = !!path, sceneId = null, revision = null) {
  const loaded = sanitizeNovelHTML(migrateNovel(n));
  // An OS file-open event can arrive while a view still refers to the previous book.
  // Cancel pending confirmations as well. Copies of a book can share entity IDs.
  if ($('#modalOverlay:not(.hidden)')) $('#modalCancel').click();
  for (const dialog of document.querySelectorAll('dialog.book-dialog[open]')) if (dialog instanceof HTMLDialogElement) dialog.close();
  if (novel && dirty) clearBackup();
  hideCtx();
  if (corkboardOpen) closeCorkboard();
  if (graphOpen) closeGraph();
  if (mapOpen) closeMap();
  beginBrowserBook();
  document.dispatchEvent(new Event('bookchange'));
  setNovel(loaded);
  setCurrentFilePath(path || null, revision);
  // Compile state belongs to the previous novel (its order, title, author); openCompile()
  // rebuilds it for this one. Ctrl+O / the menu work while the dialog is up, so close it too.
  setComp(null);
  if (compOpen) closeCompile();
  refreshUI(sceneId);
  resetHistory();
  snapshotSaved();
  setSaved(hasFile);
}

/* Handle an old multi-novel (library) file by splitting it into separate files. */
async function handleLibraryFile(data, path, revision) {
  const novels = (data.novels || []).map(d => sanitizeNovelHTML(migrateNovel(d)));
  if (!novels.length) { setCurrentNovel(newNovel(), null); return; }
  const active = novels.find(n => n.id === data.activeNovelId) || novels[0];
  const others = novels.filter(n => n !== active);
  
  if (!others.length) {
    setCurrentNovel(active, path, true, null, revision);
    return;
  }
  
  setCurrentNovel(active, null);   // open as unsaved so we don't silently overwrite the library file
  
  const session = historySession;
  confirmModal(t('file.libraryTitle'), t('file.libraryBody', { n: novels.length }),
    async () => {
      for (const n of novels) {
        const content = serializeNovel(n);
        if (exceedsBookLimit(content)) { toast(t('file.saveLimit', { size: BOOK_LIMIT / MIB })); return; }
        if (hasTauri) {
          const p = await pickPath('pick_save', { defaultName: (n.title || 'novel') + '.novel' });
          if (p) { 
            try {
              const revision = await invoke('save_novel', { path: p, content });
              await addRecent(p); 
              if (n === active && novel && historySession === session && !currentFilePath) {
                setCurrentFilePath(p, revision);
                await invoke('set_last_file', { path: p });
                updateFilePathIndicator();
              }
            } catch (e) {
              console.error(e);
              toast(t('file.saveFailedFor', { title: n.title }));
            }
          }
        } else {
          downloadFile((n.title || 'novel') + '.novel', content);
        }
      }
      toast(t('file.splitDone'));
    });
}

/* --- open / new / load --- */
/* The backend reads only paths the user picked this session or that are in the recent list /
   last file (GrantedPaths); any other path is rejected and ends up as "Could not open file". */
// The app stays editable during asynchronous reads. The unsaved-changes
// confirmation covers only the revision at the start of this request.
let openRequest = 0;
export function beginFileChange() {
  const request = ++openRequest;
  const session = historySession;
  const revision = currentRevision();
  const path = currentFilePath;
  return () => {
    if (request !== openRequest || session !== historySession) return false;
    if (revision === currentRevision() && path === currentFilePath) return true;
    toast(t('file.cancelledNewChanges'));
    return false;
  };
}

// Validate before migration. Otherwise a malformed scenes array can become
// a blank chapter, then replace the original manuscript on the next autosave.
export function hasManuscript(book, { allowSkeleton = false } = {}) {
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  // Recovery and backup restores can autosave over the original file. Even an
  // intentionally blank scene has an explicit empty content string in a snapshot.
  // Only an explicit open accepts legacy outlines, never a stranded Markdown draft.
  const scene = value => record(value) && (typeof value.content === 'string' ||
    (allowSkeleton && !('content' in value) && !value.markdownContent));
  if (!record(book) || !Array.isArray(book.chapters) || !book.chapters.length) return false;
  return book.chapters.every(chapter => {
    if (!record(chapter)) return false;
    if ('scenes' in chapter && !Array.isArray(chapter.scenes)) return false;
    return chapter.scenes?.length ? chapter.scenes.every(scene) : scene(chapter);
  });
}

function parseBook(content) {
  const data = JSON.parse(content);
  const books = Array.isArray(data?.novels) ? data.novels : [data];
  // Retain support for legacy title-only novels when explicitly opened.
  if (!books.length || books.some(book => !hasManuscript(book, { allowSkeleton: true }) &&
      !(typeof book?.title === 'string' && !('chapters' in book)))) throw new Error('Invalid manuscript');
  return data;
}

export async function loadFromPath(path) {
  const mayReplace = beginFileChange();
  try {
    const { content, revision } = await invoke('read_novel', { path });
    if (!mayReplace()) return false;
    const data = parseBook(content);
    if (data && Array.isArray(data.novels)) await handleLibraryFile(data, path, revision);
    else setCurrentNovel(data, path, true, lastScene(path), revision);
    if (currentFilePath === path) rememberBook();
    if (hasTauri) {
      try { await invoke('set_last_file', { path }); await addRecent(path); }
      catch (error) { console.error(error); }
    }
    toast(t('file.opened', { name: baseName(path) }));
    return true;
  } catch (e) {
    console.error(e);
    toast(isSizeError(e) ? t('file.openLimit', { size: BOOK_LIMIT / MIB }) : t('file.openFailed'));
    return false;
  }
}
export function guardUnsaved(action, msg) {
  if (dirty) confirmModal(t('file.unsavedTitle'), msg, action);
  else action();
}
export async function openBrowserFile(file) {
  const mayReplace = beginFileChange();
  try {
    if (file.size > BOOK_LIMIT) { toast(t('file.openLimit', { size: BOOK_LIMIT / MIB })); return; }
    const content = await file.text();
    if (!mayReplace()) return;
    const data = parseBook(content);
    if (data && Array.isArray(data.novels)) await handleLibraryFile(data, null);
    else {
      setCurrentNovel(data, null, true);
      rememberBook(file.name, content);
    }
    toast(t('file.opened', { name: file.name }));
  } catch { toast(t('file.invalidFile')); }
}
export function openNovelFile() {
  guardUnsaved(async () => {
    if (hasTauri) {
      const path = await pickPath('pick_open');
      if (path) await loadFromPath(path);
    } else {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.novel,application/json';
      inp.onchange = () => {
        const f = inp.files[0];
        if (!f) return;
        openBrowserFile(f);
      };
      inp.click();
    }
  }, t('file.discardAndOpen'));
}
export function newNovelFile() {
  guardUnsaved(async () => {
    const n = newNovel();
    if (hasTauri) {
      // prompt for the file location up front and create the file
      const path = await pickPath('pick_save', { defaultName: n.title + '.novel' });
      if (!path) return;               // cancelled -> keep current novel
      const mayReplace = beginFileChange();
      try {
        const revision = await invoke('save_novel', { path, content: serializeNovel(n) });
        if (!mayReplace()) return;
        setCurrentNovel(n, path, true, null, revision);
        rememberBook();
        await invoke('set_last_file', { path });
        await addRecent(path);
        toast(t('file.created', { name: baseName(path) }));
      } catch (error) {
        console.error(error);
        toast(t(String(error).startsWith('conflict:') ? 'conflict.exists' : 'save.failed'));
      }
    } else {
      setCurrentNovel(n, null);        // browser: unsaved until first Save
      toast(t('file.newNovel'));
    }
  }, t('file.discardAndNew'));
}

/* --- recent files --- */
async function getRecent() {
  if (!hasTauri) return [];
  try { return (await invoke('get_recent_files')) || []; } catch (error) { console.warn(error); return []; }
}
export async function addRecent(path) {
  if (hasTauri) { try { await invoke('add_recent_file', { path }); } catch (error) { console.warn(error); } }
  await renderRecentMenu();
}
export async function renderRecentMenu() {
  const menu = $('#recentMenu');
  const list = await getRecent();
  await renderLibrary(list);
  menu.replaceChildren();
  if (!list.length) {
    const b = document.createElement('button');
    b.className = 'rm-empty';
    b.disabled = true;
    b.textContent = t('file.noRecent');
    menu.appendChild(b);
    return;
  }
  list.slice(0, 5).forEach(p => {
    const b = document.createElement('button');
    b.replaceChildren(icon('book-text'));
    b.append(baseName(p));
    b.title = p;
    b.addEventListener('click', () => {
      menu.classList.remove('open');
      guardUnsaved(() => loadFromPath(p), t('file.discardAndOpenFile'));
    });
    menu.appendChild(b);
  });
}

/* novel title inline edit (top bar) */
export const nvTitle = $('#novelTitle');
function commitNovelTitle() {
  nvTitle.contentEditable = 'false';
  if (!novel) return;
  const v = nvTitle.textContent.trim();
  if (v && v !== novel.title) {
    novel.title = v;
    updateWindowTitle();
    // in place, not updateBreadcrumb(): this runs on blur, often from a press on another breadcrumb
    // part, and rebuilding the breadcrumb would detach that button before its click
    const bcNovel = $('#breadcrumb .bc-novel');
    if (bcNovel) bcNovel.textContent = v;
    markDirty();
  }
  else nvTitle.textContent = novel.title;
}

export function init() {
  /* buttons */
  $('#esNew').addEventListener('click', newNovelFile);
  $('#esOpen').addEventListener('click', openNovelFile);
  nvTitle.addEventListener('dblclick', () => {
    if (!novel) return;
    nvTitle.contentEditable = 'true';
    nvTitle.focus();
    getSelection().selectAllChildren(nvTitle);
  });
  nvTitle.addEventListener('blur', commitNovelTitle);
  // A press on a breadcrumb part while the title is being edited must not commit it right then: the
  // new title relabels the novel part and shifts the other parts out from under the pointer, so the
  // click would be lost. The part's click handler commits it instead.
  $('#breadcrumb').addEventListener('mousedown', e => { if (document.activeElement === nvTitle && e.target.closest('.bc-part')) e.preventDefault(); });
  nvTitle.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); nvTitle.blur(); }
  });
}
