import { compTocEntries, sepText, tocLabel } from './compile-flow.js';

/* Whitespace and control-character cleanup only. Typography — dashes, ellipses, curly and
   angle quotes — passes through untouched: the embedded font draws all of it (the tests pin
   that), and the em dash that opens every line of dialogue in Russian prose must stay an em
   dash. There is no codepoint ceiling here; the embedded font is responsible for the glyphs. */
export function normalizeForPdf(str) {
  let o = '';
  for (const ch of (str || '')) {
    const code = ch.codePointAt(0);
    if (code === 0x00A0) { o += ' '; continue; }
    if (code === 9) { o += '    '; continue; }
    if (code === 10 || code === 13) { o += ' '; continue; }
    if (code < 32) continue;
    o += ch;
  }
  return o;
}
/* The PDF pagination engine: a cursor moving
   down a growing list of pages, where every emitted line is a plain
   {x, y, text, font, fs} record that exportCompPDF() later turns into PDF text-showing
   operators. This factory owns the only mutable layout state there is — the finished
   pages, the page in progress and the vertical cursor — which is why callers get
   startPage()/finish() instead of reaching into that state themselves. A line written in
   more than one font (a paragraph's bold/italic runs, via wrapRuns()) also carries its
   same-font segments as .segs. */
export function createPdfLayout({ pageW, pageH, margin, fontSize, lineHeight, usableWidth, measure, fonts, wrapWidth = usableWidth }) {
  const width = (text, font = fonts.normal, size = fontSize) => measure(text, font, size);
  const space = width(' ');
  const pages = []; let cur = []; let y = pageH - margin;
  const newPage = () => { pages.push(cur); cur = []; y = pageH - margin; };
  const ensure = () => { if (y - lineHeight < margin) newPage(); };
  const line = (text, opts = {}) => {
    ensure();
    const font = opts.font || fonts.normal;
    const fs = opts.fsize || fontSize;
    let x = margin + (opts.indent || 0) * space;
    if (opts.align === 'center') x = margin + (usableWidth - (opts.width ?? width(text, font, fs))) / 2;
    const rec = { x: Math.max(margin, x), y, text, font, fs };
    cur.push(rec);
    y -= (opts.lh || lineHeight);
    return rec;   // callers may patch .text later (TOC page numbers); x/y are already final
  };
  const blank = (n = 1) => { y -= lineHeight * n; if (y < margin) newPage(); };
  /* Greedy line packing shared by wrap(), wrapRuns() and heading(): whole words while they
     fit, and a word too long for any line on its own is hard-broken at the glyph that fills
     the line (no hyphen, so the pieces rejoin to the exact word). Only the first line
     carries firstIndent, and it counts against that line's budget. Works on styled runs
     ({text, font}) so every glyph keeps the font of the run it came from — a word may span
     runs (`**bold**er`) — and each line comes back as its text plus the maximal same-font
     segments it is made of. The space joining two words takes the font of the glyph before
     it. All advances and budgets are in points. */
  const packRuns = (runs, { limit = wrapWidth, firstIndent = 0, fsize = fontSize } = {}) => {
    let used = 0;
    const out = [];
    let ln = [], indent = firstIndent;   // ln: the current line's glyphs, { ch, font } each
    const push = () => {
      const segs = [];
      ln.forEach(g => {
        const last = segs[segs.length - 1];
        if (last && last.font === g.font) last.text += g.ch;
        else segs.push({ text: g.ch, font: g.font });
      });
      out.push({ text: ln.map(g => g.ch).join(''), indent, segs, width: used });
      used = 0;
      ln = []; indent = 0;
    };
    // pieces (split at hard line breaks) -> words -> glyphs; a word only ends at whitespace
    const pieces = [[]];
    let word = null;
    runs.forEach(r => {
      String(r.text || '').split('\n').forEach((part, k) => {
        if (k > 0) { pieces.push([]); word = null; }
        for (const ch of normalizeForPdf(part)) {
          if (/\s/.test(ch)) { word = null; continue; }
          if (!word) pieces[pieces.length - 1].push(word = []);
          word.push({ ch, font: r.font, advance: width(ch, r.font, fsize) });
        }
      });
    });
    pieces.forEach((words, i) => {
      if (i > 0) push();
      words.forEach(w => {
        if (ln.length) {
          const font = ln.at(-1).font;
          const gap = width(' ', font, fsize);
          const length = w.reduce((sum, g) => sum + g.advance, 0);
          if (used + indent * space + gap + length > limit + 1e-7) push();
          else { ln.push({ ch: ' ', font }); used += gap; }
        }
        for (const glyph of w) {
          if (ln.length && used + glyph.advance + indent * space > limit + 1e-7) push();
          ln.push(glyph);
          used += glyph.advance;
        }
      });
    });
    if (ln.length) push();
    return out;
  };
  /* A line made of more than one font also carries .segs ([{text, font}], in order, joining
     to .text); its .font is then the first segment's. Single-font lines keep the plain
     record shape. */
  const emitPacked = (packed, opts) => packed.map(l => {
    const rec = line(l.text, { font: l.segs.length ? l.segs[0].font : opts.font, fsize: opts.fsize, lh: opts.lh, indent: l.indent, width: l.width, align: opts.align });
    if (l.segs.length > 1) rec.segs = l.segs;
    return rec;
  });
  const wrap = (text, opts = {}) =>
    emitPacked(packRuns([{ text, font: opts.font || fonts.normal }], opts), opts);
  /* wrap() for a paragraph of htmlToBlocks() runs ({text, b, i}): bold runs set in the bold
     font, italic in the italic one. There is no bundled bold-italic face, so a run that is
     both falls back to bold — the more visible of the two at body size. */
  const wrapRuns = (runs, opts = {}) => {
    const base = opts.font || fonts.normal;
    const styled = (runs || []).map(r => ({ text: r.text, font: r.b ? fonts.bold : r.i ? fonts.italic : base }));
    return emitPacked(packRuns(styled, opts), opts);
  };
  const heading = (text, fsize, center) => {
    ensure(); blank(0.4);
    let page = null;   // index of the page the heading's first line lands on
    packRuns([{ text, font: fonts.bold }], { fsize }).forEach(({ text: t }) => {
      line(t, { font: fonts.bold, fsize, lh: fsize * 1.3, align: center ? 'center' : 'left' });
      if (page == null) page = pages.length;   // the line just went onto `cur`, i.e. pages[pages.length]
    });
    if (page == null) page = pages.length;
    blank(0.5);
    return page;
  };
  /* Start the next run of content on a page of its own: break to a fresh page unless the
     current one is still untouched, then optionally drop the cursor to a fraction of the
     page height — how a part title and the title page start partway down. */
  const startPage = fraction => {
    if (cur.length) newPage();
    if (fraction != null) y = pageH * fraction;
  };
  /* Terminal. Flushes the page in progress, guarantees at least one page even for an
     empty document, and hands back the finished list. Call it once. */
  const finish = () => { if (cur.length || !pages.length) newPage(); return pages; };
  return { fontSize, fonts, width, usableWidth, margin, newPage, ensure, line, blank, wrap, wrapRuns, heading, startPage, finish };
}
/* Walks the compilation flow and decides
   what to emit into a layout built by createPdfLayout() — title page, table of contents,
   and the part/chapter/break/scene body. htmlToBlocks() needs a real DOM, so it is
   injected as htmlToBlocksFn; production passes the real one, tests pass a stub. The
   compile settings come in as an argument: the title-page fallback and settings.language
   are resolved by exportCompPDF() before the call. */
