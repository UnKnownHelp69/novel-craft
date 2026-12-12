/* One searchable menu for both the scene header and the inspector. Only
   choosing a value changes the novel. Navigation and filtering are local. */
import { $ } from './dom.js';
import { icon } from './icons.js';

const menu = $('#scenePicker');
const input = $('#pickerSearch');
const list = $('#sceneChoices');
let anchor = null;
let active = null;

function label(element, [, name, glyph, color]) {
  element.innerHTML = glyph ? icon(glyph) : '<i class="status-dot"></i>';
  if (color) element.style.setProperty('--sc', color);
  const text = document.createElement('span');
  text.textContent = name;
  element.append(text);
}

export function setPicker(button, choices, value) {
  const selected = choices.find(([id]) => id === value) || choices[0];
  button.value = selected[0];
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', false);
  button.setAttribute('aria-controls', menu.id);
  button.setAttribute('aria-label', button.title + ' · ' + selected[1]);
  label(button, selected);
  if (button.classList.contains('pick')) button.insertAdjacentHTML('beforeend', icon('chevron-down'));
  button.onclick = () => anchor === button ? closePicker(true) : open(button, choices);
  button.onkeydown = e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    open(button, choices);
  };
}

export function closePicker(restoreFocus = false) {
  if (!anchor) return;
  const previous = anchor;
  anchor = active = null;
  previous.setAttribute('aria-expanded', false);
  menu.hidden = true;
  list.replaceChildren();
  input.removeAttribute('aria-activedescendant');
  if (restoreFocus) previous.focus({ preventScroll: true });
}

function highlight(option) {
  active?.classList.remove('active');
  active = option;
  if (!option) { input.removeAttribute('aria-activedescendant'); return; }
  option.classList.add('active');
  input.setAttribute('aria-activedescendant', option.id);
  option.scrollIntoView({ block: 'nearest' });
}

function position() {
  const rect = anchor.getBoundingClientRect();
  const below = innerHeight - rect.bottom - 14;
  const above = rect.top - 14;
  const up = below < 270 && above > below;
  menu.style.maxHeight = Math.min(380, up ? above : below) + 'px';
  menu.style.left = Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = up ? 'auto' : rect.bottom + 6 + 'px';
  menu.style.bottom = up ? innerHeight - rect.top + 6 + 'px' : 'auto';
}

function open(button, choices) {
  closePicker();
  anchor = button;
  button.setAttribute('aria-expanded', true);
  $('#pickerHeading').textContent = button.title;
  input.value = '';
  const populate = () => {
    const term = input.value.toLocaleLowerCase().trim();
    list.replaceChildren();
    choices.forEach((choice, index) => {
      const [id, name] = choice;
      if (!name.toLocaleLowerCase().includes(term)) return;
      const option = document.createElement('div');
      option.id = 'sceneChoice-' + index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', id === button.value);
      label(option, choice);
      if (id === button.value) option.insertAdjacentHTML('beforeend', icon('check'));
      option.onclick = () => {
        closePicker(true);
        if (button.value === id) return;
        button.value = id;
        button.dispatchEvent(new Event('change'));
      };
      list.append(option);
    });
    $('#pickerEmpty').hidden = !!list.childElementCount;
    position();
    highlight((!term && $('[aria-selected="true"]', list)) || list.firstElementChild);
  };
  menu.hidden = false;
  input.oninput = populate;
  populate();
  input.focus({ preventScroll: true });
}

export function init() {
  $('#pickerClose').onclick = () => closePicker(true);
  input.onkeydown = e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Tab') { closePicker(true); return; }
    if (e.key === 'Escape') closePicker(true);
    else if (e.key === 'Enter') active?.click();
    else if (e.key === 'ArrowDown') highlight(active?.nextElementSibling || list.firstElementChild);
    else if (e.key === 'ArrowUp') highlight(active?.previousElementSibling || list.lastElementChild);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const event of ['pointerdown', 'focusin']) document.addEventListener(event, e => {
    if (anchor && !anchor.contains(e.target) && !menu.contains(e.target)) closePicker();
  }, true);
  document.addEventListener('scroll', e => {
    if (anchor && !menu.contains(e.target)) closePicker();
  }, true);
  window.addEventListener('resize', () => closePicker());
  window.addEventListener('blur', () => closePicker());
}
