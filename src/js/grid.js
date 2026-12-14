// The page with the caret owns the real manuscript editor, its single undo
// history, notes and inspector. Other panes have independent scroll positions
// and sanitized views. A pointer press promotes a view before editing begins.
import { $, editor } from './dom.js';
import { novel, currentSceneId } from './state.js';
import { icon } from './icons.js';
import { element } from './book-dialog.js';
import { t } from './i18n/index.js';
import { findScene, sceneChoices, selectScene, renameScene } from './tree.js';
import { setPicker } from './scene-picker.js';
import { mountScene } from './lib/html.js';
import { ENTITY_DEFS } from './entities.js';
import { mdMode, toggleMarkdownMode } from './editor.js';
import { manuscript } from './studio.js';
import { activate, selectedScenes, selectGroup } from './sequence.js';
import { materials, renderMaterials, renderMaterial, showMaterials, initMaterials } from './materials.js';
import { planDrop, countPanes, zone } from './lib/pane-layout.js';
import { previewPdf } from './reference-pdf.js';
import { initMenu } from './grid-menu.js';

const grid = $('#paneGrid'), surface = $('#writingSurface'), scroll = $('.editor-scroll');
let rows = [], live, selected, openMenu, ready = false, autoHidden = false;
const all = () => rows.flat();
const shape = () => rows.map(row => row.length);
const singleScene = id => ({ kind: 'scene', id });
const isText = spec => ['chapter', 'scene', 'sequence'].includes(spec.kind);
const size = (n, min, max) => Math.max(min, Math.min(n, max));

function sceneIds(spec) {
  if (spec.kind === 'chapter') return novel.chapters.find(c => c.id === spec.id)?.scenes.map(s => s.id) || [];
  if (spec.kind === 'sequence') return spec.ids.filter(id => findScene(id));
  return spec.kind === 'scene' && findScene(spec.id) ? [spec.id] : [];
}

function recordLive() {
  if (!live || !novel) return;
  const ids = selectedScenes();
  const chapter = findScene(currentSceneId)?.chapter;
  if (ids.length > 1) {
    live.spec = chapter && chapter.scenes.length === ids.length && chapter.scenes.every((s, i) => s.id === ids[i])
      ? { kind: 'chapter', id: chapter.id } : { kind: 'sequence', ids };
  } else live.spec = singleScene(currentSceneId);
  if (live.spec.kind === 'chapter') {
    $('#sequenceEdit').replaceChildren(icon('layers'), element('span', caption(live.spec)));
  }
  live.scene = currentSceneId;
  live.y = scroll.scrollTop;
}

function itemFor(spec) {
  if (spec.kind === 'pdf') return spec.file;
  if (spec.kind === 'character') return novel.characters.find(c => c.id === spec.id);
  if (spec.kind === 'material') return materials().find(m => m.id === spec.id);
}

function caption(spec) {
  if (spec.kind === 'scene') return findScene(spec.id)?.scene.title;
  if (spec.kind === 'chapter') return novel.chapters.find(c => c.id === spec.id)?.title;
  if (spec.kind === 'sequence') return t('desk.selected', { n: spec.ids.length });
  return itemFor(spec)?.name || t('grid.empty');
}

function paneFor(node) {
  const box = node?.closest('.grid-pane');
  return all().find(p => p.box === box);
}

export function closePaneButton() {
  const b = element('button', null, 'pane-close');
  b.append(icon('x'));
  b.title = t('grid.close');
  b.setAttribute('aria-label', b.title);
  b.onclick = () => {
    const pane = paneFor(b);
    if (pane && all().length > 1) {
      const remaining = rows.map(row => row.filter(p => p !== pane)).filter(row => row.length);
      arrange(remaining, pane === selected ? null : selected);
    }
  };
  return b;
}

