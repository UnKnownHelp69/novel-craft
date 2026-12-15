import { $ } from './dom.js';
import { novel } from './state.js';
import { historySession } from './history.js';
import { markDirty } from './dirty.js';
import { confirmModal, toast } from './dialogs.js';
import { t, fmtNumber } from './i18n/index.js';
import { MIB, MATERIAL_LIMIT, FILE_LIMIT, usedBytes, materialBytes, dataUrlBytes } from './lib/size-limits.js';
import { uuid } from './lib/text.js';
import { icon } from './icons.js';
import { element } from './book-dialog.js';
import { mountScene } from './lib/html.js';
import { mdToHtml } from './lib/markdown.js';
import { previewPdf } from './reference-pdf.js';
import { manuscript } from './studio.js';

const formats = new Map(Object.entries({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  avif: 'image/avif', webp: 'image/webp', pdf: 'application/pdf'
}));
export const materials = () => novel?.settings.materials || [];
let select, changed, drag;

async function readFile(file) {
  const suffix = file.name.split('.').pop().toLowerCase();
  const base = { name: file.name, id: uuid() };
  if (['md', 'markdown'].includes(suffix)) return { ...base, type: 'md', data: await file.text() };
  const mime = formats.get(suffix);
  if (!mime) throw Error('Unsupported file');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(Error('Read aborted'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file.slice(0, file.size, mime));
  });
  return { ...base, type: suffix === 'pdf' ? 'pdf' : 'image', data };
}

async function add(files, onAdded = null) {
  const session = historySession;
  const additions = [];
  let pending = 0, rejected = 0, firstError;
  const skip = (file, message) => {
    firstError ||= t(message, { name: file.name, size: FILE_LIMIT / MIB, total: MATERIAL_LIMIT / MIB });
    rejected++;
  };
  for (const file of files) {
    if (!novel || session !== historySession) return;
    if (file.size > FILE_LIMIT) { skip(file, 'grid.fileLimit'); continue; }
    const mime = formats.get(file.name.split('.').pop().toLowerCase());
    const minimum = mime ? dataUrlBytes(file.size, mime) : file.size;
    if (minimum + pending + usedBytes(materials()) > MATERIAL_LIMIT) {
      skip(file, 'grid.budgetLimit');
      continue;
    }
    try {
      const item = await readFile(file);
      if (!novel || session !== historySession) return;
      // Other pickers, undo or deletion can change the total while reading.
      const bytes = materialBytes(item);
      if (pending + bytes + usedBytes(materials()) > MATERIAL_LIMIT) {
        skip(file, 'grid.budgetLimit');
        continue;
      }
      pending += bytes;
      additions.push(item);
    } catch (error) {
      console.warn('Material import', error);
      skip(file, 'grid.failed');
    }
  }
  if (!novel || session !== historySession) return;
  // A concurrent batch could have completed while the last read failed.
  if (pending + usedBytes(materials()) > MATERIAL_LIMIT) {
    for (const item of additions) skip(item, 'grid.budgetLimit');
    additions.length = 0;
  }
  if (rejected) toast(firstError + (rejected > 1 ? ' ' + t('grid.skipped', { n: rejected }) : ''));
  if (!additions.length) return;
  novel.settings.materials = [...materials(), ...additions];
  markDirty();
  renderMaterials();
  changed();
  onAdded?.(additions.map(m => ({ kind: 'material', id: m.id })));
}

function remove(item) {
  confirmModal(t('common.delete'), t('grid.delete', { name: item.name }), () => {
    if (!novel || !materials().includes(item)) return;
    novel.settings.materials = materials().filter(m => m.id !== item.id);
    markDirty();
    renderMaterials();
    changed();
  });
}

export function renderMaterials() {
  const size = usedBytes(materials());
  const label = $('#materialBudget');
  const used = size > 0 && size < MIB / 10 ? '<' + fmtNumber(0.1) : fmtNumber(Math.ceil(size * 10 / MIB) / 10);
  label.textContent = t('grid.budget', { used, total: MATERIAL_LIMIT / MIB, size: FILE_LIMIT / MIB });
  label.classList.toggle('over-budget', size > MATERIAL_LIMIT);
  if (size > MATERIAL_LIMIT) label.append(' ' + t('grid.legacy'));
  const list = $('#materialList');
  list.replaceChildren();
  for (const m of materials()) {
    const row = element('div', null, 'material-row');
    const button = element('button', null, 'material-open');
    button.title = m.name;
    const glyph = { md: 'file-text', image: 'photo', pdf: 'file-down' }[m.type];
    button.append(icon(glyph), element('span', m.name));
    const spec = { kind: 'material', id: m.id };
    button.onmousedown = e => drag(e, spec);
    button.onclick = () => select(spec);
    const del = element('button', null, 'icon-btn material-remove');
    del.title = t('common.delete');
    del.setAttribute('aria-label', del.title + ' ' + m.name);
    del.append(icon('trash-2'));
    del.onclick = () => remove(m);
    row.append(button, del);
    list.append(row);
  }
}

export function renderMaterial(item, host) {
  if (item.type === 'image') {
    const img = document.createElement('img');
    img.src = item.data;
    img.alt = item.name;
    img.className = 'material-photo';
    img.onclick = () => img.classList.toggle('original-size');
    host.append(img);
  } else if (item.type === 'md') {
    const body = element('article', null, 'reading-text');
    mountScene(body, mdToHtml(item.data));
    host.append(body);
  } else {
    try {
      const bytes = Uint8Array.from(atob(item.data.split(',')[1]), c => c.charCodeAt(0));
      return previewPdf(new File([bytes], item.name, { type: 'application/pdf' }), host);
    } catch (error) {
      console.warn('Material PDF', error);
      host.textContent = t('desk.pdfError');
    }
  }
}

export function showMaterials(show) {
  document.body.classList.toggle('materials-open', show);
  $('#materialsSection').hidden = !show;
  $('#navMaterials').setAttribute('aria-pressed', String(show));
  if (show) {
    manuscript();
    $('#leftPanel').classList.remove('collapsed');
    renderMaterials();
  }
}

let afterImport;
export function pickMaterials(onAdded = null) {
  afterImport = onAdded;
  $('#materialFiles').click();
}

export function initMaterials(onSelect, onChange, onDrag) {
  select = onSelect;
  changed = onChange;
  drag = onDrag;
  $('#navMaterials').onclick = () => showMaterials($('#materialsSection').hidden || !$('#leftPanel').offsetWidth);
  $('#corkBack').addEventListener('click', () => showMaterials(false));
  const input = $('#materialFiles');
  $('#materialAdd').onclick = $('#materialDrop').onclick = () => pickMaterials();
  input.oncancel = () => { afterImport = null; };
  document.addEventListener('bookchange', () => { afterImport = null; });
  input.onchange = () => {
    const files = Array.from(input.files);
    input.value = '';
    add(files, afterImport);
    afterImport = null;
  };
  const section = $('#materialsSection');
  for (const key of ['dragover', 'drop']) section.addEventListener(key, e => {
    e.preventDefault();
    e.stopPropagation();
    if (key === 'drop') add([...e.dataTransfer.files]);
  });
}
