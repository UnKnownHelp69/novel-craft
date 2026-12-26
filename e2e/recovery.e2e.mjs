import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, serveApp, exposeApp, APP_MODULES } from './support.mjs';

let server, browser;
test.before(async () => {
  browser = await launchChromium();
  server = await serveApp({ csp: true });
});
test.after(async () => {
  await browser?.close();
  await server?.close();
});

async function start(t, init, options = null) {
  const page = await browser.newPage({ locale: 'en-US' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  if (init) await page.addInitScript(init, options);
  await page.goto(server.url);
  await page.evaluate(exposeApp, APP_MODULES);
  return page;
}

function desktop(t, reopenLast = false) {
  return start(t, reopenLast => {
    localStorage.setItem('novelcraft:prefs', JSON.stringify({ reopenLast }));
    window.isTauri = true;
    const callbacks = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: cb => callbacks.push(cb),
      async invoke(cmd, args) {
        if (cmd === 'plugin:event|listen' && args.event === 'book-requested') window.requestBook = callbacks[args.handler - 1];
        if (cmd === 'take_requested_book') return window.nextPath || null;
        if (cmd === 'get_last_file') return new Promise(resolve => { window.resume = resolve; });
        if (cmd === 'read_novel' && window.nextPath) return new Promise(resolve => { window.finishRead = resolve; });
        if (cmd === 'read_novel') return { content: '{"title":"Last"}', revision: 'old' };
        if (cmd === 'list_backups') return [{ name: 'copy', created: 1, size: 40 }];
        if (cmd === 'read_backup') return JSON.stringify(window.backup);
        if (cmd === 'backup_now') window.backedUp = true;
        return null;
      }
    };
  }, reopenLast);
}

test('reopening the last book cannot take over a manuscript opened while its path was pending', async t => {
  const page = await desktop(t, true);
  await page.waitForFunction(() => !!window.resume);
  await page.evaluate(() => app.setCurrentNovel(app.newNovel('Writing'), '/new.novel'));
  await page.fill('#editor', 'A new beginning');
  await page.evaluate(() => window.resume('/last.novel'));
  assert.equal(await page.textContent('#editor'), 'A new beginning');
  assert.equal(await page.evaluate(() => app.currentFilePath), '/new.novel');
  assert.equal(await page.evaluate(() => app.dirty), true);
});

test('a late OS open cancels destructive confirmations even when two books share IDs', async t => {
  const page = await desktop(t);
  await page.waitForFunction(() => !!window.requestBook);
  await page.evaluate(() => {
    const book = app.newNovel('Original');
    book.characters = [{ id: 'hero', name: 'Eric' }];
    app.setCurrentNovel(book, '/draft.novel');
    window.nextPath = '/copy.novel';
    window.requestBook({});
  });
  await page.waitForFunction(() => !!window.finishRead);
  await page.click('#navPeople');
  await page.click('#charList .entity-head');
  await page.click('#charList .entity-del');
  assert.match(await page.textContent('#modalBody'), /Eric/);
  await page.evaluate(() => {
    const copy = app.newNovel('Copy');
    copy.characters = [{ id: 'hero', name: 'New Eric' }];
    window.finishRead({ content: JSON.stringify(copy), revision: 'copy' });
  });
  await page.waitForFunction(() => app.currentFilePath === '/copy.novel');
  assert.equal(await page.isVisible('#modalOverlay'), false);
  // Even a queued click must not run the old callback.
  await page.evaluate(() => document.getElementById('modalOk').click());
  assert.equal(await page.evaluate(() => app.novel.characters[0]?.name), 'New Eric');
  assert.equal(await page.evaluate(() => app.dirty), false);
});

for (const [problem, chapter] of [
  ['non-text content', { scenes: [{ content: false }] }],
  ['missing scene text', { scenes: [{ markdownContent: 'Keep my draft' }] }],
  ['missing chapter text', {}]
]) test('backup cannot replace the current book with ' + problem, async t => {
  const page = await desktop(t);
  await page.evaluate(chapter => {
    window.backup = { title: 'Invalid', chapters: [chapter] };
    app.setCurrentNovel(app.newNovel('Original'), '/draft.novel');
    return app.openBackups();
  }, chapter);
  await page.click('#backupList button');
  await page.waitForSelector('#toastHost .toast');
  assert.equal(await page.evaluate(() => app.novel.title), 'Original');
  assert.equal(await page.evaluate(() => app.dirty), false);
  assert.equal(await page.evaluate(() => !!window.backedUp), false);
});

for (const [problem, chapter] of [
  ['damaged scene list', { scenes: 'unreadable' }],
  ['missing scene text', { scenes: [{ markdownContent: 'Keep my draft' }] }],
  ['missing chapter text', {}]
]) test('recovery protects a copy with ' + problem, async t => {
  const raw = JSON.stringify({ novel: { title: 'Book', chapters: [chapter] }, path: '/draft.novel' });
  const page = await start(t, text => localStorage.setItem('novelcraft:autosave', text), raw);
  await page.click('#modalOk');
  assert.equal(await page.evaluate(() => app.novel), null);
  await page.evaluate(() => {
    app.setCurrentNovel(app.newNovel('Next'), null);
    app.localBackup();
    app.clearBackup();
  });
  assert.equal(await page.evaluate(() => localStorage.getItem('novelcraft:autosave')), raw);
});

test('opening a legacy outline works but missing HTML must never erase a Markdown draft', async t => {
  const page = await start(t);
  const open = chapter => page.evaluate(chapter => app.openBrowserFile(new File([
    JSON.stringify({ title: chapter.title, chapters: [chapter] })
  ], 'book.novel')), chapter);
  await open({ title: 'Outline', scenes: [{ title: 'Empty scene' }] });
  assert.equal(await page.evaluate(() => app.novel.title), 'Outline');
  await open({ title: 'Broken', scenes: [{ markdownContent: 'Keep my draft' }] });
  assert.equal(await page.evaluate(() => app.novel.title), 'Outline');
  await open({ title: 'Legacy', content: 'Old prose' });
  assert.equal(await page.textContent('#editor'), 'Old prose');
});

test('deleting a snapshot in a duplicate leaves both original and sibling history intact', async t => {
  const page = await start(t);
  await page.evaluate(() => {
    const n = app.newNovel('Draft');
    const scene = n.chapters[0].scenes[0];
    scene.content = '<p>Three words now</p>';
    scene.versions = [{ name: 'First', content: '<p>One</p>' }];
    app.setCurrentNovel(n, null);
    app.duplicateScene(app.currentSceneId);
    app.duplicateChapter(app.currentChapterId);
    app.selectScene(app.novel.chapters[1].scenes[1].id);
  });
  await page.click('#sceneVersions');
  await page.click('#versionRemove');
  assert.deepEqual(await page.evaluate(() => app.novel.chapters.flatMap(c => c.scenes.map(s => s.versions.length))),
    [1, 1, 1, 0]);
});

test('scene history shows the selected word delta and full restore remains undoable', async t => {
  const page = await start(t);
  await page.evaluate(() => {
    const book = app.newNovel('Draft');
    const scene = book.chapters[0].scenes[0];
    scene.content = '<p>Three <b>words</b> now</p>';
    scene.versions = [{ name: 'First', content: '<p>One</p>' }, { name: 'Second', content: '<p>A much longer version</p>' }];
    app.setCurrentNovel(book, null);
  });
  await page.click('#sceneVersions');
  assert.match(await page.textContent('#versions .prose-list .prose-summary'), /\+2\b/);
  await page.selectOption('#versionPicker', { index: 1 });
  assert.match(await page.textContent('#versions .prose-list .prose-summary'), /-1\b/);
  await page.click('#versionRestore');
  assert.equal(await page.textContent('#editor'), 'A much longer version');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('#editor'), 'Three words now');
  assert.equal(await page.textContent('#editor b'), 'words');
});

test('declining recovery and visiting a clean book preserves the pending recovery copy', async t => {
  const raw = JSON.stringify({ novel: { title: 'Unfinished', chapters: [{ content: 'Keep me' }] } });
  const page = await start(t, text => localStorage.setItem('novelcraft:autosave', text), raw);
  await page.click('#modalCancel');
  await page.evaluate(() => app.setCurrentNovel(app.newNovel('Just reading'), null, true));
  await page.click('#fileButton');
  await page.click('#homeButton');
  assert.equal(await page.evaluate(() => localStorage.getItem('novelcraft:autosave')), raw);
  await page.evaluate(() => {
    app.setCurrentNovel(app.newNovel('Next'), null);
    app.localBackup();
  });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('novelcraft:autosave')).novel.title), 'Next');
  await page.evaluate(() => app.clearBackup());
  assert.equal(await page.evaluate(() => localStorage.getItem('novelcraft:autosave')), null);
});
