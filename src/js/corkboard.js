import { paint, ui } from './ui.js';
/* Corkboard: the scenes of a chapter as index cards, filtered, sorted and reordered by drag. */
import { $, $$ } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { markDirty } from './dirty.js';
import {
  addScene, applySceneDrop, deleteScene, fillSelect, renameChapter, renameScene, renderTree,
  saveCurrentScene, sceneChoices, SCENE_STATUS, selectScene, statusMeta, TIME_OF_DAY, timeMeta,
  updateSceneMeta
} from './tree.js';
import { icon } from './icons.js';
import { doExport } from './export.js';
import { t, fmtNumber } from './i18n/index.js';

export let corkboardOpen = false;
let outline = false;
let corkZoomLevel = 1;          // 0 = small, 1 = medium, 2 = large
let corkFilterStatus = 'all';
let corkFilterPov = '';
let corkSort = 'order';         // display only; drops always edit the real scene order
let corkDrag = null;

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
  cancelDrag();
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

function renameButton(item, rename) {
  const button = document.createElement('button');
  button.className = 'icon-btn outline-rename';
  button.title = t('common.rename') + ' · ' + item.title;
  button.setAttribute('aria-label', button.title);
  button.append(icon('pencil'));
  button.onclick = () => rename(item.id);
  return button;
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
  title.title = s.title;
  const heading = document.createElement('div');
  heading.className = 'outline-heading';
  heading.append(title, renameButton(s, renameScene));
  cell(heading);
  cell(synopsis(s));
  for (const [field, key] of [['povCharacter', 'Pov'], ['location', 'Loc'], ['status', 'Status']]) {
    const input = document.createElement('select');
    input.className = 'control';
    input.setAttribute('aria-label', $('#meta' + key).title);
    fillSelect(input, sceneChoices(key), s[field] || '');
    input.onchange = () => {
      s[field] = input.value || null;
      s.modifiedAt = new Date().toISOString();
      markDirty(); renderTree(); updateSceneMeta(); renderCorkboard();
    };
    cell(input);
  }
  cell(fmtNumber(s.wordCount));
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
  cancelDrag();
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
    paint(group, ui`<div class="cork-chap"><span>${c.title}</span> <span class="cork-count">${t('cork.sceneCount', { n: scenes.length })} · ${t('cork.wordCount', { n: total })}</span></div>`);
    grid.append(group);
    if (outline) {
      $('.cork-chap > span', group).after(renameButton(c, renameChapter));
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      for (const key of ['studio.scene', 'studio.synopsis', 'studio.pov', 'ui.sceneMeta.location', 'ui.sceneMeta.status', 'studio.words']) {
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
    ghost.replaceChildren(icon('plus'), t('cork.addScene'));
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
  paint(card, ui`<button class="cc-title" title="${s.title} · ${t('cork.openInEditor')}">${s.title}</button>
     <div class="cc-foot">
       ${name ? ui`<span class="initials" title="${name}">${initials}<span class="pov-name">${name}</span></span>` : ''}
       ${meta ? ui`<span class="cc-meta" title="${meta}">${meta}</span>` : ''}
       <span class="cc-words">${t('cork.wordCount', { n: fmtNumber(s.wordCount) })}</span>
       <button class="cc-badge" title="${t('cork.cycleStatus')}">${t(st[1])}</button>
     </div>
     <div class="cc-actions">
       <button class="cc-edit" title="${t('common.rename')}">${icon('pencil')}</button>
       <button class="cc-del" title="${t('cork.deleteScene')}">${icon('trash-2')}</button>
     </div>`);
  const summary = synopsis(s);
  $('.cc-title', card).after(summary);
  summary.readOnly = true;
  summary.title = t('cork.editSynopsis');
  summary.onmousedown = e => {
    // Don't put the caret into the synopsis while grabbing a card.
    if (summary.readOnly) e.preventDefault();
  };
  const edit = () => {
    summary.readOnly = false;
    summary.title = '';
    summary.focus({ preventScroll: true });
    summary.setSelectionRange(summary.value.length, summary.value.length);
    summary.scrollTop = summary.scrollHeight;
  };
  summary.onblur = () => {
    summary.readOnly = true;
    summary.title = t('cork.editSynopsis');
    summary.scrollTop = 0;
  };
  summary.onkeydown = e => {
    if (summary.readOnly && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault();
      edit();
    } else if (!summary.readOnly && (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)))) {
      e.preventDefault();
      summary.blur();
    }
  };
  $('.cc-badge', card).onclick = () => cycleStatus(s);
  $('.cc-edit', card).onclick = () => renameScene(s.id);
  $('.cc-del', card).onclick = () => deleteScene(s.id);
  card.onclick = e => {
    if ((e.target instanceof Element && e.target.closest('.cc-actions,.cc-badge')) || !summary.readOnly) return;
    if (currentSceneId !== s.id) {
      selectScene(s.id);
      $('#corkGrid .cork-card.current')?.classList.remove('current');
      card.classList.add('current');
    }
    // A keyboard activation of the title opens the scene directly.
    if (e.detail === 0 && (e.target instanceof Element && e.target.closest('.cc-title'))) closeCorkboard();
  };
  card.ondblclick = e => {
    if ((e.target instanceof Element && e.target.closest('.cc-actions,.cc-badge')) || !summary.readOnly) return;
    if (e.target === summary) edit();
    else closeCorkboard();
  };
  return card;
}
function cycleStatus(s) {
  const i = SCENE_STATUS.findIndex(x => x[0] === s.status);
  s.status = SCENE_STATUS[(i + 1) % SCENE_STATUS.length][0];
  s.modifiedAt = new Date().toISOString();
  markDirty(); renderCorkboard(); renderTree(); updateSceneMeta();
}
// The original card keeps its place in the grid. A fixed, inert copy follows
// the grab point even when the grid scrolls underneath it.
function liftCard(drag) {
  const rect = drag.card.getBoundingClientRect();
  const copy = drag.card.cloneNode(true);
  copy.inert = true;
  copy.classList.add('cork-floating');
  copy.style.setProperty('--lines', getComputedStyle(drag.card).getPropertyValue('--lines'));
  copy.style.width = rect.width + 'px';
  copy.style.height = rect.height + 'px';
  copy.style.left = rect.left + 'px';
  copy.style.top = rect.top + 'px';
  document.body.append(copy);
  drag.copy = copy;
  // Keep the insertion line in the scrolling grid, behind the floating card.
  drag.insert = document.createElement('div');
  drag.insert.className = 'cork-insert';
  drag.insert.hidden = true;
  $('#corkGrid').append(drag.insert);
  drag.card.classList.add('cork-dragging');
  drag.card.setPointerCapture(drag.pointerId);
  document.body.classList.add('moving-scene');
}