function makePane(spec) {
  const box = element('section', null, 'grid-pane');
  const pane = { box, spec, scene: null, y: 0, release: null, rendered: null };
  box.onmousedown = e => {
    if (e.target.closest('.pane-close, .chip, .icon-btn')) return;
    if (e.target.closest('#breadcrumb,.mirror-crumb,.pane-label,.sequence-title,.mirror-bar,#sequenceBar,.bc-scene')) {
      beginDrag(e, pane);
    }
    if (!isText(pane.spec)) markSelected(pane);
  };
  return pane;
}

function markSelected(pane) {
  selected = pane;
  for (const p of all()) p.box.classList.toggle('chosen', p === pane);
}

function release(pane) {
  pane.release?.();
  pane.release = null;
  pane.rendered = null;
}

function staticHeader(pane, scene) {
  const head = element('header', null, 'mirror-header');
  const chapter = findScene(scene.id).chapter;
  const label = t('model.chapterN', { n: novel.chapters.indexOf(chapter) + 1 });
  const crumb = element('div', null, 'mirror-crumb');
  const chapterButton = element('button', chapter.title === label ? label : label + ' · ' + chapter.title, 'bc-part bc-chapter');
  chapterButton.title = chapterButton.textContent;
  chapterButton.onclick = () => switchTo(pane);
  const title = element('button', scene.title, 'bc-scene bc-part');
  title.onclick = () => { switchTo(pane); renameScene(scene.id); };
  crumb.append(chapterButton, closePaneButton(), title);
  const chips = element('div', null, 'scene-meta');
  const values = { Pov: scene.povCharacter, Loc: scene.location, Time: scene.timeOfDay, Status: scene.status };
  for (const [field, value] of Object.entries(values)) {
    const chip = element('button', null, 'chip');
    chip.title = $('#meta' + field).title;
    setPicker(chip, sceneChoices(field), value);
    chip.onkeydown = null;
    chip.onclick = () => {
      switchTo(pane);
      if ($('#sceneMeta').classList.contains('hidden')) $('#metaShow').click();
      $('#meta' + field).click();
    };
    chips.append(chip);
  }
  head.append(crumb, chips);
  return head;
}

function prosePage(pane, host, ids) {
  const multi = ids.length > 1;
  if (multi) {
    const bar = element('div', null, 'mirror-bar');
    bar.append(icon('layers'), element('span', caption(pane.spec)), closePaneButton());
    host.append(bar);
  }
  const wrap = element('div', null, 'mirror-wrap' + (multi ? ' grouped' : ''));
  for (const id of ids) {
    const scene = findScene(id).scene;
    if (multi) wrap.append(element('div', scene.title, 'sequence-title'));
    else wrap.append(staticHeader(pane, scene));
    const text = element('div', null, 'editor mirror-prose');
    text.tabIndex = 0;
    text.setAttribute('aria-label', scene.title);
    text.dataset.scene = scene.id;
    mountScene(text, scene.content);
    text.onpointerdown = e => {
      if (e.button !== 0) return;
      e.preventDefault();
      switchTo(pane, id, e);
    };
    text.onfocus = () => switchTo(pane, id);
    wrap.append(text);
  }
  host.append(wrap);
}

function paintPane(pane) {
  if (pane === live) return;
  const { box, spec } = pane;
  const ids = sceneIds(spec);
  const item = itemFor(spec);
  if (pane.rendered && pane.rendered === item && ['material', 'pdf'].includes(spec.kind)) return;
  const y = box.firstElementChild?.scrollTop ?? pane.y;
  release(pane);
  const host = element('div', null, 'mirror-scroll');
  box.replaceChildren(host);
  if (ids.length) {
    prosePage(pane, host, ids);
  } else {
    const label = element('div', null, 'pane-label');
    label.append(element('span', caption(spec)), closePaneButton());
    host.append(label);
    const body = element('div', null, 'ref-content');
    host.append(body);
    if (!item) {
      const choose = element('button', t('grid.pick'), 'pane-empty');
      choose.prepend(icon('plus'));
      choose.onclick = () => { markSelected(pane); openMenu(true); };
      body.append(choose);
    } else if (spec.kind === 'pdf') {
      pane.rendered = item;
      pane.release = previewPdf(item, body);
    } else if (spec.kind === 'material') {
      pane.rendered = item;
      pane.release = renderMaterial(item, body);
    } else {
      body.append(element('h2', item.name));
      const def = ENTITY_DEFS.characters;
      for (const f of def.fields) {
        const value = f.key === 'role' ? def.subtitle(item) : item[f.key];
        if (f.key === 'name' || !value) continue;
        body.append(element('h4', t(f.label), 'eyebrow'), element('p', value, 'ref-detail'));
      }
    }
  }
  host.scrollTop = y;
}

