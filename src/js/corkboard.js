/* Corkboard: the scenes of a chapter as index cards, filtered, sorted and reordered by drag. */
import { $, $$ } from './dom.js';
import { esc, escAttr } from './lib/text.js';
import { currentSceneId, novel } from './state.js';
import { markDirty } from './dirty.js';
import {
  addScene, deleteScene, fillSelect, findChapter, findScene, renameScene, renderTree,
  saveCurrentScene, SCENE_STATUS, selectScene, statusMeta, TIME_OF_DAY, timeMeta,
  updateSceneMeta, updateBreadcrumb
} from './tree.js';
import { toast } from './dialogs.js';
import { icon } from './icons.js';
import { updateCounters } from './panels.js';
import { doExport } from './export.js';
import { t, fmtNumber } from './i18n/index.js';

export let corkboardOpen = false;
let outline = false;
let corkZoomLevel = 1;          // 0 = small, 1 = medium, 2 = large
let corkFilterStatus = 'all';
let corkFilterPov = '';
let corkSort = 'order';         // display only; drops always edit the real scene order
let corkDrag = null;
let suppressCorkClick = false;  // swallows the click that follows a drop

function charName(id) { const c = novel && novel.characters.find(x => x.id === id); return c ? (c.name || t('cork.unnamed')) : ''; }
function locName(id) { const l = novel && novel.locations.find(x => x.id === id); return l ? (l.name || t('cork.unnamed')) : ''; }

function openCorkboard() {
  if (!novel) return;
  saveCurrentScene();
  corkboardOpen = true;
  if (!novel.characters.some(c => c.id === corkFilterPov)) corkFilterPov = '';
  document.body.classList.add('corkboard-mode');
  $('#corkboard').classList.remove('hidden');
  for (const b of $$('#rail [aria-current=true]')) b.setAttribute('aria-current', false);
  $('#btnCorkboard').setAttribute('aria-current', true);
  $('#btnCorkboard').classList.add('active');
  fillSelect($('#corkPov'), [['', t('cork.allPov')], ...novel.characters.map(c => [c.id, c.name || t('cork.unnamed')])], corkFilterPov);
  renderCorkboard();
}
export function closeCorkboard() {
  corkboardOpen = false;
  document.body.classList.remove('corkboard-mode', 'board-Left', 'board-Right');
  $('#corkboard').classList.add('hidden');
  $('#btnCorkboard').setAttribute('aria-current', false);
  const section = { scene: 'corkBack', chars: 'navPeople', notes: 'navNotes' }[document.body.dataset.tab];
  if (section) $('#' + section).setAttribute('aria-current', true);
  $('#btnCorkboard').classList.remove('active');
}
export function toggleCorkboard() { corkboardOpen ? closeCorkboard() : openCorkboard(); }

function scenePasses(s) {
  if (corkFilterStatus !== 'all' && s.status !== corkFilterStatus) return false;
  if (corkFilterPov && s.povCharacter !== corkFilterPov) return false;
  return true;
}
function sortScenes(scenes) {
  const arr = scenes.slice();
  if (corkSort === 'title') arr.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  else if (corkSort === 'words') arr.sort((a, b) => (b.wordCount || 0) - (a.wordCount || 0));
  else if (corkSort === 'status') arr.sort((a, b) => SCENE_STATUS.findIndex(x => x[0] === a.status) - SCENE_STATUS.findIndex(x => x[0] === b.status));
  else if (corkSort === 'time') arr.sort((a, b) => TIME_OF_DAY.findIndex(x => x[0] === a.timeOfDay) - TIME_OF_DAY.findIndex(x => x[0] === b.timeOfDay));
  return arr;
}
function synopsis(item) {
  const box = document.createElement('textarea');
  box.className = 'card-summary';
  box.value = item.synopsis || '';
  box.placeholder = t('studio.writeSynopsis');
  box.setAttribute('aria-label', t('studio.synopsis') + ' · ' + item.title);
  box.oninput = () => {
    item.synopsis = box.value;
    if (item.id === currentSceneId) $('#synopsis').value = box.value;
    item.modifiedAt = new Date().toISOString();
    markDirty();
  };
  return box;
}

function outlineRow(s) {
  const row = document.createElement('tr');
  row.classList.toggle('current', s.id === currentSceneId);
  const cell = value => {
    const td = row.insertCell();
    td.append(value);
  };
  const title = document.createElement('button');
  title.className = 'cc-title';
  title.textContent = s.title;
  title.onclick = () => { selectScene(s.id); closeCorkboard(); };
  cell(title);
  cell(synopsis(s));
  for (const [field, select] of [['povCharacter', 'metaPov'], ['location', 'metaLoc'], ['status', 'metaStatus']]) {
    const input = $('#' + select).cloneNode(true);
    input.removeAttribute('id');
    input.className = 'control';
    input.value = s[field] || '';
    input.onchange = () => {
      s[field] = input.value || null;
      s.modifiedAt = new Date().toISOString();
      markDirty(); renderTree(); updateSceneMeta(); renderCorkboard();
    };
    cell(input);
  }
  cell(fmtNumber(s.wordCount));
  const target = document.createElement('input');
  target.className = 'control';
  target.type = 'number';
  target.min = '0';
  target.value = s.target || '';
  target.setAttribute('aria-label', t('studio.sceneTarget'));
  target.oninput = () => {
    if (!target.validity.valid || !Number.isSafeInteger(+target.value)) return;
    s.target = +target.value;
    markDirty(); updateSceneMeta(); updateCounters();
  };
  cell(target);
  return row;
}

