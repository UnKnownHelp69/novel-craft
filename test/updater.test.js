import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { manifest, verifyPackage } from '../scripts/updater.mjs';

const encode = data => Buffer.from(data).toString('base64');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
const key = encode('public key\n' + encode(Buffer.concat([Buffer.from('Ed12345678'), raw])));
function signature(bytes) {
  const digest = createHash('blake2b512').update(bytes).digest();
  const sig = sign(null, digest, privateKey);
  const packet = Buffer.concat([Buffer.from('ED12345678'), sig]);
  const global = sign(null, Buffer.concat([sig, Buffer.from('test')]), privateKey);
  return encode(['untrusted comment: test', encode(packet), 'trusted comment: test', encode(global)].join('\n'));
}

test('updates reject a mismatched installer or trusted comment', () => {
  const bytes = Buffer.from('installer');
  const sig = signature(bytes);
  verifyPackage(bytes, sig, key);
  assert.throws(() => verifyPackage(Buffer.from('other'), sig, key), /Invalid package/);
  const altered = Buffer.from(sig, 'base64').toString().replace('\ntrusted comment: test', '\ntrusted comment: altered');
  assert.throws(() => verifyPackage(bytes, encode(altered), key), /Invalid trusted/);
});

test('one draft produces permanent links for all 13 targets only when complete', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nc-updater-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const release = { assets: [], tag_name: 'v1.3.1', draft: true };
  const config = { version: '1.3.1', plugins: { updater: { pubkey: key } } };
  const build = () => manifest(release, 'owner/project', config, dir);
  function put(name, data) {
    writeFileSync(join(dir, name), data);
    release.assets.push({ name, state: 'uploaded', size: data.length,
      browser_download_url: 'https://github.com/owner/project/releases/download/untagged-abc/' + name,
      digest: 'sha256:' + createHash('sha256').update(data).digest('hex') });
  }
  for (const suffix of ['.dmg', '.AppImage', '.deb', '.rpm', '.msi', '-setup.exe', '_universal.app.tar.gz']) {
    const name = 'NovelCraft_1.3.1' + suffix;
    const bytes = Buffer.from(name);
    put(name, bytes);
    if (suffix !== '.dmg') put(name + '.sig', signature(bytes));
  }
  const { platforms } = build();
  assert.equal(Object.keys(platforms).length, 13);
  assert.equal(new Set(Object.values(platforms).map(p => p.url)).size, 6);
  for (const { url } of Object.values(platforms)) {
    assert.ok(url.startsWith('https://github.com/owner/project/releases/download/v1.3.1/NovelCraft_1.3.1'));
  }
  release.draft = false;
  assert.throws(build);
  release.draft = true;
  release.assets.pop();
  assert.throws(build, /sig asset/);
});
