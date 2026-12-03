'use strict';

const path = require('path');
const fs = require('fs');
const nativePicker = require('./native-picker');

const REINJECT_INTERVAL = 5000;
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

// ---------------- 注入 ----------------

let injectSource = null;

function buildInjectCode(refreshSource) {
    if (refreshSource || !injectSource) {
        injectSource = fs.readFileSync(path.join(__dirname, 'inject.js'), 'utf8');
    }
    return injectSource;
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
    const el = electron();
    if (!el) return;
    const code = buildInjectCode(refreshSource);
    const windows = el.BrowserWindow.getAllWindows();
    for (const win of windows) {
        if (win.isDestroyed()) continue;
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
    injectAll();
    const attempts = [1000, 3000, 8000];
    for (const delay of attempts) setTimeout(injectAll, delay);
    if (!reinjectTimer) reinjectTimer = setInterval(injectAll, REINJECT_INTERVAL);
};

exports.unload = function unload() {
    nativePicker.cancel();
    if (reinjectTimer) {
        clearInterval(reinjectTimer);
        reinjectTimer = null;
    }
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
    pickPixel: nativePicker.pickPixel,
    refreshInject() {
        injectAll(true);
    },
};
