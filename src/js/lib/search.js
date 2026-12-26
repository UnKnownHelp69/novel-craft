import { TEXT_BLOCK_TAGS } from './html.js';

export function literalPattern(query, matchCase, wholeWord) {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const letter = '[\\p{L}\\p{M}\\p{N}_]';
  // Keep the editor's word boundaries. An apostrophe or hyphen only joins
  // letters when it sits between them, so quoted words still match.
  const joiner = "[’'-]";
  const left = '(?<!' + letter + ')(?<!' + letter + joiner + ')';
  const right = '(?!' + letter + ')(?!' + joiner + letter + ')';
  return new RegExp(wholeWord ? left + literal + right : literal, matchCase ? 'gu' : 'giu');
}

// Inline formatting may split a word. Keep the text node offsets, but never
// match across paragraphs, list items, cells, line breaks or images.
export function textRuns(root) {
  const runs = [];
  let run;
  function walk(node) {
    if (node.nodeType === 3 && node.data) {
      if (!run) {
        run = { text: '', nodes: [] };
        runs.push(run);
      }
      run.nodes.push({ node, start: run.text.length });
      run.text += node.data;
      return;
    }
    const boundary = TEXT_BLOCK_TAGS.has(node.nodeName) || /^(BR|HR|IMG|TD|TH|PRE)$/.test(node.nodeName);
    if (boundary) run = null;
    node.childNodes.forEach(walk);
    if (boundary) run = null;
  }
  walk(root);
  return runs;
}

export function matchRange(run, index, length) {
  const first = run.nodes.findLast(n => n.start <= index);
  const last = run.nodes.findLast(n => n.start < index + length);
  const range = first.node.ownerDocument.createRange();
  range.setStart(first.node, index - first.start);
  range.setEnd(last.node, index + length - last.start);
  return range;
}
