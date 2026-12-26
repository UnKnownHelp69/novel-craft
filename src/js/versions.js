import { $ } from './dom.js';
import { trimAutomaticHistory, checkpoint, hunks } from './lib/versions.js';
import { mountScene, parseInert, sanitizeSceneHTML, textFromNode } from './lib/html.js';
import { countWords, esc } from './lib/text.js';
import { t, fmtDateTime, fmtNumber } from './i18n/index.js';
import { currentScene, saveCurrentScene } from './tree.js';
import { novel } from './state.js';
import { markDirty } from './dirty.js';
import { finishTyping } from './history.js';
import { reconcileNotes } from './notes.js';
import { refreshUI } from './novel-file.js';
import { manuscript } from './studio.js';
import { action, bookDialog, element } from './book-dialog.js';

function blocks(root) {
  return Array.from(root.childNodes, node => node.nodeType === 1 ? /** @type {Element} */ (node).outerHTML : esc(node.textContent));
}
function openVersions() {
  const scene = currentScene();
  if (!scene) return;
  manuscript();
  saveCurrentScene();
  finishTyping();
  const { body, footer, close } = bookDialog('versions', t('versions.title'));
  const name = element('input', null, 'control');
  name.placeholder = t('versions.name');
  name.setAttribute('aria-label', name.placeholder);
  name.maxLength = 100;
  const create = action('versionCreate', 'versions.create', () => {
    checkpoint(scene, scene, name.value.trim() || t('versions.manual'));
    name.value = '';
    markDirty();
    render();
  });
  const row = element('div', null, 'prose-row');
  row.append(name, create);
  const automatic = element('label', null, 'toggle-row');
  const enabled = element('input');
  enabled.type = 'checkbox';
  enabled.checked = novel.settings.autoVersions !== false;
  enabled.onchange = () => { novel.settings.autoVersions = enabled.checked; markDirty(); };
  automatic.append(enabled, t('versions.auto'));
  const picker = element('select', null, 'control');
  picker.id = 'versionPicker';
  picker.setAttribute('aria-label', t('versions.title'));
  const list = element('div', null, 'prose-list');
  body.append(row, automatic, element('p', t('versions.hint'), 'prose-summary'), picker, list);

  function apply(html, markdownContent = '') {
    if (checkpoint(scene, scene)) trimAutomaticHistory(novel);
    const content = sanitizeSceneHTML(html);
    const root = parseInert(content);
    Object.assign(scene, { content, markdownContent, wordCount: countWords(textFromNode(root)), modifiedAt: new Date().toISOString() });
    reconcileNotes(scene, root.textContent);
    close();
    refreshUI(scene.id);
    markDirty();
  }
  const restore = action('versionRestore', 'versions.restore', () => {
    const version = scene.versions[picker.selectedIndex];
    apply(version.content, version.markdownContent);
  }, 'primary');
  const remove = action('versionRemove', 'versions.remove', () => {
    scene.versions.splice(picker.selectedIndex, 1);
    markDirty();
    render();
  });
  footer.append(remove, restore);
  const now = blocks(parseInert(scene.content));
  function compare() {
    list.replaceChildren();
    list.scrollTop = 0;
    const version = scene.versions?.[picker.selectedIndex];
    if (!version) { list.textContent = t('versions.empty'); return; }
    const previous = parseInert(version.content);
    const words = countWords(textFromNode(previous));
    const delta = scene.wordCount - words;
    list.append(element('p', t('versions.delta', {
      current: fmtNumber(scene.wordCount), saved: fmtNumber(words), delta: (delta > 0 ? '+' : '') + fmtNumber(delta)
    }), 'prose-summary'));
    const changes = hunks(blocks(previous), now);
    restore.disabled = !changes.length;
    function pane(label, parts) {
      const area = element('div');
      area.append(element('h4', t(label), 'eyebrow'));
      const content = element('div', null, 'version-text');
      mountScene(content, parts.join(''));
      area.append(content);
      return area;
    }
    if (!changes.length) list.append(element('p', t('versions.same')), pane('versions.current', now));
    changes.forEach((diff, index) => {
      const pair = element('section', null, 'diff-pair');
      pair.append(pane('versions.current', now.slice(diff.from, diff.to)), pane('versions.old', diff.old));
      const button = action('restorePart' + index, 'versions.fragment', () =>
        apply([...now.slice(0, diff.from), ...diff.old, ...now.slice(diff.to)].join('')));
      list.append(pair, button);
    });
  }
  function render() {
    picker.replaceChildren();
    for (const version of scene.versions || []) {
      const label = version.name || t('versions.automatic');
      picker.add(new Option(label + (version.at ? ' · ' + fmtDateTime(version.at) : '')));
    }
    picker.hidden = restore.hidden = remove.hidden = !picker.length;
    compare();
  }
  picker.onchange = compare;
  render();
}
export function init() {
  $('#sceneVersions').onclick = openVersions;
}
