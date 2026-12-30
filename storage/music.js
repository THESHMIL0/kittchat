'use strict';

const crypto = require('crypto');
const yts = require('yt-search');

const DEFAULT_ROOM_ID = 'chill-lounge';
const MAX_ROOMS = 20;
const MAX_QUEUE = 50;
const MAX_HISTORY = 25;
const MAX_MESSAGES = 120;
const SEARCH_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SEARCH_CACHE_MAX = 200;
const ROOM_IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const STARTER_TRACKS = [
    {
        videoId: 'lTRiuFIWV54',
        title: '1 A.M Study Session [lofi hip hop]',
        channel: 'Lofi Girl',
        durationSec: 3684,
        thumbnail: 'https://i.ytimg.com/vi/lTRiuFIWV54/hq720.jpg',
        addedBy: 'KittChat'
    },
    {
        videoId: '_sSMGuqczlE',
        title: 'Mind Relaxing Lofi Beats — Study & Chill',
        channel: 'Piu Lofi Music',
        durationSec: 1025,
        thumbnail: 'https://i.ytimg.com/vi/_sSMGuqczlE/hq720.jpg',
        addedBy: 'KittChat'
    },
    {
        videoId: '4xDzrJKXOOY',
        title: 'Synthwave Radio — Beats to Chill & Game',
        channel: 'Lofi Girl',
        durationSec: 0,
        thumbnail: 'https://i.ytimg.com/vi/4xDzrJKXOOY/hq720.jpg',
        addedBy: 'KittChat'
    }
];

