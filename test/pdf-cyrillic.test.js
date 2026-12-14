import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as core from '../src/js/lib/pdf.js';

const ROOT = join(import.meta.dirname, '..');
import { renderPdf } from '../src/js/lib/pdf-render.js';
import { fontkit, PDFDocument } from '../src/vendor/pdf.js';
const fontBytes = name => new Uint8Array(readFileSync(join(ROOT, 'src', 'fonts', 'pdf', name)));

// Title page, TOC, headings and body text all funnel through the same helpers, so one
// representative sample of each is enough.
const SAMPLES = {
  body: 'Привет, это тестовая сцена с кириллицей — проверка «ёлочек» и тире.',
  heading: 'Глава первая: Начало',
  toc: 'Содержание',
  title: 'Тайна старого дома',
  mixed: 'Mixed Латиница and Кириллица 123'
};

test('normalizeForPdf keeps Cyrillic instead of substituting "?"', () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    const out = core.normalizeForPdf(text);
    assert.ok(!out.includes('?'), `${name}: '?' substituted into ${JSON.stringify(out)}`);
    for (const ch of text) {
      if (/[Ѐ-ӿ]/.test(ch)) {
        assert.ok(out.includes(ch), `${name}: dropped Cyrillic character ${ch}`);
      }
    }
  }
});

test('normalizeForPdf keeps typographic punctuation (dialogue dashes, ellipses, quotes)', () => {
  // Russian prose opens every line of dialogue with an em dash; folding it to '-' made the
  // PDF read "- Привет, - сказал он". The embedded font draws all of these (next test).
  assert.strictEqual(core.normalizeForPdf('“x” ‘y’ a—b c…d «z» „w“ 1–2'), '“x” ‘y’ a—b c…d «z» „w“ 1–2');
  assert.strictEqual(core.normalizeForPdf('— Привет, — сказал он…'), '— Привет, — сказал он…');
  assert.strictEqual(core.normalizeForPdf('a\u00A0b'), 'a b');           // nbsp -> space
  assert.strictEqual(core.normalizeForPdf('a\tb'), 'a    b');        // tab -> four spaces
  assert.strictEqual(core.normalizeForPdf('a\u0001b'), 'ab');            // control chars dropped
});

test('normalizeForPdf preserves the exact Russian sample', () => {
  // Nothing in it is whitespace or a control character, so it passes through byte for byte —
  // the em dash included.
  assert.strictEqual(
    core.normalizeForPdf(SAMPLES.body),
    'Привет, это тестовая сцена с кириллицей — проверка «ёлочек» и тире.'
  );
});

const loadFont = style => fontBytes('NotoSerif-' + style + '.ttf');

for (const style of ['Regular', 'Bold', 'Italic']) {
  test(style + ' covers Russian prose and uses proportional metrics', () => {
    const font = fontkit.create(loadFont(style));
    for (const ch of Object.values(SAMPLES).join('') + 'Ёё„“”–…') {
      assert.ok(font.hasGlyphForCodePoint(ch.codePointAt(0)), ch);
    }
    const width = ch => font.glyphForCodePoint(ch.codePointAt(0)).advanceWidth;
    assert.ok(width('Ш') > width('г'));
  });
}

test('PDF embeds a searchable subset with measured widths and reports missing characters', async () => {
  const { bytes, missing } = await renderPdf([{ type: 'scene', html: '' }], {},
    () => [{ tag: 'p', runs: [{ text: SAMPLES.body + '🪐' }] }], loadFont);
  assert.deepEqual([...missing], ['🪐']);
  assert.ok(bytes.length < loadFont('Regular').length / 4);
  const pdf = await PDFDocument.load(bytes);
  const objects = pdf.context.enumerateIndirectObjects().map(([, o]) => String(o)).join('\n');
  assert.match(objects, /\/ToUnicode /);
  assert.match(objects, /\/Encoding \/Identity-H/);
  assert.match(objects, /\/W \[/);
  assert.match(objects, /NCFONT\+NotoSerif-Regular/);
  assert.doesNotMatch(objects, /NotoSerif-Bold|NotoSerif-Italic/);
});

test('mixed font advances control line breaks and centering', () => {
  const fonts = { normal: 'regular', bold: 'bold' };
  const measure = (str, font) => [...str].reduce((w, ch) => w + (ch === 'i' ? 1 : font === 'bold' ? 8 : 4), 0);
  const l = core.createPdfLayout({ pageH: 200, margin: 10, fontSize: 12, lineHeight: 18, usableWidth: 17, fonts, measure });
  l.wrapRuns([{ text: 'iiii ' }, { text: 'W W', b: true }], { align: 'center' });
  assert.deepEqual(l.finish()[0].map(x => [x.text, x.x]), [['iiii W', 10.5], ['W', 14.5]]);
});
