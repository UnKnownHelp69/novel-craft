import { $, $$, editor, mdEditor } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { currentScene, selectScene, saveCurrentScene } from './tree.js';
import { mdMode, toggleMarkdownMode } from './editor.js';
import { inspect, manuscript, navigateScene, preferences } from './studio.js';
import { parseInert, textFromNode } from './lib/html.js';
import { countWords } from './lib/text.js';
import { literalPattern, matchRange, textRuns } from './lib/search.js';
import { reconcileNotes } from './notes.js';
import { markDirty } from './dirty.js';
import { recordWords } from './lib/progress.js';
import { refreshUI } from './novel-file.js';
import { toast } from './dialogs.js';
import { loadPrefs, savePrefs } from './settings.js';
import { corkboardOpen } from './corkboard.js';

const query = $('#commandQuery');
const results = $('#results');
let finding = false, shortcuts = false, active = 0;
const click = id => () => $('#' + id).click();

function actions() {
  /** @type {[string, string, (() => void)?][]} */
  const items = [
    ['ui.tree.newNovel', 'Ctrl N', click('esNew')],
    ['ui.tree.openNovel', 'Ctrl O', click('esOpen')],
    ['import.title', '', click('esImport')],
    ['ui.settings.title', '', preferences],
    ['theme.create', '', click('themeCreate')],
    ['studio.switch', '', click('themeSwitch')]
  ];
  if (novel || shortcuts) items.push(
    ['common.save', 'Ctrl S', click('btnSave')],
    ['ui.topbar.saveAs', 'Ctrl Shift S', click('btnSaveAs')],
    ['versions.title', '', click('sceneVersions')],
    ['timeline.title', '', click('navTimeline')],
    ['analysis.title', '', click('navAnalysis')],
    ['reader.title', '', click('navReader')],
    ['desk.sequence', '', click('sequenceButton')],
    ['desk.reference', '', click('referenceButton')],
    ['desk.material', '', click('navMaterials')],
    ['type.title', '', click('fixTypography')],
    ['ui.topbar.compile', '', click('btnCompile')],
    ['studio.manuscript', '', () => { manuscript(); $('#corkBack').click(); }],
    ['studio.board', '', () => { if (!corkboardOpen) $('#btnCorkboard').click(); }],
    ['ui.topbar.focus', 'Ctrl Shift F', click('btnFocus')],
    ['ui.settings.typewriter', '', click('typewriterToggle')],
    ['ui.fmt.markdown', '', () => { manuscript(); toggleMarkdownMode(); }],
    ['ui.chars.title', '', () => inspect('chars')],
    ['ui.chars.graphView', 'Ctrl G', click('btnGraphView')],
    ['ui.map.title', '', click('btnWorldMap')],
    ['ui.notes.title', '', () => inspect('notes')],
    ['studio.progress', '', click('statsButton')],
    ['studio.find', 'Ctrl F', () => openPalette('find')],
    ['studio.replace', 'Ctrl H', () => openPalette('replace')],
    ['studio.prev', 'Ctrl PgUp', () => navigateScene(-1)],
    ['studio.next', 'Ctrl PgDn', () => navigateScene(1)],
    ['studio.home', '', click('homeButton')]
  );
  if (shortcuts) {
    items.push(['studio.commands', 'Ctrl K'], ['studio.note', 'Ctrl Shift M']);
    return items.filter(([, keys]) => keys);
  }
  const recent = loadPrefs().commands || [];
  const rank = item => recent.includes(item[0]) ? recent.indexOf(item[0]) : 100;
  return items.sort((a, b) => rank(a) - rank(b));
}

export function goTo(scene, hit) {
  manuscript();
  if (mdMode && hit) toggleMarkdownMode();
  selectScene(scene.id);
  $('.tree-scene.active')?.scrollIntoView({ block: 'nearest' });
  // Move keyboard input out of the just-hidden query before the next key,
  // even when a title match has no text range to select.
  (mdMode ? mdEditor : editor).focus({ preventScroll: true });
  if (!hit) return;
  const run = textRuns(editor)[hit.runIndex];
  if (!run) return;
  const range = matchRange(run, hit.index, hit.length);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const scroll = $('.editor-scroll');
  scroll.scrollTop += range.getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientHeight / 2;
}

// Only retain plain strings between searches. Replacement needs a fresh
// inert document with corresponding text nodes, even on a cache hit.
const textCache = new WeakMap();
function matches(scene, pattern, editing = false) {
  const cached = textCache.get(scene);
  let root, runs;
  if (editing || cached?.content !== scene.content) {
    root = parseInert(scene.content);
    runs = textRuns(root);
    textCache.set(scene, { content: scene.content, runs: runs.map(({ text }) => ({ text })) });
  } else runs = cached.runs;
  const hits = [];
  runs.forEach((run, runIndex) => {
    for (const match of run.text.matchAll(pattern)) {
      hits.push({ runIndex, index: match.index, length: match[0].length });
    }
  });
  return { root, runs, hits };
}

function scope() {
  return finding && !$('#everywhere').checked ? [currentScene()] : novel.chapters.flatMap(c => c.scenes);
}
function pattern() {
  return literalPattern(query.value, finding && $('#matchCase').checked, finding && $('#wholeWord').checked);
}