function addOnBoard(chapterId) {
  if (!addScene(chapterId)) return;
  $('#corkStatus').value = corkFilterStatus = 'all';
  $('#corkPov').value = corkFilterPov = '';
  renderCorkboard();
  $('.current', $('#corkGrid'))?.scrollIntoView({ block: 'nearest' });
}

export function renderCorkboard() {
  const grid = $('#corkGrid');
  if (!grid || !novel) return;
  grid.className = 'cork-grid zoom-' + corkZoomLevel;
  grid.replaceChildren();
  $('#outlineToggle').setAttribute('aria-pressed', outline);
  $('#outlineDownload').hidden = !outline;
  $('#corkZoom').parentNode.hidden = outline;
  novel.chapters.forEach(c => {
    const group = document.createElement('div');
    group.className = 'cork-group';
    group.dataset.chapterId = c.id;
    const scenes = sortScenes(c.scenes.filter(scenePasses));
    const total = scenes.reduce((sum, s) => sum + s.wordCount, 0);
    group.innerHTML = `<div class="cork-chap">${esc(c.title)} <span class="cork-count">${esc(t('cork.sceneCount', { n: scenes.length }))} · ${esc(t('cork.wordCount', { n: total }))}</span></div>`;
    grid.append(group);
    if (outline) {
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      for (const key of ['studio.scene', 'studio.synopsis', 'studio.pov', 'ui.sceneMeta.location', 'ui.sceneMeta.status', 'studio.words', 'studio.sceneTarget']) {
        const th = document.createElement('th');
        th.textContent = t(key);
        header.append(th);
      }
      const body = table.createTBody();
      for (const s of scenes) body.append(outlineRow(s));
      group.append(synopsis(c), table);
      return;
    }
    const cards = document.createElement('div');
    cards.className = 'cork-cards';
    scenes.forEach(s => cards.append(buildSceneCard(s, c)));
    const ghost = document.createElement('button');
    ghost.className = 'cork-card cork-ghost';
    ghost.dataset.chapterId = c.id;
    ghost.innerHTML = icon('plus') + esc(t('cork.addScene'));
    ghost.onclick = () => addOnBoard(c.id);
    cards.append(ghost);
    group.append(cards);
  });
}

function buildSceneCard(s, c) {
  const st = statusMeta(s.status), tm = timeMeta(s.timeOfDay);
  const card = document.createElement('article');
  card.className = 'cork-card' + (s.id === currentSceneId ? ' current' : '');
  card.dataset.sceneId = s.id;
  card.dataset.chapterId = c.id;
  card.style.setProperty('--sc', st[2]);
  const name = charName(s.povCharacter);
  const initials = name.split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  const meta = [locName(s.location), s.timeOfDay !== 'unknown' && t(tm[1])].filter(Boolean).join(' · ');
  card.innerHTML =
    `<button class="cc-title" title="${escAttr(t('cork.openInEditor'))}">${esc(s.title)}</button>
     <div class="cc-foot">
       ${name ? `<span class="initials" title="${escAttr(name)}">${esc(initials)}<span class="pov-name">${esc(name)}</span></span>` : ''}
       ${meta ? `<span class="cc-meta" title="${escAttr(meta)}">${esc(meta)}</span>` : ''}
       <span class="cc-words">${esc(t('cork.wordCount', { n: fmtNumber(s.wordCount) }))}</span>
       <button class="cc-badge" title="${escAttr(t('cork.cycleStatus'))}">${esc(t(st[1]))}</button>
     </div>
     <div class="cc-actions">
       <button class="cc-edit" title="${escAttr(t('common.rename'))}">${icon('pencil')}</button>
       <button class="cc-del" title="${escAttr(t('cork.deleteScene'))}">${icon('trash-2')}</button>
     </div>`;
  $('.cc-title', card).after(synopsis(s));
  let clickTimer;
  $('.cc-badge', card).onclick = () => cycleStatus(s);
  $('.cc-edit', card).onclick = () => renameScene(s.id);
  $('.cc-del', card).onclick = () => deleteScene(s.id);
  $('.cc-title', card).ondblclick = () => { clearTimeout(clickTimer); renameScene(s.id); };
  card.onclick = e => {
    if (suppressCorkClick || e.target.closest('.cc-actions,.cc-badge,textarea') || clickTimer) return;
    clickTimer = setTimeout(() => {
      if (!card.isConnected || !corkboardOpen) return;
      selectScene(s.id);
      closeCorkboard();
    }, 230);
  };
  return card;
}
function cycleStatus(s) {
  const i = SCENE_STATUS.findIndex(x => x[0] === s.status);
  s.status = SCENE_STATUS[(i + 1) % SCENE_STATUS.length][0];
  s.modifiedAt = new Date().toISOString();
  markDirty(); renderCorkboard(); renderTree(); updateSceneMeta();
}
/* Indices are into chapter.scenes (the real order), whatever sort/filter the board shows.
   Invariant: a chapter always keeps at least one scene. */
