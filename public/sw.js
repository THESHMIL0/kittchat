// Service Worker for KittChat PWA: Offline App Shell + Web Push Notifications
const CACHE_NAME = 'kittchat-shell-v41';
const PRECACHE_URLS = [
    '/',
    '/manifest.json?v=5.1',
    '/style.css?v=6.53',
    '/css/v28-mega.css?v=1.4',
    '/css/v31-music.css?v=1.3',
    '/css/v32-perf.css?v=1.8',
    '/css/v40-cute-fx.css?v=1.1',
    '/theme-init.js?v=4.3',
    '/js/v40-cute-fx.js?v=1.1',
    '/script.js?v=10.8',
    '/icon.svg?v=5.0',
    '/icon-192.png?v=5.0',
    '/icon-512.png?v=5.0',
    '/ai-icon.svg',
    '/js/v8-features.js?v=9.1',
    '/js/v17-upgrades.js?v=1.4',
    '/js/v28-mega.js?v=1.2',
    '/js/v31-music.js?v=1.7',
    '/avatars/cat-mint.png',
    '/avatars/cat-butter.png',
    '/avatars/cat-rose.png',
    '/avatars/cat-sky.png',
    '/avatars/cat-lavender.png',
    '/avatars/cat-peach.png',
    '/avatars/cat-blush.png',
    '/avatars/cat-slate.png',
    '/avatars/cat2-sleepy.svg',
    '/avatars/cat2-hoodie.svg',
    '/avatars/cat2-glasses.svg',
    '/avatars/cat2-boba.svg',
    '/avatars/cat2-ninja.svg',
    '/avatars/cat2-witch.svg',
    '/avatars/cat2-astro.svg',
    '/avatars/cat2-chef.svg',
    '/stickers/cat-bonk.png?v=35',
    '/stickers/cat-cool.png?v=35',
    '/stickers/cat-huh.png?v=35',
    '/stickers/cat-laugh.png?v=35',
    '/stickers/cat-love.png?v=35',
    '/stickers/cat-scream.png?v=35',
    '/stickers/cat-shock.png?v=35',
    '/stickers/cat-sideeye.png?v=35',
    '/stickers/cat-sip.png?v=35',
    '/stickers/cat-sleep.png?v=35',
    '/stickers/cat-thumbsup.png?v=35',
    '/stickers/cat-vibe.png?v=35',
    '/stickers/cat-sus.png?v=35',
    '/stickers/cat-cry.png?v=35',
    '/stickers/cat-angry.png?v=35',
    '/stickers/cat-blush.png?v=35',
    '/stickers/cat-gm.png?v=35',
    '/stickers/cat-gn.png?v=35',
    '/stickers/cat-ok.png?v=35',
    '/stickers/cat-no.png?v=35',
    '/stickers/cat-popcorn.png?v=35',
    '/stickers/cat-rip.png?v=35',
    '/stickers/cat-clap.png?v=35',
    '/stickers/cat-money.png?v=35',
    '/stickers/cat-gg.png?v=35',
    '/stickers/cat-party.png?v=35',
    '/stickers/cat-code.png?v=35',
    '/stickers/cat-afk.png?v=35',
    '/stickers/cat-music.png?v=35',
    '/stickers/cat-coffee.png?v=35'
];

self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => Promise.allSettled(PRECACHE_URLS.map((u) => {
                const isSticker = u.startsWith('/stickers/');
                return fetch(u, isSticker ? { cache: 'reload' } : undefined)
                    .then((res) => (res && res.ok ? cache.put(u, res) : undefined));
            })))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    let url;
    try { url = new URL(req.url); } catch (e) { return; }
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

    // Navigation requests: network-first, fall back to cached shell when offline
    if (req.mode === 'navigate') {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    if (res && res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((c) => c.put('/', copy)).catch(() => { });
                    }
                    return res;
                })
                .catch(() => caches.match('/'))
        );
        return;
    }

    // Static assets (CSS/JS/PNG/SVG/manifest): stale-while-revalidate
    if (/\.(css|js|png|svg|webp|woff2?|json)$/i.test(url.pathname)) {
        event.respondWith(
            caches.match(req).then((cached) => {
                const netFetch = fetch(req).then((res) => {
                    if (res && res.ok && res.type === 'basic') {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => { });
                    }
                    return res;
                }).catch(() => cached);
                return cached || netFetch;
            })
        );
    }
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
        const isClientFocused = clientList.some(client => client.focused);
        if (isClientFocused) return;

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
            data: { url: safeUrl, roomId: safeRoomId },
            tag: 'chitchat-msg-' + safeRoomId,
            renotify: true,
            requireInteraction: false,
            vibrate: [100, 50, 100],
            actions: [{ action: 'open', title: 'Open Chat' }]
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
