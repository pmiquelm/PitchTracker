// Works out the service worker's cache version from the app shell's files, and writes it into
// sw.js. Run `npm run sw-version` after changing any file in ASSETS; `npm test` fails until you do
// (tests/sw.test.js), so an installed app can never keep running old files by mistake.
//
//   node tools/sw-version.mjs          rewrite VERSION in sw.js
//   node tools/sw-version.mjs --check  only report whether it is current (exit code 1 if not)
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SW = `${ROOT}sw.js`;

// The ASSETS list, read from sw.js itself so there is only one copy of it.
export function swAssets(text = readFileSync(SW, 'utf8')) {
  const m = /const ASSETS = \[([\s\S]*?)\];/.exec(text);
  if (!m) throw new Error('No ASSETS list in sw.js');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

export function currentVersion(text = readFileSync(SW, 'utf8')) {
  return /^const VERSION = '([^']*)';/m.exec(text)?.[1] ?? null;
}

// A hash of every cached file's path and bytes ('./' is index.html again, so it is skipped).
export function expectedVersion(assets = swAssets()) {
  const h = createHash('sha256');
  for (const a of assets) {
    if (a === './') continue;
    h.update(`${a}\0`);
    h.update(readFileSync(ROOT + a.replace(/^\.\//, '')));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 12);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = readFileSync(SW, 'utf8');
  const want = expectedVersion(swAssets(text));
  const have = currentVersion(text);
  if (process.argv.includes('--check')) {
    console.log(have === want ? `sw.js VERSION is current (${want})` : `sw.js VERSION is ${have}, should be ${want}: run npm run sw-version`);
    process.exit(have === want ? 0 : 1);
  }
  if (have === want) {
    console.log(`sw.js VERSION is already ${want}`);
  } else {
    writeFileSync(SW, text.replace(/^const VERSION = '[^']*';/m, `const VERSION = '${want}';`));
    console.log(`sw.js VERSION ${have} → ${want}`);
  }
}