export function buildPdfPages(flow, settings, layout, htmlToBlocksFn) {
  const s = settings;
  const size = layout.fontSize;
  const F = layout.fonts;
  const { line, blank, wrap, wrapRuns, heading, newPage, startPage } = layout;

  // title page
  if (s.titlePage) {
    startPage(0.62);
    wrap(s.titleText, { font: F.bold, fsize: size + 10, lh: (size + 10) * 1.3, align: 'center' });
    if (s.subtitle) { blank(0.4); wrap(s.subtitle, { font: F.italic, align: 'center' }); }
    if (s.author) { blank(2); wrap(s.author, { align: 'center' }); }
    if (s.dateText) { blank(0.5); wrap(s.dateText, { align: 'center' }); }
    newPage();
  }
  const tocEntries = compTocEntries(flow, s);
  /* Page numbers aren't known when a leading TOC is emitted, so each entry is drawn as
     its bare title and patched once the body is laid out. One entry is always one line,
     so the patch never changes how many pages the TOC takes — no second layout pass. */
  const tocLines = [];
  const headingPage = new Map();   // flow entry -> page index its heading landed on
  const emitTOC = () => {
    if (!s.toc || !tocEntries.length) return;
    line(tocLabel(s.language), { font: F.bold, fsize: size + 4, lh: (size + 4) * 1.4, align: 'center' });
    blank(0.6);
    tocEntries.forEach(f => {
      const indent = f.type === 'scene' ? 3 : 0;
      const recs = wrap(f.title, { firstIndent: indent, limit: layout.usableWidth - layout.width(' 88888') });
      if (recs && recs.length) {
        tocLines.push({ f, rec: recs[recs.length - 1] });
      }
    });
    newPage();
  };
  if (s.toc && s.tocPosition === 'afterTitle') emitTOC();

  let lastScene = false;
  flow.forEach(f => {
    if (f.type === 'part') { startPage(0.5); headingPage.set(f, heading(f.title, size + 8, true)); lastScene = false; }
    else if (f.type === 'chapter') { startPage(); headingPage.set(f, heading(f.title, size + 5, true)); lastScene = false; }
    else if (f.type === 'break') { blank(0.5); line(normalizeForPdf(sepText(s) || '* * *'), { align: 'center' }); blank(0.5); lastScene = false; }
    else {
      if (lastScene) { blank(0.4); line(normalizeForPdf(sepText(s) || ''), { align: 'center' }); blank(0.4); }
      if (f.showTitle) headingPage.set(f, heading(f.title, size + 2, false));
      htmlToBlocksFn(f.html).forEach(bl => {
        const txt = bl.runs.map(r => r.text).join('');
        if (!txt.trim()) { blank(0.5); return; }
        // A heading is set entirely in bold, so its runs are flattened to their text.
        if (bl.tag[0] === 'h') heading(txt, size + (bl.tag === 'h1' ? 4 : bl.tag === 'h2' ? 2 : 1), false);
        else wrapRuns(bl.runs, { firstIndent: s.indent === 'indent' ? 5 : 0 });
      });
      lastScene = true;
    }
  });
  if (s.toc && s.tocPosition === 'end') { startPage(); emitTOC(); }

  // The number is painted separately, flush with the right margin.
  tocLines.forEach(({ f, rec }) => {
    const num = String((s.startPage || 1) + headingPage.get(f));
    const x = layout.margin + layout.usableWidth - layout.width(num);
    const dots = Math.floor((x - rec.x - layout.width(rec.text + '  ')) / layout.width('.'));
    const label = rec.text + (dots > 0 ? ' ' + '.'.repeat(dots) : '');
    rec.text = label + ' ' + num;
    rec.segs = [{ text: label, font: F.normal }, { text: num, font: F.normal, x }];
  });
}
