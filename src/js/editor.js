import { formatSelection, insertFragment } from './lib/selection.js';
import { exitQuote, removeSelectedQuotes } from './lib/quote.js';
import { fmtNumber } from './i18n/index.js';
/* The scene editor: input and paste handling, the formatting toolbar, markdown mode, and the
   document font and size. */
import { recordWords } from './lib/progress.js';
import { finishTyping, recordHistory, rememberCaret } from './history.js';
import { $, chapterList, editor, mdEditor } from './dom.js';
import { countWords, escAttr } from './lib/text.js';
import { mountScene, parseInert, sanitizeSceneHTML, stripHtml, textFromNode, TEXT_BLOCK_TAGS } from './lib/html.js';
import { nowISO } from './lib/model.js';
import { isLoadingContent, novel, setLoadingContent } from './state.js';
import { markDirty, normalizeHTML, savedContent, savedMd } from './dirty.js';
import { chapterWordCount, currentChapter, currentScene } from './tree.js';
import { htmlToMd, sceneSourceToHtml, sourceForScene } from './lib/markdown.js';
import { updateCounters } from './panels.js';
import { openAddNote, reconcileNotes, renderNotes, scheduleNotesRender } from './notes.js';
import { shortcutKey } from './lib/keys.js';

export let mdMode = false;
/* Pasted HTML goes through the same allowlist as file content (sanitizeSceneHTML): pastes
   from Word or the web otherwise bring their classes, styles, fonts and remote images into
   the scene. Shift-paste always inserts the plain-text clipboard flavour. The paste
   event itself does not say whether Shift was held, so the keydown just before it records
   that (shortcutKey(), so Ctrl+Shift+V also works on non-Latin layouts). */
let plainPasteRequested = false;
/* Patch the scene's and chapter's word counts in the tree in place: this runs on every
   keystroke, and re-rendering the tree would rebuild every row. */
function refreshSceneWordCount(s) {
  const el = chapterList.querySelector(`[data-scene-id="${CSS.escape(String(s.id))}"] .ts-words`);
  if (el) el.textContent = fmtNumber(s.wordCount || 0);
  const c = currentChapter();
  if (c) {
    c.wordCount = chapterWordCount(c);
    const cw = chapterList.querySelector(`.tree-chapter[data-chapter-id="${CSS.escape(String(c.id))}"] .tc-words`);
    if (cw) cw.textContent = fmtNumber(c.wordCount);
  }
}

function edit(change) {
  editor.focus();
  finishTyping();
  rememberCaret();
  if (!change()) return;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  finishTyping();
  updateToolbarState();
}

function pasteNodes(root) {
  const fragment = document.createDocumentFragment();
  while (root.firstChild) fragment.append(root.firstChild);
  edit(() => insertFragment(editor, fragment));
}

function pasteText(text) {
  const root = document.createDocumentFragment();
  text.split(/\r\n?|\n/).forEach((line, index) => {
    if (index) root.append(document.createElement('br'));
    root.append(line);
  });
  pasteNodes(root);
}

