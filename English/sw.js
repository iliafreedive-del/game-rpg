// Офлайн-кэш: приложение работает без интернета после первого открытия.
const CACHE = 'english-v10';
const FILES = ['./', 'index.html', 'advanced.html', 'css/style.css', 'js/app.js', 'js/data.js', 'js/drills.js', 'js/check.js', 'js/store.js',
  'js/speech.js', 'js/exercises.js', 'js/explain.js', 'js/gloss.js', 'js/lang.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE)
  .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Сначала сеть в обход HTTP-кэша браузера (чтобы обновления приходили сразу), без сети — кэш.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
