import { $ } from './dom.js';
import { currentSceneId, novel } from './state.js';
import { flushNovel } from './novel-file.js';
import { finishTyping } from './history.js';
import { bookDialog, element, action } from './book-dialog.js';
import { t, fmtDate, fmtNumber } from './i18n/index.js';
import { icon } from './icons.js';
import { currentChapter, statusMeta, timeLabel, updateSceneMeta } from './tree.js';
import { markDirty } from './dirty.js';
import { parseInert, sanitizeSceneHTML } from './lib/html.js';
import { textRuns } from './lib/search.js';
import { chronology } from './lib/timeline.js';
import { analyze } from './lib/analysis.js';
import { goTo } from './commands.js';
import { loadPrefs, savePrefs } from './settings.js';

function control(id, label, options) {
  const select = element('select', null, 'control');
  select.id = id;
  select.setAttribute('aria-label', t(label));
  for (const [value, text] of options) select.add(new Option(text, value));
  return select;
}

function tool(label, glyph, click) {
  const button = element('button', null, 'icon-btn');
  button.title = t(label);
  button.setAttribute('aria-label', button.title);
  if (glyph.startsWith('A')) button.textContent = glyph;
  else button.innerHTML = icon(glyph);
  button.onclick = click;
  return button;
}

function openView(id, label, render) {
  if (!novel || document.querySelector('dialog[open]')) return;
  flushNovel();
  finishTyping();
  const entries = novel.chapters.flatMap(chapter => chapter.scenes.map(scene => ({ chapter, scene })));
  if (!entries.length) return;
  const view = bookDialog(id, t(label));
  view.footer.replaceChildren();
  view.dialog.classList.add('book-view');
  const jump = (scene, hit) => {
    view.close();
    goTo(scene, hit);
  };
  render({ ...view, entries, jump });
}

function timeline({ body, footer, entries, jump }) {
  const order = control('timelineOrder', 'timeline.order', [
    ['story', t('timeline.story')], ['book', t('timeline.book')]
  ]);
  const people = control('timelinePov', 'studio.pov', [
    ['', t('timeline.allPov')], ...novel.characters.map(c => [c.id, c.name || t('entities.unnamed')])
  ]);
  const places = control('timelinePlace', 'ui.sceneMeta.location', [
    ['', t('timeline.allPlaces')], ...novel.locations.map(c => [c.id, c.name || t('entities.unnamed')])
  ]);
  const bar = element('div', null, 'view-tools');
  const list = element('div', null, 'timeline-list');
  const summary = element('small');
  bar.append(order, people, places);
  body.append(bar, list);
  footer.append(summary);
  const names = new Map(novel.characters.map(c => [c.id, c.name]));
  const locations = new Map(novel.locations.map(c => [c.id, c.name]));

  function edit(row, scene, button) {
    list.querySelector('form')?.remove();
    const form = element('form', null, 'when-form');
    function input(type, key, value) {
      const field = element('input', null, 'control');
      field.type = type;
      field.setAttribute('aria-label', t(key));
      field.value = value || '';
      return field;
    }
    const day = input('date', 'timeline.date', scene.storyDate);
    day.max = '9999-12-31';
    const time = input('time', 'timeline.time', scene.storyTime);
    const apply = element('button', t('timeline.apply'), 'primary');
    const cancel = element('button', t('common.cancel'), 'tbtn');
    cancel.type = 'button';
    cancel.onclick = () => { form.remove(); button.focus(); };
    form.append(day, time, apply, cancel);
    form.onsubmit = e => {
      e.preventDefault();
      if (day.value !== (scene.storyDate || '') || time.value !== (scene.storyTime || '')) {
        scene.storyDate = day.value;
        scene.storyTime = time.value;
        scene.modifiedAt = new Date().toISOString();
        markDirty();
        if (scene.id === currentSceneId) updateSceneMeta();
      }
      draw(scene);
    };
    row.append(form);
    day.focus();
  }

  function draw(focus) {
    list.replaceChildren();
    const shown = entries.filter(({ scene }) => (!people.value || scene.povCharacter === people.value) &&
      (!places.value || scene.location === places.value));
    const dated = shown.filter(({ scene }) => scene.storyDate).length;
    summary.textContent = t('timeline.summary', { n: shown.length, dated });
    if (!shown.length) list.append(element('p', t('timeline.empty'), 'view-hint'));
    let previous, active;
    const story = order.value === 'story';
    for (const { chapter, scene } of story ? chronology(shown) : shown) {
      const day = scene.storyDate;
      const date = day && fmtDate(day + 'T12:00:00', { day: 'numeric', month: 'long', year: 'numeric' });
      const group = story ? day || 'undated' : chapter;
      if (group !== previous) {
        list.append(element('h3', story ? date || t('timeline.undated') : chapter.title, 'time-heading'));
        previous = group;
      }
      const row = element('div', null, 'time-row');
      row.style.setProperty('--dot', statusMeta(scene.status)[2]);
      const open = element('button', null, 'time-entry');
      const when = element('span', null, 'time-label');
      if (!story) when.append(element('small', date || t('timeline.undated')));
      when.append(scene.storyTime || timeLabel(scene.timeOfDay));
      const info = element('span', null, 'time-info');
      info.append(element('strong', scene.title));
      const detail = [story && chapter.title, names.get(scene.povCharacter), locations.get(scene.location)].filter(Boolean);
      if (detail.length) info.append(element('small', detail.join(' · ')));
      if (scene.synopsis) info.append(element('span', scene.synopsis));
      open.append(when, info);
      open.onclick = () => jump(scene);
      const pencil = tool('timeline.edit', 'pencil', () => edit(row, scene, pencil));
      pencil.setAttribute('aria-label', pencil.title + ' · ' + scene.title);
      row.append(open, pencil);
      if (scene.id === currentSceneId) row.classList.add('current');
      if (scene === focus) active = pencil;
      list.append(row);
    }
    if (active) {
      active.focus();
      active.scrollIntoView({ block: 'nearest' });
    }
  }
  order.onchange = people.onchange = places.onchange = () => draw();
  draw();
}

