import { $, $$ } from './dom.js';
import { themes } from './lib/themes.js';
import { loadPrefs, savePrefs } from './settings.js';
import { scheduleNotesRender } from './notes.js';
import { scheduleTypewriter } from './editor.js';
import { t } from './i18n/index.js';
import { uuid } from './lib/text.js';
import { decodeTheme, encodeTheme, maxThemeBytes, savedThemes } from './lib/theme-file.js';
import { editTheme } from './theme-editor.js';
import { downloadFile } from './export.js';
import { hasTauri, pickPath, invoke } from './bridge.js';

const fonts = { inter: 'Inter, system-ui, sans-serif', roboto: 'Roboto, system-ui, sans-serif', system: 'system-ui, sans-serif' };
const defaults = { theme: 'graphite', mode: 'dark', density: 'standard', uiFont: 'inter',
  columnWidth: 720, lineHeight: 1.7, paragraphGap: 1.05, bookStyle: false };
let custom;
function family(id) { return custom.get(id) || themes[id]; }
function title(entry) { return entry.name || t(entry.label); }
function current() { return family(document.documentElement.dataset.theme); }
function message(text) {
  $('#themeMessage').textContent = text;
  $('#themeMessage').hidden = !text;
}

const systemLight = matchMedia('(prefers-color-scheme: light)');
export let palette;

function apply(changes = {}) {
  const p = { ...loadPrefs(), ...changes };
  const id = custom.has(p.theme) || Object.hasOwn(themes, p.theme) ? p.theme : 'graphite';
  const mode = ['light', 'dark', 'auto'].includes(p.mode) ? p.mode : 'dark';
  const tone = mode === 'auto' ? (systemLight.matches ? 'light' : 'dark') : mode;
  palette = family(id)[tone];
  const root = document.documentElement;
  root.dataset.theme = id;
  root.dataset.mode = tone;
  root.style.colorScheme = tone;
  for (const [key, value] of Object.entries(palette)) root.style.setProperty('--' + key, value);
  $('#themeMode').value = mode;
  $('#themeEdit').hidden = !custom.has(id);
  const density = ['compact', 'roomy'].includes(p.density) ? p.density : defaults.density;
  root.dataset.density = $('#density').value = density;
  const font = Object.hasOwn(fonts, p.uiFont) ? p.uiFont : defaults.uiFont;
  $('#uiFont').value = font;
  root.style.setProperty('--uiFont', fonts[font]);
  for (const b of $$('#themeChoices button')) b.setAttribute('aria-pressed', b.dataset.id === id);
  for (const [name, unit, value] of [['columnWidth', 'px', 720], ['lineHeight', '', 1.7], ['paragraphGap', 'em', 1.05]]) {
    const input = $('#' + name);
    input.value = p[name] ?? value;
    root.style.setProperty('--' + name, input.value + unit);
  }
  $('#showGoal').checked = p.showGoal !== false;
  $('#goalsButton').hidden = p.showGoal === false;
  $('#bookStyle').checked = !!p.bookStyle;
  $('#paragraphGap').disabled = !!p.bookStyle;
  $('#gapValue').textContent = (p.bookStyle ? '0' : $('#paragraphGap').value) + ' em';
  document.body.classList.toggle('book-style', !!p.bookStyle);
  if (Object.keys(changes).length) savePrefs(p);
  scheduleNotesRender();
  scheduleTypewriter();
}

function renderChoices() {
  $('#themeChoices').replaceChildren();
  for (const [id, family] of [...Object.entries(themes), ...custom]) {
    const b = document.createElement('button');
    b.dataset.id = id;
    if (family.label) b.dataset.i18n = family.label;
    b.textContent = title(family);
    if (family.name) b.title = family.name;
    b.style.setProperty('--swatch', family.dark.accent);
    b.style.setProperty('--pair', family.light.accent);
    b.onclick = () => apply({ theme: id });
    $('#themeChoices').append(b);
  }
}

function storeThemes(next, theme) {
  if (!savePrefs({ ...loadPrefs(), customThemes: [...next.values()], theme })) return false;
  custom = next;
  renderChoices();
  apply();
  return true;
}

function launch(source, editing = false, imported = false) {
  message('');
  const id = editing ? source.id : 'custom-' + uuid();
  const exists = value => [...custom.values(), ...Object.values(themes)].some(entry =>
    entry.id !== id && title(entry).toLowerCase() === value.toLowerCase());
  let initialName = source.name || title(source);
  if (!editing && (!imported || exists(initialName))) {
    const base = initialName.slice(0, 34).trim();
    let index = 2;
    do { initialName = base + ' ' + index++; } while (exists(initialName));
  }
  editTheme(source, {
    editing, initialName, exists,
    commit(name, pair) {
      const next = new Map(custom);
      next.set(id, { id, name, ...pair });
      return storeThemes(next, id);
    },
    remove() {
      const next = new Map(custom);
      next.delete(id);
      return storeThemes(next, defaults.theme);
    }
  });
}

async function exportTheme() {
  message('');
  const entry = current();
  const name = title(entry);
  const filename = 'NovelCraft-' + name.replace(/[^\p{L}\p{N} _-]/gu, '_') + '.json';
  try {
    const content = encodeTheme(name, entry);
    if (hasTauri) {
      const path = await pickPath('pick_save', { defaultName: filename });
      if (!path) return;
      if (!/\.json$/i.test(path)) throw new TypeError();
      await invoke('write_text', { path, content });
    } else downloadFile(filename, content);
    message(t('theme.exported'));
  } catch { message(t('theme.exportError')); }
}

export function init() {
  custom = savedThemes(loadPrefs().customThemes);
  renderChoices();
  $('#themeCreate').onclick = () => launch(current());
  $('#themeEdit').onclick = () => { if (current().id) launch(current(), true); };
  $('#themeImport').onclick = async () => {
    message('');
    if (!hasTauri) return $('#themeFile').click();
    try {
      const path = await pickPath('pick_open', { theme: true });
      if (path) launch(decodeTheme(await invoke('read_theme', { path })), false, true);
    } catch { message(t('theme.invalidFile')); }
  };
  $('#themeFile').onchange = async e => {
    const [file] = e.target.files;
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > maxThemeBytes) throw new RangeError();
      launch(decodeTheme(await file.text()), false, true);
    } catch { message(t('theme.invalidFile')); }
  };
  $('#themeExport').onclick = exportTheme;
  $('#resetLook').onclick = () => apply(defaults);
  for (const key of ['density', 'uiFont']) $('#' + key).onchange = e => apply({ [key]: e.target.value });
  $('#themeSwitch').onclick = () => apply({ mode: document.documentElement.dataset.mode === 'dark' ? 'light' : 'dark' });
  $('#themeMode').onchange = e => apply({ mode: e.target.value });
  for (const name of ['columnWidth', 'lineHeight', 'paragraphGap']) {
    $('#' + name).oninput = e => apply({ [name]: +e.target.value });
  }
  $('#showGoal').onchange = e => apply({ showGoal: e.target.checked });
  $('#bookStyle').onchange = e => apply({ bookStyle: e.target.checked });
  systemLight.addEventListener('change', () => apply());
  apply();
}
