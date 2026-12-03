import { Plugin, Dialog, showMessage, confirm, getFrontend } from "siyuan";
import { DuckClient, DuckApiError } from "./api";
import { DuckStore } from "./store";
import { AvMirror } from "./avmirror";
import { DuckAddress } from "./types";
import "./index.css";

const T = (o: any, key: string, fallback: string) => (o && o[key] ? o[key] : fallback);

function esc(s: any): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

/** 侧边栏图标：鸭子侧影（evenodd 让眼睛为镂空，适配深浅主题） */
const DUCK_ICON_SVG = `<symbol id="iconSpdDuck" viewBox="0 0 32 32">
<path fill-rule="evenodd" d="M20.5 3.5a7.5 7.5 0 1 0 2.9 14.42c.9-.36 1.93-.28 2.74.24l3.76 2.44c.66.4 1.5-.1 1.5-.9V13c0-.55-.45-1-1-1h-2.9A7.5 7.5 0 0 0 20.5 3.5zM22.6 7.9a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM4.5 28.5c0-5.2 5.4-9 12-9 2.5 0 4.8.6 6.7 1.6-1.1.9-1.8 2.2-1.8 3.7v3.7z"/>
</symbol>`;

export default class PrivateDuckPlugin extends Plugin {
  store: DuckStore;
  mirror: AvMirror;
  private managerDialog: Dialog | null = null;
  /** 所有已挂载管理界面的容器（Dock 面板 / 设置对话框），渲染时同步更新 */
  private uiRoots: Set<HTMLElement> = new Set();
  private searchKeyword = "";
  private filterMode: "all" | "active" | "inactive" | "trash" = "all";
  private searchTimer: any = null;

  async onload() {
    this.store = new DuckStore(this);
    this.mirror = new AvMirror(this);
    await this.store.load();
    this.addCommand({
      langKey: "spdOpenManager",
      langText: T(this.i18n, "cmdOpenManager", "打开 Duck 地址管理"),
      callback: () => this.openManager(),
    });
    this.addCommand({
      langKey: "spdGenerate",
      langText: T(this.i18n, "cmdGenerate", "生成新 Duck 别名并复制"),
      callback: () => this.generateAndCopy(),
    });
    // 桌面端：左侧边栏 Dock 面板入口
    const fe = getFrontend();
    if (fe === "desktop" || fe === "desktop-window") {
      this.addIcons(DUCK_ICON_SVG);
      let dockEl: HTMLElement | null = null;
      this.addDock({
        type: "spd-dock",
        config: {
          position: "LeftTop",
          size: { width: 280, height: 200 },
          icon: "#iconSpdDuck",
          title: T(this.i18n, "dockTitle", "Duck 地址管理"),
        },
        data: {},
        init: (custom: any) => {
          dockEl = custom.element;
          this.mountManagerUI(custom.element, true);
        },
        destroy: () => {
          if (dockEl) this.uiRoots.delete(dockEl);
        },
      });
    }
    if (this.store.config.mirror.enabled && this.store.config.token) {
      this.mirror.schedule();
    }
  }

  onunload() {
    if (this.managerDialog) {
      this.managerDialog.destroy();
      this.managerDialog = null;
    }
  }

  /** petal 数据被其他设备同步/其他窗口修改时触发 */
  async onDataChanged(): Promise<void> {
    await this.store.load();
    if (this.managerDialog) this.renderList();
    if (this.store.config.mirror.enabled && this.store.config.token) {
      this.mirror.schedule();
    }
  }

  private api(): DuckClient | null {
    const token = this.store.config.token;
    if (!token) return null;
    return new DuckClient(token);
  }

  private requireApi(): DuckClient | null {
    const client = this.api();
    if (!client) {
      showMessage(T(this.i18n, "needToken", "请先在设置中配置 Token 或登录"));
      this.openSettings();
    }
    return client;
  }

  private errText(e: any): string {
    if (e instanceof DuckApiError) return e.message;
    return e?.message || String(e);
  }

