// Session Credentials (Server-verified userId + secret authToken)
const KITTCHAT_VERSION = 'v44';
window.KITTCHAT_VERSION = KITTCHAT_VERSION;
let savedUserId = localStorage.getItem('chitchat_user_id') || '';
let savedAuthToken = localStorage.getItem('chitchat_auth_token') || '';

const socket = io({
    auth: (cb) => {
        cb({
            userId: localStorage.getItem('chitchat_user_id') || savedUserId || '',
            authToken: localStorage.getItem('chitchat_auth_token') || savedAuthToken || ''
        });
    }
});

socket.on('session assigned', (creds) => {
    if (creds && creds.userId && creds.authToken) {
        savedUserId = String(creds.userId);
        savedAuthToken = String(creds.authToken);
        localStorage.setItem('chitchat_user_id', savedUserId);
        localStorage.setItem('chitchat_auth_token', savedAuthToken);
        if (typeof currentUser === 'object' && currentUser) {
            currentUser.id = savedUserId;
            saveUserLocally();
            if (currentUser.name) {
                socket.emit('update profile', currentUser);
                if (typeof activeRoomId !== 'undefined' && activeRoomId) {
                    joinRoom(activeRoomId, typeof currentRoomPassword !== 'undefined' ? currentRoomPassword : '', true);
                }
            }
        }
        if (typeof syncPushSubscriptionWithServer === 'function') {
            syncPushSubscriptionWithServer();
        }
    }
});

socket.on('session revoked', (info) => {
    try { localStorage.removeItem('chitchat_auth_token'); } catch (e) { }
    savedAuthToken = '';
    try { socket.disconnect(); } catch (e) { }
    if (typeof showToast === 'function') {
        showToast((info && info.reason === 'transferred') ? 'Session moved to another device' : 'Session ended', { type: 'error' });
    }
});

function hapticFeedback(type = 'light') {
    if (!navigator.vibrate) return;
    const toggle = document.getElementById('toggle-haptic-feedback');
    if (toggle && !toggle.checked) return;
    if (type === 'light') navigator.vibrate(30);
    else if (type === 'medium') navigator.vibrate(50);
    else if (type === 'heavy') navigator.vibrate([40, 60, 40]);
}

function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function sanitizeId(str, maxLen = 64) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
}

function sanitizeColor(val, fallback = '#dcf8c6') {
    if (typeof val !== 'string') return fallback;
    const trimmed = val.trim();
    return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

function sanitizeUrl(url, options = {}) {
    if (!url || typeof url !== 'string') return '';
    const opts = (options && typeof options === 'object') ? options : {};
    const trimmed = url.trim();
    if (!trimmed || /[\s"'<>`\\]/.test(trimmed)) return '';

    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        return trimmed;
    }

    if (opts.allowBlob && trimmed.startsWith('blob:')) {
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol === 'blob:') return trimmed;
        } catch (e) { }
        return '';
    }

    if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed;
    }
    if (opts.allowAudioData && /^data:audio\/(webm|ogg|mp4|mpeg|wav|aac)(?:;\s*codecs=[a-zA-Z0-9.,_-]+)?;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed;
    }
    if (opts.allowVideoData && /^data:video\/(mp4|webm|ogg|quicktime|x-m4v)(?:;\s*codecs=[a-zA-Z0-9.,_-]+)?;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
        return trimmed;
    }

    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return parsed.href;
        }
    } catch (e) { }

    return '';
}

function getInlineSvgAvatar(name) {
    const clean = String(name || 'U').trim() || 'U';
    const initial = (clean.charAt(0) || 'U').toUpperCase();
    let hash = 0;
    for (let i = 0; i < clean.length; i++) {
        hash = clean.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue1 = Math.abs(hash % 360);
    const hue2 = (hue1 + 45) % 360;
    const c1 = `hsl(${hue1}, 75%, 65%)`;
    const c2 = `hsl(${hue2}, 85%, 45%)`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">` +
        `<defs>` +
        `<linearGradient id="g_${Math.abs(hash)}" x1="0%" y1="0%" x2="100%" y2="100%">` +
        `<stop offset="0%" stop-color="${c1}" />` +
        `<stop offset="100%" stop-color="${c2}" />` +
        `</linearGradient>` +
        `</defs>` +
        `<rect width="100" height="100" rx="50" fill="url(#g_${Math.abs(hash)})" />` +
        `<text x="50" y="52" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="44" font-weight="700" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${escapeHTML(initial)}</text>` +
        `</svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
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

function getSafeAvatarUrl(avatar, name) {
    const cleanName = String(name || 'Alex').trim() || 'Alex';
    const alphaName = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const isBot = cleanName === '🤖 Bot' || cleanName === '🤖 KittBot' || alphaName === 'bot' || alphaName === 'kittbot' || alphaName === 'chitchatai' || alphaName === 'chitchatbot' || alphaName === 'kittchatai' || alphaName === 'kittchatbot';
    if (isBot) {
        return '/ai-icon.svg';
    }
    if (avatar && typeof avatar === 'string') {
        const trimmed = avatar.trim();
        if (trimmed.includes('seed=ChitChatBot') || trimmed.includes('ChitChatBot') || trimmed.includes('bottts')) {
            return '/ai-icon.svg';
        }
        if (/^\/avatars\/cat-[a-z0-9_-]+\.png$/i.test(trimmed) || /^\/avatars\/cat2-[a-z0-9_-]+\.svg$/i.test(trimmed)) {
            return trimmed;
        }
        const safeUrl = sanitizeUrl(trimmed);
        if (safeUrl && safeUrl !== 'undefined' && safeUrl !== 'null' && safeUrl.length > 5) {
            if (safeUrl === '/icon.svg' || safeUrl === '/ai-icon.svg' || safeUrl.startsWith('data:image/')) {
                return safeUrl;
            }
        }
    }
    return getDefaultCatAvatar(cleanName);
}

window.handleAvatarError = function(img, name) {
    if (!img || img.dataset.avatarErrored === '1') return;
    img.dataset.avatarErrored = '1';
    img.onerror = null;
    const cleanName = String(name || 'Alex').trim();
    const alphaName = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanName === '🤖 Bot' || cleanName === '🤖 KittBot' || alphaName === 'bot' || alphaName === 'kittbot' || alphaName === 'chitchatai' || alphaName === 'chitchatbot' || alphaName === 'kittchatai' || alphaName === 'kittchatbot') {
        img.src = '/ai-icon.svg';
        return;
    }
    img.src = getInlineSvgAvatar(name || 'User');
};

window.handleChatMediaLoaded = function(el) {
    if (!el || !messages) return;
    const withinOpenPin = Date.now() < (window.__roomAutoPinUntil || 0);
    if (withinOpenPin || (messages.scrollHeight - messages.scrollTop - messages.clientHeight < 360)) {
        messages.scrollTop = messages.scrollHeight;
    }
};

function pinMessagesToBottom(pinWindowMs = 900) {
    if (!messages) return;
    window.__roomAutoPinUntil = Date.now() + pinWindowMs;
    const snap = () => {
        if (!messages) return;
        messages.scrollTop = messages.scrollHeight;
    };
    snap();
    requestAnimationFrame(() => {
        snap();
        requestAnimationFrame(snap);
    });
    setTimeout(() => {
        if (Date.now() <= (window.__roomAutoPinUntil || 0)) snap();
    }, 180);
    setTimeout(() => {
        if (Date.now() <= (window.__roomAutoPinUntil || 0)) snap();
    }, 450);
}

window.handleChatMediaError = function(el) {
    if (!el) return;
    el.onerror = null;
    el.classList.add('media-load-failed');
    el.alt = 'Photo could not be loaded';
};

// Capture-phase delegation for image errors and media loading (eliminates inline onerror/onload attributes)
document.addEventListener('error', (e) => {
    const target = e.target;
    if (!target || target.tagName !== 'IMG') return;
    if (target.classList.contains('chat-image')) {
        window.handleChatMediaError(target);
        return;
    }
    if (target.dataset.fallbackSrc) {
        const fb = target.dataset.fallbackSrc;
        delete target.dataset.fallbackSrc;
        target.src = fb;
        return;
    }
    if (target.classList.contains('room-avatar-img')) {
        if (target.dataset.avatarErrored !== '1') {
            target.dataset.avatarErrored = '1';
            target.src = '/icon.svg';
        }
        return;
    }
    if (
        target.dataset.fallbackName ||
        target.classList.contains('avatar-small') ||
        target.classList.contains('room-member-avatar') ||
        target.classList.contains('xox-player-avatar') ||
        target.classList.contains('poll-voter-avatar')
    ) {
        window.handleAvatarError(target, target.dataset.fallbackName || target.dataset.name || target.alt || 'User');
    }
}, true);

document.addEventListener('load', (e) => {
    const target = e.target;
    if (target && target.tagName === 'IMG' && target.classList.contains('chat-image')) {
        window.handleChatMediaLoaded(target);
    }
}, true);

document.addEventListener('loadeddata', (e) => {
    const target = e.target;
    if (target && target.tagName === 'VIDEO' && target.classList.contains('chat-video')) {
        window.handleChatMediaLoaded(target);
    }
}, true);

function showToast(msg, options = {}) {
    let duration = 3200;
    let icon = '';
    let type = 'info';
    let sound = true;

    if (typeof options === 'number') {
        duration = options;
    } else if (typeof options === 'string') {
        type = options;
    } else if (typeof options === 'object' && options !== null) {
        if (options.duration) duration = options.duration;
        if (options.icon) icon = options.icon;
        if (options.type) type = options.type;
        if (options.sound !== undefined) sound = options.sound;
    }

    let text = String(msg || '').trim();

    // Strip any leading emoji characters so UI toasts always use clean monochrome SVG icons
    const leadEmojiRegex = /^(?:[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}]+\s*)+/u;
    text = text.replace(leadEmojiRegex, '').trim();

    const TOAST_SVGS = {
        success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
        error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
        warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
        game: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="6"/><line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><circle cx="15" cy="13" r="1" fill="currentColor"/><circle cx="17" cy="11" r="1" fill="currentColor"/></svg>',
        info: ''
    };
    const toastSvg = TOAST_SVGS[type] || '';

    let toast = document.getElementById('custom-app-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'custom-app-toast';
        document.body.appendChild(toast);
    }

    toast.className = `custom-toast-pill toast-${type}`;
    toast.innerHTML = `
        ${toastSvg ? `<span class="toast-svg-icon" aria-hidden="true">${toastSvg}</span>` : ''}
        <span class="toast-message-text">${escapeHTML(text)}</span>
    `;

    // Sensory feedback: Playful pop audio and gentle haptic vibration
    if (sound) {
        try { playUiSound('pop'); } catch (e) { }
    }
    try { hapticFeedback('light'); } catch (e) { }

    // Retrigger bouncy entrance animation
    toast.classList.remove('show');
    void toast.offsetWidth;
    toast.classList.add('show');

    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        toast.classList.remove('show');
    }, duration);
}

const loadingScreen = document.getElementById('loading-screen');
const appLockScreen = document.getElementById('app-lock-screen');
const loginScreen = document.getElementById('login-screen');
const roomListScreen = document.getElementById('room-list-screen');
const chatScreen = document.getElementById('chat-screen');
const profileScreen = document.getElementById('profile-screen');
const settingsScreen = document.getElementById('settings-screen');

const createRoomModal = document.getElementById('create-room-modal');
const passwordModal = document.getElementById('password-modal');
const msgOptionsModal = document.getElementById('msg-options-modal');
const viewProfileModal = document.getElementById('view-profile-modal');
const roomSettingsScreen = document.getElementById('room-settings-screen');
const groupInfoModal = roomSettingsScreen;

const usernameInput = document.getElementById('username-input');
const avatarPreview = document.getElementById('avatar-preview');
const profilePicUpload = document.getElementById('profile-pic-upload');
const roomsUl = document.getElementById('rooms-ul');
const currentRoomName = document.getElementById('current-room-name');
const currentRoomLogo = document.getElementById('current-room-logo');
const onlineUsersText = document.getElementById('online-users-text');
const groupPicUpload = document.getElementById('group-pic-upload');
const messages = document.getElementById('messages');
const input = document.getElementById('the-chat-box');
const sendMicBtn = document.getElementById('send-mic-btn');
const attachBtn = document.getElementById('attach-btn');
const imageUpload = document.getElementById('image-upload');
const replyPreviewContainer = document.getElementById('reply-preview-container');
const ghostBtn = document.getElementById('ghost-btn');

const pollBtn = document.getElementById('poll-btn');
const createPollModal = document.getElementById('create-poll-modal');
const addPollOptBtn = document.getElementById('add-poll-opt-btn');
const sendPollBtn = document.getElementById('send-poll-btn');
const pollQuestion = document.getElementById('poll-question');
const pollOptionsContainer = document.getElementById('poll-options-container');

const appSettingsModal = settingsScreen;
const headerClickArea = document.getElementById('header-click-area');
const infoRoomLogo = document.getElementById('info-room-logo');
const infoRoomName = document.getElementById('info-room-name');
const chatSearchContainer = document.getElementById('chat-search-container');
const chatSearchInput = document.getElementById('chat-search-input');
const btnOpenSearch = document.getElementById('btn-open-search');
const closeSearchBtn = document.getElementById('close-search-btn');
const wallpaperUpload = document.getElementById('wallpaper-upload');
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxVideo = document.getElementById('lightbox-video');

const prefersReducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

(function initKeyboardViewportLock() {
    let prevVpHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    let rafId = null;

    function applyViewportGeometry() {
        rafId = null;
        const vv = window.visualViewport;
        const vpHeight = vv ? vv.height : window.innerHeight;
        const vpOffsetTop = vv ? vv.offsetTop : 0;

        if (vpHeight > 0) {
            document.documentElement.style.setProperty('--app-height', `${Math.round(vpHeight)}px`);
        }
        document.documentElement.style.setProperty('--app-offset-top', `${Math.max(0, Math.round(vpOffsetTop))}px`);

        if (window.scrollY !== 0 || window.scrollX !== 0) {
            window.scrollTo(0, 0);
        }

        const heightShrank = vpHeight < prevVpHeight - 60;
        prevVpHeight = vpHeight;

        if (heightShrank && chatScreen && !chatScreen.classList.contains('hidden') && messages) {
            const nearBottom = (messages.scrollHeight - messages.scrollTop - messages.clientHeight) < 220;
            if (nearBottom || document.activeElement === input) {
                messages.scrollTop = messages.scrollHeight;
            }
        }
    }

    function scheduleViewportSync() {
        if (!rafId) {
            rafId = requestAnimationFrame(applyViewportGeometry);
        }
    }

    applyViewportGeometry();
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', scheduleViewportSync);
        window.visualViewport.addEventListener('scroll', scheduleViewportSync);
    }
    window.addEventListener('resize', scheduleViewportSync);
    window.addEventListener('orientationchange', () => setTimeout(scheduleViewportSync, 120));

    if (input) {
        input.addEventListener('focus', () => {
            scheduleViewportSync();
            setTimeout(scheduleViewportSync, 150);
            setTimeout(scheduleViewportSync, 350);
        });
        input.addEventListener('blur', () => {
            setTimeout(scheduleViewportSync, 100);
        });
    }
})();

function showScreenAnimated(screenEl, direction = 'forward') {
    if (!screenEl) return;
    [loginScreen, roomListScreen, chatScreen, profileScreen, settingsScreen, roomSettingsScreen].forEach(s => {
        if (s && s !== screenEl) {
            s.classList.add('hidden');
            s.classList.remove('screen-enter-forward', 'screen-enter-back');
        }
    });
    screenEl.classList.remove('hidden', 'screen-enter-forward', 'screen-enter-back');
    if (!prefersReducedMotion()) {
        void screenEl.offsetWidth;
        screenEl.classList.add(direction === 'back' ? 'screen-enter-back' : 'screen-enter-forward');
    }
}

function openModalAnimated(modalEl) {
    if (!modalEl) return;
    clearTimeout(modalEl._closeTimer);
    modalEl.classList.remove('closing', 'hidden');
}

function closeModalAnimated(modalEl) {
    if (!modalEl || modalEl.classList.contains('hidden')) return;
    if (prefersReducedMotion()) {
        modalEl.classList.remove('closing');
        modalEl.classList.add('hidden');
        return;
    }
    modalEl.classList.add('closing');
    clearTimeout(modalEl._closeTimer);
    modalEl._closeTimer = setTimeout(() => {
        modalEl.classList.remove('closing');
        modalEl.classList.add('hidden');
    }, 200);
}

let currentUser = { id: savedUserId, name: '', avatar: '', about: 'Hey there! I am using KittChat.', color: '#dcf8c6' };
let activeRoomId = null;
let activeRoomIsDM = false;
let activeDmPeer = null;
let activeRoomNicknames = {};
let lobbyTab = 'dm';

function getDmDisplayName(userId, fallbackName) {
    if (userId && activeRoomIsDM && activeRoomNicknames && activeRoomNicknames[userId]) {
        return activeRoomNicknames[userId];
    }
    if (userId && Array.isArray(dmThreadsCache)) {
        const t = dmThreadsCache.find(x => x && x.peerUserId === userId && x.peerNickname);
        if (t) return t.peerNickname;
    }
    return fallbackName || 'Friend';
}
window.getDmDisplayName = getDmDisplayName;

let lastEmittedActivity = '';
function emitUserActivity(kind, force) {
    const clean = (kind === 'music' || kind === 'games') ? kind : 'chat';
    if (!force && clean === lastEmittedActivity) return;
    lastEmittedActivity = clean;
    if (socket && socket.connected && currentUser && currentUser.name) {
        socket.emit('set activity', { activity: clean });
    }
}

function getActivityMiniSvg(activity) {
    if (activity === 'music') {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>';
    }
    if (activity === 'games') {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="6"></rect><path d="M6 12h4M8 10v4"></path><circle cx="15" cy="11" r="1" fill="currentColor"></circle><circle cx="17.5" cy="13" r="1" fill="currentColor"></circle></svg>';
    }
    return '';
}

function updateNavPeerBadges() {
    const slots = {
        dm: document.getElementById('nav-peer-badge-dm'),
        games: document.getElementById('nav-peer-badge-games'),
        music: document.getElementById('nav-peer-badge-music')
    };
    Object.values(slots).forEach(el => {
        if (el) { el.classList.add('hidden'); el.innerHTML = ''; }
    });
    const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId;
    const onlineThread = dmThreadsCache.find(t => t && t.peerUserId && t.peerUserId !== myUid && t.peerIsOnline && !t.isBlocked && !t.isRequestPending);
    const peer = onlineThread
        ? { name: onlineThread.peerNickname || onlineThread.peerName || 'Partner', rawName: onlineThread.peerName || 'Partner', avatar: onlineThread.peerAvatar, activity: onlineThread.peerActivity || 'chat' }
        : (() => {
            const onlinePerson = dmPeopleCache.find(p => p && p.userId && p.userId !== myUid && p.isOnline);
            return onlinePerson
                ? { name: onlinePerson.nickname || onlinePerson.name || 'Partner', rawName: onlinePerson.name || 'Partner', avatar: onlinePerson.avatar, activity: onlinePerson.activity || 'chat' }
                : null;
        })();
    if (!peer) return;
    const slotKey = (peer.activity === 'music' || peer.activity === 'games') ? peer.activity : 'dm';
    const target = slots[slotKey];
    if (!target) return;
    const safeAv = getSafeAvatarUrl(peer.avatar, peer.rawName);
    target.innerHTML = `<img src="${escapeHTML(safeAv)}" alt="" data-fallback-name="${escapeHTML(peer.rawName)}">`;
    target.title = peer.activity === 'music'
        ? `${peer.name} is on Music`
        : (peer.activity === 'games' ? `${peer.name} is on Games` : `${peer.name} is online`);
    target.classList.remove('hidden');
}

function getDmPeerDisplayName(peer) {
    if (!peer) return 'Direct Message';
    return (peer.userId && activeRoomNicknames && activeRoomNicknames[peer.userId]) || peer.name || 'Direct Message';
}

function updateDmNicknamesPreview() {
    const previewEl = document.getElementById('dm-nicknames-preview');
    if (!previewEl) return;
    if (!activeRoomIsDM || !activeDmPeer) {
        previewEl.textContent = 'Set cute names for each other';
        return;
    }
    const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId;
    const pNick = activeRoomNicknames[activeDmPeer.userId] || '';
    const mNick = myUid ? (activeRoomNicknames[myUid] || '') : '';
    const parts = [];
    if (pNick) parts.push(pNick);
    if (mNick) parts.push(mNick);
    previewEl.textContent = parts.length > 0 ? parts.join(' · ') : 'Set cute names for each other';
}

function refreshVisibleMessageNicknames() {
    if (!activeRoomIsDM || !messages) return;
    messages.querySelectorAll('li[data-userid]').forEach(li => {
        const uid = li.dataset.userid || '';
        const realSender = li.dataset.sender || 'Friend';
        const display = getDmDisplayName(uid, realSender);
        const nameEl = li.querySelector('.msg-header-name');
        if (nameEl && !li.querySelector('.reply-action-label')) {
            nameEl.textContent = display;
        }
    });
}
let dmThreadsCache = [];
let dmPeopleCache = [];
let dmSearchQuery = '';
let currentRoomPassword = '';
let replyingTo = null;
let selectedMsgId = null;
let profileReturnScreen = 'settings';

let editingMsgId = null;
let isGhostMode = false;
let unreadCounts = Object.create(null);
const defaultRooms = [
    { id: 'lobby', name: 'Lobby', logo: '/icon.svg', isPrivate: 0 }
];
let globalRoomList = [...defaultRooms];
let currentlyTyping = new Map();
let baseOnlineText = "Tap to change info";

let typingTimeout;
let typingSent = false;
let globalAudio = null;
let globalAudioBtn = null;
let globalAudioFill = null;

// ==========================================================================
// App Passcode Lock & Security System
// ==========================================================================
const appLockTitle = document.getElementById('app-lock-title');
const appLockSubtitle = document.getElementById('app-lock-subtitle');
const lockIconContainer = document.getElementById('lock-icon-container');
const passcodeDotsBox = document.getElementById('passcode-dots-box');
const unlockAppBtn = document.getElementById('unlock-app-btn');
const keypadBioBtn = document.getElementById('keypad-bio-btn');
const keypadBackspaceBtn = document.getElementById('keypad-backspace-btn');

// Setup modal elements
const passcodeSetupModal = document.getElementById('passcode-setup-modal');
const passcodeSetupTitle = document.getElementById('passcode-setup-title');
const passcodeSetupDesc = document.getElementById('passcode-setup-desc');
const passcodeSetupDots = document.getElementById('passcode-setup-dots');
const closePasscodeSetupBtn = document.getElementById('close-passcode-setup-btn');
const setupKeypadCancelBtn = document.getElementById('setup-keypad-cancel-btn');
const setupKeypadBackspaceBtn = document.getElementById('setup-keypad-backspace-btn');
const changePasscodeBtn = document.getElementById('change-passcode-btn');
const appLockStatusSublabel = document.getElementById('app-lock-status-sublabel');
const toggleAppLock = document.getElementById('toggle-app-lock');
const toggleFingerprintUnlock = document.getElementById('toggle-fingerprint-unlock');
const setupFingerprintBtn = document.getElementById('setup-fingerprint-btn');
const fingerprintStatusSublabel = document.getElementById('fingerprint-status-sublabel');
const fingerprintSettingsRow = document.getElementById('fingerprint-settings-row');

let enteredPasscode = '';
let isAppLockedSession = false;
let isPromptingBiometrics = false;
let isVerifyingLock = false;
let failedPinAttempts = 0;
let lockCooldownUntil = 0;

// Setup modal states: 'ENTER_OLD', 'ENTER_NEW', 'CONFIRM_NEW', 'VERIFY_DISABLE'
let setupMode = 'CREATE';
let setupStep = 'ENTER_NEW';
let setupFirstPin = '';
let setupCurrentInput = '';

async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function saveHashedPasscode(pin) {
    const saltArr = new Uint8Array(16);
    crypto.getRandomValues(saltArr);
    const salt = Array.from(saltArr).map(b => b.toString(16).padStart(2, '0')).join('');
    const hash = await sha256Hex(`${salt}:${pin}`);
    localStorage.setItem('chitchat_passcode_salt', salt);
    localStorage.setItem('chitchat_passcode_hash', hash);
    localStorage.removeItem('chitchat_passcode');
}

async function verifyPasscode(pin) {
    const storedHash = localStorage.getItem('chitchat_passcode_hash');
    const storedSalt = localStorage.getItem('chitchat_passcode_salt');
    if (storedHash && storedSalt) {
        const computed = await sha256Hex(`${storedSalt}:${pin}`);
        return computed === storedHash;
    }
    const legacyPlain = localStorage.getItem('chitchat_passcode');
    if (legacyPlain) {
        const matched = pin === legacyPlain;
        if (matched) {
            await saveHashedPasscode(legacyPlain);
        }
        return matched;
    }
    return false;
}

function hasStoredPasscode() {
    return !!(localStorage.getItem('chitchat_passcode_hash') || localStorage.getItem('chitchat_passcode'));
}

function isAppLockActive() {
    return localStorage.getItem('chitchat_applock') === 'true' && hasStoredPasscode();
}

function isBiometricEnabled() {
    return localStorage.getItem('chitchat_fingerprint') === 'true';
}

async function checkDeviceBiometricSupport() {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativeBiometric) {
        return { supported: true, type: 'capacitor' };
    }
    if (window.PublicKeyCredential && typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
        try {
            const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
            if (available) {
                return { supported: true, type: 'webauthn' };
            }
        } catch (e) {
            console.warn('WebAuthn check error:', e);
        }
    }
    return { supported: false, type: 'none' };
}

async function updateBiometricSettingsUI() {
    const bioInfo = await checkDeviceBiometricSupport();
    const isEnrolled = isBiometricEnabled();

    if (toggleFingerprintUnlock) {
        toggleFingerprintUnlock.checked = isEnrolled;
    }

    if (fingerprintStatusSublabel) {
        if (!bioInfo.supported) {
            fingerprintStatusSublabel.textContent = 'No biometric sensor detected on this device';
            if (toggleFingerprintUnlock) toggleFingerprintUnlock.disabled = true;
        } else if (isEnrolled) {
            fingerprintStatusSublabel.textContent = 'Fingerprint active (Touch sensor to unlock)';
            if (toggleFingerprintUnlock) toggleFingerprintUnlock.disabled = false;
        } else {
            fingerprintStatusSublabel.textContent = 'Hardware sensor available (Tap toggle to enable)';
            if (toggleFingerprintUnlock) toggleFingerprintUnlock.disabled = false;
        }
    }
}

function updateAppLockSettingsUI() {
    const active = isAppLockActive();
    if (toggleAppLock) toggleAppLock.checked = active;
    if (changePasscodeBtn) {
        if (active) changePasscodeBtn.classList.remove('hidden');
        else changePasscodeBtn.classList.add('hidden');
    }
    if (appLockStatusSublabel) {
        if (active) appLockStatusSublabel.textContent = 'PIN Protection Active (Tap Change PIN to update)';
        else appLockStatusSublabel.textContent = 'Protect chats with a 4-digit PIN';
    }
    updateBiometricSettingsUI();
}

function renderPasscodeDots(containerEl, length) {
    if (!containerEl) return;
    const dots = containerEl.querySelectorAll('.passcode-dot');
    dots.forEach((dot, idx) => {
        if (idx < length) dot.classList.add('filled');
        else dot.classList.remove('filled');
    });
}

function shakePasscodeDots(containerEl) {
    if (!containerEl) return;
    containerEl.classList.remove('shake');
    void containerEl.offsetWidth;
    containerEl.classList.add('shake');
    try { hapticFeedback('heavy'); } catch (e) { }
    setTimeout(() => {
        containerEl.classList.remove('shake');
    }, 460);
}

function lockApp(autoBiometric = true) {
    if (!isAppLockActive()) return;
    isAppLockedSession = true;
    enteredPasscode = '';
    renderPasscodeDots(passcodeDotsBox, 0);
    if (appLockSubtitle) {
        appLockSubtitle.textContent = 'Enter your 4-digit passcode';
        appLockSubtitle.classList.remove('error');
    }
    if (lockIconContainer) lockIconContainer.classList.remove('unlocked');
    if (appLockScreen) {
        appLockScreen.classList.remove('hidden', 'unlocking');
    }

    // Auto-prompt fingerprint scanner if biometric unlock is enabled
    if (autoBiometric && isBiometricEnabled()) {
        setTimeout(() => {
            verifyBiometrics(true);
        }, 360);
    }
}

function unlockAppSuccess() {
    isAppLockedSession = false;
    try { hapticFeedback('heavy'); } catch (e) { }
    try { playUiSound('unlock'); } catch (e) { }
    if (appLockSubtitle) {
        appLockSubtitle.textContent = 'Unlocked';
        appLockSubtitle.classList.remove('error');
    }
    if (lockIconContainer) lockIconContainer.classList.add('unlocked');
    if (appLockScreen) appLockScreen.classList.add('unlocking');

    setTimeout(() => {
        if (appLockScreen) {
            appLockScreen.classList.add('hidden');
            appLockScreen.classList.remove('unlocking');
        }
        if (lockIconContainer) lockIconContainer.classList.remove('unlocked');
        if (appLockSubtitle) appLockSubtitle.textContent = 'Enter your 4-digit passcode';
        enteredPasscode = '';
        renderPasscodeDots(passcodeDotsBox, 0);
        isVerifyingLock = false;
    }, 320);
}

function handleLockKeypress(key) {
    if (isVerifyingLock) return;
    if (key >= '0' && key <= '9') {
        if (enteredPasscode.length < 4) {
            enteredPasscode += key;
            try { hapticFeedback('light'); } catch (e) { }
            try { playUiSound('tap'); } catch (e) { }
            renderPasscodeDots(passcodeDotsBox, enteredPasscode.length);
            if (enteredPasscode.length === 4) {
                checkEnteredPasscode();
            }
        }
    }
}

function handleLockBackspace() {
    if (isVerifyingLock) return;
    if (enteredPasscode.length > 0) {
        enteredPasscode = enteredPasscode.slice(0, -1);
        try { hapticFeedback('light'); } catch (e) { }
        try { playUiSound('tap'); } catch (e) { }
        try { hapticFeedback('light'); } catch (e) { }
        renderPasscodeDots(passcodeDotsBox, enteredPasscode.length);
    }
}

async function checkEnteredPasscode() {
    if (Date.now() < lockCooldownUntil) {
        const secs = Math.ceil((lockCooldownUntil - Date.now()) / 1000);
        if (appLockSubtitle) {
            appLockSubtitle.textContent = `Too many attempts. Wait ${secs}s`;
            appLockSubtitle.classList.add('error');
        }
        enteredPasscode = '';
        renderPasscodeDots(passcodeDotsBox, 0);
        return;
    }

    isVerifyingLock = true;
    const isValid = await verifyPasscode(enteredPasscode);
    if (isValid) {
        failedPinAttempts = 0;
        lockCooldownUntil = 0;
        unlockAppSuccess();
    } else {
        failedPinAttempts++;
        if (failedPinAttempts >= 5) {
            lockCooldownUntil = Date.now() + 30000;
            failedPinAttempts = 0;
        }
        shakePasscodeDots(passcodeDotsBox);
        if (appLockSubtitle) {
            appLockSubtitle.textContent = Date.now() < lockCooldownUntil
                ? 'Too many attempts. Locked for 30s'
                : 'Incorrect passcode. Try again';
            appLockSubtitle.classList.add('error');
        }
        setTimeout(() => {
            enteredPasscode = '';
            renderPasscodeDots(passcodeDotsBox, 0);
            isVerifyingLock = false;
        }, 460);
        setTimeout(() => {
            if (appLockSubtitle && !isVerifyingLock && enteredPasscode.length === 0 && Date.now() >= lockCooldownUntil) {
                appLockSubtitle.textContent = 'Enter your 4-digit passcode';
                appLockSubtitle.classList.remove('error');
            }
        }, 2000);
    }
}

async function registerWebAuthnBiometric() {
    if (!window.PublicKeyCredential) {
        throw new Error('WebAuthn not supported');
    }
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const userId = new Uint8Array(16);
    crypto.getRandomValues(userId);

    const userName = (currentUser && currentUser.name) ? currentUser.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '') : 'chitchat_user';

    const credential = await navigator.credentials.create({
        publicKey: {
            challenge: challenge,
            rp: {
                name: 'KittChat',
                id: window.location.hostname
            },
            user: {
                id: userId,
                name: userName || 'kittchat_user',
                displayName: (currentUser && currentUser.name) || 'KittChat User'
            },
            pubKeyCredParams: [
                { alg: -7, type: 'public-key' },  // ES256
                { alg: -257, type: 'public-key' } // RS256
            ],
            authenticatorSelection: {
                authenticatorAttachment: 'platform', // Built-in fingerprint / Touch ID / Windows Hello
                userVerification: 'required',
                residentKey: 'preferred'
            },
            timeout: 60000
        }
    });

    if (credential && credential.id) {
        localStorage.setItem('chitchat_bio_cred_id', credential.id);
        return true;
    }
    return false;
}

async function verifyBiometrics(isAutoPrompt = false) {
    if (isPromptingBiometrics || isVerifyingLock) return;

    const bioInfo = await checkDeviceBiometricSupport();

    // 1. Capacitor Native Biometric
    if (bioInfo.type === 'capacitor') {
        isPromptingBiometrics = true;
        try {
            await window.Capacitor.Plugins.NativeBiometric.verifyIdentity({
                reason: 'Scan your fingerprint to unlock KittChat',
                title: 'Unlock KittChat'
            });
            unlockAppSuccess();
            return;
        } catch (e) {
            console.warn('Native biometric error or cancel', e);
            if (!isAutoPrompt) {
                showToast('Use PIN');
            }
        } finally {
            setTimeout(() => { isPromptingBiometrics = false; }, 800);
        }
        return;
    }

    // 2. Web Authentication API (Fingerprint / Touch ID / Windows Hello)
    if (bioInfo.type === 'webauthn') {
        const savedCredId = localStorage.getItem('chitchat_bio_cred_id');
        if (!isBiometricEnabled() || !savedCredId) {
            if (!isAutoPrompt) {
                showToast('Enable in Settings');
            }
            return;
        }
        isPromptingBiometrics = true;
        try {
            const challenge = new Uint8Array(32);
            crypto.getRandomValues(challenge);

            const getOptions = {
                publicKey: {
                    challenge: challenge,
                    rpId: window.location.hostname,
                    userVerification: 'required',
                    timeout: 60000
                }
            };

            try {
                const rawId = Uint8Array.from(atob(savedCredId.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
                getOptions.publicKey.allowCredentials = [{
                    type: 'public-key',
                    id: rawId,
                    transports: ['internal']
                }];
            } catch (e) { }

            const assertion = await navigator.credentials.get(getOptions);
            if (assertion) {
                unlockAppSuccess();
                return;
            }
        } catch (err) {
            console.warn('WebAuthn biometric error:', err);
            if (err.name === 'NotAllowedError') {
                if (!isAutoPrompt) showToast('Use PIN');
            } else if (err.name === 'SecurityError') {
                if (!isAutoPrompt) showToast('Biometrics require localhost or HTTPS');
            } else {
                if (!isAutoPrompt) showToast('Use PIN');
            }
        } finally {
            setTimeout(() => { isPromptingBiometrics = false; }, 800);
        }
        return;
    }

    // 3. Fallback when hardware sensor is not available
    if (!isAutoPrompt) {
        showToast('No sensor — use PIN');
    }
}

// Bind lock keypad clicks
const lockKeypadButtons = document.querySelectorAll('.lock-keypad-grid .keypad-key[data-key]');
lockKeypadButtons.forEach((btn) => {
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        const key = btn.getAttribute('data-key');
        if (key !== null) handleLockKeypress(key);
    });
});

if (keypadBackspaceBtn) {
    keypadBackspaceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        handleLockBackspace();
    });
}

if (keypadBioBtn) {
    keypadBioBtn.addEventListener('click', (e) => {
        e.preventDefault();
        verifyBiometrics(false);
    });
}

if (unlockAppBtn) {
    unlockAppBtn.addEventListener('click', (e) => {
        e.preventDefault();
        verifyBiometrics(false);
    });
}

if (lockIconContainer) {
    lockIconContainer.addEventListener('click', (e) => {
        e.preventDefault();
        verifyBiometrics(false);
    });
}

// Physical keyboard listener for lock screen
window.addEventListener('keydown', (e) => {
    if (appLockScreen && !appLockScreen.classList.contains('hidden')) {
        if (e.key >= '0' && e.key <= '9') {
            handleLockKeypress(e.key);
        } else if (e.key === 'Backspace') {
            handleLockBackspace();
        } else if (e.key === 'Escape') {
            enteredPasscode = '';
            renderPasscodeDots(passcodeDotsBox, 0);
        }
    }
});

// Setup Modal Logic
function openPasscodeSetup(mode = 'CREATE') {
    setupMode = mode;
    setupCurrentInput = '';
    setupFirstPin = '';
    renderPasscodeDots(passcodeSetupDots, 0);

    if (mode === 'CREATE') {
        setupStep = 'ENTER_NEW';
        if (passcodeSetupTitle) passcodeSetupTitle.textContent = 'Set 4-Digit Passcode';
        if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Choose a 4-digit PIN to secure your KittChat lobby';
    } else if (mode === 'CHANGE') {
        setupStep = 'ENTER_OLD';
        if (passcodeSetupTitle) passcodeSetupTitle.textContent = 'Enter Current PIN';
        if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Please enter your current 4-digit PIN first';
    } else if (mode === 'DISABLE') {
        setupStep = 'VERIFY_DISABLE';
        if (passcodeSetupTitle) passcodeSetupTitle.textContent = 'Turn Off Passcode';
        if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Enter your 4-digit PIN to turn off App Lock';
    }

    if (passcodeSetupModal) passcodeSetupModal.classList.remove('hidden');
}

function closePasscodeSetup() {
    if (passcodeSetupModal) passcodeSetupModal.classList.add('hidden');
    setupCurrentInput = '';
    setupFirstPin = '';
    renderPasscodeDots(passcodeSetupDots, 0);
    updateAppLockSettingsUI();
}

function handleSetupKeypress(key) {
    if (key >= '0' && key <= '9') {
        if (setupCurrentInput.length < 4) {
            setupCurrentInput += key;
            try { hapticFeedback('light'); } catch (e) { }
            renderPasscodeDots(passcodeSetupDots, setupCurrentInput.length);
            if (setupCurrentInput.length === 4) {
                processSetupStep();
            }
        }
    }
}

function handleSetupBackspace() {
    if (setupCurrentInput.length > 0) {
        setupCurrentInput = setupCurrentInput.slice(0, -1);
        try { hapticFeedback('light'); } catch (e) { }
        renderPasscodeDots(passcodeSetupDots, setupCurrentInput.length);
    }
}

async function processSetupStep() {
    if (setupStep === 'ENTER_OLD') {
        if (await verifyPasscode(setupCurrentInput)) {
            try { hapticFeedback('medium'); } catch (e) { }
            setupStep = 'ENTER_NEW';
            setupCurrentInput = '';
            renderPasscodeDots(passcodeSetupDots, 0);
            if (passcodeSetupTitle) passcodeSetupTitle.textContent = 'Enter New PIN';
            if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Choose your new 4-digit passcode';
        } else {
            shakePasscodeDots(passcodeSetupDots);
            if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Incorrect current PIN. Try again';
            setTimeout(() => {
                setupCurrentInput = '';
                renderPasscodeDots(passcodeSetupDots, 0);
            }, 450);
        }
    } else if (setupStep === 'ENTER_NEW') {
        try { hapticFeedback('light'); } catch (e) { }
        setupFirstPin = setupCurrentInput;
        setupCurrentInput = '';
        setupStep = 'CONFIRM_NEW';
        renderPasscodeDots(passcodeSetupDots, 0);
        if (passcodeSetupTitle) passcodeSetupTitle.textContent = 'Confirm Passcode';
        if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Re-enter the 4-digit PIN to confirm';
    } else if (setupStep === 'CONFIRM_NEW') {
        if (setupCurrentInput === setupFirstPin) {
            try { hapticFeedback('heavy'); } catch (e) { }
            await saveHashedPasscode(setupFirstPin);
            localStorage.setItem('chitchat_applock', 'true');
            updateAppLockSettingsUI();
            showToast('Passcode saved', { type: 'success' });
            closePasscodeSetup();
        } else {
            shakePasscodeDots(passcodeSetupDots);
            if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'PINs did not match! Setting restarted';
            setTimeout(() => {
                setupCurrentInput = '';
                setupFirstPin = '';
                setupStep = 'ENTER_NEW';
                renderPasscodeDots(passcodeSetupDots, 0);
                if (passcodeSetupTitle) passcodeSetupTitle.textContent = 'Set 4-Digit Passcode';
            }, 600);
        }
    } else if (setupStep === 'VERIFY_DISABLE') {
        if (await verifyPasscode(setupCurrentInput)) {
            try { hapticFeedback('medium'); } catch (e) { }
            localStorage.setItem('chitchat_applock', 'false');
            updateAppLockSettingsUI();
            showToast('Passcode lock turned off');
            closePasscodeSetup();
        } else {
            shakePasscodeDots(passcodeSetupDots);
            if (passcodeSetupDesc) passcodeSetupDesc.textContent = 'Incorrect PIN. Lock remains active';
            setTimeout(() => {
                setupCurrentInput = '';
                renderPasscodeDots(passcodeSetupDots, 0);
            }, 450);
        }
    }
}

// Bind setup keypad buttons
const setupKeypadButtons = document.querySelectorAll('.passcode-modal-keypad .setup-keypad-key[data-key]');
setupKeypadButtons.forEach((btn) => {
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        const key = btn.getAttribute('data-key');
        if (key !== null) handleSetupKeypress(key);
    });
});

if (setupKeypadBackspaceBtn) {
    setupKeypadBackspaceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        handleSetupBackspace();
    });
}

if (setupKeypadCancelBtn) {
    setupKeypadCancelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        closePasscodeSetup();
    });
}

if (closePasscodeSetupBtn) {
    closePasscodeSetupBtn.addEventListener('click', (e) => {
        e.preventDefault();
        closePasscodeSetup();
    });
}

// Settings Toggle & Change PIN button
if (toggleAppLock) {
    updateAppLockSettingsUI();
    toggleAppLock.addEventListener('change', (e) => {
        if (e.target.checked) {
            if (!hasStoredPasscode()) {
                openPasscodeSetup('CREATE');
            } else {
                localStorage.setItem('chitchat_applock', 'true');
                updateAppLockSettingsUI();
                showToast('Lock on', { type: 'success' });
            }
        } else {
            // Require entering current passcode to disable!
            e.target.checked = true; // keep checked until confirmed
            openPasscodeSetup('DISABLE');
        }
    });
}

if (changePasscodeBtn) {
    changePasscodeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openPasscodeSetup('CHANGE');
    });
}

if (toggleFingerprintUnlock) {
    toggleFingerprintUnlock.addEventListener('change', async (e) => {
        if (e.target.checked) {
            const bioInfo = await checkDeviceBiometricSupport();
            if (!bioInfo.supported) {
                e.target.checked = false;
                showToast('No biometric sensor detected on this device');
                return;
            }

            // Ensure App Lock is enabled with PIN as fallback
            if (!isAppLockActive()) {
                if (!hasStoredPasscode()) {
                    showToast('Set PIN first', { type: 'error' });
                    e.target.checked = false;
                    openPasscodeSetup('CREATE');
                    return;
                }
                localStorage.setItem('chitchat_applock', 'true');
                updateAppLockSettingsUI();
            }

            if (bioInfo.type === 'webauthn' && !localStorage.getItem('chitchat_bio_cred_id')) {
                try {
                    showToast('Touch your fingerprint sensor to confirm...');
                    const success = await registerWebAuthnBiometric();
                    if (success) {
                        localStorage.setItem('chitchat_fingerprint', 'true');
                        updateBiometricSettingsUI();
                        showToast('Biometric on', { type: 'success' });
                    } else {
                        e.target.checked = false;
                    }
                } catch (err) {
                    console.warn('Fingerprint registration failed', err);
                    e.target.checked = false;
                    showToast('Fingerprint setup cancelled or unavailable');
                }
            } else {
                localStorage.setItem('chitchat_fingerprint', 'true');
                updateBiometricSettingsUI();
                showToast('Biometric on', { type: 'success' });
            }
        } else {
            localStorage.setItem('chitchat_fingerprint', 'false');
            updateBiometricSettingsUI();
            showToast('Fingerprint unlock disabled');
        }
    });
}

if (setupFingerprintBtn) {
    setupFingerprintBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
            showToast('Touch your fingerprint sensor...');
            const success = await registerWebAuthnBiometric();
            if (success) {
                localStorage.setItem('chitchat_fingerprint', 'true');
                updateBiometricSettingsUI();
                showToast('Biometric ready', { type: 'success' });
            }
        } catch (err) {
            console.warn('Setup fingerprint error', err);
            showToast('Fingerprint registration cancelled');
        }
    });
}

function checkAppLockOnLaunch() {
    if (isAppLockActive()) {
        lockApp(true);
    }
}

// Capacitor and web lifecycle listeners
if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    try {
        window.Capacitor.Plugins.App.addListener('appStateChange', (state) => {
            if (state.isActive && isAppLockActive() && !isAppLockedSession) {
                lockApp();
            }
        });
    } catch (e) { }
}

let awayTimestamp = 0;
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        awayTimestamp = Date.now();
    } else {
        if (isAppLockActive() && awayTimestamp > 0 && (Date.now() - awayTimestamp > 45000)) {
            lockApp();
        }
        awayTimestamp = 0;
    }
});

function closeLightbox() {
    if (lightbox) closeModalAnimated(lightbox);
    if (lightboxImg) {
        lightboxImg.src = '';
        lightboxImg.classList.remove('hidden');
    }
    if (lightboxVideo) {
        try { lightboxVideo.pause(); } catch (e) { }
        lightboxVideo.src = '';
        lightboxVideo.classList.add('hidden');
    }
}
if (lightbox) {
    lightbox.addEventListener('click', (e) => {
        if (e.target.closest('#lightbox-video, .lightbox-header-bar')) return;
        closeLightbox();
    });
}

function saveUserLocally() {
    try {
        localStorage.setItem('chitchat_user', JSON.stringify(currentUser));
    } catch (e) {
        console.warn('Failed to save user to localStorage:', e);
        // If avatar string is too large, fallback to saving without base64 or clear old items if needed
        try {
            const copy = { ...currentUser };
            if (copy.avatar && copy.avatar.startsWith('data:')) {
                // If storing custom image exceeded quota, fallback to offline cat avatar for local persistence
                copy.avatar = getDefaultCatAvatar(copy.name || 'Alex');
            }
            localStorage.setItem('chitchat_user', JSON.stringify(copy));
        } catch (e2) {
            console.error('LocalStorage error:', e2);
        }
    }
}

function syncUserAvatarUI() {
    if (!currentUser) return;
    const url = getSafeAvatarUrl(currentUser.avatar, currentUser.name || 'Alex');

    const elements = [
        document.getElementById('avatar-preview'),
        document.getElementById('settings-avatar-preview'),
        document.getElementById('settings-card-avatar'),
        document.getElementById('lobby-user-avatar')
    ];

    elements.forEach(img => {
        if (img) {
            delete img.dataset.avatarErrored;
            img.src = url;
        }
    });
}

if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) {
    try { window.Capacitor.Plugins.LocalNotifications.requestPermissions(); } catch (e) { }
} else if ("Notification" in window && Notification.permission !== "granted" && Notification.permission !== "denied") {
    try { Notification.requestPermission(); } catch (e) { }
}

function getSweetheartSvgDataUrl(customColor) {
    const currentTheme = (typeof document !== 'undefined' && document.body) ? (document.body.getAttribute('data-theme') || 'emerald') : 'emerald';
    let c1 = '#4ade80', c2 = '#22c55e', c3 = '#15803d';

    if (customColor && customColor.startsWith('#')) {
        c1 = customColor; c2 = customColor; c3 = customColor;
    } else if (currentTheme === 'pink') {
        c1 = '#fb7185'; c2 = '#f43f5e'; c3 = '#be123c';
    } else if (currentTheme === 'dark') {
        c1 = '#34d399'; c2 = '#10b981'; c3 = '#047857';
    } else if (currentTheme === 'light') {
        c1 = '#34d399'; c2 = '#10b981'; c3 = '#059669';
    } else if (currentTheme === 'emerald') {
        c1 = '#4ade80'; c2 = '#22c55e'; c3 = '#15803d';
    } else {
        const computedAccent = (typeof document !== 'undefined' && document.body) ? getComputedStyle(document.body).getPropertyValue('--accent').trim() : '';
        c1 = computedAccent || '#10b981';
        c2 = c1;
        c3 = c1;
    }

    const enc1 = encodeURIComponent(c1);
    const enc2 = encodeURIComponent(c2);
    const enc3 = encodeURIComponent(c3);

    return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200' width='200' height='200'%3E%3Cdefs%3E%3CradialGradient id='hg' cx='40%25' cy='35%25' r='65%25'%3E%3Cstop offset='0%25' stop-color='${enc1}' stop-opacity='0.9'/%3E%3Cstop offset='50%25' stop-color='${enc2}' stop-opacity='0.8'/%3E%3Cstop offset='100%25' stop-color='${enc3}' stop-opacity='0.7'/%3E%3C/radialGradient%3E%3ClinearGradient id='hh' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='%23ffffff' stop-opacity='0.45'/%3E%3Cstop offset='45%25' stop-color='%23ffffff' stop-opacity='0.1'/%3E%3Cstop offset='100%25' stop-color='%23000000' stop-opacity='0.2'/%3E%3C/linearGradient%3E%3Cfilter id='f' x='-20%25' y='-20%25' width='140%25' height='140%25'%3E%3CfeGaussianBlur stdDeviation='5' result='b'/%3E%3CfeComposite in='SourceGraphic' in2='b' operator='over'/%3E%3C/filter%3E%3C/defs%3E%3Cpath d='M 100 68 C 75 32, 35 42, 35 85 C 35 125, 100 162, 100 162 C 100 162, 165 125, 165 85 C 165 42, 125 32, 100 68 Z' fill='url(%23hg)' filter='url(%23f)'/%3E%3Cpath d='M 100 68 C 75 32, 35 42, 35 85 C 35 125, 100 162, 100 162 C 100 162, 165 125, 165 85 C 165 42, 125 32, 100 68 Z' fill='url(%23hh)'/%3E%3Cg transform='translate(136, 68)'%3E%3Cpath d='M 0 -13 Q 0 0 13 0 Q 0 0 0 13 Q 0 0 -13 0 Q 0 0 0 -13 Z' fill='%23ffffff' opacity='0.95'/%3E%3Ccircle cx='0' cy='0' r='2.5' fill='%23ffffff'/%3E%3C/g%3E%3Cg transform='translate(78, 120)'%3E%3Cpath d='M 0 -10 Q 0 0 10 0 Q 0 0 0 10 Q 0 0 -10 0 Q 0 0 0 -10 Z' fill='%23ffffff' opacity='0.95'/%3E%3Ccircle cx='0' cy='0' r='2' fill='%23ffffff'/%3E%3C/g%3E%3C/svg%3E")`;
}

function getFlirtSvgDataUrl(customColor) {
    const currentTheme = (typeof document !== 'undefined' && document.body) ? (document.body.getAttribute('data-theme') || 'emerald') : 'emerald';
    let pFill = '#22c55e', pShadow = '#14532d', sFill = '#4ade80', sShadow = '#166534', txtColor = 'rgba(255,255,255,0.95)';

    if (customColor && customColor.startsWith('#')) {
        pFill = customColor; pShadow = customColor;
        sFill = customColor; sShadow = customColor;
    } else if (currentTheme === 'pink') {
        pFill = '#f43f5e'; pShadow = '#881337';
        sFill = '#fb7185'; sShadow = '#9f1239';
    } else if (currentTheme === 'dark') {
        pFill = '#10b981'; pShadow = '#022c22';
        sFill = '#34d399'; sShadow = '#064e3b';
    } else if (currentTheme === 'light') {
        pFill = '#10b981'; pShadow = '#065f46';
        sFill = '#34d399'; sShadow = '#047857';
    } else if (currentTheme === 'emerald') {
        pFill = '#22c55e'; pShadow = '#14532d';
        sFill = '#4ade80'; sShadow = '#166534';
    } else {
        const computedAccent = (typeof document !== 'undefined' && document.body) ? getComputedStyle(document.body).getPropertyValue('--accent').trim() : '';
        if (computedAccent) {
            pFill = computedAccent; pShadow = computedAccent;
            sFill = computedAccent; sShadow = computedAccent;
        }
    }

    const epFill = encodeURIComponent(pFill);
    const epShadow = encodeURIComponent(pShadow);
    const esFill = encodeURIComponent(sFill);
    const esShadow = encodeURIComponent(sShadow);
    const etxt = encodeURIComponent(txtColor);

    const hD = "M 0 -18 C -22 -38, -44 -16, -44 8 C -44 32, 0 62, 0 62 C 0 62, 44 32, 44 8 C 44 -16, 22 -38, 0 -18 Z";

    const svg = `%3Csvg xmlns='http://www.w3.org/2000/svg' width='100%25' height='100%25' viewBox='0 0 320 480' preserveAspectRatio='xMidYMid slice'%3E` +
        `%3Cdefs%3E` +
        `%3ClinearGradient id='hl' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E` +
        `%3Cstop offset='0%25' stop-color='%23ffffff' stop-opacity='0.42'/%3E` +
        `%3Cstop offset='100%25' stop-color='%23000000' stop-opacity='0.22'/%3E` +
        `%3C/linearGradient%3E` +
        `%3C/defs%3E` +
        `%3Cg transform='translate(135, 205) rotate(-10) scale(1.35)'%3E` +
        `%3Cpath d='${hD}' fill='${epShadow}' transform='translate(6, 8)'/%3E` +
        `%3Cpath d='${hD}' fill='${epFill}'/%3E` +
        `%3Cpath d='${hD}' fill='url(%23hl)'/%3E` +
        `%3C/g%3E` +
        `%3Cg transform='translate(205, 305) rotate(12) scale(0.95)'%3E` +
        `%3Cpath d='${hD}' fill='${esShadow}' transform='translate(5, 6.5)'/%3E` +
        `%3Cpath d='${hD}' fill='${esFill}'/%3E` +
        `%3Cpath d='${hD}' fill='url(%23hl)'/%3E` +
        `%3Ctext x='0' y='8' font-size='15' font-weight='900' font-family='sans-serif' fill='${etxt}' text-anchor='middle' letter-spacing='1'%3Exoxo%3C/text%3E` +
        `%3C/g%3E` +
        `%3Cg transform='translate(125, 400) rotate(-6) scale(0.9)'%3E` +
        `%3Cpath d='${hD}' fill='${epShadow}' transform='translate(4.5, 6)'/%3E` +
        `%3Cpath d='${hD}' fill='${epFill}'/%3E` +
        `%3Cpath d='${hD}' fill='url(%23hl)'/%3E` +
        `%3C/g%3E` +
        `%3Cg transform='translate(225, 115) rotate(14) scale(1.0)'%3E` +
        `%3Cpath d='${hD}' fill='${esShadow}' transform='translate(5, 6.5)'/%3E` +
        `%3Cpath d='${hD}' fill='${esFill}'/%3E` +
        `%3Cpath d='${hD}' fill='url(%23hl)'/%3E` +
        `%3C/g%3E` +
        `%3Cg transform='translate(85, 75) rotate(-14) scale(0.85)'%3E` +
        `%3Cpath d='${hD}' fill='${epShadow}' transform='translate(4, 5)'/%3E` +
        `%3Cpath d='${hD}' fill='${epFill}'/%3E` +
        `%3Cpath d='${hD}' fill='url(%23hl)'/%3E` +
        `%3C/g%3E` +
        `%3Cg transform='translate(295, 215) rotate(-8) scale(0.85)'%3E` +
        `%3Cpath d='${hD}' fill='${esShadow}' transform='translate(4, 5)'/%3E` +
        `%3Cpath d='${hD}' fill='${esFill}'/%3E` +
        `%3Cpath d='${hD}' fill='url(%23hl)'/%3E` +
        `%3C/g%3E` +
        `%3C/svg%3E`;

    return `url("data:image/svg+xml,${svg}")`;
}

const WALLPAPER_ALIASES = {
    'doodle': 'cat-sketch',
    'cute-paws': 'paw-trail',
    'constellation': 'night-sky'
};

const WALLPAPER_PATTERNS = {
    'default': {
        name: 'Default',
        bgImage: 'radial-gradient(rgba(100, 116, 139, 0.22) 1.2px, transparent 1.2px)',
        bgSize: '18px 18px',
        bgRepeat: 'repeat'
    },
    'cat-sketch': {
        name: 'Cat Sketch',
        bgSize: '120px 120px',
        bgRepeat: 'repeat',
        themeImages: {
            emerald: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMjAnIGhlaWdodD0nMTIwJyBmaWxsPSdub25lJyBzdHJva2U9JyMwNjRlM2InIHN0cm9rZS1vcGFjaXR5PScwLjE0JyBzdHJva2Utd2lkdGg9JzEuOCcgc3Ryb2tlLWxpbmVjYXA9J3JvdW5kJyBzdHJva2UtbGluZWpvaW49J3JvdW5kJz48cGF0aCBkPSdNMTggNDYgTDIwIDI2IEwzMCAzNSBMNDAgMjYgTDQyIDQ2Jy8+PGNpcmNsZSBjeD0nMjUnIGN5PSc0MScgcj0nMS4zJyBmaWxsPScjMDY0ZTNiJyBmaWxsLW9wYWNpdHk9JzAuMTQnIHN0cm9rZT0nbm9uZScvPjxjaXJjbGUgY3g9JzM1JyBjeT0nNDEnIHI9JzEuMycgZmlsbD0nIzA2NGUzYicgZmlsbC1vcGFjaXR5PScwLjE0JyBzdHJva2U9J25vbmUnLz48cGF0aCBkPSdNNzQgMTAwIEw3NiA4MiBMODYgOTAgTDk2IDgyIEw5OCAxMDAnLz48cGF0aCBkPSdNODIgOTQgcTQgMyA4IDAnLz48cGF0aCBkPSdNOTIgMjYgdjggTTg4IDMwIGg4JyBzdHJva2U9JyMxMGI5ODEnIHN0cm9rZS1vcGFjaXR5PScwLjI2Jy8+PGNpcmNsZSBjeD0nMjYnIGN5PSc5Micgcj0nMi44JyBzdHJva2U9JyNmNTllMGInIHN0cm9rZS1vcGFjaXR5PScwLjI2Jy8+PC9zdmc+")',
            light: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMjAnIGhlaWdodD0nMTIwJyBmaWxsPSdub25lJyBzdHJva2U9JyMwNjRlM2InIHN0cm9rZS1vcGFjaXR5PScwLjE0JyBzdHJva2Utd2lkdGg9JzEuOCcgc3Ryb2tlLWxpbmVjYXA9J3JvdW5kJyBzdHJva2UtbGluZWpvaW49J3JvdW5kJz48cGF0aCBkPSdNMTggNDYgTDIwIDI2IEwzMCAzNSBMNDAgMjYgTDQyIDQ2Jy8+PGNpcmNsZSBjeD0nMjUnIGN5PSc0MScgcj0nMS4zJyBmaWxsPScjMDY0ZTNiJyBmaWxsLW9wYWNpdHk9JzAuMTQnIHN0cm9rZT0nbm9uZScvPjxjaXJjbGUgY3g9JzM1JyBjeT0nNDEnIHI9JzEuMycgZmlsbD0nIzA2NGUzYicgZmlsbC1vcGFjaXR5PScwLjE0JyBzdHJva2U9J25vbmUnLz48cGF0aCBkPSdNNzQgMTAwIEw3NiA4MiBMODYgOTAgTDk2IDgyIEw5OCAxMDAnLz48cGF0aCBkPSdNODIgOTQgcTQgMyA4IDAnLz48cGF0aCBkPSdNOTIgMjYgdjggTTg4IDMwIGg4JyBzdHJva2U9JyMxMGI5ODEnIHN0cm9rZS1vcGFjaXR5PScwLjI2Jy8+PGNpcmNsZSBjeD0nMjYnIGN5PSc5Micgcj0nMi44JyBzdHJva2U9JyNmNTllMGInIHN0cm9rZS1vcGFjaXR5PScwLjI2Jy8+PC9zdmc+")',
            dark: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMjAnIGhlaWdodD0nMTIwJyBmaWxsPSdub25lJyBzdHJva2U9JyM2ZWU3YjcnIHN0cm9rZS1vcGFjaXR5PScwLjEzJyBzdHJva2Utd2lkdGg9JzEuOCcgc3Ryb2tlLWxpbmVjYXA9J3JvdW5kJyBzdHJva2UtbGluZWpvaW49J3JvdW5kJz48cGF0aCBkPSdNMTggNDYgTDIwIDI2IEwzMCAzNSBMNDAgMjYgTDQyIDQ2Jy8+PGNpcmNsZSBjeD0nMjUnIGN5PSc0MScgcj0nMS4zJyBmaWxsPScjNmVlN2I3JyBmaWxsLW9wYWNpdHk9JzAuMTMnIHN0cm9rZT0nbm9uZScvPjxjaXJjbGUgY3g9JzM1JyBjeT0nNDEnIHI9JzEuMycgZmlsbD0nIzZlZTdiNycgZmlsbC1vcGFjaXR5PScwLjEzJyBzdHJva2U9J25vbmUnLz48cGF0aCBkPSdNNzQgMTAwIEw3NiA4MiBMODYgOTAgTDk2IDgyIEw5OCAxMDAnLz48cGF0aCBkPSdNODIgOTQgcTQgMyA4IDAnLz48cGF0aCBkPSdNOTIgMjYgdjggTTg4IDMwIGg4JyBzdHJva2U9JyMzNGQzOTknIHN0cm9rZS1vcGFjaXR5PScwLjI1Jy8+PGNpcmNsZSBjeD0nMjYnIGN5PSc5Micgcj0nMi44JyBzdHJva2U9JyNmZGU2OGEnIHN0cm9rZS1vcGFjaXR5PScwLjI1Jy8+PC9zdmc+")',
            pink: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMjAnIGhlaWdodD0nMTIwJyBmaWxsPSdub25lJyBzdHJva2U9JyNiZTE4NWQnIHN0cm9rZS1vcGFjaXR5PScwLjEzJyBzdHJva2Utd2lkdGg9JzEuOCcgc3Ryb2tlLWxpbmVjYXA9J3JvdW5kJyBzdHJva2UtbGluZWpvaW49J3JvdW5kJz48cGF0aCBkPSdNMTggNDYgTDIwIDI2IEwzMCAzNSBMNDAgMjYgTDQyIDQ2Jy8+PGNpcmNsZSBjeD0nMjUnIGN5PSc0MScgcj0nMS4zJyBmaWxsPScjYmUxODVkJyBmaWxsLW9wYWNpdHk9JzAuMTMnIHN0cm9rZT0nbm9uZScvPjxjaXJjbGUgY3g9JzM1JyBjeT0nNDEnIHI9JzEuMycgZmlsbD0nI2JlMTg1ZCcgZmlsbC1vcGFjaXR5PScwLjEzJyBzdHJva2U9J25vbmUnLz48cGF0aCBkPSdNNzQgMTAwIEw3NiA4MiBMODYgOTAgTDk2IDgyIEw5OCAxMDAnLz48cGF0aCBkPSdNODIgOTQgcTQgMyA4IDAnLz48cGF0aCBkPSdNOTIgMjYgdjggTTg4IDMwIGg4JyBzdHJva2U9JyNlYzQ4OTknIHN0cm9rZS1vcGFjaXR5PScwLjI1Jy8+PGNpcmNsZSBjeD0nMjYnIGN5PSc5Micgcj0nMi44JyBzdHJva2U9JyNmNTllMGInIHN0cm9rZS1vcGFjaXR5PScwLjI1Jy8+PC9zdmc+")'
        }
    },
    'paw-trail': {
        name: 'Paw Trail',
        bgSize: '96px 96px',
        bgRepeat: 'repeat',
        themeImages: {
            emerald: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPSc5NicgaGVpZ2h0PSc5NicgZmlsbD0nIzA2NGUzYicgZmlsbC1vcGFjaXR5PScwLjEnPjxnIHRyYW5zZm9ybT0ndHJhbnNsYXRlKDE4IDE4KSByb3RhdGUoLTE4KSc+PGVsbGlwc2UgY3g9JzEwJyBjeT0nMTQnIHJ4PSc1LjgnIHJ5PSc0LjgnLz48Y2lyY2xlIGN4PSc0JyBjeT0nNycgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTAnIGN5PSc1JyByPScyLjMnLz48Y2lyY2xlIGN4PScxNicgY3k9JzcnIHI9JzIuMycvPjwvZz48ZyB0cmFuc2Zvcm09J3RyYW5zbGF0ZSg1OCA1Nikgcm90YXRlKDE0KSc+PGVsbGlwc2UgY3g9JzEwJyBjeT0nMTQnIHJ4PSc1LjgnIHJ5PSc0LjgnLz48Y2lyY2xlIGN4PSc0JyBjeT0nNycgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTAnIGN5PSc1JyByPScyLjMnLz48Y2lyY2xlIGN4PScxNicgY3k9JzcnIHI9JzIuMycvPjwvZz48L3N2Zz4=")',
            light: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPSc5NicgaGVpZ2h0PSc5NicgZmlsbD0nIzA2NGUzYicgZmlsbC1vcGFjaXR5PScwLjEnPjxnIHRyYW5zZm9ybT0ndHJhbnNsYXRlKDE4IDE4KSByb3RhdGUoLTE4KSc+PGVsbGlwc2UgY3g9JzEwJyBjeT0nMTQnIHJ4PSc1LjgnIHJ5PSc0LjgnLz48Y2lyY2xlIGN4PSc0JyBjeT0nNycgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTAnIGN5PSc1JyByPScyLjMnLz48Y2lyY2xlIGN4PScxNicgY3k9JzcnIHI9JzIuMycvPjwvZz48ZyB0cmFuc2Zvcm09J3RyYW5zbGF0ZSg1OCA1Nikgcm90YXRlKDE0KSc+PGVsbGlwc2UgY3g9JzEwJyBjeT0nMTQnIHJ4PSc1LjgnIHJ5PSc0LjgnLz48Y2lyY2xlIGN4PSc0JyBjeT0nNycgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTAnIGN5PSc1JyByPScyLjMnLz48Y2lyY2xlIGN4PScxNicgY3k9JzcnIHI9JzIuMycvPjwvZz48L3N2Zz4=")',
            dark: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPSc5NicgaGVpZ2h0PSc5NicgZmlsbD0nIzZlZTdiNycgZmlsbC1vcGFjaXR5PScwLjExJz48ZyB0cmFuc2Zvcm09J3RyYW5zbGF0ZSgxOCAxOCkgcm90YXRlKC0xOCknPjxlbGxpcHNlIGN4PScxMCcgY3k9JzE0JyByeD0nNS44JyByeT0nNC44Jy8+PGNpcmNsZSBjeD0nNCcgY3k9JzcnIHI9JzIuMycvPjxjaXJjbGUgY3g9JzEwJyBjeT0nNScgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTYnIGN5PSc3JyByPScyLjMnLz48L2c+PGcgdHJhbnNmb3JtPSd0cmFuc2xhdGUoNTggNTYpIHJvdGF0ZSgxNCknPjxlbGxpcHNlIGN4PScxMCcgY3k9JzE0JyByeD0nNS44JyByeT0nNC44Jy8+PGNpcmNsZSBjeD0nNCcgY3k9JzcnIHI9JzIuMycvPjxjaXJjbGUgY3g9JzEwJyBjeT0nNScgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTYnIGN5PSc3JyByPScyLjMnLz48L2c+PC9zdmc+")',
            pink: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPSc5NicgaGVpZ2h0PSc5NicgZmlsbD0nI2RiMjc3NycgZmlsbC1vcGFjaXR5PScwLjExJz48ZyB0cmFuc2Zvcm09J3RyYW5zbGF0ZSgxOCAxOCkgcm90YXRlKC0xOCknPjxlbGxpcHNlIGN4PScxMCcgY3k9JzE0JyByeD0nNS44JyByeT0nNC44Jy8+PGNpcmNsZSBjeD0nNCcgY3k9JzcnIHI9JzIuMycvPjxjaXJjbGUgY3g9JzEwJyBjeT0nNScgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTYnIGN5PSc3JyByPScyLjMnLz48L2c+PGcgdHJhbnNmb3JtPSd0cmFuc2xhdGUoNTggNTYpIHJvdGF0ZSgxNCknPjxlbGxpcHNlIGN4PScxMCcgY3k9JzE0JyByeD0nNS44JyByeT0nNC44Jy8+PGNpcmNsZSBjeD0nNCcgY3k9JzcnIHI9JzIuMycvPjxjaXJjbGUgY3g9JzEwJyBjeT0nNScgcj0nMi4zJy8+PGNpcmNsZSBjeD0nMTYnIGN5PSc3JyByPScyLjMnLz48L2c+PC9zdmc+")'
        }
    },
    'night-sky': {
        name: 'Night Sky',
        bgSize: '110px 110px',
        bgRepeat: 'repeat',
        themeImages: {
            emerald: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMTAnIGhlaWdodD0nMTEwJyBmaWxsPSdub25lJz48cGF0aCBkPSdNMjIgMjIgbDE2IDggbC03IDE4JyBzdHJva2U9JyM2MzY2ZjEnIHN0cm9rZS1vcGFjaXR5PScwLjE4JyBzdHJva2Utd2lkdGg9JzEuMycvPjxjaXJjbGUgY3g9JzIyJyBjeT0nMjInIHI9JzIuMScgZmlsbD0nIzYzNjZmMScgZmlsbC1vcGFjaXR5PScwLjI4Jy8+PGNpcmNsZSBjeD0nMzgnIGN5PSczMCcgcj0nMS43JyBmaWxsPScjNjM2NmYxJyBmaWxsLW9wYWNpdHk9JzAuMjgnLz48Y2lyY2xlIGN4PSczMScgY3k9JzQ4JyByPScxLjcnIGZpbGw9JyM2MzY2ZjEnIGZpbGwtb3BhY2l0eT0nMC4yNCcvPjxwYXRoIGQ9J003OCA2NiBhOSA5IDAgMSAwIDggMTMgYTcgNyAwIDEgMSAtOCAtMTMgeicgZmlsbD0nIzgxOGNmOCcgZmlsbC1vcGFjaXR5PScwLjI0Jy8+PGNpcmNsZSBjeD0nNzgnIGN5PScyNicgcj0nMS41JyBmaWxsPScjNjM2NmYxJyBmaWxsLW9wYWNpdHk9JzAuMjMnLz48Y2lyY2xlIGN4PScyMicgY3k9Jzg2JyByPScxLjUnIGZpbGw9JyM2MzY2ZjEnIGZpbGwtb3BhY2l0eT0nMC4yMycvPjwvc3ZnPg==")',
            light: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMTAnIGhlaWdodD0nMTEwJyBmaWxsPSdub25lJz48cGF0aCBkPSdNMjIgMjIgbDE2IDggbC03IDE4JyBzdHJva2U9JyM2MzY2ZjEnIHN0cm9rZS1vcGFjaXR5PScwLjE4JyBzdHJva2Utd2lkdGg9JzEuMycvPjxjaXJjbGUgY3g9JzIyJyBjeT0nMjInIHI9JzIuMScgZmlsbD0nIzYzNjZmMScgZmlsbC1vcGFjaXR5PScwLjI4Jy8+PGNpcmNsZSBjeD0nMzgnIGN5PSczMCcgcj0nMS43JyBmaWxsPScjNjM2NmYxJyBmaWxsLW9wYWNpdHk9JzAuMjgnLz48Y2lyY2xlIGN4PSczMScgY3k9JzQ4JyByPScxLjcnIGZpbGw9JyM2MzY2ZjEnIGZpbGwtb3BhY2l0eT0nMC4yNCcvPjxwYXRoIGQ9J003OCA2NiBhOSA5IDAgMSAwIDggMTMgYTcgNyAwIDEgMSAtOCAtMTMgeicgZmlsbD0nIzgxOGNmOCcgZmlsbC1vcGFjaXR5PScwLjI0Jy8+PGNpcmNsZSBjeD0nNzgnIGN5PScyNicgcj0nMS41JyBmaWxsPScjNjM2NmYxJyBmaWxsLW9wYWNpdHk9JzAuMjMnLz48Y2lyY2xlIGN4PScyMicgY3k9Jzg2JyByPScxLjUnIGZpbGw9JyM2MzY2ZjEnIGZpbGwtb3BhY2l0eT0nMC4yMycvPjwvc3ZnPg==")',
            dark: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMTAnIGhlaWdodD0nMTEwJyBmaWxsPSdub25lJz48cGF0aCBkPSdNMjIgMjIgbDE2IDggbC03IDE4JyBzdHJva2U9JyNhNWI0ZmMnIHN0cm9rZS1vcGFjaXR5PScwLjIyJyBzdHJva2Utd2lkdGg9JzEuMycvPjxjaXJjbGUgY3g9JzIyJyBjeT0nMjInIHI9JzIuMScgZmlsbD0nI2M3ZDJmZScgZmlsbC1vcGFjaXR5PScwLjMyJy8+PGNpcmNsZSBjeD0nMzgnIGN5PSczMCcgcj0nMS43JyBmaWxsPScjYzdkMmZlJyBmaWxsLW9wYWNpdHk9JzAuMzInLz48Y2lyY2xlIGN4PSczMScgY3k9JzQ4JyByPScxLjcnIGZpbGw9JyNjN2QyZmUnIGZpbGwtb3BhY2l0eT0nMC4yOCcvPjxwYXRoIGQ9J003OCA2NiBhOSA5IDAgMSAwIDggMTMgYTcgNyAwIDEgMSAtOCAtMTMgeicgZmlsbD0nI2E1YjRmYycgZmlsbC1vcGFjaXR5PScwLjI4Jy8+PGNpcmNsZSBjeD0nNzgnIGN5PScyNicgcj0nMS41JyBmaWxsPScjYzdkMmZlJyBmaWxsLW9wYWNpdHk9JzAuMjcnLz48Y2lyY2xlIGN4PScyMicgY3k9Jzg2JyByPScxLjUnIGZpbGw9JyNjN2QyZmUnIGZpbGwtb3BhY2l0eT0nMC4yNycvPjwvc3ZnPg==")',
            pink: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMTAnIGhlaWdodD0nMTEwJyBmaWxsPSdub25lJz48cGF0aCBkPSdNMjIgMjIgbDE2IDggbC03IDE4JyBzdHJva2U9JyNjMDg0ZmMnIHN0cm9rZS1vcGFjaXR5PScwLjE4JyBzdHJva2Utd2lkdGg9JzEuMycvPjxjaXJjbGUgY3g9JzIyJyBjeT0nMjInIHI9JzIuMScgZmlsbD0nI2VjNDg5OScgZmlsbC1vcGFjaXR5PScwLjI4Jy8+PGNpcmNsZSBjeD0nMzgnIGN5PSczMCcgcj0nMS43JyBmaWxsPScjZWM0ODk5JyBmaWxsLW9wYWNpdHk9JzAuMjgnLz48Y2lyY2xlIGN4PSczMScgY3k9JzQ4JyByPScxLjcnIGZpbGw9JyNlYzQ4OTknIGZpbGwtb3BhY2l0eT0nMC4yNCcvPjxwYXRoIGQ9J003OCA2NiBhOSA5IDAgMSAwIDggMTMgYTcgNyAwIDEgMSAtOCAtMTMgeicgZmlsbD0nI2E4NTVmNycgZmlsbC1vcGFjaXR5PScwLjI0Jy8+PGNpcmNsZSBjeD0nNzgnIGN5PScyNicgcj0nMS41JyBmaWxsPScjZWM0ODk5JyBmaWxsLW9wYWNpdHk9JzAuMjMnLz48Y2lyY2xlIGN4PScyMicgY3k9Jzg2JyByPScxLjUnIGZpbGw9JyNlYzQ4OTknIGZpbGwtb3BhY2l0eT0nMC4yMycvPjwvc3ZnPg==")'
        }
    }
};

const savedGlobalWallpaper = localStorage.getItem('chitchat_global_wallpaper');
if (savedGlobalWallpaper) {
    applyChatWallpaper(savedGlobalWallpaper);
}

try { history.replaceState({ screen: 'exit' }, '', '#exit'); } catch (e) { }
const savedUser = localStorage.getItem('chitchat_user');
if (savedUser) {
    try {
        const parsedUser = JSON.parse(savedUser);
        currentUser = { ...currentUser, ...parsedUser, id: savedUserId };
        if (currentUser.avatar && currentUser.avatar.includes('bottts')) {
            currentUser.avatar = getDefaultCatAvatar(currentUser.name || 'Alex');
        }
        if (usernameInput) usernameInput.value = currentUser.name || '';
        syncUserAvatarUI();
        const setUsername = document.getElementById('settings-username');
        if (setUsername) setUsername.value = currentUser.name || '';
        const setAbout = document.getElementById('settings-about');
        if (setAbout) setAbout.value = currentUser.about || '';
        const setBubbleColor = document.getElementById('settings-bubble-color');
        if (setBubbleColor) setBubbleColor.value = currentUser.color || '#dcf8c6';
    } catch (e) {
        console.error('Error loading saved user', e);
    }
}

// Starting Page Setup Logic
const btnRandomAvatar = document.getElementById('btn-random-avatar');
if (btnRandomAvatar) {
    btnRandomAvatar.onclick = () => {
        hapticFeedback('medium');
        const others = CAT_AVATARS.filter(u => u !== currentUser.avatar);
        currentUser.avatar = others[Math.floor(Math.random() * others.length)] || CAT_AVATARS[0];
        syncUserAvatarUI();
    };
}

// Upload Photo Triggers
const btnTriggerUpload = document.getElementById('btn-trigger-upload');
const btnUploadAvatarText = document.getElementById('btn-upload-avatar-text');
const avatarPreviewContainer = document.getElementById('avatar-preview-container');

const settingsAvatarContainer = document.getElementById('settings-avatar-container');
if (settingsAvatarContainer) settingsAvatarContainer.onclick = () => { if (profilePicUpload) profilePicUpload.click(); };
if (btnTriggerUpload) btnTriggerUpload.onclick = (e) => { e.stopPropagation(); if (profilePicUpload) profilePicUpload.click(); };
if (btnUploadAvatarText) btnUploadAvatarText.onclick = () => { if (profilePicUpload) profilePicUpload.click(); };
if (avatarPreviewContainer) avatarPreviewContainer.onclick = () => { if (profilePicUpload) profilePicUpload.click(); };

// Real-time Theme Selector Pills
document.querySelectorAll('.login-theme-pills .theme-pill').forEach(pill => {
    pill.onclick = () => {
        hapticFeedback('light');
        const themeChoice = pill.dataset.themeChoice;
        applyTheme(themeChoice);
    };
});

// ========================================================
// 🌸 CUTE & WELL-OPTIMIZED APP OPENING ANIMATION CONTROLLER
// ========================================================
let appOpeningFinished = false;
let completeAppOpening = null;

function playAppOpeningAnimation() {
    const screen = document.getElementById('loading-screen');
    if (!screen) {
        appOpeningFinished = true;
        return;
    }

    const fillEl = document.getElementById('loading-progress-fill');
    const textEl = document.getElementById('loading-sub-text');
    const percentEl = document.getElementById('loading-percent-text');
    const logoBox = document.getElementById('loading-logo-box');

    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isStandalonePWA = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;

    let isDismissed = false;

    function finishSequence() {
        if (isDismissed) return;
        isDismissed = true;
        appOpeningFinished = true;

        if (fillEl) fillEl.style.width = '100%';
        if (percentEl) percentEl.textContent = '100%';
        if (textEl) textEl.textContent = 'Ready';

        if (logoBox && !prefersReducedMotion && !isStandalonePWA) {
            logoBox.classList.add('pop-celebrate');
        }

        try {
            if (!isStandalonePWA && typeof hapticFeedback === 'function') hapticFeedback('light');
        } catch (e) { }

        const exitDelay = (prefersReducedMotion || isStandalonePWA) ? 0 : 120;
        const fadeMs = (prefersReducedMotion || isStandalonePWA) ? 180 : 280;
        setTimeout(() => {
            screen.classList.add('fade-out');
            setTimeout(() => {
                screen.classList.add('hidden');
                screen.style.display = 'none';
                if (typeof checkAppLockOnLaunch === 'function') {
                    checkAppLockOnLaunch();
                }
            }, fadeMs);
        }, exitDelay);
    }

    completeAppOpening = function () {
        if (!isDismissed) {
            finishSequence();
        }
    };

    // In installed PWA mode the OS already showed the app-icon launch splash — skip the duplicate wait
    if (prefersReducedMotion || isStandalonePWA) {
        finishSequence();
        return;
    }

    // Step 1: Initial state
    if (fillEl) fillEl.style.width = '24%';
    if (percentEl) percentEl.textContent = '24%';

    // Step 2: Mid-way (140ms)
    setTimeout(() => {
        if (isDismissed) return;
        if (fillEl) fillEl.style.width = '68%';
        if (percentEl) percentEl.textContent = '68%';
        if (textEl) textEl.textContent = 'Loading';
    }, 140);

    // Step 3: Snappy finish (340ms)
    setTimeout(() => {
        finishSequence();
    }, 340);

    // Safety timeout: guaranteed dismiss by 900ms max
    setTimeout(() => {
        finishSequence();
    }, 900);
}

// Prepare starting route behind the opening curtain
function initAppView() {
    if (appOpeningFinished) {
        const lScreen = document.getElementById('loading-screen');
        if (lScreen) {
            lScreen.classList.add('hidden');
            lScreen.style.display = 'none';
        }
    }

    if (isAppLockActive()) {
        lockApp(false);
    }

    const savedUserStr = localStorage.getItem('chitchat_user');
    let hasName = false;
    if (currentUser && currentUser.name && currentUser.name.trim()) {
        hasName = true;
    } else if (savedUserStr) {
        try {
            const parsed = JSON.parse(savedUserStr);
            if (parsed && parsed.name && parsed.name.trim()) {
                currentUser = parsed;
                hasName = true;
            }
        } catch (e) { }
    }

    if (hasName) {
        if (loginScreen) loginScreen.classList.add('hidden');
        if (location.hash === '#settings') {
            if (roomListScreen) roomListScreen.classList.add('hidden');
            if (chatScreen) chatScreen.classList.add('hidden');
            if (profileScreen) profileScreen.classList.add('hidden');
            if (settingsScreen) settingsScreen.classList.remove('hidden');
            updateSettingsModalUI();
        } else {
            if (roomListScreen) roomListScreen.classList.remove('hidden');
            switchLobbyTab('dm');
            try { history.replaceState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
        }
    } else {
        if (loginScreen) loginScreen.classList.remove('hidden');
        if (roomListScreen) roomListScreen.classList.add('hidden');
        try { history.replaceState({ screen: 'login' }, '', '#login'); } catch (e) { }
    }
}

initAppView();
playAppOpeningAnimation();

function handleProfilePhotoFile(file) {
    if (!file) return;
    const isSvg = (file.type && file.type.toLowerCase().includes('svg')) || /\.svg$/i.test(file.name || '');
    const isImage = !isSvg && ((file.type && file.type.startsWith('image/')) ||
        /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i.test(file.name || ''));

    if (!isImage) {
        showToast('Please select a valid JPG, PNG, GIF, or WebP image file');
        if (profilePicUpload) profilePicUpload.value = '';
        return;
    }

    if (file.size > 15 * 1024 * 1024) {
        showToast('Image is too large. Please select a photo under 15MB.');
        if (profilePicUpload) profilePicUpload.value = '';
        return;
    }

    showToast('Updating…');
    const reader = new FileReader();
    reader.onerror = () => {
        showToast('Failed to read image file');
        if (profilePicUpload) profilePicUpload.value = '';
    };
    reader.onload = (e) => {
        const rawData = e.target.result;
        if (profilePicUpload) profilePicUpload.value = '';
        const isSafeRasterDataUrl = typeof rawData === 'string' && /^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i.test(rawData);

        const img = new Image();
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                const size = 240;
                canvas.width = size;
                canvas.height = size;
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';

                const naturalW = img.naturalWidth || img.width || size;
                const naturalH = img.naturalHeight || img.height || size;
                const minDim = Math.min(naturalW, naturalH);
                const sx = (naturalW - minDim) / 2;
                const sy = (naturalH - minDim) / 2;
                ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);

                const finalAvatar = canvas.toDataURL('image/jpeg', 0.85);
                currentUser.avatar = finalAvatar;
                syncUserAvatarUI();
                document.querySelectorAll('.preset-avatar-item').forEach(el => el.classList.remove('active'));
                saveUserLocally();
                if (socket) socket.emit('update profile', currentUser);
                showToast('Photo updated', { type: 'success' });
            } catch (canvasErr) {
                if (!isSafeRasterDataUrl || rawData.length > 500000) {
                    showToast('Could not process image. Please try another photo.');
                    return;
                }
                currentUser.avatar = rawData;
                syncUserAvatarUI();
                saveUserLocally();
                if (socket) socket.emit('update profile', currentUser);
                showToast('Photo updated', { type: 'success' });
            }
        };
        img.onerror = () => {
            showToast('Invalid or unsupported image file.');
        };
        img.src = rawData;
    };
    reader.readAsDataURL(file);
}

if (profilePicUpload) {
    profilePicUpload.addEventListener('change', function () {
        if (this.files && this.files[0]) {
            handleProfilePhotoFile(this.files[0]);
        }
    });
}

const loginBtn = document.getElementById('login-btn');
if (loginBtn) {
    loginBtn.addEventListener('click', () => {
        hapticFeedback('light');
        if (usernameInput) currentUser.name = usernameInput.value.trim();
        if (!currentUser.name) {
            if (usernameInput) {
                usernameInput.focus();
                usernameInput.style.borderColor = '#ef4444';
                setTimeout(() => { usernameInput.style.borderColor = ''; }, 1500);
            }
            return;
        }
        if (!currentUser.avatar) {
            currentUser.avatar = getDefaultCatAvatar(currentUser.name || 'Alex');
            const setAvatarPrev = document.getElementById('settings-avatar-preview');
            if (setAvatarPrev) setAvatarPrev.src = currentUser.avatar;
        }
        const setUsername = document.getElementById('settings-username');
        if (setUsername) setUsername.value = currentUser.name;
        showScreenAnimated(roomListScreen, 'forward');
        saveUserLocally();
        switchLobbyTab('dm');
        if (typeof checkShowPushPromptCard === 'function') checkShowPushPromptCard();
        try { history.replaceState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
        if (socket) {
            socket.emit('update profile', currentUser);
            socket.emit('get dm list');
        }
    });
}

const settingsBtn = document.getElementById('settings-btn');
if (settingsBtn) {
    settingsBtn.onclick = () => {
        hapticFeedback('light');
        updateSettingsModalUI();
        showScreenAnimated(settingsScreen, 'forward');
        try { history.pushState({ screen: 'settings' }, '', '#settings'); } catch (e) { }
    };
}

function updateSettingsModalUI() {
    const cardAvatar = document.getElementById('settings-card-avatar');
    const cardName = document.getElementById('settings-card-name');
    const cardAbout = document.getElementById('settings-card-about');

    if (cardAvatar) cardAvatar.src = getSafeAvatarUrl(currentUser.avatar, currentUser.name || 'Alex');
    if (cardName) cardName.textContent = currentUser.name || 'Guest User';
    if (cardAbout) cardAbout.textContent = currentUser.about || 'Hey there! I am using KittChat.';

    // Calculate Storage Usage
    const usageText = document.getElementById('storage-usage-text');
    if (usageText) {
        let total = 0;
        for (let x in localStorage) {
            if (Object.prototype.hasOwnProperty.call(localStorage, x)) {
                total += ((localStorage[x].length + x.length) * 2);
            }
        }
        let formatted = (total / 1024).toFixed(1) + ' KB';
        if (total > 1024 * 1024) formatted = (total / (1024 * 1024)).toFixed(2) + ' MB';
        usageText.textContent = formatted;
    }

    // Active Theme highlight
    const currentTheme = document.body.getAttribute('data-theme') || document.documentElement.getAttribute('data-theme') || 'light';
    document.querySelectorAll('.theme-card-btn').forEach(btn => {
        if (btn.dataset.themeVal === currentTheme) btn.classList.add('active');
        else btn.classList.remove('active');
    });

    const savedFontSize = localStorage.getItem('chitchat_font_size') || '15px';
    if (typeof applyChatFontSize === 'function') {
        applyChatFontSize(savedFontSize);
    }

    // Show exact installed app version & check live server for newer release
    const verEl = document.getElementById('app-version-text');
    const footerVerEl = document.getElementById('settings-version-footer');
    const updateBtn = document.getElementById('btn-app-update');
    if (verEl) verEl.textContent = `${KITTCHAT_VERSION} · Checking...`;
    if (footerVerEl) footerVerEl.textContent = `KittChat ${KITTCHAT_VERSION}`;
    if (updateBtn) updateBtn.classList.remove('has-update');
    fetch('/sw.js', { cache: 'no-store' })
        .then(r => r.ok ? r.text() : '')
        .then(txt => {
            const m = /CACHE_NAME\s*=\s*['"]kittchat-shell-(v\d+)['"]/.exec(txt || '');
            if (!m) {
                if (verEl) verEl.textContent = KITTCHAT_VERSION;
                return;
            }
            const liveVer = m[1];
            const curNum = parseInt(KITTCHAT_VERSION.slice(1), 10) || 0;
            const liveNum = parseInt(liveVer.slice(1), 10) || 0;
            if (liveNum > curNum) {
                if (verEl) verEl.textContent = `${KITTCHAT_VERSION} → ${liveVer} available`;
                if (updateBtn) {
                    updateBtn.textContent = `Update ${liveVer}`;
                    updateBtn.classList.add('has-update');
                }
            } else {
                if (verEl) verEl.textContent = `${KITTCHAT_VERSION} · Up to date`;
                if (updateBtn) updateBtn.textContent = 'Update';
            }
        })
        .catch(() => {
            if (verEl) verEl.textContent = KITTCHAT_VERSION;
        });
}

// Close Settings page
const closeSettingsPageBtn = document.getElementById('close-settings-page-btn');
if (closeSettingsPageBtn) {
    closeSettingsPageBtn.onclick = (e) => {
        if (e) { e.preventDefault(); e.stopPropagation(); }
        hapticFeedback('light');
        if (activeRoomId) {
            showScreenAnimated(chatScreen, 'back');
            try { history.pushState({ screen: 'chat', roomId: activeRoomId }, '', '#chat'); } catch (e) { }
        } else {
            showScreenAnimated(roomListScreen, 'back');
            try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
        }
    };
}

// App Update Button — refreshes SW + clears shell cache without logging out
const btnAppUpdate = document.getElementById('btn-app-update');
if (btnAppUpdate) {
    btnAppUpdate.onclick = async () => {
        hapticFeedback('medium');
        btnAppUpdate.disabled = true;
        btnAppUpdate.textContent = 'Updating...';
        showToast('Checking for updates...');
        try {
            if ('caches' in window) {
                const keys = await caches.keys();
                await Promise.all(
                    keys.filter(k => k.startsWith('kittchat-shell-')).map(k => caches.delete(k))
                );
            }
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                for (const reg of regs) {
                    try { await reg.update(); } catch (e) { }
                    if (reg.waiting) {
                        try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { }
                    }
                }
            }
        } catch (e) { }
        setTimeout(() => {
            window.location.reload();
        }, 350);
    };
}

// Clear Cache Button
const clearCacheBtn = document.getElementById('btn-clear-cache');
if (clearCacheBtn) {
    clearCacheBtn.onclick = () => {
        hapticFeedback('heavy');
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && (k.startsWith('wallpaper_') || k.startsWith('chat_draft_'))) {
                keysToRemove.push(k);
            }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
        showToast('Cache cleared', { type: 'success' });
        updateSettingsModalUI();
    };
}

// AI Chat assistant removed — built-in unlimited Play AI games live in the Home Play AI tab & XOX picker.

// Sync and Update Profile UI
function updateProfileScreenUI() {
    syncUserAvatarUI();
    const usernameInput = document.getElementById('settings-username');
    const aboutInput = document.getElementById('settings-about');
    const colorInput = document.getElementById('settings-bubble-color');
    const hexLabel = document.getElementById('bubble-color-hex');
    const nameCharCount = document.getElementById('name-char-count');
    const aboutCharCount = document.getElementById('about-char-count');
    const liveBubble = document.getElementById('profile-live-bubble-preview');
    const liveName = document.getElementById('profile-live-preview-name');

    if (usernameInput) {
        usernameInput.value = currentUser.name || '';
        if (nameCharCount) nameCharCount.textContent = `${usernameInput.value.length}/20`;
        if (liveName) liveName.textContent = currentUser.name || 'User';
    }
    if (aboutInput) {
        aboutInput.value = currentUser.about || '';
        if (aboutCharCount) aboutCharCount.textContent = `${aboutInput.value.length}/60`;
    }
    if (colorInput) {
        colorInput.value = currentUser.color || '#dcf8c6';
        if (hexLabel) hexLabel.textContent = colorInput.value;
        if (liveBubble) liveBubble.style.backgroundColor = colorInput.value;
    }

    // Highlight active preset avatar if matches
    document.querySelectorAll('.avatar-preset-item').forEach(img => {
        if (img.src === currentUser.avatar) {
            img.classList.add('active');
        } else {
            img.classList.remove('active');
        }
    });

    // Highlight active color swatch
    document.querySelectorAll('.color-swatch-btn').forEach(btn => {
        if (btn.dataset.color.toLowerCase() === (currentUser.color || '#dcf8c6').toLowerCase()) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
    if (typeof _syncMoodPicker === 'function') _syncMoodPicker();
}

// Attach inputs & quick action listeners for profile screen
const profileRandomBtn = document.getElementById('profile-btn-random-avatar');
if (profileRandomBtn) {
    profileRandomBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        hapticFeedback('medium');
        const others = CAT_AVATARS.filter(u => u !== currentUser.avatar);
        currentUser.avatar = others[Math.floor(Math.random() * others.length)] || CAT_AVATARS[0];

        syncUserAvatarUI();
        document.querySelectorAll('.avatar-preset-item').forEach(el => el.classList.remove('active'));
        saveUserLocally();
        if (socket) socket.emit('update profile', currentUser);
        showToast('New avatar');
    };
}

const profileUploadBtn = document.getElementById('profile-btn-upload-avatar');
if (profileUploadBtn) {
    profileUploadBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById('profile-pic-upload').click();
    };
}

// Quick status chips listener
document.querySelectorAll('.status-chip-btn').forEach(chip => {
    chip.onclick = (e) => {
        e.preventDefault();
        hapticFeedback('light');
        const statusText = chip.dataset.status;
        const aboutInput = document.getElementById('settings-about');
        const aboutCharCount = document.getElementById('about-char-count');
        if (aboutInput) {
            aboutInput.value = statusText;
            if (aboutCharCount) aboutCharCount.textContent = `${statusText.length}/60`;
        }
    };
});

// Color Swatches listener
document.querySelectorAll('.color-swatch-btn').forEach(swatch => {
    swatch.onclick = (e) => {
        e.preventDefault();
        hapticFeedback('light');
        const chosenColor = swatch.dataset.color;
        const colorInput = document.getElementById('settings-bubble-color');
        const hexLabel = document.getElementById('bubble-color-hex');
        const liveBubble = document.getElementById('profile-live-bubble-preview');

        if (colorInput) colorInput.value = chosenColor;
        if (hexLabel) hexLabel.textContent = chosenColor;
        if (liveBubble) liveBubble.style.backgroundColor = chosenColor;

        document.querySelectorAll('.color-swatch-btn').forEach(s => s.classList.remove('active'));
        swatch.classList.add('active');
    };
});

// Username real-time preview sync
const settingsUsernameInput = document.getElementById('settings-username');
if (settingsUsernameInput) {
    settingsUsernameInput.addEventListener('input', (e) => {
        const val = e.target.value;
        const nameCharCount = document.getElementById('name-char-count');
        const liveName = document.getElementById('profile-live-preview-name');
        if (nameCharCount) nameCharCount.textContent = `${val.length}/20`;
        if (liveName) liveName.textContent = val.trim() || 'User';
    });
}

// About status real-time counter sync
const settingsAboutInput = document.getElementById('settings-about');
if (settingsAboutInput) {
    settingsAboutInput.addEventListener('input', (e) => {
        const val = e.target.value;
        const aboutCharCount = document.getElementById('about-char-count');
        if (aboutCharCount) aboutCharCount.textContent = `${val.length}/60`;
    });
}

// Bubble color hex & live preview sync
const bubbleColorInput = document.getElementById('settings-bubble-color');
const bubbleHexLabel = document.getElementById('bubble-color-hex');
if (bubbleColorInput && bubbleHexLabel) {
    bubbleColorInput.value = currentUser.color || '#dcf8c6';
    bubbleHexLabel.textContent = bubbleColorInput.value;
    bubbleColorInput.addEventListener('input', (e) => {
        const chosenVal = e.target.value;
        bubbleHexLabel.textContent = chosenVal;
        const liveBubble = document.getElementById('profile-live-bubble-preview');
        if (liveBubble) liveBubble.style.backgroundColor = chosenVal;

        // Deselect swatches if custom color doesn't match any swatch
        document.querySelectorAll('.color-swatch-btn').forEach(s => {
            if (s.dataset.color.toLowerCase() === chosenVal.toLowerCase()) {
                s.classList.add('active');
            } else {
                s.classList.remove('active');
            }
        });
    });
}

// Avatar Presets selection
const avatarPresetsRow = document.getElementById('avatar-presets-row');
if (avatarPresetsRow) {
    avatarPresetsRow.addEventListener('click', (e) => {
        const item = e.target.closest('.avatar-preset-item');
        if (item) {
            hapticFeedback('light');
            avatarPresetsRow.querySelectorAll('.avatar-preset-item').forEach(el => el.classList.remove('active'));
            item.classList.add('active');
            currentUser.avatar = item.src;
            const avatarPreview = document.getElementById('settings-avatar-preview');
            if (avatarPreview) avatarPreview.src = item.src;
            const mainAvatarPreview = document.getElementById('avatar-preview');
            if (mainAvatarPreview) mainAvatarPreview.src = item.src;
            const lobbyAvatar = document.getElementById('lobby-user-avatar');
            if (lobbyAvatar) lobbyAvatar.src = item.src;
            saveUserLocally();
        }
    });
}

const btnOpenProfile = document.getElementById('btn-open-profile');
const settingsProfileCard = document.getElementById('settings-profile-card');
function handleOpenProfile() {
    hapticFeedback('light');
    profileReturnScreen = 'settings';
    updateProfileScreenUI();
    showScreenAnimated(profileScreen, 'forward');
    try { history.pushState({ screen: 'profile' }, '', '#profile'); } catch (e) { }
}
if (btnOpenProfile) btnOpenProfile.onclick = handleOpenProfile;
if (settingsProfileCard) settingsProfileCard.onclick = handleOpenProfile;

const lobbyProfileBtn = document.getElementById('lobby-profile-btn');
if (lobbyProfileBtn) {
    lobbyProfileBtn.onclick = () => {
        hapticFeedback('light');
        profileReturnScreen = 'lobby';
        updateProfileScreenUI();
        showScreenAnimated(profileScreen, 'forward');
        try { history.pushState({ screen: 'profile' }, '', '#profile'); } catch (e) { }
    };
}

window.kittConfirm = function ({ title = 'Are you sure?', desc = '', okLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
    return new Promise((resolve) => {
        const modal = document.getElementById('confirm-sheet-modal');
        if (!modal) {
            resolve(window.confirm(desc ? `${title}\n${desc}` : title));
            return;
        }
        const tEl = document.getElementById('confirm-sheet-title');
        const dEl = document.getElementById('confirm-sheet-desc');
        const okBtn = document.getElementById('confirm-sheet-ok');
        const cancelBtn = document.getElementById('confirm-sheet-cancel');
        if (tEl) tEl.textContent = title;
        if (dEl) {
            dEl.textContent = desc || '';
            dEl.classList.toggle('hidden', !desc);
        }
        if (okBtn) {
            okBtn.textContent = okLabel;
            okBtn.classList.toggle('danger-btn', !!danger);
            okBtn.classList.toggle('primary-btn', !danger);
        }
        if (cancelBtn) cancelBtn.textContent = cancelLabel;
        const done = (val) => {
            if (typeof closeModalAnimated === 'function') closeModalAnimated(modal);
            else modal.classList.add('hidden');
            if (okBtn) okBtn.onclick = null;
            if (cancelBtn) cancelBtn.onclick = null;
            modal.onclick = null;
            document.removeEventListener('keydown', onKey);
            resolve(val);
        };
        const onKey = (ev) => {
            if (ev.key === 'Escape') done(false);
        };
        if (okBtn) okBtn.onclick = () => done(true);
        if (cancelBtn) cancelBtn.onclick = () => done(false);
        modal.onclick = (ev) => { if (ev.target === modal) done(false); };
        document.addEventListener('keydown', onKey);
        if (typeof openModalAnimated === 'function') openModalAnimated(modal);
        else modal.classList.remove('hidden');
    });
};

const btnLogout = document.getElementById('btn-logout');
if (btnLogout) {
    btnLogout.onclick = async () => {
        const ok = await window.kittConfirm({
            title: 'Log out?',
            desc: 'Clears local data on this device',
            okLabel: 'Log out',
            danger: true
        });
        if (ok) { localStorage.clear(); window.location.reload(); }
    };
}

const closeProfileBtn = document.getElementById('close-profile-btn');
if (closeProfileBtn) {
    closeProfileBtn.onclick = (e) => {
        e.preventDefault();
        hapticFeedback('light');
        if (profileReturnScreen === 'lobby') {
            showScreenAnimated(roomListScreen, 'back');
            switchLobbyTab(lobbyTab);
            try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
        } else {
            showScreenAnimated(settingsScreen, 'back');
            updateSettingsModalUI();
            try { history.pushState({ screen: 'settings' }, '', '#settings'); } catch (e) { }
        }
    };
}

const backBtn = document.getElementById('back-btn');
if (backBtn) {
    backBtn.onclick = (e) => {
        e.preventDefault(); e.stopPropagation(); hapticFeedback('light');
        showScreenAnimated(roomListScreen, 'back');
        if (chatSearchContainer) chatSearchContainer.classList.add('hidden');
        if (chatSearchInput) chatSearchInput.value = '';
        clearChatSearchHighlights();
        if (socket) socket.emit('leave room');
        activeRoomId = null; activeRoomIsDM = false; activeDmPeer = null; activeRoomNicknames = {}; isGhostMode = false;
        if (dmInboxDirty && lobbyTab === 'dm') { dmInboxDirty = false; renderDmInbox(); }
        if (ghostBtn) ghostBtn.classList.remove('active');
        currentlyTyping.clear();
        const headerDot = document.getElementById('chat-header-online-dot');
        if (headerDot) headerDot.classList.remove('offline');
        if (socket && lobbyTab === 'dm') socket.emit('get dm list');
        try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
    };
}

window.addEventListener('popstate', (e) => {
    const customModalEl = document.getElementById('customization-modal');
    if (customModalEl && !customModalEl.classList.contains('hidden')) {
        closeModalAnimated(customModalEl);
    }
    const state = (e.state && e.state.screen) || (location.hash ? location.hash.replace('#', '') : 'lobby');
    if (state === 'settings') {
        showScreenAnimated(settingsScreen, 'back');
        updateSettingsModalUI();
    } else if (state === 'profile') {
        showScreenAnimated(profileScreen, 'forward');
        updateProfileScreenUI();
    } else if (state === 'room-settings') {
        if (roomSettingsScreen) {
            showScreenAnimated(roomSettingsScreen, 'forward');
            openRoomSettingsScreen();
        }
    } else if (state === 'chat') {
        showScreenAnimated(chatScreen, 'back');
    } else if (state === 'lobby' || state === '') {
        if (chatSearchContainer) chatSearchContainer.classList.add('hidden');
        if (chatSearchInput) chatSearchInput.value = '';
        clearChatSearchHighlights();
        if (activeRoomId) {
            if (socket) socket.emit('leave room'); activeRoomId = null; activeRoomIsDM = false; activeDmPeer = null; activeRoomNicknames = {}; isGhostMode = false;
            if (ghostBtn) ghostBtn.classList.remove('active'); currentlyTyping.clear();
            const headerDot = document.getElementById('chat-header-online-dot');
            if (headerDot) headerDot.classList.remove('offline');
            if (socket && lobbyTab === 'dm') socket.emit('get dm list');
        }
        showScreenAnimated(roomListScreen, 'back');
    } else if (state === 'exit') {
        if (roomListScreen && !roomListScreen.classList.contains('hidden')) {
            window.kittConfirm({ title: 'Exit KittChat?', okLabel: 'Exit' }).then((ok) => {
                if (ok) history.back();
                else try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
            });
        } else { history.back(); }
    }
});

const saveProfileBtn = document.getElementById('save-profile-btn');
if (saveProfileBtn) {
    saveProfileBtn.onclick = () => {
        hapticFeedback('medium');
        const setUsername = document.getElementById('settings-username');
        const setAbout = document.getElementById('settings-about');
        const setBubbleColor = document.getElementById('settings-bubble-color');
        if (setUsername && setUsername.value.trim()) currentUser.name = setUsername.value.trim();
        if (setAbout && setAbout.value.trim()) currentUser.about = setAbout.value.trim();
        if (setBubbleColor) currentUser.color = setBubbleColor.value;
        const activeMoodBtn = document.querySelector('#profile-mood-picker .mood-pick-btn.active');
        currentUser.mood = activeMoodBtn ? (activeMoodBtn.dataset.mood || '') : (currentUser.mood || '');
        syncUserAvatarUI();
        if (socket) socket.emit('update profile', currentUser);
        saveUserLocally();
        showToast('Saved', { type: 'success' });
        if (profileReturnScreen === 'lobby') {
            showScreenAnimated(roomListScreen, 'back');
            switchLobbyTab(lobbyTab);
            try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
        } else {
            showScreenAnimated(settingsScreen, 'back');
            updateSettingsModalUI();
            try { history.pushState({ screen: 'settings' }, '', '#settings'); } catch (e) { }
        }
    };
}

let currentCategoryFilter = 'all';

function formatDmTime(ts) {
    if (!ts || isNaN(ts)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
    if (diffSec < 60) return 'now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay}d`;
    try {
        return new Date(Number(ts)).toLocaleDateString([], { month: 'short', day: 'numeric' });
    } catch (e) {
        return '';
    }
}

function formatDmStatusText(peer) {
    if (!peer) return 'Direct Message';
    if (peer.isOnline) {
        if (peer.activity === 'music') return 'On Music';
        if (peer.activity === 'games') return 'On Games';
        return 'Active now';
    }
    if (peer.lastSeen) {
        const diffSec = Math.max(0, Math.floor((Date.now() - Number(peer.lastSeen)) / 1000));
        if (diffSec < 60) return 'Active just now';
        const t = formatDmTime(peer.lastSeen);
        return t ? `Active ${t} ago` : 'Offline';
    }
    return 'Offline';
}

function updateLobbyTabBadges() {
    const roomsBadge = document.getElementById('rooms-tab-badge');
    const dmBadge = document.getElementById('dm-tab-badge');
    if (roomsBadge) {
        let totalRoomsUnread = 0;
        for (const rId of Object.keys(unreadCounts)) {
            if (!String(rId).startsWith('dm_')) {
                totalRoomsUnread += Number(unreadCounts[rId] || 0);
            }
        }
        roomsBadge.textContent = totalRoomsUnread > 99 ? '99+' : String(totalRoomsUnread);
        roomsBadge.classList.toggle('hidden', totalRoomsUnread <= 0);
    }
    if (dmBadge) {
        const totalDmUnread = dmThreadsCache.reduce((sum, t) => sum + Number(t.unreadCount || 0), 0);
        dmBadge.textContent = totalDmUnread > 99 ? '99+' : String(totalDmUnread);
        dmBadge.classList.toggle('hidden', totalDmUnread <= 0);
    }
}

function startDirectMessage(targetUserId) {
    const cleanTargetId = sanitizeId(targetUserId, 64);
    if (!cleanTargetId || cleanTargetId === 'BOT' || (currentUser && cleanTargetId === currentUser.id)) {
        return;
    }
    if (!currentUser.name || !currentUser.name.trim()) {
        showToast('Enter your name first to send messages!');
        return;
    }
    if (!socket || !socket.connected) {
        showToast('Connecting... try again in a second');
        return;
    }
    hapticFeedback('medium');
    const existingThread = Array.isArray(dmThreadsCache)
        ? dmThreadsCache.find(t => t && t.peerUserId === cleanTargetId && t.roomId)
        : null;
    if (existingThread) {
        window.__pendingUnreadRoom = existingThread.roomId;
        window.__pendingUnreadCount = Number(existingThread.unreadCount || 0);
        existingThread.unreadCount = 0;
        updateLobbyTabBadges();
        joinRoom(existingThread.roomId, '', false);
        return;
    }
    socket.emit('start dm', { targetUserId: cleanTargetId });
}

function switchLobbyTab(tabName) {
    // Couples Edition: only DMs, Games, and Music (Lobby & GC hidden)
    if (tabName === 'games') lobbyTab = 'games';
    else if (tabName === 'music') lobbyTab = 'music';
    else lobbyTab = 'dm';

    const tabRoomsBtn = document.getElementById('tab-lobby-rooms');
    const tabDmsBtn = document.getElementById('tab-lobby-dms');
    const tabGamesBtn = document.getElementById('tab-lobby-games');
    const tabMusicBtn = document.getElementById('tab-lobby-music');
    const roomsPanel = document.getElementById('rooms-tab-panel');
    const dmPanel = document.getElementById('dm-tab-panel');
    const gamesPanel = document.getElementById('play-ai-panel');
    const musicPanel = document.getElementById('music-tab-panel');
    const fabCreateRoom = document.getElementById('show-create-room-btn');

    if (tabRoomsBtn) {
        tabRoomsBtn.classList.toggle('active', lobbyTab === 'rooms');
        tabRoomsBtn.setAttribute('aria-selected', lobbyTab === 'rooms' ? 'true' : 'false');
    }
    if (tabDmsBtn) {
        tabDmsBtn.classList.toggle('active', lobbyTab === 'dm');
        tabDmsBtn.setAttribute('aria-selected', lobbyTab === 'dm' ? 'true' : 'false');
    }
    if (tabGamesBtn) {
        tabGamesBtn.classList.toggle('active', lobbyTab === 'games');
        tabGamesBtn.setAttribute('aria-selected', lobbyTab === 'games' ? 'true' : 'false');
    }
    if (tabMusicBtn) {
        tabMusicBtn.classList.toggle('active', lobbyTab === 'music');
        tabMusicBtn.setAttribute('aria-selected', lobbyTab === 'music' ? 'true' : 'false');
    }
    if (roomsPanel) roomsPanel.classList.toggle('hidden', lobbyTab !== 'rooms');
    if (dmPanel) dmPanel.classList.toggle('hidden', lobbyTab !== 'dm');
    if (gamesPanel) gamesPanel.classList.toggle('hidden', lobbyTab !== 'games');
    if (musicPanel) musicPanel.classList.toggle('hidden', lobbyTab !== 'music');
    if (fabCreateRoom) fabCreateRoom.classList.toggle('hidden', lobbyTab !== 'rooms');
    if (roomListScreen) {
        roomListScreen.classList.toggle('lobby-dm-active', lobbyTab === 'dm');
        roomListScreen.classList.toggle('lobby-games-active', lobbyTab === 'games');
        roomListScreen.classList.toggle('lobby-music-active', lobbyTab === 'music');
        const rc = roomListScreen.querySelector('.rooms-container');
        if (rc && (lobbyTab === 'games' || lobbyTab === 'dm' || lobbyTab === 'music')) rc.scrollTop = 0;
    }

    emitUserActivity(lobbyTab === 'music' ? 'music' : (lobbyTab === 'games' ? 'games' : 'chat'));
    if (lobbyTab === 'dm') {
        if (socket) socket.emit('get dm list');
        renderDmInbox();
    } else if (lobbyTab === 'games' && typeof window.initPlayWithAiArcade === 'function') {
        window.initPlayWithAiArcade();
    } else if (lobbyTab === 'music' && typeof window.initKittMusicLounge === 'function') {
        window.initKittMusicLounge();
    }
}

const tabLobbyRoomsBtn = document.getElementById('tab-lobby-rooms');
const tabLobbyDmsBtn = document.getElementById('tab-lobby-dms');
const tabLobbyGamesBtn = document.getElementById('tab-lobby-games');
const tabLobbyMusicBtn = document.getElementById('tab-lobby-music');
if (tabLobbyRoomsBtn) tabLobbyRoomsBtn.onclick = () => { hapticFeedback('light'); switchLobbyTab('rooms'); };
if (tabLobbyDmsBtn) tabLobbyDmsBtn.onclick = () => { hapticFeedback('light'); switchLobbyTab('dm'); };
if (tabLobbyGamesBtn) tabLobbyGamesBtn.onclick = () => { hapticFeedback('light'); switchLobbyTab('games'); };
if (tabLobbyMusicBtn) tabLobbyMusicBtn.onclick = () => { hapticFeedback('light'); switchLobbyTab('music'); };

const dmSearchInput = document.getElementById('dm-search-input');
if (dmSearchInput) {
    dmSearchInput.addEventListener('input', (e) => {
        dmSearchQuery = e.target.value || '';
        renderDmInbox();
    });
}

function renderDmInbox() {
    const peopleSection = document.getElementById('dm-people-section');
    const peopleStrip = document.getElementById('dm-people-strip');
    const threadsListEl = document.getElementById('dm-threads-ul');
    const emptyDmState = document.getElementById('empty-dm-state');
    if (!threadsListEl) return;

    const q = (dmSearchQuery || '').trim().toLowerCase();

    // 1. Render Instagram-style horizontal Active & People strip
    if (peopleStrip && peopleSection) {
        const myNameLower = (currentUser && currentUser.name) ? currentUser.name.trim().toLowerCase() : '';
        const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId;
        const filteredPeople = dmPeopleCache.filter(p => {
            if (!p || !p.userId || p.userId === myUid) return false;
            const pNameLower = (p.name || '').trim().toLowerCase();
            const pNickLower = (p.nickname || '').trim().toLowerCase();
            if (!p.isOnline && myNameLower && pNameLower === myNameLower) return false;
            return !q || pNameLower.includes(q) || pNickLower.includes(q);
        });
        if (filteredPeople.length === 0) {
            peopleSection.classList.add('hidden');
            peopleStrip.innerHTML = '';
        } else {
            peopleSection.classList.remove('hidden');
            peopleStrip.innerHTML = '';
            filteredPeople.slice(0, 24).forEach(person => {
                const displayName = person.nickname || person.name;
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = `dm-person-chip${person.isOnline ? ' is-online' : ''}`;
                chip.title = `Message ${displayName}`;
                const safeAvatar = getSafeAvatarUrl(person.avatar, person.name);
                const moodSvg = (person.mood && typeof MOOD_SVGS !== 'undefined' && MOOD_SVGS[person.mood]) ? MOOD_SVGS[person.mood] : '';
                const noteObj = window.__statusNotesCache && window.__statusNotesCache[person.userId];
                const noteText = (noteObj && noteObj.text) ? String(noteObj.text).slice(0, 40) : '';
                chip.innerHTML = `
                    ${noteText ? `<span class="dm-person-note-pill" title="${escapeHTML(noteText)}">${escapeHTML(noteText)}</span>` : ''}
                    <div class="dm-person-avatar-ring">
                        <img src="${escapeHTML(safeAvatar)}" alt="${escapeHTML(displayName)}" data-fallback-name="${escapeHTML(person.name)}" class="dm-person-avatar">
                        ${person.isOnline ? '<span class="dm-person-online-dot"></span>' : ''}
                        ${moodSvg ? `<span class="dm-person-mood-badge" aria-hidden="true">${moodSvg}</span>` : ''}
                    </div>
                    <span class="dm-person-name">${escapeHTML(displayName)}</span>
                `;
                chip.onclick = () => startDirectMessage(person.userId);
                peopleStrip.appendChild(chip);
            });
        }
    }

    // 2. Render incoming Message Requests separately from active DM conversations
    const myThreadUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId;
    const requestsSection = document.getElementById('dm-requests-section');
    const requestsUl = document.getElementById('dm-requests-ul');
    const requestsCountEl = document.getElementById('dm-requests-count');
    const pendingRequests = dmThreadsCache.filter(t => t && t.peerUserId && t.peerUserId !== myThreadUid && t.isRequestPending && !t.isBlocked);
    if (requestsSection && requestsUl) {
        if (pendingRequests.length === 0) {
            requestsSection.classList.add('hidden');
            requestsUl.innerHTML = '';
        } else {
            requestsSection.classList.remove('hidden');
            if (requestsCountEl) requestsCountEl.textContent = String(pendingRequests.length);
            requestsUl.innerHTML = '';
            pendingRequests.forEach(t => {
                const li = document.createElement('li');
                li.className = 'dm-request-card';
                const safeAvatar = getSafeAvatarUrl(t.peerAvatar, t.peerName || 'Friend');
                li.innerHTML = `
                    <img src="${escapeHTML(safeAvatar)}" data-fallback-name="${escapeHTML(t.peerName || 'Friend')}" alt="${escapeHTML(t.peerName || 'Friend')}" class="dm-request-avatar">
                    <div class="dm-request-body">
                        <div class="dm-request-name">${escapeHTML(t.peerName || 'Friend')}</div>
                        <div class="dm-request-preview">${escapeHTML(t.lastMessage || 'Wants to message you')}</div>
                    </div>
                    <div class="dm-request-actions">
                        <button type="button" class="safety-chip-btn accept" data-req-accept="${escapeHTML(t.roomId)}">Accept</button>
                        <button type="button" class="safety-chip-btn danger" data-req-block="${escapeHTML(t.roomId)}">Block</button>
                    </div>
                `;
                requestsUl.appendChild(li);
            });
        }
    }

    // 3. Render Direct Message conversations list
    const filteredThreads = dmThreadsCache.filter(t => {
        if (!t || !t.peerUserId || t.peerUserId === myThreadUid || t.isRequestPending || t.isBlocked) return false;
        if (!q) return true;
        return (t.peerName || '').toLowerCase().includes(q) || (t.peerNickname || '').toLowerCase().includes(q) || (t.lastMessage || '').toLowerCase().includes(q);
    });

    threadsListEl.innerHTML = '';
    if (filteredThreads.length === 0) {
        if (emptyDmState) {
            emptyDmState.classList.remove('hidden');
            const titleEl = emptyDmState.querySelector('.empty-rooms-title');
            const subEl = emptyDmState.querySelector('.empty-rooms-sub');
            if (q) {
                if (titleEl) titleEl.textContent = 'No matching DMs';
                if (subEl) subEl.textContent = 'Try another name or tap a person above to start a chat.';
            } else {
                if (titleEl) titleEl.textContent = 'No DMs';
                if (subEl) subEl.textContent = '';
            }
        }
    } else {
        if (emptyDmState) emptyDmState.classList.add('hidden');
        filteredThreads.forEach(t => {
            const li = document.createElement('li');
            const unread = Number(t.unreadCount || 0);
            li.className = `room-card-item dm-thread-item${unread > 0 ? ' has-unread' : ''}`;
            const displayPeerName = t.peerNickname || t.peerName || 'Friend';
            const safeAvatar = getSafeAvatarUrl(t.peerAvatar, t.peerName || 'Friend');
            const timeLabel = formatDmTime(t.lastTimestamp);
            const prefix = (t.lastSenderId && currentUser && t.lastSenderId === currentUser.id) ? 'You: ' : '';
            const hasDraft = !!(t.roomId && (localStorage.getItem('chat_draft_' + t.roomId) || '').trim());
            const previewText = t.lastMessage ? `${prefix}${t.lastMessage}` : 'Tap to say hi!';
            const actPill = (t.peerIsOnline && (t.peerActivity === 'music' || t.peerActivity === 'games'))
                ? `<span class="v42-activity-pill">${getActivityMiniSvg(t.peerActivity)}${t.peerActivity === 'music' ? 'On Music' : 'On Games'}</span>`
                : '';

            const isDmTyping = !!(window.__dmTypingRooms && window.__dmTypingRooms.has(t.roomId));
            li.dataset.roomId = t.roomId || '';
            li.innerHTML = `
                <div class="room-avatar-box dm-avatar-box">
                    <img src="${escapeHTML(safeAvatar)}" data-fallback-name="${escapeHTML(t.peerName || 'Friend')}" alt="${escapeHTML(displayPeerName)}" class="room-avatar-img">
                    <span class="room-status-dot ${t.peerIsOnline ? 'online-dot' : 'offline-dot'}"></span>
                </div>
                <div class="room-card-info">
                    <div class="room-card-top-row dm-thread-top">
                        <span class="room-card-name">${escapeHTML(displayPeerName)}${t.isMuted ? ' <span class="safety-inline-tag" title="Muted">Muted</span>' : ''}${hasDraft ? ' <span class="lobby-draft-pill">Draft</span>' : ''}</span>
                        ${timeLabel ? `<span class="dm-thread-time">${escapeHTML(timeLabel)}</span>` : ''}
                    </div>
                    <div class="room-card-sub-row dm-thread-sub">
                        <span class="room-card-subtitle dm-preview-text">${isDmTyping ? '<span class="lobby-typing-inline"><span class="lt-dot"></span><span class="lt-dot"></span><span class="lt-dot"></span>typing</span>' : (actPill || escapeHTML(previewText))}</span>
                    </div>
                </div>
                <div class="room-card-right">
                    ${t.yourTurn ? `<span class="your-turn-pill"><span class="yt-dot"></span>Your turn</span>` : ''}
                    ${unread > 0 ? `<span class="unread-badge-pill">${unread > 99 ? '99+' : unread}</span>` : ''}
                    <span class="room-chevron">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
                    </span>
                </div>
            `;
            li.onclick = () => {
                hapticFeedback('light');
                window.__pendingUnreadRoom = t.roomId;
                window.__pendingUnreadCount = Number(t.unreadCount || 0);
                t.unreadCount = 0;
                updateLobbyTabBadges();
                joinRoom(t.roomId, '', false);
            };
            threadsListEl.appendChild(li);
        });
    }
    updateLobbyTabBadges();
}

function renderRoomList() {
    const listEl = document.getElementById('rooms-ul') || roomsUl;
    if (!listEl) return;

    // Update lobby header user avatar
    const lobbyAvatar = document.getElementById('lobby-user-avatar');
    if (lobbyAvatar && currentUser && currentUser.avatar) {
        lobbyAvatar.src = getSafeAvatarUrl(currentUser.avatar, currentUser.name || 'Friend');
    }

    const baseList = (globalRoomList && globalRoomList.length > 0) ? globalRoomList : defaultRooms;
    const roomQ = String(window.__lobbySearchQuery || '').trim().toLowerCase();
    const listToRender = baseList.filter(room => room && room.id !== 'ai_lounge' && (!roomQ || String(room.name || '').toLowerCase().includes(roomQ)));

    const renderedRoomIdsKey = listToRender.map(r => `${r.id}:${r.name}:${r.logo || ''}:${r.isPrivate ? 1 : 0}`).join('|');
    const shouldAnimateStagger = listEl.dataset.renderedRooms !== renderedRoomIdsKey;
    listEl.dataset.renderedRooms = renderedRoomIdsKey;
    listEl.innerHTML = '';

    const emptyState = document.getElementById('empty-rooms-state');
    if (!listToRender || listToRender.length === 0) {
        if (emptyState) emptyState.classList.remove('hidden');
    } else {
        if (emptyState) emptyState.classList.add('hidden');

        listToRender.forEach(room => {
            const li = document.createElement('li');
            li.className = 'room-card-item';

            const safeLogoUrl = sanitizeUrl(room.logo, true) || getDefaultCatAvatar(room.name || room.id || 'room');
            const unreadCount = Object.prototype.hasOwnProperty.call(unreadCounts, room.id) ? (unreadCounts[room.id] || 0) : 0;
            const badgeHTML = unreadCount > 0 ? `<span class="unread-badge-pill">${unreadCount}</span>` : '';

            const isMutedRoom = Array.isArray(window.__kittSafety?.mutedRooms) && window.__kittSafety.mutedRooms.includes(room.id);
            const act = (window.__roomActivityCache && window.__roomActivityCache[room.id]) || null;
            const onlineN = act ? Number(act.onlineCount || 0) : 0;
            const typingN = act ? Number(act.typingCount || 0) : 0;
            const subtitleParts = [];
            subtitleParts.push(room.isPrivate ? 'Private' : 'Public');
            if (room.isLocked) subtitleParts.push('Locked');
            if (room.slowModeSec > 0) subtitleParts.push(`${room.slowModeSec}s`);
            const subtitleText = subtitleParts.join(' · ');
            const hasDraft = !!(room.id && (localStorage.getItem('chat_draft_' + room.id) || '').trim());

            li.dataset.roomId = room.id || '';
            li.innerHTML = `
                <div class="room-avatar-box">
                    <img src="${escapeHTML(safeLogoUrl)}" data-fallback-name="${escapeHTML(room.name || 'Room')}" alt="Room Avatar" class="room-avatar-img">
                    <span class="room-status-dot ${room.isPrivate ? 'private-dot' : 'online-dot'}"></span>
                </div>
                <div class="room-card-info">
                    <div class="room-card-top-row">
                        <span class="room-card-name">${escapeHTML(room.name || 'Chat Room')}${isMutedRoom ? ' <span class="safety-inline-tag" title="Muted">Muted</span>' : ''}${room.isLocked ? ' <span class="safety-inline-tag locked" title="Locked">Locked</span>' : ''}${hasDraft ? ' <span class="lobby-draft-pill">Draft</span>' : ''}</span>
                    </div>
                    <div class="room-card-sub-row">
                        <span class="room-card-subtitle room-live-sub">${typingN > 0 ? '<span class="lobby-typing-inline"><span class="lt-dot"></span><span class="lt-dot"></span><span class="lt-dot"></span>typing</span>' : escapeHTML(subtitleText)}</span>
                    </div>
                </div>
                <div class="room-card-right">
                    ${(window.__myTurnRooms && window.__myTurnRooms.has(room.id)) ? `<span class="your-turn-pill"><span class="yt-dot"></span>Your turn</span>` : ''}
                    ${(!room.isPrivate && onlineN > 0) ? `<span class="lobby-online-pill" title="${onlineN} online"><span class="lo-dot"></span>${onlineN}</span>` : ''}
                    ${badgeHTML}
                    <span class="room-chevron">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
                    </span>
                </div>
            `;

            li.onclick = () => joinRoomPrompt(room);
            listEl.appendChild(li);
        });

        if (shouldAnimateStagger && !prefersReducedMotion() && window.anime && listEl.children.length > 0) {
            anime({
                targets: listEl.children,
                opacity: [0, 1],
                translateY: [10, 0],
                delay: anime.stagger(28),
                duration: 280,
                easing: 'easeOutCubic'
            });
        }
    }
    updateLobbyTabBadges();
}

if (socket) {
    socket.on('room list', (rooms) => {
        globalRoomList = (rooms && rooms.length > 0) ? rooms : defaultRooms;
        renderRoomList();
    });
    socket.on('dm list', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        dmThreadsCache = Array.isArray(payload.threads) ? payload.threads : [];
        dmPeopleCache = Array.isArray(payload.people) ? payload.people : [];
        updateLobbyTabBadges();
        updateNavPeerBadges();
        if (roomListScreen && !roomListScreen.classList.contains('hidden')) {
            dmInboxDirty = false;
            renderDmInbox();
        } else {
            dmInboxDirty = true;
        }

        // Live-sync active DM peer online status if currently viewing that DM
        if (activeRoomIsDM && activeDmPeer && activeRoomId) {
            const matchedThread = dmThreadsCache.find(t => t.roomId === activeRoomId);
            if (matchedThread) {
                if (matchedThread.nicknames && typeof matchedThread.nicknames === 'object') {
                    activeRoomNicknames = { ...matchedThread.nicknames };
                }
                activeDmPeer = {
                    ...activeDmPeer,
                    name: matchedThread.peerName || activeDmPeer.name,
                    avatar: matchedThread.peerAvatar || activeDmPeer.avatar,
                    about: matchedThread.peerAbout || activeDmPeer.about,
                    isOnline: !!matchedThread.peerIsOnline,
                    activity: matchedThread.peerActivity || 'chat',
                    lastSeen: matchedThread.peerLastSeen || activeDmPeer.lastSeen
                };
                if (roomSettingsScreen && !roomSettingsScreen.classList.contains('hidden') && roomSettingsStatusDisplay) {
                    const peerNick = activeRoomNicknames[activeDmPeer.userId] || '';
                    const realTag = peerNick && activeDmPeer.name ? `@${activeDmPeer.name} · ` : '';
                    const bio = activeDmPeer.about ? ` · ${activeDmPeer.about}` : '';
                    roomSettingsStatusDisplay.textContent = realTag + formatDmStatusText(activeDmPeer) + bio;
                }
                updateGroupHeader({
                    id: activeRoomId,
                    name: activeDmPeer.name,
                    logo: activeDmPeer.avatar,
                    isDM: true,
                    peer: activeDmPeer
                });
                updateDmNicknamesPreview();
                baseOnlineText = formatDmStatusText(activeDmPeer);
                updateHeaderSubtitle();
            }
        }
    });
    socket.on('dm ready', (data) => {
        if (data && data.roomId) {
            lobbyTab = 'dm';
            joinRoom(data.roomId, '', false);
        }
    });
    socket.on('global room alert', (alertData) => {
        const roomId = (typeof alertData === 'object' && alertData.roomId) ? alertData.roomId : alertData;
        const isDmAlert = !!(typeof alertData === 'object' && alertData && alertData.isDM);
        if (activeRoomId !== roomId) {
            if (!isDmAlert) {
                unreadCounts[roomId] = (unreadCounts[roomId] || 0) + 1;
                renderRoomList();
            } else {
                updateLobbyTabBadges();
            }

            if (typeof alertData === 'object' && alertData.sender) {
                const isFromMe = alertData.peerUserId
                    ? (alertData.peerUserId === (currentUser && currentUser.id))
                    : (alertData.sender === (currentUser && currentUser.name));
                const s = window.__kittSafety;
                const isMutedOrBlocked = !!(s && (
                    (Array.isArray(s.mutedRooms) && s.mutedRooms.includes(roomId)) ||
                    (alertData.peerUserId && Array.isArray(s.mutedUsers) && s.mutedUsers.includes(alertData.peerUserId)) ||
                    (alertData.peerUserId && Array.isArray(s.blocked) && s.blocked.some(b => b.userId === alertData.peerUserId))
                ));
                if (!isFromMe && !isMutedOrBlocked) {
                    playUiSound('receive');
                    hapticFeedback('medium');
                    showInAppNotificationBanner(alertData);
                    triggerSystemNotification(alertData.sender, isDmAlert ? '' : alertData.roomName, alertData.text, alertData.avatar, alertData.roomId);
                }
            }
        }
    });
}

const showCreateRoomBtn = document.getElementById('show-create-room-btn');
if (showCreateRoomBtn) showCreateRoomBtn.onclick = () => { hapticFeedback('light'); if (createRoomModal) createRoomModal.classList.remove('hidden'); };

const newRoomPrivate = document.getElementById('new-room-private');
if (newRoomPrivate) {
    newRoomPrivate.onchange = (e) => {
        const passContainer = document.getElementById('password-input-container');
        if (passContainer) passContainer.classList.toggle('hidden', !e.target.checked);
    };
}

const createRoomSubmit = document.getElementById('create-room-submit');
if (createRoomSubmit) {
    createRoomSubmit.onclick = () => {
        const nameInp = document.getElementById('new-room-name');
        const privInp = document.getElementById('new-room-private');
        const passInp = document.getElementById('new-room-pass');
        const name = nameInp ? nameInp.value : '';
        const isPrivate = privInp ? privInp.checked : false;
        const password = passInp ? passInp.value : '';
        if (name) {
            const pickedAv = document.querySelector('#room-avatar-picker .room-av-opt.active');
            const logo = pickedAv ? (pickedAv.dataset.av || '') : '';
            if (socket) socket.emit('create room', { name, isPrivate, password, logo });
            if (createRoomModal) createRoomModal.classList.add('hidden');
        }
    };
}

let pendingJoinRoom = null;
function joinRoomPrompt(room) {
    hapticFeedback('light');
    if (room.isPrivate) {
        pendingJoinRoom = room;
        const joinPass = document.getElementById('join-room-pass');
        if (joinPass) joinPass.value = '';
        if (passwordModal) passwordModal.classList.remove('hidden');
    } else { currentRoomPassword = ''; joinRoom(room.id, '', false); }
}

const joinRoomSubmit = document.getElementById('join-room-submit');
if (joinRoomSubmit) {
    joinRoomSubmit.onclick = () => {
        const joinPass = document.getElementById('join-room-pass');
        currentRoomPassword = joinPass ? joinPass.value : '';
        if (pendingJoinRoom) joinRoom(pendingJoinRoom.id, currentRoomPassword, false);
        if (passwordModal) passwordModal.classList.add('hidden');
    };
}

const roomHistoryCache = new Map(); // Bounded instant-open cache (max 15 rooms)
let dmInboxDirty = false;
let roomPaginationState = { roomId: '', hasMore: false, oldestTs: 0, loading: false };

function saveFastDmSnapshot(roomId, payload) {
    if (!roomId || !String(roomId).startsWith('dm_') || !payload || !payload.room) return;
    try {
        const lightMsgs = (Array.isArray(payload.history) ? payload.history.slice(-20) : []).map(m => {
            if (!m || typeof m !== 'object') return null;
            const copy = { ...m };
            if (typeof copy.uploadedImage === 'string' && copy.uploadedImage.length > 8000) return null;
            if (typeof copy.audioData === 'string' && copy.audioData.length > 8000) return null;
            if (typeof copy.videoData === 'string' && copy.videoData.length > 8000) return null;
            return copy;
        }).filter(Boolean);
        const safeRoom = { ...payload.room };
        if (typeof safeRoom.wallpaper === 'string' && safeRoom.wallpaper.length > 8000) safeRoom.wallpaper = null;
        localStorage.setItem('fast_dm_' + roomId, JSON.stringify({
            room: safeRoom,
            history: lightMsgs,
            hasMore: !!payload.hasMore,
            oldestTs: Number(payload.oldestTs || 0)
        }));
    } catch (e) { /* quota safe */ }
}

function loadFastDmSnapshot(roomId) {
    if (!roomId || !String(roomId).startsWith('dm_')) return null;
    try {
        const raw = localStorage.getItem('fast_dm_' + roomId);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.room && Array.isArray(parsed.history)) return parsed;
    } catch (e) { }
    return null;
}

function setRoomHistoryCache(roomId, payload) {
    if (!roomId || !payload) return;
    if (roomHistoryCache.has(roomId)) roomHistoryCache.delete(roomId);
    roomHistoryCache.set(roomId, payload);
    if (roomHistoryCache.size > 15) {
        const oldestKey = roomHistoryCache.keys().next().value;
        roomHistoryCache.delete(oldestKey);
    }
    if (String(roomId).startsWith('dm_')) saveFastDmSnapshot(roomId, payload);
}

function syncLoadOlderButton() {
    if (!messages) return;
    let row = messages.querySelector('.load-older-row');
    if (roomPaginationState.roomId === activeRoomId && roomPaginationState.hasMore) {
        if (!row) {
            row = document.createElement('li');
            row.className = 'load-older-row';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'load-older-btn';
            btn.textContent = roomPaginationState.loading ? 'Loading...' : 'Load earlier';
            btn.disabled = !!roomPaginationState.loading;
            btn.addEventListener('click', requestOlderMessages);
            row.appendChild(btn);
            messages.prepend(row);
        } else {
            const btn = row.querySelector('.load-older-btn');
            if (btn) {
                btn.textContent = roomPaginationState.loading ? 'Loading...' : 'Load earlier';
                btn.disabled = !!roomPaginationState.loading;
            }
        }
    } else if (row) {
        row.remove();
    }
}

function requestOlderMessages() {
    if (!socket || !activeRoomId || !roomPaginationState.hasMore || roomPaginationState.loading) return;
    if (roomPaginationState.roomId !== activeRoomId || !roomPaginationState.oldestTs) return;
    roomPaginationState.loading = true;
    syncLoadOlderButton();
    socket.emit('load older messages', {
        roomId: activeRoomId,
        beforeTs: roomPaginationState.oldestTs,
        limit: 30
    });
}

function renderHistoryBatch(list, isPrepend = false) {
    if (!messages || !Array.isArray(list) || list.length === 0) return;
    const frag = document.createDocumentFragment();
    const previewQueue = [];
    const savedDateKey = window.__lastRenderedDateKey || '';
    if (isPrepend) window.__lastRenderedDateKey = '';

    const startPreviewIdx = Math.max(0, list.length - 6);
    for (let i = 0; i < list.length; i++) {
        const msg = list[i];
        const li = displayMessage(msg, true, {
            target: frag,
            skipScroll: true,
            skipEmptyCheck: true,
            skipLinkPreview: true
        });
        if (li && !isPrepend && i >= startPreviewIdx) {
            const rawTxt = msg && (msg.text || msg.message);
            if (rawTxt && !msg.linkPreview && !msg.uploadedImage && !msg.isAudio && !msg.isVideo) {
                previewQueue.push([li, rawTxt]);
            }
        }
    }

    if (isPrepend) {
        window.__lastRenderedDateKey = savedDateKey;
        const prevHeight = messages.scrollHeight;
        const prevTop = messages.scrollTop;
        const loaderRow = messages.querySelector('.load-older-row');
        if (loaderRow && loaderRow.nextSibling) {
            messages.insertBefore(frag, loaderRow.nextSibling);
        } else if (loaderRow) {
            messages.appendChild(frag);
        } else {
            messages.prepend(frag);
        }
        messages.scrollTop = prevTop + (messages.scrollHeight - prevHeight);
    } else {
        messages.appendChild(frag);
        pinMessagesToBottom(900);
    }

    if (previewQueue.length > 0) {
        const runPreviews = () => {
            previewQueue.forEach(([el, txt]) => {
                if (el && el.isConnected) attachAutoLinkPreview(el, txt);
            });
        };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(runPreviews, { timeout: 1200 });
        else setTimeout(runPreviews, 180);
    }
}

if (messages) {
    messages.addEventListener('scroll', () => {
        if (Date.now() < (window.__roomAutoPinUntil || 0)) return;
        if (messages.scrollTop < 80 && roomPaginationState.hasMore && !roomPaginationState.loading && roomPaginationState.roomId === activeRoomId) {
            requestOlderMessages();
        }
    }, { passive: true });
    // Cancel auto-pin immediately if the user manually scrolls up after opening
    messages.addEventListener('wheel', (e) => {
        if (e.deltaY < 0) window.__roomAutoPinUntil = 0;
    }, { passive: true });
    messages.addEventListener('touchstart', () => {
        window.__roomAutoPinUntil = 0;
    }, { passive: true });
}

socket.on('older messages', (data) => {
    if (!data || data.roomId !== activeRoomId) return;
    roomPaginationState.loading = false;
    const incoming = Array.isArray(data.messages) ? data.messages : [];
    const deduped = incoming.filter(m => {
        const sid = sanitizeId(m && m.id);
        return sid && !document.getElementById('msg-' + sid);
    });
    const oldestMsg = incoming.length > 0 ? incoming[0] : null;
    const ts = Number(data.oldestTs || (oldestMsg && (oldestMsg.timestamp || oldestMsg.createdAt)) || 0);
    if (ts > 0) roomPaginationState.oldestTs = ts;
    roomPaginationState.hasMore = !!data.hasMore && incoming.length > 0;
    if (deduped.length > 0) renderHistoryBatch(deduped, true);
    syncLoadOlderButton();
});

socket.on('my game turns', (roomIds) => {
    window.__myTurnRooms = new Set(Array.isArray(roomIds) ? roomIds : []);
    if (typeof renderRoomList === 'function') renderRoomList();
});

function joinRoom(roomId, password, isReconnect) {
    if (!isReconnect && roomId && window.__pendingUnreadRoom !== roomId) {
        window.__pendingUnreadRoom = roomId;
        window.__pendingUnreadCount = Number(unreadCounts[roomId] || 0);
    }
    if (!isReconnect && roomId && activeRoomId !== roomId) {
        const cached = roomHistoryCache.get(roomId) || loadFastDmSnapshot(roomId);
        if (cached && cached.room && Array.isArray(cached.history)) {
            if (!roomHistoryCache.has(roomId)) roomHistoryCache.set(roomId, cached);
            activeRoomId = roomId;
            activeRoomIsDM = !!cached.room.isDM;
            activeDmPeer = cached.room.peer || null;
            activeRoomNicknames = (activeRoomIsDM && cached.room.nicknames && typeof cached.room.nicknames === 'object')
                ? { ...cached.room.nicknames }
                : {};
            showScreenAnimated(chatScreen, 'forward');
            updateGroupHeader(cached.room);
            if (activeRoomIsDM) {
                baseOnlineText = formatDmStatusText(activeDmPeer);
                updateHeaderSubtitle();
            }
            const cachedWp = cached.room.wallpaper || localStorage.getItem('wallpaper_' + roomId) || localStorage.getItem('chitchat_global_wallpaper');
            applyChatWallpaper(cachedWp);
            messages.innerHTML = '';
            window.__lastRenderedDateKey = '';
            roomPaginationState = {
                roomId,
                hasMore: !!cached.hasMore,
                oldestTs: Number(cached.oldestTs || 0),
                loading: false
            };
            renderHistoryBatch(cached.history, false);
            syncLoadOlderButton();
            checkEmptyMessages();
            pinMessagesToBottom(900);
        } else if (String(roomId).startsWith('dm_')) {
            const t = Array.isArray(dmThreadsCache) ? dmThreadsCache.find(x => x && x.roomId === roomId) : null;
            if (t) {
                activeRoomId = roomId;
                activeRoomIsDM = true;
                activeDmPeer = {
                    userId: t.peerUserId,
                    name: t.peerName,
                    avatar: t.peerAvatar,
                    about: t.peerAbout,
                    isOnline: !!t.peerIsOnline,
                    activity: t.peerActivity || 'chat',
                    lastSeen: t.peerLastSeen || 0
                };
                activeRoomNicknames = (t.nicknames && typeof t.nicknames === 'object') ? { ...t.nicknames } : {};
                showScreenAnimated(chatScreen, 'forward');
                updateGroupHeader({ id: roomId, name: t.peerName, logo: t.peerAvatar, isDM: true, peer: activeDmPeer });
                baseOnlineText = formatDmStatusText(activeDmPeer);
                updateHeaderSubtitle();
                applyChatWallpaper(localStorage.getItem('wallpaper_' + roomId) || localStorage.getItem('chitchat_global_wallpaper'));
                messages.innerHTML = '';
                window.__lastRenderedDateKey = '';
            }
        }
    }
    socket.emit('join room', { roomId, password, user: currentUser, isReconnect });
}

socket.on('connect', () => {
    if (typeof completeAppOpening === 'function') {
        completeAppOpening();
    } else if (loadingScreen) {
        loadingScreen.classList.add('hidden');
    }
    if (currentUser.name) {
        socket.emit('update profile', currentUser);
        if (loginScreen && !loginScreen.classList.contains('hidden')) {
            showScreenAnimated(roomListScreen, 'forward');
        }
        emitUserActivity(activeRoomId ? 'chat' : (lobbyTab === 'music' ? 'music' : (lobbyTab === 'games' ? 'games' : 'chat')), true);
        if (lobbyTab === 'dm') socket.emit('get dm list');
    }
    if (currentUser.name && activeRoomId) joinRoom(activeRoomId, currentRoomPassword, true);
    if (typeof flushOfflineQueue === 'function') setTimeout(flushOfflineQueue, 500);
    if (typeof syncPushSubscriptionWithServer === 'function') syncPushSubscriptionWithServer();
});

socket.on('join error', (msg) => showToast(msg, { type: 'error', duration: 3500 }));
socket.on('action error', (msg) => showToast(msg, 3500));
socket.on('rate limit', (msg) => showToast(msg, { type: 'warning', duration: 3500 }));
socket.on('chat history', (data) => {
    const isRoomSwitch = activeRoomId !== data.room.id;
    if (isRoomSwitch) {
        history.pushState({ screen: 'chat', roomId: data.room.id }, '', '#chat');
    }
    showScreenAnimated(chatScreen, 'forward');

    if (isRoomSwitch) {
        currentlyTyping.clear();
        updateHeaderSubtitle();
        if (typeof unreadScrolledCount !== 'undefined') unreadScrolledCount = 0;
        const unreadBadge = document.getElementById('unread-count-badge');
        if (unreadBadge) unreadBadge.classList.add('hidden');
    }
    activeRoomId = data.room.id;
    activeRoomIsDM = !!(data.room && data.room.isDM);
    activeDmPeer = (data.room && data.room.peer) ? data.room.peer : null;
    activeRoomNicknames = (activeRoomIsDM && data.room && data.room.nicknames && typeof data.room.nicknames === 'object')
        ? { ...data.room.nicknames }
        : {};
    updateDmNicknamesPreview();
    window.__activeRoomMod = (data.room && data.room.mod) ? data.room.mod : null;
    if (typeof window.__syncRoomSafetyUI === 'function') window.__syncRoomSafetyUI();
    unreadCounts[activeRoomId] = 0;
    emitUserActivity('chat');
    if (activeRoomIsDM) {
        lobbyTab = 'dm';
    } else {
        renderRoomList();
    }

    setSendBtnState('mic');

    updateGroupHeader(data.room);
    if (activeRoomIsDM) {
        baseOnlineText = formatDmStatusText(activeDmPeer);
        updateHeaderSubtitle();
    }
    const savedWallpaper = (data.room && data.room.wallpaper) || (activeRoomId && localStorage.getItem('wallpaper_' + activeRoomId)) || localStorage.getItem('chitchat_global_wallpaper');
    if (data.room && data.room.wallpaper && activeRoomId) {
        try { localStorage.setItem('wallpaper_' + activeRoomId, data.room.wallpaper); } catch (e) { }
    }
    applyChatWallpaper(savedWallpaper);

    if (isRoomSwitch || messages.querySelectorAll('li').length === 0) {
        messages.innerHTML = '';
        window.__lastRenderedDateKey = '';
        if (typeof window.__clearEditMode === 'function') window.__clearEditMode();
        if (typeof window.__exitBulkMode === 'function') window.__exitBulkMode();
        renderHistoryBatch(Array.isArray(data.history) ? data.history : [], false);
    } else if (Array.isArray(data.history)) {
        const missing = data.history.filter(msg => {
            const safeId = sanitizeId(msg && msg.id);
            return !safeId || !document.getElementById('msg-' + safeId);
        });
        if (missing.length > 0) renderHistoryBatch(missing, false);
    }
    const oldestMsg = Array.isArray(data.history) && data.history.length > 0 ? data.history[0] : null;
    const derivedOldestTs = Number(data.oldestTs || (oldestMsg && (oldestMsg.timestamp || oldestMsg.createdAt)) || 0);
    // Insert Unread Messages divider right before the first unread message when opening
    if (window.__pendingUnreadRoom === data.room.id && window.__pendingUnreadCount > 0 && Array.isArray(data.history) && data.history.length > 0) {
        const uCount = Math.min(data.history.length, Math.max(0, window.__pendingUnreadCount));
        const targetIdx = data.history.length - uCount;
        const targetMsg = data.history[targetIdx];
        const targetEl = targetMsg && targetMsg.id ? document.getElementById('msg-' + sanitizeId(targetMsg.id)) : null;
        if (targetEl && !messages.querySelector('.unread-divider-row')) {
            const divLi = document.createElement('li');
            divLi.className = 'unread-divider-row';
            divLi.innerHTML = '<span>New messages</span>';
            messages.insertBefore(divLi, targetEl);
        }
        window.__pendingUnreadRoom = '';
        window.__pendingUnreadCount = 0;
    }
    roomPaginationState = {
        roomId: data.room.id,
        hasMore: !!data.hasMore && derivedOldestTs > 0,
        oldestTs: derivedOldestTs,
        loading: false
    };
    setRoomHistoryCache(data.room.id, {
        room: data.room,
        history: Array.isArray(data.history) ? data.history.slice(-30) : [],
        hasMore: roomPaginationState.hasMore,
        oldestTs: derivedOldestTs
    });
    syncLoadOlderButton();
    checkEmptyMessages();
    if (isRoomSwitch || (Date.now() < (window.__roomAutoPinUntil || 0))) {
        pinMessagesToBottom(900);
    }
    emitMarkRead();
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
        if (socket && !socket.connected) socket.connect();
        if (activeRoomId) emitMarkRead();
        if (socket && socket.connected && lobbyTab === 'dm') socket.emit('get dm list');
    }
});

// ==========================
// 🔔 NOTIFICATIONS SYSTEM
// ==========================
const togglePushNotifications = document.getElementById('toggle-push-notifications');
let currentPushEndpoint = localStorage.getItem('chitchat_push_endpoint') || null;

function updateNotifStatusText() {
    const statusText = document.getElementById('notif-permission-status-text');
    const savedPushPref = localStorage.getItem('chitchat_push_notif');
    if (togglePushNotifications && 'Notification' in window) {
        togglePushNotifications.checked = savedPushPref !== 'false' && Notification.permission === 'granted';
    }
    if (!statusText) return;

    if (!('Notification' in window)) {
        statusText.textContent = 'Unsupported in browser';
    } else if (Notification.permission === 'granted') {
        statusText.textContent = savedPushPref === 'false' ? 'Paused in settings' : 'Active in background';
    } else if (Notification.permission === 'denied') {
        statusText.textContent = 'Blocked in browser site settings';
    } else {
        statusText.textContent = 'Tap to allow notification permission';
    }

    checkShowPushPromptCard();
}

function checkShowPushPromptCard() {
    const promptCard = document.getElementById('push-permission-prompt-card');
    if (!promptCard) return;

    const isDismissed = localStorage.getItem('chitchat_push_prompt_dismissed') === 'true';
    const savedPushPref = localStorage.getItem('chitchat_push_notif');
    if ('Notification' in window && Notification.permission === 'default' && !isDismissed && savedPushPref !== 'false') {
        promptCard.classList.remove('hidden');
    } else {
        promptCard.classList.add('hidden');
    }
}

// Convert VAPID base64 string to Uint8Array
function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding)
        .replace(/\-/g, '+')
        .replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

function areKeysEqual(bufA, arrB) {
    if (!bufA || !arrB) return false;
    const viewA = new Uint8Array(bufA);
    if (viewA.length !== arrB.length) return false;
    for (let i = 0; i < viewA.length; i++) {
        if (viewA[i] !== arrB[i]) return false;
    }
    return true;
}

async function syncPushSubscriptionWithServer() {
    const savedPushPref = localStorage.getItem('chitchat_push_notif');
    if (savedPushPref === 'false') return;
    if ('Notification' in window && Notification.permission === 'granted') {
        await registerWebPushSubscription(false);
    }
}

async function registerWebPushSubscription(interactive = false) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        if (interactive) showToast('Push notifications are not supported on this browser.');
        return false;
    }

    try {
        if (Notification.permission !== 'granted') {
            if (!interactive && Notification.permission === 'denied') return false;
            const perm = await Notification.requestPermission();
            updateNotifStatusText();
            if (perm !== 'granted') {
                if (interactive) {
                    showToast(perm === 'denied'
                        ? 'Notifications blocked — allow them in browser Site Settings.'
                        : 'Notification permission was not granted.');
                }
                return false;
            }
        }

        const activeAuthToken = localStorage.getItem('chitchat_auth_token') || savedAuthToken || '';
        const activeUserId = (currentUser && currentUser.id) || localStorage.getItem('chitchat_user_id') || savedUserId || '';
        if (!activeAuthToken || !activeUserId) {
            // Will retry automatically once 'session assigned' finishes
            return false;
        }

        const registration = await navigator.serviceWorker.ready;
        const res = await fetch('/api/push/vapid-public-key');
        if (!res.ok) return false;
        const { publicKey } = await res.json();
        if (!publicKey) return false;

        const convertedVapidKey = urlBase64ToUint8Array(publicKey);

        let subscription = await registration.pushManager.getSubscription();
        const keyMatches = subscription && subscription.options && areKeysEqual(subscription.options.applicationServerKey, convertedVapidKey);
        if (!subscription || !keyMatches) {
            if (subscription) {
                try { await subscription.unsubscribe(); } catch (e) { }
            }
            subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: convertedVapidKey
            });
        }

        if (subscription && subscription.endpoint) {
            currentPushEndpoint = subscription.endpoint;
            localStorage.setItem('chitchat_push_endpoint', subscription.endpoint);
        }

        const subRes = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: activeUserId,
                authToken: activeAuthToken,
                userName: currentUser ? currentUser.name : 'Guest',
                subscription: subscription
            })
        });

        if (!subRes.ok) {
            console.warn('Server rejected Web Push subscribe:', subRes.status);
            return false;
        }

        localStorage.setItem('chitchat_push_notif', 'true');
        updateNotifStatusText();
        if (interactive) showToast('Alerts on', { type: 'success' });
        return true;
    } catch (err) {
        console.error('Failed to register Web Push subscription:', err);
        if (interactive) showToast('Could not enable notifications on this device.');
        return false;
    }
}

async function unregisterWebPushSubscription() {
    try {
        const endpoint = currentPushEndpoint || localStorage.getItem('chitchat_push_endpoint');
        if (endpoint) {
            await fetch('/api/push/unsubscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    endpoint,
                    userId: currentUser ? currentUser.id : savedUserId,
                    authToken: localStorage.getItem('chitchat_auth_token') || ''
                })
            });
        }
        if ('serviceWorker' in navigator) {
            const registration = await navigator.serviceWorker.getRegistration();
            if (registration) {
                const sub = await registration.pushManager.getSubscription();
                if (sub) await sub.unsubscribe();
            }
        }
    } catch (err) {
        console.warn('Error unsubscribing push notification:', err);
    } finally {
        currentPushEndpoint = null;
        localStorage.removeItem('chitchat_push_endpoint');
        updateNotifStatusText();
    }
}

if (togglePushNotifications) {
    updateNotifStatusText();

    togglePushNotifications.addEventListener('change', (e) => {
        if (e.target.checked) {
            localStorage.setItem('chitchat_push_notif', 'true');
            registerWebPushSubscription(true);
        } else {
            localStorage.setItem('chitchat_push_notif', 'false');
            unregisterWebPushSubscription();
        }
    });
}


// Visual Push Prompt Card Actions
const btnEnablePushPrompt = document.getElementById('btn-enable-push-prompt');
const btnDismissPushPrompt = document.getElementById('btn-dismiss-push-prompt');

if (btnEnablePushPrompt) {
    btnEnablePushPrompt.addEventListener('click', () => {
        registerWebPushSubscription(true);
        const promptCard = document.getElementById('push-permission-prompt-card');
        if (promptCard) promptCard.classList.add('hidden');
    });
}

if (btnDismissPushPrompt) {
    btnDismissPushPrompt.addEventListener('click', () => {
        localStorage.setItem('chitchat_push_prompt_dismissed', 'true');
        const promptCard = document.getElementById('push-permission-prompt-card');
        if (promptCard) promptCard.classList.add('hidden');
    });
}

function requestNotificationPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().then(() => {
            updateNotifStatusText();
            registerWebPushSubscription();
        });
    } else if (Notification.permission === 'granted') {
        registerWebPushSubscription();
    }
}

function openRoomById(roomId) {
    if (!roomId) return;
    const room = globalRoomList.find(r => r.id === roomId);
    if (room) {
        joinRoomPrompt(room);
    } else {
        joinRoom(roomId, '', false);
    }
}

async function triggerSystemNotification(sender, roomName, text, avatar, roomId) {
    const savedPushPref = localStorage.getItem('chitchat_push_notif');
    if (savedPushPref === 'false') return;
    if (togglePushNotifications && !togglePushNotifications.checked && Notification.permission !== 'granted') return;

    const title = `${sender}${roomName ? ' in ' + roomName : ''}`;
    const safeRoomId = sanitizeId(roomId || 'lobby') || 'lobby';
    const safeIcon = (avatar && typeof avatar === 'string' && !avatar.endsWith('.svg') && !avatar.includes('/svg'))
        ? avatar
        : '/icon-192.png?v=5.0';

    if ('Notification' in window && Notification.permission === 'granted') {
        // Android Chrome & PWA require ServiceWorkerRegistration.showNotification() (new Notification() throws Illegal constructor)
        if ('serviceWorker' in navigator) {
            try {
                const reg = await navigator.serviceWorker.getRegistration();
                if (reg && reg.showNotification) {
                    await reg.showNotification(title, {
                        body: text || 'Sent a message',
                        icon: safeIcon,
                        badge: '/icon-192.png?v=5.0',
                        tag: 'chitchat-msg-' + safeRoomId,
                        renotify: true,
                        vibrate: [100, 50, 100],
                        data: {
                            url: '/?room=' + encodeURIComponent(safeRoomId),
                            roomId: safeRoomId
                        }
                    });
                    return;
                }
            } catch (swErr) { }
        }
        try {
            const notif = new Notification(title, {
                body: text || 'Sent a message',
                icon: safeIcon,
                tag: 'chitchat-msg-' + safeRoomId,
                renotify: true
            });
            notif.onclick = function () {
                window.focus();
                if (roomId) openRoomById(roomId);
                notif.close();
            };
        } catch (e) {
            console.error('System notification error:', e);
        }
    } else if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.LocalNotifications) {
        Capacitor.Plugins.LocalNotifications.schedule({
            notifications: [{
                title: title,
                body: text || 'Sent a message',
                id: Math.floor(Math.random() * 100000),
                schedule: { at: new Date(Date.now() + 100) }
            }]
        });
    }
}

let notifBannerTimer = null;
function showInAppNotificationBanner(alertData) {
    const banner = document.getElementById('in-app-notification-banner');
    if (!banner) return;

    const avatarImg = document.getElementById('notif-banner-avatar');
    const senderEl = document.getElementById('notif-banner-sender');
    const roomEl = document.getElementById('notif-banner-room');
    const textEl = document.getElementById('notif-banner-text');

    if (avatarImg) {
        delete avatarImg.dataset.avatarErrored;
        avatarImg.dataset.fallbackName = alertData.sender || 'Friend';
        avatarImg.src = getSafeAvatarUrl(alertData.avatar, alertData.sender || 'Friend');
    }
    if (senderEl) senderEl.textContent = alertData.sender || 'Friend';
    if (roomEl) roomEl.textContent = alertData.roomName || alertData.roomId || 'Room';
    if (textEl) textEl.textContent = alertData.text || 'Sent a message';

    banner.onclick = (e) => {
        if (e.target.closest('#notif-banner-close')) {
            e.stopPropagation();
            banner.classList.add('hidden');
            return;
        }
        banner.classList.add('hidden');
        if (alertData.roomId) openRoomById(alertData.roomId);
    };

    banner.classList.remove('hidden');

    if (notifBannerTimer) clearTimeout(notifBannerTimer);
    notifBannerTimer = setTimeout(() => {
        banner.classList.add('hidden');
    }, 4500);
}

// ==========================
// 🔔 WEB AUDIO SYNTH & SOUNDS
// ==========================
let audioCtx = null;
const toggleSoundEffects = document.getElementById('toggle-sound-effects');

if (toggleSoundEffects) {
    const savedSound = localStorage.getItem('chitchat_sound');
    toggleSoundEffects.checked = savedSound !== 'false';
    toggleSoundEffects.addEventListener('change', (e) => {
        localStorage.setItem('chitchat_sound', e.target.checked);
    });
}

function playUiSound(type = 'send') {
    if (toggleSoundEffects && !toggleSoundEffects.checked) return;
    try {
        if (!audioCtx) {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            if (AudioContextClass) audioCtx = new AudioContextClass();
        }
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => { });
        }
        if (!audioCtx) return;

        const now = audioCtx.currentTime;

        if (type === 'send') {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = 'sine';
            osc.frequency.setValueAtTime(480, now);
            osc.frequency.exponentialRampToValueAtTime(920, now + 0.12);
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
            osc.start(now);
            osc.stop(now + 0.12);
        } else if (type === 'receive') {
            const osc1 = audioCtx.createOscillator();
            const osc2 = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc1.connect(gain);
            osc2.connect(gain);
            gain.connect(audioCtx.destination);
            osc1.type = 'sine';
            osc2.type = 'sine';
            osc1.frequency.setValueAtTime(784, now);
            osc1.frequency.setValueAtTime(1046.5, now + 0.08);
            osc2.frequency.setValueAtTime(1174.66, now + 0.04);
            gain.gain.setValueAtTime(0.09, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
            osc1.start(now);
            osc2.start(now);
            osc1.stop(now + 0.22);
            osc2.stop(now + 0.22);
        } else if (type === 'pop') {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(640, now);
            osc.frequency.exponentialRampToValueAtTime(320, now + 0.07);
            gain.gain.setValueAtTime(0.11, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
            osc.start(now);
            osc.stop(now + 0.07);
        } else if (type === 'celebrate') {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = 'sine';
            osc.frequency.setValueAtTime(523.25, now);
            osc.frequency.setValueAtTime(659.25, now + 0.07);
            osc.frequency.setValueAtTime(783.99, now + 0.14);
            osc.frequency.setValueAtTime(1046.50, now + 0.21);
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
            osc.start(now);
            osc.stop(now + 0.35);
        } else if (type === 'unlock') {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, now);
            osc.frequency.exponentialRampToValueAtTime(1318.5, now + 0.15);
            gain.gain.setValueAtTime(0.1, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
            osc.start(now);
            osc.stop(now + 0.2);
        } else if (type === 'tap') {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(800, now);
            gain.gain.setValueAtTime(0.03, now);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.015);
            osc.start(now);
            osc.stop(now + 0.015);
        }
    } catch (e) {
        // audio fail safe
    }
}

const btnTestSound = document.getElementById('btn-test-sound');
if (btnTestSound) {
    let testSoundIdx = 0;
    const testSounds = ['receive', 'celebrate', 'pop', 'unlock'];
    btnTestSound.onclick = () => {
        const soundType = testSounds[testSoundIdx % testSounds.length];
        testSoundIdx++;
        playUiSound(soundType);
        hapticFeedback('light');
        showToast('Sound test');
    };
}

function checkEmptyMessages() {
    if (!messages) return;
    const legacy = messages.querySelector('.empty-chat-state');
    if (legacy) legacy.remove();
    const emptyChatEl = document.getElementById('chat-empty-state');
    if (emptyChatEl) {
        const hasMessages = messages.querySelectorAll('li:not(.system-message)').length > 0;
        emptyChatEl.classList.toggle('hidden', hasMessages);
    }
}

const floatingTypingBubble = document.getElementById('floating-typing-bubble');
const floatingTypingAvatar = document.getElementById('floating-typing-avatar');
const floatingTypingName = document.getElementById('floating-typing-name');

if (floatingTypingBubble) {
    floatingTypingBubble.addEventListener('click', () => {
        hapticFeedback('light');
        if (messages) messages.scrollTop = messages.scrollHeight;
    });
}

function updateHeaderSubtitle() {
    if (currentlyTyping.size > 0) {
        const users = Array.from(currentlyTyping.values()).map(u => ({
            ...u,
            displayName: (activeRoomIsDM && activeDmPeer && u.name === activeDmPeer.name)
                ? getDmPeerDisplayName(activeDmPeer)
                : u.name
        }));
        const namesList = users.map(u => u.displayName);
        const firstUser = users[0] || { name: 'Someone', displayName: 'Someone', avatar: '' };

        let subtitleText = '';
        if (namesList.length === 1) {
            subtitleText = `${namesList[0]} is typing...`;
        } else if (namesList.length === 2) {
            subtitleText = `${namesList[0]} & ${namesList[1]} are typing...`;
        } else {
            subtitleText = `${namesList[0]} & ${namesList.length - 1} others are typing...`;
        }

        onlineUsersText.textContent = subtitleText;
        onlineUsersText.classList.add('typing-text-active');

        // Update Animated Typing Bubble docked below messages
        if (floatingTypingBubble && floatingTypingAvatar && floatingTypingName) {
            delete floatingTypingAvatar.dataset.avatarErrored;
            floatingTypingAvatar.dataset.fallbackName = firstUser.name;
            floatingTypingAvatar.src = getSafeAvatarUrl(firstUser.avatar, firstUser.name);

            const statusLabel = floatingTypingBubble.querySelector('.typing-status-label');

            if (users.length === 1) {
                floatingTypingName.textContent = firstUser.displayName;
                if (statusLabel) statusLabel.textContent = 'is typing';
            } else if (users.length === 2) {
                floatingTypingName.textContent = `${users[0].displayName} & ${users[1].displayName}`;
                if (statusLabel) statusLabel.textContent = 'are typing';
            } else {
                floatingTypingName.textContent = `${firstUser.displayName} & ${users.length - 1} others`;
                if (statusLabel) statusLabel.textContent = 'are typing';
            }

            const wasNearBottom = messages && (messages.scrollHeight - messages.scrollTop - messages.clientHeight < 160);
            if (floatingTypingBubble.classList.contains('hidden')) {
                floatingTypingBubble.classList.remove('hidden');
            }
            if (wasNearBottom && messages) {
                requestAnimationFrame(() => {
                    messages.scrollTop = messages.scrollHeight;
                });
            }
        }
    } else {
        onlineUsersText.textContent = baseOnlineText;
        onlineUsersText.classList.remove('typing-text-active');

        if (floatingTypingBubble) {
            const wasNearBottom = messages && (messages.scrollHeight - messages.scrollTop - messages.clientHeight < 160);
            floatingTypingBubble.classList.add('hidden');
            if (wasNearBottom && messages) {
                requestAnimationFrame(() => {
                    messages.scrollTop = messages.scrollHeight;
                });
            }
        }
    }
}

socket.on('room users', (usersList) => {
    currentRoomMembersCache = usersList || [];
    const names = (usersList || []).map(u => typeof u === 'string' ? u : u.name);
    if (activeRoomIsDM) {
        const peerInRoom = activeDmPeer && activeDmPeer.userId && (usersList || []).some(u => typeof u === 'object' && u && u.userId === activeDmPeer.userId);
        if (peerInRoom && activeDmPeer) {
            activeDmPeer.isOnline = true;
        }
        const headerDot = document.getElementById('chat-header-online-dot');
        if (headerDot) headerDot.classList.toggle('offline', !(activeDmPeer && activeDmPeer.isOnline));
        baseOnlineText = formatDmStatusText(activeDmPeer);
    } else if (names.length <= 1) {
        baseOnlineText = "Only you are here";
    } else {
        baseOnlineText = "Online: You, " + names.filter(n => n !== currentUser.name).join(', ');
    }
    updateHeaderSubtitle();
    if (roomSettingsScreen && !roomSettingsScreen.classList.contains('hidden')) {
        renderRoomSettingsMembers(currentRoomMembersCache);
    }
});

socket.on('user profile updated', (updatedUser) => {
    if (!updatedUser || !updatedUser.name) return;
    const safeAvatar = getSafeAvatarUrl(updatedUser.avatar, updatedUser.name);
    try {
        const selector = `.avatar-small[data-name="${CSS.escape(updatedUser.name)}"]`;
        document.querySelectorAll(selector).forEach(img => {
            img.src = safeAvatar;
        });
    } catch (e) {
        document.querySelectorAll('.avatar-small').forEach(img => {
            if (img.dataset.name === updatedUser.name) img.src = safeAvatar;
        });
    }
    if (Array.isArray(currentRoomMembersCache)) {
        currentRoomMembersCache.forEach(m => {
            if (typeof m === 'object' && m !== null && m.name === updatedUser.name) {
                m.avatar = safeAvatar;
                m.about = updatedUser.about || m.about;
            }
        });
        if (roomSettingsScreen && !roomSettingsScreen.classList.contains('hidden')) {
            renderRoomSettingsMembers(currentRoomMembersCache);
        }
    }
});

socket.on('user typing', (data) => {
    if (data.isTyping) {
        currentlyTyping.set(data.name, {
            name: data.name,
            avatar: getSafeAvatarUrl(data.avatar, data.name)
        });
    } else {
        currentlyTyping.delete(data.name);
    }
    updateHeaderSubtitle();
});

[createRoomModal, passwordModal, msgOptionsModal, viewProfileModal, createPollModal, document.getElementById('customization-modal'), document.getElementById('xox-mode-modal')].forEach(modal => {
    if (modal) {
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModalAnimated(modal); });
    }
});

function updateGroupHeader(room) {
    const isDM = !!(room && room.isDM);
    const peer = (room && room.peer) ? room.peer : null;
    const safeLogo = isDM
        ? getSafeAvatarUrl(peer?.avatar || room.logo, peer?.name || room.name || 'Friend')
        : (sanitizeUrl(room.logo) || getDefaultCatAvatar(room.name || room.id || 'room'));
    const displayRoomName = isDM ? getDmPeerDisplayName(peer || { name: room.name }) : room.name;
    if (currentRoomName) currentRoomName.textContent = displayRoomName;
    if (currentRoomLogo) currentRoomLogo.src = safeLogo;
    if (infoRoomLogo && (room.logo || isDM)) infoRoomLogo.src = safeLogo;
    if (roomSettingsTitleDisplay && displayRoomName) roomSettingsTitleDisplay.textContent = displayRoomName;

    const headerDot = document.getElementById('chat-header-online-dot');
    if (headerDot) {
        if (isDM) {
            headerDot.classList.toggle('offline', !(peer && peer.isOnline));
        } else {
            headerDot.classList.remove('offline');
        }
    }
}
if (socket) socket.on('group info updated', updateGroupHeader);

// ==========================================
// ⚙️ ROOM SETTINGS (FULL-PAGE SCREEN)
// ==========================================
const closeRoomSettingsBtn = document.getElementById('close-room-settings-btn');
const btnLeaveRoomFromSettings = document.getElementById('btn-leave-room-from-settings');
const roomSettingsTitleDisplay = document.getElementById('room-settings-title-display');
const roomSettingsStatusDisplay = document.getElementById('room-settings-status-display');
const roomSettingsMembersList = document.getElementById('room-settings-members-list');
const roomSettingsMembersCountLabel = document.getElementById('room-settings-members-count-label');
let currentRoomMembersCache = [];

function renderRoomSettingsMembers(usersList) {
    if (!roomSettingsMembersList) return;
    const users = Array.isArray(usersList) ? usersList : currentRoomMembersCache;
    currentRoomMembersCache = users;

    if (roomSettingsMembersCountLabel) {
        roomSettingsMembersCountLabel.textContent = `ROOM PARTICIPANTS (${users.length})`;
    }

    if (!users || users.length === 0) {
        roomSettingsMembersList.innerHTML = `
            <div style="padding: 16px; text-align: center; color: var(--text-secondary); font-size: 13px;">
                No other participants currently in this room
            </div>
        `;
        return;
    }

    roomSettingsMembersList.innerHTML = users.map(userItem => {
        const userName = (typeof userItem === 'object' && userItem !== null) ? userItem.name : String(userItem || '');
        const isMe = (currentUser && currentUser.name === userName);
        const isBot = (userName === '🤖 Bot' || userName === '🤖 KittBot' || userName === 'ChitChat AI' || userName === 'KittChat AI' || userName.toLowerCase().includes('bot'));
        const rawAvatar = (typeof userItem === 'object' && userItem !== null) ? userItem.avatar : (isMe ? currentUser.avatar : '');
        const avatarUrl = isBot 
            ? '/ai-icon.svg' 
            : getSafeAvatarUrl(rawAvatar, userName);

        const userIdAttr = (typeof userItem === 'object' && userItem !== null && userItem.userId) ? sanitizeId(userItem.userId) : '';
        const mod = window.__activeRoomMod;
        const canModMember = !!(mod && mod.isCreator && !isMe && !isBot && userIdAttr);
        const isMutedMember = !!(canModMember && Array.isArray(mod.mutedUserIds) && mod.mutedUserIds.includes(userIdAttr));
        return `
            <div class="room-member-row" data-userid="${escapeHTML(userIdAttr)}" data-name="${escapeHTML(userName)}" style="cursor: pointer;" title="Tap to view ${escapeHTML(userName)}'s profile">
                <div class="room-member-lead">
                    <img class="room-member-avatar" src="${escapeHTML(avatarUrl)}" alt="${escapeHTML(userName)}"
                        data-fallback-name="${escapeHTML(userName)}">
                    <div class="room-member-info">
                        <span class="room-member-name">${escapeHTML(userName)}${isMe ? ' (You)' : ''}</span>
                        <span class="room-member-tag">${isBot ? 'Official AI Assistant' : (isMutedMember ? 'Muted in room' : (isMe ? 'Active now' : 'Online'))}</span>
                    </div>
                </div>
                <div class="room-member-right-actions">
                    ${canModMember ? `
                        <button type="button" class="mod-mini-btn" data-mod-action="${isMutedMember ? 'unmute' : 'mute'}" data-target-uid="${escapeHTML(userIdAttr)}" title="${isMutedMember ? 'Unmute member' : 'Mute 10m'}">${isMutedMember ? 'Unmute' : 'Mute'}</button>
                        <button type="button" class="mod-mini-btn" data-mod-action="kick" data-target-uid="${escapeHTML(userIdAttr)}" title="Kick member">Kick</button>
                        <button type="button" class="mod-mini-btn danger" data-mod-action="ban" data-target-uid="${escapeHTML(userIdAttr)}" title="Ban member">Ban</button>
                    ` : (isBot ? '<span class="room-member-badge badge-bot">BOT</span>' : '<span class="room-member-badge">ONLINE</span>')}
                </div>
            </div>
        `;
    }).join('');
}

if (roomSettingsMembersList) {
    roomSettingsMembersList.addEventListener('click', (e) => {
        const modBtn = e.target.closest('.mod-mini-btn');
        if (modBtn) {
            e.stopPropagation();
            const action = modBtn.dataset.modAction;
            const targetUserId = modBtn.dataset.targetUid;
            if (action && targetUserId && activeRoomId && socket) {
                hapticFeedback('medium');
                socket.emit('room mod action', { roomId: activeRoomId, action, targetUserId, minutes: 10 });
            }
            return;
        }
        const row = e.target.closest('.room-member-row');
        if (row && (row.dataset.userid || row.dataset.name)) {
            const memberName = row.dataset.name || '';
            const memberUid = row.dataset.userid || '';
            if ((memberUid || memberName) && socket) {
                socket.emit('get user info', memberUid ? { userId: memberUid, name: memberName } : memberName);
            }
        }
    });
}

function openRoomSettingsScreen() {
    hapticFeedback('light');
    if (chatScreen) chatScreen.classList.add('hidden');
    if (roomListScreen) roomListScreen.classList.add('hidden');
    if (settingsScreen) settingsScreen.classList.add('hidden');
    if (profileScreen) profileScreen.classList.add('hidden');

    if (roomSettingsScreen) {
        const isDM = !!(activeRoomIsDM && activeDmPeer);
        roomSettingsScreen.classList.toggle('is-dm-mode', isDM);
        roomSettingsScreen.classList.remove('hidden');

        const headerTitleEl = document.getElementById('room-settings-header-title');
        const dmQaRow = document.getElementById('dm-quick-actions-row');
        const dmNickGroup = document.getElementById('dm-nicknames-group');
        const dmBlockGroup = document.getElementById('dm-block-group');
        const dmMuteLbl = document.getElementById('dm-qa-mute-lbl');
        const toggleMute = document.getElementById('toggle-mute-room');

        if (headerTitleEl) headerTitleEl.textContent = isDM ? 'Details' : 'Room Settings';
        if (dmQaRow) dmQaRow.classList.toggle('hidden', !isDM);
        if (dmNickGroup) dmNickGroup.classList.toggle('hidden', !isDM);
        if (dmBlockGroup) dmBlockGroup.classList.toggle('hidden', !isDM);
        if (isDM) updateDmNicknamesPreview();

        const roomName = (isDM && activeDmPeer.name)
            ? getDmPeerDisplayName(activeDmPeer)
            : ((currentRoomName && currentRoomName.textContent) ? currentRoomName.textContent : 'Room');
        if (infoRoomLogo && currentRoomLogo) infoRoomLogo.src = currentRoomLogo.src;
        if (infoRoomName) infoRoomName.value = roomName;
        if (roomSettingsTitleDisplay) roomSettingsTitleDisplay.textContent = roomName;
        if (roomSettingsStatusDisplay) {
            if (isDM) {
                const peerNick = activeRoomNicknames[activeDmPeer.userId] || '';
                const realTag = peerNick && activeDmPeer.name ? `@${activeDmPeer.name} · ` : '';
                const bio = activeDmPeer.about ? ` · ${activeDmPeer.about}` : '';
                roomSettingsStatusDisplay.textContent = realTag + formatDmStatusText(activeDmPeer) + bio;
            } else {
                roomSettingsStatusDisplay.textContent = (activeRoomId === 'lobby' ? 'Public Lobby • Open Discussion' : `Custom Room #${activeRoomId}`);
            }
        }
        if (isDM && dmMuteLbl && toggleMute) {
            dmMuteLbl.textContent = toggleMute.checked ? 'Unmute' : 'Mute';
            const muteQa = document.getElementById('dm-qa-mute');
            if (muteQa) muteQa.classList.toggle('is-muted', !!toggleMute.checked);
        }
        if (typeof window.__syncRoomSafetyUI === 'function') window.__syncRoomSafetyUI();
        if (!isDM) renderRoomSettingsMembers(currentRoomMembersCache);
        const scrollArea = roomSettingsScreen.querySelector('.settings-clean-scroll');
        if (scrollArea) scrollArea.scrollTop = 0;
        try { history.pushState({ screen: 'room-settings', roomId: activeRoomId }, '', '#room-settings'); } catch (e) { }
    }
}

function closeRoomSettingsScreen() {
    hapticFeedback('light');
    if (roomSettingsScreen) roomSettingsScreen.classList.add('hidden');
    if (activeRoomId) {
        if (chatScreen) chatScreen.classList.remove('hidden');
        try { history.pushState({ screen: 'chat', roomId: activeRoomId }, '', '#chat'); } catch (e) { }
    } else {
        if (roomListScreen) roomListScreen.classList.remove('hidden');
        try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
    }
}

if (headerClickArea) {
    headerClickArea.onclick = () => {
        // Instagram-style full-screen details page for both DMs and group rooms
        openRoomSettingsScreen();
    };
}

// Wire Instagram-style DM quick action buttons
const dmQaThemeBtn = document.getElementById('dm-qa-theme');
if (dmQaThemeBtn) {
    dmQaThemeBtn.onclick = () => {
        closeRoomSettingsScreen();
        if (customizationModal) openModalAnimated(customizationModal);
    };
}
const dmQaWallpaperBtn = document.getElementById('dm-qa-wallpaper');
if (dmQaWallpaperBtn) {
    dmQaWallpaperBtn.onclick = () => { if (wallpaperUpload) wallpaperUpload.click(); };
}
const dmQaSearchBtn = document.getElementById('dm-qa-search');
if (dmQaSearchBtn) {
    dmQaSearchBtn.onclick = () => {
        closeRoomSettingsScreen();
        const searchBtn = document.getElementById('toggle-search-btn');
        if (searchBtn) searchBtn.click();
    };
}
const dmQaMuteBtn = document.getElementById('dm-qa-mute');
if (dmQaMuteBtn) {
    dmQaMuteBtn.onclick = () => {
        const toggleMute = document.getElementById('toggle-mute-room');
        const dmMuteLbl = document.getElementById('dm-qa-mute-lbl');
        if (toggleMute) {
            toggleMute.click();
            if (dmMuteLbl) dmMuteLbl.textContent = toggleMute.checked ? 'Unmute' : 'Mute';
            dmQaMuteBtn.classList.toggle('is-muted', !!toggleMute.checked);
        }
    };
}
const btnDmBlockPeer = document.getElementById('btn-dm-block-peer');
if (btnDmBlockPeer) {
    btnDmBlockPeer.onclick = () => {
        if (activeRoomIsDM && activeDmPeer && activeDmPeer.userId && socket) {
            hapticFeedback('medium');
            socket.emit('block user', { targetUserId: activeDmPeer.userId, targetName: activeDmPeer.name });
            closeRoomSettingsScreen();
        }
    };
}
const btnCustUploadWp = document.getElementById('btn-cust-upload-wp');
if (btnCustUploadWp) {
    btnCustUploadWp.onclick = () => { if (wallpaperUpload) wallpaperUpload.click(); };
}
const btnDmResetWp = document.getElementById('btn-dm-reset-wallpaper');
if (btnDmResetWp) {
    const doReset = () => {
        hapticFeedback('light');
        setAndSaveWallpaper(null, true);
        showToast('Wallpaper reset');
    };
    btnDmResetWp.onclick = doReset;
    btnDmResetWp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doReset(); }
    });
}

// v41 Mutual DM Nicknames Sheet Controller
const dmNickModal = document.getElementById('dm-nicknames-modal');
const btnDmNicknames = document.getElementById('btn-dm-nicknames');
const closeDmNickBtn = document.getElementById('close-dm-nicknames-btn');
const nickPeerAvatar = document.getElementById('dm-nick-peer-avatar');
const nickPeerLabel = document.getElementById('dm-nick-peer-label');
const nickPeerInput = document.getElementById('dm-nick-peer-input');
const nickPeerClear = document.getElementById('dm-nick-peer-clear');
const nickPeerSave = document.getElementById('dm-nick-peer-save');
const nickSelfAvatar = document.getElementById('dm-nick-self-avatar');
const nickSelfLabel = document.getElementById('dm-nick-self-label');
const nickSelfInput = document.getElementById('dm-nick-self-input');
const nickSelfClear = document.getElementById('dm-nick-self-clear');
const nickSelfSave = document.getElementById('dm-nick-self-save');

function syncDmNicknamesModalFields() {
    if (!activeRoomIsDM || !activeDmPeer) return;
    const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId;
    const peerNick = activeRoomNicknames[activeDmPeer.userId] || '';
    const selfNick = myUid ? (activeRoomNicknames[myUid] || '') : '';
    if (nickPeerAvatar) nickPeerAvatar.src = getSafeAvatarUrl(activeDmPeer.avatar, activeDmPeer.name || 'Friend');
    if (nickPeerLabel) nickPeerLabel.textContent = activeDmPeer.name || 'Partner';
    if (nickPeerInput) nickPeerInput.value = peerNick;
    if (nickPeerClear) nickPeerClear.classList.toggle('hidden', !peerNick);
    if (nickSelfAvatar) nickSelfAvatar.src = getSafeAvatarUrl(currentUser.avatar, currentUser.name || 'You');
    if (nickSelfLabel) nickSelfLabel.textContent = (currentUser.name || 'You') + ' (You)';
    if (nickSelfInput) nickSelfInput.value = selfNick;
    if (nickSelfClear) nickSelfClear.classList.toggle('hidden', !selfNick);
}

function submitDmNickname(targetUserId, value) {
    if (!socket || !activeRoomId || !activeRoomIsDM || !targetUserId) return;
    const clean = String(value || '').trim().slice(0, 24);
    hapticFeedback('light');
    socket.emit('set dm nickname', { roomId: activeRoomId, targetUserId, nickname: clean });
}

if (btnDmNicknames && dmNickModal) {
    const openNickSheet = () => {
        if (!activeRoomIsDM || !activeDmPeer) return;
        hapticFeedback('light');
        syncDmNicknamesModalFields();
        openModalAnimated(dmNickModal);
    };
    btnDmNicknames.onclick = openNickSheet;
    btnDmNicknames.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNickSheet(); }
    });
}
if (closeDmNickBtn && dmNickModal) {
    closeDmNickBtn.onclick = () => closeModalAnimated(dmNickModal);
}
if (dmNickModal) {
    dmNickModal.addEventListener('click', (e) => { if (e.target === dmNickModal) closeModalAnimated(dmNickModal); });
}
if (nickPeerSave && nickPeerInput) {
    nickPeerSave.onclick = () => { if (activeDmPeer) submitDmNickname(activeDmPeer.userId, nickPeerInput.value); };
    nickPeerInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && activeDmPeer) { e.preventDefault(); submitDmNickname(activeDmPeer.userId, nickPeerInput.value); } });
}
if (nickPeerClear && nickPeerInput) {
    nickPeerClear.onclick = () => { if (activeDmPeer) { nickPeerInput.value = ''; submitDmNickname(activeDmPeer.userId, ''); } };
}
if (nickSelfSave && nickSelfInput) {
    nickSelfSave.onclick = () => { const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId; submitDmNickname(myUid, nickSelfInput.value); };
    nickSelfInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId; submitDmNickname(myUid, nickSelfInput.value); } });
}
if (nickSelfClear && nickSelfInput) {
    nickSelfClear.onclick = () => { const myUid = (currentUser && currentUser.id) ? currentUser.id : savedUserId; nickSelfInput.value = ''; submitDmNickname(myUid, ''); };
}

if (socket) {
    socket.on('dm nicknames updated', (payload) => {
        if (!payload || payload.roomId !== activeRoomId) return;
        activeRoomNicknames = (payload.nicknames && typeof payload.nicknames === 'object') ? { ...payload.nicknames } : {};
        if (activeRoomIsDM && activeDmPeer) {
            updateGroupHeader({ id: activeRoomId, name: activeDmPeer.name, logo: activeDmPeer.avatar, isDM: true, peer: activeDmPeer });
            updateDmNicknamesPreview();
            updateHeaderSubtitle();
            refreshVisibleMessageNicknames();
            if (roomSettingsScreen && !roomSettingsScreen.classList.contains('hidden') && roomSettingsStatusDisplay) {
                const peerNick = activeRoomNicknames[activeDmPeer.userId] || '';
                const realTag = peerNick && activeDmPeer.name ? `@${activeDmPeer.name} · ` : '';
                const bio = activeDmPeer.about ? ` · ${activeDmPeer.about}` : '';
                roomSettingsStatusDisplay.textContent = realTag + formatDmStatusText(activeDmPeer) + bio;
            }
            if (dmNickModal && !dmNickModal.classList.contains('hidden')) {
                syncDmNicknamesModalFields();
            }
        }
        showToast('Nickname updated');
    });
}

if (closeRoomSettingsBtn) {
    closeRoomSettingsBtn.onclick = (e) => {
        if (e) { e.preventDefault(); e.stopPropagation(); }
        closeRoomSettingsScreen();
    };
}

if (btnLeaveRoomFromSettings) {
    btnLeaveRoomFromSettings.onclick = () => {
        hapticFeedback('medium');
        if (roomSettingsScreen) roomSettingsScreen.classList.add('hidden');
        if (chatScreen) chatScreen.classList.add('hidden');
        if (socket) socket.emit('leave room');
        activeRoomId = null;
        isGhostMode = false;
        if (ghostBtn) ghostBtn.classList.remove('active');
        currentlyTyping.clear();
        if (roomListScreen) roomListScreen.classList.remove('hidden');
        try { history.pushState({ screen: 'lobby' }, '', '#lobby'); } catch (e) { }
        showToast('Returned to lobby');
    };
}

const saveGroupInfoBtn = document.getElementById('save-group-info-btn');
if (saveGroupInfoBtn) {
    saveGroupInfoBtn.onclick = () => {
        const newName = infoRoomName ? infoRoomName.value.trim() : '';
        if (newName) {
            hapticFeedback('medium');
            if (socket) socket.emit('update group info', { roomId: activeRoomId, name: newName });
            if (currentRoomName) currentRoomName.textContent = newName;
            if (roomSettingsTitleDisplay) roomSettingsTitleDisplay.textContent = newName;
            showToast('Saved', 'success');
        } else {
            showToast('Please enter a room name');
        }
    };
}

const btnTriggerRoomPic = document.getElementById('btn-trigger-room-pic');
if (btnTriggerRoomPic) {
    btnTriggerRoomPic.onclick = (e) => {
        e.stopPropagation();
        if (groupPicUpload) groupPicUpload.click();
    };
}
if (infoRoomLogo) {
    infoRoomLogo.onclick = () => {
        if (groupPicUpload) groupPicUpload.click();
    };
}

if (groupPicUpload) {
    groupPicUpload.addEventListener('change', function () {
        if (!this.files || !this.files[0]) return;
        const file = this.files[0];
        const isSvg = (file.type && file.type.toLowerCase().includes('svg')) || /\.svg$/i.test(file.name || '');
        const isImage = !isSvg && ((file.type && file.type.startsWith('image/')) ||
            /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i.test(file.name || ''));
        if (!isImage) {
            showToast('Please select a valid JPG, PNG, GIF, or WebP logo');
            this.value = '';
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            showToast('Logo must be under 5MB');
            this.value = '';
            return;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            const rawData = e.target.result;
            const isSafeRasterDataUrl = typeof rawData === 'string' && /^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i.test(rawData);
            const img = new Image();
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    const size = 200;
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';

                    const minDim = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
                    const sx = ((img.naturalWidth || img.width) - minDim) / 2;
                    const sy = ((img.naturalHeight || img.height) - minDim) / 2;
                    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);

                    const compressed = canvas.toDataURL('image/jpeg', 0.85);
                    if (infoRoomLogo) infoRoomLogo.src = compressed;
                    if (currentRoomLogo) currentRoomLogo.src = compressed;
                    if (socket) socket.emit('update group info', { roomId: activeRoomId, logo: compressed });
                    showToast('Logo updated', 'success');
                } catch (err) {
                    if (!isSafeRasterDataUrl || rawData.length > 500000) {
                        showToast('Could not process room logo.');
                        return;
                    }
                    if (infoRoomLogo) infoRoomLogo.src = rawData;
                    if (currentRoomLogo) currentRoomLogo.src = rawData;
                    if (socket) socket.emit('update group info', { roomId: activeRoomId, logo: rawData });
                    showToast('Logo updated', 'success');
                }
            };
            img.onerror = () => {
                showToast('Invalid or unsupported logo file.');
            };
            img.src = rawData;
        };
        reader.readAsDataURL(file);
        this.value = '';
    });
}

function adaptWallpaperForTheme(bgImageStr, theme) {
    if (!bgImageStr || typeof bgImageStr !== 'string') return bgImageStr;
    if (theme === 'dark') {
        // Strip out colors and convert to subtle monochrome lines and fills
        return bgImageStr
            .replace(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,/g, 'rgba(255, 255, 255,')
            .replace(/fill=['"]#[0-9a-fA-F]{3,8}['"]/g, "fill='rgba(255,255,255,0.06)'")
            .replace(/stroke=['"]#[0-9a-fA-F]{3,8}['"]/g, "stroke='rgba(255,255,255,0.15)'");
    } else if (theme === 'pink') {
        return bgImageStr
            .replace(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,/g, 'rgba(244, 114, 182,')
            .replace(/fill=['"]#[0-9a-fA-F]{3,8}['"]/g, "fill='rgba(244,114,182,0.1)'")
            .replace(/stroke=['"]#[0-9a-fA-F]{3,8}['"]/g, "stroke='rgba(244,114,182,0.25)'");
    } else if (theme === 'emerald') {
        return bgImageStr
            .replace(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,/g, 'rgba(34, 197, 94,')
            .replace(/fill=['"]#[0-9a-fA-F]{3,8}['"]/g, "fill='rgba(34,197,94,0.1)'")
            .replace(/stroke=['"]#[0-9a-fA-F]{3,8}['"]/g, "stroke='rgba(34,197,94,0.25)'");
    }
    return bgImageStr;
}

function parseWallpaperValue(wallpaperVal) {
    if (!wallpaperVal || typeof wallpaperVal !== 'string') return { patternKey: 'default', tint: '', imageUrl: '' };
    const trimmed = wallpaperVal.trim();
    if (!trimmed || trimmed === 'default' || trimmed === 'pattern:default') {
        return { patternKey: 'default', tint: '', imageUrl: '' };
    }
    const isSafeColor = (v) => /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v)
        || /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(v);

    if (trimmed.includes('|')) {
        const [pPart, tPart] = trimmed.split('|');
        const rawKey = (pPart || '').replace(/^pattern:/, '').trim();
        const aliased = WALLPAPER_ALIASES[rawKey] || rawKey;
        const patternKey = WALLPAPER_PATTERNS[aliased] ? aliased : 'default';
        const tintCandidate = (tPart || '').trim();
        return { patternKey, tint: isSafeColor(tintCandidate) ? tintCandidate : '', imageUrl: '' };
    }
    if (isSafeColor(trimmed)) {
        return { patternKey: 'default', tint: trimmed, imageUrl: '' };
    }
    if (trimmed.startsWith('pattern:')) {
        const rawKey = trimmed.replace(/^pattern:/, '').trim();
        const aliased = WALLPAPER_ALIASES[rawKey] || rawKey;
        return { patternKey: WALLPAPER_PATTERNS[aliased] ? aliased : 'default', tint: '', imageUrl: '' };
    }
    const aliasedPlain = WALLPAPER_ALIASES[trimmed] || trimmed;
    if (WALLPAPER_PATTERNS[aliasedPlain]) {
        return { patternKey: aliasedPlain, tint: '', imageUrl: '' };
    }
    return { patternKey: '', tint: '', imageUrl: trimmed };
}

function serializeWallpaperValue(patternKey, tint) {
    const cleanKey = (patternKey && WALLPAPER_PATTERNS[patternKey]) ? patternKey : 'default';
    const cleanTint = (tint || '').trim();
    if (cleanKey === 'default' && !cleanTint) return null;
    if (!cleanTint) return `pattern:${cleanKey}`;
    return `pattern:${cleanKey}|${cleanTint}`;
}

function getActiveWallpaperRaw() {
    return (typeof activeRoomId !== 'undefined' && activeRoomId && localStorage.getItem('wallpaper_' + activeRoomId))
        || localStorage.getItem('chitchat_global_wallpaper')
        || 'default';
}

function syncCustomizationPreviewBackdrop(parsed, currentTheme) {
    const previewWrap = document.querySelector('.font-preview-bubble-wrap');
    if (!previewWrap) return;
    previewWrap.style.removeProperty('background-color');
    previewWrap.style.removeProperty('background-image');
    previewWrap.style.removeProperty('background-size');
    previewWrap.style.removeProperty('background-repeat');
    previewWrap.style.removeProperty('background-position');

    if (parsed.tint) {
        previewWrap.style.setProperty('background-color', parsed.tint, 'important');
    }
    if (parsed.patternKey && parsed.patternKey !== 'default' && WALLPAPER_PATTERNS[parsed.patternKey]) {
        const p = WALLPAPER_PATTERNS[parsed.patternKey];
        const themedBg = (p.themeImages && p.themeImages[currentTheme]) || adaptWallpaperForTheme(p.bgImage, currentTheme);
        previewWrap.style.setProperty('background-image', themedBg, 'important');
        previewWrap.style.setProperty('background-size', p.bgSize, 'important');
        previewWrap.style.setProperty('background-repeat', p.bgRepeat || 'repeat', 'important');
    } else if (parsed.imageUrl) {
        const safeUrl = sanitizeUrl(parsed.imageUrl);
        if (safeUrl && !/[()"'\s\\]/.test(safeUrl)) {
            previewWrap.style.setProperty('background-image', `url("${safeUrl}")`, 'important');
            previewWrap.style.setProperty('background-size', 'cover', 'important');
            previewWrap.style.setProperty('background-position', 'center', 'important');
            previewWrap.style.setProperty('background-repeat', 'no-repeat', 'important');
        }
    }
}

function syncCustomizationControls() {
    const parsed = parseWallpaperValue(getActiveWallpaperRaw());
    document.querySelectorAll('.wp-card').forEach(c => {
        c.classList.toggle('active', parsed.patternKey !== '' && c.dataset.wp === parsed.patternKey);
    });
    const picker = document.getElementById('cust-color-picker');
    if (picker && parsed.tint && /^#[0-9a-fA-F]{6}$/.test(parsed.tint)) {
        picker.value = parsed.tint;
    }
    const clearTintBtn = document.getElementById('btn-clear-color-wp');
    if (clearTintBtn) {
        clearTintBtn.classList.toggle('hidden', !parsed.tint);
    }
    const styleName = localStorage.getItem('chitchat_bubble_style') || 'rounded';
    document.body.setAttribute('data-bubble-style', styleName);
    document.querySelectorAll('.bubble-style-card').forEach(card => {
        card.classList.toggle('active', card.dataset.bubbleStyle === styleName);
    });
    const savedFontSize = localStorage.getItem('chitchat_font_size') || '15px';
    if (typeof applyChatFontSize === 'function') applyChatFontSize(savedFontSize);
    const fxToggle = document.getElementById('toggle-reaction-fx');
    if (fxToggle && typeof isReactionFxEnabled === 'function') {
        fxToggle.checked = isReactionFxEnabled();
    }
}

function applyChatWallpaper(wallpaperVal) {
    if (!chatScreen) return;
    const currentTheme = (typeof document !== 'undefined' && document.body)
        ? (document.body.getAttribute('data-theme') || document.documentElement.getAttribute('data-theme') || 'emerald')
        : 'emerald';

    chatScreen.style.removeProperty('background-image');
    chatScreen.style.removeProperty('background-color');
    chatScreen.style.removeProperty('background-size');
    chatScreen.style.removeProperty('background-position');
    chatScreen.style.removeProperty('background-repeat');
    chatScreen.style.removeProperty('background-attachment');
    chatScreen.classList.remove('has-custom-wallpaper');

    const parsed = parseWallpaperValue(wallpaperVal);
    syncCustomizationPreviewBackdrop(parsed, currentTheme);

    if (parsed.imageUrl) {
        const safeWallpaperUrl = sanitizeUrl(parsed.imageUrl);
        if (!safeWallpaperUrl || /[()"'\s\\]/.test(safeWallpaperUrl)) return;
        chatScreen.classList.add('has-custom-wallpaper');
        chatScreen.style.setProperty('background-image', `url("${safeWallpaperUrl}")`, 'important');
        chatScreen.style.setProperty('background-size', 'cover', 'important');
        chatScreen.style.setProperty('background-position', 'center', 'important');
        chatScreen.style.setProperty('background-repeat', 'no-repeat', 'important');
        chatScreen.style.setProperty('background-attachment', 'scroll', 'important');
        return;
    }

    if (parsed.tint) {
        chatScreen.classList.add('has-custom-wallpaper');
        chatScreen.style.setProperty('background-color', parsed.tint, 'important');
    }

    if (parsed.patternKey && parsed.patternKey !== 'default' && WALLPAPER_PATTERNS[parsed.patternKey]) {
        const p = WALLPAPER_PATTERNS[parsed.patternKey];
        chatScreen.classList.add('has-custom-wallpaper');
        const themedBg = (p.themeImages && p.themeImages[currentTheme]) || adaptWallpaperForTheme(p.bgImage, currentTheme);
        chatScreen.style.setProperty('background-image', themedBg, 'important');
        chatScreen.style.setProperty('background-size', p.bgSize, 'important');
        chatScreen.style.setProperty('background-repeat', p.bgRepeat || 'repeat', 'important');
        if (p.bgPosition) {
            chatScreen.style.setProperty('background-position', p.bgPosition, 'important');
        } else {
            chatScreen.style.removeProperty('background-position');
        }
    }
}

function compressWallpaperFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('read error'));
        reader.onload = (ev) => {
            const img = new Image();
            img.onerror = () => reject(new Error('image decode error'));
            img.onload = () => {
                const MAX_DIM = 1080;
                const ratio = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
                const w = Math.max(1, Math.round(img.width * ratio));
                const h = Math.max(1, Math.round(img.height * ratio));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                let out = canvas.toDataURL('image/jpeg', 0.78);
                if (out.length > 520000) out = canvas.toDataURL('image/jpeg', 0.62);
                resolve(out);
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
}

function setAndSaveWallpaper(wallpaperVal, syncToRoom = true) {
    try {
        if (wallpaperVal) {
            if (activeRoomId) {
                localStorage.setItem('wallpaper_' + activeRoomId, wallpaperVal);
            } else {
                localStorage.setItem('chitchat_global_wallpaper', wallpaperVal);
            }
        } else {
            if (activeRoomId) {
                localStorage.removeItem('wallpaper_' + activeRoomId);
            } else {
                localStorage.removeItem('chitchat_global_wallpaper');
            }
        }
    } catch (e) { /* ignore localStorage quota error */ }
    applyChatWallpaper(wallpaperVal);
    if (syncToRoom && socket && activeRoomId && (activeRoomIsDM || /^data:image\/|^https:\/\//i.test(wallpaperVal || '') || !wallpaperVal)) {
        socket.emit('set room wallpaper', { roomId: activeRoomId, wallpaper: wallpaperVal || null });
    }
}

if (socket) {
    socket.on('room wallpaper updated', (payload) => {
        if (!payload || payload.roomId !== activeRoomId) return;
        try {
            if (payload.wallpaper) localStorage.setItem('wallpaper_' + activeRoomId, payload.wallpaper);
            else localStorage.removeItem('wallpaper_' + activeRoomId);
        } catch (e) { }
        applyChatWallpaper(payload.wallpaper || null);
    });
}

const btnChangeWallpaper = document.getElementById('btn-change-wallpaper');
if (btnChangeWallpaper) {
    btnChangeWallpaper.onclick = () => { if (wallpaperUpload) wallpaperUpload.click(); };
}

if (wallpaperUpload) {
    wallpaperUpload.addEventListener('change', async function () {
        if (this.files && this.files[0]) {
            const file = this.files[0];
            this.value = '';
            try {
                showToast('Optimizing wallpaper...');
                const compressed = await compressWallpaperFile(file);
                setAndSaveWallpaper(compressed, true);
                if (customizationModal) closeModalAnimated(customizationModal);
                if (groupInfoModal && !groupInfoModal.classList.contains('hidden')) closeRoomSettingsScreen();
                showToast(activeRoomIsDM ? 'DM wallpaper updated for both!' : 'Custom wallpaper updated!');
            } catch (err) {
                showToast('Could not load that image.');
            }
        }
    });
}

const btnResetWallpaper = document.getElementById('btn-reset-wallpaper');
if (btnResetWallpaper) {
    btnResetWallpaper.onclick = () => {
        setAndSaveWallpaper(null, true);
        if (groupInfoModal && !groupInfoModal.classList.contains('hidden')) closeRoomSettingsScreen();
        showToast('Default wallpaper restored!');
    };
}

let searchMatches = [];
let currentSearchMatchIndex = -1;

function clearChatSearchHighlights() {
    document.querySelectorAll('#messages li').forEach(li => {
        li.classList.remove('search-target-glow');
        const txtNode = li.querySelector('.message-text');
        if (txtNode) {
            const marks = txtNode.querySelectorAll('.search-match');
            marks.forEach(m => {
                const parent = m.parentNode;
                while (m.firstChild) parent.insertBefore(m.firstChild, m);
                parent.removeChild(m);
            });
            if (txtNode.normalize) txtNode.normalize();
        }
    });
    searchMatches = [];
    currentSearchMatchIndex = -1;
    const countBadge = document.getElementById('chat-search-count');
    const prevBtn = document.getElementById('search-prev-btn');
    const nextBtn = document.getElementById('search-next-btn');
    if (countBadge) countBadge.classList.add('hidden');
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
}

function updateSearchHighlightIndex(idx) {
    if (searchMatches.length === 0 || idx < 0 || idx >= searchMatches.length) return;
    currentSearchMatchIndex = idx;

    document.querySelectorAll('.active-search-match').forEach(el => el.classList.remove('active-search-match'));
    document.querySelectorAll('.search-target-glow').forEach(el => el.classList.remove('search-target-glow'));

    const activeItem = searchMatches[currentSearchMatchIndex];
    if (activeItem) {
        const mark = activeItem.querySelector('.search-match');
        if (mark) mark.classList.add('active-search-match');
        activeItem.classList.add('search-target-glow');
        activeItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    const countBadge = document.getElementById('chat-search-count');
    if (countBadge) {
        countBadge.textContent = `${currentSearchMatchIndex + 1} of ${searchMatches.length}`;
        countBadge.classList.remove('hidden');
    }
}

function performChatSearch(query) {
    const countBadge = document.getElementById('chat-search-count');
    const prevBtn = document.getElementById('search-prev-btn');
    const nextBtn = document.getElementById('search-next-btn');

    clearChatSearchHighlights();
    const cleanQuery = (query || '').trim().toLowerCase();
    if (!cleanQuery) return;

    const messageList = document.querySelectorAll('#messages li:not(.system-message)');
    const regex = new RegExp(`(${cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');

    messageList.forEach(li => {
        const textNode = li.querySelector('.message-text');
        if (!textNode) return;
        const text = textNode.textContent || '';
        if (text.toLowerCase().includes(cleanQuery)) {
            const frag = document.createDocumentFragment();
            let lastIdx = 0;
            regex.lastIndex = 0;
            let match;
            while ((match = regex.exec(text)) !== null) {
                if (match.index > lastIdx) {
                    frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
                }
                const mark = document.createElement('mark');
                mark.className = 'search-match';
                mark.textContent = match[0];
                frag.appendChild(mark);
                lastIdx = match.index + match[0].length;
                if (match[0].length === 0) break;
            }
            if (lastIdx < text.length) {
                frag.appendChild(document.createTextNode(text.slice(lastIdx)));
            }
            textNode.textContent = '';
            textNode.appendChild(frag);
            searchMatches.push(li);
        }
    });

    if (searchMatches.length > 0) {
        if (prevBtn) prevBtn.disabled = false;
        if (nextBtn) nextBtn.disabled = false;
        updateSearchHighlightIndex(searchMatches.length - 1);
    } else {
        if (countBadge) {
            countBadge.textContent = '0 of 0';
            countBadge.classList.remove('hidden');
        }
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
    }
}

if (btnOpenSearch) {
    btnOpenSearch.onclick = () => {
        if (groupInfoModal) groupInfoModal.classList.add('hidden');
        if (chatSearchContainer) chatSearchContainer.classList.remove('hidden');
        if (chatSearchInput) {
            chatSearchInput.focus();
            if (chatSearchInput.value) performChatSearch(chatSearchInput.value);
        }
    };
}

if (closeSearchBtn) {
    closeSearchBtn.onclick = () => {
        if (chatSearchContainer) chatSearchContainer.classList.add('hidden');
        if (chatSearchInput) chatSearchInput.value = '';
        clearChatSearchHighlights();
    };
}

if (chatSearchInput) {
    let searchDebounceTimer = null;
    chatSearchInput.addEventListener('input', (e) => {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            performChatSearch(e.target.value);
        }, 150);
    });

    chatSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (searchMatches.length === 0) return;
            if (e.shiftKey) {
                const newIdx = (currentSearchMatchIndex - 1 + searchMatches.length) % searchMatches.length;
                updateSearchHighlightIndex(newIdx);
            } else {
                const newIdx = (currentSearchMatchIndex + 1) % searchMatches.length;
                updateSearchHighlightIndex(newIdx);
            }
        } else if (e.key === 'Escape') {
            if (closeSearchBtn) closeSearchBtn.click();
        }
    });
}

const searchPrevBtn = document.getElementById('search-prev-btn');
if (searchPrevBtn) {
    searchPrevBtn.onclick = () => {
        if (searchMatches.length === 0) return;
        hapticFeedback('light');
        const newIdx = (currentSearchMatchIndex - 1 + searchMatches.length) % searchMatches.length;
        updateSearchHighlightIndex(newIdx);
    };
}

const searchNextBtn = document.getElementById('search-next-btn');
if (searchNextBtn) {
    searchNextBtn.onclick = () => {
        if (searchMatches.length === 0) return;
        hapticFeedback('light');
        const newIdx = (currentSearchMatchIndex + 1) % searchMatches.length;
        updateSearchHighlightIndex(newIdx);
    };
}

if (ghostBtn) {
    ghostBtn.onclick = () => { hapticFeedback('medium'); isGhostMode = !isGhostMode; ghostBtn.classList.toggle('active', isGhostMode); };
}

const pollToggleMultiple = document.getElementById('poll-toggle-multiple');
const pollToggleAnonymous = document.getElementById('poll-toggle-anonymous');
const closePollModalBtn = document.getElementById('close-poll-modal-btn');

if (closePollModalBtn) {
    closePollModalBtn.onclick = () => { createPollModal.classList.add('hidden'); };
}

function updatePollOptionNumbers() {
    const rows = pollOptionsContainer.querySelectorAll('.poll-opt-row');
    const badge = document.getElementById('poll-count-badge');
    if (badge) badge.textContent = `${rows.length} / 10`;
    rows.forEach((row, i) => {
        const numSpan = row.querySelector('.poll-opt-num');
        if (numSpan) numSpan.textContent = i + 1;
        const inp = row.querySelector('.poll-opt-input');
        if (inp) inp.placeholder = `Option ${i + 1}`;
        const removeBtn = row.querySelector('.poll-opt-remove-btn');
        if (removeBtn) {
            removeBtn.style.visibility = rows.length > 2 ? 'visible' : 'hidden';
        }
    });
}

function resetPollForm() {
    pollQuestion.value = '';
    if (pollToggleMultiple) pollToggleMultiple.checked = false;
    if (pollToggleAnonymous) pollToggleAnonymous.checked = false;
    pollOptionsContainer.innerHTML = `
        <div class="poll-opt-row">
            <span class="poll-opt-num">1</span>
            <input type="text" class="premium-input poll-opt-input" placeholder="Option 1" style="margin-bottom:0;">
            <button type="button" class="poll-opt-remove-btn" title="Remove option">✕</button>
        </div>
        <div class="poll-opt-row">
            <span class="poll-opt-num">2</span>
            <input type="text" class="premium-input poll-opt-input" placeholder="Option 2" style="margin-bottom:0;">
            <button type="button" class="poll-opt-remove-btn" title="Remove option">✕</button>
        </div>
    `;
    updatePollOptionNumbers();
}

// Preset Chips Click Handler
document.querySelectorAll('.poll-preset-chip').forEach(chip => {
    chip.addEventListener('click', () => {
        hapticFeedback('light');
        const q = chip.dataset.q;
        const opts = (chip.dataset.opts || '').split(',');
        if (q) pollQuestion.value = q;
        if (opts.length >= 2) {
            pollOptionsContainer.innerHTML = opts.map((optText, i) => `
                <div class="poll-opt-row">
                    <span class="poll-opt-num">${i + 1}</span>
                    <input type="text" class="premium-input poll-opt-input" value="${escapeHTML(optText.trim())}" placeholder="Option ${i + 1}" style="margin-bottom:0;">
                    <button type="button" class="poll-opt-remove-btn" title="Remove option">✕</button>
                </div>
            `).join('');
            updatePollOptionNumbers();
        }
        showToast('Applied', { type: 'success' });
    });
});

pollOptionsContainer.addEventListener('click', (e) => {
    if (e.target.classList.contains('poll-opt-remove-btn')) {
        const row = e.target.closest('.poll-opt-row');
        if (row && pollOptionsContainer.querySelectorAll('.poll-opt-row').length > 2) {
            hapticFeedback('light');
            row.remove();
            updatePollOptionNumbers();
        }
    }
});

pollBtn.onclick = () => { hapticFeedback('light'); createPollModal.classList.remove('hidden'); updatePollOptionNumbers(); };

addPollOptBtn.onclick = () => {
    const currentRows = pollOptionsContainer.querySelectorAll('.poll-opt-row');
    if (currentRows.length >= 10) {
        showToast('Maximum 10 options allowed per poll!');
        return;
    }
    hapticFeedback('light');
    const newIndex = currentRows.length + 1;
    const row = document.createElement('div');
    row.className = 'poll-opt-row';
    row.innerHTML = `
        <span class="poll-opt-num">${newIndex}</span>
        <input type="text" class="premium-input poll-opt-input" placeholder="Option ${newIndex}" style="margin-bottom:0;">
        <button type="button" class="poll-opt-remove-btn" title="Remove option">✕</button>
    `;
    pollOptionsContainer.appendChild(row);
    updatePollOptionNumbers();
};

sendPollBtn.onclick = () => {
    const q = pollQuestion.value.trim();
    const opts = Array.from(document.querySelectorAll('.poll-opt-input')).map(i => i.value.trim()).filter(v => v);
    if (q && opts.length >= 2) {
        hapticFeedback('heavy');
        const isMultiple = pollToggleMultiple ? pollToggleMultiple.checked : false;
        const isAnonymous = pollToggleAnonymous ? pollToggleAnonymous.checked : false;
        const pollData = {
            question: q,
            options: opts.map(o => ({ text: o, votes: [] })),
            isMultiple,
            isAnonymous,
            isClosed: false
        };
        socket.emit('chat message', {
            userId: currentUser.id,
            user: currentUser.name,
            avatar: currentUser.avatar,
            color: currentUser.color,
            text: '',
            poll: pollData,
            time: formatTo12HourTime(new Date()),
            isGhost: isGhostMode,
            roomId: activeRoomId || 'lobby'
        });
        closeModalAnimated(createPollModal);
        resetPollForm();
    } else {
        showToast('Please enter a question and at least 2 options!');
    }
};

// ==========================
// ✅ INPUT + TYPING FIX
// ==========================
function setSendBtnState(state) {
    if (!sendMicBtn) return;
    const prevState = sendMicBtn.dataset.state;
    if (prevState === state) return;
    sendMicBtn.dataset.state = state;
    const sendMicIcon = document.getElementById('send-mic-icon');
    if (!sendMicIcon) return;

    if (state === 'send') {
        sendMicBtn.title = 'Send Message';
        sendMicBtn.setAttribute('aria-label', 'Send Message');
        sendMicIcon.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>`;
    } else if (state === 'check') {
        sendMicBtn.title = 'Save Edit';
        sendMicBtn.setAttribute('aria-label', 'Save Edit');
        sendMicIcon.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    } else {
        sendMicBtn.title = 'Record Voice Note';
        sendMicBtn.setAttribute('aria-label', 'Record Voice Note');
        sendMicIcon.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>`;
    }

    if (prevState !== state && window.anime && !document.documentElement.classList.contains('kitt-lite')) {
        anime({
            targets: sendMicBtn,
            scale: [0.84, 1],
            rotate: state === 'send' ? [-25, 0] : [25, 0],
            duration: 250,
            easing: 'easeOutBack'
        });
    }
}

if (input) {
    const handleInputChange = () => {
        const hasText = !!(input.value && input.value.trim().length > 0);
        if (editingMsgId) {
            setSendBtnState('check');
        } else if (hasText) {
            setSendBtnState('send');
        } else {
            setSendBtnState('mic');
        }

        if (hasText) {
            if (!typingSent) {
                if (socket) socket.emit('typing', true);
                typingSent = true;
            }
            clearTimeout(typingTimeout);
            typingTimeout = setTimeout(() => {
                if (socket) socket.emit('typing', false);
                typingSent = false;
            }, 1500);
        } else if (typingSent) {
            clearTimeout(typingTimeout);
            if (socket) socket.emit('typing', false);
            typingSent = false;
        }
    };

    input.addEventListener('input', handleInputChange);
    input.addEventListener('change', handleInputChange);
    input.addEventListener('compositionend', handleInputChange);
    input.addEventListener('paste', () => setTimeout(handleInputChange, 15));

    const handleEnterKey = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    input.addEventListener('keydown', handleEnterKey);
}

function sendMessage() {
    if (!input) return;
    let text = input.value ? input.value.trim() : '';
    if (!text && !editingMsgId) return;

    const targetRoomId = activeRoomId || 'lobby';

    if (!editingMsgId && text.startsWith('/')) {
        const lower = text.toLowerCase();
        if (lower === '/poll') {
            input.value = '';
            try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { }
            setSendBtnState('mic');
            if (pollBtn) pollBtn.click();
            return;
        }
        const rollMatch = /^\/roll(?:\s+(\d{1,3}))?$/i.exec(text);
        if (rollMatch) {
            const sides = Math.min(100, Math.max(2, parseInt(rollMatch[1] || '6', 10) || 6));
            const val = 1 + Math.floor(Math.random() * sides);
            text = `Rolled ${val} (d${sides})`;
        } else if (lower === '/flip') {
            text = `Coin flip: ${Math.random() < 0.5 ? 'Heads' : 'Tails'}`;
        } else if (lower === '/shrug') {
            text = '¯\\_(ツ)_/¯';
        }
    }

    if (editingMsgId) {
        if (!text) {
            showToast('Message cannot be empty');
            return;
        }
        if (socket) socket.emit('typing', false);
        clearTimeout(typingTimeout);
        typingSent = false;
        if (socket) socket.emit('edit message', { msgId: editingMsgId, newText: text, roomId: targetRoomId });
        if (typeof window.__clearEditMode === 'function') window.__clearEditMode();
        else editingMsgId = null;
    } else {
        if (socket) socket.emit('typing', false);
        clearTimeout(typingTimeout);
        typingSent = false;
        if (socket) emitOrQueueMessage({
            userId: currentUser.id,
            user: currentUser.name || 'Guest',
            avatar: currentUser.avatar || getDefaultCatAvatar(currentUser.name || 'Alex'),
            color: currentUser.color || '#dcf8c6',
            text,
            time: formatTo12HourTime(new Date()),
            replyTo: replyingTo,
            isGhost: isGhostMode,
            roomId: targetRoomId
        });
        playUiSound('send');
    }

    input.value = '';
    try {
        input.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (e) { }
    setSendBtnState('mic');
    clearReply();
}

// ==========================
// ✅ SAFE FILE UPLOAD CHECK
// ==========================
let cloudMediaDisabled = false;
async function maybeUploadMediaOffload(dataUrl, folder = 'chat') {
    const activeUserId = (currentUser && currentUser.id) || localStorage.getItem('chitchat_user_id') || savedUserId || '';
    const activeAuthToken = localStorage.getItem('chitchat_auth_token') || savedAuthToken || '';
    if (cloudMediaDisabled || !dataUrl || !dataUrl.startsWith('data:') || !activeUserId || !activeAuthToken) {
        return dataUrl;
    }
    try {
        const res = await fetch('/api/media/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: activeUserId,
                authToken: activeAuthToken,
                dataUrl,
                folder
            })
        });
        if (res.status === 501) {
            cloudMediaDisabled = true;
            return dataUrl;
        }
        if (!res.ok) {
            console.warn('[media] Upload endpoint returned HTTP', res.status);
            return dataUrl;
        }
        const json = await res.json();
        if (json && json.ok && typeof json.url === 'string' && json.url.startsWith('https://')) {
            return json.url;
        }
        console.warn('[media] Unexpected upload payload');
    } catch (e) {
        console.warn('[media] Upload request failed:', e && e.message);
    }
    return dataUrl;
}

async function sendMediaMessage(dataUrl, isVideo = false, originalFileName = '', isViewOnce = false, caption = '') {
    if (!dataUrl) return;
    const targetRoomId = activeRoomId || 'lobby';
    const safeAvatar = getSafeAvatarUrl(currentUser.avatar, currentUser.name || 'Alex');
    const senderName = currentUser.name || 'Alex';
    if (!isVideo && typeof window.__v28MaybeCompressImage === 'function') {
        dataUrl = await window.__v28MaybeCompressImage(dataUrl);
    }
    // Server offloads regular media directly to Supabase Storage inside 'chat message' (1 hop, skips view-once)
    const uploadedSrc = dataUrl;

    const msgPayload = {
        userId: currentUser.id || ('usr_' + socket.id),
        user: senderName,
        avatar: safeAvatar,
        color: currentUser.color || '#dcf8c6',
        text: String(caption || '').trim().slice(0, 300),
        uploadedImage: uploadedSrc,
        isVideo: !!isVideo,
        isViewOnce: !!(!isVideo && isViewOnce),
        time: formatTo12HourTime(new Date()),
        isGhost: isGhostMode,
        roomId: targetRoomId,
        replyTo: replyingTo
    };

    if (socket) {
        socket.emit('chat message', msgPayload);
        playUiSound('send');
    }
    clearReply();
    showToast(isVideo ? 'Video sent' : (isViewOnce ? 'Sent view-once' : 'Photo sent'), { type: 'success' });
    if (messages) {
        requestAnimationFrame(() => {
            messages.scrollTop = messages.scrollHeight;
        });
    }
}

function handleChatMediaFile(file) {
    if (!file) return;

    const isSvg = (file.type && file.type.toLowerCase().includes('svg')) || /\.svg$/i.test(file.name || '');
    const isImage = !isSvg && ((file.type && file.type.startsWith('image/')) ||
        /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i.test(file.name || ''));
    const isVideo = (file.type && file.type.startsWith('video/')) ||
        /\.(mp4|webm|mov|ogg)$/i.test(file.name || '');

    if (!isImage && !isVideo) {
        showToast('Please select a valid JPG, PNG, GIF, WebP, or video file.');
        if (imageUpload) imageUpload.value = '';
        return;
    }

    if (isVideo && file.size > 20 * 1024 * 1024) {
        showToast('Video is too large! Maximum limit is 20MB.');
        if (imageUpload) imageUpload.value = '';
        return;
    }

    if (isImage && file.size > 20 * 1024 * 1024) {
        showToast('Photo is too large! Maximum limit is 20MB.');
        if (imageUpload) imageUpload.value = '';
        return;
    }

    hapticFeedback('heavy');
    showToast(isVideo ? 'Sending video…' : 'Sending photo…');

    const reader = new FileReader();
    reader.onerror = () => {
        showToast('Failed to read media file. Please try again.');
        if (imageUpload) imageUpload.value = '';
    };

    reader.onload = (e) => {
        const fileData = e.target.result;
        if (imageUpload) imageUpload.value = '';

        if (isVideo) {
            sendMediaMessage(fileData, true, file.name);
            return;
        }

        if (file.type === 'image/gif') {
            sendMediaMessage(fileData, false, file.name);
            return;
        }

        // For photos (JPEG, PNG, WebP, etc.), compress to fit within optimal bandwidth
        const img = new Image();
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                let w = img.naturalWidth || img.width || 800;
                let h = img.naturalHeight || img.height || 600;
                const maxDim = 1200;
                if (w > maxDim || h > maxDim) {
                    if (w > h) {
                        h = Math.round((h * maxDim) / w);
                        w = maxDim;
                    } else {
                        w = Math.round((w * maxDim) / h);
                        h = maxDim;
                    }
                }
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, w, h);
                const compressedData = canvas.toDataURL('image/jpeg', 0.82);
                if (typeof window.__openMediaPreview === 'function') {
                    window.__openMediaPreview(compressedData, file.name);
                } else {
                    sendMediaMessage(compressedData, false, file.name);
                }
            } catch (canvasErr) {
                showToast('Could not strip metadata safely from this image.');
            }
        };
        img.onerror = () => {
            showToast('Could not process this image format safely.');
        };
        // Attach onload and onerror before setting src
        img.src = fileData;
    };

    reader.readAsDataURL(file);
}

if (attachBtn) {
    attachBtn.onclick = () => {
        hapticFeedback('light');
        if (imageUpload) imageUpload.click();
    };
}

if (imageUpload) {
    imageUpload.addEventListener('change', function () {
        if (this.files && this.files[0]) {
            handleChatMediaFile(this.files[0]);
        }
    });
}

// Paste Image from Clipboard support into chat
if (input) {
    input.addEventListener('paste', (e) => {
        const items = (e.clipboardData || e.originalEvent?.clipboardData)?.items;
        if (items) {
            for (let i = 0; i < items.length; i++) {
                if (items[i].type.indexOf('image') !== -1) {
                    const blob = items[i].getAsFile();
                    if (blob) {
                        e.preventDefault();
                        handleChatMediaFile(blob);
                        return;
                    }
                }
            }
        }
    });
}

// Drag & Drop Image/Video support onto chat area
const chatBodyContainer = document.getElementById('chat-body-container');
if (chatBodyContainer) {
    chatBodyContainer.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
    });
    chatBodyContainer.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleChatMediaFile(e.dataTransfer.files[0]);
        }
    });
}

function openMsgOptionsModal() {
    openModalAnimated(msgOptionsModal);
}

let pressTimer;
let suppressMediaClickUntil = 0;

messages.addEventListener('touchstart', (e) => {
    if (e.target.closest('.poll-card') || e.target.closest('.custom-audio-player') || e.target.classList.contains('chat-image') || e.target.classList.contains('chat-video') || e.target.classList.contains('avatar-small')) return;
    const li = e.target.closest('li.my-message, li.other-message'); if (!li) return;
    pressTimer = setTimeout(() => {
        hapticFeedback('medium'); selectedMsgId = li.id.replace('msg-', '');
        if (li.classList.contains('my-message') && li.querySelector('.message-text') && !li.querySelector('.poll-card, .xox-game-card, .chat-game-card, .view-once-card, .message-deleted')) document.getElementById('opt-edit').classList.remove('hidden');
        else document.getElementById('opt-edit').classList.add('hidden');

        const copyBtn = document.getElementById('opt-copy');
        if (copyBtn) copyBtn.classList.toggle('hidden', !li.querySelector('.message-text') || !!li.querySelector('.message-deleted'));
        const selBtn = document.getElementById('opt-select');
        if (selBtn) selBtn.classList.toggle('hidden', !li.classList.contains('my-message') || !!li.querySelector('.message-deleted'));

        if (li.classList.contains('my-message')) document.getElementById('opt-delete').classList.remove('hidden');
        else document.getElementById('opt-delete').classList.add('hidden');

        const isOtherMsg = !li.classList.contains('my-message');
        const muteOpt = document.getElementById('opt-mute-user');
        const reportOpt = document.getElementById('opt-report');
        if (muteOpt) muteOpt.classList.toggle('hidden', !isOtherMsg);
        if (reportOpt) reportOpt.classList.toggle('hidden', !isOtherMsg);

        openMsgOptionsModal();
    }, 500);
}, { passive: true });
messages.addEventListener('touchend', () => clearTimeout(pressTimer));
messages.addEventListener('touchcancel', () => clearTimeout(pressTimer));
messages.addEventListener('touchmove', () => clearTimeout(pressTimer), { passive: true });

// Desktop right-click message context menu
messages.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.poll-card') || e.target.closest('.custom-audio-player') || e.target.classList.contains('avatar-small')) return;
    const li = e.target.closest('li.my-message, li.other-message');
    if (!li) return;
    e.preventDefault();
    hapticFeedback('medium');
    selectedMsgId = li.id.replace('msg-', '');
    if (li.classList.contains('my-message') && li.querySelector('.message-text') && !li.querySelector('.poll-card, .xox-game-card, .chat-game-card, .view-once-card, .message-deleted')) {
        document.getElementById('opt-edit').classList.remove('hidden');
    } else {
        document.getElementById('opt-edit').classList.add('hidden');
    }
    const copyBtnCtx = document.getElementById('opt-copy');
    if (copyBtnCtx) copyBtnCtx.classList.toggle('hidden', !li.querySelector('.message-text') || !!li.querySelector('.message-deleted'));
    const selBtnCtx = document.getElementById('opt-select');
    if (selBtnCtx) selBtnCtx.classList.toggle('hidden', !li.classList.contains('my-message') || !!li.querySelector('.message-deleted'));
    if (li.classList.contains('my-message')) {
        document.getElementById('opt-delete').classList.remove('hidden');
    } else {
        document.getElementById('opt-delete').classList.add('hidden');
    }
    const isOtherMsg = !li.classList.contains('my-message');
    const muteOpt = document.getElementById('opt-mute-user');
    const reportOpt = document.getElementById('opt-report');
    if (muteOpt) muteOpt.classList.toggle('hidden', !isOtherMsg);
    if (reportOpt) reportOpt.classList.toggle('hidden', !isOtherMsg);
    openMsgOptionsModal();
});

function clearReply() {
    replyingTo = null;
    if (replyPreviewContainer) replyPreviewContainer.classList.add('hidden');
}

function triggerReplyForMessage(li) {
    if (!li) return;
    hapticFeedback('medium');
    selectedMsgId = li.id.replace('msg-', '');
    const sender = li.dataset.sender || 'User';
    const textNode = li.querySelector('.message-text');
    let msgText = textNode ? textNode.innerText.replace('(edited)', '').trim() : '';
    if (!msgText) {
        if (li.querySelector('.poll-question')) msgText = 'Poll: ' + li.querySelector('.poll-question').innerText;
        else if (li.querySelector('.chat-sticker')) msgText = li.querySelector('.chat-sticker').alt || 'Sticker';
        else if (li.querySelector('.chat-image')) msgText = 'Photo';
        else if (li.querySelector('.chat-video')) msgText = 'Video';
        else if (li.querySelector('.custom-audio-player')) msgText = 'Voice';
        else msgText = 'Attachment';
    }
    replyingTo = {
        msgId: li.id,
        user: sender,
        text: msgText
    };
    document.getElementById('reply-preview-text').innerHTML = `
        <span class="reply-preview-title">${escapeHTML(replyingTo.user)}</span>
        <span class="reply-preview-sub">${escapeHTML(replyingTo.text)}</span>
    `;
    replyPreviewContainer.classList.remove('hidden');
    input.focus();
}

let swipeState = null;

function cleanupSwipeVisuals(state, triggerReply) {
    if (!state) return;
    const { li, moveTarget, badge, axis, lastX, startX } = state;
    const dx = lastX - startX;
    const absDx = Math.abs(dx);

    if (axis === 'x' && absDx > 8) {
        suppressMediaClickUntil = Date.now() + 340;
    }

    if (moveTarget) {
        moveTarget.style.transition = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
        moveTarget.style.transform = 'translateX(0px)';
        setTimeout(() => {
            if (moveTarget) {
                moveTarget.style.transition = '';
                moveTarget.style.willChange = '';
                if (moveTarget.style.transform === 'translateX(0px)') {
                    moveTarget.style.transform = '';
                }
            }
        }, 250);
    }

    if (badge) {
        badge.classList.add('fade-out');
        setTimeout(() => {
            if (badge && badge.parentNode) badge.remove();
        }, 200);
    }

    if (triggerReply && axis === 'x' && absDx >= 42 && li) {
        triggerReplyForMessage(li);
    }
}

messages.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    if (e.target.closest('button, input, textarea, select')) return;
    const li = e.target.closest('li.my-message, li.other-message');
    if (!li) return;

    // Clear entrance animation so inline transform can animate freely immediately
    li.classList.remove('msg-enter');

    const moveTarget = li.querySelector('.msg-content-wrapper') || li;
    moveTarget.style.transition = 'none';
    moveTarget.style.willChange = 'transform';

    swipeState = {
        li,
        moveTarget,
        badge: null,
        side: null,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastX: e.touches[0].clientX,
        lastY: e.touches[0].clientY,
        axis: null,
        didHaptic: false
    };
}, { passive: true });

messages.addEventListener('touchmove', (e) => {
    if (!swipeState || !e.touches || e.touches.length !== 1) return;
    const x = e.touches[0].clientX;
    const y = e.touches[0].clientY;
    swipeState.lastX = x;
    swipeState.lastY = y;

    const dx = x - swipeState.startX;
    const dy = y - swipeState.startY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (!swipeState.axis) {
        if (absDx < 8 && absDy < 8) return;
        if (absDx > absDy * 1.15) {
            swipeState.axis = 'x';
            clearTimeout(pressTimer);
        } else {
            swipeState.axis = 'y';
            return;
        }
    }

    if (swipeState.axis !== 'x') return;

    // Lock horizontal drag so mobile browser vertical pan/touchcancel doesn't kill the swipe mid-gesture
    if (e.cancelable) e.preventDefault();
    clearTimeout(pressTimer);

    const side = dx >= 0 ? 'left' : 'right';
    const clampedAbs = absDx <= 54 ? absDx : 54 + (absDx - 54) * 0.25;
    const offset = Math.min(74, clampedAbs) * (dx >= 0 ? 1 : -1);

    swipeState.moveTarget.style.transform = `translateX(${offset.toFixed(1)}px)`;

    if (!swipeState.badge || swipeState.side !== side) {
        if (swipeState.badge && swipeState.badge.parentNode) swipeState.badge.remove();
        const badge = document.createElement('span');
        badge.className = `swipe-reply-badge swipe-side-${side}`;
        badge.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>`;
        swipeState.li.appendChild(badge);
        swipeState.badge = badge;
        swipeState.side = side;
    }

    const progress = Math.min(1, absDx / 42);
    swipeState.badge.style.opacity = String(Math.max(0.18, progress));
    swipeState.badge.style.setProperty('--swipe-scale', (0.55 + progress * 0.45).toFixed(2));

    if (absDx >= 42) {
        swipeState.badge.classList.add('is-ready');
        if (!swipeState.didHaptic) {
            swipeState.didHaptic = true;
            hapticFeedback('light');
        }
    } else {
        swipeState.badge.classList.remove('is-ready');
    }
}, { passive: false });

messages.addEventListener('touchend', () => {
    if (!swipeState) return;
    const current = swipeState;
    swipeState = null;
    cleanupSwipeVisuals(current, true);
});

messages.addEventListener('touchcancel', () => {
    if (!swipeState) return;
    const current = swipeState;
    swipeState = null;
    cleanupSwipeVisuals(current, false);
});

document.querySelectorAll('.react-btn').forEach(btn => {
    btn.onclick = () => {
        hapticFeedback('light');
        const em = btn.dataset.emoji || btn.textContent.trim();
        if (socket && em) socket.emit('react message', { msgId: selectedMsgId, emoji: em });
        if (msgOptionsModal) msgOptionsModal.classList.add('hidden');
    };
});

const optDelete = document.getElementById('opt-delete');
if (optDelete) optDelete.onclick = () => { if (socket) socket.emit('delete message', selectedMsgId); if (msgOptionsModal) msgOptionsModal.classList.add('hidden'); };

const optPin = document.getElementById('opt-pin');
if (optPin) optPin.onclick = () => { const li = document.getElementById(`msg-${selectedMsgId}`); if (li && socket) socket.emit('pin message', { msg: { id: selectedMsgId, user: li.dataset.sender, text: li.querySelector('.message-text')?.innerText || 'Attachment' } }); if (msgOptionsModal) msgOptionsModal.classList.add('hidden'); };

const optStar = document.getElementById('opt-star');
if (optStar) optStar.onclick = () => {
    const li = document.getElementById(`msg-${selectedMsgId}`);
    if (!li) return;
    hapticFeedback('medium');
    let starred = JSON.parse(localStorage.getItem('starred_messages_' + activeRoomId) || '[]');
    const existingIndex = starred.findIndex(m => m.id === selectedMsgId);
    if (existingIndex > -1) {
        starred.splice(existingIndex, 1);
        const starBadge = li.querySelector('.starred-badge');
        if (starBadge) starBadge.remove();
    } else {
        const textNode = li.querySelector('.message-text');
        let msgText = textNode ? textNode.innerText.replace('(edited)', '').trim() : 'Attachment';
        starred.push({
            id: selectedMsgId,
            user: li.dataset.sender || 'User',
            text: msgText,
            time: li.querySelector('.meta-row span')?.innerText || ''
        });
        let metaRow = li.querySelector('.meta-row');
        if (metaRow && !metaRow.querySelector('.starred-badge')) {
            const badge = document.createElement('span');
            badge.className = 'starred-badge';
            badge.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
            metaRow.appendChild(badge);
        }
    }
    localStorage.setItem('starred_messages_' + activeRoomId, JSON.stringify(starred));
    if (msgOptionsModal) closeModalAnimated(msgOptionsModal);
};

const btnViewStarred = document.getElementById('btn-view-starred');
if (btnViewStarred) btnViewStarred.onclick = () => {
    if (groupInfoModal) groupInfoModal.classList.add('hidden');
    const listEl = document.getElementById('starred-messages-list');
    let starred = JSON.parse(localStorage.getItem('starred_messages_' + activeRoomId) || '[]');
    if (listEl) {
        if (starred.length === 0) {
            listEl.innerHTML = `<p style="text-align: center; color: var(--text-secondary); font-size: 13.5px; padding: 24px 0;">No starred messages</p>`;
        } else {
            listEl.innerHTML = starred.map(m => `
                <div class="starred-item-card" data-target-id="msg-${escapeHTML(m.id)}" style="background: var(--input-bg); padding: 10px 14px; border-radius: 12px; cursor: pointer; display: flex; flex-direction: column; gap: 4px;">
                    <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 700; color: var(--accent);">
                        <span>${escapeHTML(m.user)}</span>
                        <span style="color: var(--text-secondary); font-size: 11px;">${escapeHTML(m.time)}</span>
                    </div>
                    <div style="font-size: 13.5px; color: var(--text-primary);">${escapeHTML(m.text)}</div>
                </div>
            `).join('');
        }
    }
    const starredModal = document.getElementById('starred-messages-modal');
    if (starredModal) starredModal.classList.remove('hidden');
};

const closeStarredModalBtn = document.getElementById('close-starred-modal-btn');
if (closeStarredModalBtn) closeStarredModalBtn.onclick = () => {
    const starredModal = document.getElementById('starred-messages-modal');
    if (starredModal) starredModal.classList.add('hidden');
};

const scrollBottomBtn = document.getElementById('scroll-bottom-btn');
const jumpSnippetChip = document.getElementById('jump-snippet-chip');
const jumpSnippetText = document.getElementById('jump-snippet-text');
const unreadBadge = document.getElementById('unread-count-badge');
let unreadScrolledCount = 0;

function hideJumpIndicators() {
    unreadScrolledCount = 0;
    if (unreadBadge) unreadBadge.classList.add('hidden');
    if (jumpSnippetChip) jumpSnippetChip.classList.add('hidden');
}

if (scrollBottomBtn) {
    if (messages) {
        let scrollBtnRaf = 0;
        messages.addEventListener('scroll', () => {
            if (scrollBtnRaf) return;
            scrollBtnRaf = requestAnimationFrame(() => {
                scrollBtnRaf = 0;
                const isScrolledUp = messages.scrollHeight - messages.scrollTop - messages.clientHeight > 150;
                if (isScrolledUp) {
                    scrollBottomBtn.classList.add('visible');
                } else {
                    scrollBottomBtn.classList.remove('visible');
                    hideJumpIndicators();
                }
            });
        }, { passive: true });
    }

    scrollBottomBtn.onclick = () => {
        hapticFeedback('light');
        if (messages) messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
        hideJumpIndicators();
    };
}
if (jumpSnippetChip) {
    jumpSnippetChip.addEventListener('click', () => {
        hapticFeedback('light');
        if (messages) messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
        hideJumpIndicators();
    });
}

const optEdit = document.getElementById('opt-edit');
if (optEdit) optEdit.onclick = () => {
    const li = document.getElementById(`msg-${selectedMsgId}`);
    let cleanText = '';
    if (li && input) {
        const textEl = li.querySelector('.message-text');
        if (textEl) {
            const clone = textEl.cloneNode(true);
            const tag = clone.querySelector('.edited-tag');
            if (tag) tag.remove();
            cleanText = (clone.textContent || '').trim();
            input.value = cleanText;
        }
    }
    editingMsgId = selectedMsgId;
    const editBar = document.getElementById('edit-preview-bar');
    const editText = document.getElementById('edit-preview-text');
    if (editBar) editBar.classList.remove('hidden');
    if (editText) editText.textContent = cleanText ? cleanText.slice(0, 60) : 'Editing message';
    if (typeof clearReply === 'function') clearReply();
    setSendBtnState('check');
    if (input) input.focus();
    if (msgOptionsModal) closeModalAnimated(msgOptionsModal);
};

const optReply = document.getElementById('opt-reply');
if (optReply) optReply.onclick = () => {
    const li = document.getElementById(`msg-${selectedMsgId}`);
    if (li) triggerReplyForMessage(li);
    if (msgOptionsModal) closeModalAnimated(msgOptionsModal);
};

const cancelReplyBtn = document.getElementById('cancel-reply-btn');
if (cancelReplyBtn) cancelReplyBtn.onclick = clearReply;

const unpinBtn = document.getElementById('unpin-btn');
if (unpinBtn) unpinBtn.onclick = () => { if (socket) socket.emit('unpin message'); };

window.scrollToQuoteMessage = function (targetId) {
    if (!targetId) return;
    const targetEl = document.getElementById(targetId) || document.getElementById('msg-' + targetId);
    if (targetEl) {
        hapticFeedback('light');
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.remove('highlight-flash');
        void targetEl.offsetWidth; // reflow
        targetEl.classList.add('highlight-flash');
        setTimeout(() => {
            targetEl.classList.remove('highlight-flash');
        }, 1400);
    }
};

document.addEventListener('click', (e) => {
    const quoteEl = e.target.closest('.replied-to[data-target-id]');
    if (quoteEl) {
        const tid = quoteEl.getAttribute('data-target-id');
        if (tid && window.scrollToQuoteMessage) window.scrollToQuoteMessage(tid);
        return;
    }
    const starredEl = e.target.closest('.starred-item-card[data-target-id]');
    if (starredEl) {
        const sm = document.getElementById('starred-messages-modal');
        if (sm) sm.classList.add('hidden');
        const tid = starredEl.getAttribute('data-target-id');
        if (tid && window.scrollToQuoteMessage) window.scrollToQuoteMessage(tid);
    }
});

socket.on('pinned updated', (pinnedMsg) => {
    const pinnedBanner = document.getElementById('pinned-banner');
    if (pinnedMsg) {
        document.getElementById('pinned-user').textContent = pinnedMsg.user;
        document.getElementById('pinned-text').textContent = pinnedMsg.text;
        pinnedBanner.dataset.msgId = pinnedMsg.id || '';
        const contentEl = pinnedBanner.querySelector('.pinned-content');
        if (contentEl) contentEl.style.cursor = pinnedMsg.id ? 'pointer' : 'default';
        pinnedBanner.classList.remove('hidden');
    } else {
        pinnedBanner.dataset.msgId = '';
        pinnedBanner.classList.add('hidden');
    }
});

const pinnedContentEl = document.querySelector('#pinned-banner .pinned-content');
if (pinnedContentEl) {
    pinnedContentEl.addEventListener('click', () => {
        const pinnedBanner = document.getElementById('pinned-banner');
        const pid = pinnedBanner ? pinnedBanner.dataset.msgId : '';
        if (pid && window.scrollToQuoteMessage) window.scrollToQuoteMessage(pid);
    });
}

socket.on('chat message', (data) => {
    // Deep audit: keep instant-open room cache synced for active & recently viewed rooms
    if (data && data.roomId && roomHistoryCache.has(data.roomId)) {
        const entry = roomHistoryCache.get(data.roomId);
        if (entry && Array.isArray(entry.history) && !entry.history.some(m => m && m.id === data.id)) {
            entry.history.push(data);
            if (entry.history.length > 30) entry.history = entry.history.slice(-30);
        }
    }
    if (data.roomId && data.roomId !== activeRoomId) return;
    if (data.user && currentlyTyping.has(data.user)) {
        currentlyTyping.delete(data.user);
        updateHeaderSubtitle();
    }
    displayMessage(data, false);

    if (!checkIsMe(data)) {
        playUiSound('receive');

        if (document.hidden) {
            const roomObj = globalRoomList.find(r => r.id === activeRoomId);
            const rName = activeRoomIsDM ? '' : (roomObj ? roomObj.name : (currentRoomName ? currentRoomName.textContent : 'Room'));
            let summaryText = data.text || (data.isAudio ? 'Voice' : (data.isVideo ? 'Video' : (data.isSticker ? (data.stickerLabel || 'Sticker') : (data.uploadedImage ? 'Photo' : 'Attachment'))));
            triggerSystemNotification(data.user, rName, summaryText, data.avatar, activeRoomId);
        }

        if (!document.hidden && activeRoomId) emitMarkRead();
    }
});

socket.on('messages read', (payload) => {
    if (payload && payload.roomId && payload.roomId !== activeRoomId) return;
    const readSVG = `<svg class="tick-svg tick-double tick-read-svg" width="18" height="13" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5L5.5 12.5L14 3.5"/><path d="M7.5 8.5L11.5 12.5L20 3.5"/></svg>`;

    if (payload && Array.isArray(payload.msgIds) && payload.msgIds.length > 0) {
        payload.msgIds.forEach(id => {
            const safeId = sanitizeId(id);
            if (!safeId) return;
            const li = document.getElementById(`msg-${safeId}`) || document.getElementById(safeId);
            const tickEl = (li && li.querySelector('.ticks')) || document.querySelector(`.ticks[data-msg-id="${CSS.escape(safeId)}"]`);
            if (tickEl && !tickEl.classList.contains('read')) {
                tickEl.className = 'ticks read just-read';
                tickEl.title = payload.reader ? `Read by ${payload.reader}` : 'Read';
                tickEl.innerHTML = readSVG;
            }
        });
        if (typeof window.__renderSeenAvatars === 'function') {
            window.__renderSeenAvatars(payload);
        }
    } else {
        document.querySelectorAll('.my-wrapper .ticks:not(.read)').forEach(tickEl => {
            tickEl.className = 'ticks read just-read';
            tickEl.title = 'Read';
            tickEl.innerHTML = readSVG;
        });
    }
});

socket.on('messages delivered', (payload) => {
    if (payload && payload.roomId && payload.roomId !== activeRoomId) return;
    const deliveredSVG = `<svg class="tick-svg tick-double" width="18" height="13" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5L5.5 12.5L14 3.5"/><path d="M7.5 8.5L11.5 12.5L20 3.5"/></svg>`;

    if (payload && Array.isArray(payload.msgIds)) {
        payload.msgIds.forEach(id => {
            const safeId = sanitizeId(id);
            if (!safeId) return;
            const li = document.getElementById(`msg-${safeId}`) || document.getElementById(safeId);
            const tickEl = (li && li.querySelector('.ticks.sent')) || document.querySelector(`.ticks[data-msg-id="${CSS.escape(safeId)}"].sent`);
            if (tickEl) {
                tickEl.className = 'ticks delivered';
                tickEl.title = 'Delivered';
                tickEl.innerHTML = deliveredSVG;
            }
        });
    }
});

const ALLOWED_CAT_REACTS = {
    'cat:love': '/stickers/cat-love.png',
    'cat:laugh': '/stickers/cat-laugh.png',
    'cat:cry': '/stickers/cat-cry.png',
    'cat:bonk': '/stickers/cat-bonk.png',
    'cat:gg': '/stickers/cat-gg.png',
    'cat:thumbsup': '/stickers/cat-thumbsup.png'
};

function renderReactionEntriesHTML(entries) {
    return entries.map(([tok, count]) => {
        const safeCount = escapeHTML(String(count));
        if (Object.prototype.hasOwnProperty.call(ALLOWED_CAT_REACTS, tok)) {
            const alt = escapeHTML(tok.slice(4));
            return `<span class="react-chip react-chip-cat"><img class="mini-cat-react" src="${ALLOWED_CAT_REACTS[tok]}" alt="${alt}"><span>${safeCount}</span></span>`;
        }
        return `<span class="react-chip">${escapeHTML(tok)} ${safeCount}</span>`;
    }).join(' ');
}

socket.on('update reactions', (data) => {
    const safeId = sanitizeId(data && data.id);
    if (!safeId) return;
    const li = document.getElementById(`msg-${safeId}`);
    if (li && data && data.reactions && typeof data.reactions === 'object') {
        let badge = li.querySelector('.reaction-badge');
        const entries = Object.entries(data.reactions).filter(([, c]) => Number(c) > 0);
        if (entries.length === 0) {
            if (badge) badge.remove();
            return;
        }
        const bubble = li.querySelector('.msg-bubble') || li;
        if (!badge) {
            badge = document.createElement('div');
            badge.className = 'reaction-badge';
            badge.id = `reaction-count-${safeId}`;
            bubble.appendChild(badge);
        }
        badge.innerHTML = renderReactionEntriesHTML(entries);
    }
});

socket.on('message edited', (data) => {
    const safeId = sanitizeId(data && data.id);
    if (!safeId) return;
    // Update cached room history even when viewing another room
    if (data.roomId && roomHistoryCache.has(data.roomId)) {
        const entry = roomHistoryCache.get(data.roomId);
        const hit = entry && Array.isArray(entry.history) ? entry.history.find(m => m && m.id === safeId) : null;
        if (hit) {
            if (data.isDeleted || data.newText === '🚫 Message deleted') {
                hit.isDeleted = true;
                hit.text = 'Message deleted';
                hit.uploadedImage = '';
            } else {
                hit.text = data.newText;
                hit.isEdited = true;
            }
        }
    }
    if (data.roomId && activeRoomId && data.roomId !== activeRoomId) return;
    const el = document.getElementById(`msg-${safeId}`);
    if (el) {
        const textNode = el.querySelector('.message-text');
        if (data.isDeleted || data.newText === '🚫 Message deleted') {
            if (textNode) {
                textNode.className = 'message-text message-deleted';
                textNode.textContent = 'Message deleted';
            } else {
                const bubble = el.querySelector('.msg-bubble');
                if (bubble) bubble.innerHTML = `<span class="message-text message-deleted">Message deleted</span>`;
            }
            return;
        }
        const formatted = (typeof formatMentionsHTML === 'function') ? formatMentionsHTML(data.newText) : escapeHTML(data.newText);
        if (textNode) {
            textNode.classList.remove('message-deleted');
            textNode.innerHTML = formatted + `<span class="edited-tag">(edited)</span>`;
        }
    }
    if (data && data.newText && typeof data.newText === 'string') {
        if (typeof window.triggerCuteEffectForText === 'function') {
            window.triggerCuteEffectForText(data.newText);
        } else if (/theshmil|galliya|a+l+f+i+y+a+/i.test(data.newText)) {
            triggerKissAnimation();
        }
    }
});

function formatAudioTime(seconds) {
    if (!seconds || isNaN(seconds) || !isFinite(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function generateWaveformBarsHTML() {
    const heights = [35, 60, 85, 40, 75, 100, 50, 90, 65, 30, 80, 95, 45, 70, 85, 40, 60, 30, 50, 25];
    return heights.map(h => `<div class="wave-bar" style="height: ${h}%;"></div>`).join('');
}

function updateWaveformProgress(container, currentTime, duration) {
    if (!container) return;
    const waveBars = container.querySelectorAll('.wave-bar');
    const timeLabel = container.querySelector('.audio-time-label');

    if (timeLabel) {
        timeLabel.textContent = formatAudioTime(currentTime) + (duration ? ` / ${formatAudioTime(duration)}` : '');
    }

    if (!duration || waveBars.length === 0) return;
    const progress = Math.min(1, Math.max(0, currentTime / duration));
    const activeCount = Math.floor(progress * waveBars.length);

    waveBars.forEach((bar, idx) => {
        if (idx < activeCount && progress > 0) {
            bar.classList.add('played');
            bar.classList.remove('current-playing');
        } else if (idx === activeCount && progress > 0) {
            bar.classList.add('played', 'current-playing');
        } else {
            bar.classList.remove('played', 'current-playing');
        }
    });
}

function resetAudioPlayerUI(container) {
    if (!container) return;
    const playIcon = container.querySelector('.play-icon');
    const pauseIcon = container.querySelector('.pause-icon');
    const timeLabel = container.querySelector('.audio-time-label');
    const waveBars = container.querySelectorAll('.wave-bar');

    if (playIcon) playIcon.classList.remove('hidden');
    if (pauseIcon) pauseIcon.classList.add('hidden');
    if (timeLabel) timeLabel.textContent = '0:00';
    waveBars.forEach(bar => bar.classList.remove('played', 'current-playing'));
}

// ==========================================
// 📬 WhatsApp-Style Ticks & Read Receipts
// ==========================================
let readReceiptsEnabled = localStorage.getItem('chitChat_readReceipts') !== 'false';

function getTickHTML(status = 'sent', msgId = '') {
    const s = String(status || 'sent').toLowerCase();
    const safeId = escapeHTML(String(msgId || ''));

    if (s === 'pending' || s === 'sending') {
        return `<span class="ticks pending" data-msg-id="${safeId}" title="Sending...">` +
            `<svg class="tick-svg tick-clock" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>` +
            `</span>`;
    }
    if (s === 'sent') {
        return `<span class="ticks sent" data-msg-id="${safeId}" title="Sent to server">` +
            `<svg class="tick-svg tick-single" width="14" height="12" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 8.5 8.5 13 16 4"/></svg>` +
            `</span>`;
    }
    if (s === 'delivered') {
        return `<span class="ticks delivered" data-msg-id="${safeId}" title="Delivered">` +
            `<svg class="tick-svg tick-double" width="18" height="13" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5L5.5 12.5L14 3.5"/><path d="M7.5 8.5L11.5 12.5L20 3.5"/></svg>` +
            `</span>`;
    }
    // 'read' (WhatsApp blue double-tick)
    return `<span class="ticks read" data-msg-id="${safeId}" title="Read">` +
        `<svg class="tick-svg tick-double tick-read-svg" width="18" height="13" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5L5.5 12.5L14 3.5"/><path d="M7.5 8.5L11.5 12.5L20 3.5"/></svg>` +
        `</span>`;
}

function emitMarkRead(msgId = null) {
    if (!readReceiptsEnabled) return;
    if (!document.hidden && activeRoomId && socket) {
        socket.emit('mark read', { roomId: activeRoomId, msgId });
    }
}

function renderPencilMark(symbol, isNew = false) {
    const animClass = isNew ? 'draw-animated' : '';
    if (symbol === 'X') {
        return `
            <svg class="pencil-svg pencil-x ${animClass}" viewBox="0 0 50 50" aria-label="X" role="img" focusable="false">
                <path class="pencil-path stroke-x-1" pathLength="100" d="M 13.5 12.5 C 19 19, 28 30, 37.5 37.5" />
                <path class="pencil-path stroke-x-2" pathLength="100" d="M 36.5 13 C 29 21.5, 19.5 30, 12.5 37" />
            </svg>
        `;
    }
    if (symbol === 'O') {
        return `
            <svg class="pencil-svg pencil-o ${animClass}" viewBox="0 0 50 50" aria-label="O" role="img" focusable="false">
                <path class="pencil-path stroke-o" pathLength="100" d="M 27 11 C 19 9.5, 11 16, 11 25.5 C 11 34.5, 18 40, 26 39.5 C 34 39, 39.5 32.5, 39 23.5 C 38.5 15, 32 9.8, 25 11.2" />
            </svg>
        `;
    }
    return '';
}

function getMessageInnerHTML(data, isMe, isStacked) {
    const safeMsgId = escapeHTML(sanitizeId(data && data.id));
    if (data && data.isDeleted) {
        const timeStr = escapeHTML(formatTo12HourTime(data.time));
        return `<div class="msg-content-wrapper ${isMe ? 'my-wrapper' : 'other-wrapper'}"><div class="msg-bubble"><span class="message-text message-deleted">Message deleted</span><div class="msg-meta"><span class="msg-time">${timeStr}</span></div></div></div>`;
    }
    let contentText = (typeof formatMentionsHTML === 'function')
        ? formatMentionsHTML((data && data.text) || '')
        : escapeHTML((data && data.text) || '');
    if (data && data.isEdited) contentText += `<span class="edited-tag">(edited)</span>`;

    let content = '';
    if (data.chatGame && typeof renderChatGameCardHTML === 'function') {
        content = renderChatGameCardHTML(data);
    } else if (data.xox) {
        const xox = data.xox;
        const players = xox.players || { X: null, O: null };
        const avatars = xox.playerAvatars || { X: null, O: null };
        const board = Array.isArray(xox.board) && xox.board.length === 9 ? xox.board : Array(9).fill('');
        const status = xox.status || 'in_progress';
        const currentTurn = xox.turn || 'X';
        const winner = xox.winner;
        const winningLine = Array.isArray(xox.winningLine) ? xox.winningLine : [];

        const playerXName = players.X || 'Player X';
        const playerXAvatar = getSafeAvatarUrl(avatars.X, playerXName);

        const playerOName = players.O;
        const playerOAvatar = playerOName
            ? getSafeAvatarUrl(avatars.O, playerOName)
            : null;

        const isMePlayerX = currentUser && currentUser.name && currentUser.name === players.X;
        const isMePlayerO = currentUser && currentUser.name && currentUser.name === players.O;

        let statusText = '';
        if (status === 'won') {
            const winnerName = winner === 'X' ? playerXName : (playerOName || 'Opponent');
            statusText = `<strong class="winner-highlight">${escapeHTML(winnerName)}</strong> won`;
        } else if (status === 'draw') {
            statusText = `Draw`;
        } else {
            if (currentTurn === 'O' && !playerOName) {
                statusText = `Waiting…`;
            } else {
                const activePlayerName = currentTurn === 'X' ? playerXName : (playerOName || '…');
                statusText = `<strong>${escapeHTML(activePlayerName)}</strong> (${escapeHTML(currentTurn)})`;
            }
        }

        const isXTurn = status === 'in_progress' && currentTurn === 'X';
        const isOTurn = status === 'in_progress' && currentTurn === 'O';

        const cellsHTML = board.map((val, idx) => {
            const isWinningCell = winningLine.includes(idx);
            const valClass = val === 'X' ? 'val-x' : (val === 'O' ? 'val-o' : '');
            return `
                <button class="xox-cell ${val ? 'filled' : 'empty'} ${isWinningCell ? 'winning-cell' : ''}" 
                        data-msgid="${safeMsgId}" data-idx="${idx}" type="button" aria-label="Square ${idx + 1}: ${val || 'Empty'}">
                    ${val ? `<span class="xox-symbol ${valClass}">${renderPencilMark(val, false)}</span>` : ''}
                </button>
            `;
        }).join('');

        const playerXDisplayName = escapeHTML(playerXName) + (isMePlayerX ? ' (You)' : '');
        const playerODisplayName = playerOName
            ? (escapeHTML(playerOName) + (isMePlayerO ? ' (You)' : ''))
            : '(waiting...)';

        content = `
            <div class="xox-game-card ${status !== 'in_progress' ? 'game-finished' : ''}" data-msgid="${safeMsgId}">
                <div class="xox-card-top">
                    <span class="xox-card-badge">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="9" y1="3" x2="9" y2="21"></line><line x1="15" y1="3" x2="15" y2="21"></line><line x1="3" y1="9" x2="21" y2="9"></line><line x1="3" y1="15" x2="21" y2="15"></line></svg>
                        TIC-TAC-TOE
                    </span>
                    <span class="xox-room-subtag">Turn: ${escapeHTML(currentTurn)}</span>
                </div>

                <div class="xox-players-bar">
                    <div class="xox-player-box player-x-box ${isXTurn ? 'active-turn' : ''}">
                        <div class="xox-avatar-ring">
                            <img src="${escapeHTML(playerXAvatar)}" class="xox-player-avatar" alt="${escapeHTML(playerXName)}" title="${escapeHTML(playerXName)}" data-fallback-name="${escapeHTML(playerXName)}">
                            <span class="xox-badge badge-x">X</span>
                            <div class="xox-ring-glow"></div>
                        </div>
                        <div class="xox-player-meta">
                            <span class="xox-pname" title="${escapeHTML(playerXName)}">${playerXDisplayName}</span>
                        </div>
                    </div>

                    <div class="xox-vs-pill">
                        <span>VS</span>
                    </div>

                    <div class="xox-player-box player-o-box ${isOTurn ? 'active-turn' : ''} ${!playerOName ? 'waiting-slot' : ''}">
                        <div class="xox-avatar-ring">
                            ${playerOAvatar
                ? `<img src="${escapeHTML(playerOAvatar)}" class="xox-player-avatar" alt="${escapeHTML(playerOName)}" title="${escapeHTML(playerOName)}" data-fallback-name="${escapeHTML(playerOName)}">`
                : `<div class="xox-player-avatar xox-empty-avatar" title="Waiting for opponent"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></div>`}
                            <span class="xox-badge badge-o">O</span>
                            <div class="xox-ring-glow"></div>
                        </div>
                        <div class="xox-player-meta">
                            <span class="xox-pname ${!playerOName ? 'xox-pname-waiting' : ''}" title="${playerOName ? escapeHTML(playerOName) : 'Waiting for opponent'}">${playerODisplayName}</span>
                        </div>
                    </div>
                </div>

                <div class="xox-status-row">${statusText}</div>

                <div class="xox-board-grid">${cellsHTML}</div>

                ${status !== 'in_progress' ? `
                    <div class="xox-footer-row">
                        <button class="xox-btn-rematch" data-msgid="${safeMsgId}" type="button">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
                            <span>Play Again</span>
                        </button>
                    </div>
                ` : ''}
            </div>
        `;
    } else if (data.poll) {
        const isMultiple = !!data.poll.isMultiple;
        const isAnonymous = !!data.poll.isAnonymous;
        const isClosed = !!data.poll.isClosed;

        const uniqueVoters = new Set();
        let totalVotesCast = 0;
        let maxVotes = 0;
        data.poll.options.forEach(opt => {
            const optVotesArr = Array.isArray(opt.votes) ? opt.votes : [];
            optVotesArr.forEach(v => uniqueVoters.add(v));
            const cnt = (typeof opt.voteCount === 'number') ? opt.voteCount : optVotesArr.length;
            totalVotesCast += cnt;
            if (cnt > maxVotes) maxVotes = cnt;
        });
        const totalVotersCount = (typeof data.poll.totalVoters === 'number')
            ? data.poll.totalVoters
            : (isAnonymous ? Math.max(uniqueVoters.size, maxVotes) : uniqueVoters.size);

        const renderVoterDots = (arr, isOnFill = false) => {
            if (isAnonymous || !arr.length) return '';
            const previewVoters = arr.slice(0, 2);
            const extraCount = arr.length - 2;
            return `
                <div class="poll-opt-voters-avatars${isOnFill ? ' on-fill' : ''}">
                    ${previewVoters.map((vName, vIdx) => `<span class="poll-voter-dot v-tone-${vIdx % 3}" title="${escapeHTML(vName)}">${escapeHTML(String(vName).charAt(0).toUpperCase())}</span>`).join('')}
                    ${extraCount > 0 ? `<span class="poll-voter-more">+${extraCount}</span>` : ''}
                </div>
            `;
        };

        const checkSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

        let pollOptsHTML = data.poll.options.map((opt, idx) => {
            const optVotesArr = Array.isArray(opt.votes) ? opt.votes : [];
            const voteCount = (typeof opt.voteCount === 'number') ? opt.voteCount : optVotesArr.length;
            const percent = totalVotesCast > 0 ? Math.round((voteCount / totalVotesCast) * 100) : 0;
            const isSelected = (typeof opt.userVoted === 'boolean')
                ? opt.userVoted
                : optVotesArr.includes(currentUser.name);
            const isWinning = totalVotesCast > 0 && voteCount > 0 && voteCount === maxVotes;

            const leftCheckBase = isSelected
                ? `<span class="poll-chk-badge">${checkSvg}</span>`
                : (isMultiple ? `<span class="poll-multi-ring"></span>` : '');
            const leftCheckOverlay = `<span class="poll-chk-badge on-fill">${checkSvg}</span>`;

            const safeOptText = escapeHTML(opt.text);
            const basePctText = `${percent}%`;
            const baseRowHTML = `
                <div class="poll-text-row">
                    <div class="poll-opt-left">
                        ${leftCheckBase}
                        <span class="poll-opt-text">${safeOptText}</span>
                    </div>
                    <div class="poll-opt-right">
                        ${renderVoterDots(optVotesArr, false)}
                        <span class="poll-opt-count">${basePctText}</span>
                    </div>
                </div>
            `;

            const activeOverlayHTML = isSelected ? `
                <div class="poll-pill-fill-active" style="clip-path: inset(0 ${Math.max(0, 100 - percent)}% 0 0 round 999px);" aria-hidden="true">
                    <div class="poll-text-row">
                        <div class="poll-opt-left">
                            ${leftCheckOverlay}
                            <span class="poll-opt-text">${safeOptText}</span>
                        </div>
                        <div class="poll-opt-right">
                            ${renderVoterDots(optVotesArr, true)}
                            <span class="poll-opt-count">${basePctText}</span>
                        </div>
                    </div>
                </div>
            ` : '';

            return `
                <button type="button" class="poll-option-btn ${isSelected ? 'selected-option' : ''} ${isWinning ? 'winning-option' : ''} ${isClosed ? 'disabled-option' : ''}" 
                        data-msgid="${safeMsgId}" data-optidx="${idx}" ${isClosed ? 'disabled' : ''}>
                    ${!isSelected && percent > 0 ? `<div class="poll-bar" style="width: ${percent}%;"></div>` : ''}
                    ${baseRowHTML}
                    ${activeOverlayHTML}
                </button>
            `;
        }).join('');

        // Segmented ratio bar (Option 4)
        const ratioSegsHTML = totalVotesCast > 0
            ? data.poll.options.map((opt, idx) => {
                const optVotesArr = Array.isArray(opt.votes) ? opt.votes : [];
                const cnt = (typeof opt.voteCount === 'number') ? opt.voteCount : optVotesArr.length;
                if (cnt <= 0) return '';
                return `<span class="poll-ratio-seg poll-seg-${idx % 6}" style="flex: ${cnt};" title="${escapeHTML(opt.text)}: ${cnt}"></span>`;
            }).join('')
            : `<span class="poll-ratio-empty"></span>`;

        const isCreator = checkIsMe(data);

        content = `
            <div class="poll-card ${isClosed ? 'poll-card-closed' : ''}" data-msgid="${safeMsgId}">
                <div class="poll-top-row">
                    <div class="poll-question">${escapeHTML(data.poll.question)}</div>
                    <span class="poll-total-votes" title="${totalVotersCount} ${totalVotersCount === 1 ? 'voter' : 'voters'}">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8.5" r="3.2"/><path d="M20 20v-1.5a3.5 3.5 0 0 0-2.4-3.3"/><path d="M15.8 5.4a3.2 3.2 0 0 1 0 6.2"/></svg>
                        <span>${totalVotersCount}</span>
                    </span>
                </div>
                <div class="poll-ratio-bar" aria-hidden="true">${ratioSegsHTML}</div>
                <div class="poll-options-list">${pollOptsHTML}</div>
                <div class="poll-footer">
                    <div class="poll-footer-actions">
                        <button class="btn-view-poll-votes" data-msgid="${safeMsgId}" title="Results" aria-label="View voter breakdown" type="button">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="20" x2="6" y2="14"/><line x1="12" y1="20" x2="12" y2="6"/><line x1="18" y1="20" x2="18" y2="10"/></svg>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                        </button>
                        ${isCreator && !isClosed ? `
                            <button class="btn-close-poll" data-msgid="${safeMsgId}" title="End poll" aria-label="End voting for this poll" type="button">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg>
                            </button>` : ''}
                    </div>
                    <div class="poll-footer-flags">
                        ${isMultiple ? `<span class="poll-flag" title="Multiple choice"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="m8 12 2.5 2.5 5.5-5.5"/></svg></span>` : ''}
                        ${isAnonymous ? `<span class="poll-flag" title="Anonymous"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg><span>Anon</span></span>` : ''}
                        ${isClosed ? `<span class="poll-flag poll-flag-closed" title="Closed"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg><span>Closed</span></span>` : ''}
                    </div>
                </div>
            </div>
        `;
    }
    else if (data.isViewOnce) {
        const isSender = checkIsMe(data);
        const consumed = !!data.viewOnceConsumed;
        const safeSrc = (!isSender && !consumed && data.uploadedImage) ? sanitizeUrl(data.uploadedImage, { allowBlob: true }) : '';
        if (isSender) {
            content = `<div class="view-once-card sent"><span class="vo-circle">1</span><span>${Number(data.viewOnceCount || 0) > 0 ? 'Photo opened' : 'View-once photo'}</span></div>`;
        } else if (consumed || !safeSrc) {
            content = `<div class="view-once-card opened"><span class="vo-circle">✓</span><span>Opened</span></div>`;
        } else {
            content = `<button type="button" class="view-once-card ready" data-vo-msgid="${safeMsgId}" data-vo-src="${escapeHTML(safeSrc)}"><span class="vo-circle">1</span><span>Tap to view photo once</span></button>`;
        }
    }
    else if (data.uploadedImage || data.image) {
        const rawMediaSrc = data.uploadedImage || data.image;
        const imgSrc = data.isAudio
            ? sanitizeUrl(rawMediaSrc, { allowAudioData: true, allowBlob: true })
            : (data.isVideo
                ? sanitizeUrl(rawMediaSrc, { allowVideoData: true, allowBlob: true })
                : sanitizeUrl(rawMediaSrc, { allowBlob: true }));
        if (!imgSrc) {
            content = `<span class="message-text">${contentText || '[Unsupported media removed]'}</span>`;
        } else if (data.isAudio) {
            content = `
                <div class="custom-audio-player" data-audio-src="${escapeHTML(imgSrc)}">
                    <button class="cozy-play-btn play-pause-btn" title="Play Voice Note" type="button">
                        <svg class="play-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                        <svg class="pause-icon hidden" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>
                    </button>
                    <div class="cozy-audio-body">
                        <div class="cozy-waveform-track" title="Tap to seek">
                            ${generateWaveformBarsHTML()}
                        </div>
                        <div class="cozy-audio-meta">
                            <span class="audio-time-label">0:00</span>
                            <button class="audio-speed-btn" title="Change playback speed" type="button" data-speed="1">1x</button>
                            <span class="audio-type-badge">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path></svg>
                                Voice Note
                            </span>
                        </div>
                    </div>
                </div>`;
        }
        else if (data.isVideo) content = `${contentText ? `<span class="message-text" style="display:block; margin-bottom:6px;">${contentText}</span>` : ''}<video src="${escapeHTML(imgSrc)}" class="chat-video" controls playsinline></video>`;
        else if (data.isSticker || /^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(imgSrc)) {
            const safeStickerLabel = data.stickerLabel || 'Cat Sticker';
            const displayStickerSrc = /^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(imgSrc) ? `${imgSrc}?v=35` : imgSrc;
            content = `${contentText ? `<span class="message-text" style="display:block; margin-bottom:6px;">${contentText}</span>` : ''}<img src="${escapeHTML(displayStickerSrc)}" class="chat-sticker" alt="${escapeHTML(safeStickerLabel)}" loading="eager" draggable="false">`;
        }
        else content = `${contentText ? `<span class="message-text" style="display:block; margin-bottom:6px;">${contentText}</span>` : ''}<img src="${escapeHTML(imgSrc)}" class="chat-image" alt="Photo" loading="eager">`;
    }
    else if (data.reminder && data.reminder.label) {
        content = `<div class="v28-reminder-pill"><span>${escapeHTML(data.reminder.label)}</span><span class="v28-rem-time" data-ends="${Number(data.reminder.endsAt) || 0}">--</span></div>`;
    }
    else if (data.tournament && data.tournament.m1 && data.tournament.m2) {
        const t = data.tournament;
        content = `<div class="v28-tourney-card"><div class="v28-tourney-head">Tournament</div><div class="v28-tourney-match"><span>${escapeHTML(t.m1[0])}</span><span>vs</span><span>${escapeHTML(t.m1[1])}</span></div><div class="v28-tourney-match"><span>${escapeHTML(t.m2[0])}</span><span>vs</span><span>${escapeHTML(t.m2[1])}</span></div></div>`;
    }
    else { content = `<span class="message-text">${contentText}</span>`; }

    if (data.linkPreview && data.linkPreview.url) {
        const safeUrl = sanitizeUrl(data.linkPreview.url);
        if (safeUrl) {
            const safeImg = data.linkPreview.img ? sanitizeUrl(data.linkPreview.img) : '';
            content += `<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer" class="link-preview-card">${safeImg ? `<img src="${escapeHTML(safeImg)}" class="link-preview-img" style="display:block;">` : ''}<div class="link-preview-content"><div class="link-preview-title">${escapeHTML(data.linkPreview.title || 'Link')}</div>${data.linkPreview.desc ? `<div class="link-preview-desc">${escapeHTML(data.linkPreview.desc)}</div>` : ''}</div></a>`;
        }
    }

    let topHeaderHTML = '';
    const msgSenderUid = data.userId || (isMe ? (currentUser.id || savedUserId) : (activeDmPeer?.userId || ''));
    let senderDisplayName = isMe
        ? getDmDisplayName(msgSenderUid, currentUser.name || 'You')
        : getDmDisplayName(msgSenderUid, data.user || 'Guest');

    if (data.replyTo && data.replyTo.user) {
        let targetUser = data.replyTo.user;
        let targetDisplayName = (targetUser === currentUser.name && !isMe)
            ? 'you'
            : ((targetUser === currentUser.name && isMe) ? 'yourself' : (activeRoomIsDM && activeDmPeer && targetUser === activeDmPeer.name ? getDmPeerDisplayName(activeDmPeer) : targetUser));

        topHeaderHTML = `<span class="msg-header-name">${escapeHTML(senderDisplayName)}</span> <span class="reply-action-label">replied to</span> <span class="msg-header-name">${escapeHTML(targetDisplayName)}</span>`;
    } else if (!isMe && !isStacked) {
        topHeaderHTML = `<span class="msg-header-name">${escapeHTML(senderDisplayName)}</span>`;
    }

    let replyHTML = '';
    if (data.replyTo && data.replyTo.user) {
        const targetId = data.replyTo.msgId ? (data.replyTo.msgId.startsWith('msg-') ? data.replyTo.msgId : 'msg-' + data.replyTo.msgId) : '';
        const cleanTargetId = sanitizeId(targetId);
        replyHTML = `
            <div class="replied-to" data-target-id="${escapeHTML(cleanTargetId)}">
                <div class="replied-to-bar"></div>
                <div class="replied-to-body">
                    <span class="replied-to-user">${escapeHTML(data.replyTo.user)}</span>
                    <span class="replied-to-text">${escapeHTML(data.replyTo.text).substring(0, 120)}</span>
                </div>
            </div>`;
    }
    let reactionsHTML = '';
    if (data.reactions && Object.keys(data.reactions).length > 0) {
        const reactEntries = Object.entries(data.reactions).filter(([, c]) => Number(c) > 0);
        if (reactEntries.length > 0) {
            reactionsHTML = `<div class="reaction-badge" id="reaction-count-${safeMsgId}">${renderReactionEntriesHTML(reactEntries)}</div>`;
        }
    }
    const displayTimeStr = escapeHTML(formatTo12HourTime(data.time));
    const tickHTML = isMe ? getTickHTML(data.status, safeMsgId) : '';

    const hasMedia = !!(data.uploadedImage || data.image);
    const hasTextContent = !!((data.text && String(data.text).trim().length > 0) || (data.message && String(data.message).trim().length > 0));
    const isMediaOnly = !!(hasMedia && !data.isAudio && !data.isViewOnce && !hasTextContent && !replyHTML);

    if (isMe) {
        return `
            <div class="msg-content-wrapper my-wrapper">
                ${topHeaderHTML ? `<div class="msg-top-header">${topHeaderHTML}</div>` : ''}
                <div class="msg-bubble ${data.xox || data.chatGame ? 'msg-bubble-xox' : ''} ${isMediaOnly ? 'msg-bubble-media-only' : ''}">
                    ${replyHTML}${content}
                    <div class="meta-row"><span>${data.isGhost ? '<span class="inline-meta-svg" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg></span>' : ''}${displayTimeStr}</span>${tickHTML}</div>
                    ${reactionsHTML}
                </div>
            </div>`;
    } else {
        const safeAvatar = getSafeAvatarUrl(data.avatar, data.user);
        const safeSenderUid = sanitizeId(data.userId || '');
        const avatarHTML = !isStacked
            ? `<img src="${escapeHTML(safeAvatar)}" class="avatar-small" data-userid="${escapeHTML(safeSenderUid)}" data-name="${escapeHTML(data.user)}" data-fallback-name="${escapeHTML(data.user)}" title="${escapeHTML(data.user)}">`
            : `<div class="avatar-placeholder"></div>`;
        return `
            ${avatarHTML}
            <div class="msg-content-wrapper other-wrapper">
                ${topHeaderHTML ? `<div class="msg-top-header">${topHeaderHTML}</div>` : ''}
                <div class="msg-bubble ${data.xox || data.chatGame ? 'msg-bubble-xox' : ''} ${isMediaOnly ? 'msg-bubble-media-only' : ''}">
                    ${replyHTML}${content}
                    <div class="meta-row"><span>${data.isGhost ? '<span class="inline-meta-svg" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg></span>' : ''}${displayTimeStr}</span></div>
                    ${reactionsHTML}
                </div>
            </div>`;
    }
}

// ==========================
// ✅ GHOST MODE FIX
// ==========================
// ==========================
// 📊 POLL MESSAGES & VOTERS BREAKDOWN MODAL
// ==========================
const pollMessagesMap = new Map();
let currentViewPollId = null;

const pollVotersModal = document.getElementById('poll-voters-modal');
const closePvModalBtn = document.getElementById('close-pv-modal-btn');
const pollVotersList = document.getElementById('poll-voters-list');

if (closePvModalBtn && pollVotersModal) {
    closePvModalBtn.onclick = () => {
        closeModalAnimated(pollVotersModal);
        currentViewPollId = null;
    };
    pollVotersModal.addEventListener('click', (e) => {
        if (e.target === pollVotersModal) {
            closeModalAnimated(pollVotersModal);
            currentViewPollId = null;
        }
    });
}

function openPollVotersModal(msgData) {
    if (!msgData || !msgData.poll) return;
    currentViewPollId = msgData.id;

    const pvTitle = document.getElementById('pv-modal-title');
    const pvSub = document.getElementById('pv-modal-sub');

    if (pvTitle) pvTitle.textContent = msgData.poll.question || 'Poll Results';
    if (pvSub) {
        pvSub.innerHTML = msgData.poll.isAnonymous
            ? `<span style="display:inline-flex; align-items:center; gap:4px;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> Anonymous Poll (Voters hidden)</span>`
            : `<span style="display:inline-flex; align-items:center; gap:4px;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> ${msgData.poll.isMultiple ? 'Multiple Choice Breakdown' : 'Single Choice Breakdown'}</span>`;
    }

    renderPollVotersList(msgData.poll);
    openModalAnimated(pollVotersModal);
}

function renderPollVotersList(poll) {
    if (!pollVotersList) return;
    const opts = Array.isArray(poll.options) ? poll.options : [];
    const totalVotes = opts.reduce((acc, o) => acc + ((Array.isArray(o.votes) ? o.votes.length : Number(o.voteCount || 0))), 0);

    if (poll.isAnonymous) {
        pollVotersList.innerHTML = `
            <div class="pv-anon-empty">
                <span class="pv-anon-icon">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                </span>
                <strong>Anonymous</strong>
                <p>Voter names are hidden</p>
            </div>
        `;
        return;
    }

    const ratioBar = totalVotes > 0
        ? `<div class="poll-ratio-bar pv-ratio-bar" aria-hidden="true">${opts.map((o, idx) => {
            const c = Array.isArray(o.votes) ? o.votes.length : Number(o.voteCount || 0);
            if (c <= 0) return '';
            return `<span class="poll-ratio-seg poll-seg-${idx % 6}" style="flex: ${c};"></span>`;
        }).join('')}</div>`
        : `<div class="poll-ratio-bar pv-ratio-bar" aria-hidden="true"><span class="poll-ratio-empty"></span></div>`;

    const rowsHTML = opts.map((opt, idx) => {
        const votes = Array.isArray(opt.votes) ? opt.votes : [];
        const pct = totalVotes > 0 ? Math.round((votes.length / totalVotes) * 100) : 0;
        return `
            <div class="pv-opt-block">
                <div class="pv-opt-head">
                    <span class="pv-opt-label"><span class="pv-opt-dot poll-seg-${idx % 6}"></span>${escapeHTML(opt.text)}</span>
                    <span class="pv-opt-pct">${pct}% · ${votes.length}</span>
                </div>
                <div class="pv-opt-rail"><span class="pv-opt-fill poll-seg-${idx % 6}" style="width: ${pct}%;"></span></div>
                ${votes.length > 0 ? `
                    <div class="pv-voter-chips">
                        ${votes.map(vName => `
                            <span class="pv-voter-chip">
                                <img class="poll-voter-avatar" src="${escapeHTML(getDefaultCatAvatar(vName))}" data-fallback-name="${escapeHTML(vName)}" alt="">
                                <span>${escapeHTML(vName)}</span>
                            </span>
                        `).join('')}
                    </div>
                ` : `<span class="pv-no-votes">No votes</span>`}
            </div>
        `;
    }).join('');

    pollVotersList.innerHTML = ratioBar + rowsHTML;
}

if (socket) {
    socket.on('poll updated', (data) => {
        if (data && data.poll) {
            if (data.roomId && data.roomId !== activeRoomId) return;
            const safeId = sanitizeId(data.id);
            if (!safeId) return;
            pollMessagesMap.set(data.id, data);
            const li = document.getElementById(`msg-${safeId}`);
            if (li) {
                const isMe = checkIsMe(data);
                const isStacked = li.classList.contains('stacked');
                li.innerHTML = getMessageInnerHTML(data, isMe, isStacked);
                playUiSound('pop');
            }
            if (currentViewPollId === data.id) {
                renderPollVotersList(data.poll);
            }
        }
    });

    // ==========================
    // 🎮 TIC-TAC-TOE (XOX) REAL-TIME GAME HANDLERS
    // ==========================
    function bumpGameMessageToBottom(li) {
        if (!li || !messages) return;
        const alreadyLast = messages.lastElementChild === li;
        if (!alreadyLast) {
            li.classList.remove('stacked');
            messages.appendChild(li);
            li.classList.remove('game-bump-pop');
            void li.offsetWidth;
            li.classList.add('game-bump-pop');
            setTimeout(() => { if (li) li.classList.remove('game-bump-pop'); }, 320);
        }
        messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
    }

    function syncCachedGameUpdate(data) {
        if (!data || !data.id || !data.roomId || !roomHistoryCache.has(data.roomId)) return;
        const entry = roomHistoryCache.get(data.roomId);
        if (!entry || !Array.isArray(entry.history)) return;
        const idx = entry.history.findIndex(m => m && m.id === data.id);
        if (idx !== -1) {
            if (data._bump !== false) {
                entry.history.splice(idx, 1);
                entry.history.push(data);
            } else {
                entry.history[idx] = data;
            }
        } else if (data._bump !== false) {
            entry.history.push(data);
            if (entry.history.length > 30) entry.history = entry.history.slice(-30);
        }
    }

    socket.on('xox updated', (data) => {
        if (data && data.xox) {
            const safeId = sanitizeId(data.id);
            xoxGamesMap.set(data.id, data);
            syncCachedGameUpdate(data);
            const li = safeId ? document.getElementById(`msg-${safeId}`) : null;
            if (li) {
                const card = li.querySelector('.xox-game-card');
                let updated = false;
                if (card) {
                    updated = updateXoxGameCard(card, data);
                }
                if (!updated) {
                    const isMe = checkIsMe(data);
                    const isStacked = li.classList.contains('stacked');
                    li.innerHTML = getMessageInnerHTML(data, isMe, isStacked);
                }
                if (data._bump !== false) bumpGameMessageToBottom(li);
            } else if (data._bump !== false && (!data.roomId || data.roomId === activeRoomId)) {
                displayMessage(data, false);
            }

            if (data.xox.status === 'won') {
                const winnerName = data.xox.winner === 'X' ? data.xox.players?.X : data.xox.players?.O;
                triggerReactionParticles(window.innerWidth / 2, window.innerHeight / 2, '🎉');
                try { playUiSound('celebrate'); } catch (e) { }
                showToast(`${winnerName || 'Winner'} won`, { type: 'success', duration: 3500 });
            } else if (data.xox.status === 'draw') {
                try { playUiSound('pop'); } catch (e) { }
                showToast('Draw', { type: 'game' });
            } else {
                try { playUiSound('pop'); } catch (e) { }
            }
        }
    });

    socket.on('xox error', (payload) => {
        const message = typeof payload === 'string' ? payload : (payload.message || 'Action error');
        showToast(message, { type: 'game' });
    });
}

const xoxGamesMap = new Map();

function updateXoxGameCard(card, data) {
    if (!card || !data || !data.xox) return false;
    const xox = data.xox;
    const board = Array.isArray(xox.board) ? xox.board : Array(9).fill('');
    const status = xox.status || 'in_progress';
    const currentTurn = xox.turn || 'X';
    const winner = xox.winner;
    const winningLine = Array.isArray(xox.winningLine) ? xox.winningLine : [];
    const players = xox.players || { X: 'Player X', O: null };
    const avatars = xox.playerAvatars || { X: '', O: '' };

    // 1. Update card top turn / finished status
    card.classList.toggle('game-finished', status !== 'in_progress');
    const subtag = card.querySelector('.xox-room-subtag');
    if (subtag) {
        subtag.textContent = status === 'in_progress' ? `Turn: ${currentTurn}` : (status === 'won' ? 'Game Over' : 'Draw');
    }

    // 2. Update players bar
    const playerXBox = card.querySelector('.player-x-box');
    const playerOBox = card.querySelector('.player-o-box');
    const isXTurn = status === 'in_progress' && currentTurn === 'X';
    const isOTurn = status === 'in_progress' && currentTurn === 'O';
    if (playerXBox) {
        playerXBox.classList.toggle('active-turn', isXTurn);
        const playerXName = players.X || 'Player X';
        const playerXAvatar = getSafeAvatarUrl(avatars.X, playerXName);
        const xImg = playerXBox.querySelector('img.xox-player-avatar');
        if (xImg) {
            delete xImg.dataset.avatarErrored;
            xImg.dataset.fallbackName = playerXName;
            if (xImg.src !== playerXAvatar) xImg.src = playerXAvatar;
        }
    }
    if (playerOBox) {
        playerOBox.classList.toggle('active-turn', isOTurn);
        playerOBox.classList.toggle('waiting-slot', !players.O);

        // Update player O name & avatar
        const oAvatarContainer = playerOBox.querySelector('.xox-avatar-ring');
        const oNameSpan = playerOBox.querySelector('.xox-pname');
        if (players.O) {
            const isMePlayerO = currentUser && currentUser.name && currentUser.name === players.O;
            const playerODisplayName = escapeHTML(players.O) + (isMePlayerO ? ' (You)' : '');
            if (oNameSpan) {
                oNameSpan.className = 'xox-pname';
                oNameSpan.title = escapeHTML(players.O);
                oNameSpan.innerHTML = playerODisplayName;
            }

            const playerOAvatar = getSafeAvatarUrl(avatars.O, players.O);
            if (oAvatarContainer) {
                const existingOImg = oAvatarContainer.querySelector('img.xox-player-avatar');
                if (existingOImg) {
                    delete existingOImg.dataset.avatarErrored;
                    existingOImg.dataset.fallbackName = players.O;
                    if (existingOImg.src !== playerOAvatar) existingOImg.src = playerOAvatar;
                } else {
                    oAvatarContainer.innerHTML = `
                        <img src="${escapeHTML(playerOAvatar)}" class="xox-player-avatar" alt="${escapeHTML(players.O)}" title="${escapeHTML(players.O)}" data-fallback-name="${escapeHTML(players.O)}">
                        <span class="xox-badge badge-o">O</span>
                        <div class="xox-ring-glow"></div>
                    `;
                }
            }
        }
    }

    // 3. Status text
    const statusRow = card.querySelector('.xox-status-row');
    if (statusRow) {
        let statusText = '';
        if (status === 'won') {
            const winnerName = winner === 'X' ? (players.X || 'Player X') : (players.O || 'Opponent');
            statusText = `<strong class="winner-highlight">${escapeHTML(winnerName)}</strong> won`;
        } else if (status === 'draw') {
            statusText = `Draw`;
        } else {
            if (currentTurn === 'O' && !players.O) {
                statusText = `Waiting…`;
            } else {
                const activePlayerName = currentTurn === 'X' ? (players.X || 'Player X') : (players.O || '…');
                statusText = `<strong>${escapeHTML(activePlayerName)}</strong> (${currentTurn})`;
            }
        }
        statusRow.innerHTML = statusText;
    }

    // 4. In-place Cell Updates (NO flicker, NO redrawing of existing marks!)
    const cells = card.querySelectorAll('.xox-cell');
    cells.forEach((btn) => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        if (isNaN(idx)) return;
        const val = board[idx] || '';
        const isWinningCell = winningLine.includes(idx);
        btn.classList.toggle('winning-cell', isWinningCell);

        const currentSvg = btn.querySelector('.pencil-svg');

        if (!val) {
            // Cell is empty
            if (btn.classList.contains('filled')) {
                btn.className = 'xox-cell empty';
                btn.innerHTML = '';
            }
            btn.setAttribute('aria-label', `Square ${idx + 1}: Empty`);
        } else {
            const hasCorrectSymbol = currentSvg && (
                (val === 'X' && currentSvg.classList.contains('pencil-x')) ||
                (val === 'O' && currentSvg.classList.contains('pencil-o'))
            );

            if (!hasCorrectSymbol) {
                // Brand new mark placed in this turn: animate ONLY this newly drawn mark!
                btn.className = `xox-cell filled ${isWinningCell ? 'winning-cell' : ''}`;
                btn.setAttribute('aria-label', `Square ${idx + 1}: ${val}`);
                const valClass = val === 'X' ? 'val-x' : 'val-o';
                btn.innerHTML = `<span class="xox-symbol ${valClass}">${renderPencilMark(val, true)}</span>`;

                // Clean up animation class after drawing completes so it stays completely static
                setTimeout(() => {
                    const svg = btn.querySelector('.pencil-svg');
                    if (svg) svg.classList.remove('draw-animated');
                }, 500);
            } else {
                // Mark already existed on board: DO NOT recreate or touch its SVG paths!
                if (currentSvg && currentSvg.classList.contains('draw-animated')) {
                    currentSvg.classList.remove('draw-animated');
                }
            }
        }
    });

    // 5. Rematch footer
    let footerRow = card.querySelector('.xox-footer-row');
    if (status !== 'in_progress') {
        if (!footerRow) {
            footerRow = document.createElement('div');
            footerRow.className = 'xox-footer-row';
            footerRow.innerHTML = `
                <button class="xox-btn-rematch" data-msgid="${data.id}" type="button">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
                    <span>Play Again</span>
                </button>
            `;
            card.appendChild(footerRow);
        }
    } else {
        if (footerRow) footerRow.remove();
    }

    return true;
}

function sendXoxGame(vsAI = false) {
    if (!currentUser || !currentUser.name) {
        showToast('Set your name first', { type: 'error' });
        return;
    }
    if (!activeRoomId) return;

    hapticFeedback('medium');
    playUiSound('pop');

    const playVsAI = !!vsAI;
    const gameId = 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const gameMsg = {
        id: gameId,
        roomId: activeRoomId,
        user: currentUser.name,
        avatar: currentUser.avatar || getDefaultCatAvatar(currentUser.name || 'Alex'),
        userId: currentUser.id || currentUser.userId || currentUser.name,
        time: formatTo12HourTime(new Date()),
        status: 'sent',
        text: playVsAI ? 'Tic-Tac-Toe vs KittBot' : 'Tic-Tac-Toe',
        xox: {
            board: Array(9).fill(''),
            turn: 'X',
            vsAI: playVsAI,
            players: {
                X: currentUser.name,
                O: playVsAI ? '🤖 KittBot' : null
            },
            playerAvatars: {
                X: currentUser.avatar || getDefaultCatAvatar(currentUser.name || 'Alex'),
                O: playVsAI ? '/ai-icon.svg' : null
            },
            status: 'in_progress',
            winner: null,
            winningLine: null
        }
    };

    if (socket) {
        socket.emit('chat message', gameMsg);
        showToast(playVsAI ? 'KittBot ready' : 'Challenge sent', { type: 'game' });
    }
}

function handleXoxCellClick(msgId, index) {
    if (!socket || !msgId || isNaN(index)) return;

    const item = xoxGamesMap.get(msgId);
    if (item && item.xox) {
        const xox = item.xox;
        if (xox.status !== 'in_progress') {
            showToast('Game over', { type: 'game' });
            return;
        }

        if (xox.board && xox.board[index] !== '') {
            showToast('Square taken', { type: 'game' });
            return;
        }

        const currentTurn = xox.turn || 'X';
        const players = xox.players || { X: null, O: null };
        const myName = currentUser && currentUser.name ? currentUser.name : 'Guest';

        if (currentTurn === 'X') {
            if (players.X && players.X !== myName) {
                showToast(`${players.X}'s turn`, { type: 'game' });
                return;
            }
        } else if (currentTurn === 'O') {
            if (!players.O) {
                if (players.X === myName) {
                    showToast('Waiting for opponent', { type: 'game' });
                    return;
                }
            } else if (players.O !== myName) {
                if (players.O === '🤖 Bot' || players.O === '🤖 KittBot') {
                    showToast('KittBot thinking…', { type: 'game' });
                } else {
                    showToast(`${players.O}'s turn`, { type: 'game' });
                }
                return;
            }
        }

        // Instant optimistic feedback on tapped cell
        const cardEl = document.querySelector(`.xox-game-card[data-msgid="${msgId}"]`);
        if (cardEl) {
            const targetBtn = cardEl.querySelector(`.xox-cell[data-idx="${index}"]`);
            if (targetBtn && !targetBtn.classList.contains('filled')) {
                targetBtn.className = 'xox-cell filled';
                targetBtn.setAttribute('aria-label', `Square ${index + 1}: ${currentTurn}`);
                const valClass = currentTurn === 'X' ? 'val-x' : 'val-o';
                targetBtn.innerHTML = `<span class="xox-symbol ${valClass}">${renderPencilMark(currentTurn, true)}</span>`;
                setTimeout(() => {
                    const svg = targetBtn.querySelector('.pencil-svg');
                    if (svg) svg.classList.remove('draw-animated');
                }, 500);
            }
        }
    }

    hapticFeedback('medium');
    playUiSound('pop');
    socket.emit('play xox move', {
        msgId,
        index,
        userName: currentUser.name,
        userAvatar: currentUser.avatar
    });
}

// ==========================
// CUTE SVG COUPLE EFFECTS BRIDGE (v40 — zero raw emojis)
// ==========================
function triggerKissAnimation() {
    if (typeof window.triggerKissSvgEffect === 'function') {
        window.triggerKissSvgEffect();
    }
}

function formatTo12HourTime(timeInput) {
    if (!timeInput) {
        return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
    }
    if (timeInput instanceof Date) {
        return timeInput.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
    }

    const str = String(timeInput).trim();
    if (/am|pm/i.test(str)) {
        return str;
    }

    const match = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (match) {
        let hours = parseInt(match[1], 10);
        const minutes = match[2];
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12;
        if (hours === 0) hours = 12;
        return `${hours}:${minutes} ${ampm}`;
    }

    const parsedDate = new Date(str);
    if (!isNaN(parsedDate.getTime())) {
        return parsedDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
    }

    return str;
}

function checkIsMe(data) {
    if (!data) return false;

    // 1. Live socket sender match (exact socket connection that sent the message)
    if (data.senderSocketId && socket && socket.id && data.senderSocketId === socket.id) {
        return true;
    }

    // 2. Permanent unique user ID match
    if (data.userId && currentUser && currentUser.id && data.userId === currentUser.id) {
        return true;
    }

    // 3. Custom username match (case-insensitive, ignoring generic "guest")
    const senderName = data.user ? String(data.user).trim() : '';
    const myName = currentUser && currentUser.name ? String(currentUser.name).trim() : '';
    if (senderName && myName && senderName.toLowerCase() === myName.toLowerCase() && senderName.toLowerCase() !== 'guest' && senderName.toLowerCase() !== 'guest user') {
        return true;
    }

    return false;
}

function displayMessage(data, isHistory, opts) {
    const batchTarget = (opts && opts.target) || messages;
    const skipScroll = !!(opts && opts.skipScroll);
    const skipEmptyCheck = !!(opts && opts.skipEmptyCheck);
    const skipLinkPreview = !!(opts && opts.skipLinkPreview);
    if (!skipEmptyCheck) checkEmptyMessages();
    const safeId = sanitizeId((data && data.id) || ('m_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)));
    if (data && data.poll) {
        pollMessagesMap.set(data.id, data);
    }
    if (data && data.xox) {
        xoxGamesMap.set(data.id, data);
    }

    const wasNearBottom = (!skipScroll && messages) ? (messages.scrollHeight - messages.scrollTop - messages.clientHeight < 150) : true;

    // Trigger mood-specific SVG cute effects when names or sweet phrases are sent/received
    if (!isHistory && data && data.type !== 'system' && data.text && typeof data.text === 'string') {
        if (typeof window.triggerCuteEffectForText === 'function') {
            window.triggerCuteEffectForText(data.text);
        } else if (/theshmil|galliya|a+l+f+i+y+a+/i.test(data.text)) {
            triggerKissAnimation();
        }
    }

    const li = document.createElement('li');
    li.id = `msg-${safeId}`;
    li.dataset.sender = data.user || '';
    li.dataset.userid = sanitizeId(data.userId || '');
    if (data.type === 'system') {
        li.className = 'system-message';
        li.textContent = data.text;
        batchTarget.appendChild(li);
        if (!skipScroll && (isHistory || wasNearBottom)) messages.scrollTop = messages.scrollHeight;
        return li;
    }
    if (typeof window.__maybeInsertDateDivider === 'function') {
        window.__maybeInsertDateDivider(data, batchTarget);
    }
    // Hide messages from blocked users in group chats
    if (!checkIsMe(data) && data.userId && Array.isArray(window.__kittSafety?.blocked) && window.__kittSafety.blocked.some(b => b.userId === data.userId)) {
        return null;
    }

    const isMe = checkIsMe(data);
    const lastMsg = batchTarget.lastElementChild;
    const isStacked = (lastMsg && !lastMsg.classList.contains('system-message') && lastMsg.dataset.sender === data.user);

    li.className = isMe ? 'my-message' : 'other-message';
    if (isStacked) li.classList.add('stacked');
    if (data.isGhost) li.classList.add('ghost-message');
    if (data.xox) li.classList.add('xox-message');
    if (!isHistory && !prefersReducedMotion()) {
        li.classList.add('msg-enter');
        li.addEventListener('animationend', () => li.classList.remove('msg-enter'), { once: true });
        setTimeout(() => { if (li) li.classList.remove('msg-enter'); }, 350);
    }
    const hasMsgMedia = !!(data.uploadedImage || data.image);
    const hasMsgText = !!((data.text && String(data.text).trim().length > 0) || (data.message && String(data.message).trim().length > 0));
    const hasMsgReply = !!(data.replyTo && data.replyTo.user);
    if (hasMsgMedia && !data.isAudio && !data.isViewOnce && !hasMsgText && !hasMsgReply) li.classList.add('media-only-message');
    const safeBubbleColor = sanitizeColor(data.color, '');
    if (safeBubbleColor) li.style.setProperty('--bubble-color', safeBubbleColor);

    li.innerHTML = getMessageInnerHTML(data, isMe, isStacked);
    batchTarget.appendChild(li);

    if (!skipScroll) {
        if (isHistory || isMe || wasNearBottom) {
            messages.scrollTop = messages.scrollHeight;
            if (isMe) {
                const oldUnread = messages.querySelector('.unread-divider-row');
                if (oldUnread) oldUnread.remove();
            }
        } else if (typeof unreadScrolledCount !== 'undefined') {
            unreadScrolledCount++;
            if (unreadBadge) {
                unreadBadge.textContent = unreadScrolledCount > 99 ? '99+' : String(unreadScrolledCount);
                unreadBadge.classList.remove('hidden');
            }
            if (jumpSnippetChip && jumpSnippetText && !isHistory) {
                const snippet = data.isSticker ? (data.stickerLabel || 'Sticker')
                    : (data.isAudio ? 'Voice note'
                        : (data.isVideo ? 'Video'
                            : (data.uploadedImage ? 'Photo' : String(data.text || '').trim().slice(0, 34))));
                if (snippet) {
                    jumpSnippetText.textContent = `${data.user || 'New'}: ${snippet}`;
                    jumpSnippetChip.classList.remove('hidden');
                }
            }
            if (scrollBottomBtn) scrollBottomBtn.classList.add('visible');
        }
    }

    // Automatic Rich Link Preview for URLs (deferred for batch history)
    const rawMsgText = data.text || data.message;
    if (!skipLinkPreview && rawMsgText && !data.linkPreview && !data.uploadedImage && !data.isAudio && !data.isVideo) {
        attachAutoLinkPreview(li, rawMsgText);
    }

    if (!isMe && !isHistory) {
        const mentioned = typeof window.__isMentioningMe === 'function' && window.__isMentioningMe(rawMsgText);
        if (mentioned) {
            playUiSound('celebrate');
            hapticFeedback('medium');
            showToast(`${data.user || 'Someone'} mentioned you`, { type: 'info' });
        } else {
            playUiSound('receive');
        }
    }

    if (data.isGhost && !isHistory) {
        setTimeout(() => {
            if (li && li.isConnected) li.classList.add('ghost-expiring');
        }, 9650);
        setTimeout(() => {
            if (li && li.isConnected) li.remove();
            checkEmptyMessages();
        }, 10000);
    }
    return li;
}

// ==========================
// ✅ COZY AUDIO PLAYER LOGIC
// ==========================
let currentPlayingAudio = null;
let currentPlayingContainer = null;

document.getElementById('messages').addEventListener('click', (e) => {
    const speedBtn = e.target.closest('.audio-speed-btn');
    if (speedBtn) {
        e.stopPropagation();
        hapticFeedback('light');
        const playerContainer = speedBtn.closest('.custom-audio-player');
        const speeds = [1, 1.5, 2];
        let currSpeed = parseFloat(speedBtn.dataset.speed || 1);
        let nextIndex = (speeds.indexOf(currSpeed) + 1) % speeds.length;
        let newSpeed = speeds[nextIndex];
        speedBtn.dataset.speed = newSpeed;
        speedBtn.textContent = newSpeed + 'x';
        try { localStorage.setItem('kittchat_voice_speed', String(newSpeed)); } catch (err) { }
        document.querySelectorAll('.audio-speed-btn').forEach(b => {
            b.dataset.speed = String(newSpeed);
            b.textContent = newSpeed + 'x';
        });
        if (currentPlayingAudio && currentPlayingContainer === playerContainer) {
            currentPlayingAudio.playbackRate = newSpeed;
        }
        return;
    }

    const playBtn = e.target.closest('.play-pause-btn');
    const track = e.target.closest('.cozy-waveform-track');

    if (!playBtn && !track) return;

    const playerContainer = (playBtn || track).closest('.custom-audio-player');
    if (!playerContainer) return;

    const audioSrc = playerContainer.dataset.audioSrc;
    const playIcon = playerContainer.querySelector('.play-icon');
    const pauseIcon = playerContainer.querySelector('.pause-icon');
    const playerSpeedBtn = playerContainer.querySelector('.audio-speed-btn');

    // Handle Waveform seeking (works while active OR queues start position when tapping a bar first)
    if (track && !playBtn) {
        const rect = track.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const fraction = Math.min(1, Math.max(0, clickX / Math.max(1, rect.width)));
        if (currentPlayingAudio && currentPlayingContainer === playerContainer) {
            if (isFinite(currentPlayingAudio.duration) && currentPlayingAudio.duration > 0) {
                currentPlayingAudio.currentTime = fraction * currentPlayingAudio.duration;
                updateWaveformProgress(playerContainer, currentPlayingAudio.currentTime, currentPlayingAudio.duration);
            }
            return;
        }
        playerContainer.dataset.pendingSeek = String(fraction);
        // Fall through to start playback and jump to pendingSeek on metadata load
    }

    // Toggle Play/Pause
    if (currentPlayingAudio && currentPlayingContainer === playerContainer) {
        if (currentPlayingAudio.paused) {
            currentPlayingAudio.play();
            if (playIcon) playIcon.classList.add('hidden');
            if (pauseIcon) pauseIcon.classList.remove('hidden');
            hapticFeedback('light');
        } else {
            currentPlayingAudio.pause();
            if (playIcon) playIcon.classList.remove('hidden');
            if (pauseIcon) pauseIcon.classList.add('hidden');
            hapticFeedback('light');
        }
    } else {
        // 🔥 Stop previous audio
        if (currentPlayingAudio) {
            currentPlayingAudio.pause();
            resetAudioPlayerUI(currentPlayingContainer);
            currentPlayingAudio = null;
            currentPlayingContainer = null;
        }

        hapticFeedback('light');
        currentPlayingAudio = new Audio(audioSrc);
        currentPlayingContainer = playerContainer;

        const currentSpeed = parseFloat(playerSpeedBtn ? (playerSpeedBtn.dataset.speed || 1) : 1);
        currentPlayingAudio.playbackRate = currentSpeed;

        if (playIcon) playIcon.classList.add('hidden');
        if (pauseIcon) pauseIcon.classList.remove('hidden');

        currentPlayingAudio.play().catch(err => console.log('Audio playback error:', err));

        currentPlayingAudio.addEventListener('loadedmetadata', () => {
            const pSeek = parseFloat(playerContainer.dataset.pendingSeek || '');
            delete playerContainer.dataset.pendingSeek;
            if (isFinite(pSeek) && pSeek >= 0 && pSeek <= 1 && isFinite(currentPlayingAudio.duration) && currentPlayingAudio.duration > 0) {
                currentPlayingAudio.currentTime = pSeek * currentPlayingAudio.duration;
                updateWaveformProgress(playerContainer, currentPlayingAudio.currentTime, currentPlayingAudio.duration);
            } else {
                updateWaveformProgress(playerContainer, 0, currentPlayingAudio.duration);
            }
        });

        currentPlayingAudio.addEventListener('timeupdate', () => {
            updateWaveformProgress(playerContainer, currentPlayingAudio.currentTime, currentPlayingAudio.duration);
        });

        currentPlayingAudio.addEventListener('ended', () => {
            resetAudioPlayerUI(playerContainer);
            currentPlayingAudio = null;
            currentPlayingContainer = null;
        });
    }
});

document.getElementById('messages').addEventListener('click', (e) => {
    const xoxCell = e.target.closest('.xox-cell');
    if (xoxCell) {
        const msgId = xoxCell.dataset.msgid;
        const index = parseInt(xoxCell.dataset.idx, 10);
        handleXoxCellClick(msgId, index);
        return;
    }

    const rematchBtn = e.target.closest('.xox-btn-rematch');
    if (rematchBtn) {
        const msgId = rematchBtn.dataset.msgid;
        if (socket && msgId) {
            hapticFeedback('medium');
            playUiSound('pop');
            socket.emit('reset xox game', { msgId });
        }
        return;
    }

    const pollOpt = e.target.closest('.poll-option-btn');
    if (pollOpt) {
        if (pollOpt.classList.contains('disabled-option') || pollOpt.disabled) {
            showToast('This poll is closed');
            return;
        }
        hapticFeedback('light');
        socket.emit('vote poll', { msgId: pollOpt.dataset.msgid, optionIndex: parseInt(pollOpt.dataset.optidx) });
        return;
    }

    const closePollBtn = e.target.closest('.btn-close-poll');
    if (closePollBtn) {
        hapticFeedback('medium');
        socket.emit('close poll', { msgId: closePollBtn.dataset.msgid });
        showToast('Poll voting closed');
        return;
    }

    const viewVotesBtn = e.target.closest('.btn-view-poll-votes');
    if (viewVotesBtn) {
        hapticFeedback('light');
        const msgId = viewVotesBtn.dataset.msgid;
        const msgData = pollMessagesMap.get(msgId);
        if (msgData) {
            openPollVotersModal(msgData);
        }
        return;
    }

    if (e.target.classList.contains('chat-sticker')) {
        if (Date.now() < suppressMediaClickUntil) return;
        hapticFeedback('light');
        playUiSound('pop');
        e.target.classList.remove('sticker-pop');
        void e.target.offsetWidth;
        e.target.classList.add('sticker-pop');
        return;
    }
    if (e.target.classList.contains('chat-image')) {
        if (Date.now() < suppressMediaClickUntil) return;
        openLightboxModal(e.target.src);
    }
    if (e.target.classList.contains('avatar-small')) {
        const friendName = e.target.dataset.name || '';
        const friendUid = e.target.dataset.userid || '';
        socket.emit('get user info', friendUid ? { userId: friendUid, name: friendName } : friendName);
    }
});

// View User Profile socket response handler
let viewedProfileUserId = null;
socket.on('user info result', (info) => {
    if (!info) return;
    const modal = document.getElementById('view-profile-modal');
    const nameEl = document.getElementById('view-profile-name');
    const aboutEl = document.getElementById('view-profile-about');
    const avatarEl = document.getElementById('view-profile-avatar');
    const statusEl = document.getElementById('view-profile-status');
    const msgBtn = document.getElementById('view-profile-message-btn');
    const safeName = info.name || 'User Profile';
    viewedProfileUserId = sanitizeId(info.userId || '');
    if (nameEl) nameEl.textContent = safeName;
    if (aboutEl) aboutEl.textContent = info.about || 'Hey there! I am using KittChat.';
    if (avatarEl) {
        delete avatarEl.dataset.avatarErrored;
        avatarEl.dataset.fallbackName = safeName;
        avatarEl.src = getSafeAvatarUrl(info.avatar, safeName);
    }
    if (statusEl) {
        statusEl.classList.remove('hidden', 'online', 'offline');
        if (info.isOnline) {
            statusEl.textContent = '● Active now';
            statusEl.classList.add('online');
        } else {
            statusEl.textContent = info.lastSeen ? `Active ${formatDmTime(info.lastSeen)} ago` : 'Offline';
            statusEl.classList.add('offline');
        }
    }
    const canMessage = !!(viewedProfileUserId && !info.isSelf && !info.isBot && viewedProfileUserId !== (currentUser && currentUser.id));
    if (msgBtn) {
        msgBtn.classList.toggle('hidden', !canMessage || !!info.isBlocked);
    }
    const safetyRow = document.getElementById('view-profile-safety-actions');
    const muteBtn = document.getElementById('view-profile-mute-btn');
    const blockBtn = document.getElementById('view-profile-block-btn');
    if (safetyRow) safetyRow.classList.toggle('hidden', !canMessage);
    if (muteBtn) {
        muteBtn.dataset.muted = info.isMuted ? '1' : '0';
        muteBtn.textContent = info.isMuted ? 'Unmute' : 'Mute';
    }
    if (blockBtn) {
        blockBtn.dataset.blocked = info.isBlocked ? '1' : '0';
        blockBtn.textContent = info.isBlocked ? 'Unblock' : 'Block';
    }
    const statsEl = document.getElementById('view-profile-stats');
    if (statsEl) {
        const chips = [];
        if (info.gameStats && (info.gameStats.wins + info.gameStats.losses + info.gameStats.draws) > 0) {
            const g = info.gameStats;
            chips.push(`<span class="vp-stat-chip"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg> ${g.wins}W · ${g.losses}L${g.draws ? ` · ${g.draws}D` : ''}</span>`);
        }
        if (Number(info.dmStreakDays) > 0) {
            chips.push(`<span class="vp-stat-chip"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg> ${Number(info.dmStreakDays)}d streak</span>`);
        }
        statsEl.innerHTML = chips.join('');
        statsEl.classList.toggle('hidden', chips.length === 0 || !canMessage);
    }
    window.__viewedProfileName = safeName;
    openModalAnimated(modal);
});

const viewProfileMsgBtn = document.getElementById('view-profile-message-btn');
if (viewProfileMsgBtn) {
    viewProfileMsgBtn.onclick = () => {
        const modal = document.getElementById('view-profile-modal');
        closeModalAnimated(modal);
        if (viewedProfileUserId) {
            startDirectMessage(viewedProfileUserId);
        }
    };
}

const closeViewProfileBtn = document.getElementById('close-view-profile-btn');
if (closeViewProfileBtn) {
    closeViewProfileBtn.onclick = () => {
        const modal = document.getElementById('view-profile-modal');
        closeModalAnimated(modal);
    };
}

// Quick Emoji Drawer
const emojiBtn = document.getElementById('emoji-btn');
const emojiDrawer = document.getElementById('emoji-drawer');
const closeEmojiDrawer = document.getElementById('close-emoji-drawer');

if (emojiBtn && emojiDrawer) {
    emojiBtn.addEventListener('click', () => {
        hapticFeedback('light');
        emojiDrawer.classList.toggle('hidden');
    });
}

// XOX Game Launcher Button -> Opens mode picker (Play vs AI or Challenge Friend)
const xoxBtn = document.getElementById('xox-btn');
const xoxModeModal = document.getElementById('xox-mode-modal');
const btnXoxVsAi = document.getElementById('btn-xox-vs-ai');
const btnXoxVsFriend = document.getElementById('btn-xox-vs-friend');
const btnCancelXoxMode = document.getElementById('btn-cancel-xox-mode');

if (xoxBtn) {
    xoxBtn.addEventListener('click', () => {
        hapticFeedback('light');
        if (xoxModeModal) {
            openModalAnimated(xoxModeModal);
        } else {
            sendXoxGame(false);
        }
    });
}
if (btnXoxVsAi) {
    btnXoxVsAi.addEventListener('click', () => {
        closeModalAnimated(xoxModeModal);
        sendXoxGame(true);
    });
}
if (btnXoxVsFriend) {
    btnXoxVsFriend.addEventListener('click', () => {
        closeModalAnimated(xoxModeModal);
        sendXoxGame(false);
    });
}
if (btnCancelXoxMode) {
    btnCancelXoxMode.addEventListener('click', () => closeModalAnimated(xoxModeModal));
}

// Unified Multiplayer Chat Games (Connect 4, Blind RPS, KittMatch)
const CG_RPS_ICONS = {
    rock: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="7 4 17 4 21 10 17 20 7 20 3 10"/></svg>',
    paper: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"/><polyline points="14 2 14 7 19 7"/></svg>',
    scissors: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><line x1="8.6" y1="8.6" x2="19.5" y2="18.5"/><line x1="8.6" y1="15.4" x2="19.5" y2="5.5"/></svg>'
};

function renderChatGameCardHTML(data) {
    const g = data.chatGame;
    const safeMsgId = escapeHTML(sanitizeId(data.id));
    const myId = (currentUser && (currentUser.id || currentUser.userId)) || '';
    const p1Name = escapeHTML(g.players?.P1 || 'P1');
    const p2Name = escapeHTML(g.players?.P2 || 'Open');
    const isP1 = !!(myId && g.playerIds?.P1 === myId);
    const isP2 = !!(myId && g.playerIds?.P2 === myId);
    const mySlot = isP1 ? 'P1' : (isP2 ? 'P2' : (!g.playerIds?.P2 ? 'P2' : ''));

    const rematchSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>';

    if (g.type === 'c4') {
        const statusTxt = g.status === 'won'
            ? `${g.winner === 1 ? p1Name : p2Name} won`
            : (g.status === 'draw' ? 'Draw' : `${g.turn === 1 ? p1Name : p2Name}`);
        const board = Array.isArray(g.board) && g.board.length === 42 ? g.board : Array(42).fill(0);
        const wins = Array.isArray(g.winCells) ? g.winCells : [];
        const canTap = g.status === 'in_progress' && ((g.turn === 1 && isP1) || (g.turn === 2 && (isP2 || !g.playerIds?.P2)));
        const cells = board.map((v, i) => {
            const c = i % 7;
            const cls = ['cg-c4-cell'];
            if (v === 1) cls.push('p1');
            else if (v === 2) cls.push('p2');
            if (wins.includes(i)) cls.push('win');
            return `<button type="button" class="${cls.join(' ')}" data-cg-id="${safeMsgId}" data-cg-type="c4" data-col="${c}" ${canTap ? '' : 'disabled'} aria-label="Column ${c + 1}"></button>`;
        }).join('');
        const turnDot = g.status === 'in_progress' ? `<span class="cg-dot ${g.turn === 1 ? 'p1' : 'p2'}"></span>` : '';
        return `<div class="chat-game-card cg-glass" data-cg-card="${safeMsgId}"><div class="cg-head"><span>CONNECT 4</span><span class="cg-status">${turnDot}<span>${statusTxt}</span></span></div><div class="cg-c4-grid">${cells}</div>${g.status !== 'in_progress' ? `<button type="button" class="cg-reset-btn" data-cg-reset="${safeMsgId}">${rematchSvg}<span>Rematch</span></button>` : ''}</div>`;
    }
    if (g.type === 'rps') {
        const myPick = myId && g.picks ? g.picks[myId] : '';
        const p1s = g.scores?.P1 || 0, p2s = g.scores?.P2 || 0;
        let statusTxt = `R${g.round || 1}`;
        if (g.status === 'won') statusTxt = `${g.winner === 'P1' ? p1Name : p2Name} won`;
        else if (g.roundRevealed) statusTxt = g.lastWinner === 'draw' ? 'Draw' : `${g.lastWinner === 'P1' ? p1Name : p2Name} +1`;
        const btns = ['rock', 'paper', 'scissors'].map(m => `<button type="button" class="cg-rps-btn ${myPick === m ? 'picked' : ''}" data-cg-id="${safeMsgId}" data-cg-type="rps" data-move="${m}" ${g.status !== 'in_progress' || !mySlot ? 'disabled' : ''} aria-label="${m}">${CG_RPS_ICONS[m]}</button>`).join('');
        const reveal = g.roundRevealed && g.lastPicks ? `<div class="cg-rps-scores">${CG_RPS_ICONS[g.lastPicks.P1] || ''} <span>${p1s} — ${p2s}</span> ${CG_RPS_ICONS[g.lastPicks.P2] || ''}</div>` : `<div class="cg-rps-scores"><span class="cg-dot p1"></span>${p1Name} ${p1s} — ${p2s} ${p2Name}<span class="cg-dot p2"></span></div>`;
        return `<div class="chat-game-card cg-glass" data-cg-card="${safeMsgId}"><div class="cg-head"><span>RPS</span><span class="cg-status">${statusTxt}</span></div>${reveal}<div class="cg-rps-row">${btns}</div>${g.status !== 'in_progress' ? `<button type="button" class="cg-reset-btn" data-cg-reset="${safeMsgId}">${rematchSvg}<span>Rematch</span></button>` : ''}</div>`;
    }
    if (g.type === 'mem') {
        const p1s = g.scores?.P1 || 0, p2s = g.scores?.P2 || 0;
        const statusTxt = g.status === 'won' ? `${g.winner === 'P1' ? p1Name : p2Name} won` : (g.status === 'draw' ? 'Draw' : `${g.turn === 'P1' ? p1Name : p2Name}`);
        const deck = Array.isArray(g.deck) && g.deck.length === 16 ? g.deck : Array(16).fill('');
        const flipped = Array.isArray(g.flipped) ? g.flipped : [];
        const matched = g.matched || {};
        const canTap = g.status === 'in_progress' && !g.locked && ((g.turn === 'P1' && isP1) || (g.turn === 'P2' && (isP2 || !g.playerIds?.P2)));
        const catBack = '<svg width="18" height="18" viewBox="0 0 48 48" fill="none" opacity="0.28"><path d="M12.5 21 L11 11.5 Q11.4 9.8 13.1 11 L19.2 15.8 Z" fill="currentColor"/><path d="M35.5 21 L37 11.5 Q36.6 9.8 34.9 11 L28.8 15.8 Z" fill="currentColor"/><rect x="9" y="16" width="30" height="22" rx="10" fill="currentColor"/></svg>';
        const cells = deck.map((src, i) => {
            const owner = matched[i] || '';
            const open = !!owner || flipped.includes(i);
            const cls = ['cg-mem-cell'];
            if (owner) cls.push(`matched-${owner}`);
            const safeSrc = /^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(src) ? src : '';
            return `<button type="button" class="${cls.join(' ')}" data-cg-id="${safeMsgId}" data-cg-type="mem" data-index="${i}" ${(!canTap || open) ? 'disabled' : ''} aria-label="Card ${i + 1}">${open && safeSrc ? `<img src="${safeSrc}" alt="sticker" draggable="false">` : catBack}</button>`;
        }).join('');
        return `<div class="chat-game-card cg-glass" data-cg-card="${safeMsgId}"><div class="cg-head"><span>KITTMATCH</span><span class="cg-status"><span class="cg-dot p1"></span>${p1s} · ${p2s}<span class="cg-dot p2"></span> · ${statusTxt}</span></div><div class="cg-mem-grid">${cells}</div>${g.status !== 'in_progress' ? `<button type="button" class="cg-reset-btn" data-cg-reset="${safeMsgId}">${rematchSvg}<span>Rematch</span></button>` : ''}</div>`;
    }
    return '';
}

function sendChatGame(type) {
    if (!socket || !activeRoomId || !currentUser || !currentUser.name) {
        showToast('Sign in first', { type: 'error' });
        return;
    }
    const label = type === 'c4' ? 'Connect 4' : (type === 'rps' ? 'RPS' : 'KittMatch');
    socket.emit('chat message', {
        id: 'msg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        roomId: activeRoomId,
        user: currentUser.name,
        avatar: currentUser.avatar || '',
        userId: currentUser.id || currentUser.userId || currentUser.name,
        time: formatTo12HourTime(new Date()),
        text: '',
        chatGame: { type }
    });
    hapticFeedback('medium');
    showToast(`${label} sent`, { type: 'game' });
}

['c4', 'rps', 'mem'].forEach(t => {
    const btn = document.getElementById(`btn-chat-${t}`);
    if (btn) btn.addEventListener('click', () => {
        closeModalAnimated(xoxModeModal);
        sendChatGame(t);
    });
});

if (socket) {
    socket.on('chat game updated', (data) => {
        if (!data || !data.id || !data.chatGame) return;
        if (data.roomId && roomHistoryCache.has(data.roomId)) {
            const entry = roomHistoryCache.get(data.roomId);
            if (entry && Array.isArray(entry.history)) {
                const idx = entry.history.findIndex(m => m && m.id === data.id);
                if (idx !== -1) {
                    if (data._bump !== false) { entry.history.splice(idx, 1); entry.history.push(data); }
                    else entry.history[idx] = data;
                } else if (data._bump !== false) {
                    entry.history.push(data);
                    if (entry.history.length > 30) entry.history = entry.history.slice(-30);
                }
            }
        }
        if (data.roomId && activeRoomId && data.roomId !== activeRoomId) return;
        const safeId = sanitizeId(data.id);
        const li = safeId ? document.getElementById(`msg-${safeId}`) : null;
        const card = document.querySelector(`.chat-game-card[data-cg-card="${CSS.escape ? CSS.escape(data.id) : data.id}"]`);
        if (card) {
            const temp = document.createElement('div');
            temp.innerHTML = renderChatGameCardHTML(data);
            if (temp.firstElementChild) card.replaceWith(temp.firstElementChild);
            if (data._bump !== false && li && messages) {
                const alreadyLast = messages.lastElementChild === li;
                if (!alreadyLast) {
                    li.classList.remove('stacked');
                    messages.appendChild(li);
                    li.classList.remove('game-bump-pop');
                    void li.offsetWidth;
                    li.classList.add('game-bump-pop');
                    setTimeout(() => { if (li) li.classList.remove('game-bump-pop'); }, 320);
                }
                messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
            }
        } else if (data._bump !== false) {
            displayMessage(data, false);
        }
        try { playUiSound('pop'); } catch (e) { }
    });
}

document.addEventListener('click', (e) => {
    const resetBtn = e.target.closest('[data-cg-reset]');
    if (resetBtn && socket) {
        socket.emit('reset chat game', { msgId: resetBtn.dataset.cgReset });
        return;
    }
    const moveBtn = e.target.closest('[data-cg-id]');
    if (moveBtn && socket && !moveBtn.disabled) {
        const type = moveBtn.dataset.cgType;
        const msgId = moveBtn.dataset.cgId;
        if (type === 'c4') socket.emit('play chat game move', { msgId, col: parseInt(moveBtn.dataset.col, 10) });
        else if (type === 'rps') socket.emit('play chat game move', { msgId, move: moveBtn.dataset.move });
        else if (type === 'mem') socket.emit('play chat game move', { msgId, index: parseInt(moveBtn.dataset.index, 10) });
    }
});

if (closeEmojiDrawer && emojiDrawer) {
    closeEmojiDrawer.addEventListener('click', () => {
        emojiDrawer.classList.add('hidden');
    });
}

function sendSticker(stickerSrc, stickerLabel = 'Cat Sticker') {
    if (!stickerSrc || !/^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(stickerSrc)) return;
    const targetRoomId = activeRoomId || 'lobby';
    const safeAvatar = getSafeAvatarUrl(currentUser.avatar, currentUser.name || 'Alex');
    const senderName = currentUser.name || 'Alex';

    const msgPayload = {
        userId: currentUser.id || ('usr_' + socket.id),
        user: senderName,
        avatar: safeAvatar,
        color: currentUser.color || '#dcf8c6',
        text: '',
        uploadedImage: stickerSrc,
        isSticker: true,
        stickerLabel: String(stickerLabel || 'Cat Sticker').substring(0, 32),
        time: formatTo12HourTime(new Date()),
        isGhost: isGhostMode,
        roomId: targetRoomId,
        replyTo: replyingTo
    };

    if (socket) {
        emitOrQueueMessage(msgPayload);
        playUiSound('pop');
        const fxToggle = document.getElementById('toggle-reaction-fx');
        if ((!fxToggle || fxToggle.checked) && typeof window.triggerVibeReactionBurst === 'function') {
            const burstMap = {
                '/stickers/cat-love.png': '❤️',
                '/stickers/cat-blush.png': '✨',
                '/stickers/cat-clap.png': '🎉',
                '/stickers/cat-party.png': '🎉',
                '/stickers/cat-gg.png': '🏆',
                '/stickers/cat-laugh.png': '😂',
                '/stickers/cat-money.png': '✨'
            };
            const burstEmoji = burstMap[stickerSrc];
            if (burstEmoji) window.triggerVibeReactionBurst(burstEmoji, window.innerWidth * 0.65, window.innerHeight * 0.72);
        }
    }
    if (typeof window.__recordRecentSticker === 'function') window.__recordRecentSticker(stickerSrc);
    clearReply();
    if (emojiDrawer) emojiDrawer.classList.add('hidden');
    if (messages) {
        requestAnimationFrame(() => {
            messages.scrollTop = messages.scrollHeight;
        });
    }
}

document.querySelectorAll('.sticker-item').forEach(item => {
    let favLpTimer = null, favLpFired = false;
    item.addEventListener('pointerdown', (e) => {
        if (e.button === 2) return;
        favLpFired = false;
        clearTimeout(favLpTimer);
        favLpTimer = setTimeout(() => {
            favLpFired = true;
            toggleFavoriteSticker(item.dataset.sticker);
        }, 440);
    });
    const clearFavLp = () => { clearTimeout(favLpTimer); favLpTimer = null; };
    item.addEventListener('pointerup', clearFavLp);
    item.addEventListener('pointercancel', clearFavLp);
    item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        toggleFavoriteSticker(item.dataset.sticker);
    });
    item.addEventListener('click', () => {
        if (favLpFired) { favLpFired = false; return; }
        hapticFeedback('light');
        sendSticker(item.dataset.sticker, item.dataset.label);
    });
});

// --- MOOD BADGES, STICKER FAVORITES, OFFLINE QUEUE & DOODLE PAD ---
const MOOD_SVGS = {
    coffee: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/></svg>',
    music: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    game: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><rect x="2" y="6" width="20" height="12" rx="6"/></svg>',
    moon: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>',
    spark: '<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 14.8 9.2 22 12 14.8 14.8 12 22 9.2 14.8 2 12 9.2 9.2 12 2"/></svg>'
};

document.querySelectorAll('#profile-mood-picker .mood-pick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        hapticFeedback('light');
        document.querySelectorAll('#profile-mood-picker .mood-pick-btn').forEach(b => b.classList.toggle('active', b === btn));
        currentUser.mood = btn.dataset.mood || '';
    });
});

// Sync active mood button whenever opening Profile
const _syncMoodPicker = () => {
    const cur = (currentUser && currentUser.mood) || '';
    document.querySelectorAll('#profile-mood-picker .mood-pick-btn').forEach(b => b.classList.toggle('active', (b.dataset.mood || '') === cur));
};
_syncMoodPicker();

// Sticker Favorites (long-press or right-click any sticker to pin)
const FAV_STICKERS_KEY = 'kittchat_fav_stickers';
function loadFavStickers() {
    try {
        const arr = JSON.parse(localStorage.getItem(FAV_STICKERS_KEY) || '[]');
        return Array.isArray(arr) ? arr.filter(s => typeof s === 'string' && /^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(s)) : [];
    } catch (e) { return []; }
}
function renderFavStickers() {
    const favs = loadFavStickers();
    const strip = document.getElementById('sticker-fav-strip');
    document.querySelectorAll('.sticker-item').forEach(el => {
        el.classList.toggle('is-fav', favs.includes(el.dataset.sticker));
    });
    if (!strip) return;
    if (!favs.length) {
        strip.classList.add('hidden');
        strip.innerHTML = '';
        return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML = favs.map(src => `<button type="button" class="sticker-fav-chip" data-fav-src="${escapeHTML(src)}" aria-label="Send favorite sticker"><img src="${escapeHTML(src)}" alt="favorite" draggable="false"></button>`).join('');
    strip.querySelectorAll('.sticker-fav-chip').forEach(ch => {
        ch.addEventListener('click', () => {
            hapticFeedback('light');
            sendSticker(ch.dataset.favSrc, 'Cat Sticker');
        });
    });
}
function toggleFavoriteSticker(src) {
    if (!src || !/^\/stickers\/cat-[a-z0-9_-]+\.png$/i.test(src)) return;
    const favs = loadFavStickers();
    const idx = favs.indexOf(src);
    if (idx === -1) { favs.unshift(src); showToast('Pinned', { type: 'success' }); }
    else { favs.splice(idx, 1); showToast('Unpinned'); }
    try { localStorage.setItem(FAV_STICKERS_KEY, JSON.stringify(favs.slice(0, 12))); } catch (e) { }
    try { hapticFeedback('medium'); } catch (e) { }
    renderFavStickers();
}
renderFavStickers();

// Offline Auto-Retry Queue
const OFFLINE_QUEUE_KEY = 'kittchat_offline_queue';
let offlineQueue = (() => {
    try {
        const arr = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
        return Array.isArray(arr) ? arr.slice(-25) : [];
    } catch (e) { return []; }
})();
function saveOfflineQueue() {
    try { localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue.slice(-25))); } catch (e) { }
}
function renderQueuedBubble(payload, qid) {
    if (!messages) return;
    const li = document.createElement('li');
    li.className = 'my-message queued-msg';
    li.dataset.qid = qid;
    const label = payload.isSticker ? 'Sticker' : String(payload.text || '').substring(0, 200);
    li.innerHTML = `<div class="msg-content-wrapper my-wrapper"><div class="msg-bubble" style="opacity:0.72;"><span class="message-text">${escapeHTML(label)}</span><div class="meta-row"><button type="button" class="offline-retry-btn" data-retry-qid="${escapeHTML(qid)}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg><span>Retry</span></button></div></div></div>`;
    messages.appendChild(li);
    messages.scrollTop = messages.scrollHeight;
}
function emitOrQueueMessage(payload) {
    if (socket && socket.connected) {
        socket.emit('chat message', payload);
        return;
    }
    const qid = 'q_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    offlineQueue.push({ qid, payload });
    if (offlineQueue.length > 25) offlineQueue = offlineQueue.slice(-25);
    saveOfflineQueue();
    renderQueuedBubble(payload, qid);
    showToast('Queued', { type: 'warning' });
}
function flushOfflineQueue() {
    if (!socket || !socket.connected || !offlineQueue.length) return;
    const batch = offlineQueue.slice();
    offlineQueue = [];
    saveOfflineQueue();
    batch.forEach(({ qid, payload }) => {
        socket.emit('chat message', payload);
        const node = document.querySelector(`li[data-qid="${qid}"]`);
        if (node) node.remove();
    });
    showToast('Sent', { type: 'success' });
}
document.addEventListener('click', (e) => {
    const rbtn = e.target.closest('[data-retry-qid]');
    if (!rbtn) return;
    if (!socket || !socket.connected) { showToast('Offline', { type: 'warning' }); return; }
    const qid = rbtn.dataset.retryQid;
    const idx = offlineQueue.findIndex(item => item.qid === qid);
    if (idx !== -1) {
        const { payload } = offlineQueue.splice(idx, 1)[0];
        saveOfflineQueue();
        socket.emit('chat message', payload);
    }
    const node = document.querySelector(`li[data-qid="${qid}"]`);
    if (node) node.remove();
});

// Doodle / Quick Sketch Pad
(() => {
    const openBtn = document.getElementById('doodle-btn');
    const modal = document.getElementById('doodle-modal');
    const canvas = document.getElementById('doodle-canvas');
    const sendBtn = document.getElementById('doodle-send-btn');
    const cancelBtn = document.getElementById('doodle-cancel-btn');
    const clearBtn = document.getElementById('doodle-clear-btn');
    const undoBtn = document.getElementById('doodle-undo-btn');
    if (!openBtn || !modal || !canvas) return;
    const ctx = canvas.getContext('2d');
    let penColor = '#111827';
    let penSize = 3;
    let strokes = [];
    let current = null;

    function bgColor() {
        return document.documentElement.getAttribute('data-theme') === 'dark' ? '#0f1115' : '#ffffff';
    }
    function sizeCanvas() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(240, Math.round(rect.width || 320));
        const h = Math.max(180, Math.round(rect.height || 240));
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        redraw();
    }
    function redraw() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = canvas.width / dpr, h = canvas.height / dpr;
        ctx.fillStyle = bgColor();
        ctx.fillRect(0, 0, w, h);
        strokes.forEach(s => {
            if (!s.pts.length) return;
            ctx.strokeStyle = s.color;
            ctx.lineWidth = s.size;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(s.pts[0].x, s.pts[0].y);
            for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i].x, s.pts[i].y);
            if (s.pts.length === 1) ctx.lineTo(s.pts[0].x + 0.1, s.pts[0].y);
            ctx.stroke();
        });
    }
    function ptFromEvent(e) {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    canvas.addEventListener('pointerdown', (e) => {
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
        const c = (penColor === '#111827' && document.documentElement.getAttribute('data-theme') === 'dark') ? '#f4f4f5' : penColor;
        current = { color: c, size: penSize, pts: [ptFromEvent(e)] };
        strokes.push(current);
        redraw();
    });
    canvas.addEventListener('pointermove', (e) => {
        if (!current) return;
        current.pts.push(ptFromEvent(e));
        redraw();
    });
    const endStroke = () => { current = null; };
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);

    document.querySelectorAll('.doodle-color-dot').forEach(dot => {
        dot.addEventListener('click', () => {
            penColor = dot.dataset.color || '#111827';
            document.querySelectorAll('.doodle-color-dot').forEach(d => d.classList.toggle('active', d === dot));
        });
    });
    document.querySelectorAll('.doodle-size-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            penSize = parseInt(btn.dataset.size, 10) || 3;
            document.querySelectorAll('.doodle-size-btn').forEach(b => b.classList.toggle('active', b === btn));
        });
    });
    if (clearBtn) clearBtn.addEventListener('click', () => { strokes = []; redraw(); });
    if (undoBtn) undoBtn.addEventListener('click', () => { strokes.pop(); redraw(); });
    if (cancelBtn) cancelBtn.addEventListener('click', () => closeModalAnimated(modal));
    openBtn.addEventListener('click', () => {
        hapticFeedback('light');
        strokes = [];
        openModalAnimated(modal);
        requestAnimationFrame(sizeCanvas);
    });
    if (sendBtn) sendBtn.addEventListener('click', () => {
        if (!strokes.length) { showToast('Draw first', { type: 'warning' }); return; }
        const dataUrl = canvas.toDataURL('image/png');
        closeModalAnimated(modal);
        sendMediaMessage(dataUrl, false, 'sketch.png', false);
    });
})();

// Option 1: Floating Circles Composer Tray controller
(() => {
    const plusBtn = document.getElementById('composer-plus-btn');
    const tray = document.getElementById('composer-float-tray');
    const ghostEl = document.getElementById('ghost-btn');
    const chatBox = document.getElementById('the-chat-box');
    const stickerBtn = document.getElementById('emoji-btn');
    if (!plusBtn || !tray) return;

    const closeTray = () => {
        tray.classList.add('hidden');
        plusBtn.classList.remove('is-open');
        plusBtn.setAttribute('aria-expanded', 'false');
    };
    const syncGhostIndicator = () => {
        plusBtn.classList.toggle('has-ghost', !!isGhostMode);
    };
    plusBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        hapticFeedback('light');
        const opening = tray.classList.contains('hidden');
        tray.classList.toggle('hidden', !opening);
        plusBtn.classList.toggle('is-open', opening);
        plusBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        if (opening && emojiDrawer) emojiDrawer.classList.add('hidden');
        syncGhostIndicator();
    });
    tray.querySelectorAll('.composer-float-orb').forEach(btn => {
        btn.addEventListener('click', () => {
            setTimeout(() => {
                syncGhostIndicator();
                closeTray();
            }, 0);
        });
    });
    if (chatBox) chatBox.addEventListener('focus', closeTray);
    if (stickerBtn) stickerBtn.addEventListener('click', closeTray);
    document.addEventListener('click', (e) => {
        if (tray.classList.contains('hidden')) return;
        if (!e.target.closest('#composer-float-tray') && !e.target.closest('#composer-plus-btn')) closeTray();
    });
    if (ghostEl) ghostEl.addEventListener('click', () => setTimeout(syncGhostIndicator, 0));
    syncGhostIndicator();
})();

const availableThemes = ['emerald', 'light', 'dark', 'pink', 'lavender', 'matcha', 'midnight'];
let currentThemeIndex = 0;
const savedTheme = localStorage.getItem('chitchat_theme') || 'emerald';
currentThemeIndex = availableThemes.indexOf(savedTheme);
if (currentThemeIndex === -1) currentThemeIndex = 0;

const THEME_ICONS_SVG = {
    emerald: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><defs><linearGradient id="leafGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#34d399"/><stop offset="50%" stop-color="#10b981"/><stop offset="100%" stop-color="#059669"/></linearGradient></defs><path d="M20.5 3.5C20.5 3.5 13.5 3 8 8.5C3.8 12.7 3.5 18.5 3.5 18.5C3.5 18.5 9.3 18.2 13.5 14C19 8.5 20.5 3.5 20.5 3.5Z" fill="url(#leafGrad)"/><path d="M3.5 18.5C7.5 14.5 11.5 11 16.5 7.5" stroke="#047857" stroke-width="2" stroke-linecap="round"/><circle cx="17" cy="7" r="1.2" fill="#ecfdf5"/></svg>`,

    light: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><defs><linearGradient id="sunGrad" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#fde047"/><stop offset="50%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient><linearGradient id="sunRayGrad" x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#d97706"/></linearGradient></defs><circle cx="12" cy="12" r="4.6" fill="url(#sunGrad)"/><path d="M12 2.5V4.5M12 19.5V21.5M2.5 12H4.5M19.5 12H21.5M5.28 5.28L6.7 6.7M17.3 17.3L18.72 18.72M5.28 18.72L6.7 17.3M17.3 6.7L18.72 5.28" stroke="url(#sunRayGrad)" stroke-width="2.2" stroke-linecap="round"/></svg>`,

    dark: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><defs><linearGradient id="moonGrad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#a5b4fc"/><stop offset="50%" stop-color="#818cf8"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs><path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5A7 7 0 0 0 20.5 13.2Z" fill="url(#moonGrad)"/><path d="M18.5 4.5L19 5.8L20.5 6.3L19 6.8L18.5 8.1L18 6.8L16.5 6.3L18 5.8L18.5 4.5Z" fill="#c7d2fe"/><circle cx="13.5" cy="4" r="0.9" fill="#e0e7ff"/></svg>`,

    pink: `<svg width="22" height="22" viewBox="0 0 48 48" fill="none"><defs><linearGradient id="sakuraGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffb3c1"/><stop offset="55%" stop-color="#ff758f"/><stop offset="100%" stop-color="#ff4d6d"/></linearGradient></defs><circle cx="24" cy="24" r="20" fill="#ffccd5" opacity="0.45"/><g fill="url(#sakuraGrad)" stroke="#e11d48" stroke-width="1.1" stroke-linejoin="round"><path d="M24 23 C19 19, 15 11, 21.3 6.8 Q24 9.5 26.7 6.8 C33 11, 29 19, 24 23 Z" transform="rotate(0 24 24)"/><path d="M24 23 C19 19, 15 11, 21.3 6.8 Q24 9.5 26.7 6.8 C33 11, 29 19, 24 23 Z" transform="rotate(72 24 24)"/><path d="M24 23 C19 19, 15 11, 21.3 6.8 Q24 9.5 26.7 6.8 C33 11, 29 19, 24 23 Z" transform="rotate(144 24 24)"/><path d="M24 23 C19 19, 15 11, 21.3 6.8 Q24 9.5 26.7 6.8 C33 11, 29 19, 24 23 Z" transform="rotate(216 24 24)"/><path d="M24 23 C19 19, 15 11, 21.3 6.8 Q24 9.5 26.7 6.8 C33 11, 29 19, 24 23 Z" transform="rotate(288 24 24)"/></g><circle cx="24" cy="24" r="5.4" fill="#fff1f2" stroke="#e11d48" stroke-width="1"/><circle cx="24" cy="24" r="2.6" fill="#fbbf24"/><circle cx="20.6" cy="22.8" r="1" fill="#f43f5e"/><circle cx="27.4" cy="22.8" r="1" fill="#f43f5e"/><circle cx="22.2" cy="27.1" r="1" fill="#f43f5e"/><circle cx="25.8" cy="27.1" r="1" fill="#f43f5e"/><circle cx="24" cy="20.3" r="1" fill="#f43f5e"/></svg>`,

    lavender: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" fill="#c4b5fd" stroke="#7c3aed" stroke-width="1.8"/><circle cx="15" cy="9.5" r="2" fill="#ede9fe"/></svg>`,

    matcha: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" fill="#a3b18a" stroke="#4a5d23" stroke-width="1.8"/><path d="M8.5 14.5c1.5-2.5 4.5-4.5 7-5" stroke="#f5f3ea" stroke-width="1.8" stroke-linecap="round"/></svg>`,

    midnight: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" fill="#1e293b" stroke="#38bdf8" stroke-width="1.8"/><circle cx="15" cy="9" r="1.7" fill="#38bdf8"/></svg>`
};

function applyTheme(themeName) {
    const normalizedTheme = (typeof availableThemes !== 'undefined' && availableThemes.includes(themeName))
        ? themeName
        : 'light';

    if (normalizedTheme === 'light') {
        document.documentElement.removeAttribute('data-theme');
        document.body.removeAttribute('data-theme');
        localStorage.setItem('chitchat_theme', 'light');
    } else {
        document.documentElement.setAttribute('data-theme', normalizedTheme);
        document.body.setAttribute('data-theme', normalizedTheme);
        localStorage.setItem('chitchat_theme', normalizedTheme);
    }

    if (typeof availableThemes !== 'undefined') {
        currentThemeIndex = availableThemes.indexOf(normalizedTheme);
        if (currentThemeIndex === -1) currentThemeIndex = 0;
    }

    const themeIcon = document.getElementById('theme-btn-icon');
    if (themeIcon && typeof THEME_ICONS_SVG !== 'undefined') {
        themeIcon.innerHTML = THEME_ICONS_SVG[normalizedTheme] || THEME_ICONS_SVG.emerald;
    }

    const themeBtn = document.getElementById('btn-theme-cycle');
    if (themeBtn && typeof availableThemes !== 'undefined') {
        const themeLabels = {
            emerald: 'Emerald Green',
            light: 'Clean Light',
            dark: 'Cosmic Dark',
            pink: 'Sakura Pink',
            lavender: 'Soft Lavender',
            matcha: 'Warm Matcha',
            midnight: 'Midnight Blue'
        };
        const nextIdx = (availableThemes.indexOf(normalizedTheme) + 1) % availableThemes.length;
        const nextTheme = availableThemes[nextIdx];
        const nextLabel = themeLabels[nextTheme] || nextTheme;
        themeBtn.title = `Theme: ${themeLabels[normalizedTheme] || normalizedTheme} (Click to switch to ${nextLabel})`;
        themeBtn.setAttribute('aria-label', `Active theme: ${themeLabels[normalizedTheme] || normalizedTheme}. Click to switch to ${nextLabel}`);
    }

    document.querySelectorAll('.login-theme-pills .theme-pill').forEach(pill => {
        const isMatch = pill.dataset.themeChoice === normalizedTheme || (!pill.dataset.themeChoice && normalizedTheme === 'light');
        pill.classList.toggle('active', isMatch);
    });

    if (typeof availableThemes !== 'undefined') {
        const idx = availableThemes.indexOf(normalizedTheme);
        if (idx !== -1) currentThemeIndex = idx;
    }

    document.querySelectorAll('.theme-card-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.themeVal === normalizedTheme);
    });

    // Update sweetheart & flirt preview cards in customization studio modal
    const sweetheartPreview = document.querySelector('.wp-pattern-sweetheart');
    if (sweetheartPreview) {
        sweetheartPreview.style.backgroundImage = getSweetheartSvgDataUrl();
    }
    const flirtPreview = document.querySelector('.wp-pattern-flirt');
    if (flirtPreview) {
        flirtPreview.style.backgroundImage = getFlirtSvgDataUrl();
    }

    // Refresh active wallpaper for the newly applied theme
    const savedWallpaper = (typeof activeRoomId !== 'undefined' && activeRoomId && localStorage.getItem('wallpaper_' + activeRoomId)) || localStorage.getItem('chitchat_global_wallpaper') || 'default';
    if (typeof applyChatWallpaper === 'function') {
        applyChatWallpaper(savedWallpaper);
    }
}

applyTheme(availableThemes[currentThemeIndex]);

const btnThemeCycle = document.getElementById('btn-theme-cycle');
if (btnThemeCycle) {
    btnThemeCycle.onclick = () => {
        hapticFeedback('light');
        currentThemeIndex = (currentThemeIndex + 1) % availableThemes.length;
        const newTheme = availableThemes[currentThemeIndex];
        applyTheme(newTheme);

        const iconSpan = document.getElementById('theme-btn-icon');
        if (iconSpan) {
            iconSpan.classList.remove('theme-icon-spin');
            void iconSpan.offsetWidth;
            iconSpan.classList.add('theme-icon-spin');
        }
    };
}

document.querySelectorAll('.theme-card-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        hapticFeedback('medium');
        const themeVal = btn.dataset.themeVal;
        if (themeVal) {
            applyTheme(themeVal);
            playUiSound('pop');
        }
    });
});

let mediaRecorder;
let audioChunks = [];
let isRecording = false;
let isRecordingPaused = false;
let recordingTimerInterval = null;
let recordingSeconds = 0;
let isRecordingCancelled = false;
let recordStartTime = 0;

let audioContext = null;
let analyserNode = null;
let micSourceNode = null;
let visualizerAnimFrame = null;
let liveWaveformSamples = [];
let sampleIntervalId = null;

let currentAudioStream = null;
let recPreviewAudio = null;
let recBlobUrl = null;

const recOverlay = document.getElementById('recording-overlay');
const inputPill = document.getElementById('input-pill');
const recTimer = document.getElementById('recording-timer');
const cancelRecBtn = document.getElementById('cancel-rec-btn');
const sendRecBtn = document.getElementById('send-rec-btn');
const pauseRecBtn = document.getElementById('pause-rec-btn');

function updateRecTimerDisplay() {
    const mins = Math.floor(recordingSeconds / 60);
    const secs = recordingSeconds % 60;
    if (recTimer) recTimer.textContent = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function normalizeWaveform(samples, barCount = 24) {
    if (!samples || samples.length === 0) {
        return [30, 55, 80, 45, 75, 95, 55, 85, 60, 35, 75, 90, 45, 65, 80, 40, 55, 30, 45, 25, 40, 55, 35, 20];
    }
    if (samples.length <= barCount) {
        const res = [];
        for (let i = 0; i < barCount; i++) {
            const idx = Math.min(samples.length - 1, Math.floor((i / barCount) * samples.length));
            res.push(samples[idx]);
        }
        return res;
    }
    const res = [];
    const chunkSize = samples.length / barCount;
    for (let i = 0; i < barCount; i++) {
        const start = Math.floor(i * chunkSize);
        const end = Math.floor((i + 1) * chunkSize);
        let sum = 0, count = 0;
        for (let j = start; j < end && j < samples.length; j++) {
            sum += samples[j];
            count++;
        }
        const avg = count > 0 ? Math.round(sum / count) : 20;
        res.push(Math.max(16, Math.min(100, avg)));
    }
    return res;
}

function startLiveVisualizer(stream) {
    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;

        if (!audioContext || audioContext.state === 'closed') {
            audioContext = new AudioContextClass();
        } else if (audioContext.state === 'suspended') {
            audioContext.resume();
        }

        analyserNode = audioContext.createAnalyser();
        analyserNode.fftSize = 64;
        analyserNode.smoothingTimeConstant = 0.45;

        micSourceNode = audioContext.createMediaStreamSource(stream);
        micSourceNode.connect(analyserNode);

        const recWavesEl = document.getElementById('recording-waves');
        if (recWavesEl) recWavesEl.classList.add('is-live-visualizer');
        const waveBars = document.querySelectorAll('#recording-waves .rec-wave-bar');
        const dataArray = new Uint8Array(analyserNode.frequencyBinCount);

        function drawVisualizer() {
            if (!isRecording || isRecordingPaused) return;
            analyserNode.getByteFrequencyData(dataArray);

            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / (dataArray.length || 1);

            waveBars.forEach((bar, idx) => {
                const freq = dataArray[idx % dataArray.length] || 0;
                const scale = Math.min(1, Math.max(0.2, (freq / 255) * 0.8 + (avg / 255) * 0.2));
                bar.style.transform = `scaleY(${scale.toFixed(3)})`;
            });

            visualizerAnimFrame = requestAnimationFrame(drawVisualizer);
        }
        drawVisualizer();

        liveWaveformSamples = [];
        clearInterval(sampleIntervalId);
        sampleIntervalId = setInterval(() => {
            if (!isRecording || isRecordingPaused || !analyserNode) return;
            analyserNode.getByteFrequencyData(dataArray);
            let s = 0;
            for (let i = 0; i < dataArray.length; i++) s += dataArray[i];
            const val = Math.round(((s / (dataArray.length || 1)) / 255) * 100);
            liveWaveformSamples.push(Math.max(16, Math.min(100, val)));
        }, 80);
    } catch (e) {
        console.warn('Live audio visualizer error:', e);
    }
}

function stopLiveVisualizer() {
    if (visualizerAnimFrame) {
        cancelAnimationFrame(visualizerAnimFrame);
        visualizerAnimFrame = null;
    }
    if (sampleIntervalId) {
        clearInterval(sampleIntervalId);
        sampleIntervalId = null;
    }
    if (micSourceNode) {
        try { micSourceNode.disconnect(); } catch (e) { }
        micSourceNode = null;
    }
    const recWavesEl = document.getElementById('recording-waves');
    if (recWavesEl) recWavesEl.classList.remove('is-live-visualizer');
    const waveBars = document.querySelectorAll('#recording-waves .rec-wave-bar');
    waveBars.forEach(bar => { bar.style.transform = ''; });
}

function cleanupPreviewAudio() {
    if (recPreviewAudio) {
        recPreviewAudio.pause();
        recPreviewAudio = null;
    }
    if (recBlobUrl) {
        URL.revokeObjectURL(recBlobUrl);
        recBlobUrl = null;
    }
    if (pauseRecBtn) {
        pauseRecBtn.classList.remove('is-preview-playing');
        const playSvg = pauseRecBtn.querySelector('.rec-play-svg');
        const pauseSvg = pauseRecBtn.querySelector('.rec-pause-svg');
        if (playSvg) playSvg.classList.add('hidden');
        if (pauseSvg) pauseSvg.classList.remove('hidden');
    }
}

async function startRecording(e) {
    if (e && e.cancelable) e.preventDefault();
    if (input && input.value && input.value.trim().length > 0) return;
    if (isRecording) return;

    if (input) {
        try { input.blur(); } catch (e) { }
    }

    if (!navigator || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        showToast("Microphone is not supported in this browser/connection (requires HTTPS or localhost)!");
        return;
    }
    if (typeof MediaRecorder === 'undefined') {
        showToast("Voice recording is not supported in this browser.");
        return;
    }

    hapticFeedback('medium');
    isRecordingCancelled = false;
    isRecordingPaused = false;
    cleanupPreviewAudio();
    recordStartTime = Date.now();

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
            }
        });
        currentAudioStream = stream;

        let options = {};
        if (typeof MediaRecorder.isTypeSupported === 'function') {
            if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
                options.mimeType = 'audio/webm;codecs=opus';
            } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
                options.mimeType = 'audio/mp4';
            } else if (MediaRecorder.isTypeSupported('audio/ogg')) {
                options.mimeType = 'audio/ogg';
            } else if (MediaRecorder.isTypeSupported('audio/webm')) {
                options.mimeType = 'audio/webm';
            }
        }

        mediaRecorder = Object.keys(options).length > 0 ? new MediaRecorder(stream, options) : new MediaRecorder(stream);
        audioChunks = [];

        mediaRecorder.ondataavailable = event => {
            if (event.data && event.data.size > 0) {
                audioChunks.push(event.data);
            }
        };

        mediaRecorder.onstop = () => {
            clearInterval(recordingTimerInterval);
            stopLiveVisualizer();
            cleanupPreviewAudio();

            if (recOverlay) {
                recOverlay.classList.remove('is-paused');
                recOverlay.classList.add('hidden');
            }
            if (inputPill) inputPill.classList.remove('hidden');
            if (sendMicBtn) sendMicBtn.classList.remove('hidden');

            if (!isRecordingCancelled && audioChunks.length > 0) {
                const finalMime = mediaRecorder.mimeType || 'audio/webm';
                const audioBlob = new Blob(audioChunks, { type: finalMime });
                if (audioBlob.size > 150) {
                    const normalizedWave = normalizeWaveform(liveWaveformSamples, 24);
                    const finalDuration = Math.max(1, recordingSeconds);

                    const reader = new FileReader();
                    reader.onload = async (event) => {
                        if (socket) {
                            const audioSrc = event.target.result;
                            socket.emit('chat message', {
                                userId: currentUser.id,
                                user: currentUser.name,
                                avatar: currentUser.avatar,
                                color: currentUser.color,
                                text: '',
                                uploadedImage: audioSrc,
                                isAudio: true,
                                duration: finalDuration,
                                waveform: normalizedWave,
                                time: formatTo12HourTime(new Date()),
                                isGhost: isGhostMode,
                                roomId: activeRoomId || 'lobby'
                            });
                            playUiSound('send');
                        }
                    };
                    reader.readAsDataURL(audioBlob);
                }
            }
            audioChunks = [];
            liveWaveformSamples = [];
            if (currentAudioStream) {
                currentAudioStream.getTracks().forEach(track => track.stop());
                currentAudioStream = null;
            }
            isRecording = false;
            isRecordingPaused = false;
        };

        mediaRecorder.start(100);
        isRecording = true;
        isRecordingPaused = false;

        startLiveVisualizer(stream);

        recordingSeconds = 0;
        updateRecTimerDisplay();
        clearInterval(recordingTimerInterval);
        recordingTimerInterval = setInterval(() => {
            if (!isRecordingPaused) {
                recordingSeconds++;
                updateRecTimerDisplay();
            }
        }, 1000);

        if (recOverlay) {
            recOverlay.classList.remove('hidden', 'is-paused');
        }
        if (inputPill) inputPill.classList.add('hidden');
        if (sendMicBtn) sendMicBtn.classList.add('hidden');

    } catch (err) {
        isRecording = false;
        console.error('Microphone access error:', err);
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            showToast("Microphone permission was denied. Please allow mic access in your browser settings.");
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
            showToast("No microphone found on this device.");
        } else {
            showToast("Microphone error: " + (err.message || "Please check permissions."));
        }
    }
}

function stopRecording(cancel = false) {
    isRecordingCancelled = cancel;
    cleanupPreviewAudio();
    if (isRecording && mediaRecorder && mediaRecorder.state !== 'inactive') {
        try {
            if (typeof mediaRecorder.requestData === 'function') {
                try { mediaRecorder.requestData(); } catch (e) { }
            }
            mediaRecorder.stop();
        } catch (err) {
            console.error('Error stopping MediaRecorder:', err);
        }
        isRecording = false;
        hapticFeedback(cancel ? 'light' : 'heavy');
    } else {
        if (recOverlay) {
            recOverlay.classList.remove('is-paused');
            recOverlay.classList.add('hidden');
        }
        if (inputPill) inputPill.classList.remove('hidden');
        if (sendMicBtn) sendMicBtn.classList.remove('hidden');
    }
}

function togglePauseRecording() {
    if (!isRecording || !mediaRecorder) return;
    hapticFeedback('medium');

    const playSvg = pauseRecBtn?.querySelector('.rec-play-svg');
    const pauseSvg = pauseRecBtn?.querySelector('.rec-pause-svg');

    if (!isRecordingPaused) {
        // Pause active recording and prepare preview
        isRecordingPaused = true;
        if (mediaRecorder.state === 'recording') {
            mediaRecorder.pause();
        }
        stopLiveVisualizer();
        if (recOverlay) recOverlay.classList.add('is-paused');

        if (playSvg) playSvg.classList.remove('hidden');
        if (pauseSvg) pauseSvg.classList.add('hidden');

        // Request available chunks to build preview
        if (typeof mediaRecorder.requestData === 'function') {
            try { mediaRecorder.requestData(); } catch (e) { }
        }

        setTimeout(() => {
            const finalMime = mediaRecorder.mimeType || 'audio/webm';
            const audioBlob = new Blob(audioChunks, { type: finalMime });
            if (recBlobUrl) URL.revokeObjectURL(recBlobUrl);
            recBlobUrl = URL.createObjectURL(audioBlob);

            if (recPreviewAudio) {
                recPreviewAudio.pause();
                recPreviewAudio = null;
            }
            recPreviewAudio = new Audio(recBlobUrl);
            recPreviewAudio.onended = () => {
                if (playSvg) playSvg.classList.remove('hidden');
                if (pauseSvg) pauseSvg.classList.add('hidden');
                pauseRecBtn?.classList.remove('is-preview-playing');
                updateRecTimerDisplay();
            };
            recPreviewAudio.ontimeupdate = () => {
                if (recPreviewAudio && !recPreviewAudio.paused && recTimer) {
                    const cur = Math.floor(recPreviewAudio.currentTime);
                    const m = Math.floor(cur / 60);
                    const s = cur % 60;
                    recTimer.textContent = `${m}:${s < 10 ? '0' : ''}${s}`;
                }
            };
        }, 60);

    } else {
        // Currently paused in preview mode: toggle preview playback
        if (recPreviewAudio) {
            if (recPreviewAudio.paused) {
                recPreviewAudio.play().catch(e => console.log('Preview playback error:', e));
                pauseRecBtn?.classList.add('is-preview-playing');
                if (playSvg) playSvg.classList.add('hidden');
                if (pauseSvg) pauseSvg.classList.remove('hidden');
            } else {
                recPreviewAudio.pause();
                pauseRecBtn?.classList.remove('is-preview-playing');
                if (playSvg) playSvg.classList.remove('hidden');
                if (pauseSvg) pauseSvg.classList.add('hidden');
            }
        }
    }
}

if (cancelRecBtn) {
    cancelRecBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        stopRecording(true);
    };
}
if (pauseRecBtn) {
    pauseRecBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        togglePauseRecording();
    };
}
if (sendRecBtn) {
    sendRecBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        stopRecording(false);
    };
}

// ==========================
// ✅ FLAWLESS SEND & MIC BUTTON (CONSECUTIVE SENDS & VOICE NOTES)
// ==========================
if (sendMicBtn) {
    let lastSendTime = 0;

    // Prevent desktop input blur when clicking the button with mouse
    sendMicBtn.addEventListener('mousedown', (e) => {
        const hasText = input && input.value && input.value.trim().length > 0;
        const currentState = sendMicBtn.dataset.state || (hasText ? 'send' : 'mic');
        if (hasText || currentState === 'send' || currentState === 'check') {
            e.preventDefault();
        }
    });

    function doSendMessage(e) {
        if (e && e.cancelable) {
            e.preventDefault();
        }
        const now = Date.now();
        if (now - lastSendTime < 350) return;
        lastSendTime = now;

        sendMessage();
    }

    function doMicAction(e) {
        if (e && e.cancelable) {
            e.preventDefault();
        }
        const now = Date.now();
        if (now - lastSendTime < 350) return;
        lastSendTime = now;

        if (!isRecording) {
            startRecording(e);
        }
    }

    // Immediate touch-up execution for mobile:
    // Prevents the 300ms click delay and eliminates any chance that keyboard dismissal cancels the click
    sendMicBtn.addEventListener('touchend', (e) => {
        const hasText = input && input.value && input.value.trim().length > 0;
        const currentState = sendMicBtn.dataset.state || (hasText ? 'send' : 'mic');

        if (hasText || currentState === 'send' || currentState === 'check') {
            doSendMessage(e);
        } else {
            handleHoldRelease(e);
        }
    });

    // Standard click event for desktop mouse and non-touch devices
    sendMicBtn.addEventListener('click', (e) => {
        const hasText = input && input.value && input.value.trim().length > 0;
        const currentState = sendMicBtn.dataset.state || (hasText ? 'send' : 'mic');

        if (hasText || currentState === 'send' || currentState === 'check') {
            doSendMessage(e);
        } else {
            doMicAction(e);
        }
    });

    function handleHoldRelease(e) {
        if (isRecording && !isRecordingPaused && (Date.now() - recordStartTime > 1000)) {
            stopRecording(false);
        }
    }

    sendMicBtn.addEventListener('mouseup', handleHoldRelease);
    sendMicBtn.addEventListener('contextmenu', e => e.preventDefault());
}

if (messages) {
    messages.addEventListener('touchstart', () => {
        if (input && document.activeElement === input) {
            input.blur();
        }
    }, { passive: true });
}

// ==========================================================================
// CUSTOMIZATION STUDIO HANDLERS
// ==========================================================================

// Customization Studio Logic
const openCustomizationBtn = document.getElementById('open-customization-btn');
const customizationModal = document.getElementById('customization-modal');
const closeCustomizationModal = document.getElementById('close-customization-modal');

if (openCustomizationBtn) {
    openCustomizationBtn.onclick = () => {
        hapticFeedback('medium');
        openModalAnimated(customizationModal);
        syncCustomizationControls();
    };
}
if (closeCustomizationModal) {
    closeCustomizationModal.onclick = () => {
        closeModalAnimated(customizationModal);
    };
}

// Wallpaper preset pattern buttons
document.querySelectorAll('.wp-card').forEach(card => {
    card.onclick = () => {
        document.querySelectorAll('.wp-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        hapticFeedback('light');
        const wpType = card.dataset.wp || 'default';
        const existing = parseWallpaperValue(getActiveWallpaperRaw());
        const nextTint = (wpType === 'default') ? '' : existing.tint;
        const val = serializeWallpaperValue(wpType, nextTint);
        setAndSaveWallpaper(val);
        syncCustomizationControls();
        const name = WALLPAPER_PATTERNS[wpType] ? WALLPAPER_PATTERNS[wpType].name : 'Pattern';
        showToast(`${name} applied`, { type: 'success' });
    };
});

// Solid color wallpaper tint apply & clear (preserves selected pattern across reloads)
const btnApplyColorWp = document.getElementById('btn-apply-color-wp');
const btnClearColorWp = document.getElementById('btn-clear-color-wp');
const custColorPicker = document.getElementById('cust-color-picker');
if (btnApplyColorWp && custColorPicker) {
    btnApplyColorWp.onclick = () => {
        const color = custColorPicker.value;
        const existing = parseWallpaperValue(getActiveWallpaperRaw());
        const nextPattern = existing.patternKey || 'default';
        setAndSaveWallpaper(serializeWallpaperValue(nextPattern, color));
        syncCustomizationControls();
        hapticFeedback('light');
        showToast('Tint applied', { type: 'success' });
    };
}
if (btnClearColorWp) {
    btnClearColorWp.onclick = () => {
        const existing = parseWallpaperValue(getActiveWallpaperRaw());
        const nextPattern = existing.patternKey || 'default';
        setAndSaveWallpaper(serializeWallpaperValue(nextPattern, ''));
        syncCustomizationControls();
        hapticFeedback('light');
        showToast('Tint cleared');
    };
}

// Bubble Style Picker
document.querySelectorAll('.bubble-style-card').forEach(card => {
    card.onclick = () => {
        document.querySelectorAll('.bubble-style-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        const styleName = card.dataset.bubbleStyle || 'rounded';
        document.body.setAttribute('data-bubble-style', styleName);
        localStorage.setItem('chitchat_bubble_style', styleName);
        hapticFeedback('light');
    };
});

// Saved bubble style (explicit default keeps body attribute synced)
const savedBubbleStyle = localStorage.getItem('chitchat_bubble_style') || 'rounded';
document.body.setAttribute('data-bubble-style', savedBubbleStyle);
document.querySelectorAll('.bubble-style-card').forEach(card => {
    card.classList.toggle('active', card.dataset.bubbleStyle === savedBubbleStyle);
});

// Aesthetic Chat Font Size Controller (Settings & Customization Studio)
function applyChatFontSize(sizeVal) {
    if (!sizeVal) return;
    const rawNum = parseInt(sizeVal, 10);
    if (isNaN(rawNum)) return;
    const numSize = Math.max(13, Math.min(22, rawNum));

    const formatted = `${numSize}px`;
    document.documentElement.style.setProperty('--chat-font-size', formatted);
    localStorage.setItem('chitchat_font_size', formatted);

    const custSlider = document.getElementById('font-size-slider');
    const custVal = document.getElementById('font-size-value');
    if (custSlider) custSlider.value = numSize;
    if (custVal) custVal.textContent = formatted;

    // Dynamically update font size of live preview texts in real-time
    document.querySelectorAll('.font-preview-text').forEach(el => {
        el.style.fontSize = formatted;
    });

    // Dynamic track fill calculation: 13px (0%) to 22px (100%)
    const pct = Math.max(0, Math.min(100, ((numSize - 13) / (22 - 13)) * 100));
    const fillStyle = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${pct}%, var(--border-color, rgba(148, 163, 184, 0.3)) ${pct}%, var(--border-color, rgba(148, 163, 184, 0.3)) 100%)`;

    if (custSlider) custSlider.style.setProperty('--slider-fill-track', fillStyle);

    // Update notch dots state across all stepped tracks
    document.querySelectorAll('.slider-notch-track').forEach(track => {
        const notches = track.querySelectorAll('.slider-notch');
        const stepIdx = numSize - 13;
        notches.forEach((notch, idx) => {
            if (idx < stepIdx) {
                notch.classList.add('passed');
                notch.classList.remove('current');
            } else if (idx === stepIdx) {
                notch.classList.add('passed', 'current');
            } else {
                notch.classList.remove('passed', 'current');
            }
        });
    });

    // Gentle Anime.js spring pop on the size badge
    if (window.anime && custVal) {
        window.anime.remove(custVal);
        window.anime({
            targets: custVal,
            scale: [1, 1.2, 1],
            duration: 220,
            easing: 'easeOutBack'
        });
    }
}

const fontSizeSlider = document.getElementById('font-size-slider');
if (fontSizeSlider) {
    fontSizeSlider.addEventListener('input', (e) => applyChatFontSize(e.target.value));
    fontSizeSlider.addEventListener('change', (e) => applyChatFontSize(e.target.value));
}

// Allow clicking on any stepped notch to jump smoothly to that size
document.querySelectorAll('.slider-notch').forEach(notch => {
    notch.addEventListener('click', (e) => {
        e.stopPropagation();
        const targetSize = notch.getAttribute('data-size');
        if (targetSize) {
            applyChatFontSize(targetSize);
        }
    });
});

const initialSavedFontSize = localStorage.getItem('chitchat_font_size') || '15px';
applyChatFontSize(initialSavedFontSize);

// Persisted Reaction Sparks Preference
const REACTION_FX_KEY = 'chitchat_reaction_fx';
function isReactionFxEnabled() {
    const saved = localStorage.getItem(REACTION_FX_KEY);
    if (saved === 'false') return false;
    if (saved === 'true') return true;
    const toggle = document.getElementById('toggle-reaction-fx');
    return !toggle || toggle.checked;
}
window.isReactionFxEnabled = isReactionFxEnabled;

const reactionFxToggleEl = document.getElementById('toggle-reaction-fx');
if (reactionFxToggleEl) {
    reactionFxToggleEl.checked = isReactionFxEnabled();
    reactionFxToggleEl.addEventListener('change', () => {
        localStorage.setItem(REACTION_FX_KEY, reactionFxToggleEl.checked ? 'true' : 'false');
        hapticFeedback('light');
        showToast(reactionFxToggleEl.checked ? 'Sparks on' : 'Sparks off');
    });
}

// Floating Particle Effect on Reaction
function triggerReactionParticles(x, y, emoji = '✨') {
    if (!isReactionFxEnabled()) return;

    if (typeof window.triggerVibeReactionBurst === 'function') {
        window.triggerVibeReactionBurst(emoji, x, y);
        return;
    }

    for (let i = 0; i < 6; i++) {
        const p = document.createElement('span');
        p.className = 'reaction-particle';
        p.textContent = emoji;
        p.style.left = x + 'px';
        p.style.top = y + 'px';
        const dx = (Math.random() - 0.5) * 100 + 'px';
        const dy = (Math.random() * -80 - 20) + 'px';
        p.style.setProperty('--dx', dx);
        p.style.setProperty('--dy', dy);
        document.body.appendChild(p);
        setTimeout(() => p.remove(), 800);
    }
}
window.triggerReactionParticles = triggerReactionParticles;

// Service Worker Registration & Web Push Init
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').then(async (reg) => {
            console.log('Service Worker registered with scope:', reg.scope);
            try {
                const existingSub = await reg.pushManager.getSubscription();
                if (existingSub && existingSub.endpoint) {
                    currentPushEndpoint = existingSub.endpoint;
                    localStorage.setItem('chitchat_push_endpoint', existingSub.endpoint);
                }
            } catch (e) { }
            await syncPushSubscriptionWithServer();
        }).catch(err => {
            console.error('Service Worker registration failed:', err);
        });
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'OPEN_ROOM' && event.data.roomId) {
            openRoomById(event.data.roomId);
        }
    });
}


// Read Receipts Settings Toggle
const toggleReadReceipts = document.getElementById('toggle-read-receipts');
if (toggleReadReceipts) {
    toggleReadReceipts.checked = readReceiptsEnabled;
    toggleReadReceipts.addEventListener('change', (e) => {
        readReceiptsEnabled = e.target.checked;
        localStorage.setItem('chitChat_readReceipts', readReceiptsEnabled ? 'true' : 'false');
        hapticFeedback('light');
        showToast(readReceiptsEnabled ? 'Read Receipts Enabled' : 'Read Receipts Disabled');
        if (readReceiptsEnabled) emitMarkRead();
    });
}

// ==========================================
// 🔗 Rich Link Previews Client Engine
// ==========================================
const clientLinkPreviewCache = new Map();

function extractUrlFromText(text) {
    if (!text || typeof text !== 'string') return null;
    const urlPattern = /(https?:\/\/[^\s<]+)/i;
    const match = text.match(urlPattern);
    return match ? match[0] : null;
}

async function attachAutoLinkPreview(messageLi, text) {
    const targetUrl = extractUrlFromText(text);
    if (!targetUrl) return;

    try {
        let preview = clientLinkPreviewCache.get(targetUrl);
        if (!preview) {
            const resp = await fetch(`/api/link-preview?url=${encodeURIComponent(targetUrl)}`);
            if (!resp.ok) return;
            preview = await resp.json();
            if (preview && preview.success) {
                clientLinkPreviewCache.set(targetUrl, preview);
            }
        }

        if (!preview || !preview.success || (!preview.title && !preview.image)) return;
        if (!messageLi || !messageLi.isConnected || messageLi.querySelector('.link-preview-card')) return;

        const safePreviewUrl = sanitizeUrl(preview.url || targetUrl);
        if (!safePreviewUrl) return;
        const safePreviewImage = preview.image ? sanitizeUrl(preview.image) : '';

        const card = document.createElement('a');
        card.className = 'link-preview-card';
        card.href = safePreviewUrl;
        card.target = '_blank';
        card.rel = 'noopener noreferrer';

        let imgHTML = '';
        if (safePreviewImage) {
            imgHTML = `
                <div class="link-preview-img-wrap">
                    <img src="${escapeHTML(safePreviewImage)}" class="link-preview-img" alt="${escapeHTML(preview.title || 'Preview')}" loading="lazy">
                </div>
            `;
        }

        card.innerHTML = `
            ${imgHTML}
            <div class="link-preview-info">
                <span class="link-preview-domain">${escapeHTML(preview.domain || '')}</span>
                <h4 class="link-preview-title">${escapeHTML(preview.title || preview.domain || 'Link')}</h4>
                ${preview.description ? `<p class="link-preview-desc">${escapeHTML(preview.description)}</p>` : ''}
            </div>
        `;

        const bubble = messageLi.querySelector('.msg-bubble') || messageLi.querySelector('.message-bubble') || messageLi;
        const metaRow = bubble.querySelector('.meta-row');
        if (metaRow) {
            bubble.insertBefore(card, metaRow);
        } else {
            bubble.appendChild(card);
        }
    } catch (e) {
        // fail safe
    }
}

// ==========================================
// 🗄️ Media, Files & Links Vault
// ==========================================
const mediaVaultModal = document.getElementById('media-vault-modal');
const btnOpenMediaVault = document.getElementById('btn-open-media-vault');
const closeMediaVaultBtn = document.getElementById('close-media-vault-btn');
const vaultRoomLabel = document.getElementById('vault-room-label');

const tabVaultMedia = document.getElementById('tab-vault-media');
const tabVaultAudio = document.getElementById('tab-vault-audio');
const tabVaultLinks = document.getElementById('tab-vault-links');

const vaultPaneMedia = document.getElementById('vault-pane-media');
const vaultPaneAudio = document.getElementById('vault-pane-audio');
const vaultPaneLinks = document.getElementById('vault-pane-links');

const vaultMediaGrid = document.getElementById('vault-media-grid');
const vaultMediaEmpty = document.getElementById('vault-media-empty');
const vaultAudioList = document.getElementById('vault-audio-list');
const vaultAudioEmpty = document.getElementById('vault-audio-empty');
const vaultLinksList = document.getElementById('vault-links-list');
const vaultLinksEmpty = document.getElementById('vault-links-empty');

function switchVaultTab(tabName) {
    [tabVaultMedia, tabVaultAudio, tabVaultLinks].forEach(btn => {
        if (btn) btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    if (vaultPaneMedia) vaultPaneMedia.classList.toggle('hidden', tabName !== 'media');
    if (vaultPaneAudio) vaultPaneAudio.classList.toggle('hidden', tabName !== 'audio');
    if (vaultPaneLinks) vaultPaneLinks.classList.toggle('hidden', tabName !== 'links');
}

if (tabVaultMedia) tabVaultMedia.onclick = () => switchVaultTab('media');
if (tabVaultAudio) tabVaultAudio.onclick = () => switchVaultTab('audio');
if (tabVaultLinks) tabVaultLinks.onclick = () => switchVaultTab('links');

function populateMediaVault() {
    if (vaultRoomLabel) {
        const roomName = (currentRoomName && currentRoomName.textContent) ? currentRoomName.textContent : 'This Room';
        vaultRoomLabel.textContent = `Shared in ${roomName}`;
    }

    if (vaultMediaGrid) vaultMediaGrid.innerHTML = '';
    if (vaultAudioList) vaultAudioList.innerHTML = '';
    if (vaultLinksList) vaultLinksList.innerHTML = '';

    const messageEls = document.querySelectorAll('#messages li:not(.system-message)');
    let mediaCount = 0;
    let audioCount = 0;
    let linkCount = 0;

    messageEls.forEach(li => {
        const sender = li.dataset.sender || 'Friend';
        const timeEl = li.querySelector('.meta-row span') || li.querySelector('.message-time');
        const timeStr = timeEl ? timeEl.textContent : '';

        // 1. Photos & Videos
        const imgEl = li.querySelector('.chat-image');
        const videoEl = li.querySelector('.chat-video');
        if (imgEl && imgEl.src) {
            const safeImgSrc = sanitizeUrl(imgEl.src, { allowBlob: true });
            if (safeImgSrc) {
                mediaCount++;
                const thumb = document.createElement('div');
                thumb.className = 'vault-media-thumb';
                thumb.innerHTML = `<img src="${escapeHTML(safeImgSrc)}" alt="Shared Photo" loading="lazy">`;
                thumb.onclick = () => {
                    openLightboxModal(safeImgSrc, false);
                };
                vaultMediaGrid.appendChild(thumb);
            }
        } else if (videoEl && videoEl.src) {
            const safeVideoSrc = sanitizeUrl(videoEl.src, { allowVideoData: true, allowBlob: true });
            if (safeVideoSrc) {
                mediaCount++;
                const thumb = document.createElement('div');
                thumb.className = 'vault-media-thumb';
                thumb.innerHTML = `<video src="${escapeHTML(safeVideoSrc)}" muted playsinline></video>`;
                thumb.onclick = () => {
                    openLightboxModal(safeVideoSrc, true);
                };
                vaultMediaGrid.appendChild(thumb);
            }
        }

        // 2. Audio / Voice Notes
        const audioPlayer = li.querySelector('.custom-audio-player');
        if (audioPlayer) {
            const safeAudioSrc = sanitizeUrl(audioPlayer.dataset.audioSrc, { allowAudioData: true, allowBlob: true });
            if (safeAudioSrc) {
                audioCount++;
                const row = document.createElement('div');
                row.className = 'vault-item-row';
                row.innerHTML = `
                    <div class="vault-item-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                    </div>
                    <div class="vault-item-info">
                        <span class="vault-item-title">${escapeHTML(sender)}</span>
                        <span class="vault-item-sub">Voice Note • ${escapeHTML(timeStr)}</span>
                    </div>
                    <audio controls src="${escapeHTML(safeAudioSrc)}" preload="none"></audio>
                `;
                vaultAudioList.appendChild(row);
            }
        }

        // 3. Links
        const textNode = li.querySelector('.message-text');
        if (textNode) {
            const rawText = textNode.textContent || '';
            const foundUrl = sanitizeUrl(extractUrlFromText(rawText));
            if (foundUrl) {
                linkCount++;
                let parsedDomain = foundUrl;
                try {
                    parsedDomain = new URL(foundUrl).hostname.replace(/^www\./, '');
                } catch (e) { }

                const row = document.createElement('div');
                row.className = 'vault-item-row';
                row.innerHTML = `
                    <div class="vault-item-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
                    </div>
                    <div class="vault-item-info">
                        <span class="vault-item-title">${escapeHTML(parsedDomain)}</span>
                        <span class="vault-item-sub">${escapeHTML(foundUrl.substring(0, 50))}...</span>
                    </div>
                    <a href="${escapeHTML(foundUrl)}" target="_blank" rel="noopener noreferrer" class="icon-btn" title="Open Link" aria-label="Open Link">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>
                    </a>
                `;
                vaultLinksList.appendChild(row);
            }
        }
    });

    if (vaultMediaEmpty) vaultMediaEmpty.classList.toggle('hidden', mediaCount > 0);
    if (vaultAudioEmpty) vaultAudioEmpty.classList.toggle('hidden', audioCount > 0);
    if (vaultLinksEmpty) vaultLinksEmpty.classList.toggle('hidden', linkCount > 0);
}

if (btnOpenMediaVault) {
    btnOpenMediaVault.onclick = () => {
        if (groupInfoModal) groupInfoModal.classList.add('hidden');
        populateMediaVault();
        switchVaultTab('media');
        openModalAnimated(mediaVaultModal);
    };
}

if (closeMediaVaultBtn) {
    closeMediaVaultBtn.onclick = () => {
        closeModalAnimated(mediaVaultModal);
    };
}

// Lightbox Modal
const lightboxCloseBtn = document.getElementById('lightbox-close-btn');
const lightboxDownloadBtn = document.getElementById('lightbox-download-btn');

function openLightboxModal(src, isVideo = false) {
    const safeSrc = sanitizeUrl(src, { allowVideoData: true, allowBlob: true });
    if (!lightbox || !lightboxImg || !safeSrc) return;
    const lightboxVideo = document.getElementById('lightbox-video');
    if (lightboxVideo) {
        lightboxVideo.pause();
        lightboxVideo.removeAttribute('src');
        lightboxVideo.classList.toggle('hidden', !isVideo);
        if (isVideo) {
            lightboxVideo.src = safeSrc;
        }
    }
    lightboxImg.classList.toggle('hidden', !!isVideo);
    if (!isVideo) {
        lightboxImg.src = safeSrc;
    } else {
        lightboxImg.removeAttribute('src');
    }
    if (lightboxDownloadBtn) lightboxDownloadBtn.href = safeSrc;
    lightbox.classList.remove('hidden');
}

if (lightboxCloseBtn) {
    lightboxCloseBtn.onclick = (e) => {
        e.stopPropagation();
        closeLightbox();
    };
}


/* ==========================================================================
   VIBE CODER MOTION ENGINE
   ========================================================================== */

(function initVibeMotionEngine() {
    // Reactive Emoji Burst on Message Reactions & Quick Emojis
    window.triggerVibeReactionBurst = function(emoji, x, y) {
        if (prefersReducedMotion()) return;
        if (typeof window.isReactionFxEnabled === 'function' && !window.isReactionFxEnabled()) return;
        const activeParticles = document.querySelectorAll('.vibe-burst-particle');
        if (activeParticles.length > 24) return;
        const count = Math.min(10, Math.max(0, 24 - activeParticles.length));
        const emojis = emoji ? [emoji] : ['✨', '💖', '🔥', '🎉', '👍', '😊'];

        for (let i = 0; i < count; i++) {
            const p = document.createElement('span');
            p.className = 'vibe-burst-particle';
            p.textContent = emojis[Math.floor(Math.random() * emojis.length)];
            p.style.left = `${x || window.innerWidth / 2}px`;
            p.style.top = `${y || window.innerHeight / 2}px`;
            document.body.appendChild(p);

            const angle = (Math.PI * 2 * i) / Math.max(count, 1) + (Math.random() - 0.5) * 0.5;
            const distance = 50 + Math.random() * 70;
            const destX = Math.cos(angle) * distance;
            const destY = Math.sin(angle) * distance - 25;

            if (window.anime) {
                anime({
                    targets: p,
                    translateX: destX,
                    translateY: destY,
                    opacity: [1, 0],
                    scale: [0.6, 1.35],
                    rotate: (Math.random() - 0.5) * 70,
                    duration: 600 + Math.random() * 200,
                    easing: 'easeOutCubic',
                    complete: () => p.remove()
                });
            } else {
                p.style.transition = 'transform 0.55s ease-out, opacity 0.55s ease-out';
                p.style.transform = `translate(${destX}px, ${destY}px) scale(1.25)`;
                p.style.opacity = '0';
                setTimeout(() => p.remove(), 580);
            }
        }
    };

    // Attach click listener for reaction buttons
    document.addEventListener('click', (e) => {
        const target = e.target.closest('.react-btn, .reaction-pill');
        if (target) {
            const rect = target.getBoundingClientRect();
            const raw = target.dataset.emoji || target.textContent.trim();
            const emojiText = raw.match(/\p{Extended_Pictographic}|\p{Emoji_Presentation}/u);
            const emoji = emojiText ? emojiText[0] : (raw || '✨');
            window.triggerVibeReactionBurst(emoji, rect.left + rect.width / 2, rect.top + rect.height / 2);
        }
    });
})();

// ==========================================
// 🎮 PLAY WITH AI ARCADE (Zero-Limit Built-In Game AI)
// ==========================================
(() => {
    const XOX_WINS = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6]
    ];
    const C4_ROWS = 6;
    const C4_COLS = 7;
    const C4_ORDER = [3, 2, 4, 1, 5, 0, 6];
    const RPS_SVG = {
        rock: `<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="7 4 17 4 21 10 17 20 7 20 3 10" fill="currentColor" fill-opacity="0.12"/><path d="M7 4l3 6 7-6M3 10h7l2 10M10 10h11"/></svg>`,
        paper: `<svg width="35" height="35" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" fill="currentColor" fill-opacity="0.12"/><polyline points="14 2 14 7 19 7"/><line x1="9" y1="13" x2="15" y2="13" opacity="0.5"/><line x1="9" y1="17" x2="13" y2="17" opacity="0.5"/></svg>`,
        scissors: `<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6.5" cy="7" r="2.7" fill="currentColor" fill-opacity="0.14"/><circle cx="6.5" cy="17" r="2.7" fill="currentColor" fill-opacity="0.14"/><line x1="8.7" y1="8.7" x2="19.5" y2="18.5"/><line x1="8.7" y1="15.3" x2="19.5" y2="5.5"/></svg>`
    };
    const RPS_EMOJI = { rock: 'rock', paper: 'paper', scissors: 'scissors' };
    const RPS_BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
    const RPS_COUNTER = { rock: 'paper', paper: 'scissors', scissors: 'rock' };

    const MEM_STICKERS = [
        '/stickers/cat-bonk.png',
        '/stickers/cat-cool.png',
        '/stickers/cat-huh.png',
        '/stickers/cat-laugh.png',
        '/stickers/cat-love.png',
        '/stickers/cat-scream.png',
        '/stickers/cat-shock.png',
        '/stickers/cat-sideeye.png',
        '/stickers/cat-sip.png',
        '/stickers/cat-sleep.png',
        '/stickers/cat-thumbsup.png',
        '/stickers/cat-vibe.png',
        '/stickers/cat-sus.png',
        '/stickers/cat-cry.png',
        '/stickers/cat-angry.png',
        '/stickers/cat-blush.png',
        '/stickers/cat-gm.png',
        '/stickers/cat-gn.png',
        '/stickers/cat-ok.png',
        '/stickers/cat-no.png',
        '/stickers/cat-popcorn.png',
        '/stickers/cat-rip.png',
        '/stickers/cat-clap.png',
        '/stickers/cat-money.png',
        '/stickers/cat-gg.png',
        '/stickers/cat-party.png',
        '/stickers/cat-code.png',
        '/stickers/cat-afk.png',
        '/stickers/cat-music.png',
        '/stickers/cat-coffee.png'
    ];
    const SIM_FREQS = [523.25, 659.25, 783.99, 987.77]; // C5, E5, G5, B5
    const BEST_2048_KEY = 'kittchat_2048_best';
    const BEST_SIM_KEY = 'kittchat_pulse_best';
    const BEST_SNK_KEY = 'kittchat_snake_best';
    const BEST_MIN_KEY = 'kittchat_mines_best';
    const SNK_SIZE = 12;
    const MIN_SIZE = 7;
    const readBest = (k) => { try { return Math.max(0, parseInt(localStorage.getItem(k) || '0', 10) || 0); } catch (e) { return 0; } };
    const saveBest = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { } };

    const state = {
        initialized: false,
        game: 'xox',
        difficulty: 'medium',
        humanFirst: true,
        aiThinking: false,
        generation: 0,
        aiTimer: null,
        scores: { you: 0, draws: 0, ai: 0 },
        xox: { board: Array(9).fill(''), turn: 'X', status: 'in_progress', winner: null, winLine: [], lastIdx: -1 },
        c4: { board: Array(C4_ROWS * C4_COLS).fill(0), turn: 1, status: 'in_progress', winner: 0, winCells: [], lastIdx: -1 },
        rps: { you: 0, ai: 0, ties: 0, round: 1, matchOver: false, history: [], youPick: '', aiPick: '', resultText: '', resultTone: '', pulse: 0 },
        mem: { deck: [], flipped: [], matched: {}, known: {}, turn: 'you', you: 0, ai: 0, locked: false, status: 'in_progress', timers: [] },
        g2048: { board: Array(16).fill(0), score: 0, best: readBest(BEST_2048_KEY), prevBoard: null, prevScore: 0, newIdx: -1, mergedSet: new Set(), wonShown: false, over: false },
        sim: { seq: [], inputIdx: 0, level: 0, best: readBest(BEST_SIM_KEY), phase: 'idle', timers: [] },
        snk: { body: [{ x: 6, y: 6 }, { x: 5, y: 6 }, { x: 4, y: 6 }], dir: { x: 1, y: 0 }, queue: [], food: { x: 9, y: 6 }, score: 0, best: readBest(BEST_SNK_KEY), phase: 'idle', loop: null },
        min: { mines: new Set(), open: new Set(), flags: new Set(), counts: Array(49).fill(0), total: 9, flagMode: false, started: false, phase: 'idle', secs: 0, best: readBest(BEST_MIN_KEY), timer: null, boomIdx: -1 }
    };

    const $ = (id) => document.getElementById(id);

    function clearPendingAi() {
        if (state.aiTimer) {
            clearTimeout(state.aiTimer);
            state.aiTimer = null;
        }
        if (state.mem && state.mem.timers.length) {
            state.mem.timers.forEach(t => clearTimeout(t));
            state.mem.timers = [];
        }
        if (state.sim && state.sim.timers.length) {
            state.sim.timers.forEach(t => clearTimeout(t));
            state.sim.timers = [];
        }
        document.querySelectorAll('.sim-pad.is-lit').forEach(p => p.classList.remove('is-lit'));
        if (state.snk && state.snk.loop) {
            clearTimeout(state.snk.loop);
            clearInterval(state.snk.loop);
            state.snk.loop = null;
        }
        if (state.min && state.min.timer && state.game !== 'min') {
            clearInterval(state.min.timer);
            state.min.timer = null;
        }
        if (state.mem) state.mem.locked = false;
        state.aiThinking = false;
        state.generation++;
    }

    function updateScoresUI() {
        const y = $('play-ai-score-you');
        const d = $('play-ai-score-draw');
        const a = $('play-ai-score-ai');
        if (y) y.textContent = String(state.scores.you);
        if (d) d.textContent = String(state.scores.draws);
        if (a) a.textContent = String(state.scores.ai);
        const duo = $('pai-duo-score-group');
        const solo = $('pai-solo-score-group');
        const pbChip = $('play-ai-pb-chip');
        const isSolo = ['2048', 'sim', 'snk', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'].includes(state.game);
        if (duo) duo.classList.toggle('hidden', isSolo);
        if (solo) solo.classList.toggle('hidden', !isSolo);
        if (pbChip && isSolo) pbChip.classList.add('hidden');
        if (isSolo) {
            const lbl = $('pai-solo-label');
            const cur = $('pai-solo-score');
            const bst = $('pai-solo-best');
            if (state.game === '2048') {
                if (lbl) lbl.textContent = 'SCORE';
                if (cur) cur.textContent = String(state.g2048.score);
                if (bst) bst.textContent = String(state.g2048.best);
            } else if (state.game === 'sim') {
                if (lbl) lbl.textContent = 'LVL';
                if (cur) cur.textContent = String(state.sim.level);
                if (bst) bst.textContent = String(state.sim.best);
            } else if (state.game === 'snk') {
                if (lbl) lbl.textContent = 'SCORE';
                if (cur) cur.textContent = String(state.snk.score);
                if (bst) bst.textContent = String(state.snk.best);
            } else if (state.game === 'min') {
                if (lbl) lbl.textContent = 'TIME';
                if (cur) cur.textContent = `${state.min.secs}s`;
                if (bst) bst.textContent = state.min.best > 0 ? `${state.min.best}s` : '--';
            } else if (state.game === 'word') {
                const wb = parseInt(localStorage.getItem('kittchat_word_streak') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'WORD';
                if (cur) cur.textContent = '6';
                if (bst) bst.textContent = wb > 0 ? String(wb) : '--';
            } else if (state.game === 'dash') {
                const db = parseInt(localStorage.getItem('kittchat_dash_best') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'DASH';
                if (cur) cur.textContent = '15s';
                if (bst) bst.textContent = db > 0 ? String(db) : '--';
            } else if (state.game === 'tint') {
                const tb = parseInt(localStorage.getItem('kittchat_tint_best') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'TINT';
                if (cur) cur.textContent = '20s';
                if (bst) bst.textContent = tb > 0 ? String(tb) : '--';
            } else if (state.game === 'slide') {
                const sb = parseInt(localStorage.getItem('v28_slide_best') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'SLIDE';
                if (cur) cur.textContent = '3×3';
                if (bst) bst.textContent = sb > 0 ? String(sb) : '--';
            } else if (state.game === 'flood') {
                const fb = parseInt(localStorage.getItem('v28_flood_best') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'FLOOD';
                if (cur) cur.textContent = '8×8';
                if (bst) bst.textContent = fb > 0 ? String(fb) : '--';
            } else if (state.game === 'scram') {
                const wb = parseInt(localStorage.getItem('v28_scram_best') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'SCRAM';
                if (cur) cur.textContent = 'DAY';
                if (bst) bst.textContent = wb > 0 ? String(wb) : '--';
            } else if (state.game === 'beat') {
                const bb = parseInt(localStorage.getItem('v28_beat_best') || '0', 10) || 0;
                if (lbl) lbl.textContent = 'BEAT';
                if (cur) cur.textContent = 'TAP';
                if (bst) bst.textContent = bb > 0 ? String(bb) : '--';
            }
        }
        const shareBtn = $('play-ai-share-btn');
        if (shareBtn) {
            const canShare = (state.game === '2048' && state.g2048.best > 0)
                || (state.game === 'sim' && state.sim.best > 0)
                || (state.game === 'snk' && state.snk.best > 0)
                || (state.game === 'min' && state.min.best > 0)
                || (state.scores.you > 0);
            shareBtn.classList.toggle('hidden', !canShare);
        }
    }

    function setStatus(text, tone = '') {
        const el = $('play-ai-status');
        if (!el) return;
        el.textContent = text;
        el.className = 'play-ai-status-pill' + (tone ? ` status-${tone}` : '');
    }

    // --- TIC-TAC-TOE AI ENGINE ---
    function evalXox(b) {
        for (const line of XOX_WINS) {
            const [a, c, d] = line;
            if (b[a] && b[a] === b[c] && b[a] === b[d]) {
                return { status: 'won', winner: b[a], winLine: line };
            }
        }
        if (b.every(cell => cell !== '')) {
            return { status: 'draw', winner: null, winLine: [] };
        }
        return { status: 'in_progress', winner: null, winLine: [] };
    }

    function xoxMinimax(b, depth, isMax) {
        const res = evalXox(b);
        if (res.status === 'won') return res.winner === 'O' ? 10 - depth : depth - 10;
        if (res.status === 'draw') return 0;

        let best = isMax ? -Infinity : Infinity;
        for (let i = 0; i < 9; i++) {
            if (!b[i]) {
                b[i] = isMax ? 'O' : 'X';
                const score = xoxMinimax(b, depth + 1, !isMax);
                b[i] = '';
                best = isMax ? Math.max(best, score) : Math.min(best, score);
            }
        }
        return best;
    }

    function pickXoxAiMove(board, diff) {
        const empty = [];
        for (let i = 0; i < 9; i++) if (!board[i]) empty.push(i);
        if (empty.length === 0) return -1;

        const findImmediate = (sym) => {
            for (const idx of empty) {
                board[idx] = sym;
                const won = evalXox(board).winner === sym;
                board[idx] = '';
                if (won) return idx;
            }
            return -1;
        };

        if (diff === 'easy') {
            const winNow = findImmediate('O');
            if (winNow !== -1 && Math.random() < 0.55) return winNow;
            return empty[Math.floor(Math.random() * empty.length)];
        }

        if (diff === 'medium') {
            const winNow = findImmediate('O');
            if (winNow !== -1) return winNow;
            const blockNow = findImmediate('X');
            if (blockNow !== -1) return blockNow;
            if (!board[4] && Math.random() < 0.65) return 4;
            return empty[Math.floor(Math.random() * empty.length)];
        }

        // Pro: Full Minimax with randomized optimal tie-break
        if (empty.length === 9) {
            const openings = [0, 2, 4, 6, 8];
            return openings[Math.floor(Math.random() * openings.length)];
        }
        let bestScore = -Infinity;
        let bestMoves = [];
        for (const idx of empty) {
            board[idx] = 'O';
            const score = xoxMinimax(board, 0, false);
            board[idx] = '';
            if (score > bestScore) {
                bestScore = score;
                bestMoves = [idx];
            } else if (score === bestScore) {
                bestMoves.push(idx);
            }
        }
        return bestMoves[Math.floor(Math.random() * bestMoves.length)];
    }

    function renderXoxArcade() {
        const grid = $('arcade-xox-grid');
        if (!grid) return;
        const g = state.xox;
        const xLocked = state.aiThinking || g.turn !== 'X' || g.status !== 'in_progress';
        grid.classList.toggle('is-locked', xLocked);
        grid.innerHTML = g.board.map((val, idx) => {
            const isWin = g.winLine.includes(idx);
            const valClass = val === 'X' ? 'val-x' : (val === 'O' ? 'val-o' : '');
            const markHtml = val
                ? (typeof renderPencilMark === 'function' ? renderPencilMark(val, idx === g.lastIdx) : escapeHTML(val))
                : '';
            const isDis = xLocked || !!val;
            return `<button class="arcade-xox-cell ${val ? 'filled' : 'empty'} ${isWin ? 'winning-cell' : ''}" data-idx="${idx}" type="button" ${isDis ? 'disabled' : ''} aria-label="Tic-Tac-Toe cell ${idx + 1}: ${val || 'Empty'}">${val ? `<span class="xox-symbol ${valClass}">${markHtml}</span>` : ''}</button>`;
        }).join('');

        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'xox') replay.classList.toggle('is-pulse', g.status !== 'in_progress');

        if (g.status === 'won') {
            setStatus(g.winner === 'X' ? 'Win' : 'AI Win', g.winner === 'X' ? 'win' : 'lose');
        } else if (g.status === 'draw') {
            setStatus('Draw', 'draw');
        } else if (state.aiThinking || g.turn === 'O') {
            setStatus('O', 'thinking');
        } else {
            setStatus('X', '');
        }
    }

    function resetXoxArcade(autoStart = true) {
        if (autoStart) clearPendingAi();
        const starter = state.humanFirst ? 'X' : 'O';
        state.xox = { board: Array(9).fill(''), turn: starter, status: 'in_progress', winner: null, winLine: [], lastIdx: -1 };
        if (autoStart) {
            renderXoxArcade();
            if (starter === 'O') scheduleArcadeAiTurn();
        }
    }

    function handleArcadeXoxTap(idx) {
        if (state.aiThinking) return;
        const g = state.xox;
        if (g.status !== 'in_progress' || g.turn !== 'X' || g.board[idx]) return;

        hapticFeedback('medium');
        playUiSound('pop');
        g.board[idx] = 'X';
        g.lastIdx = idx;

        const res = evalXox(g.board);
        g.status = res.status;
        g.winner = res.winner;
        g.winLine = res.winLine;

        if (res.status === 'won') {
            state.scores.you++;
            updateScoresUI();
            try { playUiSound('celebrate'); } catch (e) { }
            triggerReactionParticles(window.innerWidth / 2, window.innerHeight / 2, '🎉');
        } else if (res.status === 'draw') {
            state.scores.draws++;
            updateScoresUI();
        } else {
            g.turn = 'O';
        }
        renderXoxArcade();
        if (g.status === 'in_progress' && g.turn === 'O') {
            scheduleArcadeAiTurn();
        }
    }

    // --- CONNECT 4 ALPHA-BETA AI ENGINE ---
    function findC4DropRow(b, col) {
        for (let r = C4_ROWS - 1; r >= 0; r--) {
            if (b[r * C4_COLS + col] === 0) return r;
        }
        return -1;
    }

    function evalC4Board(b) {
        const dirs = [[0, 1], [1, 0], [1, 1], [-1, 1]];
        for (let r = 0; r < C4_ROWS; r++) {
            for (let c = 0; c < C4_COLS; c++) {
                const p = b[r * C4_COLS + c];
                if (!p) continue;
                for (const [dr, dc] of dirs) {
                    const cells = [r * C4_COLS + c];
                    for (let k = 1; k < 4; k++) {
                        const nr = r + dr * k;
                        const nc = c + dc * k;
                        if (nr < 0 || nr >= C4_ROWS || nc < 0 || nc >= C4_COLS) break;
                        if (b[nr * C4_COLS + nc] !== p) break;
                        cells.push(nr * C4_COLS + nc);
                    }
                    if (cells.length === 4) {
                        return { status: 'won', winner: p, winCells: cells };
                    }
                }
            }
        }
        if (b.every(v => v !== 0)) return { status: 'draw', winner: 0, winCells: [] };
        return { status: 'in_progress', winner: 0, winCells: [] };
    }

    function scoreC4Window(w) {
        let ai = 0, hu = 0, emp = 0;
        for (let i = 0; i < 4; i++) {
            if (w[i] === 2) ai++;
            else if (w[i] === 1) hu++;
            else emp++;
        }
        if (ai === 4) return 10000;
        if (hu === 4) return -10000;
        if (ai === 3 && emp === 1) return 12;
        if (ai === 2 && emp === 2) return 3;
        if (hu === 3 && emp === 1) return -14;
        if (hu === 2 && emp === 2) return -2;
        return 0;
    }

    function scoreC4Position(b) {
        let score = 0;
        for (let r = 0; r < C4_ROWS; r++) {
            if (b[r * C4_COLS + 3] === 2) score += 4;
            else if (b[r * C4_COLS + 3] === 1) score -= 4;
        }
        const dirs = [[0, 1], [1, 0], [1, 1], [-1, 1]];
        const win = [0, 0, 0, 0];
        for (let r = 0; r < C4_ROWS; r++) {
            for (let c = 0; c < C4_COLS; c++) {
                for (const [dr, dc] of dirs) {
                    const er = r + dr * 3;
                    const ec = c + dc * 3;
                    if (er < 0 || er >= C4_ROWS || ec < 0 || ec >= C4_COLS) continue;
                    for (let k = 0; k < 4; k++) win[k] = b[(r + dr * k) * C4_COLS + (c + dc * k)];
                    score += scoreC4Window(win);
                }
            }
        }
        return score;
    }

    function c4Minimax(b, depth, alpha, beta, isMax) {
        const ev = evalC4Board(b);
        if (ev.status === 'won') return ev.winner === 2 ? 100000 + depth : -100000 - depth;
        if (ev.status === 'draw') return 0;
        if (depth === 0) return scoreC4Position(b);

        if (isMax) {
            let value = -Infinity;
            for (const c of C4_ORDER) {
                const r = findC4DropRow(b, c);
                if (r === -1) continue;
                b[r * C4_COLS + c] = 2;
                value = Math.max(value, c4Minimax(b, depth - 1, alpha, beta, false));
                b[r * C4_COLS + c] = 0;
                alpha = Math.max(alpha, value);
                if (alpha >= beta) break;
            }
            return value;
        } else {
            let value = Infinity;
            for (const c of C4_ORDER) {
                const r = findC4DropRow(b, c);
                if (r === -1) continue;
                b[r * C4_COLS + c] = 1;
                value = Math.min(value, c4Minimax(b, depth - 1, alpha, beta, true));
                b[r * C4_COLS + c] = 0;
                beta = Math.min(beta, value);
                if (alpha >= beta) break;
            }
            return value;
        }
    }

    function pickC4Column(b, diff) {
        const validCols = C4_ORDER.filter(c => findC4DropRow(b, c) !== -1);
        if (validCols.length === 0) return -1;

        for (const c of validCols) {
            const r = findC4DropRow(b, c);
            b[r * C4_COLS + c] = 2;
            const win = evalC4Board(b).winner === 2;
            b[r * C4_COLS + c] = 0;
            if (win) return c;
        }

        if (diff !== 'easy') {
            for (const c of validCols) {
                const r = findC4DropRow(b, c);
                b[r * C4_COLS + c] = 1;
                const block = evalC4Board(b).winner === 1;
                b[r * C4_COLS + c] = 0;
                if (block) return c;
            }
        }

        if (diff === 'easy') {
            return validCols[Math.floor(Math.random() * validCols.length)];
        }

        const depth = diff === 'hard' ? 5 : 3;
        let bestScore = -Infinity;
        let bestCols = [];
        for (const c of validCols) {
            const r = findC4DropRow(b, c);
            b[r * C4_COLS + c] = 2;
            const sc = c4Minimax(b, depth - 1, -Infinity, Infinity, false);
            b[r * C4_COLS + c] = 0;
            if (sc > bestScore) {
                bestScore = sc;
                bestCols = [c];
            } else if (sc === bestScore) {
                bestCols.push(c);
            }
        }
        return bestCols[Math.floor(Math.random() * bestCols.length)];
    }

    function renderC4Arcade() {
        const grid = $('arcade-c4-grid');
        if (!grid) return;
        const g = state.c4;
        const c4Locked = state.aiThinking || g.turn !== 1 || g.status !== 'in_progress';
        grid.classList.toggle('is-locked', c4Locked);
        let html = '';
        for (let r = 0; r < C4_ROWS; r++) {
            for (let c = 0; c < C4_COLS; c++) {
                const idx = r * C4_COLS + c;
                const val = g.board[idx];
                const isWin = g.winCells.includes(idx);
                const discClass = val === 1 ? 'disc-you' : (val === 2 ? 'disc-ai' : '');
                const dropClass = idx === g.lastIdx ? 'just-dropped' : '';
                html += `<button class="arcade-c4-cell ${isWin ? 'winning-cell' : ''}" data-col="${c}" type="button" ${c4Locked ? 'disabled' : ''} aria-label="Column ${c + 1}"><span class="c4-disc ${discClass} ${dropClass}"></span></button>`;
            }
        }
        grid.innerHTML = html;

        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'c4') replay.classList.toggle('is-pulse', g.status !== 'in_progress');

        if (g.status === 'won') {
            setStatus(g.winner === 1 ? 'Win' : 'AI Win', g.winner === 1 ? 'win' : 'lose');
        } else if (g.status === 'draw') {
            setStatus('Draw', 'draw');
        } else if (state.aiThinking || g.turn === 2) {
            setStatus('●', 'thinking');
        } else {
            setStatus('●', 'you-dot');
        }
    }

    function resetC4Arcade(autoStart = true) {
        if (autoStart) clearPendingAi();
        const starter = state.humanFirst ? 1 : 2;
        state.c4 = { board: Array(C4_ROWS * C4_COLS).fill(0), turn: starter, status: 'in_progress', winner: 0, winCells: [], lastIdx: -1 };
        if (autoStart) {
            renderC4Arcade();
            if (starter === 2) scheduleArcadeAiTurn();
        }
    }

    function handleArcadeC4Tap(col) {
        if (state.aiThinking) return;
        const g = state.c4;
        if (g.status !== 'in_progress' || g.turn !== 1) return;
        const r = findC4DropRow(g.board, col);
        if (r === -1) {
            showToast('Column full', { type: 'game' });
            return;
        }
        const idx = r * C4_COLS + col;
        hapticFeedback('medium');
        playUiSound('pop');
        g.board[idx] = 1;
        g.lastIdx = idx;

        const res = evalC4Board(g.board);
        g.status = res.status;
        g.winner = res.winner;
        g.winCells = res.winCells;
        if (res.status === 'won') {
            state.scores.you++;
            updateScoresUI();
            try { playUiSound('celebrate'); } catch (e) { }
            triggerReactionParticles(window.innerWidth / 2, window.innerHeight / 2, '🏆');
        } else if (res.status === 'draw') {
            state.scores.draws++;
            updateScoresUI();
        } else {
            g.turn = 2;
        }
        renderC4Arcade();
        if (g.status === 'in_progress' && g.turn === 2) {
            scheduleArcadeAiTurn();
        }
    }

    // --- ROCK PAPER SCISSORS BEST OF 5 ---
    function pickRpsAiMove(diff) {
        const moves = ['rock', 'paper', 'scissors'];
        const hist = state.rps.history;
        if (diff === 'easy' || hist.length === 0) {
            return moves[Math.floor(Math.random() * 3)];
        }
        if (diff === 'medium') {
            if (hist.length >= 2 && hist[hist.length - 1] === hist[hist.length - 2] && Math.random() < 0.7) {
                return RPS_COUNTER[hist[hist.length - 1]];
            }
            return Math.random() < 0.45 ? RPS_COUNTER[hist[hist.length - 1]] : moves[Math.floor(Math.random() * 3)];
        }
        // Pro: Markov 1-step transition predictor over player move history
        const last = hist[hist.length - 1];
        const counts = { rock: 0, paper: 0, scissors: 0 };
        for (let i = 0; i < hist.length - 1; i++) {
            if (hist[i] === last) counts[hist[i + 1]]++;
        }
        let predicted = last;
        let maxCount = 0;
        for (const m of moves) {
            if (counts[m] > maxCount) {
                maxCount = counts[m];
                predicted = m;
            }
        }
        if (maxCount > 0 && Math.random() < 0.75) {
            return RPS_COUNTER[predicted];
        }
        return moves[Math.floor(Math.random() * 3)];
    }

    function renderRpsArcade() {
        const g = state.rps;
        const header = $('rps-match-header');
        const youEl = $('rps-you-pick');
        const aiEl = $('rps-ai-pick');
        const resEl = $('rps-round-result');
        if (header) {
            const youDots = [0, 1, 2].map(i => `<i class="${i < g.you ? 'on' : ''}"></i>`).join('');
            const aiDots = [0, 1, 2].map(i => `<i class="${i < g.ai ? 'on' : ''}"></i>`).join('');
            header.innerHTML = `<span class="rps-pip-group rps-pips-you">${youDots}</span><span class="rps-pip-sep" aria-hidden="true">·</span><span class="rps-pip-group rps-pips-ai">${aiDots}</span>`;
        }
        const tone = g.resultTone || '';
        if (youEl) {
            youEl.className = 'rps-pick-orb rps-orb-you' + (g.youPick ? '' : ' is-idle') + (tone === 'win' ? ' is-win' : (tone === 'lose' ? ' is-lose' : (tone === 'draw' ? ' is-draw' : '')));
            youEl.innerHTML = g.youPick && RPS_SVG[g.youPick] ? RPS_SVG[g.youPick] : `<span class="rps-idle-dot" aria-hidden="true"></span>`;
            if (g.pulse) {
                youEl.classList.remove('rps-pop');
                void youEl.offsetWidth;
                youEl.classList.add('rps-pop');
            }
        }
        if (aiEl) {
            aiEl.className = 'rps-pick-orb rps-orb-ai' + (g.aiPick ? '' : ' is-idle') + (tone === 'lose' ? ' is-win' : (tone === 'win' ? ' is-lose' : (tone === 'draw' ? ' is-draw' : '')));
            aiEl.innerHTML = g.aiPick && RPS_SVG[g.aiPick]
                ? RPS_SVG[g.aiPick]
                : `<svg class="rps-bot-mark" width="40" height="40" viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M12.5 20 L11 11.5 Q11.4 9.8 13.1 11 L19.2 15.6 Z" fill="currentColor"/><path d="M35.5 20 L37 11.5 Q36.6 9.8 34.9 11 L28.8 15.6 Z" fill="currentColor"/><rect x="9" y="15.5" width="30" height="22" rx="10" fill="currentColor"/><rect x="14.5" y="22" width="19" height="9" rx="4.5" fill="var(--bg-screen)"/><circle cx="20" cy="26.5" r="2" fill="currentColor"/><circle cx="28" cy="26.5" r="2" fill="currentColor"/></svg>`;
            if (g.pulse) {
                aiEl.classList.remove('rps-pop');
                void aiEl.offsetWidth;
                aiEl.classList.add('rps-pop');
            }
        }
        if (resEl) {
            resEl.textContent = g.resultText;
            resEl.className = 'rps-round-result' + (tone ? ` tone-${tone}` : '');
        }
        if (g.pulse) {
            g.pulse = 0;
        }
        document.querySelectorAll('.rps-choice-btn').forEach(btn => {
            btn.disabled = g.matchOver;
            btn.classList.toggle('is-picked', !!(g.youPick && btn.dataset.move === g.youPick));
        });
        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'rps') replay.classList.toggle('is-pulse', g.matchOver);
        if (g.matchOver) {
            setStatus(g.you > g.ai ? 'Win' : 'AI Win', g.you > g.ai ? 'win' : 'lose');
        } else {
            setStatus(`R${g.round}`, '');
        }
    }

    function resetRpsArcade(keepHistory = true, autoRender = true) {
        if (autoRender) clearPendingAi();
        const oldHist = keepHistory ? state.rps.history.slice(-20) : [];
        state.rps = {
            you: 0, ai: 0, ties: 0, round: 1, matchOver: false,
            history: oldHist, youPick: '', aiPick: '',
            resultText: '', resultTone: '', pulse: 0
        };
        if (autoRender) renderRpsArcade();
    }

    function handleRpsChoice(move) {
        const g = state.rps;
        if (g.matchOver || !RPS_EMOJI[move]) return;
        hapticFeedback('medium');
        const aiMove = pickRpsAiMove(state.difficulty);
        g.history.push(move);
        g.youPick = move;
        g.aiPick = aiMove;
        g.pulse = Date.now();

        if (move === aiMove) {
            g.ties++;
            g.resultText = 'Draw';
            g.resultTone = 'draw';
            try { playUiSound('pop'); } catch (e) { }
        } else if (RPS_BEATS[move] === aiMove) {
            g.you++;
            g.resultText = '+1';
            g.resultTone = 'win';
            try { playUiSound('pop'); } catch (e) { }
        } else {
            g.ai++;
            g.resultText = 'Bot +1';
            g.resultTone = 'lose';
        }

        if (g.you >= 3 || g.ai >= 3) {
            g.matchOver = true;
            if (g.you > g.ai) {
                state.scores.you++;
                try { playUiSound('celebrate'); } catch (e) { }
                triggerReactionParticles(window.innerWidth / 2, window.innerHeight / 2, '🏆');
            } else {
                state.scores.ai++;
            }
            updateScoresUI();
        } else {
            g.round++;
        }
        renderRpsArcade();
    }

    // --- SHARED AI TURN DISPATCHER ---
    function scheduleArcadeAiTurn() {
        const gen = state.generation;
        state.aiThinking = true;
        if (state.game === 'xox') renderXoxArcade();
        else if (state.game === 'c4') renderC4Arcade();

        state.aiTimer = setTimeout(() => {
            if (gen !== state.generation) return;
            state.aiTimer = null;
            state.aiThinking = false;

            if (state.game === 'xox' && state.xox.status === 'in_progress' && state.xox.turn === 'O') {
                const idx = pickXoxAiMove(state.xox.board, state.difficulty);
                if (idx !== -1) {
                    state.xox.board[idx] = 'O';
                    state.xox.lastIdx = idx;
                    const res = evalXox(state.xox.board);
                    state.xox.status = res.status;
                    state.xox.winner = res.winner;
                    state.xox.winLine = res.winLine;
                    if (res.status === 'won') {
                        state.scores.ai++;
                        updateScoresUI();
                    } else if (res.status === 'draw') {
                        state.scores.draws++;
                        updateScoresUI();
                    } else {
                        state.xox.turn = 'X';
                    }
                    try { playUiSound('pop'); } catch (e) { }
                }
                renderXoxArcade();
            } else if (state.game === 'c4' && state.c4.status === 'in_progress' && state.c4.turn === 2) {
                const col = pickC4Column(state.c4.board, state.difficulty);
                if (col !== -1) {
                    const r = findC4DropRow(state.c4.board, col);
                    if (r !== -1) {
                        const idx = r * C4_COLS + col;
                        state.c4.board[idx] = 2;
                        state.c4.lastIdx = idx;
                        const res = evalC4Board(state.c4.board);
                        state.c4.status = res.status;
                        state.c4.winner = res.winner;
                        state.c4.winCells = res.winCells;
                        if (res.status === 'won') {
                            state.scores.ai++;
                            updateScoresUI();
                        } else if (res.status === 'draw') {
                            state.scores.draws++;
                            updateScoresUI();
                        } else {
                            state.c4.turn = 1;
                        }
                        try { playUiSound('pop'); } catch (e) { }
                    }
                }
                renderC4Arcade();
            }
        }, 320);
    }

    // ==========================================
    // 4. KITTMATCH (4x4 Cat Sticker Memory Duel)
    // ==========================================
    function shuffleArr(arr) {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }

    function rememberMemCard(idx) {
        const prob = state.difficulty === 'easy' ? 0.25 : (state.difficulty === 'hard' ? 0.95 : 0.58);
        if (Math.random() > prob) return;
        const val = state.mem.deck[idx];
        if (!val) return;
        if (!state.mem.known[val]) state.mem.known[val] = [];
        if (!state.mem.known[val].includes(idx)) state.mem.known[val].push(idx);
    }

    function resetMemArcade(autoStart = true) {
        if (autoStart) clearPendingAi();
        const chosen = shuffleArr(MEM_STICKERS).slice(0, 8);
        state.mem = {
            deck: shuffleArr([...chosen, ...chosen]),
            flipped: [],
            matched: {},
            known: {},
            turn: state.humanFirst ? 'you' : 'ai',
            you: 0,
            ai: 0,
            locked: !state.humanFirst,
            status: 'in_progress',
            timers: []
        };
        if (autoStart) {
            const replay = $('play-ai-new-round-btn');
            if (replay) replay.classList.remove('is-pulse');
            renderMemArcade();
            if (state.mem.turn === 'ai') scheduleMemAi();
        }
    }

    function renderMemArcade() {
        const grid = $('arcade-mem-grid');
        if (!grid) return;
        if (!state.mem.deck.length) { resetMemArcade(true); return; }
        const py = $('mem-pairs-you');
        const pa = $('mem-pairs-ai');
        if (py) py.textContent = String(state.mem.you);
        if (pa) pa.textContent = String(state.mem.ai);

        const m = state.mem;
        const boardLocked = m.status !== 'in_progress' || m.locked || m.turn !== 'you' || m.flipped.length >= 2;
        grid.classList.toggle('is-locked', boardLocked);

        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'mem') replay.classList.toggle('is-pulse', m.status === 'over');

        if (m.status === 'over') {
            if (m.you > m.ai) setStatus('Win', 'win');
            else if (m.ai > m.you) setStatus('Bot', 'loss');
            else setStatus('Draw', 'draw');
        } else {
            setStatus(m.turn === 'you' ? 'You' : 'Bot', m.turn === 'you' ? '' : 'ai');
        }

        const catBackSvg = '<svg width="24" height="24" viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M12.5 21 L11 11.5 Q11.4 9.8 13.1 11 L19.2 15.8 Z" fill="currentColor"/><path d="M35.5 21 L37 11.5 Q36.6 9.8 34.9 11 L28.8 15.8 Z" fill="currentColor"/><rect x="9" y="16" width="30" height="22" rx="10" fill="currentColor"/></svg>';
        const deckKey = m.deck.join('|');
        if (grid.dataset.deckKey !== deckKey || grid.children.length !== m.deck.length) {
            grid.dataset.deckKey = deckKey;
            grid.innerHTML = m.deck.map((src, idx) => {
                const label = src.replace(/^.*\//, '').replace('.png', '').replace('cat-', '');
                return `<button class="mem-card" data-idx="${idx}" type="button" aria-label="Card ${idx + 1}"><span class="mem-card-face mem-card-back">${catBackSvg}</span><span class="mem-card-face mem-card-front"><img src="${src}" alt="${label}" loading="eager" draggable="false"></span></button>`;
            }).join('');
        }
        // In-place class + disabled updates so 3D rotateY flips animate smoothly & bot turn blocks all taps
        Array.from(grid.children).forEach((btn, idx) => {
            const owner = m.matched[idx] || '';
            const isFlipped = m.flipped.includes(idx);
            const label = m.deck[idx].replace(/^.*\//, '').replace('.png', '').replace('cat-', '');
            btn.classList.toggle('is-flipped', isFlipped);
            btn.classList.toggle('is-matched', !!owner);
            btn.classList.toggle('matched-you', owner === 'you');
            btn.classList.toggle('matched-ai', owner === 'ai');
            btn.disabled = boardLocked || !!owner || isFlipped;
            btn.setAttribute('aria-label', owner || isFlipped ? label : `Card ${idx + 1}`);
        });
    }

    function resolveMemPair() {
        const m = state.mem;
        const [a, b] = m.flipped;
        if (a === undefined || b === undefined) return;
        const isMatch = m.deck[a] === m.deck[b];
        const gen = state.generation;
        if (isMatch) {
            m.matched[a] = m.turn;
            m.matched[b] = m.turn;
            if (m.turn === 'you') m.you++;
            else m.ai++;
            m.flipped = [];
            try { playUiSound('pop'); hapticFeedback('light'); } catch (e) { }
            const done = Object.keys(m.matched).length === m.deck.length;
            if (done) {
                m.status = 'over';
                m.locked = false;
                if (m.you > m.ai) { state.scores.you++; try { playUiSound('celebrate'); } catch (e) { } showToast('You won', { type: 'success' }); }
                else if (m.ai > m.you) { state.scores.ai++; showToast('KittBot won', { type: 'game' }); }
                else { state.scores.draws++; showToast('Draw', { type: 'game' }); }
                updateScoresUI();
                const replay = $('play-ai-new-round-btn');
                if (replay) replay.classList.add('is-pulse');
                renderMemArcade();
                return;
            }
            m.locked = false;
            renderMemArcade();
            if (m.turn === 'ai') scheduleMemAi();
        } else {
            m.locked = true;
            renderMemArcade();
            const t = setTimeout(() => {
                if (gen !== state.generation) return;
                m.flipped = [];
                m.turn = m.turn === 'you' ? 'ai' : 'you';
                m.locked = false;
                renderMemArcade();
                if (m.turn === 'ai') scheduleMemAi();
            }, 720);
            m.timers.push(t);
        }
    }

    function handleMemTap(idx) {
        const m = state.mem;
        if (state.game !== 'mem' || m.status !== 'in_progress' || m.locked || m.turn !== 'you') return;
        if (m.flipped.length >= 2 || m.matched[idx] || m.flipped.includes(idx)) return;
        try { playUiSound('tap'); hapticFeedback('light'); } catch (e) { }
        m.flipped.push(idx);
        rememberMemCard(idx);
        if (m.flipped.length === 2) {
            m.locked = true;
            renderMemArcade();
            const gen = state.generation;
            const t = setTimeout(() => {
                if (gen !== state.generation) return;
                resolveMemPair();
            }, 260);
            m.timers.push(t);
        } else {
            renderMemArcade();
        }
    }

    function scheduleMemAi() {
        const m = state.mem;
        if (m.status !== 'in_progress' || m.turn !== 'ai') return;
        m.locked = true;
        m.flipped = [];
        renderMemArcade();
        const gen = state.generation;
        const avail = [];
        for (let i = 0; i < m.deck.length; i++) if (!m.matched[i]) avail.push(i);
        if (avail.length < 2) { m.locked = false; renderMemArcade(); return; }

        let pick1 = -1, pick2 = -1;
        // 1. Check known unmatched pair
        for (const val of Object.keys(m.known)) {
            const idxs = (m.known[val] || []).filter(i => !m.matched[i]);
            if (idxs.length >= 2 && idxs[0] !== idxs[1]) { pick1 = idxs[0]; pick2 = idxs[1]; break; }
        }
        // 2. Otherwise pick unknown card first
        if (pick1 === -1) {
            const unknown = avail.filter(i => !(m.known[m.deck[i]] || []).includes(i));
            const pool = unknown.length ? unknown : avail;
            pick1 = pool[Math.floor(Math.random() * pool.length)];
        }
        const t1 = setTimeout(() => {
            if (gen !== state.generation || state.game !== 'mem') return;
            m.flipped = [pick1];
            rememberMemCard(pick1);
            renderMemArcade();
            if (pick2 === -1 || pick2 === pick1) {
                const twins = (m.known[m.deck[pick1]] || []).filter(i => i !== pick1 && !m.matched[i]);
                if (twins.length) pick2 = twins[0];
                else {
                    const rest = avail.filter(i => i !== pick1);
                    pick2 = rest[Math.floor(Math.random() * rest.length)];
                }
            }
            const t2 = setTimeout(() => {
                if (gen !== state.generation || state.game !== 'mem') return;
                m.flipped = [pick1, pick2];
                rememberMemCard(pick2);
                renderMemArcade();
                const t3 = setTimeout(() => {
                    if (gen !== state.generation || state.game !== 'mem') return;
                    resolveMemPair();
                }, 420);
                m.timers.push(t3);
            }, 460);
            m.timers.push(t2);
        }, 420);
        m.timers.push(t1);
    }

    // ==========================================
    // 5. 2048 (Zen Theme-Matched Slide Puzzle)
    // ==========================================
    function spawn2048Tile(g) {
        const empties = [];
        for (let i = 0; i < 16; i++) if (g.board[i] === 0) empties.push(i);
        if (!empties.length) return -1;
        const idx = empties[Math.floor(Math.random() * empties.length)];
        g.board[idx] = Math.random() < 0.9 ? 2 : 4;
        return idx;
    }

    function has2048Moves(b) {
        for (let i = 0; i < 16; i++) {
            if (b[i] === 0) return true;
            const r = Math.floor(i / 4), c = i % 4;
            if (c < 3 && b[i] === b[i + 1]) return true;
            if (r < 3 && b[i] === b[i + 4]) return true;
        }
        return false;
    }

    function reset2048Arcade() {
        const g = state.g2048;
        g.board = Array(16).fill(0);
        g.score = 0;
        g.prevBoard = null;
        g.prevScore = 0;
        g.mergedSet = new Set();
        g.wonShown = false;
        g.over = false;
        spawn2048Tile(g);
        g.newIdx = spawn2048Tile(g);
        const replay = $('play-ai-new-round-btn');
        if (replay) replay.classList.remove('is-pulse');
        render2048Arcade();
    }

    function slide2048Line(line) {
        const vals = line.filter(v => v !== 0);
        const out = [];
        const mergedPos = [];
        let gained = 0;
        for (let i = 0; i < vals.length; i++) {
            if (i + 1 < vals.length && vals[i] === vals[i + 1]) {
                const v = vals[i] * 2;
                out.push(v);
                mergedPos.push(out.length - 1);
                gained += v;
                i++;
            } else {
                out.push(vals[i]);
            }
        }
        while (out.length < 4) out.push(0);
        return { out, mergedPos, gained };
    }

    function move2048(dir) {
        const g = state.g2048;
        if (g.over) return;
        const before = g.board.slice();
        const prevScore = g.score;
        const next = g.board.slice();
        const mergedSet = new Set();
        let gained = 0;
        let changed = false;

        for (let i = 0; i < 4; i++) {
            let idxs;
            if (dir === 'left') idxs = [i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3];
            else if (dir === 'right') idxs = [i * 4 + 3, i * 4 + 2, i * 4 + 1, i * 4];
            else if (dir === 'up') idxs = [i, i + 4, i + 8, i + 12];
            else idxs = [i + 12, i + 8, i + 4, i];

            const line = idxs.map(k => before[k]);
            const res = slide2048Line(line);
            gained += res.gained;
            res.mergedPos.forEach(p => mergedSet.add(idxs[p]));
            for (let k = 0; k < 4; k++) {
                if (next[idxs[k]] !== res.out[k]) changed = true;
                next[idxs[k]] = res.out[k];
            }
        }
        if (!changed) return;

        g.prevBoard = before;
        g.prevScore = prevScore;
        g.board = next;
        g.score += gained;
        g.mergedSet = mergedSet;
        if (g.score > g.best) {
            g.best = g.score;
            saveBest(BEST_2048_KEY, g.best);
        if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('2048', g.best);
        }
        if (gained > 0) {
            const scoreEl = $('pai-solo-score');
            if (scoreEl && scoreEl.parentElement) {
                const pop = document.createElement('span');
                pop.className = 'pai-score-delta';
                pop.textContent = `+${gained}`;
                scoreEl.parentElement.appendChild(pop);
                setTimeout(() => pop.remove(), 620);
            }
        }
        g.newIdx = spawn2048Tile(g);
        try {
            if (gained > 0) playUiSound('pop');
            hapticFeedback('light');
        } catch (e) { }

        if (!g.wonShown && g.board.some(v => v >= 2048)) {
            g.wonShown = true;
            try { playUiSound('celebrate'); } catch (e) { }
            showToast('2048!', { type: 'success' });
        }
        if (!has2048Moves(g.board)) {
            g.over = true;
            const replay = $('play-ai-new-round-btn');
            if (replay) replay.classList.add('is-pulse');
            showToast('Game over', { type: 'game' });
        }
        render2048Arcade();
    }

    function undo2048() {
        const g = state.g2048;
        if (!g.prevBoard) return;
        g.board = g.prevBoard;
        g.score = g.prevScore;
        g.prevBoard = null;
        g.over = false;
        g.newIdx = -1;
        g.mergedSet = new Set();
        const replay = $('play-ai-new-round-btn');
        if (replay) replay.classList.remove('is-pulse');
        try { playUiSound('tap'); hapticFeedback('light'); } catch (e) { }
        render2048Arcade();
    }

    function render2048Arcade() {
        const grid = $('arcade-2048-grid');
        if (!grid) return;
        const g = state.g2048;
        if (g.board.every(v => v === 0)) { reset2048Arcade(); return; }
        const undoBtn = $('play-ai-undo-btn');
        if (undoBtn) undoBtn.disabled = !g.prevBoard;
        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === '2048') replay.classList.toggle('is-pulse', g.over);
        setStatus(g.over ? 'Over' : '2048', g.over ? 'loss' : '');
        updateScoresUI();

        grid.innerHTML = g.board.map((v, idx) => {
            if (!v) return '<div class="g2048-cell"></div>';
            const cls = ['g2048-cell', v >= 2048 ? 'g2048-vhi' : `g2048-v${v}`];
            if (v >= 10000) cls.push('len-5');
            else if (v >= 1000) cls.push('len-4');
            else if (v >= 100) cls.push('len-3');
            if (idx === g.newIdx) cls.push('is-new');
            else if (g.mergedSet && g.mergedSet.has(idx)) cls.push('is-merged');
            return `<div class="${cls.join(' ')}">${v}</div>`;
        }).join('');
    }

    // ==========================================
    // 6. PULSE (Harmonic 4-Pad Sequence Memory)
    // ==========================================
    function playSimTone(padIdx, durationMs = 280, isError = false) {
        if (toggleSoundEffects && !toggleSoundEffects.checked) return;
        try {
            if (!audioCtx) {
                const AudioContextClass = window.AudioContext || window.webkitAudioContext;
                if (AudioContextClass) audioCtx = new AudioContextClass();
            }
            if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => { });
            if (!audioCtx) return;
            const now = audioCtx.currentTime;
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = isError ? 'sawtooth' : 'triangle';
            osc.frequency.setValueAtTime(isError ? 175 : (SIM_FREQS[padIdx] || 523.25), now);
            const dur = durationMs / 1000;
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.linearRampToValueAtTime(isError ? 0.1 : 0.14, now + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
            osc.start(now);
            osc.stop(now + dur + 0.02);
        } catch (e) { }
    }

    function flashSimPad(padIdx, ms = 260) {
        const pad = document.querySelector(`.sim-pad[data-pad="${padIdx}"]`);
        if (!pad) return;
        pad.classList.add('is-lit');
        playSimTone(padIdx, ms);
        const t = setTimeout(() => pad.classList.remove('is-lit'), ms);
        state.sim.timers.push(t);
    }

    function renderSimUI() {
        const s = state.sim;
        const playIcon = $('sim-play-icon');
        const badge = $('sim-level-badge');
        const simGrid = $('arcade-sim-grid');
        const showPlay = s.phase === 'idle' || s.phase === 'over';
        if (playIcon) playIcon.classList.toggle('hidden', !showPlay);
        if (badge) {
            badge.classList.toggle('hidden', showPlay);
            badge.textContent = String(Math.max(1, s.level));
        }
        if (simGrid) simGrid.classList.toggle('is-locked', s.phase === 'playing' || s.phase === 'over');
        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'sim') replay.classList.toggle('is-pulse', s.phase === 'over');
        if (s.phase === 'idle') setStatus('Play', '');
        else if (s.phase === 'playing') setStatus('Watch', 'ai');
        else if (s.phase === 'input') setStatus('Go', 'win');
        else setStatus('Over', 'loss');
        updateScoresUI();
    }

    function resetSimArcade() {
        clearPendingAi();
        state.sim.seq = [];
        state.sim.inputIdx = 0;
        state.sim.level = 0;
        state.sim.phase = 'idle';
        document.querySelectorAll('.sim-pad').forEach(p => p.classList.remove('is-lit'));
        const grid = $('arcade-sim-grid');
        if (grid) grid.classList.remove('is-error');
        const replay = $('play-ai-new-round-btn');
        if (replay) replay.classList.remove('is-pulse');
        renderSimUI();
    }

    function startSimGame() {
        resetSimArcade();
        state.sim.level = 1;
        state.sim.seq = [Math.floor(Math.random() * 4)];
        playSimSequence();
    }

    function playSimSequence() {
        const s = state.sim;
        s.phase = 'playing';
        s.inputIdx = 0;
        renderSimUI();
        const gen = state.generation;
        const lvlBoost = Math.max(0, s.level - 3);
        const litMs = Math.max(200, (state.difficulty === 'easy' ? 540 : (state.difficulty === 'hard' ? 270 : 400)) - lvlBoost * 10);
        const gapMs = Math.max(85, (state.difficulty === 'easy' ? 210 : (state.difficulty === 'hard' ? 110 : 155)) - lvlBoost * 6);
        const step = litMs + gapMs;

        s.seq.forEach((pad, i) => {
            const t = setTimeout(() => {
                if (gen !== state.generation) return;
                flashSimPad(pad, litMs);
            }, 260 + i * step);
            s.timers.push(t);
        });
        const doneT = setTimeout(() => {
            if (gen !== state.generation) return;
            s.phase = 'input';
            renderSimUI();
        }, 260 + s.seq.length * step + 80);
        s.timers.push(doneT);
    }

    function handleSimPadTap(padIdx) {
        const s = state.sim;
        if (state.game !== 'sim') return;
        if (s.phase === 'idle') {
            startSimGame();
            return;
        }
        if (s.phase !== 'input') return;
        flashSimPad(padIdx, 200);
        try { hapticFeedback('light'); } catch (e) { }

        if (padIdx !== s.seq[s.inputIdx]) {
            s.phase = 'over';
            playSimTone(padIdx, 360, true);
            const grid = $('arcade-sim-grid');
            if (grid) {
                grid.classList.remove('is-error');
                void grid.offsetWidth;
                grid.classList.add('is-error');
            }
            const replay = $('play-ai-new-round-btn');
            if (replay) replay.classList.add('is-pulse');
            try { hapticFeedback('heavy'); } catch (e) { }
            showToast(`Level ${s.level}`, { type: 'game' });
            renderSimUI();
            return;
        }

        s.inputIdx++;
        if (s.inputIdx >= s.seq.length) {
            if (s.level > s.best) {
                s.best = s.level;
                saveBest(BEST_SIM_KEY, s.best);
        if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('sim', s.best);
            }
            s.level++;
            s.seq.push(Math.floor(Math.random() * 4));
            s.phase = 'playing';
            renderSimUI();
            const gen = state.generation;
            const t = setTimeout(() => {
                if (gen !== state.generation) return;
                playSimSequence();
            }, 560);
            s.timers.push(t);
        }
    }

    // ==========================================
    // 7. SNAKE (Minimal Theme-Matched Canvas)
    // ==========================================
    function spawnSnakeFood() {
        const occ = new Set(state.snk.body.map(p => `${p.x},${p.y}`));
        const empties = [];
        for (let y = 0; y < SNK_SIZE; y++) {
            for (let x = 0; x < SNK_SIZE; x++) {
                if (!occ.has(`${x},${y}`)) empties.push({ x, y });
            }
        }
        return empties.length ? empties[Math.floor(Math.random() * empties.length)] : { x: 0, y: 0 };
    }

    function drawSnake() {
        const canvas = $('arcade-snk-canvas');
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const size = 288;
        if (canvas.width !== size * dpr) {
            canvas.width = size * dpr;
            canvas.height = size * dpr;
        }
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size, size);

        const styles = getComputedStyle(document.documentElement);
        const accent = (styles.getPropertyValue('--accent') || '#10b981').trim() || '#10b981';
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        const isPink = document.documentElement.getAttribute('data-theme') === 'pink';
        const headColor = isDark ? '#ffffff' : accent;
        const bodyColor = isDark ? 'rgba(255,255,255,0.72)' : accent;
        const dotColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)';
        const foodColor = isDark ? '#34d399' : (isPink ? '#10b981' : '#f43f5e');
        const foodHalo = isDark ? 'rgba(52,211,153,0.2)' : (isPink ? 'rgba(16,185,129,0.2)' : 'rgba(244,63,94,0.18)');
        const cell = size / SNK_SIZE;

        // Subtle recessed guide dots
        ctx.fillStyle = dotColor;
        for (let y = 0; y < SNK_SIZE; y++) {
            for (let x = 0; x < SNK_SIZE; x++) {
                ctx.beginPath();
                ctx.arc((x + 0.5) * cell, (y + 0.5) * cell, 1.5, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Food orb with soft ring
        const f = state.snk.food;
        const fx = (f.x + 0.5) * cell;
        const fy = (f.y + 0.5) * cell;
        ctx.fillStyle = foodHalo;
        ctx.beginPath();
        ctx.arc(fx, fy, cell * 0.44, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = foodColor;
        ctx.beginPath();
        ctx.arc(fx, fy, cell * 0.28, 0, Math.PI * 2);
        ctx.fill();

        // Optional golden bonus berry (+3 pts)
        const bn = state.snk.bonus;
        if (bn && bn.expiresAt > Date.now()) {
            const bx = (bn.x + 0.5) * cell;
            const by = (bn.y + 0.5) * cell;
            const pulse = 0.4 + 0.1 * Math.sin(Date.now() / 110);
            ctx.fillStyle = 'rgba(245, 158, 11, 0.26)';
            ctx.beginPath();
            ctx.arc(bx, by, cell * pulse, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#f59e0b';
            ctx.beginPath();
            ctx.arc(bx, by, cell * 0.3, 0, Math.PI * 2);
            ctx.fill();
        }

        // Subtle eat-pop ripple
        if (state.snk.pop && state.snk.pop.alpha > 0.04) {
            const pop = state.snk.pop;
            ctx.strokeStyle = pop.color || foodColor;
            ctx.globalAlpha = pop.alpha;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc((pop.x + 0.5) * cell, (pop.y + 0.5) * cell, pop.r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
            pop.r += 3.2;
            pop.alpha *= 0.68;
        }

        // Body segments (taper slightly toward tail)
        const b = state.snk.body;
        for (let i = b.length - 1; i >= 0; i--) {
            const p = b[i];
            const isHead = i === 0;
            const shrink = isHead ? 0.1 : Math.min(0.28, 0.12 + (i / Math.max(8, b.length)) * 0.14);
            const pad = cell * shrink;
            const w = cell - pad * 2;
            ctx.fillStyle = isHead ? headColor : bodyColor;
            ctx.globalAlpha = isHead ? 1 : Math.max(0.45, 0.92 - (i / Math.max(10, b.length)) * 0.4);
            const r = w * 0.42;
            const px = p.x * cell + pad;
            const py = p.y * cell + pad;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(px, py, w, w, r);
            else ctx.rect(px, py, w, w);
            ctx.fill();

            if (isHead) {
                ctx.globalAlpha = 1;
                ctx.fillStyle = isDark ? '#09090b' : '#ffffff';
                const d = state.snk.dir;
                const ex1 = (p.x + 0.5) * cell + d.x * 3.8 - d.y * 3.4;
                const ey1 = (p.y + 0.5) * cell + d.y * 3.8 + d.x * 3.4;
                const ex2 = (p.x + 0.5) * cell + d.x * 3.8 + d.y * 3.4;
                const ey2 = (p.y + 0.5) * cell + d.y * 3.8 - d.x * 3.4;
                ctx.beginPath();
                ctx.arc(ex1, ey1, 1.8, 0, Math.PI * 2);
                ctx.arc(ex2, ey2, 1.8, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;
    }

    function resetSnakeArcade() {
        if (state.snk.loop) { clearTimeout(state.snk.loop); clearInterval(state.snk.loop); state.snk.loop = null; }
        state.snk.body = [{ x: 6, y: 6 }, { x: 5, y: 6 }, { x: 4, y: 6 }];
        state.snk.dir = { x: 1, y: 0 };
        state.snk.queue = [];
        state.snk.score = 0;
        state.snk.phase = 'idle';
        state.snk.bonus = null;
        state.snk.pop = null;
        state.snk.food = spawnSnakeFood();
        const btn = $('snk-start-btn');
        if (btn) btn.classList.remove('hidden');
        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'snk') replay.classList.remove('is-pulse');
        setStatus('Play', '');
        updateScoresUI();
        drawSnake();
    }

    function scheduleNextSnakeTick() {
        const s = state.snk;
        if (s.loop) { clearTimeout(s.loop); s.loop = null; }
        if (s.phase !== 'playing') return;
        const base = state.difficulty === 'easy' ? 195 : (state.difficulty === 'hard' ? 95 : 140);
        const speedBoost = Math.min(48, Math.floor(s.score / 4) * 7);
        const delay = Math.max(68, base - speedBoost);
        s.loop = setTimeout(stepSnake, delay);
    }

    function queueSnakeDir(dx, dy) {
        const s = state.snk;
        const last = s.queue.length ? s.queue[s.queue.length - 1] : s.dir;
        if (last.x === -dx && last.y === -dy) return;
        if (last.x === dx && last.y === dy) return;
        if (s.queue.length < 2) s.queue.push({ x: dx, y: dy });
        if (s.phase === 'idle') startSnakeGame();
    }

    function stepSnake() {
        const s = state.snk;
        if (s.phase !== 'playing') return;
        // Auto-pause silently if user navigated away from Play AI so Snake never crashes in the background
        const rls = $('room-list-screen');
        const panel = $('play-ai-panel');
        if (!rls || rls.classList.contains('hidden') || !panel || panel.classList.contains('hidden') || state.game !== 'snk') {
            if (s.loop) { clearTimeout(s.loop); clearInterval(s.loop); s.loop = null; }
            s.phase = 'idle';
            const btn = $('snk-start-btn');
            if (btn) btn.classList.remove('hidden');
            return;
        }
        if (s.bonus && s.bonus.expiresAt <= Date.now()) s.bonus = null;
        if (s.queue.length) s.dir = s.queue.shift();
        let nx = s.body[0].x + s.dir.x;
        let ny = s.body[0].y + s.dir.y;

        if (state.difficulty === 'easy') {
            nx = (nx + SNK_SIZE) % SNK_SIZE;
            ny = (ny + SNK_SIZE) % SNK_SIZE;
        } else if (nx < 0 || nx >= SNK_SIZE || ny < 0 || ny >= SNK_SIZE) {
            endSnakeGame();
            return;
        }

        const ate = nx === s.food.x && ny === s.food.y;
        const ateBonus = !!(s.bonus && s.bonus.expiresAt > Date.now() && nx === s.bonus.x && ny === s.bonus.y);
        const checkLen = (ate || ateBonus) ? s.body.length : s.body.length - 1;
        for (let i = 0; i < checkLen; i++) {
            if (s.body[i].x === nx && s.body[i].y === ny) {
                endSnakeGame();
                return;
            }
        }
        s.body.unshift({ x: nx, y: ny });
        if (ate || ateBonus) {
            s.score += ateBonus ? 3 : 1;
            s.pop = { x: nx, y: ny, r: 8, alpha: 0.9, color: ateBonus ? '#f59e0b' : '' };
            if (ateBonus) s.bonus = null;
            if (s.score > s.best) {
                s.best = s.score;
                saveBest(BEST_SNK_KEY, s.best);
                if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('snk', s.best);
            }
            if (s.body.length >= SNK_SIZE * SNK_SIZE) {
                drawSnake();
                endSnakeGame(true);
                return;
            }
            if (ate) {
                s.food = spawnSnakeFood();
                if (!s.bonus && s.score >= 4 && Math.random() < 0.25) {
                    const bf = spawnSnakeFood();
                    if (bf.x !== s.food.x || bf.y !== s.food.y) {
                        s.bonus = { x: bf.x, y: bf.y, expiresAt: Date.now() + 6000 };
                    }
                }
            }
            try { playUiSound(ateBonus ? 'celebrate' : 'pop'); hapticFeedback(ateBonus ? 'medium' : 'light'); } catch (e) { }
            updateScoresUI();
        } else {
            s.body.pop();
        }
        drawSnake();
        scheduleNextSnakeTick();
    }

    function endSnakeGame(won = false) {
        const s = state.snk;
        if (s.loop) { clearTimeout(s.loop); clearInterval(s.loop); s.loop = null; }
        s.phase = won ? 'won' : 'over';
        const btn = $('snk-start-btn');
        if (btn) btn.classList.remove('hidden');
        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'snk') replay.classList.add('is-pulse');
        setStatus(won ? 'Win' : 'Over', won ? 'win' : 'loss');
        try { if (won) playUiSound('celebrate'); hapticFeedback('heavy'); } catch (e) { }
        showToast(won ? `Perfect ${s.score}!` : `Score ${s.score}`, { type: won ? 'success' : 'game' });
        updateScoresUI();
    }

    function startSnakeGame() {
        resetSnakeArcade();
        state.snk.phase = 'playing';
        const btn = $('snk-start-btn');
        if (btn) btn.classList.add('hidden');
        setStatus('Go', 'win');
        scheduleNextSnakeTick();
    }

    // ==========================================
    // 8. MINES (Clean 7x7 Minimal Minesweeper)
    // ==========================================
    function minNeighbors(idx) {
        const r = Math.floor(idx / MIN_SIZE), c = idx % MIN_SIZE;
        const out = [];
        for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
                if (!dr && !dc) continue;
                const nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < MIN_SIZE && nc >= 0 && nc < MIN_SIZE) out.push(nr * MIN_SIZE + nc);
            }
        }
        return out;
    }

    function minesTargetCount() {
        return state.difficulty === 'easy' ? 6 : (state.difficulty === 'hard' ? 13 : 9);
    }

    function placeMines(safeIdx) {
        const m = state.min;
        const banned = new Set([safeIdx, ...minNeighbors(safeIdx)]);
        const pool = [];
        for (let i = 0; i < MIN_SIZE * MIN_SIZE; i++) if (!banned.has(i)) pool.push(i);
        const shuffled = shuffleArr(pool);
        m.mines = new Set(shuffled.slice(0, m.total));
        m.counts = Array(MIN_SIZE * MIN_SIZE).fill(0);
        for (let i = 0; i < MIN_SIZE * MIN_SIZE; i++) {
            if (m.mines.has(i)) continue;
            m.counts[i] = minNeighbors(i).filter(n => m.mines.has(n)).length;
        }
    }

    function resetMinesArcade() {
        const m = state.min;
        if (m.timer) { clearInterval(m.timer); m.timer = null; }
        m.mines = new Set();
        m.open = new Set();
        m.flags = new Set();
        m.counts = Array(MIN_SIZE * MIN_SIZE).fill(0);
        m.total = minesTargetCount();
        m.flagMode = false;
        m.started = false;
        m.phase = 'idle';
        m.secs = 0;
        m.boomIdx = -1;
        const flagBtn = $('play-ai-flag-btn');
        if (flagBtn) flagBtn.classList.remove('is-active');
        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'min') replay.classList.remove('is-pulse');
        renderMinesArcade();
    }

    function renderMinesArcade() {
        const grid = $('arcade-min-grid');
        if (!grid) return;
        const m = state.min;
        const flagSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
        const mineSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4.8" fill="currentColor"/><line x1="12" y1="3" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="21"/><line x1="3" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="21" y2="12"/></svg>';

        let html = '';
        for (let i = 0; i < MIN_SIZE * MIN_SIZE; i++) {
            const isOpen = m.open.has(i);
            const isFlag = m.flags.has(i);
            const isMine = m.mines.has(i);
            const cls = ['min-cell'];
            let inner = '';
            if (isOpen) {
                cls.push('is-open');
                if (isMine) { cls.push('is-boom'); inner = mineSvg; }
                else if (m.counts[i] > 0) { cls.push(`min-n${m.counts[i]}`); inner = String(m.counts[i]); }
                if (m.phase === 'won' && !isMine) cls.push('is-win-glow');
            } else if (m.phase === 'lost' && isMine) {
                cls.push('is-open');
                if (i === m.boomIdx) cls.push('is-boom');
                inner = mineSvg;
            } else if (isFlag || (m.phase === 'won' && isMine)) {
                cls.push('is-flag');
                if (m.phase === 'won') cls.push('is-win-flag');
                inner = flagSvg;
            }
            const dis = (m.phase === 'won' || m.phase === 'lost' || (isOpen && m.counts[i] === 0));
            html += `<button class="${cls.join(' ')}" data-idx="${i}" type="button" ${dis ? 'disabled' : ''} aria-label="Cell ${i + 1}">${inner}</button>`;
        }
        grid.innerHTML = html;

        const left = m.total - m.flags.size;
        if (m.phase === 'won') setStatus('Win', 'win');
        else if (m.phase === 'lost') setStatus('Over', 'loss');
        else setStatus(String(left), m.flagMode ? 'ai' : '');

        const replay = $('play-ai-new-round-btn');
        if (replay && state.game === 'min') replay.classList.toggle('is-pulse', m.phase === 'won' || m.phase === 'lost');
        updateScoresUI();
    }

    function revealMinCell(idx) {
        const m = state.min;
        if (m.phase === 'won' || m.phase === 'lost' || m.open.has(idx) || m.flags.has(idx)) return;
        if (!m.started) {
            m.started = true;
            m.phase = 'playing';
            placeMines(idx);
            m.timer = setInterval(() => {
                if (state.min.phase !== 'playing') return;
                state.min.secs++;
                if (state.game === 'min') updateScoresUI();
            }, 1000);
        }
        if (m.mines.has(idx)) {
            m.phase = 'lost';
            m.boomIdx = idx;
            m.open.add(idx);
            if (m.timer) { clearInterval(m.timer); m.timer = null; }
            try { hapticFeedback('heavy'); } catch (e) { }
            showToast('Boom', { type: 'error' });
            renderMinesArcade();
            return;
        }
        // BFS flood fill for zeros
        const stack = [idx];
        while (stack.length) {
            const cur = stack.pop();
            if (m.open.has(cur) || m.flags.has(cur)) continue;
            m.open.add(cur);
            if (m.counts[cur] === 0) {
                minNeighbors(cur).forEach(n => {
                    if (!m.open.has(n) && !m.mines.has(n)) stack.push(n);
                });
            }
        }
        try { playUiSound('tap'); hapticFeedback('light'); } catch (e) { }
        if (m.open.size === MIN_SIZE * MIN_SIZE - m.total) {
            m.phase = 'won';
            if (m.timer) { clearInterval(m.timer); m.timer = null; }
            const t = Math.max(1, m.secs);
            if (m.best === 0 || t < m.best) {
                m.best = t;
                saveBest(BEST_MIN_KEY, t);
        if (typeof window.__submitArcadeScore === 'function') window.__submitArcadeScore('min', t);
            }
            try { playUiSound('celebrate'); } catch (e) { }
            showToast(`Cleared in ${t}s`, { type: 'success' });
        }
        renderMinesArcade();
    }

    function chordMinCell(idx) {
        const m = state.min;
        if (m.phase !== 'playing' || !m.open.has(idx) || m.counts[idx] <= 0) return;
        const neigh = minNeighbors(idx);
        const flagged = neigh.filter(n => m.flags.has(n)).length;
        if (flagged !== m.counts[idx]) return;
        neigh.forEach(n => {
            if (!m.open.has(n) && !m.flags.has(n) && m.phase === 'playing') revealMinCell(n);
        });
    }

    function toggleMinFlag(idx) {
        const m = state.min;
        if (m.phase === 'won' || m.phase === 'lost' || m.open.has(idx)) return;
        if (m.flags.has(idx)) m.flags.delete(idx);
        else m.flags.add(idx);
        try { hapticFeedback('light'); } catch (e) { }
        renderMinesArcade();
    }

    // --- CURVED CROWN DIAL ENGINE (Infinite Rotary Wheel — 15 Games) ---
    const DIAL_GAMES = ['xox', 'c4', 'rps', 'mem', '2048', 'sim', 'snk', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'];
    const DIAL_STEP_PX = 66;
    let dialPos = 0;
    let dialSuppressClick = false;

    function layoutCrownDial(pos = dialPos) {
        const dial = $('play-ai-crown-dial');
        if (!dial) return;
        const pills = dial.querySelectorAll('.play-ai-game-pill');
        const N = DIAL_GAMES.length;
        pills.forEach((btn) => {
            const idx = DIAL_GAMES.indexOf(btn.dataset.game);
            if (idx === -1) return;
            // Shortest signed circular distance in (-N/2, +N/2]
            const d = ((((idx - pos) % N) + N + N / 2) % N) - N / 2;
            const ad = Math.abs(d);
            const x = d * DIAL_STEP_PX;
            const y = ad * ad * 5.2;
            const rot = d * 13;
            const scale = ad < 1
                ? 1 - ad * 0.31
                : (ad < 2 ? 0.69 - (ad - 1) * 0.21 : Math.max(0.3, 0.48 - (ad - 2) * 0.18));
            const opacity = ad <= 0.1
                ? 1
                : (ad < 1 ? 1 - ad * 0.28 : (ad < 2 ? 0.72 - (ad - 1) * 0.44 : Math.max(0, 0.28 - (ad - 2) * 0.36)));
            btn.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
            btn.style.opacity = opacity.toFixed(3);
            btn.style.zIndex = String(Math.round(20 - ad * 5));
            btn.style.pointerEvents = ad > 2.25 ? 'none' : 'auto';
        });
        const activeIdx = ((Math.round(pos) % N) + N) % N;
        const dots = document.querySelectorAll('#play-ai-dial-dots i');
        dots.forEach((dot, i) => dot.classList.toggle('on', i === activeIdx));
    }

    function spinDialToGame(gameKey) {
        const N = DIAL_GAMES.length;
        const targetIdx = DIAL_GAMES.indexOf(gameKey);
        if (targetIdx === -1) return;
        const d = ((((targetIdx - dialPos) % N) + N + N / 2) % N) - N / 2;
        dialPos = dialPos + d;
        layoutCrownDial(dialPos);
    }

    function switchArcadeGame(gameKey) {
        clearPendingAi();
        state.game = gameKey;
        const GAME_LABELS = { xox: 'XOX', c4: 'FOUR', rps: 'RPS', mem: 'MATCH', '2048': '2048', sim: 'PULSE', snk: 'SNAKE', min: 'MINES', word: 'WORD', dash: 'DASH', tint: 'TINT', slide: 'SLIDE', flood: 'FLOOD', scram: 'SCRAM', beat: 'BEAT' };
        const lblEl = $('play-ai-game-label');
        if (lblEl) lblEl.textContent = GAME_LABELS[gameKey] || String(gameKey || '').toUpperCase();
        document.querySelectorAll('.play-ai-game-pill').forEach(btn => {
            const active = btn.dataset.game === gameKey;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        spinDialToGame(gameKey);
        const views = {
            xox: $('arcade-xox-view'),
            c4: $('arcade-c4-view'),
            rps: $('arcade-rps-view'),
            mem: $('arcade-mem-view'),
            '2048': $('arcade-2048-view'),
            sim: $('arcade-sim-view'),
            snk: $('arcade-snk-view'),
            min: $('arcade-min-view'),
            word: $('arcade-word-view'),
            dash: $('arcade-dash-view'),
            tint: $('arcade-tint-view'),
            slide: $('arcade-slide-view'),
            flood: $('arcade-flood-view'),
            scram: $('arcade-scram-view'),
            beat: $('arcade-beat-view')
        };
        Object.keys(views).forEach(k => { if (views[k]) views[k].classList.toggle('hidden', k !== gameKey); });

        const diffWrap = document.querySelector('.play-ai-diff-pills');
        const starterBtn = $('play-ai-starter-btn');
        const undoBtn = $('play-ai-undo-btn');
        const flagBtn = $('play-ai-flag-btn');
        const replay = $('play-ai-new-round-btn');
        if (replay) replay.classList.remove('is-pulse');

        if (diffWrap) diffWrap.classList.toggle('invisible-slot', ['2048', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'].includes(gameKey));
        if (starterBtn) {
            const showStarter = gameKey === 'xox' || gameKey === 'c4' || gameKey === 'mem';
            starterBtn.classList.toggle('hidden', ['2048', 'min', 'word', 'dash', 'tint', 'slide', 'flood', 'scram', 'beat'].includes(gameKey));
            starterBtn.classList.toggle('invisible-slot', !showStarter);
        }
        if (undoBtn) undoBtn.classList.toggle('hidden', gameKey !== '2048');
        if (flagBtn) flagBtn.classList.toggle('hidden', gameKey !== 'min');

        updateScoresUI();
        if (gameKey === 'xox') {
            renderXoxArcade();
            if (state.xox.status === 'in_progress' && state.xox.turn === 'O') scheduleArcadeAiTurn();
        } else if (gameKey === 'c4') {
            renderC4Arcade();
            if (state.c4.status === 'in_progress' && state.c4.turn === 2) scheduleArcadeAiTurn();
        } else if (gameKey === 'rps') {
            renderRpsArcade();
        } else if (gameKey === 'mem') {
            const m = state.mem;
            if (!m.deck.length) {
                resetMemArcade(true);
            } else {
                // Recover cleanly if user switched away mid-flip or mid-AI-turn
                if (m.status === 'in_progress' && m.flipped.length === 2) {
                    const [a, b] = m.flipped;
                    if (m.deck[a] === m.deck[b]) {
                        m.matched[a] = m.turn;
                        m.matched[b] = m.turn;
                        if (m.turn === 'you') m.you++;
                        else m.ai++;
                        if (Object.keys(m.matched).length === m.deck.length) m.status = 'over';
                    } else {
                        m.turn = m.turn === 'you' ? 'ai' : 'you';
                    }
                    m.flipped = [];
                } else if (m.status === 'in_progress' && m.turn === 'ai') {
                    m.flipped = [];
                }
                m.locked = m.status === 'in_progress' && m.turn === 'ai';
                renderMemArcade();
                if (m.status === 'in_progress' && m.turn === 'ai') scheduleMemAi();
            }
        } else if (gameKey === '2048') {
            render2048Arcade();
        } else if (gameKey === 'sim') {
            renderSimUI();
            if (state.sim.phase === 'playing' && state.sim.seq.length) playSimSequence();
        } else if (gameKey === 'snk') {
            if (state.snk.phase === 'playing') {
                state.snk.phase = 'idle';
                const btn = $('snk-start-btn');
                if (btn) btn.classList.remove('hidden');
            }
            setStatus(state.snk.phase === 'over' ? 'Over' : 'Play', state.snk.phase === 'over' ? 'loss' : '');
            drawSnake();
        } else if (gameKey === 'min') {
            renderMinesArcade();
            if (state.min.phase === 'playing' && !state.min.timer) {
                state.min.timer = setInterval(() => {
                    if (state.min.phase !== 'playing') return;
                    state.min.secs++;
                    if (state.game === 'min') updateScoresUI();
                }, 1000);
            }
        } else if (gameKey === 'word') {
            if (typeof window.initWordGuessGame === 'function') window.initWordGuessGame();
        } else if (gameKey === 'dash') {
            if (typeof window.initReactionDashGame === 'function') window.initReactionDashGame();
        } else if (gameKey === 'tint') {
            if (typeof window.initTintGame === 'function') window.initTintGame();
        } else if (gameKey === 'slide') {
            if (typeof window.initSlideGame === 'function') window.initSlideGame();
        } else if (gameKey === 'flood') {
            if (typeof window.initFloodGame === 'function') window.initFloodGame();
        } else if (gameKey === 'scram') {
            if (typeof window.initScramGame === 'function') window.initScramGame();
        } else if (gameKey === 'beat') {
            if (typeof window.initBeatGame === 'function') window.initBeatGame();
        }
        if (typeof window.__syncPlayAiPb === 'function') window.__syncPlayAiPb(gameKey);
    }

    window.initPlayWithAiArcade = function initPlayWithAiArcade() {
        if (state.initialized) {
            switchArcadeGame(state.game);
            return;
        }
        state.initialized = true;

        const dial = $('play-ai-crown-dial');
        if (dial) {
            let startX = 0, startPos = 0, lastDx = 0, dragging = false, moved = false, captured = false;
            dial.addEventListener('pointerdown', (e) => {
                dragging = true;
                moved = false;
                captured = false;
                startX = e.clientX;
                startPos = dialPos;
                lastDx = 0;
                dial.classList.add('is-dragging');
            });
            dial.addEventListener('pointermove', (e) => {
                if (!dragging) return;
                const dx = e.clientX - startX;
                lastDx = dx;
                if (Math.abs(dx) > 7) {
                    moved = true;
                    if (!captured) {
                        captured = true;
                        try { dial.setPointerCapture(e.pointerId); } catch (err) { }
                    }
                }
                if (moved) {
                    dialPos = startPos - dx / DIAL_STEP_PX;
                    layoutCrownDial(dialPos);
                }
            });
            const finishDrag = () => {
                if (!dragging) return;
                dragging = false;
                dial.classList.remove('is-dragging');
                const N = DIAL_GAMES.length;
                if (moved) {
                    dialSuppressClick = true;
                    setTimeout(() => { dialSuppressClick = false; }, 140);
                    let snapped = Math.round(dialPos);
                    if (snapped === Math.round(startPos) && Math.abs(lastDx) >= 22) {
                        snapped = Math.round(startPos) + (lastDx < 0 ? 1 : -1);
                    }
                    dialPos = snapped;
                    const idx = ((snapped % N) + N) % N;
                    hapticFeedback('light');
                    layoutCrownDial(dialPos);
                    switchArcadeGame(DIAL_GAMES[idx]);
                } else {
                    layoutCrownDial(dialPos);
                }
            };
            dial.addEventListener('pointerup', finishDrag);
            dial.addEventListener('pointercancel', finishDrag);
        }

        document.querySelectorAll('.play-ai-game-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                if (dialSuppressClick) return;
                hapticFeedback('light');
                switchArcadeGame(btn.dataset.game || 'xox');
            });
        });

        document.querySelectorAll('#play-ai-dial-dots i').forEach(dot => {
            dot.addEventListener('click', () => {
                hapticFeedback('light');
                switchArcadeGame(dot.dataset.game || 'xox');
            });
        });

        layoutCrownDial(dialPos);

        document.querySelectorAll('.play-ai-diff-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                hapticFeedback('light');
                state.difficulty = btn.dataset.diff || 'medium';
                document.querySelectorAll('.play-ai-diff-btn').forEach(b => b.classList.toggle('active', b === btn));
            });
        });

        const starterBtn = $('play-ai-starter-btn');
        if (starterBtn) {
            starterBtn.addEventListener('click', () => {
                hapticFeedback('light');
                state.humanFirst = !state.humanFirst;
                starterBtn.title = state.humanFirst ? 'You first' : 'AI first';
                starterBtn.setAttribute('aria-label', state.humanFirst ? 'You go first' : 'AI goes first');
                starterBtn.classList.toggle('ai-first', !state.humanFirst);
                // Keep untouched games in sync with the new starter choice
                if (state.game === 'xox') resetXoxArcade(true);
                else if (state.xox.board.every(v => !v)) resetXoxArcade(false);
                if (state.game === 'c4') resetC4Arcade(true);
                else if (state.c4.board.every(v => v === 0)) resetC4Arcade(false);
                if (state.game === 'mem') resetMemArcade(true);
                else if (state.mem.you === 0 && state.mem.ai === 0 && state.mem.flipped.length === 0) resetMemArcade(false);
            });
        }

        const undoBtn = $('play-ai-undo-btn');
        if (undoBtn) undoBtn.addEventListener('click', () => undo2048());

        const flagBtn = $('play-ai-flag-btn');
        if (flagBtn) {
            flagBtn.addEventListener('click', () => {
                hapticFeedback('light');
                state.min.flagMode = !state.min.flagMode;
                flagBtn.classList.toggle('is-active', state.min.flagMode);
                renderMinesArcade();
            });
        }

        const shareBtn = $('play-ai-share-btn');
        if (shareBtn) {
            shareBtn.addEventListener('click', () => {
                let text = '';
                if (state.game === '2048') text = `2048 best: ${state.g2048.best}`;
                else if (state.game === 'sim') text = `Pulse best: Lv ${state.sim.best}`;
                else if (state.game === 'snk') text = `Snake best: ${state.snk.best}`;
                else if (state.game === 'min') text = `Mines best: ${state.min.best}s`;
                else text = `KittBot score: ${state.scores.you} - ${state.scores.ai}`;
                if (!activeRoomId) {
                    showToast('Open a chat first', { type: 'warning' });
                    return;
                }
                const targetRoom = activeRoomId;
                if (!socket || !currentUser || !currentUser.name) {
                    showToast('Sign in first', { type: 'error' });
                    return;
                }
                socket.emit('chat message', {
                    id: 'msg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                    roomId: targetRoom,
                    user: currentUser.name,
                    avatar: currentUser.avatar || '',
                    userId: currentUser.id || currentUser.userId || currentUser.name,
                    time: formatTo12HourTime(new Date()),
                    text
                });
                hapticFeedback('light');
                showToast('Shared', { type: 'success' });
            });
        }

        const newRoundBtn = $('play-ai-new-round-btn');
        if (newRoundBtn) {
            newRoundBtn.addEventListener('click', () => {
                hapticFeedback('light');
                if (state.game === 'xox') resetXoxArcade(true);
                else if (state.game === 'c4') resetC4Arcade(true);
                else if (state.game === 'rps') resetRpsArcade(true, true);
                else if (state.game === 'mem') resetMemArcade(true);
                else if (state.game === '2048') reset2048Arcade();
                else if (state.game === 'sim') startSimGame();
                else if (state.game === 'snk') startSnakeGame();
                else if (state.game === 'min') resetMinesArcade();
                else if (state.game === 'word' && typeof window.resetWordGuessGame === 'function') window.resetWordGuessGame();
                else if (state.game === 'dash' && typeof window.resetReactionDashGame === 'function') window.resetReactionDashGame();
                else if (state.game === 'tint' && typeof window.resetTintGame === 'function') window.resetTintGame();
                else if (state.game === 'slide' && typeof window.resetSlideGame === 'function') window.resetSlideGame();
                else if (state.game === 'flood' && typeof window.resetFloodGame === 'function') window.resetFloodGame();
                else if (state.game === 'scram' && typeof window.resetScramGame === 'function') window.resetScramGame();
                else if (state.game === 'beat' && typeof window.resetBeatGame === 'function') window.resetBeatGame();
            });
        }

        const resetScoresBtn = $('play-ai-reset-scores-btn');
        if (resetScoresBtn) {
            resetScoresBtn.addEventListener('click', () => {
                hapticFeedback('medium');
                if (state.game === '2048') {
                    state.g2048.best = 0;
                    saveBest(BEST_2048_KEY, 0);
                    reset2048Arcade();
                } else if (state.game === 'sim') {
                    state.sim.best = 0;
                    saveBest(BEST_SIM_KEY, 0);
                    resetSimArcade();
                } else if (state.game === 'snk') {
                    state.snk.best = 0;
                    saveBest(BEST_SNK_KEY, 0);
                    resetSnakeArcade();
                } else if (state.game === 'min') {
                    state.min.best = 0;
                    saveBest(BEST_MIN_KEY, 0);
                    resetMinesArcade();
                } else {
                    clearPendingAi();
                    state.scores = { you: 0, draws: 0, ai: 0 };
                    resetXoxArcade(false);
                    resetC4Arcade(false);
                    resetRpsArcade(false, false);
                    resetMemArcade(false);
                }
                updateScoresUI();
                switchArcadeGame(state.game);
                showToast('Reset', { type: 'game' });
            });
        }

        const xoxGrid = $('arcade-xox-grid');
        if (xoxGrid) {
            xoxGrid.addEventListener('click', (e) => {
                const cell = e.target.closest('.arcade-xox-cell');
                if (!cell) return;
                const idx = parseInt(cell.dataset.idx, 10);
                if (!isNaN(idx)) handleArcadeXoxTap(idx);
            });
        }

        const c4Grid = $('arcade-c4-grid');
        if (c4Grid) {
            c4Grid.addEventListener('click', (e) => {
                const cell = e.target.closest('.arcade-c4-cell');
                if (!cell) return;
                const col = parseInt(cell.dataset.col, 10);
                if (!isNaN(col)) handleArcadeC4Tap(col);
            });
        }

        document.querySelectorAll('.rps-choice-btn').forEach(btn => {
            btn.addEventListener('click', () => handleRpsChoice(btn.dataset.move));
        });

        // 4. KittMatch card taps
        const memGrid = $('arcade-mem-grid');
        if (memGrid) {
            memGrid.addEventListener('click', (e) => {
                const card = e.target.closest('.mem-card');
                if (!card) return;
                const idx = parseInt(card.dataset.idx, 10);
                if (!isNaN(idx)) handleMemTap(idx);
            });
        }

        // 5. 2048 pointer swipe + keyboard arrows/WASD
        const g2048Grid = $('arcade-2048-grid');
        if (g2048Grid) {
            let sx = 0, sy = 0, tracking = false;
            g2048Grid.addEventListener('pointerdown', (e) => {
                sx = e.clientX; sy = e.clientY; tracking = true;
                try { g2048Grid.setPointerCapture(e.pointerId); } catch (err) { }
            });
            const endSwipe = (e) => {
                if (!tracking) return;
                tracking = false;
                const dx = e.clientX - sx, dy = e.clientY - sy;
                if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
                if (Math.abs(dx) > Math.abs(dy)) move2048(dx > 0 ? 'right' : 'left');
                else move2048(dy > 0 ? 'down' : 'up');
            };
            g2048Grid.addEventListener('pointerup', endSwipe);
            g2048Grid.addEventListener('pointercancel', () => { tracking = false; });
        }
        document.addEventListener('keydown', (e) => {
            if (state.game !== '2048') return;
            const rls = $('room-list-screen');
            if (!rls || rls.classList.contains('hidden')) return;
            const panel = $('play-ai-panel');
            if (!panel || panel.classList.contains('hidden')) return;
            const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') { e.preventDefault(); undo2048(); return; }
            if (e.key === 'r' || e.key === 'R') { e.preventDefault(); reset2048Arcade(); return; }
            const map = { ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down' };
            const dir = map[e.key];
            if (dir) { e.preventDefault(); move2048(dir); }
        });

        // 6. Pulse pads + center start orb
        const simGrid = $('arcade-sim-grid');
        if (simGrid) {
            simGrid.addEventListener('click', (e) => {
                const pad = e.target.closest('.sim-pad');
                if (!pad) return;
                const idx = parseInt(pad.dataset.pad, 10);
                if (!isNaN(idx)) handleSimPadTap(idx);
            });
        }
        const simCenter = $('sim-center-btn');
        if (simCenter) {
            simCenter.addEventListener('click', () => {
                if (state.sim.phase === 'idle' || state.sim.phase === 'over') startSimGame();
            });
        }
        document.addEventListener('keydown', (e) => {
            if (state.game !== 'sim') return;
            const rls = $('room-list-screen');
            const panel = $('play-ai-panel');
            if (!rls || rls.classList.contains('hidden') || !panel || panel.classList.contains('hidden')) return;
            const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            const padMap = { '1': 0, q: 0, Q: 0, '2': 1, w: 1, W: 1, '3': 2, a: 2, A: 2, '4': 3, s: 3, S: 3 };
            if (e.key in padMap) { e.preventDefault(); handleSimPadTap(padMap[e.key]); }
        });

        // 7. Snake start button + swipe + keyboard
        const snkStart = $('snk-start-btn');
        if (snkStart) snkStart.addEventListener('click', () => startSnakeGame());
        const snkCanvas = $('arcade-snk-canvas');
        if (snkCanvas) {
            let sx = 0, sy = 0, tracking = false;
            snkCanvas.addEventListener('pointerdown', (e) => {
                sx = e.clientX; sy = e.clientY; tracking = true;
                try { snkCanvas.setPointerCapture(e.pointerId); } catch (err) { }
            });
            snkCanvas.addEventListener('pointerup', (e) => {
                if (!tracking) return;
                tracking = false;
                const dx = e.clientX - sx, dy = e.clientY - sy;
                if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
                if (Math.abs(dx) > Math.abs(dy)) queueSnakeDir(dx > 0 ? 1 : -1, 0);
                else queueSnakeDir(0, dy > 0 ? 1 : -1);
            });
            snkCanvas.addEventListener('pointercancel', () => { tracking = false; });
        }
        document.addEventListener('keydown', (e) => {
            if (state.game !== 'snk') return;
            const rls = $('room-list-screen');
            if (!rls || rls.classList.contains('hidden')) return;
            const panel = $('play-ai-panel');
            if (!panel || panel.classList.contains('hidden')) return;
            const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            if (e.key === ' ' || e.key === 'Enter') {
                if (state.snk.phase !== 'playing') { e.preventDefault(); startSnakeGame(); }
                return;
            }
            const map = { ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0], ArrowRight: [1, 0], d: [1, 0], D: [1, 0], ArrowUp: [0, -1], w: [0, -1], W: [0, -1], ArrowDown: [0, 1], s: [0, 1], S: [0, 1] };
            const dir = map[e.key];
            if (dir) { e.preventDefault(); queueSnakeDir(dir[0], dir[1]); }
        });

        // 8. Mines tap / right-click / long-press flag
        const minGrid = $('arcade-min-grid');
        if (minGrid) {
            let lpTimer = null, lpFired = false;
            minGrid.addEventListener('contextmenu', (e) => {
                const cell = e.target.closest('.min-cell');
                if (!cell) return;
                e.preventDefault();
                const idx = parseInt(cell.dataset.idx, 10);
                if (!isNaN(idx)) toggleMinFlag(idx);
            });
            minGrid.addEventListener('pointerdown', (e) => {
                if (e.button === 2) return;
                const cell = e.target.closest('.min-cell');
                if (!cell) return;
                lpFired = false;
                const idx = parseInt(cell.dataset.idx, 10);
                clearTimeout(lpTimer);
                lpTimer = setTimeout(() => {
                    lpFired = true;
                    if (!isNaN(idx)) toggleMinFlag(idx);
                }, 420);
            });
            const clearLp = () => { clearTimeout(lpTimer); lpTimer = null; };
            minGrid.addEventListener('pointerup', clearLp);
            minGrid.addEventListener('pointercancel', clearLp);
            minGrid.addEventListener('click', (e) => {
                if (lpFired) { lpFired = false; return; }
                const cell = e.target.closest('.min-cell');
                if (!cell) return;
                const idx = parseInt(cell.dataset.idx, 10);
                if (isNaN(idx)) return;
                if (state.min.open.has(idx)) chordMinCell(idx);
                else if (state.min.flagMode) toggleMinFlag(idx);
                else revealMinCell(idx);
            });
        }
        document.addEventListener('keydown', (e) => {
            if (state.game !== 'min') return;
            const rls = $('room-list-screen');
            const panel = $('play-ai-panel');
            if (!rls || rls.classList.contains('hidden') || !panel || panel.classList.contains('hidden')) return;
            const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            if (e.key === 'f' || e.key === 'F') {
                e.preventDefault();
                state.min.flagMode = !state.min.flagMode;
                const fb = $('play-ai-flag-btn');
                if (fb) fb.classList.toggle('is-active', state.min.flagMode);
                renderMinesArcade();
            } else if (e.key === 'r' || e.key === 'R') {
                e.preventDefault();
                resetMinesArcade();
            }
        });

        // Also re-reset Mines total when difficulty changes while idle
        document.querySelectorAll('.play-ai-diff-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                if (state.game === 'min' && !state.min.started) resetMinesArcade();
            });
        });

        updateScoresUI();
        renderXoxArcade();
        renderC4Arcade();
        renderRpsArcade();
    };
})();

// ==========================================
// 🛡️ SAFETY, PRIVACY, MODERATION & LINK GUARD
// ==========================================
(() => {
    window.__kittSafety = { blocked: [], mutedUsers: [], mutedRooms: [], dmPrivacy: 'everyone' };
    window.__activeRoomMod = null;
    const $ = (id) => document.getElementById(id);

    let reportContext = null;
    let selectedReason = 'Spam';
    let pendingExternalUrl = '';
    let pendingMediaData = '';
    let pendingMediaName = '';
    let pendingViewOnce = false;

    function syncBlockedUI() {
        const list = window.__kittSafety.blocked || [];
        const pill = $('blocked-users-count-pill');
        if (pill) pill.textContent = String(list.length);
        const container = $('blocked-users-list');
        if (!container) return;
        if (list.length === 0) {
            container.innerHTML = `<p class="starred-empty-msg">No blocked users.</p>`;
            return;
        }
        container.innerHTML = list.map(u => `
            <div class="blocked-user-row">
                <div class="room-member-lead">
                    <img src="${escapeHTML(getSafeAvatarUrl(u.avatar, u.name || 'User'))}" class="room-member-avatar" alt="${escapeHTML(u.name || 'User')}" data-fallback-name="${escapeHTML(u.name || 'User')}">
                    <span class="room-member-name">${escapeHTML(u.name || 'User')}</span>
                </div>
                <button type="button" class="safety-chip-btn" data-unblock-uid="${escapeHTML(sanitizeId(u.userId || ''))}">Unblock</button>
            </div>
        `).join('');
    }

    function syncRoomSafetyUI() {
        const toggleMuteRoom = $('toggle-mute-room');
        if (toggleMuteRoom && activeRoomId) {
            toggleMuteRoom.checked = (window.__kittSafety.mutedRooms || []).includes(activeRoomId);
        }
        const modWrap = $('room-mod-controls');
        const mod = window.__activeRoomMod;
        if (!modWrap) return;
        const showMod = !!(mod && mod.isCreator && activeRoomId && activeRoomId !== 'lobby' && !activeRoomIsDM);
        modWrap.classList.toggle('hidden', !showMod);
        if (!showMod) return;

        if ($('toggle-room-lock')) $('toggle-room-lock').checked = !!mod.isLocked;
        if ($('toggle-profanity-filter')) $('toggle-profanity-filter').checked = !!mod.profanityFilter;
        if ($('select-slow-mode')) $('select-slow-mode').value = String(mod.slowModeSec || 0);
        if ($('select-disappear-timer')) $('select-disappear-timer').value = String(mod.disappearSeconds || 0);

        const activeRoomObj = (globalRoomList || []).find(r => r.id === activeRoomId);
        const rotateRow = $('rotate-password-row');
        if (rotateRow) rotateRow.classList.toggle('hidden', !(activeRoomObj && activeRoomObj.isPrivate));

        const bannedWrap = $('room-banned-wrap');
        const bannedList = $('room-banned-list');
        if (bannedWrap && bannedList) {
            const banned = Array.isArray(mod.bannedUsers) ? mod.bannedUsers : [];
            bannedWrap.classList.toggle('hidden', banned.length === 0);
            bannedList.innerHTML = banned.map(b => `
                <div class="blocked-user-row">
                    <span class="room-member-name">${escapeHTML(b.name || 'User')}</span>
                    <button type="button" class="mod-mini-btn" data-unban-uid="${escapeHTML(sanitizeId(b.userId || ''))}">Unban</button>
                </div>
            `).join('');
        }
    }
    window.__syncRoomSafetyUI = syncRoomSafetyUI;

    // Report Modal controller
    function openReportModal(ctx) {
        reportContext = ctx;
        selectedReason = 'Spam';
        const sub = $('report-modal-sub');
        if (sub) sub.textContent = ctx.msgId ? `Report message from ${ctx.targetName || 'user'}` : `Report ${ctx.targetName || 'user'}`;
        if ($('report-note-input')) $('report-note-input').value = '';
        document.querySelectorAll('.report-reason-pill').forEach(p => {
            p.classList.toggle('active', p.dataset.reason === selectedReason);
        });
        openModalAnimated($('report-modal'));
    }

    document.querySelectorAll('.report-reason-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            selectedReason = pill.dataset.reason || 'Other';
            document.querySelectorAll('.report-reason-pill').forEach(p => p.classList.toggle('active', p === pill));
        });
    });
    if ($('close-report-modal-btn')) $('close-report-modal-btn').onclick = () => closeModalAnimated($('report-modal'));
    if ($('cancel-report-btn')) $('cancel-report-btn').onclick = () => closeModalAnimated($('report-modal'));
    if ($('submit-report-btn')) {
        $('submit-report-btn').onclick = () => {
            if (!reportContext || !socket) return;
            hapticFeedback('medium');
            socket.emit('submit report', {
                roomId: reportContext.roomId || activeRoomId || '',
                msgId: reportContext.msgId || '',
                targetUserId: reportContext.targetUserId || '',
                targetName: reportContext.targetName || '',
                reason: selectedReason,
                note: $('report-note-input')?.value || ''
            });
            closeModalAnimated($('report-modal'));
            reportContext = null;
        };
    }

    // Message options: Mute User & Report Message
    if ($('opt-mute-user')) {
        $('opt-mute-user').onclick = () => {
            const li = document.getElementById(`msg-${selectedMsgId}`);
            const uid = li ? sanitizeId(li.dataset.userid || '') : '';
            if (uid && socket) socket.emit('mute user', { targetUserId: uid });
            if (msgOptionsModal) closeModalAnimated(msgOptionsModal);
        };
    }
    if ($('opt-report')) {
        $('opt-report').onclick = () => {
            const li = document.getElementById(`msg-${selectedMsgId}`);
            if (msgOptionsModal) closeModalAnimated(msgOptionsModal);
            if (!li) return;
            openReportModal({
                roomId: activeRoomId,
                msgId: selectedMsgId,
                targetUserId: sanitizeId(li.dataset.userid || ''),
                targetName: li.dataset.sender || 'User'
            });
        };
    }

    // Profile modal: Mute / Block / Report
    if ($('view-profile-mute-btn')) {
        $('view-profile-mute-btn').onclick = () => {
            if (!viewedProfileUserId || !socket) return;
            const muted = $('view-profile-mute-btn').dataset.muted === '1';
            socket.emit(muted ? 'unmute user' : 'mute user', { targetUserId: viewedProfileUserId });
            closeModalAnimated($('view-profile-modal'));
        };
    }
    if ($('view-profile-block-btn')) {
        $('view-profile-block-btn').onclick = () => {
            if (!viewedProfileUserId || !socket) return;
            const blocked = $('view-profile-block-btn').dataset.blocked === '1';
            socket.emit(blocked ? 'unblock user' : 'block user', { targetUserId: viewedProfileUserId });
            closeModalAnimated($('view-profile-modal'));
        };
    }
    if ($('view-profile-report-btn')) {
        $('view-profile-report-btn').onclick = () => {
            const uid = viewedProfileUserId;
            const name = window.__viewedProfileName || 'User';
            closeModalAnimated($('view-profile-modal'));
            if (uid) openReportModal({ roomId: activeRoomId || '', targetUserId: uid, targetName: name });
        };
    }

    // DM Message Requests delegate
    const dmReqList = $('dm-requests-ul');
    if (dmReqList) {
        dmReqList.addEventListener('click', (e) => {
            const acc = e.target.closest('[data-req-accept]');
            if (acc && socket) {
                hapticFeedback('light');
                socket.emit('accept dm request', { roomId: acc.dataset.reqAccept });
                return;
            }
            const blk = e.target.closest('[data-req-block]');
            if (blk && socket) {
                hapticFeedback('medium');
                socket.emit('decline dm request', { roomId: blk.dataset.reqBlock, block: true });
            }
        });
    }

    // Settings Safety & Privacy controls
    if ($('toggle-dm-requests')) {
        $('toggle-dm-requests').addEventListener('change', (e) => {
            if (socket) socket.emit('set dm privacy', { mode: e.target.checked ? 'requests' : 'everyone' });
        });
    }
    if ($('btn-open-blocked-users')) {
        $('btn-open-blocked-users').onclick = () => {
            if (socket) socket.emit('get safety state');
            syncBlockedUI();
            openModalAnimated($('blocked-users-modal'));
        };
    }
    if ($('close-blocked-modal-btn')) $('close-blocked-modal-btn').onclick = () => closeModalAnimated($('blocked-users-modal'));
    if ($('blocked-users-list')) {
        $('blocked-users-list').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-unblock-uid]');
            if (btn && btn.dataset.unblockUid && socket) {
                socket.emit('unblock user', { targetUserId: btn.dataset.unblockUid });
            }
        });
    }
    if ($('btn-export-my-data')) {
        $('btn-export-my-data').onclick = () => {
            const stars = {};
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('starred_messages_')) {
                    try { stars[k] = JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { }
                }
            }
            const dump = {
                exportedAt: new Date().toISOString(),
                profile: currentUser || {},
                safety: window.__kittSafety,
                starredMessages: stars
            };
            const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'kittchat-my-data.json';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            showToast('Exported your data JSON!');
        };
    }
    if ($('btn-delete-account')) {
        $('btn-delete-account').onclick = async () => {
            const ok = await window.kittConfirm({
                title: 'Delete account?',
                desc: 'Removes profile & revokes access',
                okLabel: 'Delete',
                danger: true
            });
            if (!ok) return;
            try {
                await fetch('/api/account/delete', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        userId: currentUser?.id || localStorage.getItem('chitchat_user_id'),
                        authToken: localStorage.getItem('chitchat_auth_token')
                    })
                });
            } catch (e) { }
            localStorage.clear();
            window.location.reload();
        };
    }

    // Room Settings Safety & Creator Moderation controls
    if ($('toggle-mute-room')) {
        $('toggle-mute-room').addEventListener('change', (e) => {
            if (!activeRoomId || !socket) return;
            socket.emit(e.target.checked ? 'mute room' : 'unmute room', { roomId: activeRoomId });
        });
    }
    if ($('toggle-room-lock')) {
        $('toggle-room-lock').addEventListener('change', (e) => {
            if (!activeRoomId || !socket) return;
            socket.emit('room mod action', { roomId: activeRoomId, action: e.target.checked ? 'lock' : 'unlock' });
        });
    }
    if ($('toggle-profanity-filter')) {
        $('toggle-profanity-filter').addEventListener('change', (e) => {
            if (!activeRoomId || !socket) return;
            socket.emit('room mod action', { roomId: activeRoomId, action: 'set_profanity', value: e.target.checked });
        });
    }
    if ($('select-slow-mode')) {
        $('select-slow-mode').addEventListener('change', (e) => {
            if (!activeRoomId || !socket) return;
            socket.emit('room mod action', { roomId: activeRoomId, action: 'set_slow_mode', value: Number(e.target.value) });
        });
    }
    if ($('select-disappear-timer')) {
        $('select-disappear-timer').addEventListener('change', (e) => {
            if (!activeRoomId || !socket) return;
            socket.emit('room mod action', { roomId: activeRoomId, action: 'set_disappear', value: Number(e.target.value) });
        });
    }
    if ($('btn-rotate-room-password')) {
        $('btn-rotate-room-password').onclick = () => {
            const inp = $('rotate-room-password-input');
            const password = inp ? inp.value.trim() : '';
            if (!password) return showToast('Enter a new room password first.');
            if (activeRoomId && socket) {
                socket.emit('room mod action', { roomId: activeRoomId, action: 'rotate_password', password });
                if (inp) inp.value = '';
            }
        };
    }
    if ($('room-banned-list')) {
        $('room-banned-list').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-unban-uid]');
            if (btn && btn.dataset.unbanUid && activeRoomId && socket) {
                socket.emit('room mod action', { roomId: activeRoomId, action: 'unban', targetUserId: btn.dataset.unbanUid });
            }
        });
    }

    // Photo Preview & View-Once Modal
    window.__openMediaPreview = (dataUrl, fileName) => {
        pendingMediaData = dataUrl;
        pendingMediaName = fileName || 'photo.jpg';
        pendingViewOnce = false;
        const img = $('media-preview-img');
        if (img) img.src = dataUrl;
        const voBtn = $('toggle-view-once-btn');
        if (voBtn) {
            voBtn.classList.remove('active');
            voBtn.setAttribute('aria-pressed', 'false');
        }
        openModalAnimated($('media-preview-modal'));
    };
    const closePreview = () => {
        pendingMediaData = '';
        pendingMediaName = '';
        pendingViewOnce = false;
        const capEl = $('media-preview-caption');
        if (capEl) capEl.value = '';
        closeModalAnimated($('media-preview-modal'));
    };
    if ($('close-media-preview-btn')) $('close-media-preview-btn').onclick = closePreview;
    if ($('cancel-media-preview-btn')) $('cancel-media-preview-btn').onclick = closePreview;
    if ($('toggle-view-once-btn')) {
        $('toggle-view-once-btn').onclick = () => {
            pendingViewOnce = !pendingViewOnce;
            $('toggle-view-once-btn').classList.toggle('active', pendingViewOnce);
            $('toggle-view-once-btn').setAttribute('aria-pressed', String(pendingViewOnce));
        };
    }
    if ($('confirm-send-media-btn')) {
        $('confirm-send-media-btn').onclick = () => {
            const dataToSend = pendingMediaData;
            const nameToSend = pendingMediaName;
            const vo = pendingViewOnce;
            const capEl = $('media-preview-caption');
            const capText = capEl ? String(capEl.value || '').trim().slice(0, 300) : '';
            if (capEl) capEl.value = '';
            closePreview();
            if (dataToSend) sendMediaMessage(dataToSend, false, nameToSend, vo, capText);
        };
    }

    // Tap View-Once card in chat
    document.addEventListener('click', (e) => {
        const voCard = e.target.closest('.view-once-card.ready');
        if (!voCard) return;
        const src = voCard.dataset.voSrc;
        const msgId = sanitizeId(voCard.dataset.voMsgid || '');
        if (!src || !msgId) return;
        openLightboxModal(src, false);
        if (socket) socket.emit('consume view once', { msgId });
        voCard.className = 'view-once-card opened';
        voCard.innerHTML = `<span class="vo-circle">✓</span><span>Opened</span>`;
        voCard.removeAttribute('data-vo-src');
    });

    // External Link Safety Warning & Punycode Detector
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href]');
        if (!link) return;
        const href = link.getAttribute('href') || '';
        if (!/^https?:\/\//i.test(href)) return;
        let parsed;
        try { parsed = new URL(href); } catch (err) { return; }
        if (parsed.origin === window.location.origin) return;
        e.preventDefault();
        pendingExternalUrl = parsed.href;
        const host = parsed.hostname;
        const isHttp = parsed.protocol === 'http:';
        const isPunycode = host.includes('xn--') || /[^\x00-\x7F]/.test(host);
        const badge = $('link-warn-badge');
        if (badge) {
            badge.className = 'link-warn-badge';
            if (isPunycode) {
                badge.textContent = 'Warning: International / lookalike domain';
                badge.classList.add('warn-danger');
            } else if (isHttp) {
                badge.textContent = 'Warning: Unencrypted HTTP connection';
                badge.classList.add('warn-caution');
            } else {
                badge.textContent = 'External HTTPS link';
                badge.classList.add('warn-safe');
            }
        }
        if ($('link-warn-domain')) $('link-warn-domain').textContent = host;
        if ($('link-warn-url')) $('link-warn-url').textContent = parsed.href;
        openModalAnimated($('link-warning-modal'));
    }, true);

    if ($('cancel-link-warn-btn')) $('cancel-link-warn-btn').onclick = () => { pendingExternalUrl = ''; closeModalAnimated($('link-warning-modal')); };
    if ($('confirm-link-warn-btn')) {
        $('confirm-link-warn-btn').onclick = () => {
            const url = pendingExternalUrl;
            pendingExternalUrl = '';
            closeModalAnimated($('link-warning-modal'));
            if (url) window.open(url, '_blank', 'noopener,noreferrer');
        };
    }

    // Server safety socket events
    if (socket) {
        socket.on('safety state', (state) => {
            if (!state || typeof state !== 'object') return;
            window.__kittSafety = {
                blocked: Array.isArray(state.blocked) ? state.blocked : [],
                mutedUsers: Array.isArray(state.mutedUsers) ? state.mutedUsers : [],
                mutedRooms: Array.isArray(state.mutedRooms) ? state.mutedRooms : [],
                dmPrivacy: state.dmPrivacy === 'requests' ? 'requests' : 'everyone'
            };
            if ($('toggle-dm-requests')) $('toggle-dm-requests').checked = (window.__kittSafety.dmPrivacy === 'requests');
            syncBlockedUI();
            syncRoomSafetyUI();
            renderRoomList();
        });
        socket.on('safety notice', (msg) => { if (msg) showToast(String(msg)); });
        socket.on('report submitted', (p) => {
            showToast(`Report received (${p?.reportId || 'saved'}). Thank you for keeping KittChat safe!`);
        });
        socket.on('room mod updated', (mod) => {
            if (!mod || typeof mod !== 'object') return;
            // Preserve own creator state & bannedUsers list if broadcast stripped it
            const prev = window.__activeRoomMod || {};
            window.__activeRoomMod = {
                ...mod,
                isCreator: prev.isCreator || mod.isCreator,
                bannedUsers: Array.isArray(mod.bannedUsers) && mod.isCreator ? mod.bannedUsers : (prev.bannedUsers || [])
            };
            syncRoomSafetyUI();
            renderRoomSettingsMembers(currentRoomMembersCache);
        });
        socket.on('kicked from room', (info) => {
            showToast(info?.banned ? `Banned from ${info.roomName || 'room'}.` : `Removed from ${info?.roomName || 'room'}.`, 4000);
            if (roomSettingsScreen) roomSettingsScreen.classList.add('hidden');
            if (chatScreen) chatScreen.classList.add('hidden');
            activeRoomId = null;
            if (roomListScreen) roomListScreen.classList.remove('hidden');
        });
        socket.on('view once consumed', (p) => {
            const safeId = sanitizeId(p && p.id);
            if (!safeId) return;
            const li = document.getElementById(`msg-${safeId}`);
            if (!li) return;
            const card = li.querySelector('.view-once-card');
            if (card) {
                card.className = card.classList.contains('sent') ? 'view-once-card sent' : 'view-once-card opened';
                card.innerHTML = card.classList.contains('sent')
                    ? `<span class="vo-circle">1</span><span>Photo opened</span>`
                    : `<span class="vo-circle">✓</span><span>Opened</span>`;
            }
        });
        socket.on('message expired', (p) => {
            const safeId = sanitizeId(p && p.id);
            if (!safeId) return;
            for (const entry of roomHistoryCache.values()) {
                if (entry && Array.isArray(entry.history)) {
                    entry.history = entry.history.filter(m => !m || m.id !== safeId);
                }
            }
            const li = document.getElementById(`msg-${safeId}`);
            if (li) li.remove();
        });
    }
})();



// ==========================================
// ✨ KittChat v7: Date Dividers, Mentions, Edit Bar, Invite QR, Export, Lobby Live Signals
// ==========================================
(function initKittChatV7() {
    'use strict';

    window.__roomActivityCache = window.__roomActivityCache || {};
    window.__dmTypingRooms = window.__dmTypingRooms || new Set();
    window.__lastRenderedDateKey = '';

    // --- 1. Edit Cancel Helper ---
    const editPreviewBar = document.getElementById('edit-preview-bar');
    const cancelEditBtn = document.getElementById('cancel-edit-btn');
    function clearEditMode() {
        editingMsgId = null;
        if (editPreviewBar) editPreviewBar.classList.add('hidden');
        if (input && !input.value.trim()) setSendBtnState('mic');
    }
    window.__clearEditMode = clearEditMode;
    if (cancelEditBtn) {
        cancelEditBtn.addEventListener('click', () => {
            clearEditMode();
            if (input) {
                input.value = '';
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });
    }

    // --- 2. Date Dividers ---
    function getMsgDateInfo(data) {
        const rawTs = Number((data && (data.timestamp || data.createdAt)) || 0);
        const dt = rawTs > 0 ? new Date(rawTs) : new Date();
        if (isNaN(dt.getTime())) return null;
        const key = `${dt.getFullYear()}-${dt.getMonth() + 1}-${dt.getDate()}`;
        const now = new Date();
        const todayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
        const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const yestKey = `${yest.getFullYear()}-${yest.getMonth() + 1}-${yest.getDate()}`;
        let label = '';
        if (key === todayKey) label = 'Today';
        else if (key === yestKey) label = 'Yesterday';
        else {
            const opts = { month: 'short', day: 'numeric' };
            if (dt.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
            label = dt.toLocaleDateString(undefined, opts);
        }
        return { key, label };
    }
    window.__maybeInsertDateDivider = function (data, targetEl) {
        const dest = targetEl || messages;
        if (!dest || !data || data.type === 'system') return;
        const info = getMsgDateInfo(data);
        if (!info || info.key === window.__lastRenderedDateKey) return;
        window.__lastRenderedDateKey = info.key;
        const li = document.createElement('li');
        li.className = 'date-divider-row';
        li.setAttribute('aria-hidden', 'true');
        const span = document.createElement('span');
        span.className = 'date-divider-pill';
        span.textContent = info.label;
        li.appendChild(span);
        dest.appendChild(li);
    };

    // --- 3. Safe @mentions Formatter & Detector ---
    function escapeRegex(s) {
        return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    window.formatMentionsHTML = function (rawText) {
        let safe = escapeHTML(String(rawText || ''));
        if (!safe) return '';
        if (typeof window.__formatRichText === 'function') {
            safe = window.__formatRichText(safe);
        }
        if (safe.indexOf('@') === -1) return safe;
        const myName = (currentUser && currentUser.name) ? currentUser.name.trim() : '';
        const myEsc = myName ? escapeHTML(myName).toLowerCase() : '';
        return safe.replace(/(^|\s)@([A-Za-z0-9_.\-]{1,24})/g, (m, lead, handle) => {
            const isMe = myEsc && handle.toLowerCase() === myEsc;
            return `${lead}<span class="mention-chip${isMe ? ' mention-me' : ''}">@${handle}</span>`;
        });
    };
    window.__isMentioningMe = function (rawText) {
        if (!rawText || !currentUser || !currentUser.name) return false;
        const myName = String(currentUser.name).trim();
        if (!myName || myName.length > 30) return false;
        const re = new RegExp(`(^|\\s)@${escapeRegex(myName)}(?=\\s|$|[.,!?;:])`, 'i');
        return re.test(String(rawText));
    };

    // --- 4. @mention Autocomplete Popup ---
    const mentionPopup = document.getElementById('mention-popup');
    let mentionMatches = [];
    let mentionStartIdx = -1;
    function hideMentionPopup() {
        mentionMatches = [];
        mentionStartIdx = -1;
        if (mentionPopup) mentionPopup.classList.add('hidden');
    }
    function applyMention(name) {
        if (!input || mentionStartIdx < 0) return;
        const val = input.value || '';
        const caret = input.selectionStart || val.length;
        const cleanHandle = String(name || '').trim().replace(/\s+/g, '');
        const before = val.slice(0, mentionStartIdx);
        const after = val.slice(caret);
        input.value = `${before}@${cleanHandle} ${after}`;
        const nextPos = before.length + cleanHandle.length + 2;
        input.focus();
        try { input.setSelectionRange(nextPos, nextPos); } catch (e) { }
        input.dispatchEvent(new Event('input', { bubbles: true }));
        hideMentionPopup();
    }
    function updateMentionPopup() {
        if (!mentionPopup || !input || activeRoomIsDM) { hideMentionPopup(); return; }
        const val = input.value || '';
        const caret = input.selectionStart != null ? input.selectionStart : val.length;
        const slice = val.slice(0, caret);
        const m = slice.match(/(^|\s)@([A-Za-z0-9_.\-]{0,20})$/);
        if (!m) { hideMentionPopup(); return; }
        const q = (m[2] || '').toLowerCase();
        mentionStartIdx = caret - m[2].length - 1;
        const myName = (currentUser && currentUser.name) ? currentUser.name.toLowerCase() : '';
        const pool = Array.isArray(currentRoomMembersCache) ? currentRoomMembersCache : [];
        const seen = new Set();
        mentionMatches = pool.filter(u => {
            if (!u || !u.name) return false;
            const ln = String(u.name).toLowerCase();
            if (ln === myName || seen.has(ln)) return false;
            seen.add(ln);
            return !q || ln.includes(q);
        }).slice(0, 5);
        if (mentionMatches.length === 0) { hideMentionPopup(); return; }
        mentionPopup.innerHTML = mentionMatches.map(u => {
            const av = getSafeAvatarUrl(u.avatar, u.name);
            return `<button type="button" class="mention-option" role="option" data-mention-name="${escapeHTML(u.name)}"><img src="${escapeHTML(av)}" data-fallback-name="${escapeHTML(u.name)}" alt=""><span>${escapeHTML(u.name)}</span></button>`;
        }).join('');
        mentionPopup.classList.remove('hidden');
    }
    if (mentionPopup) {
        mentionPopup.addEventListener('click', (e) => {
            const opt = e.target.closest('.mention-option');
            if (opt && opt.dataset.mentionName) applyMention(opt.dataset.mentionName);
        });
    }
    if (input) {
        input.addEventListener('input', updateMentionPopup);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (mentionPopup && !mentionPopup.classList.contains('hidden')) hideMentionPopup();
                else if (editingMsgId) clearEditMode();
            } else if ((e.key === 'Tab') && mentionMatches.length > 0 && mentionPopup && !mentionPopup.classList.contains('hidden')) {
                e.preventDefault();
                applyMention(mentionMatches[0].name);
            }
        });
        input.addEventListener('blur', () => setTimeout(hideMentionPopup, 140));
    }

    // --- 5. Lobby Live Activity Signals ---
    function updateRoomRowActivityInPlace(roomId) {
        const row = document.querySelector(`#rooms-ul .room-card-item[data-room-id="${CSS.escape ? CSS.escape(roomId) : roomId}"]`);
        if (!row) return;
        const room = (globalRoomList || []).find(r => r && r.id === roomId);
        if (!room || room.isPrivate) return;
        const act = window.__roomActivityCache[roomId] || { onlineCount: 0, typingCount: 0 };
        const sub = row.querySelector('.room-live-sub');
        if (sub) {
            if (act.typingCount > 0) {
                sub.innerHTML = '<span class="lobby-typing-inline"><span class="lt-dot"></span><span class="lt-dot"></span><span class="lt-dot"></span>typing</span>';
            } else {
                const parts = [room.isPrivate ? 'Private' : 'Public'];
                if (room.isLocked) parts.push('Locked');
                if (room.slowModeSec > 0) parts.push(`${room.slowModeSec}s`);
                sub.textContent = parts.join(' · ');
            }
        }
        const right = row.querySelector('.room-card-right');
        if (right) {
            let pill = right.querySelector('.lobby-online-pill');
            if (act.onlineCount > 0) {
                if (!pill) {
                    pill = document.createElement('span');
                    pill.className = 'lobby-online-pill';
                    right.insertBefore(pill, right.firstChild);
                }
                const safeCount = Math.max(0, Number(act.onlineCount) || 0);
                pill.title = `${safeCount} online`;
                pill.innerHTML = `<span class="lo-dot"></span>${safeCount}`;
            } else if (pill) {
                pill.remove();
            }
        }
    }

    if (socket) {
        socket.on('room activity', (snapshot) => {
            if (!snapshot || typeof snapshot !== 'object') return;
            window.__roomActivityCache = snapshot;
            Object.keys(snapshot).forEach(updateRoomRowActivityInPlace);
        });
        socket.on('dm typing', (p) => {
            if (!p || !p.roomId) return;
            if (p.isTyping) window.__dmTypingRooms.add(p.roomId);
            else window.__dmTypingRooms.delete(p.roomId);
            const row = document.querySelector(`#dm-threads-list .dm-thread-item[data-room-id="${CSS.escape ? CSS.escape(p.roomId) : p.roomId}"]`);
            if (!row) return;
            const prev = row.querySelector('.dm-preview-text');
            if (!prev) return;
            if (p.isTyping) {
                prev.innerHTML = '<span class="lobby-typing-inline"><span class="lt-dot"></span><span class="lt-dot"></span><span class="lt-dot"></span>typing</span>';
            } else {
                const t = (dmThreadsCache || []).find(x => x && x.roomId === p.roomId);
                if (t) {
                    const prefix = (t.lastSenderId && currentUser && t.lastSenderId === currentUser.id) ? 'You: ' : '';
                    prev.textContent = t.lastMessage ? `${prefix}${t.lastMessage}` : 'Tap to say hi!';
                }
            }
        });
    }

    // --- 6. Chat Export (.txt / .json) ---
    function sanitizeFilename(s) {
        return String(s || 'kittchat').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'kittchat';
    }
    function triggerExport(format) {
        if (!socket || !activeRoomId) return showToast('Open a chat first', { type: 'error' });
        socket.emit('export room history', { roomId: activeRoomId, format });
    }
    const exportTxtBtn = document.getElementById('btn-export-txt');
    const exportJsonBtn = document.getElementById('btn-export-json');
    if (exportTxtBtn) exportTxtBtn.addEventListener('click', () => triggerExport('txt'));
    if (exportJsonBtn) exportJsonBtn.addEventListener('click', () => triggerExport('json'));
    if (socket) {
        socket.on('room history export', (payload) => {
            if (!payload || !Array.isArray(payload.messages)) return;
            const isJson = payload.format === 'json';
            const content = isJson
                ? JSON.stringify({ room: payload.roomName, exportedAt: payload.exportedAt, messages: payload.messages }, null, 2)
                : `KittChat — ${payload.roomName}\nExported: ${payload.exportedAt}\n\n` + payload.messages.map(m => `[${m.time || ''}] ${m.user}: ${m.text}${m.edited ? ' (edited)' : ''}`).join('\n');
            const blob = new Blob([content], { type: isJson ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `kittchat-${sanitizeFilename(payload.roomName)}.${isJson ? 'json' : 'txt'}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            showToast(`Exported ${payload.messages.length} msgs`);
        });
    }

    // --- 7. Minimal Self-Contained ISO/IEC 18004 QR Code SVG (Versions 1-6, Byte, EC-L) ---
    function generateQrSvg(text) {
        const bytes = new TextEncoder().encode(String(text || ''));
        // Version capacities (Byte mode, EC level L): [ver, size, dataCodewords, ecPerBlock, blocks, alignPos[]]
        const SPECS = [
            [1, 21, 19, 7, 1, []],
            [2, 25, 34, 10, 1, [6, 18]],
            [3, 29, 55, 15, 1, [6, 22]],
            [4, 33, 80, 20, 1, [6, 26]],
            [5, 37, 108, 26, 1, [6, 30]],
            [6, 41, 136, 18, 2, [6, 34]]
        ];
        const spec = SPECS.find(s => bytes.length + 2 <= s[2]);
        if (!spec) return '';
        const [ver, size, dataLen, ecLen, numBlocks, align] = spec;

        // GF(256) exp/log tables
        const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
        let x = 1;
        for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
        for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
        const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
        function rsGen(deg) {
            let poly = [1];
            for (let i = 0; i < deg; i++) {
                const next = new Array(poly.length + 1).fill(0);
                for (let j = 0; j < poly.length; j++) {
                    next[j] ^= poly[j];
                    next[j + 1] ^= gfMul(poly[j], EXP[i]);
                }
                poly = next;
            }
            return poly;
        }
        function rsEncode(data, ecCount) {
            const gen = rsGen(ecCount);
            const buf = new Uint8Array(data.length + ecCount);
            buf.set(data);
            for (let i = 0; i < data.length; i++) {
                const c = buf[i];
                if (c !== 0) for (let j = 0; j < gen.length; j++) buf[i + j] ^= gfMul(gen[j], c);
            }
            return buf.slice(data.length);
        }

        // Bit buffer (Byte mode = 0100, 8-bit char count for v1-9)
        const bits = [];
        const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
        pushBits(4, 4);
        pushBits(bytes.length, 8);
        for (const b of bytes) pushBits(b, 8);
        const maxBits = dataLen * 8;
        pushBits(0, Math.min(4, maxBits - bits.length));
        while (bits.length % 8 !== 0) bits.push(0);
        const cw = [];
        for (let i = 0; i < bits.length; i += 8) {
            let v = 0;
            for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
            cw.push(v);
        }
        const pads = [0xec, 0x11];
        let pi = 0;
        while (cw.length < dataLen) cw.push(pads[pi++ % 2]);

        // Split into blocks & interleave
        const blockSize = Math.floor(dataLen / numBlocks);
        const dBlocks = [], eBlocks = [];
        for (let b = 0; b < numBlocks; b++) {
            const slice = cw.slice(b * blockSize, (b + 1) * blockSize);
            dBlocks.push(slice);
            eBlocks.push(rsEncode(slice, ecLen));
        }
        const finalCw = [];
        for (let i = 0; i < blockSize; i++) for (let b = 0; b < numBlocks; b++) finalCw.push(dBlocks[b][i]);
        for (let i = 0; i < ecLen; i++) for (let b = 0; b < numBlocks; b++) finalCw.push(eBlocks[b][i]);

        // Build matrix
        const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
        const res = Array.from({ length: size }, () => new Uint8Array(size));
        const setM = (r, c, v, isRes = true) => { if (r >= 0 && c >= 0 && r < size && c < size) { mod[r][c] = v ? 1 : 0; if (isRes) res[r][c] = 1; } };
        const placeFinder = (tr, tc) => {
            for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
                const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
                const on = inside && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
                setM(tr + r, tc + c, on);
            }
        };
        placeFinder(0, 0);
        placeFinder(0, size - 7);
        placeFinder(size - 7, 0);
        for (let i = 8; i < size - 8; i++) { setM(6, i, i % 2 === 0); setM(i, 6, i % 2 === 0); }
        setM(size - 8, 8, 1);
        if (align.length) {
            for (const r of align) for (const c of align) {
                if (res[r][c]) continue;
                for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
                    setM(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
                }
            }
        }
        // Reserve format areas
        for (let i = 0; i < 9; i++) { if (i !== 6) { res[8][i] = 1; res[i][8] = 1; } }
        for (let i = 0; i < 8; i++) { res[8][size - 1 - i] = 1; res[size - 1 - i][8] = 1; }

        // Place data bits (zigzag)
        const stream = [];
        for (const byte of finalCw) for (let i = 7; i >= 0; i--) stream.push((byte >> i) & 1);
        let bi = 0, dir = -1;
        for (let col = size - 1; col > 0; col -= 2) {
            if (col === 6) col--;
            for (let step = 0; step < size; step++) {
                const r = dir === -1 ? size - 1 - step : step;
                for (let dx = 0; dx < 2; dx++) {
                    const c = col - dx;
                    if (!res[r][c]) {
                        const bit = bi < stream.length ? stream[bi++] : 0;
                        // Mask pattern 0: (r + c) % 2 === 0
                        mod[r][c] = bit ^ (((r + c) % 2 === 0) ? 1 : 0);
                    }
                }
            }
            dir = -dir;
        }
        // Format info for EC-L (01) + Mask 0 (000) -> BCH = 0x77c4 (bit 14 = MSB, bit 0 = LSB)
        const fmt = 0x77c4;
        // Copy A (top-left around finder pattern)
        for (let i = 0; i < 6; i++) mod[i][8] = (fmt >> i) & 1;
        mod[7][8] = (fmt >> 6) & 1;
        mod[8][8] = (fmt >> 7) & 1;
        mod[8][7] = (fmt >> 8) & 1;
        for (let i = 0; i < 6; i++) mod[8][5 - i] = (fmt >> (9 + i)) & 1;
        // Copy B (bottom-left vertical + top-right horizontal)
        for (let i = 0; i < 7; i++) mod[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
        for (let i = 0; i < 8; i++) mod[8][size - 8 + i] = (fmt >> (7 - i)) & 1;
        let rects = '';
        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
                if (mod[r][c] === 1) rects += `<rect x="${c + 2}" y="${r + 2}" width="1" height="1" rx="0.22"/>`;
            }
        }
        const vb = size + 4;
        return `<svg viewBox="0 0 ${vb} ${vb}" width="176" height="176" class="invite-qr-svg" role="img" aria-label="QR Code"><rect width="${vb}" height="${vb}" fill="#ffffff" rx="2"/><g fill="#111827">${rects}</g></svg>`;
    }

    // --- 8. Room Invite Link + Auto-Join ?room=... ---
    const inviteBtn = document.getElementById('btn-share-room-invite');
    const inviteModal = document.getElementById('room-invite-modal');
    const closeInviteBtn = document.getElementById('close-invite-modal-btn');
    const inviteQrBox = document.getElementById('invite-qr-box');
    const inviteLinkInput = document.getElementById('invite-link-input');
    const inviteRoomLabel = document.getElementById('invite-room-label');
    const copyInviteBtn = document.getElementById('copy-invite-link-btn');

    if (inviteBtn && inviteModal) {
        inviteBtn.addEventListener('click', () => {
            if (!activeRoomId || activeRoomIsDM) {
                showToast('Invites work in rooms', { type: 'info' });
                return;
            }
            const url = `${window.location.origin}/?room=${encodeURIComponent(activeRoomId)}`;
            if (inviteLinkInput) inviteLinkInput.value = url;
            if (inviteRoomLabel) {
                const fromHeader = document.getElementById('current-room-name')?.textContent?.trim();
                const fromSettings = document.getElementById('room-settings-title-display')?.textContent?.trim();
                inviteRoomLabel.textContent = fromHeader || (fromSettings && fromSettings !== 'Room' ? fromSettings : activeRoomId);
            }
            if (inviteQrBox) inviteQrBox.innerHTML = generateQrSvg(url);
            openModalAnimated(inviteModal);
        });
    }
    if (closeInviteBtn && inviteModal) {
        closeInviteBtn.addEventListener('click', () => closeModalAnimated(inviteModal));
        inviteModal.addEventListener('click', (e) => { if (e.target === inviteModal) closeModalAnimated(inviteModal); });
    }
    if (copyInviteBtn && inviteLinkInput) {
        copyInviteBtn.addEventListener('click', async () => {
            const val = inviteLinkInput.value;
            try {
                await navigator.clipboard.writeText(val);
                showToast('Link copied');
            } catch (e) {
                inviteLinkInput.select();
                showToast('Select and copy link');
            }
        });
    }

    // Handle ?room=<id> deep link safely once signed in
    try {
        const params = new URLSearchParams(window.location.search);
        const pendingRoom = sanitizeId(params.get('room') || '');
        if (pendingRoom) {
            window.history.replaceState({}, document.title, window.location.pathname);
            let tries = 0;
            const t = setInterval(() => {
                tries++;
                if (tries > 40) return clearInterval(t);
                if (socket && socket.connected && currentUser && currentUser.name && roomListScreen && !roomListScreen.classList.contains('hidden')) {
                    clearInterval(t);
                    const found = (globalRoomList || []).find(r => r && r.id === pendingRoom);
                    if (found) joinRoomPrompt(found);
                    else joinRoom(pendingRoom, '', false);
                }
            }, 400);
        }
    } catch (e) { }
})();

// ==========================================
// ✨ KittChat v7.2: Swipe-Down Bottom Sheets + Save QR PNG
// ==========================================
(function initSheetsAndQrSave() {
    'use strict';

    // 1. Save Invite QR as crisp 512x512 PNG
    const saveQrBtn = document.getElementById('save-invite-qr-btn');
    if (saveQrBtn) {
        saveQrBtn.addEventListener('click', () => {
            const svgEl = document.querySelector('#invite-qr-box svg');
            if (!svgEl) return showToast('Open invite first', { type: 'error' });
            try {
                const xml = new XMLSerializer().serializeToString(svgEl);
                const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
                const blobUrl = URL.createObjectURL(svgBlob);
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = 512;
                    canvas.height = 512;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, 512, 512);
                    ctx.imageSmoothingEnabled = false;
                    ctx.drawImage(img, 32, 32, 448, 448);
                    URL.revokeObjectURL(blobUrl);
                    const pngUrl = canvas.toDataURL('image/png');
                    const a = document.createElement('a');
                    const rawRoom = (document.getElementById('invite-room-label')?.textContent || 'room')
                        .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'room';
                    a.href = pngUrl;
                    a.download = `kittchat-qr-${rawRoom}.png`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    showToast('QR saved');
                };
                img.onerror = () => {
                    URL.revokeObjectURL(blobUrl);
                    showToast('Could not save QR', { type: 'error' });
                };
                img.src = blobUrl;
            } catch (e) {
                showToast('Could not save QR', { type: 'error' });
            }
        });
    }

    // 2. Native-feeling swipe-down to dismiss bottom sheet modals
    document.querySelectorAll('.modal').forEach((modal) => {
        const sheet = modal.querySelector('.modal-content');
        if (!sheet || !sheet.querySelector('.modal-drag-pill')) return;

        let startY = 0;
        let currentDy = 0;
        let dragging = false;

        const onStart = (e) => {
            if (modal.classList.contains('hidden')) return;
            const touch = e.touches ? e.touches[0] : e;
            const onPill = !!e.target.closest('.modal-drag-pill, .modal-header-between, .pv-header-between, .poll-header-between');
            const scrollable = e.target.closest('.pv-list-scroll, .starred-messages-scroll, .poll-modal-body, .vault-body, #room-banned-list');
            if (!onPill && (e.target.closest('input, textarea, select, canvas') || (scrollable && scrollable.scrollTop > 0))) return;
            startY = touch.clientY;
            currentDy = 0;
            dragging = true;
            sheet.style.transition = 'none';
        };
        const onMove = (e) => {
            if (!dragging) return;
            const touch = e.touches ? e.touches[0] : e;
            const dy = touch.clientY - startY;
            if (dy <= 0) {
                currentDy = 0;
                sheet.style.transform = '';
                return;
            }
            currentDy = dy;
            sheet.style.transform = `translateY(${Math.min(dy, 420)}px)`;
            if (e.cancelable && dy > 8) e.preventDefault();
        };
        const onEnd = () => {
            if (!dragging) return;
            dragging = false;
            sheet.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
            if (currentDy >= 88) {
                sheet.style.transform = 'translateY(105%)';
                setTimeout(() => {
                    sheet.style.transform = '';
                    sheet.style.transition = '';
                    if (typeof closeModalAnimated === 'function') closeModalAnimated(modal);
                    else modal.classList.add('hidden');
                }, 160);
            } else {
                sheet.style.transform = '';
                setTimeout(() => { sheet.style.transition = ''; }, 240);
            }
            currentDy = 0;
        };

        sheet.addEventListener('touchstart', onStart, { passive: true });
        sheet.addEventListener('touchmove', onMove, { passive: false });
        sheet.addEventListener('touchend', onEnd, { passive: true });
        sheet.addEventListener('touchcancel', onEnd, { passive: true });
    });
})();
