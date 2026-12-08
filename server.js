const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { promisify } = require('util');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { GoogleGenAI } = require('@google/genai');
const webPush = require('web-push');

const scryptAsync = promisify(crypto.scrypt);

const app = express();
const server = http.createServer(app);

// Disable X-Powered-By header to prevent info disclosure
app.disable('x-powered-by');

// Trust reverse proxies (such as Render.com proxy)
app.set('trust proxy', 1);

// HTTP Security Headers via Helmet - strict script-src with zero unsafe-inline
app.use(helmet({
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            scriptSrcAttr: ["'none'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "blob:", "https:", "https://api.dicebear.com"],
            mediaSrc: ["'self'", "data:", "blob:"],
            connectSrc: ["'self'", "ws:", "wss:", "https://api.dicebear.com"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            objectSrc: ["'none'"],
            frameAncestors: ["*"],
            upgradeInsecureRequests: null
        }
    }
}));

// Explicitly ensure iframe embedding is allowed in preview
app.use((req, res, next) => {
    res.removeHeader('X-Frame-Options');
    next();
});

// Setup Web Push VAPID keys with persistence
const VAPID_KEY_FILE = path.join(__dirname, 'vapid-keys.json');
let vapidKeys = {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY
};

if (!vapidKeys.publicKey || !vapidKeys.privateKey) {
    if (fs.existsSync(VAPID_KEY_FILE)) {
        try {
            vapidKeys = JSON.parse(fs.readFileSync(VAPID_KEY_FILE, 'utf8'));
        } catch (e) {
            console.error('Error reading vapid-keys.json:', e);
        }
    }
    if (!vapidKeys.publicKey || !vapidKeys.privateKey) {
        vapidKeys = webPush.generateVAPIDKeys();
        try {
            fs.writeFileSync(VAPID_KEY_FILE, JSON.stringify(vapidKeys, null, 2));
        } catch (e) {
            console.error('Error writing vapid-keys.json:', e);
        }
    }
}

try {
    webPush.setVapidDetails(
        'mailto:support@kittchat.app',
        vapidKeys.publicKey,
        vapidKeys.privateKey
    );
} catch (e) {
    console.error('VAPID setup error:', e);
}

// ==========================================
// 🛡️ Shared Security & Sanitization Helpers
// ==========================================
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function hasUnsafeKey(key) {
    return UNSAFE_KEYS.has(String(key));
}

function normalizeName(name) {
    return String(name || '')
        .normalize('NFKC')
        .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, '')
        .trim();
}

function isReservedBotName(name) {
    const clean = normalizeName(name).toLowerCase();
    if (!clean) return false;
    const alphaOnly = clean.replace(/[^a-z0-9]/g, '');
    return clean === '🤖 bot' ||
        alphaOnly === 'bot' ||
        alphaOnly === 'chitchatai' ||
        alphaOnly === 'chitchatbot' ||
        alphaOnly === 'kittchatai' ||
        alphaOnly === 'kittchatbot' ||
        alphaOnly === 'aiassistant' ||
        alphaOnly === 'system' ||
        alphaOnly === 'admin' ||
        alphaOnly === 'moderator';
}

function sanitizeId(val, maxLen = 64) {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > maxLen) return '';
    return /^[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : '';
}

function sanitizeColor(val, fallback = '#dcf8c6') {
    if (typeof val !== 'string') return fallback;
    const trimmed = val.trim();
    return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

function sanitizeMediaDataUrl(val, allowedKinds = ['image']) {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 8 * 1024 * 1024) return '';

    if (allowedKinds.includes('image') && /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed;
    }
    if (allowedKinds.includes('video') && /^data:video\/(mp4|webm|ogg|quicktime);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed;
    }
    if (allowedKinds.includes('audio') && /^data:audio\/(webm|ogg|mp4|mpeg|wav|aac)(?:;\s*codecs=[a-zA-Z0-9._-]+)?;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed;
    }
    return '';
}

function sanitizeSafeExternalUrl(val) {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed || /[\s"'<>`\\]/.test(trimmed)) return '';
    try {
        const parsed = new URL(trimmed);
        if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
            return parsed.href;
        }
    } catch (e) { }
    return '';
}

function atomicWriteJson(filePath, dataObj) {
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(dataObj, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

// Push subscriptions with bounded in-memory cache & file persistence
const SUB_FILE = path.join(__dirname, 'push-subscriptions.json');
const pushSubscriptions = new Map(); // endpoint -> { userName, userId, subscription }

function loadPushSubscriptions() {
    if (fs.existsSync(SUB_FILE)) {
        try {
            const data = JSON.parse(fs.readFileSync(SUB_FILE, 'utf8'));
            if (Array.isArray(data)) {
                data.forEach(item => {
                    if (item && item.subscription && typeof item.subscription.endpoint === 'string' && item.subscription.endpoint.startsWith('https://')) {
                        pushSubscriptions.set(item.subscription.endpoint, item);
                    }
                });
                console.log(`Loaded ${pushSubscriptions.size} push subscriptions.`);
            }
        } catch (e) {
            console.error('Error loading push subscriptions:', e);
        }
    }
}

function savePushSubscriptions() {
    try {
        while (pushSubscriptions.size > 2000) {
            const oldestKey = pushSubscriptions.keys().next().value;
            pushSubscriptions.delete(oldestKey);
        }
        const data = Array.from(pushSubscriptions.values());
        atomicWriteJson(SUB_FILE, data);
    } catch (e) {
        console.error('Error saving push subscriptions:', e);
    }
}

loadPushSubscriptions();

function sendPushToAllExceptSender(senderUserId, senderName, roomObj, summaryText) {
    const roomId = roomObj?.id || 'lobby';
    const roomName = roomObj?.name || roomId;
    const isDM = !!(roomObj && roomObj.isDM);
    const isPrivateRoom = !!(roomObj && roomObj.isPrivate);
    const allowedMembers = isPrivateRoom ? roomMembers.get(roomId) : null;

    const safeSummary = (isPrivateRoom && !isDM)
        ? 'Sent a new message'
        : String(summaryText || 'Sent a message').substring(0, 180);
    const safeSender = String(senderName || 'Someone').substring(0, 30);
    const payload = JSON.stringify({
        title: isDM ? safeSender : `${safeSender}${roomName ? ' in ' + roomName : ''}`,
        body: safeSummary,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        url: `/?room=${encodeURIComponent(roomId)}`,
        roomId: roomId,
        sender: safeSender
    });

    const cleanSenderUserId = senderUserId ? String(senderUserId).trim() : null;

    pushSubscriptions.forEach(({ subscription, userId }, endpoint) => {
        const subUserId = userId ? String(userId).trim() : null;

        // Never deliver a push notification to the user who sent the message
        if (cleanSenderUserId && subUserId && cleanSenderUserId === subUserId) {
            return;
        }
        // Never leak private room alerts to users who are not authorized members of that room
        if (isPrivateRoom && (!subUserId || !allowedMembers || !allowedMembers.has(subUserId))) {
            return;
        }

        webPush.sendNotification(subscription, payload).catch(err => {
            if (err.statusCode === 404 || err.statusCode === 410) {
                pushSubscriptions.delete(endpoint);
                savePushSubscriptions();
            } else {
                console.error('Error delivering Web Push notification:', err.message);
            }
        });
    });
}

// Socket.IO Server with strict buffer limits (10MB) to prevent memory-exhaustion DoS
const io = new Server(server, {
    maxHttpBufferSize: 10 * 1024 * 1024,
    cors: {
        origin: process.env.ALLOWED_ORIGIN || (process.env.NODE_ENV === 'production' ? false : '*'),
        methods: ["GET", "POST"]
    }
});

// Express Middleware
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '1mb' }));

// Rate Limiters for HTTP API Endpoints
const apiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please slow down.' }
});

const pushRateLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Push notification rate limit reached, please try again later.' }
});

const linkPreviewRateLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Link preview rate limit reached, please try again shortly.' }
});

app.use('/api/', apiRateLimiter);
app.use('/api/push/send-test', pushRateLimiter);
app.use('/api/push/subscribe', pushRateLimiter);
app.use('/api/push/unsubscribe', pushRateLimiter);
app.use('/api/link-preview', linkPreviewRateLimiter);

app.get('/api/push/vapid-public-key', (req, res) => {
    res.json({ publicKey: vapidKeys.publicKey });
});

function validatePushSubscription(subscription) {
    if (!isPlainObject(subscription)) return false;
    if (typeof subscription.endpoint !== 'string' || subscription.endpoint.length > 1000) return false;
    const safeEndpoint = sanitizeSafeExternalUrl(subscription.endpoint);
    if (!safeEndpoint || !safeEndpoint.startsWith('https://')) return false;
    if (!isPlainObject(subscription.keys)) return false;
    if (typeof subscription.keys.p256dh !== 'string' || typeof subscription.keys.auth !== 'string') return false;
    if (subscription.keys.p256dh.length > 256 || subscription.keys.auth.length > 128) return false;
    return true;
}

app.post('/api/push/subscribe', (req, res) => {
    const { userName, userId, authToken, subscription } = req.body || {};
    if (!verifyUserToken(userId, authToken)) {
        return res.status(401).json({ error: 'Invalid or missing session credentials' });
    }
    if (!validatePushSubscription(subscription)) {
        return res.status(400).json({ error: 'Invalid push subscription payload or insecure endpoint' });
    }

    const existing = pushSubscriptions.get(subscription.endpoint);
    if (existing && existing.userId && existing.userId !== userId) {
        const sameBrowserKeys = existing.subscription &&
            existing.subscription.keys &&
            existing.subscription.keys.p256dh === subscription.keys.p256dh &&
            existing.subscription.keys.auth === subscription.keys.auth;
        if (!sameBrowserKeys && isUserOnline(existing.userId)) {
            return res.status(403).json({ error: 'Subscription endpoint belongs to another session' });
        }
    }

    const cleanName = normalizeName(userName).substring(0, 30) || 'Guest';
    pushSubscriptions.set(subscription.endpoint, {
        userName: isReservedBotName(cleanName) ? 'Guest' : cleanName,
        userId: userId,
        subscription: {
            endpoint: subscription.endpoint,
            expirationTime: subscription.expirationTime || null,
            keys: {
                p256dh: subscription.keys.p256dh,
                auth: subscription.keys.auth
            }
        }
    });
    savePushSubscriptions();
    res.status(201).json({ success: true });
});

app.post('/api/push/unsubscribe', (req, res) => {
    const { endpoint, userId, authToken } = req.body || {};
    if (!verifyUserToken(userId, authToken)) {
        return res.status(401).json({ error: 'Invalid or missing session credentials' });
    }
    if (endpoint && typeof endpoint === 'string') {
        const subObj = pushSubscriptions.get(endpoint);
        if (subObj && subObj.userId && subObj.userId !== userId) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        pushSubscriptions.delete(endpoint);
        savePushSubscriptions();
        res.json({ success: true });
    } else {
        res.status(400).json({ error: 'Invalid endpoint' });
    }
});

app.post('/api/push/send-test', (req, res) => {
    const { endpoint, userName, userId, authToken, delayMs } = req.body || {};
    if (!verifyUserToken(userId, authToken)) {
        return res.status(401).json({ error: 'Invalid or missing session credentials' });
    }
    if (!endpoint || typeof endpoint !== 'string') {
        return res.status(400).json({ error: 'Endpoint is required' });
    }
    const subObj = pushSubscriptions.get(endpoint);
    if (!subObj) {
        return res.status(404).json({ error: 'Subscription not found on server. Please re-subscribe.' });
    }
    if (subObj.userId && subObj.userId !== userId) {
        return res.status(403).json({ error: 'Forbidden: Subscription belongs to another user.' });
    }
    const safeUserName = normalizeName(userName).substring(0, 30) || 'Friend';
    const payload = JSON.stringify({
        title: 'KittChat Push Test 🔔',
        body: `Hello ${safeUserName}! Web Push is securely configured! 🎉`,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        url: '/',
        roomId: 'lobby'
    });

    const delay = Math.min(Math.max(parseInt(delayMs, 10) || 0, 0), 10000);
    if (delay > 0) {
        res.json({ success: true, delayed: true, delayMs: delay });
        setTimeout(() => {
            webPush.sendNotification(subObj.subscription, payload).catch(err => {
                console.error('Delayed test push error:', err.message);
            });
        }, delay);
    } else {
        webPush.sendNotification(subObj.subscription, payload)
            .then(() => res.json({ success: true }))
            .catch(err => {
                console.error('Test push error:', err);
                res.status(500).json({ error: 'Failed to send test push notification' });
            });
    }
});

// ==========================================
// 🔗 Rich Link Preview API with Hardened SSRF Defense
// ==========================================
const linkPreviewCache = new Map();

function isPrivateOrReservedIpv4(ip) {
    const parts = ip.split('.').map(n => parseInt(n, 10));
    if (parts.length !== 4 || parts.some(n => isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true; // Multicast & reserved
    return false;
}

function isPrivateOrReservedIp(rawIp) {
    if (!rawIp || typeof rawIp !== 'string') return true;
    const ip = rawIp.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
    const version = net.isIP(ip);
    if (version === 4) {
        return isPrivateOrReservedIpv4(ip);
    }
    if (version === 6) {
        if (ip === '::' || ip === '::1') return true;
        if (ip.startsWith('::ffff:')) {
            const v4Part = ip.slice(7);
            if (net.isIP(v4Part) === 4) return isPrivateOrReservedIpv4(v4Part);
            // Hex IPv4-mapped form ::ffff:7f00:1
            const hexMatch = v4Part.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
            if (hexMatch) {
                const hi = parseInt(hexMatch[1], 16);
                const lo = parseInt(hexMatch[2], 16);
                const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
                return isPrivateOrReservedIpv4(v4);
            }
            return true;
        }
        if (/^(fc|fd)/i.test(ip)) return true; // Unique local address fc00::/7
        if (/^fe[89ab]/i.test(ip)) return true; // Link-local fe80::/10
        if (/^ff/i.test(ip)) return true; // Multicast
        if (ip.startsWith('2001:db8:')) return true; // Documentation
        return false;
    }
    return true;
}

async function validatePublicPreviewUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (e) {
        return { error: 'Invalid URL format', status: 400 };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { error: 'Only HTTP/HTTPS URLs are supported', status: 400 };
    }
    if (parsed.username || parsed.password) {
        return { error: 'URLs with embedded credentials are not allowed', status: 400 };
    }
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
        return { error: 'Non-standard ports are blocked', status: 403 };
    }

    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        return { error: 'Access to local or private networks is blocked', status: 403 };
    }

    // Reject obfuscated integer/octal/hex IPv4 literals
    if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
        return { error: 'Direct numeric IP formats are blocked', status: 403 };
    }

    if (net.isIP(host)) {
        if (isPrivateOrReservedIp(host)) {
            return { error: 'Access to local or private networks is blocked', status: 403 };
        }
        return { parsed };
    }

    try {
        const records = await dns.lookup(host, { all: true });
        if (!records || records.length === 0) {
            return { error: 'Host could not be resolved', status: 400 };
        }
        for (const rec of records) {
            if (isPrivateOrReservedIp(rec.address)) {
                return { error: 'Access to local or private networks is blocked', status: 403 };
            }
        }
    } catch (e) {
        return { parsed, dnsUnresolved: true };
    }

    return { parsed };
}

