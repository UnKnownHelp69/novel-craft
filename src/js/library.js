import { BOOK_LIMIT, MIB, exceedsBookLimit } from './lib/size-limits.js';
import { goalMetrics, inUnit } from './lib/volume.js';
/* Desktop cards cache only display metadata. Opening a card always reads the
   actual file via the backend's recent-file grants. A browser cannot reopen
   paths, so keep its five most recent explicit opens/downloads in IndexedDB. */
import { hasTauri, invoke, listen, nativeDialogOpen, pickPath } from './bridge.js';
import { $ } from './dom.js';
import { currentFilePath, currentSceneId, novel, setCurrentFilePath, setNovel } from './state.js';
import { baseName, guardUnsaved, loadFromPath, openBrowserFile, refreshUI, renderRecentMenu, setCurrentNovel, updateFilePathIndicator } from './novel-file.js';
import { currentScene } from './tree.js';
import { clearBackup } from './autosave.js';
import { setSaved } from './dirty.js';
import { manuscript } from './studio.js';
import { resetHistory } from './history.js';
import { openBackups } from './backups.js';
import { icon } from './icons.js';
import { fmtDateTime, fmtNumber, t } from './i18n/index.js';
import { toast } from './dialogs.js';
import { uuid } from './lib/text.js';

let browserId;
export let browserFileName = '';
export function beginBrowserBook(id = uuid()) {
  browserId = id;
  browserFileName = '';
}

async function browserRecent(change) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('novelcraft-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('books', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('books', change ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('books');
    change?.(store);
    const all = store.getAll();
    let books;
    all.onsuccess = () => {
      books = all.result.sort((a, b) => b.at - a.at);
      if (change) for (const extra of books.splice(5)) store.delete(extra.id);
    };
    transaction.oncomplete = () => resolve(books);
    transaction.onabort = () => reject(transaction.error);
    db.close();
  });
}

function metadata() {
  try {
    const books = JSON.parse(localStorage.getItem('novelcraft:recent'));
    return Array.isArray(books) ? books.filter(b => b?.name) : [];
  }
  catch (error) { console.warn(error); return []; }
}

function cacheMetadata(item) {
  try {
    const entries = [item, ...metadata().filter(b => b.name !== item.name)].slice(0, 10);
    localStorage.setItem('novelcraft:recent', JSON.stringify(entries));
  } catch { /* a missing display cache never blocks a save */ }
}

// Moving the reading position must never persist an unsaved manuscript.
export function rememberPosition() {
  const name = hasTauri ? currentFilePath : browserFileName && browserId;
  if (!name) return;
  const previous = metadata().find(b => b.name === name);
  if (previous) cacheMetadata({ ...previous, sceneId: currentSceneId, scene: hasTauri ? currentScene()?.title : '' });
}

export function rememberBook(name = currentFilePath, data) {
  if (!name || !novel) return;
  const item = {
    name, title: novel.title, scene: currentScene()?.title, sceneId: currentSceneId, at: Date.now(),
    ...goalMetrics(novel, novel.chapters.reduce((sum, c) => sum + c.scenes.reduce((n, s) => n + s.wordCount, 0), 0))
  };
  if (hasTauri) cacheMetadata(item);
  else if (data) {
    browserFileName = name;
    updateFilePathIndicator();
    cacheMetadata({ name: browserId, sceneId: currentSceneId });
    const book = { ...item, id: browserId, data };
    browserRecent(store => store.put(book)).catch(() => toast(t('studio.cacheError')));
  }
}

export function lastScene(path) {
  return metadata().find(b => b.name === path)?.sceneId;
}

async function resume(item) {
  if (hasTauri) return loadFromPath(item.name);
  try {
    if (exceedsBookLimit(item.data)) return toast(t('file.openLimit', { size: BOOK_LIMIT / MIB }));
    setCurrentNovel(JSON.parse(item.data), null, true, lastScene(item.id) || item.sceneId);
    beginBrowserBook(item.id);
    rememberBook(item.name, item.data);
  } catch { toast(t('file.invalidFile')); }
}