function replace(all) {
  if (!query.value || !novel) return;
  const value = $('#replacement').value;
  const search = pattern();
  const changes = [];
  let count = 0, skip = active;
  // Prepare changes off-screen, then record the complete batch as one undo step.
  for (const scene of scope()) {
    const { root, runs, hits } = matches(scene, search, true);
    if (!hits.length) continue;
    if (!all && hits.length <= skip) { skip -= hits.length; continue; }
    for (const hit of (all ? hits : [hits[skip]]).reverse()) {
      const range = matchRange(runs[hit.runIndex], hit.index, hit.length);
      const start = range.startContainer, offset = range.startOffset;
      range.deleteContents();
      start.insertData(offset, value);
      count++;
    }
    changes.push({ scene, root, words: countWords(textFromNode(root)) });
    if (!all) break;
  }
  if (!count) return;
  for (const { scene, root, words } of changes) {
    recordWords(novel.settings, words - scene.wordCount);
    Object.assign(scene, { content: root.innerHTML, markdownContent: '', modifiedAt: new Date().toISOString(), wordCount: words });
    reconcileNotes(scene, root.textContent);
  }
  $('#paletteClose').click();
  manuscript();
  refreshUI(all ? currentSceneId : changes[0].scene.id);
  markDirty();
  editor.focus();
  toast(t('studio.replaced', { n: count }));
}

function render() {
  const term = query.value.toLocaleLowerCase().trim();
  let total = 0;
  results.replaceChildren();
  const add = (glyph, name, key, run, hit = false) => {
    if (!hit && !name.toLocaleLowerCase().includes(term)) return;
    if (results.childElementCount >= 100) return;
    const b = document.createElement('button');
    b.replaceChildren(icon(glyph), document.createElement('span'), document.createElement('kbd'));
    $('span', b).textContent = name;
    $('kbd', b).textContent = key;
    b.disabled = shortcuts;
    b.onclick = () => { $('#paletteClose').click(); run(); };
    results.append(b);
  };
  if (!finding) for (const [label, keys, action] of actions()) {
    add('arrow-right', t(label), keys, () => {
      const prefs = loadPrefs();
      prefs.commands = [label, ...(prefs.commands || []).filter(k => k !== label)].slice(0, 6);
      savePrefs(prefs);
      action?.();
    });
  }
  if (novel && !finding && !shortcuts) {
    for (const chapter of novel.chapters) {
      add('book-open', chapter.title, t('studio.chapter'), () => goTo(chapter.scenes[0]));
      for (const s of chapter.scenes) add('book-text', s.title, t('studio.scene'), () => goTo(s));
    }
    for (const [kind, selector, label] of [['characters', '#charList', 'ui.chars.title'], ['locations', '#locList', 'ui.locs.title']]) {
      novel[kind].forEach((item, index) => add(kind === 'characters' ? 'user-round' : 'map-pin', item.name, t(label), () => {
        inspect('chars');
        const el = $$(selector + ' .entity')[index];
        el.classList.add('open');
        el.scrollIntoView({ block: 'center' });
      }));
    }
  }
  if (novel && query.value && !shortcuts) {
    const search = pattern();
    for (const s of scope()) {
      const { hits, runs } = matches(s, search);
      total += hits.length;
      for (const hit of hits) {
        if (results.childElementCount >= 100) break;
        const text = runs[hit.runIndex].text;
        const snippet = text.slice(Math.max(0, hit.index - 22), hit.index + hit.length + 36);
        add('search', s.title + ' · ' + snippet, '', () => goTo(s, hit), true);
      }
    }
  }
  $('#matchCount').textContent = t('studio.result', { count: total });
  $('#replaceAll').disabled = $('#replaceOne').disabled = total === 0;
  if (!results.childElementCount) results.textContent = t('studio.noResults');
  active = 0;
  if (!shortcuts) results.firstElementChild?.classList.add('active');
}

export function openPalette(mode = 'commands') {
  shortcuts = mode === 'shortcuts';
  finding = mode === 'find' || mode === 'replace';
  const selected = editor.contains(getSelection().anchorNode) ? getSelection().toString() : '';
  if (finding) {
    manuscript();
    if (mdMode) toggleMarkdownMode();
    saveCurrentScene();
  }
  $('#palette').classList.remove('hidden');
  $('#palette h2').textContent = t(shortcuts ? 'studio.shortcuts' : finding ? 'studio.find' : 'studio.commands');
  $('#findOptions').hidden = !finding;
  query.placeholder = t(finding ? 'studio.find' : 'studio.commands');
  query.value = finding ? selected : '';
  $('#everywhere').checked = false;
  render();
  // Let the modal observer remember the invoking control before moving focus.
  queueMicrotask(() => {
    if ($('#palette').classList.contains('hidden')) return;
    query.focus();
    query.select();
  });
}

export function init() {
  $('#paletteClose').addEventListener('click', () => results.replaceChildren());
  $('#commandButton').onclick = () => openPalette();
  $('#esKeys').onclick = () => openPalette('shortcuts');
  $('#replaceOne').onclick = () => replace(false);
  $('#replaceAll').onclick = () => replace(true);
  for (const input of $$('#findOptions input[type=checkbox]')) input.onchange = render;
  query.oninput = render;
  query.onkeydown = e => {
    const options = $$('button:enabled', results);
    if (!options.length) return;
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      options[active].click();
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    options[active].classList.remove('active');
    active = (active + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
    options[active].classList.add('active');
    options[active].scrollIntoView({ block: 'nearest' });
  };
}