function decodeBasicHtmlEntities(str) {
    if (!str) return '';
    return str
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&nbsp;/gi, ' ');
}

app.get('/api/link-preview', async (req, res) => {
    try {
        const rawUrl = req.query.url;
        if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) {
            return res.status(400).json({ error: 'Valid URL parameter is required' });
        }

        const initialCheck = await validatePublicPreviewUrl(rawUrl);
        if (initialCheck.error) {
            return res.status(initialCheck.status).json({ error: initialCheck.error });
        }

        const parsed = initialCheck.parsed;
        const cacheKey = parsed.href;
        if (linkPreviewCache.has(cacheKey)) {
            return res.json(linkPreviewCache.get(cacheKey));
        }

        if (initialCheck.dnsUnresolved) {
            return res.json({
                success: true,
                url: parsed.href,
                domain: parsed.hostname.replace(/^www\./, ''),
                title: parsed.hostname,
                description: '',
                image: ''
            });
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);

        let currentUrl = parsed.href;
        let finalParsed = parsed;
        let response = null;

        try {
            for (let hops = 0; hops <= 3; hops++) {
                response = await fetch(currentUrl, {
                    signal: controller.signal,
                    redirect: 'manual',
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) KittChatPreview/1.0',
                        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                    }
                });

                if (response.status >= 300 && response.status < 400) {
                    const location = response.headers.get('location');
                    if (!location || hops === 3) {
                        clearTimeout(timeoutId);
                        return res.status(403).json({ error: 'Too many redirects' });
                    }
                    const nextUrl = new URL(location, currentUrl).href;
                    const redirectCheck = await validatePublicPreviewUrl(nextUrl);
                    if (redirectCheck.error || redirectCheck.dnsUnresolved) {
                        clearTimeout(timeoutId);
                        return res.status(redirectCheck.status || 403).json({ error: redirectCheck.error || 'Redirect blocked' });
                    }
                    currentUrl = redirectCheck.parsed.href;
                    finalParsed = redirectCheck.parsed;
                    continue;
                }
                break;
            }
        } catch (err) {
            clearTimeout(timeoutId);
            return res.json({
                success: true,
                url: parsed.href,
                domain: parsed.hostname.replace(/^www\./, ''),
                title: parsed.hostname,
                description: '',
                image: ''
            });
        }
        clearTimeout(timeoutId);

        const contentType = response?.headers?.get('content-type') || '';
        if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
            const fallback = {
                success: true,
                url: finalParsed.href,
                domain: finalParsed.hostname.replace(/^www\./, ''),
                title: finalParsed.hostname,
                description: '',
                image: ''
            };
            return res.json(fallback);
        }

        // Limit stream read to 256KB
        let html = '';
        if (response.body && typeof response.body.getReader === 'function') {
            try {
                const reader = response.body.getReader();
                const chunks = [];
                let bytesRead = 0;
                const maxBytes = 256 * 1024;

                while (true) {
                    const { done, value } = await reader.read();
                    if (done || !value) break;
                    chunks.push(value);
                    bytesRead += value.length;
                    if (bytesRead >= maxBytes) {
                        try { reader.cancel(); } catch (e) { }
                        break;
                    }
                }
                html = Buffer.concat(chunks).toString('utf-8');
            } catch (streamErr) {
                html = '';
            }
        } else if (typeof response.text === 'function') {
            try {
                const rawText = await response.text();
                html = rawText.slice(0, 256 * 1024);
            } catch (textErr) {
                html = '';
            }
        }

        const getMeta = (propName) => {
            const re1 = new RegExp(`<meta\\s+[^>]*?(?:property|name)=["'](?:og:|twitter:)?${propName}["'][^>]*?content=["']([^"']*)["']`, 'i');
            const m1 = html.match(re1);
            if (m1 && m1[1]) return decodeBasicHtmlEntities(m1[1].trim());
            const re2 = new RegExp(`<meta\\s+[^>]*?content=["']([^"']*)["'][^>]*?(?:property|name)=["'](?:og:|twitter:)?${propName}["']`, 'i');
            const m2 = html.match(re2);
            if (m2 && m2[1]) return decodeBasicHtmlEntities(m2[1].trim());
            return null;
        };

        const titleTag = html.match(/<title[^>]*>([^<]*)<\/title>/i);
        const title = getMeta('title') || (titleTag ? decodeBasicHtmlEntities(titleTag[1].trim()) : finalParsed.hostname);
        const description = getMeta('description') || '';
        let image = getMeta('image') || '';
        const siteName = getMeta('site_name') || finalParsed.hostname.replace(/^www\./, '');

        if (image && !image.startsWith('http://') && !image.startsWith('https://')) {
            try {
                image = new URL(image, finalParsed.href).href;
            } catch (e) {
                image = '';
            }
        }

        const safePreviewImage = sanitizeSafeExternalUrl(image);

        const result = {
            success: true,
            url: finalParsed.href,
            domain: finalParsed.hostname.replace(/^www\./, ''),
            siteName: (siteName || '').substring(0, 60),
            title: (title || finalParsed.hostname).substring(0, 120),
            description: (description || '').substring(0, 200),
            image: safePreviewImage
        };

        if (linkPreviewCache.size >= 250) {
            const oldestKey = linkPreviewCache.keys().next().value;
            linkPreviewCache.delete(oldestKey);
        }
        linkPreviewCache.set(cacheKey, result);

        return res.json(result);
    } catch (err) {
        return res.status(500).json({ error: 'Failed to inspect URL' });
    }
});

// ==========================================
// 🔐 Cryptographic Utilities for Room Passwords & Sessions
// ==========================================
async function hashPassword(password) {
    if (!password) return '';
    const trimmed = String(password).slice(0, 128);
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = await scryptAsync(trimmed, salt, 64);
    return `${salt}:${derived.toString('hex')}`;
}

async function verifyPassword(password, storedPassword) {
    if (!storedPassword) return false;
    const candidate = String(password || '').slice(0, 128);
    if (!storedPassword.includes(':')) {
        try {
            const a = Buffer.alloc(128); const b = Buffer.alloc(128);
            Buffer.from(candidate).copy(a); Buffer.from(storedPassword.slice(0, 128)).copy(b);
            return crypto.timingSafeEqual(a, b);
        } catch (e) { return false; }
    }
    try {
        const [salt, key] = storedPassword.split(':');
        if (!salt || !key) return false;
        const keyBuffer = Buffer.from(key, 'hex');
        const derivedKey = await scryptAsync(candidate, salt, 64);
        return keyBuffer.length === derivedKey.length && crypto.timingSafeEqual(keyBuffer, derivedKey);
    } catch (e) {
        return false;
    }
}

