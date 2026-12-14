import { $, editor } from './dom.js';
import { t, fmtNumber } from './i18n/index.js';
import { hasTauri, pickPath, invoke } from './bridge.js';
import { novel } from './state.js';
import { newNovel } from './lib/model.js';
import { markDirty } from './dirty.js';
import { forgetSavedHistory, finishTyping } from './history.js';
import { localBackup } from './autosave.js';
import { setCurrentNovel, guardUnsaved, refreshUI, beginFileChange, flushNovel, baseName } from './novel-file.js';
import { manuscript } from './studio.js';
import { comp } from './compile.js';
import { readManuscript, splitManuscript } from './lib/manuscript.js';
import { IMPORT_LIMIT } from './lib/word-archive.js';
import { toast } from './dialogs.js';
import { action, bookDialog, element } from './book-dialog.js';

async function pickSource() {
  if (hasTauri) {
    const path = await pickPath('pick_open', { manuscript: true });
    if (!path) return;
    return { name: baseName(path), bytes: new Uint8Array(await invoke('read_manuscript', { path })) };
  }
  const input = element('input');
  input.type = 'file';
  input.accept = '.docx,.md,.markdown,.txt';
  const file = await new Promise(resolve => {
    input.onchange = () => resolve(input.files[0]);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return;
  if (file.size > IMPORT_LIMIT) throw new RangeError();
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

async function startImport() {
  const valid = beginFileChange();
  try {
    const source = await pickSource();
    if (!source || !valid()) return;
    const data = await readManuscript(source.name, source.bytes);
    if (!valid()) return;
    if (!data.blocks.some(b => b.text.trim() || b.html.includes('<img'))) throw Error('Empty');
    preview(source.name, data, valid);
  } catch (e) {
    console.error(e);
    toast(t(e instanceof RangeError || e === 'too large' ? 'import.limit' : 'import.failed'));
  }
}

function preview(name, { blocks, omitted }, valid) {
  const { body, footer, close } = bookDialog('importDialog', t('import.title'));
  const rule = element('select', null, 'control');
  rule.id = 'importSplit';
  rule.setAttribute('aria-label', t('import.split'));
  for (const key of ['import.auto', 'import.headings', 'import.separators', 'import.single']) {
    rule.add(new Option(t(key), key.slice(7)));
  }
  const controls = element('div', null, 'prose-row');
  controls.append(element('strong', name), rule);
  const summary = element('p', null, 'prose-summary');
  const list = element('div', null, 'prose-list');
  body.append(controls, summary, list);
  if (omitted) body.append(element('p', t('import.omitted', { n: omitted })));
  let chapters;
  function refresh() {
    chapters = splitManuscript(blocks, rule.value);
    const scenes = chapters.flatMap(c => c.scenes);
    summary.textContent = t('import.summary', { chapters: chapters.length, scenes: scenes.length,
      words: fmtNumber(chapters.reduce((sum, c) => sum + c.wordCount, 0)) });
    list.replaceChildren();
    for (const ch of chapters) {
      const row = element('details');
      row.open = chapters.length < 12;
      const title = element('summary', ch.title);
      title.append(element('small', fmtNumber(ch.wordCount)));
      row.append(title);
      for (const sc of ch.scenes) {
        const item = element('div', sc.title);
        item.append(element('small', fmtNumber(sc.wordCount)));
        row.append(item);
      }
      list.append(row);
    }
    for (const button of footer.querySelectorAll('.import-action')) button.disabled = !scenes.length;
  }
  if (novel) footer.append(action('importAppend', 'import.append', () => {
    close();
    if (!valid()) return;
    manuscript();
    flushNovel();
    finishTyping();
    for (const chapter of chapters) {
      chapter.order = novel.chapters.length;
      novel.chapters.push(chapter);
      if (comp) for (const scene of chapter.scenes) comp.items.push({
        id: scene.id, type: 'scene', sceneId: scene.id, chapterId: chapter.id
      });
    }
    refreshUI(chapters[0].scenes[0].id);
    markDirty();
    localBackup();
    editor.focus();
  }, 'tbtn import-action'));
  footer.append(action('importNew', 'import.new', () => {
    close();
    guardUnsaved(() => {
      if (!valid()) return;
      manuscript();
      const book = newNovel(name.replace(/\.[^.]+$/, ''));
      book.chapters = chapters;
      setCurrentNovel(book, null);
      forgetSavedHistory();
      markDirty();
      localBackup();
    }, t('file.discardAndNew'));
  }, 'primary import-action'));
  rule.onchange = refresh;
  refresh();
  rule.focus();
}

export function init() {
  $('#esImport').onclick = $('#btnImport').onclick = startImport;
}
