/* Desktop regression suite: the real Tauri app (WebKitGTK + the Rust backend) driven over
 * WebDriver through tauri-driver. Linux only. Run with `npm run test:desktop` after a debug
 * build (`npx tauri build --debug --no-bundle`), under a display (CI uses xvfb-run).
 *
 * Needs on PATH: tauri-driver (`cargo install tauri-driver --locked`), WebKitWebDriver
 * (package webkit2gtk-driver) and, for the file-dialog check, xdotool.
 * NOVELCRAFT_BIN overrides the app binary (default: src-tauri/target/debug/novelcraft).
 *
 * The app runs with XDG_CONFIG_HOME and XDG_DATA_HOME pointed at a temporary directory, so the
 * developer's own recent-files list, window state and backups are never touched. The backup
 * interval is an hour (NOVELCRAFT_BACKUP_INTERVAL_SECS) so no timing can sneak in a second one.
 */
import test from 'node:test';
import { writingProbe } from './writing-probe.mjs';
import { wordFixture } from './docx-fixture.mjs';
import assert from 'node:assert';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, craftedNovel, exposeApp, APP_MODULES } from './support.mjs';

const BIN = process.env.NOVELCRAFT_BIN || join(ROOT, 'src-tauri', 'target', 'debug', 'novelcraft');
const has = cmd => { try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = process.platform !== 'linux' ? 'Linux only'
  : !existsSync(BIN) ? `no app binary at ${BIN} — run \`npx tauri build --debug --no-bundle\``
  : !has('tauri-driver') ? 'tauri-driver is not installed'
  : !process.env.DISPLAY ? 'no DISPLAY — run under xvfb-run'
  : false;

const sleep = ms => new Promise(r => setTimeout(r, ms));
/* Visible native Save dialogs (GTK file choosers titled "Save…"). */
const saveDialogs = () => {
  try { return execFileSync('xdotool', ['search', '--onlyvisible', '--name', '^Save'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).length; }
  catch { return 0; }   // xdotool exits 1 when nothing matches
};
const WORK = mkdtempSync(join(tmpdir(), 'novelcraft-desktop-'));
const CONFIG = join(WORK, 'config');
const APP_CONFIG = join(CONFIG, 'com.novelcraft.desktop');
const DATA = join(WORK, 'data');
const CRAFTED = join(WORK, 'crafted.novel');
const CRAFTED_JSON = JSON.stringify(craftedNovel(), null, 2);
const BACKUPS = join(DATA, 'com.novelcraft.desktop', 'backups');
const PICKED = join(WORK, 'picked.novel');
const STALE = join(WORK, 'stale.novel');      // in the recent list at launch, dropped from it later
const ORPHAN = join(WORK, 'orphan.novel');    // where a recovery backup claims the novel lived
const smallNovel = title => JSON.stringify({ title, chapters: [{ title: 'C', scenes: [{ title: 'S', content: `<p>${title}</p>` }] }] });
// tauri-driver listens on PORT and starts WebKitWebDriver on NATIVE_PORT. Both are explicit
// and disjoint (the native default, 4445, would collide with a PORT drawn near it).
const PORT = 5000 + Math.floor(Math.random() * 1000);
const NATIVE_PORT = PORT + 1000;

let driver, session;

/* Minimal WebDriver client (tauri-driver speaks plain W3C WebDriver). */
async function wd(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90000)   // a wedged driver fails the test instead of hanging the job
  });
  const json = await res.json();
  if (json.value && json.value.error) throw new Error(`${json.value.error}: ${json.value.message}`);
  return json.value;
}
const exec = (script, args = []) => wd('POST', `/session/${session}/execute/sync`, { script, args });
const execAsync = (script, args = []) => wd('POST', `/session/${session}/execute/async`, { script, args });
const invoke = (cmd, args) => execAsync(`const done = arguments[arguments.length - 1];
  app.invoke(arguments[0], arguments[1]).then(v => done({ ok: true, v }), e => done({ ok: false, e: String(e) }));`, [cmd, args]);

/* (Re)start the app in a fresh WebDriver session. Each native file-dialog test gets its own
   app process: under Xvfb (no window manager) GTK file dialogs opened one after another in
   the same process are unreliable — the dialog plugin's own `open` command behaves the same
   way — so a dialog is only ever the first one its process shows. */
