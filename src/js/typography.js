import { $, editor } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { t } from './i18n/index.js';
import { resolveLanguage } from './lib/language.js';
import { typographyChanges } from './lib/typography.js';
import { textRuns, matchRange } from './lib/search.js';
import { parseInert, textFromNode } from './lib/html.js';
import { countWords } from './lib/text.js';
import { finishTyping, rememberCaret } from './history.js';
import { markDirty } from './dirty.js';
import { composingInput, mdMode } from './editor.js';
import { manuscript } from './studio.js';
import { reconcileNotes } from './notes.js';
import { refreshUI, flushNovel } from './novel-file.js';
import { action, bookDialog, element } from './book-dialog.js';

function replace(run, edit, live = false) {
  const range = matchRange(run, edit.index, edit.length);
  const start = range.startContainer, offset = range.startOffset;
  if (start.parentElement.closest('pre,code') || range.endContainer.parentElement.closest('pre,code')) return false;
  if (live) { finishTyping(); rememberCaret(); }
  range.deleteContents();
  // In a contenteditable a literal trailing space collapses on the next
  // keystroke. Use the same temporary space the browser inserts at line end.
  const value = live ? edit.value.replace(/ $/, '\u00a0') : edit.value;
  start.insertData(offset, value);
  if (live) {
    getSelection().collapse(start, offset + edit.value.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    finishTyping();
  }
  return true;
}

// The editor records the original keystroke first. A synthetic input records
// the correction separately. Paste, IME composition and Markdown stay literal.
function onInput(event) {
  if (event.inputType !== 'insertText' || composingInput(event) || mdMode ||
      !novel || event.data?.length !== 1) return;
  const smart = novel.settings.smartType === true;
  if (!smart && event.data !== '-') return;
  const sel = getSelection(), node = sel.focusNode;
  if (!sel.isCollapsed || !(node instanceof Text) || !editor.contains(node)) return;
  // The browser turns its trailing NBSP back into a space as the next
  // word starts. Enforce Russian one-letter prepositions at that point.
  const prefix = node.data.slice(Math.max(0, sel.focusOffset - 4), sel.focusOffset);
  if (/(?:^|[^\p{L}])[вскуаоия] \p{L}$/iu.test(prefix) &&
      (!novel.settings.language || /^ru\b/.test(novel.settings.language)) &&
      !node.parentElement.closest('pre,code')) {
    const caret = sel.focusOffset;
    finishTyping();
    rememberCaret();
    node.replaceData(caret - 2, 1, '\u00a0');
    sel.collapse(node, caret);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    finishTyping();
    return;
  }
  if (!/^["'. \u00a0-]$/.test(event.data)) return;
  const parent = node.parentElement.closest('p,li,h1,h2,h3,blockquote,td,div') || editor;
  for (const run of textRuns(parent)) {
    const current = run.nodes.find(n => n.node === node);
    if (!current) continue;
    const end = current.start + sel.focusOffset;
    const left = run.text.slice(0, end);
    // The two-key dash works independently of the optional typography pass.
    // Reuse the same history boundary, so one Undo brings back both hyphens.
    if (!smart) {
      if (left.endsWith('--')) replace(run, { index: end - 2, length: 2, value: '—' }, true);
      return;
    }
    const language = novel.settings.language || (/[а-яё]/i.test(left) ? 'ru' : /[a-z]/i.test(left) ? 'en' : resolveLanguage(novel));
    const edit = typographyChanges(left, language).at(-1);
    if (edit && edit.index + edit.length === end) replace(run, edit, true);
    return;
  }
}

function review() {
  if (!novel) return;
  flushNovel();
  const language = resolveLanguage(novel);
  const { body, footer, close } = bookDialog('typePreview', t('type.title'));
  const summary = element('p', null, 'prose-summary');
  const list = element('div', null, 'prose-list');
  const updates = [];
  let count = 0;
  for (const chapter of novel.chapters) for (const scene of chapter.scenes) {
    const root = parseInert(scene.content);
    let changed = false;
    const row = element('details');
    row.append(element('summary', chapter.title + ' · ' + scene.title));
    for (const run of textRuns(root)) {
      const edits = typographyChanges(run.text, language).reverse();
      let next = run.text;
      for (const edit of edits) {
        if (!replace(run, edit)) continue;
        count++;
        next = next.slice(0, edit.index) + edit.value + next.slice(edit.index + edit.length);
      }
      if (next === run.text) continue;
      changed = true;
      const pair = element('div', null, 'diff-pair');
      pair.append(element('div', run.text), element('div', next.replace(/\u00a0/g, '⍽')));
      row.append(pair);
    }
    if (changed) {
      row.open = updates.length === 0;
      updates.push({ scene, root });
      list.append(row);
    }
  }
  summary.textContent = t('type.count', { count, scenes: updates.length });
  body.append(summary, list);
  if (!count) return;
  footer.append(action('applyType', 'type.apply', () => {
    close();
    $('#preferences').classList.add('hidden');
    manuscript();
    for (const { scene, root } of updates) {
      Object.assign(scene, { content: root.innerHTML, markdownContent: '', modifiedAt: new Date().toISOString(),
        wordCount: countWords(textFromNode(root)) });
      reconcileNotes(scene, root.textContent);
    }
    refreshUI(currentSceneId);
    markDirty();
  }, 'primary'));
}

export function init() {
  $('#smartType').onchange = e => {
    if (!novel) return;
    novel.settings.smartType = e.target.checked;
    markDirty();
  };
  $('#fixTypography').onclick = review;
  editor.addEventListener('input', onInput);
}
