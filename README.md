# Cocos Color Dropper

为 Cocos Creator 属性检查器中的颜色控件添加屏幕吸管。Windows 版使用吸管笔形的系统光标，笔尖指向的像素就是取色位置。

![颜色控件右侧的吸管按钮](docs/screenshots/inspector-color-1.1.png)

## 安装与更新

将插件目录放在项目的 `extensions/color-dropper` 下，在 Creator 的扩展管理器中启用。插件声明支持 Creator 3.8.0 及以上版本，Windows 取色程序已在 Creator 3.8.8 所在的环境中测试。

从旧版升级时，替换插件文件后在扩展管理器中重载插件。若已打开的属性检查器仍显示旧按钮，可从 **扩展 → 吸管取色：重新注入** 刷新。

## 使用

1. 在属性检查器中找到要修改的颜色，点击颜色控件右侧的吸管。
2. 在 Windows 桌面上移动笔尖，指向目标像素，单击左键确认。按 Esc 或单击右键可取消。
3. 取色会更新该属性的 RGB，并保留原有透明度。

![Windows 吸管笔尖指向场景中的蓝色气球](docs/screenshots/pipette-1.1.png)

其他桌面平台通过编辑器内置的 EyeDropper 取色，需要当前编辑器窗口支持该 API。

## 1.1.0 更新

- Windows 改用系统吸管光标，移除了全屏截图等待和跟随鼠标移动的放大镜网格。插件在松开左键时读取笔尖位置的单个屏幕像素。
- 颜色通过 Creator 颜色控件的 `change` 和 `confirm` 事件提交。取色期间暂停当前页面的颜色按钮扫描。
- 兼容已打开的 Creator 会话。如果编辑器尚未注册新版取色消息，插件会尝试直接启动随附的 Windows 取色程序。

Windows 取色程序及其源码分别为 [DesktopPicker.exe](DesktopPicker.exe) 和 [DesktopPicker.cs](DesktopPicker.cs)。