function hashSessionToken(token) {
    return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function verifyUserToken(userId, authToken) {
    if (!userId || !authToken || typeof userId !== 'string' || typeof authToken !== 'string') return false;
    const expectedHash = userSecrets.get(userId);
    if (!expectedHash || expectedHash.startsWith('LOCKED_')) return false;
    try {
        const providedHash = hashSessionToken(authToken);
        const a = Buffer.from(providedHash, 'hex');
        const b = Buffer.from(expectedHash, 'hex');
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (e) {
        return false;
    }
}

// ==========================================
// 💾 Data Storage with Auto-Save Persistence
// ==========================================
const DATA_FILE = path.join(__dirname, 'chat-data.json');

const rooms = new Map([
    ['lobby', { id: 'lobby', name: 'Lobby', logo: '/icon.svg', isPrivate: 0, password: '', pinnedMessage: null, createdBy: 'system' }],
    ['ai_lounge', { id: 'ai_lounge', name: 'AI Lounge', logo: '/ai-icon.svg', isPrivate: 0, password: '', pinnedMessage: null, createdBy: 'system' }]
]);

const historyStore = []; // Array of { id, roomId, timestamp, data }
const historyById = new Map(); // O(1) message lookup: id -> historyStore item
const usersStore = new Map(); // userId -> { userId, name, avatar, about, isOnline, lastSeen, bubbleColor }
const userSecrets = new Map(); // userId -> sha256(authToken)
const roomMembers = new Map(); // roomId -> Set<userId> (authorized members for private rooms)

const MAX_CUSTOM_ROOMS = 150;
const MAX_DM_ROOMS = 400;
const MAX_USERS_STORE = 2000;
const MAX_USER_SECRETS = 5000;

function getDmRoomId(uidA, uidB) {
    const sorted = [String(uidA || ''), String(uidB || '')].sort();
    const hash = crypto.createHash('sha256').update(sorted.join(':')).digest('hex').slice(0, 24);
    return 'dm_' + hash;
}

function getDmPeerId(room, myUid) {
    if (!room || !room.isDM || !Array.isArray(room.dmUsers)) return '';
    return room.dmUsers.find(id => id && id !== myUid) || '';
}

function stripInternalMessageFields(msg) {
    if (!msg || typeof msg !== 'object') return msg;
    const copy = { ...msg };
    delete copy.senderEndpoint;
    delete copy.senderSocketId;
    delete copy.aiEnabled;
    return copy;
}

function loadChatData() {
    if (fs.existsSync(DATA_FILE)) {
        try {
            const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
            if (Array.isArray(raw.rooms)) {
                raw.rooms.forEach(([id, room]) => {
                    if (!id || !room || typeof room !== 'object') return;
                    if (id === 'lobby') {
                        room.name = 'Lobby';
                        room.logo = '/icon.svg';
                    } else if (id === 'ai_lounge') {
                        room.name = 'AI Lounge';
                        room.logo = '/ai-icon.svg';
                    } else if (room.isDM && Array.isArray(room.dmUsers) && room.dmUsers.length === 2) {
                        room.isDM = true;
                        room.isPrivate = 1;
                        room.dmUsers = room.dmUsers.map(u => sanitizeId(String(u), 64)).filter(Boolean);
                        if (room.dmUsers.length !== 2) return;
                        if (!room.unreadByUser || typeof room.unreadByUser !== 'object') room.unreadByUser = {};
                        roomMembers.set(id, new Set(room.dmUsers));
                    }
                    rooms.set(id, room);
                });
            }
            if (Array.isArray(raw.userSecrets)) {
                raw.userSecrets.forEach(([uid, hash]) => {
                    if (typeof uid === 'string' && typeof hash === 'string') {
                        userSecrets.set(uid, hash);
                    }
                });
            }
            if (Array.isArray(raw.roomMembers)) {
                raw.roomMembers.forEach(([rId, members]) => {
                    if (typeof rId === 'string' && Array.isArray(members)) {
                        roomMembers.set(rId, new Set(members.filter(m => typeof m === 'string')));
                    }
                });
            }
            if (Array.isArray(raw.historyStore)) {
                raw.historyStore.forEach(h => {
                    if (h && h.data) {
                        try {
                            let d = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
                            if (d && (d.user === '🤖 Bot' || isReservedBotName(d.user) || (d.avatar && (d.avatar.includes('ChitChatBot') || d.avatar.includes('bottts'))))) {
                                d.avatar = '/ai-icon.svg';
                            }
                            // Lock any legacy userIds that do not yet have an auth token secret
                            if (d && typeof d.userId === 'string' && d.userId && !userSecrets.has(d.userId)) {
                                userSecrets.set(d.userId, 'LOCKED_' + crypto.randomBytes(16).toString('hex'));
                            }
                            d = stripInternalMessageFields(d);
                            h.data = JSON.stringify(d);
                        } catch (e) { }
                    }
                });
                historyStore.push(...raw.historyStore);
                historyStore.forEach(h => { if (h && h.id) historyById.set(h.id, h); });
            }
            if (Array.isArray(raw.usersStore)) {
                raw.usersStore.forEach(([key, user]) => {
                    if (user && typeof user === 'object') {
                        usersStore.set(key, { ...user, isOnline: 0 });
                    }
                });
            }
            console.log(`Restored persistent data: ${rooms.size} rooms, ${historyStore.length} messages.`);
        } catch (e) {
            console.error('Error reading chat-data.json:', e);
        }
    }
}

loadChatData();

let saveTimeout = null;
function saveChatDataNow() {
    try {
        // Bound userSecrets and usersStore before persistence
        while (userSecrets.size > MAX_USER_SECRETS) {
            const oldestKey = userSecrets.keys().next().value;
            userSecrets.delete(oldestKey);
        }
        while (usersStore.size > MAX_USERS_STORE) {
            const oldestKey = usersStore.keys().next().value;
            usersStore.delete(oldestKey);
        }
        const serializedMembers = [];
        for (const [rId, set] of roomMembers.entries()) {
            if (rooms.has(rId)) {
                serializedMembers.push([rId, Array.from(set).slice(-500)]);
            }
        }
        const payload = {
            rooms: Array.from(rooms.entries()),
            historyStore: historyStore.slice(-600),
            usersStore: Array.from(usersStore.entries()),
            userSecrets: Array.from(userSecrets.entries()),
            roomMembers: serializedMembers
        };
        atomicWriteJson(DATA_FILE, payload);
    } catch (e) {
        console.error('Error saving chat-data.json:', e);
    }
}

function scheduleDataSave() {
    if (saveTimeout) return;
    saveTimeout = setTimeout(() => {
        saveTimeout = null;
        saveChatDataNow();
    }, 1500);
}

const db = {
    serialize(fn) { if (fn) fn(); },
    run(sql, params = [], cb) {
        if (typeof params === 'function') { cb = params; params = []; }
        try {
            if (sql.includes('INSERT INTO rooms') || sql.includes('INSERT OR REPLACE INTO rooms')) {
                const [id, name, logo, isPrivate, password, createdBy] = params;
                rooms.set(id, {
                    id,
                    name: String(name || '').substring(0, 40),
                    logo: logo || '',
                    isPrivate: isPrivate ? 1 : 0,
                    password: password || '',
                    pinnedMessage: null,
                    createdBy: createdBy || 'user'
                });
                scheduleDataSave();
            } else if (sql.includes('INSERT INTO history') || sql.includes('INSERT OR REPLACE INTO history')) {
                const [id, roomId, timestamp, data] = params;
                const item = { id, roomId, timestamp, data };
                historyStore.push(item);
                historyById.set(id, item);
                if (historyStore.length > 2000) {
                    const removed = historyStore.splice(0, historyStore.length - 2000);
                    removed.forEach(r => historyById.delete(r.id));
                }
                scheduleDataSave();
            } else if (sql.includes('INSERT OR REPLACE INTO users')) {
                const [userId, name, avatar, about, isOnline, lastSeen, bubbleColor] = params;
                usersStore.set(userId, { userId, name, avatar, about, isOnline, lastSeen, bubbleColor });
                scheduleDataSave();
            } else if (sql.includes('UPDATE users SET isOnline')) {
                const [lastSeen, userId] = params;
                if (usersStore.has(userId)) {
                    const u = usersStore.get(userId);
                    u.isOnline = 0;
                    u.lastSeen = lastSeen;
                }
                scheduleDataSave();
            }
            if (cb) cb(null);
        } catch (err) {
            if (cb) cb(err);
        }
    },
    get(sql, params = [], cb) {
        if (typeof params === 'function') { cb = params; params = []; }
        try {
            if (sql.includes('FROM rooms WHERE id = ?')) {
                const id = params[0];
                cb(null, rooms.get(id) || null);
            } else if (sql.includes('FROM rooms WHERE id = \'lobby\'')) {
                cb(null, rooms.get('lobby') || null);
            } else if (sql.includes('FROM rooms WHERE id = \'ai_lounge\'')) {
                cb(null, rooms.get('ai_lounge') || null);
            } else {
                cb(null, null);
            }
        } catch (err) {
            cb(err, null);
        }
    },
    all(sql, params = [], cb) {
        if (typeof params === 'function') { cb = params; params = []; }
        try {
            if (sql.includes('FROM rooms')) {
                const list = Array.from(rooms.values());
                cb(null, list);
            } else if (sql.includes('FROM history WHERE roomId = ?')) {
                const roomId = params[0];
                const roomHistory = historyStore
                    .filter(h => h.roomId === roomId)
                    .sort((a, b) => a.timestamp - b.timestamp);
                cb(null, roomHistory);
            } else {
                cb(null, []);
            }
        } catch (err) {
            cb(err, []);
        }
    }
};

const activeUsersById = new Map(); // socket.id -> user session

function emitToUserSockets(userId, event, payload, fallbackSocket = null) {
    let delivered = false;
    if (userId) {
        const sentSocketIds = new Set();
        for (const [sId, targetSocket] of io.sockets.sockets.entries()) {
            if (targetSocket.data?.verifiedUserId === userId) {
                targetSocket.emit(event, payload);
                sentSocketIds.add(sId);
                delivered = true;
            }
        }
        for (const [sId, u] of activeUsersById.entries()) {
            if (u.userId === userId && !sentSocketIds.has(sId)) {
                io.to(sId).emit(event, payload);
                delivered = true;
            }
        }
    }
    if (!delivered && fallbackSocket) {
        fallbackSocket.emit(event, payload);
    }
}

function isUserOnline(userId) {
    if (!userId) return false;
    for (const [, targetSocket] of io.sockets.sockets.entries()) {
        if (targetSocket.data?.verifiedUserId === userId) return true;
    }
    for (const u of activeUsersById.values()) {
        if (u && u.userId === userId) return true;
    }
    return false;
}

function getUserPublicProfile(userId) {
    const cleanId = sanitizeId(userId, 64);
    if (!cleanId) return null;
    let activeRec = null;
    for (const u of activeUsersById.values()) {
        if (u && u.userId === cleanId) {
            activeRec = u;
            break;
        }
    }
    const storedRec = usersStore.get(cleanId) || null;
    const raw = activeRec || storedRec;
    if (!raw) return null;
    const cleanName = normalizeName(raw.name || 'Friend').substring(0, 30) || 'Friend';
    if (isReservedBotName(cleanName)) return null;
    return {
        userId: cleanId,
        name: cleanName,
        avatar: getSafeServerAvatar(raw.avatar, cleanName),
        about: normalizeName(raw.about || 'Hey there! I am using KittChat.').substring(0, 100),
        color: sanitizeColor(raw.color || raw.bubbleColor, '#dcf8c6'),
        isOnline: isUserOnline(cleanId),
        lastSeen: storedRec?.lastSeen || 0
    };
}

function getDmSummariesAndDirectory(myUid) {
    const myProfile = getUserPublicProfile(myUid);
    const myNameLower = (myProfile && myProfile.name) ? myProfile.name.trim().toLowerCase() : '';
    const threads = [];
    for (const room of rooms.values()) {
        if (!room || !room.isDM || !Array.isArray(room.dmUsers) || !room.dmUsers.includes(myUid)) continue;
        if (!room.hasMessages && room.createdBy !== myUid) continue;
        const peerId = getDmPeerId(room, myUid);
        if (!peerId || peerId === myUid) continue;
        const peerProfile = getUserPublicProfile(peerId) || {
            userId: peerId,
            name: 'KittChat User',
            avatar: getSafeServerAvatar('', 'KittChat User'),
            about: 'Hey there! I am using KittChat.',
            color: '#dcf8c6',
            isOnline: isUserOnline(peerId),
            lastSeen: 0
        };
        const unread = Number(room.unreadByUser?.[myUid] || 0);
        threads.push({
            roomId: room.id,
            peerUserId: peerId,
            peerName: peerProfile.name,
            peerAvatar: peerProfile.avatar,
            peerAbout: peerProfile.about,
            peerIsOnline: peerProfile.isOnline,
            peerLastSeen: peerProfile.lastSeen,
            lastMessage: String(room.lastMessage || ''),
            lastSenderId: room.lastSenderId || '',
            lastSenderName: String(room.lastSenderName || ''),
            lastTimestamp: Number(room.lastTimestamp || 0),
            unreadCount: unread > 0 ? unread : 0
        });
    }
    threads.sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));

    // Directory of active/recent people to start a DM with (deduplicated; never show offline self copies)
    const peopleMap = new Map();
    const onlineNamesLower = new Set();
    for (const u of activeUsersById.values()) {
        if (!u || !u.userId || u.userId === myUid || isReservedBotName(u.name)) continue;
        const cleanName = normalizeName(u.name).substring(0, 30);
        if (!cleanName) continue;
        onlineNamesLower.add(cleanName.toLowerCase());
        peopleMap.set(u.userId, {
            userId: u.userId,
            name: cleanName,
            avatar: getSafeServerAvatar(u.avatar, cleanName),
            about: normalizeName(u.about || 'Using KittChat').substring(0, 100),
            isOnline: true,
            lastSeen: Date.now()
        });
    }
    const offlineBestByName = new Map();
    for (const [uid, u] of usersStore.entries()) {
        if (!uid || uid === myUid || peopleMap.has(uid) || !u || isReservedBotName(u.name)) continue;
        const cleanName = normalizeName(u.name).substring(0, 30);
        if (!cleanName || cleanName === 'Guest') continue;
        const online = isUserOnline(uid);
        const nameLower = cleanName.toLowerCase();
        if (online) {
            onlineNamesLower.add(nameLower);
            peopleMap.set(uid, {
                userId: uid,
                name: cleanName,
                avatar: getSafeServerAvatar(u.avatar, cleanName),
                about: normalizeName(u.about || 'Using KittChat').substring(0, 100),
                isOnline: true,
                lastSeen: Date.now()
            });
            continue;
        }
        // Suppress offline duplicate copies of yourself or an already-online user
        if (myNameLower && nameLower === myNameLower) continue;
        if (onlineNamesLower.has(nameLower)) continue;
        const candidate = {
            userId: uid,
            name: cleanName,
            avatar: getSafeServerAvatar(u.avatar, cleanName),
            about: normalizeName(u.about || 'Using KittChat').substring(0, 100),
            isOnline: false,
            lastSeen: Number(u.lastSeen || 0)
        };
        const prevBest = offlineBestByName.get(nameLower);
        if (!prevBest || candidate.lastSeen > prevBest.lastSeen) {
            offlineBestByName.set(nameLower, candidate);
        }
    }
    for (const offlinePerson of offlineBestByName.values()) {
        peopleMap.set(offlinePerson.userId, offlinePerson);
    }

    const people = Array.from(peopleMap.values())
        .sort((a, b) => {
            if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
            return (b.lastSeen || 0) - (a.lastSeen || 0);
        })
        .slice(0, 60);

    return { threads, people };
}

function emitDmListToUser(userId) {
    if (!userId) return;
    emitToUserSockets(userId, 'dm list', getDmSummariesAndDirectory(userId));
}

function refreshDmPeersForUser(userId) {
    if (!userId) return;
    const notifiedPeers = new Set();
    for (const room of rooms.values()) {
        if (room && room.isDM && Array.isArray(room.dmUsers) && room.dmUsers.includes(userId)) {
            const peerId = getDmPeerId(room, userId);
            if (peerId && !notifiedPeers.has(peerId)) {
                notifiedPeers.add(peerId);
                if (isUserOnline(peerId)) emitDmListToUser(peerId);
            }
        }
    }
}

function getSafeServerAvatar(avatar, name) {
    const cleanName = normalizeName(name || 'Alex') || 'Alex';
    if (cleanName === '🤖 Bot' || isReservedBotName(cleanName)) {
        return '/ai-icon.svg';
    }
    if (avatar && typeof avatar === 'string') {
        const trimmed = avatar.trim();
        if (trimmed === '/icon.svg' || trimmed === '/ai-icon.svg') {
            return trimmed;
        }
        if (trimmed.includes('seed=ChitChatBot') || trimmed.includes('ChitChatBot') || trimmed.includes('bottts')) {
            return '/ai-icon.svg';
        }
        // Only permit safe raster data URIs (never SVG data URIs) or DiceBear avatars
        const safeRaster = sanitizeMediaDataUrl(trimmed, ['image']);
        if (safeRaster && safeRaster.length <= 500000) {
            return safeRaster;
        }
        const safeExternal = sanitizeSafeExternalUrl(trimmed);
        if (safeExternal && safeExternal.startsWith('https://api.dicebear.com/')) {
            return safeExternal;
        }
    }
    return `https://api.dicebear.com/7.x/lorelei/svg?seed=${encodeURIComponent(cleanName)}`;
}

function getSafeRoomLogo(logo) {
    if (!logo || typeof logo !== 'string') return '';
    const trimmed = logo.trim();
    if (trimmed === '/icon.svg' || trimmed === '/ai-icon.svg') return trimmed;
    const safeRaster = sanitizeMediaDataUrl(trimmed, ['image']);
    if (safeRaster && safeRaster.length <= 500000) return safeRaster;
    const safeExternal = sanitizeSafeExternalUrl(trimmed);
    if (safeExternal && safeExternal.startsWith('https://api.dicebear.com/')) return safeExternal;
    return '';
}

function sanitizeMessageForClient(rawMsg, viewerUserId = null) {
    if (!rawMsg || typeof rawMsg !== 'object') return null;
    const msg = stripInternalMessageFields(rawMsg);

    if (msg.poll && typeof msg.poll === 'object') {
        const pollCopy = { ...msg.poll };
        const isAnon = !!pollCopy.isAnonymous;
        if (Array.isArray(pollCopy.options)) {
            pollCopy.options = pollCopy.options.map(opt => {
                const voterIds = Array.isArray(opt.voterIds) ? opt.voterIds : [];
                const votes = Array.isArray(opt.votes) ? opt.votes : [];
                const voteCount = voterIds.length > 0 ? voterIds.length : votes.length;
                if (isAnon) {
                    return {
                        text: String(opt.text || '').substring(0, 80),
                        votes: [],
                        voteCount,
                        userVoted: !!(viewerUserId && voterIds.includes(viewerUserId))
                    };
                }
                return {
                    text: String(opt.text || '').substring(0, 80),
                    votes: votes.map(v => String(v).substring(0, 30)),
                    voteCount,
                    userVoted: !!(viewerUserId && voterIds.includes(viewerUserId))
                };
            });
        }
        msg.poll = pollCopy;
    }

    return msg;
}

function emitPollUpdate(msgData) {
    if (!msgData || !msgData.roomId) return;
    if (msgData.roomId === 'ai_lounge') {
        emitToUserSockets(msgData.userId, 'poll updated', sanitizeMessageForClient(msgData, msgData.userId));
        return;
    }
    if (msgData.poll && msgData.poll.isAnonymous) {
        const roomSocketIds = io.sockets.adapter.rooms.get(msgData.roomId);
        if (roomSocketIds) {
            for (const sId of roomSocketIds) {
                const targetSocket = io.sockets.sockets.get(sId);
                if (targetSocket) {
                    const viewerId = targetSocket.data?.verifiedUserId || null;
                    targetSocket.emit('poll updated', sanitizeMessageForClient(msgData, viewerId));
                }
            }
        }
    } else {
        io.to(msgData.roomId).emit('poll updated', sanitizeMessageForClient(msgData, null));
    }
}

