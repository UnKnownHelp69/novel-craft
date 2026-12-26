import { init as initGrid } from './grid.js';
import { init as initReferences } from './references.js';
import { init as initSequence } from './sequence.js';
import { init as initViews } from './views.js';
import { init as initTypography } from './typography.js';
import { init as initVersions } from './versions.js';
import { init as initImport } from './import.js';
import { init as initCommands } from './commands.js';
/* Entry point: index.html loads this file as a module. Importing the other modules only
   declares things (and looks up elements); each module wires its event listeners in its
   init(), and those run below in a fixed order. Several modules listen on the same target
   (document clicks, mousedowns, mousemoves, keydowns), and listeners on one target run in the
   order they were added, so keep the order of the calls. */
import { hasTauri, invoke, init as initBridge } from './bridge.js';
import { init as initAppearance } from './appearance.js';
import { init as initIcons } from './icons.js';
import { init as initStudio } from './studio.js';
import { init as initScenePicker } from './scene-picker.js';
import { init as initStatistics } from './statistics.js';
import { init as initLibrary, watchRequestedBooks } from './library.js';
import { setSaved } from './dirty.js';
import { init as initTree } from './tree.js';
import { beginFileChange, loadFromPath, refreshUI, renderRecentMenu, init as initNovelFile } from './novel-file.js';
import { init as initEditor } from './editor.js';
import { init as initEntities } from './entities.js';
import { init as initPanels } from './panels.js';
import { init as initContextMenu } from './context-menu.js';
import { init as initDialogs } from './dialogs.js';
import { init as initExport } from './export.js';
import { checkRecovery, init as initAutosave } from './autosave.js';
import { applyNoteDisplay, ensureHighlightStyles, init as initNotes } from './notes.js';
import { init as initCorkboard } from './corkboard.js';
import { init as initGraph } from './graph.js';
import { init as initMap } from './map.js';
import { init as initCompile } from './compile.js';
import { init as initBackups } from './backups.js';
import { init as initShortcuts } from './shortcuts.js';
import { init as initMenu } from './menu.js';
import { refreshMaxIcon, init as initWindowControls } from './window-controls.js';
import {
  applyNativeTitlebar, applyTypewriter, applyUiLanguage, loadPrefs, init as initSettings
} from './settings.js';
import { autoCheckForUpdates, init as initUpdates } from './updates.js';

/* Runs once, after every init(), so all handlers are wired before a novel loads. An
   unsaved-work recovery is offered before the last file is reopened: a leftover recovery
   copy holds work that never reached disk, and whichever way the user answers, the last
   file is not opened on top of it. */
async function startup() {
  refreshUI();               // no novel yet -> shows the empty state
  setSaved();

  const prefs = loadPrefs();
  applyNativeTitlebar(!!prefs.nativeTitlebar);
  applyTypewriter(!!prefs.typewriter);
  applyNoteDisplay();
  ensureHighlightStyles();
  refreshMaxIcon();
  // Startup reads may finish after a manual open or the first keystroke.
  // Keep the entire sequence subordinate to the same file-change guard.
  const stillStarting = beginFileChange();
  await renderRecentMenu();
  const recovery = stillStarting() ? await checkRecovery(stillStarting) : 'declined';
  if (hasTauri) {
    try {
      if (await watchRequestedBooks(() => recovery !== 'restored' && stillStarting())) return;
    } catch (error) { console.error('Desktop open request', error); }
  }
  if (recovery || !stillStarting()) return;

  // The library is the default landing page. Recovery still takes priority.
  if (hasTauri && prefs.reopenLast) {
    try {
      const path = await invoke('get_last_file');
      if (path && stillStarting()) await loadFromPath(path);
    } catch (error) { console.warn(error); }
  }
}

// The interface language first, so everything rendered from here on is in it.
applyUiLanguage(loadPrefs().uiLanguage || 'auto', { rerender: false });
initBridge();
initIcons();
initAppearance();
initTree();
initNovelFile();
initEditor();
initTypography();
initEntities();
initPanels();
initContextMenu();
initDialogs();
initExport();
initAutosave();
initNotes();
initCorkboard();
initGraph();
initMap();
initCompile();
initBackups();
initShortcuts();
initMenu();
initWindowControls();
initSettings();
initUpdates();
initStudio();
initScenePicker();
initStatistics();
initLibrary();
initImport();
initVersions();
initCommands();
initViews();
initSequence();
initReferences();
initGrid();
// The update check waits for startup, so its toast never competes with the recovery prompt.
startup().then(autoCheckForUpdates);
