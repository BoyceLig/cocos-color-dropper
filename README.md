# Cocos Color Dropper

一个适用于 Cocos Creator 的编辑器扩展：在属性检查器的颜色行旁添加系统风格的吸管按钮，从屏幕取色并写回颜色属性。

## 功能

- 在属性检查器颜色控件右侧显示 Cocos 原生图标按钮。
- 取色按钮与颜色控件保持 4 px 间距。
- 点击按钮后在所有连接的显示器上打开取色窗口，可跨显示器取色；每个显示器按自己的分辨率和缩放比例采样。用吸管光标预览像素；点击左键取色，按 `Esc` 或点击右键取消。
- 取色后提交属性检查器编辑，可使用 `Ctrl+Z` 撤销。
- 支持保持原有透明度；取色完成或取消后返回普通鼠标指针。

## 环境要求

- Cocos Creator 3.8 或更高版本（扩展清单声明 `editor: ">=3.8.0"`）。
- Windows 桌面版 Cocos Creator / Electron；屏幕采样使用 Electron `desktopCapturer`。

## 安装

1. 将 `color-dropper` 文件夹放进项目的 `extensions` 目录：

   ```text
   your-cocos-project/
   └── extensions/
       └── color-dropper/
           ├── package.json
           ├── main.js
           ├── inject.js
           └── picker.html
   ```

2. 在 Cocos Creator 扩展管理器中启用 `color-dropper`。如果扩展已经启用，可重载扩展或重启编辑器。
3. 打开一个带颜色属性的节点或资源，在属性检查器的颜色行查看颜色控件右侧的吸管图标。

## 使用

1. 点击颜色行最右侧的吸管图标。悬停在图标上时使用普通指针。
2. 移动到需要取色的屏幕像素处。取色窗口显示放大预览和十六进制颜色值。
3. 点击左键确认颜色。按 `Esc` 或点击右键取消。
4. 若要撤销已应用的颜色，使用 Cocos Creator 的 `Ctrl+Z`。

也可以从编辑器顶部 **Extension → 吸管取色：重新注入** 重新注入属性检查器按钮。

## 工作方式

- `main.js` 在本机回环地址启动临时 HTTP 服务，捕获光标所在显示器，并打开 `picker.html`。
- `inject.js` 注入编辑器窗口，在颜色控件旁放置吸管按钮，并通过属性检查器事件提交颜色编辑。
- 取色服务只监听 `127.0.0.1`，不需要额外服务或第三方依赖。

## 当前验证

该插件面向 Cocos Creator 3.8.x 开发。请在所用 Creator 版本中确认属性检查器按钮显示、取色结果及 `Ctrl+Z` 行为。