async function startApp(args = []) {
  if (session) { await wd('DELETE', `/session/${session}`).catch(() => {}); session = null; }
  const created = await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: BIN, args } } } });
  session = created.sessionId;
  assert.equal(await exec('return typeof window.__TAURI__'), 'undefined');
  await sleep(2500);   // startup: recent menu, recovery check, last-file load
  await execAsync(`const done = arguments[arguments.length - 1]; (${exposeApp})(arguments[0]).then(() => done(1));`, [APP_MODULES]);
}

test.before(async () => {
  if (skip) return;
  mkdirSync(APP_CONFIG, { recursive: true });
  writeFileSync(CRAFTED, CRAFTED_JSON);
  writeFileSync(PICKED, smallNovel('Picked'));
  writeFileSync(STALE, smallNovel('Stale'));
  writeFileSync(ORPHAN, smallNovel('Orphan on disk'));
  // The crafted file is a "recent" file: opened in an earlier session, so it may be read/written.
  writeFileSync(join(APP_CONFIG, 'recent.json'), JSON.stringify([CRAFTED, STALE]));
  // A crash backup whose path the user never opened in the app (not recent, not last file).
  writeFileSync(join(APP_CONFIG, 'working.novel'), JSON.stringify({ ts: 1, path: ORPHAN, novel: JSON.parse(smallNovel('Recovered')) }));
  driver = spawn('tauri-driver', ['--port', String(PORT), '--native-port', String(NATIVE_PORT)], {
    env: { ...process.env, XDG_CONFIG_HOME: CONFIG, XDG_DATA_HOME: DATA, NOVELCRAFT_BACKUP_INTERVAL_SECS: '3600' }, stdio: 'ignore'
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/status`, { signal: AbortSignal.timeout(2000) }); break; } catch { await sleep(200); }
  }
  await startApp();
  await exec(`window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective));`);
});

test.after(async () => {
  if (session) await wd('DELETE', `/session/${session}`).catch(() => {});
  if (driver) driver.kill();
});

test('a backup whose file this session may not write is restored as unsaved', { skip }, async () => {
  // startup shows the recovery prompt; accept it
  await exec(`document.getElementById('modalOk').click();`);
  await sleep(1500);
  const st = await exec(`return { title: app.novel && app.novel.title, path: app.currentFilePath, indicator: document.getElementById('saveIndicator').textContent, dirty: app.dirty };`);
  assert.strictEqual(st.title, 'Recovered');
  assert.strictEqual(st.path, null, 'the remembered path must be dropped, not kept as an unwritable target');
  assert.strictEqual(st.indicator, 'Unsaved');
  assert.strictEqual(st.dirty, true);
  assert.match(readFileSync(ORPHAN, 'utf8'), /Orphan on disk/, 'the orphan file is untouched');
});

test('the backend refuses paths that were never chosen in a dialog', { skip }, async () => {
  const outside = join(WORK, 'planted.txt');
  for (const [cmd, args] of [
    ['write_text', { path: outside, content: 'x' }],
    ['write_binary', { path: outside, base64: 'aGk=' }],
    ['read_text', { path: '/etc/hostname' }],
    ['add_recent_file', { path: outside }],
    ['set_last_file', { path: outside }],
    ['save_novel', { path: outside, content: 'x' }],
    ['backup_now', { path: outside }],
    ['list_backups', { path: '/etc/hostname' }],
    ['read_backup', { path: outside, name: '1.novel' }]
  ]) {
    const r = await invoke(cmd, args);
    assert.strictEqual(r.ok, false, `${cmd} must be refused`);
    assert.match(r.e, /access denied/, cmd);
  }
  assert.strictEqual(existsSync(outside), false, 'nothing may be written');
  const recent = await invoke('read_text', { path: CRAFTED });
  assert.strictEqual(recent.ok, true, 'a recent file stays readable: ' + recent.e);
});

test('Open Recent entries from launch stay openable after the recent list moves on', { skip }, async () => {
  // The native menu was built from [CRAFTED, STALE]; newer files push STALE out of recent.json.
  writeFileSync(join(APP_CONFIG, 'recent.json'), JSON.stringify([CRAFTED]));
  const r = await invoke('read_text', { path: STALE });
  assert.strictEqual(r.ok, true, 'a path shown in the launch-time menu must stay readable: ' + r.e);
});

test('a crafted .novel opens without running its script', { skip }, async () => {
  await execAsync(`const done = arguments[arguments.length - 1]; app.loadFromPath(arguments[0]).then(() => done(1));`, [CRAFTED]);
  await sleep(1000);
  await exec(`document.querySelectorAll('.accordion').forEach(a => a.classList.add('open'));
    app.openNoteCard('n1');
    app.openCompile(); app.loadPreset(app.novel.settings.compilationPresets[0].id); document.getElementById('compPreviewBtn').click(); app.closeCompile();
    app.openGraph(); app.openCharPanel(app.novel.characters[0]); app.closeGraph();`);
  await sleep(1000);
  const st = await exec(`return { pwn: window.__pwn || null, title: document.title, editor: document.getElementById('editor').innerHTML };`);
  assert.strictEqual(st.pwn, null, 'payloads ran: ' + JSON.stringify(st.pwn));
  assert.strictEqual(st.title, 'NovelCraft · Crafted');
  assert.doesNotMatch(st.editor, /onerror|<svg|<script|<style|<iframe|javascript:/i);
});

test('CSP blocks inline handlers but the app keeps working under it', { skip }, async () => {
  await exec(`const d = document.createElement('div'); d.innerHTML = '<img src="data:," onerror="window.__cspBypass = 1">'; document.body.appendChild(d);`);
  await sleep(800);
  const st = await exec(`return {
    bypass: window.__cspBypass || null, violations: window.__csp,
    rules: (document.getElementById('noteHiliteStyles').sheet || { cssRules: [] }).cssRules.length,
    attr: getComputedStyle(document.querySelector('.ts-status')).getPropertyValue('--sc').trim()
  };`);
  assert.strictEqual(st.bypass, null, 'an inline handler ran');
  assert.ok(st.violations.some(v => v.startsWith('script-src')), 'the blocked handler should be reported');
  assert.ok(st.rules > 0, 'injected <style> rules must still apply');
  assert.notStrictEqual(st.attr, '', 'style attributes must still apply');
  const glyphs = await execAsync(`const done = arguments[arguments.length - 1]; app.loadPdfFont('Regular').then(f => done(f.byteLength), e => done('ERR ' + e.message));`);
  assert.ok(typeof glyphs === 'number' && glyphs > 0, 'PDF font fetch (connect-src): ' + glyphs);
});

test('the updater installs only what its own check found', { skip }, async () => {
  // The frontend cannot point install_update at a download of its own: it installs the update the
  // last check_update found (verified against the public key in tauri.conf.json), or nothing.
  const r = await invoke('install_update');
  assert.deepStrictEqual({ ok: r.ok, e: r.e }, { ok: false, e: 'no update to install' });
});

test('switching the interface language rebuilds the native menu', { skip }, async () => {
  const r = await invoke('set_menu_labels', { labels: { file: 'Файл', save: 'Сохранить', recent_none: 'Нет недавних файлов' } });
  assert.strictEqual(r.ok, true, 'set_menu_labels: ' + r.e);
  // through the app: Russian, then back to English, with no errors on the way
  await exec(`const sel = document.getElementById('uiLanguage'); sel.value = 'ru'; sel.dispatchEvent(new Event('change'));`);
  await sleep(500);
  assert.strictEqual(await exec(`return document.querySelector('[data-i18n="ui.settings.language"]').textContent;`), 'Язык интерфейса');
  await exec(`const sel = document.getElementById('uiLanguage'); sel.value = 'en'; sel.dispatchEvent(new Event('change'));`);
  await sleep(500);
  assert.strictEqual(await exec(`return document.querySelector('[data-i18n="ui.settings.language"]').textContent;`), 'Interface language');
});

test('Ctrl+S on a Russian layout saves to the open file', { skip }, async () => {
  await exec(`const ed = document.getElementById('editor'); ed.focus();
    getSelection().selectAllChildren(ed); getSelection().collapseToEnd();
    document.execCommand('insertText', false, ' Добавлено');`);
  await sleep(300);
  await exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ы', code: 'KeyS', ctrlKey: true, bubbles: true }));`);
  await sleep(1500);
  const saved = JSON.parse(readFileSync(CRAFTED, 'utf8'));
  assert.match(saved.chapters[0].scenes[0].content, /Добавлено/);
  assert.doesNotMatch(saved.chapters[0].scenes[0].content, /onerror/, 'the saved file is the sanitized one');
  assert.strictEqual(await exec(`return document.getElementById('saveIndicator').textContent`), 'Saved');
});

