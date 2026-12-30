// ==========================================
// KittChat v17 — Modular Upgrades Pack
// Account Transfer Code, Photo Lightbox Zoom/Swipe,
// Voice Speed Memory, Group Seen Mini Avatars, 5-Letter Word Guess
// ==========================================
(function initKittChatV17() {
    'use strict';

    // ---------------------------------------------------------
    // 1. Account Transfer / Recovery Code (Single-use, 15m TTL)
    // ---------------------------------------------------------
    const transferModal = document.getElementById('transfer-code-modal');
    const openTransferBtn = document.getElementById('btn-transfer-account');
    const loginTransferBtn = document.getElementById('login-transfer-btn');
    const closeTransferBtn = document.getElementById('close-transfer-modal-btn');
    const tabGen = document.getElementById('transfer-tab-gen');
    const tabClaim = document.getElementById('transfer-tab-claim');
    const panelGen = document.getElementById('transfer-panel-gen');
    const panelClaim = document.getElementById('transfer-panel-claim');
    const btnGenCode = document.getElementById('btn-gen-transfer-code');
    const codeDisplay = document.getElementById('transfer-code-display');
    const codeValEl = document.getElementById('transfer-code-value');
    const codeTimerEl = document.getElementById('transfer-code-timer');
    const btnCopyCode = document.getElementById('btn-copy-transfer-code');
    const claimInput = document.getElementById('transfer-claim-input');
    const btnClaimCode = document.getElementById('btn-claim-transfer-code');
    let timerIv = null;

    function switchTransferTab(mode) {
        const isGen = mode === 'gen';
        if (tabGen) {
            tabGen.classList.toggle('active', isGen);
            tabGen.setAttribute('aria-selected', String(isGen));
        }
        if (tabClaim) {
            tabClaim.classList.toggle('active', !isGen);
            tabClaim.setAttribute('aria-selected', String(!isGen));
        }
        if (panelGen) panelGen.classList.toggle('hidden', !isGen);
        if (panelClaim) panelClaim.classList.toggle('hidden', isGen);
    }

    function stopTimer() {
        if (timerIv) { clearInterval(timerIv); timerIv = null; }
    }

    function startCountdown(expiresAt) {
        stopTimer();
        const tick = () => {
            const left = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
            const m = Math.floor(left / 60);
            const s = String(left % 60).padStart(2, '0');
            if (codeTimerEl) codeTimerEl.textContent = left > 0 ? `Expires in ${m}:${s}` : 'Expired';
            if (left <= 0) stopTimer();
        };
        tick();
        timerIv = setInterval(tick, 1000);
    }

    function openTransfer(mode = 'gen') {
        if (!transferModal) return;
        switchTransferTab(mode);
        if (typeof openModalAnimated === 'function') openModalAnimated(transferModal);
        else transferModal.classList.remove('hidden');
    }

    function closeTransfer() {
        stopTimer();
        if (!transferModal) return;
        if (typeof closeModalAnimated === 'function') closeModalAnimated(transferModal);
        else transferModal.classList.add('hidden');
    }

    if (openTransferBtn) openTransferBtn.addEventListener('click', () => openTransfer('gen'));
    if (loginTransferBtn) loginTransferBtn.addEventListener('click', () => openTransfer('claim'));
    if (closeTransferBtn) closeTransferBtn.addEventListener('click', closeTransfer);
    if (transferModal) transferModal.addEventListener('click', (e) => { if (e.target === transferModal) closeTransfer(); });
    if (tabGen) tabGen.addEventListener('click', () => switchTransferTab('gen'));
    if (tabClaim) tabClaim.addEventListener('click', () => switchTransferTab('claim'));

    if (btnGenCode) {
        btnGenCode.addEventListener('click', async () => {
            const userId = (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || '';
            const authToken = localStorage.getItem('chitchat_auth_token') || '';
            if (!userId || !authToken) {
                showToast('Sign in first', { type: 'error' });
                return;
            }
            btnGenCode.disabled = true;
            try {
                const res = await fetch('/api/account/transfer/create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId, authToken })
                });
                const data = await res.json();
                if (!res.ok || !data.ok) throw new Error(data.error || 'Could not generate code');
                if (codeValEl) codeValEl.textContent = data.code;
                if (codeDisplay) codeDisplay.classList.remove('hidden');
                startCountdown(data.expiresAt);
                showToast('Code ready', { type: 'success' });
            } catch (err) {
                showToast(err.message || 'Failed', { type: 'error' });
            } finally {
                btnGenCode.disabled = false;
            }
        });
    }

    if (btnCopyCode) {
        btnCopyCode.addEventListener('click', async () => {
            const val = (codeValEl && codeValEl.textContent || '').trim();
            if (!val) return;
            try {
                await navigator.clipboard.writeText(val);
                showToast('Copied', { type: 'success' });
            } catch (e) {
                showToast('Copy failed', { type: 'error' });
            }
        });
    }

    if (btnClaimCode && claimInput) {
        btnClaimCode.addEventListener('click', async () => {
            const code = claimInput.value.trim();
            if (code.replace(/[^a-zA-Z0-9]/g, '').length !== 8) {
                showToast('Enter 8-character code', { type: 'error' });
                return;
            }
            btnClaimCode.disabled = true;
            try {
                const res = await fetch('/api/account/transfer/claim', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ code })
                });
                const data = await res.json();
                if (!res.ok || !data.ok || !data.user || !data.authToken) {
                    throw new Error(data.error || 'Invalid or expired code');
                }
                localStorage.setItem('chitchat_user_id', data.user.id);
                localStorage.setItem('chitchat_auth_token', data.authToken);
                localStorage.setItem('chitchat_user', JSON.stringify(data.user));
                showToast('Account restored', { type: 'success' });
                setTimeout(() => window.location.reload(), 450);
            } catch (err) {
                showToast(err.message || 'Transfer failed', { type: 'error' });
            } finally {
                btnClaimCode.disabled = false;
            }
        });
    }

    // ---------------------------------------------------------
    // 2. Photo Lightbox Zoom (Double-Tap / Pinch) & Swipe-Down Dismiss
    // ---------------------------------------------------------
    const lightboxEl = document.getElementById('lightbox');
    const lightboxImgEl = document.getElementById('lightbox-img');
    const imgWrap = lightboxEl ? lightboxEl.querySelector('.lightbox-img-wrap') : null;
    if (lightboxEl && lightboxImgEl && imgWrap) {
        let scale = 1, panX = 0, panY = 0;
        let lastTap = 0;
        let pinchStartDist = 0, pinchStartScale = 1;
        let dragStartX = 0, dragStartY = 0, dragBaseX = 0, dragBaseY = 0, dragging = false;

        const applyTransform = () => {
            lightboxImgEl.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
            imgWrap.classList.toggle('is-zoomed', scale > 1.05);
        };
        const resetZoom = () => {
            scale = 1; panX = 0; panY = 0;
            lightboxImgEl.style.transition = 'transform 0.18s ease';
            applyTransform();
            setTimeout(() => { lightboxImgEl.style.transition = ''; }, 190);
        };
        window.__resetLightboxZoom = resetZoom;

        const dist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

        lightboxImgEl.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            if (scale > 1.2) resetZoom();
            else { scale = 2.25; panX = 0; panY = 0; lightboxImgEl.style.transition = 'transform 0.2s ease'; applyTransform(); }
        });

        imgWrap.addEventListener('touchstart', (e) => {
            if (lightboxImgEl.classList.contains('hidden')) return;
            if (e.touches.length === 2) {
                pinchStartDist = dist(e.touches[0], e.touches[1]);
                pinchStartScale = scale;
                dragging = false;
            } else if (e.touches.length === 1) {
                const now = Date.now();
                if (now - lastTap < 280) {
                    if (scale > 1.2) resetZoom();
                    else { scale = 2.25; panX = 0; panY = 0; applyTransform(); }
                    lastTap = 0;
                    return;
                }
                lastTap = now;
                dragStartX = e.touches[0].clientX;
                dragStartY = e.touches[0].clientY;
                dragBaseX = panX;
                dragBaseY = panY;
                dragging = true;
            }
        }, { passive: true });

        imgWrap.addEventListener('touchmove', (e) => {
            if (lightboxImgEl.classList.contains('hidden')) return;
            if (e.touches.length === 2 && pinchStartDist > 0) {
                scale = Math.max(1, Math.min(3, pinchStartScale * (dist(e.touches[0], e.touches[1]) / pinchStartDist)));
                if (scale === 1) { panX = 0; panY = 0; }
                applyTransform();
            } else if (dragging && e.touches.length === 1) {
                const dx = e.touches[0].clientX - dragStartX;
                const dy = e.touches[0].clientY - dragStartY;
                if (scale > 1.05) {
                    panX = dragBaseX + dx;
                    panY = dragBaseY + dy;
                    applyTransform();
                } else if (dy > 0) {
                    panY = dy;
                    lightboxEl.style.opacity = String(Math.max(0.45, 1 - dy / 340));
                    applyTransform();
                }
            }
        }, { passive: true });

        imgWrap.addEventListener('touchend', () => {
            if (scale <= 1.05 && panY > 110) {
                lightboxEl.style.opacity = '';
                resetZoom();
                if (typeof closeLightbox === 'function') closeLightbox();
                return;
            }
            lightboxEl.style.opacity = '';
            if (scale <= 1.05) resetZoom();
            dragging = false;
            pinchStartDist = 0;
        });

        const obs = new MutationObserver(() => {
            if (lightboxEl.classList.contains('hidden')) resetZoom();
        });
        obs.observe(lightboxEl, { attributes: true, attributeFilter: ['class'] });
    }

    // ---------------------------------------------------------
    // 3. Voice Note Playback Speed Memory (1x / 1.5x / 2x)
    // ---------------------------------------------------------
    const VOICE_SPEED_KEY = 'kittchat_voice_speed';
    function getSavedVoiceSpeed() {
        const s = parseFloat(localStorage.getItem(VOICE_SPEED_KEY) || '1');
        return [1, 1.5, 2].includes(s) ? s : 1;
    }
    function syncAllSpeedButtons(speed) {
        document.querySelectorAll('.audio-speed-btn').forEach(btn => {
            btn.dataset.speed = String(speed);
            btn.textContent = `${speed}x`;
        });
    }
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('.audio-speed-btn');
        if (!btn) return;
        setTimeout(() => {
            const next = parseFloat(btn.dataset.speed || '1');
            if ([1, 1.5, 2].includes(next)) {
                localStorage.setItem(VOICE_SPEED_KEY, String(next));
                syncAllSpeedButtons(next);
            }
        }, 0);
    });
    const msgContainer = document.getElementById('messages');
    if (msgContainer) {
        const speedObs = new MutationObserver((muts) => {
            let speed = null;
            for (const m of muts) {
                for (const n of m.addedNodes) {
                    if (n.nodeType !== 1) continue;
                    const btns = n.matches?.('.audio-speed-btn') ? [n] : n.querySelectorAll?.('.audio-speed-btn');
                    if (btns && btns.length) {
                        if (speed === null) speed = getSavedVoiceSpeed();
                        btns.forEach(btn => {
                            btn.dataset.speed = String(speed);
                            btn.textContent = `${speed}x`;
                        });
                    }
                }
            }
        });
        speedObs.observe(msgContainer, { childList: true });
    }
    syncAllSpeedButtons(getSavedVoiceSpeed());

    // ---------------------------------------------------------
    // 4. Group "Seen" Mini Avatars
    // ---------------------------------------------------------
    function sanitizeSeenAvatar(src) {
        const s = String(src || '');
        if (/^\/(avatars|stickers|icon)/.test(s) || /^https?:\/\//i.test(s) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(s)) return s;
        return '/avatars/cat-mint.png';
    }
    window.__renderSeenAvatars = function (payload) {
        if (!payload || !Array.isArray(payload.msgIds) || !payload.msgIds.length) return;
        const myId = (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || '';
        if (payload.readerId && payload.readerId === myId) return;
        const lastId = String(payload.msgIds[payload.msgIds.length - 1] || '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!lastId) return;
        const li = document.getElementById(`msg-${lastId}`) || document.getElementById(lastId);
        if (!li || !li.classList.contains('my-message')) return;
        const readerKey = String(payload.readerId || payload.reader || 'u').replace(/[^a-zA-Z0-9_-]/g, '');
        // Move reader's mini dot off earlier messages
        document.querySelectorAll(`.seen-avatar-dot[data-reader="${readerKey}"]`).forEach(el => {
            const parent = el.parentElement;
            el.remove();
            if (parent && !parent.children.length) parent.remove();
        });
        let strip = li.querySelector('.seen-avatar-strip');
        if (!strip) {
            strip = document.createElement('div');
            strip.className = 'seen-avatar-strip';
            li.appendChild(strip);
        }
        if (strip.children.length >= 5) return;
        const img = document.createElement('img');
        img.className = 'seen-avatar-dot';
        img.dataset.reader = readerKey;
        img.src = sanitizeSeenAvatar(payload.readerAvatar);
        img.alt = payload.reader ? `Seen by ${payload.reader}` : 'Seen';
        img.title = img.alt;
        strip.appendChild(img);
    };

    // ---------------------------------------------------------
    // 5. 5-Letter Word Guess ("WORD") Game inside Play AI
    // ---------------------------------------------------------
    const WORDS = [
        'KITTY','WHISK','PURRS','PAWNS','MEOWS','TABBY','FLUFF','LATTE','YARNS','CLAWS',
        'APPLE','BEACH','BERRY','BLEND','BLINK','BLOOM','BRAIN','BREAD','BRISK','CANDY',
        'CHARM','CHASE','CHESS','CHILL','CHIPS','CLOUD','COAST','COLOR','CORAL','CRAFT',
        'CRISP','CROWN','DANCE','DREAM','DRIFT','EARTH','EMBER','ENJOY','FABLE','FLAME',
        'FLASH','FLOAT','FLORA','FOCUS','FRESH','FROST','FRUIT','GAMES','GHOST','GLADE',
        'GLASS','GLEAM','GLOBE','GRACE','GRAPE','GREEN','HAPPY','HEART','HONEY','IMAGE',
        'JELLY','JUICE','KNACK','LAUGH','LEMON','LIGHT','LILAC','LOTUS','LUCKY','MAGIC',
        'MANGO','MAPLE','MATCH','MELON','MINTY','MOCHA','MOODS','MUSIC','NIGHT','NOBLE',
        'OCEAN','OLIVE','ORBIT','PAINT','PANDA','PARTY','PEACH','PEARL','PETAL','PIANO',
        'PIXEL','PLANT','PLUSH','PRISM','PULSE','QUIET','QUILT','RAINY','RELAX','RIVER',
        'ROBIN','ROBOT','ROYAL','SHADE','SHINE','SILLY','SLEEP','SMILE','SNACK','SOLAR',
        'SPARK','SPICE','SPOON','STACK','STAGE','STARS','STEAM','STONE','STORM','STORY',
        'SUGAR','SUNNY','SWEET','SWING','TABLE','TASTE','TIGER','TOAST','TOKEN','TRAIL',
        'TREAT','TULIP','URBAN','VIBES','VIDEO','VIVID','WATER','WHALE','WHEAT','WORLD',
        'WRITE','YUMMY','ZEBRA','AUDIO','BASIC','BRAVE','CLEAN','COMFY','CRANE','FRAME',
        'GIANT','HUMOR','IDEAL','LAPEL','LEAFY','LEVEL','LOGIC','LUNAR','METAL','MIRTH',
        'NORTH','NOVEL','OASIS','OPERA','PAPER','PAUSE','PHONE','PILOT','PLAZA','POEMS'
    ].filter(w => /^[A-Z]{5}$/.test(w));
    const BEST_WORD_KEY = 'kittchat_word_best';
    const KB_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', '>ZXCVBNM<'];

    const ws = {
        target: WORDS[0],
        guesses: [],
        current: '',
        phase: 'playing',
        keyState: {},
        best: parseInt(localStorage.getItem(BEST_WORD_KEY) || '0', 10) || 0,
        bound: false
    };

    function pickWord() {
        return WORDS[Math.floor(Math.random() * WORDS.length)];
    }

    function evaluateGuess(guess, target) {
        const res = Array(5).fill('absent');
        const remain = target.split('');
        for (let i = 0; i < 5; i++) {
            if (guess[i] === target[i]) {
                res[i] = 'correct';
                remain[i] = null;
            }
        }
        for (let i = 0; i < 5; i++) {
            if (res[i] !== 'correct') {
                const idx = remain.indexOf(guess[i]);
                if (idx !== -1) {
                    res[i] = 'present';
                    remain[idx] = null;
                }
            }
        }
        return res;
    }

    function renderWordGame() {
        const grid = document.getElementById('arcade-word-grid');
        const kb = document.getElementById('arcade-word-kb');
        const status = document.getElementById('play-ai-status');
        if (!grid || !kb) return;

        let html = '';
        for (let r = 0; r < 6; r++) {
            const g = ws.guesses[r];
            const evals = g ? evaluateGuess(g, ws.target) : null;
            for (let c = 0; c < 5; c++) {
                let ch = '';
                const cls = ['word-tile'];
                if (g) {
                    ch = g[c];
                    cls.push(evals[c]);
                } else if (r === ws.guesses.length && c < ws.current.length) {
                    ch = ws.current[c];
                    cls.push('filled');
                }
                html += `<div class="${cls.join(' ')}" role="gridcell">${ch}</div>`;
            }
        }
        grid.innerHTML = html;

        kb.innerHTML = KB_ROWS.map(row => `<div class="word-kb-row">${row.split('').map(k => {
            const isEnter = k === '>';
            const isDel = k === '<';
            const st = (!isEnter && !isDel && ws.keyState[k]) ? ` ${ws.keyState[k]}` : '';
            const label = isEnter ? 'GO' : (isDel ? '⌫' : k);
            const val = isEnter ? 'ENTER' : (isDel ? 'DEL' : k);
            const wide = (isEnter || isDel) ? ' wide' : '';
            return `<button type="button" class="word-key${wide}${st}" data-wk="${val}" aria-label="${val}">${label}</button>`;
        }).join('')}</div>`).join('');

        if (status) {
            if (ws.phase === 'won') status.textContent = `Won ${ws.guesses.length}/6`;
            else if (ws.phase === 'lost') status.textContent = ws.target;
            else status.textContent = `${ws.guesses.length}/6`;
        }
    }

    function handleWordKey(k) {
        if (ws.phase !== 'playing') return;
        if (k === 'DEL' || k === 'BACKSPACE') {
            ws.current = ws.current.slice(0, -1);
            renderWordGame();
            return;
        }
        if (k === 'ENTER') {
            if (ws.current.length !== 5) {
                showToast('5 letters needed', { type: 'info', sound: false });
                return;
            }
            const g = ws.current;
            const evals = evaluateGuess(g, ws.target);
            const rank = { absent: 1, present: 2, correct: 3 };
            for (let i = 0; i < 5; i++) {
                const ch = g[i];
                if (!ws.keyState[ch] || rank[evals[i]] > rank[ws.keyState[ch]]) {
                    ws.keyState[ch] = evals[i];
                }
            }
            ws.guesses.push(g);
            ws.current = '';
            if (g === ws.target) {
                ws.phase = 'won';
                const score = (7 - ws.guesses.length) * 100;
                if (score > ws.best) {
                    ws.best = score;
                    localStorage.setItem(BEST_WORD_KEY, String(score));
                }
                if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('word', score);
                try { if (typeof playUiSound === 'function') playUiSound('celebrate'); } catch (e) { }
                showToast(`+${score} pts`, { type: 'success' });
            } else if (ws.guesses.length >= 6) {
                ws.phase = 'lost';
                showToast(ws.target, { type: 'error' });
            } else {
                try { if (typeof playUiSound === 'function') playUiSound('tap'); } catch (e) { }
            }
            renderWordGame();
            return;
        }
        if (/^[A-Z]$/.test(k) && ws.current.length < 5) {
            ws.current += k;
            renderWordGame();
        }
    }

    function resetWordGuessGame() {
        ws.target = pickWord();
        ws.guesses = [];
        ws.current = '';
        ws.phase = 'playing';
        ws.keyState = {};
        renderWordGame();
    }

    function initWordGuessGame() {
        if (!ws.bound) {
            ws.bound = true;
            ws.target = pickWord();
            const kb = document.getElementById('arcade-word-kb');
            if (kb) {
                kb.addEventListener('click', (e) => {
                    const btn = e.target.closest('.word-key');
                    if (btn) handleWordKey(btn.dataset.wk || '');
                });
            }
            document.addEventListener('keydown', (e) => {
                const view = document.getElementById('arcade-word-view');
                if (!view || view.classList.contains('hidden')) return;
                const tag = (document.activeElement && document.activeElement.tagName) || '';
                if (tag === 'INPUT' || tag === 'TEXTAREA') return;
                if (e.ctrlKey || e.metaKey || e.altKey) return;
                const key = e.key.toUpperCase();
                if (key === 'ENTER' || key === 'BACKSPACE' || /^[A-Z]$/.test(key)) {
                    handleWordKey(key);
                }
            });
        }
        renderWordGame();
    }

    window.initWordGuessGame = initWordGuessGame;
    window.resetWordGuessGame = resetWordGuessGame;

    // ---------------------------------------------------------
    // 6. Room Cat Avatar Picker inside #create-room-modal
    // ---------------------------------------------------------
    const roomAvPicker = document.getElementById('room-avatar-picker');
    if (roomAvPicker) {
        roomAvPicker.addEventListener('click', (e) => {
            const btn = e.target.closest('.room-av-opt');
            if (!btn) return;
            roomAvPicker.querySelectorAll('.room-av-opt').forEach(b => b.classList.toggle('active', b === btn));
            if (typeof hapticFeedback === 'function') hapticFeedback('light');
        });
    }

    // ---------------------------------------------------------
    // 7. Reaction Dash ("DASH") 15-Second Speed Tap Arcade Game
    // ---------------------------------------------------------
    const DASH_AVATARS = [
        '/avatars/cat-mint.png', '/avatars/cat-butter.png', '/avatars/cat-rose.png', '/avatars/cat-sky.png',
        '/avatars/cat-lavender.png', '/avatars/cat-peach.png', '/avatars/cat-blush.png', '/avatars/cat-slate.png'
    ];
    const BEST_DASH_KEY = 'kittchat_dash_best';
    const ds = {
        phase: 'idle',
        score: 0,
        leftSec: 15,
        best: parseInt(localStorage.getItem(BEST_DASH_KEY) || '0', 10) || 0,
        timer: null,
        bound: false
    };

    function moveDashTarget() {
        const arena = document.getElementById('arcade-dash-arena');
        const target = document.getElementById('dash-target-btn');
        if (!arena || !target) return;
        const size = 56;
        const maxX = Math.max(8, arena.clientWidth - size - 8);
        const maxY = Math.max(8, arena.clientHeight - size - 8);
        const x = 4 + Math.floor(Math.random() * maxX);
        const y = 4 + Math.floor(Math.random() * maxY);
        const img = target.querySelector('img');
        if (img) img.src = DASH_AVATARS[Math.floor(Math.random() * DASH_AVATARS.length)];
        target.style.left = `${x}px`;
        target.style.top = `${y}px`;
    }

    function updateDashStatus() {
        const st = document.getElementById('play-ai-status');
        if (!st) return;
        if (ds.phase === 'playing') st.textContent = `${ds.score} · ${ds.leftSec}s`;
        else if (ds.phase === 'over') st.textContent = `${ds.score} pts`;
        else st.textContent = ds.best > 0 ? `Best ${ds.best}` : '15s';
    }

    function finishDashGame() {
        ds.phase = 'over';
        if (ds.timer) { clearInterval(ds.timer); ds.timer = null; }
        const startBtn = document.getElementById('dash-start-btn');
        const target = document.getElementById('dash-target-btn');
        if (target) target.classList.add('hidden');
        if (startBtn) {
            startBtn.textContent = 'Play Again';
            startBtn.classList.remove('hidden');
        }
        if (ds.score > ds.best) {
            ds.best = ds.score;
            localStorage.setItem(BEST_DASH_KEY, String(ds.score));
        }
        if (ds.score > 0 && typeof window.__submitArcadeScore === 'function') {
            window.__submitArcadeScore('dash', ds.score);
        }
        try { if (typeof playUiSound === 'function') playUiSound('celebrate'); } catch (e) { }
        showToast(`${ds.score} taps`, { type: 'success' });
        updateDashStatus();
    }

    function startDashGame() {
        if (ds.timer) { clearInterval(ds.timer); ds.timer = null; }
        ds.phase = 'playing';
        ds.score = 0;
        ds.leftSec = 15;
        const startBtn = document.getElementById('dash-start-btn');
        const target = document.getElementById('dash-target-btn');
        if (startBtn) startBtn.classList.add('hidden');
        if (target) {
            target.classList.remove('hidden');
            moveDashTarget();
        }
        updateDashStatus();
        ds.timer = setInterval(() => {
            ds.leftSec--;
            if (ds.leftSec <= 0) finishDashGame();
            else updateDashStatus();
        }, 1000);
    }

    function resetReactionDashGame() {
        if (ds.timer) { clearInterval(ds.timer); ds.timer = null; }
        ds.phase = 'idle';
        ds.score = 0;
        ds.leftSec = 15;
        const startBtn = document.getElementById('dash-start-btn');
        const target = document.getElementById('dash-target-btn');
        if (target) target.classList.add('hidden');
        if (startBtn) {
            startBtn.textContent = 'Start 15s';
            startBtn.classList.remove('hidden');
        }
        updateDashStatus();
    }

    function initReactionDashGame() {
        if (!ds.bound) {
            ds.bound = true;
            const startBtn = document.getElementById('dash-start-btn');
            const target = document.getElementById('dash-target-btn');
            if (startBtn) startBtn.addEventListener('click', startDashGame);
            if (target) {
                target.addEventListener('pointerdown', (e) => {
                    if (ds.phase !== 'playing') return;
                    e.preventDefault();
                    ds.score++;
                    if (typeof hapticFeedback === 'function') hapticFeedback('light');
                    try { if (typeof playUiSound === 'function') playUiSound('pop'); } catch (err) { }
                    moveDashTarget();
                    updateDashStatus();
                });
            }
        }
        updateDashStatus();
    }

    window.initReactionDashGame = initReactionDashGame;
    window.resetReactionDashGame = resetReactionDashGame;

    // ---------------------------------------------------------
    // 8. Stroop Color Tap ("TINT") — 20s Ink-Match Arcade Game
    // ---------------------------------------------------------
    const TINT_COLORS = [
        { key: 'mint', label: 'MINT', hex: '#10b981' },
        { key: 'rose', label: 'ROSE', hex: '#f43f5e' },
        { key: 'sky', label: 'SKY', hex: '#0ea5e9' },
        { key: 'amber', label: 'AMBER', hex: '#f59e0b' },
        { key: 'plum', label: 'PLUM', hex: '#8b5cf6' }
    ];
    const BEST_TINT_KEY = 'kittchat_tint_best';
    const ts = {
        phase: 'idle',
        score: 0,
        streak: 0,
        leftSec: 20,
        best: parseInt(localStorage.getItem(BEST_TINT_KEY) || '0', 10) || 0,
        answerKey: '',
        timer: null,
        bound: false
    };

    function updateTintStatus() {
        const st = document.getElementById('play-ai-status');
        if (!st) return;
        if (ts.phase === 'playing') st.textContent = `${ts.score} · ${ts.leftSec}s`;
        else if (ts.phase === 'over') st.textContent = `${ts.score} pts`;
        else st.textContent = ts.best > 0 ? `Best ${ts.best}` : '20s';
    }

    function nextTintPrompt() {
        const wordEl = document.getElementById('tint-word');
        if (!wordEl) return;
        const wordItem = TINT_COLORS[Math.floor(Math.random() * TINT_COLORS.length)];
        let inkChoices = TINT_COLORS.filter(c => c.key !== wordItem.key);
        const inkItem = inkChoices[Math.floor(Math.random() * inkChoices.length)];
        ts.answerKey = inkItem.key;
        wordEl.textContent = wordItem.label;
        wordEl.style.color = inkItem.hex;
    }

    function finishTintGame() {
        ts.phase = 'over';
        if (ts.timer) { clearInterval(ts.timer); ts.timer = null; }
        const startBtn = document.getElementById('tint-start-btn');
        const opts = document.getElementById('tint-options');
        const wordEl = document.getElementById('tint-word');
        if (opts) opts.classList.add('hidden');
        if (wordEl) { wordEl.textContent = `${ts.score}`; wordEl.style.color = 'var(--accent)'; }
        if (startBtn) { startBtn.textContent = 'Play Again'; startBtn.classList.remove('hidden'); }
        if (ts.score > ts.best) {
            ts.best = ts.score;
            localStorage.setItem(BEST_TINT_KEY, String(ts.score));
        }
        if (ts.score > 0 && typeof window.__submitArcadeScore === 'function') {
            window.__submitArcadeScore('tint', ts.score);
        }
        try { if (typeof playUiSound === 'function') playUiSound('celebrate'); } catch (e) { }
        showToast(`${ts.score} pts`, { type: 'success' });
        updateTintStatus();
    }

    function startTintGame() {
        if (ts.timer) { clearInterval(ts.timer); ts.timer = null; }
        ts.phase = 'playing';
        ts.score = 0;
        ts.streak = 0;
        ts.leftSec = 20;
        const startBtn = document.getElementById('tint-start-btn');
        const opts = document.getElementById('tint-options');
        if (startBtn) startBtn.classList.add('hidden');
        if (opts) opts.classList.remove('hidden');
        nextTintPrompt();
        updateTintStatus();
        ts.timer = setInterval(() => {
            ts.leftSec--;
            if (ts.leftSec <= 0) finishTintGame();
            else updateTintStatus();
        }, 1000);
    }

    function resetTintGame() {
        if (ts.timer) { clearInterval(ts.timer); ts.timer = null; }
        ts.phase = 'idle';
        ts.score = 0;
        ts.streak = 0;
        ts.leftSec = 20;
        const startBtn = document.getElementById('tint-start-btn');
        const opts = document.getElementById('tint-options');
        const wordEl = document.getElementById('tint-word');
        if (opts) opts.classList.add('hidden');
        if (wordEl) { wordEl.textContent = 'INK'; wordEl.style.color = '#10b981'; }
        if (startBtn) { startBtn.textContent = 'Start 20s'; startBtn.classList.remove('hidden'); }
        updateTintStatus();
    }

    function initTintGame() {
        if (!ts.bound) {
            ts.bound = true;
            const startBtn = document.getElementById('tint-start-btn');
            const opts = document.getElementById('tint-options');
            if (startBtn) startBtn.addEventListener('click', startTintGame);
            if (opts) {
                opts.addEventListener('pointerdown', (e) => {
                    const btn = e.target.closest('.tint-opt-btn');
                    if (!btn || ts.phase !== 'playing') return;
                    e.preventDefault();
                    const picked = btn.dataset.tint || '';
                    if (picked === ts.answerKey) {
                        ts.streak++;
                        ts.score += ts.streak >= 5 ? 2 : 1;
                        if (typeof hapticFeedback === 'function') hapticFeedback('light');
                        try { if (typeof playUiSound === 'function') playUiSound('pop'); } catch (err) { }
                    } else {
                        ts.streak = 0;
                        ts.score = Math.max(0, ts.score - 1);
                        if (typeof hapticFeedback === 'function') hapticFeedback('medium');
                        btn.classList.remove('tint-shake');
                        void btn.offsetWidth;
                        btn.classList.add('tint-shake');
                    }
                    nextTintPrompt();
                    updateTintStatus();
                });
            }
        }
        updateTintStatus();
    }

    window.initTintGame = initTintGame;
    window.resetTintGame = resetTintGame;

    // ---------------------------------------------------------
    // 9. Mini Cat Reactions, Global Esc Close, Ctrl+K Quick Jump & Clear Drafts
    // ---------------------------------------------------------
    document.addEventListener('click', (e) => {
        const catBtn = e.target.closest('.cat-react-btn[data-cat-react]');
        if (!catBtn) return;
        const token = catBtn.dataset.catReact || '';
        const msgId = (typeof selectedMsgId !== 'undefined' && selectedMsgId) ? selectedMsgId : '';
        if (token && msgId && typeof socket !== 'undefined' && socket) {
            socket.emit('react message', { msgId, emoji: token });
            if (typeof hapticFeedback === 'function') hapticFeedback('light');
        }
        const optModal = document.getElementById('msg-options-modal');
        if (optModal) {
            if (typeof closeModalAnimated === 'function') closeModalAnimated(optModal);
            else optModal.classList.add('hidden');
        }
    });

    const qjModal = document.getElementById('quick-jump-modal');
    const qjInput = document.getElementById('quick-jump-input');
    const qjList = document.getElementById('quick-jump-list');
    const qjClose = document.getElementById('close-quick-jump-btn');

    function renderQuickJump(filter = '') {
        if (!qjList) return;
        const q = String(filter || '').trim().toLowerCase();
        const items = [];
        if (typeof globalRoomList !== 'undefined' && Array.isArray(globalRoomList)) {
            globalRoomList.forEach(r => {
                if (!r || !r.id) return;
                const name = String(r.name || r.id);
                if (!q || name.toLowerCase().includes(q)) {
                    items.push({ kind: 'room', id: r.id, name, avatar: r.logo || (typeof getDefaultCatAvatar === 'function' ? getDefaultCatAvatar(name) : '/avatars/cat-mint.png'), room: r });
                }
            });
        }
        if (typeof dmThreadsCache !== 'undefined' && Array.isArray(dmThreadsCache)) {
            dmThreadsCache.forEach(t => {
                if (!t || !t.roomId || t.isBlocked) return;
                const name = String(t.peerName || 'DM');
                if (!q || name.toLowerCase().includes(q)) {
                    items.push({ kind: 'dm', id: t.roomId, name, avatar: t.peerAvatar || (typeof getDefaultCatAvatar === 'function' ? getDefaultCatAvatar(name) : '/avatars/cat-mint.png'), thread: t });
                }
            });
        }
        if (!items.length) {
            qjList.innerHTML = '<div class="lb-empty">No matches</div>';
            return;
        }
        qjList.innerHTML = items.slice(0, 12).map((it, i) => `
            <button type="button" class="quick-jump-item" data-qj-idx="${i}">
                <img src="${escapeHTML(it.avatar)}" alt="" class="qj-avatar">
                <span class="qj-name">${escapeHTML(it.name)}</span>
                <span class="qj-kind">${it.kind === 'dm' ? 'DM' : 'Room'}</span>
            </button>
        `).join('');
        qjList.__items = items.slice(0, 12);
    }

    function openQuickJump() {
        if (!qjModal) return;
        renderQuickJump('');
        if (qjInput) qjInput.value = '';
        if (typeof openModalAnimated === 'function') openModalAnimated(qjModal);
        else qjModal.classList.remove('hidden');
        setTimeout(() => { if (qjInput) qjInput.focus(); }, 60);
    }
    function closeQuickJump() {
        if (!qjModal) return;
        if (typeof closeModalAnimated === 'function') closeModalAnimated(qjModal);
        else qjModal.classList.add('hidden');
    }
    window.openQuickJump = openQuickJump;

    if (qjInput) qjInput.addEventListener('input', () => renderQuickJump(qjInput.value));
    if (qjClose) qjClose.addEventListener('click', closeQuickJump);
    if (qjModal) {
        qjModal.addEventListener('click', (e) => { if (e.target === qjModal) closeQuickJump(); });
    }
    if (qjList) {
        qjList.addEventListener('click', (e) => {
            const btn = e.target.closest('.quick-jump-item[data-qj-idx]');
            if (!btn || !qjList.__items) return;
            const it = qjList.__items[Number(btn.dataset.qjIdx)];
            closeQuickJump();
            if (!it) return;
            if (it.kind === 'room' && typeof joinRoomPrompt === 'function') {
                joinRoomPrompt(it.room);
            } else if (it.kind === 'dm' && typeof joinRoom === 'function') {
                activeRoomIsDM = true;
                activeDmPeer = { userId: it.thread.peerUserId, name: it.thread.peerName, avatar: it.thread.peerAvatar, isOnline: !!it.thread.peerIsOnline };
                joinRoom(it.id, '');
            }
        });
    }

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            if (qjModal && !qjModal.classList.contains('hidden')) closeQuickJump();
            else openQuickJump();
            return;
        }
        if (e.key === 'Escape') {
            const confirmModal = document.getElementById('confirm-sheet-modal');
            if (confirmModal && !confirmModal.classList.contains('hidden')) return;
            const openModals = Array.from(document.querySelectorAll('.modal:not(.hidden)'));
            if (openModals.length > 0) {
                const top = openModals[openModals.length - 1];
                if (typeof closeModalAnimated === 'function') closeModalAnimated(top);
                else top.classList.add('hidden');
            }
        }
    });

    const clearDraftsBtn = document.getElementById('btn-clear-drafts');
    const draftCountPill = document.getElementById('drafts-count-pill');
    function syncDraftCount() {
        if (!draftCountPill) return;
        let n = 0;
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('chat_draft_') && (localStorage.getItem(k) || '').trim()) n++;
            }
        } catch (e) { }
        draftCountPill.textContent = String(n);
    }
    syncDraftCount();
    const settingsBtnEl = document.getElementById('open-settings-btn');
    if (settingsBtnEl) settingsBtnEl.addEventListener('click', syncDraftCount);
    if (clearDraftsBtn) {
        clearDraftsBtn.addEventListener('click', async () => {
            const ok = typeof window.kittConfirm === 'function'
                ? await window.kittConfirm({ title: 'Clear drafts?', desc: 'Removes unsent message drafts', okLabel: 'Clear', danger: true })
                : true;
            if (!ok) return;
            const toDel = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('chat_draft_')) toDel.push(k);
            }
            toDel.forEach(k => localStorage.removeItem(k));
            syncDraftCount();
            if (typeof renderRoomList === 'function') renderRoomList();
            if (typeof renderDmInbox === 'function') renderDmInbox();
            showToast('Drafts cleared', { type: 'success' });
        });
    }
})();
