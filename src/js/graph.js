import { savePng } from './png.js';
import { palette } from './appearance.js';
import { inspect } from './studio.js';
/* Character relationship graph, drawn on a canvas. */
import { $, $$ } from './dom.js';
import { esc, escAttr, hashStr, uuid } from './lib/text.js';
import { novel } from './state.js';
import { markDirty } from './dirty.js';
import { fillSelect } from './tree.js';
import { safeColor } from './novel-file.js';
import { ENTITY_DEFS, renderEntities } from './entities.js';
import { ctx, ctxItem, showCtx } from './context-menu.js';
import { confirmModal, promptModal, toast } from './dialogs.js';
import { t } from './i18n/index.js';

/* [type, label key, colour]: labels are looked up with t() where they are rendered. */
const REL_TYPES = [
  ['family', 'graph.relFamily', '#e74c3c'], ['friend', 'graph.relFriend', '#2ecc71'], ['enemy', 'graph.relEnemy', '#e67e22'],
  ['romance', 'graph.relRomance', '#e91e63'], ['colleague', 'graph.relColleague', '#3498db'], ['mentor', 'graph.relMentor', '#9b59b6'],
  ['rival', 'graph.relRival', '#d35400'], ['custom', 'graph.relCustom', '#c9a96e']
];
const REL_STATUS = [['active', 'graph.statusActive'], ['past', 'graph.statusPast'], ['secret', 'graph.statusSecret'], ['oneSided', 'graph.statusOneSided']];
function relColor(type) { const r = REL_TYPES.find(x => x[0] === type); return r ? r[2] : '#c9a96e'; }
function relTypeName(type) { const r = REL_TYPES.find(x => x[0] === type); return t(r ? r[1] : 'graph.relCustom'); }

/* Coordinates: character.graphPosition {x,y} (saved in the .novel) is in world units, CSS px at
   zoom 1 around an arbitrary origin. gView maps world to canvas CSS px: screen = world*zoom + (x,y)
   (w2s/s2w). The DPR scaling of the backing store is set in gResize, so all drawing and
   hit-testing works in CSS px relative to the canvas.
   Relationships are directed: each lives on its source character's `relationships[]` and names
   the other end by targetCharacterId. */
export let graphOpen = false;
let gEventsInit = false;
let gCanvas = null, gCtx = null;
let gView = { x: 0, y: 0, zoom: 1 };
let gDragNode = null, gPanning = false, gLast = null, gMoved = false;   // gMoved: drag vs click on mouseup
let gSelected = null, gHoverEdge = null, gFilter = 'all';
// The file and undo stack contain committed coordinates only. During a drag
// or a layout tween, drawing and hit-testing share these transient positions.
const preview = new Map();
let layoutFrame = null;

function cancelMotion() {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = null;
  preview.clear();
  gMoved = gPanning = false;
  gDragNode = gLast = null;
}
function screenPosition(ch) {
  const pos = preview.get(ch) || ch.graphPosition;
  return w2s(pos.x, pos.y);
}

function nodeRadius(ch) { return ch.role === 'main' ? 30 : ch.role === 'supporting' ? 25 : 21; }
function roleBadge(ch) { return ch.role === 'main' ? '★' : ch.role === 'supporting' ? '◆' : '●'; }
function graphChars() {
  if (!novel) return [];
  let chars = novel.characters.filter(c => !c.hiddenInGraph);
  if (gFilter === 'main') chars = chars.filter(c => c.role === 'main');
  else if (gFilter === 'withrel') chars = chars.filter(c => (c.relationships || []).length || novel.characters.some(o => (o.relationships || []).some(r => r.targetCharacterId === c.id)));
  else if (gFilter === 'withoutrel') chars = chars.filter(c => !((c.relationships || []).length || novel.characters.some(o => (o.relationships || []).some(r => r.targetCharacterId === c.id))));
  return chars;
}
function graphEdges(chars) {
  const visible = new Map(chars.map(c => [c.id, c]));
  const edges = [];
  chars.forEach(src => (src.relationships || []).forEach(rel => {
    const tgt = visible.get(rel.targetCharacterId);
    if (tgt) edges.push({ src, tgt, rel });
  }));
  return edges;
}
/* Seed missing positions on a 220-unit circle, jittered by ±20 from the character's id. Opening
   the graph is not an edit, so this does not mark the novel dirty: the seeded positions reach
   the file with the next real save, and until then the same characters seed the same layout. */
