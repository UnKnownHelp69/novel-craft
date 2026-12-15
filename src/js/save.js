import { BOOK_LIMIT, MIB, exceedsBookLimit, isSizeError } from './lib/size-limits.js';
import { rememberBook } from './library.js';
/* Manual and periodic saves share a queue so a slow write cannot overtake a newer one. */
import { hasTauri, invoke, nativeDialogOpen, pickPath } from './bridge.js';
import { currentFilePath, dirty, diskConflict, fileRevision, novel, setCurrentFilePath, setDiskConflict } from './state.js';
import { refreshSaveIndicator, setSaved, setSaving, snapshotSaved } from './dirty.js';
import { matchesWrite, beginHistoryWrite, cancelHistoryWrite, currentRevision, historySession } from './history.js';
import { renumber } from './tree.js';
import {
  addRecent, baseName, flushNovel, loadFromPath, newNovelFile, openNovelFile, serializeNovel, updateFilePathIndicator
} from './novel-file.js';
import { toast } from './dialogs.js';
import { downloadFile } from './export.js';
import { clearBackup, localBackup } from './autosave.js';
import { t } from './i18n/index.js';

/** @type {Promise<boolean | void>} */
let queue = Promise.resolve();
export function doSave(saveAs = false, automatic = false, accepted = null) {
  const session = historySession;
  if (!novel) { if (!automatic) toast(t('save.noNovel')); return Promise.resolve(false); }
  queue = queue.then(() => writeNovel(session, saveAs, automatic, accepted)).catch(error => {
    console.error(error);
    if (historySession === session) toast(t('save.failed'));
    return false;
  });
  return queue;
}
async function writeNovel(session, saveAs, automatic, accepted) {
  if (!novel || historySession !== session || nativeDialogOpen || conflictDialog?.open) return false;
  if (automatic && (!dirty || !currentFilePath || diskConflict || document.querySelector('dialog[open]'))) return false;
  if (accepted && diskConflict !== accepted) return false;
  const defaultName = (novel.title || 'novel') + '.novel';
  let path = currentFilePath;
  if (hasTauri && (!path || saveAs)) {
    path = await pickPath('pick_save', { defaultName });
    if (!path) return false;
    if (historySession !== session) { toast(t('save.cancelledOtherNovel')); return false; }
  }
  flushNovel();
  renumber();
  const content = serializeNovel(novel);
  if (exceedsBookLimit(content)) { toast(t('file.saveLimit', { size: BOOK_LIMIT / MIB })); return false; }
  const point = beginHistoryWrite();
  setSaving();
  try {
    if (hasTauri) {
      const expected = path === currentFilePath ? (accepted || fileRevision || 'unknown') : 'missing';
      const revision = await invoke('save_novel', { path, content, expected, resolving: !!accepted });
      if (historySession !== session) return false;
      setCurrentFilePath(path, revision);
    } else downloadFile(defaultName, content);
    flushNovel();
    const current = matchesWrite(point);
    snapshotSaved(current && currentRevision() !== point ? undefined : point);
    setSaved(true, new Date(), current);
    if (current) {
      rememberBook(path || defaultName, content);
      clearBackup();
    } else localBackup();
    updateFilePathIndicator();
    if (hasTauri && !automatic) {
      // A failure in the recent-files cache cannot undo a successful write.
      try {
        await invoke('set_last_file', { path });
        if (historySession === session) await addRecent(path);
      } catch (e) { console.error(e); }
    }
    if (historySession !== session || dirty) return false;
    if (!automatic) toast(saveAs ? t('save.savedCopy') : t('save.saved'));
    return true;
  } catch (e) {
    if (historySession !== session) return false;
    cancelHistoryWrite();
    refreshSaveIndicator(true);
    if (dirty) localBackup();
    if (String(e).startsWith('conflict:')) {
      if (path === currentFilePath) showConflict(String(e).slice(9));
      else toast(t('conflict.exists'));
      return false;
    }
    console.error(e);
    if (isSizeError(e)) { toast(t('file.openLimit', { size: BOOK_LIMIT / MIB })); return false; }
    if (automatic) { toast(t('save.failed')); return false; }
    if (hasTauri && !saveAs && /access denied/.test(String(e))) {
      toast(t('save.chooseWhere'));
      return writeNovel(session, true, false);
    }
    toast(t('save.failed'));
    return false;
  }
}
export const doOpen = openNovelFile;
export const newProject = newNovelFile;

// Compare on focus as an early warning. The backend checks again on every write,
// including when a sync client changes the file without a window focus event.
let conflictDialog;
export function checkDisk() {
  const session = historySession;
  const path = currentFilePath;
  const baseline = fileRevision;
  if (!hasTauri || !novel || !path || nativeDialogOpen || document.querySelector('dialog[open]')) return;
  const current = () => novel && historySession === session && path === currentFilePath &&
    baseline === fileRevision && !nativeDialogOpen && !document.querySelector('dialog[open]');
  queue = queue.then(async () => {
    if (!current()) return;
    const revision = await invoke('file_revision', { path });
    if (!current() || !revision) return;
    if (revision === baseline) {
      setDiskConflict(null);
      refreshSaveIndicator();
    } else if (revision !== diskConflict) showConflict(revision);
  }).catch(e => {
    if (current()) toast(isSizeError(e) ? t('file.openLimit', { size: BOOK_LIMIT / MIB }) : t('conflict.inaccessible'));
  });
  return queue;
}

function showConflict(revision) {
  setDiskConflict(revision);
  refreshSaveIndicator(true);
  if (conflictDialog?.open) return;
  const dialog = conflictDialog = document.createElement('dialog');
  dialog.className = 'file-conflict';
  dialog.setAttribute('aria-labelledby', 'conflictTitle');
  const path = currentFilePath;
  const session = historySession;
  const missing = revision === 'missing';
  const current = () => novel && historySession === session && currentFilePath === path && diskConflict === revision;
  const heading = document.createElement('h2');
  heading.id = 'conflictTitle';
  heading.textContent = t(missing ? 'conflict.missing' : 'conflict.changed');
  const name = document.createElement('strong');
  name.textContent = baseName(path);
  const info = document.createElement('p');
  info.textContent = t(missing ? 'conflict.deleted' : dirty ? 'conflict.dirty' : 'conflict.clean');
  const actions = document.createElement('div');
  dialog.append(heading, name, info, actions);
  function button(id, label, action, primary = false) {
    const btn = document.createElement('button');
    btn.id = id;
    btn.className = primary ? 'tbtn accent' : 'tbtn';
    btn.textContent = t(label);
    btn.onclick = () => {
      if (!current()) { dialog.close(); return; }
      action();
    };
    actions.append(btn);
    return btn;
  }
  button('conflictCancel', 'common.cancel', () => dialog.close()).autofocus = true;
  button('conflictCopy', 'conflict.copy', () => { dialog.close(); doSave(true); });
  if (!missing) button('conflictReload', 'conflict.reload', async () => {
    for (const btn of actions.querySelectorAll('button')) btn.disabled = true;
    try {
      if (dirty) {
        flushNovel();
        await invoke('backup_snapshot', { path, content: serializeNovel(novel) });
      }
      if (current() && dialog.open) await loadFromPath(path);
    } catch (e) {
      console.error(e);
      toast(t('conflict.backupFailed'));
    } finally { dialog.close(); }
  }, !dirty);
  if (dirty || missing) button('conflictKeep', missing ? 'conflict.recreate' : 'conflict.keep', () => {
    dialog.close();
    doSave(false, false, revision);
  }, true);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