function switchTo(pane, id = null, event = null) {
  markSelected(pane);
  if (pane === live || !isText(pane.spec)) return;
  const ids = sceneIds(pane.spec);
  if (!ids.length) return;
  recordLive();
  const y = pane.box.firstElementChild?.scrollTop ?? pane.y;
  if (mdMode) toggleMarkdownMode();
  live = pane;
  pane.box.replaceChildren(surface);
  surface.hidden = false;
  selectGroup(ids.length > 1 ? ids : []);
  scroll.scrollTop = y;
  const target = id || (ids.includes(pane.scene) ? pane.scene : ids[0]);
  if (event) activate(target, event, false, y);
  else {
    selectScene(target);
    scroll.scrollTop = y;
    editor.focus({ preventScroll: true });
  }
}

function grip(vertical, before, after) {
  const bar = element('div', null, 'grid-grip ' + (vertical ? 'vertical' : 'horizontal'));
  bar.tabIndex = 0;
  bar.setAttribute('role', 'separator');
  bar.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
  bar.setAttribute('aria-label', t('studio.resize'));
  const axis = vertical ? 'clientX' : 'clientY';
  const dim = vertical ? 'offsetWidth' : 'offsetHeight';
  const start = () => {
    const a = before[dim], total = a + after[dim];
    const weight = Number(before.style.flexGrow || 1) + Number(after.style.flexGrow || 1);
    const min = Math.min(total * 0.4, vertical ? 140 : 92);
    return delta => {
      const first = weight * size(a + delta, min, total - min) / total;
      before.style.flexGrow = String(first);
      after.style.flexGrow = String(weight - first);
    };
  };
  bar.onpointerdown = e => {
    if (e.button) return;
    e.preventDefault();
    const resize = start();
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = move => resize(move[axis] - e[axis]);
    bar.onlostpointercapture = () => { bar.onpointermove = null; };
  };
  bar.ondblclick = () => {
    const weight = Number(before.style.flexGrow || 1) + Number(after.style.flexGrow || 1);
    before.style.flexGrow = after.style.flexGrow = String(weight / 2);
  };
  bar.onkeydown = e => {
    const keys = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    start()(e.key === keys[0] ? -20 : 20);
  };
  return bar;
}

function arrange(next, preferred = null) {
  recordLive();
  const old = all();
  const widths = rows.map(row => row.map(pane => pane.box.style.flexGrow));
  const heights = rows.map(row => row[0].box.parentElement?.style.flexGrow || '');
  rows = next;
  const panes = all();
  for (const p of old) if (!panes.includes(p)) release(p);
  const keep = panes.includes(live);
  const y = scroll.scrollTop;
  if (!keep) live = null;
  const split = panes.length > 1;
  if (split && !grid.classList.contains('multiple') && !$('#rightPanel').classList.contains('collapsed')) {
    $('#rightPanel').classList.add('collapsed');
    autoHidden = true;
  }
  if (!split && autoHidden) {
    const inspector = $('#rightPanel');
    if (!inspector.hasAttribute('data-user-closed') && getComputedStyle(inspector).position !== 'absolute') inspector.classList.remove('collapsed');
    autoHidden = false;
  }
  grid.classList.toggle('multiple', split);
  grid.classList.toggle('dense', rows.some(row => row.length === 3));
  grid.classList.toggle('stacked', rows.length > 1);
  grid.replaceChildren();
  let prev;
  for (const [r, row] of rows.entries()) {
    const line = element('div', null, 'grid-row');
    if (rows.length === heights.length) line.style.flexGrow = heights[r];
    if (prev) grid.append(grip(false, prev, line));
    grid.append(line);
    prev = line;
    row.forEach((pane, i) => {
      pane.box.style.flexGrow = widths[r]?.length === row.length ? widths[r][i] : '';
      if (i) line.append(grip(true, row[i - 1].box, pane.box));
      line.append(pane.box);
    });
  }
  markSelected(preferred || live || panes[0]);
  if (keep) {
    scroll.scrollTop = y;
    for (const p of panes) paintPane(p);
  } else {
    surface.hidden = true;
    grid.append(surface);
    const scene = panes.find(p => isText(p.spec) && sceneIds(p.spec).length);
    if (scene) switchTo(scene);
    else for (const p of panes) paintPane(p);
  }
  if (preferred && preferred !== live) switchTo(preferred);
}

