const CACHE = 'coldchainguard-v9';
const root = new URL('./', self.location.href);
const shell = [
  './',
  'index.html',
  'styles.css',
  'icon.svg',
  'assets/barlow-condensed.woff2',
  'assets/source-sans-3.woff2',
  'src/app.js',
  'src/model.js',
  'src/thermal.js',
  'src/vvm.js',
  'src/mkt.js',
  'src/route.js',
  'src/routechart.js',
  'src/sha256.js',
  'src/certificate.js',
  'src/bookmark.js',
  'src/selftest.js',
  'src/exports.js',
  'src/chart.js',
  'src/print.js',
  'src/judge.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(shell))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names
          .filter((name) => name.startsWith('coldchainguard-') && name !== CACHE)
          .map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== root.origin) return;
  if (!url.pathname.startsWith(root.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (
      request.mode === 'navigate' &&
      (url.pathname === root.pathname || url.pathname === root.pathname + 'index.html')
    ) {
      const cached = await cache.match('./');
      return cached || fetch(request);
    }
    const hit = await cache.match(request);
    return hit || fetch(request);
  })());
});
