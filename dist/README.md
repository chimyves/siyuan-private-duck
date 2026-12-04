# Private Duck 地址管家 (siyuan-private-duck)

在思源笔记中生成并管理 DuckDuckGo **Private Duck Address**（`@duck.com` 私有邮箱别名），数据随思源同步（S3/WebDAV）多端同步，并自动镜像到思源数据库。

> 灵感与功能对标来自 [Qwacky](https://github.com/Lanshuns/Qwacky)（浏览器扩展版），本插件将其核心能力带入思源笔记并接入思源同步体系。感谢 DuckDuckGo Email Protection 与 Qwacky 作者。

## 功能

- **生成别名**：调 DuckDuckGo 官方接口生成新的 `@duck.com` 别名，自动复制到剪贴板
- **列表管理**：搜索、筛选（启用/停用/回收站）、备注、标签
- **多账号**：可以同时登录多个 Email Protection 账号，面板头部的下拉切换「当前账号」。别名按账号分开显示，生成记在当前账号名下；启停、核验一律用别名所属账号的 Token
- **启停控制**：单个启用/停用、批量核验服务端状态（DDG 未公开列表接口，核验基于你本地的记录）
- **回收站**：删除为墓碑标记（30 天后清理），可恢复
- **导入/导出**：支持纯文本列表与 Qwacky 备份 JSON 导入；导出 JSON 备份
- **思源数据库镜像**：自动把别名列表同步（防抖 5 秒）到思源数据库（文档 `🦆 Duck 地址管理`），含「账号」列，可在此基础上手动添加关联列链接到其他数据库；插件只维护自己的列，不碰你手动添加的列
- **多端同步**：数据存储在 `data/storage/petal/siyuan-private-duck/data.json`，随思源 S3/WebDAV 同步；`onDataChanged` 感知其他设备的变更并自动合并（lastModified 新者胜，同秒编辑合并 notes/tags）。「当前是哪个账号」属于界面状态，只记在本机，每台设备可以停在不同账号上
- **登录**：支持邮箱验证码登录（loginlink → 口令 → token），也可直接粘贴 Token（会先向服务端核实，并自动识别属于哪个账号）

## 入口

- **左侧边栏 Dock 面板**（桌面端）：紧凑面板，放得下常用操作——账号下拉、生成新别名、搜索/筛选、一键复制；右上角齿轮打开插件设置。转发/拦截统计不占侧栏高度，鼠标悬停账号可以看到
- **完整管理界面**：桌面端点面板里的「展开」，或执行命令「打开 Duck 地址管理」，会在编辑区**开成一个标签页**（像文档一样，可以分屏、不遮挡编辑器，随布局保存，重启后自动恢复；已经开着时再点只是切过去）。备注、标签、启停、核验、回收站、导入导出都在这里。移动端不支持自定义页签，回退为弹出对话框
- **集市卡片**（设置 → 集市 → 已下载）：齿轮打开插件设置；心形是赞助按钮，在新窗口打开 GitHub 仓库，地址来自 `plugin.json` 的 `funding`

**怎么登录**：没配置 Token 时，侧栏面板只显示两个按钮：「邮箱验证码登录」和「插件设置」。

1. 点「邮箱验证码登录」，填 Duck 用户名——就是你的私有地址 `xxx@duck.com` 里的 `xxx`（带上 `@duck.com` 也行）——点「发送验证码」
2. DuckDuckGo 会往这个地址的**转发邮箱**（注册 Email Protection 时绑定的真实邮箱）发一封邮件，里面是一组 **4 个英文单词**的一次性口令，例如 `morality landless proved paprika`
3. 把这 4 个单词原样填进验证码框（空格隔开），点「登录」。成功后用户名和 Token 自动保存，面板切换为列表

已经在 Qwacky 或浏览器里登录过、手里有 access_token 的，也可以在登录窗口下半部分直接粘贴 Token——会先向 DuckDuckGo 核实，无效的不会保存，有效的会自动识别属于哪个账号。没收到邮件先翻垃圾箱；还没有 Duck 地址的，先用浏览器打开 duckduckgo.com/email 申请一个。

**多个账号**：登录过的账号都保留在插件里，可以随时切换，不用反复登录。

- **添加**：已登录状态下再走一遍上面的登录流程就是添加账号。入口有三个：面板头部账号下拉最下面的「＋ 添加账号…」、插件设置里的「添加账号 / 重新登录」、以及未登录时执行命令「生成新 Duck 别名并复制」弹出的登录窗口
- **切换**：面板头部的下拉选哪个账号，列表就显示哪个账号的别名，之后生成的别名也记在它名下。刚登录成功的账号自动成为当前账号
- **移除**：插件设置 → 账号 → 「移除」。只是忘记这个账号的登录状态，它的别名记录还在，重新登录后恢复显示。再登录一个已有的账号不会产生重复项，只会更新它的 Token
- **换设备**：「当前账号」每台设备各自记；账号列表随同步走，Token 是否跟着走取决于设置里的「将 Token 同步到其他设备」

集市卡片上的星形按钮是思源自带的包评分，**只在插件被官方集市收录后才会出现**，与插件自身的配置无关。

## 安装

1. 把 `dist` 目录的内容复制到 `工作空间/data/plugins/siyuan-private-duck/`（保持 `index.js` 在该目录下）
2. 重启思源，设置 → 集市 → 已下载 → 启用「Private Duck 地址管家」
3. 首次使用：点左侧边栏的鸭子图标，在面板里选「邮箱验证码登录」；已经有 access_token 的话，在登录窗口下半部分粘贴后点「保存」

## 命令

- `打开 Duck 地址管理`：在编辑区标签页中打开完整管理界面（移动端为弹窗）
- `生成新 Duck 别名并复制`：一键生成并复制（可设快捷键）

## MCP / 自动化对接

数据真源是 JSON 文件，可通过内核 API 读写：

```bash
# 读取别名清单
curl -X POST http://127.0.0.1:6806/api/file/getFile \
  -H 'Content-Type: application/json' \
  -d '{"path": "/data/storage/petal/siyuan-private-duck/data.json"}'

# 通过内核转发代理调 DDG 生成别名（不受 CORS 限制）
curl -X POST http://127.0.0.1:6806/api/network/forwardProxy \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://quack.duckduckgo.com/api/email/addresses","method":"POST",
       "headers":[{"Authorization":"Bearer <token>"},{"Content-Type":"application/json"}],"payload":{}}'
```

思源 SQL 查不到插件 JSON；要 SQL/MCP database 查询请用数据库镜像。外部脚本向 `data.json` 追加记录时按 `{value, timestamp, lastModified, source:"import"}` 格式，插件的合并逻辑会自动吸收。

`data.json` 里 `config.accounts` 是账号列表（`[{username, token}]`），每条别名记录的 `username` 表示它属于哪个账号。0.2.0 及以前是单账号字段 `config.username` / `config.token`，加载时会自动迁移成列表，不用手动处理。

## 安全说明

- Token 默认随 petal 数据同步（设置里可关闭，改为仅存本机 localStorage；关闭后同步文件里只留账号的用户名，所有账号的 Token 都只在本机）
- 停用的别名 DDG 不再转发；删除本地记录不影响服务端
- DDG **没有**"列出所有已生成地址"的官方接口，谁生成谁落盘——本插件每次生成都自动记录，请勿删除 `data.json`

## 已知限制

- 别名服务端状态（启用/停用）只有主动核验后才知道，列表上的圆点表示最近一次已知状态
- 数据库镜像的「状态」列反映本地已知状态；思源数据库的关联列请手动添加（指向你的网站/账号库）
- 批量核验每条间隔 250ms，条目多时耗时较长（防 DDG 限流）
- 账户统计（已转发/已拦截/追踪拦截）的字段名 DuckDuckGo 没有公开文档：认识的字段显示中文标签，其余数值项按键名原样显示
- 没有归属账号的别名记录（旧版导入、外部脚本写入的）在所有账号下都会显示；对它们做启停/核验时用的是当前账号的 Token

## 开发

```bash
npm install
npm run build     # 产出 dist/
npm run dev       # watch 模式
```

目录：`src/api.ts`（DDG API，经内核 forwardProxy）、`src/store.ts`（合并存储）、`src/avmirror.ts`（思源数据库镜像）、`src/icon.ts`（Dock 图标）、`src/index.ts`（设置、面板与插件入口）。

### 几个容易踩的框架约定（思源 3.8.12）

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