function applyCorkDrop(sceneId, target) {
  const f = findScene(sceneId);
  if (!f) return;
  const from = f.chapter;
  if (target.kind === 'card') {
    const g = findScene(target.id);
    if (!g || target.id === sceneId) return;
    if (g.chapter.id !== from.id && from.scenes.length === 1) { toast(t('cork.keepOneScene')); return; }
    const idx = from.scenes.findIndex(s => s.id === sceneId);
    const [moved] = from.scenes.splice(idx, 1);
    let di = g.chapter.scenes.findIndex(s => s.id === target.id);
    if (target.after) di += 1;
    g.chapter.scenes.splice(di, 0, moved);
  } else {
    const dest = findChapter(target.id);
    if (!dest || dest.id === from.id) return;
    if (from.scenes.length === 1) { toast(t('cork.keepOneScene')); return; }
    const idx = from.scenes.findIndex(s => s.id === sceneId);
    const [moved] = from.scenes.splice(idx, 1);
    dest.scenes.push(moved);
  }
  renderTree(); updateBreadcrumb(); updateCounters(); renderCorkboard(); markDirty();
}

export function init() {
  /* Corkboard card drag: mouse events, not the HTML5 Drag API (unreliable in the webview, see
     chapter reordering). A 6px threshold separates a click from a drag. Dropping on a card inserts
     before/after it by which half is under the pointer; dropping elsewhere in a chapter's row
     appends to that chapter. */
  $('#corkGrid').addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const card = e.target.closest('.cork-card:not(.cork-ghost)');
    if (!card || e.target.closest('textarea') || e.target.closest('.cc-actions') || e.target.closest('.cc-badge')) return;
    corkDrag = { id: card.dataset.sceneId, el: card, startX: e.clientX, startY: e.clientY, started: false, target: null };
  });
  document.addEventListener('mousemove', e => {
    if (!corkDrag) return;
    if (!corkDrag.started) {
      if (Math.abs(e.clientX - corkDrag.startX) < 6 && Math.abs(e.clientY - corkDrag.startY) < 6) return;
      corkDrag.started = true;
      corkDrag.el.classList.add('cork-dragging');
    }
    e.preventDefault();
    $$('.cork-card').forEach(x => x.classList.remove('cork-drop'));
    $$('.cork-group').forEach(x => x.classList.remove('cork-group-drop'));
    corkDrag.target = null;
    const over = $$('.cork-card:not(.cork-ghost)').find(x => { if (x === corkDrag.el) return false; const r = x.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
    if (over) { over.classList.add('cork-drop'); const r = over.getBoundingClientRect(); corkDrag.target = { kind: 'card', id: over.dataset.sceneId, after: e.clientX > r.left + r.width / 2 }; }
    else { const grp = $$('.cork-group').find(x => { const r = x.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; }); if (grp) { grp.classList.add('cork-group-drop'); corkDrag.target = { kind: 'group', id: grp.dataset.chapterId }; } }
  });
  document.addEventListener('mouseup', () => {
    if (!corkDrag) return;
    const d = corkDrag; corkDrag = null;
    $$('.cork-card').forEach(x => x.classList.remove('cork-drop', 'cork-dragging'));
    $$('.cork-group').forEach(x => x.classList.remove('cork-group-drop'));
    if (!d.started || !d.target) return;
    applyCorkDrop(d.id, d.target);
    suppressCorkClick = true;
    setTimeout(() => (suppressCorkClick = false), 60);
  });
  $('#boardAdd').onclick = () => addOnBoard();
  $('#outlineToggle').onclick = () => { outline = !outline; renderCorkboard(); };
  $('#outlineDownload').onclick = () => doExport('outline');

  $('#btnCorkboard').addEventListener('click', toggleCorkboard);
  $('#corkBack').addEventListener('click', closeCorkboard);
  $('#corkZoom').addEventListener('input', e => { corkZoomLevel = +e.target.value; renderCorkboard(); });
  $('#corkStatus').addEventListener('change', e => { corkFilterStatus = e.target.value; renderCorkboard(); });
  $('#corkPov').addEventListener('change', e => { corkFilterPov = e.target.value; renderCorkboard(); });
  $('#corkSort').addEventListener('change', e => { corkSort = e.target.value; renderCorkboard(); });
}
