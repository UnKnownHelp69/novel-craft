import { $, $$, editor, mdEditor } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { composingInput, mdMode } from './editor.js';
import { restoreTreeFocus, selectScene } from './tree.js';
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
        if (document.activeElement === document.body || dialog.contains(document.activeElement)) {
          const trigger = previous.get(dialog);
          if (trigger && !trigger.isConnected && trigger.matches('[role=treeitem]')) restoreTreeFocus(trigger);
          else trigger?.focus({ preventScroll: true });
        }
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
    if (composingInput(e) || (e.target instanceof Element && e.target.closest('dialog[open]'))) return;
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

function fileMenu() {
  const button = $('#fileButton');
  const menu = $('#fileMenu');
  const toggles = $$('button[aria-controls]', menu);
  const search = $('#fileSearch');
  const commands = $$(':scope > button,:scope > .dropdown > button', menu);
  function filter() {
    submenu(null);
    const term = search.value.toLocaleLowerCase().trim();
    for (const command of commands) {
      command.hidden = !command.textContent.toLocaleLowerCase().includes(term);
    }
    for (const line of $$(':scope > .dropdown-sep', menu)) line.hidden = !!term;
    $('#fileEmpty').hidden = commands.some(b => b.offsetHeight);
  }
  search.oninput = filter;
  const panel = b => document.getElementById(b.getAttribute('aria-controls'));
  const show = (b, open) => {
    b.setAttribute('aria-expanded', open);
    panel(b).classList.toggle('open', open);
  };
  const submenu = active => {
    for (const b of toggles) show(b, b === active);
    if (!active) return;
    const sub = panel(active);
    sub.style.marginTop = '0';
    const overflow = sub.getBoundingClientRect().bottom + 8 - innerHeight;
    if (overflow > 0) sub.style.marginTop = -overflow + 'px';
  };
  const close = () => { submenu(null); show(button, false); };
  if (/Mac/.test(navigator.platform)) {
    for (const kbd of $$('kbd', menu)) kbd.textContent = kbd.textContent.replace('Ctrl+', '⌘').replace('Shift+', '⇧');
  }
  $('#fileClose').onclick = () => { close(); button.focus(); };
  button.onclick = () => {
    if (!novel) return preferences();
    if (menu.classList.contains('open')) return close();
    show(button, true);
    search.value = '';
    filter();
    search.focus({ preventScroll: true });
  };
  for (const b of toggles) b.onclick = e => {
    const open = !panel(b).classList.contains('open');
    submenu(open ? b : null);
    if (open && !e.detail) $('button:enabled', panel(b))?.focus();
  };
  document.addEventListener('click', e => {
    if (!menu.classList.contains('open') || (e.target instanceof Element && e.target.closest('#fileButton,#btnRecent,#btnExport'))) return;
    if (!menu.contains(e.target) || (e.target instanceof Element && e.target.closest('button'))) close();
  });
  document.addEventListener('focusin', e => {
    if (!button.contains(e.target) && !menu.contains(e.target)) close();
  });
  document.addEventListener('keydown', e => {
    if (!menu.classList.contains('open')) return;
    const active = toggles.find(b => panel(b).classList.contains('open'));
    const field = document.activeElement;
    if (e.key === 'Escape' || (active && e.key === 'ArrowLeft')) {
      if (active) { submenu(null); active.focus(); }
      else { close(); button.focus(); }
    } else if (field === search && e.key === 'Enter' && !e.isComposing) {
      commands.find(b => b.offsetHeight)?.click();
    } else if (e.key === 'ArrowRight' && toggles.includes(field)) {
      submenu(field);
      $('button:enabled', panel(field))?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const current = active && panel(active).contains(field) ? panel(active) : menu;
      if (current === menu) submenu(null);
      const options = (current === menu ? commands : $$('button:enabled', current)).filter(b => b.offsetHeight);
      const index = options.indexOf(field);
      const next = index < 0 ? (e.key === 'ArrowDown' ? 0 : -1) : index + (e.key === 'ArrowDown' ? 1 : -1);
      options.at(next % options.length)?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}

export function init() {
  modalKeys();
  fileMenu();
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
  // The stylesheet decides when a panel becomes an overlay.
  for (const side of ['Left', 'Right']) {
    const panel = $('#' + side.toLowerCase() + 'Panel');
    let overlay;
    const layout = () => {
      const floating = getComputedStyle(panel).position === 'absolute';
      if (overlay === floating) return;
      overlay = floating;
      const hidden = floating || panel.hasAttribute('data-user-closed');
      panel.classList.toggle('collapsed', hidden);
      $('#toggle' + side).setAttribute('aria-expanded', !hidden);
    };
    window.addEventListener('resize', layout);
    layout();
  }
}
