/* Autosave and the crash-recovery copy. */
import { hasTauri, invoke } from './bridge.js';
import { $ } from './dom.js';
import { currentFilePath, fileRevision, dirty, novel } from './state.js';
import { forgetSavedHistory, currentRevision, matchesWrite } from './history.js';
import { markDirty } from './dirty.js';
import { doSave, checkDisk } from './save.js';
import {
  beginFileChange, flushNovel, hasManuscript, setCurrentNovel
} from './novel-file.js';
import { confirmModal, toast } from './dialogs.js';
import { t } from './i18n/index.js';

const LS_KEY = 'novelcraft:autosave';
let protectedCopy = false, lastBackup = null;
// Visiting and closing another book after declining recovery must not delete
// the previous writer session's draft. Only release a copy we restored or wrote.
let ownsBackup = false;
function protectCopy(error) {
  protectedCopy = true;
  console.error('Recovery copy unavailable', error);
  confirmModal(t('autosave.restoreFailed'), t('autosave.protected'), () => {});
  return 'declined';
}
let backupFailed = false;   // show the quota toast once, not every 10s, until a backup succeeds again
/* Crash-recovery copy of the unsaved state, separate from the .novel file and its backups:
   working.novel in the app config dir (desktop) or localStorage (browser, ~5 MB quota).
   It records the file path too, so checkRecovery() can reattach the novel to its file. */
export function localBackup() {
  if (protectedCopy) return;
  flushNovel();
  const point = currentRevision();
  if (point && lastBackup?.point === point && lastBackup.path === currentFilePath &&
      lastBackup.revision === fileRevision && matchesWrite(point)) return;
  const pending = { point, path: currentFilePath, revision: fileRevision };
  lastBackup = pending;
  const payload = JSON.stringify({ ts: Date.now(), path: currentFilePath, revision: fileRevision, novel });
  if (hasTauri) {
    invoke('autosave', { content: payload }).then(() => {
      if (lastBackup === pending) ownsBackup = true;
      backupFailed = false;
    }).catch(e => {
      if (lastBackup === pending) lastBackup = null;
      console.error(e);
      if (!backupFailed) toast(t('conflict.backupFailed'));
      backupFailed = true;
    });
  } else {
    try {
      localStorage.setItem(LS_KEY, payload);
      ownsBackup = true;
      backupFailed = false;
    } catch (error) {
      console.warn('Browser recovery storage', error);
      lastBackup = null;
      if (!backupFailed) {
        toast(t('autosave.tooLarge'));
        backupFailed = true;
      }
    }
  }
}
/* Drop the recovery backup once the in-memory novel matches disk (or was knowingly
   discarded). A leftover backup is older than the file, and restoring it would let the
   next autosave overwrite newer saved work with it. */
export function clearBackup() {
  if (protectedCopy || (!ownsBackup && !lastBackup)) return;
  lastBackup = null;
  if (hasTauri) {
    invoke('clear_autosave').then(() => {
      if (!lastBackup) ownsBackup = false;
    }).catch(e => console.error(e));
  } else {
    try { localStorage.removeItem(LS_KEY); ownsBackup = false; } catch (error) { console.warn(error); }
  }
}

// Resolves to 'restored' (user restored), 'declined' (user pressed Cancel),
// or null (no backup to offer).
export async function checkRecovery(mayReplace = beginFileChange()) {
  if (novel) return 'declined';
  let data, payload;
  try {
    let raw = null;
    if (hasTauri) {
      raw = await invoke('read_autosave');
    } else {
      raw = localStorage.getItem(LS_KEY);
    }
    if (!mayReplace()) return 'declined';
    if (raw == null) return null;
    data = JSON.parse(raw);
    // { novel } from localBackup(); older versions wrote { library: { novels, activeNovelId } }
    payload = data && data.novel;
    if (!payload && data && data.library) {
      const lib = data.library;
      payload = (lib.novels || []).find(n => n.id === lib.activeNovelId) || (lib.novels || [])[0];
    }
    if (!hasManuscript(payload)) throw new Error('Invalid recovery data');
  } catch (error) { return protectCopy(error); }

  return new Promise(res => {
    const cancel = $('#modalCancel');
    let settled = false;
    const done = v => { if (settled) return; settled = true; cancel.removeEventListener('click', onCancel); res(v); };
    const onCancel = () => done('declined');   // keep the backup untouched; just go to the start menu
    confirmModal(t('autosave.recoverTitle'), t('autosave.recoverBody'),
      async () => {
        // The backup remembers where the novel lived, but this session may only write there
        // if the user opened or saved that file before (the backend's allowlist). If it can't
        // be read back, restore the novel as unsaved so Save asks where to put it.
        let path = data.path || null;
        if (path && hasTauri) {
          try { await invoke('read_text', { path }); } catch (_) { path = null; }
        }
        try {
          if (!mayReplace()) { done('declined'); return; }
          setCurrentNovel(payload, path, !!path, null, data.revision);
          ownsBackup = true;
          forgetSavedHistory();
          markDirty();
          toast(path || !data.path ? t('autosave.recovered') : t('autosave.recoveredUnsaved'));
          done('restored');
        } catch (e) {
          console.error('Recovery restore failed:', e);
          protectCopy(e);
          done('declined');   // leave the start menu; the backup is kept for inspection
        }
      });
    cancel.addEventListener('click', onCancel);   // confirmModal() runs nothing on Cancel
  });
}

export function init() {
  if (hasTauri) window.addEventListener('focus', checkDisk);
  setInterval(() => { if (dirty && novel) localBackup(); }, 10000); // every 10s while dirty
  /* Every 30s while dirty: save to the novel's own file when it has one (desktop only;
     save_novel keeps at most one backup copy per 10 minutes, so this cadence does not flood
     the backups), otherwise refresh the recovery copy. Same snapshot-before-await rule as doSave(). */
  setInterval(async () => {
    if (!dirty || !novel) return;
    if (hasTauri && currentFilePath) {
      await doSave(false, true);
    }
  }, 30000);
}
