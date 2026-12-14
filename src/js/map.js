import { savePng } from './png.js';
import { icon as svg } from './icons.js';
import { palette } from './appearance.js';
import { inspect } from './studio.js';
import { renderEntities } from './entities.js';
import { corkboardOpen, renderCorkboard } from './corkboard.js';
/* World map, drawn on a canvas: location pins, drawing layers and travel routes. */
import { $, $$ } from './dom.js';
import { esc, escAttr, uuid } from './lib/text.js';
import { novel } from './state.js';
import { markDirty } from './dirty.js';
import { fillSelect } from './tree.js';
import { ctx, ctxItem, showCtx } from './context-menu.js';
import { confirmModal, promptModal, toast } from './dialogs.js';
import { distToSeg } from './graph.js';
import { t } from './i18n/index.js';

/* Three coordinate spaces:
   - relative: pin positions in novel.settings.worldMap.locations[id] = { x, y } in 0..1 of the
     image, so pins stay put if the background image is replaced by one of another size;
   - world: image pixels (relative × mapImageSize()); drawing points are stored in these;
   - screen: CSS pixels from the canvas's top-left (mouse coords, everything mCtx draws).
   screen = world × mView.zoom + (mView.x, mView.y); see mw2s / ms2w. */
const LOC_TYPE_COLOR = { city: '#4a90d9', building: '#c9a96e', natural: '#5cb85c', other: '#8f887c' };
const PIN_COLORS = [...Object.values(LOC_TYPE_COLOR), '#dd7068', '#e99858', '#42b7a4', '#a186da'];
function typeColor(l) { return Object.hasOwn(LOC_TYPE_COLOR, l.type) ? LOC_TYPE_COLOR[l.type] : LOC_TYPE_COLOR.other; }
function locColor(l) { return l.pinColor || typeColor(l); }
const LOC_TYPE_LABEL = { city: 'map.typeCity', building: 'map.typeBuilding', natural: 'map.typeNatural', other: 'map.typeOther' };   // keys for t()

export let mapOpen = false;
let mapEventsInit = false;
let mCanvas = null, mCtx = null;
let mView = { x: 0, y: 0, zoom: 1 };
let mImg = null;
let mDragPin = null, mPanning = false, mLast = null, mMoved = false;
let mActiveLayerId = '';           // '' = pin/pan mode; else a custom layer id -> drawing mode
let mDrawTool = 'pen', mDrawColor = '#c9a96e';
let mDrawing = null;               // shape being drawn, pushed to the active layer on mouseup
let imageRequest = 0;
export let mRouteMode = null;             // { fromId } while placing a route; fromId null = source not picked yet

function worldMap() { return novel && novel.settings && novel.settings.worldMap; }
/* World-space size. imageW/imageH are saved with the file so pins land correctly while the
   data-URL image is still decoding. */
function mapImageSize() {
  const wm = worldMap();
  if (mImg && mImg.complete && mImg.naturalWidth) return { w: mImg.naturalWidth, h: mImg.naturalHeight };
  if (Number.isFinite(wm?.imageW) && wm.imageW > 0 && Number.isFinite(wm.imageH) && wm.imageH > 0) return { w: wm.imageW, h: wm.imageH };
  return { w: 1200, h: 800 };      // virtual canvas when no image is uploaded
}
function mw2s(x, y) { return { x: x * mView.zoom + mView.x, y: y * mView.zoom + mView.y }; }
function ms2w(x, y) { return { x: (x - mView.x) / mView.zoom, y: (y - mView.y) / mView.zoom }; }
function locRel(l) {
  if (mDragPin?.location === l) return mDragPin.preview;
  return worldMap().locations[l.id] || null;
}
/* Returns { x, y } in that key order: callers spread it with mw2s(...Object.values(locWorld(l))). */
function locWorld(l) { const sz = mapImageSize(); const p = locRel(l); const rx = p ? p.x : 0.5, ry = p ? p.y : 0.5; return { x: rx * sz.w, y: ry * sz.h }; }
function placedLocs() { const wm = worldMap(); return novel.locations.filter(l => Object.hasOwn(wm.locations, l.id)); }
/* Pin head radius in screen px: follows zoom but clamped so pins stay clickable when zoomed
   out and don't swamp the map when zoomed in. drawPins, pinAt and drawRoutes share it. */
function pinScreenR() { return Math.max(9, Math.min(20, 13 * mView.zoom)); }

export function openMap() {
  if (!novel) return;
  if (mapOpen) closeMap(); // undo/redo may replace the whole model
  mapOpen = true;
  $('#mapOverlay').classList.remove('hidden');
  mCanvas = $('#mapCanvas');
  mCtx = mCanvas.getContext('2d');
  if (!mapEventsInit) { initMapEvents(); mapEventsInit = true; }
  mActiveLayerId = '';
  mImg = null;
  if (worldMap().backgroundImage) loadMapImage(worldMap().backgroundImage);
  renderMapLocList();
  renderMapLayers();
  renderMapLayerSelect();
  updateDrawToolsVisibility();
  hideMapDetails();
  cancelRouteMode();
  mapResize();
  mapFit();
}
export function closeMap() {
  mapOpen = false;
  imageRequest++;
  mDragPin = mDrawing = mLast = mImg = mHoverRoute = null;
  mPanning = mMoved = false;
  $('#pinEditor').classList.add('hidden');
  closeRouteEditor();
  hideMapDetails();
  cancelRouteMode();
  $('#mapOverlay').classList.add('hidden');
}
// Wait for a successful decode before replacing an existing background.
// A late load cannot resize a different map or dirty a newly opened book.
function loadMapImage(dataUrl, request = ++imageRequest, replace = false) {
  const wm = worldMap();
  const image = new Image();
  image.onload = () => {
    if (request !== imageRequest || wm !== worldMap()) return;
    mImg = image;
    if (replace) {
      wm.backgroundImage = dataUrl;
      wm.imageW = image.naturalWidth;
      wm.imageH = image.naturalHeight;
      markDirty();
      toast(t('map.imageSet'));
    }
    mapFit();
  };
  image.onerror = () => { if (request === imageRequest) toast(t('map.imageError')); };
  image.src = dataUrl;
}
/* The backing store is devicePixelRatio× the CSS size for crisp lines, and the dpr transform
   lets every draw call work in CSS px — so layout math uses clientWidth/clientHeight,
   never canvas.width/height. */
