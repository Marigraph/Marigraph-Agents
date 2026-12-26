// Shows an alarm while the page is closed. The push carries no text, so the message is fetched here.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => e.waitUntil((async () => {
  let list = []; const s = await self.registration.pushManager.getSubscription();
  try { if (s) list = (await (await fetch('/api/alarms/take', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: s.endpoint }) })).json()).messages ?? []; } catch { /* shown below without details */ }
  if (!list.length) list = [{ text: 'One of your alarms went off. Open Watch to see it.' }];
  for (const m of list) await self.registration.showNotification('Marigraph', { body: m.text, icon: '/art/icon-192.png', tag: m.text, data: m.coin ? '/coin/' + m.coin : '/watch' });
})()));
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.openWindow(e.notification.data)); });