test('a save keeps the version it replaces; Restore from Backup brings one back, sanitized', { skip }, async () => {
  // The Ctrl+S above (or an autosave before it) was the first save of CRAFTED: the file as it
  // was is now a backup, byte for byte.
  let list = (await invoke('list_backups', { path: CRAFTED })).v;
  assert.strictEqual(list.length, 1, JSON.stringify(list));
  assert.strictEqual((await invoke('read_backup', { path: CRAFTED, name: list[0].name })).v, CRAFTED_JSON);
  // Another save inside the interval takes none. The edit and the save run in one task, so the
  // 30 s autosave cannot slip in between.
  assert.strictEqual(await execAsync(`const done = arguments[arguments.length - 1];
    const ed = document.getElementById('editor'); ed.focus();
    getSelection().selectAllChildren(ed); getSelection().collapseToEnd();
    document.execCommand('insertText', false, ' Вторая правка');
    app.doSave().then(done);`), true);
  assert.match(readFileSync(CRAFTED, 'utf8'), /Вторая правка/);
  assert.strictEqual((await invoke('list_backups', { path: CRAFTED })).v.length, 1, 'at most one backup per interval');

  // Restore the original through the dialog. It is the crafted file: it must load sanitized,
  // and the file as it is now must be backed up first even inside the interval.
  await execAsync(`const done = arguments[arguments.length - 1]; app.openBackups().then(() => done(1));`);
  assert.strictEqual(await exec(`return document.querySelectorAll('#backupOverlay:not(.hidden) .backup-row').length;`), 1);
  await exec(`document.querySelector('#backupList .backup-row button').click();`);
  await sleep(1500);
  const st = await exec(`return { text: document.getElementById('editor').textContent, html: document.getElementById('editor').innerHTML,
    dirty: app.dirty, path: app.currentFilePath, open: !document.getElementById('backupOverlay').classList.contains('hidden'), pwn: window.__pwn || null };`);
  assert.match(st.text, /Привет/);
  assert.doesNotMatch(st.text, /Добавлено|Вторая правка/);
  assert.doesNotMatch(st.html, /onerror|<svg|<script|<style|<iframe|javascript:/i);
  assert.deepStrictEqual({ path: st.path, open: st.open, pwn: st.pwn }, { path: CRAFTED, open: false, pwn: null });
  const disk = readFileSync(CRAFTED, 'utf8');
  assert.ok(st.dirty ? /Вторая правка/.test(disk) : !/Вторая правка/.test(disk),
    'the restored version is unsaved until a save (or the autosave) writes it');
  list = (await invoke('list_backups', { path: CRAFTED })).v;
  assert.strictEqual(list.length, 2, 'the version on disk was backed up before the restore');
  assert.match((await invoke('read_backup', { path: CRAFTED, name: list[0].name })).v, /Вторая правка/);

  // A backup name is a file name in that file's backup folder, nothing else. Each of these
  // points at a real file the session was never given.
  const [hash] = readdirSync(BACKUPS);
  const names = [ORPHAN, '../../../../orphan.novel', '../../../../config/com.novelcraft.desktop/recent.json', 'source.txt'];
  for (const name of names) {
    assert.ok(existsSync(name.startsWith('/') ? name : join(BACKUPS, hash, name)), `fixture: ${name} exists`);
    const r = await invoke('read_backup', { path: CRAFTED, name });
    assert.strictEqual(r.ok, false, `read_backup must refuse ${name}`);
    assert.match(r.e, /not a backup/, name);
  }
});

