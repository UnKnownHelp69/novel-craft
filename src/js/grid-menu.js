import { $, $$ } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { element } from './book-dialog.js';
import { manuscript } from './studio.js';
import { materials, showMaterials, pickMaterials } from './materials.js';
import { layouts, countPanes } from './lib/pane-layout.js';

const menu = $('#splitMenu'), button = $('#referenceButton');
function close(focus = false) {
  menu.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  if (focus) button.focus();
}
export function splitOptions(kind) {
  if (kind === 'chapter') return novel.chapters.map(c => ({ id: c.id, label: c.title }));
  if (kind === 'character') return novel.characters.map(c => ({ id: c.id, label: c.name }));
  if (kind === 'material') return materials().map(m => ({ id: m.id, label: m.name }));
  return novel.chapters.flatMap(c => c.scenes.map(s => ({ id: s.id, label: s.title, hint: c.title })));
}

function layoutButton(shape) {
  const b = element('button', null, 'layout-pick');
  b.dataset.shape = shape.join('-');
  const label = shape.length === 1 ? t('grid.columns', { n: shape[0] }) :
    t('grid.rows', { a: shape[0], b: shape[1] });
  b.setAttribute('aria-label', label);
  b.title = label;
  const frame = element('span', null, 'layout-picture');
  for (const n of shape) {
    const row = element('span');
    for (let j = 0; j < n; j++) row.append(element('i'));
    frame.append(row);
  }
  b.append(frame);
  return b;
}

export function initMenu(getShape, apply, openScenes) {
  function open(replace = false) {
    if (!novel) return;
    manuscript();
    const initial = getShape();
    const total = countPanes(initial);
    const targetCount = Math.min(6, total + 1);
    const choices = layouts.filter(s => countPanes(s) === targetCount);
    let shape = replace || total === 6 ? initial : choices.find(s =>
      initial.every((n, i) => s[i] >= n)) || choices[0];
    let kind = 'scene', value;
    const title = element('h3', t('desk.reference'));
    const layout = element('div', null, 'layout-options');
    const tabs = element('div', null, 'source-tabs');
    const list = element('div', null, 'source-list');
    const footer = element('div', null, 'grid-footer');
    const submit = element('button', null, 'primary');
    submit.id = 'splitApply';
    const float = element('button', t('desk.float'), 'tbtn');
    float.prepend(icon('maximize-2'));
    float.onclick = () => {
      close();
      document.dispatchEvent(new CustomEvent('floatreference', { detail: { kind, id: value } }));
    };
    function update() {
      const n = countPanes(shape);
      const rearrange = n < total || (n === total && shape.join() !== initial.join());
      submit.textContent = rearrange ? t('grid.arrange') :
        n === total ? t('grid.replace') : t('grid.split', { n });
      submit.disabled = !rearrange && !value;
      float.hidden = !value || kind === 'material' || rearrange;
      tabs.hidden = list.hidden = rearrange;
      for (const b of $$('.layout-pick', layout)) b.setAttribute('aria-pressed', String(b.dataset.shape === shape.join('-')));
      for (const b of $$('.source-option', list)) b.setAttribute('aria-pressed', String(b.dataset.value === value));
    }
    function sources() {
      list.replaceChildren();
      for (const b of $$('button', tabs)) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
      const options = splitOptions(kind);
      const current = options.findIndex(opt => opt.id === currentSceneId);
      const used = openScenes();
      const ordered = [...options.slice(current + 1), ...options.slice(0, current + 1)];
      value = (ordered.find(opt => kind !== 'scene' || !used.has(opt.id)) || ordered[0])?.id;
      for (const option of options) {
        const b = element('button', null, 'source-option');
        b.dataset.value = option.id;
        b.title = option.label;
        b.append(element('span', option.label));
        if ('hint' in option && option.hint) b.append(element('small', option.hint));
        b.append(icon('check'));
        b.onclick = () => { value = option.id; update(); };
        b.ondblclick = () => submit.click();
        list.append(b);
      }
      if (kind === 'material') {
        const add = element('button', t('grid.upload'), 'grid-upload');
        add.prepend(icon('plus'));
        add.onclick = () => {
          close();
          showMaterials(true);
          pickMaterials(([first, ...others]) => {
            if (getShape().join() === initial.join()) apply(shape, first, others);
          });
        };
        list.prepend(add);
      } else if (!options.length) list.append(element('p', t('desk.empty'), 'empty-msg'));
      update();
      $('.source-option[aria-pressed=true]', list)?.scrollIntoView({ block: 'nearest' });
    }
    for (const option of layouts) {
      const b = layoutButton(option);
      b.classList.toggle('current-layout', option.join() === initial.join());
      b.onclick = () => { shape = option; update(); };
      layout.append(b);
    }
    for (const key of ['scene', 'chapter', 'character', 'material']) {
      const b = element('button', t(`desk.${key}`));
      b.dataset.kind = key;
      b.onclick = () => { kind = key; sources(); };
      tabs.append(b);
    }
    submit.onclick = () => {
      close();
      apply(shape, { kind, id: value });
    };
    footer.append(float, submit);
    menu.replaceChildren(title, layout, tabs, list, footer);
    menu.hidden = false;
    menu.style.top = button.getBoundingClientRect().bottom + 7 + 'px';
    menu.style.right = Math.max(12, innerWidth - button.getBoundingClientRect().right - 42) + 'px';
    button.setAttribute('aria-expanded', 'true');
    sources();
    $('.layout-pick[aria-pressed=true]', menu)?.focus({ preventScroll: true });
  }
  button.onclick = () => menu.hidden ? open() : close();
  menu.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    if (e.key === 'Tab') {
      const enabled = $$('button:enabled', menu).filter(b => b.offsetWidth);
      if (document.activeElement === enabled.at(e.shiftKey ? 0 : -1)) {
        e.preventDefault();
        enabled.at(e.shiftKey ? -1 : 0).focus();
      }
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.contains(e.target) && !button.contains(e.target)) close();
  });
  document.addEventListener('bookchange', () => close());
  window.addEventListener('resize', () => close());
  return open;
}
