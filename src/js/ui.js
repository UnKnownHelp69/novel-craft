// Only static template literals are parsed as UI markup. Lit inserts dynamic
// values as text or attribute values. A book's JSON cannot supply a template.
import { html, render } from '../vendor/ui.js';

const templates = new WeakSet();
function part(value) {
  if (Array.isArray(value)) return value.map(part);
  if (value && typeof value === 'object' && !(value instanceof Node) && !templates.has(value)) {
    return JSON.stringify(value);
  }
  return value;
}

/** @param {TemplateStringsArray} strings */
export function ui(strings, ...values) {
  const result = html(strings, ...values.map(part));
  templates.add(result);
  return result;
}

// These controls are rebuilt with fresh listeners on every open. Never retain
// event handlers, focus or edits from the previously selected scene.
export function paint(host, template) {
  const fragment = document.createDocumentFragment();
  render(part(template), fragment);
  host.replaceChildren(fragment);
}
