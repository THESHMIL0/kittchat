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
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const webPush = require('web-push');

const scryptAsync = promisify(crypto.scrypt);

const app = express();
const server = http.createServer(app);

// Disable X-Powered-By header to prevent info disclosure
app.disable('x-powered-by');

// Trust reverse proxies (such as Render.com proxy)
app.set('trust proxy', 1);

// Production mode & clickjacking protection (preview iframe embedding opt-in via ALLOW_IFRAME_PREVIEW=true or non-production)
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOW_IFRAME_PREVIEW = process.env.ALLOW_IFRAME_PREVIEW === 'true' || !IS_PROD;

// HTTP Security Headers via Helmet - strict script-src with zero unsafe-inline
app.use(helmet({
    frameguard: ALLOW_IFRAME_PREVIEW ? false : { action: 'sameorigin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://www.youtube.com", "https://s.ytimg.com"],
            scriptSrcAttr: ["'none'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "blob:", "https:"],
            mediaSrc: ["'self'", "data:", "blob:", "https:"],
            connectSrc: ["'self'", "ws:", "wss:", "https:"],
            frameSrc: ["'self'", "https://www.youtube.com", "https://www.youtube-nocookie.com"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            objectSrc: ["'none'"],
            frameAncestors: ALLOW_IFRAME_PREVIEW ? ["*"] : ["'self'"],
            upgradeInsecureRequests: null
        }
    }
}));

// Only remove X-Frame-Options when iframe preview mode is explicitly enabled
if (ALLOW_IFRAME_PREVIEW) {
    app.use((req, res, next) => {
        res.removeHeader('X-Frame-Options');
        next();
    });
}

// Durable storage directory (set DATA_DIR=/var/data on Render Persistent Disk)
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { console.error('DATA_DIR mkdir error:', e.message); }

// Optional Stage 2 free-tier storage adapters (Neon Postgres + Supabase Storage)
const pgStore = require('./storage/postgres');
const mediaStore = require('./storage/media');
const musicEngine = require('./storage/music');

// Setup Web Push VAPID keys with persistence
const VAPID_KEY_FILE = path.join(DATA_DIR, 'vapid-keys.json');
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
        clean === '🤖 kittbot' ||
        alphaOnly === 'bot' ||
        alphaOnly === 'kittbot' ||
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

function validateMediaMagicBytes(dataUrl, kind) {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return false;
    const header = dataUrl.slice(0, commaIdx).toLowerCase();
    const b64Head = dataUrl.slice(commaIdx + 1, commaIdx + 65);
    let bytes;
    try {
        bytes = Buffer.from(b64Head, 'base64');
    } catch (e) {
        return false;
    }
    if (!bytes || bytes.length < 4) return false;

    const startsWith = (...sig) => sig.every((b, i) => bytes[i] === b);
    const asciiAt = (offset, str) => {
        if (bytes.length < offset + str.length) return false;
        return bytes.slice(offset, offset + str.length).toString('ascii') === str;
    };

    if (kind === 'image') {
        if (header.includes('image/png')) return startsWith(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A);
        if (header.includes('image/jpeg') || header.includes('image/jpg')) return startsWith(0xFF, 0xD8, 0xFF);
        if (header.includes('image/gif')) return asciiAt(0, 'GIF87a') || asciiAt(0, 'GIF89a');
        if (header.includes('image/webp')) return asciiAt(0, 'RIFF') && asciiAt(8, 'WEBP');
        return false;
    }
    if (kind === 'video') {
        if (header.includes('video/webm')) return startsWith(0x1A, 0x45, 0xDF, 0xA3);
        if (header.includes('video/ogg')) return asciiAt(0, 'OggS');
        if (header.includes('video/mp4') || header.includes('video/quicktime')) return asciiAt(4, 'ftyp');
        return false;
    }
    if (kind === 'audio') {
        if (header.includes('audio/webm')) return startsWith(0x1A, 0x45, 0xDF, 0xA3);
        if (header.includes('audio/ogg')) return asciiAt(0, 'OggS');
        if (header.includes('audio/wav')) return asciiAt(0, 'RIFF') && asciiAt(8, 'WAVE');
        if (header.includes('audio/mp4') || header.includes('audio/aac')) {
            return asciiAt(4, 'ftyp') || startsWith(0xFF, 0xF1) || startsWith(0xFF, 0xF9);
        }
        if (header.includes('audio/mpeg')) {
            return asciiAt(0, 'ID3') || startsWith(0xFF, 0xFB) || startsWith(0xFF, 0xF3) || startsWith(0xFF, 0xF2);
        }
        return false;
    }
    return false;
}

function sanitizeMediaDataUrl(val, allowedKinds = ['image']) {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 8 * 1024 * 1024) return '';

    if (allowedKinds.includes('image') && /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return validateMediaMagicBytes(trimmed, 'image') ? trimmed : '';
    }
    if (allowedKinds.includes('video') && /^data:video\/(mp4|webm|ogg|quicktime);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return validateMediaMagicBytes(trimmed, 'video') ? trimmed : '';
    }
    if (allowedKinds.includes('audio') && /^data:audio\/(webm|ogg|mp4|mpeg|wav|aac)(?:;\s*codecs=[a-zA-Z0-9._-]+)?;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return validateMediaMagicBytes(trimmed, 'audio') ? trimmed : '';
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
    const bakPath = `${filePath}.bak`;
    fs.writeFileSync(tmpPath, JSON.stringify(dataObj, null, 2), 'utf8');
    if (fs.existsSync(filePath)) {
        try { fs.copyFileSync(filePath, bakPath); } catch (e) { }
    }
    fs.renameSync(tmpPath, filePath);
}

function readJsonWithBackup(filePath) {
    for (const candidate of [filePath, `${filePath}.bak`]) {
        if (!fs.existsSync(candidate)) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
            if (candidate !== filePath) {
                console.warn(`Recovered ${path.basename(filePath)} from backup copy.`);
            }
            return parsed;
        } catch (e) {
            console.error(`Error reading ${path.basename(candidate)}:`, e.message);
        }
    }
    return null;
}

// Push subscriptions with bounded in-memory cache & file persistence
const SUB_FILE = path.join(DATA_DIR, 'push-subscriptions.json');
const pushSubscriptions = new Map(); // endpoint -> { userName, userId, subscription }

function loadPushSubscriptions() {
    const data = readJsonWithBackup(SUB_FILE);
    if (Array.isArray(data)) {
        data.forEach(item => {
            if (item && item.subscription && typeof item.subscription.endpoint === 'string' && item.subscription.endpoint.startsWith('https://')) {
                pushSubscriptions.set(item.subscription.endpoint, item);
            }
        });
        console.log(`Loaded ${pushSubscriptions.size} push subscriptions.`);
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
        icon: '/icon-192.png?v=5.0',
        badge: '/icon-192.png?v=5.0',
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
        // Suppress pushes if recipient blocked/muted sender, muted this room, or has a pending DM request
        if (subUserId) {
            if (cleanSenderUserId && isUserBlockedBy(subUserId, cleanSenderUserId)) return;
            if (cleanSenderUserId && isUserMutedBy(subUserId, cleanSenderUserId)) return;
            if (isRoomMutedBy(subUserId, roomId)) return;
            if (isDM && Array.isArray(roomObj?.requestPendingFor) && roomObj.requestPendingFor.includes(subUserId)) return;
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

// Socket.IO Server with strict buffer limits (10MB) and hardened CORS
const allowedCorsOrigins = process.env.ALLOWED_ORIGIN
    ? process.env.ALLOWED_ORIGIN.split(',').map(s => s.trim()).filter(Boolean)
    : (IS_PROD ? false : ['http://localhost:3000', 'http://127.0.0.1:3000']);
const io = new Server(server, {
    maxHttpBufferSize: 10 * 1024 * 1024,
    cors: {
        origin: allowedCorsOrigins,
        methods: ["GET", "POST"]
    }
});

// Gzip/deflate compression for ~75-82% smaller JS/CSS/HTML/JSON payloads on mobile
app.use(compression({ threshold: 1024 }));

// Express Middleware with smart static caching (versioned assets cached 7d; sw.js/HTML/stickers revalidate)
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '7d',
    etag: true,
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js') || filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else if (/[\\/]stickers[\\/]/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        }
    }
}));

const mediaUploadRateLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Upload rate limit reached, please try again shortly.' }
});

// Optional Stage 2 media upload endpoint (registered before 1mb global JSON parser)
app.post('/api/media/upload', mediaUploadRateLimiter, express.json({ limit: '12mb' }), async (req, res) => {
    const { userId, authToken, dataUrl, folder } = req.body || {};
    if (!verifyUserToken(userId, authToken)) {
        return res.status(401).json({ error: 'Invalid or missing session credentials' });
    }
    if (!mediaStore.isConfigured()) {
        return res.status(501).json({ configured: false, storage: 'inline', error: 'Cloud media storage not configured' });
    }
    try {
        const result = await mediaStore.uploadDataUrl(dataUrl, folder || 'chat');
        if (!result.ok) {
            return res.status(400).json({ error: result.error || 'Upload rejected' });
        }
        return res.json(result);
    } catch (e) {
        console.error('Media upload error:', e.message);
        return res.status(502).json({ error: 'Media upload failed' });
    }
});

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

const musicSearchRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Music search rate limit reached, please wait a moment.' }
});

app.use('/api/', apiRateLimiter);
app.use('/api/push/send-test', pushRateLimiter);
app.use('/api/push/subscribe', pushRateLimiter);
app.use('/api/push/unsubscribe', pushRateLimiter);
app.use('/api/link-preview', linkPreviewRateLimiter);
app.use('/api/music/', musicSearchRateLimiter);

app.get('/api/music/search', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim().slice(0, 140);
        if (!q || q.length < 2) return res.json({ source: 'empty', tracks: [] });
        const result = await musicEngine.searchTracks(q);
        res.json(result);
    } catch (e) {
        console.error('Music search error:', e.message);
        res.status(502).json({ error: 'Search unavailable right now. Paste any YouTube link instead.', tracks: [] });
    }
});

app.get('/api/music/resolve', async (req, res) => {
    try {
        const input = String(req.query.url || req.query.id || '').trim().slice(0, 260);
        const videoId = musicEngine.extractYoutubeId(input);
        if (!videoId) return res.status(400).json({ error: 'Invalid YouTube link or video ID.' });
        const track = await musicEngine.resolveTrack(videoId);
        if (!track) return res.status(404).json({ error: 'Could not load that YouTube track.' });
        res.json({ track });
    } catch (e) {
        console.error('Music resolve error:', e.message);
        res.status(502).json({ error: 'Could not resolve YouTube link.' });
    }
});

app.get('/api/health', (req, res) => {
    const body = {
        ok: true,
        storage: pgStore.isEnabled() ? 'postgres' : 'json',
        mediaStorage: mediaStore.getStatus(),
        rooms: rooms.size,
        uptimeSec: Math.floor(process.uptime())
    };
    if (!pgStore.isEnabled() && pgStore.isConfigured()) {
        const code = pgStore.getLastErrorCode();
        if (code) body.storageErrorCode = code;
    }
    res.json(body);
});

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
        icon: '/icon-192.png?v=5.0',
        badge: '/icon-192.png?v=5.0',
        url: '/',
        roomId: 'lobby'
    });

    const delay = Math.min(Math.max(parseInt(delayMs, 10) || 0, 0), 10000);
    if (delay > 0) {
        res.json({ success: true, delayed: true, delayMs: delay });
        setTimeout(() => {
            if (!pushSubscriptions.has(endpoint)) return;
            webPush.sendNotification(subObj.subscription, payload).catch(err => {
                if (err && (err.statusCode === 404 || err.statusCode === 410)) {
                    pushSubscriptions.delete(endpoint);
                    savePushSubscriptions();
                } else {
                    console.error('Delayed test push error:', err.message);
                }
            });
        }, delay);
    } else {
        webPush.sendNotification(subObj.subscription, payload)
            .then(() => res.json({ success: true }))
            .catch(err => {
                if (err && (err.statusCode === 404 || err.statusCode === 410)) {
                    pushSubscriptions.delete(endpoint);
                    savePushSubscriptions();
                    return res.status(410).json({ error: 'Push subscription expired. Please re-enable alerts.' });
                }
                console.error('Test push error:', err);
                res.status(500).json({ error: 'Failed to send test push notification' });
            });
    }
});

const transferCodes = new Map(); // sha256(code) -> { userId, expiresAt }
const TRANSFER_CODE_TTL_MS = 15 * 60 * 1000;
const TRANSFER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateTransferCode() {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let i = 0; i < 8; i++) raw += TRANSFER_ALPHABET[bytes[i] % TRANSFER_ALPHABET.length];
    return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function hashTransferCode(code) {
    return crypto.createHash('sha256').update(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
}

function cleanupExpiredTransferCodes() {
    const now = Date.now();
    for (const [h, rec] of transferCodes.entries()) {
        if (!rec || rec.expiresAt <= now) transferCodes.delete(h);
    }
}

const transferLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 8,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many transfer attempts. Try again later.' }
});

app.post('/api/account/transfer/create', transferLimiter, (req, res) => {
    const { userId, authToken } = req.body || {};
    if (!verifyUserToken(userId, authToken)) {
        return res.status(401).json({ error: 'Invalid or missing session credentials' });
    }
    const safeUid = sanitizeId(userId, 64);
    if (!safeUid) return res.status(400).json({ error: 'Invalid user ID' });
    const userRec = usersStore.get(safeUid);
    if (!userRec || userRec.name === 'Deleted User') {
        return res.status(404).json({ error: 'Account profile is not ready yet.' });
    }
    cleanupExpiredTransferCodes();
    for (const [h, rec] of transferCodes.entries()) {
        if (rec && rec.userId === safeUid) transferCodes.delete(h);
    }
    const code = generateTransferCode();
    const expiresAt = Date.now() + TRANSFER_CODE_TTL_MS;
    transferCodes.set(hashTransferCode(code), { userId: safeUid, expiresAt });
    res.json({ ok: true, code, expiresAt });
});

app.post('/api/account/transfer/claim', transferLimiter, (req, res) => {
    cleanupExpiredTransferCodes();
    const rawCode = String((req.body && req.body.code) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawCode.length !== 8) {
        return res.status(400).json({ error: 'Enter a valid 8-character transfer code.' });
    }
    const targetHash = hashTransferCode(rawCode);
    let matchedKey = null;
    let matchedRec = null;
    const targetBuf = Buffer.from(targetHash, 'hex');
    for (const [storedHash, rec] of transferCodes.entries()) {
        const storedBuf = Buffer.from(storedHash, 'hex');
        if (storedBuf.length === targetBuf.length && crypto.timingSafeEqual(storedBuf, targetBuf)) {
            matchedKey = storedHash;
            matchedRec = rec;
        }
    }
    if (!matchedKey || !matchedRec || matchedRec.expiresAt <= Date.now()) {
        return res.status(404).json({ error: 'Invalid or expired transfer code.' });
    }
    // Single-use: consume immediately
    transferCodes.delete(matchedKey);
    const uid = matchedRec.userId;
    const userRec = usersStore.get(uid);
    if (!userRec || userRec.name === 'Deleted User') {
        return res.status(404).json({ error: 'Account no longer exists.' });
    }
    const newAuthToken = crypto.randomBytes(32).toString('hex');
    userSecrets.set(uid, hashSessionToken(newAuthToken));
    saveChatDataNow();
    // Immediately revoke and disconnect any live sockets still using the old session
    for (const [sId, targetSocket] of io.sockets.sockets.entries()) {
        if (targetSocket.data?.verifiedUserId === uid) {
            const rId = activeUsersById.get(sId)?.roomId;
            if (rId) clearSocketTyping(targetSocket, rId);
            activeUsersById.delete(sId);
            try { targetSocket.emit('session revoked', { reason: 'transferred' }); } catch (e) { }
            targetSocket.disconnect(true);
        }
    }
    res.json({
        ok: true,
        authToken: newAuthToken,
        user: {
            id: uid,
            name: userRec.name || 'User',
            avatar: userRec.avatar || '/avatars/cat-mint.png',
            about: userRec.about || '',
            color: userRec.bubbleColor || '#dcf8c6'
        }
    });
});

