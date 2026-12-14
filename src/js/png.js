/* Export the current canvas (including its zoom and pan). Always ask before
   writing, even in a browser without access to the operating system picker. */
import { hasTauri, invoke, pickPath } from './bridge.js';
import { confirmModal, toast } from './dialogs.js';
import { t } from './i18n/index.js';

function pngUrl(canvas) {
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png;base64,')) throw new Error('Empty canvas');
  return url;
}

export async function savePng(canvas, title, suffix) {
  if (!canvas || !canvas.width || !canvas.height) return;
  const name = (title || 'novel').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_') + '-' + suffix + '.png';
  try {
    if (hasTauri) {
      const path = await pickPath('pick_save', { defaultName: name });
      if (!path) return;
      await invoke('write_binary', { path, base64: pngUrl(canvas).split(',')[1] });
    } else if (typeof window.showSaveFilePicker === 'function') {
      // The chooser must be called directly from the click, before encoding.
      const file = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'PNG', accept: { 'image/png': ['.png'] } }]
      });
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Empty canvas');
      const writer = await file.createWritable();
      try {
        await writer.write(blob);
        await writer.close();
      } catch (e) {
        await writer.abort().catch(console.warn);
        throw e;
      }
    } else {
      const href = pngUrl(canvas);
      confirmModal(t('ui.map.exportPng'), t('export.pngFallback', { name }), () => {
        const a = document.createElement('a');
        a.href = href;
        a.download = name;
        a.click();
      });
      return;
    }
    toast(t('export.exportedTo', { format: 'PNG' }));
  } catch (e) {
    if (e?.name === 'AbortError') return;
    console.error(e);
    toast(t('export.failed'));
  }
}
