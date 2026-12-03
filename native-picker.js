'use strict';

const path = require('path');
const { execFile } = require('child_process');
let activePicker = null;

function pickPixel() {
    if (activePicker) throw new Error('已有取色操作');
    return new Promise((resolve, reject) => {
        activePicker = execFile(path.join(__dirname, 'DesktopPicker.exe'), { windowsHide: false }, (error, output) => {
            activePicker = null;
            if (error) return reject(error);
            const color = output.trim();
            if (color && !/^#[0-9A-F]{6}$/.test(color)) return reject(new Error('无效的取色结果'));
            resolve(color);
        });
    });
}

function cancel() {
    if (activePicker) activePicker.kill();
}

module.exports = { pickPixel, cancel };