function markDrop(drag) {
  const { x, y, card } = drag;
  const over = document.elementFromPoint(x, y);
  const group = over?.closest('.cork-group');
  let scene = over?.closest('.cork-card[data-scene-id]');
  // Dropping into the gutter between cards inserts there, even when
  // the pointer never touches the neighboring card.
  if (over?.matches('.cork-cards')) {
    const gap = parseFloat(getComputedStyle(over).columnGap);
    for (const offset of [gap, -gap]) {
      const neighbor = document.elementFromPoint(x + offset, y)?.closest('.cork-card[data-scene-id]');
      if (neighbor?.parentNode === over) { scene = neighbor; break; }
    }
  }
  drag.marker?.classList.remove('cork-group-drop');
  drag.insert.hidden = true;
  drag.marker = drag.target = null;
  if (!(group instanceof HTMLElement) || scene === card) return;
  if (scene instanceof HTMLElement) {
    const rect = scene.getBoundingClientRect();
    const after = x >= rect.left + rect.width / 2;
    drag.insert.classList.toggle('after', after);
    drag.insert.style.left = (scene.offsetLeft + (after ? scene.offsetWidth : 0)) + 'px';
    drag.insert.style.top = (scene.offsetTop - 5) + 'px';
    drag.insert.style.height = (scene.offsetHeight + 10) + 'px';
    drag.insert.hidden = false;
    drag.target = { kind: 'scene', id: scene.dataset.sceneId, after };
  } else {
    drag.marker = group;
    group.classList.add('cork-group-drop');
    drag.target = { kind: 'chapter-into', id: group.dataset.chapterId };
  }
}

