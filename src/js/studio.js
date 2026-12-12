import { $, $$, editor, mdEditor } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { mdMode } from './editor.js';
import { selectScene } from './tree.js';
import { hasTauri } from './bridge.js';
import { loadPrefs, savePrefs } from './settings.js';
import { closeCorkboard, corkboardOpen } from './corkboard.js';
import { setFocus, focusMode } from './panels.js';
import { closeNoteCard } from './notes.js';
import { t } from './i18n/index.js';

export function manuscript() {
  if (corkboardOpen) closeCorkboard();
  if (focusMode) setFocus(false);
}

export function inspect(tab) {
  manuscript();
  $('#rightPanel').classList.remove('collapsed');
  $('#toggleRight').setAttribute('aria-expanded', true);
  activateTab(tab);
}

function activateTab(tab) {
  if (tab !== 'notes') closeNoteCard();
  for (const b of $$('[data-tab]')) {
    const active = b.dataset.tab === tab;
    b.setAttribute('aria-selected', active);
    b.tabIndex = active ? 0 : -1;
    $('#pane-' + b.dataset.tab).hidden = !active;
  }
  const selected = { scene: 'corkBack', chars: 'navPeople', notes: 'navNotes' }[tab];
  for (const b of $$('#corkBack,#navPeople,#navNotes')) b.setAttribute('aria-current', b.id === selected);
  $('#rightPanel').dataset.tab = tab;
  document.body.dataset.tab = tab;
}

export function navigateScene(delta) {
  const scenes = novel.chapters.flatMap(c => c.scenes);
  const target = scenes[scenes.findIndex(s => s.id === currentSceneId) + delta];
  if (!target) return;
  if (corkboardOpen) closeCorkboard();
  selectScene(target.id);
  (mdMode ? mdEditor : editor).focus();
  $('.tree-scene.active')?.scrollIntoView({ block: 'nearest' });
}

export function preferences() {
  $('#preferences').classList.remove('hidden');
}

function modalKeys() {
  const dialogs = $$('.modal-overlay, #mapOverlay, #graphOverlay, #compileOverlay');
  const previous = new WeakMap();
  const focusable = el => $$('button, input, select, textarea, [tabindex="0"]', el)
    .filter(b => !b.disabled && b.tabIndex >= 0 && b.getClientRects().length);
  for (const dialog of dialogs) {
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', true);
    const heading = $('h3,.map-title,.graph-title,.compile-title', dialog);
    if (heading && !dialog.hasAttribute('data-i18n-aria-label')) {
      heading.id ||= dialog.id + 'Title';
      dialog.setAttribute('aria-labelledby', heading.id);
    }
    const close = $('#' + dialog.id + 'Close');
    if (close) {
      close.onclick = () => dialog.classList.add('hidden');
      dialog.onmousedown = e => { if (e.target === dialog) close.click(); };
    }
    new MutationObserver(() => {
      if (dialog.classList.contains('hidden')) {
        if (document.activeElement === document.body || dialog.contains(document.activeElement))
          previous.get(dialog)?.focus({ preventScroll: true });
        previous.delete(dialog);
      } else if (!previous.has(dialog)) {
        previous.set(dialog, document.activeElement);
        if (!dialog.contains(document.activeElement)) {
          const field = dialog.id === 'palette' ? $('#commandQuery') : focusable(dialog)[0];
          field?.focus({ preventScroll: true });
          if (field?.id === 'modalInput') field.select();
        }
      }
    }).observe(dialog, { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('keydown', e => {
    const dialog = dialogs.filter(d => !d.classList.contains('hidden'))
      .sort((a, b) => Number(getComputedStyle(a).zIndex) - Number(getComputedStyle(b).zIndex)).at(-1);
    if (!dialog) return;
    if (e.key === 'Tab') {
      const fields = focusable(dialog);
      const idx = fields.indexOf(document.activeElement);
      if (idx === -1 || (e.shiftKey ? idx === 0 : idx === fields.length - 1)) {
        e.preventDefault();
        fields.at(e.shiftKey ? -1 : 0)?.focus();
      }
    }
    if (e.key === 'Escape') {
      const close = dialog.id === 'closeOverlay' ? $('#closeCancelBtn') : $('#' + dialog.id + 'Close');
      if (close) { e.preventDefault(); e.stopPropagation(); close.click(); }
    }
  }, true);
}

export function init() {
  modalKeys();
  $('#fileButton').onclick = () => {
    if (!novel) return preferences();
    $('#fileMenu').classList.toggle('open');
  };
  document.addEventListener('click', e => {
    if (!e.target.closest('#fileButton,#btnRecent,#btnExport')) $('#fileMenu').classList.remove('open');
  });
  document.addEventListener('keydown', e => {
    const menu = $('#fileMenu.open');
    if (!menu) return;
    if (e.key === 'Escape') {
      $$('#fileMenu,.dropdown-menu').forEach(el => el.classList.remove('open'));
      $('#fileButton').focus();
      e.stopPropagation();
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      const options = $$('button:enabled', menu).filter(b => b.offsetHeight);
      const index = options.indexOf(document.activeElement);
      options[(index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
      e.preventDefault();
    }
  }, true);
  $('#settingsButton').onclick = $('#fileSettings').onclick = $('#esSettings').onclick = preferences;
  $('#statusSave').onclick = () => $('#btnSave').click();
  $('#navPeople').onclick = () => inspect('chars');
  $('#navNotes').onclick = () => inspect('notes');
  $('#navMap').onclick = () => $('#btnWorldMap').click();
  $('#corkBack').onclick = () => {
    $('#leftPanel').classList.remove('collapsed');
    activateTab('scene');
  };
  $('#reopenLast').checked = !!loadPrefs().reopenLast;
  $('#reopenLast').onchange = e => savePrefs({ ...loadPrefs(), reopenLast: e.target.checked });
  if (!hasTauri) {
    for (const id of ['nativeTitlebar','reopenLast']) $('#' + id).parentNode.hidden = true;
    $('#btnRecent').parentNode.hidden = true;
  }
  const tabs = $$('[data-tab]');
  tabs.forEach((b, i) => {
    b.onclick = () => activateTab(b.dataset.tab);
    b.onkeydown = e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = tabs[(i + (e.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length];
      next.click();
      next.focus();
    };
  });
  activateTab('scene');
  $('#noteResolvedFilter').setAttribute('data-i18n-aria-label', 'ui.notes.title');
  $('#noteResolvedFilter').setAttribute('aria-label', t('ui.notes.title'));
  for (const button of $$('button[data-i18n-title]')) {
    button.setAttribute('data-i18n-aria-label', button.dataset.i18nTitle);
    button.setAttribute('aria-label', button.title);
  }
  for (const id of ['Left', 'Right']) $('#toggle' + id).setAttribute('aria-expanded', true);
  const narrow = matchMedia('(max-width: 1050px)');
  const layout = () => {
    $('#rightPanel').classList.toggle('collapsed', narrow.matches);
    $('#toggleRight').setAttribute('aria-expanded', !narrow.matches);
  };
  narrow.addEventListener('change', layout);
  layout();
  const compact = matchMedia('(max-width: 760px)');
  const collapseTree = () => {
    $('#leftPanel').classList.toggle('collapsed', compact.matches);
    $('#toggleLeft').setAttribute('aria-expanded', !compact.matches);
  };
  compact.addEventListener('change', collapseTree);
  collapseTree();
}
