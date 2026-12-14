/* A selection can start in a nested italic and end halfway through a
   different paragraph. Count text offsets, including neither endpoint's
   neighbours when the selection stops exactly at their boundary. */
const block = 'p,div,h1,h2,h3,h4,h5,h6,pre,li,tr';
function selected(node, range) {
  return range.intersectsNode(node) &&
    (range.startContainer !== node || range.startOffset < node.length) &&
    (range.endContainer !== node || range.endOffset > 0);
}

function lines(quote, range) {
  const walker = document.createTreeWalker(quote, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const rows = [];
  let row, container;
  for (let node; (node = walker.nextNode());) {
    if (node.nodeName === 'BR') {
      if (row) row.break = node;
      row = null;
      continue;
    }
    if (node.nodeType !== 3 && node.nodeName !== 'IMG') continue;
    const ancestor = node.parentElement.closest(block);
    // formatBlock can also produce a bare quote with no inner paragraph.
    const parent = quote.contains(ancestor) ? ancestor : null;
    if (!row || parent !== container) {
      row = { first: node, parent, last: node, selected: false, break: null };
      container = parent;
      rows.push(row);
    }
    row.last = node;
    if (selected(node, range)) row.selected = true;
  }
  return rows;
}

// Clone only at boundaries. Range preserves partial inline wrappers, so
// splitting a quoted paragraph on a soft break keeps its emphasis on both sides.
function unquote(quote, rows) {
  const first = rows.findIndex(r => r.selected);
  if (first < 0) return;
  const last = rows.findLastIndex(r => r.selected);
  const before = document.createRange(), middle = document.createRange(), after = document.createRange();
  for (const r of [before, middle, after]) r.selectNodeContents(quote);
  if (first > 0) {
    const prev = rows[first - 1];
    if (prev.break && prev.parent === rows[first].parent) {
      before.setEndBefore(prev.break);
      middle.setStartAfter(prev.break);
    } else {
      let start = rows[first].parent || rows[first].first;
      while (start.parentNode !== quote && !rows[first].parent) start = start.parentNode;
      before.setEndBefore(start);
      middle.setStartBefore(start);
    }
  }
  if (last < rows.length - 1) {
    const current = rows[last];
    if (current.break && current.parent === rows[last + 1].parent) {
      middle.setEndBefore(current.break);
      after.setStartAfter(current.break);
    } else {
      let end = current.parent || current.last;
      while (end.parentNode !== quote && !current.parent) end = end.parentNode;
      middle.setEndAfter(end);
      after.setStartAfter(end);
    }
  }
  const result = document.createDocumentFragment();
  function add(range, quoted) {
    let fragment = range.cloneContents();
    // cloneContents omits the common ancestor itself. Rebuild any
    // formatting shared by both endpoints inside this quote.
    for (let node = range.commonAncestorContainer; node !== quote; node = node.parentNode) {
      if (node.nodeType !== 1) continue;
      const shell = node.cloneNode(false);
      shell.append(fragment);
      fragment = document.createDocumentFragment();
      fragment.append(shell);
    }
    for (const nested of fragment.querySelectorAll('blockquote')) nested.replaceWith(...nested.childNodes);
    if (quoted || !fragment.querySelector(block)) {
      const wrapper = document.createElement(quoted ? 'blockquote' : 'p');
      wrapper.append(fragment);
      result.append(wrapper);
    } else result.append(fragment);
  }
  if (first > 0) add(before, true);
  add(middle, false);
  if (last < rows.length - 1) add(after, true);
  quote.replaceWith(result);
}

export function removeSelectedQuotes(editor) {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed || !editor.contains(selection.anchorNode) ||
      !editor.contains(selection.focusNode)) return false;
  const range = selection.getRangeAt(0);
  const hits = Array.from(editor.querySelectorAll('blockquote'))
    .filter(q => !q.parentElement.closest('blockquote') && range.intersectsNode(q))
    .map(q => [q, lines(q, range)]).filter(([, rows]) => rows.some(r => r.selected));
  if (!hits.length) return false;
  const prefix = document.createRange();
  prefix.selectNodeContents(editor);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length, end = start + range.toString().length;
  for (const [q, rows] of hits) unquote(q, rows);
  const restored = document.createRange();
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let n; (n = walker.nextNode());) {
    const next = offset + n.textContent.length;
    if (offset <= start && start < next) restored.setStart(n, start - offset);
    if (end <= next) {
      restored.setEnd(n, end - offset);
      selection.removeAllRanges();
      selection.addRange(restored);
      break;
    }
    offset = next;
  }
  return true;
}

// Split at the caret instead of relying on the platform's formatBlock/Enter
// pairing. The right half of the active line becomes a normal paragraph.
// Further quoted paragraphs stay quoted.
export function exitQuote(editor, event) {
  if (event.isComposing || event.key !== 'Enter' || event.defaultPrevented) return false;
  const selection = getSelection();
  if (!selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const parent = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  let quote = parent.closest('blockquote');
  while (quote?.parentElement.closest('blockquote')) quote = quote.parentElement.closest('blockquote');
  if (!quote || !editor.contains(quote) || !quote.contains(range.endContainer)) return false;
  if (event.shiftKey) return false;
  event.preventDefault();
  range.deleteContents();
  range.setEnd(quote, quote.childNodes.length);
  const tail = range.extractContents();
  const paragraph = document.createElement('p');
  let first = tail.firstChild;
  while (first instanceof Element && first.matches('div,p,h1,h2,h3,h4,h5,h6,blockquote')) {
    if (!first.childNodes.length) { first.remove(); break; }
    first = first.firstChild;
  }
  if (first) {
    const line = document.createRange();
    line.setStart(tail, 0);
    const container = first.parentNode;
    const br = container.querySelector('br');
    const next = container === tail && tail.querySelector(block);
    if (next && (!br || next.compareDocumentPosition(br) & Node.DOCUMENT_POSITION_FOLLOWING)) line.setEndBefore(next);
    else if (br) { line.setEndBefore(br); br.remove(); }
    else if (container !== tail) line.setEnd(container, container.childNodes.length);
    else line.setEnd(tail, tail.childNodes.length);
    const fragment = line.extractContents();
    for (const wrapper of fragment.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,blockquote')) wrapper.replaceWith(...wrapper.childNodes);
    paragraph.append(fragment);
  }
  const meaningful = node => node.textContent.length || node.querySelector('img');
  if (!meaningful(paragraph)) paragraph.replaceChildren(document.createElement('br'));
  quote.after(paragraph);
  if (!meaningful(quote)) quote.remove();
  for (const el of tail.querySelectorAll('p,div,blockquote')) if (!meaningful(el) && !el.querySelector('br')) el.remove();
  if (meaningful(tail)) {
    const remainder = document.createElement('blockquote');
    remainder.append(tail);
    paragraph.after(remainder);
  }
  selection.collapse(paragraph, 0);
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}