function initialPosition(c, index, count) {
  const angle = index * Math.PI * 2 / count;
  const h = hashStr(String(c.id));
  return { x: Math.cos(angle) * 220 + (h % 41 - 20), y: Math.sin(angle) * 220 + ((h >>> 8) % 41 - 20) };
}
function ensureGraphPositions() {
  novel.characters.forEach((c, i, chars) => {
    if (!Number.isFinite(c.graphPosition?.x) || !Number.isFinite(c.graphPosition?.y)) {
      c.graphPosition = initialPosition(c, i, chars.length);
    }
  });
}
function w2s(x, y) { return { x: x * gView.zoom + gView.x, y: y * gView.zoom + gView.y }; }
function s2w(x, y) { return { x: (x - gView.x) / gView.zoom, y: (y - gView.y) / gView.zoom }; }

export function openGraph() {
  if (!novel) return;
  cancelMotion();
  graphOpen = true;
  $('#graphOverlay').classList.remove('hidden');
  gCanvas = $('#graphCanvas');
  gCtx = gCanvas.getContext('2d');
  if (!gEventsInit) { initGraphEvents(); gEventsInit = true; }   // once; window handlers bail while closed
  ensureGraphPositions();
  fillSelect($('#graphFilter'), [['all', t('graph.filterAll')], ['main', t('graph.filterMain')], ['withrel', t('graph.filterWithRel')], ['withoutrel', t('graph.filterWithoutRel')]], gFilter);
  renderLegend();
  gSelected = gHoverEdge = null;
  $('#graphPanel').classList.add('hidden');
  gResize(); gCenterView();
}
export function closeGraph() {
  cancelMotion();
  gSelected = gHoverEdge = null;
  graphOpen = false;
  $('#graphOverlay').classList.add('hidden');
}
function gCenterView() {
  const chars = graphChars();
  if (!chars.length) { gView = { x: gCanvas.clientWidth / 2, y: gCanvas.clientHeight / 2, zoom: 1 }; drawGraph(); return; }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  chars.forEach(c => { minX = Math.min(minX, c.graphPosition.x); minY = Math.min(minY, c.graphPosition.y); maxX = Math.max(maxX, c.graphPosition.x); maxY = Math.max(maxY, c.graphPosition.y); });
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  // Include all nodes on open, leaving space for the outer names and glyphs.
  gView.zoom = Math.max(0.25, Math.min(1,
    (gCanvas.clientWidth - 150) / Math.max(1, maxX - minX),
    (gCanvas.clientHeight - 120) / Math.max(1, maxY - minY)));
  gView.x = gCanvas.clientWidth / 2 - cx * gView.zoom;
  gView.y = gCanvas.clientHeight / 2 - cy * gView.zoom;
  drawGraph();
}
function gResize() {
  if (!gCanvas) return;
  const stage = $('.graph-stage');
  const r = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  gCanvas.width = r.width * dpr;
  gCanvas.height = r.height * dpr;
  gCanvas.style.width = r.width + 'px';
  gCanvas.style.height = r.height + 'px';
  gCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawGraph();
}
export function drawGraph() {
  if (!gCtx) return;
  const W = gCanvas.clientWidth, H = gCanvas.clientHeight;
  gCtx.clearRect(0, 0, W, H);
  gCtx.fillStyle = palette.bg;
  gCtx.fillRect(0, 0, W, H);
  drawGrid(W, H);
  const chars = graphChars();
  const edges = graphEdges(chars);
  const connected = new Set();
  if (gSelected) { edges.forEach(e => { if (e.src.id === gSelected || e.tgt.id === gSelected) { connected.add(e.src.id); connected.add(e.tgt.id); } }); connected.add(gSelected); }
  edges.forEach(e => drawEdge(e, connected));
  chars.forEach(ch => drawNode(ch, connected));
}
function drawGrid(W, H) {   // a dot every 50 world units, anchored to the world origin
  const step = 50 * gView.zoom;
  if (step < 12) return;
  const ox = gView.x % step, oy = gView.y % step;
  gCtx.fillStyle = palette.line;
  for (let x = ox; x < W; x += step) for (let y = oy; y < H; y += step) { gCtx.beginPath(); gCtx.arc(x, y, 1, 0, Math.PI * 2); gCtx.fill(); }
}
function edgeDash(rel) {   // status wins over strength (1-10); lengths in world units
  if (rel.status === 'past') return [8, 6];
  if (rel.status === 'secret') return [2, 5];
  if (rel.strength <= 3) return [5, 4];
  return [];
}
function drawEdge(e, connected) {
  const a = screenPosition(e.src);
  const b = screenPosition(e.tgt);
  const faded = gSelected && !(connected.has(e.src.id) && connected.has(e.tgt.id));
  const hovered = gHoverEdge && gHoverEdge.rel.id === e.rel.id;
  let width = e.rel.strength >= 9 ? 4 : e.rel.strength >= 7 ? 3 : e.rel.strength >= 4 ? 2 : 1;
  gCtx.save();
  gCtx.globalAlpha = faded ? 0.1 : hovered ? 1 : 0.75;
  gCtx.strokeStyle = e.rel.type === 'custom' && e.rel.color ? e.rel.color : relColor(e.rel.type);
  gCtx.lineWidth = (width + (hovered ? 1 : 0)) * gView.zoom;
  gCtx.setLineDash(edgeDash(e.rel).map(v => v * gView.zoom));
  if (e.rel.strength >= 9 && !faded) { gCtx.shadowColor = gCtx.strokeStyle; gCtx.shadowBlur = 8; }
  // stop at the target's rim so a one-sided arrow tip touches the node instead of hiding under it
  const rt = nodeRadius(e.tgt) * gView.zoom;
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const ex = b.x - Math.cos(ang) * rt, ey = b.y - Math.sin(ang) * rt;
  gCtx.beginPath(); gCtx.moveTo(a.x, a.y); gCtx.lineTo(ex, ey); gCtx.stroke();
  gCtx.setLineDash([]);
  if (e.rel.status === 'oneSided' && !faded) { drawArrow(ex, ey, ang, gCtx.strokeStyle); }
  // subtype label: only when hovered or zoomed in enough to read it
  if (!faded && (hovered || gView.zoom > 0.6) && e.rel.subtype) {
    gCtx.globalAlpha = hovered ? 1 : 0.5;
    gCtx.fillStyle = palette.text;
    gCtx.font = (11 * Math.min(1.4, gView.zoom)) + 'px Inter, sans-serif';
    gCtx.textAlign = 'center';
    gCtx.fillText(e.rel.subtype, (a.x + b.x) / 2, (a.y + b.y) / 2 - 4);
  }
  gCtx.restore();
}
function drawArrow(x, y, ang, color) {
  const s = 9 * gView.zoom;
  gCtx.save(); gCtx.fillStyle = color; gCtx.translate(x, y); gCtx.rotate(ang);
  gCtx.beginPath(); gCtx.moveTo(0, 0); gCtx.lineTo(-s, -s * 0.5); gCtx.lineTo(-s, s * 0.5); gCtx.closePath(); gCtx.fill();
  gCtx.restore();
}
function drawNode(ch, connected) {
  const p = screenPosition(ch);
  const r = nodeRadius(ch) * gView.zoom;
  const faded = gSelected && !connected.has(ch.id);
  const isSel = gSelected === ch.id;
  gCtx.save();
  gCtx.globalAlpha = faded ? 0.3 : 1;
  if (isSel) { gCtx.shadowColor = palette.accent; gCtx.shadowBlur = 18; }
  gCtx.beginPath(); gCtx.arc(p.x, p.y, r * (isSel ? 1.12 : 1), 0, Math.PI * 2);
  gCtx.fillStyle = ch.color || palette.accent;
  gCtx.fill();
  gCtx.lineWidth = 2; gCtx.strokeStyle = isSel ? palette.accent : 'rgba(255,255,255,.5)'; gCtx.stroke();
  gCtx.shadowBlur = 0;
  // role glyph inside the node
  gCtx.fillStyle = palette.ink; gCtx.font = (13 * gView.zoom) + 'px sans-serif'; gCtx.textAlign = 'center'; gCtx.textBaseline = 'middle';
  gCtx.fillText(roleBadge(ch), p.x, p.y);
  // name: fixed 14px at every zoom so it stays legible
  gCtx.globalAlpha = faded ? 0.3 : 1;
  gCtx.fillStyle = palette.text; gCtx.font = '14px Inter, sans-serif'; gCtx.textBaseline = 'top';
  gCtx.fillText(ch.name || t('graph.unnamed'), p.x, p.y + r + 4);
  gCtx.restore();
}
function nodeAt(sx, sy) {   // screen coords; last-drawn (topmost) node wins
  const chars = graphChars();
  for (let i = chars.length - 1; i >= 0; i--) {
    const ch = chars[i]; const p = screenPosition(ch);
    if (Math.hypot(sx - p.x, sy - p.y) <= nodeRadius(ch) * gView.zoom + 2) return ch;
  }
  return null;
}
function edgeAt(sx, sy) {
  const chars = graphChars();
  const edges = graphEdges(chars);
  for (const e of edges) {
    const a = screenPosition(e.src);
    const b = screenPosition(e.tgt);
    if (distToSeg(sx, sy, a.x, a.y, b.x, b.y) < 6) return e;
  }
  return null;
}
export function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1; const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/* ---- graph interactions ----
   mousedown on a node starts a node drag, anywhere else a pan. On mouseup without movement the
   node drag becomes a click (toggle selection) and the pan becomes a background click, which is
   where edge clicks are detected. move/up listen on window so a drag can leave the canvas. */
