// Permite abrir el cuaderno sin internet. Solo guarda el programa y las letras, nunca tus páginas.
const APP = 'app-v3', FONTS = 'fonts-v1';
const FILES = ['./', 'app.css', 'app.js', 'db.js', 'zip.js', 'geo.js', 'drive.js', 'sync.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== APP && k !== FONTS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const store = async (name, res) => {
    if (res.ok) await (await caches.open(name)).put(e.request, res.clone());
    return res;
  };
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => store(FONTS, r))));
  } else if (url.origin === location.origin) {
    e.respondWith(fetch(e.request).then(r => store(APP, r))
      .catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
