// Runs in the background to show alerts, also while the app is closed.
addEventListener('push', (e) => {
  const { title, body, page } = e.data.json();
  e.waitUntil(registration.showNotification(title, { body, icon: 'icon-192.png', badge: 'badge.png', tag: page, data: page }));
});
addEventListener('notificationclick', (e) => {
  e.notification.close();
  const page = e.notification.data;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async ([open]) => {
    if (!open) return clients.openWindow(`./#/${page}`);
    await open.focus();
    open.postMessage(page);
  }));
});
