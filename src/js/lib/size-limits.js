export const MIB = 1024 * 1024;
export const FILE_LIMIT = 8 * MIB;
export const MATERIAL_LIMIT = 16 * MIB;
// Mirrors BOOK_BYTES in the desktop backend. Check browser files before
// File.text() and never produce a save that the desktop reader would refuse.
export const BOOK_LIMIT = 128 * MIB;
export const isSizeError = error => String(error).includes('novel-too-large');

export function exceedsBookLimit(text) {
  // At most three UTF-8 bytes per UTF-16 code unit. Normal saves need no scan.
  return text.length > BOOK_LIMIT || (text.length * 3 > BOOK_LIMIT && new Blob([text]).size > BOOK_LIMIT);
}

// Count what actually travels inside the data string, including escaped
// controls in Markdown and the prefix and padding of a binary data URL.
const sizes = new WeakMap();
export function materialBytes(item) {
  const cached = sizes.get(item);
  if (cached?.data === item.data) return cached.bytes;
  const bytes = item.type === 'md' ? new Blob([JSON.stringify(item.data)]).size - 2 : item.data.length;
  sizes.set(item, { data: item.data, bytes });
  return bytes;
}

export const usedBytes = items => items.reduce((sum, item) => sum + materialBytes(item), 0);
export const dataUrlBytes = (size, mime) => 'data:;base64,'.length + mime.length + 4 * Math.ceil(size / 3);