test('while a file dialog is open the window is shielded and the work stays unsaved', { skip: skip || (!has('xdotool') && 'xdotool is not installed') }, async () => {
  await startApp();
  await exec(`if (!document.getElementById('modalOverlay').classList.contains('hidden')) document.getElementById('modalCancel').click();
    app.setCurrentNovel(app.newNovel('Shield'), null);`);
  await sleep(300);
  await exec(`document.getElementById('editor').focus(); document.execCommand('insertText', false, ' правка');`);
  await sleep(300);
  await exec(`window.__saveAs = app.doSave(true);`);   // opens the native Save dialog
  await sleep(2500);
  const during = await exec(`const b = document.getElementById('toggleLeft').getBoundingClientRect();
    return { shield: document.body.classList.contains('native-dialog'), dirty: app.dirty,
      overlay: getComputedStyle(document.body, '::after').position,
      hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2).tagName };`);
  assert.deepStrictEqual(during, { shield: true, dirty: true, overlay: 'fixed', hit: 'BODY' },
    'shielded (clicks land on the overlay), and nothing counts as saved yet');
  // keyboard and close attempts behind the dialog are ignored: the keystroke never reaches
  // the shortcut handler (or any other listener), so no second save starts. A second save of
  // this never-saved novel would open a second Save dialog, so the dialogs are counted.
  await exec(`window.__reached = false; document.addEventListener('keydown', () => { window.__reached = true; });
    document.getElementById('editor').dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true }));
    app.requestClose();`);
  await sleep(1500);
  const still = await exec(`return { reached: window.__reached,
    closePrompt: !document.getElementById('closeOverlay').classList.contains('hidden'), dirty: app.dirty };`);
  still.saveDialogs = saveDialogs();
  assert.deepStrictEqual(still, { reached: false, closePrompt: false, dirty: true, saveDialogs: 1 });
  execFileSync('sh', ['-c', 'xdotool search --sync --onlyvisible --name "Save" windowfocus --sync key Escape'], { timeout: 20000 });
  await sleep(1000);
  const after = await exec(`return { shield: document.body.classList.contains('native-dialog'), dirty: app.dirty, indicator: document.getElementById('saveIndicator').textContent };`);
  assert.deepStrictEqual(after, { shield: false, dirty: true, indicator: 'Unsaved' });
});

