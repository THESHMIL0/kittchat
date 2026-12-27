'use strict';

const fs = require('fs');
const path = require('path');

let Pool = null;
try {
    ({ Pool } = require('pg'));
} catch (e) {
    Pool = null;
}

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
let pool = null;
let ready = false;

function isConfigured() {
    return Boolean(DATABASE_URL && Pool);
}

function isEnabled() {
    return Boolean(pool && ready);
}

async function init() {
    if (!DATABASE_URL) {
        return { ok: false, mode: 'json', reason: 'DATABASE_URL not set' };
    }
    if (!Pool) {
        console.warn('DATABASE_URL is set, but package "pg" is not installed. Falling back to JSON storage.');
        return { ok: false, mode: 'json', reason: 'pg not installed' };
    }
    try {
        const useSsl = !/localhost|127\.0\.0\.1/i.test(DATABASE_URL);
        pool = new Pool({
            connectionString: DATABASE_URL,
            max: 10,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 8000,
            ssl: useSsl ? { rejectUnauthorized: true } : false
        });
        const schemaPath = path.join(__dirname, '..', 'db', 'schema.sql');
        if (fs.existsSync(schemaPath)) {
            const schemaSql = fs.readFileSync(schemaPath, 'utf8');
            await pool.query(schemaSql);
        }
        await pool.query('SELECT 1');
        ready = true;
        return { ok: true, mode: 'postgres' };
    } catch (err) {
        console.error('Postgres init failed, falling back to JSON storage:', err.message);
        try { if (pool) await pool.end(); } catch (e) { }
        pool = null;
        ready = false;
        return { ok: false, mode: 'json', reason: err.message };
    }
}

async function loadSnapshot() {
    if (!isEnabled()) return null;
    const { rows } = await pool.query('SELECT value FROM app_state WHERE key = $1', ['kittchat_state_v1']);
    return rows && rows[0] ? rows[0].value : null;
}

async function saveSnapshot(payload) {
    if (!isEnabled()) return false;
    await pool.query(
        `INSERT INTO app_state (key, value, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        ['kittchat_state_v1', JSON.stringify(payload)]
    );
    return true;
}

async function appendMessage(item) {
    if (!isEnabled() || !item || !item.id || !item.roomId) return false;
    let parsed = {};
    try { parsed = typeof item.data === 'string' ? JSON.parse(item.data) : (item.data || {}); } catch (e) { }
    const ts = Number(item.timestamp || parsed.timestamp || Date.now());
    const expiresAt = parsed.expiresAt ? Number(parsed.expiresAt) : null;
    await pool.query(
        `INSERT INTO messages (id, room_id, sender_id, ts, expires_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (id) DO UPDATE SET ts = EXCLUDED.ts, payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`,
        [String(item.id), String(item.roomId), String(parsed.userId || ''), ts, expiresAt, JSON.stringify(parsed)]
    );
    return true;
}

async function deleteMessage(msgId) {
    if (!isEnabled() || !msgId) return false;
    await pool.query('DELETE FROM messages WHERE id = $1', [String(msgId)]);
    return true;
}

async function getRoomMessages(roomId, beforeTs = 0, limit = 50) {
    if (!isEnabled() || !roomId) return [];
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const params = [String(roomId), Date.now()];
    let where = 'room_id = $1 AND (expires_at IS NULL OR expires_at > $2)';
    if (Number(beforeTs) > 0) {
        params.push(Number(beforeTs));
        where += ` AND ts < $${params.length}`;
    }
    params.push(safeLimit);
    const { rows } = await pool.query(
        `SELECT payload FROM messages WHERE ${where} ORDER BY ts DESC LIMIT $${params.length}`,
        params
    );
    return rows.reverse().map(r => r.payload);
}

async function close() {
    if (pool) {
        try { await pool.end(); } catch (e) { }
        pool = null;
        ready = false;
    }
}

module.exports = {
    isConfigured,
    isEnabled,
    init,
    loadSnapshot,
    saveSnapshot,
    appendMessage,
    deleteMessage,
    getRoomMessages,
    close
};
