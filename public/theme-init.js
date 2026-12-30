(function () {
    try {
        var theme = localStorage.getItem('chitchat_theme') || 'emerald';
        if (theme && theme !== 'light') {
            document.documentElement.setAttribute('data-theme', theme);
        } else {
            document.documentElement.removeAttribute('data-theme');
        }
        var fontSize = localStorage.getItem('chitchat_font_size');
        if (fontSize && /^\d{2}px$/.test(fontSize)) {
            document.documentElement.style.setProperty('--chat-font-size', fontSize);
        }

        // Auto-detect low-RAM / budget phones (<= 4GB RAM or <= 4 CPU threads)
        var mode = localStorage.getItem('chitchat_lite_mode') || 'auto';
        var autoLow = false;
        var ua = (navigator.userAgent || '');
        if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4) autoLow = true;
        else if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4) autoLow = true;
        else if (navigator.connection && navigator.connection.saveData) autoLow = true;
        else if (/Android/i.test(ua) && navigator.maxTouchPoints > 0 && typeof navigator.deviceMemory === 'undefined') autoLow = true;
        else if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) autoLow = true;

        var useLite = mode === 'on' ? true : (mode === 'off' ? false : autoLow);
        document.documentElement.classList.toggle('kitt-lite', useLite);
        window.__kittLiteAuto = autoLow;
        window.__setKittLiteMode = function (nextMode) {
            var m = (nextMode === 'on' || nextMode === 'off') ? nextMode : 'auto';
            try { localStorage.setItem('chitchat_lite_mode', m); } catch (e) { }
            var lite = m === 'on' ? true : (m === 'off' ? false : autoLow);
            document.documentElement.classList.toggle('kitt-lite', lite);
            return lite;
        };
    } catch (e) { }
})();
