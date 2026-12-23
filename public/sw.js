self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));

self.addEventListener('push', (e) => {
  const m = e.data ? e.data.json() : { titolo: '🚨 Nuova segnalazione', testo: '' };
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.titolo, {
      body: m.testo,
      icon: 'icona-192.png',
      badge: 'distintivo.png',
      tag: `segnalazione-${m.id}`,
      vibrate: [400, 150, 400, 150, 800],
      requireInteraction: true,
      data: { id: m.id },
    }),
    clients.matchAll({ type: 'window' }).then((l) => l.forEach((c) => c.postMessage('nuova'))),
  ]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data?.id;
  e.waitUntil(clients.matchAll({ type: 'window' }).then(async (l) => {
    if (!l[0]) return clients.openWindow(id ? `./#s=${id}` : './');
    await l[0].focus();
    l[0].postMessage({ apri: id });
  }));
});
