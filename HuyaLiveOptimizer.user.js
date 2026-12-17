// ==UserScript==
// @name         虎牙直播优化器 | HuyaLiveOptimizer
// @namespace    https://github.com/mks155
// @homepageURL  https://github.com/mks155/HuyaLiveOptimizer
// @icon         https://raw.githubusercontent.com/mks155/HuyaLiveOptimizer/main/docs/icon.svg
// @version      2.7.6
// @description  虎牙直播间一站式增强：免扫码高画质、自动最高清晰度与观影模式；弹幕 +1 复读、↑↓ 发送历史、自动配色；粉丝团自动打卡；广告与主播推荐拦截；直播时移（←/→ 快退快进、R 回直播）；整站暗色等功能
// @author       mks155
// @copyright    2025, mks155 (https://github.com/mks155)
// @match        *://*.huya.com/*
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_getResourceText
// @resource     icon https://raw.githubusercontent.com/mks155/HuyaLiveOptimizer/main/docs/icon.svg
// @license      Apache-2.0
// @noframes
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // 顶层只取引用不解析；解析推迟到打开设置面板时
    const SELF_SRC = (document.currentScript && document.currentScript.textContent) || '';
    const META = (typeof GM_info !== 'undefined' && GM_info.script) || {};

    /** 版本号与图标的唯一来源：TM 给 GM_info，其余引擎读自身源码 */
    function meta(key) {
        if (key in META) return META[key] || '';
        const m = SELF_SRC && new RegExp('^[ \\t]*//[ \\t]*@' + key + '[ \\t]+(.+?)[ \\t]*$', 'm').exec(SELF_SRC);
        return m ? m[1] : '';
    }

    /**
     * 设置按钮图标。@icon 指向的 raw.githubusercontent.com 被虎牙 CSP img-src 拦下，
     * 改用 @resource 取 SVG 源码转成 data: URI。
     */
    function optimizerIconImg() {
        let svg = '';
        try {
            svg = (typeof GM_getResourceText === 'function' && GM_getResourceText('icon')) || '';
        } catch (e) {
        }
        if (!svg) {
            const url = meta('icon');
            return url ? `<img src="${escapeHtml(url)}" alt="">` : '';
        }
        const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        return `<img src="${escapeHtml(src)}" alt="">`;
    }

    // 存储键即日志前缀；沿用旧键名，改了会丢用户已有设置
    const NS = 'huya_optimizer';
    const MAX_HISTORY = 20;

    /** 全站画质档位（高 → 低）。默认最高；用户选的档房间没有则回退最高。 */
    const STANDARD_QUALITIES = [
        '4K',
        '2K',
        '蓝光50M',
        '蓝光30M',
        '蓝光20M',
        '蓝光15M',
        '蓝光10M',
        '蓝光8M',
        '蓝光4M',
        '超清',
        '流畅'
    ];
    const QUALITY_AUTO = '';

    const MAX_TRIES = 3;

    const FANS_BADGE_DELAY = 10000;
    const FANS_CHECKIN_DELAY = 15000;
    const FANS_BADGE_RETRY = 6000;

    // 单轮 attempt 可长达十几秒，MAX_TRIES 之外另留墙钟兜底
    const PLAYER_RETRY_BUDGET = 60000;
    const PLAYER_RETRY_GAP = 2500;
    // 落定后在这两个时间点复核画质（站侧起播过程中会改回默认档）
    const PLAYER_SETTLE_DELAYS = [4000, 12000];
    // 复核补跑上限，防「复核→重跑→再复核」死循环
    const PLAYER_SETTLE_MAX_FIX = 2;

    const THEME_MODES = ['auto', 'light', 'dark'];
    const THEME_LABEL = { auto: '跟随浏览器', light: '白天', dark: '夜晚' };
    const THEME_ICON = {
        auto: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="2.5" y="4" width="19" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 20.5h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 13.5V8.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.5" fill="currentColor"/></svg>',
        light: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
        dark: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.7 8.7 0 1 0 10.7 10.7z" fill="currentColor"/></svg>'
    };

    const DEFAULT_SETTINGS = {
        targetQuality: QUALITY_AUTO,
        autoTheater: true,
        enableScreenPlusOne: true,
        enableDanmakuHistory: true,
        enableFansBadge: true,
        enableFansCheckIn: true,
        // 小程序帧 / 开屏贴片 / 公屏广告 / 活动弹窗
        enableAdBlock: true,
        // 主播推荐：左下角图标、推荐面板、扫码试玩浮窗（主播接的游戏推广）
        enablePresenterRec: true,
        // 直播时移：←/→ 快退快进 10s，R 回直播
        enableLiveSeek: true,
        // auto=跟随浏览器 / light=白天 / dark=夜晚
        themeMode: 'auto'
    };

    const SEL = {
        theaterBtn: '#player-fullpage-btn',
        theaterOn: 'player-narrowpage',
        qualityList: '.player-videotype-list li',
        qualityCurrent: '.player-videotype-cur',
        giftRightUl: '.player-gift-right ul',
        nobleBtn: '#player-noble-btn',
        danmuWrap: '#danmuwrap, #player-danmu-wrap, .danmu-wrap',
        danmuItem: ['.danmu-item', '.player-danmu-item'],
        sendBtn: '#msg_send_bt',
        // 弹幕颜色面板两套并存：粉丝团房间是 React portal（onMouseEnter）；
        // 赛事房间走 DOM 的 #J-room-club-color（jQuery mouseover）
        fansBarragePortal: '.J_PortalChatPanelRoot',
        fansBarrageHead: '[class*="PanelHd--"]',
        fansBarrageItem: '[class*="item--"]',
        fansClubColorPanel: '#J-room-club-color',
        fansClubColorList: '#J-color-list-club > li',
        // 两套实现监听的事件不同，mouseover 与 mouseenter 都要派
        fansBarrageTrigger: '#J-room-chat-color',
        inputCandidates: [
            '#pub_msg_input',
            '.chat-room__input input[type="text"]',
            '.chat-room__input input:not([type="button"]):not([type="submit"])',
            '.chat-room__input textarea',
            '.chat-room__input [contenteditable="true"]',
            '.chat-speaker input',
            '.chat-speaker [contenteditable="true"]',
            '#chatRoom input[type="text"]',
            '#chatRoom [contenteditable="true"]'
        ]
    };

    // ---------- storage ----------
    const store = {
        get(key, fallback) {
            try {
                const raw = GM_getValue(key, null);
                if (raw == null) return fallback;
                return raw;
            } catch (e) {
                warn('store.get 失败', e);
                return fallback;
            }
        },
        set(key, value) {
            try {
                GM_setValue(key, value);
                return true;
            } catch (e) {
                warn('store.set 失败', e);
                return false;
            }
        }
    };

    function loadStore() {
        const saved = store.get(NS, null);
        return saved && typeof saved === 'object' ? saved : {};
    }

    function saveStore(patch) {
        const next = Object.assign(loadStore(), patch);
        store.set(NS, next);
        return next;
    }

    function loadSettings() {
        const data = loadStore();
        return {
            targetQuality: data.targetQuality ?? DEFAULT_SETTINGS.targetQuality,
            autoTheater: data.autoTheater ?? DEFAULT_SETTINGS.autoTheater,
            enableScreenPlusOne: data.enableScreenPlusOne ?? DEFAULT_SETTINGS.enableScreenPlusOne,
            enableDanmakuHistory: data.enableDanmakuHistory ?? DEFAULT_SETTINGS.enableDanmakuHistory,
            enableFansBadge: data.enableFansBadge ?? DEFAULT_SETTINGS.enableFansBadge,
            enableFansCheckIn: data.enableFansCheckIn ?? DEFAULT_SETTINGS.enableFansCheckIn,
            enableAdBlock: data.enableAdBlock ?? DEFAULT_SETTINGS.enableAdBlock,
            enablePresenterRec: data.enablePresenterRec ?? DEFAULT_SETTINGS.enablePresenterRec,
            enableLiveSeek: data.enableLiveSeek ?? DEFAULT_SETTINGS.enableLiveSeek,
            themeMode: THEME_MODES.includes(data.themeMode) ? data.themeMode : DEFAULT_SETTINGS.themeMode
        };
    }

    function saveSettings(s) {
        saveStore({
            targetQuality: s.targetQuality,
            autoTheater: s.autoTheater,
            enableScreenPlusOne: s.enableScreenPlusOne,
            enableDanmakuHistory: s.enableDanmakuHistory,
            enableFansBadge: s.enableFansBadge,
            enableFansCheckIn: s.enableFansCheckIn,
            enableAdBlock: s.enableAdBlock,
            enablePresenterRec: s.enablePresenterRec,
            enableLiveSeek: s.enableLiveSeek,
            themeMode: s.themeMode
        });
    }

    function loadHistory() {
        const list = loadStore().danmakuHistory;
        return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.trim()) : [];
    }

    function saveHistory(list) {
        saveStore({ danmakuHistory: list.slice(-MAX_HISTORY) });
    }

    // ---------- utils ----------
    const log = (...a) => console.log(`[${NS}]`, ...a);
    const warn = (...a) => console.warn(`[${NS}]`, ...a);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    function copyText(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        let ok;
        try {
            ok = document.execCommand('copy');
        } catch (e) {
            ok = false;
        }
        ta.remove();
        if (!ok) {
            try {
                navigator.clipboard.writeText(text);
                ok = true;
            } catch (e) {
                ok = false;
            }
        }
        return ok;
    }

    // ---------- 举报：走官方视频弹幕黑条 ----------
    // 官方在 #danmudiv 上监听 mousedown 且 which===3（右键，非 contextmenu）后弹
    // #player-danmu-report 黑条；uid/nick/msg 存在元素的 jQuery data 上。
    // 只唤出官方黑条点它那一项，不自造 payload。
    const DANMU_BAR = '#player-danmu-report';

    // 黑条只对这三类节点生效
    function isOfficialDanmu(el) {
        return !!el.closest('#danmudiv, #danmudiv2') &&
            !!el.closest('.danmu-item, .danmu-tv-item-big, .danmu-tv-item-small');
    }

    // 必须在页面 realm new MouseEvent 并冒泡；不能复用 fireMouse（兜底把 bubbles/cancelable 写死 false，失败静默）
    function pageMouse(el, type, init) {
        const view = el.ownerDocument.defaultView;
        const ev = new view.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view,
            clientX: 0,
            clientY: 0,
            ...init,
        });
        el.dispatchEvent(ev);
        return ev;
    }

    function centerOf(el) {
        const b = el.getBoundingClientRect();
        return {
            clientX: Math.round(b.left + b.width / 2),
            clientY: Math.round(b.top + b.height / 2),
        };
    }

    async function reportDanmu(item) {
        const bar = queryOne(DANMU_BAR);
        if (!bar) return { ok: false, reason: '官方黑条不存在' };
        if (!item || !isOfficialDanmu(item)) return { ok: false, reason: '这不是官方弹幕节点' };
            // 官方按 which===3 判右键；button:2 会被 jQuery 归一化成 3
        pageMouse(item, 'mousedown', { ...centerOf(item), button: 2, buttons: 2 });
        await sleep(120);
        if (getComputedStyle(bar).display === 'none') return { ok: false, reason: '黑条没弹出' };
        const label = ((bar.querySelector('span') || {}).textContent || '').trim();
        const btn = [...bar.querySelectorAll('span')].find((e) => (e.textContent || '').trim() === '举报');
        if (!btn) {
            bar.style.display = 'none';
            // 房管看到的是「禁言」，官方没给举报
            return { ok: false, reason: label === '禁言' ? '你是房管，官方只给禁言' : '黑条里没有举报' };
        }
        const at = centerOf(btn);
        pageMouse(btn, 'mousedown', { ...at, button: 0, buttons: 1 });
        pageMouse(btn, 'mouseup', { ...at, button: 0, buttons: 0 });
        pageMouse(btn, 'click', { ...at, button: 0, detail: 1 });
        await sleep(150);
        return { ok: true, via: 'danmu-bar' };
    }

    function waitFor(fn, { timeout = 15000, interval = 250, label = 'cond' } = {}) {
        return new Promise((resolve, reject) => {
            const start = Date.now();
            const tick = () => {
                let ok;
                try {
                    ok = !!fn();
                } catch (e) {
                    ok = false;
                }
                if (ok) return resolve(true);
                if (Date.now() - start >= timeout) return reject(new Error(`timeout: ${label}`));
                setTimeout(tick, interval);
            };
            tick();
        });
    }

    function queryOne(selectors, root = document) {
        const list = Array.isArray(selectors) ? selectors : [selectors];
        for (const sel of list) {
            try {
                const el = root.querySelector(sel);
                if (el) return el;
            } catch (e) {
            }
        }
        return null;
    }

    function queryAll(selector, root = document) {
        try {
            return Array.from(root.querySelectorAll(selector));
        } catch (e) {
            return [];
        }
    }

    const page$ = () => unsafeWindow.$ || unsafeWindow.jQuery || null;

    function waitForJQuery(timeout = 10000) {
        return waitFor(() => page$(), { timeout, interval: 200, label: 'jQuery' });
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function setNativeValue(el, value) {
        if (!el) return false;
        if (el.isContentEditable) {
            el.focus();
            el.textContent = value;
            el.dispatchEvent(
                new InputEvent('input', {
                    bubbles: true,
                    cancelable: true,
                    inputType: 'insertText',
                    data: value
                })
            );
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
        }
        const desc =
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value') ||
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') ||
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
        if (desc?.set) desc.set.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    }

    function readInputValue(el) {
        if (!el) return '';
        if (el.isContentEditable) return (el.textContent || '').trim();
        return (el.value || '').trim();
    }

    function findDanmakuInput() {
        return queryOne(SEL.inputCandidates);
    }

    function findSendBtn() {
        return queryOne([SEL.sendBtn, '.btn-sendMsg', '.chat-room__input .btn-sendMsg']);
    }

    function scheduleIdle(fn, timeout = 4000) {
        if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(() => fn(), { timeout });
        } else {
            setTimeout(fn, Math.min(timeout, 2500));
        }
    }

    /* 整站暗色：虎牙无内置主题，只能由这里覆盖。样式单独一张 <style>，只在暗色时挂上。
       选择器刻意压低特异性：虎牙 class 多为 hash 化（Panel--xxx），配合 html.hlo-dark 前缀已够用。 */
    const SITE_DARK_CSS = `
html.hlo-dark{scrollbar-color:#4a4d57 #1b1d22;scrollbar-width:thin}
html.hlo-dark body{background:#15161a!important;color:#ddd!important}
html.hlo-dark ::selection{background:#f80;color:#111}

/* 顶部导航 + 房间信息条 */
html.hlo-dark .duya-header-wrap,
html.hlo-dark #J_roomHeader,
html.hlo-dark .room-hd{background:#1e2026!important;color:#ddd!important}
html.hlo-dark .duya-header-wrap *[class*="nav"],
html.hlo-dark .duya-header-wrap a{color:#c8ccd4!important}
html.hlo-dark #search-bar-input{background:#282a31!important;color:#ddd!important;border-color:#3a3d46!important}

/* 侧栏容器与聊天区 */
html.hlo-dark .room-sidebar-box,
html.hlo-dark .room-sidebar-chat,
html.hlo-dark #chatRoom,
html.hlo-dark .chat-room__ft,
html.hlo-dark #tipsOrchat{background:#1b1d22!important;color:#ddd!important}
html.hlo-dark .chat-room__input,
html.hlo-dark .chat-room__input input,
html.hlo-dark #pub_msg_input{background:#23262d!important;color:#ddd!important;border-color:#3a3d46!important}

/* 播放器下方礼物条 / 公屏 */
html.hlo-dark #player-gift-wrap,
html.hlo-dark .player-gift-right,
html.hlo-dark .room-player-gift{background:#1b1d22!important;color:#ccc!important}

/* 各类面板与弹层（粉丝团、勋章、设置等 React portal 与普通 DOM 都算） */
html.hlo-dark [class*="Panel--"]{background:#1e2026!important;color:#ddd!important}
html.hlo-dark [class*="PanelBd--"],
html.hlo-dark [class*="PanelFt--"]{background:#1b1d22!important;color:#ccc!important}
html.hlo-dark [class*="Modal--"],
html.hlo-dark .dlg{background:#22242b!important;color:#ddd!important}
html.hlo-dark .dlg-bd,
html.hlo-dark .dlg-ft{background:#22242b!important;color:#ddd!important}
html.hlo-dark .dlg-btn-gray{background:#343740!important;color:#ddd!important}
html.hlo-dark .common-panel-tips,
html.hlo-dark [class*="Pop--"]{background:#2a2d36!important;color:#eee!important}

/* 通用：卡片、次级块、分隔线。[class*="xxx--"] 为抗 hash 化类名改名 */
html.hlo-dark [class*="item--"],
html.hlo-dark [class*="card" i],
html.hlo-dark .box-noble-level-1,
html.hlo-dark .box-noble-level-2,
html.hlo-dark .box-noble-level-3{background:#23262d!important}
html.hlo-dark hr,
html.hlo-dark [class*="separator"],
html.hlo-dark [class*="line--"]{background:#33363f!important;border-color:#33363f!important}
html.hlo-dark .subscribe-hd{background:#23262d!important;color:#ddd!important}

/* 房间信息条的徽标与进度块（原为浅灰底 rgb(242,242,242)，白底很扎眼）；类名 hash 化，必须用属性通配 */
html.hlo-dark [class*="sub--"],
html.hlo-dark [class*="rankItem--"],
html.hlo-dark [class*="bannerItem--"]{background:#2a2d36!important;color:#c8ccd4!important}

/* 侧栏头部、周榜/超粉榜等 tab 页 */
html.hlo-dark #J_roomSideHd,
html.hlo-dark .room-sidebar-hd,
html.hlo-dark #J_roomWeeklyRankListRoot,
html.hlo-dark .room-weeklyRankList-content,
html.hlo-dark [class*="tabPane--"]{background:#1e2026!important;color:#ddd!important}
html.hlo-dark [class*="rankTab"],
html.hlo-dark .room-weeklyRankList-nav-item{background:#23262d!important;color:#ccc!important}

/* 播放器下方占位条与侧栏广告位 */
html.hlo-dark .room-player-gift-placeholder,
html.hlo-dark #ab-banner{background:#1b1d22!important}

/* 播放器左侧的活动图标列（原为白底方块） */
html.hlo-dark .player-gift-left,
html.hlo-dark [class*="diy-activity-icon"],
html.hlo-dark [class*="activity-icon-box"]{background:#2a2d36!important}

/* 输入控件与链接 */
html.hlo-dark input,
html.hlo-dark textarea,
html.hlo-dark select{background:#23262d!important;color:#ddd!important;border-color:#3a3d46!important;color-scheme:dark}
html.hlo-dark a{color:#7fb2ff!important}
html.hlo-dark a:hover{color:#a5c8ff!important}
    `;

    function ensureSiteDarkStyle(on) {
        const id = 'hlo-site-dark';
        let el = document.getElementById(id);
        if (!on) {
            el?.remove();
            return;
        }
        if (el) return;
        el = document.createElement('style');
        el.id = id;
        el.textContent = SITE_DARK_CSS;
        (document.head || document.documentElement).appendChild(el);
    }

    // ---------- styles ----------
    function injectStyles() {
        if (document.getElementById('hlo-styles')) return;
        const style = document.createElement('style');
        style.id = 'hlo-styles';
        style.textContent = `
ul.player-gift-right{width:max-content!important;min-width:228px;display:flex!important;flex-wrap:nowrap!important;align-items:flex-start}
ul.player-gift-right>li{float:none!important;flex:0 0 auto!important}
#hlo-settings-btn{cursor:pointer!important;user-select:none;color:#f80!important}
#hlo-settings-btn:hover{color:#ffaa33!important}
#hlo-settings-btn i{width:24px;height:24px;display:inline-block;margin-top:8px;background:none!important;line-height:0;transition:filter .15s ease}
#hlo-settings-btn:hover i{filter:brightness(1.18)}
#hlo-settings-btn i svg{display:block;width:24px;height:24px;border-radius:5px;overflow:hidden}
#hlo-settings-btn i img{display:block;width:24px;height:24px;border-radius:5px;object-fit:cover}
#hlo-settings-btn p{margin:0;font-size:12px;line-height:18px;text-align:center;color:inherit;white-space:nowrap}

#hlo-settings-backdrop{position:fixed;inset:0;z-index:2147483645;background:transparent}
#hlo-settings-panel{
  --hlo-bg:#1f1f23;--hlo-fg:rgba(255,255,255,.92);--hlo-fg-muted:rgba(255,255,255,.66);--hlo-title:#fff;--hlo-border:#3a3a40;--hlo-muted:#bbb;
  --hlo-sep:#34343a;--hlo-sel-bg:#2a2a30;--hlo-sel-fg:#eee;--hlo-sel-br:#444;
  --hlo-ghost-bg:#333;--hlo-ghost-fg:#ddd;--hlo-shadow:0 8px 28px rgba(0,0,0,.55);--hlo-btn:#f80;
  position:fixed;z-index:2147483646;width:280px;box-sizing:border-box;
  background:var(--hlo-bg);color:var(--hlo-fg);border:1px solid var(--hlo-border);border-radius:8px;
  box-shadow:var(--hlo-shadow);padding:12px 14px 14px;
  /* 字体栈必须显式写：面板直接挂在虎牙页面上，会继承宿主字体。
     不能用 font 简写混 inherit 作分量 —— 整条被判非法丢弃，会掉回虎牙 body 的 12px */
  font-family:-apple-system,BlinkMacSystemFont,"Microsoft YaHei","Segoe UI","PingFang SC","Hiragino Sans GB","Helvetica Neue",Helvetica,Arial,sans-serif;
  font-size:12px;line-height:1.5;pointer-events:auto!important
}
#hlo-settings-panel[data-theme="light"]{
  --hlo-bg:#fff;--hlo-fg:#161823;--hlo-fg-muted:rgba(22,24,35,.62);--hlo-title:#111;--hlo-border:#d8d8dc;--hlo-muted:#555;
  --hlo-sep:#e6e6ea;--hlo-sel-bg:#f2f2f5;--hlo-sel-fg:#222;--hlo-sel-br:#ccc;
  --hlo-ghost-bg:#ececf0;--hlo-ghost-fg:#333;--hlo-shadow:0 8px 28px rgba(0,0,0,.18);--hlo-btn:#f80;
}

#hlo-settings-panel *{pointer-events:auto!important}
#hlo-settings-panel .hlo-head{display:flex;align-items:flex-start;gap:8px;margin:0 0 10px}
#hlo-settings-panel h3{flex:1;min-width:0;margin:0;font-size:14px;font-weight:600;color:var(--hlo-title)}
#hlo-settings-panel .hlo-head-right{display:flex;align-items:center;gap:2px;flex:0 0 auto}
#hlo-settings-panel .ver{font-size:10px;font-weight:500;color:var(--hlo-fg-muted);white-space:nowrap}
#hlo-settings-panel #hlo-theme{
  flex:0 0 auto;width:22px;height:22px;padding:0;border:0;background:none!important;border-radius:4px;
  color:var(--hlo-muted);cursor:pointer;line-height:0;transition:color .15s,background .15s
}
#hlo-settings-panel #hlo-theme:hover{color:var(--hlo-title);background:var(--hlo-ghost-bg)}
#hlo-settings-panel #hlo-theme svg[data-mode]{display:none}
#hlo-settings-panel #hlo-theme svg[data-active="1"]{display:block}
#hlo-settings-panel label.row{display:flex;align-items:center;gap:8px;margin:8px 0;cursor:pointer;font-weight:500}
#hlo-settings-panel select{
  width:100%;box-sizing:border-box;margin-top:4px;padding:6px 8px;
  border-radius:4px;border:1px solid var(--hlo-sel-br);background:var(--hlo-sel-bg);color:var(--hlo-sel-fg);
  font-family:inherit;font-size:12px;font-weight:500
}
#hlo-settings-panel .field{margin-bottom:8px}
#hlo-settings-panel .field-label{color:var(--hlo-fg);font-size:12px;font-weight:500}
#hlo-settings-panel .actions{display:flex;gap:8px;margin-top:12px}
#hlo-settings-panel button{flex:1;padding:7px 0;border:none;border-radius:4px;cursor:pointer;font-family:inherit;font-size:12px;font-weight:500}
#hlo-settings-panel .btn-primary{background:var(--hlo-btn);color:#111;font-weight:600}
#hlo-settings-panel .btn-ghost{background:var(--hlo-ghost-bg);color:var(--hlo-fg)}
#hlo-settings-panel .credits{margin:10px 0 -6px;padding-top:8px;border-top:1px solid var(--hlo-sep);color:var(--hlo-fg-muted);font-size:11px;text-align:center}
#hlo-settings-panel .credits .ver{margin-bottom:3px}
#hlo-settings-panel .credits a{color:var(--hlo-btn);text-decoration:underline}
#hlo-settings-panel .credits a:hover{color:#ffc45c}

#hlo-danmu-freeze{
  position:fixed;z-index:2147483001;display:flex;align-items:center;gap:8px;
  pointer-events:auto!important;max-width:min(90vw,640px);
  padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.55);
  user-select:none;-webkit-user-select:none
}
#hlo-danmu-freeze .hlo-freeze-text{
  color:#fff;font-size:16px;font-weight:700;line-height:24px;
  text-shadow:#222 1px 0 1px,#222 0 1px 1px;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px;
  pointer-events:none;user-select:none
}
#hlo-danmu-freeze .hlo-plus1{
  flex:0 0 auto;min-width:40px;height:26px;padding:0 10px;border:none;border-radius:13px;
  background:linear-gradient(180deg,#ff9a1f,#f80);color:#111;font-size:12px;font-weight:700;
  line-height:26px;cursor:pointer;box-shadow:0 1px 6px rgba(0,0,0,.4);white-space:nowrap
}
#hlo-danmu-freeze .hlo-plus1:hover{filter:brightness(1.08)}
#hlo-danmu-freeze .hlo-dmbtn{
  flex:0 0 auto;min-width:40px;height:26px;padding:0 10px;border:none;border-radius:13px;
  background:#4a4a52;color:#eee;font-size:12px;font-weight:700;
  line-height:26px;cursor:pointer;white-space:nowrap;
  box-shadow:0 1px 6px rgba(0,0,0,.4)
}
#hlo-danmu-freeze .hlo-dmbtn:hover{filter:brightness(1.12)}
#hlo-danmu-freeze .hlo-dmbtn-report{background:linear-gradient(180deg,#ff9a1f,#f80);color:#111}
#hlo-danmu-freeze .hlo-dmbtn[disabled]{opacity:.55;cursor:default;filter:none}

/* 时移偏移提示：贴在回看条上方 */
#hlo-seek-tip{
  position:fixed;z-index:2147483002;transform:translateX(-50%);
  padding:3px 8px;border-radius:6px;background:rgba(0,0,0,.72);color:#fff;
  font-size:13px;font-weight:600;line-height:18px;white-space:nowrap;
  font-variant-numeric:tabular-nums;pointer-events:none;
  opacity:0;transition:opacity .15s ease
}
#hlo-seek-tip.hlo-show{opacity:1}

/* 兜底：sweep 点完原生关闭后打的标记。首帧静态隐藏见 #hlo-ad-guard-styles（随开关注入）。
   前置贴片 .pre-ab-new-wrap 不在列：它内部挂着 #player-video，藏了会连画面一起没 */
[data-hlo-ad-hide]{display:none!important}
`;
        (document.head || document.documentElement).appendChild(style);
    }

    function extractDanmuText(item) {
        if (!item) return '';
        const spans = item.getElementsByTagName('span');
        for (let i = 0; i < spans.length; i++) {
            const t = (spans[i].textContent || '').trim();
            if (t && t.length <= 60) return t;
        }
        return (item.textContent || '').trim().slice(0, 60);
    }

    function closestDanmuItem(el) {
        if (!el || typeof el.closest !== 'function') return null;
        for (const sel of SEL.danmuItem) {
            const found = el.closest(sel);
            if (found) return found;
        }
        return null;
    }

    // ---------- player optimizer ----------
    class PlayerOptimizer {
        constructor(settings) {
            this.settings = settings;
            this.theaterDone = false;
            this.qualityDone = false;
            this.running = false;
            this.targetText = '';
            this.settleTimers = [];
            this.settleFixes = 0;
            this.warnedNoVideo = false;
        }

        isValidQuality(q) {
            return !!(q && q !== 'null' && q !== 'undefined' && q !== 'false' && String(q).trim());
        }

        // 占位列表（起播前）没有 sDisplayName/status 之外的字段，先当不可用；
        // 解锁本身不看它 —— unlockQuality() 无差别把所有档 status 置 0
        static isStreamable(data) {
            if (!data) return false;
            if (data.sDisplayName == null) return false;
            return true;
        }

        // iSortValue 是站侧的码率权重；档位名随房间变，别维护名称数组
        static sortOf($, li) {
            const d = (li && $(li).data('data')) || {};
            const v = Number(d.iSortValue);
            if (Number.isFinite(v) && v > 0) return v;
            const r = Number(d.iBitRate);
            return Number.isFinite(r) && r > 0 ? r : 0;
        }

        // 免扫码：无差别把所有档 status 置 0。按 iEnable 过滤会让扫码档没解锁、点下去黑屏
        unlockQuality() {
            const $ = page$();
            if (!$) {
                warn('jQuery missing, skip unlock');
                return false;
            }
            try {
                const $list = $(SEL.qualityList);
                if (!$list.length) return false;
                let changed = 0;
                $list.each((_, li) => {
                    const data = $(li).data('data');
                    if (data && data.status !== 0) {
                        data.status = 0;
                        changed += 1;
                    }
                });
                // 解锁后去掉「扫码即享」「请先登录」角标
                this.stripQualityTags($list);
                log(`unlock items=${$list.length} changed=${changed}`);
                return true;
            } catch (e) {
                warn('unlock failed', e);
                return false;
            }
        }

        // 锁定档角标三种后缀：「请先登录」「请先登陆」「扫码即享」。
        // 必须移除节点而非设 display:none —— textContent 里还留着这几个字
        stripQualityTags($list) {
            try {
                $list.each((_, li) => {
                    for (const el of queryAll('*', li)) {
                        if (el.children.length) continue;
                        if (!/^(请先登录|请先登陆|扫码即享)$/.test((el.textContent || '').trim())) continue;
                        el.remove();
                    }
                });
            } catch (e) {
                /* 角标清理失败不影响主流程 */
            }
        }

        currentQualityText() {
            const el = queryOne(SEL.qualityCurrent);
            return el ? (el.textContent || '').trim() : '';
        }

        // 带 on 的那项才是真选中的；.player-videotype-cur 在没起播时会滞后
        selectedQualityText() {
            const on = queryOne('.player-videotype-list li.on');
            if (!on) return '';
            const $ = page$();
            if ($) {
                try {
                    const d = $(on).data('data') || {};
                    if (d.sDisplayName) return String(d.sDisplayName).trim();
                } catch (e) {
                }
            }
            // 兜底也要剥掉锁定后缀，否则和标签比不上会被判成没切上去
            return (on.textContent || '')
                .replace(/请先登录|请先登陆|扫码即享/g, '')
                .trim();
        }

        // 起播前列表是占位的（只有「超清|高清」），点了也不生效
        isPlayerReady() {
            const v = queryOne(['#player-container video', '#player-vdieobox video', 'video']);
            return !!v && (v.readyState >= 2 || v.videoWidth > 0);
        }

        // 没有 video 说明是电台类房间，等也没用，直接跳过以免每轮白等 15s
        hasVideoElement() {
            return !!queryOne(['#player-container video', '#player-vdieobox video', 'video']);
        }

        // 占位项 data('data') 是 {}，真实项带 sDisplayName/status；拿占位解析只会锁死在超清
        realQualityList() {
            const $ = page$();
            if (!$) return null;
            const $list = $(SEL.qualityList);
            if (!$list.length) return null;
            let real = false;
            $list.each((_, li) => {
                const d = $(li).data('data');
                if (d && (d.sDisplayName != null || d.status != null)) real = true;
            });
            return real ? $list : null;
        }

        // 标签会跟着变但画面可能全黑，判成功必须看 video 有没有帧
        videoAlive() {
            const v = queryOne(['#player-container video', '#player-vdieobox video', 'video']);
            if (!v) return false;
            return v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= 2;
        }

        // 两个信号打架（标签=高清 而 li.on=超清）就是起播前占位态，任一边都不能当准；用 || 合并会误判成已切好
        isCurrentQuality(target) {
            const n = PlayerOptimizer.normalize(target);
            const label = PlayerOptimizer.normalize(this.currentQualityText());
            const selected = PlayerOptimizer.normalize(this.selectedQualityText());
            const uiAgrees = (label && selected && label !== selected)
                ? false
                : label === n || selected === n;
            if (!uiAgrees) return false;
            // UI 说切上了，还得确认真有画面；黑屏不算切成功
            return this.videoAlive();
        }

        static nameOf($, li) {
            // 未解锁时渲染文本会带「请先登录」后缀，sDisplayName 才是干净的档位名
            const d = (li && $(li).data('data')) || {};
            if (d.sDisplayName) return String(d.sDisplayName).trim();
            const $span = $(li).find('span').first();
            return ($span.length ? $span.text() : $(li).text()).trim();
        }

        static normalize(name) {
            return String(name == null ? '' : name)
                .replace(/[\s\u00a0\u3000]/g, '')
                .toUpperCase();
        }

        resolveTarget($, $list) {
            const nameOf = (li) => PlayerOptimizer.nameOf($, li);
            // 只认设置页那套档位；房间自造的 HDR 变体 sort 恒比同级本档高 100，取最大必先抓到它
            const stdSet = new Set(STANDARD_QUALITIES.map((q) => PlayerOptimizer.normalize(q)));
            const isStd = (li) => stdSet.has(PlayerOptimizer.normalize(nameOf(li)));
            const pick = (name) => {
                const want = PlayerOptimizer.normalize(name);
                if (!want) return null;
                let hit = null;
                $list.each((_, li) => {
                    if (!hit && PlayerOptimizer.normalize(nameOf(li)) === want) hit = li;
                });
                return hit;
            };

            // 指定档照点，不做可用性过滤
            if (this.isValidQuality(this.settings.targetQuality)) {
                const el = pick(this.settings.targetQuality);
                if (el) return { el, text: this.settings.targetQuality };
                warn(`quality "${this.settings.targetQuality}" not in room → highest`);
            }

            // 自动最高：按 iSortValue 取最大
            let best = null;
            let bestKey = -1;
            $list.each((_, li) => {
                if (!isStd(li)) return;
                if (!PlayerOptimizer.isStreamable($(li).data('data'))) return;
                const key = PlayerOptimizer.sortOf($, li);
                if (!best || key > bestKey) {
                    best = li;
                    bestKey = key;
                }
            });
            if (best) return { el: best, text: nameOf(best) };

            // 异常列表：只退回设置页档位里的首项，同样不碰 HDR 档
            const first = $list.filter((_, li) => isStd(li)).get(0) || null;
            return { el: first, text: first ? nameOf(first) : '' };
        }

        async waitForQuality(target, timeout = 8000) {
            try {
                await waitFor(() => this.isCurrentQuality(target), {
                    timeout,
                    interval: 250,
                    label: `quality ${target}`
                });
                return true;
            } catch (e) {
                warn(`quality timeout cur=${this.selectedQualityText() || '-'} label=${this.currentQualityText() || '-'} want=${target}`);
                return false;
            }
        }

        async switchQuality() {
            const $ = page$();
            if (!$) throw new Error('jQuery not ready');

            // 只认真实列表：占位列表没有蓝光/4K，解析出来必然是超清
            const $list = this.realQualityList();
            if (!$list) throw new Error('quality list not ready');

            this.unlockQuality();

            const { el, text } = this.resolveTarget($, $list);
            if (!el || !text) throw new Error('target quality missing');
            // 记下目标供落定复核比对；qualityDone 不会自己变回 false，不能信它
            this.targetText = text;

            if (this.isCurrentQuality(text)) {
                this.qualityDone = true;
                return true;
            }

            $(el).click();
            this.qualityDone = await this.waitForQuality(this.targetText, 6000);

            // 只看有没有画面，标签认了不算数。不做降档重试：黑屏后点任何一档都恢复不了
            if (this.videoAlive()) {
                this.qualityDone = true;
                return true;
            }
            this.qualityDone = false;
            warn(
                `quality：切到「${this.targetText}」之后还没有画面（可能仍在重抓流）。` +
                    '若这一档是「扫码即享」而你未扫码，站侧不会下发流，需要刷新或先扫码解锁。'
            );
            return false;
        }

        

        // body 的 mode-page-theater 与按钮 class 同步，任一成立即认为影院开着
        isTheaterOn() {
            if (/mode-page-theater/.test(document.body.className || '')) return true;
            const $ = page$();
            if ($) {
                const $btn = $(SEL.theaterBtn);
                if ($btn.length && $btn.hasClass(SEL.theaterOn)) return true;
            }
            const btn = queryOne(SEL.theaterBtn);
            return !!(btn && btn.classList.contains(SEL.theaterOn));
        }

        async enterTheater() {
            if (!this.settings.autoTheater) return true;
            // 只在进页面最初负责一次；之后不再点，用户手动退出不会被拽回去
            if (this.theaterDone) return true;
            if (this.isTheaterOn()) {
                this.theaterDone = true;
                return true;
            }
            const $ = page$();
            if (!$) return false;

            const btn = await waitFor(() => queryOne(SEL.theaterBtn), {
                timeout: 4000,
                interval: 300,
                label: 'theater btn'
            })
                .then(() => queryOne(SEL.theaterBtn))
                .catch(() => null);
            if (!btn) return false;
            if (this.isTheaterOn()) {
                this.theaterDone = true;
                return true;
            }

            if ($) $(btn).click();
            else btn.click();
            // 切影院要重建播放器，固定 350ms 常判成没切上，这里等真生效
            this.theaterDone = await waitFor(() => this.isTheaterOn(), {
                timeout: 6000,
                interval: 250,
                label: 'theater on'
            })
                .then(() => true)
                .catch(() => false);
            if (this.theaterDone) log('theater ok');
            else warn('theater click did not stick');
            return this.theaterDone;
        }

        // 画质比当前实际档位，不能只看 qualityDone（站点改回去时它仍是 true）
        settled() {
            // 观影只看 theaterDone：进过一次即完成，之后不维持
            const theaterOk = !this.settings.autoTheater || this.theaterDone;
            const qualityOk = this.targetText ? this.isCurrentQuality(this.targetText) : this.qualityDone;
            return theaterOk && qualityOk;
        }

        // 一轮尝试：等就绪 → 解锁 → 切清晰度 → 进影院
        async attempt() {
            if (!page$()) return false;
            // 没起播就切清晰度必然失败，起播前清晰度列表只是占位的
            if (!this.isPlayerReady()) {
                if (this.hasVideoElement()) {
                    await waitFor(() => this.isPlayerReady(), {
                        timeout: 15000,
                        interval: 500,
                        label: 'player ready'
                    }).catch(() => null);
                } else if (!this.warnedNoVideo) {
                    this.warnedNoVideo = true;
                    warn('player not streaming：页面里没有 video 元素，可能不是视频直播间，跳过清晰度与影院');
                }
            }
            // 等真实列表；占位列表只有「超清|高清」，解析出来会锁死在超清
            await waitFor(() => this.realQualityList(), {
                timeout: 8000,
                interval: 400,
                label: 'quality list'
            }).catch(() => null);

            this.unlockQuality();
            try {
                await this.switchQuality();
            } catch (e) {
                warn('switchQuality', e);
            }
            await sleep(600);
            await this.enterTheater();
            return this.settled();
        }

        async run() {
            if (this.running) return;
            this.running = true;
            try {
                // 超时不带走整个 run，交给下面的循环重试
                await waitForJQuery(15000).catch(() => warn('jQuery not ready, 继续重试'));

                // 重试收在 run 内部按次数与墙钟算；靠 watchdog tick 会在真正重试前被耗光
                const until = Date.now() + PLAYER_RETRY_BUDGET;
                let rounds = 0;
                while (rounds < MAX_TRIES) {
                    rounds += 1;
                    if (await this.attempt()) break;
                    if (Date.now() >= until) break;
                    await sleep(PLAYER_RETRY_GAP);
                }

                log('done', {
                    轮数: rounds,
                    quality: this.selectedQualityText() || this.currentQualityText(),
                    theater: this.theaterDone,
                    qualityDone: this.qualityDone
                });
                this.scheduleSettleCheck();
            } catch (e) {
                warn('run error', e);
            } finally {
                this.running = false;
            }
        }

        // 起播后站侧会把画质改回默认，落定后再核几轮，掉了就补
        scheduleSettleCheck() {
            this.clearSettleTimers();
            if (this.settleFixes >= PLAYER_SETTLE_MAX_FIX) return;
            for (const d of PLAYER_SETTLE_DELAYS) {
                const id = setTimeout(() => {
                    this.settleTimers.splice(this.settleTimers.indexOf(id), 1);
                    if (this.running) return;
                    if (!this.settled()) {
                        this.settleFixes += 1;
                        warn(
                            `settle check：画质或影院没保住，补一轮（${this.settleFixes}/${PLAYER_SETTLE_MAX_FIX}）`,
                            {
                                当前画质: this.selectedQualityText() || this.currentQualityText(),
                                目标画质: this.targetText || '-',
                                影院: this.isTheaterOn()
                            }
                        );
                        this.run();
                    }
                }, d);
                this.settleTimers.push(id);
            }
        }

        clearSettleTimers() {
            this.settleTimers.forEach((id) => clearTimeout(id));
            this.settleTimers = [];
        }

        startWatchdog() {
            setTimeout(() => this.run(), 800);

            // 只负责换房间后重来；重试已收进 run() 内部
            const onNav = () => {
                this.theaterDone = false;
                this.qualityDone = false;
                this.targetText = '';
                this.settleFixes = 0;
                this.warnedNoVideo = false;
                this.clearSettleTimers();
                setTimeout(() => this.run(), 900);
            };
            window.addEventListener('popstate', onNav);

            let href = location.href;
            let p = 0;
            const nav = setInterval(() => {
                p += 1;
                if (p > 75) {
                    clearInterval(nav);
                    return;
                }
                if (location.href !== href) {
                    href = location.href;
                    onNav();
                }
            }, 4000);
        }

        updateSettings(s) {
            this.settings = s;
        }
    }

    // ---------- settings UI ----------
    class SettingsUI {
        constructor(optimizer, settings, onChange) {
            this.optimizer = optimizer;
            this.settings = settings;
            this.onChange = onChange;
            this.panel = null;
            this.backdrop = null;
        }

        injectButton() {
            if (document.getElementById('hlo-settings-btn')) return true;
            const noble = queryOne(SEL.nobleBtn);
            const ul = noble?.closest('ul') || queryOne(SEL.giftRightUl);
            if (!ul) return false;

            const btn = document.createElement('li');
            btn.id = 'hlo-settings-btn';
            btn.title = '虎牙直播优化器 设置（全站）';
            // 图标取自 @resource / @icon
            btn.innerHTML = `<i>${optimizerIconImg()}</i><p>设置</p>`;
            const icon = btn.querySelector('img');
            if (icon) icon.addEventListener('error', () => icon.remove());
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggle(btn);
            });
            if (noble && noble.parentElement === ul) noble.insertAdjacentElement('afterend', btn);
            else ul.appendChild(btn);
            return true;
        }

        watchButton() {
            if (this.injectButton()) return;
            let n = 0;
            const t = setInterval(() => {
                n += 1;
                if (this.injectButton() || n > 25) clearInterval(t);
            }, 1800);
        }

        close() {
            if (this.themeMq && this.themeMqHandler) {
                try {
                    if (typeof this.themeMq.removeEventListener === 'function') {
                        this.themeMq.removeEventListener('change', this.themeMqHandler);
                    } else if (typeof this.themeMq.removeListener === 'function') {
                        this.themeMq.removeListener(this.themeMqHandler);
                    }
                } catch (e) {
                }
            }
            this.themeMq = null;
            this.themeMqHandler = null;
            this.panel?.remove();
            this.backdrop?.remove();
            this.panel = null;
            this.backdrop = null;
        }

        toggle(anchor) {
            if (this.panel) this.close();
            else this.open(anchor);
        }

        open(anchor) {
            this.close();

            const backdrop = document.createElement('div');
            backdrop.id = 'hlo-settings-backdrop';
            backdrop.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.close();
            });
            document.body.appendChild(backdrop);
            this.backdrop = backdrop;

            const panel = document.createElement('div');
            panel.id = 'hlo-settings-panel';
            panel.innerHTML = this.formHtml();
            ['mousedown', 'mouseup', 'click', 'contextmenu', 'wheel'].forEach((type) => {
                panel.addEventListener(type, (e) => e.stopPropagation());
            });
            document.body.appendChild(panel);
            this.panel = panel;
            this.applyTheme(panel, this.settings.themeMode);

            const rect = anchor?.getBoundingClientRect?.() || {
                left: window.innerWidth - 320,
                top: window.innerHeight - 160
            };
            const w = 280;
            const h = panel.offsetHeight || 280;
            const left = Math.min(Math.max(8, rect.left - w + 40), window.innerWidth - w - 8);
            let top = Math.max(8, (rect.top || 0) - h - 12);
            if (top < 8) top = Math.min((rect.bottom || 100) + 12, window.innerHeight - h - 8);
            panel.style.left = `${left}px`;
            panel.style.top = `${top}px`;

            this.bind(panel);
        }

        formHtml() {
            const current = this.settings.targetQuality || QUALITY_AUTO;
            const opts = [QUALITY_AUTO, ...STANDARD_QUALITIES]
                .map((q) => {
                    const label = q === QUALITY_AUTO ? '最高画质（默认）' : q;
                    const sel = q === current ? ' selected' : '';
                    return `<option value="${escapeHtml(q)}"${sel}>${escapeHtml(label)}</option>`;
                })
                .join('');
            const mode = THEME_MODES.includes(this.settings.themeMode) ? this.settings.themeMode : 'auto';
            const icons = THEME_MODES.map((m) =>
                `<svg data-mode="${m}" data-active="${m === mode ? '1' : '0'}" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">${THEME_ICON[m].replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>`
            ).join('');
            return `
                <div class="hlo-head">
                    <h3>虎牙直播优化器</h3>
                    <div class="hlo-head-right">
                        <button type="button" id="hlo-theme" title="整站配色：${THEME_LABEL[mode]}（点击切换，影响整个虎牙页面）">${icons}</button>
                    </div>
                </div>
                <div class="field">
                    <div class="field-label">默认画质（全站生效）</div>
                    <select id="hlo-quality-select">${opts}</select>
                </div>
                <label class="row"><input type="checkbox" id="hlo-theater" ${this.settings.autoTheater ? 'checked' : ''}/> 自动进入观影模式</label>
                <label class="row"><input type="checkbox" id="hlo-plus1" ${this.settings.enableScreenPlusOne !== false ? 'checked' : ''}/> 画面弹幕悬浮 +1 复读</label>
                <label class="row"><input type="checkbox" id="hlo-history" ${this.settings.enableDanmakuHistory !== false ? 'checked' : ''}/> 弹幕输入框上下键翻历史</label>
                <label class="row"><input type="checkbox" id="hlo-fans-badge" ${this.settings.enableFansBadge !== false ? 'checked' : ''}/> 自动切最高档弹幕颜色</label>
                <label class="row"><input type="checkbox" id="hlo-fans-checkin" ${this.settings.enableFansCheckIn !== false ? 'checked' : ''}/> 自动打卡名下全部粉丝团</label>
                <label class="row"><input type="checkbox" id="hlo-ad-block" ${this.settings.enableAdBlock !== false ? 'checked' : ''}/> 广告拦截</label>
                <label class="row"><input type="checkbox" id="hlo-presenter-rec" ${this.settings.enablePresenterRec !== false ? 'checked' : ''}/> 主播推荐拦截</label>
                <label class="row"><input type="checkbox" id="hlo-live-seek" ${this.settings.enableLiveSeek !== false ? 'checked' : ''}/> 直播时移（←/→ 快退快进，R 回直播）</label>
                <div class="actions">
                    <button type="button" class="btn-ghost" id="hlo-close">关闭</button>
                    <button type="button" class="btn-primary" id="hlo-save">保存并应用</button>
                </div>
                <div class="credits">
                    <div class="ver">v${escapeHtml(meta('version'))}</div>
                    <div>Powered by <a href="https://mks155.github.io" target="_blank" rel="noopener noreferrer">mks155</a></div>
                </div>
            `;
        }

        resolveTheme(mode) {
            if (mode === 'light' || mode === 'dark') return mode;
            try {
                return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
            } catch (e) {
                return 'dark';
            }
        }

        applyTheme(panel, mode) {
            const resolved = this.resolveTheme(mode);
            // 整站生效：在 html 上挂/摘 class
            const root = document.documentElement;
            if (root) root.classList.toggle('hlo-dark', resolved === 'dark');
            ensureSiteDarkStyle(resolved === 'dark');
            // 面板是 body 直系子节点，会被整站规则扫到，这里再显式同步一份
            if (panel) panel.dataset.theme = resolved;
            if (mode !== 'auto' || this.themeMq) return;
            try {
                this.themeMq = window.matchMedia('(prefers-color-scheme: dark)');
                this.themeMqHandler = () => this.applyTheme(panel, 'auto');
                if (typeof this.themeMq.addEventListener === 'function') {
                    this.themeMq.addEventListener('change', this.themeMqHandler);
                } else if (typeof this.themeMq.addListener === 'function') {
                    this.themeMq.addListener(this.themeMqHandler);
                }
            } catch (e) {
            }
        }

        /** 切主题：立即生效并落盘（显示偏好，不等「保存并应用」） */
        cycleTheme(panel) {
            const cur = THEME_MODES.includes(this.settings.themeMode) ? this.settings.themeMode : 'auto';
            const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
            this.settings.themeMode = next;
            saveSettings(this.settings);
            panel.querySelectorAll('#hlo-theme svg[data-mode]').forEach((svg) => {
                svg.dataset.active = svg.dataset.mode === next ? '1' : '0';
            });
            const btn = panel.querySelector('#hlo-theme');
            if (btn) btn.title = `整站配色：${THEME_LABEL[next]}（点击切换，影响整个虎牙页面）`;
            this.applyTheme(panel, next);
            log('theme ->', next);
        }

        bind(panel) {
            panel.querySelector('#hlo-close')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.close();
            });

            panel.querySelector('#hlo-theme')?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.cycleTheme(panel);
            });

            panel.querySelector('#hlo-save')?.addEventListener('click', async (e) => {
                e.stopPropagation();
                this.settings = {
                    targetQuality: panel.querySelector('#hlo-quality-select')?.value ?? QUALITY_AUTO,
                    autoTheater: !!panel.querySelector('#hlo-theater')?.checked,
                    enableScreenPlusOne: !!panel.querySelector('#hlo-plus1')?.checked,
                    enableDanmakuHistory: !!panel.querySelector('#hlo-history')?.checked,
                    enableFansBadge: !!panel.querySelector('#hlo-fans-badge')?.checked,
                    enableFansCheckIn: !!panel.querySelector('#hlo-fans-checkin')?.checked,
                    enableAdBlock: !!panel.querySelector('#hlo-ad-block')?.checked,
                    enablePresenterRec: !!panel.querySelector('#hlo-presenter-rec')?.checked,
                    enableLiveSeek: !!panel.querySelector('#hlo-live-seek')?.checked,
                    themeMode: THEME_MODES.includes(this.settings.themeMode) ? this.settings.themeMode : 'auto'
                };
                saveSettings(this.settings);
                this.onChange(this.settings);
                this.optimizer.updateSettings(this.settings);
                try {
                    this.optimizer.unlockQuality();
                    await this.optimizer.switchQuality();
                    if (this.settings.autoTheater && !this.optimizer.isTheaterOn()) {
                        this.optimizer.theaterDone = false;
                        await this.optimizer.enterTheater();
                    }
                } catch (err) {
                    warn('apply', err);
                }
                this.close();
                log('settings saved', this.settings);
            });
        }
    }

    // ---------- 画面弹幕 +1：轻量文本冻结层 ----------
    class ScreenPlusOne {
        constructor(settings) {
            this.settings = settings;
            this.overlay = null;
            this.ghost = null;
            this.bound = false;
            this.wrap = null;
            this.lastShow = 0;
            this.pendingItem = null;
            this.throttleTimer = 0;
            this.watchTimer = 0;
            this.lastPoint = null;
            this.barRect = null;
            this.holdUntil = 0;
        }

        update(settings) {
            this.settings = settings;
            if (settings.enableScreenPlusOne === false) this.clear();
        }

        enabled() {
            // 举报时官方黑条接管，短时间别再弹冻结条
            return this.settings.enableScreenPlusOne !== false && Date.now() >= this.holdUntil;
        }

        inBar(p) {
            const r = this.barRect;
            return !!p && !!r && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
        }

        clear() {
            if (this.watchTimer) {
                clearInterval(this.watchTimer);
                this.watchTimer = 0;
            }
            if (this.overlay) {
                this.overlay.remove();
                this.overlay = null;
            }
            if (this.ghost) {
                this.ghost.style.visibility = '';
                delete this.ghost.dataset.hloGhost;
                this.ghost = null;
            }
            this.barRect = null;
            this.lastPoint = null;
            this.pendingItem = null;
        }

        show(item, pt) {
            if (!this.enabled()) return;
            if (this.ghost === item) return;

            const now = Date.now();
            if (now - this.lastShow < 80) {
                this.pendingItem = { item, pt };
                if (!this.throttleTimer) {
                    this.throttleTimer = setTimeout(() => {
                        this.throttleTimer = 0;
                        const p = this.pendingItem;
                        if (p && document.body.contains(p.item)) this.show(p.item, p.pt);
                    }, 80);
                }
                return;
            }
            this.lastShow = now;
            this.clear();

            const text = extractDanmuText(item);
            if (!text) return;

            const rect = item.getBoundingClientRect();
            if (rect.width < 4 || rect.height < 4) return;

            const wrap = document.createElement('div');
            wrap.id = 'hlo-danmu-freeze';

            const label = document.createElement('div');
            label.className = 'hlo-freeze-text';
            label.textContent = text;
            wrap.appendChild(label);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'hlo-plus1';
            btn.textContent = '+1';
            btn.title = '我也发一条（可连点）';
            btn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const value = extractDanmuText(this.ghost) || text;
                if (this.enabled()) sendDanmaku(value);
            });
            wrap.appendChild(btn);

            // 原始文案只认一次；连点时若拿当前文字当「原文」，按钮会永久卡在「已复制」
                const flash = (el, txt, ms) => {
                    const origin = el.dataset.hloLabel || el.textContent;
                    el.dataset.hloLabel = origin;
                    el.textContent = txt;
                    el.disabled = true;
                    clearTimeout(el._hloFlash);
                    el._hloFlash = setTimeout(() => {
                        el.textContent = origin;
                        el.disabled = false;
                    }, ms);
                };

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'hlo-dmbtn';
            copyBtn.textContent = '复制';
            copyBtn.title = '复制这条弹幕';
            copyBtn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            copyBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                flash(copyBtn, copyText(extractDanmuText(this.ghost) || text) ? '已复制' : '复制失败', 1200);
            });
            wrap.appendChild(copyBtn);

            const reportBtn = document.createElement('button');
            reportBtn.type = 'button';
            reportBtn.className = 'hlo-dmbtn hlo-dmbtn-report';
            reportBtn.textContent = '举报';
            reportBtn.title = '举报这条弹幕';
            reportBtn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            reportBtn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                reportBtn.disabled = true;
                const item = this.ghost;
                const r = await reportDanmu(item);
                if (r.ok) {
                    // 官方黑条接管，撤掉冻结条并按住别再冒出来
                    log('举报入口已交给官方', r.via);
                    this.clear();
                    this.holdUntil = Date.now() + 2000;
                } else {
                    warn('举报失败：' + r.reason);
                    flash(reportBtn, '举报失败', 1400);
                }
            });
            wrap.appendChild(reportBtn);

            document.body.appendChild(wrap);

            const bw = wrap.offsetWidth || 120;
            const bh = wrap.offsetHeight || 28;
            let left = rect.left;
            let top = rect.top + rect.height / 2 - bh / 2;
            if (left + bw > window.innerWidth - 8) {
                left = Math.max(8, window.innerWidth - bw - 8);
            }
            top = Math.min(Math.max(8, top), window.innerHeight - bh - 8);
            wrap.style.left = `${left}px`;
            wrap.style.top = `${top}px`;

            item.style.visibility = 'hidden';
            item.dataset.hloGhost = '1';
            this.ghost = item;
            this.overlay = wrap;
            this.lastPoint = pt || null;
            this.barRect = { left, top, right: left + bw, bottom: top + bh };

            wrap.addEventListener('mouseleave', () => {
                setTimeout(() => {
                    if (this.overlay !== wrap || wrap.matches(':hover')) return;
                    this.clear();
                }, 100);
            });

            this.watch();
        }

        watch() {
            if (this.watchTimer) return;
            this.watchTimer = setInterval(() => {
                if (!this.overlay) {
                    clearInterval(this.watchTimer);
                    this.watchTimer = 0;
                    return;
                }
                if (!this.ghost || !this.ghost.isConnected) {
                    this.clear();
                    return;
                }
                if (this.lastPoint && !this.inBar(this.lastPoint)) this.clear();
            }, 400);
        }

        bind() {
            if (this.bound) return;
            this.bound = true;

            this.onOver = (e) => {
                if (!this.enabled()) return;
                const t = e.target;
                if (!t || t.nodeType !== 1) return;
                if (t.closest?.('#hlo-danmu-freeze')) return;
                const item = closestDanmuItem(t);
                if (!item || item === this.ghost || item.dataset.hloGhost) return;
                const pt = { x: e.clientX, y: e.clientY };
                if (this.inBar(pt)) return;
                this.show(item, pt);
            };

            const attach = () => {
                const wrap = queryOne(SEL.danmuWrap);
                if (!wrap) return false;
                if (this.wrap === wrap) return true;
                if (this.wrap) this.wrap.removeEventListener('mouseover', this.onOver, true);
                this.wrap = wrap;
                wrap.addEventListener('mouseover', this.onOver, { capture: true, passive: true });
                return true;
            };

            if (!attach()) {
                let n = 0;
                const t = setInterval(() => {
                    n += 1;
                    if (attach() || n > 60) clearInterval(t);
                }, 1000);
            }

            // 指针离开冻结条矩形就复原（隐藏的原弹幕不派发事件）
            document.addEventListener(
                'mousemove',
                (e) => {
                    if (!this.overlay) return;
                    this.lastPoint = { x: e.clientX, y: e.clientY };
                    if (!this.inBar(this.lastPoint)) this.clear();
                },
                { capture: true, passive: true }
            );

            document.addEventListener(
                'mouseout',
                (e) => {
                    if (this.overlay && !e.relatedTarget) this.clear();
                },
                { capture: true, passive: true }
            );
            document.documentElement.addEventListener('mouseleave', () => this.clear());
            window.addEventListener('blur', () => this.clear());
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) this.clear();
            });

            window.addEventListener(
                'scroll',
                () => {
                    if (this.overlay) this.clear();
                },
                { passive: true }
            );
        }
    }

    // ---------- 发送 / 历史 ----------
    const historyStore = {
        list: loadHistory(),
        index: -1,
        draft: '',
        push(text) {
            const v = (text || '').trim();
            if (!v) return;
            if (this.list[this.list.length - 1] === v) {
                this.index = -1;
                this.draft = '';
                return;
            }
            this.list.push(v);
            if (this.list.length > MAX_HISTORY) this.list = this.list.slice(-MAX_HISTORY);
            saveHistory(this.list);
            this.index = -1;
            this.draft = '';
        }
    };

    function sendDanmaku(text) {
        const value = (text || '').trim();
        if (!value) return false;
        const input = findDanmakuInput();
        if (!input) {
            warn('input not found');
            return false;
        }
        input.focus();
        setNativeValue(input, value);
        setTimeout(() => {
            const btn = findSendBtn();
            const $ = page$();
            if (btn) {
                if ($) $(btn).click();
                else btn.click();
            } else {
                input.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })
                );
            }
            historyStore.push(value);
        }, 40);
        return true;
    }

    class DanmakuHistory {
        constructor(settings) {
            this.settings = settings;
            this.bound = false;
        }

        update(s) {
            this.settings = s;
        }

        isInput(el) {
            if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && !el.isContentEditable)) {
                return false;
            }
            if (
                el.closest('.chat-room__input') ||
                el.closest('.chat-speaker') ||
                el.id === 'pub_msg_input'
            ) {
                return true;
            }
            return findDanmakuInput() === el;
        }

        caretEnd(el) {
            try {
                if (el.isContentEditable) {
                    const r = document.createRange();
                    r.selectNodeContents(el);
                    r.collapse(false);
                    const s = window.getSelection();
                    s.removeAllRanges();
                    s.addRange(r);
                } else if (el.setSelectionRange) {
                    const n = el.value.length;
                    el.setSelectionRange(n, n);
                }
                el.focus();
            } catch (e) {
            }
        }

        bind() {
            if (this.bound) return;
            this.bound = true;

            document.addEventListener(
                'keydown',
                (e) => {
                    if (this.settings.enableDanmakuHistory === false) return;
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    const input = e.target;
                    if (!this.isInput(input) || e.isComposing || input.composing) return;
                    if (!historyStore.list.length) return;

                    e.preventDefault();
                    e.stopPropagation();

                    if (e.key === 'ArrowUp') {
                        if (historyStore.index === -1) {
                            historyStore.draft = readInputValue(input);
                            historyStore.index = historyStore.list.length - 1;
                        } else if (historyStore.index > 0) {
                            historyStore.index -= 1;
                        }
                    } else {
                        if (historyStore.index === -1) return;
                        if (historyStore.index < historyStore.list.length - 1) {
                            historyStore.index += 1;
                        } else {
                            historyStore.index = -1;
                            setNativeValue(input, historyStore.draft);
                            this.caretEnd(input);
                            return;
                        }
                    }
                    setNativeValue(input, historyStore.list[historyStore.index] || '');
                    this.caretEnd(input);
                },
                true
            );

            const capture = () => {
                if (this.settings.enableDanmakuHistory === false) return;
                historyStore.push(readInputValue(findDanmakuInput()));
            };
            document.addEventListener(
                'click',
                (e) => {
                    if (e.target.closest?.('#msg_send_bt, .btn-sendMsg')) capture();
                },
                true
            );
            document.addEventListener(
                'keydown',
                (e) => {
                    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
                    if (this.isInput(e.target)) capture();
                },
                true
            );
        }
    }

    // ---------- 直播时移：←/→ 快退快进，R 回直播 ----------
    // 必须跑在页面主世界（下面用 <script> 注入）：
    //   ① 官方进回看只认 .match-replay-bg 上的 mousedown + document 的 mouseup（Bt/Vt）；
    //   ② 官方 seek 只认 G.matchReplaySeekTime 再 G.vplayer.seek()，改 video.currentTime 不换流；
    //   ③ TM 沙箱的 window 不是真正的 Window，MouseEvent 传 view:window 会抛 TypeError，
    //      而拿 player 又要穿过 unsafeWindow 代理，两个坑都在主世界直接消失。
    const LIVE_SEEK_PAGE_SRC = `
(function () {
    if (window.__hloLiveSeek) return;
    window.__hloLiveSeek = true;

    var tipTimer = 0, entering = false, target = null, lastKey = 0, applyTimer = 0, lastApply = 0;
    // 是否已经由本脚本（或官方手势）切进直播回看态；用来区分「回看」和「点播/录播」
    var inLiveReplay = false;
    // 设置页开关；关闭后连按键都不拦，不影响官方快捷键
    var enabled = true;

    function log() {
        try {
            console.log.apply(console, ['[hlo-seek]'].concat([].slice.call(arguments)));
        } catch (e) {
        }
    }

    function sleep(ms) {
        return new Promise(function (r) {
            setTimeout(r, ms);
        });
    }

    function video() {
        return document.querySelector('#hy-video') || document.querySelector('#player-wrap video') || document.querySelector('video');
    }

    /** 时长有限 = 已在回放流上（直播流是 Infinity） */
    function inReplay(v) {
        return !!v && isFinite(v.duration) && v.duration > 0;
    }

    /** 回看条尺寸；宽度拿不到说明这间没回看 */
    function trackRect() {
        var t = document.querySelector('.match-replay-track');
        if (!t) return null;
        var r = t.getBoundingClientRect();
        return r.width < 10 ? null : r;
    }

    /** 65m30s / 1m20s / 59s，分钟不折成小时，可带 +/- */
    function fmt(sec, sign) {
        sec = Math.max(0, Math.round(sec));
        var s;
        if (sec < 60) s = sec + 's';
        else {
            var m = Math.floor(sec / 60), r = sec % 60;
            s = r ? m + 'm' + r + 's' : m + 'm';
        }
        return sign ? (sign > 0 ? '+' + s : '-' + s) : s;
    }

    function showTip(text, sticky) {
        var el = document.getElementById('hlo-seek-tip');
        if (!el) {
            el = document.createElement('div');
            el.id = 'hlo-seek-tip';
            (document.body || document.documentElement).appendChild(el);
        }
        el.textContent = text;
        var r = trackRect();
        if (r) {
            el.style.left = Math.round(r.left + r.width / 2) + 'px';
            el.style.top = Math.round(r.top - 34) + 'px';
            el.style.bottom = 'auto';
        } else {
            el.style.left = '50%';
            el.style.top = 'auto';
            el.style.bottom = '96px';
        }
        el.classList.add('hlo-show');
        clearTimeout(tipTimer);
        tipTimer = setTimeout(hideTip, sticky ? 2600 : 1400);
    }

    function hideTip() {
        var el = document.getElementById('hlo-seek-tip');
        if (el) el.classList.remove('hlo-show');
    }

    /** ready 的参数就是播放器实例，G / vcore / vplayer 都挂在上面 */
    function getPlayer() {
        return new Promise(function (res) {
            var done = false;
            function fin(x) {
                if (done) return;
                done = true;
                res(x || null);
            }
            try {
                var P = window.TT_ROOM_PLAYER;
                if (!P || typeof P.ready !== 'function') return fin(null);
                P.ready(fin);
            } catch (e) {
                fin(null);
            }
            setTimeout(function () {
                fin(null);
            }, 1000);
        });
    }

    /**
     * 官方手势：mousedown 打在 .match-replay-bg（Bt），mouseup 落到 document（Vt）。
     * 直播态 Vt 会 matchReplaySeekTime = ratio*H 再 Ot() 切流；回看态直接 seek。
     * 注意不要传 view：沙箱/跨世界时会抛 TypeError，官方也只读 pageX。
     */
    function gesture(ratio) {
        var bg = document.querySelector('.match-replay-bg');
        var r = trackRect();
        if (!bg || !r) return false;
        var x = Math.round(r.left + r.width * Math.max(0, Math.min(1, ratio)));
        var y = Math.round(r.top + r.height / 2);
        var mk = function (type) {
            return new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: x,
                clientY: y,
                button: 0
            });
        };
        bg.dispatchEvent(mk('mousedown'));
        document.dispatchEvent(mk('mouseup'));
        return true;
    }

    /** 有回看条 = 官方赛事回看；时长有限但没有回看条 = 点播/录播 */
    function vodMode() {
        return !inLiveReplay && !trackRect();
    }

    /** 回看走官方 API（写 seekTime 再 seek，内部重拉分段），点播/录播直接改 currentTime */
    function seekTo(sec) {
        var v = video();
        if (!v || !isFinite(v.duration)) return Promise.resolve(false);
        var t = Math.max(0, Math.min(v.duration - 0.2, sec));
        if (vodMode()) {
            try {
                v.currentTime = t;
                return Promise.resolve(true);
            } catch (e) {
                return Promise.resolve(false);
            }
        }
        return getPlayer().then(function (p) {
            if (!p || !p.G) return false;
            p.G.matchReplaySeekTime = t;
            try {
                p.G.vplayer.seek();
            } catch (e) {
                try {
                    p.vcore.seek();
                } catch (e2) {
                    return false;
                }
            }
            return true;
        });
    }

    /** 连按合并：500ms 内只发一次 seek，别把 CDN 打爆 */
    function scheduleApply() {
        if (applyTimer) return;
        var wait = Math.max(0, 500 - (Date.now() - lastApply));
        applyTimer = setTimeout(function () {
            applyTimer = 0;
            lastApply = Date.now();
            if (target != null) seekTo(target);
        }, wait);
    }

    /** 直播态进回看，等流真的可播；返回 ok / login / blocked / no-bar / busy */
    async function enterReplay() {
        if (entering) return 'busy';
        entering = true;
        try {
            // 页面刚打开时回看条可能还没渲染，先等一会儿再判「不支持」
            for (var w = 0; w < 12 && !trackRect(); w++) await sleep(200);
            if (!trackRect()) return 'no-bar';
            showTip('进入回看…', true);
            if (!gesture(0.98)) return 'no-bar';
            var deadline = Date.now() + 8000;
            while (Date.now() < deadline) {
                await sleep(200);
                if (inReplay(video())) break;
            }
            if (!inReplay(video())) {
                var p = await getPlayer();
                var login = p && p.G ? p.G.isLogin : null;
                log('enter failed', { isLogin: login });
                return login === false ? 'login' : 'blocked';
            }
            for (var i = 0; i < 30; i++) {
                var v = video();
                if (v && v.readyState >= 3) break;
                await sleep(200);
            }
            inLiveReplay = true;
            return 'ok';
        } finally {
            entering = false;
        }
    }

    async function step(delta) {
        if (entering) return;
        var now = Date.now();
        if (now - lastKey > 1200) target = null;
        lastKey = now;

        var v = video();
        if (!v) return;

        if (!inReplay(v)) {
            // 直播中快进没有意义，别误触把人带进回看
            if (delta > 0) return;
            var r = await enterReplay();
            if (r === 'busy') return;
            if (r !== 'ok') {
                showTip(
                    r === 'login' ? '回看需登录虎牙账号' : r === 'no-bar' ? '当前直播间不支持时移' : '进入回看失败',
                    true
                );
                return;
            }
            v = video();
            if (!inReplay(v)) return;
            // 官方切回看时自己会 seek 到 H-40，先等它落定，否则我们的 -10s 会被覆盖
            await sleep(1200);
            v = video();
            if (!v || !inReplay(v)) return;
            target = Math.max(0, v.duration - 10);
            showTip(fmt(10, -1), true);
            await seekTo(target);
            // seek 是重新拉分段，位置要等流到位再读，否则会显示缓冲中的旧偏移
            var vv;
            for (var j = 0; j < 20; j++) {
                await sleep(200);
                vv = video();
                if (vv && inReplay(vv) && Math.abs(vv.currentTime - target) < 2.5) break;
            }
            vv = video();
            if (vv && inReplay(vv)) {
                target = vv.currentTime;
                showTip(fmt(vv.duration - vv.currentTime, -1), true);
            }
            return;
        }

        var H = v.duration;
        var base = target == null ? v.currentTime : target;

        if (vodMode()) {
            // 点播/录播没有「直播点」可比，提示直接给当前播放位置
            target = Math.max(0, Math.min(H, base + delta));
            showTip(fmt(target));
            seekTo(target);
            return;
        }

        // 快进到直播边缘（3s 内）就直接回直播：seek 到流末尾会卡缓冲，画面反而断掉
        if (delta > 0 && base + delta > H - 3) {
            backToLive();
            return;
        }

        target = Math.max(0, Math.min(H, base + delta));
        showTip(fmt(H - target, delta < 0 ? -1 : 1));
        scheduleApply();
    }

    function backToLive() {
        target = null;
        if (applyTimer) {
            clearTimeout(applyTimer);
            applyTimer = 0;
        }
        hideTip();
        // 点播/录播没有直播可回
        if (vodMode()) return;
        // 本来就在直播时不要点：返回直播的处理器会停流重拉，画面会抖一下
        if (!inReplay(video())) return;
        var btns = [].slice.call(document.querySelectorAll('.player-back-live'));
        var btn = btns.filter(function (b) {
            return b.getBoundingClientRect().width > 0;
        })[0] || btns[0];
        if (btn) {
            try {
                btn.click();
            } catch (e) {
            }
        }
        inLiveReplay = false;
    }

    function onKey(e) {
        if (!enabled) return;
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        var t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'r' && e.key !== 'R') return;
        if (!video()) return;
        e.preventDefault();
        if (e.key === 'ArrowLeft') step(-10);
        else if (e.key === 'ArrowRight') step(10);
        else backToLive();
    }

    /** 设置页开关：关掉后不拦按键，顺手清掉残留提示 */
    function setEnabled(on) {
        enabled = !!on;
        if (enabled) return;
        target = null;
        if (applyTimer) {
            clearTimeout(applyTimer);
            applyTimer = 0;
        }
        hideTip();
    }

    window.addEventListener('keydown', onKey, true);
    // 设置页跨世界通知开关；detail 用布尔值，避开沙箱对象跨 realm 的坑
    document.addEventListener('hlo-live-seek', function (ev) {
        setEnabled(!ev || ev.detail !== false);
    });
    // 留给调试/验收用，正常使用不依赖
    window.__hloLiveSeekApi = {
        step: step,
        back: backToLive,
        setEnabled: setEnabled,
        state: function () {
            var v = video();
            return { cur: v ? v.currentTime : null, dur: v ? v.duration : null, target: target, enabled: enabled };
        }
    };
    log('installed');
})();
`;

    // 注入页面主世界：huya 的 CSP 是 script-src 'unsafe-inline'，内联脚本可执行
    class LiveSeek {
        constructor(settings) {
            this.settings = settings;
        }

        install() {
            try {
                const s = document.createElement('script');
                s.textContent = LIVE_SEEK_PAGE_SRC;
                (document.head || document.documentElement).appendChild(s);
                s.remove();
            } catch (e) {
                log('LiveSeek 注入失败', e);
            }
            this.apply();
        }

        /** 开关通过 DOM 事件传给主世界，不读 unsafeWindow 代理 */
        apply() {
            const on = this.settings.enableLiveSeek !== false;
            try {
                document.dispatchEvent(new CustomEvent('hlo-live-seek', { detail: on }));
            } catch (e) {
                warn('LiveSeek 开关下发失败', e);
            }
        }

        update(settings) {
            this.settings = settings;
            this.apply();
        }
    }