export function updateToolbarState() {
  if (mdMode) return;
  // paragraph style from current block
  const anchor = getSelection().anchorNode;
  const element = anchor instanceof Element ? anchor : anchor?.parentElement;
  $('#fmtBold').classList.toggle('active', !!element?.closest?.('b,strong'));
  $('#fmtItalic').classList.toggle('active', !!element?.closest?.('i,em'));
  const quoted = !!element?.closest?.('blockquote');
  $('#fmtQuote').classList.toggle('active', quoted);
  $('#fmtQuote').setAttribute('aria-pressed', quoted);
  const block = currentBlockTag();
  const sel = $('#styleSelect');
  if (['H1', 'H2', 'H3'].includes(block)) sel.value = block;
  else sel.value = 'P';
}
function currentBlockTag() {
  const s = window.getSelection();
  if (!s.rangeCount) return 'P';
  const node = s.getRangeAt(0).startContainer;
  let n = node instanceof Element ? node : node.parentElement;
  while (n && n !== editor) {
    if (/^(H1|H2|H3|P)$/.test(n.tagName)) return n.tagName;
    n = n.parentElement;
  }
  return 'P';
}
export function toggleMarkdownMode() {
  const s = currentScene();
  if (!s) return;
  finishTyping();
  setLoadingContent(true);   // switching views is not an edit
  if (!mdMode) {
    document.dispatchEvent(new Event('singleeditor'));
    // visual -> markdown
    s.content = editor.innerHTML;
    mdEditor.value = sourceForScene(s);
    s.markdownContent = mdEditor.value;
    editor.classList.add('hidden');
    mdEditor.classList.remove('hidden');
    $('#btnMarkdownMode').classList.add('active');
    mdMode = true;
  } else {
    // markdown -> visual
    if (mdEditor.value !== htmlToMd(s.content)) {
      s.content = sceneSourceToHtml(mdEditor.value);
    }
    s.markdownContent = mdEditor.value;
    mountScene(editor, s.content);
    mdEditor.classList.add('hidden');
    editor.classList.remove('hidden');
    $('#btnMarkdownMode').classList.remove('active');
    mdMode = false;
    reconcileNotes(s);   // note offsets are positions in editor.textContent, re-anchor them
  }
  setLoadingContent(false);
  (mdMode ? mdEditor : editor).focus();
  updateCounters();
  renderNotes();   // margin dots / highlights only exist in visual mode
}

let typewriterFrame = 0;
export function scheduleTypewriter() {
  if (typewriterFrame) return;
  typewriterFrame = requestAnimationFrame(updateTypewriter);
}
function updateTypewriter() {
  typewriterFrame = 0;
  const sel = getSelection();
  if (!document.body.classList.contains('typewriter') || document.activeElement !== editor ||
      !sel.focusNode || !editor.contains(sel.focusNode)) {
    CSS.highlights?.delete('typewriter-dim');
    return;
  }
  const caret = document.createRange();
  caret.setStart(sel.focusNode, sel.focusOffset);
  caret.collapse(true);
  const element = sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode.parentElement;
  const block = element.closest('p,li,blockquote,pre,h1,h2,h3,h4,h5,h6,div');
  if (CSS.highlights && block && editor.contains(block)) {
    const before = document.createRange(), after = document.createRange();
    before.selectNodeContents(editor);
    after.selectNodeContents(editor);
    if (block === editor) {
      // The first paragraph can consist entirely of inline children.
      const inline = node => node && !TEXT_BLOCK_TAGS.has(node.nodeName) && node.nodeName !== 'BR';
      let first = sel.focusNode === editor ? editor.childNodes[sel.focusOffset] || editor.lastChild : sel.focusNode;
      while (first && first.parentNode !== editor) first = first.parentNode;
      let last = first;
      while (inline(first?.previousSibling)) first = first.previousSibling;
      while (inline(last?.nextSibling)) last = last.nextSibling;
      if (first) before.setEndBefore(first);
      if (last) after.setStartAfter(last);
    } else {
      before.setEndBefore(block);
      after.setStartAfter(block);
    }
    CSS.highlights.set('typewriter-dim', new Highlight(before, after));
  } else CSS.highlights?.delete('typewriter-dim');
  const rect = caret.getClientRects()[0] || element.getBoundingClientRect();
  const scroll = editor.closest('.editor-scroll');
  scroll.scrollTop += rect.top + rect.height / 2 - scroll.getBoundingClientRect().top - scroll.clientHeight * 0.45;
}

/* ---- document font and size ---- */
export function applyFontSize(px) {
  document.documentElement.style.setProperty('--fs', px + 'px');
  $('#fsVal').textContent = px;
  $('#fontSize').value = px;
  if (novel) novel.settings.fontSize = px;
}
export function applyDocFont(font) {
  document.documentElement.style.setProperty('--doc-font', font === 'Georgia, serif' ? 'Georgia, Lora, serif' : font);
  $('#docFontSelect').value = font;
  if (novel) novel.settings.defaultFont = font;
}

