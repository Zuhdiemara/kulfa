const CACHE = 'kulfa-shell-v1';
const SHELL = ['/', '/css/app.css', '/js/app.js', '/js/i18n.js', '/js/icons.js', '/manifest.webmanifest', '/icons/kulfa.svg'];

self.addEventListener('install', (event) => event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('kulfa-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => {
    const fresh = fetch(event.request).then((response) => {
      if (response.ok) caches.open(CACHE).then((c) => c.put(event.request, response.clone()));
      return response;
    });
    if (cached) { event.waitUntil(fresh.catch(() => null)); return cached; }
    return fresh;
  }));
});
