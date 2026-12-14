import { $, $$ } from './dom.js';
import { themes } from './lib/themes.js';
import { loadPrefs, savePrefs } from './settings.js';
import { scheduleNotesRender } from './notes.js';
import { scheduleTypewriter } from './editor.js';
import { t } from './i18n/index.js';

const systemLight = matchMedia('(prefers-color-scheme: light)');
export let palette;

function apply(changes = {}) {
  const p = { ...loadPrefs(), ...changes };
  const id = Object.hasOwn(themes, p.theme) ? p.theme : 'graphite';
  const mode = ['light', 'dark', 'auto'].includes(p.mode) ? p.mode : 'dark';
  const tone = mode === 'auto' ? (systemLight.matches ? 'light' : 'dark') : mode;
  palette = themes[id][tone];
  const root = document.documentElement;
  root.dataset.theme = id;
  root.dataset.mode = tone;
  root.style.colorScheme = tone;
  for (const [key, value] of Object.entries(palette)) root.style.setProperty('--' + key, value);
  $('#themeMode').value = mode;
  for (const b of $$('#themeChoices button')) b.setAttribute('aria-pressed', b.dataset.id === id);
  for (const [name, unit, value] of [['columnWidth', 'px', 720], ['lineHeight', '', 1.7]]) {
    const input = $('#' + name);
    input.value = p[name] ?? value;
    root.style.setProperty('--' + name, input.value + unit);
  }
  $('#showGoal').checked = p.showGoal !== false;
  $('#goalsButton').hidden = p.showGoal === false;
  $('#bookStyle').checked = !!p.bookStyle;
  document.body.classList.toggle('book-style', !!p.bookStyle);
  if (Object.keys(changes).length) savePrefs(p);
  scheduleNotesRender();
  scheduleTypewriter();
}

export function init() {
  for (const [id, family] of Object.entries(themes)) {
    const b = document.createElement('button');
    b.dataset.id = id;
    b.dataset.i18n = family.label;
    b.textContent = t(family.label);
    b.style.setProperty('--swatch', family.dark.accent);
    b.style.setProperty('--pair', family.light.accent);
    b.onclick = () => apply({ theme: id });
    $('#themeChoices').append(b);
  }
  $('#themeSwitch').onclick = () => apply({ mode: document.documentElement.dataset.mode === 'dark' ? 'light' : 'dark' });
  $('#themeMode').onchange = e => apply({ mode: e.target.value });
  for (const name of ['columnWidth', 'lineHeight']) {
    $('#' + name).oninput = e => apply({ [name]: +e.target.value });
  }
  $('#showGoal').onchange = e => apply({ showGoal: e.target.checked });
  $('#bookStyle').onchange = e => apply({ bookStyle: e.target.checked });
  systemLight.addEventListener('change', () => apply());
  apply();
}
