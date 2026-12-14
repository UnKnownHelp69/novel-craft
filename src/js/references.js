import { $, editor } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { element } from './book-dialog.js';
import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { ENTITY_DEFS } from './entities.js';
import { toast } from './dialogs.js';
import { manuscript } from './studio.js';
import { mountScene } from './lib/html.js';
import { previewPdf } from './reference-pdf.js';

const windows = new Set();

function control(key, text, run) {
  const button = element('button', null, 'icon-btn');
  if (text === 'PDF') button.textContent = text;
  else if (text) button.append(icon(text));
  button.title = t(key);
  button.setAttribute('aria-label', button.title);
  button.onclick = run;
  return button;
}

function openReference(initialSpec = null) {
  if (!novel) return;
  manuscript();
  const panel = element('aside', null, 'reference');
  panel.setAttribute('aria-label', t('desk.material'));
  const header = element('header'), toolbar = element('div', null, 'ref-tools');
  const content = element('section', null, 'ref-content');
  const kind = document.createElement('select'), item = document.createElement('select');
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.pdf,application/pdf';
  file.hidden = true;
  let disposePdf = null, pdfFile = null;
  const previous = novel.chapters.flatMap(c => c.scenes);
  const initial = Math.max(0, previous.findIndex(s => s.id === currentSceneId) - 1);
  let selected = initialSpec?.id || previous[initial]?.id;
  const view = { panel, float, close, refresh, reposition };
  windows.add(view);

  function close() {
    disposePdf?.();
    windows.delete(view);
    panel.remove();
  }
  function bringForward() {
    for (const other of windows) other.panel.classList.toggle('front', other === view);
  }
  function position(x, y) {
    panel.style.left = Math.max(0, Math.min(x, innerWidth - panel.offsetWidth)) + 'px';
    panel.style.top = Math.max(0, Math.min(y, innerHeight - panel.offsetHeight)) + 'px';
  }
  function reposition() {
    position(panel.offsetLeft, panel.offsetTop);
  }
  function float() {
    move.title = t('desk.dock');
    move.setAttribute('aria-label', move.title);
    move.replaceChildren(icon('panel-right'));
    panel.classList.add('floating');
    document.body.append(panel);
    const offset = (windows.size - 1) % 6 * 24;
    position(innerWidth - panel.offsetWidth - 48 - offset, 74 + offset);
    bringForward();
  }
  function dock() {
    const event = new CustomEvent('dockreference', {
      cancelable: true, detail: { kind: kind.value, id: selected, file: pdfFile }
    });
    if (!document.dispatchEvent(event)) close();
    else toast(t('grid.limit'));
  }
  function display() {
    disposePdf?.();
    disposePdf = null;
    content.replaceChildren();
    content.scrollTop = 0;
    selected = item.value;
    if (kind.value === 'character') {
      const person = novel.characters.find(c => c.id === selected);
      if (!person) { content.textContent = t('desk.empty'); return; }
      content.append(element('h2', person.name));
      const def = ENTITY_DEFS.characters;
      for (const field of def.fields) {
        const value = field.key === 'role' ? def.subtitle(person) : person[field.key];
        if (field.key === 'name' || !value) continue;
        content.append(element('h4', t(field.label), 'eyebrow'), element('p', value, 'ref-detail'));
      }
      return;
    }
    for (const chapter of novel.chapters) {
      for (const scene of chapter.scenes) {
        if ((kind.value === 'chapter' ? chapter.id : scene.id) !== selected) continue;
        const text = element('div', null, 'reading-text');
        mountScene(text, scene.content);
        content.append(element('h2', scene.title), text);
      }
    }
  }
  function refresh() {
    if (disposePdf) return;
    const y = content.scrollTop;
    item.replaceChildren();
    if (kind.value === 'character') {
      for (const person of novel.characters) item.add(new Option(person.name, person.id));
    } else for (const chapter of novel.chapters) {
      if (kind.value === 'chapter') item.add(new Option(chapter.title, chapter.id));
      else {
        const group = document.createElement('optgroup');
        group.label = chapter.title;
        for (const scene of chapter.scenes) group.append(new Option(scene.title, scene.id));
        item.append(group);
      }
    }
    item.value = selected;
    if (item.selectedIndex < 0) item.selectedIndex = 0;
    item.disabled = !item.length;
    display();
    content.scrollTop = y;
  }
  const labels = { scene: 'desk.scene', chapter: 'desk.chapter', character: 'desk.character' };
  for (const [key, label] of Object.entries(labels)) kind.add(new Option(t(label), key));
  kind.setAttribute('aria-label', t('desk.material'));
  item.setAttribute('aria-label', t('desk.scene'));
  kind.className = item.className = 'control';
  kind.onchange = () => {
    disposePdf?.();
    disposePdf = null;
    [...kind.options].find(o => o.value === 'pdf')?.remove();
    item.hidden = false;
    item.setAttribute('aria-label', t(labels[kind.value]));
    selected = '';
    refresh();
    content.scrollTop = 0;
  };
  item.onchange = display;
  file.onchange = () => {
    const source = file.files?.[0];
    if (!source || !windows.has(view)) return;
    file.value = '';
    disposePdf?.();
    if (kind.value !== 'pdf') kind.add(new Option('PDF', 'pdf'));
    kind.value = 'pdf';
    item.hidden = true;
    pdfFile = source;
    disposePdf = previewPdf(source, content);
  };
  const move = control('desk.dock', '', dock);
  move.classList.add('ref-move');
  const pdf = control('desk.pdf', 'PDF', () => file.click());
  pdf.className = 'tbtn ref-pdf';
  header.append(element('strong', t('desk.material')), control('desk.new', 'plus', () => openReference()),
    move, control('common.close', 'x', close));
  toolbar.append(kind, item, pdf, file);
  panel.append(header, toolbar, content);
  panel.onpointerdown = bringForward;
  header.onpointerdown = event => {
    if (event.button || event.target.closest('button')) return;
    const x = event.clientX - panel.offsetLeft, y = event.clientY - panel.offsetTop;
    header.setPointerCapture(event.pointerId);
    header.onpointermove = e => position(e.clientX - x, e.clientY - y);
    header.onlostpointercapture = () => { header.onpointermove = null; };
  };
  panel.onkeydown = e => {
    if (e.key === 'Escape' && !e.isComposing) {
      e.stopPropagation();
      close();
      editor.focus({ preventScroll: true });
    }
  };
  if (initialSpec) {
    kind.value = initialSpec.kind;
    item.setAttribute('aria-label', t(labels[kind.value]));
  }
  float();
  refresh();
  kind.focus();
}

export function init() {
  document.addEventListener('floatreference', e => { if (e instanceof CustomEvent) openReference(e.detail); });
  document.addEventListener('bookchange', () => {
    for (const view of windows) view.close();
  });
  // Refresh only while references are open. Never rebuild a long chapter on
  // each keypress or steal scroll from the reader while typing.
  let timer;
  function schedule() {
    if (!windows.size) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const view of windows) view.refresh();
    }, 350);
  }
  document.addEventListener('input', e => {
    if (e.target instanceof Element && !e.target.closest('.reference')) schedule();
  });
  const changes = new MutationObserver(schedule);
  for (const list of ['#chapterList', '#charList']) changes.observe($(list), { childList: true });
  window.addEventListener('resize', () => { for (const view of windows) view.reposition(); });
}
