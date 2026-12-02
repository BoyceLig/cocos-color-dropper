'use strict';

/**
 * color-dropper 主进程
 *
 * 流程：
 * 1. 主进程起一个只监听 127.0.0.1 的临时 HTTP 服务；
 * 2. 把 inject.js 注入编辑器所有 frame，给每个 <ui-color> 旁边加吸管按钮；
 * 3. 按钮点击后 renderer 请求 /pick，主进程抓屏并弹出全屏取色窗口；
 * 4. 取色窗口把 #RRGGBB 回传 /result，renderer 收到后写回 ui-color 并派发事件。
 */

const http = require('http');
const path = require('path');
const fs = require('fs');

const PICK_TIMEOUT = 120000;
const REINJECT_INTERVAL = 5000;

let server = null;
let port = 0;
let pickerWin = null;
let pendingRes = null;
let pendingTimer = null;
let lastShot = null;
let reinjectTimer = null;

let electronWarned = false;

function electron() {
    try {
        return require('electron');
    } catch (error) {
        if (!electronWarned) {
            electronWarned = true;
            console.error('[color-dropper] 无法加载 electron 模块', error);
        }
        return null;
    }
}

// ---------------- HTTP 服务 ----------------

function setCors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
}

function startServer() {
    if (server) return;
    server = http.createServer((req, res) => {
        onRequest(req, res).catch((error) => {
            try {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: String((error && error.message) || error) }));
            } catch (ignored) { /* 连接可能已关闭 */ }
        });
    });
    server.on('error', (error) => console.error('[color-dropper] HTTP 服务异常', error));
    server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        injectAll();
    });
}

function stopServer() {
    if (!server) return;
    try {
        server.close();
    } catch (ignored) { /* 忽略关闭异常 */ }
    server = null;
    port = 0;
}

async function onRequest(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    setCors(res);

    if (url.pathname === '/shot') {
        if (!lastShot) {
            res.statusCode = 404;
            res.end('no shot');
            return;
        }
        res.setHeader('Content-Type', 'image/png');
        res.end(lastShot);
        return;
    }

    if (url.pathname === '/pick') {
        if (pendingRes) {
            res.statusCode = 409;
            res.end(JSON.stringify({ error: '正在取色中' }));
            return;
        }
        const shot = await captureScreen();
        lastShot = shot.png;
        openPicker(shot.display);
        pendingRes = res;
        pendingTimer = setTimeout(() => finishPick(null), PICK_TIMEOUT);
        return;
    }

    if (url.pathname === '/result') {
        const color = url.searchParams.get('color') || '';
        finishPick(/^#[0-9a-fA-F]{6}$/.test(color) ? color : null);
        res.end('ok');
        return;
    }

    res.statusCode = 404;
    res.end('not found');
}

// ---------------- 抓屏与取色窗口 ----------------

async function captureScreen() {
    const el = electron();
    if (!el) throw new Error('无法访问 Electron');
    const { desktopCapturer, screen } = el;
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const scale = display.scaleFactor || 1;
    const thumbnailSize = {
        width: Math.round(display.size.width * scale),
        height: Math.round(display.size.height * scale),
    };
    const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize,
        fetchWindowIcons: false,
    });
    let source = sources.find((item) => String(item.display_id) === String(display.id));
    if (!source) {
        const displays = screen.getAllDisplays();
        const index = displays.findIndex((item) => item.id === display.id);
        source = sources[index] || sources[0];
    }
    if (!source) throw new Error('未获取到屏幕画面');
    return { display, png: source.thumbnail.toPNG() };
}

function openPicker(display) {
    const el = electron();
    if (!el) throw new Error('无法访问 Electron');
    const win = new el.BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        hasShadow: false,
        show: false,
        backgroundColor: '#000000',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            spellcheck: false,
        },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.loadFile(path.join(__dirname, 'picker.html'), { query: { port: String(port) } });
    win.once('ready-to-show', () => {
        if (!win.isDestroyed()) win.show();
    });
    win.on('closed', () => {
        if (pickerWin === win) {
            pickerWin = null;
            finishPick(null);
        }
    });
    pickerWin = win;
}

function finishPick(color) {
    if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
    }
    const res = pendingRes;
    pendingRes = null;

    const win = pickerWin;
    pickerWin = null;
    if (win && !win.isDestroyed()) {
        try {
            win.close();
        } catch (ignored) { /* 忽略关闭异常 */ }
    }

    if (res) {
        try {
            res.end(JSON.stringify({ color: color || null }));
        } catch (ignored) { /* 连接可能已断开 */ }
    }
}

// ---------------- 注入 ----------------

let injectSource = null;

function buildInjectCode(refreshSource) {
    if (refreshSource || !injectSource) {
        injectSource = fs.readFileSync(path.join(__dirname, 'inject.js'), 'utf8');
    }
    return injectSource.split('__CDS_PORT__').join(String(port));
}

function isEditorWindow(win) {
    let url = '';
    try {
        url = win.webContents.getURL() || '';
    } catch (ignored) {
        return false;
    }
    if (!url) return false;
    if (url.startsWith('devtools://') || url.startsWith('chrome-devtools://')) return false;
    // 预览 / 构建页面走本地 http 服务，跳过，避免给游戏页面注入脚本
    if (/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(url)) return false;
    return true;
}

function collectFrames(root, out) {
    if (!root) return out;
    out.push(root);
    const children = root.frames || [];
    for (let i = 0; i < children.length; i++) collectFrames(children[i], out);
    return out;
}

function injectAll(refreshSource) {
    if (!port) return;
    const el = electron();
    if (!el) return;
    const code = buildInjectCode(refreshSource);
    const windows = el.BrowserWindow.getAllWindows();
    for (const win of windows) {
        if (win.isDestroyed() || win === pickerWin) continue;
        let wc;
        try {
            wc = win.webContents;
        } catch (ignored) {
            continue;
        }
        if (!wc || wc.isDestroyed() || !isEditorWindow(win)) continue;
        let frames = [];
        try {
            frames = collectFrames(wc.mainFrame, []);
        } catch (ignored) {
            continue;
        }
        for (const frame of frames) {
            try {
                const result = refreshSource
                    ? frame.executeJavaScript('window.__cdsOff && window.__cdsOff();')
                        .then(() => frame.executeJavaScript(code))
                    : frame.executeJavaScript(code);
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (ignored) { /* 某些 frame 不可注入，忽略 */ }
        }
    }
}

// ---------------- 生命周期 ----------------

exports.load = function load() {
    startServer();
    injectAll();
    const attempts = [1000, 3000, 8000];
    for (const delay of attempts) setTimeout(injectAll, delay);
    if (!reinjectTimer) reinjectTimer = setInterval(injectAll, REINJECT_INTERVAL);
};

exports.unload = function unload() {
    if (reinjectTimer) {
        clearInterval(reinjectTimer);
        reinjectTimer = null;
    }
    finishPick(null);
    stopServer();
    const el = electron();
    if (!el) return;
    for (const win of el.BrowserWindow.getAllWindows()) {
        if (win.isDestroyed() || !isEditorWindow(win)) continue;
        let frames = [];
        try {
            frames = collectFrames(win.webContents.mainFrame, []);
        } catch (ignored) {
            continue;
        }
        for (const frame of frames) {
            try {
                const result = frame.executeJavaScript('window.__cdsOff && window.__cdsOff();');
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (ignored) { /* 忽略 */ }
        }
    }
};

exports.methods = {
    refreshInject() {
        injectAll(true);
    },
};
