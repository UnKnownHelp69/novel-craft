import { rememberBook } from './library.js';
/* Manual and periodic saves share a queue so a slow write cannot overtake a newer one. */
import { hasTauri, invoke, pickPath } from './bridge.js';
import { currentFilePath, dirty, novel, setCurrentFilePath } from './state.js';
import { refreshSaveIndicator, setSaved, setSaving, snapshotSaved } from './dirty.js';
import { beginHistoryWrite, cancelHistoryWrite, currentRevision, historySession } from './history.js';
import { renumber } from './tree.js';
import {
  addRecent, flushNovel, newNovelFile, openNovelFile, serializeNovel, updateFilePathIndicator
} from './novel-file.js';
import { toast } from './dialogs.js';
import { downloadFile } from './export.js';
import { clearBackup, localBackup } from './autosave.js';
import { t } from './i18n/index.js';

let queue = Promise.resolve();
export function doSave(saveAs = false, automatic = false) {
  const session = historySession;
  if (!novel) { if (!automatic) toast(t('save.noNovel')); return Promise.resolve(false); }
  const next = queue.then(() => writeNovel(session, saveAs, automatic));
  queue = next.catch(() => {});
  return next;
}
async function writeNovel(session, saveAs, automatic) {
  if (historySession !== session || (automatic && (!dirty || !currentFilePath))) return false;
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
  const point = beginHistoryWrite();
  setSaving();
  try {
    if (hasTauri) {
      await invoke('save_novel', { path, content });
      if (historySession !== session) return false;
      setCurrentFilePath(path);
    } else downloadFile(defaultName, content);
    flushNovel();
    const current = serializeNovel(novel) === content;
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
    console.error(e);
    if (historySession !== session) return false;
    cancelHistoryWrite();
    refreshSaveIndicator(true);
    if (automatic) { if (dirty) localBackup(); return false; }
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
