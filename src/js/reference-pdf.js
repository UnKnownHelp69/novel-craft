// Render a single page at a time. Never add a PDF URL, annotations or document
// scripts to the DOM. The caller owns the source file and disposes the viewer.
import { t } from './i18n/index.js';
import { element } from './book-dialog.js';

export function previewPdf(file, host) {
  let loading, rendering, pdf, closed = false, number = 1;
  const prev = element('button', '‹', 'icon-btn'), next = element('button', '›', 'icon-btn');
  const label = element('span', file.name);
  label.title = file.name;
  const count = element('span');
  const nav = element('nav'), sheet = element('div', t('desk.loading'), 'pdf-sheet');
  prev.setAttribute('aria-label', t('desk.prev'));
  next.setAttribute('aria-label', t('desk.next'));
  prev.disabled = next.disabled = true;
  nav.append(label, prev, count, next);
  host.replaceChildren(nav, sheet);

  function fail(error) {
    if (closed) return;
    console.warn('Reference PDF', error);
    sheet.textContent = t('desk.pdfError');
  }
  async function draw() {
    prev.disabled = next.disabled = true;
    const page = await pdf.getPage(number);
    if (closed) return;
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(1600 / base.width, 2400 / base.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    rendering = page.render({ canvas, viewport });
    await rendering.promise;
    if (closed) return;
    page.cleanup();
    count.textContent = number + ' / ' + pdf.numPages;
    sheet.replaceChildren(canvas);
    host.scrollTop = 0;
    prev.disabled = number <= 1;
    next.disabled = number >= pdf.numPages;
  }
  async function open() {
    const { getDocument, GlobalWorkerOptions } = await import('../vendor/viewer.js');
    GlobalWorkerOptions.workerSrc = new URL('../vendor/viewer-worker.js', import.meta.url).href;
    // Custom protocols do not always support module workers. Load PDF.js's
    // loopback handler explicitly to avoid a cross-origin blob worker.
    if (!window.Worker || location.protocol === 'tauri:') await import('../vendor/viewer-worker.js');
    const data = await file.arrayBuffer();
    if (closed) return;
    loading = getDocument({ data, disableFontFace: true, useWasm: false, useWorkerFetch: false });
    pdf = await loading.promise;
    if (!closed) await draw();
  }
  prev.onclick = () => { number--; draw().catch(fail); };
  next.onclick = () => { number++; draw().catch(fail); };
  open().catch(fail);
  return () => {
    closed = true;
    rendering?.cancel();
    loading?.destroy().catch(error => console.warn('PDF close', error));
  };
}
