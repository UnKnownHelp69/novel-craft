import { $, $$, editor, mdEditor } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { t } from './i18n/index.js';
import { icon } from './icons.js';
import { currentScene, findScene, selectScene, saveCurrentScene } from './tree.js';
import { composingInput, mdMode, toggleMarkdownMode } from './editor.js';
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
const pageSize = 100;
const pages = document.createElement('div');
pages.id = 'resultPages';
let finding = false, includeTitles = false, shortcuts = false, active = 0, page = 0;
const click = id => () => $('#' + id).click();

function actions() {
  /** @type {[string, string, (() => void)?][]} */
  const items = [
    ['ui.tree.newNovel', 'Ctrl N', click('esNew')],
    ['ui.tree.openNovel', 'Ctrl O', click('esOpen')],
    ['import.title', '', click('esImport')],
    ['ui.settings.title', '', preferences],
    ['ui.settings.language', '', () => { preferences(); queueMicrotask(() => $('#uiLanguage').focus()); }],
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
    ['ui.compile.exportAsEpub', '', () => {
      $('#btnCompile').click();
      $('#compExportMenu [data-comp-export=epub]').click();
    }],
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
  const chapter = findScene(scene.id)?.chapter;
  if (!chapter) return;
  chapter.collapsed = false;
  selectScene(scene.id);
  $('.tree-scene.active')?.scrollIntoView({ block: 'nearest' });
  // Move keyboard input out of the just-hidden query before the next key,
  // even when a title match has no text range to select.
  (mdMode ? mdEditor : editor).focus({ preventScroll: true });
  if (!hit) {
    if ($('#editorWrap').classList.contains('sequence')) editor.scrollIntoView({ block: 'start' });
    return;
  }
  highlight(hit);
}

function highlight(hit) {
  const run = textRuns(editor)[hit.runIndex];
  if (!run || hit.index + hit.length > run.text.length) return;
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
function searchable(scene, editing = false) {
  const cached = textCache.get(scene);
  let root, runs;
  if (editing || cached?.content !== scene.content) {
    root = parseInert(scene.content);
    runs = textRuns(root);
    textCache.set(scene, { content: scene.content, runs: runs.map(({ text }) => ({ text })) });
  } else runs = cached.runs;
  return { root, runs };
}

function* occurrences(runs, pattern) {
  for (const [runIndex, run] of runs.entries()) {
    for (const match of run.text.matchAll(pattern)) {
      yield { runIndex, index: match.index, length: match[0].length };
    }
  }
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
  const chosen = results.children[active]?.dataset.match;
  if (!all && chosen === undefined) return;
  let count = 0, skip = Number(chosen), selected;
  // Prepare changes off-screen, then record the complete batch as one undo step.
  for (const scene of scope()) {
    const { root, runs } = searchable(scene, true);
    const before = count;
    for (const [runIndex, run] of runs.entries()) {
      // Avoid a DOM Range and a full string rewrite per occurrence in
      // plain paragraphs. Returning a string from a callback keeps $& literal.
      if (all && run.nodes.length === 1) {
        run.nodes[0].node.data = run.text.replace(search, () => { count++; return value; });
        continue;
      }
      const offsets = [];
      for (const match of run.text.matchAll(search)) {
        if (!all && skip-- > 0) continue;
        offsets.push(match.index);
        if (!all) break;
      }
      // Walk backwards so earlier offsets survive changes across inline tags.
      for (const index of offsets.reverse()) {
        const range = matchRange(run, index, query.value.length);
        const start = range.startContainer, offset = range.startOffset;
        range.deleteContents();
        start.insertData(offset, value);
        count++;
        if (!all) selected = { runIndex, index };
      }
      if (selected) break;
    }
    if (count === before) continue;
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
  if (selected && value) highlight({ ...selected, length: value.length });
  toast(t('studio.replaced', { n: count }));
}

function setActive(index) {
  results.children[active]?.classList.remove('active');
  active = index;
  const button = results.children[active];
  if (!shortcuts) button?.classList.add('active');
  $('#replaceOne').disabled = button?.dataset.match === undefined;
}

function renderPage(next, last = false) {
  render(next, last);
  query.focus({ preventScroll: true });
  results.children[active]?.scrollIntoView({ block: 'nearest' });
}

function render(next = 0, last = false) {
  page = next;
  const from = page * pageSize;
  const term = query.value.toLocaleLowerCase().trim();
  let total = 0, textCount = 0;
  results.replaceChildren();
  results.scrollTop = 0;
  const add = (glyph, name, key, run, hit = null, place = '') => {
    if (total++ < from || results.childElementCount >= pageSize) return;
    const b = document.createElement('button');
    const label = document.createElement('span');
    const shortcut = document.createElement('kbd');
    if (place) {
      const context = document.createElement('small');
      context.textContent = place;
      label.append(context);
    }
    if (hit) {
      const start = Math.max(0, hit.index - 22), end = hit.index + hit.length;
      const mark = document.createElement('mark');
      mark.textContent = name.slice(hit.index, end);
      label.append((start ? '…' : '') + name.slice(start, hit.index), mark,
        name.slice(end, end + 36) + (name.length > end + 36 ? '…' : ''));
      if (glyph === 'search') b.dataset.match = String(textCount);
    } else label.append(name);
    b.append(icon(glyph), label);
    if (key) { shortcut.textContent = key; b.append(shortcut); }
    b.disabled = shortcuts;
    b.onclick = () => { $('#paletteClose').click(); run(); };
    results.append(b);
  };
  // Preserve command recency among literal matches. Abbreviations are
  // a fallback and never alter the literal pattern used for manuscript text.
  const fuzzy = [];
  const choice = (glyph, name, key, action, place = '') => {
    const lower = name.toLocaleLowerCase();
    if (lower.includes(term)) add(glyph, name, key, action, null, place);
    else if (term.length >= 3) {
      let pos = 0;
      for (const letter of term) {
        const index = lower.indexOf(letter, pos);
        if (index < 0) return;
        pos = index + letter.length;
      }
      fuzzy.push(() => add(glyph, name, key, action, null, place));
    }
  };
  if (!finding) for (const [label, keys, action] of actions()) {
    choice('arrow-right', t(label), keys, () => {
      const prefs = loadPrefs();
      prefs.commands = [label, ...(prefs.commands || []).filter(k => k !== label)].slice(0, 6);
      savePrefs(prefs);
      action?.();
    });
  }
  if (novel && !finding && !shortcuts) {
    for (const chapter of novel.chapters) {
      choice('book-open', chapter.title, t('studio.chapter'), () => goTo(chapter.scenes[0]));
      for (const s of chapter.scenes) choice('book-text', s.title, t('studio.scene'), () => goTo(s), chapter.title);
    }
    for (const [kind, selector, label] of [['characters', '#charList', 'ui.chars.title'], ['locations', '#locList', 'ui.locs.title']]) {
      novel[kind].forEach((item, index) => choice(kind === 'characters' ? 'user-round' : 'map-pin', item.name, t(label), () => {
        inspect('chars');
        const el = $$(selector + ' .entity')[index];
        el.classList.add('open');
        el.scrollIntoView({ block: 'center' });
      }));
    }
  }
  if (novel && query.value && !shortcuts) {
    const search = pattern();
    const title = (glyph, name, key, scene, place = '') => {
      const match = name.matchAll(search).next().value;
      if (match) add(glyph, name, t(key), () => goTo(scene), { index: match.index, length: match[0].length }, place);
    };
    const everywhere = !finding || $('#everywhere').checked;
    for (const chapter of novel.chapters) {
      const scenes = everywhere ? chapter.scenes : chapter.scenes.filter(s => s.id === currentSceneId);
      if (!scenes.length) continue;
      if (includeTitles) title('book-open', chapter.title, 'studio.chapter', scenes[0]);
      for (const scene of scenes) {
        if (includeTitles) title('book-text', scene.title, 'studio.scene', scene, chapter.title);
        const { runs } = searchable(scene);
        for (const hit of occurrences(runs, search)) {
          if (total >= from && total < from + pageSize) {
            add('search', runs[hit.runIndex].text, '', () => goTo(scene, hit), hit, chapter.title + ' · ' + scene.title);
          } else total++;
          textCount++;
        }
      }
    }
  }
  for (const append of fuzzy) append();
  const titles = total - textCount;
  $('#matchCount').textContent = includeTitles && titles
    ? t('studio.byKind', { text: textCount, titles }) : t('studio.result', { count: textCount });
  $('#replaceAll').disabled = !textCount;
  $('#replaceAll').textContent = t($('#everywhere').checked ? 'studio.replaceBook' : 'studio.replaceAll');
  if (!results.childElementCount) results.textContent = t('studio.noResults');
  pages.hidden = total <= pageSize;
  if (!pages.hidden) {
    pages.dataset.count = String(Math.ceil(total / pageSize));
    const prev = document.createElement('button'), more = document.createElement('button');
    prev.textContent = t('studio.prevResults');
    more.textContent = t('studio.nextResults');
    prev.disabled = page === 0;
    more.disabled = from + pageSize >= total;
    prev.onclick = () => renderPage(page - 1);
    more.onclick = () => renderPage(page + 1);
    pages.replaceChildren(prev, (from + 1) + '–' + Math.min(total, from + pageSize) + ' / ' + total, more);
  }
  setActive(last ? results.childElementCount - 1 : 0);
}

export function openPalette(mode = 'commands') {
  shortcuts = mode === 'shortcuts';
  includeTitles = mode === 'find';
  finding = mode === 'find' || mode === 'replace';
  const selected = editor.contains(getSelection().anchorNode) ? getSelection().toString() : '';
  if (finding) {
    manuscript();
    if (mdMode) toggleMarkdownMode();
    saveCurrentScene();
  }
  $('#palette').classList.remove('hidden');
  const heading = t(shortcuts ? 'studio.shortcuts' : mode === 'replace' ? 'studio.replace' : finding ? 'studio.find' : 'studio.commands');
  $('#palette h2').textContent = heading;
  $('#palette').setAttribute('aria-label', heading);
  $('#findOptions').hidden = !finding;
  query.placeholder = t(finding ? 'studio.find' : 'studio.commands');
  query.setAttribute('aria-label', query.placeholder);
  query.value = finding ? selected : '';
  $('#everywhere').checked = includeTitles;
  render();
  // Let the modal observer remember the invoking control before moving focus.
  queueMicrotask(() => {
    if ($('#palette').classList.contains('hidden')) return;
    query.focus();
    query.select();
  });
}

export function init() {
  results.before(pages);
  // A file can be opened from the desktop while the search dialog is up.
  // Never apply old book matches to a newly opened manuscript.
  document.addEventListener('bookchange', () => {
    if (!$('#palette').classList.contains('hidden')) $('#paletteClose').click();
    query.value = $('#replacement').value = '';
  });
  $('#paletteClose').addEventListener('click', () => results.replaceChildren());
  $('#commandButton').onclick = () => openPalette();
  $('#esKeys').onclick = () => openPalette('shortcuts');
  $('#replaceOne').onclick = () => replace(false);
  $('#replaceAll').onclick = () => replace(true);
  for (const input of $$('#findOptions input[type=checkbox]')) input.onchange = () => render();
  query.oninput = () => render();
  query.onkeydown = e => {
    if (shortcuts || !results.childElementCount || composingInput(e)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      results.children[active].click();
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const up = e.key === 'ArrowUp';
    const index = active + (up ? -1 : 1);
    if (!pages.hidden && (index < 0 || index === results.childElementCount)) {
      const pageCount = Number(pages.dataset.count);
      renderPage((page + (up ? -1 : 1) + pageCount) % pageCount, up);
      return;
    }
    setActive((index + results.childElementCount) % results.childElementCount);
    results.children[active].scrollIntoView({ block: 'nearest' });
  };
}