app.post('/api/account/delete', (req, res) => {
    const { userId, authToken } = req.body || {};
    if (!verifyUserToken(userId, authToken)) {
        return res.status(401).json({ error: 'Invalid or missing session credentials' });
    }
    const safeUid = sanitizeId(userId, 64);
    if (!safeUid) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    // Remove push subscriptions belonging to this account
    let subsChanged = false;
    for (const [ep, rec] of pushSubscriptions.entries()) {
        if (rec && rec.userId === safeUid) {
            pushSubscriptions.delete(ep);
            subsChanged = true;
        }
    }
    if (subsChanged) savePushSubscriptions();

    // Revoke session token and remove safety preferences
    userSecrets.set(safeUid, 'LOCKED_DELETED_' + crypto.randomBytes(16).toString('hex'));
    userSafety.delete(safeUid);

    // Anonymize stored profile so DMs don't leak personal info
    if (usersStore.has(safeUid)) {
        usersStore.set(safeUid, {
            userId: safeUid,
            name: 'Deleted User',
            avatar: '/icon.svg',
            about: '',
            isOnline: 0,
            lastSeen: 0,
            bubbleColor: '#dcf8c6'
        });
    }

    // Disconnect active sockets belonging to this deleted account and clean up caches
    for (const [sId, targetSocket] of io.sockets.sockets.entries()) {
        if (targetSocket.data?.verifiedUserId === safeUid) {
            const rId = activeUsersById.get(sId)?.roomId;
            if (rId) clearSocketTyping(targetSocket, rId);
            activeUsersById.delete(sId);
            targetSocket.disconnect(true);
        }
    }
    for (const k of Array.from(lastUserMsgMap.keys())) {
        if (k.startsWith(safeUid + ':')) lastUserMsgMap.delete(k);
    }
    for (const memberSet of roomMembers.values()) {
        memberSet.delete(safeUid);
    }
    for (const key of Array.from(pairGameStats.keys())) {
        const parts = key.split('|');
        if (parts[0] === safeUid || parts[1] === safeUid) pairGameStats.delete(key);
    }
    userNotes.delete(safeUid);
    for (const lbMap of Object.values(gameLeaderboard)) {
        lbMap.delete(safeUid);
    }
    // Delete uploaded Supabase media belonging to this account's messages
    if (mediaStore.isConfigured()) {
        for (const h of historyStore) {
            try {
                const m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
                if (m && m.userId === safeUid && typeof m.uploadedImage === 'string' && m.uploadedImage.includes('/kittchat-media/')) {
                    mediaStore.deleteObjectByUrl(m.uploadedImage).catch(() => { });
                }
            } catch (e) { }
        }
    }
    scheduleRoomActivityBroadcast();
    refreshDmPeersForUser(safeUid);
    scheduleDataSave();
    res.json({ success: true });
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
                    try { response.body?.cancel?.(); } catch (e) { }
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
        const contentLen = Number(response?.headers?.get('content-length') || 0);
        if ((!contentType.includes('text/html') && !contentType.includes('application/xhtml')) || (Number.isFinite(contentLen) && contentLen > 2000000)) {
            try { response?.body?.cancel?.(); } catch (e) { }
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
    if (!storedPassword || typeof storedPassword !== 'string' || !storedPassword.includes(':')) {
        return false;
    }
    const candidate = String(password || '').slice(0, 128);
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
const DATA_FILE = path.join(DATA_DIR, 'chat-data.json');

const rooms = new Map([
    ['lobby', { id: 'lobby', name: 'Lobby', logo: '/icon.svg', isPrivate: 0, password: '', pinnedMessage: null, createdBy: 'system' }]
]);

const historyStore = []; // Array of { id, roomId, timestamp, data }
const historyById = new Map(); // O(1) message lookup: id -> historyStore item
const historyByRoom = new Map(); // O(room) indexed room history: roomId -> array
const usersStore = new Map(); // userId -> { userId, name, avatar, about, isOnline, lastSeen, bubbleColor }

function indexHistoryItem(item) {
    if (!item || !item.id || !item.roomId) return;
    historyById.set(item.id, item);
    let bucket = historyByRoom.get(item.roomId);
    if (!bucket) {
        bucket = [];
        historyByRoom.set(item.roomId, bucket);
    }
    bucket.push(item);
}

function unindexHistoryItem(item) {
    if (!item || !item.id) return;
    historyById.delete(item.id);
    if (!item.roomId) return;
    const bucket = historyByRoom.get(item.roomId);
    if (!bucket) return;
    const idx = bucket.indexOf(item);
    if (idx !== -1) bucket.splice(idx, 1);
    if (bucket.length === 0) historyByRoom.delete(item.roomId);
}
const userSecrets = new Map(); // userId -> sha256(authToken)
const roomMembers = new Map(); // roomId -> Set<userId> (authorized members for private rooms)

const userSafety = new Map(); // userId -> { blocked: [], mutedUsers: [], mutedRooms: [], dmPrivacy: 'everyone'|'requests', approvedDmPeers: [] }
const REPORTS_FILE = path.join(DATA_DIR, 'safety-reports.json');
const reportsStore = [];
const lastUserMsgMap = new Map(); // `${userId}:${roomId}` -> { text, count, lastTs, lastSentAt }

const MAX_CUSTOM_ROOMS = 150;
const MAX_DM_ROOMS = 400;
const MAX_USERS_STORE = 2000;
const MAX_USER_SECRETS = 5000;
const MAX_REPORTS = 500;

const PROFANITY_RE = /\b(f+u+c+k+(?:i+n+g?|e+r+s?|e+d+|s+)?|s+h+i+t+(?:t+i+n+g?|t+e+r+s?|s+|y+)?|b+i+t+c+h+(?:i+n+g?|e+s+|e+d+|y+)?|a+s+s+h+o+l+e+s?|c+u+n+t+s?|n+i+g+g+(?:e+r+s?|a+s?)|f+a+g+g?o+t+s?|r+e+t+a+r+d+(?:e+d+|s+)?|w+h+o+r+e+s?|s+l+u+t+s?|k+y+s+)\b/gi;

function filterProfanity(text) {
    if (typeof text !== 'string' || !text) return text;
    return text.replace(PROFANITY_RE, (match) => '*'.repeat(Math.min(match.length, 6)));
}

function getSafetyRecord(userId) {
    const cleanId = sanitizeId(userId, 64);
    if (!cleanId) return { blocked: [], mutedUsers: [], mutedRooms: [], dmPrivacy: 'everyone', approvedDmPeers: [] };
    if (!userSafety.has(cleanId)) {
        userSafety.set(cleanId, { blocked: [], mutedUsers: [], mutedRooms: [], dmPrivacy: 'everyone', approvedDmPeers: [] });
    }
    const rec = userSafety.get(cleanId);
    if (!Array.isArray(rec.blocked)) rec.blocked = [];
    if (!Array.isArray(rec.mutedUsers)) rec.mutedUsers = [];
    if (!Array.isArray(rec.mutedRooms)) rec.mutedRooms = [];
    if (!Array.isArray(rec.approvedDmPeers)) rec.approvedDmPeers = [];
    if (rec.dmPrivacy !== 'requests') rec.dmPrivacy = 'everyone';
    return rec;
}

function isUserBlockedBy(ownerUid, targetUid) {
    if (!ownerUid || !targetUid || !userSafety.has(ownerUid)) return false;
    return userSafety.get(ownerUid).blocked.includes(targetUid);
}

function isEitherBlocked(uidA, uidB) {
    return isUserBlockedBy(uidA, uidB) || isUserBlockedBy(uidB, uidA);
}

function isUserMutedBy(ownerUid, targetUid) {
    if (!ownerUid || !targetUid || !userSafety.has(ownerUid)) return false;
    return userSafety.get(ownerUid).mutedUsers.includes(targetUid);
}

function isRoomMutedBy(ownerUid, roomId) {
    if (!ownerUid || !roomId || !userSafety.has(ownerUid)) return false;
    return userSafety.get(ownerUid).mutedRooms.includes(roomId);
}

function serializeSafetyStateForClient(userId) {
    const rec = getSafetyRecord(userId);
    return {
        blocked: rec.blocked.map(id => {
            const p = getUserPublicProfile(id);
            return { userId: id, name: p?.name || 'User', avatar: p?.avatar || '/icon.svg' };
        }),
        mutedUsers: rec.mutedUsers.slice(),
        mutedRooms: rec.mutedRooms.slice(),
        dmPrivacy: rec.dmPrivacy
    };
}

function emitSafetyStateToUser(userId) {
    if (!userId) return;
    emitToUserSockets(userId, 'safety state', serializeSafetyStateForClient(userId));
}

function ensureRoomModFields(room) {
    if (!room || typeof room !== 'object') return room;
    if (!Array.isArray(room.bannedUsers)) room.bannedUsers = [];
    if (!room.mutedUsers || typeof room.mutedUsers !== 'object' || Array.isArray(room.mutedUsers)) room.mutedUsers = {};
    room.isLocked = !!room.isLocked;
    room.slowModeSec = [0, 3, 10, 30].includes(Number(room.slowModeSec)) ? Number(room.slowModeSec) : 0;
    room.profanityFilter = !!room.profanityFilter;
    room.disappearSeconds = [0, 3600, 86400, 604800].includes(Number(room.disappearSeconds)) ? Number(room.disappearSeconds) : 0;
    if (typeof room.welcomeNote !== 'string') room.welcomeNote = '';
    room.anonMode = !!room.anonMode;
    room.roomAccent = (typeof room.roomAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(room.roomAccent)) ? room.roomAccent : '';
    return room;
}

function isUserBannedFromRoom(room, userId) {
    if (!room || !userId || !Array.isArray(room.bannedUsers)) return false;
    return room.bannedUsers.includes(userId);
}

function getRoomMuteExpiry(room, userId) {
    if (!room || !userId || !room.mutedUsers || typeof room.mutedUsers !== 'object') return 0;
    const exp = Number(room.mutedUsers[userId] || 0);
    if (exp && exp <= Date.now()) {
        delete room.mutedUsers[userId];
        return 0;
    }
    return exp;
}

function getRoomPublicMeta(room, viewerUserId) {
    ensureRoomModFields(room);
    const isCreator = !!(room && room.createdBy === viewerUserId && room.id !== 'lobby' && !room.isDM);
    return {
        isLocked: room.isLocked,
        slowModeSec: room.slowModeSec,
        profanityFilter: room.profanityFilter,
        disappearSeconds: room.disappearSeconds,
        welcomeNote: room.welcomeNote || '',
        anonMode: !!room.anonMode,
        roomAccent: room.roomAccent || '',
        isCreator,
        bannedUsers: isCreator
            ? room.bannedUsers.map(uid => {
                const p = getUserPublicProfile(uid);
                return { userId: uid, name: p?.name || 'User', avatar: p?.avatar || '/icon.svg' };
            })
            : [],
        mutedUserIds: Object.entries(room.mutedUsers || {})
            .filter(([, exp]) => Number(exp) > Date.now())
            .map(([uid]) => uid)
    };
}

function saveReportsNow() {
    try {
        while (reportsStore.length > MAX_REPORTS) reportsStore.shift();
        atomicWriteJson(REPORTS_FILE, reportsStore);
    } catch (e) {
        console.error('Error saving safety-reports.json:', e);
    }
}

function loadReports() {
    try {
        const raw = readJsonWithBackup(REPORTS_FILE);
        if (Array.isArray(raw)) reportsStore.push(...raw.slice(-MAX_REPORTS));
    } catch (e) {
        console.error('Error loading safety-reports.json:', e);
    }
}
loadReports();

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
    delete copy.reactionUsers;
    delete copy.viewedBy;
    delete copy.authorRef;
    return copy;
}

const pairGameStats = new Map(); // canonical "uidA|uidB" -> { w: { [uid]: count }, d: count }
const MAX_PAIR_STATS = 2000;
const roomTypingSockets = new Map(); // roomId -> Map<socketId, userName>
const userNotes = new Map(); // userId -> { text, expiresAt } (24h status notes)
const MAX_NOTES = 1000;
const LEADERBOARD_CAPS = { '2048': 131072, sim: 200, snk: 500, min: 9999, word: 600, dash: 200, tint: 200, slide: 999, flood: 999, scram: 999, beat: 9999 };
const gameLeaderboard = {
    '2048': new Map(),
    sim: new Map(),
    snk: new Map(),
    min: new Map(),
    word: new Map(),
    dash: new Map(),
    tint: new Map(),
    slide: new Map(),
    flood: new Map(),
    scram: new Map(),
    beat: new Map()
};

// v28: Scheduled messages, user stats/streaks/achievements & optional log forwarding
const scheduledMessages = []; // [{ id, roomId, userId, user, avatar, color, text, sendAt, reminder, silent }]
const MAX_SCHEDULED = 500;
const userStats = new Map(); // userId -> { msgs, wins, streak, bestStreak, lastDay, stickers }
const BETTERSTACK_LOGS_TOKEN = (process.env.BETTERSTACK_LOGS_TOKEN || '').trim();
const BETTERSTACK_LOGS_HOST = (process.env.BETTERSTACK_LOGS_HOST || 'in.logs.betterstack.com').trim().replace(/[^a-zA-Z0-9.-]/g, '');

function logTelemetry(level, message, meta = {}) {
    if (!BETTERSTACK_LOGS_TOKEN) return;
    try {
        fetch(`https://${BETTERSTACK_LOGS_HOST}/`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${BETTERSTACK_LOGS_TOKEN}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ dt: new Date().toISOString(), level, service: 'kittchat', message: String(message || '').slice(0, 500), meta })
        }).catch(() => { });
    } catch (e) { }
}