test('the Open dialog runs off the main thread and grants the picked file', { skip: skip || (!has('xdotool') && 'xdotool is not installed') }, async () => {
  await startApp();
  const pending = invoke('pick_open');
  await sleep(2500);
  // GTK file chooser: Ctrl+L opens the location field; type the path and confirm.
  execFileSync('sh', ['-c', `xdotool search --sync --onlyvisible --name "Open" windowfocus --sync key --clearmodifiers ctrl+l;
    sleep 0.5; xdotool type --delay 20 '${PICKED}'; sleep 0.5; xdotool key Return`], { timeout: 20000 });
  const picked = await Promise.race([pending, sleep(20000).then(() => ({ ok: false, e: 'timed out — the dialog froze the app?' }))]);
  assert.strictEqual(picked.ok, true, picked.e);
  assert.strictEqual(picked.v, PICKED);
  const read = await invoke('read_text', { path: picked.v });
  assert.strictEqual(read.ok, true, 'a picked file must be readable: ' + read.e);
  assert.match(read.v, /Picked/);
});

test('import a compressed DOCX through the native picker and WebKit', { skip: skip || (!has('xdotool') && 'xdotool is not installed') }, async () => {
  await startApp();
  const path = join(WORK, 'book.docx');
  writeFileSync(path, wordFixture());
  await exec(`if (!document.getElementById('modalOverlay').classList.contains('hidden')) document.getElementById('modalCancel').click();
    document.getElementById('btnImport').click();`);
  await sleep(2500);
  execFileSync('sh', ['-c', `xdotool search --sync --onlyvisible --name "Open" windowfocus --sync key --clearmodifiers ctrl+l;
    sleep 0.5; xdotool type --delay 20 '${path}'; sleep 0.5; xdotool key Return`], { timeout: 20000 });
  for (let i = 0; i < 40 && !await exec("return !!document.querySelector('#importNew')"); i++) await sleep(200);
  assert.match(await exec("return document.querySelector('#importDialog summary')?.textContent || ''"), /Остров/);
  await exec("document.getElementById('importNew').click()");
  await sleep(300);
  assert.equal(await exec("return document.querySelector('#editor b')?.textContent"), 'Берег');
  assert.equal(readFileSync(path).equals(wordFixture()), true);
});