function mapResize() {
  if (!mCanvas) return;
  const stage = $('.map-stage');
  const r = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  mCanvas.width = r.width * dpr;
  mCanvas.height = r.height * dpr;
  mCanvas.style.width = r.width + 'px';
  mCanvas.style.height = r.height + 'px';
  mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  mapDraw();
}
function updateMapZoom() { const el = $('#mapZoomLabel'); if (el) el.textContent = Math.round(mView.zoom * 100) + '%'; }
function mapFit() {
  hideMapDetails();
  const sz = mapImageSize();
  const W = mCanvas.clientWidth, H = mCanvas.clientHeight;
  const pad = 40;
  const z = Math.min((W - pad) / sz.w, (H - pad) / sz.h);
  mView.zoom = Math.max(0.05, Math.min(4, z));
  mView.x = (W - sz.w * mView.zoom) / 2;
  mView.y = (H - sz.h * mView.zoom) / 2;
  updateMapZoom(); mapDraw();
}
function mapOriginal() {
  hideMapDetails();
  const sz = mapImageSize();
  const W = mCanvas.clientWidth, H = mCanvas.clientHeight;
  mView.zoom = 1;
  mView.x = (W - sz.w) / 2;
  mView.y = (H - sz.h) / 2;
  updateMapZoom(); mapDraw();
}
/* Zoom about the viewport centre: re-pan so the world point under it stays under it
   (the wheel handler does the same about the cursor). */
function mapZoomBy(factor) {
  hideMapDetails();
  const W = mCanvas.clientWidth / 2, H = mCanvas.clientHeight / 2;
  const before = ms2w(W, H);
  mView.zoom = Math.max(0.05, Math.min(6, mView.zoom * factor));
  const after = mw2s(before.x, before.y);
  mView.x += W - after.x; mView.y += H - after.y;
  updateMapZoom(); mapDraw();
}

/* ---- drawing the map ---- */
/* Paint order (bottom to top): background, custom layers, shape in progress, routes, pins.
   With the background layer hidden or the image not loaded, the map bounds are outlined. */
export function mapDraw() {
  if (!mapOpen || !mCtx || !worldMap()) return;
  const W = mCanvas.clientWidth, H = mCanvas.clientHeight;
  const wm = worldMap();
  mCtx.clearRect(0, 0, W, H);
  mCtx.fillStyle = palette.chrome;
  mCtx.fillRect(0, 0, W, H);
  const sz = mapImageSize();
  const tl = mw2s(0, 0);
  if (mImg && mImg.complete && mImg.naturalWidth && wm.baseLayers.background) {
    mCtx.drawImage(mImg, tl.x, tl.y, sz.w * mView.zoom, sz.h * mView.zoom);
  } else {
    mCtx.strokeStyle = palette.line; mCtx.setLineDash([7, 7]);
    mCtx.strokeRect(tl.x, tl.y, sz.w * mView.zoom, sz.h * mView.zoom);
    mCtx.setLineDash([]);
  }
  $('#mapEmptyHint').hidden = !!(mImg || mDrawing || placedLocs().length || wm.layers.some(l => l.drawings.length));
  wm.layers.forEach(l => { if (l.visible) drawLayer(l); });
  if (mDrawing) drawOneDrawing(mDrawing, 1);
  if (wm.baseLayers.routes) drawRoutes();
  if (wm.baseLayers.locations) drawPins();
}
/* A pin is a teardrop whose tip sits on the location point; its head is a circle of radius r
   centred 1.5r above it. The label hangs below the tip. */
function drawPins() {
  const wm = worldMap();
  const showLabels = wm.baseLayers.labels;
  placedLocs().forEach(l => {
    const p = mw2s(...Object.values(locWorld(l)));
    const r = pinScreenR();
    const cy = p.y - r * 1.5;
    mCtx.save();
    mCtx.fillStyle = locColor(l);
    mCtx.strokeStyle = 'rgba(0,0,0,.45)'; mCtx.lineWidth = 1.5;
    mCtx.beginPath();
    mCtx.arc(p.x, cy, r, Math.PI * 0.15, Math.PI * 0.85, true);   // top circle
    mCtx.lineTo(p.x, p.y);                                         // pointer tip
    mCtx.closePath();
    mCtx.fill(); mCtx.stroke();
    mCtx.beginPath(); mCtx.arc(p.x, cy, r * 0.42, 0, Math.PI * 2);
    mCtx.fillStyle = 'rgba(0,0,0,.35)'; mCtx.fill();
    if (showLabels) {
      const name = l.name || t('map.unnamed');
      mCtx.font = '600 12px Inter, sans-serif'; mCtx.textAlign = 'center'; mCtx.textBaseline = 'top';
      const tw = mCtx.measureText(name).width;
      mCtx.fillStyle = palette.panel;
      mCtx.fillRect(p.x - tw / 2 - 4, p.y + 3, tw + 8, 16);
      mCtx.fillStyle = palette.text;
      mCtx.fillText(name, p.x, p.y + 5);
    }
    mCtx.restore();
  });
}
/* Hit-test in screen px: the head circle (+2 px slack) or the box between head centre and tip.
   Walks backwards so the pin drawn last (on top) wins. */
function pinAt(sx, sy) {
  if (!worldMap().baseLayers.locations) return null;
  const locs = placedLocs();
  for (let i = locs.length - 1; i >= 0; i--) {
    const l = locs[i];
    const p = mw2s(...Object.values(locWorld(l)));
    const r = pinScreenR();
    const cy = p.y - r * 1.5;
    if (Math.hypot(sx - p.x, sy - cy) <= r + 2 || (sy <= p.y && sy >= cy && Math.abs(sx - p.x) <= r)) return l;
  }
  return null;
}
function drawLayer(l) {
  mCtx.save();
  mCtx.globalAlpha = typeof l.opacity === 'number' ? l.opacity : 1;
  (l.drawings || []).forEach(d => drawOneDrawing(d, 1));
  mCtx.restore();
}
/* Drawing format (layer.drawings[]): { tool, color, width, points: [{x, y}] in world px, text? }.
   pen = polyline through all points; line/rect/circle = [start, end] (circle is the ellipse
   inscribed in their bounding box); text = [anchor]. Width and text size are world units, so
   they scale with zoom (with a screen-px floor). */
