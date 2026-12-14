// The editor remains the only source of editable HTML. Scene dividers and
// neighbouring prose are siblings, so neither deletion nor paste can put a
// divider into a scene or merge histories, annotations and word counts.
import { $, $$, editor, chapterList } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { selectScene } from './tree.js';
import { mdMode, toggleMarkdownMode } from './editor.js';
import { action, bookDialog, element } from './book-dialog.js';
import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { manuscript } from './studio.js';
import { mountScene } from './lib/html.js';

let selection = new Set();

function choose() {
  if (!novel) return;
  const { body, close, footer } = bookDialog('sequencePicker', t('desk.sequence'));
  const picked = new Set(selection);
  const apply = action('sequenceOpen', 'desk.open', () => {
    close();
    manuscript();
    if (mdMode) toggleMarkdownMode();
    selection = picked;
    const first = scenes()[0];
    if (first) selectScene(first.id);
  }, 'primary');
  const count = element('span');
  const groups = [];
  function refresh() {
    for (const { all, rows } of groups) {
      for (const [id, input] of rows) input.checked = picked.has(id);
      const n = rows.filter(([, input]) => input.checked).length;
      all.indeterminate = n > 0 && n < rows.length;
      all.checked = n === rows.length;
    }
    count.textContent = t('desk.selected', { n: picked.size });
    apply.disabled = picked.size < 2;
  }
  function checkbox(title, ids, cls) {
    const row = element('label', null, cls);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.onchange = () => {
      for (const id of ids) {
        if (input.checked) picked.add(id);
        else picked.delete(id);
      }
      refresh();
    };
    row.append(input, element('span', title));
    body.append(row);
    return input;
  }
  body.append(element('p', t('desk.choose')));
  for (const chapter of novel.chapters) {
    const all = checkbox(chapter.title, chapter.scenes.map(s => s.id), 'sequence-chapter');
    const rows = chapter.scenes.map(s => [s.id, checkbox(s.title, [s.id], 'sequence-item')]);
    groups.push({ all, rows });
  }
  footer.prepend(count, action('sequenceClear', 'desk.clear', () => { picked.clear(); refresh(); }));
  footer.append(apply);
  refresh();
}

export function selectedScenes() { return [...selection]; }
export function selectGroup(ids) { selection = new Set(ids); }

function scenes() {
  return novel.chapters.flatMap(c => c.scenes.filter(s => selection.has(s.id)));
}

function single() {
  selection.clear();
  syncSequence();
}

function caretAt(point) {
  const { clientX: x, clientY: y } = point;
  const position = document.caretPositionFromPoint?.(x, y);
  const hit = position ? null : document.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode ?? hit?.startContainer;
  if (node && editor.contains(node)) return { node, offset: position?.offset ?? hit.startOffset };
}

export function activate(id, point = null, end = false, savedY = null) {
  const scroll = $('.editor-scroll');
  const y = savedY ?? scroll.scrollTop;
  selectScene(id);
  scroll.scrollTop = y;
  editor.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(!end);
  if (point) {
    const hit = caretAt(point);
    if (hit) {
      range.setStart(hit.node, hit.offset);
      range.collapse(true);
    }
    // The pointer started on the neighbouring scene that was just replaced.
    // Forward its drag to the active editor for a one-gesture selection.
    if (point.pointerType === 'mouse') {
      const drag = e => {
        if (e.pointerId !== point.pointerId) return;
        const end = caretAt(e);
        if (end) getSelection().extend(end.node, end.offset);
      };
      const stop = () => {
        document.removeEventListener('pointermove', drag);
        document.removeEventListener('pointerup', stop);
        document.removeEventListener('pointercancel', stop);
        window.removeEventListener('blur', stop);
      };
      document.addEventListener('pointermove', drag);
      document.addEventListener('pointerup', stop);
      document.addEventListener('pointercancel', stop);
      window.addEventListener('blur', stop);
    }
  } else {
    editor.scrollIntoView({ block: end ? 'end' : 'start' });
  }
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

export function syncSequence() {
  const wrap = $('#editorWrap');
  if (!selection.size && !wrap.classList.contains('sequence')) return;
  for (const item of $$('.sequence-part', wrap)) item.remove();
  const ordered = novel && !mdMode && selection.has(currentSceneId) ? scenes() : [];
  const active = ordered.length > 1;
  $('#sequenceBar').hidden = !active;
  wrap.classList.toggle('sequence', active);
  if (!active) { selection.clear(); return; }
  selection = new Set(ordered.map(s => s.id));
  const title = t('desk.selected', { n: ordered.length });
  $('#sequenceEdit').replaceChildren(icon('layers'), title);
  const before = document.createDocumentFragment(), after = document.createDocumentFragment();
  let side = before;
  for (const scene of ordered) {
    const heading = element('div', scene.title, 'sequence-part sequence-title');
    side.append(heading);
    if (scene.id === currentSceneId) {
      heading.classList.add('current');
      side = after;
      continue;
    }
    const prose = element('div', null, 'sequence-part sequence-text editor');
    prose.dataset.scene = scene.id;
    prose.tabIndex = 0;
    prose.setAttribute('aria-label', scene.title);
    mountScene(prose, scene.content);
    prose.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      activate(scene.id, event);
    };
    prose.onfocus = () => activate(scene.id);
    side.append(prose);
  }
  editor.before(before);
  editor.after(after);
}

export function init() {
  $('#sequenceButton').onclick = choose;
  $('#sequenceEdit').onclick = choose;
  $('#sequenceClose').onclick = () => { single(); editor.focus(); };
  document.addEventListener('bookchange', single);
  document.addEventListener('singleeditor', single);
  // A modified click selects whole chapters or extends the open selection.
  chapterList.addEventListener('mousedown', e => {
    if (!novel || e.button !== 0 || !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    if (e.target.closest('button')) return;
    const row = e.target.closest('.tree-scene,.tc-row');
    if (!row) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const id = row.dataset.sceneId;
    const chapter = novel.chapters.find(c => c.id === row.dataset.chapterId);
    if (!chapter) return;
    manuscript();
    if (mdMode) toggleMarkdownMode();
    if (!id) {
      selection = new Set(chapter.scenes.map(s => s.id));
      if (chapter.scenes.length) selectScene(chapter.scenes[0].id);
      return;
    }
    if (e.shiftKey) {
      const ids = novel.chapters.flatMap(c => c.scenes.map(s => s.id));
      const a = ids.indexOf(currentSceneId), b = ids.indexOf(id);
      selection = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else {
      selection.add(currentSceneId);
      if (selection.has(id) && id !== currentSceneId) selection.delete(id);
      else selection.add(id);
    }
    syncSequence();
    editor.scrollIntoView({ block: 'nearest' });
  }, true);
  editor.addEventListener('keydown', e => {
    if (!selection.size || e.isComposing || e.keyCode === 229 || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const sel = getSelection();
    if (!sel.isCollapsed || !editor.contains(sel.focusNode)) return;
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const range = document.createRange();
    range.selectNodeContents(editor);
    if (back) range.setEnd(sel.focusNode, sel.focusOffset);
    else range.setStart(sel.focusNode, sel.focusOffset);
    if (range.toString() || range.cloneContents().querySelector('img')) return;
    const ids = [...selection];
    const next = ids[ids.indexOf(currentSceneId) + (back ? -1 : 1)];
    if (next) { e.preventDefault(); activate(next, null, back); }
  });
}
