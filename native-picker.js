'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const MAC_UNAVAILABLE = 'COLOR_DROPPER_MAC_NATIVE_UNAVAILABLE';
let activePicker = null;

function pickPixel() {
    if (activePicker) throw new Error('已有取色操作');
    let executable;
    if (process.platform === 'win32') {
        executable = path.join(__dirname, 'DesktopPicker.exe');
    } else if (process.platform === 'darwin') {
        const version = os.release().split('.').map(Number);
        if (!(version[0] > 21 || (version[0] === 21 && version[1] >= 4))) {
            throw new Error(MAC_UNAVAILABLE);
        }
        executable = path.join(__dirname, 'DesktopPicker.app', 'Contents', 'MacOS', 'DesktopPicker');
        try {
            fs.statSync(executable);
        } catch (error) {
            if (error.code === 'ENOENT') throw new Error(MAC_UNAVAILABLE);
            throw error;
        }
    } else {
        throw new Error('当前平台不支持原生取色');
    }
    const picker = { child: null, cancelled: false, killTimer: null };
    activePicker = picker;
    return new Promise((resolve, reject) => {
        try {
            picker.child = execFile(executable, { windowsHide: false }, (error, output) => {
                if (picker.killTimer !== null) {
                    clearTimeout(picker.killTimer);
                    picker.killTimer = null;
                }
                if (activePicker === picker) activePicker = null;
                if (picker.cancelled) return resolve('');
                if (error) return reject(error);
                const color = output.trim();
                if (color && !/^#[0-9A-F]{6}$/.test(color)) return reject(new Error('无效的取色结果'));
                resolve(color);
            });
        } catch (error) {
            if (activePicker === picker) activePicker = null;
            reject(error);
        }
    });
}

function cancel() {
    const picker = activePicker;
    if (!picker || picker.cancelled) return;
    picker.cancelled = true;
    if (process.platform === 'darwin') {
        picker.killTimer = setTimeout(() => {
            picker.killTimer = null;
            if (activePicker !== picker) return;
            try {
                picker.child.kill('SIGKILL');
            } catch (error) { /* 进程可能已退出，等待 execFile 回调收尾。 */ }
        }, 2500);
    }
    try {
        if (process.platform === 'darwin') picker.child.kill('SIGTERM');
        else picker.child.kill();
    } catch (error) { /* macOS 仍会尝试 SIGKILL；取消结果由回调返回。 */ }
}

module.exports = { pickPixel, cancel };
