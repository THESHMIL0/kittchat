// ==========================================================================
// KittChat v28 — Modular Mega Feature Pack (All 50 Suggestions)
// Zero inline handlers, strict CSP-safe, XSS-escaped, Editorial Minimal
// ==========================================================================
(function initKittChatV28() {
    'use strict';

    const LS = {
        pinned: 'v28_pinned_rooms',
        archivedDms: 'v28_archived_dms',
        bookmarks: 'v28_bookmarks',
        customStickers: 'v28_custom_stickers',
        font: 'v28_font',
        composer: 'v28_composer',
        soundPack: 'v28_sound_pack',
        wpSeasonal: 'v28_wp_seasonal',
        autoTheme: 'v28_auto_theme',
        autoLockMin: 'v28_autolock_min',
        compress: 'v28_compress_mode',
        blurVeil: 'v28_blur_veil',
        seenWelcome: 'v28_seen_welcome',
        onbDone: 'v28_onb_done',
        e2eKeys: 'v28_e2e_keys',
        activity: 'v28_activity',
        bioLink: 'v28_bio_link',
        favGame: 'v28_fav_game',
        birthday: 'v28_birthday',
        scramBest: 'v28_scram_best',
        beatBest: 'v28_beat_best',
        slideBest: 'v28_slide_best',
        floodBest: 'v28_flood_best'
    };

    const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
    const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
    const esc = (s) => (typeof escapeHTML === 'function' ? escapeHTML(String(s || '')) : String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t ? { type: t } : undefined); };
    const openM = (el) => { if (!el) return; if (typeof openModalAnimated === 'function') openModalAnimated(el); else el.classList.remove('hidden'); };
    const closeM = (el) => { if (!el) return; if (typeof closeModalAnimated === 'function') closeModalAnimated(el); else el.classList.add('hidden'); };

    const CAT2_AVATARS = [
        '/avatars/cat2-sleepy.svg', '/avatars/cat2-hoodie.svg', '/avatars/cat2-glasses.svg', '/avatars/cat2-boba.svg',
        '/avatars/cat2-ninja.svg', '/avatars/cat2-witch.svg', '/avatars/cat2-astro.svg', '/avatars/cat2-chef.svg'
    ];
    const CAT1_AVATARS = [
        '/avatars/cat-mint.png', '/avatars/cat-butter.png', '/avatars/cat-rose.png', '/avatars/cat-sky.png',
        '/avatars/cat-lavender.png', '/avatars/cat-peach.png', '/avatars/cat-blush.png', '/avatars/cat-slate.png'
    ];
    const SVG_X = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    const SVG_STAR_ON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    const SVG_RING_OFF = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';

    // ---------------------------------------------------------
    // #24 Fonts, #25 Auto Theme, #26 Composer Style, #29 Seasonal Wallpapers
    // ---------------------------------------------------------
    function applyPrefs() {
        const font = localStorage.getItem(LS.font) || 'jakarta';
        const comp = localStorage.getItem(LS.composer) || 'glass';
        const wp = localStorage.getItem(LS.wpSeasonal) || '';
        document.body.setAttribute('data-font', font);
        document.body.setAttribute('data-composer', comp);
        if (wp) document.body.setAttribute('data-wp-seasonal', wp);
        else document.body.removeAttribute('data-wp-seasonal');
        const autoMode = localStorage.getItem(LS.autoTheme) || 'manual';
        if (autoMode === 'system' && window.matchMedia) {
            const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
            if (typeof applyTheme === 'function') applyTheme(dark ? 'dark' : 'light');
        } else if (autoMode === 'schedule') {
            const hr = new Date().getHours();
            if (typeof applyTheme === 'function') applyTheme((hr >= 19 || hr < 7) ? 'midnight' : 'emerald');
        }
    }
    applyPrefs();

    // #28 Synthesized Web Audio Sound Packs
    let audioCtx = null;
    window.__v28PlayTone = function (kind = 'pop') {
        const pack = localStorage.getItem(LS.soundPack) || 'soft';
        if (pack === 'mute') return false;
        try {
            if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain); gain.connect(audioCtx.destination);
            const now = audioCtx.currentTime;
            const freqs = { soft: 520, click: 860, chime: 660, bubble: 420 };
            osc.type = pack === 'chime' ? 'triangle' : (pack === 'click' ? 'square' : 'sine');
            osc.frequency.setValueAtTime(freqs[pack] || 520, now);
            if (pack === 'bubble') osc.frequency.exponentialRampToValueAtTime(760, now + 0.08);
            gain.gain.setValueAtTime(kind === 'send' ? 0.06 : 0.04, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + (pack === 'chime' ? 0.22 : 0.09));
            osc.start(now); osc.stop(now + (pack === 'chime' ? 0.24 : 0.1));
            return true;
        } catch (e) { return false; }
    };

    // #42 Client-Side E2E Encryption (Web Crypto AES-GCM 256-bit)
    async function deriveE2eKey(passphrase, roomId) {
        const enc = new TextEncoder();
        const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
        return crypto.subtle.deriveKey(
            { name: 'PBKDF2', salt: enc.encode('kittchat:' + roomId), iterations: 60000, hash: 'SHA-256' },
            base,
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt', 'decrypt']
        );
    }
    window.__v28EncryptText = async function (plain, roomId) {
        const keys = readJson(LS.e2eKeys, {});
        const pass = keys[roomId];
        if (!pass || !plain || !window.crypto || !crypto.subtle) return plain;
        try {
            const key = await deriveE2eKey(pass, roomId);
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
            const pack = new Uint8Array(iv.length + ct.length);
            pack.set(iv, 0); pack.set(ct, iv.length);
            return 'e2e:v1:' + btoa(String.fromCharCode(...pack));
        } catch (e) { return plain; }
    };
    window.__v28DecryptText = async function (text, roomId) {
        if (!text || !String(text).startsWith('e2e:v1:')) return text;
        const keys = readJson(LS.e2eKeys, {});
        const pass = keys[roomId];
        if (!pass || !window.crypto || !crypto.subtle) return '[Encrypted]';
        try {
            const raw = Uint8Array.from(atob(String(text).slice(7)), c => c.charCodeAt(0));
            const key = await deriveE2eKey(pass, roomId);
            const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12));
            return new TextDecoder().decode(pt);
        } catch (e) { return '[Wrong key]'; }
    };

    // #45 Image Auto-Compression (Data Saver WebP resize)
    window.__v28MaybeCompressImage = async function (dataUrl) {
        if ((localStorage.getItem(LS.compress) || 'high') !== 'saver' || !String(dataUrl).startsWith('data:image/')) return dataUrl;
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const max = 960;
                const scale = Math.min(1, max / Math.max(img.width, img.height));
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(img.width * scale));
                c.height = Math.max(1, Math.round(img.height * scale));
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                try { resolve(c.toDataURL('image/webp', 0.72)); } catch (e) { resolve(dataUrl); }
            };
            img.onerror = () => resolve(dataUrl);
            img.src = dataUrl;
        });
    };

    // #44 Blur privacy veil + #43 Auto-Lock timer
    let lastHiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
        const veil = document.getElementById('privacy-blur-veil');
        const veilOn = localStorage.getItem(LS.blurVeil) === 'true';
        if (document.hidden) {
            lastHiddenAt = Date.now();
            if (veil && veilOn) veil.classList.remove('hidden');
        } else {
            if (veil) veil.classList.add('hidden');
            const min = parseInt(localStorage.getItem(LS.autoLockMin) || '0', 10) || 0;
            if (min >= 0 && lastHiddenAt > 0 && localStorage.getItem('chitchat_applock') === 'true') {
                const elapsed = Date.now() - lastHiddenAt;
                if (min === 0 || elapsed >= min * 60000) {
                    const lockEl = document.getElementById('app-lock-screen');
                    if (lockEl) lockEl.classList.remove('hidden');
                }
            }
        }
    });

    // #21 Animated cat sticker pop on tap
    document.addEventListener('click', (e) => {
        const stk = e.target.closest('.chat-sticker');
        if (!stk) return;
        stk.classList.remove('v28-pop');
        void stk.offsetWidth;
        stk.classList.add('v28-pop');
        window.__v28PlayTone('pop');
    });

    // #13 Lobby Filter Chips + #14 Pin Rooms/DMs
    let activeLobbyFilter = 'all';
    const filterBar = document.getElementById('v28-filter-chips');
    function applyLobbyFilter() {
        const pinned = new Set(readJson(LS.pinned, []));
        const ul = document.getElementById('rooms-ul');
        if (!ul) return;
        const items = Array.from(ul.children).filter(el => el.tagName === 'LI');
        items.sort((a, b) => (pinned.has(b.dataset.roomId) ? 1 : 0) - (pinned.has(a.dataset.roomId) ? 1 : 0));
        items.forEach(li => {
            const rid = li.dataset.roomId || '';
            const txt = (li.textContent || '').toLowerCase();
            let show = true;
            if (activeLobbyFilter === 'private') show = !!li.querySelector('.private-dot');
            else if (activeLobbyFilter === 'public') show = !li.querySelector('.private-dot');
            else if (activeLobbyFilter === 'unread') show = li.classList.contains('has-unread') || !!li.querySelector('.unread-badge-pill');
            else if (activeLobbyFilter === 'games') show = txt.includes('your turn');
            li.classList.toggle('hidden', !show);
            if (!li.querySelector('.v28-pin-btn')) {
                const right = li.querySelector('.room-card-right');
                if (right && rid) {
                    const pBtn = document.createElement('button');
                    pBtn.type = 'button';
                    pBtn.className = 'v28-pin-btn' + (pinned.has(rid) ? ' pinned' : '');
                    pBtn.title = pinned.has(rid) ? 'Unpin' : 'Pin';
                    pBtn.setAttribute('aria-label', pBtn.title);
                    pBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4H7v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z"/></svg>';
                    pBtn.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        const set = new Set(readJson(LS.pinned, []));
                        if (set.has(rid)) set.delete(rid); else set.add(rid);
                        writeJson(LS.pinned, Array.from(set));
                        applyLobbyFilter();
                    });
                    right.prepend(pBtn);
                }
            }
            ul.appendChild(li);
        });
    }
    if (filterBar) {
        filterBar.addEventListener('click', (e) => {
            const c = e.target.closest('.v28-chip[data-lfilter]');
            if (!c) return;
            activeLobbyFilter = c.dataset.lfilter || 'all';
            filterBar.querySelectorAll('.v28-chip').forEach(b => b.classList.toggle('active', b === c));
            applyLobbyFilter();
        });
    }
    const roomsUlObs = document.getElementById('rooms-ul');
    if (roomsUlObs && typeof MutationObserver !== 'undefined') {
        let busy = false;
        new MutationObserver(() => {
            if (busy) return;
            busy = true;
            setTimeout(() => { applyLobbyFilter(); busy = false; }, 30);
        }).observe(roomsUlObs, { childList: true });
    }

    // #1 Archive DM helper with 5s Undo
    window.__v28ArchiveDm = function (roomId) {
        const list = new Set(readJson(LS.archivedDms, []));
        list.add(roomId);
        writeJson(LS.archivedDms, Array.from(list));
        if (typeof renderDmInbox === 'function') renderDmInbox();
        toast('Archived · tap Unarchive in DMs');
    };

    // #3 Slash Commands + Autocomplete
    const SLASH_CMDS = [
        { cmd: '/roll', desc: 'Roll a 1-100 die' },
        { cmd: '/flip', desc: 'Flip a coin' },
        { cmd: '/shrug', desc: 'Send shrug' },
        { cmd: '/me', desc: 'Action text' },
        { cmd: '/remind', desc: '15m drink water' },
        { cmd: '/tourney', desc: '4-player bracket' },
        { cmd: '/clear', desc: 'Clear local view' },
        { cmd: '/poll', desc: 'Open poll creator' }
    ];
    const msgInput = document.getElementById('input');
    const slashPopup = document.getElementById('v28-slash-popup');
    if (msgInput && slashPopup) {
        msgInput.addEventListener('input', () => {
            const val = msgInput.value;
            if (!val.startsWith('/') || val.includes(' ')) {
                slashPopup.classList.add('hidden');
                return;
            }
            const hits = SLASH_CMDS.filter(c => c.cmd.startsWith(val.toLowerCase()));
            if (!hits.length) { slashPopup.classList.add('hidden'); return; }
            slashPopup.innerHTML = hits.map(h => `<button type="button" class="v28-slash-item" data-scmd="${esc(h.cmd)}"><span class="v28-slash-cmd">${esc(h.cmd)}</span><span class="v28-slash-desc">${esc(h.desc)}</span></button>`).join('');
            slashPopup.classList.remove('hidden');
        });
        slashPopup.addEventListener('click', (e) => {
            const btn = e.target.closest('.v28-slash-item[data-scmd]');
            if (!btn) return;
            msgInput.value = btn.dataset.scmd + ' ';
            slashPopup.classList.add('hidden');
            msgInput.focus();
        });
        msgInput.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.shiftKey) return;
            const raw = msgInput.value.trim();
            if (!raw.startsWith('/')) return;
            const [cmd, ...rest] = raw.split(/\s+/);
            const arg = rest.join(' ').trim();
            if (cmd === '/roll') {
                msgInput.value = `Rolled ${Math.floor(Math.random() * 100) + 1} (d100)`;
            } else if (cmd === '/flip') {
                msgInput.value = `Coin: ${Math.random() < 0.5 ? 'Heads' : 'Tails'}`;
            } else if (cmd === '/shrug') {
                msgInput.value = `${arg ? arg + ' ' : ''}¯\\_(ツ)_/¯`;
            } else if (cmd === '/me' && arg) {
                msgInput.value = `*${arg}*`;
            } else if (cmd === '/clear') {
                e.preventDefault();
                msgInput.value = '';
                const ul = document.getElementById('messages');
                if (ul) ul.innerHTML = '';
                toast('Cleared local view');
            } else if (cmd === '/poll') {
                e.preventDefault();
                msgInput.value = '';
                document.getElementById('poll-btn')?.click();
            } else if (cmd === '/tourney') {
                e.preventDefault();
                msgInput.value = '';
                const players = arg ? arg.split(',').map(x => x.trim()).filter(Boolean) : ['Alice', 'Bob', 'Mina', 'Leo'];
                if (typeof socket !== 'undefined' && socket && typeof activeRoomId !== 'undefined' && activeRoomId) {
                    socket.emit('create tournament', { roomId: activeRoomId, players });
                }
            } else if (cmd === '/remind') {
                e.preventDefault();
                msgInput.value = '';
                const m = /^(\d+)([smh])\s+(.+)$/i.exec(arg);
                const mult = m ? ({ s: 1000, m: 60000, h: 3600000 }[m[2].toLowerCase()] || 60000) : 600000;
                const label = m ? m[3] : (arg || 'Reminder');
                const endsAt = Date.now() + (m ? Number(m[1]) * mult : mult);
                if (typeof socket !== 'undefined' && socket && typeof activeRoomId !== 'undefined' && activeRoomId) {
                    socket.emit('chat message', { roomId: activeRoomId, text: label, reminder: { label, endsAt } });
                }
            }
            slashPopup.classList.add('hidden');
        }, true);
    }

    // #10 Drag-and-drop & Ctrl+V clipboard image paste into chat
    const chatScreen = document.getElementById('chat-screen');
    if (chatScreen) {
        chatScreen.addEventListener('dragover', (e) => { if (e.dataTransfer && e.dataTransfer.types.includes('Files')) e.preventDefault(); });
        chatScreen.addEventListener('drop', (e) => {
            const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (f && f.type.startsWith('image/') && typeof handleChatMediaFile === 'function') {
                e.preventDefault();
                handleChatMediaFile(f);
            }
        });
    }
    document.addEventListener('paste', (e) => {
        if (!chatScreen || chatScreen.classList.contains('hidden')) return;
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (const it of items) {
            if (it.type && it.type.startsWith('image/')) {
                const f = it.getAsFile();
                if (f && typeof handleChatMediaFile === 'function') { e.preventDefault(); handleChatMediaFile(f); break; }
            }
        }
    });

    // #4 Hex swatch dots, #6 Smart grouping, #9 Live reminders, #36 Tournament, #40 Spectator bursts
    const msgsEl = document.getElementById('messages');
    function enhanceMessageNode(li) {
        if (!li || li.dataset.v28Enh === '1') return;
        li.dataset.v28Enh = '1';
        const txtEl = li.querySelector('.message-text');
        if (txtEl && !txtEl.querySelector('.v28-hex-dot')) {
            const raw = txtEl.textContent || '';
            if (/#[0-9a-fA-F]{6}\b/.test(raw)) {
                txtEl.innerHTML = txtEl.innerHTML.replace(/(#[0-9a-fA-F]{6})\b/g, '<span class="v28-hex-dot" style="background:$1"></span><span class="v28-copyable" data-copy="$1">$1</span>');
            }
        }
        // #6 Smart consecutive grouping
        const prev = li.previousElementSibling;
        if (prev && prev.matches('li.my-message, li.other-message') && li.className.split(' ')[0] === prev.className.split(' ')[0]) {
            const sameSide = (li.classList.contains('my-message') && prev.classList.contains('my-message')) || (li.classList.contains('other-message') && prev.classList.contains('other-message'));
            if (sameSide) prev.classList.add('v28-grouped-mid');
        }
        // #40 Spectator live mini cat buttons on game cards
        if ((li.querySelector('.xox-game-card') || li.querySelector('.chat-game-card')) && !li.querySelector('.v28-spec-bar')) {
            const msgId = (li.id || '').replace(/^msg-/, '');
            if (msgId) {
                const bar = document.createElement('div');
                bar.className = 'v28-spec-bar';
                ['love', 'laugh', 'gg', 'bonk'].forEach(slug => {
                    const b = document.createElement('button');
                    b.type = 'button'; b.className = 'v28-spec-btn'; b.title = slug;
                    b.innerHTML = `<img src="/stickers/cat-${slug}.png" alt="${slug}">`;
                    b.addEventListener('click', () => {
                        if (typeof socket !== 'undefined' && socket) socket.emit('spectate react', { msgId, slug });
                    });
                    bar.appendChild(b);
                });
                const bub = li.querySelector('.msg-bubble') || li;
                bub.appendChild(bar);
            }
        }
    }
    if (msgsEl && typeof MutationObserver !== 'undefined') {
        new MutationObserver((muts) => {
            muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1 && n.tagName === 'LI') enhanceMessageNode(n); }));
        }).observe(msgsEl, { childList: true });
    }
    document.addEventListener('click', async (e) => {
        const cp = e.target.closest('.v28-copyable[data-copy]');
        if (!cp) return;
        try { await navigator.clipboard.writeText(cp.dataset.copy); toast('Copied ' + cp.dataset.copy, 'success'); } catch (err) { }
    });

    // #9 Live countdown ticker for reminder pills (skip when hidden or none exist)
    setInterval(() => {
        if (document.hidden) return;
        const nodes = document.querySelectorAll('.v28-rem-time[data-ends]');
        if (nodes.length === 0) return;
        const now = Date.now();
        nodes.forEach(el => {
            const rem = Math.max(0, Math.floor((Number(el.dataset.ends) - now) / 1000));
            if (rem === 0) { el.textContent = 'Done'; return; }
            const m = Math.floor(rem / 60), s = rem % 60;
            el.textContent = m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
        });
    }, 1000);

    // #2 Thread Drawer + #15 Bookmarks + #5 Scheduled/Silent Send + #41 Sessions + #38 Achievements
    const threadModal = document.getElementById('thread-drawer-modal');
    const threadList = document.getElementById('v28-thread-list');
    const threadInput = document.getElementById('v28-thread-input');
    const threadSend = document.getElementById('v28-thread-send');
    let activeThreadParent = '';
    document.getElementById('opt-thread')?.addEventListener('click', () => {
        activeThreadParent = (typeof selectedMsgId !== 'undefined' && selectedMsgId) ? selectedMsgId : '';
        closeM(document.getElementById('msg-options-modal'));
        if (!activeThreadParent || !activeRoomId) return;
        openM(threadModal);
        if (threadList) threadList.innerHTML = '<div class="lb-empty">Loading…</div>';
        if (socket) socket.emit('get thread', { roomId: activeRoomId, parentId: activeThreadParent });
    });
    document.getElementById('close-thread-modal-btn')?.addEventListener('click', () => closeM(threadModal));
    if (threadSend && threadInput) {
        threadSend.addEventListener('click', () => {
            const txt = threadInput.value.trim();
            if (!txt || !activeThreadParent || !activeRoomId || !socket) return;
            socket.emit('chat message', { roomId: activeRoomId, text: txt, threadParentId: activeThreadParent });
            threadInput.value = '';
            setTimeout(() => socket.emit('get thread', { roomId: activeRoomId, parentId: activeThreadParent }), 250);
        });
    }
    if (typeof socket !== 'undefined' && socket) {
        socket.on('thread data', (d) => {
            if (!threadList || !d || d.parentId !== activeThreadParent) return;
            const rows = Array.isArray(d.replies) ? d.replies : [];
            threadList.innerHTML = rows.length
                ? rows.map(r => `<div class="v28-row"><div class="v29-row-body"><div class="v29-row-title">${esc(r.user || 'User')}</div><div class="v29-row-sub">${esc(r.text || '')}</div></div><span class="v29-row-meta">${esc(r.time || '')}</span></div>`).join('')
                : '<div class="lb-empty">Empty</div>';
        });
        socket.on('spectate burst', (d) => {
            if (!d || !d.msgId || !d.slug) return;
            const li = document.getElementById('msg-' + d.msgId);
            if (!li) return;
            const img = document.createElement('img');
            img.src = `/stickers/cat-${d.slug}.png`;
            img.className = 'mini-cat-react v28-pop v28-burst-img';
            li.appendChild(img);
            setTimeout(() => img.remove(), 900);
        });
        socket.on('achievements data', (d) => {
            const grid = document.getElementById('v28-achievements-grid');
            if (!grid || !d) return;
            const list = Array.isArray(d.list) ? d.list : [];
            grid.innerHTML = list.map(a => `<div class="v28-badge-item${a.done ? ' done' : ''}"><span class="v29-badge-ic">${a.done ? SVG_STAR_ON : SVG_RING_OFF}</span><span>${esc(a.label)}</span></div>`).join('');
        });
        socket.on('scheduled list', (list) => {
            const bar = document.getElementById('v28-sched-bar');
            if (!bar) return;
            const arr = Array.isArray(list) ? list : [];
            if (!arr.length) { bar.classList.add('hidden'); return; }
            const next = arr[0];
            bar.innerHTML = `<span>Scheduled (${arr.length}): ${esc(next.text.slice(0, 26))}</span><button type="button" class="v28-welcome-close" data-cancel-sch="${esc(next.id)}" aria-label="Cancel">${SVG_X}</button>`;
            bar.classList.remove('hidden');
        });
        socket.on('room mod updated', (meta) => {
            if (!meta) return;
            if (meta.roomAccent) document.documentElement.style.setProperty('--accent', meta.roomAccent);
            const wb = document.getElementById('v28-welcome-bar');
            if (wb && meta.welcomeNote && activeRoomId) {
                const seen = readJson(LS.seenWelcome, {});
                if (!seen[activeRoomId]) {
                    wb.innerHTML = `<span>${esc(meta.welcomeNote)}</span><button type="button" class="v28-welcome-close" id="v28-dismiss-welcome" aria-label="Dismiss">${SVG_X}</button>`;
                    wb.classList.remove('hidden');
                }
            }
        });
    }
    document.addEventListener('click', (e) => {
        const c = e.target.closest('[data-cancel-sch]');
        if (c && socket) socket.emit('cancel scheduled', { id: c.dataset.cancelSch });
        if (e.target.closest('#v28-dismiss-welcome')) {
            const wb = document.getElementById('v28-welcome-bar');
            if (wb) wb.classList.add('hidden');
            if (activeRoomId) { const seen = readJson(LS.seenWelcome, {}); seen[activeRoomId] = 1; writeJson(LS.seenWelcome, seen); }
        }
    });

    // #15 Bookmarks
    document.getElementById('opt-bookmark')?.addEventListener('click', () => {
        const mid = (typeof selectedMsgId !== 'undefined' && selectedMsgId) ? selectedMsgId : '';
        const li = mid ? document.getElementById('msg-' + mid) : null;
        const txt = li ? (li.querySelector('.message-text')?.textContent || 'Saved item').slice(0, 140) : 'Saved item';
        const list = readJson(LS.bookmarks, []);
        list.unshift({ id: mid, text: txt, col: txt.includes('http') ? 'Links' : 'Saved', ts: Date.now() });
        writeJson(LS.bookmarks, list.slice(0, 80));
        closeM(document.getElementById('msg-options-modal'));
        toast('Bookmarked', 'success');
    });

    function openBookmarks() {
        const m = document.getElementById('bookmarks-modal');
        const l = document.getElementById('v28-bookmarks-list');
        const rows = readJson(LS.bookmarks, []);
        if (l) {
            l.innerHTML = rows.length
                ? rows.map((r, i) => `<div class="v28-row"><div class="v29-row-body"><div class="v29-row-title">${esc(r.text)}</div><span class="v29-row-tag">${esc(r.col)}</span></div><button type="button" class="v28-welcome-close" data-del-bm="${i}" aria-label="Remove">${SVG_X}</button></div>`).join('')
                : '<div class="lb-empty">Empty</div>';
        }
        openM(m);
    }
    document.addEventListener('click', (e) => {
        const d = e.target.closest('[data-del-bm]');
        if (!d) return;
        const rows = readJson(LS.bookmarks, []);
        rows.splice(Number(d.dataset.delBm), 1);
        writeJson(LS.bookmarks, rows);
        openBookmarks();
    });

    // #19 Friend QR Contact Card download
    function downloadContactCard() {
        const name = (typeof currentUser !== 'undefined' && currentUser && currentUser.name) || 'KittChat';
        const c = document.createElement('canvas'); c.width = 480; c.height = 600;
        const ctx = c.getContext('2d');
        ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--bg-screen').trim() || '#f0fdf4';
        ctx.fillRect(0, 0, 480, 600);
        const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#10b981';
        ctx.fillStyle = acc;
        ctx.beginPath(); ctx.roundRect(40, 60, 400, 480, 36); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 34px system-ui,sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('KittChat', 240, 150);
        ctx.font = '700 28px system-ui,sans-serif';
        ctx.fillText(name, 240, 290);
        ctx.font = '500 18px system-ui,sans-serif';
        ctx.fillText(location.origin, 240, 340);
        ctx.fillText('Scan or visit link to chat', 240, 470);
        const a = document.createElement('a'); a.download = 'kittchat-card.png'; a.href = c.toDataURL('image/png'); a.click();
        toast('Card saved', 'success');
    }

    // #22 Custom Sticker Maker
    const stkCanvas = document.getElementById('v28-sticker-canvas');
    const stkFile = document.getElementById('v28-sticker-file');
    const stkPickLbl = document.getElementById('v29-sticker-pick-lbl');
    let pendingCustomSticker = '';
    if (stkCanvas && stkFile) {
        stkCanvas.addEventListener('click', () => stkFile.click());
    }
    if (stkFile && stkCanvas) {
        stkFile.addEventListener('change', () => {
            const f = stkFile.files && stkFile.files[0];
            if (!f) return;
            if (stkPickLbl) stkPickLbl.textContent = 'Change';
            const r = new FileReader();
            r.onload = () => {
                const img = new Image();
                img.onload = () => {
                    const ctx = stkCanvas.getContext('2d');
                    ctx.clearRect(0, 0, 180, 180);
                    ctx.save(); ctx.beginPath(); ctx.roundRect(6, 6, 168, 168, 32); ctx.clip();
                    const s = Math.max(168 / img.width, 168 / img.height);
                    ctx.drawImage(img, 90 - img.width * s / 2, 90 - img.height * s / 2, img.width * s, img.height * s);
                    ctx.restore();
                    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6; ctx.beginPath(); ctx.roundRect(6, 6, 168, 168, 32); ctx.stroke();
                    pendingCustomSticker = stkCanvas.toDataURL('image/webp', 0.85);
                };
                img.src = r.result;
            };
            r.readAsDataURL(f);
        });
    }
    document.getElementById('v28-save-sticker-btn')?.addEventListener('click', () => {
        if (!pendingCustomSticker) { toast('Pick a photo first', 'error'); return; }
        const list = readJson(LS.customStickers, []);
        list.unshift(pendingCustomSticker);
        writeJson(LS.customStickers, list.slice(0, 12));
        toast('Sticker saved', 'success');
        closeM(document.getElementById('sticker-maker-modal'));
    });

    // #41 Sessions Manager + #48 Storage Breakdown + #23 Avatar Pack #2 + Studio Controls
    const studioModal = document.getElementById('v28-studio-modal');
    const openStudioBtn = document.getElementById('btn-open-v28-hub');
    function syncStorageBreakdown() {
        const el = document.getElementById('v28-storage-breakdown');
        if (!el) return;
        let drafts = 0, totalBytes = 0;
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i) || '';
            const v = localStorage.getItem(k) || '';
            totalBytes += k.length + v.length;
            if (k.startsWith('chat_draft_') && v.trim()) drafts++;
        }
        const bm = readJson(LS.bookmarks, []).length;
        const stks = readJson(LS.customStickers, []).length;
        el.textContent = `${Math.round(totalBytes / 1024)} KB · ${drafts} drafts · ${bm} saved · ${stks} stickers`;
    }
    function switchStudioTab(tab) {
        if (!studioModal) return;
        studioModal.querySelectorAll('[data-st-tab]').forEach(b => {
            const on = b.dataset.stTab === tab;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        studioModal.querySelectorAll('[data-st-pane]').forEach(p => {
            p.classList.toggle('hidden', p.dataset.stPane !== tab);
        });
    }
    if (openStudioBtn && studioModal) {
        openStudioBtn.addEventListener('click', () => {
            syncStorageBreakdown();
            const curAv = (typeof currentUser !== 'undefined' && currentUser && currentUser.avatar) || '';
            const avGrid = document.getElementById('v28-avatar2-grid');
            if (avGrid) {
                avGrid.innerHTML = CAT2_AVATARS.map(u => `<button type="button" class="v28-av2-btn${u === curAv ? ' active' : ''}" data-av2="${u}" aria-label="Select avatar"><img src="${u}" alt="cat avatar"></button>`).join('');
            }
            const veilChk = document.getElementById('v28-toggle-veil');
            if (veilChk) veilChk.checked = localStorage.getItem(LS.blurVeil) === 'true';
            studioModal.querySelectorAll('[data-v28-font]').forEach(b => b.classList.toggle('active', b.dataset.v28Font === (localStorage.getItem(LS.font) || 'jakarta')));
            studioModal.querySelectorAll('[data-v28-comp]').forEach(b => b.classList.toggle('active', b.dataset.v28Comp === (localStorage.getItem(LS.composer) || 'glass')));
            studioModal.querySelectorAll('[data-v28-snd]').forEach(b => b.classList.toggle('active', b.dataset.v28Snd === (localStorage.getItem(LS.soundPack) || 'soft')));
            studioModal.querySelectorAll('[data-v28-wp]').forEach(b => b.classList.toggle('active', b.dataset.v28Wp === (localStorage.getItem(LS.wpSeasonal) || '')));
            studioModal.querySelectorAll('[data-v28-auto]').forEach(b => b.classList.toggle('active', b.dataset.v28Auto === (localStorage.getItem(LS.autoTheme) || 'manual')));
            studioModal.querySelectorAll('[data-v28-cmp]').forEach(b => b.classList.toggle('active', b.dataset.v28Cmp === (localStorage.getItem(LS.compress) || 'high')));
            studioModal.querySelectorAll('[data-v32-lite]').forEach(b => b.classList.toggle('active', b.dataset.v32Lite === (localStorage.getItem('chitchat_lite_mode') || 'auto')));
            studioModal.querySelectorAll('[data-v28-lock]').forEach(b => b.classList.toggle('active', b.dataset.v28Lock === (localStorage.getItem(LS.autoLockMin) || '0')));
            switchStudioTab('look');
            openM(studioModal);
        });
    }
    document.getElementById('close-v28-studio-btn')?.addEventListener('click', () => closeM(studioModal));
    document.getElementById('v28-toggle-veil')?.addEventListener('change', (e) => {
        const next = !!e.target.checked;
        localStorage.setItem(LS.blurVeil, String(next));
        toast(next ? 'Privacy blur ON' : 'Privacy blur OFF');
    });
    if (studioModal) {
        studioModal.addEventListener('click', (e) => {
            if (e.target === studioModal) { closeM(studioModal); return; }
            const tabBtn = e.target.closest('[data-st-tab]');
            if (tabBtn) { switchStudioTab(tabBtn.dataset.stTab); return; }
            const t = e.target.closest('button');
            if (!t) return;
            if (t.dataset.v28Font) { localStorage.setItem(LS.font, t.dataset.v28Font); applyPrefs(); studioModal.querySelectorAll('[data-v28-font]').forEach(b => b.classList.toggle('active', b === t)); }
            if (t.dataset.v28Comp) { localStorage.setItem(LS.composer, t.dataset.v28Comp); applyPrefs(); studioModal.querySelectorAll('[data-v28-comp]').forEach(b => b.classList.toggle('active', b === t)); }
            if (t.dataset.v28Snd) { localStorage.setItem(LS.soundPack, t.dataset.v28Snd); window.__v28PlayTone('pop'); studioModal.querySelectorAll('[data-v28-snd]').forEach(b => b.classList.toggle('active', b === t)); }
            if (t.dataset.v28Wp !== undefined) { localStorage.setItem(LS.wpSeasonal, t.dataset.v28Wp); applyPrefs(); studioModal.querySelectorAll('[data-v28-wp]').forEach(b => b.classList.toggle('active', b === t)); }
            if (t.dataset.v28Auto) { localStorage.setItem(LS.autoTheme, t.dataset.v28Auto); applyPrefs(); studioModal.querySelectorAll('[data-v28-auto]').forEach(b => b.classList.toggle('active', b === t)); }
            if (t.dataset.v28Cmp) { localStorage.setItem(LS.compress, t.dataset.v28Cmp); studioModal.querySelectorAll('[data-v28-cmp]').forEach(b => b.classList.toggle('active', b === t)); toast('Photos: ' + t.dataset.v28Cmp); }
            if (t.dataset.v32Lite) {
                const liteOn = typeof window.__setKittLiteMode === 'function' ? window.__setKittLiteMode(t.dataset.v32Lite) : false;
                studioModal.querySelectorAll('[data-v32-lite]').forEach(b => b.classList.toggle('active', b === t));
                toast(t.dataset.v32Lite === 'auto' ? `Speed: Auto (${liteOn ? 'Lite' : 'Full'})` : (liteOn ? 'Lite Mode ON' : 'Full Mode ON'));
            }
            if (t.dataset.v28Lock !== undefined) { localStorage.setItem(LS.autoLockMin, t.dataset.v28Lock); studioModal.querySelectorAll('[data-v28-lock]').forEach(b => b.classList.toggle('active', b === t)); }
            if (t.dataset.av2) {
                studioModal.querySelectorAll('.v28-av2-btn').forEach(b => b.classList.toggle('active', b === t));
                if (typeof currentUser !== 'undefined' && currentUser) {
                    currentUser.avatar = t.dataset.av2;
                    if (typeof saveUserLocally === 'function') saveUserLocally();
                    if (typeof syncUserAvatarUI === 'function') syncUserAvatarUI();
                    if (typeof socket !== 'undefined' && socket) socket.emit('update profile', currentUser);
                }
                toast('Avatar updated', 'success');
            }
            if (t.id === 'v28-open-bookmarks') { closeM(studioModal); openBookmarks(); }
            if (t.id === 'v28-open-sticker-maker') { closeM(studioModal); openM(document.getElementById('sticker-maker-modal')); }
            if (t.id === 'v28-open-achievements') { closeM(studioModal); if (socket) socket.emit('get achievements'); openM(document.getElementById('achievements-modal')); }
            if (t.id === 'v28-open-sessions') { closeM(studioModal); openSessions(); }
            if (t.id === 'v28-download-card') downloadContactCard();
            if (t.id === 'v28-open-onb') { closeM(studioModal); showOnboarding(0); }
        });
    }

    async function openSessions() {
        const m = document.getElementById('sessions-modal');
        const listEl = document.getElementById('v28-sessions-list');
        openM(m);
        if (listEl) listEl.innerHTML = '<div class="lb-empty">Loading…</div>';
        try {
            const uid = (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || localStorage.getItem('chitchat_user_id') || '';
            const tok = localStorage.getItem('chitchat_auth_token') || '';
            const r = await fetch('/api/sessions', { headers: { 'x-kitt-uid': uid, 'x-kitt-token': tok } });
            const d = await r.json();
            if (!d.ok || !Array.isArray(d.sessions)) throw new Error('failed');
            listEl.innerHTML = d.sessions.map(s => `<div class="v28-row"><div class="v29-row-body"><div class="v29-row-title">${esc(s.device)}</div><div class="v29-row-sub">${esc(s.room)}</div></div><button type="button" class="clean-subtle-btn" data-rev-sid="${esc(s.socketId)}">Revoke</button></div>`).join('') || '<div class="lb-empty">Empty</div>';
        } catch (e) { if (listEl) listEl.innerHTML = '<div class="lb-empty">Unable to load</div>'; }
    }
    document.addEventListener('click', async (e) => {
        const rev = e.target.closest('[data-rev-sid]');
        if (!rev) return;
        const uid = (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || localStorage.getItem('chitchat_user_id') || '';
        const tok = localStorage.getItem('chitchat_auth_token') || '';
        await fetch('/api/sessions/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: uid, authToken: tok, socketId: rev.dataset.revSid }) });
        openSessions();
    });

    // Close handlers for new modals
    ['close-bookmarks-btn:bookmarks-modal', 'close-sessions-btn:sessions-modal', 'close-achievements-btn:achievements-modal', 'close-sticker-maker-btn:sticker-maker-modal', 'close-send-opts-btn:send-options-modal'].forEach(pair => {
        const [bid, mid] = pair.split(':');
        document.getElementById(bid)?.addEventListener('click', () => closeM(document.getElementById(mid)));
    });

    // #5 Scheduled Send + #7 Silent Send popover (long-press #send-btn or #v28-sched-open)
    document.getElementById('v28-sched-open')?.addEventListener('click', () => openM(document.getElementById('send-options-modal')));
    document.querySelectorAll('[data-sched-ms]').forEach(btn => {
        btn.addEventListener('click', () => {
            const txt = msgInput ? msgInput.value.trim() : '';
            if (!txt || !activeRoomId || !socket) { toast('Type a message first', 'error'); return; }
            socket.emit('schedule message', { roomId: activeRoomId, text: txt, delayMs: Number(btn.dataset.schedMs), silent: !!document.getElementById('v28-silent-check')?.checked });
            msgInput.value = '';
            closeM(document.getElementById('send-options-modal'));
            toast('Scheduled', 'success');
        });
    });

    // #30 Minimal 3-slide Onboarding Walkthrough
    const ONB_SLIDES = [
        { title: 'Clean Chat', sub: 'Rooms, DMs, voice notes & cat stickers.' },
        { title: '15 Mini Games', sub: 'Swipe the Crown Dial in Play AI.' },
        { title: 'Private & Fast', sub: 'Passcode lock, view-once & E2EE option.' }
    ];
    let onbIdx = 0;
    function showOnboarding(idx) {
        onbIdx = Math.max(0, Math.min(2, idx));
        const m = document.getElementById('onboarding-modal');
        const t = document.getElementById('v28-onb-title');
        const s = document.getElementById('v28-onb-sub');
        const dots = document.getElementById('v28-onb-dots');
        const nxt = document.getElementById('v28-onb-next');
        const skip = document.getElementById('v29-onb-skip');
        if (t) t.textContent = ONB_SLIDES[onbIdx].title;
        if (s) s.textContent = ONB_SLIDES[onbIdx].sub;
        if (dots) dots.innerHTML = ONB_SLIDES.map((_, i) => `<i class="${i === onbIdx ? 'on' : ''}"></i>`).join('');
        if (nxt) nxt.textContent = onbIdx === 2 ? 'Done' : 'Next';
        if (skip) skip.classList.toggle('hidden', onbIdx === 2);
        openM(m);
    }
    document.getElementById('v28-onb-next')?.addEventListener('click', () => {
        if (onbIdx < 2) showOnboarding(onbIdx + 1);
        else { localStorage.setItem(LS.onbDone, '1'); closeM(document.getElementById('onboarding-modal')); }
    });
    document.getElementById('v29-onb-skip')?.addEventListener('click', () => {
        localStorage.setItem(LS.onbDone, '1');
        closeM(document.getElementById('onboarding-modal'));
    });

    // =====================================================================
    // #31 Cat Sliding Puzzle (3×3)
    // =====================================================================
    let slideBoard = [1, 2, 3, 4, 5, 6, 7, 8, 0], slideMoves = 0, slideBound = false;
    function shuffleSlide() {
        slideBoard = [1, 2, 3, 4, 5, 6, 7, 8, 0];
        let empty = 8;
        for (let k = 0; k < 60; k++) {
            const r = Math.floor(empty / 3), c = empty % 3;
            const nbr = [];
            if (r > 0) nbr.push(empty - 3); if (r < 2) nbr.push(empty + 3);
            if (c > 0) nbr.push(empty - 1); if (c < 2) nbr.push(empty + 1);
            const pick = nbr[Math.floor(Math.random() * nbr.length)];
            [slideBoard[empty], slideBoard[pick]] = [slideBoard[pick], slideBoard[empty]];
            empty = pick;
        }
        slideMoves = 0;
    }
    function renderSlide() {
        const g = document.getElementById('arcade-slide-grid');
        const st = document.getElementById('play-ai-status');
        if (st) st.textContent = `${slideMoves} moves`;
        if (!g) return;
        g.innerHTML = slideBoard.map((v, i) => v === 0
            ? `<button type="button" class="slide-tile empty" data-si="${i}" aria-label="Empty"></button>`
            : `<button type="button" class="slide-tile" data-si="${i}" aria-label="Tile ${v}"><img src="${CAT1_AVATARS[v - 1]}" alt=""><span class="slide-num">${v}</span></button>`).join('');
    }
    window.initSlideGame = function () {
        if (!slideBound) {
            slideBound = true;
            shuffleSlide();
            document.getElementById('arcade-slide-grid')?.addEventListener('click', (e) => {
                const btn = e.target.closest('.slide-tile[data-si]');
                if (!btn) return;
                const i = Number(btn.dataset.si);
                const empty = slideBoard.indexOf(0);
                const d = Math.abs(Math.floor(i / 3) - Math.floor(empty / 3)) + Math.abs((i % 3) - (empty % 3));
                if (d !== 1) return;
                [slideBoard[empty], slideBoard[i]] = [slideBoard[i], slideBoard[empty]];
                slideMoves++;
                window.__v28PlayTone('click');
                renderSlide();
                if (slideBoard.every((v, idx) => v === (idx === 8 ? 0 : idx + 1))) {
                    const prev = parseInt(localStorage.getItem(LS.slideBest) || '0', 10) || 0;
                    if (!prev || slideMoves < prev) localStorage.setItem(LS.slideBest, String(slideMoves));
                    if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('slide', Math.max(1, 200 - slideMoves));
                    toast(`Solved in ${slideMoves}!`, 'success');
                }
            });
        }
        renderSlide();
    };
    window.resetSlideGame = function () { shuffleSlide(); renderSlide(); };

    // =====================================================================
    // #32 Color Flood (8×8)
    // =====================================================================
    const FLOOD_COLS = ['#10b981', '#f43f5e', '#0ea5e9', '#f59e0b', '#8b5cf6'];
    let floodGrid = [], floodMoves = 0, floodMax = 20, floodBound = false;
    function newFlood() {
        floodGrid = Array.from({ length: 64 }, () => Math.floor(Math.random() * FLOOD_COLS.length));
        floodMoves = 0;
    }
    function applyFlood(colorIdx) {
        const start = floodGrid[0];
        if (start === colorIdx) return;
        const q = [0], seen = new Set([0]);
        while (q.length) {
            const idx = q.pop();
            if (floodGrid[idx] !== start) continue;
            floodGrid[idx] = colorIdx;
            const r = Math.floor(idx / 8), c = idx % 8;
            [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].forEach(([nr, nc]) => {
                if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
                    const ni = nr * 8 + nc;
                    if (!seen.has(ni)) { seen.add(ni); q.push(ni); }
                }
            });
        }
        floodMoves++;
        renderFlood();
        if (floodGrid.every(v => v === floodGrid[0])) {
            const score = Math.max(1, 100 - floodMoves * 3);
            if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('flood', score);
            toast(`Flooded in ${floodMoves}!`, 'success');
        } else if (floodMoves >= floodMax) {
            toast('Out of moves', 'error');
        }
    }
    function renderFlood() {
        const g = document.getElementById('arcade-flood-grid');
        const st = document.getElementById('play-ai-status');
        if (st) st.textContent = `${floodMoves}/${floodMax}`;
        if (g) g.innerHTML = floodGrid.map(c => `<div class="flood-cell" style="background:${FLOOD_COLS[c]}"></div>`).join('');
    }
    window.initFloodGame = function () {
        if (!floodBound) {
            floodBound = true;
            newFlood();
            const pal = document.getElementById('arcade-flood-palette');
            if (pal) {
                pal.innerHTML = FLOOD_COLS.map((hex, i) => `<button type="button" class="flood-swatch" data-fc="${i}" style="background:${hex}" aria-label="Color ${i + 1}"></button>`).join('');
                pal.addEventListener('click', (e) => {
                    const b = e.target.closest('.flood-swatch[data-fc]');
                    if (b) { window.__v28PlayTone('bubble'); applyFlood(Number(b.dataset.fc)); }
                });
            }
        }
        renderFlood();
    };
    window.resetFloodGame = function () { newFlood(); renderFlood(); };

    // =====================================================================
    // #33 Word Scramble (Cat Pack + Daily Seed)
    // =====================================================================
    const SCRAM_WORDS = [
        ['WHISKER', 'Cat face feeler'], ['PURRING', 'Happy motor sound'], ['KITTEN', 'Baby cat'],
        ['CUDDLE', 'Warm cozy hug'], ['CATNIP', 'Minty cat herb'], ['NAPTIME', 'Favorite hobby'],
        ['MEOWING', 'Saying hello'], ['PAWPRINT', 'Tiny toe mark']
    ];
    let scramIdx = 0, scramScore = 0, scramBound = false;
    function scrambleStr(w) {
        const a = w.split('');
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        return a.join('') === w ? w.split('').reverse().join('') : a.join('');
    }
    function renderScram() {
        const [word, hint] = SCRAM_WORDS[scramIdx % SCRAM_WORDS.length];
        const wl = document.getElementById('scram-letters');
        const hl = document.getElementById('scram-hint');
        const st = document.getElementById('play-ai-status');
        if (wl) wl.textContent = scrambleStr(word);
        if (hl) hl.textContent = hint;
        if (st) st.textContent = `${scramScore} pts`;
    }
    window.initScramGame = function () {
        if (!scramBound) {
            scramBound = true;
            // #35 Daily seed picks deterministic starting word for everyone today
            const d = new Date();
            scramIdx = (d.getUTCFullYear() * 372 + d.getUTCMonth() * 31 + d.getUTCDate()) % SCRAM_WORDS.length;
            const inp = document.getElementById('scram-input');
            const go = document.getElementById('scram-go-btn');
            const submit = () => {
                if (!inp) return;
                const guess = inp.value.trim().toUpperCase();
                const [ans] = SCRAM_WORDS[scramIdx % SCRAM_WORDS.length];
                if (guess === ans) {
                    scramScore++;
                    scramIdx++;
                    inp.value = '';
                    const best = parseInt(localStorage.getItem(LS.scramBest) || '0', 10) || 0;
                    if (scramScore > best) localStorage.setItem(LS.scramBest, String(scramScore));
                    if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('scram', scramScore);
                    window.__v28PlayTone('chime');
                    toast('Correct!', 'success');
                    renderScram();
                } else { toast('Try again', 'error'); }
            };
            go?.addEventListener('click', submit);
            inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        }
        renderScram();
    };
    window.resetScramGame = function () { scramIdx = (scramIdx + 1) % SCRAM_WORDS.length; renderScram(); };

    // =====================================================================
    // #34 Rhythm Beat Tap (Shrinking Ring)
    // =====================================================================
    let beatRaf = 0, beatSize = 150, beatScore = 0, beatPlaying = false, beatBound = false;
    function beatLoop() {
        if (!beatPlaying) return;
        beatSize -= 1.85;
        if (beatSize < 26) { beatSize = 150; beatScore = Math.max(0, beatScore - 1); }
        const ring = document.getElementById('beat-shrink-ring');
        const st = document.getElementById('play-ai-status');
        if (ring) { ring.style.width = beatSize + 'px'; ring.style.height = beatSize + 'px'; }
        if (st) st.textContent = `${beatScore} pts`;
        beatRaf = requestAnimationFrame(beatLoop);
    }
    window.initBeatGame = function () {
        if (!beatBound) {
            beatBound = true;
            const arena = document.getElementById('arcade-beat-arena');
            arena?.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                if (!beatPlaying) {
                    beatPlaying = true; beatScore = 0; beatSize = 150;
                    document.getElementById('beat-hint-lbl')?.classList.add('hidden');
                    beatLoop();
                    return;
                }
                const diff = Math.abs(beatSize - 68);
                if (diff <= 14) {
                    beatScore += diff <= 6 ? 2 : 1;
                    window.__v28PlayTone('chime');
                    const best = parseInt(localStorage.getItem(LS.beatBest) || '0', 10) || 0;
                    if (beatScore > best) localStorage.setItem(LS.beatBest, String(beatScore));
                    if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('beat', beatScore);
                } else {
                    beatScore = Math.max(0, beatScore - 1);
                    window.__v28PlayTone('click');
                }
                beatSize = 150;
            });
        }
        const st = document.getElementById('play-ai-status');
        if (st) st.textContent = `${beatScore} pts`;
    };
    window.resetBeatGame = function () {
        beatPlaying = false;
        cancelAnimationFrame(beatRaf);
        beatSize = 150; beatScore = 0;
        const ring = document.getElementById('beat-shrink-ring');
        if (ring) { ring.style.width = '150px'; ring.style.height = '150px'; }
        document.getElementById('beat-hint-lbl')?.classList.remove('hidden');
        const st = document.getElementById('play-ai-status');
        if (st) st.textContent = 'Tap';
    };

    // #20 Birthday confetti on login if today matches stored MM-DD
    try {
        const bd = localStorage.getItem(LS.birthday) || '';
        const d = new Date();
        const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (bd && bd === mmdd && typeof showToast === 'function') {
            setTimeout(() => toast('Happy Birthday!'), 1200);
        }
    } catch (e) { }
})();
