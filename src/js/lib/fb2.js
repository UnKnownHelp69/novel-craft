/* FictionBook 2.0. Presentation HTML never goes directly into the XML. */
import { esc } from './text.js';
import { sepText } from './compile-flow.js';

const xml = value => esc(String(value ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ''));
const title = text => text ? '<title><p>' + xml(text) + '</p></title>' : '';

export function buildFb2(flow, settings, blocks, { id = "", date = "", cover = null } = {}) {
  const binaries = [];
  function image(data) {
    const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+=*)$/i.exec(data);
    if (!m) return '';
    const name = 'img' + binaries.length;
    binaries.push('<binary id="' + name + '" content-type="' + m[1].toLowerCase() + '">' + m[2] + '</binary>');
    return '<image l:href="#' + name + '"/>';
  }
  const coverImage = image(cover);
  const author = xml(settings.author || 'Unknown');
  const annotation = String(settings.annotation || '').split(/\r?\n/).filter(Boolean).map(s => '<p>' + xml(s) + '</p>').join('');
  const description = '<description><title-info><genre>prose_contemporary</genre>' +
    '<author><nickname>' + author + '</nickname></author><book-title>' + xml(settings.titleText) + '</book-title>' +
    (annotation ? '<annotation>' + annotation + '</annotation>' : '') +
    (coverImage ? '<coverpage>' + coverImage + '</coverpage>' : '') +
    '<lang>' + xml(settings.language) + '</lang></title-info>' +
    '<document-info><author><nickname>' + author + '</nickname></author><program-used>NovelCraft</program-used>' +
    '<date>' + xml(date) + '</date><id>' + xml(id) + '</id><version>1.0</version></document-info></description>';
  function paragraph({ tag, runs }) {
    const lines = [''];
    for (const run of runs) {
      if (run.image) { lines[lines.length - 1] += image(run.image); continue; }
      run.text.split('\n').forEach((text, i) => {
        if (i) lines.push('');
        if (!text) return;
        let part = xml(text);
        if (run.b) part = '<strong>' + part + '</strong>';
        if (run.i) part = '<emphasis>' + part + '</emphasis>';
        lines[lines.length - 1] += part;
      });
    }
    const p = tag.startsWith('h') ? 'subtitle' : 'p';
    return lines.map(line => line ? '<' + p + '>' + line + '</' + p + '>' : '<empty-line/>').join('');
  }
  const separator = sepText(settings);
  const gap = separator ? '<subtitle>' + xml(separator) + '</subtitle>' : '<empty-line/>';
  let body = '', part = null, chapter = null, consecutive = false;
  function flush() {
    if (!chapter) return;
    const section = '<section>' + title(chapter.heading) + (chapter.text || '<empty-line/>') + '</section>';
    if (part) part.sections += section;
    else body += section;
    chapter = null;
    consecutive = false;
  }
  function finishPart() {
    flush();
    if (part) body += '<section>' + title(part.heading) + (part.sections || '<empty-line/>') + '</section>';
  }
  for (const item of flow) {
    if (item.type === 'part') {
      finishPart();
      part = { heading: item.title, sections: '' };
    } else if (item.type === 'chapter') {
      flush();
      chapter = { heading: item.title, text: '' };
    } else {
      chapter ||= { text: '' };
      if (consecutive || item.type === 'break') chapter.text += gap;
      consecutive = item.type === 'scene';
      if (!consecutive) continue;
      if (item.showTitle) chapter.text += '<subtitle>' + xml(item.title) + '</subtitle>';
      chapter.text += blocks(item.html).map(paragraph).join('');
    }
  }
  finishPart();
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">' +
    description + '<body>' + title(settings.titleText) + (body || '<section><empty-line/></section>') +
    '</body>' + binaries.join('') + '</FictionBook>';
}
