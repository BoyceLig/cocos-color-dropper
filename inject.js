(function () {
    'use strict';

    var KEY = '__COCOS_COLOR_DROPPER__';
    if (window[KEY]) return;

    var PORT = __CDS_PORT__;
    var BTN_CLASS = 'cds-dropper-btn';
    var STYLE_ID = 'cds-dropper-style';
    var TOAST_CLASS = 'cds-dropper-toast';
    var BUTTON_SIZE = 20;
    var BUTTON_GAP = 4;
    var RESERVED_WIDTH = BUTTON_SIZE + BUTTON_GAP;

    window[KEY] = true;

    // ---------------- 样式 ----------------

    function ensureStyle(root) {
        root = root || document;
        if (root.querySelector && root.querySelector('#' + STYLE_ID)) return;
        var style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent =
            '.' + BTN_CLASS + '{position:fixed;box-sizing:border-box;width:' + BUTTON_SIZE + 'px;height:' + BUTTON_SIZE + 'px;' +
            'min-width:' + BUTTON_SIZE + 'px;flex:0 0 ' + BUTTON_SIZE + 'px;margin:0;padding:0;' +
            'z-index:2147483000;vertical-align:middle;user-select:none;}' +
            '.' + BTN_CLASS + ' svg{width:14px;height:14px;pointer-events:none;display:block;}' +
            '.' + TOAST_CLASS + '{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);' +
            'z-index:2147483647;padding:6px 12px;border-radius:6px;font-size:12px;line-height:18px;' +
            'font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;' +
            'background:rgba(30,30,30,.92);pointer-events:none;white-space:nowrap;}';
        (root.head || root).appendChild(style);
    }

    function toast(text, sticky) {
        ensureStyle();
        var el = document.createElement('div');
        el.className = TOAST_CLASS;
        el.textContent = text;
        document.body.appendChild(el);
        if (!sticky) {
            setTimeout(function () {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 1800);
        }
        return el;
    }

    // ---------------- 颜色解析 ----------------

    function readAlpha(value) {
        var match = /^\s*\[(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\]\s*$/.exec(value);
        if (match) return Math.max(0, Math.min(255, Math.round(parseFloat(match[4]))));
        match = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/i.exec(value);
        if (match) {
            var alpha = parseFloat(match[1]);
            if (alpha <= 1) alpha *= 255;
            return Math.max(0, Math.min(255, Math.round(alpha)));
        }
        match = /^#([0-9a-f]{8})$/i.exec(value);
        if (match) return parseInt(match[1].substr(6, 2), 16);
        return null;
    }

    function toHex(r, g, b) {
        return '#' + [r, g, b].map(function (n) {
            var s = n.toString(16).toUpperCase();
            return s.length === 1 ? '0' + s : s;
        }).join('');
    }

    function dispatchOn(el, type) {
        var event;
        try {
            event = new CustomEvent(type, { bubbles: true, cancelable: true, composed: true });
        } catch (error) {
            event = document.createEvent('CustomEvent');
            event.initCustomEvent(type, true, true, null);
        }
        el.dispatchEvent(event);
    }

    function applyColor(el, hex) {
        var previous = '';
        try {
            previous = String(el.value || '');
        } catch (error) { /* 忽略读取异常 */ }

        var alpha = readAlpha(previous);
        var next = hex;
        if (alpha !== null) {
            next = '[' + parseInt(hex.substr(1, 2), 16) + ',' +
                parseInt(hex.substr(3, 2), 16) + ',' +
                parseInt(hex.substr(5, 2), 16) + ',' + alpha + ']';
        }

        try {
            el.value = next;
        } catch (error) { /* 忽略赋值异常 */ }
        try {
            el.setAttribute('value', next);
        } catch (error) { /* 忽略属性异常 */ }

        // `change-dump` and `confirm-dump` are the Inspector's native edit
        // events. They set the serialized property inside a scene undo
        // recording, so Ctrl+Z restores the value from before the pick.
        dispatchOn(el, 'change-dump');
        dispatchOn(el, 'confirm-dump');
    }

    // ---------------- 取色 ----------------

    function pick(el, button) {
        if (!PORT) {
            toast('吸管服务未就绪');
            return;
        }
        if (button) button.setAttribute('aria-busy', 'true');
        var notice = toast('正在截取屏幕… 左键取色，Esc 取消', true);
        fetch('http://127.0.0.1:' + PORT + '/pick', { cache: 'no-store' })
            .then(function (response) {
                if (response.status === 409) throw new Error('已有取色窗口');
                if (!response.ok) throw new Error('HTTP ' + response.status);
                return response.json();
            })
            .then(function (data) {
                if (data && data.color) {
                    if (el && el.isConnected) {
                        applyColor(el, data.color);
                        toast('已取色 ' + data.color + ' · Ctrl+Z 撤销');
                    } else {
                        toast('取色已完成，但颜色属性已失效');
                    }
                } else {
                    toast('已取消');
                }
            })
            .catch(function (error) {
                toast('取色失败：' + (error && error.message ? error.message : error));
            })
            .then(function () {
                if (notice && notice.parentNode) notice.parentNode.removeChild(notice);
                if (button) button.removeAttribute('aria-busy');
            });
    }

    // ---------------- 挂按钮 ----------------

    var ICON =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
        'stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M4 20l1-4 9-9"></path><path d="M12.5 6.5l5 5"></path>' +
        '<path d="M14 5l5 5"></path><path d="M17.5 3.5a2.1 2.1 0 0 1 3 3l-1.5 1.5-3-3z"></path></svg>';

    function isUsable(el) {
        if (el.hasAttribute('disabled') || el.hasAttribute('readonly') || el.hasAttribute('hidden')) return false;
        var rect = el.getBoundingClientRect();
        return rect.width >= 2 && rect.height >= 2;
    }

    function reserveButtonSpace(colorControl) {
        if (!colorControl.__cdsDropperOriginalSize) {
            colorControl.__cdsDropperOriginalSize = {
                maxWidth: colorControl.style.maxWidth,
                minWidth: colorControl.style.minWidth,
            };
        }
        colorControl.style.maxWidth = 'calc(100% - ' + RESERVED_WIDTH + 'px)';
        colorControl.style.minWidth = '0';
    }

    function restoreButtonSpace(colorControl) {
        if (!colorControl || !colorControl.__cdsDropperOriginalSize) return;
        colorControl.style.maxWidth = colorControl.__cdsDropperOriginalSize.maxWidth;
        colorControl.style.minWidth = colorControl.__cdsDropperOriginalSize.minWidth;
        delete colorControl.__cdsDropperOriginalSize;
    }

    function removeButton(button) {
        if (!button) return;
        restoreButtonSpace(button.__cdsColorControl);
        if (button.parentNode) button.parentNode.removeChild(button);
    }

    function makeButton(root, colorInput) {
        ensureStyle(root);
        var button = document.createElement('ui-button');
        button.setAttribute('type', 'icon');
        button.className = BTN_CLASS;
        button.setAttribute('title', '吸管取色');
        button.setAttribute('tooltip', '吸管取色');
        button.setAttribute('aria-label', '吸管取色');
        button.__cdsColorControl = colorInput;
        button.innerHTML = ICON;
        button.addEventListener('mousedown', function (event) {
            event.preventDefault();
            event.stopPropagation();
        });
        button.addEventListener('click', function (event) {
            event.preventDefault();
            event.stopPropagation();
            pick(colorInput, button);
        });
        return button;
    }

    function positionButton(colorControl, button) {
        reserveButtonSpace(colorControl);
        var rect = colorControl.getBoundingClientRect();
        var left = rect.right + BUTTON_GAP;
        if (left + BUTTON_SIZE > window.innerWidth - BUTTON_GAP) {
            left = window.innerWidth - BUTTON_SIZE - BUTTON_GAP;
        }
        button.style.left = Math.max(0, Math.round(left)) + 'px';
        button.style.top = Math.max(0, Math.round(rect.top + (rect.height - BUTTON_SIZE) / 2)) + 'px';
    }

    function attachColorButton(colorControl) {
        if (!isUsable(colorControl)) return;
        ensureStyle(document);
        if (colorControl.__cdsInspectorBtn && colorControl.__cdsInspectorBtn.isConnected) {
            positionButton(colorControl, colorControl.__cdsInspectorBtn);
            return;
        }

        // Anchor the tool to the Inspector's color display control itself. It
        // stays on the property row and does not enter the expanded Hex popup.
        var button = makeButton(document, colorControl);
        document.body.appendChild(button);
        colorControl.__cdsInspectorBtn = button;
        positionButton(colorControl, button);
    }

    var scanScheduled = false;
    var observers = [];
    var observedRoots = new WeakSet();
    var observedRootList = [];
    function observeRoot(root) {
        if (!root || observedRoots.has(root)) return;
        observedRoots.add(root);
        var observer = new MutationObserver(scheduleScan);
        try {
            observer.observe(root, { childList: true, subtree: true });
            observers.push(observer);
            observedRootList.push(root);
        } catch (error) { /* 某些 frame 或 shadow root 不可监听 */ }
    }

    function scan() {
        var roots = [document];
        for (var rootIndex = 0; rootIndex < roots.length; rootIndex++) {
            var root = roots[rootIndex];
            observeRoot(root);

            var hosts;
            try {
                var colors = root.querySelectorAll('ui-color');
                for (var colorIndex = 0; colorIndex < colors.length; colorIndex++) {
                    attachColorButton(colors[colorIndex]);
                }
                hosts = root.querySelectorAll('*');
            } catch (error) {
                continue;
            }
            for (var j = 0; j < hosts.length; j++) {
                if (hosts[j].shadowRoot && !observedRoots.has(hosts[j].shadowRoot)) {
                    roots.push(hosts[j].shadowRoot);
                }
            }
        }
    }

    // ---------------- 监听与清理 ----------------

    function scheduleScan() {
        if (scanScheduled) return;
        scanScheduled = true;
        var run = function () {
            scanScheduled = false;
            scan();
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 32);
    }

    var timer = setInterval(scan, 1200);

    window.__cdsOff = function () {
        clearInterval(timer);
        for (var observerIndex = 0; observerIndex < observers.length; observerIndex++) {
            observers[observerIndex].disconnect();
        }
        for (var rootIndex = 0; rootIndex < observedRootList.length; rootIndex++) {
            var root = observedRootList[rootIndex];
            var buttons = root.querySelectorAll('.' + BTN_CLASS);
            for (var i = 0; i < buttons.length; i++) {
                removeButton(buttons[i]);
            }
            var style = root.querySelector('#' + STYLE_ID);
            if (style && style.parentNode) style.parentNode.removeChild(style);
        }
        window[KEY] = false;
    };

    scan();
})();
