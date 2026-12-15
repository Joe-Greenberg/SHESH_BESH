// Offline support: the app shell and engine data are cached; online play always goes to the network.
const CACHE = 'shesh-besh-v5', OPEN = 'shesh-open';
const SHELL = ['/', '/index.html', '/engine_data.json', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== OPEN).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname === '/version.json') return; // update checks always go to the network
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
    // always show it: iPhone and Chrome require a visible notification for every push (senders skip people who have the app open)
    await self.registration.showNotification(n.title || 'Shesh Besh', {
      body: n.body || '', tag: n.tag, renotify: !!n.tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: n.url || '/' },
    });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    // leave the target where the app can find it when it wakes, in case the message below is missed
    try { const c = await caches.open(OPEN); await c.put('/__open', new Response(JSON.stringify({ url, at: Date.now() }))); } catch (err) { }
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.length) {
      const w = wins.find(x => x.focused) || wins[0];
      try { w.postMessage({ type: 'open', url }); } catch (err) { }
      try { await w.focus(); } catch (err) { }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
