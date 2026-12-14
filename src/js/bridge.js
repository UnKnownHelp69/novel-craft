/* The Tauri bridge, with a graceful browser fallback: in a plain browser invoke() resolves to null and listen() to a no-op unlisten, so `src/`
   still runs without the backend; anything that needs a real result checks hasTauri. */
import { invoke as call, listen as subscribe, isTauri } from '../vendor/tauri.js';
export { getCurrentWindow } from '../vendor/tauri.js';
export const hasTauri = isTauri();
export const invoke = hasTauri ? call : async () => null;
export const listen = hasTauri ? subscribe : async () => () => {};

/* Native file dialogs (pick_open / pick_save). They run off the main thread, so the window
   stays live behind them; on Linux they cannot even be made modal. While one is pending the
   window is shielded (body.native-dialog blocks the mouse, the capture listener below the
   keyboard), so nothing can edit, close or open behind a pending save or open. */
export let nativeDialogOpen = false;
export function pickPath(cmd, args) {
  return shieldedInvoke(cmd, args);
}
export async function shieldedInvoke(cmd, args) {
  if (nativeDialogOpen) throw new Error('Another native operation is pending');
  nativeDialogOpen = true;
  document.body.classList.add('native-dialog');
  try { return await invoke(cmd, args); }
  finally { nativeDialogOpen = false; document.body.classList.remove('native-dialog'); }
}

export function init() {
  document.addEventListener('keydown', e => {
    if (document.querySelector("dialog[open]")) {
      // Book dialogs handle their own keyboard controls and stop bubbling.
      if (!(e.target instanceof Element && e.target.closest('dialog.book-dialog'))) e.stopImmediatePropagation();
      return;
    }
    if (nativeDialogOpen) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
