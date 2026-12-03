# 给 Cocos Creator 属性检查器加一个吸管按钮

在 Cocos Creator 里调整颜色时，经常需要先看颜色值，再切到其他工具取色，最后手动填回去。为了少几步操作，我做了一个小扩展：把吸管按钮放到属性检查器颜色控件的右侧，点击后就能从屏幕取色。

当前插件版本为 **1.2.0**，声明支持 Cocos Creator 3.8.0 及以上版本。

> **macOS 尚未验证**：目前尚未完成 Mac 编译与实机取色测试，仓库暂未附带 `DesktopPicker.app` 成品。使用中遇到问题，请及时[提交 Issue](https://github.com/BoyceLig/cocos-color-dropper/issues/new)。

## 颜色行直接取色

吸管按钮和颜色控件在同一行，不需要先展开额外面板：

![属性检查器中的颜色吸管按钮](screenshots/color-row.png)

原生取色期间，鼠标变为吸管笔形，笔尖就是采样位置。旁边的圆形放大镜持续显示桌面画面，只保留红色外圈和中心点，不显示网格或 Hex 标签。放大镜在显示器边缘自动换侧。

## 主要功能

- 在属性检查器的颜色行添加独立的吸管按钮。
- Windows 默认使用随附的原生程序，支持编辑器内外及跨显示器取色。
- 原生取色左键确认，右键或 `Esc` 取消，结束后恢复普通鼠标操作。
- 确认后更新 RGB 并保留原有透明度；取消不修改颜色。
- 新增 macOS 12.3+ 原生取色源码与 GitHub Actions 自动构建，目标覆盖 Intel 和 Apple Silicon，实际效果仍需 Mac 验证。

## 当前截图与取色逻辑

Windows 使用 `DesktopPicker.exe`，取色期间约每 25 ms 采集笔尖周围的 17×17 像素作为实时放大预览；鼠标停住时也会继续更新，跨屏区域按显示器边界拼接。左键松开确认时先隐藏放大镜、等待桌面合成刷新，再读取笔尖位置的单个屏幕像素。

macOS 源码使用 ScreenCaptureKit 持续采集各显示器，目标约 30 fps，从最新画面提取笔尖附近区域进行预览，确认时返回中心像素；配置使用 sRGB，并排除取色器自身应用与光标。这些是当前源码设计，尚未通过 Mac 实机验证，首次运行还需要屏幕录制授权。

macOS 12.3+ 安装原生 `.app` 后优先使用它；仅程序缺失或系统版本过低时尝试编辑器内置 EyeDropper。Linux 等其他平台也依赖 EyeDropper 是否可用，其样式和鼠标操作由系统决定。原生程序取消、权限被拒绝或运行失败时不会再启动另一种取色器。

## 安装和使用

1. 将 `color-dropper` 文件夹放入项目的 `extensions` 目录。
2. 在扩展管理器中启用扩展；升级后重载扩展。Windows 原生 EXE 已随附，Mac 成品获取与权限说明见 [README](../README.md)。
3. 选中带颜色属性的节点或资源，点击颜色控件右侧的吸管按钮。
4. 将笔尖移动到目标颜色，左键确认；需要取消时右键或按 `Esc`。使用 EyeDropper 时按系统提示操作。

也可以从编辑器顶部菜单 **扩展 → 吸管取色：重新注入** 刷新属性检查器按钮。

Mac 原生程序使用独立的 `macos/VERSION`：将版本变更提交并推送到 `main` 后，GitHub Actions 先检查是否需要构建，成功后把完整的 `DesktopPicker.app` 提交到仓库根目录，并提供 ZIP 下载。普通提交不启动 Mac 编译，详细流程见 [README](../README.md)。

## 项目地址与问题反馈

- [GitHub：Cocos Color Dropper](https://github.com/BoyceLig/cocos-color-dropper)
- [查看 Issues](https://github.com/BoyceLig/cocos-color-dropper/issues) / [提交 Issue](https://github.com/BoyceLig/cocos-color-dropper/issues/new)

遇到取色、权限、跨屏或颜色回写问题，请及时反馈，并附操作系统、Creator 和插件版本、显示器数量及缩放比例、复现步骤与报错。Mac 编译、权限和实机取色尚未验证，欢迎提供实际测试结果。
