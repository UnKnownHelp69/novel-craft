/* Return disjoint text edits in source coordinates. Apply in reverse order
   so a replacement never invalidates the offsets of an earlier one. */
/**
 * @param {string} text
 * @param {string} language
 * @returns {{index: number, length: number, value: string}[]}
 */
export function typographyChanges(text, language) {
  const ru = language.split('-')[0] === 'ru';
  const edits = [];
  let depth = 0;
  const tokens = /[ \u00a0]--|[ \u00a0]-[ \u00a0]|^-[ \u00a0]|--|\.\.\.|["'«»„“”]|[ \u00a0](?=—)|(?<!\p{L})[вскуаоия][ \u00a0](?!-)/giu;
  for (const match of text.matchAll(tokens)) {
    const [token] = match;
    const index = match.index;
    const previous = text[index - 1] || '';
    let replacement = token;
    if (token === '"') {
      const open = !previous || /[\s([{«„—–]/.test(previous) || (!ru && previous === '“');
      replacement = !ru ? (open ? '“' : '”') : open ? (depth ? '„' : '«') : (depth > 1 ? '“' : '»');
      depth = Math.max(0, depth + (open ? 1 : -1));
    } else if (token === '«' || token === '„') depth++;
    else if (token === '»' || token === '“') depth = Math.max(0, depth - 1);
    else if (token === "'") replacement = '’';
    else if (token === '...') replacement = '…';
    else if (token === '--') replacement = '—';
    else if (token.startsWith('-')) { if (ru) replacement = '— '; }
    else if (token.includes('-')) replacement = (ru ? '\u00a0' : ' ') + '—' + (token.endsWith('--') ? '' : ' ');
    else if (ru && token.endsWith(' ')) replacement = token.slice(0, -1) + '\u00a0';
    if (replacement !== token) {
      // Do not change the style of an adjacent letter when replacing a space.
      let prefix = 0;
      while (prefix < token.length && token[prefix] === replacement[prefix]) prefix++;
      edits.push({ index: index + prefix, length: token.length - prefix, value: replacement.slice(prefix) });
    }
  }
  return edits;
}
