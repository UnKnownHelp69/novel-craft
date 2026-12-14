// User palettes are data, never CSS. Copy only the ten opaque colours used by the app.
import { themes } from './themes.js';

export const tones = ['dark', 'light'];
export const tokens = Object.keys(themes.graphite.dark);
export const hex = /^#[0-9a-f]{6}$/i;
export const maxThemeBytes = 16 * 1024;

export function copyPair(source) {
  const pair = {};
  for (const tone of tones) {
    const colors = source?.[tone];
    pair[tone] = {};
    for (const token of tokens) {
      const value = colors?.[token];
      if (typeof value !== 'string' || !hex.test(value)) throw new TypeError('Invalid colour');
      pair[tone][token] = value.toLowerCase();
    }
  }
  return pair;
}

export function validName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 40 &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name);
}

export function encodeTheme(name, family) {
  if (!validName(name)) throw new TypeError('Invalid name');
  return JSON.stringify({ format: 'novelcraft-theme', version: 1, name: name.trim(), ...copyPair(family) }, null, 2);
}

export function decodeTheme(text) {
  if (typeof text !== 'string' || text.length > maxThemeBytes) throw new RangeError();
  const data = JSON.parse(text);
  if (data?.format !== 'novelcraft-theme' || data.version !== 1 || !validName(data.name)) throw new TypeError();
  return { name: data.name.trim(), ...copyPair(data) };
}

function luminance(color) {
  const rgb = color.slice(1).match(/../g).map(channel => {
    const f = parseInt(channel, 16) / 255;
    return f <= .04045 ? f / 12.92 : ((f + .055) / 1.055) ** 2.4;
  });
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
}

export function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

// Keep the editor, settings, and primary buttons readable even after a restart.
export function weakPair(colors) {
  return [['text', 'bg'], ['text', 'panel'], ['text', 'field'], ['text', 'card'],
    ['text', 'chrome'], ['ink', 'accent']].find(([a, b]) => contrast(colors[a], colors[b]) < 4.5);
}

export function savedThemes(entries) {
  const saved = new Map();
  if (!Array.isArray(entries)) return saved;
  for (const item of entries) {
    if (typeof item?.id !== 'string' || !/^custom-[a-f0-9-]{36}$/.test(item.id) || !validName(item.name)) continue;
    try {
      const pair = copyPair(item);
      if (tones.every(tone => !weakPair(pair[tone]))) {
        saved.set(item.id, { id: item.id, name: item.name.trim(), ...pair });
      }
    } catch { /* A damaged entry must not prevent startup or hide valid themes. */ }
  }
  return saved;
}
