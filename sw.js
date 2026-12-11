// Service worker: makes the app open with no signal.
// Cache-first with a versioned cache. VERSION is a hash of every file in ASSETS, written by
// `npm run sw-version` (tools/sw-version.mjs): run it after changing any of them, otherwise
// installed copies keep running the old files. `npm test` fails while it is out of date.
const VERSION = '0a5d2163dedb';
const CACHE = `pitchtracker-${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './css/tokens.css',
  './js/app.js',
  './js/ui/state.js',
  './js/ui/common.js',
  './js/ui/home.js',
  './js/ui/setup.js',
  './js/ui/tracker.js',
  './js/ui/tracker-dialogs.js',
  './js/ui/settings.js',
  './js/ui/links.js',
  './js/game.js',
  './js/db.js',
  './js/sync.js',
  './js/backup.js',
  './js/connect.js',
  './js/roster.js',
  './js/live.js',
  './js/handoff.js',
  './js/dom.js',
  './js/vendor/qrcodegen.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pitchtracker-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)),
  );
});