function drawOneDrawing(d, alpha) {
  mCtx.save();
  mCtx.globalAlpha *= alpha;
  mCtx.strokeStyle = d.color || '#c9a96e';
  mCtx.fillStyle = d.color || '#c9a96e';
  mCtx.lineWidth = Math.max(1, (d.width || 2) * mView.zoom);
  mCtx.lineJoin = 'round'; mCtx.lineCap = 'round';
  const P = (pt) => mw2s(pt.x, pt.y);
  if (d.tool === 'pen' && d.points && d.points.length) {
    mCtx.beginPath();
    d.points.forEach((pt, i) => { const s = P(pt); i ? mCtx.lineTo(s.x, s.y) : mCtx.moveTo(s.x, s.y); });
    mCtx.stroke();
  } else if (d.tool === 'line' && d.points && d.points.length >= 2) {
    const a = P(d.points[0]), b = P(d.points[1]);
    mCtx.beginPath(); mCtx.moveTo(a.x, a.y); mCtx.lineTo(b.x, b.y); mCtx.stroke();
  } else if (d.tool === 'rect' && d.points && d.points.length >= 2) {
    const a = P(d.points[0]), b = P(d.points[1]);
    mCtx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  } else if (d.tool === 'circle' && d.points && d.points.length >= 2) {
    const a = P(d.points[0]), b = P(d.points[1]);
    mCtx.beginPath(); mCtx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2); mCtx.stroke();
  } else if (d.tool === 'text' && d.points && d.points.length) {
    const s = P(d.points[0]);
    mCtx.font = '600 ' + Math.max(10, 16 * mView.zoom) + 'px Inter, sans-serif';
    mCtx.textAlign = 'left'; mCtx.textBaseline = 'middle';
    mCtx.fillText(d.text || '', s.x, s.y);
  }
  mCtx.restore();
}

/* ---- image upload ---- */
/* The image is embedded in the .novel file as a base64 data URL (~4/3 of its size), hence the
   size cap. SVG is safe here: drawn through an <img>/Image() it runs no scripts. */
function uploadMapImage() {
  const wm = worldMap();
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg';
  inp.onchange = () => {
    const f = inp.files[0];
    if (!f || !mapOpen || wm !== worldMap()) return;
    if (f.size > 12 * 1024 * 1024) { toast(t('map.imageTooLarge')); return; }
    const rd = new FileReader();
    const request = ++imageRequest;
    rd.onload = () => { if (request === imageRequest) loadMapImage(rd.result, request, true); };
    rd.onerror = () => { if (request === imageRequest) toast(t('map.imageError')); };
    rd.readAsDataURL(f);
  };
  inp.click();
}

/* ---- left panel: locations ---- */
function renderMapLocList() {
  const host = $('#mapLocList');
  if (!host || !novel) return;
  host.innerHTML = '';
  const wm = worldMap();
  if (!novel.locations.length) { host.innerHTML = `<div class="map-empty">${esc(t('map.noLocations'))}</div>`; return; }
  novel.locations.forEach(l => {
    const placed = Object.hasOwn(wm.locations, l.id);
    const row = document.createElement('div');
    row.className = 'map-loc-row' + (placed ? ' placed' : '');
    const name = l.name || t('map.unnamed');
    row.innerHTML =
      `<button class="mlr-location"><span class="mlr-dot"></span><span class="mlr-name">${esc(name)}</span></button>
       ${placed ? `<button class="mlr-pin" title="${escAttr(t('map.onMap'))}">${svg('map-pin')}</button>`
                : `<button class="mlr-place" title="${escAttr(t('map.placeOnMap'))}">${esc(t('map.place'))}</button>`}`;
    const location = $('.mlr-location', row);
    $('.mlr-dot', row).style.backgroundColor = locColor(l);
    location.title = t('map.editPinHint', { name });
    location.setAttribute('aria-label', t('map.editPin') + ' · ' + name);
    location.setAttribute('aria-haspopup', 'dialog');
    const locate = () => {
      if (!wm.baseLayers.locations) { toast(t('map.showPins')); return; }
      centerOnLoc(l);
      showLocDetails(l);
    };
    location.onclick = e => {
      if (!e.detail) editPin(l); // Enter or Space
      else if (placed && e.detail === 1) locate();
    };
    row.ondblclick = e => {
      if (!(e.target instanceof Element && e.target.closest('.mlr-place'))) editPin(l);
    };
    if (placed) {
      $('.mlr-pin', row).onclick = locate;
      $('.mlr-pin', row).setAttribute('aria-label', t('map.onMap') + ' · ' + name);
    } else {
      $('.mlr-place', row).onclick = () => placeLocation(l.id);
    }
    host.appendChild(row);
  });
}
function centerOnLoc(l) {
  const w = locWorld(l);
  const W = mCanvas.clientWidth / 2, H = mCanvas.clientHeight / 2;
  mView.x = W - w.x * mView.zoom; mView.y = H - w.y * mView.zoom;
  mapDraw();
}
// Keep manually chosen coordinates exact. For automatic placement try nearby
// positions, giving the pin and its caption room on the current zoom level.
function freePosition(origin, occupied) {
  const size = mapImageSize();
  const width = size.w * mView.zoom, height = size.h * mView.zoom;
  const stepX = Math.min(150, width / 4), stepY = Math.min(80, height / 4);
  for (let ring = 0; ring <= 5; ring++) {
    for (let row = -ring; row <= ring; row++) {
      for (let col = -ring; col <= ring; col++) {
        if (Math.max(Math.abs(col), Math.abs(row)) !== ring) continue;
        const x = origin.x + col * stepX / width, y = origin.y + row * stepY / height;
        if (x < 0 || x > 1 || y < 0 || y > 1) continue;
        if (ring && (x * width + mView.x < 18 || x * width + mView.x > mCanvas.clientWidth - 18 ||
                     y * height + mView.y < 30 || y * height + mView.y > mCanvas.clientHeight - 22)) continue;
        if (!occupied.some(p => Math.abs(x - p.x) * width < stepX * .9 &&
                                Math.abs(y - p.y) * height < stepY * .9)) return { x, y };
      }
    }
  }
  return origin;
}
function placeLocation(id, rel) {
  const wm = worldMap();
  hideMapDetails();
  if (!rel) {
    const sz = mapImageSize();
    const c = ms2w(mCanvas.clientWidth / 2, mCanvas.clientHeight / 2);
    const center = { x: Math.max(0, Math.min(1, c.x / sz.w)), y: Math.max(0, Math.min(1, c.y / sz.h)) };
    rel = freePosition(center, Object.values(wm.locations));
  }
  wm.locations[id] = { x: rel.x, y: rel.y, visible: true };
  markDirty(); renderMapLocList(); mapDraw();
}
function placeAllUnplaced() {
  const wm = worldMap();
  const unplaced = novel.locations.filter(l => !wm.locations[l.id]);
  if (!unplaced.length) { toast(t('map.allAlreadyPlaced')); return; }
  // spread them over a near-square grid inset from the image edges
  hideMapDetails();
  // A fresh map already has one unique grid cell per location.
  const occupied = placedLocs().map(locRel);
  const avoidPins = occupied.length > 0;
  const cols = Math.ceil(Math.sqrt(unplaced.length));
  unplaced.forEach((l, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const rows = Math.ceil(unplaced.length / cols);
    const cell = { x: (c + 1) / (cols + 1), y: (r + 1) / (rows + 1) };
    const position = avoidPins ? freePosition(cell, occupied) : cell;
    wm.locations[l.id] = { ...position, visible: true };
    if (avoidPins) occupied.push(position);
  });
  markDirty(); renderMapLocList(); mapDraw();
  toast(t('map.placedN', { n: unplaced.length }));
}
function removePin(id) {
  const wm = worldMap();
  delete wm.locations[id];
  if (mRouteMode) cancelRouteMode();
  // a route needs both ends on the map, so routes touching this pin go with it
  wm.routes = wm.routes.filter(r => r.fromLocationId !== id && r.toLocationId !== id);
  markDirty(); renderMapLocList(); mapDraw(); hideMapDetails();
  toast(t('map.removedFromMap'));
}