export function syncGrid() {
  if (!ready || !novel) return;
  if (!live) {
    live = selected || all()[0];
    release(live);
    live.box.replaceChildren(surface);
    surface.hidden = false;
  }
  recordLive();
  for (const pane of all()) paintPane(pane);
  if (!$('#materialsSection').hidden) renderMaterials();
}

function apply(shape, spec, extraSources = []) {
  manuscript();
  const list = all(), n = countPanes(shape);
  const previous = list.length;
  let preferred;
  if (n < list.length) {
    if (list.indexOf(selected) >= n) list[n - 1] = selected;
    list.length = n;
  } else if (n > list.length) {
    const choices = novel.chapters.flatMap(c => c.scenes.map(s => s.id));
    list.push(makePane(spec), ...extraSources.slice(0, n - previous - 1).map(makePane));
    const inUse = new Set(list.flatMap(p => sceneIds(p.spec)));
    while (list.length < n) {
      const id = choices.find(id => !inUse.has(id));
      inUse.add(id);
      list.push(makePane(id ? singleScene(id) : { kind: 'blank' }));
    }
  } else if (shape.join() === rows.map(r => r.length).join()) {
    preferred = makePane(spec);
    list[list.indexOf(selected)] = preferred;
  }
  // Keep the existing rows in place when adding a column to just one row.
  if (n > previous && rows.every((row, i) => shape[i] >= row.length)) {
    const extra = list.slice(previous);
    arrange(shape.map((count, i) => {
      const row = rows[i] || [];
      return [...row, ...extra.splice(0, count - row.length)];
    }));
  } else arrange(shape.map(count => list.splice(0, count)), preferred);
}

function openMaterial(spec) {
  const pane = makePane(spec);
  if (all().length === 1 && live) arrange([[live, pane]], pane);
  else arrange(rows.map(row => row.map(p => p === selected ? pane : p)), pane);
}

function reset() {
  cancelTransfer();
  for (const p of all()) release(p);
  showMaterials(false);
  $('#materialList').replaceChildren();
  live = makePane(singleScene(currentSceneId));
  live.box.append(surface);
  surface.hidden = false;
  arrange([[live]]);
}

let drag, transfer;
export function cancelTransfer() {
  transfer?.shade.remove();
  transfer?.ghost.remove();
  document.body.classList.remove('moving-pane');
  drag = transfer = null;
}

