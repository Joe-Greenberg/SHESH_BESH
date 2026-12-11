// Offline support: the app shell and engine data are cached; online play always goes to the network.
const CACHE = 'shesh-besh-v3';
const SHELL = ['/', '/index.html', '/engine_data.json', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate' || u.pathname === '/' || u.pathname.endsWith('.html')) {
    // network first so updates show up right away; cached copy when offline
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put('/index.html', c)); return r; }).catch(() => caches.match('/index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })));
});

// ----- push notifications -----
self.addEventListener('push', e => {
  let n = {};
  try { n = e.data ? e.data.json() : {}; } catch (err) { n = { title: 'Shesh Besh', body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    // skip the banner if the app is open and on screen: it shows its own alerts
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (n.tag !== 'test' && wins.some(w => w.visibilityState === 'visible' && w.focused)) return;
    await self.registration.showNotification(n.title || 'Shesh Besh', {
      body: n.body || '', tag: n.tag, renotify: !!n.tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: n.url || '/' },
    });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if ('focus' in w) { await w.focus(); w.postMessage({ type: 'open', url }); return; } }
    await self.clients.openWindow(url);
  })());
});
