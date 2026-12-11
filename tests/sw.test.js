// The service worker's cache must change whenever an app file does, and must hold every file
// the app needs offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { swAssets, currentVersion, expectedVersion } from '../tools/sw-version.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir) => readdirSync(ROOT + dir).flatMap((f) => {
  const p = `${dir}/${f}`;
  return statSync(ROOT + p).isDirectory() ? walk(p) : [p];
});

test('sw.js VERSION matches the files it caches (run `npm run sw-version`)', () => {
  assert.equal(currentVersion(), expectedVersion());
});

test('every cached file exists', () => {
  for (const a of swAssets()) {
    if (a === './') continue;
    assert.ok(existsSync(ROOT + a.slice(2)), `${a} is in ASSETS but missing`);
  }
});

test('every app file is cached for offline use', () => {
  const assets = new Set(swAssets());
  for (const f of [...walk('js'), ...walk('css'), ...walk('icons'), 'index.html', 'manifest.webmanifest']) {
    assert.ok(assets.has(`./${f}`), `${f} is not in ASSETS in sw.js`);
  }
});