const YOUTUBE_ID_EXACT_RE = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_URL_RE = /(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i;
const STICKER_RE = /^\/stickers\/cat-[a-z0-9_-]+\.png$/i;
const ROOM_ID_RE = /^[a-zA-Z0-9_-]{2,40}$/;

const searchCache = new Map();
const rooms = new Map();
const socketRoomMap = new Map();

function uid(prefix = 'm') {
    return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function isPlainObject(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function sanitizeRoomId(val) {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed || UNSAFE_KEYS.has(trimmed) || !ROOM_ID_RE.test(trimmed)) return '';
    return trimmed;
}

function extractYoutubeId(input) {
    if (typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (!trimmed || trimmed.length > 300) return null;
    if (YOUTUBE_ID_EXACT_RE.test(trimmed)) return trimmed;
    const match = trimmed.match(YOUTUBE_URL_RE);
    return match ? match[1] : null;
}

function sanitizeThumbnail(url, videoId) {
    const fallback = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
    if (typeof url !== 'string' || !url.trim()) return fallback;
    try {
        const parsed = new URL(url.trim());
        if (parsed.protocol !== 'https:') return fallback;
        const host = parsed.hostname.toLowerCase();
        if (host === 'i.ytimg.com' || host === 'img.youtube.com' || host === 'i9.ytimg.com' || host === 'yt3.ggpht.com') {
            return parsed.href;
        }
        return fallback;
    } catch (e) {
        return fallback;
    }
}

function cleanText(val, maxLen) {
    return String(val || '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}

function sanitizeTrack(raw, addedBy = 'Guest') {
    if (!isPlainObject(raw)) return null;
    const videoId = extractYoutubeId(raw.videoId || raw.id || raw.url || '');
    if (!videoId) return null;
    const title = cleanText(raw.title || 'Untitled Track', 120) || 'Untitled Track';
    const channel = cleanText(raw.channel || raw.author || 'YouTube', 80) || 'YouTube';
    const rawDur = Number(raw.durationSec ?? raw.seconds ?? 0);
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(86400, Math.round(rawDur)) : 0;
    const thumbnail = sanitizeThumbnail(raw.thumbnail, videoId);
    const cleanAdder = cleanText(addedBy || raw.addedBy || 'Guest', 30) || 'Guest';
    return {
        uid: uid('t'),
        videoId,
        title,
        channel,
        durationSec,
        thumbnail,
        addedBy: cleanAdder,
        addedAt: Date.now()
    };
}

function getCache(key) {
    const entry = searchCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts > SEARCH_CACHE_TTL_MS) {
        searchCache.delete(key);
        return null;
    }
    return entry.data;
}

function setCache(key, data) {
    if (searchCache.size >= SEARCH_CACHE_MAX) {
        const oldestKey = searchCache.keys().next().value;
        if (oldestKey) searchCache.delete(oldestKey);
    }
    searchCache.set(key, { ts: Date.now(), data });
}

async function fetchWithTimeout(url, timeoutMs = 5500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            signal: controller.signal,
            headers: { 'User-Agent': 'KittChat-Music/1.0' }
        });
    } finally {
        clearTimeout(timer);
    }
}

async function resolveTrack(videoIdOrUrl) {
    const videoId = extractYoutubeId(videoIdOrUrl);
    if (!videoId) return null;

    const cacheKey = `vid:${videoId}`;
    const cached = getCache(cacheKey);
    if (cached) return cached;

    let title = '';
    let channel = '';
    let thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    let durationSec = 0;

    // 1. Official YouTube oEmbed (no API key, verifies embeddability & title)
    try {
        const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
        const res = await fetchWithTimeout(oembedUrl, 4500);
        if (res.ok) {
            const json = await res.json();
            title = cleanText(json.title || '', 120);
            channel = cleanText(json.author_name || '', 80);
            thumbnail = sanitizeThumbnail(json.thumbnail_url, videoId);
        }
    } catch (e) { /* fall through to yt-search metadata */ }

    // 2. Enrich duration (or recover title if oEmbed failed) via yt-search
    try {
        const info = await yts({ videoId });
        if (info && info.videoId === videoId) {
            if (!title) title = cleanText(info.title || '', 120);
            if (!channel) channel = cleanText(info.author?.name || '', 80);
            if (!durationSec && Number.isFinite(info.seconds)) durationSec = Math.min(86400, Math.max(0, Math.round(info.seconds)));
            thumbnail = sanitizeThumbnail(info.thumbnail || thumbnail, videoId);
        }
    } catch (e) { /* keep oEmbed result */ }

    if (!title) return null;

    const track = {
        videoId,
        title,
        channel: channel || 'YouTube',
        durationSec,
        thumbnail
    };
    setCache(cacheKey, track);
    return track;
}

async function searchTracks(rawQuery) {
    const query = cleanText(rawQuery, 120);
    if (!query || query.length < 2) return { source: 'empty', tracks: [] };

    const directId = extractYoutubeId(query);
    if (directId) {
        const single = await resolveTrack(directId);
        return { source: 'url', tracks: single ? [single] : [] };
    }

    const cacheKey = `q:${query.toLowerCase()}`;
    const cached = getCache(cacheKey);
    if (cached) return { source: 'cache', tracks: cached };

    const apiKey = process.env.YOUTUBE_API_KEY;
    if (apiKey && typeof apiKey === 'string' && apiKey.trim().length > 10) {
        try {
            const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey.trim())}`;
            const res = await fetchWithTimeout(url, 5000);
            if (res.ok) {
                const json = await res.json();
                const items = Array.isArray(json.items) ? json.items : [];
                const tracks = items
                    .map((item) => {
                        const vid = item?.id?.videoId;
                        if (!vid || !YOUTUBE_ID_EXACT_RE.test(vid)) return null;
                        const sn = item.snippet || {};
                        return {
                            videoId: vid,
                            title: cleanText(decodeHtmlEntities(sn.title || 'Untitled'), 120),
                            channel: cleanText(decodeHtmlEntities(sn.channelTitle || 'YouTube'), 80),
                            durationSec: 0,
                            thumbnail: sanitizeThumbnail(sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url, vid)
                        };
                    })
                    .filter(Boolean);
                if (tracks.length > 0) {
                    setCache(cacheKey, tracks);
                    return { source: 'youtube-api', tracks };
                }
            }
        } catch (e) { /* fall back to yt-search */ }
    }

    const result = await yts(query);
    const videos = Array.isArray(result?.videos) ? result.videos : [];
    const tracks = videos
        .filter((v) => v && YOUTUBE_ID_EXACT_RE.test(v.videoId))
        .slice(0, 12)
        .map((v) => ({
            videoId: v.videoId,
            title: cleanText(v.title || 'Untitled', 120),
            channel: cleanText(v.author?.name || 'YouTube', 80),
            durationSec: Number.isFinite(v.seconds) ? Math.min(86400, Math.max(0, Math.round(v.seconds))) : 0,
            thumbnail: sanitizeThumbnail(v.thumbnail, v.videoId)
        }));

    if (tracks.length > 0) setCache(cacheKey, tracks);
    return { source: 'yt-search', tracks };
}

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');
}

function createRoomObject(id, name, hostUserId = '', seed = false) {
    const first = seed ? sanitizeTrack(STARTER_TRACKS[0], 'KittChat') : null;
    const starterQueue = seed ? STARTER_TRACKS.slice(1).map((t) => sanitizeTrack(t, 'KittChat')).filter(Boolean) : [];
    return {
        id,
        name: cleanText(name, 36) || 'Music Room',
        hostUserId: hostUserId || '',
        hostLock: false,
        current: first,
        playing: false,
        positionSec: 0,
        updatedAt: Date.now(),
        lastActiveAt: Date.now(),
        queue: starterQueue,
        history: [],
        messages: seed ? [{
            id: uid('msg'),
            kind: 'system',
            name: 'KittChat',
            avatar: '/avatars/cat-mint.png',
            text: 'Press play or search any song to listen together',
            ts: Date.now()
        }] : [],
        listeners: new Map() // socketId -> { userId, name, avatar }
    };
}

// Seed default lounge
rooms.set(DEFAULT_ROOM_ID, createRoomObject(DEFAULT_ROOM_ID, 'Chill Lounge', '', true));

function getEffectivePosition(room) {
    if (!room || !room.current) return 0;
    const base = Math.max(0, Number(room.positionSec) || 0);
    if (!room.playing) return base;
    const elapsed = Math.max(0, (Date.now() - room.updatedAt) / 1000);
    const pos = base + elapsed;
    if (room.current.durationSec > 0 && pos > room.current.durationSec) {
        return room.current.durationSec;
    }
    return pos;
}

function getRoomListeners(room) {
    const byUser = new Map();
    for (const info of room.listeners.values()) {
        const key = info.userId || info.name;
        if (!byUser.has(key)) byUser.set(key, { userId: info.userId, name: info.name, avatar: info.avatar });
    }
    return Array.from(byUser.values());
}

function serializeRoomState(room) {
    const listeners = getRoomListeners(room);
    return {
        roomId: room.id,
        name: room.name,
        hostUserId: room.hostUserId,
        hostLock: !!room.hostLock,
        current: room.current,
        playing: !!room.playing,
        positionSec: getEffectivePosition(room),
        serverTime: Date.now(),
        queue: room.queue,
        canPrev: room.history.length > 0,
        listeners,
        listenerCount: listeners.length,
        messages: room.messages.slice(-MAX_MESSAGES)
    };
}

function serializeRoomList() {
    return Array.from(rooms.values()).map((r) => {
        const listeners = getRoomListeners(r);
        return {
            id: r.id,
            name: r.name,
            hostLock: !!r.hostLock,
            listenerCount: listeners.length,
            current: r.current ? {
                videoId: r.current.videoId,
                title: r.current.title,
                channel: r.current.channel,
                thumbnail: r.current.thumbnail
            } : null,
            playing: !!r.playing
        };
    });
}

function broadcastRoomList(io) {
    io.emit('music:rooms', { rooms: serializeRoomList() });
}

function broadcastSync(io, room) {
    io.to(`music:${room.id}`).emit('music:sync', {
        roomId: room.id,
        playing: !!room.playing,
        positionSec: getEffectivePosition(room),
        serverTime: Date.now(),
        videoId: room.current ? room.current.videoId : null
    });
}

function broadcastState(io, room) {
    io.to(`music:${room.id}`).emit('music:state', serializeRoomState(room));
}

function canControl(room, userId) {
    if (!room.hostLock) return true;
    if (!room.hostUserId) return true;
    return room.hostUserId === userId;
}

function leaveCurrentMusicRoom(io, socket) {
    const prevId = socketRoomMap.get(socket.id);
    if (!prevId) return;
    socketRoomMap.delete(socket.id);
    socket.leave(`music:${prevId}`);
    const prev = rooms.get(prevId);
    if (prev) {
        const departing = prev.listeners.get(socket.id);
        prev.listeners.delete(socket.id);
        prev.lastActiveAt = Date.now();
        if (departing && departing.userId) {
            io.to(`music:${prev.id}`).emit('music:typing', {
                roomId: prev.id,
                userId: departing.userId,
                name: departing.name,
                isTyping: false
            });
        }
        const listeners = getRoomListeners(prev);
        io.to(`music:${prev.id}`).emit('music:listeners', {
            roomId: prev.id,
            listeners,
            listenerCount: listeners.length
        });
        broadcastRoomList(io);
    }
}

function advanceTrack(room, direction = 'next') {
    if (direction === 'prev') {
        if (room.history.length === 0) {
            room.positionSec = 0;
            room.updatedAt = Date.now();
            return;
        }
        const prevTrack = room.history.pop();
        if (room.current) room.queue.unshift(room.current);
        if (room.queue.length > MAX_QUEUE) room.queue.length = MAX_QUEUE;
        room.current = prevTrack;
        room.positionSec = 0;
        room.updatedAt = Date.now();
        room.playing = true;
        return;
    }

    if (room.queue.length > 0) {
        if (room.current) {
            room.history.push(room.current);
            if (room.history.length > MAX_HISTORY) room.history.shift();
        }
        room.current = room.queue.shift();
        room.positionSec = 0;
        room.updatedAt = Date.now();
        room.playing = true;
    } else {
        room.playing = false;
        room.positionSec = 0;
        room.updatedAt = Date.now();
    }
}

function pruneIdleRooms() {
    const now = Date.now();
    for (const [id, room] of rooms.entries()) {
        if (id === DEFAULT_ROOM_ID) continue;
        if (room.listeners.size === 0 && now - room.lastActiveAt > ROOM_IDLE_TTL_MS) {
            rooms.delete(id);
        }
    }
}

setInterval(pruneIdleRooms, 30 * 60 * 1000).unref();

function attachSocket(io, socket, helpers) {
    const {
        verifiedUserId,
        getUserData,
        normalizeName,
        isReservedBotName,
        getSafeServerAvatar,
        filterProfanity,
        checkSocketRateLimit
    } = helpers;

    function resolveSender(hint) {
        const active = typeof getUserData === 'function' ? getUserData(socket.id) : null;
        let name = active?.name || (isPlainObject(hint) ? hint.userName : '') || 'Guest';
        name = normalizeName(String(name)).slice(0, 30) || 'Guest';
        if (isReservedBotName(name)) name = 'Guest';
        const rawAvatar = active?.avatar || (isPlainObject(hint) ? hint.avatar : '');
        const avatar = getSafeServerAvatar(rawAvatar, name);
        return { userId: verifiedUserId, name, avatar };
    }

    socket.on('music:list', () => {
        if (!checkSocketRateLimit(socket.id, 12, 5000, 'music_list')) return;
        socket.emit('music:rooms', { rooms: serializeRoomList() });
    });

    socket.on('music:join', (payload) => {
        if (!checkSocketRateLimit(socket.id, 12, 5000, 'music_join')) return;
        const data = isPlainObject(payload) ? payload : {};
        const reqId = sanitizeRoomId(data.roomId) || DEFAULT_ROOM_ID;
        const target = rooms.get(reqId) || rooms.get(DEFAULT_ROOM_ID);
        if (!target) return;

        leaveCurrentMusicRoom(io, socket);
        const sender = resolveSender(data);
        socketRoomMap.set(socket.id, target.id);
        socket.join(`music:${target.id}`);
        target.listeners.set(socket.id, sender);
        target.lastActiveAt = Date.now();

        socket.emit('music:state', serializeRoomState(target));
        const listeners = getRoomListeners(target);
        io.to(`music:${target.id}`).emit('music:listeners', {
            roomId: target.id,
            listeners,
            listenerCount: listeners.length
        });
        broadcastRoomList(io);
    });

    socket.on('music:leave', () => {
        leaveCurrentMusicRoom(io, socket);
    });

    socket.on('music:create', (payload) => {
        if (!checkSocketRateLimit(socket.id, 4, 20000, 'music_create')) {
            return socket.emit('music:toast', { message: 'Slow down a moment.' });
        }
        const data = isPlainObject(payload) ? payload : {};
        const rawName = filterProfanity(cleanText(data.name, 36));
        if (!rawName || rawName.length < 2) {
            return socket.emit('music:toast', { message: 'Pick a room name (2+ letters).' });
        }
        if (rooms.size >= MAX_ROOMS) {
            return socket.emit('music:toast', { message: 'Max music rooms reached.' });
        }
        const newId = `m-${crypto.randomBytes(4).toString('hex')}`;
        const room = createRoomObject(newId, rawName, verifiedUserId, false);
        room.messages.push({
            id: uid('msg'),
            kind: 'system',
            name: 'KittChat',
            avatar: '/avatars/cat-mint.png',
            text: `${resolveSender(data).name} opened ${room.name}`,
            ts: Date.now()
        });
        rooms.set(newId, room);

        leaveCurrentMusicRoom(io, socket);
        const sender = resolveSender(data);
        socketRoomMap.set(socket.id, room.id);
        socket.join(`music:${room.id}`);
        room.listeners.set(socket.id, sender);

        socket.emit('music:state', serializeRoomState(room));
        broadcastRoomList(io);
    });

    socket.on('music:delete', (payload) => {
        if (!checkSocketRateLimit(socket.id, 4, 15000, 'music_delete')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId);
        if (!roomId || roomId === DEFAULT_ROOM_ID) return;
        const room = rooms.get(roomId);
        if (!room || room.hostUserId !== verifiedUserId) return;

        const memberSockets = Array.from(room.listeners.keys());
        rooms.delete(roomId);
        for (const sid of memberSockets) {
            const s = io.sockets.sockets.get(sid);
            if (!s) continue;
            socketRoomMap.delete(sid);
            s.leave(`music:${roomId}`);
            const fallback = rooms.get(DEFAULT_ROOM_ID);
            if (fallback) {
                s.emit('music:toast', { message: 'Room closed — moved to Chill Lounge.' });
                s.emit('music:switch_room', { roomId: DEFAULT_ROOM_ID });
            }
        }
        broadcastRoomList(io);
    });

    socket.on('music:toggle_lock', (payload) => {
        if (!checkSocketRateLimit(socket.id, 8, 5000, 'music_lock')) return;
        const data = isPlainObject(payload) ? payload : {};
        const room = rooms.get(sanitizeRoomId(data.roomId));
        if (!room || !room.hostUserId || room.hostUserId !== verifiedUserId) return;
        room.hostLock = !!data.hostLock;
        room.lastActiveAt = Date.now();
        broadcastState(io, room);
        broadcastRoomList(io);
    });

    socket.on('music:control', async (payload) => {
        if (!checkSocketRateLimit(socket.id, 20, 5000, 'music_ctrl')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !socket.rooms.has(`music:${room.id}`)) return;
        if (!canControl(room, verifiedUserId)) {
            return socket.emit('music:toast', { message: 'Host-only controls are on.' });
        }

        const sender = room.listeners.get(socket.id) || resolveSender(data);
        const action = String(data.action || '');
        room.lastActiveAt = Date.now();

        if (action === 'play') {
            if (!room.current) return;
            const requestedPos = Number(data.positionSec);
            if (Number.isFinite(requestedPos) && requestedPos >= 0) {
                room.positionSec = Math.min(86400, requestedPos);
            } else {
                room.positionSec = getEffectivePosition(room);
            }
            room.playing = true;
            room.updatedAt = Date.now();
            broadcastSync(io, room);
            broadcastRoomList(io);
        } else if (action === 'pause') {
            const requestedPos = Number(data.positionSec);
            room.positionSec = (Number.isFinite(requestedPos) && requestedPos >= 0)
                ? Math.min(86400, requestedPos)
                : getEffectivePosition(room);
            room.playing = false;
            room.updatedAt = Date.now();
            broadcastSync(io, room);
            broadcastRoomList(io);
        } else if (action === 'next') {
            advanceTrack(room, 'next');
            broadcastState(io, room);
            broadcastRoomList(io);
        } else if (action === 'prev') {
            advanceTrack(room, 'prev');
            broadcastState(io, room);
            broadcastRoomList(io);
        } else if (action === 'play_now') {
            const track = sanitizeTrack(data.track, sender.name);
            if (!track) return;
            if (room.current) {
                room.history.push(room.current);
                if (room.history.length > MAX_HISTORY) room.history.shift();
            }
            room.current = track;
            room.positionSec = 0;
            room.playing = true;
            room.updatedAt = Date.now();
            broadcastState(io, room);
            broadcastRoomList(io);
        } else if (action === 'select_queue') {
            const targetUid = String(data.uid || '');
            const idx = room.queue.findIndex((t) => t.uid === targetUid);
            if (idx === -1) return;
            const [chosen] = room.queue.splice(idx, 1);
            if (room.current) {
                room.history.push(room.current);
                if (room.history.length > MAX_HISTORY) room.history.shift();
            }
            room.current = chosen;
            room.positionSec = 0;
            room.playing = true;
            room.updatedAt = Date.now();
            broadcastState(io, room);
            broadcastRoomList(io);
        }
    });

    socket.on('music:seek', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 4000, 'music_seek')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !room.current || !socket.rooms.has(`music:${room.id}`)) return;
        if (!canControl(room, verifiedUserId)) {
            return socket.emit('music:toast', { message: 'Host-only controls are on.' });
        }
        const pos = Number(data.positionSec);
        if (!Number.isFinite(pos) || pos < 0) return;
        room.positionSec = room.current.durationSec > 0 ? Math.min(room.current.durationSec, pos) : Math.min(86400, pos);
        room.updatedAt = Date.now();
        room.lastActiveAt = Date.now();
        broadcastSync(io, room);
    });

    socket.on('music:track_ended', (payload) => {
        if (!checkSocketRateLimit(socket.id, 6, 4000, 'music_ended')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !room.current || !socket.rooms.has(`music:${room.id}`)) return;
        const endedVid = extractYoutubeId(data.videoId);
        if (!endedVid || room.current.videoId !== endedVid) return;
        // Deduplicate: ignore if this track started less than 3s ago
        if (Date.now() - room.updatedAt < 3000) return;
        advanceTrack(room, 'next');
        broadcastState(io, room);
        broadcastRoomList(io);
    });

    socket.on('music:queue_add', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 8000, 'music_qadd')) {
            return socket.emit('music:toast', { message: 'Adding too fast.' });
        }
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !socket.rooms.has(`music:${room.id}`)) return;
        if (!canControl(room, verifiedUserId)) {
            return socket.emit('music:toast', { message: 'Host-only queue is on.' });
        }
        const sender = room.listeners.get(socket.id) || resolveSender(data);
        const track = sanitizeTrack(data.track, sender.name);
        if (!track) return;
        room.lastActiveAt = Date.now();

        if (!room.current) {
            room.current = track;
            room.positionSec = 0;
            room.playing = true;
            room.updatedAt = Date.now();
            broadcastState(io, room);
            broadcastRoomList(io);
            return socket.emit('music:toast', { message: 'Now playing' });
        }

        if (room.queue.length >= MAX_QUEUE) {
            return socket.emit('music:toast', { message: 'Queue is full (50 max).' });
        }
        room.queue.push(track);
        broadcastState(io, room);
        socket.emit('music:toast', { message: 'Added to queue' });
    });

    socket.on('music:queue_remove', (payload) => {
        if (!checkSocketRateLimit(socket.id, 15, 5000, 'music_qrem')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !socket.rooms.has(`music:${room.id}`)) return;
        if (!canControl(room, verifiedUserId)) return;
        const targetUid = String(data.uid || '');
        const idx = room.queue.findIndex((t) => t.uid === targetUid);
        if (idx === -1) return;
        room.queue.splice(idx, 1);
        room.lastActiveAt = Date.now();
        broadcastState(io, room);
    });

    socket.on('music:chat', (payload) => {
        if (!checkSocketRateLimit(socket.id, 12, 5000, 'music_chat')) {
            return socket.emit('music:toast', { message: 'Slow down a moment.' });
        }
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !socket.rooms.has(`music:${room.id}`)) return;

        const sender = room.listeners.get(socket.id) || resolveSender(data);
        const sticker = typeof data.sticker === 'string' && STICKER_RE.test(data.sticker) ? data.sticker : '';
        const rawText = typeof data.text === 'string' ? filterProfanity(cleanText(data.text, 240)) : '';

        if (!sticker && !rawText) return;

        const msg = {
            id: uid('msg'),
            kind: sticker ? 'sticker' : 'text',
            userId: sender.userId,
            name: sender.name,
            avatar: sender.avatar,
            text: rawText,
            sticker,
            stickerLabel: sticker ? cleanText(data.stickerLabel || 'Cat Sticker', 32) : '',
            ts: Date.now()
        };
        room.messages.push(msg);
        if (room.messages.length > MAX_MESSAGES) room.messages.splice(0, room.messages.length - MAX_MESSAGES);
        room.lastActiveAt = Date.now();
        io.to(`music:${room.id}`).emit('music:message', { roomId: room.id, message: msg });
        socket.to(`music:${room.id}`).emit('music:typing', {
            roomId: room.id,
            userId: sender.userId,
            name: sender.name,
            isTyping: false
        });
    });

    socket.on('music:typing', (payload) => {
        if (!checkSocketRateLimit(socket.id, 24, 5000, 'music_typing')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !socket.rooms.has(`music:${room.id}`)) return;
        const sender = room.listeners.get(socket.id) || resolveSender(data);
        socket.to(`music:${room.id}`).emit('music:typing', {
            roomId: room.id,
            userId: sender.userId,
            name: sender.name,
            avatar: sender.avatar,
            isTyping: !!data.isTyping
        });
    });

    socket.on('music:reaction', (payload) => {
        if (!checkSocketRateLimit(socket.id, 24, 3000, 'music_react')) return;
        const data = isPlainObject(payload) ? payload : {};
        const roomId = sanitizeRoomId(data.roomId) || socketRoomMap.get(socket.id);
        const room = rooms.get(roomId);
        if (!room || !socket.rooms.has(`music:${room.id}`)) return;
        const kind = data.kind === 'note' ? 'note' : (data.kind === 'paw' ? 'paw' : 'heart');
        io.to(`music:${room.id}`).emit('music:reaction', { roomId: room.id, kind, id: uid('rx') });
    });
}

module.exports = {
    DEFAULT_ROOM_ID,
    STARTER_TRACKS,
    extractYoutubeId,
    searchTracks,
    resolveTrack,
    attachSocket,
    handleDisconnect: leaveCurrentMusicRoom,
    serializeRoomList
};
