# 开发说明

构建方法、源码结构，以及这个插件踩过的思源框架约定。面向想读源码或参与开发的人；普通安装使用见 [README.md](README.md)。

## 构建

```bash
npm install
npm run build     # 产出 dist/（同时把 plugin.json、README.md、icon.png、i18n 拷进去）
npm run dev       # watch 模式
```

目录：`src/api.ts`（DDG API，经内核 forwardProxy）、`src/store.ts`（合并存储）、`src/avmirror.ts`（思源数据库镜像）、`src/icon.ts`（Dock 图标）、`src/index.ts`（设置、面板与插件入口）。

## 几个容易踩的框架约定（思源 3.8.12）

- **Dock 的 `icon` 必须是不带 `#` 的裸 id**（如 `iconSpdDuck`）：思源在 `Tab.ts` 里自行拼接 `xlink:href="#${icon}"`，带 `#` 会变成 `##…` 而显示空白
- **Dock 图标会被存进布局**：保存布局时思源取 Dock 栏 `<use>` 的 `href` 去掉首字符写入 `conf.json`（`dockToJSON`），之后每次启动都按存下来的值渲染，改插件配置不会生效。所以改动图标 id 后，要在 `onLayoutReady` 里修正已存在的 `<use>` 再 `saveLayout()`，见 `repairDockIcon`
- **注册必须放在 `onload` 的同步部分**：布局构建不会等待异步的 `onload`，`setting`、命令、Dock 的注册放到 `await` 之后会成为迟到注册
- **设置按钮**只在 `hasPluginSetting(plugin)` 为真时出现，即插件实例有 `setting` 对象或重写了 `openSetting`：按官方方式 `this.setting = new Setting(...)` 并用 `addItem` 添加设置项即可，不要自己起名（如 `openSettings`）
- **集市卡片按钮**：心形赞助按钮取决于内核算出的 `preferredFunding`（`plugin.json` 的 `funding`，依次取 openCollective / patreon / github / custom，是完整 URL 就原样使用）；星形评分按钮取决于思源评分后端是否把该包列入 `eligiblePackageNames`，即是否已上架集市
- **自定义页签**：`addTab({type, init, destroy})` 注册模型，`openTab({app, custom: {id: 插件名+type, icon, title, data}})` 打开；已有同类型且 `data` 相同的页签时直接切过去，页签随布局保存、重启后框架会带着保存的 `data` 重新调用 `init`。移动端构建里 `addTab` 返回 `undefined`，可据此判断能否用页签。界面容器的登记与摘除要在 `init` / `destroy` 里显式成对处理，不要靠 `isConnected` 推断
- **Dock 面板很窄**（默认 280–300px，可拖宽）：为它单独做紧凑布局，完整界面放到页签或弹窗里
- **Dock 面板的真实结构**（`dock/index.ts` → `Tab` → `dock/Custom.ts`）：插件 Dock 是一个没有标题栏的页签，交给 `init` 的根节点就是 `tab.panelElement`，自带 `fn__flex-1`，框架还会加上 `sy<插件名+type>` 和 `dockPanel`；它的父级 `.layout-tab-container` 是**行向** flex。给根节点写 `display:flex; flex-direction:column; height:100%; overflow:hidden`，让列表区自己滚动。用无头浏览器截图验证时，脚手架要照这条链路搭，否则量出来的高度是错的
- **`size.height` 不等于面板高度**：左侧 Dock 单独打开时占满整列高度；只有和别的面板上下分栏、或被拖到底部 Dock 时才用 `size.height`。`.layout__dockresize` 对左右栏只调宽度。所以紧凑布局要按「又窄又长」和「约 200px 高」两种情况都验一遍
- **Dock 图标可以是彩色的**：思源只在 `<svg>` 上设颜色（基础样式 `svg {fill: currentColor}`，`.dock__item` 再给它 `color`），所以 `<symbol>` 里给路径写死 `fill` 就是固定颜色，不会跟着主题文字色变；选中态靠思源给图标的底色区分
- **对话框内容要自己包 `.b3-dialog__content`**：`Dialog` 把 `content` 放进 `.b3-dialog__body`，它只有 `overflow:auto; flex:1`，没有内边距；`.b3-dialog__content` 才有 `padding: 16px`，同时带 `word-break: break-all`（不想让英文单词从中间断开要自己覆盖）
- **`.b3-label` 是设置行的样式**（`padding: 16px 24px` 加下边框），别拿来当普通标签，否则文字会比旁边的输入框缩进一截

## 发布

1. 提高版本号：`npm version <版本> --no-git-tag-version`，并把 `plugin.json` 的 `version` 改成同一个值（只改这一行；用脚本整份重写会把数组展开，产生无意义的 diff）
2. `npm run build`
3. 把 `dist/` 里的文件打成 `package.zip`：文件直接在 zip 根目录，路径分隔符必须是 `/`。Windows 上别用 PowerShell 的 `Compress-Archive` / `ZipFile.CreateFromDirectory`（会写成反斜杠），用 Python `zipfile` 打
4. 建一个与版本号一致的 Release，把 `package.zip` 作为资产上传。集市按仓库的 Latest Release 取包，更新时必须提高版本号

集市列表在 `siyuan-note/bazaar` 仓库的 `plugins.txt` 里，首次上架需要添加一行 `owner/repo` 并提 PR；之后发版只要重复上面的步骤，索引会在一到三小时内自动更新。