// Keep the override on the location so unplaced pins and removed/replaced
// pins retain their color. Without an override, a type change updates it.
function editPin(location) {
  hideMapDetails();
  const panel = $('#pinEditor');
  const swatches = $('#pinSwatches');
  const color = $('#pinColor');
  const hex = $('#pinHex');
  const name = $('#pinName');
  const byType = $('#pinDefault');
  let chosen = location.pinColor || null;
  const choose = value => {
    chosen = value;
    hex.value = color.value = value || typeColor(location);
    byType.setAttribute('aria-pressed', String(!chosen));
    for (const b of swatches.children) b.setAttribute('aria-pressed', String(b.value === chosen));
  };
  name.value = location.name;
  swatches.replaceChildren();
  for (const value of PIN_COLORS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = value;
    button.style.backgroundColor = value;
    button.setAttribute('aria-label', value);
    button.onclick = () => choose(value);
    swatches.append(button);
  }
  color.oninput = () => choose(color.value);
  hex.oninput = () => { if (hex.validity.valid) choose(hex.value.toLowerCase()); };
  byType.onclick = () => choose(null);
  choose(chosen);
  $('#pinCancel').onclick = () => $('#pinEditorClose').click();
  $('form', panel).onsubmit = e => {
    e.preventDefault();
    $('#pinEditorClose').click();
    const renamed = name.value !== location.name;
    if (!renamed && chosen === (location.pinColor || null)) return;
    if (chosen) location.pinColor = chosen;
    else delete location.pinColor;
    if (renamed) {
      location.name = name.value;
      renderEntities('locations');
      if (corkboardOpen) renderCorkboard();
    }
    markDirty();
    hideMapDetails();
    renderMapLocList();
    mapDraw();
  };
  panel.classList.remove('hidden');
}

