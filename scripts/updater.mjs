// Finalize once, after all installers have arrived. GitHub draft URLs include
// a temporary untagged-* slug, which disappears on publication.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, verify } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const decode = value => Buffer.from(value, 'base64');
const unpack = value => decode(value).toString().trim().split(/\r?\n/);

export function verifyPackage(bytes, signature, publicKey) {
  // Tauri wraps a Minisign public key and signature in base64.
  const key = decode(unpack(publicKey)[1]);
  const [, payload, comment, global] = unpack(signature);
  const packet = decode(payload);
  assert.equal(key.length, 42);
  assert.equal(packet.length, 74);
  assert.ok(packet.subarray(2, 10).equals(key.subarray(2, 10)), 'Unexpected signing key');
  assert.match(comment, /^trusted comment: /);
  const algorithm = packet.toString('ascii', 0, 2);
  assert.ok(['Ed', 'ED'].includes(algorithm));
  const message = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes;
  // RFC 8410 SubjectPublicKeyInfo header for a 32-byte Ed25519 public key.
  const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]);
  const options = { key: der, format: 'der', type: 'spki' };
  const sig = packet.subarray(10);
  assert.ok(verify(null, message, options, sig), 'Invalid package signature');
  const signedComment = Buffer.concat([sig, Buffer.from(comment.slice(17))]);
  assert.ok(verify(null, signedComment, options, decode(global)), 'Invalid trusted comment');
}

export function manifest(release, repo, config, dir) {
  const { version, plugins } = config;
  const tag = 'v' + version;
  assert.ok(release.draft && !release.prerelease && release.tag_name === tag);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const assets = release.assets.filter(a => a.state === 'uploaded' && a.size > 0);
  function asset(suffix) {
    const matches = assets.filter(a => a.name.endsWith(suffix));
    assert.equal(matches.length, 1, 'Expected one ' + suffix + ' asset');
    const { name, size, digest } = matches[0];
    assert.match(name, /^[A-Za-z0-9._+-]+$/);
    assert.ok(name.includes(version), 'Wrong asset version');
    const bytes = readFileSync(join(dir, name));
    assert.equal(bytes.length, size);
    assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), digest);
    return { name, bytes };
  }
  asset('.dmg');
  const platforms = {};
  for (const [suffix, targets] of [
    ['.AppImage', ['linux-x86_64', 'linux-x86_64-appimage']],
    ['.deb', ['linux-x86_64-deb']],
    ['.rpm', ['linux-x86_64-rpm']],
    ['.msi', ['windows-x86_64', 'windows-x86_64-msi']],
    ['-setup.exe', ['windows-x86_64-nsis']],
    ['_universal.app.tar.gz', ['darwin-aarch64', 'darwin-x86_64', 'darwin-universal',
      'darwin-aarch64-app', 'darwin-x86_64-app', 'darwin-universal-app']]
  ]) {
    const { name, bytes } = asset(suffix);
    const signature = asset(name + '.sig').bytes.toString().trim();
    verifyPackage(bytes, signature, plugins.updater.pubkey);
    const url = 'https://github.com/' + repo + '/releases/download/' + tag + '/' + encodeURIComponent(name);
    for (const target of targets) platforms[target] = { signature, url };
  }
  return { version, notes: release.body || '', pub_date: new Date().toISOString(), platforms };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const config = read('src-tauri/tauri.conf.json');
  const result = manifest(read('release.json'), process.env.GH_REPO, config, 'packages');
  writeFileSync('latest.json', JSON.stringify(result, null, 2) + '\n');
}
