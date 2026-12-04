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
- **思源数据库镜像**：自动把别名列表同步（防抖 5 秒）到思源数据库（插件会建立一个和你的其他笔记本平级的 `🦆 Duck` 笔记本，文档 `🦆 Duck 地址管理` 放在里面；旧版放在别的笔记本里的会被自动挪过来），含「账号」列，可在此基础上手动添加关联列链接到其他数据库；插件只维护自己的列，不碰你手动添加的列
- **多端同步**：数据存储在 `data/storage/petal/siyuan-private-duck/data.json`，随思源 S3/WebDAV 同步；`onDataChanged` 感知其他设备的变更并自动合并（lastModified 新者胜，同秒编辑合并 notes/tags）。「当前是哪个账号」属于界面状态，只记在本机，每台设备可以停在不同账号上
- **登录**：支持邮箱验证码登录（loginlink → 口令 → 短期会话 Token → 长效 Token），也可直接粘贴 Token（会先向服务端核实，并自动识别属于哪个账号）

## 入口

- **左侧边栏 Dock 面板**（桌面端）：紧凑面板，放得下常用操作——账号下拉、生成新别名、搜索/筛选、一键复制；右上角齿轮打开插件设置。转发/拦截统计不占侧栏高度，鼠标悬停账号可以看到
- **完整管理界面**：桌面端点面板里的「展开」，或执行命令「打开 Duck 地址管理」，会在编辑区**开成一个标签页**（像文档一样，可以分屏、不遮挡编辑器，随布局保存，重启后自动恢复；已经开着时再点只是切过去）。备注、标签、启停、核验、回收站、导入导出都在这里。移动端不支持自定义页签，回退为弹出对话框
- **集市卡片**（设置 → 集市 → 已下载）：齿轮打开插件设置；心形是赞助按钮，在新窗口打开 GitHub 仓库，地址来自 `plugin.json` 的 `funding`

**怎么登录**：没配置 Token 时，侧栏面板只显示两个按钮：「邮箱验证码登录」和「插件设置」。

1. 点「邮箱验证码登录」，填 Duck 用户名——就是你的私有地址 `xxx@duck.com` 里的 `xxx`（带上 `@duck.com` 也行）——点「发送验证码」
2. DuckDuckGo 会往这个地址的**转发邮箱**（注册 Email Protection 时绑定的真实邮箱）发一封邮件，里面是一组 **4 个英文单词**的一次性口令，例如 `morality landless proved paprika`
3. 把这 4 个单词原样填进验证码框（空格隔开），点「登录」。成功后用户名和 Token 自动保存，面板切换为列表

已经在 Qwacky 或浏览器里登录过、手里有 access_token 的，也可以在登录窗口下半部分直接粘贴 Token——会先向 DuckDuckGo 核实，无效的不会保存。没收到邮件先翻垃圾箱；还没有 Duck 地址的，先用浏览器打开 duckduckgo.com/email 申请一个。

登录接口给的是 **30 分钟有效的会话 Token**，插件会用它换回一个**长效 Token**：生成、启停、核验一直用长效 Token，不需要定期重新登录；统计靠会话 Token 读取，过期后统计自动隐藏（不报错），重新登录一次就会再显示。

**多个账号**：登录过的账号都保留在插件里，可以随时切换，不用反复登录。

- **添加**：已登录状态下再走一遍上面的登录流程就是添加账号。入口有三个：面板头部账号下拉最下面的「＋ 添加账号…」、插件设置里的「添加账号 / 重新登录」、以及未登录时执行命令「生成新 Duck 别名并复制」弹出的登录窗口
- **切换**：面板头部的下拉选哪个账号，列表就显示哪个账号的别名，之后生成的别名也记在它名下。刚登录成功的账号自动成为当前账号
- **移除**：插件设置 → 账号 → 「移除」。只是忘记这个账号的登录状态，它的别名记录还在，重新登录后恢复显示。再登录一个已有的账号不会产生重复项，只会更新它的 Token
- **换设备**：「当前账号」每台设备各自记；账号列表随同步走，Token 是否跟着走取决于设置里的「将 Token 同步到其他设备」

## 安装

1. **从集市安装**（推荐）：设置 → 集市 → 插件，搜索「Private Duck」，点安装
2. **手动安装**：把 `dist` 目录的内容复制到 `工作空间/data/plugins/siyuan-private-duck/`（保持 `index.js` 在该目录下），重启思源，在 集市 → 已下载 里启用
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

- Token 默认随 petal 数据同步（设置里可关闭，改为仅存本机 localStorage；关闭后同步文件里只留账号的用户名，所有账号的 Token 都只在本机）；30 分钟的会话 Token 永远只存本机
- 停用的别名 DDG 不再转发；删除本地记录不影响服务端
- DDG **没有**"列出所有已生成地址"的官方接口，谁生成谁落盘——本插件每次生成都自动记录，请勿删除 `data.json`

## 已知限制

- 别名服务端状态（启用/停用）只有主动核验后才知道，列表上的圆点表示最近一次已知状态
- 数据库镜像的「状态」列反映本地已知状态；思源数据库的关联列请手动添加（指向你的网站/账号库）
- 批量核验每条间隔 250ms，条目多时耗时较长（防 DDG 限流）
- 账户统计（已转发/已拦截/追踪拦截）读取的是 DuckDuckGo 的 dashboard：它只认登录后 30 分钟内有效的会话 Token，过期后统计自动隐藏，生成/启停不受影响；字段名没有公开文档，只显示认识的字段
- 没有归属账号的别名记录（旧版导入、外部脚本写入的）在所有账号下都会显示；对它们做启停/核验时用的是当前账号的 Token

## 开发

想了解实现、参与开发或自行构建，见 [DEVELOPMENT.md](https://github.com/chimyves/siyuan-private-duck/blob/main/DEVELOPMENT.md)。
