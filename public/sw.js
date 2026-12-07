self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
    const data = event.data?.json();
    if (!data) return;
    event.waitUntil(self.registration.showNotification(data.title, {
        body: data.body,
        tag: data.tag,
        icon: new URL('icon.png', self.registration.scope).href,
    }));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const existing = windows.find(window => window.url.startsWith(self.registration.scope));
        if (existing) await existing.focus();
        else await self.clients.openWindow(self.registration.scope);
    })());
});