function scrollBoard() {
  const drag = corkDrag;
  if (!drag?.copy) return;
  drag.frame = null;
  const grid = $('#corkGrid');
  const bounds = grid.getBoundingClientRect();
  if (drag.x < bounds.left || drag.x > bounds.right) return;
  const distance = drag.y - Math.max(bounds.top + 44, Math.min(bounds.bottom - 44, drag.y));
  if (!distance) return;
  const previous = grid.scrollTop;
  grid.scrollTop += Math.sign(distance) * Math.min(20, Math.ceil(Math.abs(distance) / 2));
  if (previous === grid.scrollTop) return;
  markDrop(drag);
  drag.frame = requestAnimationFrame(scrollBoard);
}

function cancelDrag() {
  const drag = corkDrag;
  corkDrag = null;
  if (!drag?.copy) return;
  cancelAnimationFrame(drag.frame);
  drag.copy.remove();
  drag.insert.remove();
  drag.card.classList.remove('cork-dragging');
  drag.marker?.classList.remove('cork-group-drop');
  document.body.classList.remove('moving-scene');
  if (drag.card.hasPointerCapture(drag.pointerId)) drag.card.releasePointerCapture(drag.pointerId);
}

function boardGestures() {
  const grid = $('#corkGrid');
  let suppressClick = false;
  grid.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    suppressClick = false;
    const card = (e.target instanceof Element && e.target.closest('.cork-card[data-scene-id]'));
    if (!card || (e.target instanceof Element && e.target.closest('.cc-actions,.cc-badge,textarea:read-write'))) return;
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches('.cork-card textarea:read-write')) document.activeElement.blur();
    corkDrag = { card, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY };
  });
  document.addEventListener('pointermove', e => {
    const drag = corkDrag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!(e.buttons & 1)) return cancelDrag();
    drag.x = e.clientX;
    drag.y = e.clientY;
    const dx = drag.x - drag.startX, dy = drag.y - drag.startY;
    if (!drag.copy) {
      if (Math.hypot(dx, dy) < 6) return;
      suppressClick = true;
      liftCard(drag);
    }
    drag.copy.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
    markDrop(drag);
    if (!drag.frame) drag.frame = requestAnimationFrame(scrollBoard);
  });
  document.addEventListener('pointerup', e => {
    const drag = corkDrag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.copy) {
      drag.x = e.clientX;
      drag.y = e.clientY;
      markDrop(drag);
    }
    cancelDrag();
    if (drag.target) applySceneDrop(drag.card.dataset.sceneId, drag.target);
  });
  for (const event of ['pointercancel', 'lostpointercapture']) {
    grid.addEventListener(event, e => { if (corkDrag?.pointerId === e.pointerId) cancelDrag(); });
  }
  window.addEventListener('blur', cancelDrag);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !corkDrag) return;
    e.preventDefault();
    suppressClick = true;
    cancelDrag();
  }, true);
  // Suppress only the release of this drag. Another press or a keyboard
  // activation is a new gesture and does not have to wait for a timer.
  for (const event of ['click', 'dblclick']) grid.addEventListener(event, e => {
    if (suppressClick && e.detail) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}

export function init() {
  boardGestures();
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
