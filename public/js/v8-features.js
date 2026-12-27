// ==========================================
// KittChat v8 — Modular Feature Pack
// Double-tap Heart, Copy, Safe Formatting/Spoilers, Lobby Search,
// 24h Notes, Play AI Leaderboard, Custom Accent, Bulk Delete
// ==========================================
(function initKittChatV8() {
    'use strict';

    window.__statusNotesCache = window.__statusNotesCache || {};
    window.__lobbySearchQuery = window.__lobbySearchQuery || '';
    window.__leaderboardCache = window.__leaderboardCache || { '2048': [], sim: [], snk: [], min: [], word: [], dash: [], tint: [], slide: [], flood: [], scram: [], beat: [] };

    // ---------------------------------------------------------
    // 1. Safe Rich Text Formatting (called AFTER escapeHTML!)
    //    Supports: `code`, ||spoiler||, **bold**, *italic*, ~~strike~~
    // ---------------------------------------------------------
    window.__formatRichText = function (escaped) {
        if (!escaped) return '';
        let out = String(escaped).replace(/\u0000/g, '');
        const codeTokens = [];
        // Protect inline code spans from further formatting
        out = out.replace(/`([^`\n]{1,120})`/g, (_, code) => {
            const idx = codeTokens.length;
            codeTokens.push(`<code class="msg-inline-code">${code}</code>`);
            return `\u0000CODE${idx}\u0000`;
        });
        // Spoilers: ||hidden||
        out = out.replace(/\|\|([^|\n]{1,160})\|\|/g, '<span class="msg-spoiler" role="button" tabindex="0" aria-label="Tap to reveal spoiler">$1</span>');
        // Bold: **text**
        out = out.replace(/\*\*([^\s*](?:[^*\n]{0,160}[^\s*])?)\*\*/g, '<strong>$1</strong>');
        // Strikethrough: ~~text~~
        out = out.replace(/~~([^\s~](?:[^~\n]{0,160}[^\s~])?)~~/g, '<del>$1</del>');
        // Italic: *text* (avoid matching mid-word multiplication or asterisks)
        out = out.replace(/(^|[\s(])\*([^\s*](?:[^*\n]{0,120}[^\s*])?)\*(?=[\s).,!?;:]|$)/g, '$1<em>$2</em>');
        // Restore code spans
        out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
        return out;
    };

    // Tap spoiler pill to toggle reveal
    document.addEventListener('click', (e) => {
        const sp = e.target.closest('.msg-spoiler');
        if (!sp) return;
        e.stopPropagation();
        sp.classList.toggle('revealed');
    });

    // ---------------------------------------------------------
    // 2. Double-Tap / Double-Click to Heart
    // ---------------------------------------------------------
    let lastTapAt = 0;
    let lastTapMsgId = '';
    function triggerHeartReaction(li, clientX, clientY) {
        if (!li || !socket || !li.id) return;
        if (li.querySelector('.poll-card, .xox-game-card, .chat-game-card, .view-once-card, .message-deleted')) return;
        const msgId = li.id.replace(/^msg-/, '');
        if (!msgId) return;
        socket.emit('react message', { msgId, emoji: '❤️' });
        if (typeof hapticFeedback === 'function') hapticFeedback('medium');
        const fxOn = typeof window.isReactionFxEnabled !== 'function' || window.isReactionFxEnabled();
        if (!fxOn) return;
        const bubble = li.querySelector('.msg-bubble');
        if (bubble) {
            const pop = document.createElement('span');
            pop.className = 'heart-tap-pop';
            pop.setAttribute('aria-hidden', 'true');
            pop.textContent = '❤️';
            bubble.appendChild(pop);
            setTimeout(() => pop.remove(), 650);
            if (typeof window.triggerReactionParticles === 'function') {
                const rect = bubble.getBoundingClientRect();
                window.triggerReactionParticles(clientX || (rect.left + rect.width / 2), clientY || (rect.top + rect.height / 2), '❤️');
            }
        }
    }

    const msgListEl = document.getElementById('messages');
    if (msgListEl) {
        msgListEl.addEventListener('dblclick', (e) => {
            if (e.target.closest('button, a, video, audio, .msg-spoiler, .custom-audio-player, .poll-card, .chat-game-card, .xox-game-card')) return;
            const li = e.target.closest('li.my-message, li.other-message');
            if (li) triggerHeartReaction(li, e.clientX, e.clientY);
        });
        msgListEl.addEventListener('touchend', (e) => {
            if (e.target.closest('button, a, video, audio, .msg-spoiler, .custom-audio-player, .poll-card, .chat-game-card, .xox-game-card')) return;
            const li = e.target.closest('li.my-message, li.other-message');
            if (!li || !li.id) return;
            const now = Date.now();
            if (lastTapMsgId === li.id && now - lastTapAt < 300) {
                lastTapAt = 0;
                lastTapMsgId = '';
                const touch = e.changedTouches && e.changedTouches[0];
                triggerHeartReaction(li, touch && touch.clientX, touch && touch.clientY);
            } else {
                lastTapAt = now;
                lastTapMsgId = li.id;
            }
        }, { passive: true });
    }

    // ---------------------------------------------------------
    // 3. Copy Text Option in #msg-options-modal
    // ---------------------------------------------------------
    const optCopy = document.getElementById('opt-copy');
    if (optCopy) {
        optCopy.addEventListener('click', async () => {
            const li = document.getElementById(`msg-${selectedMsgId}`);
            const textEl = li ? li.querySelector('.message-text') : null;
            if (textEl) {
                const clone = textEl.cloneNode(true);
                const tag = clone.querySelector('.edited-tag');
                if (tag) tag.remove();
                const txt = (clone.textContent || '').trim();
                if (txt) {
                    try {
                        await navigator.clipboard.writeText(txt);
                        showToast('Copied');
                    } catch (e) {
                        showToast('Copy failed', { type: 'error' });
                    }
                }
            }
            if (typeof closeModalAnimated === 'function' && msgOptionsModal) closeModalAnimated(msgOptionsModal);
        });
    }

    // ---------------------------------------------------------
    // 4. Bulk Delete / Multi-Select Own Messages
    // ---------------------------------------------------------
    let bulkMode = false;
    const bulkSelectedIds = new Set();
    const bulkBar = document.getElementById('bulk-select-bar');
    const bulkCountEl = document.getElementById('bulk-select-count');
    const bulkDeleteBtn = document.getElementById('bulk-delete-btn');
    const bulkCancelBtn = document.getElementById('bulk-cancel-btn');
    const optSelect = document.getElementById('opt-select');

    function updateBulkBar() {
        if (bulkCountEl) bulkCountEl.textContent = `${bulkSelectedIds.size} selected`;
        if (bulkDeleteBtn) bulkDeleteBtn.disabled = bulkSelectedIds.size === 0;
    }
    function exitBulkMode() {
        bulkMode = false;
        bulkSelectedIds.clear();
        if (bulkBar) bulkBar.classList.add('hidden');
        document.querySelectorAll('#messages li.bulk-selected').forEach(el => el.classList.remove('bulk-selected'));
        const cs = document.getElementById('chat-screen');
        if (cs) cs.classList.remove('bulk-select-mode');
    }
    function toggleBulkItem(li) {
        if (!li || !li.classList.contains('my-message') || !li.id) return;
        const msgId = li.id.replace(/^msg-/, '');
        if (!msgId || li.querySelector('.message-deleted')) return;
        if (bulkSelectedIds.has(msgId)) {
            bulkSelectedIds.delete(msgId);
            li.classList.remove('bulk-selected');
        } else {
            bulkSelectedIds.add(msgId);
            li.classList.add('bulk-selected');
        }
        updateBulkBar();
    }
    window.__exitBulkMode = exitBulkMode;

    if (optSelect) {
        optSelect.addEventListener('click', () => {
            const li = document.getElementById(`msg-${selectedMsgId}`);
            if (typeof closeModalAnimated === 'function' && msgOptionsModal) closeModalAnimated(msgOptionsModal);
            bulkMode = true;
            bulkSelectedIds.clear();
            if (bulkBar) bulkBar.classList.remove('hidden');
            const cs = document.getElementById('chat-screen');
            if (cs) cs.classList.add('bulk-select-mode');
            if (li) toggleBulkItem(li);
            updateBulkBar();
        });
    }
    if (msgListEl) {
        msgListEl.addEventListener('click', (e) => {
            if (!bulkMode) return;
            const li = e.target.closest('li.my-message');
            if (!li) return;
            e.preventDefault();
            e.stopPropagation();
            toggleBulkItem(li);
        }, true);
    }
    if (bulkCancelBtn) bulkCancelBtn.addEventListener('click', exitBulkMode);
    if (bulkDeleteBtn) {
        bulkDeleteBtn.addEventListener('click', () => {
            if (!socket || bulkSelectedIds.size === 0) return;
            const ids = Array.from(bulkSelectedIds);
            exitBulkMode();
            ids.forEach((id, idx) => {
                setTimeout(() => socket.emit('delete message', id), idx * 420);
            });
            showToast(`Deleting ${ids.length}`);
        });
    }

    // ---------------------------------------------------------
    // 5. Lobby Room Search
    // ---------------------------------------------------------
    const lobbySearchInput = document.getElementById('lobby-search-input');
    if (lobbySearchInput) {
        lobbySearchInput.addEventListener('input', (e) => {
            window.__lobbySearchQuery = String(e.target.value || '').trim().toLowerCase();
            if (typeof renderRoomList === 'function') renderRoomList();
        });
    }

    // ---------------------------------------------------------
    // 6. 24h Status Notes (Insta Notes style)
    // ---------------------------------------------------------
    const noteModal = document.getElementById('status-note-modal');
    const myNoteBtn = document.getElementById('dm-my-note-btn');
    const myNoteLbl = document.getElementById('dm-my-note-label');
    const closeNoteBtn = document.getElementById('close-note-modal-btn');
    const noteInput = document.getElementById('status-note-input');
    const saveNoteBtn = document.getElementById('save-status-note-btn');
    const clearNoteBtn = document.getElementById('clear-status-note-btn');

    function syncMyNoteChip() {
        const myId = (currentUser && currentUser.id) || '';
        const mine = myId && window.__statusNotesCache[myId];
        if (myNoteLbl) {
            myNoteLbl.textContent = (mine && mine.text) ? mine.text.slice(0, 14) + (mine.text.length > 14 ? '…' : '') : 'Note';
        }
        if (myNoteBtn) myNoteBtn.classList.toggle('has-note', !!(mine && mine.text));
    }
    if (myNoteBtn && noteModal) {
        myNoteBtn.addEventListener('click', () => {
            const myId = (currentUser && currentUser.id) || '';
            const mine = myId && window.__statusNotesCache[myId];
            if (noteInput) noteInput.value = (mine && mine.text) ? mine.text : '';
            openModalAnimated(noteModal);
            setTimeout(() => noteInput && noteInput.focus(), 120);
        });
    }
    if (closeNoteBtn && noteModal) closeNoteBtn.addEventListener('click', () => closeModalAnimated(noteModal));
    if (noteModal) noteModal.addEventListener('click', (e) => { if (e.target === noteModal) closeModalAnimated(noteModal); });
    if (saveNoteBtn) {
        saveNoteBtn.addEventListener('click', () => {
            if (!socket) return;
            socket.emit('set status note', { text: (noteInput ? noteInput.value : '').trim().slice(0, 40) });
            closeModalAnimated(noteModal);
            showToast('Note updated');
        });
    }
    if (clearNoteBtn) {
        clearNoteBtn.addEventListener('click', () => {
            if (!socket) return;
            socket.emit('set status note', { text: '' });
            if (noteInput) noteInput.value = '';
            closeModalAnimated(noteModal);
            showToast('Note cleared');
        });
    }
    if (socket) {
        socket.on('status notes updated', (notes) => {
            window.__statusNotesCache = (notes && typeof notes === 'object') ? notes : {};
            syncMyNoteChip();
            if (typeof renderDmInbox === 'function') renderDmInbox();
        });
    }

    // ---------------------------------------------------------
    // 7. Play AI Global Leaderboard
    // ---------------------------------------------------------
    const lbBtn = document.getElementById('play-ai-lb-btn');
    const lbModal = document.getElementById('leaderboard-modal');
    const closeLbBtn = document.getElementById('close-lb-modal-btn');
    const lbList = document.getElementById('lb-list');
    let activeLbGame = '2048';
    let activeLbScope = 'all';

    function startOfTodayMs() {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }

    function syncPlayAiPb(gameKey) {
        const chip = document.getElementById('play-ai-pb-chip');
        const g = gameKey || 'xox';
        const soloGames = ['2048', 'sim', 'snk', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'];
        if (!soloGames.includes(g)) {
            if (chip) chip.classList.add('hidden');
            return;
        }
        const myId = (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || '';
        const rows = (window.__leaderboardCache && window.__leaderboardCache[g]) || [];
        const myRow = rows.find(r => r && r.userId === myId);
        let best = myRow ? (Number(myRow.score) || 0) : 0;
        if (!best && g === 'dash') best = parseInt(localStorage.getItem('kittchat_dash_best') || '0', 10) || 0;
        if (!best && g === 'tint') best = parseInt(localStorage.getItem('kittchat_tint_best') || '0', 10) || 0;
        const bstEl = document.getElementById('pai-solo-best');
        const soloGrp = document.getElementById('pai-solo-score-group');
        if (bstEl && best > 0 && (g === 'dash' || g === 'tint' || g === 'word')) {
            bstEl.textContent = `${best}${g === 'min' ? 's' : ''}`;
        }
        // Hide redundant PB chip when unified solo scorebar is visible
        if (chip) {
            const soloVisible = soloGrp && !soloGrp.classList.contains('hidden');
            if (!soloVisible && best > 0) {
                chip.textContent = `PB ${best}${g === 'min' ? 's' : ''}`;
                chip.classList.remove('hidden');
            } else {
                chip.classList.add('hidden');
            }
        }
    }
    window.__syncPlayAiPb = syncPlayAiPb;

    function renderLeaderboard() {
        if (!lbList) return;
        let rows = (window.__leaderboardCache && window.__leaderboardCache[activeLbGame]) || [];
        if (activeLbScope === 'today') {
            const cut = startOfTodayMs();
            rows = rows.filter(r => (Number(r.ts) || 0) >= cut);
        }
        if (!rows.length) {
            lbList.innerHTML = `<div class="lb-empty">${activeLbScope === 'today' ? 'No scores today' : 'No scores yet'}</div>`;
            return;
        }
        const myId = (currentUser && currentUser.id) || '';
        const suffix = activeLbGame === 'min' ? 's' : '';
        lbList.innerHTML = rows.map((r, i) => `
            <div class="lb-row${r.userId === myId ? ' is-me' : ''}">
                <span class="lb-rank">${i + 1}</span>
                <span class="lb-name">${escapeHTML(r.name || 'Guest')}${Number(r.streak) > 1 ? `<span class="v28-streak-fire">${Number(r.streak)}d</span>` : ''}</span>
                <span class="lb-score">${Number(r.score) || 0}${suffix}</span>
            </div>
        `).join('');
    }
    window.__submitArcadeScore = function (game, score) {
        const n = Math.floor(Number(score) || 0);
        if (socket && n > 0 && ['2048', 'sim', 'snk', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'].includes(game)) {
            socket.emit('submit game score', { game, score: n });
        }
        syncPlayAiPb(game);
    };
    if (lbBtn && lbModal) {
        lbBtn.addEventListener('click', () => {
            const activePill = document.querySelector('.play-ai-game-pill.active');
            const g = activePill && activePill.dataset.game;
            let activeTabEl = null;
            if (g && ['2048', 'sim', 'snk', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'].includes(g)) {
                activeLbGame = g;
                lbModal.querySelectorAll('.lb-tab').forEach(t => {
                    const active = t.dataset.lbGame === g;
                    t.classList.toggle('active', active);
                    t.setAttribute('aria-selected', String(active));
                    if (active) activeTabEl = t;
                });
            }
            if (socket) socket.emit('get leaderboard');
            renderLeaderboard();
            openModalAnimated(lbModal);
            if (activeTabEl) requestAnimationFrame(() => activeTabEl.scrollIntoView({ block: 'nearest', inline: 'center' }));
        });
    }
    const closeLbModal = () => {
        if (lbModal) closeModalAnimated(lbModal);
        if (socket) socket.emit('leave leaderboard');
    };
    if (closeLbBtn && lbModal) closeLbBtn.addEventListener('click', closeLbModal);
    if (lbModal) {
        lbModal.addEventListener('click', (e) => { if (e.target === lbModal) closeLbModal(); });
        lbModal.querySelectorAll('.lb-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                activeLbGame = tab.dataset.lbGame || '2048';
                lbModal.querySelectorAll('.lb-tab').forEach(t => {
                    const active = t === tab;
                    t.classList.toggle('active', active);
                    t.setAttribute('aria-selected', String(active));
                });
                renderLeaderboard();
            });
        });
        lbModal.querySelectorAll('.lb-scope-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                activeLbScope = btn.dataset.lbScope || 'all';
                lbModal.querySelectorAll('.lb-scope-btn').forEach(b => b.classList.toggle('active', b === btn));
                renderLeaderboard();
            });
        });
    }
    if (socket) {
        socket.on('leaderboard data', (data) => {
            if (!data || typeof data !== 'object') return;
            window.__leaderboardCache = data;
            if (lbModal && !lbModal.classList.contains('hidden')) renderLeaderboard();
            const activeTab = document.querySelector('.play-ai-game-pill.active');
            if (activeTab) syncPlayAiPb(activeTab.dataset.game);
        });
    }

    // ---------------------------------------------------------
    // 8. Custom Accent Color Picker (validated hex)
    // ---------------------------------------------------------
    const ACCENT_KEY = 'kittchat_custom_accent';
    const accentInput = document.getElementById('custom-accent-input');
    const resetAccentBtn = document.getElementById('reset-accent-btn');
    function darkenHex(hex, amt = 26) {
        const n = parseInt(hex.slice(1), 16);
        const r = Math.max(0, (n >> 16) - amt);
        const g = Math.max(0, ((n >> 8) & 255) - amt);
        const b = Math.max(0, (n & 255) - amt);
        return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
    }
    function applyCustomAccent(hex) {
        const root = document.documentElement;
        const activeHex = (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) ? hex.toLowerCase() : '';
        if (activeHex) {
            root.style.setProperty('--accent', activeHex);
            root.style.setProperty('--accent-hover', darkenHex(activeHex, 24));
            root.style.setProperty('--tick-read', activeHex);
            if (accentInput) accentInput.value = activeHex;
        } else {
            root.style.removeProperty('--accent');
            root.style.removeProperty('--accent-hover');
            root.style.removeProperty('--tick-read');
        }
        document.querySelectorAll('.accent-swatch-btn').forEach(btn => {
            const sw = (btn.dataset.accent || '').toLowerCase();
            btn.classList.toggle('active', activeHex ? sw === activeHex : sw === '#10b981');
        });
    }
    try {
        const savedAccent = localStorage.getItem(ACCENT_KEY);
        if (savedAccent && /^#[0-9a-fA-F]{6}$/.test(savedAccent)) applyCustomAccent(savedAccent);
        else applyCustomAccent('');
    } catch (e) { }
    document.querySelectorAll('.accent-swatch-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const hex = String(btn.dataset.accent || '');
            if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
                applyCustomAccent(hex);
                try { localStorage.setItem(ACCENT_KEY, hex); } catch (err) { }
            }
        });
    });
    if (accentInput) {
        accentInput.addEventListener('input', (e) => {
            const val = String(e.target.value || '');
            if (/^#[0-9a-fA-F]{6}$/.test(val)) {
                applyCustomAccent(val);
                try { localStorage.setItem(ACCENT_KEY, val); } catch (err) { }
            }
        });
    }
    if (resetAccentBtn) {
        resetAccentBtn.addEventListener('click', () => {
            try { localStorage.removeItem(ACCENT_KEY); } catch (err) { }
            applyCustomAccent('');
            showToast('Accent reset');
        });
    }
})();

// ==========================================
// Stickers v2 — Search, Pack Tabs, Recents (24 Cat Meme Stickers)
// ==========================================
(function initStickersV2() {
    'use strict';

    const RECENT_KEY = 'kittchat_recent_stickers';
    const FAV_KEY = 'kittchat_fav_stickers';
    let activePack = 'all';
    let searchQ = '';

    const searchInput = document.getElementById('sticker-search-input');
    const emptyEl = document.getElementById('sticker-empty-state');
    const countPill = document.getElementById('sticker-count-pill');
    const grid = document.getElementById('sticker-grid');

    function readList(key) {
        try {
            const arr = JSON.parse(localStorage.getItem(key) || '[]');
            return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && /^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(x)) : [];
        } catch (e) { return []; }
    }
    function writeList(key, arr) {
        try { localStorage.setItem(key, JSON.stringify(arr.slice(0, 12))); } catch (e) { }
    }

    window.__recordRecentSticker = function (src) {
        if (!/^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(src || '')) return;
        const next = [src, ...readList(RECENT_KEY).filter(x => x !== src)].slice(0, 8);
        writeList(RECENT_KEY, next);
        if (activePack === 'recent') applyStickerFilter();
    };

    function applyStickerFilter() {
        if (!grid) return;
        const favs = readList(FAV_KEY);
        const recents = readList(RECENT_KEY);
        let visible = 0;

        grid.querySelectorAll('.sticker-item').forEach((item) => {
            const src = item.dataset.sticker || '';
            const pack = item.dataset.pack || 'moods';
            const hay = `${item.dataset.label || ''} ${item.dataset.tags || ''} ${src}`.toLowerCase();
            let matchPack = true;
            if (activePack === 'fav') matchPack = favs.includes(src);
            else if (activePack === 'recent') matchPack = recents.includes(src);
            else if (activePack !== 'all') matchPack = pack === activePack;

            const matchQ = !searchQ || hay.includes(searchQ);
            const show = matchPack && matchQ;
            item.classList.toggle('hidden', !show);
            if (show) visible++;
        });

        if (countPill) countPill.textContent = String(visible);
        if (emptyEl) {
            emptyEl.classList.toggle('hidden', visible > 0);
            const label = activePack === 'fav' && !searchQ
                ? 'Hold a sticker to pin'
                : (activePack === 'recent' && !searchQ ? 'No recent stickers' : 'No matching stickers');
            if (visible === 0) {
                emptyEl.innerHTML = `<svg class="em-art" viewBox="0 0 180 150" width="84" height="70" aria-hidden="true"><circle cx="90" cy="70" r="48" fill="#fef3c7"/><path d="M52 110 C52 78, 58 60, 62 34 L82 54 C90 52, 98 52, 106 54 L126 34 C130 60, 136 78, 136 110 Z" fill="#fff"/><path d="M52 110 C52 78, 58 60, 62 34 L82 54 C90 52, 98 52, 106 54 L126 34 C130 60, 136 78, 136 110" fill="none" stroke="#064e3b" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="78" cy="78" r="4" fill="#064e3b"/><circle cx="108" cy="78" r="6" fill="none" stroke="#064e3b" stroke-width="3.6"/><line x1="86" y1="96" x2="100" y2="96" stroke="#064e3b" stroke-width="3.6" stroke-linecap="round"/><circle cx="128" cy="88" r="16" fill="#e0f2fe" fill-opacity="0.72" stroke="#064e3b" stroke-width="4"/><line x1="139" y1="100" x2="152" y2="114" stroke="#f59e0b" stroke-width="6.5" stroke-linecap="round"/><line x1="139" y1="100" x2="152" y2="114" stroke="#064e3b" stroke-width="2.5" stroke-linecap="round"/></svg><span></span>`;
                const span = emptyEl.querySelector('span');
                if (span) span.textContent = label;
            }
        }
    }

    document.querySelectorAll('.sticker-pack-tab').forEach((tab) => {
        tab.addEventListener('click', () => {
            activePack = tab.dataset.packFilter || 'all';
            document.querySelectorAll('.sticker-pack-tab').forEach((t) => {
                const on = t === tab;
                t.classList.toggle('active', on);
                t.setAttribute('aria-selected', String(on));
            });
            applyStickerFilter();
        });
    });

    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            searchQ = String(e.target.value || '').trim().toLowerCase();
            applyStickerFilter();
        });
    }

    // Re-filter when favorites change (contextmenu or long-press)
    if (grid) {
        grid.addEventListener('contextmenu', () => setTimeout(applyStickerFilter, 60));
        grid.addEventListener('touchend', () => setTimeout(applyStickerFilter, 80), { passive: true });
    }

    // Tap an in-chat sticker to quick-favorite it
    document.addEventListener('click', (e) => {
        const st = e.target.closest('.chat-sticker');
        if (!st) return;
        const src = st.getAttribute('src') || '';
        if (!/^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(src)) return;
        st.classList.remove('sticker-pop');
        void st.offsetWidth;
        st.classList.add('sticker-pop');
    });

    applyStickerFilter();
})();

// ==========================================
// 11. Editorial Empty Chat & Offline Banner
// ==========================================
(() => {
    const messagesEl = document.getElementById('messages');
    const emptyChatEl = document.getElementById('chat-empty-state');
    const syncEmptyChat = () => {
        if (!messagesEl || !emptyChatEl) return;
        const legacy = messagesEl.querySelector('.empty-chat-state');
        if (legacy) legacy.remove();
        const hasMsg = messagesEl.querySelectorAll('li:not(.system-message)').length > 0;
        emptyChatEl.classList.toggle('hidden', hasMsg);
    };
    if (messagesEl && emptyChatEl && typeof MutationObserver !== 'undefined') {
        const obs = new MutationObserver(syncEmptyChat);
        obs.observe(messagesEl, { childList: true });
        syncEmptyChat();
    }

    const offlineEl = document.getElementById('offline-banner');
    const syncOffline = () => {
        if (!offlineEl) return;
        offlineEl.classList.toggle('hidden', navigator.onLine !== false);
    };
    window.addEventListener('online', syncOffline);
    window.addEventListener('offline', syncOffline);
    syncOffline();
})();
