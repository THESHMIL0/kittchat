/* KittChat v40 — CSP-Safe, Zero-Emoji SVG Cute Effects Engine (4GB RAM Optimized) */
(function () {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const LAYER_ID = 'v40-fx-layer';

    let cleanupTimer = null;
    let lastEffectKey = '';
    let lastEffectAt = 0;

    function isLiteMode() {
        return document.documentElement.classList.contains('kitt-lite');
    }

    function prefersReducedMotion() {
        try {
            return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (e) {
            return false;
        }
    }

    function rand(min, max) {
        return min + Math.random() * (max - min);
    }

    function pick(arr) {
        return arr[Math.floor(Math.random() * arr.length)];
    }

    function svgEl(tag, attrs, parent) {
        const el = document.createElementNS(SVG_NS, tag);
        if (attrs) {
            for (const key in attrs) {
                if (Object.prototype.hasOwnProperty.call(attrs, key)) {
                    el.setAttribute(key, String(attrs[key]));
                }
            }
        }
        if (parent) parent.appendChild(el);
        return el;
    }

    function makeSvg(viewBox) {
        return svgEl('svg', {
            viewBox: viewBox || '0 0 24 24',
            fill: 'none',
            'aria-hidden': 'true'
        });
    }

    // Crisp vector icon factories (zero raw emojis)
    function iconHeart(color, highlight) {
        const svg = makeSvg('0 0 24 24');
        svgEl('path', {
            d: 'M12 20.6s-7.4-4.5-9.5-8.9C.9 8.2 2.9 4.5 6.8 4.5c2 0 3.7 1.1 5.2 2.9 1.5-1.8 3.2-2.9 5.2-2.9 3.9 0 5.9 3.7 4.3 7.2-2.1 4.4-9.5 8.9-9.5 8.9z',
            fill: color
        }, svg);
        if (highlight !== false) {
            svgEl('path', {
                d: 'M6.8 7.3c-1.4 0-2.4.9-2.7 2.2',
                stroke: 'rgba(255,255,255,0.68)',
                'stroke-width': '1.6',
                'stroke-linecap': 'round'
            }, svg);
        }
        return svg;
    }

    function iconDoubleHeart(mainColor, accentColor) {
        const svg = makeSvg('0 0 64 64');
        svgEl('circle', {
            cx: '32', cy: '32', r: '29',
            fill: 'rgba(244,63,94,0.14)'
        }, svg);
        svgEl('path', {
            d: 'M32 51s-16.5-10-21.2-19.8C7.2 23.4 11.7 15 20.3 15c4.5 0 8.3 2.5 11.7 6.5C35.4 17.5 39.2 15 43.7 15c8.6 0 13.1 8.4 9.5 16.2C48.5 41 32 51 32 51z',
            fill: mainColor
        }, svg);
        svgEl('path', {
            d: 'M20.2 22.2c-2.6 0-4.6 1.6-5.2 4.1',
            stroke: 'rgba(255,255,255,0.72)',
            'stroke-width': '2.6',
            'stroke-linecap': 'round'
        }, svg);
        svgEl('path', {
            d: 'M48.5 19.2s-4.2-2.6-5.4-5.1c-.9-2 .2-4.1 2.4-4.1 1.1 0 2.1.6 3 1.7.9-1.1 1.9-1.7 3-1.7 2.2 0 3.3 2.1 2.4 4.1-1.2 2.5-5.4 5.1-5.4 5.1z',
            fill: accentColor || '#fda4af'
        }, svg);
        return svg;
    }

    function iconKissMark(color) {
        const svg = makeSvg('0 0 36 24');
        // Upper lip
        svgEl('path', {
            d: 'M2.5 11.6C6.4 6.2 12.2 4.5 15.8 7.5c1 .8 1.7 1.3 2.2 1.3s1.2-.5 2.2-1.3c3.6-3 9.4-1.3 13.3 4.1-4.8-.6-9.7.9-15.5.9s-10.7-1.5-15.5-.9z',
            fill: color
        }, svg);
        // Lower lip
        svgEl('path', {
            d: 'M3.5 13.2c4.4 0 9.1 1.3 14.5 1.3s10.1-1.3 14.5-1.3c-3.1 4.9-8.6 7.8-14.5 7.8s-11.4-2.9-14.5-7.8z',
            fill: color
        }, svg);
        svgEl('path', {
            d: 'M11.5 16.5c2 1.1 4.4 1.5 6.8 1.4',
            stroke: 'rgba(255,255,255,0.58)',
            'stroke-width': '1.4',
            'stroke-linecap': 'round'
        }, svg);
        return svg;
    }

    function iconRibbonBow(color, knotColor) {
        const svg = makeSvg('0 0 28 24');
        svgEl('path', {
            d: 'M14 11.5C9.5 6 2.8 4.8 3.2 11.5c.3 4.8 5.2 4.5 10.8 0z',
            fill: color
        }, svg);
        svgEl('path', {
            d: 'M14 11.5c4.5-5.5 11.2-6.7 10.8 0-.3 4.8-5.2 4.5-10.8 0z',
            fill: color
        }, svg);
        svgEl('path', {
            d: 'M12.6 13.2L8.4 21.2l3.4-1.4L14 21.4M15.4 13.2l4.2 8-3.4-1.4-2.2 1.6',
            stroke: color,
            'stroke-width': '2.4',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round'
        }, svg);
        svgEl('circle', { cx: '14', cy: '11.8', r: '3', fill: knotColor || '#fff1f2' }, svg);
        return svg;
    }

    function iconPetalBlossom(color, centerColor) {
        const svg = makeSvg('0 0 24 24');
        const angles = [0, 72, 144, 216, 288];
        for (let i = 0; i < angles.length; i++) {
            svgEl('ellipse', {
                cx: '12', cy: '6.6', rx: '3.2', ry: '4.6',
                fill: color,
                transform: `rotate(${angles[i]} 12 12)`
            }, svg);
        }
        svgEl('circle', { cx: '12', cy: '12', r: '2.5', fill: centerColor || '#fef08a' }, svg);
        return svg;
    }

    function iconSparkle(color) {
        const svg = makeSvg('0 0 24 24');
        svgEl('path', {
            d: 'M12 2.2l2.1 6.7c.2.5.6.9 1.1 1.1l6.6 2.1-6.6 2.1c-.5.2-.9.6-1.1 1.1L12 21.8l-2.1-6.5c-.2-.5-.6-.9-1.1-1.1L2.2 12l6.6-2.1c.5-.2.9-.6 1.1-1.1L12 2.2z',
            fill: color
        }, svg);
        return svg;
    }

    function iconStar5(color) {
        const svg = makeSvg('0 0 24 24');
        svgEl('path', {
            d: 'M12 2.6l2.8 5.9 6.5.9-4.7 4.5 1.1 6.5L12 17.3l-5.7 3.1 1.1-6.5-4.7-4.5 6.5-.9L12 2.6z',
            fill: color
        }, svg);
        return svg;
    }

    function iconMoon(color, accent) {
        const svg = makeSvg('0 0 48 48');
        svgEl('circle', { cx: '24', cy: '24', r: '21', fill: 'rgba(167,139,250,0.14)' }, svg);
        svgEl('path', {
            d: 'M30.5 10.5A14.5 14.5 0 1 0 38.5 34 11.2 11.2 0 1 1 30.5 10.5z',
            fill: color
        }, svg);
        svgEl('path', {
            d: 'M35.5 11l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3z',
            fill: accent || '#fef08a'
        }, svg);
        return svg;
    }

    function iconSun(coreColor, rayColor) {
        const svg = makeSvg('0 0 64 64');
        for (let i = 0; i < 8; i++) {
            svgEl('rect', {
                x: '30', y: '5', width: '4', height: '10', rx: '2',
                fill: rayColor || '#fde047',
                transform: `rotate(${i * 45} 32 32)`
            }, svg);
        }
        svgEl('circle', { cx: '32', cy: '32', r: '14', fill: coreColor || '#fbbf24' }, svg);
        svgEl('path', {
            d: 'M25.5 27a8 8 0 0 1 6.5-3.2',
            stroke: 'rgba(255,255,255,0.65)',
            'stroke-width': '2.2',
            'stroke-linecap': 'round'
        }, svg);
        return svg;
    }

    function iconCloud(fillColor, outlineColor) {
        const svg = makeSvg('0 0 64 42');
        const attrs = {
            d: 'M16 34h33a10 10 0 0 0 1.4-19.9A14 14 0 0 0 24 10.5 11 11 0 0 0 16 34z',
            fill: fillColor || '#cbd5e1'
        };
        if (outlineColor) {
            attrs.stroke = outlineColor;
            attrs['stroke-width'] = '2';
        }
        svgEl('path', attrs, svg);
        svgEl('path', {
            d: 'M18.5 29.5h28',
            stroke: 'rgba(255,255,255,0.52)',
            'stroke-width': '2',
            'stroke-linecap': 'round'
        }, svg);
        return svg;
    }

    function iconHugEmbrace() {
        const svg = makeSvg('0 0 64 64');
        svgEl('circle', { cx: '32', cy: '32', r: '27', fill: 'rgba(251,146,60,0.16)' }, svg);
        // Stylized hugging arms cradling a heart
        svgEl('path', {
            d: 'M32 45.5s-11.8-7.2-15.2-14.2C14.3 25.8 17.5 20 23.6 20c3.2 0 5.9 1.8 8.4 4.7 2.5-2.9 5.2-4.7 8.4-4.7 6.1 0 9.3 5.8 6.8 11.3-3.4 7-15.2 14.2-15.2 14.2z',
            fill: '#fb7185'
        }, svg);
        svgEl('path', {
            d: 'M11 33.5c0 9.5 7.2 16 17.2 17.2M53 33.5c0 9.5-7.2 16-17.2 17.2',
            stroke: '#fb923c',
            'stroke-width': '4.2',
            'stroke-linecap': 'round'
        }, svg);
        svgEl('circle', { cx: '13.5', cy: '28', r: '3.2', fill: '#fdba74' }, svg);
        svgEl('circle', { cx: '50.5', cy: '28', r: '3.2', fill: '#fdba74' }, svg);
        return svg;
    }

    function iconDrop(color) {
        const svg = makeSvg('0 0 18 24');
        svgEl('path', {
            d: 'M9 2.2C9 2.2 2.4 10.6 2.4 15.2a6.6 6.6 0 0 0 13.2 0C15.6 10.6 9 2.2 9 2.2z',
            fill: color
        }, svg);
        svgEl('path', {
            d: 'M6.6 13.6a2.8 2.8 0 0 0-.2 2.6',
            stroke: 'rgba(255,255,255,0.65)',
            'stroke-width': '1.4',
            'stroke-linecap': 'round'
        }, svg);
        return svg;
    }

    function iconZzz(color) {
        const svg = makeSvg('0 0 24 24');
        svgEl('path', {
            d: 'M5 7h14L6 17h13',
            stroke: color,
            'stroke-width': '3',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round'
        }, svg);
        return svg;
    }

    function getLayer() {
        const existing = document.getElementById(LAYER_ID);
        if (existing) existing.remove();
        if (cleanupTimer) {
            clearTimeout(cleanupTimer);
            cleanupTimer = null;
        }
        const layer = document.createElement('div');
        layer.id = LAYER_ID;
        layer.className = 'v40-fx-layer';
        layer.setAttribute('aria-hidden', 'true');
        return layer;
    }

    function scheduleCleanup(layer, ms) {
        cleanupTimer = setTimeout(() => {
            if (layer && layer.parentNode) layer.remove();
            cleanupTimer = null;
        }, ms);
    }

    function addWash(layer, kind, durSec) {
        const wash = document.createElement('div');
        wash.className = `v40-fx-wash v40-wash-${kind}`;
        wash.style.setProperty('--v40-wash-dur', `${durSec}s`);
        layer.appendChild(wash);
    }

    function placeParticle(layer, cls, svg, sizePx, styles, vars) {
        const node = document.createElement('div');
        node.className = `v40-particle ${cls}`;
        node.style.width = `${sizePx}px`;
        node.style.height = `${sizePx}px`;
        if (styles) {
            for (const k in styles) {
                if (Object.prototype.hasOwnProperty.call(styles, k)) {
                    node.style[k] = styles[k];
                }
            }
        }
        if (vars) {
            for (const k in vars) {
                if (Object.prototype.hasOwnProperty.call(vars, k)) {
                    node.style.setProperty(k, vars[k]);
                }
            }
        }
        node.appendChild(svg);
        layer.appendChild(node);
        return node;
    }

    function triggerFeedback(kind) {
        try {
            if (typeof hapticFeedback === 'function') {
                hapticFeedback(kind === 'love' || kind === 'kiss' ? 'heavy' : 'light');
            }
            if (typeof playUiSound === 'function' && (kind === 'love' || kind === 'kiss')) {
                playUiSound('pop');
            }
        } catch (e) { }
    }

    // Distinct effect renderers
    function renderKiss(layer, lite) {
        addWash(layer, 'kiss', lite ? 2.2 : 3.2);
        const count = lite ? 7 : 13;
        const factories = [
            () => iconKissMark('#f43f5e'),
            () => iconKissMark('#ec4899'),
            () => iconHeart('#fb7185'),
            () => iconHeart('#f472b6'),
            () => iconPetalBlossom('#f9a8d4', '#fef08a'),
            () => iconRibbonBow('#fb7185', '#ffe4e6'),
            () => iconSparkle('#fde047')
        ];
        for (let i = 0; i < count; i++) {
            const isKiss = i < (lite ? 3 : 5);
            const svg = isKiss ? iconKissMark(i % 2 === 0 ? '#f43f5e' : '#ec4899') : pick(factories)();
            const size = isKiss ? Math.round(rand(30, 42)) : Math.round(rand(22, 34));
            const band = 78 / count;
            const left = 6 + i * band + rand(0, band * 0.65);
            placeParticle(
                layer,
                'v40-kiss-item',
                svg,
                size,
                {
                    left: `${Math.min(86, left).toFixed(1)}%`,
                    animationDuration: `${rand(lite ? 2.1 : 2.6, lite ? 2.8 : 3.4).toFixed(2)}s`,
                    animationDelay: `${((i % 4) * 0.14 + rand(0, 0.12)).toFixed(2)}s`
                },
                {
                    '--v40-sway': `${rand(-28, 28).toFixed(1)}px`,
                    '--v40-r0': `${rand(-16, 16).toFixed(1)}deg`,
                    '--v40-r1': `${rand(-10, 10).toFixed(1)}deg`,
                    '--v40-r2': `${rand(-22, 22).toFixed(1)}deg`
                }
            );
        }
        return lite ? 3400 : 4200;
    }

    function renderBaby(layer, lite) {
        addWash(layer, 'baby', lite ? 2.0 : 2.8);
        const count = lite ? 6 : 11;
        const factories = [
            () => iconHeart('#fda4af'),
            () => iconHeart('#fb7185'),
            () => iconHeart('#f9a8d4'),
            () => iconPetalBlossom('#fbcfe8', '#fef3c7'),
            () => iconSparkle('#fcd34d')
        ];
        for (let i = 0; i < count; i++) {
            const svg = pick(factories)();
            const size = Math.round(rand(18, 28));
            placeParticle(
                layer,
                'v40-baby-item',
                svg,
                size,
                {
                    left: `${rand(8, 86).toFixed(1)}%`,
                    animationDuration: `${rand(lite ? 2.0 : 2.4, lite ? 2.7 : 3.2).toFixed(2)}s`,
                    animationDelay: `${rand(0, 0.6).toFixed(2)}s`
                },
                {
                    '--v40-sway': `${rand(-32, 32).toFixed(1)}px`,
                    '--v40-r0': `${rand(-15, 15).toFixed(1)}deg`,
                    '--v40-r1': `${rand(-12, 12).toFixed(1)}deg`,
                    '--v40-r2': `${rand(-20, 20).toFixed(1)}deg`
                }
            );
        }
        return lite ? 3200 : 3900;
    }

    function renderLove(layer, lite) {
        addWash(layer, 'love', lite ? 2.2 : 2.8);
        const hero = document.createElement('div');
        hero.className = 'v40-love-hero';
        hero.appendChild(iconDoubleHeart('#f43f5e', '#fda4af'));
        layer.appendChild(hero);

        const count = lite ? 6 : 12;
        const palette = ['#f43f5e', '#fb7185', '#ec4899', '#fda4af'];
        for (let i = 0; i < count; i++) {
            const angle = (Math.PI * 2 * i) / count + rand(-0.18, 0.18);
            const dist = rand(lite ? 82 : 95, lite ? 132 : 165);
            const dx = Math.cos(angle) * dist;
            const dy = Math.sin(angle) * dist - 14;
            const size = Math.round(rand(16, 26));
            const svg = i % 3 === 0 ? iconSparkle('#fde047') : iconHeart(pick(palette));
            placeParticle(
                layer,
                'v40-burst-item',
                svg,
                size,
                {
                    marginLeft: `${-size / 2}px`,
                    marginTop: `${-size / 2}px`,
                    animationDuration: `${rand(1.3, 1.85).toFixed(2)}s`,
                    animationDelay: `${rand(0.06, 0.28).toFixed(2)}s`
                },
                {
                    '--v40-dx': `${dx.toFixed(1)}px`,
                    '--v40-dy': `${dy.toFixed(1)}px`,
                    '--v40-r2': `${rand(-28, 28).toFixed(1)}deg`
                }
            );
        }
        return 2900;
    }

    function renderMiss(layer, lite) {
        addWash(layer, 'miss', lite ? 2.2 : 3.0);
        const moon = document.createElement('div');
        moon.className = 'v40-miss-moon';
        moon.appendChild(iconMoon('#8b5cf6', '#facc15'));
        layer.appendChild(moon);

        const count = lite ? 6 : 12;
        const starColors = ['#f59e0b', '#a78bfa', '#818cf8', '#60a5fa'];
        for (let i = 0; i < count; i++) {
            const size = Math.round(rand(13, 23));
            const svg = i % 2 === 0 ? iconSparkle(pick(starColors)) : iconStar5(pick(starColors));
            placeParticle(
                layer,
                'v40-twinkle-item',
                svg,
                size,
                {
                    left: `${rand(10, 88).toFixed(1)}%`,
                    top: `${rand(22, 68).toFixed(1)}%`,
                    animationDuration: `${rand(1.8, 2.5).toFixed(2)}s`,
                    animationDelay: `${rand(0, 0.55).toFixed(2)}s`
                }
            );
        }
        return 3300;
    }

    function renderHug(layer, lite) {
        addWash(layer, 'hug', lite ? 2.0 : 2.6);
        const ring1 = document.createElement('div');
        ring1.className = 'v40-hug-ring';
        layer.appendChild(ring1);
        if (!lite) {
            const ring2 = document.createElement('div');
            ring2.className = 'v40-hug-ring is-alt';
            layer.appendChild(ring2);
        }

        const hero = document.createElement('div');
        hero.className = 'v40-hug-hero';
        hero.appendChild(iconHugEmbrace());
        layer.appendChild(hero);

        const count = lite ? 5 : 9;
        for (let i = 0; i < count; i++) {
            const angle = (Math.PI * 2 * i) / count;
            const dist = rand(72, lite ? 105 : 130);
            const size = Math.round(rand(16, 22));
            const svg = i % 2 === 0 ? iconHeart('#fb923c') : iconHeart('#fda4af');
            placeParticle(
                layer,
                'v40-burst-item',
                svg,
                size,
                {
                    marginLeft: `${-size / 2}px`,
                    marginTop: `${-size / 2}px`,
                    animationDuration: `${rand(1.5, 2.0).toFixed(2)}s`,
                    animationDelay: `${rand(0.1, 0.35).toFixed(2)}s`
                },
                {
                    '--v40-dx': `${(Math.cos(angle) * dist).toFixed(1)}px`,
                    '--v40-dy': `${(Math.sin(angle) * dist).toFixed(1)}px`,
                    '--v40-r2': `${rand(-20, 20).toFixed(1)}deg`
                }
            );
        }
        return 2800;
    }

    function renderGm(layer, lite) {
        addWash(layer, 'gm', lite ? 2.2 : 2.9);
        const sun = document.createElement('div');
        sun.className = 'v40-gm-sun';
        sun.appendChild(iconSun('#fbbf24', '#fde047'));
        layer.appendChild(sun);

        const clouds = lite ? 2 : 3;
        for (let i = 0; i < clouds; i++) {
            const w = Math.round(rand(56, 76));
            placeParticle(
                layer,
                'v40-cloud-drift',
                iconCloud('#fff7ed', '#fdba74'),
                w,
                {
                    left: `${i === 0 ? 12 : (i === 1 ? 64 : 38)}%`,
                    top: `${rand(26, 48).toFixed(1)}%`,
                    animationDuration: `${rand(2.4, 3.1).toFixed(2)}s`,
                    animationDelay: `${(i * 0.14).toFixed(2)}s`
                },
                {
                    '--v40-sx': `${i % 2 === 0 ? -24 : 24}px`,
                    '--v40-dx': `${i % 2 === 0 ? 34 : -34}px`
                }
            );
        }

        const sparkles = lite ? 4 : 8;
        for (let i = 0; i < sparkles; i++) {
            const size = Math.round(rand(14, 22));
            placeParticle(
                layer,
                'v40-twinkle-item',
                iconSparkle(i % 2 === 0 ? '#fbbf24' : '#fef08a'),
                size,
                {
                    left: `${rand(12, 86).toFixed(1)}%`,
                    top: `${rand(24, 72).toFixed(1)}%`,
                    animationDuration: `${rand(1.6, 2.2).toFixed(2)}s`,
                    animationDelay: `${rand(0.1, 0.55).toFixed(2)}s`
                }
            );
        }
        return 3200;
    }

    function renderGn(layer, lite) {
        addWash(layer, 'gn', lite ? 2.2 : 3.0);
        const moon = document.createElement('div');
        moon.className = 'v40-miss-moon';
        moon.appendChild(iconMoon('#a5b4fc', '#fde68a'));
        layer.appendChild(moon);

        const zCount = lite ? 2 : 3;
        for (let i = 0; i < zCount; i++) {
            const size = 18 + i * 5;
            placeParticle(
                layer,
                'v40-zzz-item',
                iconZzz(i === 0 ? '#a5b4fc' : '#818cf8'),
                size,
                {
                    left: `${55 + i * 5}%`,
                    top: `${36 - i * 4}%`,
                    animationDuration: `${(1.9 + i * 0.25).toFixed(2)}s`,
                    animationDelay: `${(0.18 + i * 0.3).toFixed(2)}s`
                },
                {
                    '--v40-sway': `${16 + i * 6}px`
                }
            );
        }

        const stars = lite ? 4 : 9;
        for (let i = 0; i < stars; i++) {
            const size = Math.round(rand(12, 21));
            placeParticle(
                layer,
                'v40-twinkle-item',
                i % 2 === 0 ? iconStar5('#facc15') : iconSparkle('#a5b4fc'),
                size,
                {
                    left: `${rand(8, 88).toFixed(1)}%`,
                    top: `${rand(22, 66).toFixed(1)}%`,
                    animationDuration: `${rand(1.9, 2.6).toFixed(2)}s`,
                    animationDelay: `${rand(0, 0.6).toFixed(2)}s`
                }
            );
        }
        return 3300;
    }

    function renderSorry(layer, lite) {
        addWash(layer, 'sorry', lite ? 2.1 : 2.8);
        const cloud = document.createElement('div');
        cloud.className = 'v40-sorry-cloud';
        cloud.appendChild(iconCloud('#94a3b8'));
        layer.appendChild(cloud);

        const drops = lite ? 4 : 8;
        for (let i = 0; i < drops; i++) {
            const isHeart = i % 3 === 0;
            const size = isHeart ? 18 : 13;
            placeParticle(
                layer,
                'v40-drop-item',
                isHeart ? iconHeart('#5eead4', false) : iconDrop('#7dd3fc'),
                size,
                {
                    left: `${rand(38, 60).toFixed(1)}%`,
                    top: '42%',
                    animationDuration: `${rand(1.4, 2.0).toFixed(2)}s`,
                    animationDelay: `${rand(0.1, 0.72).toFixed(2)}s`
                },
                {
                    '--v40-sway': `${rand(-10, 10).toFixed(1)}px`
                }
            );
        }
        return 3000;
    }

    const RENDERERS = {
        kiss: renderKiss,
        baby: renderBaby,
        love: renderLove,
        miss: renderMiss,
        hug: renderHug,
        gm: renderGm,
        gn: renderGn,
        sorry: renderSorry
    };

    // Priority order so specific couple phrases beat broader pet names
    const RULES = [
        { key: 'love', re: /\b(?:i\s+l+o+v+e+\s+(?:y+o+u+|u+)|i\s+l+u+v+\s+(?:y+o+u+|u+)|l+o+v+e+\s+(?:y+o+u+|u+|y+a+)|l+u+v+\s+(?:y+o+u+|u+|y+a+)|i+l+y+|my\s+love)\b|(?:^|\s)i\s*<3(?:\s*(?:u|you))?(?=$|\s|[!.,?~])/i },
        { key: 'miss', re: /\b(?:i\s+m+i+s+s+\s+(?:y+o+u+|u+)|m+i+s+s+\s+(?:y+o+u+|u+|y+a+)|missing\s+(?:y+o+u+|u+)|imissu)\b/i },
        { key: 'kiss', re: /(?:theshmil|galliya|a+l+f+i+y+a+|\bm+u+a+h+\b|\bm+w+a+h+\b|\bk+i+s+s+(?:es|ing|y|u)?\b|\bchum+a+\b|\bpeck\b)/i },
        { key: 'hug', re: /\b(?:h+u+g+s?|hugging|cuddle+s?|cuddling|snuggle+s?|tight\s+hug)\b/i },
        { key: 'gm', re: /\b(?:good\s+m+o+r+n+i+n+g+|g+m+)\b/i },
        { key: 'gn', re: /\b(?:good\s+n+i+g+h+t+|g+n+|sweet\s+dreams?|sleep\s+(?:well|tight)|nighty)\b/i },
        { key: 'sorry', re: /\b(?:sorry+|forgive\s+me)\b/i },
        { key: 'baby', re: /\b(?:b+b+y+|b+a+b+y+|b+a+b+e+s?|b+u+b+u+|c+u+t+i+e+|c+u+t+u+|d+a+r+l+i+n+g+|j+a+a+n+[ue]?|s+h+o+n+a+|sweetheart|p+o+o+k+i+e+|habibi|honey|princess|munchkin)\b/i }
    ];

    function detectCuteEffect(text) {
        if (!text || typeof text !== 'string') return null;
        const clean = text.trim();
        if (!clean || clean.length > 500) return null;
        for (let i = 0; i < RULES.length; i++) {
            if (RULES[i].re.test(clean)) return RULES[i].key;
        }
        return null;
    }

    function playCuteEffect(kind, opts) {
        const key = RENDERERS[kind] ? kind : 'kiss';
        const now = Date.now();
        const force = !!(opts && opts.force);
        if (!force) {
            if (key === lastEffectKey && now - lastEffectAt < 1100) return false;
            if (now - lastEffectAt < 450) return false;
        }
        lastEffectKey = key;
        lastEffectAt = now;

        triggerFeedback(key);
        const layer = getLayer();
        const lite = isLiteMode() || prefersReducedMotion();
        const durationMs = RENDERERS[key](layer, lite);
        document.body.appendChild(layer);
        scheduleCleanup(layer, durationMs);
        return true;
    }

    function triggerCuteEffectForText(text) {
        const kind = detectCuteEffect(text);
        if (!kind) return null;
        return playCuteEffect(kind) ? kind : null;
    }

    window.detectCuteEffect = detectCuteEffect;
    window.playCuteEffect = playCuteEffect;
    window.triggerCuteEffectForText = triggerCuteEffectForText;
    window.triggerKissSvgEffect = function () {
        return playCuteEffect('kiss');
    };
})();