function preview(source, e) {
  if (!transfer) {
    const shade = element('div', null, 'grid-drop');
    const ghost = element('div', null, 'grid-ghost');
    document.body.append(shade, ghost);
    document.body.classList.add('moving-pane');
    transfer = { source, shade, ghost };
  }
  const { shade, ghost } = transfer;
  const x = e.clientX, y = e.clientY;
  const target = paneFor(document.elementFromPoint(x, y));
  const rect = target?.box.getBoundingClientRect();
  const edge = rect && zone(rect, x, y);
  const next = target && planDrop(rows, source, target, edge);
  transfer.next = next;
  ghost.textContent = target && target !== source && !next ? t('grid.limit') : caption(source.spec);
  ghost.style.left = Math.min(x + 12, innerWidth - ghost.offsetWidth - 8) + 'px';
  ghost.style.top = Math.min(y + 12, innerHeight - ghost.offsetHeight - 8) + 'px';
  shade.hidden = !next;
  if (!next) return;
  let { left, top, width, height } = rect;
  if (edge === 'left' || edge === 'right') {
    const row = next.find(r => r.includes(source));
    const area = grid.getBoundingClientRect();
    const sameLength = rows.find(r => r.includes(target)).length === row.length;
    const slot = row.indexOf(source);
    if (sameLength) {
      const current = target.box.parentElement.querySelectorAll('.grid-pane')[slot].getBoundingClientRect();
      width = current.width;
      left = current.left;
    } else {
      width = area.width / row.length;
      left = area.left + slot * width;
    }
    if (next.length < rows.length) { top = area.top; height = area.height; }
  } else if (edge !== 'center') {
    const row = next.find(r => r.includes(source));
    const area = grid.getBoundingClientRect();
    width = area.width / row.length;
    left = area.left + row.indexOf(source) * width;
    height = area.height / next.length;
    top = area.top + next.indexOf(row) * height;
  }
  Object.assign(shade.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
}

export function updateTreeTransfer(d, e) {
  const box = $('#chapterList').getBoundingClientRect();
  if (e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) {
    cancelTransfer();
    return false;
  }
  preview(transfer?.source || makePane({ kind: d.type, id: d.id }), e);
  return true;
}

function drop(e) {
  const { source } = transfer;
  preview(source, e);
  const { next } = transfer;
  cancelTransfer();
  if (next) arrange(next, source);
}

export function finishTreeTransfer(d, e) {
  if (!transfer && !updateTreeTransfer(d, e)) return false;
  drop(e);
  return true;
}

function beginDrag(e, source) {
  if (e.button !== 0 || !novel) return;
  drag = { startX: e.clientX, startY: e.clientY, source: source.box ? source : makePane(source) };
}

function initDrag() {
  document.addEventListener('mousemove', e => {
    if (!drag || (!transfer && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5)) return;
    e.preventDefault();
    preview(drag.source, e);
  });
  document.addEventListener('mouseup', e => {
    if (!drag) return;
    if (transfer) {
      const suppress = event => { event.stopImmediatePropagation(); event.preventDefault(); };
      document.addEventListener('click', suppress, true);
      setTimeout(() => document.removeEventListener('click', suppress, true), 0);
      drop(e);
    }
    drag = null;
  });
  window.addEventListener('blur', cancelTransfer);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') cancelTransfer(); });
}

export function init() {
  ready = true;
  reset();
  openMenu = initMenu(shape, apply, () => new Set(all().flatMap(p => sceneIds(p.spec))));
  document.addEventListener('dockreference', e => {
    if (!(e instanceof CustomEvent) || all().length >= 6) return;
    const pane = makePane(e.detail);
    const row = rows.find(row => row.length < 3);
    const next = rows.map(r => r === row ? [...r, pane] : [...r]);
    if (!row) next.push([pane]);
    arrange(next, pane);
    e.preventDefault();
  });
  initMaterials(openMaterial, () => {
    for (const pane of all()) if (pane.spec.kind === 'material') paintPane(pane);
  }, beginDrag);
  initDrag();
  document.addEventListener('bookchange', reset);
  $('#toggleRight').addEventListener('click', () => { autoHidden = false; });
  $('#sequenceEdit').after(closePaneButton());
  surface.addEventListener('pointerdown', () => { if (live) markSelected(live); });
  let timer;
  surface.addEventListener('input', () => {
    if (all().length === 1) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!novel) return;
      for (const p of all()) if (p !== live && sceneIds(p.spec).includes(currentSceneId)) paintPane(p);
    }, 140);
  });
}
