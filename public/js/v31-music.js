/* ==========================================================================
   v31 — KittChat Music Lounge (Synced YouTube IFrame + Live Chat + Cat Stickers)
   ========================================================================== */
(function () {
    'use strict';

    const MUSIC_STICKERS = [
        ['cat-music.png', 'Music'],
        ['cat-vibe.png', 'Vibe'],
        ['cat-party.png', 'Party'],
        ['cat-love.png', 'Love'],
        ['cat-clap.png', 'Clap'],
        ['cat-sip.png', 'Sip'],
        ['cat-coffee.png', 'Coffee'],
        ['cat-sleep.png', 'Sleep'],
        ['cat-blush.png', 'Blush'],
        ['cat-cool.png', 'Cool'],
        ['cat-laugh.png', 'Laugh'],
        ['cat-thumbsup.png', 'Thumbs Up'],
        ['cat-gg.png', 'GG'],
        ['cat-ok.png', 'OK'],
        ['cat-no.png', 'No'],
        ['cat-gm.png', 'GM'],
        ['cat-gn.png', 'GN'],
        ['cat-huh.png', 'Huh'],
        ['cat-sideeye.png', 'Side Eye'],
        ['cat-shock.png', 'Shock'],
        ['cat-scream.png', 'Scream'],
        ['cat-cry.png', 'Cry'],
        ['cat-angry.png', 'Angry'],
        ['cat-bonk.png', 'Bonk'],
        ['cat-sus.png', 'Sus'],
        ['cat-popcorn.png', 'Popcorn'],
        ['cat-money.png', 'Rich'],
        ['cat-code.png', 'Code'],
        ['cat-afk.png', 'AFK'],
        ['cat-rip.png', 'RIP']
    ];

    const YT_THUMB_HOST_RE = /^https:\/\/(i\.ytimg\.com|img\.youtube\.com|i9\.ytimg\.com|yt3\.ggpht\.com)\//i;
    const STICKER_PATH_RE = /^\/stickers\/cat-[a-z0-9_-]+\.png$/i;
    const SAFE_AVATAR_RE = /^(\/avatars\/[a-z0-9_.-]+\.(png|svg|webp|jpg)|https:\/\/|data:image\/(png|jpeg|webp);base64,)/i;
    const DEFAULT_ROOM_ID = 'chill-lounge';

    const state = {
        initialized: false,
        socketBound: false,
        roomId: DEFAULT_ROOM_ID,
        roomName: 'Chill Lounge',
        hostUserId: '',
        hostLock: false,
        current: null,
        playing: false,
        positionSec: 0,
        serverTimeAtSync: Date.now(),
        clockOffsetMs: 0,
        queue: [],
        canPrev: false,
        listeners: [],
        listenerCount: 0,
        rooms: [],
        messages: [],
        videoMode: false,
        ytApiLoading: false,
        ytReady: false,
        ytPlayer: null,
        loadedVideoId: '',
        isRemoteSync: false,
        isSeeking: false,
        autoplayBlocked: false,
        pendingSeekAfterReady: null,
        lastDriftCheckMs: 0,
        progressTimer: null,
        searchTimer: null,
        deepLinkHandled: false
    };

    const $ = (id) => document.getElementById(id);

    function getUserIdentity() {
        let userId = '';
        let name = 'Guest';
        let avatar = '/avatars/cat-mint.png';
        try {
            if (typeof currentUser !== 'undefined' && currentUser && typeof currentUser === 'object') {
                if (currentUser.id) userId = String(currentUser.id);
                if (currentUser.name) name = String(currentUser.name).slice(0, 30);
                if (currentUser.avatar) avatar = String(currentUser.avatar);
            }
            if (!userId) {
                userId = localStorage.getItem('chitchat_user_id') || '';
            }
            if (name === 'Guest') {
                const stored = localStorage.getItem('chitchat_user');
                if (stored) {
                    const parsed = JSON.parse(stored);
                    if (parsed && typeof parsed === 'object') {
                        if (!userId && (parsed.id || parsed.userId)) userId = String(parsed.id || parsed.userId);
                        if (parsed.name) name = String(parsed.name).slice(0, 30);
                        if (parsed.avatar) avatar = String(parsed.avatar);
                    }
                }
            }
            const nameInput = $('username-input');
            if (name === 'Guest' && nameInput && nameInput.value.trim()) {
                name = nameInput.value.trim().slice(0, 30);
            }
            const lobbyAv = $('lobby-user-avatar');
            if (avatar === '/avatars/cat-mint.png' && lobbyAv && lobbyAv.getAttribute('src')) {
                avatar = lobbyAv.getAttribute('src');
            }
        } catch (e) { /* keep defaults */ }
        return { userId, name, avatar };
    }

    function getMyUserId() {
        try {
            if (typeof currentUser !== 'undefined' && currentUser && currentUser.id) return String(currentUser.id);
        } catch (e) { }
        return getUserIdentity().userId;
    }

    function getActiveSocket() {
        if (typeof socket !== 'undefined' && socket) return socket;
        return window.socket || null;
    }

    function notify(msg) {
        if (typeof showToast === 'function') showToast(msg);
    }

    function haptic(level = 'light') {
        if (typeof hapticFeedback === 'function') hapticFeedback(level);
    }

    function openSheet(el) {
        if (!el) return;
        if (typeof openModalAnimated === 'function') openModalAnimated(el);
        else el.classList.remove('hidden');
    }

    function closeSheet(el) {
        if (!el) return;
        if (typeof closeModalAnimated === 'function') closeModalAnimated(el);
        else el.classList.add('hidden');
    }

    function safeThumb(url, videoId) {
        if (typeof url === 'string' && YT_THUMB_HOST_RE.test(url)) return url;
        if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
            return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
        }
        return '';
    }

    function safeAvatar(src) {
        if (typeof src === 'string' && SAFE_AVATAR_RE.test(src)) return src;
        return '/avatars/cat-mint.png';
    }

    function formatTime(sec) {
        const s = Math.max(0, Math.floor(Number(sec) || 0));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const r = s % 60;
        if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
        return `${m}:${String(r).padStart(2, '0')}`;
    }

    function getExpectedPos() {
        if (!state.current) return 0;
        if (!state.playing) return Math.max(0, state.positionSec);
        const nowServer = Date.now() + state.clockOffsetMs;
        const elapsed = Math.max(0, (nowServer - state.serverTimeAtSync) / 1000);
        const pos = Math.max(0, state.positionSec + elapsed);
        if (state.current.durationSec > 0 && pos > state.current.durationSec) {
            return state.current.durationSec;
        }
        return pos;
    }

    function getEffectiveDuration() {
        if (state.current && state.current.durationSec > 0) return state.current.durationSec;
        if (state.ytReady && state.ytPlayer && typeof state.ytPlayer.getDuration === 'function') {
            const d = Number(state.ytPlayer.getDuration());
            if (Number.isFinite(d) && d > 0) return d;
        }
        return 0;
    }

    function isHost() {
        const myId = getMyUserId();
        return !!(state.hostUserId && myId && state.hostUserId === myId);
    }

    function controlsLockedForMe() {
        return !!(state.hostLock && state.hostUserId && !isHost());
    }

    function ensureYouTubeApi() {
        if (window.YT && window.YT.Player) {
            initYouTubePlayer();
            return;
        }
        if (state.ytApiLoading) return;
        state.ytApiLoading = true;

        const prevReady = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
            if (typeof prevReady === 'function') {
                try { prevReady(); } catch (e) { }
            }
            initYouTubePlayer();
        };

        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        tag.async = true;
        tag.onerror = () => {
            state.ytApiLoading = false;
            notify('YouTube player could not load');
        };
        document.head.appendChild(tag);
    }

    function applyIframeAttrs() {
        const frame = document.querySelector('#music-yt-player iframe, iframe#music-yt-player');
        if (frame) {
            frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            frame.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
            frame.setAttribute('allowfullscreen', '');
        }
    }

    function initYouTubePlayer() {
        const mount = $('music-yt-player');
        if (!mount || state.ytPlayer || !window.YT || !window.YT.Player) return;

        try {
            const cfg = {
                height: '100%',
                width: '100%',
                host: 'https://www.youtube.com',
                playerVars: {
                    enablejsapi: 1,
                    playsinline: 1,
                    rel: 0,
                    modestbranding: 1,
                    autoplay: 0,
                    controls: 1,
                    fs: 1,
                    origin: window.location.origin
                },
                events: {
                    onReady: onPlayerReady,
                    onStateChange: onPlayerStateChange,
                    onError: onPlayerError
                }
            };
            if (state.current && state.current.videoId) cfg.videoId = state.current.videoId;
            state.ytPlayer = new window.YT.Player('music-yt-player', cfg);
            setTimeout(applyIframeAttrs, 50);
            setTimeout(applyIframeAttrs, 400);
        } catch (e) {
            console.error('YouTube init failed:', e);
        }
    }

    function onPlayerReady() {
        state.ytReady = true;
        applyIframeAttrs();
        state.loadedVideoId = state.current ? state.current.videoId : '';
        const hero = $('music-hero-stage');
        if (hero && state.ytPlayer && typeof state.ytPlayer.setSize === 'function') {
            const rect = hero.getBoundingClientRect();
            if (rect.width > 40 && rect.height > 40) {
                try { state.ytPlayer.setSize(Math.round(rect.width), Math.round(rect.height)); } catch (e) { }
            }
        }
        if (state.current) {
            syncPlayerToState(true);
        }
    }

    function onPlayerStateChange(ev) {
        if (!window.YT || !window.YT.PlayerState) return;
        const YTState = window.YT.PlayerState;
        const s = getActiveSocket();

        if (ev.data === YTState.PLAYING) {
            consecutivePlayerErrors = 0;
            state.autoplayBlocked = false;
            renderAutoplayOverlay();
            if (!state.isRemoteSync && !state.playing && s && state.current && !controlsLockedForMe()) {
                const pos = getSafePlayerTime();
                s.emit('music:control', { roomId: state.roomId, action: 'play', positionSec: pos });
            }
        } else if (ev.data === YTState.PAUSED) {
            if (!state.isRemoteSync && state.playing && s && state.current && !controlsLockedForMe()) {
                const pos = getSafePlayerTime();
                s.emit('music:control', { roomId: state.roomId, action: 'pause', positionSec: pos });
            }
        } else if (ev.data === YTState.ENDED) {
            if (s && state.current) {
                s.emit('music:track_ended', { roomId: state.roomId, videoId: state.current.videoId });
            }
        }
    }

    let consecutivePlayerErrors = 0;

    function onPlayerError(ev) {
        const code = ev && ev.data;
        const failedTitle = (state.current && state.current.title) ? state.current.title : 'This song';
        const isEmbedOrGeoBlock = (code === 101 || code === 150 || code === 100);

        if (code === 101 || code === 150) {
            notify('Song unavailable or blocked in your region — try another upload.');
        } else if (code === 100) {
            notify('Song not found or removed on YouTube.');
        } else if (code === 153) {
            notify('Player blocked (err 153) — please update/refresh app.');
        } else {
            notify(`Could not play song (code ${code || '?'}) — try another upload.`);
        }

        const s = getActiveSocket();
        // Auto-skip to next queued track if playable (max 2 skips to prevent error loops)
        if (isEmbedOrGeoBlock && state.queue && state.queue.length > 0 && consecutivePlayerErrors < 2 && s && !controlsLockedForMe()) {
            consecutivePlayerErrors++;
            notify('Skipping to next song...');
            s.emit('music:control', { roomId: state.roomId, action: 'next' });
            return;
        }

        // Otherwise stop fake "playing" state cleanly and prefill Search with the song title
        if (state.playing) {
            state.playing = false;
            state.autoplayBlocked = false;
            renderHeader();
            renderNowPlaying();
            renderAutoplayOverlay();
            if (s && !controlsLockedForMe()) {
                s.emit('music:control', { roomId: state.roomId, action: 'pause', positionSec: 0 });
            }
        }
        if (isEmbedOrGeoBlock) {
            const si = $('music-search-input');
            if (si && !si.value) {
                si.value = failedTitle.split(/[|\-–—(]/)[0].trim().slice(0, 60);
            }
        }
    }

    function getSafePlayerTime() {
        if (state.ytReady && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
            const t = Number(state.ytPlayer.getCurrentTime());
            if (Number.isFinite(t) && t >= 0) return t;
        }
        return getExpectedPos();
    }

    function syncPlayerToState(forceReload = false) {
        if (!state.ytReady || !state.ytPlayer || !state.current) return;
        const targetId = state.current.videoId;
        const targetPos = getExpectedPos();

        state.isRemoteSync = true;
        try {
            if (forceReload || state.loadedVideoId !== targetId) {
                state.loadedVideoId = targetId;
                if (state.playing) {
                    state.ytPlayer.loadVideoById({ videoId: targetId, startSeconds: Math.floor(targetPos) });
                    checkAutoplayAfterDelay();
                } else {
                    state.ytPlayer.cueVideoById({ videoId: targetId, startSeconds: Math.floor(targetPos) });
                }
            } else {
                const cur = getSafePlayerTime();
                if (Math.abs(cur - targetPos) > 1.8) {
                    state.ytPlayer.seekTo(targetPos, true);
                }
                const ytState = typeof state.ytPlayer.getPlayerState === 'function' ? state.ytPlayer.getPlayerState() : -1;
                if (state.playing && ytState !== 1 && ytState !== 3) {
                    state.ytPlayer.playVideo();
                    checkAutoplayAfterDelay();
                } else if (!state.playing && ytState === 1) {
                    state.ytPlayer.pauseVideo();
                }
            }
        } catch (e) { /* ignore transient YT iframe calls */ }

        setTimeout(() => { state.isRemoteSync = false; }, 450);
    }

    function checkAutoplayAfterDelay() {
        setTimeout(() => {
            if (!state.playing || !state.ytReady || !state.ytPlayer) return;
            const st = typeof state.ytPlayer.getPlayerState === 'function' ? state.ytPlayer.getPlayerState() : -1;
            if (st !== 1 && st !== 3) {
                state.autoplayBlocked = true;
                renderAutoplayOverlay();
            } else {
                state.autoplayBlocked = false;
                renderAutoplayOverlay();
            }
        }, 1200);
    }

    function renderAutoplayOverlay() {
        const el = $('music-sync-tap-overlay');
        if (!el) return;
        el.classList.toggle('hidden', !state.autoplayBlocked || !state.playing);
    }

    function renderHeader() {
        const pillText = $('music-live-label');
        const dot = $('music-live-dot');
        const qBadge = $('music-queue-badge');
        if (pillText) {
            const count = Math.max(1, state.listenerCount || state.listeners.length || 1);
            pillText.textContent = state.roomId === DEFAULT_ROOM_ID ? `Live · ${count}` : `${state.roomName} · ${count}`;
        }
        if (dot) dot.classList.toggle('is-playing', !!state.playing);
        if (qBadge) {
            const n = state.queue.length;
            qBadge.textContent = String(n);
            qBadge.classList.toggle('hidden', n === 0);
        }
    }

    function renderNowPlaying() {
        const titleEl = $('music-track-title');
        const chEl = $('music-track-channel');
        const imgEl = $('music-art-img');
        const fbEl = $('music-art-fallback');
        const auraEl = $('music-aura-art');
        const hero = $('music-hero-stage');
        const playIcon = $('music-play-icon');
        const pauseIcon = $('music-pause-icon');
        const prevBtn = $('music-prev-btn');
        const nextBtn = $('music-next-btn');
        const modeLbl = $('music-mode-label');

        if (state.current) {
            const thumb = safeThumb(state.current.thumbnail, state.current.videoId);
            if (titleEl) titleEl.textContent = state.current.title || 'Untitled';
            if (chEl) chEl.textContent = state.current.channel || 'YouTube';
            if (imgEl && thumb) {
                if (imgEl.getAttribute('src') !== thumb) {
                    imgEl.setAttribute('src', thumb);
                    imgEl.onerror = () => {
                        if (state.current && !imgEl.dataset.fbTried) {
                            imgEl.dataset.fbTried = '1';
                            imgEl.src = `https://i.ytimg.com/vi/${state.current.videoId}/mqdefault.jpg`;
                        }
                    };
                    delete imgEl.dataset.fbTried;
                }
                imgEl.classList.toggle('is-43-crop', /hqdefault\.jpg|sddefault\.jpg/i.test(thumb));
                imgEl.classList.remove('hidden');
                if (fbEl) fbEl.classList.add('hidden');
            }
            if (auraEl && thumb) {
                auraEl.style.backgroundImage = `url("${thumb.replace(/"/g, '')}")`;
            }
        } else {
            if (titleEl) titleEl.textContent = 'No song yet';
            if (chEl) chEl.textContent = 'Tap Search to queue one';
            if (imgEl) imgEl.classList.add('hidden');
            if (fbEl) fbEl.classList.remove('hidden');
            if (auraEl) auraEl.style.backgroundImage = 'none';
        }

        if (hero) {
            hero.classList.toggle('is-video', !!state.videoMode);
            hero.classList.toggle('is-playing', !!state.playing);
        }
        if (modeLbl) modeLbl.textContent = state.videoMode ? 'Art' : 'Video';
        if (playIcon) playIcon.classList.toggle('hidden', !!state.playing);
        if (pauseIcon) pauseIcon.classList.toggle('hidden', !state.playing);
        if (prevBtn) prevBtn.disabled = !state.canPrev;
        if (nextBtn) nextBtn.disabled = state.queue.length === 0;
        renderAutoplayOverlay();
        renderProgress();
    }

    function renderProgress() {
        const bar = $('music-seek-bar');
        const curEl = $('music-time-cur');
        const durEl = $('music-time-dur');
        if (!bar || !curEl || !durEl) return;

        if (state.isSeeking) return;

        const dur = getEffectiveDuration();
        const cur = state.current
            ? (state.ytReady && state.playing ? getSafePlayerTime() : getExpectedPos())
            : 0;

        curEl.textContent = formatTime(cur);
        if (dur > 0) {
            const pct = Math.min(100, Math.max(0, (cur / dur) * 100));
            bar.max = String(Math.floor(dur));
            bar.value = String(Math.min(Math.floor(dur), Math.floor(cur)));
            bar.style.setProperty('--v31-prog', `${pct.toFixed(2)}%`);
            bar.disabled = controlsLockedForMe();
            durEl.textContent = formatTime(dur);
        } else {
            bar.max = '100';
            bar.value = '0';
            bar.style.setProperty('--v31-prog', state.playing ? '100%' : '0%');
            bar.disabled = true;
            durEl.textContent = state.current ? 'LIVE' : '0:00';
        }
    }

    function createChatBubbleEl(msg) {
        const pill = document.createElement('div');
        const myId = getMyUserId();
        const isMe = !!(myId && msg.userId === myId);

        if (msg.kind === 'system') {
            pill.className = 'v31-chat-pill is-system';
            pill.textContent = msg.text || '';
            return pill;
        }

        pill.className = `v31-chat-pill${isMe ? ' is-me' : ''}${msg.kind === 'sticker' ? ' is-sticker' : ''}`;

        const av = document.createElement('img');
        av.className = 'v31-chat-av';
        av.src = safeAvatar(msg.avatar);
        av.alt = msg.name || 'User';
        pill.appendChild(av);

        if (msg.kind === 'sticker' && STICKER_PATH_RE.test(msg.sticker || '')) {
            const img = document.createElement('img');
            img.className = 'v31-chat-sticker';
            img.src = `${msg.sticker}?v=35`;
            img.alt = msg.stickerLabel || 'Cat Sticker';
            img.draggable = false;
            pill.appendChild(img);
            return pill;
        }

        const body = document.createElement('div');
        body.className = 'v31-chat-body';
        const nm = document.createElement('span');
        nm.className = 'v31-chat-name';
        nm.textContent = isMe ? 'You' : (msg.name || 'Guest');
        const tx = document.createElement('span');
        tx.className = 'v31-chat-text';
        tx.textContent = msg.text || '';
        body.appendChild(nm);
        body.appendChild(tx);
        pill.appendChild(body);
        return pill;
    }

    function renderMessages() {
        const list = $('music-chat-stream');
        if (!list) return;
        list.innerHTML = '';
        const slice = state.messages.slice(-40);
        for (const msg of slice) {
            list.appendChild(createChatBubbleEl(msg));
        }
        list.scrollTop = list.scrollHeight;
    }

    function appendMessage(msg) {
        const list = $('music-chat-stream');
        if (!list) return;
        list.appendChild(createChatBubbleEl(msg));
        while (list.children.length > 50) {
            list.removeChild(list.firstChild);
        }
        list.scrollTop = list.scrollHeight;
    }

    function spawnFloatingReaction(kind) {
        const layer = $('music-reactions-layer');
        if (!layer) return;
        const el = document.createElement('span');
        el.className = 'v31-float-rx';
        const drift1 = (Math.random() * 28 - 18).toFixed(1) + 'px';
        const drift2 = (Math.random() * 44 - 22).toFixed(1) + 'px';
        el.style.setProperty('--rx-x', drift1);
        el.style.setProperty('--rx-x2', drift2);

        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('width', '22');
        svg.setAttribute('height', '22');
        svg.setAttribute('viewBox', '0 0 24 24');
        const path = document.createElementNS(ns, 'path');

        if (kind === 'note') {
            svg.setAttribute('fill', 'none');
            svg.setAttribute('stroke', 'var(--accent)');
            svg.setAttribute('stroke-width', '2.3');
            svg.setAttribute('stroke-linecap', 'round');
            svg.setAttribute('stroke-linejoin', 'round');
            path.setAttribute('d', 'M9 18V5l12-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z');
        } else if (kind === 'paw') {
            svg.setAttribute('fill', '#10b981');
            path.setAttribute('d', 'M12 13.5c-2.6 0-4.8 1.9-4.8 4 0 1.3 1.1 2.2 2.4 2.2.9 0 1.6-.4 2.4-.4s1.5.4 2.4.4c1.3 0 2.4-.9 2.4-2.2 0-2.1-2.2-4-4.8-4ZM6.5 11.5a1.8 2.2 0 1 0 0-4.4 1.8 2.2 0 0 0 0 4.4Zm3.8-3a1.7 2.2 0 1 0 0-4.4 1.7 2.2 0 0 0 0 4.4Zm3.4 0a1.7 2.2 0 1 0 0-4.4 1.7 2.2 0 0 0 0 4.4Zm3.8 3a1.8 2.2 0 1 0 0-4.4 1.8 2.2 0 0 0 0 4.4Z');
        } else {
            svg.setAttribute('fill', '#ef6c5e');
            path.setAttribute('d', 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35Z');
        }
        svg.appendChild(path);
        el.appendChild(svg);
        layer.appendChild(el);
        setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 2000);
    }

    function renderStickerPopover() {
        const grid = $('music-sticker-grid');
        if (!grid || grid.children.length > 0) return;
        for (const [file, label] of MUSIC_STICKERS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'v31-stk-btn';
            btn.title = label;
            btn.setAttribute('aria-label', `Send ${label} cat sticker`);
            const img = document.createElement('img');
            img.src = `/stickers/${file}?v=35`;
            img.alt = label;
            img.loading = 'lazy';
            btn.appendChild(img);
            btn.addEventListener('click', () => {
                haptic('light');
                const s = getActiveSocket();
                if (s) {
                    s.emit('music:chat', {
                        roomId: state.roomId,
                        sticker: `/stickers/${file}`,
                        stickerLabel: `${label} Cat`
                    });
                }
                const pop = $('music-sticker-popover');
                if (pop) pop.classList.add('hidden');
            });
            grid.appendChild(btn);
        }
    }

    function buildTrackRow(track, opts = {}) {
        const row = document.createElement('div');
        row.className = 'v31-track-row';

        const img = document.createElement('img');
        img.className = 'v31-row-thumb';
        img.src = safeThumb(track.thumbnail, track.videoId);
        img.alt = '';
        img.decoding = 'async';
        row.appendChild(img);

        const meta = document.createElement('div');
        meta.className = 'v31-row-meta';
        const t = document.createElement('div');
        t.className = 'v31-row-title';
        t.textContent = track.title || 'Untitled';
        const sub = document.createElement('div');
        sub.className = 'v31-row-sub';
        const durText = track.durationSec > 0 ? ` · ${formatTime(track.durationSec)}` : '';
        sub.textContent = `${track.channel || 'YouTube'}${durText}`;
        meta.appendChild(t);
        meta.appendChild(sub);
        if (typeof opts.onPrimary === 'function') meta.addEventListener('click', opts.onPrimary);
        row.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'v31-row-actions';

        if (typeof opts.onQueue === 'function') {
            const qBtn = document.createElement('button');
            qBtn.type = 'button';
            qBtn.className = 'v31-row-btn';
            qBtn.title = 'Add to queue';
            qBtn.setAttribute('aria-label', 'Add to queue');
            qBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
            qBtn.addEventListener('click', opts.onQueue);
            actions.appendChild(qBtn);
        }

        if (typeof opts.onPrimary === 'function') {
            const pBtn = document.createElement('button');
            pBtn.type = 'button';
            pBtn.className = 'v31-row-btn is-primary';
            pBtn.title = 'Play now';
            pBtn.setAttribute('aria-label', 'Play now');
            pBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
            pBtn.addEventListener('click', opts.onPrimary);
            actions.appendChild(pBtn);
        }

        if (typeof opts.onRemove === 'function') {
            const rBtn = document.createElement('button');
            rBtn.type = 'button';
            rBtn.className = 'v31-row-btn is-danger';
            rBtn.title = 'Remove';
            rBtn.setAttribute('aria-label', 'Remove from queue');
            rBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
            rBtn.addEventListener('click', opts.onRemove);
            actions.appendChild(rBtn);
        }

        row.appendChild(actions);
        return row;
    }

    function renderQueueSheet() {
        const list = $('music-queue-list');
        const lockRow = $('music-host-lock-row');
        const lockCheck = $('music-host-lock-check');
        if (lockRow) lockRow.classList.toggle('hidden', !isHost());
        if (lockCheck) lockCheck.checked = !!state.hostLock;
        if (!list) return;
        list.innerHTML = '';

        if (state.current) {
            const lbl = document.createElement('div');
            lbl.className = 'v31-room-sub';
            lbl.style.fontWeight = '700';
            lbl.textContent = 'Now Playing';
            list.appendChild(lbl);
            list.appendChild(buildTrackRow(state.current, {}));
        }

        const upLbl = document.createElement('div');
        upLbl.className = 'v31-room-sub';
        upLbl.style.fontWeight = '700';
        upLbl.style.marginTop = '4px';
        upLbl.textContent = `Up Next (${state.queue.length})`;
        list.appendChild(upLbl);

        if (state.queue.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'v31-empty-hint';
            empty.textContent = 'Queue is empty — tap Search to add songs.';
            list.appendChild(empty);
            return;
        }

        for (const item of state.queue) {
            list.appendChild(buildTrackRow(item, {
                onPrimary: () => {
                    haptic('light');
                    const s = getActiveSocket();
                    if (s) s.emit('music:control', { roomId: state.roomId, action: 'select_queue', uid: item.uid });
                    closeSheet($('music-queue-modal'));
                },
                onRemove: controlsLockedForMe() ? null : () => {
                    haptic('light');
                    const s = getActiveSocket();
                    if (s) s.emit('music:queue_remove', { roomId: state.roomId, uid: item.uid });
                }
            }));
        }
    }

    function renderRoomsSheet() {
        const list = $('music-rooms-list');
        if (!list) return;
        list.innerHTML = '';
        const rooms = state.rooms.length > 0 ? state.rooms : [{
            id: state.roomId,
            name: state.roomName,
            listenerCount: state.listenerCount,
            current: state.current,
            playing: state.playing,
            hostLock: state.hostLock
        }];

        for (const room of rooms) {
            const row = document.createElement('div');
            row.className = `v31-room-row${room.id === state.roomId ? ' is-active' : ''}`;

            const meta = document.createElement('div');
            meta.className = 'v31-room-meta';
            const nm = document.createElement('div');
            nm.className = 'v31-room-name';
            nm.textContent = room.name || 'Music Room';
            const sub = document.createElement('div');
            sub.className = 'v31-room-sub';
            sub.textContent = room.current ? `${room.playing ? 'Playing' : 'Paused'} · ${room.current.title}` : 'Empty queue';
            meta.appendChild(nm);
            meta.appendChild(sub);

            const right = document.createElement('div');
            right.className = 'v31-room-right';
            right.textContent = `${room.listenerCount || 0} live`;

            row.appendChild(meta);
            row.appendChild(right);
            row.addEventListener('click', () => {
                haptic('light');
                if (room.id !== state.roomId) joinMusicRoom(room.id);
                closeSheet($('music-rooms-modal'));
            });
            list.appendChild(row);
        }

        const delBtn = $('music-delete-room-btn');
        if (delBtn) delBtn.classList.toggle('hidden', !isHost() || state.roomId === DEFAULT_ROOM_ID);
    }

    async function runSearch(rawQuery) {
        const q = String(rawQuery || '').trim();
        const resEl = $('music-search-results');
        if (!resEl) return;
        if (q.length < 2) {
            resEl.innerHTML = '';
            const h = document.createElement('div');
            h.className = 'v31-empty-hint';
            h.textContent = 'Search any song or paste a YouTube link';
            resEl.appendChild(h);
            return;
        }

        resEl.innerHTML = '';
        const loading = document.createElement('div');
        loading.className = 'v31-empty-hint';
        loading.textContent = 'Searching YouTube...';
        resEl.appendChild(loading);

        try {
            const resp = await fetch(`/api/music/search?q=${encodeURIComponent(q)}`);
            const data = await resp.json();
            resEl.innerHTML = '';

            if (!resp.ok || !Array.isArray(data.tracks) || data.tracks.length === 0) {
                const msg = document.createElement('div');
                msg.className = 'v31-empty-hint';
                msg.textContent = data.error || 'No songs found — try another query or paste a YouTube link.';
                resEl.appendChild(msg);
                return;
            }

            const s = getActiveSocket();
            for (const track of data.tracks) {
                resEl.appendChild(buildTrackRow(track, {
                    onQueue: () => {
                        haptic('light');
                        if (s) s.emit('music:queue_add', { roomId: state.roomId, track });
                    },
                    onPrimary: () => {
                        haptic('medium');
                        if (s) s.emit('music:control', { roomId: state.roomId, action: 'play_now', track });
                        closeSheet($('music-search-modal'));
                    }
                }));
            }
        } catch (e) {
            resEl.innerHTML = '';
            const err = document.createElement('div');
            err.className = 'v31-empty-hint';
            err.textContent = 'Search failed — check connection or paste a YouTube link.';
            resEl.appendChild(err);
        }
    }

    function joinMusicRoom(roomId) {
        const s = getActiveSocket();
        if (!s) return;
        const me = getUserIdentity();
        s.emit('music:join', {
            roomId: roomId || DEFAULT_ROOM_ID,
            userName: me.name,
            avatar: me.avatar
        });
    }

    function bindSocketEvents() {
        const s = getActiveSocket();
        if (!s || state.socketBound) return;
        state.socketBound = true;

        s.on('music:state', (snap) => {
            if (!snap || typeof snap !== 'object') return;
            state.roomId = snap.roomId || DEFAULT_ROOM_ID;
            state.roomName = snap.name || 'Chill Lounge';
            state.hostUserId = snap.hostUserId || '';
            state.hostLock = !!snap.hostLock;
            state.current = snap.current || null;
            state.playing = !!snap.playing;
            state.positionSec = Number(snap.positionSec) || 0;
            state.serverTimeAtSync = Number(snap.serverTime) || Date.now();
            state.clockOffsetMs = state.serverTimeAtSync - Date.now();
            state.queue = Array.isArray(snap.queue) ? snap.queue : [];
            state.canPrev = !!snap.canPrev;
            state.listeners = Array.isArray(snap.listeners) ? snap.listeners : [];
            state.listenerCount = Number(snap.listenerCount) || state.listeners.length || 1;
            state.messages = Array.isArray(snap.messages) ? snap.messages : [];

            renderHeader();
            renderNowPlaying();
            renderMessages();
            renderQueueSheet();
            renderRoomsSheet();
            syncPlayerToState(false);
        });

        s.on('music:sync', (sync) => {
            if (!sync || sync.roomId !== state.roomId) return;
            state.playing = !!sync.playing;
            state.positionSec = Number(sync.positionSec) || 0;
            state.serverTimeAtSync = Number(sync.serverTime) || Date.now();
            state.clockOffsetMs = state.serverTimeAtSync - Date.now();
            renderHeader();
            renderNowPlaying();
            syncPlayerToState(false);
        });

        s.on('music:listeners', (payload) => {
            if (!payload || payload.roomId !== state.roomId) return;
            state.listeners = Array.isArray(payload.listeners) ? payload.listeners : [];
            state.listenerCount = Number(payload.listenerCount) || state.listeners.length || 1;
            renderHeader();
        });

        s.on('music:rooms', (payload) => {
            state.rooms = Array.isArray(payload?.rooms) ? payload.rooms : [];
            renderRoomsSheet();
        });

        const typingUsers = new Map();
        const typingTimers = new Map();

        function renderMusicTyping() {
            const box = $('music-typing-indicator');
            const txt = $('music-typing-text');
            if (!box || !txt) return;
            if (typingUsers.size === 0) {
                box.classList.add('hidden');
                return;
            }
            const names = Array.from(typingUsers.values());
            txt.textContent = names.length === 1
                ? `${names[0]} is typing...`
                : `${names[0]} & ${names.length - 1} other${names.length > 2 ? 's' : ''} typing...`;
            box.classList.remove('hidden');
        }

        function clearMusicTypingUser(uid) {
            if (!uid) return;
            typingUsers.delete(uid);
            const t = typingTimers.get(uid);
            if (t) { clearTimeout(t); typingTimers.delete(uid); }
            renderMusicTyping();
        }

        s.on('music:typing', (payload) => {
            if (!payload || payload.roomId !== state.roomId || !payload.userId) return;
            const myId = getMyUserId();
            if (myId && payload.userId === myId) return;
            if (!payload.isTyping) {
                clearMusicTypingUser(payload.userId);
                return;
            }
            const display = (typeof window.getDmDisplayName === 'function')
                ? window.getDmDisplayName(payload.userId, payload.name || 'Friend')
                : (payload.name || 'Friend');
            typingUsers.set(payload.userId, display);
            const prevTimer = typingTimers.get(payload.userId);
            if (prevTimer) clearTimeout(prevTimer);
            typingTimers.set(payload.userId, setTimeout(() => clearMusicTypingUser(payload.userId), 4500));
            renderMusicTyping();
        });

        s.on('music:message', (payload) => {
            if (payload && payload.message && payload.message.userId) {
                clearMusicTypingUser(payload.message.userId);
            }
            if (!payload || payload.roomId !== state.roomId || !payload.message) return;
            state.messages.push(payload.message);
            if (state.messages.length > 120) state.messages.shift();
            appendMessage(payload.message);
            if (typeof payload.message.text === 'string') {
                if (typeof window.triggerCuteEffectForText === 'function') {
                    window.triggerCuteEffectForText(payload.message.text);
                } else if (/theshmil|galliya|a+l+f+i+y+a+/i.test(payload.message.text) && typeof triggerKissAnimation === 'function') {
                    triggerKissAnimation();
                }
            }
        });

        s.on('music:reaction', (payload) => {
            if (!payload || payload.roomId !== state.roomId) return;
            spawnFloatingReaction(payload.kind || 'heart');
        });

        s.on('music:toast', (payload) => {
            if (payload && payload.message) notify(payload.message);
        });

        s.on('music:switch_room', (payload) => {
            if (payload && payload.roomId) joinMusicRoom(payload.roomId);
        });
    }

    function bindDomEvents() {
        const roomPill = $('music-live-pill');
        const searchOpen = $('music-search-open-btn');
        const queueOpen = $('music-queue-open-btn');
        const modeBtn = $('music-mode-btn');
        const tapOverlay = $('music-sync-tap-overlay');
        const playBtn = $('music-play-btn');
        const prevBtn = $('music-prev-btn');
        const nextBtn = $('music-next-btn');
        const seekBar = $('music-seek-bar');
        const chatForm = $('music-chat-form');
        const chatInput = $('music-chat-input');
        const stickerBtn = $('music-sticker-btn');
        const stickerPop = $('music-sticker-popover');
        const heartBtn = $('music-heart-btn');
        const searchInput = $('music-search-input');
        const searchForm = $('music-search-form');
        const createRoomBtn = $('music-create-room-btn');
        const createRoomInput = $('music-create-room-input');
        const copyInviteBtn = $('music-copy-invite-btn');
        const deleteRoomBtn = $('music-delete-room-btn');
        const hostLockCheck = $('music-host-lock-check');

        if (roomPill) {
            roomPill.addEventListener('click', () => {
                haptic('light');
                const s = getActiveSocket();
                if (s) s.emit('music:list');
                renderRoomsSheet();
                openSheet($('music-rooms-modal'));
            });
        }
        if (searchOpen) {
            searchOpen.addEventListener('click', () => {
                haptic('light');
                openSheet($('music-search-modal'));
                setTimeout(() => { if (searchInput) searchInput.focus(); }, 180);
            });
        }
        if (queueOpen) {
            queueOpen.addEventListener('click', () => {
                haptic('light');
                renderQueueSheet();
                openSheet($('music-queue-modal'));
            });
        }

        const chatStream = $('music-chat-stream');
        if (chatStream && typeof ResizeObserver === 'function') {
            const ro = new ResizeObserver(() => {
                const panel = $('music-tab-panel');
                if (panel && !panel.classList.contains('hidden')) {
                    chatStream.scrollTop = chatStream.scrollHeight;
                }
            });
            ro.observe(chatStream);
        }

        const closeSearch = $('close-music-search-btn');
        const closeQueue = $('close-music-queue-btn');
        const closeRooms = $('close-music-rooms-btn');
        if (closeSearch) closeSearch.addEventListener('click', () => closeSheet($('music-search-modal')));
        if (closeQueue) closeQueue.addEventListener('click', () => closeSheet($('music-queue-modal')));
        if (closeRooms) closeRooms.addEventListener('click', () => closeSheet($('music-rooms-modal')));
        ['music-search-modal', 'music-queue-modal', 'music-rooms-modal'].forEach((id) => {
            const modalEl = $(id);
            if (modalEl) {
                modalEl.addEventListener('click', (e) => {
                    if (e.target === modalEl) closeSheet(modalEl);
                });
            }
        });

        if (modeBtn) {
            modeBtn.addEventListener('click', () => {
                haptic('light');
                state.videoMode = !state.videoMode;
                renderNowPlaying();
                requestAnimationFrame(() => {
                    const hero = $('music-hero-stage');
                    if (hero && state.ytReady && state.ytPlayer && typeof state.ytPlayer.setSize === 'function') {
                        const rect = hero.getBoundingClientRect();
                        if (rect.width > 40 && rect.height > 40) {
                            try { state.ytPlayer.setSize(Math.round(rect.width), Math.round(rect.height)); } catch (e) { }
                        }
                    }
                });
            });
        }

        if (tapOverlay) {
            tapOverlay.addEventListener('click', () => {
                haptic('light');
                state.autoplayBlocked = false;
                renderAutoplayOverlay();
                if (state.ytReady && state.ytPlayer && state.current) {
                    try {
                        if (typeof state.ytPlayer.unMute === 'function') state.ytPlayer.unMute();
                        if (state.loadedVideoId !== state.current.videoId) {
                            state.loadedVideoId = state.current.videoId;
                            state.ytPlayer.loadVideoById({ videoId: state.current.videoId, startSeconds: Math.floor(getExpectedPos()) });
                        } else {
                            state.ytPlayer.seekTo(getExpectedPos(), true);
                            state.ytPlayer.playVideo();
                        }
                    } catch (e) { }
                }
            });
        }

        if (playBtn) {
            playBtn.addEventListener('click', () => {
                haptic('light');
                if (!state.current) {
                    openSheet($('music-search-modal'));
                    return;
                }
                const s = getActiveSocket();
                if (!s) return;
                if (controlsLockedForMe()) return notify('Host-only controls are on.');
                const action = state.playing ? 'pause' : 'play';
                const pos = state.ytReady ? getSafePlayerTime() : getExpectedPos();
                state.playing = (action === 'play');
                renderHeader();
                renderNowPlaying();
                s.emit('music:control', { roomId: state.roomId, action, positionSec: pos });
                if (state.ytReady && state.ytPlayer) {
                    state.isRemoteSync = true;
                    try {
                        if (action === 'play') {
                            if (typeof state.ytPlayer.unMute === 'function') state.ytPlayer.unMute();
                            if (state.loadedVideoId !== state.current.videoId) {
                                state.loadedVideoId = state.current.videoId;
                                state.ytPlayer.loadVideoById({ videoId: state.current.videoId, startSeconds: Math.floor(pos) });
                            } else {
                                state.ytPlayer.playVideo();
                            }
                            state.autoplayBlocked = false;
                            renderAutoplayOverlay();
                        } else {
                            state.ytPlayer.pauseVideo();
                        }
                    } catch (e) { }
                    setTimeout(() => { state.isRemoteSync = false; }, 350);
                }
            });
        }

        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                haptic('light');
                const s = getActiveSocket();
                if (s) s.emit('music:control', { roomId: state.roomId, action: 'prev' });
            });
        }
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                haptic('light');
                const s = getActiveSocket();
                if (s) s.emit('music:control', { roomId: state.roomId, action: 'next' });
            });
        }

        if (seekBar) {
            seekBar.addEventListener('input', () => {
                state.isSeeking = true;
                const val = Number(seekBar.value) || 0;
                const max = Number(seekBar.max) || 100;
                const pct = max > 0 ? Math.min(100, Math.max(0, (val / max) * 100)) : 0;
                seekBar.style.setProperty('--v31-prog', `${pct.toFixed(2)}%`);
                const curEl = $('music-time-cur');
                if (curEl) curEl.textContent = formatTime(val);
            });
            seekBar.addEventListener('change', () => {
                const pos = Number(seekBar.value) || 0;
                state.isSeeking = false;
                const s = getActiveSocket();
                if (s && !controlsLockedForMe()) {
                    s.emit('music:seek', { roomId: state.roomId, positionSec: pos });
                }
            });
        }

        if (chatForm && chatInput) {
            let isTypingEmitted = false;
            let typingStopTimer = null;

            const stopMusicTyping = () => {
                if (typingStopTimer) { clearTimeout(typingStopTimer); typingStopTimer = null; }
                if (!isTypingEmitted) return;
                isTypingEmitted = false;
                const s = getActiveSocket();
                if (s && state.roomId) s.emit('music:typing', { roomId: state.roomId, isTyping: false });
            };

            chatInput.addEventListener('input', () => {
                const s = getActiveSocket();
                if (!s || !state.roomId) return;
                if (!chatInput.value.trim()) {
                    stopMusicTyping();
                    return;
                }
                if (!isTypingEmitted) {
                    isTypingEmitted = true;
                    s.emit('music:typing', { roomId: state.roomId, isTyping: true });
                }
                if (typingStopTimer) clearTimeout(typingStopTimer);
                typingStopTimer = setTimeout(stopMusicTyping, 2200);
            });
            chatInput.addEventListener('blur', stopMusicTyping);

            chatForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const text = chatInput.value.trim();
                if (!text) return;
                const s = getActiveSocket();
                if (!s) return;
                haptic('light');
                stopMusicTyping();
                s.emit('music:chat', { roomId: state.roomId, text });
                chatInput.value = '';
                if (stickerPop) stickerPop.classList.add('hidden');
            });
        }

        if (stickerBtn && stickerPop) {
            stickerBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                haptic('light');
                renderStickerPopover();
                stickerPop.classList.toggle('hidden');
            });
            document.addEventListener('click', (e) => {
                if (!stickerPop.classList.contains('hidden') && !stickerPop.contains(e.target) && e.target !== stickerBtn) {
                    stickerPop.classList.add('hidden');
                }
            });
        }

        if (heartBtn) {
            let tapCount = 0;
            heartBtn.addEventListener('click', () => {
                haptic('light');
                tapCount++;
                const kinds = ['heart', 'heart', 'note', 'paw'];
                const kind = kinds[tapCount % kinds.length];
                const s = getActiveSocket();
                if (s) s.emit('music:reaction', { roomId: state.roomId, kind });
            });
        }

        if (searchForm && searchInput) {
            searchForm.addEventListener('submit', (e) => {
                e.preventDefault();
                clearTimeout(state.searchTimer);
                runSearch(searchInput.value);
            });
            searchInput.addEventListener('input', () => {
                clearTimeout(state.searchTimer);
                const val = searchInput.value.trim();
                if (val.length < 2) return;
                state.searchTimer = setTimeout(() => runSearch(val), 480);
            });
        }

        document.querySelectorAll('.v31-mood-chip').forEach((chip) => {
            chip.addEventListener('click', () => {
                haptic('light');
                const q = chip.getAttribute('data-q') || '';
                if (searchInput) searchInput.value = q;
                runSearch(q);
            });
        });

        if (createRoomBtn && createRoomInput) {
            createRoomBtn.addEventListener('click', () => {
                const name = createRoomInput.value.trim();
                if (name.length < 2) return notify('Pick a room name');
                const s = getActiveSocket();
                const me = getUserIdentity();
                if (s) s.emit('music:create', { name, userName: me.name, avatar: me.avatar });
                createRoomInput.value = '';
                closeSheet($('music-rooms-modal'));
            });
        }

        if (copyInviteBtn) {
            copyInviteBtn.addEventListener('click', async () => {
                const url = `${window.location.origin}/?music=${encodeURIComponent(state.roomId)}`;
                try {
                    await navigator.clipboard.writeText(url);
                    notify('Music room link copied');
                } catch (e) {
                    notify(url);
                }
            });
        }

        if (deleteRoomBtn) {
            deleteRoomBtn.addEventListener('click', () => {
                const s = getActiveSocket();
                if (s && isHost() && state.roomId !== DEFAULT_ROOM_ID) {
                    s.emit('music:delete', { roomId: state.roomId });
                    closeSheet($('music-rooms-modal'));
                }
            });
        }

        if (hostLockCheck) {
            hostLockCheck.addEventListener('change', () => {
                const s = getActiveSocket();
                if (s && isHost()) {
                    s.emit('music:toggle_lock', { roomId: state.roomId, hostLock: hostLockCheck.checked });
                }
            });
        }
    }

    let hiddenSinceMs = 0;

    function destroyIdleYouTubePlayer() {
        if (!state.ytPlayer) return;
        try {
            if (typeof state.ytPlayer.destroy === 'function') state.ytPlayer.destroy();
        } catch (e) { }
        state.ytPlayer = null;
        state.ytReady = false;
        state.loadedVideoId = '';
        // Re-ensure mount element exists inside .v31-yt-layer
        const layer = document.querySelector('.v31-yt-layer');
        if (layer && !$('music-yt-player')) {
            const mount = document.createElement('div');
            mount.id = 'music-yt-player';
            layer.appendChild(mount);
        }
    }

    function startProgressLoop() {
        if (state.progressTimer) return;
        state.progressTimer = setInterval(() => {
            const panel = $('music-tab-panel');
            const visible = !document.hidden && panel && !panel.classList.contains('hidden');

            // Free 60-120MB YouTube iframe RAM if user leaves Music tab paused for 60s+ (huge win on 4GB phones)
            if (!visible && !state.playing) {
                if (!hiddenSinceMs) hiddenSinceMs = Date.now();
                else if (state.ytPlayer && Date.now() - hiddenSinceMs > 60000) {
                    destroyIdleYouTubePlayer();
                }
                return;
            }
            hiddenSinceMs = 0;

            if (visible) renderProgress();

            // Periodic drift correction while playing
            const now = Date.now();
            if (state.playing && state.ytReady && state.ytPlayer && now - state.lastDriftCheckMs > 2500) {
                state.lastDriftCheckMs = now;
                const ytState = typeof state.ytPlayer.getPlayerState === 'function' ? state.ytPlayer.getPlayerState() : -1;
                if (ytState === 1) {
                    const expected = getExpectedPos();
                    const actual = getSafePlayerTime();
                    if (Math.abs(actual - expected) > 2.2) {
                        state.isRemoteSync = true;
                        try { state.ytPlayer.seekTo(expected, true); } catch (e) { }
                        setTimeout(() => { state.isRemoteSync = false; }, 350);
                    }
                }
            }
        }, 750);
    }

    window.initKittMusicLounge = function initKittMusicLounge() {
        hiddenSinceMs = 0;
        if (!state.initialized) {
            state.initialized = true;
            bindDomEvents();
            startProgressLoop();
        }
        bindSocketEvents();
        ensureYouTubeApi();
        joinMusicRoom(state.roomId || DEFAULT_ROOM_ID);
    };

    // Deep link ?music=<roomId>
    window.addEventListener('load', () => {
        if (state.deepLinkHandled) return;
        try {
            const params = new URLSearchParams(window.location.search);
            const roomParam = params.get('music');
            if (roomParam && /^[a-zA-Z0-9_-]{2,40}$/.test(roomParam)) {
                state.deepLinkHandled = true;
                state.roomId = roomParam;
                setTimeout(() => {
                    if (typeof switchLobbyTab === 'function') switchLobbyTab('music');
                }, 900);
            }
        } catch (e) { }
    });
})();
