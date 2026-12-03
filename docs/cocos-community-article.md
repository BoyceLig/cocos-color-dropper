# 给 Cocos Creator 属性检查器加一个吸管按钮

在 Cocos Creator 里调整颜色时，经常需要先看颜色值，再切到其他工具取色，最后手动填回去。为了少几步操作，我做了一个小扩展：把吸管按钮放到属性检查器颜色行的 HexString 右侧，点击后就能从屏幕取色。

## 颜色行直接取色

吸管按钮和颜色 HexString 在同一行，不需要先展开额外面板：

![属性检查器中的颜色吸管按钮](screenshots/color-row.png)

点击吸管后，移动鼠标即可预览像素颜色：

![吸管取色预览](screenshots/sampling-preview.png)

## 主要功能

- 在属性检查器的颜色行添加独立的系统风格吸管按钮。
- 支持跨显示器取色，并显示放大预览和 Hex 颜色值。
- 左键确认取色；按 `Esc` 或点击右键取消。
- 取色后可以用 `Ctrl+Z` 撤销颜色修改。
- 支持保留原有透明度，完成或取消后恢复普通鼠标指针。

## 安装和使用

适用于 Cocos Creator 3.8 及以上版本的 Windows 桌面编辑器。

1. 将 `color-dropper` 文件夹放入项目的 `extensions` 目录。
2. 在扩展管理器中启用扩展；如果已经启用，重载扩展或重启 Cocos Creator。
3. 选中带颜色属性的节点或资源，点击颜色 HexString 右侧的吸管按钮。
4. 在屏幕上移动到目标颜色，左键确认。需要撤销时按 `Ctrl+Z`。

也可以从编辑器顶部菜单 **Extension → 吸管取色：重新注入** 重新注入属性检查器按钮。

## 项目地址

[GitHub：Cocos Color Dropper](https://github.com/BoyceLig/cocos-color-dropper)

## 环境说明

- Cocos Creator 3.8.8
- Windows 桌面版 Cocos Creator / Electron
- 屏幕采样使用 Electron `desktopCapturer`
