// Account for both HTML (including inline images) and Markdown, in UTF-8.
// Snapshots are immutable. Reuse sizes across edits to avoid re-encoding a book.
const sizes = new WeakMap();
const oversized = new WeakMap();
const encoder = new TextEncoder();
const BOOK_LIMIT = 8 * 1024 * 1024;
function bytes(item) {
  if (!sizes.has(item)) sizes.set(item, encoder.encode(JSON.stringify(item)).length);
  return sizes.get(item);
}

// Named restore points belong to the author and are never evicted.
// Pruning may change other scenes, so take a full undo snapshot when it happens.
/** @param {import('./model.js').Novel} book */
export function trimAutomaticHistory(book, limit = BOOK_LIMIT) {
  const versions = [];
  for (const chapter of book.chapters) for (const scene of chapter.scenes) {
    for (const v of scene.versions || []) if (!v.name) versions.push({ scene, v });
  }
  let remaining = limit;
  const affected = new Set(), discard = new Set();
  versions.sort((a, b) => String(b.v.at).localeCompare(String(a.v.at)));
  for (const { scene, v } of versions) {
    const size = bytes(v);
    if (size <= remaining) remaining -= size;
    else { discard.add(v); affected.add(scene); }
  }
  for (const scene of affected) scene.versions = scene.versions.filter(v => !discard.has(v));
  return affected.size > 0;
}

// Keep versions outside the editor's undo stack, in the scene itself. Never
// copy a scene's own versions into a snapshot.
/** @param {import('./model.js').Scene} scene
 * @param {Pick<import('./model.js').Scene, 'content' | 'markdownContent'>} source */
export function checkpoint(scene, source, name = '') {
  if (!name && (!source.content || scene.versions?.some(v => v.content === source.content))) return;
  const item = { name, at: new Date().toISOString(), content: source.content, markdownContent: source.markdownContent || '' };
  if (!name) {
    const skipped = oversized.get(source);
    if (skipped?.content === item.content && skipped.markdownContent === item.markdownContent) return;
    if (item.content.length + item.markdownContent.length > BOOK_LIMIT || bytes(item) > BOOK_LIMIT) {
      oversized.set(source, item);
      return;
    }
  }
  let auto = 0;
  scene.versions = [item, ...(scene.versions || [])].filter(v => v.name || ++auto <= 10);
  return true;
}

// Align unchanged blocks by longest common subsequence. For very long scenes,
// keep the common prefix/suffix and show one larger change instead of allocating
// an unbounded quadratic table.
export function hunks(old, current) {
  let i = 0, j = 0, a = old.length, b = current.length;
  while (i < a && j < b && old[i] === current[j]) { i++; j++; }
  while (a > i && b > j && old[a - 1] === current[b - 1]) { a--; b--; }
  if (a === i && b === j) return [];
  const width = b - j + 1, size = (a - i + 1) * width;
  if (size > 400000) return [{ from: j, to: b, old: old.slice(i, a) }];
  const scores = new Uint32Array(size);
  const x = i, y = j;
  const pos = (r, c) => (r - x) * width + c - y;
  for (let r = a - 1; r >= i; r--) for (let c = b - 1; c >= j; c--) {
    const k = pos(r, c);
    scores[k] = old[r] === current[c] ? 1 + scores[k + width + 1] : Math.max(scores[k + width], scores[k + 1]);
  }
  const changes = [];
  while (i < a || j < b) {
    if (i < a && j < b && old[i] === current[j]) { i++; j++; continue; }
    const start = i, from = j;
    while ((i < a || j < b) && (i === a || j === b || old[i] !== current[j])) {
      if (j === b || (i < a && scores[pos(i + 1, j)] >= scores[pos(i, j + 1)])) i++;
      else j++;
    }
    changes.push({ from, to: j, old: old.slice(start, i) });
  }
  return changes;
}
