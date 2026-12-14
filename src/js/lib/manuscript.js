import { blankChapter, blankScene } from './model.js';
import { countWords, esc } from './text.js';
import { sanitizeSceneHTML, stripHtml } from './html.js';
import { mdToHtml } from './markdown.js';
import { wordArchive, IMPORT_LIMIT } from './word-archive.js';

function decode(bytes, legacy = false) {
  const utf16 = (bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255);
  const encoding = !utf16 ? 'utf-8' : bytes[0] === 255 ? 'utf-16le' : 'utf-16be';
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch (error) {
    if (legacy && !utf16) return new TextDecoder('windows-1251').decode(bytes);
    throw error;
  }
}
function xml(bytes) {
  const source = decode(bytes);
  if (/<!DOCTYPE/i.test(source)) throw Error('Unsupported XML');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('Invalid XML');
  return doc;
}

const all = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
const attr = (node, key) => Array.from(node?.attributes || []).find(a => a.localName === key)?.value;
const val = (node, tag) => attr(all(node, tag)[0], 'val');
function heading(style) {
  return Number(/^(?:heading|заголовок)\s*([12])$/i.exec(style || '')?.[1] || 0);
}
function format(run, body) {
  for (const [type, tag] of [['b', 'b'], ['i', 'i'], ['u', 'u'], ['strike', 's'], ['dstrike', 's']]) {
    const property = all(run, type)[0];
    if (property && !/^(?:false|off|0|none)$/.test(attr(property, 'val'))) body = '<' + tag + '>' + body + '</' + tag + '>';
  }
  return body;
}

async function wordBlocks(bytes) {
  const read = wordArchive(bytes);
  const main = await read('word/document.xml');
  if (!main) throw Error('No document');
  const doc = xml(main);
  const styles = new Map();
  const styleFile = await read('word/styles.xml');
  if (styleFile) for (const s of all(xml(styleFile), 'style')) {
    styles.set(attr(s, 'styleId'), heading(val(s, 'name')) || Number(val(s, 'outlineLvl')) + 1);
  }
  const rels = new Map(), relFile = await read('word/_rels/document.xml.rels');
  if (relFile) for (const rel of all(xml(relFile), 'Relationship')) {
    const path = attr(rel, 'Target');
    if (/^media\/[^/]+\.(png|jpe?g|gif|webp)$/i.test(path)) rels.set(attr(rel, 'Id'), path);
  }
  const blocks = [];
  let size = 0, omitted = 0;
  for (const p of all(doc, 'p')) {
    if (p.parentNode.closest('p')) continue;
    const style = val(p, 'pStyle');
    const level = Number(val(p, 'outlineLvl')) + 1 || styles.get(style) || heading(style);
    let html = '', text = '';
    for (const run of all(p, 'r')) {
      let body = '';
      for (const part of run.children) {
        switch (part.localName) {
          case 't': body += esc(part.textContent); text += part.textContent; break;
          case 'tab': body += '&#9;'; text += '\t'; break;
          case 'br': case 'cr': body += '<br>'; text += '\n'; break;
          case 'drawing': case 'pict': {
            const path = rels.get(attr(all(part, 'blip')[0], 'embed'));
            const image = path && await read('word/' + path);
            if (!image) { omitted++; break; }
            let raw = '';
            for (let i = 0; i < image.length; i += 32768) raw += String.fromCharCode(...image.subarray(i, i + 32768));
            const type = path.split('.').pop().toLowerCase().replace(/^jpg$/, 'jpeg');
            body += '<img src="data:image/' + type + ';base64,' + btoa(raw) + '">';
            break;
          }
        }
      }
      if (body) html += format(run, body);
    }
    size += html.length;
    if (size > IMPORT_LIMIT || blocks.length > 150000) throw new RangeError();
    blocks.push({ text, title: text.trim(), level, html: '<p>' + (html || '<br>') + '</p>' });
  }
  return { blocks, omitted };
}

export async function readManuscript(name, bytes) {
  if (bytes.length > IMPORT_LIMIT) throw new RangeError();
  if (/\.docx$/i.test(name)) return wordBlocks(bytes);
  if (!/\.(?:md|markdown|txt)$/i.test(name)) throw Error('Unsupported file');
  const markdown = !/\.txt$/i.test(name);
  const input = decode(bytes, !markdown);
  if (input.includes('\0')) throw Error('Binary input');
  const lines = input.split(/\r\n?|\n/);
  if (lines.length > 150000) throw new RangeError();
  const blocks = lines.map(text => {
    const match = /^(#{1,2})\s+(.+)$/.exec(text.trim());
    const html = markdown ? mdToHtml(text) : '<p>' + (esc(text) || '<br>') + '</p>';
    return { text, level: match?.[1].length || 0, title: (match?.[2] || text).trim(), html };
  });
  return { blocks, omitted: 0 };
}

export function splitManuscript(blocks, rule, offset = 0) {
  const chapters = [];
  /** @type {ReturnType<typeof blankChapter>} */
  let chapter;
  let scene, parts = [];
  function startChapter(title) {
    chapter = blankChapter(offset + chapters.length);
    chapter.scenes = [];
    if (title) chapter.title = title;
    chapters.push(chapter);
  }
  function finish() {
    if (!scene && !parts.length) return;
    if (!chapter) startChapter();
    scene ||= blankScene(chapter.scenes.length);
    scene.content = sanitizeSceneHTML(parts.join(''));
    scene.wordCount = countWords(stripHtml(scene.content));
    chapter.wordCount += scene.wordCount;
    chapter.scenes.push(scene);
    parts = [];
    scene = null;
  }
  for (const block of blocks) {
    const text = block.text.trim();
    const separator = /^(?:\*\s*\*\s*\*|#\s*#\s*#|---)$/.test(text);
    const numbered = /^(?:глава|chapter)\s+(?:\d+|[ivxlcdm]+)(?=$|[\s.:\-–—])/i.test(text);
    if (!block.html.includes('<img') && rule !== 'single') {
      if (separator) { finish(); continue; }
      const level = rule === 'separators' ? 0 : block.level || (rule === 'auto' && numbered ? 1 : 0);
      if (block.title && level === 1) {
        finish();
        if (chapter && !chapter.scenes.length) chapter.scenes.push(blankScene(0));
        startChapter(block.title);
        continue;
      }
      if (block.title && level === 2) {
        finish();
        if (!chapter) startChapter();
        scene = blankScene(chapter.scenes.length);
        scene.title = block.title;
        continue;
      }
    }
    if (text || block.html.includes('<img') || parts.length) parts.push(block.html);
  }
  finish();
  if (chapter && !chapter.scenes.length) chapter.scenes.push(blankScene(0));
  return chapters;
}