function getDailySeedStr() {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function recordUserStat(uid, field, inc = 1) {
    if (!uid || uid === 'BOT') return;
    let rec = userStats.get(uid);
    if (!rec) {
        rec = { msgs: 0, wins: 0, streak: 0, bestStreak: 0, lastDay: '', stickers: 0 };
        if (userStats.size >= MAX_USERS_STORE) userStats.delete(userStats.keys().next().value);
        userStats.set(uid, rec);
    }
    const today = getDailySeedStr();
    if (field === 'msgs') rec.msgs = (rec.msgs || 0) + inc;
    if (field === 'stickers') rec.stickers = (rec.stickers || 0) + inc;
    if (field === 'wins') {
        rec.wins = (rec.wins || 0) + inc;
        if (rec.lastDay !== today) {
            const y = new Date(Date.now() - 86400000);
            const yStr = `${y.getUTCFullYear()}-${String(y.getUTCMonth() + 1).padStart(2, '0')}-${String(y.getUTCDate()).padStart(2, '0')}`;
            rec.streak = rec.lastDay === yStr ? (rec.streak || 0) + 1 : 1;
            rec.lastDay = today;
        }
        if (rec.streak > (rec.bestStreak || 0)) rec.bestStreak = rec.streak;
    }
}

function computeAchievements(uid) {
    const s = userStats.get(uid) || { msgs: 0, wins: 0, streak: 0, bestStreak: 0, stickers: 0 };
    const b2048 = gameLeaderboard['2048'].get(uid)?.score || 0;
    const bDash = gameLeaderboard.dash.get(uid)?.score || 0;
    return [
        { id: 'first_msg', label: 'Say Hi', done: s.msgs >= 1 },
        { id: 'msg_100', label: '100 Msgs', done: s.msgs >= 100 },
        { id: 'first_win', label: 'First Win', done: s.wins >= 1 },
        { id: 'streak_5', label: '5d Streak', done: (s.bestStreak || 0) >= 5 },
        { id: 'g2048_1024', label: '1024 Club', done: b2048 >= 1024 },
        { id: 'sticker_10', label: 'Cat Fan', done: s.stickers >= 10 },
        { id: 'dash_25', label: 'Speedy', done: bDash >= 25 }
    ];
}

function formatUserAgentLabel(ua = '') {
    const s = String(ua || '');
    if (/Android/i.test(s)) return 'Android Phone';
    if (/iPhone/i.test(s)) return 'iPhone';
    if (/iPad/i.test(s)) return 'iPad';
    if (/Windows/i.test(s)) return 'Windows PC';
    if (/Macintosh/i.test(s)) return 'Mac';
    if (/Linux/i.test(s)) return 'Linux';
    return 'Browser';
}

// Multi-device session listing & single-session revoke endpoints
app.get('/api/sessions', (req, res) => {
    const userId = String(req.headers['x-kitt-uid'] || '');
    const authToken = String(req.headers['x-kitt-token'] || '');
    if (!verifyUserToken(userId, authToken)) return res.status(401).json({ error: 'Unauthorized' });
    const list = [];
    for (const [sId, sock] of io.sockets.sockets.entries()) {
        if (sock.data?.verifiedUserId === userId) {
            list.push({
                id: sId.slice(0, 12),
                socketId: sId,
                device: formatUserAgentLabel(sock.handshake?.headers?.['user-agent']),
                connectedAt: sock.data.connectedAt || Date.now(),
                room: activeUsersById.get(sId)?.roomId || 'lobby'
            });
        }
    }
    res.json({ ok: true, sessions: list });
});

app.post('/api/sessions/revoke', (req, res) => {
    const { userId, authToken, socketId } = req.body || {};
    if (!verifyUserToken(userId, authToken)) return res.status(401).json({ error: 'Unauthorized' });
    const target = io.sockets.sockets.get(String(socketId || ''));
    if (!target || target.data?.verifiedUserId !== userId) {
        return res.status(404).json({ error: 'Session not found' });
    }
    const rId = activeUsersById.get(target.id)?.roomId;
    if (rId) clearSocketTyping(target, rId);
    activeUsersById.delete(target.id);
    try { target.emit('session revoked', { reason: 'revoked' }); } catch (e) { }
    target.disconnect(true);
    res.json({ ok: true });
});

function getSafeNotesForViewer(viewerUid) {
    const now = Date.now();
    const out = {};
    for (const [uid, rec] of userNotes.entries()) {
        if (!rec || !rec.text || !rec.expiresAt || rec.expiresAt <= now) continue;
        if (viewerUid && uid !== viewerUid && isUserBlockedBy(viewerUid, uid)) continue;
        out[uid] = { text: rec.text, expiresAt: rec.expiresAt };
    }
    return out;
}

function getLeaderboardSnapshot() {
    const out = {};
    for (const game of Object.keys(LEADERBOARD_CAPS)) {
        const arr = Array.from(gameLeaderboard[game].entries())
            .map(([userId, rec]) => ({
                userId,
                name: normalizeName(rec.name || 'Guest').substring(0, 24) || 'Guest',
                score: Number(rec.score) || 0,
                ts: Number(rec.ts) || 0,
                streak: Number(userStats.get(userId)?.streak || 0)
            }))
            .filter(r => r.score > 0);
        arr.sort((a, b) => game === 'min' ? (a.score - b.score) : (b.score - a.score));
        out[game] = arr.slice(0, 10);
    }
    return out;
}

function getPairStatsKey(uidA, uidB) {
    if (!uidA || !uidB || uidA === uidB || uidA === 'BOT' || uidB === 'BOT') return '';
    return uidA < uidB ? `${uidA}|${uidB}` : `${uidB}|${uidA}`;
}

function recordPairGameResult(uidA, uidB, winnerUid = '') {
    const key = getPairStatsKey(uidA, uidB);
    if (!key) return;
    let rec = pairGameStats.get(key);
    if (!rec) {
        if (pairGameStats.size >= MAX_PAIR_STATS) {
            const oldest = pairGameStats.keys().next().value;
            pairGameStats.delete(oldest);
        }
        rec = { w: {}, d: 0 };
        pairGameStats.set(key, rec);
    }
    if (winnerUid && (winnerUid === uidA || winnerUid === uidB)) {
        rec.w[winnerUid] = (Number(rec.w[winnerUid]) || 0) + 1;
    } else {
        rec.d = (Number(rec.d) || 0) + 1;
    }
}

function getPairGameStatsForViewer(viewerUid, peerUid) {
    const key = getPairStatsKey(viewerUid, peerUid);
    if (!key) return null;
    const rec = pairGameStats.get(key);
    if (!rec) return null;
    const wins = Number(rec.w?.[viewerUid]) || 0;
    const losses = Number(rec.w?.[peerUid]) || 0;
    const draws = Number(rec.d) || 0;
    if (wins + losses + draws === 0) return null;
    return { wins, losses, draws };
}

function computeDmStreakDays(uidA, uidB) {
    if (!uidA || !uidB || uidA === uidB || uidA === 'BOT' || uidB === 'BOT') return 0;
    let dmRoomId = null;
    for (const [rId, room] of rooms.entries()) {
        if (room && room.isDM && Array.isArray(room.dmUsers) && room.dmUsers.includes(uidA) && room.dmUsers.includes(uidB)) {
            dmRoomId = rId;
            break;
        }
    }
    if (!dmRoomId) return 0;
    const daySet = new Set();
    const dmBucket = historyByRoom.get(dmRoomId) || [];
    for (const h of dmBucket) {
        if (!h || !h.data) continue;
        let m;
        try { m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data; } catch (e) { continue; }
        if (!m || m.roomId !== dmRoomId || m.type === 'system') continue;
        const ts = Number(m.timestamp || m.createdAt || 0);
        if (!ts || !Number.isFinite(ts)) continue;
        const d = new Date(ts);
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        daySet.add(key);
    }
    if (daySet.size === 0) return 0;
    const today = new Date();
    const toKey = (dt) => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    let cursor = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    if (!daySet.has(toKey(cursor))) {
        cursor.setUTCDate(cursor.getUTCDate() - 1);
        if (!daySet.has(toKey(cursor))) return 0;
    }
    let streak = 0;
    while (daySet.has(toKey(cursor)) && streak < 3650) {
        streak++;
        cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    return streak;
}

function getRoomActivitySnapshot() {
    const out = {};
    for (const [rId, room] of rooms.entries()) {
        if (!room || room.isDM || room.isPrivate === 1) continue;
        const onlineCount = getUsersInRoom(rId).length;
        const typMap = roomTypingSockets.get(rId);
        const typingCount = typMap ? typMap.size : 0;
        out[rId] = { onlineCount, typingCount };
    }
    // Always include lobby fallback if not persisted yet
    if (!out.lobby) {
        const typMap = roomTypingSockets.get('lobby');
        out.lobby = { onlineCount: getUsersInRoom('lobby').length, typingCount: typMap ? typMap.size : 0 };
    }
    return out;
}

let roomActivityTimer = null;
function scheduleRoomActivityBroadcast() {
    if (roomActivityTimer) return;
    roomActivityTimer = setTimeout(() => {
        roomActivityTimer = null;
        io.to('__lobby_watchers').emit('room activity', getRoomActivitySnapshot());
    }, 200);
}

function clearSocketTyping(socket, roomId) {
    if (!roomId) return;
    const typMap = roomTypingSockets.get(roomId);
    let wasTyping = false;
    if (typMap && typMap.has(socket.id)) {
        typMap.delete(socket.id);
        if (typMap.size === 0) roomTypingSockets.delete(roomId);
        wasTyping = true;
    }
    if (wasTyping) {
        const room = rooms.get(roomId);
        if (room && room.isDM && Array.isArray(room.dmUsers)) {
            const peerId = getDmPeerId(room, socket.data?.verifiedUserId);
            if (peerId) emitToUserSockets(peerId, 'dm typing', { roomId, isTyping: false });
        } else {
            scheduleRoomActivityBroadcast();
        }
    }
}

function applyPersistentState(raw, { reset = false, source = 'chat-data.json' } = {}) {
    if (!raw || typeof raw !== 'object') return false;
    try {
        if (reset) {
            rooms.clear();
            userSecrets.clear();
            roomMembers.clear();
            historyStore.length = 0;
            historyById.clear();
            historyByRoom.clear();
            usersStore.clear();
            userSafety.clear();
            pairGameStats.clear();
            userNotes.clear();
            Object.keys(LEADERBOARD_CAPS).forEach(g => gameLeaderboard[g].clear());
            rooms.set('lobby', { id: 'lobby', name: 'Lobby', logo: '/icon.svg', isPrivate: 0, password: null, createdBy: 'system' });
        }
        if (Array.isArray(raw.rooms)) {
            raw.rooms.forEach(([id, room]) => {
                if (!id || !room || typeof room !== 'object' || id === 'ai_lounge') return;
                if (id === 'lobby') {
                    room.name = 'Lobby';
                    room.logo = '/icon.svg';
                } else if (room.isDM && Array.isArray(room.dmUsers) && room.dmUsers.length === 2) {
                    room.isDM = true;
                    room.isPrivate = 1;
                    room.dmUsers = room.dmUsers.map(u => sanitizeId(String(u), 64)).filter(Boolean);
                    if (room.dmUsers.length !== 2) return;
                    if (!room.unreadByUser || typeof room.unreadByUser !== 'object') room.unreadByUser = {};
                    if (!room.nicknames || typeof room.nicknames !== 'object') room.nicknames = {};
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
            historyStore.forEach(h => { if (h && h.id) indexHistoryItem(h); });
        }
        if (Array.isArray(raw.usersStore)) {
            raw.usersStore.forEach(([key, user]) => {
                if (user && typeof user === 'object') {
                    usersStore.set(key, { ...user, isOnline: 0 });
                }
            });
        }
        if (Array.isArray(raw.userSafety)) {
            raw.userSafety.forEach(([uid, rec]) => {
                if (typeof uid === 'string' && rec && typeof rec === 'object') {
                    userSafety.set(uid, {
                        blocked: Array.isArray(rec.blocked) ? rec.blocked.filter(x => typeof x === 'string').slice(0, 500) : [],
                        mutedUsers: Array.isArray(rec.mutedUsers) ? rec.mutedUsers.filter(x => typeof x === 'string').slice(0, 500) : [],
                        mutedRooms: Array.isArray(rec.mutedRooms) ? rec.mutedRooms.filter(x => typeof x === 'string').slice(0, 200) : [],
                        dmPrivacy: rec.dmPrivacy === 'requests' ? 'requests' : 'everyone',
                        approvedDmPeers: Array.isArray(rec.approvedDmPeers) ? rec.approvedDmPeers.filter(x => typeof x === 'string').slice(0, 500) : []
                    });
                }
            });
        }
        if (Array.isArray(raw.pairGameStats)) {
            raw.pairGameStats.forEach(([key, rec]) => {
                if (typeof key === 'string' && rec && typeof rec === 'object') {
                    const cleanW = {};
                    if (rec.w && typeof rec.w === 'object') {
                        Object.entries(rec.w).forEach(([uid, cnt]) => {
                            const n = Number(cnt);
                            if (typeof uid === 'string' && Number.isFinite(n) && n >= 0) cleanW[uid] = Math.floor(n);
                        });
                    }
                    pairGameStats.set(key, { w: cleanW, d: Math.max(0, Math.floor(Number(rec.d) || 0)) });
                }
            });
        }
        if (Array.isArray(raw.userNotes)) {
            const nowMs = Date.now();
            raw.userNotes.forEach(([uid, rec]) => {
                if (typeof uid === 'string' && rec && typeof rec.text === 'string' && rec.expiresAt > nowMs) {
                    userNotes.set(uid, { text: rec.text.slice(0, 40), expiresAt: Number(rec.expiresAt) });
                }
            });
        }
        if (raw.gameLeaderboard && typeof raw.gameLeaderboard === 'object') {
            for (const game of Object.keys(LEADERBOARD_CAPS)) {
                const list = raw.gameLeaderboard[game];
                if (Array.isArray(list)) {
                    list.forEach(([uid, rec]) => {
                        const s = Number(rec?.score);
                        if (typeof uid === 'string' && Number.isInteger(s) && s > 0 && s <= LEADERBOARD_CAPS[game]) {
                            gameLeaderboard[game].set(uid, {
                                name: normalizeName(rec.name || 'Guest').substring(0, 24) || 'Guest',
                                score: s,
                                ts: Number(rec.ts) || 0
                            });
                        }
                    });
                }
            }
        }
        if (Array.isArray(raw.userStats)) {
            userStats.clear();
            raw.userStats.forEach(([uid, st]) => {
                if (typeof uid === 'string' && st && typeof st === 'object') {
                    userStats.set(uid, {
                        msgs: Number(st.msgs) || 0,
                        wins: Number(st.wins) || 0,
                        streak: Number(st.streak) || 0,
                        bestStreak: Number(st.bestStreak) || 0,
                        lastDay: typeof st.lastDay === 'string' ? st.lastDay.slice(0, 12) : '',
                        stickers: Number(st.stickers) || 0
                    });
                }
            });
        }
        console.log(`Restored persistent data from ${source}: ${rooms.size} rooms, ${historyStore.length} messages.`);
        return true;
    } catch (e) {
        console.error(`Error restoring data from ${source}:`, e);
        return false;
    }
}

function loadChatData() {
    const raw = readJsonWithBackup(DATA_FILE);
    if (raw && typeof raw === 'object') {
        applyPersistentState(raw, { reset: false, source: 'chat-data.json' });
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
            roomMembers: serializedMembers,
            userSafety: Array.from(userSafety.entries()).slice(-MAX_USERS_STORE),
            pairGameStats: Array.from(pairGameStats.entries()).slice(-MAX_PAIR_STATS),
            userNotes: Array.from(userNotes.entries()).slice(-MAX_NOTES),
            gameLeaderboard: {
                '2048': Array.from(gameLeaderboard['2048'].entries()).slice(-100),
                sim: Array.from(gameLeaderboard.sim.entries()).slice(-100),
                snk: Array.from(gameLeaderboard.snk.entries()).slice(-100),
                min: Array.from(gameLeaderboard.min.entries()).slice(-100),
                word: Array.from(gameLeaderboard.word.entries()).slice(-100),
                dash: Array.from(gameLeaderboard.dash.entries()).slice(-100),
                tint: Array.from(gameLeaderboard.tint.entries()).slice(-100),
                slide: Array.from(gameLeaderboard.slide.entries()).slice(-100),
                flood: Array.from(gameLeaderboard.flood.entries()).slice(-100),
                scram: Array.from(gameLeaderboard.scram.entries()).slice(-100),
                beat: Array.from(gameLeaderboard.beat.entries()).slice(-100)
            },
            userStats: Array.from(userStats.entries()).slice(-MAX_USERS_STORE)
        };
        atomicWriteJson(DATA_FILE, payload);
        if (pgStore.isEnabled()) {
            pgStore.saveSnapshot(payload).catch(err => console.error('Postgres snapshot save error:', err.message));
        }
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
                indexHistoryItem(item);
                if (pgStore.isEnabled()) {
                    pgStore.appendMessage(item).catch(err => console.error('Postgres appendMessage error:', err.message));
                }
                if (historyStore.length > 2000) {
                    const removed = historyStore.splice(0, historyStore.length - 2000);
                    removed.forEach(r => unindexHistoryItem(r));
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
                const roomHistory = (historyByRoom.get(roomId) || [])
                    .slice()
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

const userActivityById = new Map();

function sanitizeActivity(raw) {
    if (raw === 'music' || raw === 'games') return raw;
    return 'chat';
}

function getUserActivity(userId) {
    if (!userId || !isUserOnline(userId)) return '';
    return userActivityById.get(userId) || 'chat';
}

function setUserActivity(userId, rawActivity) {
    if (!userId) return;
    const next = sanitizeActivity(rawActivity);
    if (userActivityById.get(userId) === next) return;
    userActivityById.set(userId, next);
    refreshDmPeersForUser(userId);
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
        activity: isUserOnline(cleanId) ? getUserActivity(cleanId) : '',
        lastSeen: storedRec?.lastSeen || 0
    };
}

function sanitizeNickname(raw) {
    if (typeof raw !== 'string') return '';
    return normalizeName(raw).replace(/[<>]/g, '').trim().substring(0, 24);
}

function cleanNicknamesMap(room) {
    const out = {};
    if (!room || !room.isDM || !room.nicknames || typeof room.nicknames !== 'object') return out;
    const allowed = Array.isArray(room.dmUsers) ? room.dmUsers : [];
    for (const uid of allowed) {
        const nick = sanitizeNickname(room.nicknames[uid]);
        if (nick) out[uid] = nick;
    }
    return out;
}

function getDmSummariesAndDirectory(myUid) {
    const myProfile = getUserPublicProfile(myUid);
    const myNameLower = (myProfile && myProfile.name) ? myProfile.name.trim().toLowerCase() : '';
    const threads = [];
    const peerNickByUid = {};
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
        const isRequestPending = !!(Array.isArray(room.requestPendingFor) && room.requestPendingFor.includes(myUid));
        const nicknames = cleanNicknamesMap(room);
        const peerNickname = nicknames[peerId] || '';
        if (peerNickname) peerNickByUid[peerId] = peerNickname;
        threads.push({
            roomId: room.id,
            peerUserId: peerId,
            peerName: peerProfile.name,
            peerNickname,
            nicknames,
            peerAvatar: peerProfile.avatar,
            peerAbout: peerProfile.about,
            peerIsOnline: peerProfile.isOnline,
            peerActivity: peerProfile.isOnline ? (peerProfile.activity || 'chat') : '',
            peerLastSeen: peerProfile.lastSeen,
            lastMessage: String(room.lastMessage || ''),
            lastSenderId: room.lastSenderId || '',
            lastSenderName: String(room.lastSenderName || ''),
            lastTimestamp: Number(room.lastTimestamp || 0),
            unreadCount: unread > 0 ? unread : 0,
            yourTurn: isUsersTurnInRoom(room.id, myUid),
            isRequestPending,
            isMuted: isRoomMutedBy(myUid, room.id) || isUserMutedBy(myUid, peerId),
            isBlocked: isUserBlockedBy(myUid, peerId)
        });
    }
    threads.sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));

    // Directory of active/recent people to start a DM with (deduplicated; never show offline self copies or blocked users)
    const peopleMap = new Map();
    const onlineNamesLower = new Set();
    for (const u of activeUsersById.values()) {
        if (!u || !u.userId || u.userId === myUid || isReservedBotName(u.name) || isUserBlockedBy(myUid, u.userId)) continue;
        const cleanName = normalizeName(u.name).substring(0, 30);
        if (!cleanName) continue;
        onlineNamesLower.add(cleanName.toLowerCase());
        peopleMap.set(u.userId, {
            userId: u.userId,
            name: cleanName,
            avatar: getSafeServerAvatar(u.avatar, cleanName),
            about: normalizeName(u.about || 'Using KittChat').substring(0, 100),
            mood: sanitizeMood(u.mood || usersStore.get(u.userId)?.mood),
            isOnline: true,
            activity: getUserActivity(u.userId),
            lastSeen: Date.now()
        });
    }
    const offlineBestByName = new Map();
    for (const [uid, u] of usersStore.entries()) {
        if (!uid || uid === myUid || peopleMap.has(uid) || !u || isReservedBotName(u.name) || isUserBlockedBy(myUid, uid)) continue;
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
                mood: sanitizeMood(u.mood),
                isOnline: true,
                activity: getUserActivity(uid),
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
            mood: sanitizeMood(u.mood),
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
        .map(p => (peerNickByUid[p.userId] ? { ...p, nickname: peerNickByUid[p.userId] } : p))
        .sort((a, b) => {
            if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
            return (b.lastSeen || 0) - (a.lastSeen || 0);
        })
        .slice(0, 60);

    return { threads, people };
}

function isUsersTurnInRoom(roomId, userId) {
    if (!roomId || !userId) return false;
    const bucket = historyByRoom.get(roomId);
    if (!bucket || bucket.length === 0) return false;
    const scanFrom = Math.max(0, bucket.length - 30);
    for (let i = bucket.length - 1; i >= scanFrom; i--) {
        const h = bucket[i];
        if (!h || !h.data) continue;
        let m;
        try { m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data; } catch (e) { continue; }
        if (!m) continue;
        if (m.xox && m.xox.status === 'in_progress') {
            const turn = m.xox.turn;
            const pid = m.xox.playerIds?.[turn];
            if (pid === userId) return true;
        }
        if (m.chatGame && m.chatGame.status === 'in_progress') {
            const g = m.chatGame;
            if (g.type === 'c4') {
                const slot = g.turn === 1 ? 'P1' : 'P2';
                if (g.playerIds?.[slot] === userId) return true;
            } else if (g.type === 'mem') {
                if (g.playerIds?.[g.turn] === userId) return true;
            } else if (g.type === 'rps' && !g.roundRevealed) {
                const isP = g.playerIds?.P1 === userId || g.playerIds?.P2 === userId;
                if (isP && !(g.picks && g.picks[userId])) return true;
            }
        }
    }
    return false;
}

function getPendingTurnRoomsForUser(userId) {
    const ids = [];
    if (!userId) return ids;
    for (const [rId, room] of rooms.entries()) {
        if (!room) continue;
        if (room.isDM) {
            if (!Array.isArray(room.dmUsers) || !room.dmUsers.includes(userId)) continue;
        } else if (room.isPrivate === 1) {
            const mem = roomMembers.get(rId);
            if (!(mem && mem.has(userId)) && room.createdBy !== userId) continue;
        }
        if (isUsersTurnInRoom(rId, userId)) ids.push(rId);
    }
    return ids;
}

function emitPendingTurnsForRoom(roomId) {
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    if (room.isDM && Array.isArray(room.dmUsers)) {
        room.dmUsers.forEach(uid => {
            emitToUserSockets(uid, 'my game turns', getPendingTurnRoomsForUser(uid));
            emitDmListToUser(uid);
        });
        return;
    }
    for (const [, targetSock] of io.sockets.sockets.entries()) {
        const uid = targetSock.data?.verifiedUserId;
        if (uid) targetSock.emit('my game turns', getPendingTurnRoomsForUser(uid));
    }
}

function emitDmListToUser(userId) {
    if (!userId) return;
    emitToUserSockets(userId, 'dm list', getDmSummariesAndDirectory(userId));
}

function refreshDmPeersForUser(userId, broadcastToLobbyWatchers = false) {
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
    if (broadcastToLobbyWatchers) {
        const lobbyRoom = io.sockets.adapter.rooms.get('__lobby_watchers');
        if (lobbyRoom) {
            for (const sid of lobbyRoom) {
                const s = io.sockets.sockets.get(sid);
                const sUid = s?.data?.verifiedUserId;
                if (sUid && sUid !== userId && !notifiedPeers.has(sUid)) {
                    notifiedPeers.add(sUid);
                    emitDmListToUser(sUid);
                }
            }
        }
    }
}

const ALLOWED_MOODS = new Set(['', 'coffee', 'music', 'game', 'moon', 'spark']);
function sanitizeMood(val) {
    const s = String(val || '').trim().toLowerCase();
    return ALLOWED_MOODS.has(s) ? s : '';
}

const CAT_AVATARS = [
    '/avatars/cat-mint.png',
    '/avatars/cat-butter.png',
    '/avatars/cat-rose.png',
    '/avatars/cat-sky.png',
    '/avatars/cat-lavender.png',
    '/avatars/cat-peach.png',
    '/avatars/cat-blush.png',
    '/avatars/cat-slate.png'
];

function getDefaultCatAvatar(name) {
    const s = String(name || 'Alex');
    let hash = 0;
    for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    return CAT_AVATARS[Math.abs(hash) % CAT_AVATARS.length];
}

function sanitizeCloudMediaUrl(rawUrl) {
    if (!mediaStore.isConfigured() || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    const base = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    if (!base || !trimmed.startsWith(`${base}/storage/v1/object/public/`)) return '';
    if (trimmed.length > 512) return '';
    return sanitizeSafeExternalUrl(trimmed);
}

function getSafeServerAvatar(avatar, name) {
    const cleanName = normalizeName(name || 'Alex') || 'Alex';
    if (cleanName === '🤖 Bot' || isReservedBotName(cleanName)) {
        return '/ai-icon.svg';
    }
    if (avatar && typeof avatar === 'string') {
        const trimmed = avatar.trim();
        if (trimmed === '/icon.svg' || trimmed === '/ai-icon.svg' || /^\/avatars\/cat-[a-z0-9_-]+\.png$/i.test(trimmed) || /^\/avatars\/cat2-[a-z0-9_-]+\.svg$/i.test(trimmed)) {
            return trimmed;
        }
        if (trimmed.includes('seed=ChitChatBot') || trimmed.includes('ChitChatBot') || trimmed.includes('bottts')) {
            return '/ai-icon.svg';
        }
        // Only permit safe raster data URIs (never SVG data URIs) or offline local cat avatars
        const safeRaster = sanitizeMediaDataUrl(trimmed, ['image']);
        if (safeRaster && safeRaster.length <= 500000) {
            return safeRaster;
        }
    }
    return getDefaultCatAvatar(cleanName);
}

function getSafeRoomLogo(logo) {
    if (!logo || typeof logo !== 'string') return '';
    const trimmed = logo.trim();
    if (trimmed === '/icon.svg' || trimmed === '/ai-icon.svg') return trimmed;
    if (/^\/avatars\/cat-[a-z0-9_-]+\.png$/i.test(trimmed) || /^\/avatars\/cat2-[a-z0-9_-]+\.svg$/i.test(trimmed)) return trimmed;
    const safeRaster = sanitizeMediaDataUrl(trimmed, ['image']);
    if (safeRaster && safeRaster.length <= 500000) return safeRaster;
    return '';
}

function sanitizeMessageForClient(rawMsg, viewerUserId = null) {
    if (!rawMsg || typeof rawMsg !== 'object') return null;
    const rawViewedBy = Array.isArray(rawMsg.viewedBy) ? rawMsg.viewedBy : [];
    const msg = stripInternalMessageFields(rawMsg);

    // Protect View-Once Photos: never leak image data after viewer opened it, or broadcast raw image in sender echo
    if (msg.isViewOnce) {
        const isSender = !!(viewerUserId && msg.userId === viewerUserId);
        const alreadyViewed = !!(viewerUserId && rawViewedBy.includes(viewerUserId));
        if (alreadyViewed || isSender || !viewerUserId) {
            msg.uploadedImage = '';
            msg.viewOnceConsumed = alreadyViewed;
            msg.viewOnceCount = rawViewedBy.length;
        } else {
            msg.viewOnceReady = true;
        }
    }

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

    if (msg.chatGame && typeof msg.chatGame === 'object') {
        const g = { ...msg.chatGame };
        if (g.type === 'rps') {
            const pIds = g.playerIds || {};
            const picks = g.picks || {};
            const masked = {};
            const revealed = !!g.roundRevealed;
            Object.keys(picks).forEach(uid => {
                if (!picks[uid]) masked[uid] = '';
                else if (revealed || (viewerUserId && uid === viewerUserId)) masked[uid] = picks[uid];
                else masked[uid] = 'hidden';
            });
            g.picks = masked;
        } else if (g.type === 'mem' && Array.isArray(g.deck)) {
            const flipped = Array.isArray(g.flipped) ? g.flipped : [];
            const matched = g.matched && typeof g.matched === 'object' ? g.matched : {};
            // Only reveal card identities for currently flipped or already matched positions
            g.deck = g.deck.map((val, idx) => (matched[idx] || flipped.includes(idx)) ? val : '');
        }
        msg.chatGame = g;
    }

    return msg;
}

function bumpGameMessage(item, msgData) {
    if (!item || !msgData) return;
    const nowTs = Date.now();
    item.timestamp = nowTs;
    msgData.timestamp = nowTs;
    msgData.bumpedAt = nowTs;

    const gIdx = historyStore.indexOf(item);
    if (gIdx !== -1 && gIdx !== historyStore.length - 1) {
        historyStore.splice(gIdx, 1);
        historyStore.push(item);
    }
    const bucket = item.roomId ? historyByRoom.get(item.roomId) : null;
    if (bucket) {
        const bIdx = bucket.indexOf(item);
        if (bIdx !== -1 && bIdx !== bucket.length - 1) {
            bucket.splice(bIdx, 1);
            bucket.push(item);
        }
    }
    if (pgStore.isEnabled()) {
        pgStore.appendMessage(item).catch(err => console.error('Postgres bumpGameMessage error:', err.message));
    }
}

function emitChatGameUpdate(msgData, shouldBump = true) {
    if (!msgData || !msgData.roomId) return;
    const roomSocketIds = io.sockets.adapter.rooms.get(msgData.roomId);
    if (!roomSocketIds) return;
    for (const sId of roomSocketIds) {
        const targetSocket = io.sockets.sockets.get(sId);
        if (targetSocket) {
            const viewerId = targetSocket.data?.verifiedUserId || null;
            const clean = sanitizeMessageForClient(msgData, viewerId);
            if (clean) clean._bump = !!shouldBump;
            targetSocket.emit('chat game updated', clean);
        }
    }
}

function emitPollUpdate(msgData) {
    if (!msgData || !msgData.roomId) return;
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
                .map(r => {
                    const liveRoom = rooms.get(r.id);
                    return {
                        id: r.id,
                        name: r.name,
                        logo: getSafeRoomLogo(r.logo),
                        isPrivate: r.isPrivate === 1,
                        isLocked: !!(liveRoom && liveRoom.isLocked),
                        slowModeSec: liveRoom ? Number(liveRoom.slowModeSec || 0) : 0
                    };
                });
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
    const remoteAddr = socket?.handshake?.address || 'unknown';
    const isProxyHop = remoteAddr === '127.0.0.1' || remoteAddr === '::1' || isPrivateOrReservedIp(remoteAddr.replace(/^::ffff:/, ''));
    const xff = socket?.handshake?.headers?.['x-forwarded-for'];
    if (isProxyHop && typeof xff === 'string' && xff.trim()) {
        const parts = xff.split(',').map(p => p.trim()).filter(p => net.isIP(p));
        if (parts.length > 0) {
            return parts[parts.length - 1];
        }
    }
    return remoteAddr;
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
    socket.data.connectedAt = Date.now();
    socket.data.authorizedRooms = new Set(['lobby']);
    // Restore previous private room memberships belonging to this verifiedUserId
    for (const [rId, memberSet] of roomMembers.entries()) {
        if (memberSet.has(verifiedUserId)) {
            socket.data.authorizedRooms.add(rId);
        }
    }

    socket.join('__lobby_watchers');
    socket.emit('my game turns', getPendingTurnRoomsForUser(verifiedUserId));
    broadcastRooms(socket);
    socket.emit('room activity', getRoomActivitySnapshot());
    socket.emit('status notes updated', getSafeNotesForViewer(verifiedUserId));
    emitDmListToUser(verifiedUserId);
    emitSafetyStateToUser(verifiedUserId);
    refreshDmPeersForUser(verifiedUserId);
    musicEngine.attachSocket(io, socket, {
        verifiedUserId,
        getUserData: (sid) => activeUsersById.get(sid),
        normalizeName,
        isReservedBotName,
        getSafeServerAvatar,
        filterProfanity,
        checkSocketRateLimit
    });

    socket.on('get status notes', () => {
        if (!checkSocketRateLimit(socket.id, 12, 5000, 'get_notes')) return;
        socket.emit('status notes updated', getSafeNotesForViewer(verifiedUserId));
    });

    socket.on('set status note', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 15000, 'set_note')) {
            return socket.emit('rate limit', 'Please wait before updating your note.');
        }
        const raw = isPlainObject(payload) ? payload.text : '';
        const cleaned = filterProfanity(normalizeName(String(raw || '')).substring(0, 40)).trim();
        if (!cleaned) {
            userNotes.delete(verifiedUserId);
        } else {
            if (userNotes.size >= MAX_NOTES && !userNotes.has(verifiedUserId)) {
                const oldest = userNotes.keys().next().value;
                userNotes.delete(oldest);
            }
            userNotes.set(verifiedUserId, { text: cleaned, expiresAt: Date.now() + 86400000 });
        }
        scheduleDataSave();
        // Send each connected user a filtered snapshot respecting their block list
        for (const [, targetSock] of io.sockets.sockets.entries()) {
            const vUid = targetSock.data?.verifiedUserId;
            if (vUid) targetSock.emit('status notes updated', getSafeNotesForViewer(vUid));
        }
    });

    socket.on('get leaderboard', () => {
        if (!checkSocketRateLimit(socket.id, 12, 5000, 'get_lb')) return;
        socket.join('__lb_watchers');
        socket.emit('leaderboard data', getLeaderboardSnapshot());
    });

    socket.on('leave leaderboard', () => {
        socket.leave('__lb_watchers');
    });

    socket.on('load older messages', async (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 5000, 'load_older')) return;
        if (!isPlainObject(payload)) return;
        const roomId = sanitizeId(payload.roomId, 64);
        if (!roomId || !socket.data.authorizedRooms.has(roomId)) {
            return socket.emit('action error', 'Permission denied.');
        }
        const beforeTs = Math.max(0, Number(payload.beforeTs) || 0);
        const limit = Math.min(100, Math.max(1, parseInt(payload.limit, 10) || 50));
        if (pgStore.isEnabled()) {
            try {
                const pgRows = await pgStore.getRoomMessages(roomId, beforeTs, limit);
                const clean = pgRows
                    .filter(m => m && (!m.isPrivateAI || m.userId === verifiedUserId || m.targetUserId === verifiedUserId))
                    .map(m => sanitizeMessageForClient(m, verifiedUserId))
                    .filter(Boolean);
                return socket.emit('older messages', { roomId, messages: clean, hasMore: pgRows.length === limit });
            } catch (e) { }
        }
        const nowMs = Date.now();
        const bucket = (historyByRoom.get(roomId) || [])
            .filter(h => beforeTs <= 0 || Number(h.timestamp || 0) < beforeTs)
            .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
        const sliceStart = Math.max(0, bucket.length - limit);
        const pageRows = bucket.slice(sliceStart);
        const oldestTs = pageRows.length > 0 ? Number(pageRows[0].timestamp || 0) : 0;
        const msgs = pageRows.map(h => {
            try { return typeof h.data === 'string' ? JSON.parse(h.data) : h.data; } catch (e) { return null; }
        }).filter(m => {
            if (!m) return false;
            if (m.expiresAt && m.expiresAt <= nowMs) return false;
            return !m.isPrivateAI || m.userId === verifiedUserId || m.targetUserId === verifiedUserId;
        }).map(m => sanitizeMessageForClient(m, verifiedUserId)).filter(Boolean);
        socket.emit('older messages', { roomId, messages: msgs, hasMore: sliceStart > 0, oldestTs });
    });

    socket.on('submit game score', (payload) => {
        if (!checkSocketRateLimit(socket.id, 10, 10000, 'submit_score')) return;
        if (!isPlainObject(payload)) return;
        const game = String(payload.game || '');
        if (!Object.prototype.hasOwnProperty.call(LEADERBOARD_CAPS, game)) return;
        const score = Number(payload.score);
        if (!Number.isInteger(score) || score <= 0 || score > LEADERBOARD_CAPS[game]) return;
        const map = gameLeaderboard[game];
        const prev = map.get(verifiedUserId);
        const isBetter = !prev || (game === 'min' ? score < prev.score : score > prev.score);
        if (!isBetter) return;
        const displayName = activeUsersById.get(socket.id)?.name || usersStore.get(verifiedUserId)?.name || 'Guest';
        map.set(verifiedUserId, {
            name: normalizeName(displayName).substring(0, 24) || 'Guest',
            score,
            ts: Date.now()
        });
        while (map.size > 100) {
            const oldest = map.keys().next().value;
            map.delete(oldest);
        }
        recordUserStat(verifiedUserId, 'wins', 1);
        scheduleDataSave();
        io.to('__lb_watchers').emit('leaderboard data', getLeaderboardSnapshot());
    });

    socket.on('get achievements', () => {
        socket.emit('achievements data', { list: computeAchievements(verifiedUserId), stats: userStats.get(verifiedUserId) || { msgs: 0, wins: 0, streak: 0, bestStreak: 0, stickers: 0 }, dailySeed: getDailySeedStr() });
    });

    socket.on('get thread', (payload) => {
        if (!isPlainObject(payload)) return;
        const parentId = sanitizeId(payload.parentId, 64);
        const roomId = sanitizeId(payload.roomId, 64);
        if (!parentId || !roomId || !socket.data.authorizedRooms.has(roomId)) return;
        const replies = (historyByRoom.get(roomId) || [])
            .map(h => { try { return typeof h.data === 'string' ? JSON.parse(h.data) : h.data; } catch (e) { return null; } })
            .filter(m => m && m.threadParentId === parentId)
            .map(m => sanitizeMessageForClient(m, verifiedUserId))
            .slice(-50);
        socket.emit('thread data', { roomId, parentId, replies });
    });

    socket.on('schedule message', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 15000, 'sched_msg')) return;
        if (!isPlainObject(payload)) return;
        const roomId = sanitizeId(payload.roomId, 64);
        const text = String(payload.text || '').trim().slice(0, 1000);
        const delayMs = Math.min(7 * 86400000, Math.max(10000, Number(payload.delayMs) || 60000));
        if (!roomId || !text || !socket.data.authorizedRooms.has(roomId) || scheduledMessages.length >= MAX_SCHEDULED) return;
        const u = activeUsersById.get(socket.id) || usersStore.get(verifiedUserId) || {};
        const rec = {
            id: 'sch_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
            roomId,
            userId: verifiedUserId,
            user: u.name || 'Guest',
            avatar: u.avatar || getDefaultCatAvatar(u.name || 'Guest'),
            color: u.color || '#dcf8c6',
            text,
            sendAt: Date.now() + delayMs,
            silent: !!payload.silent
        };
        scheduledMessages.push(rec);
        socket.emit('scheduled list', scheduledMessages.filter(x => x.userId === verifiedUserId && x.roomId === roomId));
    });

    socket.on('cancel scheduled', (payload) => {
        const sid = sanitizeId(payload && payload.id, 64);
        const idx = scheduledMessages.findIndex(x => x.id === sid && x.userId === verifiedUserId);
        if (idx >= 0) {
            const roomId = scheduledMessages[idx].roomId;
            scheduledMessages.splice(idx, 1);
            socket.emit('scheduled list', scheduledMessages.filter(x => x.userId === verifiedUserId && x.roomId === roomId));
        }
    });

    socket.on('get scheduled', (payload) => {
        const roomId = sanitizeId(payload && payload.roomId, 64);
        socket.emit('scheduled list', scheduledMessages.filter(x => x.userId === verifiedUserId && (!roomId || x.roomId === roomId)));
    });

    socket.on('spectate react', (payload) => {
        if (!checkSocketRateLimit(socket.id, 10, 3000, 'spec_rx')) return;
        if (!isPlainObject(payload)) return;
        const msgId = sanitizeId(payload.msgId, 64);
        const slug = String(payload.slug || '').replace(/[^a-z]/g, '');
        if (!['love', 'laugh', 'cry', 'bonk', 'gg', 'thumbsup'].includes(slug)) return;
        const item = historyById.get(msgId);
        if (!item) return;
        let m; try { m = typeof item.data === 'string' ? JSON.parse(item.data) : item.data; } catch (e) { return; }
        if (!m || !socket.data.authorizedRooms.has(m.roomId) || (!m.xox && !m.chatGame)) return;
        io.to(m.roomId).emit('spectate burst', { msgId, slug });
    });

    socket.on('create tournament', (payload) => {
        if (!checkSocketRateLimit(socket.id, 3, 20000, 'tourney')) return;
        const roomId = sanitizeId(payload && payload.roomId, 64);
        if (!roomId || !socket.data.authorizedRooms.has(roomId)) return;
        const rawPlayers = Array.isArray(payload.players) ? payload.players : [];
        const players = rawPlayers.map(p => normalizeName(String(p || '')).slice(0, 20)).filter(Boolean).slice(0, 4);
        while (players.length < 4) players.push(`Player ${players.length + 1}`);
        const msgId = `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const nowMs = Date.now();
        const u = activeUsersById.get(socket.id) || {};
        const cleanMsg = {
            id: msgId, roomId, userId: verifiedUserId, user: u.name || 'Guest', avatar: u.avatar || '/avatars/cat-mint.png',
            color: u.color || '#dcf8c6', text: 'Tournament', type: 'chat', status: 'sent', timestamp: nowMs,
            time: new Date(nowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }),
            tournament: { m1: [players[0], players[1], ''], m2: [players[2], players[3], ''], final: ['', '', ''] }
        };
        const item = { id: msgId, roomId, timestamp: nowMs, data: JSON.stringify(cleanMsg) };
        historyStore.push(item); indexHistoryItem(item);
        if (pgStore.isEnabled()) pgStore.appendMessage(item).catch(() => { });
        scheduleDataSave();
        io.to(roomId).emit('chat message', cleanMsg);
    });

    socket.on('export room history', (payload) => {
        if (!checkSocketRateLimit(socket.id, 3, 15000, 'export_history')) {
            return socket.emit('action error', 'Please wait before exporting again.');
        }
        const rawRoomId = isPlainObject(payload) ? payload.roomId : '';
        const roomId = sanitizeId(rawRoomId, 64);
        if (!roomId || !socket.data.authorizedRooms.has(roomId)) {
            return socket.emit('action error', 'Permission denied for room export.');
        }
        const room = rooms.get(roomId);
        const roomName = (room && room.name) ? room.name : roomId;
        const nowExportMs = Date.now();
        const rows = [];
        for (const h of historyStore) {
            if (!h || !h.data) continue;
            let m;
            try { m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data; } catch (e) { continue; }
            if (!m || m.roomId !== roomId) continue;
            if (m.expiresAt && m.expiresAt <= nowExportMs) continue;
            if (m.isPrivateAI && m.targetUserId !== verifiedUserId && m.userId !== verifiedUserId) continue;
            if (m.isViewOnce) {
                rows.push({ id: m.id, user: m.user || 'Guest', time: m.time || '', timestamp: m.timestamp || 0, type: 'view_once', text: '[View-once photo]' });
                continue;
            }
            let textVal = typeof m.text === 'string' ? m.text : '';
            if (m.poll && m.poll.question) textVal = `[Poll] ${m.poll.question}`;
            else if (m.xox) textVal = `[Tic-Tac-Toe] ${m.xox.status || ''}`;
            else if (m.chatGame) textVal = `[Game: ${m.chatGame.type}] ${m.chatGame.status || ''}`;
            else if (m.isSticker) textVal = `[Sticker: ${m.stickerLabel || 'Cat'}]`;
            else if (m.isAudio) textVal = '[Voice note]';
            else if (m.isVideo) textVal = textVal ? `[Video] ${textVal}` : '[Video]';
            else if (m.uploadedImage || m.image) textVal = textVal ? `[Image] ${textVal}` : '[Image]';
            rows.push({
                id: m.id,
                user: m.user || 'Guest',
                time: m.time || '',
                timestamp: Number(m.timestamp || 0),
                text: textVal,
                edited: !!m.isEdited
            });
            if (rows.length >= 500) break;
        }
        socket.emit('room history export', {
            roomId,
            roomName,
            exportedAt: new Date().toISOString(),
            format: (isPlainObject(payload) && payload.format === 'json') ? 'json' : 'txt',
            messages: rows
        });
    });

    socket.on('get safety state', () => {
        if (!checkSocketRateLimit(socket.id, 15, 5000, 'safety_state')) return;
        emitSafetyStateToUser(verifiedUserId);
    });

    socket.on('block user', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'block_user')) return;
        const targetUserId = isPlainObject(payload) ? sanitizeId(payload.targetUserId, 64) : '';
        if (!targetUserId || targetUserId === verifiedUserId || targetUserId === 'BOT') {
            return socket.emit('action error', 'Cannot block this user.');
        }
        const rec = getSafetyRecord(verifiedUserId);
        if (!rec.blocked.includes(targetUserId) && rec.blocked.length < 500) {
            rec.blocked.push(targetUserId);
        }
        rec.approvedDmPeers = rec.approvedDmPeers.filter(id => id !== targetUserId);
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        emitDmListToUser(targetUserId);
        socket.emit('safety notice', 'User blocked. You will no longer receive DMs or alerts from them.');
    });

    socket.on('unblock user', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'unblock_user')) return;
        const targetUserId = isPlainObject(payload) ? sanitizeId(payload.targetUserId, 64) : '';
        if (!targetUserId) return;
        const rec = getSafetyRecord(verifiedUserId);
        rec.blocked = rec.blocked.filter(id => id !== targetUserId);
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        socket.emit('safety notice', 'User unblocked.');
    });

    socket.on('mute user', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'mute_user')) return;
        const targetUserId = isPlainObject(payload) ? sanitizeId(payload.targetUserId, 64) : '';
        if (!targetUserId || targetUserId === verifiedUserId) return;
        const rec = getSafetyRecord(verifiedUserId);
        if (!rec.mutedUsers.includes(targetUserId) && rec.mutedUsers.length < 500) {
            rec.mutedUsers.push(targetUserId);
        }
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        socket.emit('safety notice', 'User muted. Notifications from them are silenced.');
    });

    socket.on('unmute user', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'unmute_user')) return;
        const targetUserId = isPlainObject(payload) ? sanitizeId(payload.targetUserId, 64) : '';
        if (!targetUserId) return;
        const rec = getSafetyRecord(verifiedUserId);
        rec.mutedUsers = rec.mutedUsers.filter(id => id !== targetUserId);
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        socket.emit('safety notice', 'User unmuted.');
    });

    socket.on('mute room', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'mute_room')) return;
        const targetRoomId = isPlainObject(payload) ? sanitizeId(payload.roomId, 64) : '';
        if (!targetRoomId || !rooms.has(targetRoomId)) return;
        const rec = getSafetyRecord(verifiedUserId);
        if (!rec.mutedRooms.includes(targetRoomId) && rec.mutedRooms.length < 200) {
            rec.mutedRooms.push(targetRoomId);
        }
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        socket.emit('safety notice', 'Conversation muted.');
    });

    socket.on('unmute room', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'unmute_room')) return;
        const targetRoomId = isPlainObject(payload) ? sanitizeId(payload.roomId, 64) : '';
        if (!targetRoomId) return;
        const rec = getSafetyRecord(verifiedUserId);
        rec.mutedRooms = rec.mutedRooms.filter(id => id !== targetRoomId);
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        socket.emit('safety notice', 'Conversation unmuted.');
    });

    socket.on('set dm privacy', (payload) => {
        if (!checkSocketRateLimit(socket.id, 10, 10000, 'dm_privacy')) return;
        const mode = (isPlainObject(payload) && payload.mode === 'requests') ? 'requests' : 'everyone';
        const rec = getSafetyRecord(verifiedUserId);
        rec.dmPrivacy = mode;
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        socket.emit('safety notice', mode === 'requests' ? 'DM Message Requests enabled.' : 'Anyone can send you direct messages.');
    });

    socket.on('accept dm request', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'accept_dm')) return;
        const targetRoomId = isPlainObject(payload) ? sanitizeId(payload.roomId, 64) : '';
        const dmRoom = targetRoomId ? rooms.get(targetRoomId) : null;
        if (!dmRoom || !dmRoom.isDM || !Array.isArray(dmRoom.dmUsers) || !dmRoom.dmUsers.includes(verifiedUserId)) return;
        const peerId = getDmPeerId(dmRoom, verifiedUserId);
        if (Array.isArray(dmRoom.requestPendingFor)) {
            dmRoom.requestPendingFor = dmRoom.requestPendingFor.filter(id => id !== verifiedUserId);
        }
        const rec = getSafetyRecord(verifiedUserId);
        if (peerId && !rec.approvedDmPeers.includes(peerId)) {
            rec.approvedDmPeers.push(peerId);
        }
        scheduleDataSave();
        emitDmListToUser(verifiedUserId);
        socket.emit('safety notice', 'Message request accepted.');
    });

    socket.on('decline dm request', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'decline_dm')) return;
        const targetRoomId = isPlainObject(payload) ? sanitizeId(payload.roomId, 64) : '';
        const alsoBlock = !!(isPlainObject(payload) && payload.block);
        const dmRoom = targetRoomId ? rooms.get(targetRoomId) : null;
        if (!dmRoom || !dmRoom.isDM || !Array.isArray(dmRoom.dmUsers) || !dmRoom.dmUsers.includes(verifiedUserId)) return;
        const peerId = getDmPeerId(dmRoom, verifiedUserId);
        if (alsoBlock && peerId) {
            const rec = getSafetyRecord(verifiedUserId);
            if (!rec.blocked.includes(peerId) && rec.blocked.length < 500) rec.blocked.push(peerId);
            rec.approvedDmPeers = rec.approvedDmPeers.filter(id => id !== peerId);
        }
        rooms.delete(targetRoomId);
        roomMembers.delete(targetRoomId);
        scheduleDataSave();
        emitSafetyStateToUser(verifiedUserId);
        emitDmListToUser(verifiedUserId);
        if (peerId) emitDmListToUser(peerId);
        socket.emit('safety notice', alsoBlock ? 'Request declined and user blocked.' : 'Message request declined.');
    });

    socket.on('submit report', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 300000, 'submit_report')) {
            return socket.emit('rate limit', 'Report limit reached. Please wait a few minutes.');
        }
        if (!isPlainObject(payload)) return;
        const ALLOWED_REASONS = new Set(['Spam', 'Harassment', 'Inappropriate Content', 'Scam / Phishing', 'Impersonation', 'Other']);
        const reason = ALLOWED_REASONS.has(payload.reason) ? payload.reason : 'Other';
        const note = normalizeName(payload.note || '').substring(0, 300);
        const targetRoomId = sanitizeId(payload.roomId || '', 64);
        const msgId = sanitizeId(payload.msgId || '', 64);
        let targetUserId = sanitizeId(payload.targetUserId || '', 64);
        let snippet = '';
        let targetName = normalizeName(payload.targetName || '').substring(0, 30);

        if (msgId && historyById.has(msgId)) {
            try {
                const rawItem = historyById.get(msgId);
                const m = typeof rawItem.data === 'string' ? JSON.parse(rawItem.data) : rawItem.data;
                if (m && socket.data.authorizedRooms.has(m.roomId)) {
                    targetUserId = targetUserId || sanitizeId(m.userId || '', 64);
                    targetName = targetName || normalizeName(m.user || '').substring(0, 30);
                    snippet = String(m.text || (m.isSticker ? '[Sticker]' : (m.uploadedImage ? '[Media]' : ''))).substring(0, 200);
                }
            } catch (e) { }
        }
        if (!targetUserId && !msgId) {
            return socket.emit('action error', 'Nothing valid to report.');
        }
        const reporterProfile = activeUsersById.get(socket.id);
        const reportId = 'rpt_' + crypto.randomBytes(5).toString('hex');
        reportsStore.push({
            id: reportId,
            reporterId: verifiedUserId,
            reporterName: normalizeName(reporterProfile?.name || 'User').substring(0, 30),
            targetUserId,
            targetName,
            roomId: targetRoomId,
            msgId,
            reason,
            note,
            snippet,
            createdAt: Date.now()
        });
        saveReportsNow();
        console.warn(`[SAFETY REPORT] ${reportId} reason="${reason}" target=${targetUserId || targetName} room=${targetRoomId} msg=${msgId}`);
        socket.emit('report submitted', { reportId });
    });

    socket.on('room mod action', async (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 10000, 'room_mod')) {
            return socket.emit('rate limit', 'Too many moderation actions. Please slow down.');
        }
        if (!isPlainObject(payload)) return;
        const roomId = sanitizeId(payload.roomId || '', 64);
        const action = typeof payload.action === 'string' ? payload.action : '';
        const room = roomId ? rooms.get(roomId) : null;
        if (!room || roomId === 'lobby' || room.isDM) {
            return socket.emit('action error', 'Moderation is only available in custom group rooms.');
        }
        if (room.createdBy !== verifiedUserId) {
            return socket.emit('action error', 'Only the room creator can perform moderation actions.');
        }
        ensureRoomModFields(room);

        if (action === 'lock' || action === 'unlock') {
            room.isLocked = (action === 'lock');
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            broadcastRooms();
            return socket.emit('safety notice', room.isLocked ? 'Room locked. New members cannot join.' : 'Room unlocked.');
        }
        if (action === 'set_slow_mode') {
            const sec = [0, 3, 10, 30].includes(Number(payload.value)) ? Number(payload.value) : 0;
            room.slowModeSec = sec;
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            broadcastRooms();
            return socket.emit('safety notice', sec > 0 ? `Slow mode set to ${sec}s.` : 'Slow mode disabled.');
        }
        if (action === 'set_profanity') {
            room.profanityFilter = !!payload.value;
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', room.profanityFilter ? 'Profanity filter enabled.' : 'Profanity filter disabled.');
        }
        if (action === 'set_disappear') {
            const sec = [0, 3600, 86400, 604800].includes(Number(payload.value)) ? Number(payload.value) : 0;
            room.disappearSeconds = sec;
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            const label = sec === 3600 ? '1 hour' : (sec === 86400 ? '24 hours' : (sec === 604800 ? '7 days' : ''));
            return socket.emit('safety notice', sec > 0 ? `Disappearing messages set to ${label}.` : 'Disappearing messages turned off.');
        }
        if (action === 'set_welcome') {
            room.welcomeNote = normalizeName(String(payload.value || '')).slice(0, 140);
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', room.welcomeNote ? 'Welcome note saved.' : 'Welcome note cleared.');
        }
        if (action === 'set_anon') {
            room.anonMode = !!payload.value;
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', room.anonMode ? 'Anonymous Q&A mode enabled.' : 'Anonymous Q&A mode disabled.');
        }
        if (action === 'set_accent') {
            const hex = String(payload.value || '').trim();
            room.roomAccent = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '';
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', room.roomAccent ? 'Room accent updated.' : 'Room accent reset.');
        }
        if (action === 'rotate_password') {
            if (!room.isPrivate) {
                return socket.emit('action error', 'Only private rooms have passwords.');
            }
            const newPass = String(payload.password || '');
            if (!newPass.trim() || newPass.length > 128) {
                return socket.emit('action error', 'Enter a valid new password.');
            }
            room.password = await hashPassword(newPass);
            roomMembers.set(roomId, new Set([verifiedUserId]));
            for (const [, targetSocket] of io.sockets.sockets.entries()) {
                if (targetSocket.data?.verifiedUserId !== verifiedUserId) {
                    targetSocket.data?.authorizedRooms?.delete(roomId);
                }
            }
            scheduleDataSave();
            return socket.emit('safety notice', 'Room password rotated. Other users will need the new password to re-join.');
        }

        const targetUserId = sanitizeId(payload.targetUserId || '', 64);
        if (!targetUserId || targetUserId === verifiedUserId || targetUserId === 'BOT') {
            return socket.emit('action error', 'Invalid target member.');
        }

        if (action === 'mute') {
            const mins = Math.min(Math.max(Number(payload.minutes) || 10, 1), 1440);
            room.mutedUsers[targetUserId] = Date.now() + mins * 60 * 1000;
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            emitToUserSockets(targetUserId, 'action error', `You have been muted in ${room.name} for ${mins} minutes.`);
            return socket.emit('safety notice', `Member muted for ${mins}m.`);
        }
        if (action === 'unmute') {
            delete room.mutedUsers[targetUserId];
            scheduleDataSave();
            io.to(roomId).emit('room mod updated', getRoomPublicMeta(room, null));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', 'Member unmuted.');
        }
        if (action === 'kick' || action === 'ban') {
            if (action === 'ban') {
                if (!room.bannedUsers.includes(targetUserId)) room.bannedUsers.push(targetUserId);
                if (roomMembers.has(roomId)) roomMembers.get(roomId).delete(targetUserId);
            }
            for (const [sId, targetSocket] of io.sockets.sockets.entries()) {
                if (targetSocket.data?.verifiedUserId === targetUserId) {
                    if (action === 'ban') targetSocket.data?.authorizedRooms?.delete(roomId);
                    if (targetSocket.rooms.has(roomId)) {
                        targetSocket.leave(roomId);
                        const uRec = activeUsersById.get(sId);
                        if (uRec && uRec.roomId === roomId) delete uRec.roomId;
                        targetSocket.emit('kicked from room', {
                            roomId,
                            roomName: room.name,
                            banned: action === 'ban'
                        });
                    }
                }
            }
            scheduleDataSave();
            io.to(roomId).emit('room users', getUsersInRoom(roomId));
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', action === 'ban' ? 'Member banned from room.' : 'Member removed from room.');
        }
        if (action === 'unban') {
            room.bannedUsers = room.bannedUsers.filter(uid => uid !== targetUserId);
            scheduleDataSave();
            socket.emit('room mod updated', getRoomPublicMeta(room, verifiedUserId));
            return socket.emit('safety notice', 'User unbanned.');
        }
    });

    socket.on('consume view once', (payload) => {
        if (!checkSocketRateLimit(socket.id, 20, 5000, 'view_once')) return;
        const msgId = isPlainObject(payload) ? sanitizeId(payload.msgId || '', 64) : '';
        if (!msgId || !historyById.has(msgId)) return;
        const item = historyById.get(msgId);
        let data;
        try { data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data; } catch (e) { return; }
        if (!data || !data.isViewOnce) return;
        if (!socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        if (!Array.isArray(data.viewedBy)) data.viewedBy = [];
        if (!data.viewedBy.includes(verifiedUserId)) {
            data.viewedBy.push(verifiedUserId);
            item.data = JSON.stringify(data);
            if (pgStore.isEnabled()) {
                pgStore.appendMessage(item).catch(() => { });
            }
            scheduleDataSave();
        }
        socket.emit('view once consumed', { id: msgId, viewOnceCount: data.viewedBy.length });
        if (data.userId && data.userId !== verifiedUserId) {
            emitToUserSockets(data.userId, 'view once consumed', { id: msgId, viewOnceCount: data.viewedBy.length });
        }
    });

    socket.on('get dm list', () => {
        if (!checkSocketRateLimit(socket.id, 20, 10000, 'dm_list')) return;
        socket.emit('dm list', getDmSummariesAndDirectory(verifiedUserId));
    });

    socket.on('set activity', (payload) => {
        if (!checkSocketRateLimit(socket.id, 20, 5000, 'set_activity')) return;
        if (!isPlainObject(payload)) return;
        setUserActivity(verifiedUserId, payload.activity);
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

        if (isEitherBlocked(verifiedUserId, targetUserId)) {
            return socket.emit('action error', isUserBlockedBy(verifiedUserId, targetUserId)
                ? 'Unblock this user in Settings → Safety to message them.'
                : 'You cannot message this user.');
        }

        const peerProfile = getUserPublicProfile(targetUserId);
        if (!peerProfile) {
            return socket.emit('action error', 'User is no longer available.');
        }

        const dmRoomId = getDmRoomId(verifiedUserId, targetUserId);
        let dmRoom = rooms.get(dmRoomId);
        const isNewDmRoom = !dmRoom;

        if (!dmRoom) {
            const targetSafety = getSafetyRecord(targetUserId);
            const needsRequestApproval = targetSafety.dmPrivacy === 'requests' && !targetSafety.approvedDmPeers.includes(verifiedUserId);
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
                unreadByUser: {},
                nicknames: {},
                requestPendingFor: needsRequestApproval ? [targetUserId] : []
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

        if (isNewDmRoom) emitDmListToUser(verifiedUserId);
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
            if (rId !== 'lobby' && !rObj?.isDM) {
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
        const cleanLogo = getSafeRoomLogo(data.logo) || getDefaultCatAvatar(cleanName);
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
            } else {
                ensureRoomModFields(room);
                if (isUserBannedFromRoom(room, verifiedUserId)) {
                    return socket.emit('join error', 'You are banned from this room.');
                }
                const alreadyMember = room.createdBy === verifiedUserId || socket.data.authorizedRooms.has(room.id) || (roomMembers.has(room.id) && roomMembers.get(room.id).has(verifiedUserId));
                if (room.isLocked && !alreadyMember) {
                    return socket.emit('join error', 'This room is currently locked by the creator.');
                }
                if (room.isPrivate) {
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
            }

            const prevRoomId = activeUsersById.get(socket.id)?.roomId;
            if (prevRoomId && prevRoomId !== room.id) {
                clearSocketTyping(socket, prevRoomId);
                socket.to(prevRoomId).emit('user typing', { name: activeUsersById.get(socket.id)?.name || 'Someone', isTyping: false });
            }
            socket.rooms.forEach(r => {
                if (r !== socket.id && !r.startsWith('music:')) socket.leave(r);
            });
            socket.join(room.id);
            if (prevRoomId && prevRoomId !== room.id) {
                io.to(prevRoomId).emit('room users', getUsersInRoom(prevRoomId));
                scheduleRoomActivityBroadcast();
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

            // Deliver pending sent messages via indexed tail scan (last 60 messages of this room only)
            const newlyDeliveredIds = [];
            const deliverBucket = historyByRoom.get(room.id) || [];
            const deliverFrom = Math.max(0, deliverBucket.length - 60);
            for (let di = deliverBucket.length - 1; di >= deliverFrom; di--) {
                const h = deliverBucket[di];
                if (!h || !h.data) continue;
                try {
                    const m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
                    if (m && !m.isPrivateAI && m.userId !== verifiedUserId && m.status === 'sent') {
                        m.status = 'delivered';
                        h.data = JSON.stringify(m);
                        newlyDeliveredIds.push(m.id);
                    }
                } catch (e) { }
            }
            if (newlyDeliveredIds.length > 0) {
                scheduleDataSave();
                io.to(room.id).emit('messages delivered', { roomId: room.id, msgIds: newlyDeliveredIds });
            }

            const INITIAL_HISTORY_PAGE = 30;
            const roomBucket = historyByRoom.get(room.id) || [];
            const nowFilterMs = Date.now();
            const picked = [];
            let hasMore = false;
            for (let i = roomBucket.length - 1; i >= 0; i--) {
                const row = roomBucket[i];
                if (!row || !row.data) continue;
                let m;
                try {
                    m = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
                } catch (e) { continue; }
                if (!m) continue;
                if (m.expiresAt && m.expiresAt <= nowFilterMs) continue;
                if (m.isPrivateAI && m.userId !== verifiedUserId && m.targetUserId !== verifiedUserId) continue;
                if (m.user === '🤖 Bot' || isReservedBotName(m.user) || (m.avatar && (m.avatar.includes('ChitChatBot') || m.avatar.includes('bottts')))) {
                    m.avatar = '/ai-icon.svg';
                }
                if (picked.length >= INITIAL_HISTORY_PAGE) {
                    hasMore = true;
                    break;
                }
                const clean = sanitizeMessageForClient(m, verifiedUserId);
                if (clean) picked.push({ msg: clean, ts: Number(row.timestamp || m.timestamp || 0) });
            }
            picked.reverse();
            const history = picked.map(p => p.msg);
            const oldestTs = picked.length > 0 ? picked[0].ts : 0;

            const peerProfile = room.isDM ? getUserPublicProfile(getDmPeerId(room, verifiedUserId)) : null;
            socket.emit('chat history', {
                room: room.isDM
                    ? {
                        id: room.id,
                        name: peerProfile?.name || 'Direct Message',
                        logo: peerProfile?.avatar || getSafeServerAvatar('', 'Friend'),
                        isPrivate: true,
                        isDM: true,
                        peer: peerProfile,
                        nicknames: cleanNicknamesMap(room),
                        wallpaper: (typeof room.wallpaper === 'string' && room.wallpaper) ? room.wallpaper : null,
                        requestPending: !!(Array.isArray(room.requestPendingFor) && room.requestPendingFor.includes(verifiedUserId)),
                        isMuted: isRoomMutedBy(verifiedUserId, room.id) || (peerProfile ? isUserMutedBy(verifiedUserId, peerProfile.userId) : false)
                    }
                    : {
                        id: room.id,
                        name: room.name,
                        logo: getSafeRoomLogo(room.logo),
                        isPrivate: room.isPrivate === 1,
                        isDM: false,
                        wallpaper: (typeof room.wallpaper === 'string' && room.wallpaper) ? room.wallpaper : null,
                        isMuted: isRoomMutedBy(verifiedUserId, room.id),
                        mod: getRoomPublicMeta(room, verifiedUserId)
                    },
                history,
                hasMore,
                oldestTs
            });
            if (room.isDM && !data.isReconnect) {
                emitDmListToUser(verifiedUserId);
            }

            io.to(room.id).emit('room users', getUsersInRoom(room.id));
            socket.leave('__lobby_watchers');
            scheduleRoomActivityBroadcast();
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
            clearSocketTyping(socket, roomId);
            socket.to(roomId).emit('user typing', { name: currentUser.name || 'Someone', isTyping: false });
            socket.leave(roomId);
            socket.join('__lobby_watchers');
            delete currentUser.roomId;
            io.to(roomId).emit('room users', getUsersInRoom(roomId));
            scheduleRoomActivityBroadcast();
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
        const cleanMood = sanitizeMood(user.mood);
        const ALLOWED_ACTIVITIES = new Set(['', 'chilling', 'gaming', 'studying', 'away', 'sleepy']);
        const cleanActivity = ALLOWED_ACTIVITIES.has(String(user.activity || '').toLowerCase()) ? String(user.activity || '').toLowerCase() : '';
        const rawLink = typeof user.bioLink === 'string' ? user.bioLink.trim().slice(0, 140) : '';
        const cleanBioLink = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(rawLink) ? rawLink : '';
        const ALLOWED_FAV_GAMES = new Set(['', 'xox', 'c4', 'rps', 'mem', '2048', 'sim', 'snk', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat']);
        const cleanFavGame = ALLOWED_FAV_GAMES.has(String(user.favGame || '')) ? String(user.favGame || '') : '';
        const rawBday = String(user.birthday || '').trim();
        const cleanBirthday = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawBday) ? rawBday : '';

        const existingSession = activeUsersById.get(socket.id);
        if (existingSession) {
            existingSession.name = cleanName;
            existingSession.avatar = cleanAvatar;
            existingSession.about = cleanAbout;
            existingSession.color = cleanColor;
            existingSession.mood = cleanMood;
            existingSession.activity = cleanActivity;
            existingSession.bioLink = cleanBioLink;
            existingSession.favGame = cleanFavGame;
            existingSession.birthday = cleanBirthday;
        } else {
            activeUsersById.set(socket.id, {
                name: cleanName,
                avatar: cleanAvatar,
                about: cleanAbout,
                color: cleanColor,
                mood: cleanMood,
                activity: cleanActivity,
                bioLink: cleanBioLink,
                favGame: cleanFavGame,
                birthday: cleanBirthday,
                userId: verifiedUserId,
                id: verifiedUserId
            });
        }

        usersStore.set(verifiedUserId, { userId: verifiedUserId, name: cleanName, avatar: cleanAvatar, about: cleanAbout, mood: cleanMood, activity: cleanActivity, bioLink: cleanBioLink, favGame: cleanFavGame, birthday: cleanBirthday, isOnline: 1, lastSeen: Date.now(), bubbleColor: cleanColor });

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
        if (roomId) {
            io.to(roomId).emit('room users', getUsersInRoom(roomId));
            io.to(roomId).emit('user profile updated', {
                userId: verifiedUserId,
                name: cleanName,
                avatar: cleanAvatar,
                about: cleanAbout,
                color: cleanColor
            });
        }
        refreshDmPeersForUser(verifiedUserId, true);
        socket.emit('dm list', getDmSummariesAndDirectory(verifiedUserId));
        emitSafetyStateToUser(verifiedUserId);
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

        const activeRoomObj = rooms.get(roomId);
        if (activeRoomObj && activeRoomObj.isDM) {
            const dmPeerId = getDmPeerId(activeRoomObj, verifiedUserId);
            if (dmPeerId && isEitherBlocked(verifiedUserId, dmPeerId)) {
                return socket.emit('action error', isUserBlockedBy(verifiedUserId, dmPeerId)
                    ? 'You blocked this user. Unblock them to send messages.'
                    : 'You cannot send messages to this user.');
            }
            if (Array.isArray(activeRoomObj.requestPendingFor) && activeRoomObj.requestPendingFor.includes(verifiedUserId)) {
                activeRoomObj.requestPendingFor = activeRoomObj.requestPendingFor.filter(id => id !== verifiedUserId);
                if (dmPeerId) {
                    const mySafety = getSafetyRecord(verifiedUserId);
                    if (!mySafety.approvedDmPeers.includes(dmPeerId)) mySafety.approvedDmPeers.push(dmPeerId);
                }
            }
        } else if (activeRoomObj) {
            ensureRoomModFields(activeRoomObj);
            if (isUserBannedFromRoom(activeRoomObj, verifiedUserId)) {
                return socket.emit('action error', 'You are banned from this room.');
            }
            const muteExpiry = getRoomMuteExpiry(activeRoomObj, verifiedUserId);
            if (muteExpiry > Date.now()) {
                const secsLeft = Math.ceil((muteExpiry - Date.now()) / 1000);
                return socket.emit('action error', `You are muted in this room for ${secsLeft > 60 ? Math.ceil(secsLeft / 60) + 'm' : secsLeft + 's'}.`);
            }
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

        const rawTextForMsg = data.text ? String(data.text).substring(0, 4000) : '';
        const safeText = (activeRoomObj && activeRoomObj.profanityFilter) ? filterProfanity(rawTextForMsg) : rawTextForMsg;

        // Per-room Slow Mode & Duplicate Spam Guard
        const spamKey = `${verifiedUserId}:${roomId}`;
        const prevSpam = lastUserMsgMap.get(spamKey);
        const spamNow = Date.now();
        if (activeRoomObj && !activeRoomObj.isDM && activeRoomObj.createdBy !== verifiedUserId && activeRoomObj.slowModeSec > 0) {
            if (prevSpam && (spamNow - prevSpam.lastSentAt) < activeRoomObj.slowModeSec * 1000) {
                const waitSec = Math.ceil((activeRoomObj.slowModeSec * 1000 - (spamNow - prevSpam.lastSentAt)) / 1000);
                return socket.emit('rate limit', `Slow mode is active. Wait ${waitSec}s before sending again.`);
            }
        }
        const trimmedLower = safeText.trim().toLowerCase();
        if (trimmedLower && trimmedLower.length > 0 && prevSpam && prevSpam.text === trimmedLower && (spamNow - prevSpam.lastTs) < 10000) {
            if (prevSpam.count >= 2) {
                return socket.emit('rate limit', 'Please avoid sending the exact same message repeatedly.');
            }
            prevSpam.count++;
            prevSpam.lastTs = spamNow;
            prevSpam.lastSentAt = spamNow;
        } else {
            lastUserMsgMap.set(spamKey, { text: trimmedLower, count: 1, lastTs: spamNow, lastSentAt: spamNow });
            if (lastUserMsgMap.size > 4000) {
                const oldestKey = lastUserMsgMap.keys().next().value;
                lastUserMsgMap.delete(oldestKey);
            }
        }

        // Validate attached media payload strictly (safe data URI only, <= 8MB)
        let safeMedia = '';
        let isAudio = false;
        let isVideo = false;
        let isSticker = false;
        let stickerLabel = '';
        if (data.uploadedImage !== undefined && data.uploadedImage !== null && data.uploadedImage !== '') {
            if (typeof data.uploadedImage !== 'string' || data.uploadedImage.length > 8 * 1024 * 1024) {
                return socket.emit('action error', 'Attached media is too large (maximum 8MB).');
            }
            if (data.isSticker) {
                const trimmedSticker = data.uploadedImage.trim();
                if (/^\/stickers\/cat-[a-z0-9_-]+\.png$/.test(trimmedSticker)) {
                    safeMedia = trimmedSticker;
                    isSticker = true;
                    stickerLabel = normalizeName(data.stickerLabel || 'Cat Sticker').substring(0, 32) || 'Cat Sticker';
                }
            } else if (data.isAudio) {
                safeMedia = sanitizeMediaDataUrl(data.uploadedImage, ['audio']) || sanitizeCloudMediaUrl(data.uploadedImage);
                isAudio = !!safeMedia;
            } else if (data.isVideo) {
                safeMedia = sanitizeMediaDataUrl(data.uploadedImage, ['video']) || sanitizeCloudMediaUrl(data.uploadedImage);
                isVideo = !!safeMedia;
            } else {
                safeMedia = sanitizeMediaDataUrl(data.uploadedImage, ['image']) || sanitizeCloudMediaUrl(data.uploadedImage);
            }
            if (!safeMedia) {
                return socket.emit('action error', 'Unsupported or unsafe media format.');
            }
            // Offload regular (non-view-once, non-sticker) base64 media straight to Supabase Storage in 1 hop
            // Keeps view-once photos out of the public bucket and guarantees Postgres stores only short URLs
            if (!isSticker && data.isViewOnce !== true && safeMedia.startsWith('data:') && mediaStore.isConfigured()) {
                try {
                    const folder = isAudio ? 'audio' : (isVideo ? 'video' : 'image');
                    const up = await mediaStore.uploadDataUrl(safeMedia, folder);
                    if (up && up.ok && typeof up.url === 'string' && up.url.startsWith('https://')) {
                        safeMedia = up.url;
                    } else {
                        console.warn('[media] Inline offload fallback:', up && up.error);
                    }
                } catch (upErr) {
                    console.warn('[media] Inline offload error:', upErr.message);
                }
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
        let cleanXox = null;
        if (isPlainObject(data.xox)) {
            const vsAI = !!data.xox.vsAI;
            cleanXox = {
                board: Array(9).fill(''),
                turn: 'X',
                vsAI,
                players: {
                    X: userName,
                    O: vsAI ? '🤖 KittBot' : null
                },
                playerIds: {
                    X: verifiedUserId,
                    O: vsAI ? 'BOT' : null
                },
                playerAvatars: {
                    X: userAvatar,
                    O: vsAI ? '/ai-icon.svg' : null
                },
                status: 'in_progress',
                winner: null,
                winningLine: null
            };
        }

        // Validate and sanitize multiplayer chat games (Connect 4, blind RPS, KittMatch)
        let cleanChatGame = null;
        if (isPlainObject(data.chatGame) && ['c4', 'rps', 'mem'].includes(data.chatGame.type)) {
            const gType = data.chatGame.type;
            if (gType === 'c4') {
                cleanChatGame = {
                    type: 'c4',
                    board: Array(42).fill(0),
                    turn: 1,
                    players: { P1: userName, P2: null },
                    playerIds: { P1: verifiedUserId, P2: null },
                    playerAvatars: { P1: userAvatar, P2: null },
                    status: 'in_progress',
                    winner: 0,
                    winCells: [],
                    lastIdx: -1
                };
            } else if (gType === 'rps') {
                cleanChatGame = {
                    type: 'rps',
                    players: { P1: userName, P2: null },
                    playerIds: { P1: verifiedUserId, P2: null },
                    playerAvatars: { P1: userAvatar, P2: null },
                    picks: { [verifiedUserId]: '' },
                    scores: { P1: 0, P2: 0 },
                    round: 1,
                    roundRevealed: false,
                    lastPicks: null,
                    lastWinner: '',
                    status: 'in_progress',
                    winner: ''
                };
            } else if (gType === 'mem') {
                const memPool = [
                    '/stickers/cat-bonk.png', '/stickers/cat-cool.png', '/stickers/cat-huh.png',
                    '/stickers/cat-laugh.png', '/stickers/cat-love.png', '/stickers/cat-scream.png',
                    '/stickers/cat-shock.png', '/stickers/cat-sideeye.png', '/stickers/cat-sip.png',
                    '/stickers/cat-sleep.png', '/stickers/cat-thumbsup.png', '/stickers/cat-vibe.png',
                    '/stickers/cat-sus.png', '/stickers/cat-cry.png', '/stickers/cat-angry.png',
                    '/stickers/cat-blush.png', '/stickers/cat-gm.png', '/stickers/cat-gn.png',
                    '/stickers/cat-ok.png', '/stickers/cat-no.png', '/stickers/cat-popcorn.png',
                    '/stickers/cat-rip.png', '/stickers/cat-clap.png', '/stickers/cat-money.png'
                ];
                const shuffleMem = (arr) => {
                    const a = arr.slice();
                    for (let i = a.length - 1; i > 0; i--) {
                        const j = crypto.randomInt(i + 1);
                        [a[i], a[j]] = [a[j], a[i]];
                    }
                    return a;
                };
                const picked = shuffleMem(memPool).slice(0, 8);
                cleanChatGame = {
                    type: 'mem',
                    deck: shuffleMem([...picked, ...picked]),
                    flipped: [],
                    matched: {},
                    turn: 'P1',
                    players: { P1: userName, P2: null },
                    playerIds: { P1: verifiedUserId, P2: null },
                    playerAvatars: { P1: userAvatar, P2: null },
                    scores: { P1: 0, P2: 0 },
                    locked: false,
                    status: 'in_progress',
                    winner: ''
                };
            }
        }

        // Reject completely empty messages
        if (!safeText.trim() && !safeMedia && !cleanPoll && !cleanXox && !cleanChatGame) {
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
        const isAnonRoom = !!(activeRoomObj && !activeRoomObj.isDM && activeRoomObj.anonMode);
        const cleanMsg = {
            id: msgId,
            roomId,
            userId: isAnonRoom ? 'anon' : verifiedUserId,
            user: isAnonRoom ? 'Anon' : userName,
            avatar: isAnonRoom ? '/avatars/cat-slate.png' : userAvatar,
            color: sanitizeColor(data.color || sessionUser?.color, '#dcf8c6'),
            text: safeText,
            type: 'chat',
            status: roomRecipientCount > 0 ? 'delivered' : 'sent',
            timestamp: nowMs,
            time: typeof data.time === 'string' ? data.time.substring(0, 20) : new Date(nowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }),
            isGhost: !!data.isGhost,
            isAnon: isAnonRoom,
            silent: !!data.silent,
            isPrivateAI: false,
            targetUserId: null
        };
        if (data.threadParentId) {
            const pid = sanitizeId(data.threadParentId, 64);
            if (pid && historyById.has(pid)) cleanMsg.threadParentId = pid;
        }
        if (isPlainObject(data.reminder) && data.reminder.label && Number(data.reminder.endsAt) > nowMs) {
            cleanMsg.reminder = {
                label: normalizeName(String(data.reminder.label)).slice(0, 80),
                endsAt: Math.min(nowMs + 7 * 86400000, Number(data.reminder.endsAt))
            };
        }
        recordUserStat(verifiedUserId, isSticker ? 'stickers' : 'msgs', 1);

        if (safeMedia) {
            cleanMsg.uploadedImage = safeMedia;
            if (isSticker) {
                cleanMsg.isSticker = true;
                cleanMsg.stickerLabel = stickerLabel;
            }
            if (isAudio) {
                cleanMsg.isAudio = true;
                cleanMsg.duration = audioDuration;
                if (audioWaveform) cleanMsg.waveform = audioWaveform;
            }
            if (isVideo) cleanMsg.isVideo = true;
            if (data.isViewOnce === true && !isSticker && !isAudio && !isVideo) {
                cleanMsg.isViewOnce = true;
                cleanMsg.viewedBy = [];
            }
        }
        if (activeRoomObj && !activeRoomObj.isDM && activeRoomObj.disappearSeconds > 0) {
            cleanMsg.expiresAt = nowMs + activeRoomObj.disappearSeconds * 1000;
        }
        if (cleanReplyTo) cleanMsg.replyTo = cleanReplyTo;
        if (cleanPoll) cleanMsg.poll = cleanPoll;
        if (cleanXox) cleanMsg.xox = cleanXox;
        if (cleanChatGame) cleanMsg.chatGame = cleanChatGame;

        if (!cleanMsg.isGhost) {
            db.run("INSERT INTO history VALUES (?, ?, ?, ?)", [cleanMsg.id, roomId, nowMs, JSON.stringify(cleanMsg)], (err) => {
                if (err) console.error('History insert error:', err.message);
            });
            if (pgStore.isEnabled()) {
                pgStore.appendMessage({ id: cleanMsg.id, roomId, timestamp: nowMs, data: cleanMsg })
                    .catch(err => console.error('Postgres appendMessage error:', err.message));
            }
        }

        if (cleanMsg.isViewOnce || cleanMsg.chatGame) {
            const roomSocketIds = io.sockets.adapter.rooms.get(roomId);
            if (roomSocketIds) {
                for (const sId of roomSocketIds) {
                    const targetSocket = io.sockets.sockets.get(sId);
                    if (targetSocket) {
                        const viewerId = targetSocket.data?.verifiedUserId || null;
                        targetSocket.emit('chat message', sanitizeMessageForClient(cleanMsg, viewerId));
                    }
                }
            }
        } else {
            io.to(roomId).emit('chat message', sanitizeMessageForClient(cleanMsg, null));
        }

        // Global room alerts and push notifications: NEVER leak private/DM room content to unauthorized users
        {
            const roomObj = rooms.get(roomId);
            const roomName = roomObj ? roomObj.name : roomId;
            const isPrivateRoom = !!(roomObj && roomObj.isPrivate);
            const isDM = !!(roomObj && roomObj.isDM);
            let summaryText = cleanMsg.text || '';
            if (!summaryText) {
                if (cleanMsg.isAudio) summaryText = '🎤 Voice Note';
                else if (cleanMsg.isVideo) summaryText = '🎥 Video';
                else if (cleanMsg.isSticker) summaryText = '😺 ' + (cleanMsg.stickerLabel || 'Cat Sticker');
                else if (cleanMsg.isViewOnce) summaryText = '1️⃣ View-once photo';
                else if (cleanMsg.uploadedImage) summaryText = '📷 Photo';
                else if (cleanMsg.poll) summaryText = '📊 Poll: ' + (cleanMsg.poll.question || '');
                else if (cleanMsg.xox) summaryText = 'Tic-Tac-Toe Game';
                else if (cleanMsg.chatGame) summaryText = cleanMsg.chatGame.type === 'c4' ? 'Connect 4' : (cleanMsg.chatGame.type === 'rps' ? 'RPS Duel' : 'KittMatch');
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
                    const pendingForPeer = !!(Array.isArray(roomObj.requestPendingFor) && roomObj.requestPendingFor.includes(peerId));
                    if (!pendingForPeer && !isUserBlockedBy(peerId, verifiedUserId) && !isUserMutedBy(peerId, verifiedUserId) && !isRoomMutedBy(peerId, roomId)) {
                        const dmAlertData = {
                            roomId,
                            roomName: cleanMsg.user,
                            sender: cleanMsg.user,
                            avatar: cleanMsg.avatar,
                            text: cleanMsg.isViewOnce ? '1️⃣ View-once photo' : summaryText.substring(0, 180),
                            id: cleanMsg.id,
                            isDM: true,
                            peerUserId: verifiedUserId
                        };
                        for (const [, targetSocket] of io.sockets.sockets) {
                            if (targetSocket.id !== socket.id && targetSocket.data?.verifiedUserId === peerId) {
                                targetSocket.emit('global room alert', dmAlertData);
                            }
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
                    text: isPrivateRoom ? 'New message in private room' : (cleanMsg.isViewOnce ? '1️⃣ View-once photo' : summaryText.substring(0, 180)),
                    id: cleanMsg.id,
                    peerUserId: verifiedUserId
                };

                for (const [, targetSocket] of io.sockets.sockets) {
                    if (targetSocket.id === socket.id) continue;
                    const tUid = targetSocket.data?.verifiedUserId;
                    if (isPrivateRoom && !targetSocket.data?.authorizedRooms?.has(roomId)) continue;
                    if (tUid && (isUserBlockedBy(tUid, verifiedUserId) || isUserMutedBy(tUid, verifiedUserId) || isRoomMutedBy(tUid, roomId))) continue;
                    targetSocket.emit('global room alert', alertData);
                }
            }

            if (!cleanMsg.silent) {
                sendPushToAllExceptSender(verifiedUserId, cleanMsg.user, roomObj, summaryText);
            }
        }

        if (cleanMsg.xox && cleanMsg.xox.vsAI) {
            sendBotGameComment(roomId, "🎮 Game on! Make your first move as **X**, and I'll play as **O**!", null);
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
            if (pgStore.isEnabled()) {
                pgStore.appendMessage(item).catch(() => { });
            }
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
        if (data.isPrivateAI && data.targetUserId !== verifiedUserId && data.userId !== verifiedUserId) return;

        if (data.poll) {
            const isCreator = data.poll.createdBy === verifiedUserId || data.userId === verifiedUserId;
            if (!isCreator) {
                return socket.emit('action error', 'Only the poll creator can end this poll.');
            }

            data.poll.isClosed = true;
            item.data = JSON.stringify(data);
            if (pgStore.isEnabled()) {
                pgStore.appendMessage(item).catch(() => { });
            }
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
                user: '🤖 KittBot',
                text: text,
                roomId,
                type: 'chat',
                status: 'delivered',
                timestamp: nowMs,
                time: new Date(nowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }),
                color: '#00a884',
                avatar: '/ai-icon.svg',
                isPrivateAI: !!targetUserId,
                targetUserId: targetUserId || null
            };
            db.run("INSERT INTO history VALUES (?, ?, ?, ?)", [botMsg.id, roomId, nowMs, JSON.stringify(botMsg)], (err) => {
                if (err) console.error('Game bot history insert error:', err.message);
            });
            const safeBotMsg = sanitizeMessageForClient(botMsg, targetUserId);
            if (targetUserId) {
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

        if (targetUserId) {
            emitToUserSockets(targetUserId, 'user typing', { name: '🤖 KittBot', avatar: '/ai-icon.svg', isTyping: true, roomId });
        } else {
            io.to(roomId).emit('user typing', { name: '🤖 KittBot', avatar: '/ai-icon.svg', isTyping: true });
        }

        setTimeout(() => {
            const freshItem = historyById.get(msgId);
            const stopTyping = () => {
                if (targetUserId) {
                    emitToUserSockets(targetUserId, 'user typing', { name: '🤖 KittBot', isTyping: false, roomId });
                } else {
                    io.to(roomId).emit('user typing', { name: '🤖 KittBot', isTyping: false });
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
                freshData.xox.players.O = '🤖 KittBot';
                if (freshData.xox.playerIds) freshData.xox.playerIds.O = 'BOT';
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
                if (targetUserId) {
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

        const isBotXox = !!(data.xox.vsAI || playerIds.O === 'BOT' || players.O === '🤖 Bot' || players.O === '🤖 KittBot');
        if (isBotXox && !players.O) {
            players.O = '🤖 KittBot';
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

        bumpGameMessage(item, data);
        item.data = JSON.stringify(data);
        scheduleDataSave();

        const safeUpdated = sanitizeMessageForClient(data, verifiedUserId);
        if (safeUpdated) safeUpdated._bump = true;
        const privateTarget = data.isPrivateAI ? (data.targetUserId || data.userId) : null;
        if (privateTarget) {
            emitToUserSockets(privateTarget, 'xox updated', safeUpdated);
        } else {
            io.to(data.roomId).emit('xox updated', safeUpdated);
            emitPendingTurnsForRoom(data.roomId);
        }

        const isAIGame = isBotXox || playerIds.O === 'BOT' || players.O === '🤖 Bot' || players.O === '🤖 KittBot';
        if (isAIGame) {
            if (evalRes.status === 'won' && evalRes.winner === 'X') {
                sendBotGameComment(data.roomId, "🏆 Brilliant move! You got 3 in a row and won! Rematch?", privateTarget);
            } else if (evalRes.status === 'draw') {
                sendBotGameComment(data.roomId, "🤝 Well played! It's a draw! Tap 'Play Again' to go again.", privateTarget);
            } else if (evalRes.status === 'in_progress' && data.xox.turn === 'O') {
                scheduleBotXoxMove(msgId, data.roomId, privateTarget);
            }
        } else if (evalRes.status === 'won' || evalRes.status === 'draw') {
            const pX = data.xox.playerIds?.X;
            const pO = data.xox.playerIds?.O;
            const winUid = evalRes.status === 'won' ? (evalRes.winner === 'X' ? pX : pO) : '';
            recordPairGameResult(pX, pO, winUid);
            scheduleDataSave();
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

        const isAIGame = !!(data.xox.vsAI || data.xox.playerIds?.O === 'BOT' || data.xox.players?.O === '🤖 Bot' || data.xox.players?.O === '🤖 KittBot');
        data.xox.board = Array(9).fill('');
        data.xox.status = 'in_progress';
        data.xox.winner = null;
        data.xox.winningLine = null;
        data.xox.turn = 'X';
        if (isAIGame) {
            data.xox.players.O = '🤖 KittBot';
            if (data.xox.playerIds) data.xox.playerIds.O = 'BOT';
            data.xox.playerAvatars.O = '/ai-icon.svg';
        }
        bumpGameMessage(item, data);
        item.data = JSON.stringify(data);
        scheduleDataSave();
        const safeUpdated = sanitizeMessageForClient(data, verifiedUserId);
        if (safeUpdated) safeUpdated._bump = true;
        const privateTarget = data.isPrivateAI ? (data.targetUserId || data.userId) : null;
        if (privateTarget) {
            emitToUserSockets(privateTarget, 'xox updated', safeUpdated);
        } else {
            io.to(data.roomId).emit('xox updated', safeUpdated);
        }

        if (isAIGame) {
            sendBotGameComment(data.roomId, "✨ Rematch started! Your turn as **X**.", privateTarget);
        }
    });

    // --- UNIFIED SERVER-AUTHORITATIVE MULTIPLAYER CHAT GAMES (C4, RPS, KITTMATCH) ---
    function evalServerC4(b) {
        const R = 6, C = 7, dirs = [[0, 1], [1, 0], [1, 1], [-1, 1]];
        for (let r = 0; r < R; r++) {
            for (let c = 0; c < C; c++) {
                const p = b[r * C + c];
                if (!p) continue;
                for (const [dr, dc] of dirs) {
                    const cells = [r * C + c];
                    for (let k = 1; k < 4; k++) {
                        const nr = r + dr * k, nc = c + dc * k;
                        if (nr < 0 || nr >= R || nc < 0 || nc >= C || b[nr * C + nc] !== p) break;
                        cells.push(nr * C + nc);
                    }
                    if (cells.length === 4) return { status: 'won', winner: p, winCells: cells };
                }
            }
        }
        return b.every(v => v !== 0) ? { status: 'draw', winner: 0, winCells: [] } : { status: 'in_progress', winner: 0, winCells: [] };
    }

    socket.on('play chat game move', (payload) => {
        if (!checkSocketRateLimit(socket.id, 18, 3000, 'chat_game_move')) return;
        if (!isPlainObject(payload)) return;
        const msgId = sanitizeId(payload.msgId, 64);
        if (!msgId) return;
        const item = historyById.get(msgId);
        if (!item) return;
        let data;
        try { data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data; } catch (e) { return; }
        if (!data || !data.chatGame) return;
        if (!socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;

        const g = data.chatGame;
        if (g.status !== 'in_progress') return socket.emit('xox error', { msgId, message: 'Game over' });
        const sessionUser = activeUsersById.get(socket.id);
        const player = sessionUser?.name || 'Guest';
        const avatar = getSafeServerAvatar(sessionUser?.avatar || usersStore.get(verifiedUserId)?.avatar, player);
        g.players = g.players || { P1: null, P2: null };
        g.playerIds = g.playerIds || { P1: data.userId, P2: null };
        g.playerAvatars = g.playerAvatars || { P1: null, P2: null };

        // Assign P2 slot cleanly to first non-P1 challenger
        let slot = null;
        if (g.playerIds.P1 === verifiedUserId) slot = 'P1';
        else if (g.playerIds.P2 === verifiedUserId) slot = 'P2';
        else if (!g.playerIds.P2) {
            g.playerIds.P2 = verifiedUserId;
            g.players.P2 = player;
            g.playerAvatars.P2 = avatar;
            slot = 'P2';
        } else {
            return socket.emit('xox error', { msgId, message: 'Match full' });
        }

        if (g.type === 'c4') {
            const col = Number(payload.col);
            if (!Number.isInteger(col) || col < 0 || col > 6) return;
            const expectedSlot = g.turn === 1 ? 'P1' : 'P2';
            if (slot !== expectedSlot) return socket.emit('xox error', { msgId, message: 'Wait for turn' });
            let dropRow = -1;
            for (let r = 5; r >= 0; r--) if (g.board[r * 7 + col] === 0) { dropRow = r; break; }
            if (dropRow === -1) return socket.emit('xox error', { msgId, message: 'Column full' });
            const idx = dropRow * 7 + col;
            g.board[idx] = g.turn;
            g.lastIdx = idx;
            const ev = evalServerC4(g.board);
            g.status = ev.status;
            g.winner = ev.winner;
            g.winCells = ev.winCells;
            if (ev.status === 'in_progress') g.turn = g.turn === 1 ? 2 : 1;
        } else if (g.type === 'rps') {
            const move = String(payload.move || '');
            if (!['rock', 'paper', 'scissors'].includes(move)) return;
            g.picks = g.picks && typeof g.picks === 'object' ? g.picks : {};
            if (g.roundRevealed) {
                g.roundRevealed = false;
                g.picks = {};
            }
            if (g.picks[verifiedUserId]) return;
            g.picks[verifiedUserId] = move;
            const p1Id = g.playerIds.P1, p2Id = g.playerIds.P2;
            if (p1Id && p2Id && g.picks[p1Id] && g.picks[p2Id]) {
                const m1 = g.picks[p1Id], m2 = g.picks[p2Id];
                const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
                g.roundRevealed = true;
                g.lastPicks = { P1: m1, P2: m2 };
                if (m1 === m2) g.lastWinner = 'draw';
                else if (beats[m1] === m2) { g.scores.P1 = (g.scores.P1 || 0) + 1; g.lastWinner = 'P1'; }
                else { g.scores.P2 = (g.scores.P2 || 0) + 1; g.lastWinner = 'P2'; }
                if ((g.scores.P1 || 0) >= 2) { g.status = 'won'; g.winner = 'P1'; }
                else if ((g.scores.P2 || 0) >= 2) { g.status = 'won'; g.winner = 'P2'; }
                else g.round = (g.round || 1) + 1;
            }
        } else if (g.type === 'mem') {
            const idx = Number(payload.index);
            if (!Number.isInteger(idx) || idx < 0 || idx >= 16) return;
            if (g.locked) return;
            if (slot !== g.turn) return socket.emit('xox error', { msgId, message: 'Wait for turn' });
            g.matched = g.matched && typeof g.matched === 'object' ? g.matched : {};
            g.flipped = Array.isArray(g.flipped) ? g.flipped : [];
            if (g.matched[idx] || g.flipped.includes(idx) || g.flipped.length >= 2) return;
            g.flipped.push(idx);
            if (g.flipped.length === 2) {
                const [a, b] = g.flipped;
                if (g.deck[a] === g.deck[b]) {
                    g.matched[a] = slot;
                    g.matched[b] = slot;
                    g.scores[slot] = (g.scores[slot] || 0) + 1;
                    g.flipped = [];
                    if (Object.keys(g.matched).length === 16) {
                        g.status = g.scores.P1 === g.scores.P2 ? 'draw' : 'won';
                        g.winner = g.scores.P1 > g.scores.P2 ? 'P1' : (g.scores.P2 > g.scores.P1 ? 'P2' : '');
                    }
                } else {
                    g.locked = true;
                    bumpGameMessage(item, data);
                    item.data = JSON.stringify(data);
                    scheduleDataSave();
                    emitChatGameUpdate(data, true);
                    setTimeout(() => {
                        const freshItem = historyById.get(msgId);
                        if (!freshItem) return;
                        let fd;
                        try { fd = typeof freshItem.data === 'string' ? JSON.parse(freshItem.data) : freshItem.data; } catch (e) { return; }
                        if (!fd || !fd.chatGame || !fd.chatGame.locked) return;
                        fd.chatGame.flipped = [];
                        fd.chatGame.turn = fd.chatGame.turn === 'P1' ? 'P2' : 'P1';
                        fd.chatGame.locked = false;
                        freshItem.data = JSON.stringify(fd);
                        scheduleDataSave();
                        emitChatGameUpdate(fd, false);
                    }, 900);
                    return;
                }
            }
        }

        if (g.status === 'won' || g.status === 'draw') {
            const p1 = g.playerIds?.P1;
            const p2 = g.playerIds?.P2;
            let winUid = '';
            if (g.status === 'won') {
                if (g.winner === 1 || g.winner === 'P1') winUid = p1;
                else if (g.winner === 2 || g.winner === 'P2') winUid = p2;
            }
            recordPairGameResult(p1, p2, winUid);
        }

        bumpGameMessage(item, data);
        item.data = JSON.stringify(data);
        scheduleDataSave();
        emitChatGameUpdate(data, true);
        emitPendingTurnsForRoom(data.roomId);
    });

    socket.on('reset chat game', (payload) => {
        if (!checkSocketRateLimit(socket.id, 8, 5000, 'chat_game_reset')) return;
        if (!isPlainObject(payload)) return;
        const msgId = sanitizeId(payload.msgId, 64);
        if (!msgId) return;
        const item = historyById.get(msgId);
        if (!item) return;
        let data;
        try { data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data; } catch (e) { return; }
        if (!data || !data.chatGame) return;
        if (!socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        const g = data.chatGame;
        const isParticipant = data.userId === verifiedUserId || g.playerIds?.P1 === verifiedUserId || g.playerIds?.P2 === verifiedUserId;
        if (!isParticipant && g.status === 'in_progress') return;
        if (g.type === 'c4') {
            g.board = Array(42).fill(0); g.turn = 1; g.status = 'in_progress'; g.winner = 0; g.winCells = []; g.lastIdx = -1;
        } else if (g.type === 'rps') {
            g.picks = {}; g.scores = { P1: 0, P2: 0 }; g.round = 1; g.roundRevealed = false; g.lastPicks = null; g.lastWinner = ''; g.status = 'in_progress'; g.winner = '';
        } else if (g.type === 'mem') {
            const memPool = [
                '/stickers/cat-bonk.png', '/stickers/cat-cool.png', '/stickers/cat-huh.png',
                '/stickers/cat-laugh.png', '/stickers/cat-love.png', '/stickers/cat-scream.png',
                '/stickers/cat-shock.png', '/stickers/cat-sideeye.png', '/stickers/cat-sip.png',
                '/stickers/cat-sleep.png', '/stickers/cat-thumbsup.png', '/stickers/cat-vibe.png',
                '/stickers/cat-sus.png', '/stickers/cat-cry.png', '/stickers/cat-angry.png',
                '/stickers/cat-blush.png', '/stickers/cat-gm.png', '/stickers/cat-gn.png',
                '/stickers/cat-ok.png', '/stickers/cat-no.png', '/stickers/cat-popcorn.png',
                '/stickers/cat-rip.png', '/stickers/cat-clap.png', '/stickers/cat-money.png'
            ];
            const sh = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
            const picked = sh(memPool).slice(0, 8);
            g.deck = sh([...picked, ...picked]); g.flipped = []; g.matched = {}; g.turn = 'P1'; g.scores = { P1: 0, P2: 0 }; g.locked = false; g.status = 'in_progress'; g.winner = '';
        }

        bumpGameMessage(item, data);
        item.data = JSON.stringify(data);
        scheduleDataSave();
        emitChatGameUpdate(data, true);
        emitPendingTurnsForRoom(data.roomId);
    });

    socket.on('react message', (payload) => {
        if (!checkSocketRateLimit(socket.id, 12, 2000, 'react')) return;
        if (!isPlainObject(payload)) return;

        const ALLOWED_CAT_REACTIONS = new Set(['cat:love', 'cat:laugh', 'cat:cry', 'cat:bonk', 'cat:gg', 'cat:thumbsup']);
        const msgId = sanitizeId(payload.msgId, 64);
        const rawEmoji = normalizeName(payload.emoji);
        const isCatReact = ALLOWED_CAT_REACTIONS.has(rawEmoji);
        if (!msgId || !rawEmoji || (!isCatReact && (rawEmoji.length > 24 || hasUnsafeKey(rawEmoji) || !/^[^\w<>"'`;&\\]{1,12}$/u.test(rawEmoji)))) return;
        const cleanEmoji = isCatReact ? rawEmoji : rawEmoji.substring(0, 12);
        if (!cleanEmoji || hasUnsafeKey(cleanEmoji)) return;

        const item = historyById.get(msgId);
        if (!item) return;

        let data;
        try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
        } catch (e) { return; }

        if (!data || !socket.rooms.has(data.roomId) || !socket.data.authorizedRooms.has(data.roomId)) return;
        if (data.isPrivateAI && data.targetUserId !== verifiedUserId && data.userId !== verifiedUserId) return;

        if (!data.reactionUsers || typeof data.reactionUsers !== 'object' || Array.isArray(data.reactionUsers)) {
            data.reactionUsers = {};
        }
        if (!data.reactions || typeof data.reactions !== 'object') {
            data.reactions = {};
        }
        const keys = Object.keys(data.reactionUsers);
        if (keys.length < 20 || Object.hasOwn(data.reactionUsers, cleanEmoji)) {
            const list = Array.isArray(data.reactionUsers[cleanEmoji]) ? data.reactionUsers[cleanEmoji] : [];
            const idx = list.indexOf(verifiedUserId);
            if (idx >= 0) {
                list.splice(idx, 1);
            } else {
                list.push(verifiedUserId);
            }
            if (list.length > 0) {
                data.reactionUsers[cleanEmoji] = list;
                data.reactions[cleanEmoji] = list.length;
            } else {
                delete data.reactionUsers[cleanEmoji];
                delete data.reactions[cleanEmoji];
            }
            item.data = JSON.stringify(data);
            if (pgStore.isEnabled()) {
                pgStore.appendMessage(item).catch(() => { });
            }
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

        if (data.poll || data.xox || data.chatGame || data.isViewOnce || data.isSticker || data.isAudio) {
            return socket.emit('action error', 'This message type cannot be edited.');
        }

        const room = rooms.get(data.roomId);
        let cleanedText = newText.trim().substring(0, 4000);
        if (room && room.profanityFilter) {
            cleanedText = filterProfanity(cleanedText);
        }
        data.text = cleanedText;
        data.isEdited = true;
        item.data = JSON.stringify(data);
        if (pgStore.isEnabled()) {
            pgStore.appendMessage(item).catch(() => { });
        }
        scheduleDataSave();
        if (data.isPrivateAI) {
            emitToUserSockets(verifiedUserId, 'message edited', { id: msgId, roomId: data.roomId, newText: data.text, isEdited: true });
        } else {
            io.to(data.roomId).emit('message edited', { id: msgId, roomId: data.roomId, newText: data.text, isEdited: true });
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
        unindexHistoryItem(item);
        if (data.uploadedImage && mediaStore.isConfigured()) {
            mediaStore.deleteObjectByUrl(data.uploadedImage).catch(() => { });
        }
        if (pgStore.isEnabled()) {
            pgStore.deleteMessage(msgId).catch(err => console.error('Postgres deleteMessage error:', err.message));
        }
        scheduleDataSave();
        if (data.isPrivateAI) {
            emitToUserSockets(data.targetUserId || verifiedUserId, 'message edited', { id: msgId, roomId: data.roomId, newText: 'Message deleted', isDeleted: true });
        } else {
            io.to(data.roomId).emit('message edited', { id: msgId, roomId: data.roomId, newText: 'Message deleted', isDeleted: true });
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
                id: sanitizeId(payload.msg.id || '', 64),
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
        if (roomId === 'lobby') {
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

    // Shared custom wallpaper for DMs (both users) and group rooms (creator)
    socket.on('set room wallpaper', async (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 15000, 'room_wp')) {
            return socket.emit('action error', 'Please wait before changing wallpaper again.');
        }
        if (!isPlainObject(payload)) return;
        const roomId = sanitizeId(payload.roomId, 64);
        if (!roomId || !rooms.has(roomId)) return socket.emit('action error', 'Room not found');
        if (!socket.rooms.has(roomId) || !socket.data.authorizedRooms.has(roomId)) {
            return socket.emit('action error', 'Permission denied.');
        }
        const targetRoom = rooms.get(roomId);
        if (!targetRoom) return;
        if (!targetRoom.isDM && roomId !== 'lobby' && targetRoom.createdBy && targetRoom.createdBy !== verifiedUserId) {
            return socket.emit('action error', 'Only the room creator can change group wallpaper.');
        }

        const raw = payload.wallpaper;
        if (!raw) {
            targetRoom.wallpaper = null;
            scheduleDataSave();
            io.to(roomId).emit('room wallpaper updated', { roomId, wallpaper: null });
            return;
        }
        if (typeof raw !== 'string' || raw.length > 650000) {
            return socket.emit('action error', 'Wallpaper image is too large.');
        }
        let safeWp = null;
        if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(raw)) {
            if (!validateMediaMagicBytes(raw, 'image')) {
                return socket.emit('action error', 'Invalid wallpaper image format.');
            }
            safeWp = raw;
            if (mediaStore && mediaStore.isConfigured && mediaStore.isConfigured()) {
                try {
                    const uploaded = await mediaStore.uploadDataUrl(raw, 'wallpapers');
                    if (uploaded && typeof uploaded.url === 'string' && uploaded.url.startsWith('https://')) {
                        safeWp = uploaded.url;
                    }
                } catch (e) { /* fall back to compact inline JPEG */ }
            }
        } else if (/^https:\/\//i.test(raw)) {
            const clean = sanitizeSafeExternalUrl(raw);
            if (!clean) return socket.emit('action error', 'Invalid wallpaper URL.');
            safeWp = clean;
        } else {
            return socket.emit('action error', 'Unsupported wallpaper format.');
        }

        targetRoom.wallpaper = safeWp;
        scheduleDataSave();
        io.to(roomId).emit('room wallpaper updated', { roomId, wallpaper: safeWp });
    });

    // Mutual DM nicknames (either partner can nickname the other or themselves; synced live)
    socket.on('set dm nickname', (payload) => {
        if (!checkSocketRateLimit(socket.id, 12, 15000, 'dm_nick')) {
            return socket.emit('action error', 'Please wait before changing nicknames again.');
        }
        if (!isPlainObject(payload)) return;
        const roomId = sanitizeId(payload.roomId, 64);
        const targetUserId = sanitizeId(payload.targetUserId, 64);
        if (!roomId || !targetUserId || !rooms.has(roomId)) {
            return socket.emit('action error', 'Chat not found.');
        }
        const targetRoom = rooms.get(roomId);
        if (!targetRoom || !targetRoom.isDM || !Array.isArray(targetRoom.dmUsers)) {
            return socket.emit('action error', 'Nicknames are only available in DMs.');
        }
        if (!targetRoom.dmUsers.includes(verifiedUserId) || !targetRoom.dmUsers.includes(targetUserId)) {
            return socket.emit('action error', 'Permission denied.');
        }
        if (!targetRoom.nicknames || typeof targetRoom.nicknames !== 'object') {
            targetRoom.nicknames = {};
        }

        const nick = sanitizeNickname(typeof payload.nickname === 'string' ? payload.nickname : '');
        const prevNick = sanitizeNickname(targetRoom.nicknames[targetUserId] || '');
        if (nick === prevNick) {
            return socket.emit('dm nicknames updated', { roomId, nicknames: cleanNicknamesMap(targetRoom) });
        }

        if (nick) {
            targetRoom.nicknames[targetUserId] = nick;
        } else {
            delete targetRoom.nicknames[targetUserId];
        }

        const actorProfile = getUserPublicProfile(verifiedUserId);
        const targetProfile = getUserPublicProfile(targetUserId);
        const actorName = actorProfile?.name || 'Someone';
        const targetName = targetProfile?.name || 'Friend';
        const sysText = nick
            ? (targetUserId === verifiedUserId
                ? `${actorName} set their nickname to ${nick}.`
                : `${actorName} set ${targetName}'s nickname to ${nick}.`)
            : (targetUserId === verifiedUserId
                ? `${actorName} cleared their nickname.`
                : `${actorName} cleared ${targetName}'s nickname.`);

        const nowTs = Date.now();
        const sysMsg = {
            id: 'nick_' + nowTs + '_' + crypto.randomBytes(3).toString('hex'),
            roomId,
            type: 'system',
            text: sysText,
            timestamp: nowTs
        };
        targetRoom.hasMessages = true;
        targetRoom.lastMessage = sysText;
        targetRoom.lastSenderId = '';
        targetRoom.lastSenderName = '';
        targetRoom.lastTimestamp = nowTs;
        db.run('INSERT INTO history (id, roomId, timestamp, data) VALUES (?, ?, ?, ?)', [sysMsg.id, roomId, nowTs, JSON.stringify(sysMsg)]);
        scheduleDataSave();

        const cleanMap = cleanNicknamesMap(targetRoom);
        io.to(roomId).emit('dm nicknames updated', { roomId, nicknames: cleanMap });
        io.to(roomId).emit('chat message', sysMsg);
        targetRoom.dmUsers.forEach(uid => emitDmListToUser(uid));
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
                                m.readByAvatars = (m.readByAvatars && typeof m.readByAvatars === 'object') ? m.readByAvatars : {};
                                if (Object.keys(m.readByAvatars).length < 6 && !m.readByAvatars[verifiedUserId]) {
                                    m.readByAvatars[verifiedUserId] = { name: sessionUser.name, avatar: sessionUser.avatar || '' };
                                }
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
            io.to(targetRoomId).emit('messages read', {
                roomId: targetRoomId,
                msgIds: readMsgIds,
                reader: sessionUser.name,
                readerId: verifiedUserId,
                readerAvatar: sessionUser.avatar || '',
                readAt: Date.now()
            });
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
            : getDefaultCatAvatar(displayName);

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

        const sharedGameStats = (!isBot && matchedUid && matchedUid !== verifiedUserId)
            ? getPairGameStatsForViewer(verifiedUserId, matchedUid)
            : null;
        const dmStreakDays = (!isBot && matchedUid && matchedUid !== verifiedUserId)
            ? computeDmStreakDays(verifiedUserId, matchedUid)
            : 0;

        socket.emit('user info result', {
            userId: matchedUid,
            name: displayName,
            avatar: finalAvatar,
            about: finalAbout,
            color: finalColor,
            isOnline: isUserOnlineFlag,
            isBot,
            isSelf: !!(matchedUid && matchedUid === verifiedUserId),
            isBlocked: !!(matchedUid && isUserBlockedBy(verifiedUserId, matchedUid)),
            isMuted: !!(matchedUid && isUserMutedBy(verifiedUserId, matchedUid)),
            lastSeen: matched?.lastSeen || 0,
            gameStats: sharedGameStats,
            dmStreakDays
        });
    });

    socket.on('typing', (isTyping) => {
        if (!checkSocketRateLimit(socket.id, 25, 3000, 'typing')) return;
        const userData = activeUsersById.get(socket.id);
        const roomId = userData?.roomId;
        if (roomId && socket.rooms.has(roomId)) {
            const userName = userData?.name || 'Someone';
            const typingFlag = !!isTyping;
            let typMap = roomTypingSockets.get(roomId);
            if (typingFlag) {
                if (!typMap) { typMap = new Map(); roomTypingSockets.set(roomId, typMap); }
                typMap.set(socket.id, userName);
            } else if (typMap) {
                typMap.delete(socket.id);
                if (typMap.size === 0) roomTypingSockets.delete(roomId);
            }
            socket.to(roomId).emit('user typing', {
                name: userName,
                avatar: getSafeServerAvatar(userData?.avatar, userName),
                isTyping: typingFlag
            });
            const room = rooms.get(roomId);
            if (room && room.isDM && Array.isArray(room.dmUsers)) {
                const peerId = getDmPeerId(room, verifiedUserId);
                if (peerId) emitToUserSockets(peerId, 'dm typing', { roomId, isTyping: typingFlag });
            } else {
                scheduleRoomActivityBroadcast();
            }
        }
    });

    socket.on('disconnect', () => {
        musicEngine.handleDisconnect(io, socket);
        const count = socketsPerIp.get(clientIp) || 1;
        if (count <= 1) socketsPerIp.delete(clientIp);
        else socketsPerIp.set(clientIp, count - 1);

        const userData = activeUsersById.get(socket.id);
        if (userData) {
            db.run(`UPDATE users SET isOnline = 0, lastSeen = ? WHERE userId = ?`, [Date.now(), userData.userId], (err) => {
                if (err) console.error('Update offline status error:', err.message);
            });
            if (userData.roomId) {
                const prevR = userData.roomId;
                clearSocketTyping(socket, prevR);
                activeUsersById.delete(socket.id);
                io.to(prevR).emit('room users', getUsersInRoom(prevR));
                io.to(prevR).emit('user typing', { name: userData.name, isTyping: false });
                scheduleRoomActivityBroadcast();
            } else {
                activeUsersById.delete(socket.id);
            }
            if (!isUserOnline(userData.userId)) {
                userActivityById.delete(userData.userId);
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
// Periodic cleanup of expired disappearing messages (every 60s)
setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (let i = historyStore.length - 1; i >= 0; i--) {
        const h = historyStore[i];
        try {
            const m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
            if (m && m.expiresAt && m.expiresAt <= now) {
                historyStore.splice(i, 1);
                unindexHistoryItem(h);
                if (m.uploadedImage && mediaStore.isConfigured()) {
                    mediaStore.deleteObjectByUrl(m.uploadedImage).catch(() => { });
                }
                if (pgStore.isEnabled()) {
                    pgStore.deleteMessage(h.id).catch(() => { });
                }
                if (m.roomId) io.to(m.roomId).emit('message expired', { id: m.id });
                changed = true;
            }
        } catch (e) { }
    }
    if (changed) scheduleDataSave();
    // Deliver due scheduled messages
    for (let i = scheduledMessages.length - 1; i >= 0; i--) {
        const sm = scheduledMessages[i];
        if (!sm || sm.sendAt > now) continue;
        scheduledMessages.splice(i, 1);
        const msgId = `msg_${now}_${crypto.randomBytes(4).toString('hex')}`;
        const m = {
            id: msgId, roomId: sm.roomId, userId: sm.userId, user: sm.user, avatar: sm.avatar, color: sm.color,
            text: sm.text, type: 'chat', status: 'sent', timestamp: now, silent: !!sm.silent,
            time: new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
        };
        const item = { id: msgId, roomId: sm.roomId, timestamp: now, data: JSON.stringify(m) };
        historyStore.push(item); indexHistoryItem(item);
        if (pgStore.isEnabled()) pgStore.appendMessage(item).catch(() => { });
        io.to(sm.roomId).emit('chat message', m);
        scheduleDataSave();
    }
    // Sweep stale rate-limit and anti-spam entries to bound memory over long uptime
    for (const [key, rec] of ipRateLimits.entries()) {
        if (!rec || (now - (rec.lastReset || 0) > 900000)) ipRateLimits.delete(key);
    }
    for (const [key, rec] of lastUserMsgMap.entries()) {
        if (!rec || (now - Math.max(rec.lastTs || 0, rec.lastSentAt || 0) > 900000)) lastUserMsgMap.delete(key);
    }
    while (lastUserMsgMap.size > 5000) {
        const oldestKey = lastUserMsgMap.keys().next().value;
        lastUserMsgMap.delete(oldestKey);
    }
    let notesChanged = false;
    for (const [uid, rec] of userNotes.entries()) {
        if (!rec || !rec.expiresAt || rec.expiresAt <= now) {
            userNotes.delete(uid);
            notesChanged = true;
        }
    }
    if (notesChanged) scheduleDataSave();
}, 60000).unref();

process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED REJECTION]', reason);
    logTelemetry('error', 'Unhandled Rejection', { reason: String(reason && reason.message || reason).slice(0, 300) });
});

