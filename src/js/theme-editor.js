import { action, bookDialog, element } from './book-dialog.js';
import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { copyPair, tokens, tones, validName, weakPair, contrast, hex } from './lib/theme-file.js';

const labels = {
  bg: 'theme.page', text: 'theme.text', accent: 'theme.accent', ink: 'theme.ink',
  panel: 'theme.panel', dim: 'theme.dim', chrome: 'theme.chrome', line: 'theme.line',
  card: 'theme.card', field: 'theme.field'
};
const modes = { dark: 'studio.dark', light: 'studio.light' };

// Preview only interface elements. Never load a manuscript or put draft colours on the app root.
function preview() {
  const box = element('div', null, 'theme-preview');
  box.setAttribute('aria-hidden', 'true');
  const top = element('div');
  top.replaceChildren(icon('feather'));
  top.append(element('b', 'NovelCraft'), element('span', t('studio.commands')), element('strong', t('ui.topbar.compile')));
  const side = element('div');
  side.append(element('small', t('studio.manuscript')), element('b', t('studio.chapter')), element('span', t('studio.scene')));
  const page = element('div');
  page.append(element('small', t('studio.chapter')), element('b', t('studio.scene')));
  for (const width of [96, 83, 91, 56]) {
    const line = element('i');
    line.style.width = width + '%';
    page.append(line);
  }
  box.append(top, side, page);
  return box;
}

export function editTheme(source, { initialName, editing, exists, commit, remove }) {
  if (document.querySelector('dialog[open]')) return;
  const { body, footer, close } = bookDialog('themeBuilder', t(editing ? 'theme.edit' : 'theme.create'));
  const pair = copyPair(source);
  let mode = document.documentElement.dataset.mode;
  const tools = element('div', null, 'theme-tools');
  const name = element('input', null, 'control');
  name.id = 'themeName';
  name.setAttribute('aria-label', t('theme.name'));
  name.placeholder = t('theme.name');
  name.maxLength = 40;
  name.value = initialName;
  tools.append(name);
  const tabs = {};
  for (const tone of tones) {
    const button = action('theme-' + tone, modes[tone], () => { mode = tone; paint(); });
    tabs[tone] = button;
    tools.append(button);
  }
  const sample = preview();
  const colors = element('div', null, 'theme-colors');
  const info = element('div', null, 'theme-feedback');
  info.setAttribute('role', 'status');
  const inputs = new Map();
  const save = action('themeSave', 'theme.apply', () => {
    if (!save.disabled) persist(commit(name.value.trim(), pair));
  }, 'primary');
  function persist(ok) {
    if (ok) close();
    else info.textContent = t('theme.storage');
  }
  function paint() {
    for (const tone of tones) tabs[tone].setAttribute('aria-pressed', mode === tone);
    for (const [key, { swatch, code }] of inputs) {
      swatch.value = code.value = pair[mode][key];
      code.removeAttribute('aria-invalid');
    }
    update();
  }
  function update() {
    const palette = pair[mode];
    for (const key of tokens) sample.style.setProperty('--' + key, palette[key]);
    const invalid = [...inputs.values()].some(({ code }) => !hex.test(code.value));
    const problem = tones.find(tone => weakPair(pair[tone]));
    const title = name.value.trim();
    let error = '';
    if (invalid) error = t('theme.invalidColor');
    else if (problem) {
      const [a, b] = weakPair(pair[problem]);
      error = t('theme.low', { mode: t(modes[problem]), a: t(labels[a]), b: t(labels[b]) });
    } else if (!validName(name.value)) error = t('theme.name');
    else if (exists(title)) error = t('theme.duplicate');
    save.disabled = !!error;
    info.classList.toggle('error', !!error);
    info.textContent = error || t('theme.ratio', {
      text: contrast(palette.text, palette.bg).toFixed(1), button: contrast(palette.ink, palette.accent).toFixed(1)
    });
  }
  for (const [key, label] of Object.entries(labels)) {
    const row = element('div');
    const swatch = element('input');
    swatch.type = 'color';
    swatch.id = 'swatch-' + key;
    const caption = element('label', t(label));
    caption.htmlFor = swatch.id;
    const code = element('input', null, 'control');
    code.setAttribute('aria-label', t(label) + ' HEX');
    code.id = 'hex-' + key;
    code.maxLength = 7;
    code.spellcheck = false;
    const change = value => {
      const palette = pair[mode];
      palette[key] = value.toLowerCase();
      // Preserve the chosen button text unless the new accent makes it unreadable.
      if (key === 'accent' && contrast(value, palette.ink) < 4.5) {
        const ink = inputs.get('ink');
        palette.ink = contrast(value, '#ffffff') >= 4.5 ? '#ffffff' : '#000000';
        ink.swatch.value = ink.code.value = palette.ink;
        ink.code.removeAttribute('aria-invalid');
      }
      code.removeAttribute('aria-invalid');
      update();
    };
    swatch.oninput = () => change(code.value = swatch.value);
    code.oninput = () => {
      if (hex.test(code.value)) change(swatch.value = code.value);
      else { code.setAttribute('aria-invalid', 'true'); update(); }
    };
    row.append(swatch, caption, code);
    inputs.set(key, { swatch, code });
    colors.append(row);
  }
  name.oninput = update;
  const reset = action('themeReset', 'theme.reset', () => {
    pair[mode] = { ...source[mode] };
    paint();
  }, 'tbtn subtle');
  const summary = element('div', null, 'theme-summary');
  summary.append(info, reset);
  body.append(tools, sample, colors, summary);
  if (editing) {
    const del = action('themeDelete', 'common.delete', () => {
      const prompt = element('div', t('theme.confirm', { name: initialName }), 'theme-confirm');
      const cancel = action('themeKeep', 'common.cancel', () => {
        prompt.remove();
        body.hidden = footer.hidden = false;
        del.focus();
      });
      const confirm = action('themeRemove', 'common.delete', () => {
        if (remove()) close();
        else { cancel.click(); info.textContent = t('theme.storage'); }
      }, 'tbtn nc-danger');
      prompt.append(cancel, confirm);
      body.hidden = footer.hidden = true;
      footer.after(prompt);
      cancel.focus();
    }, 'tbtn subtle');
    footer.prepend(del);
  }
  footer.append(save);
  paint();
  name.select();
}