function getUsersInRoom(roomId) {
    if (roomId === 'ai_lounge') {
        return [{
            userId: 'BOT',
            name: '🤖 Bot',
            avatar: '/ai-icon.svg',
            about: 'Official AI Assistant'
        }];
    }
    const seen = new Set();
    const result = [];
    for (const u of activeUsersById.values()) {
        if (u.roomId === roomId && u.userId && !seen.has(u.userId)) {
            seen.add(u.userId);
            result.push({
                userId: u.userId,
                name: u.name,
                avatar: getSafeServerAvatar(u.avatar, u.name),
                about: u.about || 'Hey there! I am using KittChat.',
                color: u.color || '#dcf8c6'
            });
        }
    }
    return result;
}

function broadcastRooms(targetSocket = io) {
    db.all(`SELECT id, name, logo, isPrivate FROM rooms`, (err, rows) => {
        if (rows) {
            // Strictly exclude DM conversations, room passwords, and creator secrets from public room broadcasts
            const safeRooms = rows
                .filter(r => r && !r.isDM)
                .map(r => ({
                    id: r.id,
                    name: r.name,
                    logo: getSafeRoomLogo(r.logo),
                    isPrivate: r.isPrivate === 1
                }));
            targetSocket.emit('room list', safeRooms);
        }
    });
}

// ==========================================
// 🛡️ Socket Rate Limiting, IP Guard & Cooldown Engine
// ==========================================
const socketRateLimits = new Map(); // `${socket.id}:${bucket}` -> { count, lastReset }
const socketsPerIp = new Map(); // ip -> count
const ipRateLimits = new Map(); // `${ip}:${bucket}` -> { count, lastReset }

function getSocketIp(socket) {
    return socket?.handshake?.address || 'unknown';
}

function checkSocketRateLimit(socketId, maxPerInterval = 10, intervalMs = 2000, bucket = 'default') {
    const key = `${socketId}:${bucket}`;
    const now = Date.now();
    let limiter = socketRateLimits.get(key);
    if (!limiter || (now - limiter.lastReset > intervalMs)) {
        limiter = { count: 1, lastReset: now };
        socketRateLimits.set(key, limiter);
        return true;
    }
    limiter.count++;
    return limiter.count <= maxPerInterval;
}

function checkIpRateLimit(ip, maxPerInterval = 10, intervalMs = 60000, bucket = 'default') {
    const key = `${ip}:${bucket}`;
    const now = Date.now();
    let limiter = ipRateLimits.get(key);
    if (!limiter || (now - limiter.lastReset > intervalMs)) {
        limiter = { count: 1, lastReset: now };
        ipRateLimits.set(key, limiter);
        return true;
    }
    limiter.count++;
    if (ipRateLimits.size > 5000) {
        for (const [k, v] of ipRateLimits.entries()) {
            if (now - v.lastReset > 300000) ipRateLimits.delete(k);
        }
    }
    return limiter.count <= maxPerInterval;
}

const botCooldownByRoom = new Map(); // roomId -> timestamp

function canTriggerBotInRoom(roomId, cooldownMs = 2800) {
    const now = Date.now();
    const last = botCooldownByRoom.get(roomId) || 0;
    if (now - last < cooldownMs) return false;
    botCooldownByRoom.set(roomId, now);
    if (botCooldownByRoom.size > 500) {
        for (const [k, ts] of botCooldownByRoom.entries()) {
            if (now - ts > 60000) botCooldownByRoom.delete(k);
        }
    }
    return true;
}

// ==========================================
// 🤖 AI Bot Logic (Gemini API & Fallback)
// ==========================================
let aiClient = null;
function getAIClient() {
    if (!aiClient && process.env.GEMINI_API_KEY) {
        try {
            aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        } catch (e) {
            console.error('Failed to init GoogleGenAI client:', e);
        }
    }
    return aiClient;
}

async function askSmartBot(prompt) {
    const textPrompt = (prompt || "hello").trim().substring(0, 1000);

    const systemInstructionText = `You are a helpful, clear, and friendly AI assistant.
Follow these rules strictly:
1. Provide clear, accurate, and direct responses (1 to 3 sentences).
2. Use clear, natural, standard English without forced texting slang or abbreviations.
3. Be helpful, courteous, and polite at all times.
4. Ensure every response is complete and well-structured.`;

    // 1. Try Gemini API using current flash models
    if (process.env.GEMINI_API_KEY) {
        try {
            const client = getAIClient();
            if (client) {
                const fetchPromise = (async () => {
                    const modelsToTry = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
                    for (const modelName of modelsToTry) {
                        try {
                            const response = await client.models.generateContent({
                                model: modelName,
                                contents: `Instructions: ${systemInstructionText}\n\nUser message: ${textPrompt}`,
                                config: {
                                    maxOutputTokens: 300,
                                    temperature: 0.7
                                }
                            });
                            if (response && response.text) {
                                const trimmed = response.text.trim();
                                if (trimmed && trimmed.length > 2) return trimmed;
                            }
                        } catch (err) {
                            // Fallback to next model
                        }
                    }
                    return null;
                })();

                const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 6000));
                const result = await Promise.race([fetchPromise, timeoutPromise]);
                if (result) return result;
            }
        } catch (e) {
            console.error("Gemini API error:", e);
        }
    }

    // 2. High-Quality Natural Fallback Engine
    const lower = textPrompt.toLowerCase().trim();

    if (lower.includes('one piece') || lower.includes('anime') || lower.includes('naruto') || lower.includes('manga') || lower.includes('luffy')) {
        const animeAnswers = [
            "One Piece is a great series! Who is your favorite character in it?",
            "Anime is very popular! Luffy's story is definitely memorable.",
            "That's a fantastic choice. Which arc or series are you watching right now?"
        ];
        return animeAnswers[Math.floor(Math.random() * animeAnswers.length)];
    }

    if (lower.includes('hbu') || lower.includes('wbu') || lower.includes('what about you') || lower.includes('how about you') || lower.includes('how about u')) {
        const hbuAnswers = [
            "I'm doing well, thank you for asking! How is your day going?",
            "I'm here and ready to help! What are you working on today?",
            "Doing great! How can I assist you today?"
        ];
        return hbuAnswers[Math.floor(Math.random() * hbuAnswers.length)];
    }

    if (lower.includes('good') || lower.includes('great') || lower.includes('fine') || lower.includes('chillin') || lower.includes('doing well')) {
        const goodAnswers = [
            "Glad to hear that you are doing well! How can I help you today?",
            "That's wonderful to hear! Is there anything on your mind?",
            "Great! I hope you have a fantastic day ahead."
        ];
        return goodAnswers[Math.floor(Math.random() * goodAnswers.length)];
    }

    if (lower.includes('happened') || lower.includes('know what') || lower.includes('guess what')) {
        return "I'm curious! What happened? Feel free to share.";
    }

    if (lower.includes('nothing') || lower.includes('nothin') || lower.includes('nada')) {
        const nothingAnswers = [
            "Fair enough! Let me know if you need any assistance later.",
            "No problem at all. Enjoy your relaxing time!",
            "Understood! Feel free to ask if you have any questions."
        ];
        return nothingAnswers[Math.floor(Math.random() * nothingAnswers.length)];
    }

    if (lower.includes('doing') || lower.includes('watcha') || lower.includes('wyd') || lower.includes('what are you doing')) {
        const doingList = [
            "I'm here ready to answer questions or assist you with anything you need!",
            "Just processing messages and helping out. How can I assist you today?",
            "I am active and ready to help. What are you up to?"
        ];
        return doingList[Math.floor(Math.random() * doingList.length)];
    }

    if (lower === 'bro' || lower === 'dude' || lower === 'yo' || lower === 'sup' || lower === 'hi' || lower === 'hey' || lower.includes('hello')) {
        const greetings = [
            "Hello! How can I help you today?",
            "Hi there! How is your day going?",
            "Greetings! Feel free to ask me anything."
        ];
        return greetings[Math.floor(Math.random() * greetings.length)];
    }

    if (lower.includes('how are you') || lower.includes('how u doing') || lower.includes('how are u') || lower.includes('how r u')) {
        return "I am doing well, thank you! How are you doing today?";
    }

    if (lower.includes('name') || lower.includes('who are you') || lower.includes('who r u') || lower.includes('what are you')) {
        return "I am an AI assistant here to answer your questions and assist you in chat.";
    }

    if (lower.includes('time') || lower.includes('clock') || lower.includes('date')) {
        return `The current time is ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })}.`;
    }

    if (lower.includes('joke') || lower.includes('funny')) {
        const jokes = [
            "Why do programmers prefer dark mode? Because light attracts bugs!",
            "Why did the computer visit the doctor? Because it had a virus!",
            "What do you call 8 hobbits? A hobbyte!"
        ];
        return jokes[Math.floor(Math.random() * jokes.length)];
    }

    if (lower.includes('help') || lower.includes('feature') || lower.includes('what can you do')) {
        return "I can answer questions, discuss topics, or help you chat. You can mention me with @Bot or visit the AI Lounge!";
    }

    if (lower.includes('weather')) {
        return "I don't have live weather sensor data right now, but I hope it's pleasant wherever you are!";
    }

    if (lower.includes('thanks') || lower.includes('thank you') || lower.includes('thx') || lower.includes('ty')) {
        return "You're very welcome! Let me know if you need anything else.";
    }

    if (lower.includes('lol') || lower.includes('lmao') || lower.includes('haha') || lower.includes('rofl')) {
        return "Glad to bring some humor to the conversation! What else is on your mind?";
    }

    if (lower.endsWith('?')) {
        const questionsAnswers = [
            "That's an interesting question. What are your thoughts on it?",
            "That is a good point to consider. Tell me more about what you think.",
            "I'd say that depends on the context, but it sounds worth exploring!"
        ];
        return questionsAnswers[Math.floor(Math.random() * questionsAnswers.length)];
    }

    const normalFallbacks = [
        `That sounds interesting! Could you tell me more about that?`,
        `Thank you for sharing that. What else would you like to discuss?`,
        `I see! Feel free to ask if you have any questions about this.`,
        `That makes sense. What else is on your mind today?`
    ];
    return normalFallbacks[Math.floor(Math.random() * normalFallbacks.length)];
}

