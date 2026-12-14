// Editor-only DOM operations. The caller owns undo grouping and dispatches input.
const blocks = 'p,div,h1,h2,h3,h4,h5,h6,pre';
function activeRange(editor) {
  const sel = getSelection();
  return sel.rangeCount && editor.contains(sel.anchorNode) && editor.contains(sel.focusNode)
    ? sel.getRangeAt(0) : null;
}

function selectedText(editor) {
  const range = activeRange(editor);
  if (!range || range.collapsed) return [];
  const nodes = [];
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (end > start) nodes.push({ node, start, end });
  }
  return nodes;
}

// Split just the path to the matching inline ancestor. Neighbouring text
// stays styled, even when the selection is nested in an italic or link.
function unwrap(node, ancestor) {
  for (let child = node; child !== ancestor;) {
    const parent = child.parentNode;
    for (const before of [true, false]) {
      const copy = parent.cloneNode(false);
      if (before) {
        while (child.previousSibling) copy.prepend(child.previousSibling);
        if (copy.firstChild) parent.before(copy);
      } else {
        while (child.nextSibling) copy.append(child.nextSibling);
        if (copy.firstChild) parent.after(copy);
      }
    }
    child = parent;
  }
  ancestor.replaceWith(...ancestor.childNodes);
}

export function formatSelection(editor, tag, face) {
  const selected = selectedText(editor);
  if (!selected.length) return false;
  const inline = { b: 'b,strong', i: 'i,em', font: 'font[face]' }[tag];
  const removing = inline && !face && selected.every(({ node }) => node.parentElement.closest(inline));
  const result = [];
  const changedBlocks = new Set();
  for (const { node, start, end } of selected) {
    if (inline) {
      if (end < node.length) node.splitText(end);
      const text = start ? node.splitText(start) : node;
      const match = text.parentElement.closest(inline);
      if (match && (removing || face)) unwrap(text, match);
      if (!removing && (!match || face)) {
        const wrapper = document.createElement(tag);
        if (face) wrapper.setAttribute('face', face);
        text.replaceWith(wrapper);
        wrapper.append(text);
      }
      result.push({ node: text, start: 0, end: text.length });
    } else {
      let block = node.parentElement.closest(blocks);
      if (!block || block === editor || !editor.contains(block)) {
        // contenteditable may start a fresh scene with bare text.
        /** @type {ChildNode} */
        let first = node;
        while (first.parentElement !== editor && !first.parentElement.matches('li,td,th,blockquote')) first = first.parentElement;
        const isInline = n => n && !n.matches?.(blocks + ',blockquote,table,hr,ul,ol,br');
        while (isInline(first.previousSibling)) first = first.previousSibling;
        const paragraph = document.createElement('p');
        first.before(paragraph);
        while (isInline(paragraph.nextSibling)) paragraph.append(paragraph.nextSibling);
        block = paragraph;
      }
      if (!changedBlocks.has(block)) {
        const replacement = document.createElement(tag);
        block.replaceWith(replacement);
        if (tag === 'blockquote') {
          replacement.append(block);
          changedBlocks.add(block);
        } else {
          if (block.hasAttribute('style')) replacement.setAttribute('style', block.getAttribute('style'));
          replacement.append(...block.childNodes);
          changedBlocks.add(replacement);
        }
      }
      result.push({ node, start, end });
    }
  }
  const last = result.at(-1);
  getSelection().setBaseAndExtent(result[0].node, result[0].start, last.node, last.end);
  return true;
}

export function insertFragment(editor, fragment) {
  const range = activeRange(editor);
  if (!range || !fragment.lastChild) return false;
  const last = fragment.lastChild;
  const multi = fragment.querySelector(blocks + ',ol,ul,table,blockquote');
  range.deleteContents();
  const container = range.startContainer;
  const block = (container instanceof Element ? container : container.parentElement).closest(blocks);
  if (multi && block && block !== editor && editor.contains(block)) {
    // Split the current paragraph instead of nesting pasted paragraphs in it.
    const tail = range.cloneRange();
    tail.setEnd(block, block.childNodes.length);
    const rest = /** @type {Element} */ (block.cloneNode(false));
    rest.append(tail.extractContents());
    if (rest.textContent || rest.querySelector('img,br')) block.after(rest);
    block.after(fragment);
    if (!block.textContent && !block.querySelector('img,br')) block.remove();
  } else range.insertNode(fragment);
  range.setStartAfter(last);
  range.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  return true;
}
