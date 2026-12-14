// A row owns its widths independently of the other row.
export const layouts = [[1], [2], [1,1], [3], [2,1], [1,2], [2,2], [3,1], [1,3], [3,2], [2,3], [3,3]];
export const countPanes = shape => shape.reduce((sum, n) => sum + n, 0);

export function zone(rect, x, y) {
  const horizontal = (x - rect.left) / rect.width;
  const vertical = (y - rect.top) / rect.height;
  const distances = [horizontal, 1 - horizontal, vertical, 1 - vertical];
  const nearest = Math.min(...distances);
  return nearest < 0.27 ? ['left', 'right', 'top', 'bottom'][distances.indexOf(nearest)] : 'center';
}

// A centre drop swaps two open panes or replaces the target with a new source.
// Return null for impossible splits. Never evict another pane to make room.
export function planDrop(rows, source, target, edge) {
  const next = rows.map(row => [...row]);
  const from = next.find(row => row.includes(source));
  const to = next.find(row => row.includes(target));
  if (!to || source === target) return null;
  if (edge === 'center') {
    const index = to.indexOf(target);
    if (from) from[from.indexOf(source)] = target;
    to[index] = source;
  } else {
    if (from) from.splice(from.indexOf(source), 1);
    if (edge === 'left' || edge === 'right') {
      if (to.length >= 3) return null;
      to.splice(to.indexOf(target) + Number(edge === 'right'), 0, source);
    } else {
      const row = next.find(other => other !== to);
      if (row && row.length) {
        const above = next.indexOf(to) === 0;
        if ((edge === 'top') === above || row.length >= 3) return null;
        row.splice(Math.min(to.indexOf(target), row.length), 0, source);
      } else if (edge === 'top') next.unshift([source]);
      else next.push([source]);
    }
  }
  return next.filter(row => row.length);
}
