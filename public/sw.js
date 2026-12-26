// Service Worker for PWA and Web Push Notifications
self.addEventListener('install', (e) => {
    console.log('[Service Worker] Install');
    self.skipWaiting();
});

self.addEventListener('activate', (e) => {
    console.log('[Service Worker] Activate');
    e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
    // Standard network fetching
});

// Handle Background Web Push Notifications even when browser/tab is closed
self.addEventListener('push', (event) => {
    let data = {
        title: 'KittChat Notification',
        body: 'You have a new message!',
        icon: '/icon-192.png?v=5.0',
        badge: '/icon-192.png?v=5.0',
        url: '/',
        roomId: 'lobby'
    };

    if (event.data) {
        try {
            const parsed = event.data.json();
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                if (typeof parsed.title === 'string') data.title = parsed.title;
                if (typeof parsed.body === 'string') data.body = parsed.body;
                if (typeof parsed.icon === 'string') data.icon = parsed.icon;
                if (typeof parsed.roomId === 'string') data.roomId = parsed.roomId;
                if (typeof parsed.url === 'string') data.url = parsed.url;
            }
        } catch (err) {
            data.body = event.data.text();
        }
    }

    const showNotificationPromise = clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        // If the user has an active tab focused on screen, skip OS push banner
        const isClientFocused = clientList.some(client => client.focused);
        if (isClientFocused) {
            return;
        }

        // Ensure icon uses safe local PNG format for Android / Mobile NotificationManager compatibility
        let notifIcon = '/icon-192.png?v=5.0';
        if (data.icon && typeof data.icon === 'string' && data.icon.startsWith('/') && !data.icon.startsWith('//') && !data.icon.endsWith('.svg') && !data.icon.includes('/svg')) {
            notifIcon = data.icon;
        }

        const safeRoomId = (typeof data.roomId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(data.roomId)) ? data.roomId : 'lobby';
        const safeUrl = `/?room=${encodeURIComponent(safeRoomId)}`;

        const options = {
            body: String(data.body || 'You have a new message!').slice(0, 200),
            icon: notifIcon,
            badge: '/icon-192.png?v=5.0',
            data: {
                url: safeUrl,
                roomId: safeRoomId
            },
            tag: 'chitchat-msg-' + safeRoomId,
            renotify: true,
            requireInteraction: false,
            vibrate: [100, 50, 100],
            actions: [
                { action: 'open', title: 'Open Chat' }
            ]
        };

        return self.registration.showNotification(String(data.title || 'KittChat Notification').slice(0, 80), options);
    });

    event.waitUntil(showNotificationPromise);
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const rawUrl = event.notification.data ? event.notification.data.url : '/';
    const targetUrl = (typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//')) ? rawUrl : '/';
    const targetRoomId = event.notification.data ? event.notification.data.roomId : null;

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (let i = 0; i < clientList.length; i++) {
                const client = clientList[i];
                let sameOrigin = false;
                try {
                    sameOrigin = new URL(client.url).origin === self.location.origin;
                } catch (e) { }
                if (sameOrigin && 'focus' in client) {
                    if (targetRoomId && client.postMessage) {
                        client.postMessage({ type: 'OPEN_ROOM', roomId: targetRoomId });
                    }
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow(targetUrl);
            }
        })
    );
});
