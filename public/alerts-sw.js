// Shows Omen's alerts (src/alerts.ts) and opens the call when one is tapped.
// Nothing is cached and no request is touched.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let n = {};
  try { n = event.data.json(); } catch {}
  // Browsers want every push shown, so one that cannot be read still says something.
  event.waitUntil(self.registration.showNotification(n.title || 'Omen', { body: n.body || 'Something changed on my record.', icon: '/img/app-192.png', tag: n.tag, data: { url: n.url || '/calls' } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/calls', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => {
    const same = open.find((c) => c.url === url);
    return same ? same.focus() : self.clients.openWindow(url);
  }));
});