  openSettings(): void {
    const dlg = new Dialog({
      title: T(this.i18n, "settingsTitle", "Private Duck 地址管家 · 设置"),
      content: this.settingsHtml(),
      width: "620px",
      destroyCallback: () => {},
    });
    const el = dlg.element;

    const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector(sel) as T;

    q<HTMLInputElement>(".spd-set-user").value = this.store.config.username || "";
    q<HTMLInputElement>(".spd-set-token").value = this.store.config.token || "";
    q<HTMLInputElement>(".spd-set-sync-token").checked = !!this.store.config.syncToken;
    q<HTMLInputElement>(".spd-set-mirror").checked = !!this.store.config.mirror.enabled;

    q(".spd-set-save").addEventListener("click", async () => {
      await this.store.update((d) => {
        d.config.username = q<HTMLInputElement>(".spd-set-user").value.trim();
        d.config.token = q<HTMLInputElement>(".spd-set-token").value.trim();
        d.config.syncToken = q<HTMLInputElement>(".spd-set-sync-token").checked;
        d.config.mirror.enabled = q<HTMLInputElement>(".spd-set-mirror").checked;
      });
      if (this.store.config.mirror.enabled && this.store.config.token) {
        this.mirror.schedule();
      }
      showMessage(T(this.i18n, "saved", "已保存"));
      dlg.destroy();
    });

    q(".spd-set-login").addEventListener("click", () => {
      dlg.destroy();
      this.openLogin();
    });

    q(".spd-set-verify").addEventListener("click", async () => {
      const token = q<HTMLInputElement>(".spd-set-token").value.trim();
      if (!token) {
        showMessage("Token 不能为空");
        return;
      }
      try {
        const client = new DuckClient(token);
        const { stats } = await client.dashboard();
        await this.store.update((d) => {
          d.config.token = token;
          if (stats.username) d.config.username = stats.username;
        });
        showMessage(`✅ Token 有效（${stats.username || "已验证"}）`);
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });
  }

  private settingsHtml(): string {
    const t = this.i18n;
    return `<div class="spd-settings">
      <div class="b3-label">${esc(T(t, "setAccount", "Duck 账户"))}</div>
      <label class="fn__flex b3-label">
        <div class="fn__flex-1">${esc(T(t, "setUsername", "用户名（不含 @duck.com）"))}</div>
        <input class="b3-text-field spd-set-user" style="width:220px" placeholder="yourname">
      </label>
      <label class="fn__flex b3-label">
        <div class="fn__flex-1">${esc(T(t, "setToken", "Access Token"))}</div>
        <input class="b3-text-field spd-set-token" type="password" style="width:220px" placeholder="Bearer token">
      </label>
      <div class="b3-label b3-typography">${esc(T(t, "setTokenHint", "获取方式：① 用下方「邮箱验证码登录」；② 已装 Qwacky 可从其设置复制；③ 浏览器登录 duckduckgo.com/email 后抓取任意请求的 Authorization 头。"))}</div>
      <div class="b3-label">${esc(T(t, "setOptions", "选项"))}</div>
      <label class="fn__flex b3-label">
        <div class="fn__flex-1">${esc(T(t, "setSyncToken", "将 Token 同步到其他设备（随思源 S3 同步）"))}</div>
        <input type="checkbox" class="b3-switch spd-set-sync-token">
      </label>
      <label class="fn__flex b3-label">
        <div class="fn__flex-1">${esc(T(t, "setMirror", "自动镜像到思源数据库"))}</div>
        <input type="checkbox" class="b3-switch spd-set-mirror">
      </label>
      <div class="spd-btnrow">
        <button class="b3-button b3-button--outline spd-set-login">${esc(T(t, "otpLogin", "邮箱验证码登录"))}</button>
        <button class="b3-button b3-button--outline spd-set-verify">${esc(T(t, "verifyToken", "验证 Token"))}</button>
        <span class="fn__flex-1"></span>
        <button class="b3-button spd-set-save">${esc(T(t, "save", "保存"))}</button>
      </div>
    </div>`;
  }

  openLogin(): void {
    const t = this.i18n;
    const dlg = new Dialog({
      title: T(t, "loginTitle", "DuckDuckGo Email Protection 登录"),
      content: `<div class="spd-login">
        <div class="b3-label">${esc(T(t, "loginStep1", "① 输入 Duck 用户名，发送验证码到你的转发邮箱"))}</div>
        <div class="fn__flex spd-otp-row">
          <input class="b3-text-field spd-login-user" style="flex:1" placeholder="yourname（不含 @duck.com）" value="${esc(this.store.config.username || "")}">
          <button class="b3-button b3-button--outline spd-send-otp">${esc(T(t, "sendOtp", "发送验证码"))}</button>
        </div>
        <div class="b3-label">${esc(T(t, "loginStep2", "② 输入邮件中的验证码"))}</div>
        <div class="fn__flex spd-otp-row">
          <input class="b3-text-field spd-login-otp" style="flex:1" placeholder="验证码">
          <button class="b3-button spd-do-login">${esc(T(t, "doLogin", "登录"))}</button>
        </div>
        <div class="b3-label b3-typography">${esc(T(t, "loginOrToken", "或者直接粘贴 Token："))}</div>
        <div class="fn__flex spd-otp-row">
          <input class="b3-text-field spd-login-token" type="password" style="flex:1" placeholder="access_token">
          <button class="b3-button b3-button--outline spd-save-token">${esc(T(t, "save", "保存"))}</button>
        </div>
      </div>`,
      width: "520px",
    });
    const el = dlg.element;
    const q = (sel: string) => el.querySelector(sel) as HTMLInputElement;
    const user = () => q(".spd-login-user").value.trim();

    el.querySelector(".spd-send-otp").addEventListener("click", async () => {
      const u = user();
      if (!u) return showMessage("请先填写用户名");
      try {
        await DuckClient.requestLoginLink(u);
        showMessage(`✅ 验证码已发送到 ${u} 的转发邮箱`);
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });

    el.querySelector(".spd-do-login").addEventListener("click", async () => {
      const u = user();
      const otp = q(".spd-login-otp").value.trim();
      if (!u || !otp) return showMessage("请填写用户名和验证码");
      try {
        const token = await DuckClient.login(u, otp);
        let username = u;
        try {
          const client = new DuckClient(token);
          const { stats, accessToken } = await client.dashboard();
          if (stats.username) username = stats.username;
          if (accessToken) return void (await this.finishLogin(dlg, username, accessToken));
        } catch { /* dashboard 失败不影响登录 */ }
        await this.finishLogin(dlg, username, token);
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });

    el.querySelector(".spd-save-token").addEventListener("click", async () => {
      const token = q(".spd-login-token").value.trim();
      if (!token) return showMessage("Token 不能为空");
      await this.finishLogin(dlg, this.store.config.username || user(), token);
    });
  }

  private async finishLogin(dlg: Dialog, username: string, token: string): Promise<void> {
    await this.store.update((d) => {
      d.config.username = username;
      d.config.token = token;
    });
    showMessage(`✅ ${T(this.i18n, "loginOk", "登录成功")}`);
    dlg.destroy();
    this.mirror.schedule();
  }

  /** 把管理界面挂载到容器（Dock 面板或对话框），多容器共享同一套渲染 */
  private mountManagerUI(root: HTMLElement, dock = false): void {
    root.innerHTML = this.managerHtml();
    if (dock) root.classList.add("spd-dock-host");
    this.bindManagerEvents(root);
    this.uiRoots.add(root);
    this.refreshHeader();
    this.renderList();
  }

  openManager(): void {
    if (!this.requireApi()) return;
    if (this.managerDialog) {
      this.managerDialog.destroy();
    }
    this.managerDialog = new Dialog({
      title: T(this.i18n, "managerTitle", "🦆 Duck 地址管理"),
      content: `<div class="spd-dialog-root"></div>`,
      width: "820px",
      destroyCallback: () => {
        this.managerDialog = null;
        if (dialogRoot) this.uiRoots.delete(dialogRoot);
      },
    });
    const dialogRoot = this.managerDialog.element.querySelector(".spd-dialog-root") as HTMLElement;
    this.mountManagerUI(dialogRoot);
  }

  private managerHtml(): string {
    const t = this.i18n;
    return `<div class="spd-wrap">
      <div class="spd-header">
        <div class="spd-account">
          <span class="spd-username">${esc(this.store.config.username || "-")}@duck.com</span>
          <span class="spd-stats b3-typography">${esc(T(t, "loadingStats", "统计加载中…"))}</span>
        </div>
        <div class="spd-btnrow">
          <button class="b3-button b3-button--outline spd-refresh-stats">${esc(T(t, "refreshStats", "刷新账户"))}</button>
          <button class="b3-button spd-generate">${esc(T(t, "generate", "生成新别名"))}</button>
        </div>
      </div>
      <div class="spd-toolbar">
        <input class="b3-text-field spd-search" style="flex:1" placeholder="${esc(T(t, "searchTip", "搜索别名 / 备注 / 标签"))}">
        <select class="b3-select spd-filter">
          <option value="all">${esc(T(t, "filterAll", "全部"))}</option>
          <option value="active">${esc(T(t, "filterActive", "已启用"))}</option>
          <option value="inactive">${esc(T(t, "filterInactive", "已停用"))}</option>
          <option value="trash">${esc(T(t, "filterTrash", "回收站"))}</option>
        </select>
        <button class="b3-button b3-button--outline spd-import">${esc(T(t, "import", "导入"))}</button>
        <button class="b3-button b3-button--outline spd-export">${esc(T(t, "export", "导出"))}</button>
        <button class="b3-button b3-button--outline spd-batch-status">${esc(T(t, "batchStatus", "批量核验状态"))}</button>
      </div>
      <div class="spd-list"></div>
      <div class="spd-footer b3-typography"></div>
    </div>`;
  }

  private bindManagerEvents(root: HTMLElement): void {
    const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;
    const listEl = q(".spd-list");

    q(".spd-search").addEventListener("input", (e: any) => {
      this.searchKeyword = e.target.value.trim().toLowerCase();
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.renderList(), 200);
    });
    q(".spd-filter").addEventListener("change", (e: any) => {
      this.filterMode = e.target.value;
      this.renderList();
    });
    q(".spd-generate").addEventListener("click", () => this.generateAndCopy());
    q(".spd-refresh-stats").addEventListener("click", () => this.refreshHeader(true));
    q(".spd-import").addEventListener("click", () => this.openImport());
    q(".spd-export").addEventListener("click", () => this.exportBackup());
    q(".spd-batch-status").addEventListener("click", () => this.batchVerifyStatus());

    // 事件委托：行内操作
    listEl.addEventListener("click", async (ev: any) => {
      const btn = (ev.target as HTMLElement).closest("button");
      if (!btn) return;
      const rowEl = btn.closest(".spd-row") as HTMLElement | null;
      const value = rowEl?.dataset.value;
      if (!value) return;
      if (btn.classList.contains("spd-copy")) {
        await navigator.clipboard.writeText(value);
        showMessage(`已复制 ${value}`);
      } else if (btn.classList.contains("spd-toggle")) {
        await this.toggleAddress(value);
      } else if (btn.classList.contains("spd-status")) {
        await this.verifyOne(value);
      } else if (btn.classList.contains("spd-del")) {
        confirm("🦆 Duck", `${T(this.i18n, "confirmDelete", "确定删除本地记录？")}<br><code>${esc(value)}</code><br>${T(this.i18n, "deleteHint", "服务端别名仍有效，可用「回收站 → 恢复」找回。")}`, () => {
          this.store.deleteAddress(value);
          this.renderList();
          this.mirror.schedule();
        });
      } else if (btn.classList.contains("spd-restore")) {
        this.store.restoreAddress(value);
        this.renderList();
        this.mirror.schedule();
      } else if (btn.classList.contains("spd-purge")) {
        confirm("🦆 Duck", T(this.i18n, "confirmPurge", "彻底移除本地记录？（不影响 DDG 服务端）"), () => {
          this.store.purgeAddress(value);
          this.renderList();
          this.mirror.schedule();
        });
      }
    });

    // 备注与标签：失焦保存
    listEl.addEventListener("change", (ev: any) => {
      const input = ev.target as HTMLElement;
      const rowEl = input.closest(".spd-row") as HTMLElement | null;
      const value = rowEl?.dataset.value;
      if (!value) return;
      if (input.classList.contains("spd-notes")) {
        this.store.patchAddress(value, { notes: (input as HTMLInputElement).value });
        this.mirror.schedule();
      } else if (input.classList.contains("spd-tags-input")) {
        const tags = (input as HTMLInputElement).value
          .split(/[,，;；\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        this.store.patchAddress(value, { tags });
        this.renderList();
        this.mirror.schedule();
      }
    });
  }

  private renderList(): void {
    for (const root of [...this.uiRoots]) {
      if (!root.isConnected) {
        this.uiRoots.delete(root);
        continue;
      }
      this.renderListInto(root);
    }
  }

  private renderListInto(root: HTMLElement): void {
    const listEl = root.querySelector(".spd-list") as HTMLElement | null;
    const footerEl = root.querySelector(".spd-footer") as HTMLElement | null;
    if (!listEl || !footerEl) return;

    let records: DuckAddress[] = this.store.addresses;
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
        (r) =>
          r.value.toLowerCase().includes(k) ||
          (r.notes || "").toLowerCase().includes(k) ||
          (r.tags || []).some((tg) => tg.toLowerCase().includes(k))
      );
    }

    const MAX = 300;
    const shown = records.slice(0, MAX);

    if (!shown.length) {
      listEl.innerHTML = `<div class="spd-empty">${esc(T(this.i18n, "emptyList", "暂无记录，点击「生成新别名」开始"))}</div>`;
    } else {
      listEl.innerHTML = shown.map((r) => this.rowHtml(r)).join("");
    }
    footerEl.textContent =
      (records.length > MAX
        ? T(this.i18n, "footerMore", "显示前 ${n} 条，共 ${total} 条")
        : T(this.i18n, "footer", "共 ${total} 条"))
        .replace("${n}", String(MAX))
        .replace("${total}", String(records.length)) +
      ` · ${T(this.i18n, "footerStorage", "数据随思源同步多端同步")}`;
  }

  private rowHtml(r: DuckAddress): string {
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
    return `<div class="spd-row" data-value="${esc(r.value)}">
      <span class="spd-dot spd-dot-${stateCls}" title="${esc(stateText)}"></span>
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

  private async refreshHeader(manual = false): Promise<void> {
    const targets = [...this.uiRoots].filter((r) => r.isConnected);
    if (!targets.length) return;
    const client = this.api();
    if (!client) return;
    try {
      const { stats, accessToken } = await client.dashboard();
      if (accessToken && accessToken !== this.store.config.token) {
        await this.store.update((d) => (d.config.token = accessToken));
      }
      if (stats.username && stats.username !== this.store.config.username) {
        await this.store.update((d) => (d.config.username = stats.username!));
      }
      const parts: string[] = [];
      if (stats.forwarded !== undefined) parts.push(`${T(this.i18n, "statForwarded", "已转发")} ${stats.forwarded}`);
      if (stats.blocked !== undefined) parts.push(`${T(this.i18n, "statBlocked", "已拦截")} ${stats.blocked}`);
      if (stats.trackers !== undefined) parts.push(`${T(this.i18n, "statTrackers", "追踪拦截")} ${stats.trackers}`);
      const statsText =
        parts.join(" · ") || (manual ? T(this.i18n, "noStats", "无统计数据") : T(this.i18n, "loadingStats", "统计加载中…"));
      const userText = `${stats.username || this.store.config.username || "-"}@duck.com`;
      for (const root of targets) {
        const statsEl = root.querySelector(".spd-stats") as HTMLElement | null;
        const userEl = root.querySelector(".spd-username") as HTMLElement | null;
        if (statsEl) statsEl.textContent = statsText;
        if (userEl) userEl.textContent = userText;
      }
    } catch (e) {
      const errText = `⚠️ ${this.errText(e)}`;
      for (const root of targets) {
        const statsEl = root.querySelector(".spd-stats") as HTMLElement | null;
        if (statsEl) statsEl.textContent = errText;
      }
    }
  }

  private async generateAndCopy(): Promise<void> {
    const client = this.requireApi();
    if (!client) return;
    try {
      const address = await client.generate();
      this.store.addAddress(address, "generate");
      try {
        await navigator.clipboard.writeText(address);
        showMessage(`✅ ${address}（已复制）`);
      } catch {
        showMessage(`✅ ${address}`);
      }
      this.renderList();
      this.mirror.schedule();
    } catch (e) {
      showMessage(`❌ ${this.errText(e)}`);
    }
  }

  private async toggleAddress(value: string): Promise<void> {
    const client = this.api();
    if (!client) return;
    const rec = this.store.find(value);
    const want = !(rec?.active ?? true);
    try {
      const result = await client.setStatus(value, want);
      this.store.patchAddress(value, { active: result });
      showMessage(`${value} → ${result ? T(this.i18n, "stateOn", "启用") : T(this.i18n, "stateOff", "停用")}`);
      this.renderList();
      this.mirror.schedule();
    } catch (e) {
      showMessage(`❌ ${this.errText(e)}`);
    }
  }

  private async verifyOne(value: string): Promise<void> {
    const client = this.api();
    if (!client) return;
    try {
      const active = await client.getStatus(value);
      this.store.patchAddress(value, { active });
      showMessage(`${value}: ${active ? T(this.i18n, "stateOn", "启用") : T(this.i18n, "stateOff", "停用")}`);
      this.renderList();
    } catch (e) {
      showMessage(`❌ ${this.errText(e)}`);
    }
  }

  private async batchVerifyStatus(): Promise<void> {
    const client = this.api();
    if (!client) return;
    const targets = this.store.addresses.filter((r) => !r.deleted);
    if (!targets.length) return;
    showMessage(`${T(this.i18n, "batchStart", "开始核验")} ${targets.length} ${T(this.i18n, "batchCount", "条…")}`);
    let ok = 0;
    let fail = 0;
    for (const r of targets) {
      try {
        const active = await client.getStatus(r.value);
        this.store.patchAddress(r.value, { active });
        ok++;
      } catch {
        fail++;
      }
      await new Promise((res) => setTimeout(res, 250));
    }
    showMessage(`✅ ${T(this.i18n, "batchDone", "核验完成")}（${ok} ok, ${fail} fail）`);
    this.renderList();
  }

  private openImport(): void {
    const t = this.i18n;
    const dlg = new Dialog({
      title: T(t, "importTitle", "导入别名列表"),
      content: `<div class="spd-import">
        <div class="b3-label b3-typography">${esc(T(t, "importHint", "每行一个别名（支持 @duck.com 全称或仅前缀），也可粘贴 Qwacky 导出的 JSON："))}</div>
        <textarea class="b3-text-field spd-import-text" rows="10" style="width:100%"></textarea>
        <div class="spd-btnrow"><button class="b3-button spd-import-ok">${esc(T(t, "importBtn", "导入"))}</button></div>
      </div>`,
      width: "560px",
    });
    dlg.element.querySelector(".spd-import-ok").addEventListener("click", () => {
      const text = (dlg.element.querySelector(".spd-import-text") as HTMLTextAreaElement).value;
      const values = this.parseImport(text);
      if (!values.length) return showMessage(T(t, "importEmpty", "没有解析到有效地址"));
      let n = 0;
      for (const v of values) {
        if (!this.store.find(v)) {
          this.store.addAddress(v, "import");
          n++;
        }
      }
      showMessage(`✅ ${T(t, "imported", "已导入")} ${n} ${T(t, "importedCount", "条")}`);
      dlg.destroy();
      this.renderList();
      this.mirror.schedule();
    });
  }

  private parseImport(text: string): string[] {
    const out: string[] = [];
    try {
      const j = JSON.parse(text);
      if (Array.isArray(j?.addresses)) {
        for (const a of j.addresses) {
          const v = typeof a === "string" ? a : a?.value;
          if (v) out.push(v);
        }
      }
    } catch {
      // 纯文本模式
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

  private exportBackup(): void {
    const blob = new Blob([this.store.exportJson()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `private-duck-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showMessage(T(this.i18n, "exported", "已导出备份 JSON"));
  }
}