function placeToolbar() {
  const bar = $('#formatBar');
  const sel = getSelection();
  if (bar.contains(document.activeElement)) return;
  const show = !mdMode && !sel.isCollapsed && editor.contains(sel.anchorNode) &&
    editor.contains(sel.focusNode) && document.activeElement === editor;
  bar.classList.toggle('hidden', !show);
  if (!show) return;
  const box = sel.getRangeAt(0).getBoundingClientRect();
  const area = editor.closest('.editor-scroll').getBoundingClientRect();
  if (box.bottom < area.top || box.top > area.bottom) { bar.classList.add('hidden'); return; }
  const above = box.top - bar.offsetHeight - 9;
  bar.style.top = (above < area.top ? Math.min(box.bottom + 9, area.bottom - bar.offsetHeight) : above) + 'px';
  bar.style.left = Math.max(6, Math.min(innerWidth - bar.offsetWidth - 6, box.left + (box.width - bar.offsetWidth) / 2)) + 'px';
}

// Some WebViews clear isComposing on the key that confirms a candidate.
// Keep the session local to its field and release it even on a lost focus.
const composing = new WeakSet();
export function composingInput(event) {
  return event.isComposing || event.keyCode === 229 || composing.has(event.target);
}

export function init() {
  $('#formatBar').onmousedown = e => { if (!e.target.closest('select')) e.preventDefault(); };
  $('#fmtNote').onclick = () => openAddNote();
  $('#fmtQuote').onclick = () => edit(() => removeSelectedQuotes(editor) || formatSelection(editor, 'blockquote'));
  document.addEventListener('selectionchange', placeToolbar);
  document.addEventListener('focusin', placeToolbar);
  $('.editor-scroll').addEventListener('scroll', placeToolbar);
  window.addEventListener('resize', placeToolbar);
  for (const field of [editor, mdEditor]) {
    field.addEventListener('compositionstart', () => composing.add(field));
    field.addEventListener('compositionend', () => composing.delete(field));
    field.addEventListener('blur', () => composing.delete(field));
    field.addEventListener('beforeinput', rememberCaret);
    field.addEventListener('blur', finishTyping);
  }
  for (const event of ['focus', 'blur', 'input']) editor.addEventListener(event, scheduleTypewriter);
  window.addEventListener('resize', scheduleTypewriter);
  editor.addEventListener('input', () => {
    if (isLoadingContent) return;          // programmatic innerHTML writes are not edits
    const s = currentScene();
    if (!s) return;
    s.content = editor.innerHTML;
    s.markdownContent = '';
    const words = countWords(stripHtml(s.content));
    recordWords(novel.settings, words - s.wordCount);
    s.wordCount = words;
    s.modifiedAt = nowISO();
    updateCounters();
    refreshSceneWordCount(s);
    if (reconcileNotes(s)) renderNotes();   // the inspector's warnings or filters changed
    else scheduleNotesRender();
    // compared normalized: input that leaves the scene as saved (markup the browser reshuffles
    // without a visible change) does not mark the novel dirty
    if (normalizeHTML(s.content) !== (savedContent[s.id] || '')) markDirty(s);
    else recordHistory(s);
  });
  editor.addEventListener('keydown', e => {
    if (composingInput(e)) return;
    if (e.key === 'Enter') {
      finishTyping();
      rememberCaret();
      if (exitQuote(editor, e)) { finishTyping(); return; }
    }
    plainPasteRequested = (e.ctrlKey || e.metaKey) && e.shiftKey && shortcutKey(e) === 'v';
  });
  editor.addEventListener('keyup', () => { plainPasteRequested = false; });
  editor.addEventListener('blur', () => { plainPasteRequested = false; });
  editor.addEventListener('paste', e => {
    const plain = plainPasteRequested;
    plainPasteRequested = false;
    const cd = e.clipboardData;
    if (plain) {
      e.preventDefault();
      const text = cd?.getData('text/plain');
      if (text) pasteText(text);
      return;
    }
    const html = cd && cd.getData('text/html');
    if (!html) return;
    e.preventDefault();
    const clean = sanitizeSceneHTML(html);
    const root = parseInert(clean);
    if (root.textContent.trim() || root.querySelector('img')) { pasteNodes(root); return; }
    // "Copy image" puts a remote <img> (dropped by the policy) next to the bitmap itself:
    // paste the bitmap as inline data instead.
    const file = [...(cd.files || [])].find(f => /^image\/(?:png|jpe?g|gif|webp)$/.test(f.type));
    if (file) {
      // The read is async: remember the caret now and put it back before inserting.
      const sel = getSelection();
      const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      const scene = currentScene();
      const anchor = range?.startContainer;
      const reader = new FileReader();
      reader.onload = () => {
        if (currentScene() !== scene || mdMode || !anchor || !editor.contains(anchor)) return;
        // through the policy too: it only keeps base64 data: URLs of the four types above
        const img = sanitizeSceneHTML(`<img src="${escAttr(String(reader.result))}">`);
        if (!img) return;
        editor.focus();
        if (range) { sel.removeAllRanges(); sel.addRange(range); }
        pasteNodes(parseInert(img));
      };
      reader.readAsDataURL(file);
      return;
    }
    // Nothing readable survived (an emoji or a formula rendered as a remote <img alt>, say):
    // the plain-text flavour of the same copy is the next best thing.
    const plainText = cd.getData('text/plain');
    if (plainText.trim()) { pasteText(plainText); return; }
    // Structure only (line breaks, empty paragraphs) still goes in; nothing at all must not
    // replace the selection with nothing.
    if (clean) pasteNodes(root);
  });
  mdEditor.addEventListener('input', () => {
    if (isLoadingContent) return;
    const s = currentScene();
    if (!s) return;
    s.markdownContent = mdEditor.value;
    // count the rendered text, not the raw markdown, so both modes agree (and match saveCurrentScene)
    s.content = sceneSourceToHtml(mdEditor.value);
    // A save or a scene change can happen without returning to the visual editor.
    // Note offsets count text nodes only, unlike words which need block boundaries.
    const rendered = parseInert(s.content);
    if (reconcileNotes(s, rendered.textContent)) renderNotes();
    const words = countWords(textFromNode(rendered));
    recordWords(novel.settings, words - s.wordCount);
    s.wordCount = words;
    s.modifiedAt = nowISO();
    updateCounters();
    refreshSceneWordCount(s);
    // A scene can have prose and no Markdown cache. Clearing its entire source
    // must still trigger the save prompt, even though both cache strings are ''.
    if (s.markdownContent !== (savedMd[s.id] || '') ||
        normalizeHTML(s.content) !== (savedContent[s.id] || '')) markDirty(s);
    else recordHistory(s);
  });
  $('#fmtBold').addEventListener('click', () => edit(() => formatSelection(editor, 'b')));
  $('#fmtItalic').addEventListener('click', () => edit(() => formatSelection(editor, 'i')));
  $('#styleSelect').addEventListener('change', e => {
    const tag = e.target.value.toLowerCase();
    if (['p', 'h1', 'h2', 'h3'].includes(tag)) edit(() => formatSelection(editor, tag));
  });
  $('#fontSelect').addEventListener('change', e => {
    const face = e.target.value;
    edit(() => formatSelection(editor, 'font', face));
  });
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === editor) {
      updateToolbarState();
      if (document.body.classList.contains('typewriter')) scheduleTypewriter();
    }
  });
  $('#btnMarkdownMode').addEventListener('click', toggleMarkdownMode);
  $('#fontSize').addEventListener('input', e => {
    applyFontSize(+e.target.value);
    markDirty();
  });
  $('#docFontSelect').addEventListener('change', e => {
    applyDocFont(e.target.value);
    markDirty();
  });
}
