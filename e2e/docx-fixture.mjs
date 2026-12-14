import { deflateRawSync } from 'node:zlib';
import { makeZip, crc32 } from '../src/js/lib/zip.js';

// Word normally deflates document.xml. Exercise each WebView's native decoder.
export function wordFixture() {
  const name = 'word/document.xml';
  const data = Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Остров</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Берег</w:t></w:r></w:p>' +
    '</w:body></w:document>');
  const packed = deflateRawSync(data);
  const zip = Buffer.from(makeZip([{ name, bytes: packed, store: true }]));
  const central = 30 + name.length + packed.length;
  zip.writeUInt16LE(8, 8);
  zip.writeUInt16LE(8, central + 10);
  zip.writeUInt32LE(crc32(data), 14);
  zip.writeUInt32LE(crc32(data), central + 16);
  zip.writeUInt32LE(data.length, 22);
  zip.writeUInt32LE(data.length, central + 24);
  return zip;
}
