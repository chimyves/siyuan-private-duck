# Private Duck 地址管家 (siyuan-private-duck)

在思源笔记中生成并管理 DuckDuckGo **Private Duck Address**（`@duck.com` 私有邮箱别名），数据随思源同步（S3/WebDAV）多端同步，并自动镜像到思源数据库。

> 灵感与功能对标来自 [Qwacky](https://github.com/Lanshuns/Qwacky)（浏览器扩展版），本插件将其核心能力带入思源笔记并接入思源同步体系。感谢 DuckDuckGo Email Protection 与 Qwacky 作者。

## 功能

- **生成别名**：调 DuckDuckGo 官方接口生成新的 `@duck.com` 别名，自动复制到剪贴板
- **列表管理**：搜索、筛选（启用/停用/回收站）、备注、标签
- **启停控制**：单个启用/停用、批量核验服务端状态（DDG 未公开列表接口，核验基于你本地的记录）
- **回收站**：删除为墓碑标记（30 天后清理），可恢复
- **导入/导出**：支持纯文本列表与 Qwacky 备份 JSON 导入；导出 JSON 备份
- **思源数据库镜像**：自动把别名列表同步（防抖 5 秒）到思源数据库（文档 `🦆 Duck 地址管理`），可在此基础上手动添加关联列链接到其他数据库；插件只维护自己的列，不碰你手动添加的列
- **多端同步**：数据存储在 `data/storage/petal/siyuan-private-duck/data.json`，随思源 S3/WebDAV 同步；`onDataChanged` 感知其他设备的变更并自动合并（lastModified 新者胜，同秒编辑合并 notes/tags）
- **登录**：支持邮箱验证码登录（loginlink → OTP → token），也可直接粘贴 Token

## 入口

- **左侧边栏 Dock 面板**（桌面端）：鸭子图标，面板内就是完整管理界面，右上角齿轮可打开插件设置
- **插件设置**：设置 → 集市 → 已下载 → 本插件卡片上的齿轮按钮（用户名、Token、是否同步 Token、是否镜像到数据库）
- **命令面板**：「打开 Duck 地址管理」「生成新 Duck 别名并复制」，可绑定快捷键

未配置 Token 时，面板会直接给出「邮箱验证码登录」和「插件设置」两个入口。

## 安装

1. 把 `dist` 目录的内容复制到 `工作空间/data/plugins/siyuan-private-duck/`（保持 `index.js` 在该目录下）
2. 重启思源，设置 → 集市 → 已下载 → 启用「Private Duck 地址管家」
3. 首次使用：点左侧边栏的鸭子图标，在面板里选「邮箱验证码登录」；或在插件设置的 Access Token 一栏粘贴 Token 后点「保存」

## 命令

- `打开 Duck 地址管理`：打开管理面板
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

## 安全说明

- Token 默认随 petal 数据同步（设置里可关闭，改为仅存本机 localStorage）
- 停用的别名 DDG 不再转发；删除本地记录不影响服务端
- DDG **没有**"列出所有已生成地址"的官方接口，谁生成谁落盘——本插件每次生成都自动记录，请勿删除 `data.json`

## 已知限制

- 别名服务端状态（启用/停用）只有主动核验后才知道，列表上的圆点表示最近一次已知状态
- 数据库镜像的「状态」列反映本地已知状态；思源数据库的关联列请手动添加（指向你的网站/账号库）
- 批量核验每条间隔 250ms，条目多时耗时较长（防 DDG 限流）

## 开发

```bash
npm install
npm run build     # 产出 dist/
npm run dev       # watch 模式
```

目录：`src/api.ts`（DDG API，经内核 forwardProxy）、`src/store.ts`（合并存储）、`src/avmirror.ts`（思源数据库镜像）、`src/icon.ts`（Dock 图标）、`src/index.ts`（设置、面板与插件入口）。

### 两个容易踩的框架约定

- Dock 的 `icon` 必须是**不带 `#` 的裸 id**（如 `iconSpdDuck`）：思源在 `Tab.ts` 里自行拼接 `xlink:href="#${icon}"`，带 `#` 会变成 `##…` 而显示空白
- 插件卡片上的设置按钮只在 `hasPluginSetting(plugin)` 为真时出现，即插件实例有 `setting` 对象或重写了 `openSetting`：按官方方式 `this.setting = new Setting(...)` 并用 `addItem` 添加设置项即可，不要自己起名（如 `openSettings`）
