'use strict';

const crypto = require('crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const SUPABASE_BUCKET = (process.env.SUPABASE_BUCKET || 'kittchat-media').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'kittchat-media';

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB safe cap on free tiers

const MIME_TO_EXT = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'video/webm': 'webm',
    'video/mp4': 'mp4'
};

function isConfigured() {
    return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && /^https:\/\//i.test(SUPABASE_URL));
}

function getStatus() {
    return isConfigured() ? 'supabase' : 'inline';
}

function parseDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string') return null;
    const match = /^data:([a-z0-9/+.-]+)(?:;[a-z0-9.=_-]+)*;base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
    if (!match) return null;
    const mime = match[1].toLowerCase().split(';')[0].trim();
    if (!Object.prototype.hasOwnProperty.call(MIME_TO_EXT, mime)) return null;
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) return null;
    return { mime, ext: MIME_TO_EXT[mime], buffer };
}

async function uploadDataUrl(dataUrl, folder = 'chat') {
    if (!isConfigured()) {
        return { configured: false, storage: 'inline' };
    }
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) {
        return { ok: false, error: 'Unsupported media type or file exceeds 8 MB limit.' };
    }
    const safeFolder = String(folder || 'chat').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'chat';
    const objectKey = `${safeFolder}/${Date.now()}_${crypto.randomUUID()}.${parsed.ext}`;
    const uploadEndpoint = `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}/${objectKey}`;

    const headers = {
        'apikey': SUPABASE_SERVICE_ROLE_KEY,
        'Content-Type': parsed.mime,
        'x-upsert': 'false'
    };
    // Modern sb_secret_ keys are not JWTs; only pass Authorization Bearer for legacy JWT service_role keys
    if (!SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_secret_')) {
        headers['Authorization'] = `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`;
    }

    const res = await fetch(uploadEndpoint, {
        method: 'POST',
        headers,
        body: parsed.buffer
    });

    if (!res.ok) {
        const text = await res.text().catch(() => '');
        console.warn(`[media] Supabase upload failed: HTTP ${res.status}`);
        return { ok: false, error: `Storage upload failed (${res.status}).`, detail: text.slice(0, 120) };
    }

    const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(SUPABASE_BUCKET)}/${objectKey}`;
    return { ok: true, configured: true, storage: 'supabase', url: publicUrl, mime: parsed.mime, size: parsed.buffer.length };
}

function extractObjectKey(publicUrl) {
    if (!isConfigured() || typeof publicUrl !== 'string') return '';
    const trimmed = publicUrl.trim();
    const prefix = `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(SUPABASE_BUCKET)}/`;
    if (!trimmed.startsWith(prefix)) return '';
    const key = trimmed.slice(prefix.length);
    if (!key || key.includes('..') || !/^(image|audio|video|chat)\/[a-zA-Z0-9._-]{1,120}$/.test(key)) {
        return '';
    }
    return key;
}

async function deleteObjectByUrl(publicUrl) {
    if (!isConfigured()) return { ok: false, deleted: false, reason: 'not_configured' };
    const objectKey = extractObjectKey(publicUrl);
    if (!objectKey) return { ok: false, deleted: false, reason: 'not_owned' };
    const deleteEndpoint = `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}/${objectKey}`;
    const headers = { 'apikey': SUPABASE_SERVICE_ROLE_KEY };
    if (!SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_secret_')) {
        headers['Authorization'] = `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`;
    }
    try {
        const res = await fetch(deleteEndpoint, { method: 'DELETE', headers });
        if (!res.ok && res.status !== 404) {
            console.warn(`[media] Supabase delete failed: HTTP ${res.status}`);
            return { ok: false, deleted: false, status: res.status };
        }
        return { ok: true, deleted: true, status: res.status };
    } catch (e) {
        console.warn('[media] Supabase delete error:', e.message);
        return { ok: false, deleted: false, reason: 'network_error' };
    }
}

async function listFolder(folder = 'image', limit = 100) {
    if (!isConfigured()) return [];
    const safeFolder = String(folder || 'image').replace(/[^a-zA-Z0-9_-]/g, '');
    const endpoint = `${SUPABASE_URL}/storage/v1/object/list/${encodeURIComponent(SUPABASE_BUCKET)}`;
    const headers = { 'apikey': SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' };
    if (!SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_secret_')) headers['Authorization'] = `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`;
    try {
        const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ prefix: safeFolder, limit: Math.min(200, limit) }) });
        if (!res.ok) return [];
        const rows = await res.json();
        return Array.isArray(rows) ? rows.filter(r => r && r.name && !r.name.endsWith('/')).map(r => ({
            key: `${safeFolder}/${r.name}`,
            createdAt: r.created_at ? new Date(r.created_at).getTime() : 0
        })) : [];
    } catch (e) {
        return [];
    }
}

async function pruneOrphans(liveUrlsSet, graceMs = 24 * 60 * 60 * 1000) {
    if (!isConfigured()) return { ok: false, pruned: 0 };
    const now = Date.now();
    const liveKeys = new Set();
    for (const u of liveUrlsSet) {
        const k = extractObjectKey(u);
        if (k) liveKeys.add(k);
    }
    let pruned = 0;
    for (const folder of ['image', 'audio', 'video']) {
        const items = await listFolder(folder, 150);
        for (const it of items) {
            if (!liveKeys.has(it.key) && it.createdAt > 0 && (now - it.createdAt) > graceMs) {
                const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(SUPABASE_BUCKET)}/${it.key}`;
                const d = await deleteObjectByUrl(publicUrl);
                if (d.ok) pruned++;
            }
        }
    }
    return { ok: true, pruned };
}

module.exports = {
    isConfigured,
    getStatus,
    parseDataUrl,
    extractObjectKey,
    uploadDataUrl,
    deleteObjectByUrl,
    listFolder,
    pruneOrphans,
    MAX_UPLOAD_BYTES
};
