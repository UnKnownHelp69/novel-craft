// Run an isolated build with a test-only entry point in the actual OS WebView.
// No WebDriver is available for WKWebView. The result travels back through
// the normal recovery IPC in a unique app_config_dir, never a user's profile.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const id = 'com.novelcraft.smoke-' + randomUUID();
const dir = 'target/' + id;
const root = join('src-tauri', dir);
await mkdir(root, { recursive: true });
await cp('src', join(root, 'ui'), { recursive: true });
const main = join(root, 'ui/js/main.js');
const code = await readFile(main, 'utf8');
if (!code.includes('startup().then(autoCheckForUpdates);')) throw Error('Startup hook changed');
await writeFile(main, code.replace('startup().then(autoCheckForUpdates);',
  "startup().then(() => import('./native-check.js'));"));
await cp('e2e/native-check.js', join(root, 'ui/js/native-check.js'));
await cp('e2e/writing-probe.mjs', join(root, 'ui/js/writing-probe.js'));
const config = join(root, 'config.json');
await writeFile(config, JSON.stringify({ identifier: id, build: { frontendDist: dir + '/ui' } }));
execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'build', '--no-bundle', '--config', config],
  { stdio: 'inherit' });

const configDir = process.platform === 'win32' ? process.env.APPDATA :
  process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') :
    process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const result = join(configDir, id, 'working.novel');
const launchBook = join(process.cwd(), root, 'Открытие книги.novel');
await writeFile(launchBook, JSON.stringify({ title: 'OS launch', chapters: [{ title: 'Chapter', scenes: [
  { title: 'Opening', content: '<p>Launched with a novel</p>' }
] }] }));
const app = spawn(join('src-tauri', 'target', 'release', process.platform === 'win32' ? 'novelcraft.exe' : 'novelcraft'),
  [launchBook], { stdio: 'inherit' });
try {
  const end = Date.now() + 60000;
  for (;;) {
    if (app.exitCode !== null || app.signalCode) throw Error('App exited before running checks');
    if (Date.now() > end) throw Error('No native WebView result at ' + result);
    await sleep(250);
    const data = await readFile(result, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!data) continue;
    const report = JSON.parse(data);
    console.log(report);
    if (!report.passed) throw Error(report.error || 'Unexpected recovery write');
    break;
  }
} finally {
  app.kill();
}