/* ---- location details card ---- */
function showLocDetails(l) {
  const el = $('#mapDetails');
  const desc = typeof l.description === 'string' ? l.description.trim() : '';
  el.innerHTML =
    `<div class="md-head"><span class="md-dot"></span>
       <span class="md-name">${esc(l.name || t('map.unnamed'))}</span>
       <button class="md-x" title="${escAttr(t('common.close'))}">${svg('x')}</button></div>
     <div class="md-type">${esc(t(LOC_TYPE_LABEL[l.type] || 'map.typeLocation'))}</div>
     ${desc ? `<div class="md-desc">${esc(desc.slice(0, 220))}${desc.length > 220 ? '…' : ''}</div>` : ''}
     <div class="md-actions">
       <button class="tbtn" id="mdEdit">${esc(t('map.editInLocations'))}</button>
       <button class="tbtn" id="mdRoute">${esc(t('map.addRoute'))}</button>
       <button class="tbtn nc-danger" id="mdRemove">${esc(t('map.removePin'))}</button>
     </div>`;
  // Prefer below the caption, then above the pin. A long description in
  // a short window can require a side placement instead.
  const p = mw2s(...Object.values(locWorld(l)));
  el.classList.remove('hidden');
  const stage = $('.map-stage').getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  const below = p.y + 28, above = p.y - pinScreenR() * 2.5 - h - 10;
  let left = p.x - w / 2, top = below;
  if (below + h > stage.height - 8) {
    top = above;
    if (above < 8) {
      left = p.x < stage.width / 2 ? p.x + 98 : p.x - w - 98;
      top = Math.min(stage.height - h - 8, p.y - h / 2);
    }
  }
  left = Math.max(8, Math.min(stage.width - w - 8, left));
  el.style.left = left + 'px'; el.style.top = Math.max(8, top) + 'px';
  $('.md-dot', el).style.backgroundColor = locColor(l);
  el.querySelector('.md-x').onclick = hideMapDetails;
  $('#mdEdit').onclick = () => { closeMap(); openLocationInPanel(l.id); };
  $('#mdRoute').onclick = () => startRouteFrom(l.id);
  $('#mdRemove').onclick = () => removePin(l.id);
}
function hideMapDetails() { const el = $('#mapDetails'); if (el) el.classList.add('hidden'); }
function openLocationInPanel(id) {
  inspect('chars');
  // #locList renders one .entity per location in novel.locations order
  const wrap = $$('#locList .entity')[novel.locations.findIndex(l => l.id === id)];
  if (wrap) { wrap.classList.add('open'); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

/* ---- layers ---- */
/* Base layers are fixed visibility toggles (wm.baseLayers); custom layers (wm.layers) hold
   drawings, and selecting one to draw on switches the canvas from pin/pan to drawing mode. */
function renderMapLayers() {
  const host = $('#mapLayerList');
  if (!host) return;
  const wm = worldMap();
  host.innerHTML = '';
  const base = [
    ['background', svg('map'), 'map.layerBackground'], ['locations', svg('map-pin'), 'map.layerLocations'],
    ['routes', svg('route'), 'map.layerRoutes'], ['labels', svg('tag'), 'map.layerLabels']
  ];
  base.forEach(([key, icon, label], index) => {
    const row = document.createElement('div');
    row.className = 'map-layer-row base';
    row.innerHTML = `<button class="ml-eye" title="${escAttr(t('map.toggle'))}">${wm.baseLayers[key] ? svg('eye') : svg('eye-off')}</button><span class="ml-name">${icon} ${esc(t(label))}</span>`;
    const eye = $('.ml-eye', row);
    eye.setAttribute('aria-label', t(label));
    eye.setAttribute('aria-pressed', String(wm.baseLayers[key]));
    eye.onclick = () => {
      wm.baseLayers[key] = !wm.baseLayers[key];
      if (key === 'locations' && !wm.baseLayers.locations) {
        hideMapDetails();
        cancelRouteMode();
      }
      markDirty(); renderMapLayers(); mapDraw();
      $$('.map-layer-row.base .ml-eye', host)[index].focus({ preventScroll: true });
    };
    host.appendChild(row);
  });
  wm.layers.forEach(l => {
    const row = document.createElement('div');
    row.className = 'map-layer-row' + (l.id === mActiveLayerId ? ' active' : '');
    row.innerHTML =
      `<button class="ml-eye" title="${escAttr(t('map.toggle'))}">${l.visible ? svg('eye') : svg('eye-off')}</button>
       <span class="ml-name" title="${escAttr(t('map.dblClickRename'))}">${esc(l.name)}</span>
       <input type="range" class="ml-op" min="0" max="1" step="0.1" value="${l.opacity}" title="${escAttr(t('map.opacity'))}">
       <button class="ml-draw" title="${escAttr(t('map.drawOnLayer'))}">${svg('pencil')}</button>
       <button class="ml-del" title="${escAttr(t('map.deleteLayer'))}">${svg('trash-2')}</button>`;
    $('.ml-eye', row).onclick = () => { l.visible = !l.visible; markDirty(); renderMapLayers(); mapDraw(); };
    $('.ml-op', row).oninput = e => { l.opacity = +e.target.value; markDirty(); mapDraw(); };
    $('.ml-name', row).ondblclick = () => promptModal(t('map.renameLayer'), t('map.layerNamePrompt'), l.name, v => { if (v) { l.name = v; markDirty(); renderMapLayers(); renderMapLayerSelect(); } });
    $('.ml-draw', row).onclick = () => { mActiveLayerId = (mActiveLayerId === l.id ? '' : l.id); $('#mapActiveLayer').value = mActiveLayerId; updateDrawToolsVisibility(); renderMapLayers(); };
    $('.ml-del', row).onclick = () => confirmModal(t('map.deleteLayer'), t('map.deleteLayerBody', { name: l.name }), () => {
      wm.layers = wm.layers.filter(x => x.id !== l.id);
      if (mActiveLayerId === l.id) mActiveLayerId = '';
      markDirty(); renderMapLayers(); renderMapLayerSelect(); updateDrawToolsVisibility(); mapDraw();
    });
    host.appendChild(row);
  });
  if (!wm.layers.length) host.insertAdjacentHTML('beforeend', `<div class="map-empty">${esc(t('map.noCustomLayers'))}</div>`);
}
function renderMapLayerSelect() {
  const sel = $('#mapActiveLayer');
  if (!sel) return;
  const wm = worldMap();
  sel.parentElement.hidden = !wm.layers.length;
  sel.innerHTML = `<option value="">${esc(t('map.noActiveLayer'))}</option>` +
    wm.layers.map(l => `<option value="${escAttr(String(l.id))}">${esc(l.name)}</option>`).join('');
  sel.value = mActiveLayerId;
}
function addMapLayer() {
  const wm = worldMap();
  wm.layers.push({ id: uuid(), name: t('map.layerDefaultName', { n: wm.layers.length + 1 }), visible: true, opacity: 1, drawings: [] });
  markDirty(); renderMapLayers(); renderMapLayerSelect();
}
function activeLayer() { return worldMap().layers.find(l => l.id === mActiveLayerId) || null; }
function updateDrawToolsVisibility() {
  const on = !!mActiveLayerId;
  if (on) {
    hideMapDetails();
    if (mRouteMode) { cancelRouteMode(); mapDraw(); }
  }
  $('#mapDrawTools').classList.toggle('hidden', !on);
  if (mCanvas) mCanvas.style.cursor = on ? 'crosshair' : 'default';
}

/* ---- drawing interactions ---- */
/* Deletes whole drawings with a stored point within 10 screen px of world point w. Only stored
   points count: a line/rect/circle is hit only near its two stored points, not along its outline. */
function eraseAt(w) {
  const layer = activeLayer();
  if (!layer) return;
  const thresh = 10 / mView.zoom;
  const before = layer.drawings.length;
  layer.drawings = layer.drawings.filter(d => !(d.points || []).some(pt => Math.hypot(pt.x - w.x, pt.y - w.y) < thresh));
  if (layer.drawings.length !== before) { markDirty(); mapDraw(); }
}

/* ---- map events ---- */
function mapMouse(e) { const r = mCanvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
/* mousedown precedence: an active drawing layer → draw; route mode → pick pins; else drag a pin
   or pan. Move/up listen on window so a drag continues outside the canvas. mMoved tells a
   click from a drag: a pin click opens its card, a click off pins edits the route under it, if any. */
function initMapEvents() {
  mCanvas.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const m = mapMouse(e);
    mMoved = false;
    const layer = activeLayer();
    if (layer) {
      const w = ms2w(m.x, m.y);
      if (mDrawTool === 'eraser') { eraseAt(w); return; }
      if (mDrawTool === 'text') {
        promptModal(t('map.addText'), t('map.textLabel'), '', v => { if (v) { layer.drawings.push({ tool: 'text', color: mDrawColor, width: 2, points: [w], text: v }); markDirty(); mapDraw(); } });
        return;
      }
      mDrawing = { tool: mDrawTool, color: mDrawColor, width: 2, points: [w] };
      return;
    }
    const pin = pinAt(m.x, m.y);
    if (mRouteMode) { if (pin) routePickTarget(pin.id); return; }
    if (pin) {
      const start = locRel(pin);
      mDragPin = { location: pin, start, preview: start };
      mLast = m;
      hideMapDetails();
    }
    else { mPanning = true; mLast = m; }
  });
  window.addEventListener('mousemove', e => {
    if (!mapOpen) return;
    const m = mapMouse(e);
    if (mDrawing) {
      const w = ms2w(m.x, m.y);
      if (mDrawing.tool === 'pen') mDrawing.points.push(w);
      else mDrawing.points[1] = w;   // shapes keep only [start, current]
      mMoved = true; mapDraw(); return;
    }
    if (mDragPin) {
      if (!mMoved && Math.hypot(m.x - mLast.x, m.y - mLast.y) < 4) return;
      const sz = mapImageSize();
      const { start } = mDragPin;
      mDragPin.preview = {
        ...start,
        x: Math.max(0, Math.min(1, start.x + (m.x - mLast.x) / (sz.w * mView.zoom))),
        y: Math.max(0, Math.min(1, start.y + (m.y - mLast.y) / (sz.h * mView.zoom)))
      };
      mMoved = true; mapDraw(); return;
    }
    if (mPanning) { hideMapDetails(); mView.x += m.x - mLast.x; mView.y += m.y - mLast.y; mLast = m; mMoved = true; mapDraw(); return; }
    if (!activeLayer()) {
      const overPin = pinAt(m.x, m.y);
      const overRoute = overPin ? null : routeAt(m.x, m.y);
      const hid = overRoute ? overRoute.id : null;
      if (hid !== mHoverRoute) { mHoverRoute = hid; mapDraw(); }
      mCanvas.style.cursor = overPin ? 'pointer' : overRoute ? 'pointer' : (mRouteMode ? 'crosshair' : 'grab');
    }
  });
  window.addEventListener('blur', () => {
    if (!mapOpen) return;
    mDragPin = mDrawing = null;
    mPanning = false;
    mapDraw();
  });
  window.addEventListener('mouseup', e => {
    if (!mapOpen || e.button !== 0) return;
    if (mDrawing) {
      const layer = activeLayer();
      const d = mDrawing; mDrawing = null;
      // a click without movement leaves no second point: discard it
      const enough = d.tool === 'pen' ? d.points.length > 1 : d.points.length >= 2;
      if (layer && enough) { layer.drawings.push(d); markDirty(); }
      mapDraw(); return;
    }
    if (mDragPin) {
      const { location, preview } = mDragPin;
      mDragPin = null;
      if (mMoved) {
        worldMap().locations[location.id] = preview;
        markDirty();
      } else showLocDetails(location);
      return;
    }
    if (mPanning) {
      mPanning = false;
      if (!mMoved) { const rt = routeAt(mLast.x, mLast.y); if (rt) openRouteEditor(rt); else hideMapDetails(); }
    }
  });
  mCanvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (mDragPin || mDrawing) return;
    hideMapDetails();
    const m = mapMouse(e);
    const before = ms2w(m.x, m.y);
    mView.zoom = Math.max(0.05, Math.min(6, mView.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    const after = mw2s(before.x, before.y);
    mView.x += m.x - after.x; mView.y += m.y - after.y;
    updateMapZoom(); mapDraw();
  }, { passive: false });
  mCanvas.addEventListener('contextmenu', e => {
    const m = mapMouse(e);
    const pin = pinAt(m.x, m.y);
    e.preventDefault();
    ctx.innerHTML = '';
    if (pin) {
      ctx.appendChild(ctxItem(t('map.editInLocations'), () => { closeMap(); openLocationInPanel(pin.id); }));
      ctx.appendChild(ctxItem(t('map.addRouteFromHere'), () => startRouteFrom(pin.id)));
      ctx.appendChild(ctxItem(t('map.removeFromMap'), () => removePin(pin.id), 'danger'));
    } else {
      const wm = worldMap();
      const unplaced = novel.locations.filter(l => !wm.locations[l.id]);
      const w = ms2w(m.x, m.y); const sz = mapImageSize();
      const rel = { x: Math.max(0, Math.min(1, w.x / sz.w)), y: Math.max(0, Math.min(1, w.y / sz.h)) };
      if (!unplaced.length) ctx.appendChild(ctxItem(t('map.allPlaced'), () => {}, 'ctx-disabled'));
      else {
        const sub = document.createElement('div');
        sub.className = 'ctx-sub';
        sub.innerHTML = `<button class="ctx-sub-head">${esc(t('map.placeLocation'))} ▸</button>`;
        const list = document.createElement('div'); list.className = 'ctx-sub-menu';
        unplaced.forEach(l => list.appendChild(ctxItem(l.name || t('map.unnamed'), () => placeLocation(l.id, rel))));
        sub.appendChild(list); ctx.appendChild(sub);
      }
    }
    showCtx(Math.min(e.clientX, innerWidth - 200), e.clientY);
  });
}

/* ---- export PNG ---- */
/* Exports the canvas as it is on screen (current pan/zoom, at devicePixelRatio resolution),
   not the whole map at image resolution. */
function exportMapPng() {
  return savePng(mCanvas, novel.title, 'map');
}

/* ---- travel routes: rendering ---- */
/* A route is a quadratic curve between the two pin tips, its control point 22 screen px off
   the midpoint, perpendicular to A→B, so routes A→B and B→A bow apart instead of overlapping.
   The one-way arrow and the name sit at the control point. */
function drawRoutes() {
  const wm = worldMap();
  wm.routes.forEach(rt => {
    const a = novel.locations.find(l => l.id === rt.fromLocationId);
    const b = novel.locations.find(l => l.id === rt.toLocationId);
    if (!a || !b || !wm.locations[a.id] || !wm.locations[b.id]) return;
    const pa = mw2s(...Object.values(locWorld(a)));
    const pb = mw2s(...Object.values(locWorld(b)));
    const hovered = mHoverRoute === rt.id;
    mCtx.save();
    mCtx.strokeStyle = rt.color || '#c9a96e';
    mCtx.lineWidth = (hovered ? 4 : 2);
    mCtx.globalAlpha = hovered ? 1 : 0.9;
    // free-text terrain mentioning a secret/passage draws dashed
    mCtx.setLineDash(rt.terrain && /secret|passage/i.test(rt.terrain) ? [6, 6] : []);
    // same control point as routeControl(), which routeAt hit-tests against: keep them in sync
    const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
    const nx = -(pb.y - pa.y), ny = (pb.x - pa.x);
    const len = Math.hypot(nx, ny) || 1;
    const cx = mx + (nx / len) * 22, cy = my + (ny / len) * 22;
    mCtx.beginPath(); mCtx.moveTo(pa.x, pa.y); mCtx.quadraticCurveTo(cx, cy, pb.x, pb.y); mCtx.stroke();
    mCtx.setLineDash([]);
    if (!rt.bidirectional) { const ang = Math.atan2(pb.y - cy, pb.x - cx); drawRouteArrow(cx, cy, ang, mCtx.strokeStyle); }
    if (rt.name) {
      mCtx.font = '600 12px Inter, sans-serif'; mCtx.textAlign = 'center'; mCtx.textBaseline = 'bottom';
      const tw = mCtx.measureText(rt.name).width;
      mCtx.fillStyle = palette.panel; mCtx.fillRect(cx - tw / 2 - 4, cy - 18, tw + 8, 16);
      mCtx.fillStyle = rt.color || '#c9a96e'; mCtx.fillText(rt.name, cx, cy - 4);
    }
    mCtx.restore();
  });
  if (mRouteMode) {   // ring around the chosen source pin's head
    const a = novel.locations.find(l => l.id === mRouteMode.fromId);
    if (a && worldMap().locations[a.id]) {
      const pa = mw2s(...Object.values(locWorld(a)));
      mCtx.save(); mCtx.strokeStyle = palette.accent; mCtx.lineWidth = 2; mCtx.globalAlpha = 0.9;
      mCtx.beginPath(); mCtx.arc(pa.x, pa.y - pinScreenR() * 1.5, pinScreenR() + 4, 0, Math.PI * 2); mCtx.stroke(); mCtx.restore();
    }
  }
}
function drawRouteArrow(x, y, ang, color) {
  const s = 9;
  mCtx.save(); mCtx.fillStyle = color; mCtx.translate(x, y); mCtx.rotate(ang);
  mCtx.beginPath(); mCtx.moveTo(0, 0); mCtx.lineTo(-s, -s * 0.5); mCtx.lineTo(-s, s * 0.5); mCtx.closePath(); mCtx.fill();
  mCtx.restore();
}
// Declared here but read by mapDraw/mousemove above; those only run once the map is open.
let mHoverRoute = null;
let routeCharSel = null;   // routeCharSel: character picks, committed on Save

/* Control point (screen px) of a route's curve, for hit-testing; drawRoutes inlines the same math. */
function routeControl(pa, pb) {
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  const nx = -(pb.y - pa.y), ny = (pb.x - pa.x);
  const len = Math.hypot(nx, ny) || 1;
  return { x: mx + (nx / len) * 22, y: my + (ny / len) * 22 };
}
function routeEndpoints(rt) {
  const wm = worldMap();
  const a = novel.locations.find(l => l.id === rt.fromLocationId);
  const b = novel.locations.find(l => l.id === rt.toLocationId);
  if (!a || !b || !wm.locations[a.id] || !wm.locations[b.id]) return null;
  return { pa: mw2s(...Object.values(locWorld(a))), pb: mw2s(...Object.values(locWorld(b))) };
}
/* Hit-test in screen px: flatten each Bézier into 12 segments, accept within 7 px. Topmost
   (last drawn) route wins; hidden routes can't be hit. */
function routeAt(sx, sy) {
  const wm = worldMap();
  if (!wm.baseLayers.routes) return null;
  for (let i = wm.routes.length - 1; i >= 0; i--) {
    const rt = wm.routes[i];
    const e = routeEndpoints(rt);
    if (!e) continue;
    const c = routeControl(e.pa, e.pb);
    let prev = e.pa;
    for (let t = 1; t <= 12; t++) {
      const k = t / 12, ik = 1 - k;
      const x = ik * ik * e.pa.x + 2 * ik * k * c.x + k * k * e.pb.x;
      const y = ik * ik * e.pa.y + 2 * ik * k * c.y + k * k * e.pb.y;
      if (distToSeg(sx, sy, prev.x, prev.y, x, y) < 7) return rt;
      prev = { x, y };
    }
  }
  return null;
}
/* Route mode from the toolbar: two clicks (source, then destination). startRouteFrom (pin card /
   context menu) already knows the source. Either way drawing mode is switched off. */
function beginRoute() { startRouteFrom(null); }
function startRouteFrom(fromId) {
  if (!worldMap().baseLayers.locations) { toast(t('map.showPins')); return; }
  if (placedLocs().length < 2) { toast(t('map.needTwoPlaced')); return; }
  if (fromId !== null && !worldMap().locations[fromId]) { toast(t('map.placeFirst')); return; }
  mActiveLayerId = '';
  $('#mapActiveLayer').value = '';
  updateDrawToolsVisibility();
  renderMapLayers();
  mRouteMode = { fromId };
  hideMapDetails(); updateMapHint(); mapDraw();
}
function routePickTarget(pinId) {
  if (!mRouteMode) return;
  if (mRouteMode.fromId === null) { mRouteMode.fromId = pinId; updateMapHint(); mapDraw(); return; }
  if (pinId === mRouteMode.fromId) { toast(t('map.pickDifferentDest')); return; }
  const rt = {
    id: uuid(), fromLocationId: mRouteMode.fromId, toLocationId: pinId,
    name: '', travelTime: '', distance: '', terrain: '', characterIds: [],
    color: '#c9a96e', notes: '', bidirectional: true
  };
  cancelRouteMode();
  mapDraw();
  openRouteEditor(rt, true);
}
export function cancelRouteMode() { mRouteMode = null; updateMapHint(); }
export function updateMapHint() {
  const el = $('#mapHint');
  if (!el) return;
  if (!mRouteMode) { el.classList.add('hidden'); return; }
  el.textContent = mRouteMode.fromId === null
    ? t('map.hintRouteFirst')
    : t('map.hintRouteDest');
  el.classList.remove('hidden');
}

/* ---- route details editor ---- */
/* Edits rt in place, but only on Save; Close discards. From/To offer only placed locations. */
function openRouteEditor(rt, isNew = false) {
  routeCharSel = new Set(rt.characterIds || []);
  const placed = placedLocs();
  const locOpts = placed.map(l => [l.id, l.name || t('map.unnamed')]);
  $('#routeTitle').textContent = t('map.routeDetails');
  const form = $('#routeForm');
  form.innerHTML =
    `<label class="field-label">${esc(t('map.routeName'))}</label>
     <input type="text" id="rfName" class="control" placeholder="${escAttr(t('map.routeNamePlaceholder'))}" />
     <div class="rf-row">
       <div class="rf-col"><label class="field-label">${esc(t('map.routeFrom'))}</label><select id="rfFrom" class="control"></select></div>
       <div class="rf-col"><label class="field-label">${esc(t('map.routeTo'))}</label><select id="rfTo" class="control"></select></div>
     </div>
     <div class="rf-row">
       <div class="rf-col"><label class="field-label">${esc(t('map.travelTime'))}</label><input type="text" id="rfTime" class="control" placeholder="${escAttr(t('map.travelTimePlaceholder'))}" /></div>
       <div class="rf-col"><label class="field-label">${esc(t('map.distance'))}</label><input type="text" id="rfDist" class="control" placeholder="${escAttr(t('map.distancePlaceholder'))}" /></div>
     </div>
     <label class="field-label">${esc(t('map.terrain'))}</label>
     <input type="text" id="rfTerrain" class="control" placeholder="${escAttr(t('map.terrainPlaceholder'))}" />
     <label class="field-label">${esc(t('map.usedBy'))}</label>
     <div id="rfChars" class="rf-chars"></div>
     <label class="field-label">${esc(t('map.notes'))}</label>
     <textarea id="rfNotes" class="control" rows="2"></textarea>
     <div class="rf-row">
       <div class="rf-col"><label class="field-label">${esc(t('map.lineColor'))}</label><input type="color" id="rfColor" class="nt-color" /></div>
       <div class="rf-col"><label class="field-label">${esc(t('map.direction'))}</label>
         <label class="toggle-row"><input type="checkbox" id="rfBidir" /> <span>${esc(t('map.bidirectional'))}</span></label>
       </div>
     </div>
     <div class="modal-actions">
       <button class="tbtn nc-danger" id="rfDelete">${esc(t('map.deleteRoute'))}</button>
       <button class="tbtn subtle" id="rfCancel">${esc(t('common.close'))}</button>
       <button class="tbtn accent" id="rfSave">${esc(t('common.save'))}</button>
     </div>`;
  fillSelect($('#rfFrom'), locOpts, rt.fromLocationId);
  fillSelect($('#rfTo'), locOpts, rt.toLocationId);
  $('#rfName').value = rt.name || '';
  $('#rfTime').value = rt.travelTime || '';
  $('#rfDist').value = rt.distance || '';
  $('#rfTerrain').value = rt.terrain || '';
  $('#rfNotes').value = rt.notes || '';
  $('#rfColor').value = rt.color || '#c9a96e';
  $('#rfBidir').checked = rt.bidirectional !== false;
  const chost = $('#rfChars');
  if (!novel.characters.length) chost.innerHTML = `<span class="map-empty">${esc(t('map.noCharacters'))}</span>`;
  else novel.characters.forEach(c => {
    const chip = document.createElement('button');
    chip.className = 'rf-char' + (routeCharSel.has(c.id) ? ' on' : '');
    chip.textContent = c.name || t('map.unnamed');
    chip.onclick = () => { if (routeCharSel.has(c.id)) routeCharSel.delete(c.id); else routeCharSel.add(c.id); chip.classList.toggle('on'); };
    chost.appendChild(chip);
  });
  $('#rfDelete').hidden = isNew;
  $('#rfDelete').onclick = () => deleteRoute(rt);
  $('#rfCancel').onclick = closeRouteEditor;
  $('#rfSave').onclick = () => {
    if ($('#rfFrom').value === $('#rfTo').value) { toast(t('map.routeNeedsTwo')); return; }
    rt.name = $('#rfName').value.trim();
    rt.fromLocationId = $('#rfFrom').value;
    rt.toLocationId = $('#rfTo').value;
    rt.travelTime = $('#rfTime').value.trim();
    rt.distance = $('#rfDist').value.trim();
    rt.terrain = $('#rfTerrain').value.trim();
    rt.notes = $('#rfNotes').value.trim();
    rt.color = $('#rfColor').value;
    rt.bidirectional = $('#rfBidir').checked;
    rt.characterIds = [...routeCharSel];
    if (isNew) worldMap().routes.push(rt);
    markDirty(); closeRouteEditor(); mapDraw();
    toast(t('map.routeSaved'));
  };
  $('#routeOverlay').classList.remove('hidden');
  $('#rfName').focus();
}
export function closeRouteEditor() { $('#routeOverlay').classList.add('hidden'); }
function deleteRoute(rt) {
  confirmModal(t('map.deleteRouteTitle'), t('map.deleteRouteBody'), () => {
    const wm = worldMap();
    wm.routes = wm.routes.filter(r => r.id !== rt.id);
    markDirty(); closeRouteEditor(); mapDraw();
    toast(t('map.routeDeleted'));
  });
}

export function init() {
  $('#mapAddRoute').addEventListener('click', beginRoute);
  $('#routeOverlay').addEventListener('mousedown', e => { if (e.target === $('#routeOverlay')) closeRouteEditor(); });
  /* ---- map toolbar wiring ---- */
  $('#btnWorldMap').addEventListener('click', openMap);
  $('#mapClose').addEventListener('click', closeMap);
  $('#mapUpload').addEventListener('click', uploadMapImage);
  $('#mapFit').addEventListener('click', mapFit);
  $('#mapOriginal').addEventListener('click', mapOriginal);
  $('#mapZoomIn').addEventListener('click', () => mapZoomBy(1.2));
  $('#mapZoomOut').addEventListener('click', () => mapZoomBy(1 / 1.2));
  $('#mapExport').addEventListener('click', exportMapPng);
  $('#mapPlaceAll').addEventListener('click', placeAllUnplaced);
  $('#mapAddLayer').addEventListener('click', addMapLayer);
  $('#mapActiveLayer').addEventListener('change', e => { mActiveLayerId = e.target.value; updateDrawToolsVisibility(); renderMapLayers(); });
  $('#mapDrawColor').addEventListener('input', e => { mDrawColor = e.target.value; });
  $('#mapClearLayer').addEventListener('click', () => { const l = activeLayer(); if (!l) { toast(t('map.selectLayerFirst')); return; } confirmModal(t('map.clearLayerTitle'), t('map.clearLayerBody', { name: l.name }), () => { l.drawings = []; markDirty(); mapDraw(); }); });
  $$('#mapDrawTools .map-tool').forEach(btn => btn.addEventListener('click', () => {
    mDrawTool = btn.dataset.tool;
    $$('#mapDrawTools .map-tool').forEach(b => b.classList.toggle('active', b === btn));
  }));
  $('#mapOverlay').addEventListener('mousedown', e => { if (e.target === $('#mapOverlay')) closeMap(); });
  addEventListener('resize', () => { if (mapOpen) { hideMapDetails(); mapResize(); } });
}
