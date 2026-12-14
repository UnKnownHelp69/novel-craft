/* Read only the Word parts we need. Never unpack paths to disk. Bound both
   advertised lengths and the actual stream, and verify the central directory CRC. */
import { crc32 } from './zip.js';

export const IMPORT_LIMIT = 32 * 1024 * 1024;

export function wordArchive(bytes) {
  if (bytes.length > IMPORT_LIMIT) throw new RangeError();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u32 = at => view.getUint32(at, true);
  const u16 = at => view.getUint16(at, true);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)) end--;
  if (end < min || u32(end + 4) || u16(end + 10) > 10000) throw Error('Unsupported ZIP');
  const files = new Map(), decoder = new TextDecoder();
  let at = u32(end + 16);
  for (let i = 0; i < u16(end + 10); i++) {
    if (at >= end || u32(at) !== 0x02014b50) throw Error('Invalid directory');
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + u16(at + 28)));
    if (files.has(name)) throw Error('Duplicate ZIP entry');
    files.set(name, at);
    at += 46 + u16(at + 28) + u16(at + 30) + u16(at + 32);
  }
  let remaining = IMPORT_LIMIT;
  return async name => {
    const pos = files.get(name);
    if (pos == null) return null;
    const local = u32(pos + 42), method = u16(pos + 10);
    if (u32(local) !== 0x04034b50 || u16(pos + 8) & 1 || ![0, 8].includes(method)) throw Error('Unsupported entry');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const length = u32(pos + 24), packed = u32(pos + 20);
    if ((remaining -= length) < 0 || start + packed > u32(end + 16)) throw new RangeError();
    const source = bytes.subarray(start, start + packed);
    let result = source;
    if (method === 8) {
      result = new Uint8Array(length);
      const reader = new Blob([source]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      let offset = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          result.set(value, offset);
          offset += value.length;
        }
      } finally { await reader.cancel(); }
      if (offset !== length) throw Error('Invalid length');
    }
    if (result.length !== length || crc32(result) !== u32(pos + 16)) throw Error('Damaged entry');
    return result;
  };
}
