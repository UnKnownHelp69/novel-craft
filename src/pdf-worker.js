// The UI parses HTML, the worker receives only text blocks and local font data.
import { renderPdf } from './js/lib/pdf-render.js';

self.onmessage = async ({ data: { flow, settings, fonts } }) => {
  try {
    const result = await renderPdf(flow, settings, blocks => blocks, style => fonts[style]);
    self.postMessage(result, { transfer: [result.bytes.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
