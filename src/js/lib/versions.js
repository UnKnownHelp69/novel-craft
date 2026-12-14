// Keep versions outside the editor's undo stack, in the scene itself. Never
// copy a scene's own versions into a snapshot.
export function checkpoint(scene, source, name = '') {
  if (!name && (!source.content || scene.versions?.some(v => v.content === source.content))) return;
  const item = { name, at: new Date().toISOString(), content: source.content, markdownContent: source.markdownContent || '' };
  let auto = 0;
  scene.versions = [item, ...(scene.versions || [])].filter(v => v.name || ++auto <= 10);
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
