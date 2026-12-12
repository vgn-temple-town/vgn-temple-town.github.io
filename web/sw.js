// Offline shell + push notifications.
const CACHE = 'society-v1';
const SHELL = ['./', 'index.html', 'config.js', 'css/app.css', 'vendor/supabase.js', 'vendor/qrcode.mjs',
  'js/app.js', 'js/core.js', 'js/resident.js', 'js/gate.js', 'js/community.js', 'js/admin.js', 'icons/icon-192.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Network first so updates show up immediately; cache when offline. Only our own files.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});

self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : { title: 'Society', body: '' };
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || '#/home' },
    vibrate: [200, 100, 200], requireInteraction: d.title.includes('SOS') || d.title.includes('Visitor'),
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(self.registration.scope + (e.notification.data?.url || ''), location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs[0];
    if (c) { c.navigate(target); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
