"use strict";
const siyuan = require("siyuan");
const DOCK_ICON = "iconSpdDuck";
const DUCK_ICON_SVG = `<symbol id="${DOCK_ICON}" viewBox="0 0 32 32">
<path fill="#ffca28" d="M19.5 3.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM21.8 6.7a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z"/>
<path fill="#ffca28" d="M22.5 14.5C25.8 16.2 27 20 25.2 23.6 23.8 26.6 20 28.6 15 28.6 10.6 28.6 7 27.4 4.9 24.6 4 23.5 3.3 22 2.4 20.4 4.8 20.7 7.4 19.6 9.9 18.4 13 16.8 17.2 15.6 22.5 14.5z"/>
<path fill="#f39121" d="M27.2 10.2a3.2 2.1 0 1 1 0 4.2a3.2 2.1 0 1 1 0-4.2z"/>
</symbol>`;
async function post$1(url, data) {
  const res = await siyuan.fetchSyncPost(url, data);
  return res || { code: -1, msg: "empty response", data: null };
}
async function forward(url, opts = {}) {
  const headers = Object.entries(opts.headers || {}).map(([k, v]) => ({ [k]: v }));
  const req = {
    url,
    method: (opts.method || "GET").toUpperCase(),
    timeout: opts.timeout || 15e3,
    headers
  };
  if (opts.payload !== void 0) {
    req.contentType = "application/json";
    req.payload = opts.payload;
  }
  const res = await post$1("/api/network/forwardProxy", req);
  if (res.code !== 0) {
    throw new Error(res.msg || "kernel forward proxy failed");
  }
  const d = res.data || {};
  let body = null;
  try {
    body = JSON.parse(d.body);
  } catch {
    body = d.body;
  }
  return { status: d.status || 0, body, raw: d.body || "" };
}
const DDG = "https://quack.duckduckgo.com/api";
const baseHeaders = {
  accept: "application/json",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36"
};
class DuckApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
function mapStatusError(status, fallback) {
  if (status === 401) return new DuckApiError("token 已失效，请重新登录", 401);
  if (status === 403) return new DuckApiError("DuckDuckGo 拒绝了请求（可能被限流），请稍后再试", 403);
  if (status === 404) return new DuckApiError("该地址不存在或不属于此账号", 404);
  if (status === 429) return new DuckApiError("请求过于频繁，被 DuckDuckGo 限流", 429);
  return new DuckApiError(fallback, status);
}
class DuckClient {
  constructor(token) {
    this.token = token;
  }
  authHeaders(extra = {}) {
    return { ...baseHeaders, authorization: `Bearer ${this.token}`, ...extra };
  }
  /** 生成一个新私有别名 */
  async generate() {
    var _a;
    const r = await forward(`${DDG}/email/addresses`, {
      method: "POST",
      headers: this.authHeaders({ "content-type": "application/json" }),
      payload: {}
    });
    if (r.status !== 200) throw mapStatusError(r.status, `生成失败（HTTP ${r.status}）`);
    const address = (_a = r.body) == null ? void 0 : _a.address;
    if (!address) throw new DuckApiError("响应中没有 address 字段", r.status);
    return `${address}@duck.com`;
  }
  /** 获取 dashboard：用户信息 + 统计。只认 /auth/login 的会话 Token（30 分钟 JWT），返回长效 access_token */
  async dashboard() {
    var _a, _b, _c, _d, _e;
    const r = await forward(`${DDG}/email/dashboard`, { headers: this.authHeaders() });
    if (r.status !== 200) throw mapStatusError(r.status, `获取账户信息失败（HTTP ${r.status}）`);
    const s = ((_a = r.body) == null ? void 0 : _a.stats) || {};
    const counts = {};
    for (const [k, v] of Object.entries(s)) {
      if (typeof v === "number") counts[k] = v;
    }
    const stats = { username: (_c = (_b = r.body) == null ? void 0 : _b.user) == null ? void 0 : _c.username, counts };
    return { stats, accessToken: (_e = (_d = r.body) == null ? void 0 : _d.user) == null ? void 0 : _e.access_token };
  }
  /** 用一次无副作用的查询核实长效 access_token 是否可用（dashboard 只认会话 Token） */
  async probe() {
    const r = await forward(`${DDG}/email/addresses?address=duck-manage-probe@duck.com`, { headers: this.authHeaders() });
    if (r.status === 401) return false;
    if (r.status === 200 || r.status === 404) return true;
    throw mapStatusError(r.status, `校验 Token 失败（HTTP ${r.status}）`);
  }
  /** 查询单个别名启用状态 */
  async getStatus(address) {
    var _a;
    const url = `${DDG}/email/addresses?address=${encodeURIComponent(address)}`;
    const r = await forward(url, { headers: this.authHeaders() });
    if (r.status !== 200) throw mapStatusError(r.status, `查询状态失败（HTTP ${r.status}）`);
    return !!((_a = r.body) == null ? void 0 : _a.active);
  }
  /** 启用/停用单个别名 */
  async setStatus(address, active) {
    var _a;
    const url = `${DDG}/email/addresses?address=${encodeURIComponent(address)}&active=${active}`;
    const r = await forward(url, { method: "PUT", headers: this.authHeaders() });
    if (r.status !== 200) throw mapStatusError(r.status, `更新状态失败（HTTP ${r.status}）`);
    return !!((_a = r.body) == null ? void 0 : _a.active);
  }
  /** 让 DDG 发送登录验证码邮件 */
  static async requestLoginLink(username) {
    const r = await forward(`${DDG}/auth/loginlink?user=${encodeURIComponent(username)}`, { headers: baseHeaders });
    if (r.status !== 200) throw mapStatusError(r.status, "发送验证码失败，请检查用户名");
  }
  /** 用验证码登录，返回长效 access_token */
  static async login(username, otp) {
    var _a;
    const url = `${DDG}/auth/login?user=${encodeURIComponent(username)}&otp=${encodeURIComponent(otp.trim())}`;
    const r = await forward(url, { headers: baseHeaders });
    const token = r.status === 200 ? (_a = r.body) == null ? void 0 : _a.token : void 0;
    if (token) return token;
    throw new DuckApiError(
      r.status === 429 ? "请求过于频繁，被 DuckDuckGo 限流，请稍后再试" : r.status === 401 || r.status === 200 ? "验证码不对或已过期：请对照最新一封邮件里的 4 个英文单词重新填写" : `登录失败（HTTP ${r.status}）`,
      r.status
    );
  }
}
const DATA_FILE = "data.json";
const LOCAL_MIRROR_KEY = "spd-local-mirror";
const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1e3;
const now = () => Date.now();
const modAt = (r) => r.lastModified || r.timestamp;
const defaultConfig = () => ({
  accounts: [],
  syncToken: true,
  mirror: { enabled: true }
});
function normalizeAccounts(raw) {
  var _a;
  const list = Array.isArray(raw == null ? void 0 : raw.accounts) ? raw.accounts : (raw == null ? void 0 : raw.username) ? [{ username: raw.username, token: raw.token }] : [];
  const byName = /* @__PURE__ */ new Map();
  for (const a of list) {
    if (!a || typeof a.username !== "string") continue;
    byName.set(a.username, { username: a.username, token: a.token || ((_a = byName.get(a.username)) == null ? void 0 : _a.token) || "" });
  }
  return [...byName.values()];
}
const dedup = (arr) => [...new Set(arr.filter(Boolean))];
function mergeSame(a, b) {
  const notes = b.notes && !(a.notes || "").includes(b.notes) ? `${a.notes ? a.notes + " | " : ""}${b.notes}` : a.notes || b.notes || "";
  const tags = dedup([...a.tags || [], ...b.tags || []]);
  return { ...a, notes, tags: tags.length ? tags : a.tags };
}
function mergeRecords(a, b) {
  const map = /* @__PURE__ */ new Map();
  for (const r of [...a, ...b]) {
    const key = r.value.toLowerCase();
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { ...r });
      continue;
    }
    const am = modAt(cur);
    const bm = modAt(r);
    if (bm > am) map.set(key, { ...r });
    else if (bm === am) map.set(key, mergeSame(cur, r));
  }
  return [...map.values()].sort((x, y) => y.timestamp - x.timestamp);
}
function pruneTombstones(records) {
  const t = now();
  return records.filter((r) => !r.deleted || modAt(r) > t - TOMBSTONE_TTL);
}
class DuckStore {
  constructor(plugin) {
    this.activeUsername = "";
    this.lastPersistedJson = "";
    this.plugin = plugin;
    this.data = { version: 1, config: defaultConfig(), addresses: [] };
  }
  /** 从 petal 同步文件 + 本地镜像加载并合并 */
  async load() {
    var _a, _b;
    let synced = {};
    try {
      synced = await this.plugin.loadData(DATA_FILE) || {};
    } catch {
      synced = {};
    }
    let mirror = {};
    try {
      mirror = JSON.parse(localStorage.getItem(LOCAL_MIRROR_KEY) || "{}");
    } catch {
      mirror = {};
    }
    const raw = synced.config || {};
    const cfg = { ...defaultConfig(), ...raw };
    cfg.accounts = normalizeAccounts(raw);
    delete cfg.username;
    delete cfg.token;
    if (!cfg.syncToken) {
      const localAccounts = Array.isArray(mirror.accounts) ? mirror.accounts : [];
      const localTokens = new Map(localAccounts.map((a) => [a.username, a.token]));
      if (raw.username && mirror.token && !localTokens.has(raw.username)) localTokens.set(raw.username, mirror.token);
      cfg.accounts = cfg.accounts.map((a) => ({ ...a, token: localTokens.get(a.username) || a.token }));
    }
    const sessions = mirror.sessions && typeof mirror.sessions === "object" ? mirror.sessions : {};
    for (const a of cfg.accounts) {
      if (!a.sessionToken && sessions[a.username]) a.sessionToken = sessions[a.username];
      if (a.token && a.token.split(".").length === 3) {
        a.sessionToken = a.token;
        a.token = "";
      }
    }
    this.data.config = cfg;
    this.activeUsername = ((_a = cfg.accounts.find((a) => a.username === mirror.active)) == null ? void 0 : _a.username) ?? ((_b = cfg.accounts[0]) == null ? void 0 : _b.username) ?? "";
    this.data.addresses = pruneTombstones(
      mergeRecords(mirror.addresses || [], synced.addresses || [])
    );
    await this.persist();
  }
  /** 写入 petal 同步文件 + 本机镜像（同步文件内容无变化时跳过写入，避免同步回写循环） */
  async persist() {
    const { accounts, syncToken, ...rest } = this.data.config;
    const publicAccounts = accounts.map((a) => ({ username: a.username, token: syncToken ? a.token : "" }));
    const publicData = {
      version: this.data.version,
      config: { ...rest, syncToken, accounts: publicAccounts },
      addresses: this.data.addresses
    };
    const json = JSON.stringify(publicData);
    if (json !== this.lastPersistedJson) {
      this.lastPersistedJson = json;
      try {
        await this.plugin.saveData(DATA_FILE, publicData);
      } catch (e) {
        console.error("saveData failed:", e);
      }
    }
    const sessions = {};
    for (const a of accounts) if (a.sessionToken) sessions[a.username] = a.sessionToken;
    const local = {
      addresses: this.data.addresses,
      accounts: syncToken ? [] : accounts.map((a) => ({ username: a.username, token: a.token })),
      active: this.activeUsername,
      sessions
    };
    try {
      localStorage.setItem(LOCAL_MIRROR_KEY, JSON.stringify(local));
    } catch (e) {
      console.error("localStorage save failed:", e);
    }
  }
  get config() {
    return this.data.config;
  }
  get addresses() {
    return this.data.addresses;
  }
  get accounts() {
    return this.data.config.accounts;
  }
  /** 当前账号；只有一个账号时就是它 */
  get activeAccount() {
    const list = this.data.config.accounts;
    return list.find((a) => a.username === this.activeUsername) ?? (list.length === 1 ? list[0] : void 0);
  }
  /** 某条别名所属的账号 */
  accountOf(username) {
    return this.data.config.accounts.find((a) => a.username === username);
  }
  /** 某个账号下的别名。没有归属的记录（旧数据、外部脚本写入）在所有账号下都可见 */
  addressesOf(username) {
    return this.data.addresses.filter((r) => !r.username || r.username === username);
  }
  /** 切换当前账号（只影响本机） */
  async setActive(username) {
    this.activeUsername = username;
    await this.persist();
  }
  /** 登录成功：把这个账号加入列表（已有则更新），并设为当前账号 */
  upsertAccount(username, token, sessionToken = "") {
    this.activeUsername = username;
    return this.update((d) => {
      d.config.accounts = [
        { username, token, sessionToken },
        ...d.config.accounts.filter((a) => a.username !== username)
      ];
    });
  }
  /** 移除账号：只动账号列表，别名记录保留，重新登录后恢复显示 */
  removeAccount(username) {
    return this.update((d) => {
      var _a;
      d.config.accounts = d.config.accounts.filter((a) => a.username !== username);
      if (this.activeUsername === username) this.activeUsername = ((_a = d.config.accounts[0]) == null ? void 0 : _a.username) ?? "";
    });
  }
  /** 应用一次修改并持久化（含防抖镜像同步由调用方负责） */
  async update(mutator) {
    mutator(this.data);
    this.data.addresses = pruneTombstones(this.data.addresses);
    await this.persist();
  }
  addAddress(value, source = "generate", notes = "", tags = []) {
    var _a;
    const rec = {
      value,
      timestamp: now(),
      lastModified: now(),
      notes,
      tags,
      username: ((_a = this.activeAccount) == null ? void 0 : _a.username) || "",
      source
    };
    this.update((d) => {
      d.addresses = [rec, ...d.addresses.filter((a) => a.value.toLowerCase() !== value.toLowerCase())];
    });
    return rec;
  }
  patchAddress(value, patch) {
    const t = now();
    this.update((d) => {
      d.addresses = d.addresses.map(
        (a) => a.value.toLowerCase() === value.toLowerCase() ? { ...a, ...patch, lastModified: t } : a
      );
    });
  }
  deleteAddress(value) {
    const t = now();
    this.update((d) => {
      d.addresses = d.addresses.map(
        (a) => a.value.toLowerCase() === value.toLowerCase() ? { ...a, deleted: true, lastModified: t } : a
      );
    });
  }
  restoreAddress(value) {
    const t = now();
    this.update((d) => {
      d.addresses = d.addresses.map((a) => {
        if (a.value.toLowerCase() !== value.toLowerCase()) return a;
        const r = { ...a, lastModified: t };
        delete r.deleted;
        return r;
      });
    });
  }
  purgeAddress(value) {
    this.update((d) => {
      d.addresses = d.addresses.filter((a) => a.value.toLowerCase() !== value.toLowerCase());
    });
  }
  find(value) {
    return this.data.addresses.find((a) => a.value.toLowerCase() === value.toLowerCase());
  }
  exportJson() {
    const { accounts, mirror } = this.data.config;
    return JSON.stringify(
      {
        app: "siyuan-private-duck",
        version: 1,
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        // 只导出用户名，不带 Token
        config: { accounts: accounts.map((a) => a.username), mirror },
        addresses: this.data.addresses
      },
      null,
      2
    );
  }
}
async function post(url, data) {
  const res = await siyuan.fetchSyncPost(url, data);
  if (res && res.code !== 0) throw new Error(res.msg || `kernel error ${res.code}`);
  return res == null ? void 0 : res.data;
}
function genNodeID() {
  const d = /* @__PURE__ */ new Date();
  const p = (n, l = 2) => String(n).padStart(l, "0");
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let rand = "";
  for (let i = 0; i < 7; i++) rand += chars[Math.floor(Math.random() * chars.length)];
  return `${ts}-${rand}`;
}
const COL_DEFS = [
  { name: "账号", type: "text", field: "account" },
  { name: "备注", type: "text", field: "notes" },
  { name: "标签", type: "mSelect", field: "tags" },
  { name: "状态", type: "select", field: "status" },
  { name: "创建时间", type: "date", field: "created" },
  { name: "来源", type: "text", field: "source" }
];
const STATUS_ACTIVE = "启用";
const STATUS_INACTIVE = "停用";
const MIRROR_NOTEBOOK = "🦆 Duck";
const MIRROR_DOC_TITLE = "🦆 Duck 地址管理";
const MIRROR_DOC_PATH = `/${MIRROR_DOC_TITLE}`;
class AvMirror {
  constructor(plugin) {
    this.syncing = false;
    this.pending = false;
    this.timer = null;
    this.debounceMs = 5e3;
    this.plugin = plugin;
  }
  get mirror() {
    return this.plugin.store.config.mirror;
  }
  /** 数据变更后调用：防抖触发同步 */
  schedule() {
    if (!this.mirror.enabled) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), this.debounceMs);
  }
  cellValue(row, keyID) {
    if (!keyID) return void 0;
    const cell = (row.cells || []).find((c) => {
      var _a;
      return ((_a = c.value) == null ? void 0 : _a.keyID) === keyID;
    });
    return cell == null ? void 0 : cell.value;
  }
  textOf(v) {
    var _a;
    return ((_a = v == null ? void 0 : v.text) == null ? void 0 : _a.content) ?? "";
  }
  /** 别名值存于主键（block 类型列），detached 行读 block.content */
  addressOf(row) {
    var _a, _b;
    const v = this.cellValue(row, (_a = this.mirror.keys) == null ? void 0 : _a.address);
    if (!v) return "";
    return v.type === "block" ? ((_b = v.block) == null ? void 0 : _b.content) ?? "" : this.textOf(v);
  }
  /** 确保镜像数据库存在并嵌入文档，返回渲染结果（供 sync 复用，避免二次渲染） */
  async ensure() {
    const m = this.mirror;
    try {
      if (m.avID && m.docID) {
        const notebook = await this.ensureNotebook();
        if (!notebook) throw new Error("没有可用的镜像笔记本");
        const box = await this.notebookOfDoc(m.docID);
        if (!box) throw new Error("镜像文档不存在");
        if (box !== notebook) {
          await post("/api/filetree/moveDocsByID", { fromIDs: [m.docID], toID: notebook });
          m.docPath = MIRROR_DOC_PATH;
          await this.plugin.store.persist();
          siyuan.showMessage("数据库镜像已移到「🦆 Duck」笔记本");
        } else if (m.docPath !== MIRROR_DOC_PATH) {
          m.docPath = MIRROR_DOC_PATH;
          await this.plugin.store.persist();
        }
        await this.ensureCarrier();
        const rendered2 = await this.renderAv(m.avID, m.blockID);
        if (rendered2) {
          await this.ensureKeys(rendered2);
          return rendered2;
        }
      }
    } catch (e) {
      console.warn("mirror ensure failed, recreating:", e);
    }
    const created = await this.create();
    if (!created) return null;
    const rendered = await this.renderAv(this.mirror.avID, this.mirror.blockID);
    if (rendered) await this.ensureKeys(rendered);
    return rendered;
  }
  async renderAv(avID, blockID) {
    try {
      const data = await post("/api/av/renderAttributeView", {
        id: avID,
        blockID: blockID || "",
        pageSize: 1e5,
        createIfNotExist: false
      });
      return (data == null ? void 0 : data.view) ? data : null;
    } catch {
      return null;
    }
  }
  async create() {
    const notebook = await this.ensureNotebook();
    if (!notebook) {
      siyuan.showMessage("没有可用的镜像笔记本，无法创建数据库");
      return false;
    }
    const docPath = MIRROR_DOC_PATH;
    let docID = "";
    try {
      docID = await post("/api/filetree/createDocWithMd", {
        notebook,
        path: docPath,
        markdown: "由 Private Duck 地址管家自动维护，请勿删除文档中的数据库块。\n\n"
      });
    } catch {
      docID = "";
    }
    if (!docID) {
      try {
        docID = await post("/api/filetree/getDocIdByHPath", { notebook, path: docPath });
      } catch {
        docID = "";
      }
    }
    if (!docID) {
      siyuan.showMessage("创建镜像文档失败，请检查笔记本状态后重试");
      return false;
    }
    const avID = genNodeID();
    const created = await post("/api/av/renderAttributeView", {
      id: avID,
      blockID: "",
      pageSize: 10,
      createIfNotExist: true
    });
    if (!(created == null ? void 0 : created.view)) {
      siyuan.showMessage("创建数据库失败");
      return false;
    }
    const blockID = await this.insertCarrier(docID, avID);
    if (!blockID) {
      siyuan.showMessage("在镜像文档里插入数据库块失败");
      return false;
    }
    const keys = {};
    for (const def of COL_DEFS) {
      const keyID = genNodeID();
      await post("/api/av/addAttributeViewKey", {
        avID,
        keyID,
        keyName: def.name,
        keyType: def.type,
        keyIcon: "",
        previousKeyID: ""
      });
      keys[def.field] = keyID;
    }
    const cfg = this.plugin.store.config;
    cfg.mirror.enabled = true;
    cfg.mirror.notebook = notebook;
    cfg.mirror.avID = avID;
    cfg.mirror.docID = docID;
    cfg.mirror.blockID = blockID;
    cfg.mirror.docPath = docPath;
    cfg.mirror.keys = keys;
    await this.plugin.store.persist();
    siyuan.showMessage("已创建思源数据库镜像（🦆 Duck 笔记本）");
    return true;
  }
  /** 文档所在笔记本 */
  async notebookOfDoc(docID) {
    var _a;
    try {
      const rows = await post("/api/query/sql", {
        stmt: `SELECT box FROM blocks WHERE id = '${docID.replace(/'/g, "''")}'`
      });
      return ((_a = rows == null ? void 0 : rows[0]) == null ? void 0 : _a.box) || "";
    } catch {
      return "";
    }
  }
  /** 镜像专用笔记本：和用户的其他笔记本平级；已存在就复用，否则新建 */
  async ensureNotebook() {
    var _a;
    const m = this.mirror;
    let list = [];
    try {
      const nb = await post("/api/notebook/lsNotebooks", {});
      list = (nb == null ? void 0 : nb.notebooks) || [];
    } catch {
    }
    const stored = m.notebook ? list.find((n) => n.id === m.notebook) : void 0;
    if (stored) {
      if (stored.closed) {
        try {
          await post("/api/notebook/openNotebook", { notebook: stored.id });
        } catch {
        }
      }
      return stored.id;
    }
    const byName = list.find((n) => n.name === MIRROR_NOTEBOOK);
    if (byName) {
      m.notebook = byName.id;
      await this.plugin.store.persist();
      if (byName.closed) {
        try {
          await post("/api/notebook/openNotebook", { notebook: byName.id });
        } catch {
        }
      }
      return byName.id;
    }
    try {
      const created = await post("/api/notebook/createNotebook", { name: MIRROR_NOTEBOOK });
      const id = ((_a = created == null ? void 0 : created.notebook) == null ? void 0 : _a.id) || "";
      if (id) {
        m.notebook = id;
        await this.plugin.store.persist();
      }
      return id;
    } catch (e) {
      console.warn("create mirror notebook failed:", e);
      return "";
    }
  }
  /** 在文档里插入原生数据库块（data-type="NodeAttributeView" 才会生成 av 块），返回块 ID */
  async insertCarrier(docID, avID) {
    var _a, _b, _c;
    const res = await post("/api/block/insertBlock", {
      dataType: "dom",
      parentID: docID,
      data: `<div data-type="NodeAttributeView" data-av-id="${avID}"></div>`
    });
    const id = ((_c = (_b = (_a = res == null ? void 0 : res[0]) == null ? void 0 : _a.doOperations) == null ? void 0 : _b[0]) == null ? void 0 : _c.id) || "";
    return id || await this.avBlockOf(docID);
  }
  /** 早期版本插入的 html 块不会被编辑器渲染成数据库：换成原生 av 块 */
  async ensureCarrier() {
    const m = this.mirror;
    if (!m.docID || !m.avID) return;
    const type = m.blockID ? await this.carrierType(m.blockID) : "";
    if (type === "av") return;
    const existing = await this.avBlockOf(m.docID);
    if (existing) {
      if (m.blockID && m.blockID !== existing && type) {
        try {
          await post("/api/block/deleteBlock", { id: m.blockID });
        } catch {
        }
      }
      m.blockID = existing;
      await this.plugin.store.persist();
      return;
    }
    if (m.blockID && type) {
      try {
        await post("/api/block/deleteBlock", { id: m.blockID });
      } catch {
      }
    }
    const blockID = await this.insertCarrier(m.docID, m.avID);
    if (!blockID) throw new Error("无法在镜像文档里插入数据库块");
    m.blockID = blockID;
    await this.plugin.store.persist();
  }
  async carrierType(blockID) {
    var _a;
    try {
      const rows = await post("/api/query/sql", {
        stmt: `SELECT type FROM blocks WHERE id = '${blockID.replace(/'/g, "''")}'`
      });
      return ((_a = rows == null ? void 0 : rows[0]) == null ? void 0 : _a.type) || "";
    } catch {
      return "";
    }
  }
  async avBlockOf(docID) {
    var _a;
    try {
      const rows = await post("/api/query/sql", {
        stmt: `SELECT id FROM blocks WHERE root_id = '${docID.replace(/'/g, "''")}' AND type = 'av' ORDER BY created DESC LIMIT 1`
      });
      return ((_a = rows == null ? void 0 : rows[0]) == null ? void 0 : _a.id) || "";
    } catch {
      return "";
    }
  }
  /** 确保列存在（换设备/数据恢复后 keyID 可能丢失，按列名补齐；同时记录主键列 ID） */
  async ensureKeys(rendered) {
    var _a, _b, _c;
    const m = this.mirror;
    const columns = ((_a = rendered.view) == null ? void 0 : _a.columns) || [];
    let dirty = false;
    if (!((_b = m.keys) == null ? void 0 : _b.address)) {
      const pk = columns.find((c) => c.type === "block");
      if (pk) {
        m.keys = m.keys || {};
        m.keys.address = pk.id;
        dirty = true;
      }
    }
    for (const def of COL_DEFS) {
      if ((_c = m.keys) == null ? void 0 : _c[def.field]) continue;
      const found = columns.find((c) => c.name === def.name);
      if (found) {
        m.keys = m.keys || {};
        m.keys[def.field] = found.id;
        dirty = true;
      } else {
        const keyID = genNodeID();
        await post("/api/av/addAttributeViewKey", {
          avID: m.avID,
          keyID,
          keyName: def.name,
          keyType: def.type,
          keyIcon: "",
          previousKeyID: ""
        });
        m.keys = m.keys || {};
        m.keys[def.field] = keyID;
        dirty = true;
      }
    }
    if (dirty) await this.plugin.store.persist();
  }
  /** 全量比对同步：新增行/更新单元格/删除已删除行；不触碰用户手动添加的行和列 */
  async sync() {
    var _a;
    if (this.syncing) {
      this.pending = true;
      return;
    }
    if (!this.mirror.enabled) return;
    this.syncing = true;
    try {
      const m = this.mirror;
      const rendered = await this.ensure();
      if (!rendered) return;
      const rows = ((_a = rendered.view) == null ? void 0 : _a.rows) || [];
      const byValue = /* @__PURE__ */ new Map();
      for (const row of rows) {
        const addr = this.addressOf(row);
        if (addr) byValue.set(addr.toLowerCase(), row);
      }
      const live = this.plugin.store.addresses.filter((a) => !a.deleted);
      const deletedValues = new Set(
        this.plugin.store.addresses.filter((a) => a.deleted).map((a) => a.value.toLowerCase())
      );
      const toRemove = [];
      for (const [value, row] of byValue) {
        if (deletedValues.has(value)) toRemove.push(row.id);
      }
      if (toRemove.length) {
        await post("/api/av/removeAttributeViewBlocks", { avID: m.avID, srcIDs: toRemove });
        for (const [value, row] of [...byValue]) {
          if (toRemove.includes(row.id)) byValue.delete(value);
        }
      }
      const missing = live.filter((a) => !byValue.has(a.value.toLowerCase()));
      for (const a of missing) {
        const itemID = genNodeID();
        await post("/api/av/addAttributeViewBlocks", {
          avID: m.avID,
          blockID: m.blockID || "",
          srcs: [{ id: itemID, itemID, isDetached: true, content: a.value }],
          previousID: ""
        });
        await this.writeCells(m, itemID, a);
      }
      for (const a of live) {
        const row = byValue.get(a.value.toLowerCase());
        if (!row) continue;
        await this.updateIfNeeded(m, row, a);
      }
    } catch (e) {
      console.error("av mirror sync failed:", e);
      siyuan.showMessage(`数据库镜像同步失败：${(e == null ? void 0 : e.message) || e}`);
    } finally {
      this.syncing = false;
      if (this.pending) {
        this.pending = false;
        this.schedule();
      }
    }
  }
  async writeCells(m, itemID, a) {
    await this.setCell(m, itemID, "account", { type: "text", text: { content: a.username || "" } });
    await this.setCell(m, itemID, "notes", { type: "text", text: { content: a.notes || "" } });
    await this.setCell(m, itemID, "tags", {
      type: "mSelect",
      mSelect: (a.tags || []).map((t, i) => ({ content: t, color: String(i % 17 + 1) }))
    });
    await this.setCell(m, itemID, "status", {
      type: "select",
      mSelect: [{ content: a.active === false ? STATUS_INACTIVE : STATUS_ACTIVE, color: a.active === false ? "2" : "1" }]
    });
    await this.setCell(m, itemID, "created", { type: "date", date: { content: a.timestamp, isNotEmpty: true } });
    await this.setCell(m, itemID, "source", { type: "text", text: { content: a.source || "generate" } });
  }
  async setCell(m, itemID, field, value) {
    var _a;
    const keyID = (_a = m.keys) == null ? void 0 : _a[field];
    if (!keyID) return;
    const params = { avID: m.avID, keyID, value };
    params.itemID = itemID;
    params.rowID = itemID;
    await post("/api/av/setAttributeViewBlockAttr", params);
  }
  async updateIfNeeded(m, row, a) {
    var _a, _b, _c, _d, _e, _f;
    const texts = { account: a.username || "", notes: a.notes || "", source: a.source || "generate" };
    for (const field of ["account", "notes", "source"]) {
      if (this.textOf(this.cellValue(row, (_a = m.keys) == null ? void 0 : _a[field])) !== texts[field]) {
        await this.setCell(m, row.id, field, { type: "text", text: { content: texts[field] } });
      }
    }
    const tagsV = this.cellValue(row, (_b = m.keys) == null ? void 0 : _b.tags);
    const existingTags = ((tagsV == null ? void 0 : tagsV.mSelect) || []).map((o) => o.content).sort();
    const wantTags = [...a.tags || []].sort();
    if (JSON.stringify(existingTags) !== JSON.stringify(wantTags)) {
      await this.setCell(m, row.id, "tags", {
        type: "mSelect",
        mSelect: (a.tags || []).map((t, i) => ({ content: t, color: String(i % 17 + 1) }))
      });
    }
    const statusV = this.cellValue(row, (_c = m.keys) == null ? void 0 : _c.status);
    const statusText = (_d = ((statusV == null ? void 0 : statusV.mSelect) || [])[0]) == null ? void 0 : _d.content;
    const wantStatus = a.active === false ? STATUS_INACTIVE : STATUS_ACTIVE;
    if (statusText !== wantStatus) {
      await this.setCell(m, row.id, "status", {
        type: "select",
        mSelect: [{ content: wantStatus, color: a.active === false ? "2" : "1" }]
      });
    }
    const createdV = this.cellValue(row, (_e = m.keys) == null ? void 0 : _e.created);
    if (((_f = createdV == null ? void 0 : createdV.date) == null ? void 0 : _f.content) !== a.timestamp) {
      await this.setCell(m, row.id, "created", { type: "date", date: { content: a.timestamp, isNotEmpty: true } });
    }
  }
}
const T = (o, key, fallback) => o && o[key] ? o[key] : fallback;
function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function fmtTime(ts) {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}
const DOCK_TYPE = "spd-dock";
const TAB_TYPE = "spd-manager";
const ADD_ACCOUNT_OPTION = "__add__";
class PrivateDuckPlugin extends siyuan.Plugin {
  constructor() {
    super(...arguments);
    this.managerDialog = null;
    this.loginDialog = null;
    this.uiRoots = /* @__PURE__ */ new Set();
    this.canOpenTab = false;
    this.settingAccountsBox = null;
    this.searchKeyword = "";
    this.filterMode = "all";
    this.searchTimer = null;
  }
  async onload() {
    var _a;
    this.store = new DuckStore(this);
    this.mirror = new AvMirror(this);
    this.initSetting();
    this.addCommand({
      langKey: "spdOpenManager",
      langText: T(this.i18n, "cmdOpenManager", "打开 Duck 地址管理"),
      callback: () => this.openManager()
    });
    this.addCommand({
      langKey: "spdGenerate",
      langText: T(this.i18n, "cmdGenerate", "生成新 Duck 别名并复制"),
      callback: () => this.generateAndCopy()
    });
    const fe = siyuan.getFrontend();
    if (fe === "desktop" || fe === "desktop-window") {
      this.addIcons(DUCK_ICON_SVG);
      this.addDock({
        type: DOCK_TYPE,
        config: {
          position: "LeftTop",
          // height 只在面板与别的面板上下分栏、或被拖到底部 Dock 时生效；单独打开时占满整列
          size: { width: 300, height: 320 },
          icon: DOCK_ICON,
          title: T(this.i18n, "dockTitle", "Duck 地址管理")
        },
        data: {},
        ...this.uiModel("dock")
      });
    }
    this.canOpenTab = Boolean(this.addTab({ type: TAB_TYPE, ...this.uiModel("tab") }));
    await this.store.load();
    this.refreshAll();
    if (this.store.config.mirror.enabled && ((_a = this.store.activeAccount) == null ? void 0 : _a.token)) {
      this.mirror.schedule();
    }
  }
  /**
   * Dock 和标签页都是框架把管理界面交给一个页签模型托管：init 时挂载，destroy 时摘除。
   * 容器的登记与摘除必须显式成对——不能靠“元素是否还连在文档上”推断，init 被调用时容器未必已挂载。
   * 框架以页签模型为 this 调用这两个回调，所以用 this.element 就能对应到具体实例。
   */
  uiModel(mode) {
    const plugin = this;
    return {
      init: (custom) => plugin.mountManagerUI(custom.element, mode),
      destroy() {
        plugin.uiRoots.delete(this.element);
      }
    };
  }
  onLayoutReady() {
    this.repairDockIcon();
  }
  /**
   * v0.1.0 把 Dock 图标 id 误写成 "#iconSpdDuck"。思源保存布局时取 Dock 栏 <use> 的 href 去掉首字符，
   * 于是 "#iconSpdDuck" 被存进了布局，之后每次启动都按存下来的值渲染，改插件配置不会生效。
   * 保存布局同样以这个 <use> 为准，所以布局就绪后改正它再保存一次布局即可根治。
   */
  repairDockIcon() {
    const want = `#${DOCK_ICON}`;
    let fixed = false;
    document.querySelectorAll(`.dock__item[data-type="${this.name}${DOCK_TYPE}"] use`).forEach((use) => {
      if (use.getAttribute("xlink:href") !== want) {
        use.setAttribute("xlink:href", want);
        fixed = true;
      }
    });
    if (fixed) siyuan.saveLayout(() => {
    });
  }
  onunload() {
    var _a;
    (_a = this.loginDialog) == null ? void 0 : _a.destroy();
    this.loginDialog = null;
    if (this.managerDialog) {
      this.managerDialog.destroy();
      this.managerDialog = null;
    }
  }
  /** petal 数据被其他设备同步/其他窗口修改时触发 */
  async onDataChanged() {
    var _a;
    await this.store.load();
    this.refreshAll();
    if (this.store.config.mirror.enabled && ((_a = this.store.activeAccount) == null ? void 0 : _a.token)) {
      this.mirror.schedule();
    }
  }
  /* ───────────── 设置 ───────────── */
  /** 用官方 Setting + addItem 搭建设置项；不重写 openSetting，直接用基类打开 this.setting */
  initSetting() {
    const t = this.i18n;
    this.setting = new siyuan.Setting({
      width: "620px",
      confirmCallback: () => this.saveSettings()
    });
    this.setting.addItem({
      title: T(t, "setAccounts", "账号"),
      description: T(t, "setAccountsHint", "可以登录多个账号。生成别名和列表都用「当前」账号，面板头部可以快速切换。"),
      direction: "row",
      createActionElement: () => {
        const box = document.createElement("div");
        this.settingAccountsBox = box;
        this.renderAccountList(box);
        return box;
      }
    });
    this.setting.addItem({
      title: T(t, "otpLogin", "邮箱验证码登录"),
      description: T(t, "otpLoginHint", "验证码会发到该 Duck 地址的转发邮箱；登录成功后自动保存，无需再点「保存」。"),
      direction: "row",
      createActionElement: () => {
        const btn = document.createElement("button");
        btn.className = "b3-button b3-button--outline";
        btn.textContent = T(t, "openLogin", "添加账号 / 重新登录");
        btn.addEventListener("click", () => this.openLogin());
        const wrap = document.createElement("div");
        wrap.append(btn);
        return wrap;
      }
    });
    const switchItem = (title, description, isChecked, onOpen) => {
      this.setting.addItem({
        title,
        description,
        direction: "column",
        createActionElement: () => {
          const input = document.createElement("input");
          input.className = "b3-switch";
          input.type = "checkbox";
          input.checked = isChecked();
          onOpen(input);
          return input;
        }
      });
    };
    switchItem(
      T(t, "setSyncToken", "将 Token 同步到其他设备"),
      T(t, "setSyncTokenHint", "随思源同步（S3/WebDAV）一并同步；关闭后 Token 只保存在本机，换设备需重新登录。"),
      () => !!this.store.config.syncToken,
      (el) => this.setSyncTokenInput = el
    );
    switchItem(
      T(t, "setMirror", "自动镜像到思源数据库"),
      T(t, "setMirrorHint", "别名变更后自动写入思源数据库（文档「🦆 Duck 地址管理」），可在该数据库里手动添加关联列。"),
      () => !!this.store.config.mirror.enabled,
      (el) => this.setMirrorInput = el
    );
  }
  /** Setting「保存」按钮的回调；返回后框架自动关闭对话框，出错则保持打开 */
  async saveSettings() {
    var _a;
    await this.store.update((d) => {
      d.config.syncToken = this.setSyncTokenInput.checked;
      d.config.mirror.enabled = this.setMirrorInput.checked;
    });
    siyuan.showMessage(T(this.i18n, "saved", "已保存"));
    if (this.store.config.mirror.enabled && ((_a = this.store.activeAccount) == null ? void 0 : _a.token)) {
      this.mirror.schedule();
    }
  }
  /** 设置窗口里的账号列表：每个账号一行，「当前」那个不用切，其余可以设为当前；都能移除 */
  renderAccountList(box) {
    const t = this.i18n;
    const accounts = this.store.accounts;
    box.innerHTML = "";
    if (!accounts.length) {
      box.className = "spd-accounts spd-accounts--empty";
      box.textContent = T(t, "noAccounts", "还没有登录账号，点下面的「添加账号 / 重新登录」开始。");
      return;
    }
    box.className = "spd-accounts";
    for (const a of accounts) {
      const current = a.username === this.store.activeUsername;
      const row = document.createElement("div");
      row.className = "spd-account-row";
      row.innerHTML = `<span class="fn__flex-1 spd-account-row-name">${esc(a.username)}@duck.com${current ? ` <span class="spd-account-badge">${esc(T(t, "accountCurrent", "当前"))}</span>` : ""}${a.token ? "" : ` <span class="spd-account-badge">${esc(T(t, "notLoggedIn", "未登录"))}</span>`}</span>`;
      if (!current) {
        const use = document.createElement("button");
        use.className = "b3-button b3-button--outline";
        use.textContent = T(t, "accountUse", "设为当前");
        use.addEventListener("click", () => void this.switchAccount(a.username));
        row.append(use);
      }
      const remove = document.createElement("button");
      remove.className = "b3-button b3-button--outline";
      remove.textContent = T(t, "accountRemove", "移除");
      remove.addEventListener("click", () => this.removeAccount(a.username));
      row.append(remove);
      box.append(row);
    }
  }
  /** 切换当前账号：头部和列表跟着换，之后的生成也走这个账号 */
  async switchAccount(username) {
    await this.store.setActive(username);
    this.refreshAll();
  }
  removeAccount(username) {
    const t = this.i18n;
    siyuan.confirm(
      "🦆 Duck",
      `${esc(T(t, "confirmRemoveAccount", "移除账号"))} <b>${esc(username)}@duck.com</b>？<br>${esc(T(t, "removeAccountHint", "只忘记这个账号的登录状态；别名记录会保留，重新登录后恢复显示。"))}`,
      async () => {
        await this.store.removeAccount(username);
        siyuan.showMessage(`${T(t, "accountRemoved", "已移除账号")} ${username}`);
        this.refreshAll();
      }
    );
  }
  /* ───────────── 登录 ───────────── */
  clientOf(account) {
    return (account == null ? void 0 : account.token) ? new DuckClient(account.token) : null;
  }
  /** 当前账号的客户端；当前账号没有 Token（未登录）时返回 null */
  api() {
    return this.clientOf(this.store.activeAccount);
  }
  /** 会话 Token 的客户端：dashboard 统计只认 /auth/login 的 30 分钟 JWT，过期后统计静默隐藏 */
  sessionClientOf(account) {
    return (account == null ? void 0 : account.sessionToken) ? new DuckClient(account.sessionToken) : null;
  }
  /** 某条别名所属账号的客户端。启停、核验必须用它所属的账号，换一个账号去操作服务端会返回 404 */
  apiFor(rec) {
    return this.clientOf(this.store.accountOf(rec == null ? void 0 : rec.username) || this.store.activeAccount);
  }
  requireApi() {
    const client = this.api();
    if (!client) {
      siyuan.showMessage(T(this.i18n, "needToken", "尚未登录，请先登录"));
      this.openLogin();
    }
    return client;
  }
  errText(e) {
    if (e instanceof DuckApiError) return e.message;
    return (e == null ? void 0 : e.message) || String(e);
  }
  /** 登录窗口：验证码登录或粘贴 Token。已有账号时打开它就是添加/更新账号，登录成功后设为当前账号 */
  openLogin() {
    var _a;
    const t = this.i18n;
    const active = this.store.activeAccount;
    const prefill = active && !active.token ? active.username : "";
    const loggedIn = this.store.accounts.filter((a) => a.token).map((a) => `${a.username}@duck.com`);
    (_a = this.loginDialog) == null ? void 0 : _a.destroy();
    const dlg = new siyuan.Dialog({
      title: T(t, "loginTitle", "DuckDuckGo Email Protection 登录"),
      // 思源的 .b3-dialog__body 不带内边距，内容要自己包一层 .b3-dialog__content
      content: `<div class="b3-dialog__content spd-login">
        <div class="spd-dialog-label">${esc(T(t, "loginStep1", "① 输入 Duck 用户名（xxx@duck.com 里的 xxx），点「发送验证码」"))}</div>
        <div class="fn__flex spd-otp-row">
          <input class="b3-text-field spd-login-user" style="flex:1" placeholder="${esc(T(t, "userPlaceholder", "yourname 或 yourname@duck.com"))}" value="${esc(prefill)}">
          <button class="b3-button b3-button--outline spd-send-otp">${esc(T(t, "sendOtp", "发送验证码"))}</button>
        </div>
        <div class="spd-dialog-label">${esc(T(t, "loginStep2", "② 把邮件里的验证码填进来（4 个英文单词，空格隔开，原样填写）"))}</div>
        <div class="fn__flex spd-otp-row">
          <input class="b3-text-field spd-login-otp" style="flex:1" placeholder="${esc(T(t, "otpPlaceholder", "例如 morality landless proved paprika"))}">
          <button class="b3-button spd-do-login">${esc(T(t, "doLogin", "登录"))}</button>
        </div>
        <div class="spd-dialog-label">${esc(T(t, "loginOrToken", "或者直接粘贴 Token："))}</div>
        <div class="fn__flex spd-otp-row">
          <input class="b3-text-field spd-login-token" type="password" style="flex:1" placeholder="access_token">
          <button class="b3-button b3-button--outline spd-save-token">${esc(T(t, "save", "保存"))}</button>
        </div>
        <div class="spd-login-help">${esc(T(t, "loginHelp", "没收到邮件？看看垃圾邮件文件夹。还没有 Duck 地址？先用浏览器打开 duckduckgo.com/email 申请。"))}</div>
        ${loggedIn.length ? `<div class="spd-login-help">${esc(T(t, "loginExisting", "已登录：${accounts}。再登录其中某个账号会更新它的 Token。").replace("${accounts}", loggedIn.join("、")))}</div>` : ""}
      </div>`,
      width: "520px",
      destroyCallback: () => {
        if (this.loginDialog === dlg) this.loginDialog = null;
      }
    });
    this.loginDialog = dlg;
    const el = dlg.element;
    const q = (sel) => el.querySelector(sel);
    const user = () => q(".spd-login-user").value.trim().replace(/@duck\.com$/i, "");
    el.querySelector(".spd-send-otp").addEventListener("click", async () => {
      const u = user();
      if (!u) return siyuan.showMessage(T(t, "needUsername", "请先填写用户名"));
      try {
        await DuckClient.requestLoginLink(u);
        siyuan.showMessage(`✅ ${T(t, "otpSent", "验证码已发送到")} ${u} ${T(t, "otpSentTo", "的转发邮箱")}`);
      } catch (e) {
        siyuan.showMessage(`❌ ${this.errText(e)}`);
      }
    });
    el.querySelector(".spd-do-login").addEventListener("click", async () => {
      const u = user();
      const otp = q(".spd-login-otp").value.trim().split(/\s+/).join(" ");
      if (!u || !otp) return siyuan.showMessage(T(t, "needUserOtp", "请填写用户名和验证码"));
      try {
        const token = await DuckClient.login(u, otp);
        await this.finishLogin(dlg, await this.resolveAccount(u, token));
      } catch (e) {
        siyuan.showMessage(`❌ ${this.errText(e)}`);
      }
    });
    el.querySelector(".spd-save-token").addEventListener("click", async () => {
      const token = q(".spd-login-token").value.trim();
      if (!token) return siyuan.showMessage(T(t, "tokenEmpty", "Token 不能为空"));
      try {
        let account;
        try {
          account = await this.resolveAccount(user(), token);
        } catch (e) {
          if (!await new DuckClient(token).probe()) throw e;
          const username = user();
          if (!username) return siyuan.showMessage(T(t, "needUsername", "请先填写用户名"));
          account = { username, token, sessionToken: "" };
        }
        if (!account.username) return siyuan.showMessage(T(t, "needUsername", "请先填写用户名"));
        await this.finishLogin(dlg, account);
      } catch (e) {
        siyuan.showMessage(`❌ ${this.errText(e)}`);
      }
    });
  }
  /**
   * 用 Token 取一次 dashboard：核实有效性并拿到规范的用户名。
   * 返回的仍是传入的 Token——/auth/login 签发的就是长效 access_token（Qwacky 等客户端直接用它）；
   * dashboard 里的 user.access_token 不是调 API 用的那个，存它会导致之后一律 401 invalid_token。
   */
  async resolveAccount(username, token) {
    const { stats, accessToken } = await new DuckClient(token).dashboard();
    if (!accessToken) throw new DuckApiError("没能从 DuckDuckGo 取到长效 Token，请重试", 0);
    return { username: stats.username || username, token: accessToken, sessionToken: token };
  }
  async finishLogin(dlg, account) {
    await this.store.upsertAccount(account.username, account.token, account.sessionToken);
    siyuan.showMessage(`✅ ${T(this.i18n, "loginOk", "登录成功")}`);
    dlg.destroy();
    this.refreshAll();
    this.mirror.schedule();
  }
  /* ───────────── 管理界面（Dock 面板 / 标签页 / 弹出对话框共用同一套渲染） ───────────── */
  mountManagerUI(root, mode) {
    root.innerHTML = this.managerHtml(mode === "dock");
    root.classList.add(`spd-${mode}-host`);
    this.bindManagerEvents(root);
    this.uiRoots.add(root);
    this.refreshAll();
  }
  /** 账号有增减、切换，或数据刚加载完：设置里的账号列表、头部下拉、列表、统计一起刷新 */
  refreshAll() {
    if (this.settingAccountsBox) this.renderAccountList(this.settingAccountsBox);
    this.renderAccountPicker();
    this.renderList();
    this.refreshHeader();
  }
  /** 打开完整管理界面：支持标签页的环境在编辑区开成标签页（已开着就切过去），否则弹出对话框 */
  openManager() {
    if (this.canOpenTab) {
      siyuan.openTab({
        app: this.app,
        custom: {
          id: `${this.name}${TAB_TYPE}`,
          icon: DOCK_ICON,
          title: T(this.i18n, "managerTitle", "🦆 Duck 地址管理"),
          data: {}
        }
      });
      return;
    }
    if (this.managerDialog) {
      this.managerDialog.destroy();
    }
    this.managerDialog = new siyuan.Dialog({
      title: T(this.i18n, "managerTitle", "🦆 Duck 地址管理"),
      content: `<div class="b3-dialog__content spd-dialog-root"></div>`,
      width: "820px",
      destroyCallback: () => {
        this.managerDialog = null;
        if (dialogRoot) this.uiRoots.delete(dialogRoot);
      }
    });
    const dialogRoot = this.managerDialog.element.querySelector(".spd-dialog-root");
    this.mountManagerUI(dialogRoot, "dialog");
  }
  /** compact = 侧栏 Dock 面板：窄栏里只放常用操作，其余功能在完整界面里 */
  managerHtml(compact) {
    const t = this.i18n;
    const gear = `<button class="b3-button b3-button--text spd-setting" title="${esc(T(t, "openSetting", "插件设置"))}"><svg><use xlink:href="#iconSettings"></use></svg></button>`;
    const generate = `<button class="b3-button spd-generate">${esc(T(t, "generate", "生成新别名"))}</button>`;
    const headerRight = compact ? gear : `<div class="spd-header-actions">${gear}
        <button class="b3-button b3-button--outline spd-refresh-stats">${esc(T(t, "refreshStats", "刷新账户"))}</button>
        ${generate}
      </div>`;
    const primaryRow = compact ? `<div class="spd-primary">${generate}
        <button class="b3-button b3-button--outline spd-expand" title="${esc(T(t, "expandTip", "在标签页中打开完整面板（可编辑备注、启停、导入导出）"))}">${esc(T(t, "expand", "展开"))}</button>
      </div>` : "";
    const tools = compact ? "" : `<button class="b3-button b3-button--outline spd-import">${esc(T(t, "import", "导入"))}</button>
        <button class="b3-button b3-button--outline spd-export">${esc(T(t, "export", "导出"))}</button>
        <button class="b3-button b3-button--outline spd-batch-status">${esc(T(t, "batchStatus", "批量核验状态"))}</button>`;
    return `<div class="spd-wrap">
      <div class="spd-header">
        <div class="spd-account">
          <div class="spd-account-name"></div>
          <span class="spd-stats b3-typography"></span>
        </div>
        ${headerRight}
      </div>
      ${primaryRow}
      <div class="spd-toolbar">
        <input class="b3-text-field spd-search" placeholder="${esc(T(t, "searchTip", "搜索别名 / 备注 / 标签"))}">
        <select class="b3-select spd-filter">
          <option value="all">${esc(T(t, "filterAll", "全部"))}</option>
          <option value="active">${esc(T(t, "filterActive", "已启用"))}</option>
          <option value="inactive">${esc(T(t, "filterInactive", "已停用"))}</option>
          <option value="trash">${esc(T(t, "filterTrash", "回收站"))}</option>
        </select>
        ${tools}
      </div>
      <div class="spd-list"></div>
      <div class="spd-footer b3-typography"></div>
    </div>`;
  }
  bindManagerEvents(root) {
    var _a, _b, _c, _d, _e;
    const q = (sel) => root.querySelector(sel);
    const listEl = q(".spd-list");
    q(".spd-search").addEventListener("input", (e) => {
      this.searchKeyword = e.target.value.trim().toLowerCase();
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.renderList(), 200);
    });
    q(".spd-filter").addEventListener("change", (e) => {
      this.filterMode = e.target.value;
      this.renderList();
    });
    q(".spd-setting").addEventListener("click", () => this.openSetting());
    q(".spd-generate").addEventListener("click", () => this.generateAndCopy());
    root.addEventListener("change", (e) => {
      var _a2, _b2;
      if ((_b2 = (_a2 = e.target) == null ? void 0 : _a2.classList) == null ? void 0 : _b2.contains("spd-account-select")) this.onAccountSelect(e.target);
    });
    (_a = q(".spd-expand")) == null ? void 0 : _a.addEventListener("click", () => this.openManager());
    (_b = q(".spd-refresh-stats")) == null ? void 0 : _b.addEventListener("click", () => this.refreshHeader());
    (_c = q(".spd-import")) == null ? void 0 : _c.addEventListener("click", () => this.openImport());
    (_d = q(".spd-export")) == null ? void 0 : _d.addEventListener("click", () => this.exportBackup());
    (_e = q(".spd-batch-status")) == null ? void 0 : _e.addEventListener("click", () => this.batchVerifyStatus());
    listEl.addEventListener("click", async (ev) => {
      const btn = ev.target.closest("button");
      if (!btn) return;
      if (btn.classList.contains("spd-empty-setting")) return void this.openSetting();
      if (btn.classList.contains("spd-empty-login")) return void this.openLogin();
      const rowEl = btn.closest(".spd-row");
      const value = rowEl == null ? void 0 : rowEl.dataset.value;
      if (!value) return;
      if (btn.classList.contains("spd-copy")) {
        await navigator.clipboard.writeText(value);
        siyuan.showMessage(`已复制 ${value}`);
      } else if (btn.classList.contains("spd-toggle")) {
        await this.toggleAddress(value);
      } else if (btn.classList.contains("spd-status")) {
        await this.verifyOne(value);
      } else if (btn.classList.contains("spd-del")) {
        siyuan.confirm("🦆 Duck", `${T(this.i18n, "confirmDelete", "确定删除本地记录？")}<br><code>${esc(value)}</code><br>${T(this.i18n, "deleteHint", "服务端别名仍有效，可用「回收站 → 恢复」找回。")}`, () => {
          this.store.deleteAddress(value);
          this.renderList();
          this.mirror.schedule();
        });
      } else if (btn.classList.contains("spd-restore")) {
        this.store.restoreAddress(value);
        this.renderList();
        this.mirror.schedule();
      } else if (btn.classList.contains("spd-purge")) {
        siyuan.confirm("🦆 Duck", T(this.i18n, "confirmPurge", "彻底移除本地记录？（不影响 DDG 服务端）"), () => {
          this.store.purgeAddress(value);
          this.renderList();
          this.mirror.schedule();
        });
      }
    });
    listEl.addEventListener("change", (ev) => {
      const input = ev.target;
      const rowEl = input.closest(".spd-row");
      const value = rowEl == null ? void 0 : rowEl.dataset.value;
      if (!value) return;
      if (input.classList.contains("spd-notes")) {
        this.store.patchAddress(value, { notes: input.value });
        this.mirror.schedule();
      } else if (input.classList.contains("spd-tags-input")) {
        const tags = input.value.split(/[,，;；\s]+/).map((s) => s.trim()).filter(Boolean);
        this.store.patchAddress(value, { tags });
        this.renderList();
        this.mirror.schedule();
      }
    });
  }
  renderList() {
    for (const root of this.uiRoots) {
      this.renderListInto(root);
    }
  }
  /** 头部的账号切换下拉：列出已登录账号，最后一项是「添加账号」；一个账号都没有时留空 */
  renderAccountPicker() {
    var _a;
    const accounts = this.store.accounts;
    const active = (_a = this.store.activeAccount) == null ? void 0 : _a.username;
    for (const root of this.uiRoots) {
      const box = root.querySelector(".spd-account-name");
      if (!box) continue;
      box.innerHTML = accounts.length ? `<select class="b3-select spd-account-select" title="${esc(T(this.i18n, "switchAccountTip", "切换当前账号；生成新别名会用当前账号"))}">
          ${accounts.map(
        (a) => `<option value="${esc(a.username)}"${a.username === active ? " selected" : ""}>${esc(a.username)}@duck.com</option>`
      ).join("")}
          <option value="${ADD_ACCOUNT_OPTION}">＋ ${esc(T(this.i18n, "accountAdd", "添加账号…"))}</option>
        </select>` : "";
    }
  }
  onAccountSelect(select) {
    if (select.value === ADD_ACCOUNT_OPTION) {
      this.renderAccountPicker();
      this.openLogin();
      return;
    }
    void this.switchAccount(select.value);
  }
  renderListInto(root) {
    const listEl = root.querySelector(".spd-list");
    const footerEl = root.querySelector(".spd-footer");
    if (!listEl || !footerEl) return;
    const account = this.store.activeAccount;
    const needLogin = !(account == null ? void 0 : account.token);
    root.classList.toggle("spd-need-login", needLogin);
    if (needLogin) {
      listEl.innerHTML = this.needLoginHtml();
      footerEl.textContent = "";
      return;
    }
    let records = this.store.addressesOf(account.username);
    if (this.filterMode === "trash") {
      records = records.filter((r) => r.deleted);
    } else {
      records = records.filter((r) => !r.deleted);
      if (this.filterMode === "active") records = records.filter((r) => r.active !== false);
      if (this.filterMode === "inactive") records = records.filter((r) => r.active === false);
    }
    if (this.searchKeyword) {
      const k = this.searchKeyword;
      records = records.filter(
        (r) => r.value.toLowerCase().includes(k) || (r.notes || "").toLowerCase().includes(k) || (r.tags || []).some((tg) => tg.toLowerCase().includes(k))
      );
    }
    const MAX = 300;
    const shown = records.slice(0, MAX);
    const count = (records.length > MAX ? T(this.i18n, "footerMore", "显示前 ${n} 条，共 ${total} 条") : T(this.i18n, "footer", "共 ${total} 条")).replace("${n}", String(MAX)).replace("${total}", String(records.length));
    const compact = root.classList.contains("spd-dock-host");
    if (!shown.length) {
      listEl.innerHTML = `<div class="spd-empty"><div class="spd-empty-hint">${esc(T(this.i18n, "emptyList", "暂无记录，点击「生成新别名」开始"))}</div></div>`;
    } else {
      listEl.innerHTML = shown.map((r) => this.rowHtml(r, compact)).join("") + (compact ? `<div class="spd-list-end">${esc(count)}</div>` : "");
    }
    footerEl.textContent = compact ? "" : `${count} · ${T(this.i18n, "footerStorage", "数据随思源同步多端同步")}`;
  }
  /** 未配置 Token 时的面板内容：给出登录和设置两个入口 */
  needLoginHtml() {
    const t = this.i18n;
    return `<div class="spd-empty">
      <div class="spd-empty-title">${esc(T(t, "needLogin", "尚未登录 DuckDuckGo Email Protection"))}</div>
      <div class="spd-empty-hint">${esc(T(t, "needLoginHint", "验证码会发到该 Duck 地址的转发邮箱；已有 Token 可在「插件设置」里粘贴。"))}</div>
      <div class="spd-btnrow spd-empty-actions">
        <button class="b3-button spd-empty-login">${esc(T(t, "otpLogin", "邮箱验证码登录"))}</button>
        <button class="b3-button b3-button--outline spd-empty-setting">${esc(T(t, "openSetting", "插件设置"))}</button>
      </div>
    </div>`;
  }
  /** compact = 侧栏 Dock 面板里的单行样式：地址 + 复制；备注、标签、启停等操作在完整界面里做 */
  rowHtml(r, compact) {
    const t = this.i18n;
    const stateCls = r.active === true ? "on" : r.active === false ? "off" : "unk";
    const stateText = r.active === true ? T(t, "stateOn", "启用") : r.active === false ? T(t, "stateOff", "停用") : T(t, "stateUnknown", "未核验");
    if (r.deleted) {
      return `<div class="spd-row spd-deleted" data-value="${esc(r.value)}">
        <div class="spd-main">
          <div class="spd-addr">${esc(r.value)}</div>
          <div class="spd-meta">${esc(fmtTime(r.timestamp))}</div>
        </div>
        <div class="spd-ops">
          <button class="b3-button b3-button--outline spd-restore">${esc(T(t, "restore", "恢复"))}</button>
          <button class="b3-button b3-button--outline spd-purge">${esc(T(t, "purge", "彻底删除"))}</button>
        </div>
      </div>`;
    }
    const dot = `<span class="spd-dot spd-dot-${stateCls}" title="${esc(stateText)}"></span>`;
    if (compact) {
      const hint = r.notes || (r.tags || []).map((x) => "#" + x).join(" ");
      return `<div class="spd-row spd-row--compact" data-value="${esc(r.value)}" title="${esc(hint ? `${r.value} · ${hint}` : r.value)}">
      ${dot}
      <div class="spd-main">
        <div class="spd-addr">${esc(r.value)}</div>
        ${hint ? `<div class="spd-meta">${esc(hint)}</div>` : ""}
      </div>
      <div class="spd-ops">
        <button class="b3-button b3-button--outline spd-copy">${esc(T(t, "copy", "复制"))}</button>
      </div>
    </div>`;
    }
    return `<div class="spd-row" data-value="${esc(r.value)}">
      ${dot}
      <div class="spd-main">
        <div class="spd-addr">${esc(r.value)}</div>
        <div class="spd-meta">${esc(fmtTime(r.timestamp))} · ${esc(r.source || "generate")}${(r.tags || []).length ? " · " + esc(r.tags.map((x) => "#" + x).join(" ")) : ""}</div>
        <div class="spd-inline">
          <input class="b3-text-field spd-notes" style="flex:1" value="${esc(r.notes || "")}" placeholder="${esc(T(t, "notesTip", "备注（失焦保存）"))}">
          <input class="b3-text-field spd-tags-input" style="width:180px" value="${esc((r.tags || []).join(","))}" placeholder="${esc(T(t, "tagsTip", "标签,逗号分隔"))}">
        </div>
      </div>
      <div class="spd-ops">
        <button class="b3-button b3-button--outline spd-copy">${esc(T(t, "copy", "复制"))}</button>
        <button class="b3-button b3-button--outline spd-toggle">${r.active === false ? esc(T(t, "enable", "启用")) : esc(T(t, "disable", "停用"))}</button>
        <button class="b3-button b3-button--outline spd-status" title="${esc(stateText)}">${esc(T(t, "verify", "核验"))}</button>
        <button class="b3-button b3-button--outline spd-del">${esc(T(t, "delete", "删除"))}</button>
      </div>
    </div>`;
  }
  /** 刷新所有已挂载界面的账号统计；当前账号没有 Token 时显示未登录 */
  async refreshHeader() {
    var _a;
    const targets = [...this.uiRoots];
    if (!targets.length) return;
    const setHeader = (statsText) => {
      for (const root of targets) {
        const statsEl = root.querySelector(".spd-stats");
        if (statsEl) {
          statsEl.textContent = statsText;
          statsEl.hidden = !statsText;
        }
        const accountEl = root.querySelector(".spd-account");
        if (accountEl) {
          if (statsText) accountEl.setAttribute("title", statsText);
          else accountEl.removeAttribute("title");
        }
      }
    };
    const account = this.store.activeAccount;
    if (!account) {
      setHeader(T(this.i18n, "notLoggedIn", "未登录"));
      return;
    }
    const client = this.sessionClientOf(account);
    if (!client) {
      setHeader("");
      return;
    }
    try {
      const { stats, accessToken } = await client.dashboard();
      if (((_a = this.store.activeAccount) == null ? void 0 : _a.username) !== account.username) return;
      if (accessToken && accessToken !== account.token) {
        await this.store.update((d) => {
          const a = d.config.accounts.find((x) => x.username === account.username);
          if (a) a.token = accessToken;
        });
      }
      const labels = {
        emails_forwarded: T(this.i18n, "statForwarded", "已转发"),
        emails_blocked: T(this.i18n, "statBlocked", "已拦截"),
        tracker_requests_blocked: T(this.i18n, "statTrackers", "追踪拦截")
      };
      const parts = Object.entries(labels).filter(([k]) => typeof stats.counts[k] === "number").map(([k, label]) => `${label} ${stats.counts[k]}`);
      setHeader(parts.join(" · "));
    } catch (e) {
      console.warn("stats refresh failed:", e);
      setHeader("");
    }
  }
  /* ───────────── 操作 ───────────── */
  async generateAndCopy() {
    const client = this.requireApi();
    if (!client) return;
    try {
      const address = await client.generate();
      this.store.addAddress(address, "generate");
      try {
        await navigator.clipboard.writeText(address);
        siyuan.showMessage(`✅ ${address}（已复制）`);
      } catch {
        siyuan.showMessage(`✅ ${address}`);
      }
      this.renderList();
      this.mirror.schedule();
    } catch (e) {
      siyuan.showMessage(`❌ ${this.errText(e)}`);
    }
  }
  async toggleAddress(value) {
    const rec = this.store.find(value);
    const client = this.apiFor(rec);
    if (!client) return;
    const want = !((rec == null ? void 0 : rec.active) ?? true);
    try {
      const result = await client.setStatus(value, want);
      this.store.patchAddress(value, { active: result });
      siyuan.showMessage(`${value} → ${result ? T(this.i18n, "stateOn", "启用") : T(this.i18n, "stateOff", "停用")}`);
      this.renderList();
      this.mirror.schedule();
    } catch (e) {
      siyuan.showMessage(`❌ ${this.errText(e)}`);
    }
  }
  async verifyOne(value) {
    const client = this.apiFor(this.store.find(value));
    if (!client) return;
    try {
      const active = await client.getStatus(value);
      this.store.patchAddress(value, { active });
      siyuan.showMessage(`${value}: ${active ? T(this.i18n, "stateOn", "启用") : T(this.i18n, "stateOff", "停用")}`);
      this.renderList();
    } catch (e) {
      siyuan.showMessage(`❌ ${this.errText(e)}`);
    }
  }
  async batchVerifyStatus() {
    var _a;
    const targets = this.store.addressesOf(((_a = this.store.activeAccount) == null ? void 0 : _a.username) || "").filter((r) => !r.deleted);
    if (!targets.length) return;
    siyuan.showMessage(`${T(this.i18n, "batchStart", "开始核验")} ${targets.length} ${T(this.i18n, "batchCount", "条…")}`);
    let ok = 0;
    let fail = 0;
    for (const r of targets) {
      const client = this.apiFor(r);
      try {
        if (!client) throw new Error("no account");
        const active = await client.getStatus(r.value);
        this.store.patchAddress(r.value, { active });
        ok++;
      } catch {
        fail++;
      }
      await new Promise((res) => setTimeout(res, 250));
    }
    siyuan.showMessage(`✅ ${T(this.i18n, "batchDone", "核验完成")}（${ok} ok, ${fail} fail）`);
    this.renderList();
  }
  openImport() {
    const t = this.i18n;
    const dlg = new siyuan.Dialog({
      title: T(t, "importTitle", "导入别名列表"),
      content: `<div class="b3-dialog__content spd-import">
        <div class="spd-dialog-label">${esc(T(t, "importHint", "每行一个别名（支持 @duck.com 全称或仅前缀），也可粘贴 Qwacky 导出的 JSON："))}</div>
        <textarea class="b3-text-field spd-import-text" rows="10" style="width:100%"></textarea>
        <div class="spd-btnrow"><button class="b3-button spd-import-ok">${esc(T(t, "importBtn", "导入"))}</button></div>
      </div>`,
      width: "560px"
    });
    dlg.element.querySelector(".spd-import-ok").addEventListener("click", () => {
      const text = dlg.element.querySelector(".spd-import-text").value;
      const values = this.parseImport(text);
      if (!values.length) return siyuan.showMessage(T(t, "importEmpty", "没有解析到有效地址"));
      let n = 0;
      for (const v of values) {
        if (!this.store.find(v)) {
          this.store.addAddress(v, "import");
          n++;
        }
      }
      siyuan.showMessage(`✅ ${T(t, "imported", "已导入")} ${n} ${T(t, "importedCount", "条")}`);
      dlg.destroy();
      this.renderList();
      this.mirror.schedule();
    });
  }
  parseImport(text) {
    const out = [];
    try {
      const j = JSON.parse(text);
      if (Array.isArray(j == null ? void 0 : j.addresses)) {
        for (const a of j.addresses) {
          const v = typeof a === "string" ? a : a == null ? void 0 : a.value;
          if (v) out.push(v);
        }
      }
    } catch {
    }
    if (!out.length) {
      for (const line of text.split(/[\s,;]+/)) {
        const v = line.trim();
        if (!v) continue;
        out.push(v.includes("@") ? v : `${v}@duck.com`);
      }
    }
    return [...new Set(out.map((v) => v.toLowerCase()))].map((v) => v);
  }
  exportBackup() {
    const blob = new Blob([this.store.exportJson()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `private-duck-backup-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    siyuan.showMessage(T(this.i18n, "exported", "已导出备份 JSON"));
  }
}
module.exports = PrivateDuckPlugin;
