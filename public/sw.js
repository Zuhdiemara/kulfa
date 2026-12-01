// Offline shell for Kulfa. Network first: after a deploy everyone gets the new code on the next load, and the cached
// copy is used only when the network is unavailable (so HTML and scripts never mix versions while online).
// API calls are never cached: stock and money must always come from the server.
const CACHE = 'kulfa-shell-v11';
const SHELL = ['/', '/css/app.css', '/css/themes.css', '/js/app.js', '/js/core.js', '/js/theme.js', '/js/theme-init.js', '/js/i18n.js', '/js/icons.js',
  '/js/views/parts.js', '/js/views/dashboards.js', '/js/views/operations.js', '/js/views/ai.js', '/js/views/inbox.js', '/js/views/admin.js', '/js/views/plan.js', '/brand/kulfa-app-icon.png', '/brand/icon-32.png',
  '/js/views/close.js', '/js/views/orders.js', '/js/views/suppliers.js', '/js/views/people.js', '/js/views/service.js', '/js/views/insights.js', '/js/views/agent.js', '/manifest.webmanifest', '/icons/kulfa.svg'];

self.addEventListener('install', (event) => event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('kulfa-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put(event.request, copy))); }
    return response;
  }).catch(() => caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error()))));
});
