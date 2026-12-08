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
    } catch (e) { }
})();
