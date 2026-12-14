import { zipSync } from '../../vendor/zip.js';

// Independent integrity check used by the DOCX importer.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
// EPUB requires the first mimetype entry to be stored, with no extra fields.
// Use a fixed local DOS timestamp to keep identical input reproducible.
export function makeZip(files) {
  const entries = Object.create(null);
  for (const { name, bytes, store } of files) {
    entries[name] = [bytes, { level: name === 'mimetype' || store ? 0 : 6 }];
  }
  return zipSync(entries, { mtime: new Date(1980, 0, 1) });
}