test('Export PNG saves the map to a path chosen in the system dialog', { skip: skip || (!has('xdotool') && 'xdotool is not installed') }, async () => {
  await startApp();
  const destination = join(WORK, 'chosen-map.png');
  await exec(`if (!document.getElementById('modalOverlay').classList.contains('hidden')) document.getElementById('modalCancel').click();
    app.setCurrentNovel(app.newNovel('Islands'), null);
    document.getElementById('navMap').click();`);
  await sleep(500);
  await exec("document.getElementById('mapExport').click();");
  execFileSync('xdotool', ['search', '--sync', '--onlyvisible', '--name', '^Save', 'windowfocus', '--sync'], { timeout: 15000 });
  await sleep(800);
  execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+a']);
  execFileSync('xdotool', ['type', '--delay', '20', destination]);
  await sleep(500);
  execFileSync('xdotool', ['key', 'Return']);
  for (let i = 0; i < 50 && !existsSync(destination); i++) await sleep(200);
  assert.ok(existsSync(destination), 'saved at the chosen path');
  assert.strictEqual(readFileSync(destination).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('desktop workspace: themes and goal preference, scene picker and pin editor work in WebKit', { skip }, async () => {
  await startApp();
  const result = await exec(`
    const el = id => document.getElementById(id);
    if (!el('modalOverlay').classList.contains('hidden')) el('modalCancel').click();
    const book = app.newNovel('Islands');
    book.locations.push({ id: 'shore', name: 'Shore', type: 'natural' });
    app.setCurrentNovel(book, null);
    el('fileButton').click();
    el('fileSettings').click();
    const themes = Array.from(el('themeChoices').children, b => {
      b.click();
      return document.documentElement.dataset.theme;
    });
    el('showGoal').click();
    el('preferencesClose').click();
    el('metaLoc').click();
    el('sceneChoices').lastElementChild.click();
    el('navMap').click();
    document.querySelector('.mlr-name').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    el('pinSwatches').firstElementChild.click();
    el('pinSave').click();
    return { themes, hideGoal: el('goalsButton').hidden, scene: el('sideLoc').textContent,
      pin: app.novel.locations[0].pinColor, placed: !!app.novel.settings.worldMap.locations.shore };
  `);
  assert.ok(result.themes.includes('rose') && result.themes.includes('graphite'));
  assert.strictEqual(result.hideGoal, true);
  assert.strictEqual(result.scene, 'Shore');
  assert.strictEqual(result.pin, '#4a90d9');
  assert.strictEqual(result.placed, false);
});

test('desktop detects external edits on focus and save, protects both versions and pauses autosave', { skip }, async () => {
  await startApp();
  const path = CRAFTED;
  const call = (code) => execAsync('const done = arguments[arguments.length - 1]; (' + code + ').then(done, e => done(String(e)));');
  async function until(code) {
    for (let i = 0; i < 80; i++) {
      if (await exec('return !!(' + code + ')')) return;
      await sleep(60);
    }
    assert.fail('Timed out waiting for ' + code);
  }
  writeFileSync(path, smallNovel('Base'));
  assert.equal(await call('app.loadFromPath(' + JSON.stringify(path) + ')'), true);
  for (const [cmd, payload] of [['write_text', { content: 'export' }], ['write_binary', { base64: 'aGk=' }]]) {
    assert.equal((await invoke(cmd, { path, ...payload })).ok, false);
  }
  writeFileSync(path, smallNovel('Disk'));
  await exec("window.dispatchEvent(new Event('focus'))");
  await until("document.querySelector('dialog[open] #conflictReload')");
  assert.equal(await exec('return !!document.querySelector("#conflictKeep")'), false);
  await exec('document.getElementById("conflictReload").click()');
  await until("app.novel.title === 'Disk' && !document.querySelector('dialog')");
  await exec("app.novel.title = 'Local'; app.markDirty()");
  writeFileSync(path, smallNovel('Remote'));
  assert.equal(await call('app.doSave(false, true)'), false);
  await exec('document.getElementById("conflictCancel").click()');
  await until("!document.querySelector('dialog')");
  assert.equal(await call('app.doSave(false, true)'), false);
  assert.equal(readFileSync(path, 'utf8'), smallNovel('Remote'));
  assert.equal(await exec('return !!app.diskConflict && app.dirty'), true);
  assert.equal(await call('app.doSave()'), false);
  writeFileSync(path, smallNovel('Changed again'));
  await exec('document.getElementById("conflictKeep").click()');
  await until("document.querySelector('dialog[open] #conflictKeep')");
  assert.equal(readFileSync(path, 'utf8'), smallNovel('Changed again'));
  await exec('document.querySelector("dialog[open] #conflictKeep").click()');
  await until("!app.dirty && !app.diskConflict");
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).title, 'Local');
  await exec("app.novel.title = 'Draft'; app.markDirty()");
  writeFileSync(path, smallNovel('Cloud'));
  assert.equal(await call('app.doSave()'), false);
  await exec('document.querySelector("dialog[open] #conflictReload").click()');
  await until("app.novel.title === 'Cloud' && !app.dirty");
  const backups = [];
  for (const { name } of (await invoke('list_backups', { path })).v) {
    backups.push(JSON.parse((await invoke('read_backup', { path, name })).v).title);
  }
  assert.ok(backups.includes('Changed again') && backups.includes('Draft'), JSON.stringify(backups));
  writeFileSync(path, 'null');
  assert.equal(await call('app.loadFromPath(' + JSON.stringify(path) + ')'), false);
  assert.equal(await exec('return app.novel.title'), 'Cloud');
});

test('a recovered snapshot cannot silently overwrite a newer disk revision', { skip }, async () => {
  writeFileSync(CRAFTED, smallNovel('Updated on disk'));
  writeFileSync(join(APP_CONFIG, 'working.novel'), JSON.stringify({
    ts: Date.now(), path: CRAFTED, revision: 'previous', novel: JSON.parse(smallNovel('Recovered draft'))
  }));
  await startApp();
  await exec('document.getElementById("modalOk").click()');
  for (let i = 0; i < 50 && !await exec('return app.dirty'); i++) await sleep(60);
  assert.equal(await exec('return app.novel?.title'), 'Recovered draft');
  assert.equal(await execAsync('app.doSave(false, true).then(arguments[arguments.length - 1])'), false);
  assert.equal(await exec('return !!document.querySelector("dialog[open] #conflictCopy")'), true);
  assert.equal(readFileSync(CRAFTED, 'utf8'), smallNovel('Updated on disk'));
});

test('desktop reading, timeline and analysis use the open book without editing its text', { skip }, async () => {
  await startApp();
  const result = await exec(`
    const el = id => document.getElementById(id);
    if (!el('modalOverlay').classList.contains('hidden')) el('modalCancel').click();
    const book = app.newNovel('Islands');
    const scene = book.chapters[0].scenes[0];
    Object.assign(scene, { storyDate: '1901-10-10', storyTime: '15:30', content: '<p>Sea <b>sea</b>.</p>' });
    app.setCurrentNovel(book, null);
    el('navTimeline').click();
    const label = document.querySelector('.time-label').textContent;
    el('timelineClose').click();
    el('navReader').click();
    const text = document.querySelector('.reading-text').textContent;
    const readOnly = !document.querySelector('.reading-text').isContentEditable;
    el('readerClose').click();
    el('navAnalysis').click();
    document.querySelector('.analysis-hit').click();
    return { label, readOnly, text, selected: getSelection().toString(), dirty: app.dirty };`);
  assert.deepEqual(result, { label: '15:30', readOnly: true, text: 'Sea sea.', selected: 'Sea sea', dirty: false });
});

test('desktop opens a chapter alongside a local PDF in the packaged WebView', { skip }, async () => {
  await startApp();
  const result = await execAsync(`const done = arguments[arguments.length - 1];
    (async () => {
      const el = id => document.getElementById(id);
      if (!el('modalOverlay').classList.contains('hidden')) el('modalCancel').click();
      const book = app.newNovel('Desk');
      book.characters = [{ id: 'm', name: 'Maria' }];
      book.chapters[0].scenes.push(app.blankScene(1));
      app.setCurrentNovel(book, null);
      el('sequenceButton').click();
      document.querySelector('.sequence-chapter input').click();
      el('sequenceOpen').click();
      el('referenceButton').click();
      document.querySelector('#splitMenu [data-kind=character]').click();
      el('splitApply').click();
      const { bytes } = await app.renderBookPdf([{ type: 'scene', html: '<p>Тест</p>' }], {});
      const host = document.querySelector('.ref-content');
      const release = app.previewPdf(new File([bytes], 'Local.pdf'), host);
      for (let i = 0; i < 80 && !host.querySelector('canvas'); i++) await new Promise(r => setTimeout(r, 100));
      const status = host.querySelector('canvas') ? 'ready' : host.textContent;
      release();
      return [document.querySelectorAll('.sequence-title').length, status, app.dirty];
    })().then(done, error => done(String(error)));`);
  assert.deepEqual(result, [2, 'ready', false]);
});

test('desktop imports a pair through the native picker and saves both modes locally', {
  skip: skip || (!has('xdotool') && 'xdotool is not installed')
}, async () => {
  await startApp();
  const path = join(WORK, 'theme.json');
  const data = await exec(`if (!document.getElementById('modalOverlay').classList.contains('hidden')) document.getElementById('modalCancel').click();
    app.preferences();
    return app.encodeTheme('Copper', app.themes.gold);`);
  writeFileSync(path, data);
  await exec("document.getElementById('themeImport').click()");
  await sleep(2500);
  execFileSync('sh', ['-c', `xdotool search --sync --onlyvisible --name "Open" windowfocus --sync key --clearmodifiers ctrl+l;
    sleep 0.5; xdotool type --delay 20 '${path}'; sleep 0.5; xdotool key Return`], { timeout: 20000 });
  for (let i = 0; i < 50 && !await exec("return !!document.querySelector('#themeBuilder[open]')"); i++) await sleep(120);
  const result = await exec(`
    const el = id => document.getElementById(id);
    const name = el('themeName').value;
    el('theme-dark').click();
    el('hex-accent').value = '#fac090';
    el('hex-accent').dispatchEvent(new Event('input'));
    el('theme-light').click();
    el('themeSave').click();
    const entry = app.loadPrefs().customThemes.find(x => x.name === name);
    return [name, entry.dark.accent, entry.light.accent, app.themes.gold.light.accent, app.dirty];`);
  assert.deepStrictEqual(result, ['Copper', '#fac090', result[3], result[3], false]);
  assert.strictEqual(readFileSync(path, 'utf8'), data);
});

test('WebKit handles composition, corrections and typing in a 150k-word novel', { skip }, async t => {
  await startApp();
  const result = await exec(`
    if (!document.getElementById('modalOverlay').classList.contains('hidden')) {
      document.getElementById('modalCancel').click();
    }
    return (${writingProbe})(app);`);
  t.diagnostic(JSON.stringify(result));
  assert.equal(result.words, 150000);
});

test('opening another book from the OS asks before replacing unsaved edits', {
  skip: skip || (!process.env.DBUS_SESSION_BUS_ADDRESS && 'run desktop tests under dbus-run-session')
}, async () => {
  const first = join(WORK, 'Роман один.novel');
  const second = join(WORK, 'Роман два.novel');
  writeFileSync(first, smallNovel('One'));
  writeFileSync(second, smallNovel('Two'));
  await invoke('clear_autosave');
  await startApp([first]);
  assert.equal(await exec('return app.currentFilePath'), first);
  await exec("document.getElementById('editor').textContent='New words'; document.getElementById('editor').dispatchEvent(new Event('input',{bubbles:true}))");
  const launch = async () => {
    execFileSync(BIN, [second], { cwd: WORK, timeout: 10000, env: { ...process.env, XDG_CONFIG_HOME: CONFIG, XDG_DATA_HOME: DATA } });
    for (let i = 0; i < 50; i++) {
      if (await exec("return !document.getElementById('modalOverlay').classList.contains('hidden')")) return;
      await sleep(100);
    }
    assert.fail('Second launch did not prompt');
  };
  await launch();
  await exec("document.getElementById('modalCancel').click()");
  assert.equal(await exec('return app.currentFilePath'), first);
  assert.equal(await exec("return document.getElementById('editor').textContent"), 'New words');
  await launch();
  await exec("document.getElementById('modalOk').click()");
  for (let i = 0; i < 50 && await exec('return app.currentFilePath') !== second; i++) await sleep(100);
  assert.equal(await exec('return app.currentFilePath'), second);
  assert.equal(readFileSync(first, 'utf8'), smallNovel('One'));
});
