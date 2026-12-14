// Render the committed 1024 px master with the same SVG renderer as Tauri's desktop icons.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const temp = await mkdtemp(join(tmpdir(), 'novelcraft-icon-'));
try {
  execFileSync(process.execPath, [cli, 'icon', 'assets/app-icon.svg', '--output', temp, '--png', '1024'],
    { cwd: root, stdio: 'inherit' });
  await copyFile(join(temp, '1024x1024.png'), join(root, 'assets/app-icon.png'));
} finally {
  await rm(temp, { recursive: true, force: true });
}
