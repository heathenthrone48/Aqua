'use strict';
self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('New NeerBeku order', {
    body: 'Open Dispatch to view the order.',
    icon: '/images/dispatch-192.png'
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const dispatch = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === self.location.origin && ['/dispatch', '/dispatch.html'].includes(url.pathname);
    });
    if (dispatch) return dispatch.focus();
    return self.clients.openWindow('/dispatch.html');
  })());
});
