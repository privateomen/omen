// Omen's chat as an installed app. This worker keeps only the app's own shell
// (the page, its script and style, its icons) so the app opens without a
// connection. It never touches a message: every request to another origin
// (OffRouter, where the encrypted chat goes) and every non-GET passes straight
// through, untouched and uncached.
const SHELL = 'omen-shell-v1';
const FILES = ['/', '/chat.css', '/chat.js', '/manifest.webmanifest', '/img/app-192.png', '/img/app-512.png', '/img/omen-stone.webp', '/favicon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // The network first, so the app is always the newest; the kept shell only when offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && FILES.includes(url.pathname)) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('/'))),
  );
});