function graphMouse(e) { const r = gCanvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function initGraphEvents() {
  gCanvas.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const m = graphMouse(e);
    const node = nodeAt(m.x, m.y);
    const position = node && (preview.get(node) || node.graphPosition);
    cancelMotion();
    gLast = m;
    if (node) { gDragNode = node; preview.set(node, { ...position }); }
    else gPanning = true;
    drawGraph();
  });
  window.addEventListener('blur', () => {
    if (gDragNode || gPanning) { cancelMotion(); drawGraph(); }
  });
  window.addEventListener('mousemove', e => {
    if (!graphOpen) return;
    if ((gDragNode || gPanning) && !(e.buttons & 1)) { cancelMotion(); drawGraph(); return; }
    if (gDragNode) {
      const m = graphMouse(e);
      if (!gMoved && Math.hypot(m.x - gLast.x, m.y - gLast.y) < 4) return;
      gMoved = true;
      const pos = preview.get(gDragNode);
      pos.x += (m.x - gLast.x) / gView.zoom;
      pos.y += (m.y - gLast.y) / gView.zoom;
      gLast = m; drawGraph();
    } else if (gPanning) {
      const m = graphMouse(e); gMoved = true;
      gView.x += m.x - gLast.x; gView.y += m.y - gLast.y; gLast = m; drawGraph();
    } else {
      const m = graphMouse(e); const eg = edgeAt(m.x, m.y);
      if ((eg && (!gHoverEdge || eg.rel.id !== gHoverEdge.rel.id)) || (!eg && gHoverEdge)) { gHoverEdge = eg; drawGraph(); }
      gCanvas.style.cursor = nodeAt(m.x, m.y) ? 'grab' : eg ? 'pointer' : 'default';
    }
  });
  window.addEventListener('mouseup', e => {
    if (!graphOpen || e.button !== 0) return;
    if (gDragNode) {
      const node = gDragNode, moved = gMoved;
      const pos = preview.get(node);
      cancelMotion();
      if (moved) { node.graphPosition = pos; markDirty(); }
      else onNodeClick(node);
    } else if (gPanning) { gPanning = false; if (!gMoved) onCanvasClick(e); }
  });
  // zoom about the cursor: keep the world point under it fixed. passive:false so preventDefault works.
  gCanvas.addEventListener('wheel', e => {
    e.preventDefault();
    const m = graphMouse(e);
    const before = s2w(m.x, m.y);
    gView.zoom = Math.max(0.25, Math.min(3, gView.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    const after = w2s(before.x, before.y);
    gView.x += m.x - after.x; gView.y += m.y - after.y;
    drawGraph();
  }, { passive: false });
  gCanvas.addEventListener('dblclick', e => { const m = graphMouse(e); const node = nodeAt(m.x, m.y); if (node) openCharPanel(node); });
  gCanvas.addEventListener('contextmenu', e => {
    const m = graphMouse(e); const node = nodeAt(m.x, m.y);
    if (!node) return;
    e.preventDefault();
    ctx.innerHTML = '';
    ctx.appendChild(ctxItem(t('graph.editCharacter'), () => openCharPanel(node)));
    ctx.appendChild(ctxItem(t('graph.addRelationship'), () => openRelPanel(null, node.id)));
    ctx.appendChild(ctxItem(t('graph.hideFromGraph'), () => { node.hiddenInGraph = true; markDirty(); drawGraph(); }));
    showCtx(Math.min(e.clientX, innerWidth - 190), e.clientY);
  });
}
function onNodeClick(node) { gSelected = gSelected === node.id ? null : node.id; gHoverEdge = null; drawGraph(); }
function onCanvasClick(e) {
  const m = graphMouse(e);
  const eg = edgeAt(m.x, m.y);
  if (eg) { openRelPanel(eg.rel, eg.src.id, eg.tgt.id); return; }
  gSelected = null; $('#graphPanel').classList.add('hidden'); drawGraph();
}

/* ---- relationship + character panels ---- */
function openRelPanel(rel, aId, bId) {
  const panel = $('#graphPanel');
  const strength = Number.isFinite(rel?.strength) ? Math.min(10, Math.max(1, Math.round(rel.strength))) : 5;
  const a = novel.characters.find(c => c.id === (rel ? findRelSource(rel).id : aId));
  const b = novel.characters.find(c => c.id === (rel ? rel.targetCharacterId : bId));
  const charOpts = novel.characters.map(c => [c.id, c.name || t('graph.unnamed')]);
  const dots = n => '●'.repeat(n) + '○'.repeat(10 - n);
  panel.classList.remove('hidden');
  panel.innerHTML =
    `<div class="gp-head">${esc(t(rel ? 'graph.editRelationship' : 'graph.addRelationship'))}<button class="gp-x" id="gpClose">✕</button></div>
     <label class="field-label">${esc(t('graph.characterA'))}</label>
     <select id="relA" class="control" ${rel ? 'disabled' : ''}></select>
     <label class="field-label">${esc(t('graph.characterB'))}</label>
     <select id="relB" class="control" ${rel ? 'disabled' : ''}></select>
     <label class="field-label">${esc(t('graph.relType'))}</label>
     <select id="relType" class="control"></select>
     <label class="field-label">${esc(t('graph.subtype'))}</label>
     <input type="text" id="relSubtype" class="control" placeholder="${escAttr(t('graph.subtypePlaceholder'))}" />
     <label class="field-label">${esc(t('graph.description'))}</label>
     <textarea id="relDesc" class="control" rows="2"></textarea>
     <label class="field-label">${esc(t('graph.strength'))} <span id="relStrengthDots">${dots(strength)}</span></label>
     <input type="range" id="relStrength" class="slider" min="1" max="10" value="${strength}" />
     <label class="field-label">${esc(t('graph.status'))}</label>
     <select id="relStatus" class="control"></select>
     <label class="field-label">${esc(t('graph.firstAppears'))}</label>
     <input type="text" id="relStart" class="control" placeholder="${escAttr(t('graph.firstAppearsPlaceholder'))}" />
     <label class="field-label">${esc(t('graph.notes'))}</label>
     <textarea id="relNotes" class="control" rows="2"></textarea>
     <div class="gp-actions">
       ${rel ? `<button class="tbtn nc-danger" id="relDelete">${esc(t('common.delete'))}</button>` : ''}
       <button class="tbtn subtle" id="relCancel">${esc(t('common.cancel'))}</button>
       <button class="tbtn accent" id="relSave">${esc(t('common.save'))}</button>
     </div>`;
  fillSelect($('#relA'), charOpts, a ? a.id : (aId || (charOpts[0] && charOpts[0][0])));
  fillSelect($('#relB'), charOpts, b ? b.id : (bId || (charOpts[1] && charOpts[1][0])));
  fillSelect($('#relType'), REL_TYPES.map(r => [r[0], t(r[1])]), rel ? rel.type : 'friend');
  fillSelect($('#relStatus'), REL_STATUS.map(([v, k]) => [v, t(k)]), rel ? rel.status : 'active');
  $('#relSubtype').value = rel ? (rel.subtype || '') : '';
  $('#relDesc').value = rel ? (rel.description || '') : '';
  $('#relStart').value = rel ? (rel.startedAt || '') : '';
  $('#relNotes').value = rel ? (rel.notes || '') : '';
  $('#relStrength').addEventListener('input', e => { $('#relStrengthDots').textContent = dots(+e.target.value); });
  $('#gpClose').onclick = () => panel.classList.add('hidden');
  $('#relCancel').onclick = () => panel.classList.add('hidden');
  $('#relSave').onclick = () => saveRelFromPanel(rel);
  if (rel) $('#relDelete').onclick = () => deleteRel(rel);
}
function findRelSource(rel) { return novel.characters.find(c => (c.relationships || []).some(r => r.id === rel.id)); }
function saveRelFromPanel(rel) {
  const aId = $('#relA').value, bId = $('#relB').value;
  if (aId === bId) { toast(t('graph.pickTwo')); return; }
  const data = {
    targetCharacterId: bId,
    type: $('#relType').value,
    subtype: $('#relSubtype').value.trim(),
    description: $('#relDesc').value.trim(),
    strength: +$('#relStrength').value,
    status: $('#relStatus').value,
    startedAt: $('#relStart').value.trim(),
    notes: $('#relNotes').value.trim()
  };
  if (rel) {
    const src = findRelSource(rel);
    Object.assign(rel, data);
    if (src && src.id !== aId) {   // source changed: move relationship
      src.relationships = src.relationships.filter(r => r.id !== rel.id);
      const na = novel.characters.find(c => c.id === aId);
      na.relationships = na.relationships || []; na.relationships.push(rel);
    }
    toast(t('graph.relUpdated'));
  } else {
    const a = novel.characters.find(c => c.id === aId);
    a.relationships = a.relationships || [];
    a.relationships.push({ id: uuid(), ...data });
    toast(t('graph.relAdded'));
  }
  markDirty();
  $('#graphPanel').classList.add('hidden');
  renderEntities('characters');
  drawGraph();
}
function deleteRel(rel) {
  confirmModal(t('graph.deleteRelTitle'), t('graph.deleteRelBody'), () => {
    const src = findRelSource(rel);
    if (src) src.relationships = src.relationships.filter(r => r.id !== rel.id);
    markDirty(); $('#graphPanel').classList.add('hidden'); renderEntities('characters'); drawGraph();
    toast(t('graph.relDeleted'));
  });
}
export function openCharPanel(ch) {
  const panel = $('#graphPanel');
  panel.classList.remove('hidden');
  const rels = (ch.relationships || []).map(r => {
    const tgt = novel.characters.find(c => c.id === r.targetCharacterId);
    return `<li><span class="gp-reldot" style="background:${relColor(r.type)}"></span>${esc(r.subtype || relTypeName(r.type))} → ${esc(tgt ? (tgt.name || t('graph.unnamed')) : '?')}</li>`;
  }).join('') || `<li class="gp-empty">${esc(t('graph.noRelationships'))}</li>`;
  panel.innerHTML =
    `<div class="gp-head">${esc(t('graph.character'))}<button class="gp-x" id="gpClose">✕</button></div>
     <label class="field-label">${esc(t('graph.name'))}</label>
     <input type="text" id="gcName" class="control" value="${escAttr(ch.name || '')}" />
     <label class="field-label">${esc(t('graph.role'))}</label>
     <select id="gcRole" class="control"></select>
     <label class="field-label">${esc(t('graph.nodeColour'))}</label>
     <input type="color" id="gcColor" class="nt-color" value="${safeColor(ch.color, palette.accent)}" />
     <div class="gp-rels"><div class="field-label">${esc(t('graph.relationships'))}</div><ul>${rels}</ul></div>
     <div class="gp-actions">
       <button class="tbtn" id="gcAddRel">${esc(t('graph.addRelationship'))}</button>
       <button class="tbtn subtle" id="gcProfile">${esc(t('graph.viewProfile'))}</button>
       <button class="tbtn accent" id="gcSave">${esc(t('common.save'))}</button>
     </div>`;
  fillSelect($('#gcRole'), [['main', t('graph.roleMain')], ['supporting', t('graph.roleSupporting')], ['minor', t('graph.roleMinor')]], ch.role || 'main');
  $('#gpClose').onclick = () => panel.classList.add('hidden');
  $('#gcColor').oninput = e => { ch.color = e.target.value; markDirty(); drawGraph(); };
  $('#gcAddRel').onclick = () => openRelPanel(null, ch.id);
  $('#gcProfile').onclick = () => { closeGraph(); openCharacterInPanel(ch.id); };
  $('#gcSave').onclick = () => {
    ch.name = $('#gcName').value.trim() || ch.name;
    ch.role = $('#gcRole').value;
    markDirty(); renderEntities('characters'); drawGraph();
    panel.classList.add('hidden');
    toast(t('graph.charUpdated'));
  };
}
/* Relies on #charList rendering one .entity per character in novel.characters order. */
function openCharacterInPanel(id) {
  inspect('chars');
  const wrap = $$('#charList .entity')[novel.characters.findIndex(c => c.id === id)];
  if (wrap) { wrap.classList.add('open'); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

/* ---- graph layouts ---- */
function circularLayout() {
  const chars = graphChars(), n = chars.length, R = 60 + n * 26;
  if (!n) return;
  const pos = new Map();
  chars.forEach((c, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    pos.set(c, { x: Math.cos(a) * R, y: Math.sin(a) * R });
  });
  animateTo(pos);
}
/* Simple O(n²) spring embedder over the visible characters: 120 rounds of inverse-square
   repulsion (cooling 1% a round) plus springs pulling linked pairs toward 160 world units,
   stiffer for stronger relationships. */
function forceLayout(reset = false) {
  const chars = graphChars();
  if (!chars.length) return;
  const pos = new Map(chars.map((c, i) => [c, reset ? initialPosition(c, i, chars.length) : { ...c.graphPosition }]));
  const edges = graphEdges(chars);
  let repulsion = 90000;
  const ideal = 160, attract = 0.02;
  for (let iter = 0; iter < 120; iter++) {
    for (let i = 0; i < chars.length; i++) for (let j = i + 1; j < chars.length; j++) {
      const A = pos.get(chars[i]), B = pos.get(chars[j]);
      let dx = A.x - B.x, dy = A.y - B.y; let dist = Math.max(Math.hypot(dx, dy), 1);
      const f = repulsion / (dist * dist);
      A.x += (dx / dist) * f; A.y += (dy / dist) * f; B.x -= (dx / dist) * f; B.y -= (dy / dist) * f;
    }
    edges.forEach(e => {
      const A = pos.get(e.src), B = pos.get(e.tgt);
      let dx = B.x - A.x, dy = B.y - A.y; let dist = Math.max(Math.hypot(dx, dy), 1);
      const f = (dist - ideal) * attract * (e.rel.strength / 5);
      A.x += (dx / dist) * f * 0.5; A.y += (dy / dist) * f * 0.5; B.x -= (dx / dist) * f * 0.5; B.y -= (dy / dist) * f * 0.5;
    });
    repulsion *= 0.99;
  }
  animateTo(pos);
}
// Commit once before animating. Saving, closing or undoing mid-transition
// must see the final positions and must never serialize animation state.
function animateTo(targets) {
  cancelMotion();
  const start = new Map();
  for (const [c, pos] of targets) {
    if (c.graphPosition.x === pos.x && c.graphPosition.y === pos.y) continue;
    start.set(c, c.graphPosition);
    c.graphPosition = pos;
  }
  if (!start.size) { gCenterView(); return; }
  markDirty();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { gCenterView(); return; }
  const t0 = performance.now();
  function step(now) {
    const elapsed = Math.max(0, now - t0);
    if (elapsed >= 900) {
      layoutFrame = null;
      preview.clear();
      gCenterView();
      return;
    }
    const progress = 1 - (1 - elapsed / 900) ** 3;
    for (const [c, from] of start) {
      const to = c.graphPosition;
      preview.set(c, { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress });
    }
    drawGraph();
    layoutFrame = requestAnimationFrame(step);
  }
  step(t0);
}

export function renderLegend() {
  const body = $('#legendBody');
  body.innerHTML = REL_TYPES.map(r => `<div class="lg-row"><span class="lg-line" style="background:${r[2]}"></span>${esc(t(r[1]))}</div>`).join('');
}

function exportGraphPng() {
  return savePng(gCanvas, novel.title, 'graph');
}

export function init() {
  /* ---- graph toolbar wiring ---- */
  $('#btnGraphView').addEventListener('click', openGraph);
  $('#graphClose').addEventListener('click', closeGraph);
  $('#graphOverlay').addEventListener('mousedown', e => { if (e.target === $('#graphOverlay')) closeGraph(); });
  $('#graphAddChar').addEventListener('click', () => {
    promptModal(t('graph.addCharTitle'), t('graph.addCharBody'), '', name => {
      if (!name) return;
      const c = ENTITY_DEFS.characters.empty(); c.name = name;
      c.graphPosition = { x: Math.random() * 200 - 100, y: Math.random() * 200 - 100 };
      novel.characters.push(c);
      markDirty(); renderEntities('characters'); renderLegend(); drawGraph();
      toast(t('graph.charAdded'));
    });
  });
  $('#graphAddRel').addEventListener('click', () => { if (novel.characters.length < 2) { toast(t('graph.needTwoChars')); return; } openRelPanel(null, novel.characters[0].id, novel.characters[1].id); });
  // the layout select is an action menu: run the layout, then show 'manual' again so it can be re-picked
  $('#graphLayout').addEventListener('change', e => {
    if (e.target.value === 'auto') forceLayout();
    else if (e.target.value === 'circular') circularLayout();
    e.target.value = 'manual';
  });
  $('#graphFilter').addEventListener('change', e => {
    cancelMotion();
    gFilter = e.target.value;
    gSelected = gHoverEdge = null;
    gCenterView();
  });
  $('#graphExport').addEventListener('click', exportGraphPng);
  $('#graphReset').addEventListener('click', () => forceLayout(true));
  $('#legendToggle').addEventListener('click', () => { const b = $('#legendBody'); const hidden = b.classList.toggle('collapsed'); $('#legendToggle').textContent = t('graph.legend') + ' ' + (hidden ? '▴' : '▾'); });
  addEventListener('resize', () => { if (graphOpen) gResize(); });
}