// ==========================================
// 🔌 Socket.IO Event Handlers with Security Checks
// ==========================================
io.on('connection', (socket) => {
    const clientIp = getSocketIp(socket);
    const currentIpCount = socketsPerIp.get(clientIp) || 0;
    if (currentIpCount >= 25) {
        socket.emit('rate limit', 'Too many active connections from your network.');
        socket.disconnect(true);
        return;
    }
    socketsPerIp.set(clientIp, currentIpCount + 1);

    // Authenticate or issue a cryptographically signed session identity
    const authPayload = socket.handshake?.auth || {};
    const claimedUserId = sanitizeId(authPayload.userId, 64);
    const claimedToken = typeof authPayload.authToken === 'string' ? authPayload.authToken : '';

    let verifiedUserId;
    if (claimedUserId && verifyUserToken(claimedUserId, claimedToken)) {
        verifiedUserId = claimedUserId;
    } else {
        verifiedUserId = 'usr_' + crypto.randomBytes(12).toString('hex');
        const newToken = crypto.randomBytes(32).toString('hex');
        userSecrets.set(verifiedUserId, hashSessionToken(newToken));
        scheduleDataSave();
        socket.emit('session assigned', { userId: verifiedUserId, authToken: newToken });
    }

    socket.data.verifiedUserId = verifiedUserId;
    socket.data.authorizedRooms = new Set(['lobby', 'ai_lounge']);
    // Restore previous private room memberships belonging to this verifiedUserId
    for (const [rId, memberSet] of roomMembers.entries()) {
        if (memberSet.has(verifiedUserId)) {
            socket.data.authorizedRooms.add(rId);
        }
    }

    broadcastRooms(socket);
    emitDmListToUser(verifiedUserId);
    refreshDmPeersForUser(verifiedUserId);

    socket.on('get dm list', () => {
        if (!checkSocketRateLimit(socket.id, 20, 10000, 'dm_list')) return;
        socket.emit('dm list', getDmSummariesAndDirectory(verifiedUserId));
    });

    socket.on('start dm', (payload) => {
        if (!checkSocketRateLimit(socket.id, 10, 30000, 'start_dm')) {
            return socket.emit('rate limit', 'Opening too many conversations quickly. Please wait.');
        }
        if (!isPlainObject(payload)) return socket.emit('action error', 'Invalid user specified.');
        const targetUserId = sanitizeId(payload.targetUserId, 64);
        if (!targetUserId || targetUserId === 'BOT' || targetUserId === verifiedUserId) {
            return socket.emit('action error', 'Cannot start a direct chat with this user.');
        }

        const peerProfile = getUserPublicProfile(targetUserId);
        if (!peerProfile) {
            return socket.emit('action error', 'User is no longer available.');
        }

        const dmRoomId = getDmRoomId(verifiedUserId, targetUserId);
        let dmRoom = rooms.get(dmRoomId);

        if (!dmRoom) {
            // Bound total DM rooms in memory
            let dmCount = 0;
            let oldestDmId = null;
            for (const [rId, rObj] of rooms.entries()) {
                if (rObj && rObj.isDM) {
                    dmCount++;
                    if (!oldestDmId && getUsersInRoom(rId).length === 0) oldestDmId = rId;
                }
            }
            if (dmCount >= MAX_DM_ROOMS) {
                if (oldestDmId) {
                    rooms.delete(oldestDmId);
                    roomMembers.delete(oldestDmId);
                } else {
                    return socket.emit('action error', 'Direct message capacity reached. Try again later.');
                }
            }

            dmRoom = {
                id: dmRoomId,
                name: 'Direct Message',
                logo: '',
                isPrivate: 1,
                isDM: true,
                dmUsers: [verifiedUserId, targetUserId].sort(),
                password: '',
                pinnedMessage: null,
                createdBy: verifiedUserId,
                hasMessages: false,
                lastMessage: '',
                lastSenderId: '',
                lastSenderName: '',
                lastTimestamp: Date.now(),
                unreadByUser: {}
            };
            rooms.set(dmRoomId, dmRoom);
        }

        const membersSet = new Set([verifiedUserId, targetUserId]);
        roomMembers.set(dmRoomId, membersSet);
        for (const [, targetSocket] of io.sockets.sockets.entries()) {
            const sUid = targetSocket.data?.verifiedUserId;
            if (sUid === verifiedUserId || sUid === targetUserId) {
                targetSocket.data?.authorizedRooms?.add(dmRoomId);
            }
        }
        scheduleDataSave();

        emitDmListToUser(verifiedUserId);
        socket.emit('dm ready', { roomId: dmRoomId, peer: peerProfile });
    });

    socket.on('create room', async (data) => {
        if (!checkSocketRateLimit(socket.id, 4, 30000, 'create_room') || !checkIpRateLimit(clientIp, 10, 600000, 'create_room')) {
            return socket.emit('rate limit', 'Room creation limit reached. Please wait a minute.');
        }

        if (!isPlainObject(data) || typeof data.name !== 'string') {
            return socket.emit('action error', 'Room name is required.');
        }

        const cleanName = normalizeName(data.name).substring(0, 40);
        if (!cleanName) return socket.emit('action error', 'Invalid room name.');

        const isPrivate = data.isPrivate ? 1 : 0;
        const rawPassword = data.password ? String(data.password) : '';
        if (isPrivate && !rawPassword.trim()) {
            return socket.emit('action error', 'Private rooms require a password.');
        }

        // Enforce max custom rooms cap (excluding DM threads) to prevent memory/disk DoS
        let customCount = 0;
        let oldestEmptyCustomId = null;
        for (const [rId, rObj] of rooms.entries()) {
            if (rId !== 'lobby' && rId !== 'ai_lounge' && !rObj?.isDM) {
                customCount++;
                if (!oldestEmptyCustomId && getUsersInRoom(rId).length === 0) oldestEmptyCustomId = rId;
            }
        }
        if (customCount >= MAX_CUSTOM_ROOMS) {
            if (oldestEmptyCustomId) {
                rooms.delete(oldestEmptyCustomId);
                roomMembers.delete(oldestEmptyCustomId);
            } else {
                return socket.emit('action error', 'Maximum active room capacity reached. Please try again later.');
            }
        }

        const roomId = 'room_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
        const hashedPassword = isPrivate ? await hashPassword(rawPassword) : '';
        const cleanLogo = getSafeRoomLogo(data.logo);
        const creatorId = verifiedUserId;

        if (isPrivate) {
            roomMembers.set(roomId, new Set([creatorId]));
        }
        socket.data.authorizedRooms.add(roomId);

        db.run(`INSERT INTO rooms VALUES (?, ?, ?, ?, ?, ?)`,
            [roomId, cleanName, cleanLogo, isPrivate, hashedPassword, creatorId],
            (err) => {
                if (err) console.error('Insert room error:', err.message);
                broadcastRooms();
            }
        );
    });

    socket.on('join room', async (data) => {
        if (!checkSocketRateLimit(socket.id, 12, 15000, 'join_room')) {
            return socket.emit('rate limit', 'Joining rooms too quickly. Please wait a moment.');
        }

        if (!isPlainObject(data) || typeof data.roomId !== 'string') {
            return socket.emit('join error', 'Invalid room requested');
        }

        const requestedRoomId = sanitizeId(data.roomId, 64);
        if (!requestedRoomId) {
            return socket.emit('join error', 'Invalid room requested');
        }

        db.get(`SELECT * FROM rooms WHERE id = ?`, [requestedRoomId], async (err, room) => {
            if (!room) return socket.emit('join error', 'Room not found');

            if (room.id === 'ai_lounge' && data.aiEnabled === false) {
                return socket.emit('join error', 'Private AI Assistant is turned off. You can enable it in Settings.');
            }

            // Strict DM membership verification or password verification for private group rooms
            if (room.isDM) {
                const isParticipant = Array.isArray(room.dmUsers) && room.dmUsers.includes(verifiedUserId);
                if (!isParticipant) {
                    return socket.emit('join error', 'Permission denied for this direct conversation.');
                }
                socket.data.authorizedRooms.add(room.id);
                if (!room.unreadByUser || typeof room.unreadByUser !== 'object') room.unreadByUser = {};
                room.unreadByUser[verifiedUserId] = 0;
                if (!roomMembers.has(room.id)) roomMembers.set(room.id, new Set(room.dmUsers));
                scheduleDataSave();
            } else if (room.isPrivate) {
                const alreadyAuthorized = socket.data.authorizedRooms.has(room.id);
                const inputPassword = String(data.password || '');

                if (inputPassword) {
                    if (!checkIpRateLimit(clientIp, 8, 60000, `pwd_${room.id}`)) {
                        return socket.emit('join error', 'Too many password attempts. Please wait a minute.');
                    }
                    const valid = await verifyPassword(inputPassword, room.password);
                    if (!valid) {
                        return socket.emit('join error', 'Wrong password');
                    }
                    socket.data.authorizedRooms.add(room.id);
                    if (!roomMembers.has(room.id)) roomMembers.set(room.id, new Set());
                    roomMembers.get(room.id).add(verifiedUserId);
                    scheduleDataSave();
                } else if (!alreadyAuthorized) {
                    return socket.emit('join error', 'Wrong password');
                }
            } else {
                socket.data.authorizedRooms.add(room.id);
            }

            const prevRoomId = activeUsersById.get(socket.id)?.roomId;
            socket.rooms.forEach(r => r !== socket.id && socket.leave(r));
            socket.join(room.id);
            if (prevRoomId && prevRoomId !== room.id && prevRoomId !== 'ai_lounge') {
                io.to(prevRoomId).emit('room users', getUsersInRoom(prevRoomId));
            }

            const userObj = isPlainObject(data.user) ? data.user : {};
            let cleanName = normalizeName(userObj.name || 'Guest').substring(0, 30) || 'Guest';
            if (isReservedBotName(cleanName)) cleanName = 'Guest';

            const safeAvatar = getSafeServerAvatar(userObj.avatar, cleanName);
            const safeAbout = normalizeName(userObj.about || 'Using KittChat').substring(0, 100) || 'Using KittChat';
            const safeColor = sanitizeColor(userObj.color, '#dcf8c6');

            activeUsersById.set(socket.id, {
                name: cleanName,
                avatar: safeAvatar,
                about: safeAbout,
                color: safeColor,
                userId: verifiedUserId,
                id: verifiedUserId,
                roomId: room.id
            });

            db.run("INSERT OR REPLACE INTO users (userId, name, avatar, about, isOnline, lastSeen, bubbleColor) VALUES (?, ?, ?, ?, ?, ?, ?)",
                [verifiedUserId, cleanName, safeAvatar, safeAbout, 1, Date.now(), safeColor],
                (dbErr) => { if (dbErr) console.error('Upsert user error:', dbErr.message); }
            );

            // Deliver any pending public sent messages to this joining recipient
            const newlyDeliveredIds = [];
            historyStore.forEach(h => {
                if (h.roomId === room.id) {
                    try {
                        const m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
                        if (m && !m.isPrivateAI && m.userId !== verifiedUserId && m.status === 'sent') {
                            m.status = 'delivered';
                            h.data = JSON.stringify(m);
                            newlyDeliveredIds.push(m.id);
                        }
                    } catch (e) { }
                }
            });
            if (newlyDeliveredIds.length > 0) {
                scheduleDataSave();
                io.to(room.id).emit('messages delivered', { roomId: room.id, msgIds: newlyDeliveredIds });
            }

            db.all("SELECT data FROM history WHERE roomId = ?", [room.id], (histErr, rows) => {
                let history = (rows || []).map(r => {
                    try {
                        const m = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
                        if (m && (m.user === '🤖 Bot' || isReservedBotName(m.user) || (m.avatar && (m.avatar.includes('ChitChatBot') || m.avatar.includes('bottts'))))) {
                            m.avatar = '/ai-icon.svg';
                        }
                        return m;
                    } catch (e) {
                        return null;
                    }
                }).filter(Boolean);

                if (room.id === 'ai_lounge') {
                    // AI Lounge history is 100% private to verifiedUserId
                    history = history.filter(m => m.userId === verifiedUserId || m.targetUserId === verifiedUserId);
                } else {
                    // In group rooms, filter out private AI messages not belonging to this user BEFORE slicing last 60
                    history = history.filter(m => !m.isPrivateAI || m.userId === verifiedUserId || m.targetUserId === verifiedUserId);
                }

                history = history
                    .slice(-60)
                    .map(m => sanitizeMessageForClient(m, verifiedUserId))
                    .filter(Boolean);

                const peerProfile = room.isDM ? getUserPublicProfile(getDmPeerId(room, verifiedUserId)) : null;
                socket.emit('chat history', {
                    room: room.isDM
                        ? {
                            id: room.id,
                            name: peerProfile?.name || 'Direct Message',
                            logo: peerProfile?.avatar || getSafeServerAvatar('', 'Friend'),
                            isPrivate: true,
                            isAI: false,
                            isDM: true,
                            peer: peerProfile
                        }
                        : { id: room.id, name: room.name, logo: getSafeRoomLogo(room.logo), isPrivate: room.isPrivate === 1, isAI: room.id === 'ai_lounge', isDM: false },
                    history
                });
                if (room.isDM) {
                    emitDmListToUser(verifiedUserId);
                }
            });

            if (room.id === 'ai_lounge') {
                socket.emit('room users', [cleanName, '🤖 Bot']);
            } else {
                io.to(room.id).emit('room users', getUsersInRoom(room.id));
            }
            if (room.pinnedMessage) {
                socket.emit('pinned updated', room.pinnedMessage);
            } else {
                socket.emit('pinned updated', null);
            }
        });
    });

    socket.on('leave room', () => {
        const currentUser = activeUsersById.get(socket.id);
        const roomId = currentUser?.roomId;
        if (roomId) {
            socket.leave(roomId);
            delete currentUser.roomId;
            if (roomId !== 'ai_lounge') {
                io.to(roomId).emit('room users', getUsersInRoom(roomId));
            }
        }
    });

    socket.on('update profile', (user) => {
        if (!checkSocketRateLimit(socket.id, 8, 15000, 'update_profile')) {
            return socket.emit('rate limit', 'Updating profile too quickly. Please wait a moment.');
        }
        if (!isPlainObject(user)) return;

        let cleanName = normalizeName(user.name || 'Guest').substring(0, 30) || 'Guest';
        if (isReservedBotName(cleanName)) cleanName = 'Guest';

        const cleanAvatar = getSafeServerAvatar(user.avatar, cleanName);
        const cleanAbout = normalizeName(user.about || 'Using KittChat').substring(0, 100) || 'Using KittChat';
        const cleanColor = sanitizeColor(user.color, '#dcf8c6');

        const existingSession = activeUsersById.get(socket.id);
        if (existingSession) {
            existingSession.name = cleanName;
            existingSession.avatar = cleanAvatar;
            existingSession.about = cleanAbout;
            existingSession.color = cleanColor;
        } else {
            activeUsersById.set(socket.id, {
                name: cleanName,
                avatar: cleanAvatar,
                about: cleanAbout,
                color: cleanColor,
                userId: verifiedUserId,
                id: verifiedUserId
            });
        }

        usersStore.set(verifiedUserId, { userId: verifiedUserId, name: cleanName, avatar: cleanAvatar, about: cleanAbout, isOnline: 1, lastSeen: Date.now(), bubbleColor: cleanColor });

        // Prune orphaned offline duplicate entries sharing the same name & avatar with no DM history
        const cleanNameLower = cleanName.toLowerCase();
        for (const [otherUid, otherRec] of usersStore.entries()) {
            if (!otherUid || otherUid === verifiedUserId || isUserOnline(otherUid)) continue;
            if (otherRec && otherRec.name && otherRec.name.trim().toLowerCase() === cleanNameLower && otherRec.avatar === cleanAvatar) {
                let hasDm = false;
                for (const r of rooms.values()) {
                    if (r && r.isDM && Array.isArray(r.dmUsers) && r.dmUsers.includes(otherUid)) {
                        hasDm = true;
                        break;
                    }
                }
                if (!hasDm) {
                    usersStore.delete(otherUid);
                }
            }
        }
        scheduleDataSave();

        db.run("INSERT OR REPLACE INTO users (userId, name, avatar, about, isOnline, lastSeen, bubbleColor) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [verifiedUserId, cleanName, cleanAvatar, cleanAbout, 1, Date.now(), cleanColor],
            (err) => { if (err) console.error('Update profile db error:', err.message); }
        );

        const roomId = activeUsersById.get(socket.id)?.roomId;
        if (roomId && roomId !== 'ai_lounge') {
            io.to(roomId).emit('room users', getUsersInRoom(roomId));
            io.to(roomId).emit('user profile updated', {
                userId: verifiedUserId,
                name: cleanName,
                avatar: cleanAvatar,
                about: cleanAbout,
                color: cleanColor
            });
        }
        refreshDmPeersForUser(verifiedUserId);
        socket.emit('dm list', getDmSummariesAndDirectory(verifiedUserId));
        socket.emit('profile updated', {
            userId: verifiedUserId,
            name: cleanName,
            avatar: cleanAvatar,
            about: cleanAbout,
            color: cleanColor
        });
    });

    socket.on('chat message', async (data) => {
        if (!isPlainObject(data)) return;

        if (!checkSocketRateLimit(socket.id, 8, 2000, 'chat_message')) {
            return socket.emit('rate limit', 'You are sending messages too quickly. Please slow down.');
        }

        const sessionUser = activeUsersById.get(socket.id);
        const roomId = (typeof data.roomId === 'string' && rooms.has(data.roomId))
            ? data.roomId
            : (sessionUser?.roomId || '');

        if (!roomId || !rooms.has(roomId)) {
            return socket.emit('action error', 'Invalid room.');
        }

        // Enforce room membership & private room authorization (never auto-join in chat message)
        if (!socket.rooms.has(roomId) || !socket.data.authorizedRooms.has(roomId)) {
            return socket.emit('action error', 'You must join this room before sending messages.');
        }

        // Enforce verified identity and prevent impersonating system bot
        let userName = (sessionUser && sessionUser.name) ? sessionUser.name : normalizeName(data.user || 'Guest').substring(0, 30);
        if (!userName || isReservedBotName(userName)) userName = 'Guest';

        const userAvatar = getSafeServerAvatar(data.avatar || (sessionUser && sessionUser.avatar), userName);
        if (sessionUser) {
            sessionUser.avatar = userAvatar;
        }
        if (usersStore.has(verifiedUserId)) {
            usersStore.get(verifiedUserId).avatar = userAvatar;
        }

        const safeText = data.text ? String(data.text).substring(0, 4000) : '';

        // Validate attached media payload strictly (safe data URI only, <= 8MB)
        let safeMedia = '';
        let isAudio = false;
        let isVideo = false;
        if (data.uploadedImage !== undefined && data.uploadedImage !== null && data.uploadedImage !== '') {
            if (typeof data.uploadedImage !== 'string' || data.uploadedImage.length > 8 * 1024 * 1024) {
                return socket.emit('action error', 'Attached media is too large (maximum 8MB).');
            }
            if (data.isAudio) {
                safeMedia = sanitizeMediaDataUrl(data.uploadedImage, ['audio']);
                isAudio = !!safeMedia;
            } else if (data.isVideo) {
                safeMedia = sanitizeMediaDataUrl(data.uploadedImage, ['video']);
                isVideo = !!safeMedia;
            } else {
                safeMedia = sanitizeMediaDataUrl(data.uploadedImage, ['image']);
            }
            if (!safeMedia) {
                return socket.emit('action error', 'Unsupported or unsafe media format.');
            }
        }

        // Validate audio metadata
        let audioDuration = 0;
        let audioWaveform = null;
        if (isAudio) {
            audioDuration = (typeof data.duration === 'number' && data.duration > 0 && data.duration <= 3600)
                ? Math.round(data.duration)
                : 0;
            if (Array.isArray(data.waveform)) {
                audioWaveform = data.waveform.slice(0, 48).map(n => {
                    const val = Number(n);
                    return isNaN(val) ? 20 : Math.max(10, Math.min(100, Math.round(val)));
                });
            }
        }

        // Validate and sanitize poll object
        let cleanPoll = null;
        if (isPlainObject(data.poll) && typeof data.poll.question === 'string' && data.poll.question.trim() && Array.isArray(data.poll.options) && data.poll.options.length >= 2) {
            const validOpts = data.poll.options
                .slice(0, 10)
                .map(opt => ({
                    text: normalizeName(opt?.text || '').substring(0, 80),
                    votes: [],
                    voterIds: []
                }))
                .filter(opt => opt.text.length > 0);
            if (validOpts.length >= 2) {
                cleanPoll = {
                    question: normalizeName(data.poll.question).substring(0, 160),
                    options: validOpts,
                    isMultiple: !!data.poll.isMultiple,
                    isAnonymous: !!data.poll.isAnonymous,
                    createdBy: verifiedUserId,
                    isClosed: false
                };
            }
        }

        // Validate and sanitize new XOX game board (server-authoritative empty board)
        const roomObjForMsg = rooms.get(roomId);
        const isDMRoom = !!(roomObjForMsg && roomObjForMsg.isDM);
        const isAILounge = roomId === 'ai_lounge';
        let cleanXox = null;
        if (isPlainObject(data.xox)) {
            const isAIRoom = isAILounge || (!isDMRoom && safeText.toLowerCase().includes('@bot'));
            cleanXox = {
                board: Array(9).fill(''),
                turn: 'X',
                players: {
                    X: userName,
                    O: isAIRoom ? '🤖 Bot' : null
                },
                playerIds: {
                    X: verifiedUserId,
                    O: isAIRoom ? 'BOT' : null
                },
                playerAvatars: {
                    X: userAvatar,
                    O: isAIRoom ? '/ai-icon.svg' : null
                },
                status: 'in_progress',
                winner: null,
                winningLine: null
            };
        }

        // Reject completely empty messages
        if (!safeText.trim() && !safeMedia && !cleanPoll && !cleanXox) {
            return;
        }

        // Sanitize replyTo reference
        let cleanReplyTo = null;
        if (isPlainObject(data.replyTo) && data.replyTo.user) {
            cleanReplyTo = {
                user: normalizeName(data.replyTo.user).substring(0, 30) || 'User',
                text: String(data.replyTo.text || '').substring(0, 150),
                msgId: sanitizeId(String(data.replyTo.msgId || ''), 80)
            };
        }

        // Generate server-authoritative unique message ID (prevent ID spoofing / historyById overwrite)
        const clientProposedId = sanitizeId(data.id, 64);
        const msgId = (clientProposedId && !historyById.has(clientProposedId))
            ? clientProposedId
            : `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

        let roomRecipientCount = 0;
        for (const [sId, u] of activeUsersById.entries()) {
            if (sId !== socket.id && u.roomId === roomId && u.userId !== verifiedUserId) {
                roomRecipientCount++;
            }
        }

        const nowMs = Date.now();
        const cleanMsg = {
            id: msgId,
            roomId,
            userId: verifiedUserId,
            user: userName,
            avatar: userAvatar,
            color: sanitizeColor(data.color || sessionUser?.color, '#dcf8c6'),
            text: safeText,
            type: 'chat',
            status: roomRecipientCount > 0 ? 'delivered' : 'sent',
            timestamp: nowMs,
            time: typeof data.time === 'string' ? data.time.substring(0, 20) : new Date(nowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }),
            isGhost: !!data.isGhost,
            isPrivateAI: isAILounge,
            targetUserId: isAILounge ? verifiedUserId : null
        };

        if (safeMedia) {
            cleanMsg.uploadedImage = safeMedia;
            if (isAudio) {
                cleanMsg.isAudio = true;
                cleanMsg.duration = audioDuration;
                if (audioWaveform) cleanMsg.waveform = audioWaveform;
            }
            if (isVideo) cleanMsg.isVideo = true;
        }
        if (cleanReplyTo) cleanMsg.replyTo = cleanReplyTo;
        if (cleanPoll) cleanMsg.poll = cleanPoll;
        if (cleanXox) cleanMsg.xox = cleanXox;

        if (!cleanMsg.isGhost) {
            db.run("INSERT INTO history VALUES (?, ?, ?, ?)", [cleanMsg.id, roomId, nowMs, JSON.stringify(cleanMsg)], (err) => {
                if (err) console.error('History insert error:', err.message);
            });
        }

        const clientMsg = sanitizeMessageForClient(cleanMsg, verifiedUserId);

        if (isAILounge) {
            emitToUserSockets(verifiedUserId, 'chat message', clientMsg, socket);
        } else {
            io.to(roomId).emit('chat message', sanitizeMessageForClient(cleanMsg, null));
        }

        // Global room alerts and push notifications: NEVER for AI Lounge, and NEVER leak private/DM room content to unauthorized users
        if (!isAILounge) {
            const roomObj = rooms.get(roomId);
            const roomName = roomObj ? roomObj.name : roomId;
            const isPrivateRoom = !!(roomObj && roomObj.isPrivate);
            const isDM = !!(roomObj && roomObj.isDM);
            let summaryText = cleanMsg.text || '';
            if (!summaryText) {
                if (cleanMsg.isAudio) summaryText = '🎤 Voice Note';
                else if (cleanMsg.isVideo) summaryText = '🎥 Video';
                else if (cleanMsg.uploadedImage) summaryText = '📷 Photo';
                else if (cleanMsg.poll) summaryText = '📊 Poll: ' + (cleanMsg.poll.question || '');
                else if (cleanMsg.xox) summaryText = '🎮 Tic-Tac-Toe (XOX) Game';
                else summaryText = 'Sent an attachment';
            }

            if (isDM) {
                const peerId = getDmPeerId(roomObj, verifiedUserId);
                roomObj.hasMessages = true;
                roomObj.lastMessage = summaryText.substring(0, 120);
                roomObj.lastSenderId = verifiedUserId;
                roomObj.lastSenderName = cleanMsg.user;
                roomObj.lastTimestamp = nowMs;
                if (!roomObj.unreadByUser || typeof roomObj.unreadByUser !== 'object') roomObj.unreadByUser = {};
                roomObj.unreadByUser[verifiedUserId] = 0;

                let peerViewingDm = false;
                if (peerId) {
                    for (const u of activeUsersById.values()) {
                        if (u && u.userId === peerId && u.roomId === roomId) {
                            peerViewingDm = true;
                            break;
                        }
                    }
                    if (!peerViewingDm) {
                        roomObj.unreadByUser[peerId] = Number(roomObj.unreadByUser[peerId] || 0) + 1;
                    }
                }
                scheduleDataSave();

                if (peerId) {
                    const dmAlertData = {
                        roomId,
                        roomName: cleanMsg.user,
                        sender: cleanMsg.user,
                        avatar: cleanMsg.avatar,
                        text: summaryText.substring(0, 180),
                        id: cleanMsg.id,
                        isDM: true,
                        peerUserId: verifiedUserId
                    };
                    for (const [, targetSocket] of io.sockets.sockets) {
                        if (targetSocket.id !== socket.id && targetSocket.data?.verifiedUserId === peerId) {
                            targetSocket.emit('global room alert', dmAlertData);
                        }
                    }
                    emitDmListToUser(peerId);
                }
                emitDmListToUser(verifiedUserId);
            } else {
                const alertData = {
                    roomId,
                    roomName,
                    sender: cleanMsg.user,
                    avatar: cleanMsg.avatar,
                    text: isPrivateRoom ? 'New message in private room' : summaryText.substring(0, 180),
                    id: cleanMsg.id
                };

                if (isPrivateRoom) {
                    // Only alert sockets authorized for this private room
                    for (const [, targetSocket] of io.sockets.sockets) {
                        if (targetSocket.id !== socket.id && targetSocket.data?.authorizedRooms?.has(roomId)) {
                            targetSocket.emit('global room alert', alertData);
                        }
                    }
                } else {
                    socket.broadcast.emit('global room alert', alertData);
                }
            }

            sendPushToAllExceptSender(verifiedUserId, cleanMsg.user, roomObj, summaryText);
        }

        // Handle AI Bot trigger with Cooldown Protection (disabled inside private 1-on-1 DMs)
        const textContent = cleanMsg.text || '';
        const isBotMention = !isDMRoom && textContent.toLowerCase().includes('@bot');

        if (isBotMention || isAILounge) {
            if (data.aiEnabled === false) {
                if (isBotMention) {
                    socket.emit('action error', 'AI Assistant is currently disabled in your Settings. Turn on "Private AI Assistant" in Settings to use @Bot.');
                }
                return;
            }

            if (cleanMsg.xox) {
                sendBotGameComment(roomId, "🎮 Challenge accepted! Make your first move as **X**, and I'll play as **O**!", verifiedUserId);
                return;
            }

            if (!canTriggerBotInRoom(roomId)) {
                return;
            }

            setTimeout(() => {
                const item = historyById.get(cleanMsg.id);
                if (item) {
                    try {
                        const m = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
                        m.status = 'read';
                        m.readBy = m.readBy || [];
                        if (!m.readBy.includes('🤖 Bot')) m.readBy.push('🤖 Bot');
                        item.data = JSON.stringify(m);
                        scheduleDataSave();
                    } catch (e) { }
                }
                if (isAILounge) {
                    emitToUserSockets(verifiedUserId, 'messages read', {
                        roomId,
                        msgIds: [cleanMsg.id],
                        reader: '🤖 Bot',
                        readAt: Date.now()
                    }, socket);
                } else {
                    io.to(roomId).emit('messages read', {
                        roomId,
                        msgIds: [cleanMsg.id],
                        reader: '🤖 Bot',
                        readAt: Date.now()
                    });
                }
            }, 180);

            emitToUserSockets(verifiedUserId, 'user typing', { name: '🤖 Bot', isTyping: true, roomId }, socket);

            setTimeout(async () => {
                try {
                    let botPrompt = textContent;
                    if (cleanMsg.replyTo && cleanMsg.replyTo.text) {
                        botPrompt = `[User is replying to ${String(cleanMsg.replyTo.user).substring(0, 30)}'s message: "${String(cleanMsg.replyTo.text).substring(0, 150)}"]\n\nUser response: ${textContent}`;
                    }

                    const reply = await askSmartBot(botPrompt);
                    const botNow = Date.now();
                    const botMsg = {
                        id: `${botNow}_${crypto.randomBytes(3).toString('hex')}_bot`,
                        user: '🤖 Bot',
                        text: reply,
                        roomId,
                        type: 'chat',
                        status: 'delivered',
                        timestamp: botNow,
                        time: new Date(botNow).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }),
                        color: '#00a884',
                        avatar: '/ai-icon.svg',
                        replyTo: cleanMsg.replyTo ? { user: cleanMsg.user, text: textContent.substring(0, 120) || 'Message', msgId: cleanMsg.id } : null,
                        isPrivateAI: true,
                        targetUserId: verifiedUserId
                    };

                    if (!isAILounge) {
                        botMsg.privateNotice = '🔒 Private to you';
                    }

                    emitToUserSockets(verifiedUserId, 'user typing', { name: '🤖 Bot', isTyping: false, roomId }, socket);

                    db.run("INSERT INTO history VALUES (?, ?, ?, ?)", [botMsg.id, roomId, botNow, JSON.stringify(botMsg)], (err) => {
                        if (err) console.error('Bot history insert error:', err.message);
                    });

                    emitToUserSockets(verifiedUserId, 'chat message', sanitizeMessageForClient(botMsg, verifiedUserId), socket);
                } catch (botErr) {
                    console.error("Bot generation error:", botErr);
                    emitToUserSockets(verifiedUserId, 'user typing', { name: '🤖 Bot', isTyping: false, roomId }, socket);
                }
            }, 80);
        }
    });

    socket.on('vote poll', (payload) => {
        if (!checkSocketRateLimit(socket.id, 12, 2000, 'vote_poll')) return;
        if (!isPlainObject(payload)) return;

        const msgId = sanitizeId(payload.msgId, 64);
        const optionIndex = Number(payload.optionIndex);
        if (!msgId || !Number.isInteger(optionIndex) || optionIndex < 0) return;

        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        if (data.isPrivateAI && data.targetUserId !== verifiedUserId && data.userId !== verifiedUserId) return;

        if (data.poll && !data.poll.isClosed && data.poll.options[optionIndex]) {
            const voterName = activeUsersById.get(socket.id)?.name || 'Guest';
            const opt = data.poll.options[optionIndex];
            opt.votes = Array.isArray(opt.votes) ? opt.votes : [];
            opt.voterIds = Array.isArray(opt.voterIds) ? opt.voterIds : [];

            const hasVotedThisOpt = opt.voterIds.includes(verifiedUserId);

            if (data.poll.isMultiple) {
                if (hasVotedThisOpt) {
                    const idx = opt.voterIds.indexOf(verifiedUserId);
                    opt.voterIds.splice(idx, 1);
                    if (idx < opt.votes.length) opt.votes.splice(idx, 1);
                } else {
                    opt.voterIds.push(verifiedUserId);
                    opt.votes.push(voterName);
                }
            } else {
                data.poll.options.forEach(o => {
                    o.voterIds = Array.isArray(o.voterIds) ? o.voterIds : [];
                    o.votes = Array.isArray(o.votes) ? o.votes : [];
                    const idx = o.voterIds.indexOf(verifiedUserId);
                    if (idx !== -1) {
                        o.voterIds.splice(idx, 1);
                        if (idx < o.votes.length) o.votes.splice(idx, 1);
                    }
                });
                if (!hasVotedThisOpt) {
                    opt.voterIds.push(verifiedUserId);
                    opt.votes.push(voterName);
                }
            }
            item.data = JSON.stringify(data);
            scheduleDataSave();
            emitPollUpdate(data);
        }
    });

    socket.on('close poll', (payload) => {
        if (!checkSocketRateLimit(socket.id, 8, 5000, 'close_poll')) return;
        if (!isPlainObject(payload)) return;

        const msgId = sanitizeId(payload.msgId, 64);
        if (!msgId) return;

        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;

        if (data.poll) {
            const isCreator = data.poll.createdBy === verifiedUserId || data.userId === verifiedUserId;
            if (!isCreator) {
                return socket.emit('action error', 'Only the poll creator can end this poll.');
            }

            data.poll.isClosed = true;
            item.data = JSON.stringify(data);
            scheduleDataSave();
            emitPollUpdate(data);
        }
    });

    // ==========================
    // 🎮 XOX (TIC TAC TOE) GAME ENGINE WITH AI OPPONENT
    // ==========================
    const XOX_WINNING_COMBOS = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6]
    ];

    function evaluateXoxBoard(board) {
        for (const combo of XOX_WINNING_COMBOS) {
            const [a, b, c] = combo;
            if (board[a] && board[a] === board[b] && board[a] === board[c]) {
                return { winner: board[a], winningLine: combo, status: 'won' };
            }
        }
        if (board.every(cell => cell !== '')) {
            return { winner: null, winningLine: null, status: 'draw' };
        }
        return { winner: null, winningLine: null, status: 'in_progress' };
    }

    function sendBotGameComment(roomId, text, targetUserId = null) {
        setTimeout(() => {
            const nowMs = Date.now();
            const botMsg = {
                id: `${nowMs}_${crypto.randomBytes(3).toString('hex')}_bot_game`,
                user: '🤖 Bot',
                text: text,
                roomId,
                type: 'chat',
                status: 'delivered',
                timestamp: nowMs,
                time: new Date(nowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }),
                color: '#00a884',
                avatar: '/ai-icon.svg',
                isPrivateAI: roomId === 'ai_lounge' || !!targetUserId,
                targetUserId: targetUserId || null
            };
            db.run("INSERT INTO history VALUES (?, ?, ?, ?)", [botMsg.id, roomId, nowMs, JSON.stringify(botMsg)], (err) => {
                if (err) console.error('Game bot history insert error:', err.message);
            });
            const safeBotMsg = sanitizeMessageForClient(botMsg, targetUserId);
            if (roomId === 'ai_lounge' || targetUserId) {
                emitToUserSockets(targetUserId, 'chat message', safeBotMsg);
            } else {
                io.to(roomId).emit('chat message', safeBotMsg);
            }
        }, 350);
    }

    function getBestXoxMove(board, aiSymbol = 'O', humanSymbol = 'X') {
        const emptyIndices = [];
        board.forEach((val, idx) => {
            if (!val) emptyIndices.push(idx);
        });

        if (emptyIndices.length === 0) return -1;

        for (const idx of emptyIndices) {
            board[idx] = aiSymbol;
            const win = XOX_WINNING_COMBOS.some(([a, b, c]) => board[a] === aiSymbol && board[b] === aiSymbol && board[c] === aiSymbol);
            board[idx] = '';
            if (win) return idx;
        }

        for (const idx of emptyIndices) {
            board[idx] = humanSymbol;
            const block = XOX_WINNING_COMBOS.some(([a, b, c]) => board[a] === humanSymbol && board[b] === humanSymbol && board[c] === humanSymbol);
            board[idx] = '';
            if (block) return idx;
        }

        if (emptyIndices.includes(4)) return 4;

        const corners = [0, 2, 6, 8].filter(c => emptyIndices.includes(c));
        if (corners.length > 0) {
            return corners[Math.floor(Math.random() * corners.length)];
        }

        return emptyIndices[Math.floor(Math.random() * emptyIndices.length)];
    }

    function scheduleBotXoxMove(msgId, roomId, targetUserId = null) {
        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) {
            return;
        }

        if (!data || !data.xox || data.xox.status !== 'in_progress' || data.xox.turn !== 'O') return;

        if (roomId === 'ai_lounge' || targetUserId) {
            emitToUserSockets(targetUserId, 'user typing', { name: '🤖 Bot', avatar: '/ai-icon.svg', isTyping: true, roomId });
        } else {
            io.to(roomId).emit('user typing', { name: '🤖 Bot', avatar: '/ai-icon.svg', isTyping: true });
        }

        setTimeout(() => {
            const freshItem = historyById.get(msgId);
            const stopTyping = () => {
                if (roomId === 'ai_lounge' || targetUserId) {
                    emitToUserSockets(targetUserId, 'user typing', { name: '🤖 Bot', isTyping: false, roomId });
                } else {
                    io.to(roomId).emit('user typing', { name: '🤖 Bot', isTyping: false });
                }
            };

            if (!freshItem) { stopTyping(); return; }

            let freshData;
            try {
                freshData = typeof freshItem.data === 'string' ? JSON.parse(freshItem.data) : freshItem.data;
            } catch (e) { stopTyping(); return; }

            if (!freshData || !freshData.xox || freshData.xox.status !== 'in_progress' || freshData.xox.turn !== 'O') {
                stopTyping();
                return;
            }

            const moveIdx = getBestXoxMove(freshData.xox.board, 'O', 'X');
            if (moveIdx !== -1) {
                freshData.xox.board[moveIdx] = 'O';
                freshData.xox.players.O = '🤖 Bot';
                freshData.xox.playerAvatars.O = '/ai-icon.svg';

                const evalRes = evaluateXoxBoard(freshData.xox.board);
                freshData.xox.status = evalRes.status;
                freshData.xox.winner = evalRes.winner;
                freshData.xox.winningLine = evalRes.winningLine;

                if (evalRes.status === 'in_progress') {
                    freshData.xox.turn = 'X';
                }

                freshItem.data = JSON.stringify(freshData);
                scheduleDataSave();

                stopTyping();
                const safeUpdated = sanitizeMessageForClient(freshData, targetUserId);
                if (roomId === 'ai_lounge' || targetUserId) {
                    emitToUserSockets(targetUserId, 'xox updated', safeUpdated);
                } else {
                    io.to(roomId).emit('xox updated', safeUpdated);
                }

                if (evalRes.status === 'won' && evalRes.winner === 'O') {
                    sendBotGameComment(roomId, "🎉 Good game! I got 3 in a row. Tap 'Play Again' for a rematch!", targetUserId);
                } else if (evalRes.status === 'draw') {
                    sendBotGameComment(roomId, "🤝 Well played! A perfectly matched tie. Tap 'Play Again' to go again!", targetUserId);
                }
            } else {
                stopTyping();
            }
        }, 550);
    }

    socket.on('play xox move', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 3000, 'xox_move')) return;
        if (!isPlainObject(payload)) return;

        const msgId = sanitizeId(payload.msgId, 64);
        const index = Number(payload.index);
        if (!msgId || !Number.isInteger(index) || index < 0 || index > 8) return;

        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !data.xox) return;
        if (!socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        if (data.isPrivateAI && data.targetUserId !== verifiedUserId && data.userId !== verifiedUserId) return;

        if (data.xox.status !== 'in_progress') {
            return socket.emit('xox error', { msgId, message: "🎮 This game has ended! Tap 'Play Again' to start a rematch." });
        }

        const board = data.xox.board;
        if (board[index] !== '') {
            return socket.emit('xox error', { msgId, message: "✨ That square is already taken!" });
        }

        const currentTurn = data.xox.turn || 'X';
        const players = data.xox.players || { X: null, O: null };
        const playerIds = data.xox.playerIds || { X: data.userId, O: null };
        data.xox.playerIds = playerIds;
        data.xox.playerAvatars = data.xox.playerAvatars || { X: null, O: null };

        // Server-authoritative player identity (ignore spoofed client userName/avatar)
        const sessionUser = activeUsersById.get(socket.id);
        const player = sessionUser?.name || 'Guest';
        const avatar = getSafeServerAvatar(sessionUser?.avatar || usersStore.get(verifiedUserId)?.avatar, player);

        if ((data.roomId === 'ai_lounge' || String(data.text || '').toLowerCase().includes('@bot')) && !players.O) {
            players.O = '🤖 Bot';
            playerIds.O = 'BOT';
            data.xox.playerAvatars.O = '/ai-icon.svg';
        }

        if (currentTurn === 'X') {
            if (!playerIds.X && !players.X) {
                players.X = player;
                playerIds.X = verifiedUserId;
                data.xox.playerAvatars.X = avatar;
            } else if ((playerIds.X && playerIds.X !== verifiedUserId) || (!playerIds.X && players.X !== player)) {
                return socket.emit('xox error', { msgId, message: `🌸 It's ${players.X}'s (X) turn! Please wait for them to move.` });
            }
        } else if (currentTurn === 'O') {
            if (!players.O) {
                if (playerIds.X === verifiedUserId) {
                    return socket.emit('xox error', { msgId, message: "🎮 You are Player X! Waiting for your opponent to take O." });
                }
                players.O = player;
                playerIds.O = verifiedUserId;
                data.xox.playerAvatars.O = avatar;
            } else if (players.O === '🤖 Bot' || playerIds.O === 'BOT') {
                return socket.emit('xox error', { msgId, message: "🤖 AI Bot is thinking..." });
            } else if ((playerIds.O && playerIds.O !== verifiedUserId) || (!playerIds.O && players.O !== player)) {
                return socket.emit('xox error', { msgId, message: `🌸 It's ${players.O}'s (O) turn! Please wait for them to move.` });
            }
        }

        board[index] = currentTurn;
        data.xox.players = players;

        const evalRes = evaluateXoxBoard(board);
        data.xox.status = evalRes.status;
        data.xox.winner = evalRes.winner;
        data.xox.winningLine = evalRes.winningLine;

        if (evalRes.status === 'in_progress') {
            data.xox.turn = currentTurn === 'X' ? 'O' : 'X';
        }

        item.data = JSON.stringify(data);
        scheduleDataSave();

        const safeUpdated = sanitizeMessageForClient(data, verifiedUserId);
        if (data.roomId === 'ai_lounge') {
            emitToUserSockets(data.userId, 'xox updated', safeUpdated);
        } else {
            io.to(data.roomId).emit('xox updated', safeUpdated);
        }

        const isAIGame = data.roomId === 'ai_lounge' || players.O === '🤖 Bot' || String(data.text || '').toLowerCase().includes('@bot');
        if (isAIGame) {
            if (evalRes.status === 'won' && evalRes.winner === 'X') {
                sendBotGameComment(data.roomId, "🏆 Brilliant move! You got 3 in a row and won! Rematch?", data.userId);
            } else if (evalRes.status === 'draw') {
                sendBotGameComment(data.roomId, "🤝 Well played! It's a draw! Tap 'Play Again' to go again.", data.userId);
            } else if (evalRes.status === 'in_progress' && data.xox.turn === 'O') {
                scheduleBotXoxMove(msgId, data.roomId, data.roomId === 'ai_lounge' ? data.userId : null);
            }
        }
    });

    socket.on('reset xox game', (payload) => {
        if (!checkSocketRateLimit(socket.id, 8, 5000, 'xox_reset')) return;
        if (!isPlainObject(payload)) return;

        const msgId = sanitizeId(payload.msgId, 64);
        if (!msgId) return;

        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !data.xox) return;
        if (!socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        if (data.isPrivateAI && data.targetUserId !== verifiedUserId && data.userId !== verifiedUserId) return;

        const pIds = data.xox.playerIds || {};
        const isParticipant = data.userId === verifiedUserId || pIds.X === verifiedUserId || pIds.O === verifiedUserId;
        if (!isParticipant && data.xox.status === 'in_progress') {
            return socket.emit('xox error', { msgId, message: 'Only the game players can reset an active match.' });
        }

        const isAIGame = data.roomId === 'ai_lounge' || data.xox.players?.O === '🤖 Bot';
        data.xox.board = Array(9).fill('');
        data.xox.status = 'in_progress';
        data.xox.winner = null;
        data.xox.winningLine = null;
        data.xox.turn = 'X';
        if (isAIGame) {
            data.xox.players.O = '🤖 Bot';
            if (data.xox.playerIds) data.xox.playerIds.O = 'BOT';
            data.xox.playerAvatars.O = '/ai-icon.svg';
        }
        item.data = JSON.stringify(data);
        scheduleDataSave();
        const safeUpdated = sanitizeMessageForClient(data, verifiedUserId);
        if (data.roomId === 'ai_lounge') {
            emitToUserSockets(data.userId, 'xox updated', safeUpdated);
        } else {
            io.to(data.roomId).emit('xox updated', safeUpdated);
        }

        if (isAIGame) {
            sendBotGameComment(data.roomId, "✨ Rematch started! Your turn as **X**.", data.roomId === 'ai_lounge' ? data.userId : null);
        }
    });

    socket.on('react message', (payload) => {
        if (!checkSocketRateLimit(socket.id, 12, 2000, 'react')) return;
        if (!isPlainObject(payload)) return;

        const msgId = sanitizeId(payload.msgId, 64);
        const rawEmoji = normalizeName(payload.emoji);
        if (!msgId || !rawEmoji || rawEmoji.length > 24 || hasUnsafeKey(rawEmoji) || /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(rawEmoji)) return;
        const cleanEmoji = rawEmoji.substring(0, 10);
        if (!cleanEmoji || hasUnsafeKey(cleanEmoji)) return;

        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        if (data.isPrivateAI && data.targetUserId !== verifiedUserId && data.userId !== verifiedUserId) return;

        if (!data.reactions || typeof data.reactions !== 'object') {
            data.reactions = {};
        }
        const keys = Object.keys(data.reactions);
        if (keys.length < 20 || Object.hasOwn(data.reactions, cleanEmoji)) {
            const currentCount = Object.hasOwn(data.reactions, cleanEmoji) ? (Number(data.reactions[cleanEmoji]) || 0) : 0;
            data.reactions[cleanEmoji] = currentCount + 1;
            item.data = JSON.stringify(data);
            scheduleDataSave();
            if (data.isPrivateAI) {
                emitToUserSockets(data.targetUserId || data.userId, 'update reactions', { id: msgId, reactions: data.reactions });
            } else {
                io.to(data.roomId).emit('update reactions', { id: msgId, reactions: data.reactions });
            }
        }
    });

    // 🔒 Authorization Protected: Only original verified author can edit
    socket.on('edit message', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 3000, 'edit')) {
            return socket.emit('rate limit', 'Too many requests. Please slow down.');
        }
        if (!isPlainObject(payload)) return;

        const msgId = sanitizeId(payload.msgId, 64);
        const newText = payload.newText;

        if (!msgId || typeof newText !== 'string' || !newText.trim() || newText.length > 4000) {
            return socket.emit('action error', 'Invalid message content (maximum 4000 characters).');
        }

        const item = historyById.get(msgId);
        if (!item) return socket.emit('action error', 'Message not found.');

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) {
            return socket.emit('action error', 'Permission denied.');
        }

        const isAuthor = data.userId && data.userId === verifiedUserId;
        if (!isAuthor) {
            return socket.emit('action error', 'Permission denied: You can only edit your own messages.');
        }

        data.text = newText.trim().substring(0, 4000);
        data.isEdited = true;
        item.data = JSON.stringify(data);
        scheduleDataSave();
        if (data.isPrivateAI) {
            emitToUserSockets(verifiedUserId, 'message edited', { id: msgId, newText: data.text });
        } else {
            io.to(data.roomId).emit('message edited', { id: msgId, newText: data.text });
        }
    });

    // 🔒 Authorization Protected: Only original verified author or room creator can delete
    socket.on('delete message', (rawMsgId) => {
        if (!checkSocketRateLimit(socket.id, 8, 3000, 'delete')) {
            return socket.emit('rate limit', 'Too many requests. Please slow down.');
        }

        const msgId = sanitizeId(rawMsgId, 64);
        if (!msgId) return;

        const item = historyById.get(msgId);
        if (!item) return socket.emit('action error', 'Message not found.');

        const idx = historyStore.indexOf(item);
        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) {
            return socket.emit('action error', 'Permission denied.');
        }

        const room = rooms.get(data.roomId);
        const isRoomCreator = room && room.createdBy === verifiedUserId;
        const isAuthor = data.userId && data.userId === verifiedUserId;

        if (!isAuthor && !isRoomCreator) {
            return socket.emit('action error', 'Permission denied: You can only delete your own messages.');
        }

        if (idx !== -1) historyStore.splice(idx, 1);
        historyById.delete(msgId);
        scheduleDataSave();
        if (data.isPrivateAI) {
            emitToUserSockets(data.targetUserId || verifiedUserId, 'message edited', { id: msgId, newText: '🚫 Message deleted' });
        } else {
            io.to(data.roomId).emit('message edited', { id: msgId, newText: '🚫 Message deleted' });
        }
    });

    socket.on('pin message', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 5000, 'pin')) return;
        if (!isPlainObject(payload) || !isPlainObject(payload.msg)) return;

        const roomId = activeUsersById.get(socket.id)?.roomId;
        if (roomId && rooms.has(roomId) && socket.rooms.has(roomId) && socket.data.authorizedRooms.has(roomId)) {
            const room = rooms.get(roomId);
            const canPin = room && (room.isDM
                ? (Array.isArray(room.dmUsers) && room.dmUsers.includes(verifiedUserId))
                : room.createdBy === verifiedUserId);
            if (!canPin) {
                return socket.emit('action error', 'Only the room creator can pin messages.');
            }
            const cleanMsg = {
                user: normalizeName(payload.msg.user || 'User').substring(0, 30),
                text: String(payload.msg.text || 'Pinned Item').substring(0, 300)
            };
            room.pinnedMessage = cleanMsg;
            scheduleDataSave();
            io.to(roomId).emit('pinned updated', cleanMsg);
        }
    });

    socket.on('unpin message', () => {
        if (!checkSocketRateLimit(socket.id, 6, 5000, 'unpin')) return;
        const roomId = activeUsersById.get(socket.id)?.roomId;
        if (roomId && rooms.has(roomId) && socket.rooms.has(roomId) && socket.data.authorizedRooms.has(roomId)) {
            const room = rooms.get(roomId);
            const canUnpin = room && (room.isDM
                ? (Array.isArray(room.dmUsers) && room.dmUsers.includes(verifiedUserId))
                : room.createdBy === verifiedUserId);
            if (!canUnpin) {
                return socket.emit('action error', 'Only the room creator can unpin messages.');
            }
            room.pinnedMessage = null;
            scheduleDataSave();
            io.to(roomId).emit('pinned updated', null);
        }
    });

    // 🔒 Protect System Rooms and Sanitize Inputs
    socket.on('update group info', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 5000, 'group_info')) return;
        if (!isPlainObject(payload)) return;

        const roomId = sanitizeId(payload.roomId, 64);
        if (!roomId || !rooms.has(roomId)) return socket.emit('action error', 'Room not found');
        if (roomId === 'lobby' || roomId === 'ai_lounge') {
            return socket.emit('action error', 'Default system rooms cannot be renamed.');
        }

        if (!socket.rooms.has(roomId) || !socket.data.authorizedRooms.has(roomId)) {
            return socket.emit('action error', 'Permission denied.');
        }

        const targetRoom = rooms.get(roomId);
        if (targetRoom && targetRoom.isDM) {
            return socket.emit('action error', 'Direct messages cannot be renamed.');
        }
        if (!targetRoom || targetRoom.createdBy !== verifiedUserId) {
            return socket.emit('action error', 'Only the room creator can update group info.');
        }

        if (payload.name && typeof payload.name === 'string') {
            const cleanName = normalizeName(payload.name).substring(0, 40);
            if (cleanName) targetRoom.name = cleanName;
        }
        if (payload.logo && typeof payload.logo === 'string') {
            const safeLogo = getSafeRoomLogo(payload.logo);
            if (safeLogo) targetRoom.logo = safeLogo;
        }
        scheduleDataSave();
        io.to(roomId).emit('group info updated', {
            id: targetRoom.id,
            name: targetRoom.name,
            logo: getSafeRoomLogo(targetRoom.logo),
            isPrivate: targetRoom.isPrivate === 1
        });
        broadcastRooms();
    });

    socket.on('mark read', (payload) => {
        if (!checkSocketRateLimit(socket.id, 20, 3000, 'mark_read')) return;
        const sessionUser = activeUsersById.get(socket.id);
        if (!sessionUser) return;

        const targetRoomId = (isPlainObject(payload) && typeof payload.roomId === 'string') ? sanitizeId(payload.roomId, 64) : sessionUser.roomId;
        if (!targetRoomId || !socket.rooms.has(targetRoomId) || !socket.data.authorizedRooms.has(targetRoomId)) return;

        const targetMsgId = (isPlainObject(payload) && typeof payload.msgId === 'string') ? sanitizeId(payload.msgId, 64) : null;
        const readMsgIds = [];

        for (let i = historyStore.length - 1; i >= 0; i--) {
            const h = historyStore[i];
            if (h.roomId === targetRoomId) {
                try {
                    const m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
                    if (m.isPrivateAI && m.targetUserId !== verifiedUserId && m.userId !== verifiedUserId) continue;
                    const isOtherUserMsg = m.userId && m.userId !== verifiedUserId;

                    if (isOtherUserMsg) {
                        if (!targetMsgId || m.id === targetMsgId) {
                            if (m.status !== 'read') {
                                m.status = 'read';
                                m.readAt = Date.now();
                                m.readBy = m.readBy || [];
                                if (!m.readBy.includes(sessionUser.name)) m.readBy.push(sessionUser.name);
                                h.data = JSON.stringify(m);
                                readMsgIds.push(m.id);
                            }
                            if (targetMsgId && m.id === targetMsgId) break;
                        }
                    }
                } catch (e) { }
            }
        }

        const targetRoomObj = rooms.get(targetRoomId);
        if (targetRoomObj && targetRoomObj.isDM) {
            if (!targetRoomObj.unreadByUser || typeof targetRoomObj.unreadByUser !== 'object') targetRoomObj.unreadByUser = {};
            if (targetRoomObj.unreadByUser[verifiedUserId]) {
                targetRoomObj.unreadByUser[verifiedUserId] = 0;
                scheduleDataSave();
                emitDmListToUser(verifiedUserId);
            }
        }

        if (readMsgIds.length > 0) {
            scheduleDataSave();
            if (targetRoomId === 'ai_lounge') {
                emitToUserSockets(verifiedUserId, 'messages read', {
                    roomId: targetRoomId,
                    msgIds: readMsgIds,
                    reader: sessionUser.name,
                    readAt: Date.now()
                });
            } else {
                io.to(targetRoomId).emit('messages read', {
                    roomId: targetRoomId,
                    msgIds: readMsgIds,
                    reader: sessionUser.name,
                    readAt: Date.now()
                });
            }
        }
    });

    socket.on('get user info', (query) => {
        if (!checkSocketRateLimit(socket.id, 20, 3000, 'user_info')) return;
        const targetUid = isPlainObject(query) ? sanitizeId(query.userId, 64) : '';
        const rawName = isPlainObject(query) ? query.name : query;
        const safeName = normalizeName(rawName).substring(0, 30);
        if (!targetUid && !safeName) return;

        let matched = null;
        if (targetUid) {
            matched = getUserPublicProfile(targetUid);
        }
        if (!matched && safeName) {
            for (const u of activeUsersById.values()) {
                if (u && u.name && u.name.toLowerCase() === safeName.toLowerCase()) {
                    matched = u;
                    break;
                }
            }
        }
        if (!matched && safeName) {
            for (const storeData of usersStore.values()) {
                if (storeData && storeData.name && storeData.name.toLowerCase() === safeName.toLowerCase()) {
                    matched = storeData;
                    break;
                }
            }
        }

        const displayName = matched?.name || safeName || 'User';
        const isBot = displayName === '🤖 Bot' || isReservedBotName(displayName);
        const matchedUid = isBot ? 'BOT' : (matched?.userId || matched?.id || null);
        const defaultAvatar = isBot
            ? '/ai-icon.svg'
            : `https://api.dicebear.com/7.x/lorelei/svg?seed=${encodeURIComponent(displayName)}`;

        const finalAvatar = getSafeServerAvatar(matched?.avatar, displayName) || defaultAvatar;
        const finalAbout = (matched && matched.about) ? matched.about : (isBot ? 'Official AI Assistant' : 'Hey there! I am using KittChat.');
        const finalColor = (matched && (matched.color || matched.bubbleColor)) ? (matched.color || matched.bubbleColor) : '#dcf8c6';

        let isUserOnlineFlag = isBot;
        if (!isUserOnlineFlag && matchedUid) {
            isUserOnlineFlag = isUserOnline(matchedUid);
        } else if (!isUserOnlineFlag && safeName) {
            for (const u of activeUsersById.values()) {
                if (u.name && u.name.toLowerCase() === safeName.toLowerCase()) {
                    isUserOnlineFlag = true;
                    break;
                }
            }
        }

        socket.emit('user info result', {
            userId: matchedUid,
            name: displayName,
            avatar: finalAvatar,
            about: finalAbout,
            color: finalColor,
            isOnline: isUserOnlineFlag,
            isBot,
            isSelf: !!(matchedUid && matchedUid === verifiedUserId),
            lastSeen: matched?.lastSeen || 0
        });
    });

    socket.on('typing', (isTyping) => {
        if (!checkSocketRateLimit(socket.id, 25, 3000, 'typing')) return;
        const userData = activeUsersById.get(socket.id);
        const roomId = userData?.roomId;
        if (roomId && roomId !== 'ai_lounge' && socket.rooms.has(roomId)) {
            const userName = userData?.name || 'Someone';
            socket.to(roomId).emit('user typing', {
                name: userName,
                avatar: getSafeServerAvatar(userData?.avatar, userName),
                isTyping: !!isTyping
            });
        }
    });

    socket.on('disconnect', () => {
        const count = socketsPerIp.get(clientIp) || 1;
        if (count <= 1) socketsPerIp.delete(clientIp);
        else socketsPerIp.set(clientIp, count - 1);

        const userData = activeUsersById.get(socket.id);
        if (userData) {
            db.run(`UPDATE users SET isOnline = 0, lastSeen = ? WHERE userId = ?`, [Date.now(), userData.userId], (err) => {
                if (err) console.error('Update offline status error:', err.message);
            });
            if (userData.roomId && userData.roomId !== 'ai_lounge') {
                activeUsersById.delete(socket.id);
                io.to(userData.roomId).emit('room users', getUsersInRoom(userData.roomId));
                io.to(userData.roomId).emit('user typing', { name: userData.name, isTyping: false });
            } else {
                activeUsersById.delete(socket.id);
            }
            refreshDmPeersForUser(userData.userId);
        }
        for (const key of socketRateLimits.keys()) {
            if (key.startsWith(`${socket.id}:`)) {
                socketRateLimits.delete(key);
            }
        }
    });
});

function handleGracefulShutdown() {
    if (saveTimeout) {
        clearTimeout(saveTimeout);
        saveTimeout = null;
    }
    saveChatDataNow();
    process.exit(0);
}
process.on('SIGINT', handleGracefulShutdown);
process.on('SIGTERM', handleGracefulShutdown);

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`🚀 Secure KittChat server running on http://0.0.0.0:${PORT}`));