// ---------- 粉丝团：弹幕颜色 + 打卡 ----------
    // 打卡直接走站侧 WUP，不开面板：getFansSign 读状态，setFansSign 写（iCode===0 成功，否则 sMsg 是原因）
    // 当天已打卡是位掩码：1 << (iPos - 1) & lSignInFlag
    const SWEEP_DAY_KEY = NS + ':fansSweepDay';

    // taf 结构体与 userId 要等 TTP.ready；sendWup2 第 4 参是回调，不是 Rsp 构造器
    function wupCall(module, action, buildReq, timeout = 8000) {
        return new Promise((resolve, reject) => {
            let done = false;
            const finish = (fn, v) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                fn(v);
            };
            const timer = setTimeout(
                () => finish(reject, new Error(action + ' 超时')),
                timeout
            );
            try {
                const TTP = unsafeWindow.TTP || window.TTP;
                if (!TTP || typeof TTP.ready !== 'function') {
                    return finish(reject, new Error('TTP 不可用'));
                }
                TTP.ready((t) => {
                    try {
                        const req = buildReq(t);
                        t.sendWup2(module, action, req, (rsp) => {
                            if (!rsp) return finish(reject, new Error('无响应'));
                            // 不是每个 Rsp 都带 iCode，只有带了才校验，否则成功响应会被误判成失败
                            if ('iCode' in rsp && rsp.iCode !== 0) {
                                return finish(reject, new Error(rsp.sMsg || 'iCode ' + rsp.iCode));
                            }
                            finish(resolve, rsp);
                        });
                    } catch (e) {
                        finish(reject, e);
                    }
                });
            } catch (e) {
                finish(reject, e);
            }
        });
    }

    function fansSignApi(action, ReqName, pid, timeout = 8000) {
        return wupCall(
            'wupui',
            action,
            (t) => {
                const Req = t?.taf?.HUYA?.[ReqName];
                if (!Req) throw new Error('结构体缺失 ' + ReqName);
                const req = new Req();
                req.tId = t.userId;
                req.lPid = pid;
                return req;
            },
            timeout
        );
    }

    // vBadgeInfo.value 是 Vector，真实数组再取一层 .value（Object.keys 恒等于 2）；每条 lBadgeId 即主播 uid
    function myFansClubs(timeout = 10000) {
        return wupCall(
            'liveui',
            'queryBadgeInfoList',
            (t) => {
                const Req = t?.taf?.HUYA?.BadgeInfoListReq;
                if (!Req) throw new Error('结构体缺失 BadgeInfoListReq');
                const req = new Req();
                req.tUserId = t.userId;
                return req;
            },
            timeout
        ).then((rsp) => {
            const v = rsp.vBadgeInfo;
            const arr = v && Array.isArray(v.value) ? v.value : [];
            return arr
                .map((b) => ({
                    pid: Number(b.lBadgeId),
                    name: b.sBadgeName || '',
                    nick: b.sPresenterNickName || '',
                    level: Number(b.iBadgeLevel) || 0,
                    rank: Number(b.iRank) || 0
                }))
                .filter((b) => b.pid > 0);
        });
    }

    // 单个粉丝团打卡，返回 'done' | 'ok' | 错误文案
    async function checkInOne(pid) {
        const state = await fansSignApi('getFansSign', 'GetFansSignReq', pid);
        const sign = state && state.tSign;
        if (!sign) throw new Error('拿不到打卡状态');
        if (1 << (sign.iPos - 1) & sign.lSignInFlag) return 'done';
        await fansSignApi('setFansSign', 'FansSignReq', pid);
        return 'ok';
    }

    // 必须用页面 realm 的 MouseEvent：沙箱构造器页面收不到且失败静默
    function fireMouse(el, type, init = {}) {
        if (!el) return false;
        const doc = el.ownerDocument || document;
        const view = doc.defaultView || unsafeWindow;
        const Ctor = (view && view.MouseEvent) || MouseEvent;
        let ev;
        try {
            ev = new Ctor(type, { bubbles: false, cancelable: false, view, ...init });
        } catch (e) {
            ev = doc.createEvent('MouseEvents');
            ev.initMouseEvent(type, false, false, view, 0, 0, 0, 0, 0, false, false, false, false, 0, null);
        }
        el.dispatchEvent(ev);
        return true;
    }

    // 官方颜色条目 handler：粉丝团 RoomFanBarrageColor → onClick，赛事 barrageColorClub → onPick。
    // 两者零参数、直接写 customColor.set，不吃合成事件，故不能复用 reactClick；
    // 找不到 fiber 返回 false，调用方退回 DOM click
    function callOfficialBarrageHandler(el) {
        if (!el) return false;
        const key = Object.keys(el).find((k) => k.startsWith('__reactInternalInstance$') || k.startsWith('__reactFiber$'));
        if (!key) return false;
        let fiber = el[key];
        let depth = 0;
        while (fiber && depth < 5) {
            const props = fiber.memoizedProps || {};
            const fn = props.onPick || props.onClick;
            // fn.length === 0 才对；带参数的是合成事件包装，说明找错层
            if (typeof fn === 'function' && fn.length === 0) {
                try {
                    fn();
                    return true;
                } catch (e) {
                    warn('官方弹幕颜色 handler 调用出错', e);
                    return false;
                }
            }
            fiber = fiber.return;
            depth += 1;
        }
        return false;
    }

    /** 直接调用元素 React fiber 上的 onClick（派发鼠标事件无效，只能这么走） */
    function reactClick(el) {
        if (!el) return false;
        const key = Object.keys(el).find((k) => k.startsWith('__reactInternalInstance$') || k.startsWith('__reactFiber$'));
        if (!key) return false;
        let fiber = el[key];
        let depth = 0;
        while (fiber && depth < 6) {
            const props = fiber.memoizedProps || {};
            const fn = props.onClick || props.onMouseDown || props.onPointerDown;
            if (typeof fn === 'function') {
                try {
                    fn({
                        type: 'click',
                        preventDefault() {},
                        stopPropagation() {},
                        isDefaultPrevented: () => false,
                        isPropagationStopped: () => false,
                        bubbles: true,
                        cancelable: true,
                        currentTarget: el,
                        target: el,
                        nativeEvent: { isTrusted: true, stopPropagation() {}, preventDefault() {} }
                    });
                    return true;
                } catch (e) {
                    warn('reactClick 调用出错', e);
                    return false;
                }
            }
            fiber = fiber.return;
            depth += 1;
        }
        return false;
    }

    // ---------- 弹幕颜色 ----------
    // 官方档位表写死在 chat/barrageColor.js：六档按徽章等级 T=[1,3,6,10,14,18]，
    // 颜色 66FF99/CCFF66/22CECE/FF706E/FF66FF/FFCC00；另有粉丝打卡 85C4FF、超粉 FF6699、超粉Plus AA68FF
    // 只按徽章等级挑档。「粉丝打卡」靠当天打卡解锁、不是等级档，不进表（rank -1 被过滤）
    const BARRAGE_RANKS = {
        超粉Plus: 100,
        超粉: 90,
        Lv18: 70,
        Lv14: 60,
        Lv10: 50,
        Lv6: 40,
        Lv3: 30,
        Lv1: 20
        // 首档「不染色」rank 0，不参与挑最高档
    };

    function barrageColorRank(label) {
        const key = String(label || '').trim();
        return Object.prototype.hasOwnProperty.call(BARRAGE_RANKS, key) ? BARRAGE_RANKS[key] : -1;
    }

    // 锁定档 innerText 会粘成「Lv1414级粉丝福」这类，前缀即 BARRAGE_RANKS 的键，取最长匹配
    function stripBarrageHint(label) {
        const text = String(label || '').trim();
        let best = '';
        for (const key of Object.keys(BARRAGE_RANKS)) {
            if (text.startsWith(key) && key.length > best.length) best = key;
        }
        return best || text;
    }

    class FansBadge {
        constructor(settings) {
            this.settings = settings;
            this.bound = false;
            this.timers = [];
            this.lastRoom = null;
            this.busy = false;
            this.sweeping = false;
            // 有些房间（如赛事直播间）没有粉丝团；按房间记忆能力，null=未知，探明 false 后不再尝试
            this.capRoom = null;
            this.cap = { barrage: null, clubPanel: null };
            this.capMiss = { barrage: 0, clubPanel: 0 };
        }

        caps() {
            const room = this.roomUid();
            if (this.capRoom !== room) {
                this.capRoom = room;
                this.cap = { barrage: null, clubPanel: null };
                this.capMiss = { barrage: 0, clubPanel: 0 };
            }
            return this.cap;
        }

        hasCap(key) {
            return this.caps()[key] !== false;
        }

        // 返回 true = 本房间没这个功能，调用方应安静收手；false = 还会再试
        capFailed(key, warnMsg, giveUpMsg) {
            const c = this.caps();
            if (c[key] === false) return true;
            this.capMiss[key] = (this.capMiss[key] || 0) + 1;
            if (this.capMiss[key] < MAX_TRIES) {
                // 只提醒一次，之后安静重试以免刷屏
                if (this.capMiss[key] === 1) warn(warnMsg);
                return false;
            }
            c[key] = false;
            log(giveUpMsg, this.capSummary());
            return true;
        }

        capOk(key) {
            this.caps()[key] = true;
            this.capMiss[key] = 0;
        }

        capSummary() {
            const c = this.caps();
            const s = (v) => (v === false ? '无' : v ? '有' : '未知');
            return { 弹幕颜色: s(c.barrage), 粉丝团面板: s(c.clubPanel) };
        }

        update(s) {
            const wasOff = this.settings.enableFansBadge === false && this.settings.enableFansCheckIn === false;
            this.settings = s;
            const nowOff = s.enableFansBadge === false && s.enableFansCheckIn === false;
            if (nowOff) {
                this.clearTimers();
            } else if (wasOff && this.bound) {
                // 之前全关时 timer 已清空，重新勾上必须重新排程，否则要刷新才恢复
                this.arm();
            }
        }

        clearTimers() {
            this.timers.forEach((t) => clearTimeout(t));
            this.timers = [];
        }

        roomUid() {
            const a = queryOne('#J_roomHeader a.host-pic, a.host-pic, a[href*="/video/u/"]');
            const m = (a?.getAttribute?.('href') || '').match(/\/video\/u\/(\d+)/);
            if (m) return m[1];
            try {
                const rd = unsafeWindow.TT_ROOM_DATA || {};
                const v = rd.id || rd.channel || rd.profileRoom;
                return v ? String(v) : '';
            } catch (e) {
                return '';
            }
        }

        arm() {
            this.clearTimers();
            this.lastRoom = this.roomUid();
            if (!this.lastRoom) {
                warn('fansbadge: 识别不到当前主播，跳过本轮');
                return;
            }
            const room = this.lastRoom;
            if (this.settings.enableFansBadge !== false) {
                let tries = 0;
                const attempt = async () => {
                    if (this.roomUid() !== room) return;
                    if (!this.hasCap('barrage')) {
                        log('fansbadge: 本房间没有弹幕颜色功能，跳过', this.capSummary());
                        return;
                    }
                    tries += 1;
                    // 达成就收手不重跑，否则颜色会被反复设置
                    if (await this.applyBarrageColor()) {
                        log('fansbadge: 弹幕颜色已就绪', { 尝试次数: tries, ...this.capSummary() });
                        return;
                    }
                    if (tries >= MAX_TRIES) {
                        warn('fansbadge: 重试到上限仍未就绪', { 尝试次数: tries, ...this.capSummary() });
                        return;
                    }
                    this.timers.push(setTimeout(attempt, FANS_BADGE_RETRY));
                };
                this.timers.push(setTimeout(attempt, FANS_BADGE_DELAY));
            }
            if (this.settings.enableFansCheckIn !== false) {
                this.timers.push(
                    setTimeout(() => {
                        if (this.roomUid() !== room) return;
                        // 打卡走接口、不发 FAN_CLUB_OPEN，赛事房间不会被顶出「赛事VIP」广告面板；真否由 iCode/sMsg 定
                        this.checkIn();
                    }, FANS_CHECKIN_DELAY)
                );
            }
            log('fansbadge: 已排程', {
                room,
                badge: this.settings.enableFansBadge,
                checkin: this.settings.enableFansCheckIn
            });
        }

        bind() {
            if (this.bound) return;
            this.bound = true;
            this.arm();

            let n = 0;
            const poll = setInterval(() => {
                n += 1;
                if (n > 90) return clearInterval(poll);
                const k = this.roomUid();
                if (k && k !== this.lastRoom) this.arm();
            }, 4000);
        }

        async checkIn() {
            if (this.busy) {
                // 打卡静默失败等于当天没了，必须留痕
                warn('fansbadge: 打卡与其它操作撞上了，本次跳过');
                return;
            }
            this.busy = true;
            try {
                const pid = Number(this.roomUid());
                if (!pid) {
                    warn('fansbadge: 拿不到主播 uid，跳过打卡');
                    return;
                }
                await checkInOne(pid)
                    .then((r) =>
                        log(r === 'done' ? 'fansbadge: 今日已打卡，跳过' : 'fansbadge: 打卡成功', {
                            pid
                        })
                    )
                    .catch((e) => warn('fansbadge: 打卡失败：' + e.message));
            } catch (e) {
                warn('fansbadge: checkIn 出错', e);
            } finally {
                this.busy = false;
            }
            // 本房间打完后，后台把名下所有粉丝团过一遍
            this.sweepAllClubs();
        }

        // 遍历名下粉丝团逐个打卡，间隔 1~3s 抖动以免被判刷接口；一天只扫一轮
        async sweepAllClubs() {
            if (this.sweeping) return;
            const today = new Date().toDateString();
            if (store.get(SWEEP_DAY_KEY, '') === today) return;
            this.sweeping = true;
            store.set(SWEEP_DAY_KEY, today);
            try {
                const clubs = await myFansClubs().catch((e) => {
                    warn('fansbadge: 取粉丝团列表失败：' + e.message);
                    return [];
                });
                if (!clubs.length) return;
                log('fansbadge: 开始遍历粉丝团', {
                    数量: clubs.length,
                    名单: clubs.map((c) => c.name || c.pid)
                });
                const tally = { ok: 0, done: 0, fail: 0 };
                const failed = [];
                for (let i = 0; i < clubs.length; i++) {
                    const c = clubs[i];
                    // 抖动放在每次之后，末次不必再等
                    if (i > 0) await sleep(1000 + Math.random() * 2000);
                    try {
                        const r = await checkInOne(c.pid);
                        tally[r === 'done' ? 'done' : 'ok'] += 1;
                    } catch (e) {
                        tally.fail += 1;
                        failed.push(`${c.name || c.pid}: ${e.message}`);
                    }
                }
                log('fansbadge: 遍历完成', tally);
                if (failed.length) warn('fansbadge: 部分粉丝团打卡失败', failed);
            } catch (e) {
                warn('fansbadge: sweepAllClubs 出错', e);
            } finally {
                this.sweeping = false;
            }
        }

        // 两套面板都认，返回「真能读到内容」的那个。
        // 别用 TT_ROOM_DATA.type 判：type 会跟着赛事配置变（shenqiangxiaozi 是 MATCH 却开粉丝弹幕），
        // 官方判据是 queryTeamMedalConfig 的 matchId，那是异步接口，不值得为判型去发。
        // #J-room-club-color 是静态节点，所有房间都有，display:none 时 rect 为 0x0；
        // 粉丝团那套是 React portal，收起时高度 0 但条目已在 DOM —— 各按自己的就绪特征认，不靠先后顺序
        barragePanel() {
            const plain = queryOne(SEL.fansClubColorPanel);
            if (plain) {
                const b = plain.getBoundingClientRect();
                if (b.width > 20 && b.height > 20) return plain;
            }
            for (const root of queryAll(SEL.fansBarragePortal)) {
                const head = root.querySelector(SEL.fansBarrageHead);
                if (head && /粉丝弹幕/.test(head.textContent || '')) return root;
            }
            return null;
        }

        // 赛事那套 <li class="color-item[ locked][ current]"> 没有文案，档位高低只能靠 DOM 顺序
        readBarrageColors(panel) {
            if (panel.id === SEL.fansClubColorPanel.slice(1)) {
                // 档位表来自 queryTeamMedalConfig 的 colourLevelInfo，官方按等级升序渲染，DOM 序即由低到高；白档 color-item1 是「不染色」，恒排第一且不算档位
                return queryAll(SEL.fansClubColorList, panel).map((el, i) => {
                    const cls = String(el.className || '');
                    const rgb = ((el.getAttribute('style') || '').match(
                        /background-color:\s*rgb\((\d+),\s*(\d+),\s*(\d+)\)/
                    ) || [])
                        .slice(1, 4)
                        .map((v) => Number(v));
                    const hex =
                        rgb.length === 3
                            ? rgb
                                  .map((v) => v.toString(16).padStart(2, '0'))
                                  .join('')
                                  .toUpperCase()
                            : '';
                    const isDefault = /color-item1/.test(cls);
                    return {
                        el,
                        span: el,
                        label: hex,
                        isDefault,
                        locked: /(^|\s)locked(\s|$)/.test(cls),
                        selected: /(^|\s)current(\s|$)/.test(cls),
                        // 白档 rank 0 不参与挑档，其余按 DOM 序（= 官方等级序）
                        rank: isDefault ? 0 : i
                    };
                });
            }
            return queryAll(SEL.fansBarrageItem, panel)
                .map((el) => {
                    const span = el.firstElementChild;
                    if (!span) return null;
                    const cls = String(span.className || '');
                    const label = (span.textContent || '').trim();
                    const clean = stripBarrageHint(label);
                    return {
                        el,
                        span,
                        label,
                        // 锁定时 innerText 粘成「Lv1414级粉丝福」，取 rank 前先剥掉后半截
                        isDefault: /colorDefault--/.test(cls),
                        locked: /lock--/.test(cls),
                        selected: /selected--/.test(cls),
                        // 粉丝打卡不在 BARRAGE_RANKS 表里 → rank -1 → 被 rank>0 过滤掉
                        rank: barrageColorRank(clean)
                    };
                })
                .filter(Boolean);
        }

        // 面板只在可见时渲染。React 那套只认真实 mouseenter、赛事那套只认真实 mouseover，故两个都派
        pokeBarrageTrigger(trigger) {
            const b = trigger.getBoundingClientRect();
            const at = {
                bubbles: true,
                cancelable: true,
                clientX: Math.round(b.left + b.width / 2),
                clientY: Math.round(b.top + b.height / 2)
            };
            fireMouse(trigger, 'mouseover', at);
            fireMouse(trigger, 'mouseenter', at);
        }

        // 有些房间没这功能，只探一下别反复派发刷警告。判「打开」是能读出颜色条目：赛事收起时 ul 为空，React 收起时高度 0 但条目已挂
        async openBarragePanel(timeout = 2000) {
            const trigger = queryOne(SEL.fansBarrageTrigger);
            if (!trigger) return { panel: null, fired: 0, err: 'no-trigger' };
            let fired = 0;
            let err = null;
            const ready = () => {
                const p = this.barragePanel();
                return p && this.readBarrageColors(p).length ? p : null;
            };
            const hit = await waitFor(
                () => {
                    if (!ready()) {
                        fired += 1;
                        try {
                            this.pokeBarrageTrigger(trigger);
                        } catch (e) {
                            err = e;
                        }
                    }
                    return ready();
                },
                { timeout, interval: 200, label: '弹幕颜色面板' }
            )
                .then(ready)
                .catch(() => null);
            return { panel: hit, fired, err: err ? String(err.message || err) : null };
        }

        closeBarragePanel(panel) {
            const trigger = queryOne(SEL.fansBarrageTrigger);
            panel?.style.removeProperty('opacity');
            panel?.style.removeProperty('pointer-events');
            // 赛事那套自己置 display:block，站侧 mouseleave 收不干净时手动收
            if (panel && panel.id === SEL.fansClubColorPanel.slice(1)) {
                panel.style.display = 'none';
            }
            try {
                const b = trigger && trigger.getBoundingClientRect();
                const at = b
                    ? {
                          bubbles: true,
                          cancelable: true,
                          clientX: Math.round(b.left + b.width / 2),
                          clientY: Math.round(b.top + b.height / 2)
                      }
                    : {};
                fireMouse(trigger, 'mouseout', at);
                fireMouse(trigger, 'mouseleave', at);
            } catch (e) {
            }
        }

        // 排除未解锁(lock--)；站侧customColor 是内存态，刷新即失效
        async applyBarrageColor() {
            let panel = null;
            let ok = false;
            try {
                const probe = await this.openBarragePanel();
                panel = probe.panel;
                if (!panel) {
                    // 不能反推有没有粉丝团：chuhe 房间面板未开时同样开不出标题，而静态节点所有房间都有；clubPanel 保持未知
                    return this.capFailed(
                        'barrage',
                        `fansbadge: 打不开弹幕颜色面板（已派发 ${probe.fired} 次${
                            probe.err ? '，异常 ' + probe.err : ''
                        }）`,
                        'fansbadge: 本房间没有弹幕颜色功能，跳过弹幕颜色'
                    );
                }
                this.capOk('barrage');
                // 面板类型即「有没有粉丝团」的判据；赛事房间没有粉丝团，再发 FAN_CLUB_OPEN 只会顶出「赛事VIP」广告面板
                this.caps().clubPanel = panel.id === 'J-room-club-color' ? false : null;
                if (this.caps().clubPanel === null) this.capOk('clubPanel');
                // 面板会真弹到屏幕上，期间必须藏好
                panel.style.setProperty('opacity', '0', 'important');
                panel.style.setProperty('pointer-events', 'none', 'important');

                const rows = this.readBarrageColors(panel);
                if (!rows.length) {
                    warn('fansbadge: 弹幕颜色面板里没有颜色条目');
                    return false;
                }
                log(
                    'fansbadge: 弹幕颜色列表',
                    rows.map((r) => ({ label: r.label || '(不染色)', locked: r.locked, selected: r.selected }))
                );

                const usable = rows.filter((r) => r.rank > 0 && !r.locked);
                const best = usable.reduce((acc, r) => (!acc || r.rank > acc.rank ? r : acc), null);
                if (!best) {
                    const lockedRows = rows.filter((r) => r.locked);
                    // 赛事房间全锁说明没佩戴战队勋章（locked 判据：usingTeamMedalId===0 || level<门槛）
                    log(
                        lockedRows.length
                            ? 'fansbadge: 本房间没有可用的弹幕颜色档（全部锁定）'
                            : 'fansbadge: 本房间没有弹幕颜色档位',
                        {
                            锁定档数: lockedRows.length,
                            锁定档: lockedRows.map((r) => r.label),
                            赛事房间: !!lockedRows.length
                        }
                    );
                    return true;
                }
                if (best.selected) {
                    log('fansbadge: 弹幕颜色已是最高档', best.label || `第${best.rank}档`);
                    return true;
                }
                // 两套都能在 fiber 上拿到官方 handler（粉丝团 onClick / 赛事 onPick），
                // 零参数、直接写 customColor。拦截只在 onClick 里（locked、selected 两道），
                // 直调 onPick 会绕过 —— 上面已过滤 locked 且 best.selected 提前返回，此处仅兜底
                if (!best.locked && !best.selected && callOfficialBarrageHandler(best.span)) {
                    // 命中官方 handler，无需兜底
                } else if (!reactClick(best.span)) {
                    best.span.click();
                }
                await sleep(600);
                // 必须在关面板之前校验：mouseout 会卸载内容。比 rank 不比 label（赛事那套同色可能重复）；rank>0 挡住白档
                const after = this.readBarrageColors(panel).find((r) => r.selected);
                if (after && after.rank === best.rank && best.rank > 0) {
                    log('fansbadge: 已切到最高档弹幕颜色', best.label || `第${best.rank}档`);
                    ok = true;
                } else {
                    warn('fansbadge: 点了颜色但选中态没落到目标档位', {
                        想要: best.label || `第${best.rank}档`,
                        现在: after ? after.label || '(不染色)' : null
                    });
                }
            } catch (e) {
                warn('fansbadge: applyBarrageColor 出错', e);
            } finally {
                this.closeBarragePanel(panel);
            }
            return ok;
        }
    }
    // 整站配色：先于 main() 挂上，进房即生效（不进设置面板也已就位）
    function applyThemeEarly() {
        let dark = false;
        try {
            // 键名必须与设置面板一致，读不到退回默认（跟随浏览器）
            const raw = store.get(NS, null);
            const saved = raw && typeof raw === 'object' ? raw.themeMode : null;
            const mode = THEME_MODES.includes(saved) ? saved : DEFAULT_SETTINGS.themeMode;
            dark =
                mode !== 'auto'
                    ? mode === 'dark'
                    : window.matchMedia('(prefers-color-scheme: dark)').matches;
        } catch (e) {
            dark = false;
        }
        if (!dark) return;
        try {
            document.documentElement.classList.add('hlo-dark');
            // head 可能还没建好，先塞进 documentElement，解析器会自动搬到 head
            ensureSiteDarkStyle(true);
        } catch (e) {
        }
    }

    // ---------- 广告拦截 ----------
    // 只认已知形态，不做通用广告过滤。
    // 前置贴片会把 #player-video 挪进自己的 .video-container，隐藏会连画面一起没，所以只能点原生「跳过」。
    const AD_FRAME_UUIDS = ['7q5dta52'];
    const AD_FRAME_NAMES = ['主播优选', '电商直播弹窗'];
    const AD_FRAME_TAG = 'data-hlo-ad-frame';
    const AD_HIDE_TAG = 'data-hlo-ad-hide';

    const nativeSetAttr = Element.prototype.setAttribute;
    const adFrameSet = new WeakSet();
    const adClickCount = new WeakMap();

    // 静态隐藏按开关注入，节点插入首帧即 display:none，不等 sweep
    const AD_HIDE_GROUPS = {
        ad: '#public-screen-ab,.common-popup',
        rec: '.ab-icon.xsb-icon,.component-ab-pannel,.player-smallhandle-panel,.small-handle-tip'
    };

    // 主播优选双屏广告：官方把 #player-video 挪进 .new-reward-ab-container 的
    // .video-container 再缩到 68%，右边挂广告牌。整块隐藏会把直播画面一起藏掉，
    // 所以这里只藏广告牌，把播放区按回全宽；广告本体静音后留它自己播完，
    // 官方清理时才会把 #player-video 还回 #player-wrap。
    const AD_EXTRA_CSS = {
        rec: [
            '.new-reward-ab-container>.bg',
            '.new-reward-ab-container .new-reward-ab-wrap',
            '.new-reward-ab-container .ad-open-vip-btn'
        ].map((s) => s + '{display:none!important}').join('\n') + '\n' +
            '.new-reward-ab-container .video-container{animation:none!important;width:100%!important;height:100%!important;margin:0!important}\n' +
            '.new-reward-ab-container.video-out .video-container{animation:none!important}'
    };
    // 贴片/公屏广告的画面是 <video class="ab-video">，藏在 .pre-ab-new-wrap 或
    // #public-screen-ab 里。隐藏容器拦不住声音，广告照样出音，所以逐个掐静音。
    // 只认 .ab-video：前置广告会把 #hy-video（直播画面）挪进 .pre-ab-new-wrap 或
    // .new-reward-ab-container，按容器取 video 会把直播一起静音。
    const AD_MEDIA_SELECTOR = [
        '.pre-ab-new-wrap .ab-video', '.pre-ab-new-wrap audio',
        '#public-screen-ab .ab-video', 'video.ab-video', 'audio.ab-video'
    ].join(',');
    const REC_MEDIA_SELECTOR = '.new-reward-ab-container .ab-video,.new-reward-ab-container audio';

    let adGuardState = { ad: true, rec: true };

    // ---------- 开屏贴片：直接骗过频率闸，不去跳过 ----------
    // vplayer.js 的 setHasPreAd 只看 localStorage.preadShow：
    //   showDate 不是今天 → 重置 success/failCount，按配置放行；
    //   是今天 → failCount > 2 直接放弃；否则再看距 lastShowTime 是否过了 interval、
    //            今天 success 是否到 count。
    // 所以进房前先按当天写好「已失败 3 次」，站点连前贴片请求都不会发。
    // HTML 结构、画面、声音都不出现；sweepAds 的跳过/静音留作兜底（脚本比播放器晚跑时）。
    const PRE_AD_STORE_KEY = 'preadShow';
    const PRE_AD_FAIL_COUNT = 3;

    function blockPreRollAd() {
        try {
            const today = new Date().toLocaleDateString();
            let rec = null;
            try {
                rec = JSON.parse(localStorage.getItem(PRE_AD_STORE_KEY) || 'null');
            } catch (e) {
                rec = null;
            }
            const sameDay = !!(rec && typeof rec === 'object' && rec.showDate === today);
            localStorage.setItem(PRE_AD_STORE_KEY, JSON.stringify({
                showDate: today,
                failCount: PRE_AD_FAIL_COUNT,
                success: sameDay ? parseInt(rec.success, 10) || 0 : 0,
                replaySuccess: sameDay ? parseInt(rec.replaySuccess, 10) || 0 : 0,
                lastShowTime: sameDay ? parseInt(rec.lastShowTime, 10) || 0 : 0
            }));
        } catch (e) {
        }
    }

    function applyAdGuardSettings(settings) {
        adGuardState = {
            ad: !settings || settings.enableAdBlock !== false,
            rec: !settings || settings.enablePresenterRec !== false
        };
        if (adGuardState.ad) blockPreRollAd();
        let el = document.getElementById('hlo-ad-guard-styles');
        if (!el) {
            el = document.createElement('style');
            el.id = 'hlo-ad-guard-styles';
            (document.head || document.documentElement).appendChild(el);
        }
        const active = Object.keys(AD_HIDE_GROUPS).filter((k) => adGuardState[k]);
        el.textContent = active
            .map((k) => AD_HIDE_GROUPS[k] + '{display:none!important}')
            .concat(active.filter((k) => AD_EXTRA_CSS[k]).map((k) => AD_EXTRA_CSS[k]))
            .join('\n');
        // 关掉的那组要摘标记，否则 [data-hlo-ad-hide] 还压着它
        Object.keys(AD_HIDE_GROUPS).forEach((k) => {
            if (adGuardState[k]) return;
            const sel = AD_HIDE_GROUPS[k].split(',')
                .map((s) => s.trim() + '[' + AD_HIDE_TAG + ']')
                .join(',');
            document.querySelectorAll(sel).forEach((node) => node.removeAttribute(AD_HIDE_TAG));
        });
    }

    /** 小程序广告帧：*-<uuid>.ext.huya.com，或路径带广告名 */
    function isAdFrameUrl(raw) {
        let url;
        try {
            url = new URL(String(raw), location.href);
        } catch (e) {
            return false;
        }
        if (!/^https?:$/.test(url.protocol)) return false;
        const m = /^[a-z0-9]+-([a-z0-9]+)\.ext\.huya\.com$/i.exec(url.hostname);
        if (!m) return false;
        if (AD_FRAME_UUIDS.indexOf(m[1].toLowerCase()) !== -1) return true;
        let path = url.pathname;
        try {
            path = decodeURIComponent(path);
        } catch (e) {
        }
        return AD_FRAME_NAMES.some((name) => path.indexOf(name) !== -1);
    }

    /** 换成 about:blank，广告代码根本不会加载 */
    function blankAdFrame(frame) {
        if (adFrameSet.has(frame)) return false;
        adFrameSet.add(frame);
        const src = frame.getAttribute('src') || frame.src || '';
        nativeSetAttr.call(frame, AD_FRAME_TAG, '1');
        const desc = Object.getOwnPropertyDescriptor(
            (unsafeWindow && unsafeWindow.HTMLIFrameElement ? unsafeWindow.HTMLIFrameElement : HTMLIFrameElement).prototype,
            'src'
        );
        if (desc && desc.set) desc.set.call(frame, 'about:blank');
        else nativeSetAttr.call(frame, 'src', 'about:blank');
        log('广告帧已拦', src);
        return true;
    }

    function hookAdFrames() {
        const proto = (unsafeWindow && unsafeWindow.HTMLIFrameElement ? unsafeWindow.HTMLIFrameElement : HTMLIFrameElement).prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'src');
        if (!desc || !desc.configurable || !desc.set) return;
        Object.defineProperty(proto, 'src', {
            configurable: true,
            enumerable: desc.enumerable,
            get: desc.get,
            set(value) {
                if (adGuardState.ad && isAdFrameUrl(value)) {
                    adFrameSet.add(this);
                    nativeSetAttr.call(this, AD_FRAME_TAG, '1');
                    return desc.set.call(this, 'about:blank');
                }
                return desc.set.call(this, value);
            }
        });
    }

    /** 同一元素最多点 max 次，等站点把事件绑上 */
    function tryClick(el, max = 3) {
        if (!el) return false;
        const n = adClickCount.get(el) || 0;
        if (n >= max) return false;
        adClickCount.set(el, n + 1);
        try {
            el.click();
        } catch (e) {
        }
        return true;
    }

    function hideAd(el) {
        if (!el || el.getAttribute(AD_HIDE_TAG) === '1') return false;
        nativeSetAttr.call(el, AD_HIDE_TAG, '1');
        return true;
    }

    /** muted 才是硬静音：广告只按音量调，改回 muted=false 才会出声 */
    function muteAdMedia(media) {
        if (!media || media.muted) return false;
        media.muted = true;
        try {
            media.volume = 0;
        } catch (e) {
        }
        return true;
    }

    /** 直播画面本身，被广告挪进容器也不算广告媒体 */
    function isLiveMedia(media) {
        return !!media && (media.id === 'hy-video' || !!media.closest('#player-video'));
    }

    function isAdMedia(media) {
        return !!(media && media.matches && adGuardState.ad && !isLiveMedia(media) && media.matches(AD_MEDIA_SELECTOR));
    }

    function isRecMedia(media) {
        return !!(media && media.matches && adGuardState.rec && !isLiveMedia(media) && media.matches(REC_MEDIA_SELECTOR));
    }

    function muteMediaByGroup(media) {
        if (isAdMedia(media) || isRecMedia(media)) muteAdMedia(media);
    }

    // ---------- 广告后音量还原 ----------
    // 官方广告流程会把直播音量压到 0（vplayer.js 里 volume=0 + muted=true），
    // 有的分支还原不全，还会把 0 写进 SoundValue 存下来，于是一直没声音。
    // 这里记住广告前的音量，广告收场后照原值补回去。
    const VOL_BAR_MIN = 2;
    const VOL_BAR_MAX = 85;
    let volBeforeAd = 0;
    let volLastPositiveAt = 0;
    let volTouchedAt = 0;
    let adPhasePrev = false;
    let adPhaseStartedAt = 0;
    let adPhaseEndedAt = 0;
    let volRestoreTimer = 0;

    function makeMouseEvent(type, opts) {
        const win = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;
        const Ctor = (win && win.MouseEvent) || MouseEvent;
        return new Ctor(type, opts);
    }

    /** 音量条 2..85px 对应 0..100，读不到就返回 -1 */
    function readPlayerVolume() {
        const bar = document.querySelector('.sound-bar');
        const px = bar ? parseFloat(bar.style.width) : NaN;
        if (!isFinite(px)) return -1;
        const raw = (px - VOL_BAR_MIN) / (VOL_BAR_MAX - VOL_BAR_MIN) * 100;
        return Math.max(0, Math.min(100, Math.round(raw)));
    }

    /** 走官方音量条：按下落在滑块上再挪到目标值，UI 和内核音量一起变。
     *  指针落点比滑块实测差几个像素（皮肤内边距），所以拖一次量一次、按偏差回拖一次。 */
    function writePlayerVolume(volume) {
        const prog = document.querySelector('.sound-progress');
        const thumb = document.querySelector('.sound-progress .sound-btn');
        if (!prog || !thumb) return false;
        const rect = prog.getBoundingClientRect();
        if (!rect.width) return false;
        const want = Math.max(0, Math.min(100, Math.round(volume)));
        const y = rect.y + rect.height / 2;
        const pxOf = (v) => VOL_BAR_MIN + Math.max(0, Math.min(100, v)) / 100 * (VOL_BAR_MAX - VOL_BAR_MIN);
        const drag = (px) => {
            const cur = parseFloat(thumb.style.left) || VOL_BAR_MIN;
            prog.dispatchEvent(makeMouseEvent('mousedown', {
                bubbles: true, cancelable: true, clientX: rect.x + cur, clientY: y, button: 0, buttons: 1
            }));
            document.dispatchEvent(makeMouseEvent('mousemove', {
                bubbles: true, clientX: rect.x + px, clientY: y, buttons: 1
            }));
            document.dispatchEvent(makeMouseEvent('mouseup', {
                bubbles: true, clientX: rect.x + px, clientY: y, buttons: 0
            }));
        };
        let offset = 0;
        for (let i = 0; i < 4; i++) {
            const got = readPlayerVolume();
            if (got >= 0 && Math.abs(got - want) <= 2) return true;
            const targetPx = pxOf(want);
            drag(targetPx + offset);
            const now = readPlayerVolume();
            if (now >= 0 && Math.abs(now - want) <= 2) return true;
            offset += targetPx - pxOf(now);
        }
        return readPlayerVolume() > 0;
    }

    /** 播放器控件会自动隐藏，隐藏时量不到尺寸，先晃一下鼠标把它叫出来 */
    function wakePlayerControls() {
        const wrap = document.querySelector('#player-wrap') || document.querySelector('#videoContainer');
        const rect = wrap && wrap.getBoundingClientRect();
        if (!rect || !rect.width) return;
        document.dispatchEvent(makeMouseEvent('mousemove', {
            bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height * 0.8
        }));
    }

    /** 贴片 / 主播优选双屏广告的存在期，这段时间官方在动音量，别插手 */
    function isAdVolumePhase() {
        return !!(document.querySelector('.pre-ab-new-wrap') || document.querySelector('.new-reward-ab-container'));
    }

    function guardPlayerVolume() {
        const vol = readPlayerVolume();
        if (vol < 0) return;
        const adPhase = isAdVolumePhase();
        if (!adPhasePrev && adPhase) adPhaseStartedAt = Date.now();
        if (adPhasePrev && !adPhase) adPhaseEndedAt = Date.now();
        adPhasePrev = adPhase;
        if (adPhase) return;

        const afterAd = Date.now() - adPhaseEndedAt < 15000;
        if (vol > 0) {
            volBeforeAd = vol;
            volLastPositiveAt = Date.now();
            // 音量条还在、只是直播元素被静音了：直接解静音
            if (!afterAd) return;
            const media = document.getElementById('hy-video');
            if (!media || !media.muted) return;
            const act = navigator.userActivation;
            if (act && !act.hasBeenActive) return;
            media.muted = false;
            if (!media.volume) media.volume = vol / 100;
            log('广告后已解除直播静音');
            return;
        }

        if (!afterAd || volBeforeAd <= 0 || volRestoreTimer) return;
        // 用户自己在广告期间关的音量，不要抢
        if (volTouchedAt > adPhaseStartedAt) return;
        // 广告开始前用户就已经静音/拉到 0，也别替他打开
        if (volTouchedAt > volLastPositiveAt) return;
        volRestoreTimer = setTimeout(() => {
            volRestoreTimer = 0;
            if (readPlayerVolume() !== 0 || isAdVolumePhase()) return;
            wakePlayerControls();
            setTimeout(() => {
                if (readPlayerVolume() !== 0 || isAdVolumePhase()) return;
                if (writePlayerVolume(volBeforeAd)) log('广告后音量已还原', volBeforeAd);
            }, 150);
        }, 2000);
    }

    /** 新插入的广告音视频立刻静音，不等 200ms 节流 */
    function muteFreshAdMedia(records) {
        if (!adGuardState.ad && !adGuardState.rec) return;
        records.forEach((rec) => {
            rec.addedNodes.forEach((node) => {
                if (node.nodeType !== 1) return;
                if (node.matches && node.matches('video,audio')) {
                    muteMediaByGroup(node);
                    return;
                }
                if (!node.querySelectorAll) return;
                node.querySelectorAll('video,audio').forEach(muteMediaByGroup);
            });
        });
    }

    function sweepAds() {
        if (document.hidden) return;

        if (adGuardState.ad) {
            document.querySelectorAll('iframe').forEach((frame) => {
                if (frame.hasAttribute(AD_FRAME_TAG)) return;
                if (isAdFrameUrl(frame.getAttribute('src') || frame.src)) blankAdFrame(frame);
            });

            // 前置贴片：点「跳过」+ 静音。它的画面会随官方 8s 倒计时收场，
            // 广告节点必须留着，删了 #hy-video 回不去 #player-video
            const preAd = document.querySelector('.pre-ab-new-wrap');
            if (preAd) tryClick(preAd.querySelector('.ab-skip'), 6);

            // 贴片、公屏广告的 <video class="ab-video">：容器隐藏也照出声音，统一个个静音
            document.querySelectorAll(AD_MEDIA_SELECTOR).forEach(muteAdMedia);

            // 右侧公屏广告
            const sideAd = document.querySelector('#public-screen-ab');
            if (sideAd) {
                tryClick(sideAd.querySelector('.close-btn,.ab-close,.ab-close-2'));
                hideAd(sideAd);
            }

            // 活动弹窗
            document.querySelectorAll('.common-popup').forEach((pop) => {
                tryClick(pop.querySelector('.popup-close-btn,.close-btn'));
                hideAd(pop);
            });
        }

        if (adGuardState.rec) {
            // 主播推荐：入口图标、推荐面板、扫码试玩浮窗
            document.querySelectorAll('.ab-icon.xsb-icon,.component-ab-pannel,.player-smallhandle-panel,.small-handle-tip').forEach((el) => {
                tryClick(el.querySelector('.close-btn'));
                hideAd(el);
            });

            // 主播优选双屏广告：广告牌已由 CSS 隐藏，这里把它的声音掐掉；
            // 画面留着让它自己播完，官方清理时才会把 #player-video 还回去
            document.querySelectorAll(REC_MEDIA_SELECTOR).forEach(muteAdMedia);
        }

        if (adGuardState.ad || adGuardState.rec) guardPlayerVolume();
    }

    function startAdGuard() {
        // 静态隐藏样式先落，按开关状态注入
        applyAdGuardSettings(loadSettings());
        injectStyles();
        hookAdFrames();
        sweepAds();
        // 节流而非防抖：弹幕会持续往 DOM 里塞节点，防抖定时器会被无限推迟，sweep 就饿死了
        let scheduled = false;
        let lastRun = 0;
        function schedule() {
            if (scheduled) return;
            scheduled = true;
            const wait = Math.max(0, 200 - (Date.now() - lastRun));
            setTimeout(() => {
                scheduled = false;
                lastRun = Date.now();
                sweepAds();
            }, wait);
        }
        new MutationObserver((records) => {
            muteFreshAdMedia(records);
            schedule();
        }).observe(document.documentElement, {
            childList: true, subtree: true, attributes: true, attributeFilter: ['src']
        });
        // 广告会自己调音量，但 muted 只有它显式改才会失效；真改了就在这次事件里补回去
        document.addEventListener('volumechange', (e) => {
            muteMediaByGroup(e.target);
        }, true);
        // 用户自己动过音量（含静音按钮、拖音量条）就别再替他还原
        const noteVolumeTouch = (e) => {
            const el = e.target;
            if (el && el.closest && el.closest('.sound-progress,#player-sound-btn')) volTouchedAt = Date.now();
        };
        document.addEventListener('pointerdown', noteVolumeTouch, true);
        document.addEventListener('click', noteVolumeTouch, true);
        setInterval(() => {
            if (!document.hidden) sweepAds();
        }, 2000);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) sweepAds();
        });
    }

    // ---------- bootstrap（分层延迟） ----------
    function main() {
        injectStyles();
        const settings = loadSettings();

        // 面板跟随整站，这里只同步自己的 data-theme
        const optimizer = new PlayerOptimizer(settings);
        const plusOne = new ScreenPlusOne(settings);
        const history = new DanmakuHistory(settings);
        const fansBadge = new FansBadge(settings);
        const liveSeek = new LiveSeek(settings);

        const ui = new SettingsUI(optimizer, settings, (next) => {
            plusOne.update(next);
            history.update(next);
            optimizer.updateSettings(next);
            fansBadge.update(next);
            liveSeek.update(next);
            applyAdGuardSettings(next);
        });

        optimizer.startWatchdog();
        liveSeek.install();
        scheduleIdle(() => ui.watchButton(), 1200);
        scheduleIdle(() => history.bind(), 3500);
        scheduleIdle(() => plusOne.bind(), 4000);
        scheduleIdle(() => fansBadge.bind(), 5000);

        log('initialized', settings);
    }

    // 开屏贴片频率闸：站点在播放器初始化时（实测约 0.3s，早于 DOMContentLoaded）
    // 就读 localStorage.preadShow，所以这一步放在最前、不等 DOM
    try {
        if (loadSettings().enableAdBlock !== false) blockPreRollAd();
    } catch (e) {
    }

    // document-start 下根节点可能还没建好；等它出现再挂 DOM 相关的初始化
    let earlyStarted = false;
    let rootWatch = null;
    const startEarly = () => {
        if (earlyStarted) return;
        earlyStarted = true;
        if (rootWatch) {
            rootWatch.disconnect();
            rootWatch = null;
        }
        // 配色先走：只读一次 GM 存储 + 挂个 class，这样其余功能开跑前样式已就位
        applyThemeEarly();
        // 广告拦截也尽早：hook 住 iframe 的 src，赶在站点赋值之前
        startAdGuard();
    };
    if (document.documentElement) {
        startEarly();
    } else {
        rootWatch = new MutationObserver(() => {
            if (document.documentElement) startEarly();
        });
        rootWatch.observe(document, { childList: true, subtree: true });
        // 兜底：DOMContentLoaded 时根节点一定在了
        document.addEventListener('DOMContentLoaded', startEarly, { once: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(main, 150));
    } else {
        setTimeout(main, 150);
    }
})();
