import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { updateHighlights } from './notes.js';

export function element(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
export function action(id, key, handler, cls = 'tbtn') {
  const button = element('button', t(key), cls);
  button.id = id;
  button.onclick = handler;
  return button;
}
export function bookDialog(id, title) {
  const dialog = element('dialog', null, 'studio-dialog book-dialog');
  dialog.id = id;
  const header = element('header'), body = element('section'), footer = element('footer');
  const h = element('h2', title);
  h.id = id + 'Title';
  dialog.setAttribute('aria-labelledby', h.id);
  const close = () => dialog.close();
  const x = action(id + 'Close', 'common.close', close, 'icon-btn');
  x.setAttribute('aria-label', x.textContent);
  x.replaceChildren(icon('x'));
  header.append(h, x);
  footer.append(action(id + 'Cancel', 'common.cancel', close));
  dialog.append(header, body, footer);
  document.body.append(dialog);
  dialog.addEventListener('close', () => {
    dialog.remove();
    updateHighlights();
  }, { once: true });
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.showModal();
  updateHighlights();
  return { dialog, body, footer, close };
}