function analysis({ body, footer, entries, jump }) {
  const scope = control('analysisScope', 'analysis.scope', [
    ['scene', t('studio.scene')], ['chapter', t('studio.chapter')], ['book', t('analysis.book')]
  ]);
  const bar = element('div', null, 'view-tools');
  const name = element('span');
  bar.append(scope, name);
  const report = element('div', null, 'analysis-report');
  body.append(bar, report);
  footer.append(element('small', t('analysis.hint')));
  function draw() {
    report.replaceChildren();
    const rows = entries.filter(({ scene, chapter }) => scope.value === 'book' ||
      (scope.value === 'chapter' ? chapter === currentChapter() : scene.id === currentSceneId));
    name.textContent = scope.value === 'book' ? novel.title :
      scope.value === 'chapter' ? currentChapter().title : rows[0].scene.title;
    function* passages() {
      for (const { scene } of rows) {
        const runs = textRuns(parseInert(scene.content));
        for (const [runIndex, run] of runs.entries()) yield { scene, runIndex, text: run.text };
      }
    }
    const result = analyze(passages());
    const stats = element('div', null, 'analysis-stats');
    for (const [label, value] of [
      ['analysis.words', result.words], ['analysis.unique', result.unique],
      ['analysis.sentences', result.sentences],
      ['analysis.mean', result.sentences ? Math.round(result.words * 10 / result.sentences) / 10 : 0]
    ]) {
      const metric = element('div');
      metric.append(element('small', t(label)), element('strong', fmtNumber(value)));
      stats.append(metric);
    }
    report.append(stats);
    if (!result.words) { report.append(element('p', t('analysis.empty'), 'view-hint')); return; }
    report.append(element('h3', t('analysis.frequent')));
    const chips = element('div', null, 'word-chips');
    for (const hit of result.frequent) {
      const button = element('button', hit.word);
      button.append(element('b', fmtNumber(hit.count)));
      button.onclick = () => jump(hit.scene, hit);
      chips.append(button);
    }
    if (!result.frequent.length) chips.append(element('small', t('analysis.none')));
    report.append(chips);
    function findings(label, items, count) {
      report.append(element('h3', t(label) + ' · ' + fmtNumber(count)));
      if (!count) report.append(element('small', t('analysis.none')));
      for (const hit of items) {
        const button = element('button', null, 'analysis-hit');
        const title = hit.scene.title + (hit.count ? ' · ' + t('cork.wordCount', { n: hit.count }) : '');
        button.append(element('small', title), element('span', hit.text));
        button.onclick = () => jump(hit.scene, hit);
        report.append(button);
      }
      if (items.length < count) report.append(element('small', t('analysis.limit')));
    }
    findings('analysis.repeats', result.repeated, result.repeats);
    findings('analysis.long', result.lengthy, result.long);
  }
  scope.onchange = draw;
  draw();
}