// Weekly orphan media cleanup in Supabase Storage (24h grace period prevents deleting in-flight uploads)
setInterval(async () => {
    if (!mediaStore.isConfigured()) return;
    try {
        const liveUrls = new Set();
        for (const h of historyStore) {
            try {
                const m = typeof h.data === 'string' ? JSON.parse(h.data) : h.data;
                if (m && typeof m.uploadedImage === 'string' && m.uploadedImage.includes('/kittchat-media/')) {
                    liveUrls.add(m.uploadedImage);
                }
            } catch (e) { }
        }
        const out = await mediaStore.pruneOrphans(liveUrls);
        if (out.pruned > 0) console.log(`[media] Pruned ${out.pruned} orphaned files from Supabase Storage.`);
    } catch (e) { }
}, 24 * 60 * 60 * 1000).unref();

process.on('SIGINT', handleGracefulShutdown);
process.on('SIGTERM', handleGracefulShutdown);

async function migrateLegacyInlineMedia() {
    if (!mediaStore.isConfigured()) return;
    let migrated = 0;
    for (let i = 0; i < historyStore.length && migrated < 25; i++) {
        const item = historyStore[i];
        if (!item) continue;
        let m;
        try { m = typeof item.data === 'string' ? JSON.parse(item.data) : item.data; } catch (e) { continue; }
        if (!m || m.isViewOnce || m.isSticker || typeof m.uploadedImage !== 'string' || !m.uploadedImage.startsWith('data:')) continue;
        const folder = m.isAudio ? 'audio' : (m.isVideo ? 'video' : 'image');
        try {
            const up = await mediaStore.uploadDataUrl(m.uploadedImage, folder);
            if (up && up.ok && typeof up.url === 'string' && up.url.startsWith('https://')) {
                m.uploadedImage = up.url;
                item.data = JSON.stringify(m);
                if (pgStore.isEnabled()) {
                    pgStore.appendMessage(item).catch(() => { });
                }
                migrated++;
            }
        } catch (e) { }
    }
    if (migrated > 0) {
        saveChatDataNow();
        console.log(`[media] Migrated ${migrated} legacy inline media items to Supabase Storage.`);
    }
}

const PORT = process.env.PORT || 3000;
(async () => {
    const pgStatus = await pgStore.init();
    if (pgStatus.ok) {
        console.log('Stage 2 storage: Postgres enabled (Neon/Supabase).');
        try {
            const pgSnapshot = await pgStore.loadSnapshot();
            if (pgSnapshot && typeof pgSnapshot === 'object') {
                applyPersistentState(pgSnapshot, { reset: true, source: 'postgres' });
            } else {
                saveChatDataNow();
                console.log('Seeded initial Postgres app_state snapshot.');
            }
        } catch (err) {
            console.error('Postgres snapshot load error:', err.message);
        }
    } else {
        console.log(`Storage mode: JSON (${pgStatus.reason || 'default'}).`);
    }
    server.listen(PORT, '0.0.0.0', () => {
        console.log(`🚀 Secure KittChat server running on http://0.0.0.0:${PORT} [media: ${mediaStore.getStatus()}]`);
        if (pgStore.isEnabled() && mediaStore.isConfigured()) {
            setTimeout(() => { migrateLegacyInlineMedia().catch(() => { }); }, 3000).unref();
        }
    });
})();