export async function renderLibrary(paths) {
  const host = $('#recentCards');
  if (novel) { host.replaceChildren(); return; }
  const recent = hasTauri ? paths.slice(0, 5).map(name =>
    metadata().find(b => b.name === name) || { name, title: baseName(name) })
    : await browserRecent().catch(() => []);
  if (novel) return;
  host.replaceChildren();
  if (!recent.length) {
    const empty = document.createElement('div');
    empty.className = 'recent-empty';
    empty.replaceChildren(icon('book-open'), document.createElement('h3'), document.createElement('p'));
    $('h3', empty).textContent = t('studio.empty');
    $('p', empty).textContent = t('studio.emptyHint');
    host.append(empty);
  }
  recent.forEach((item, index) => {
    if (!hasTauri) {
      const sceneId = lastScene(item.id);
      if (sceneId && sceneId !== item.sceneId && !exceedsBookLimit(item.data)) {
        const scenes = JSON.parse(item.data).chapters?.flatMap(c => c.scenes || []);
        item.scene = scenes?.find(s => s.id === sceneId)?.title || item.scene;
      }
    }
    const card = document.createElement('article');
    const btn = document.createElement('button');
    btn.className = 'recent';
    btn.title = item.name;
    btn.onclick = () => resume(item);
    const label = (tag, text) => {
      const el = document.createElement(tag);
      el.textContent = text;
      btn.append(el);
    };
    label('strong', item.title);
    if (item.at) {
      label('span', fmtDateTime(item.at, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) +
        (item.scene ? ' · ' + item.scene : ''));
      const bar = document.createElement('progress');
      bar.max = item.goal;
      bar.value = item.count;
      btn.append(bar);
      label('small', fmtNumber(inUnit(item.count, item.unit)) + ' / ' + fmtNumber(inUnit(item.goal, item.unit)) + (item.unit && item.unit !== 'words' ? ' ' + t(item.unit === 'chars' ? 'volume.charsShort' : 'volume.sheetsShort') : '') + ' · ' + Math.round(100 * item.count / item.goal) + '%');
    }
    if (index || !item.at) label('small', item.name);
    if (!index) {
      const go = document.createElement('span');
      go.className = 'resume';
      go.replaceChildren(icon('pencil'));
      go.append(t('studio.continue'));
      btn.append(go);
    }
    card.append(btn);
    if (!hasTauri) {
      const remove = document.createElement('button');
      remove.className = 'icon-btn forget';
      remove.replaceChildren(icon('x'));
      remove.title = t('studio.remove');
      remove.onclick = async () => {
        await browserRecent(store => store.delete(item.id));
        renderRecentMenu();
      };
      card.append(remove);
    }
    host.append(card);
  });
}

function home() {
  if (!novel) return;
  guardUnsaved(() => {
    clearBackup();
    manuscript();
    setNovel(null);
    resetHistory();
    setCurrentFilePath(null);
    refreshUI();
    setSaved(false);
    renderRecentMenu();
  }, t('file.discardAndOpen'));
}

const blocked = () => nativeDialogOpen || $('dialog[open], .modal-overlay:not(.hidden), #graphOverlay:not(.hidden), #mapOverlay:not(.hidden), #compileOverlay:not(.hidden)');

// Subscribe before consuming the startup request, so a second launch cannot
// fall into the gap between the initial read and the listener registration.
// The event carries no path. Only the backend can supply one.
export async function watchRequestedBooks(mayOpen) {
  async function receive(initial = false) {
    const path = await invoke('take_requested_book');
    if (!path) return false;
    if (path === currentFilePath || (initial && !mayOpen())) return true;
    if (blocked()) { toast(t('file.openBusy')); return true; }
    if (initial) await loadFromPath(path);
    else guardUnsaved(() => loadFromPath(path), t('file.discardAndOpen'));
    return true;
  }
  await listen('book-requested', () => receive().catch(console.error));
  return receive(true);
}

export function init() {
  $('#homeButton').onclick = home;
  $('#dropZone').onclick = () => $('#esOpen').click();
  $('#esBackup').hidden = !hasTauri;
  $('#cacheHint').hidden = hasTauri;
  $('#esBackup').onclick = async () => {
    const path = await pickPath('pick_open');
    if (path && await loadFromPath(path)) openBackups();
  };
  function drop(file) {
    if (blocked()) return;
    if (!file || !/\.novel$/i.test(file.name)) return toast(t('file.invalidFile'));
    guardUnsaved(() => openBrowserFile(file), t('file.discardAndOpen'));
  }
  if (!hasTauri) {
    document.addEventListener('dragover', e => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    });
    document.addEventListener('drop', e => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      drop(e.dataTransfer.files[0]);
    });
  }
}