function reader({ dialog, body, footer, entries, jump }) {
  let index = Math.max(0, entries.findIndex(({ scene }) => scene.id === currentSceneId));
  const select = control('readerScene', 'reader.contents', entries.map(({ chapter, scene }, i) =>
    [String(i), chapter.title + ' · ' + scene.title]));
  const header = dialog.querySelector('header');
  const controls = element('div', null, 'read-size');
  const zoom = step => {
    const fraction = body.scrollTop / Math.max(1, body.scrollHeight - body.clientHeight);
    setSize(size + step);
    body.scrollTop = fraction * (body.scrollHeight - body.clientHeight);
    savePrefs({ ...loadPrefs(), readerSize: size });
  };
  const smaller = tool('reader.smaller', 'A−', () => zoom(-2));
  const larger = tool('reader.larger', 'A+', () => zoom(2));
  controls.append(smaller, larger);
  header.insertBefore(select, header.lastChild);
  header.insertBefore(controls, header.lastChild);
  const page = element('article');
  const chapterName = element('div', null, 'eyebrow');
  const title = element('h1');
  const prose = element('div', null, 'reading-text');
  page.append(chapterName, title, prose);
  body.append(page);
  body.tabIndex = 0;
  body.setAttribute('aria-label', t('reader.title'));
  const prev = tool('studio.prev', 'arrow-left', () => show(index - 1));
  const next = tool('studio.next', 'arrow-right', () => show(index + 1));
  const count = element('span', null, 'read-count');
  const progress = element('progress');
  progress.max = entries.length;
  progress.setAttribute('aria-label', t('reader.progress'));
  const edit = action('readerEdit', 'reader.edit', () => jump(entries[index].scene));
  footer.append(prev, count, next, progress, edit);
  let size;
  function setSize(value) {
    size = Math.max(14, Math.min(34, value));
    smaller.disabled = size <= 14;
    larger.disabled = size >= 34;
    page.style.fontSize = size + 'px';
  }
  function show(i) {
    if (!entries[i]) return;
    index = i;
    const { chapter, scene } = entries[index];
    chapterName.textContent = chapter.title;
    title.textContent = scene.title;
    prose.innerHTML = sanitizeSceneHTML(scene.content);
    if (!prose.textContent.trim() && !prose.querySelector('img')) {
      prose.replaceChildren(element('p', t('reader.empty'), 'view-hint'));
    }
    prev.disabled = i === 0;
    next.disabled = i === entries.length - 1;
    count.textContent = (i + 1) + ' / ' + entries.length;
    progress.value = i + 1;
    select.selectedIndex = i;
    body.scrollTop = 0;
    body.focus({ preventScroll: true });
  }
  select.onchange = () => show(select.selectedIndex);
  dialog.addEventListener('keydown', e => {
    if (e.target === select || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      show(index + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  setSize(Number(loadPrefs().readerSize) || 22);
  show(index);
}

export function init() {
  $('#navTimeline').onclick = () => openView('timeline', 'timeline.title', timeline);
  $('#navAnalysis').onclick = () => openView('analysis', 'analysis.title', analysis);
  $('#navReader').onclick = () => openView('reader', 'reader.title', reader);
}
