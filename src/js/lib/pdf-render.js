import { buildPdfPages, createPdfLayout } from './pdf.js';

// The renderer is lazy-loaded on export. Each document owns its font subsets.
export async function renderPdf(flow, settings, blocks, loadFont) {
  const { PDFDocument, fontkit } = await import('../../vendor/pdf.js');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(settings.titleText || '');
  doc.setAuthor(settings.author || '');
  const fonts = { normal: 'Regular', bold: 'Bold', italic: 'Italic' };
  const features = { liga: false, clig: false, dlig: false };
  const faces = new Map(), missing = new Set();
  await Promise.all(Object.values(fonts).map(async style => {
    const bytes = await loadFont(style);
    faces.set(style, { bytes, metrics: fontkit.create(bytes), advances: new Map() });
  }));
  function measure(text, style, size) {
    const { metrics, advances } = faces.get(style);
    let total = 0;
    for (const ch of text) {
      if (!advances.has(ch)) {
        const glyph = metrics.glyphForCodePoint(ch.codePointAt(0));
        if (!glyph.id) missing.add(ch);
        advances.set(ch, glyph.advanceWidth / metrics.unitsPerEm);
      }
      total += advances.get(ch);
    }
    return total * size;
  }

  const [pageW, pageH] = settings.pageSize === 'Letter' ? [612, 792] : [595, 842];
  const margin = ({ narrow: 42, normal: 64, wide: 90 })[settings.margins] || 64;
  const fontSize = settings.fontSize || 12;
  const layout = createPdfLayout({
    pageW, pageH, margin, fontSize, lineHeight: fontSize * (settings.lineSpacing || 1.5),
    usableWidth: pageW - margin * 2, measure, fonts
  });
  buildPdfPages(flow, settings, layout, blocks);
  const pages = layout.finish();
  for (const [index, lines] of pages.entries()) {
    const page = doc.addPage([pageW, pageH]);
    if (settings.pageNumber && settings.pageNumber !== 'none') {
      const text = String((settings.startPage || 1) + index);
      const fs = Math.max(9, fontSize - 1);
      const width = measure(text, fonts.normal, fs);
      const x = settings.pageNumber === 'right' ? pageW - margin - width : (pageW - width) / 2;
      lines.push({ text, x, y: margin / 2, fs, font: fonts.normal });
    }
    for (const line of lines) {
      let x = line.x;
      for (const part of line.segs || [line]) {
        if (!part.text) continue;
        const face = faces.get(part.font);
        face.font ??= await doc.embedFont(face.bytes, {
          subset: true, features, customName: 'NCFONT+NotoSerif-' + part.font
        });
        x = part.x ?? x;
        page.drawText(part.text, { x, y: line.y, size: line.fs, font: face.font });
        x += measure(part.text, part.font, line.fs);
      }
    }
  }
  return { bytes: await doc.save(), missing };
}
