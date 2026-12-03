import { Plugin, Dialog, Setting, showMessage, confirm, getFrontend, saveLayout } from "siyuan";
import DUCK_ICON_SVG, { DOCK_ICON } from "./icon";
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

/** Dock 类型。思源保存布局时用的键是 `${插件名}${type}` */
const DOCK_TYPE = "spd-dock";

export default class PrivateDuckPlugin extends Plugin {
  store: DuckStore;
  mirror: AvMirror;
  private managerDialog: Dialog | null = null;
  /** 所有已挂载管理界面的容器（Dock 面板 / 弹出对话框），渲染时同步更新 */
  private uiRoots: Set<HTMLElement> = new Set();
  // Setting.open() 每次打开都会重新创建控件，所以这些引用在 createActionElement 里刷新
  private setUserInput!: HTMLInputElement;
  private setTokenInput!: HTMLInputElement;
  private setSyncTokenInput!: HTMLInputElement;
  private setMirrorInput!: HTMLInputElement;
  private searchKeyword = "";
  private filterMode: "all" | "active" | "inactive" | "trash" = "all";
  private searchTimer: any = null;

  async onload() {
    this.store = new DuckStore(this);
    this.mirror = new AvMirror(this);
    // 布局构建不会等待异步的 onload，所以 setting、命令、Dock 的注册必须同步完成，不能放在 await 之后
    this.initSetting();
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
        type: DOCK_TYPE,
        config: {
          position: "LeftTop",
          size: { width: 280, height: 200 },
          icon: DOCK_ICON,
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
    await this.store.load();
    // 面板可能先于数据加载完成挂载，这里统一刷新一次
    this.renderList();
    this.refreshHeader();
    if (this.store.config.mirror.enabled && this.store.config.token) {
      this.mirror.schedule();
    }
  }

  onLayoutReady(): void {
    this.repairDockIcon();
  }

  /**
   * v0.1.0 把 Dock 图标 id 误写成 "#iconSpdDuck"。思源保存布局时取 Dock 栏 <use> 的 href 去掉首字符，
   * 于是 "#iconSpdDuck" 被存进了布局，之后每次启动都按存下来的值渲染，改插件配置不会生效。
   * 保存布局同样以这个 <use> 为准，所以布局就绪后改正它再保存一次布局即可根治。
   */
  private repairDockIcon(): void {
    const want = `#${DOCK_ICON}`;
    let fixed = false;
    document.querySelectorAll(`.dock__item[data-type="${this.name}${DOCK_TYPE}"] use`).forEach((use) => {
      if (use.getAttribute("xlink:href") !== want) {
        use.setAttribute("xlink:href", want);
        fixed = true;
      }
    });
    if (fixed) saveLayout(() => {});
  }

  onunload() {
    // 设置对话框由框架在调用 onunload 之前自行关闭，这里只清理弹出的管理窗口
    if (this.managerDialog) {
      this.managerDialog.destroy();
      this.managerDialog = null;
    }
  }

  /** petal 数据被其他设备同步/其他窗口修改时触发 */
  async onDataChanged(): Promise<void> {
    await this.store.load();
    this.renderList();
    this.refreshHeader();
    if (this.store.config.mirror.enabled && this.store.config.token) {
      this.mirror.schedule();
    }
  }

  /* ───────────── 设置 ───────────── */

  /** 用官方 Setting + addItem 搭建设置项；不重写 openSetting，直接用基类打开 this.setting */
  private initSetting(): void {
    const t = this.i18n;
    this.setting = new Setting({
      width: "620px",
      confirmCallback: () => this.saveSettings(),
    });

    this.setting.addItem({
      title: T(t, "setUsername", "Duck 用户名（不含 @duck.com）"),
      direction: "row",
      createActionElement: () => {
        const input = document.createElement("input");
        input.className = "b3-text-field";
        input.placeholder = "yourname";
        input.value = this.store.config.username || "";
        this.setUserInput = input;
        return input;
      },
    });

    this.setting.addItem({
      title: T(t, "setToken", "Access Token"),
      description: T(t, "setTokenHint", "验证码登录后自动填入；也可以从 Qwacky 设置里复制，或在浏览器登录 duckduckgo.com/email 后抓取请求头里的 Authorization: Bearer 值。留空保存即退出登录。"),
      direction: "row",
      createActionElement: () => {
        const verify = document.createElement("button");
        verify.className = "b3-button b3-button--outline";
        verify.textContent = T(t, "verifyToken", "验证 Token");
        verify.addEventListener("click", () => this.verifyTokenInput(verify));

        const token = document.createElement("input");
        token.className = "b3-text-field fn__flex-1";
        token.type = "password";
        token.placeholder = "Bearer token";
        token.value = this.store.config.token || "";
        this.setTokenInput = token;

        const row = document.createElement("div");
        row.className = "fn__flex";
        row.style.gap = "8px";
        row.append(token, verify);
        // 外层容器承接框架加的 fn__block，避免它覆盖内层的 fn__flex
        const wrap = document.createElement("div");
        wrap.append(row);
        return wrap;
      },
    });

    this.setting.addItem({
      title: T(t, "otpLogin", "邮箱验证码登录"),
      description: T(t, "otpLoginHint", "验证码会发到该 Duck 地址的转发邮箱；登录成功后自动填入用户名和 Token，再点「保存」。"),
      direction: "row",
      createActionElement: () => {
        const btn = document.createElement("button");
        btn.className = "b3-button b3-button--outline";
        btn.textContent = T(t, "openLogin", "打开登录窗口");
        btn.addEventListener("click", () => this.openLogin());
        const wrap = document.createElement("div");
        wrap.append(btn);
        return wrap;
      },
    });

    // initSetting 早于 store.load() 执行，所以开关初值必须等到打开时（createActionElement）再读
    const switchItem = (title: string, description: string, isChecked: () => boolean, onOpen: (el: HTMLInputElement) => void) => {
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
        },
      });
    };
    switchItem(
      T(t, "setSyncToken", "将 Token 同步到其他设备"),
      T(t, "setSyncTokenHint", "随思源同步（S3/WebDAV）一并同步；关闭后 Token 只保存在本机，换设备需重新登录。"),
      () => !!this.store.config.syncToken,
      (el) => (this.setSyncTokenInput = el)
    );
    switchItem(
      T(t, "setMirror", "自动镜像到思源数据库"),
      T(t, "setMirrorHint", "别名变更后自动写入思源数据库（文档「🦆 Duck 地址管理」），可在该数据库里手动添加关联列。"),
      () => !!this.store.config.mirror.enabled,
      (el) => (this.setMirrorInput = el)
    );
  }

  /** Setting「保存」按钮的回调；返回后框架自动关闭对话框，出错则保持打开 */
  private async saveSettings(): Promise<void> {
    await this.store.update((d) => {
      d.config.username = this.setUserInput.value.trim();
      d.config.token = this.setTokenInput.value.trim();
      d.config.syncToken = this.setSyncTokenInput.checked;
      d.config.mirror.enabled = this.setMirrorInput.checked;
    });
    showMessage(T(this.i18n, "saved", "已保存"));
    this.renderList();
    this.refreshHeader();
    if (this.store.config.mirror.enabled && this.store.config.token) {
      this.mirror.schedule();
    }
  }

  /** 校验设置窗口里填写的 Token，并把账号用户名回填；不落盘，落盘走「保存」 */
  private async verifyTokenInput(button: HTMLButtonElement): Promise<void> {
    const token = this.setTokenInput.value.trim();
    if (!token) {
      showMessage(T(this.i18n, "tokenEmpty", "Token 不能为空"));
      return;
    }
    button.disabled = true;
    try {
      const { stats } = await new DuckClient(token).dashboard();
      if (stats.username) this.setUserInput.value = stats.username;
      showMessage(`✅ ${T(this.i18n, "tokenValid", "Token 有效")}（${stats.username || "ok"}）`);
    } catch (e) {
      showMessage(`❌ ${this.errText(e)}`);
    } finally {
      button.disabled = false;
    }
  }

  /* ───────────── 登录 ───────────── */

  private api(): DuckClient | null {
    const token = this.store.config.token;
    if (!token) return null;
    return new DuckClient(token);
  }

  private requireApi(): DuckClient | null {
    const client = this.api();
    if (!client) {
      showMessage(T(this.i18n, "needToken", "请先在设置中配置 Token 或登录"));
      this.openSetting();
    }
    return client;
  }

  private errText(e: any): string {
    if (e instanceof DuckApiError) return e.message;
    return e?.message || String(e);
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
      if (!u) return showMessage(T(t, "needUsername", "请先填写用户名"));
      try {
        await DuckClient.requestLoginLink(u);
        showMessage(`✅ ${T(t, "otpSent", "验证码已发送到")} ${u} ${T(t, "otpSentTo", "的转发邮箱")}`);
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });

    el.querySelector(".spd-do-login").addEventListener("click", async () => {
      const u = user();
      const otp = q(".spd-login-otp").value.trim();
      if (!u || !otp) return showMessage(T(t, "needUserOtp", "请填写用户名和验证码"));
      try {
        const token = await DuckClient.login(u, otp);
        let username = u;
        let savedToken = token;
        try {
          const { stats, accessToken } = await new DuckClient(token).dashboard();
          if (stats.username) username = stats.username;
          if (accessToken) savedToken = accessToken;
        } catch {
          /* dashboard 失败不影响登录 */
        }
        await this.finishLogin(dlg, username, savedToken);
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });

    el.querySelector(".spd-save-token").addEventListener("click", async () => {
      const token = q(".spd-login-token").value.trim();
      if (!token) return showMessage(T(t, "tokenEmpty", "Token 不能为空"));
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
    this.syncSettingInputs();
    this.renderList();
    this.refreshHeader();
    this.mirror.schedule();
  }

  /** 设置窗口如果正开着（从设置里点的登录），把当前配置回填进去 */
  private syncSettingInputs(): void {
    if (!this.setUserInput) return;
    this.setUserInput.value = this.store.config.username || "";
    this.setTokenInput.value = this.store.config.token || "";
  }

  /* ───────────── 管理界面（Dock 面板 / 弹出对话框共用） ───────────── */

  /** 把管理界面挂载到容器，多容器共享同一套渲染 */
  private mountManagerUI(root: HTMLElement, dock = false): void {
    root.innerHTML = this.managerHtml();
    if (dock) root.classList.add("spd-dock-host");
    this.bindManagerEvents(root);
    this.uiRoots.add(root);
    this.refreshHeader();
    this.renderList();
  }

  openManager(): void {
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
          <span class="spd-username"></span>
          <span class="spd-stats b3-typography"></span>
        </div>
        <div class="spd-btnrow">
          <button class="b3-button b3-button--text spd-setting" title="${esc(T(t, "openSetting", "插件设置"))}"><svg><use xlink:href="#iconSettings"></use></svg></button>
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
    q(".spd-setting").addEventListener("click", () => this.openSetting());
    q(".spd-generate").addEventListener("click", () => this.generateAndCopy());
    q(".spd-refresh-stats").addEventListener("click", () => this.refreshHeader(true));
    q(".spd-import").addEventListener("click", () => this.openImport());
    q(".spd-export").addEventListener("click", () => this.exportBackup());
    q(".spd-batch-status").addEventListener("click", () => this.batchVerifyStatus());

    // 事件委托：行内操作
    listEl.addEventListener("click", async (ev: any) => {
      const btn = (ev.target as HTMLElement).closest("button");
      if (!btn) return;
      if (btn.classList.contains("spd-empty-setting")) return void this.openSetting();
      if (btn.classList.contains("spd-empty-login")) return void this.openLogin();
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

  /** 仍挂在文档中的管理界面容器（已关闭的对话框自动剔除） */
  private liveRoots(): HTMLElement[] {
    const roots: HTMLElement[] = [];
    for (const root of this.uiRoots) {
      if (root.isConnected) roots.push(root);
      else this.uiRoots.delete(root);
    }
    return roots;
  }

  private renderList(): void {
    for (const root of this.liveRoots()) {
      this.renderListInto(root);
    }
  }

  private renderListInto(root: HTMLElement): void {
    const listEl = root.querySelector(".spd-list") as HTMLElement | null;
    const footerEl = root.querySelector(".spd-footer") as HTMLElement | null;
    if (!listEl || !footerEl) return;

    if (!this.store.config.token) {
      listEl.innerHTML = this.needLoginHtml();
      footerEl.textContent = "";
      return;
    }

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

  /** 未配置 Token 时的面板内容：给出登录和设置两个入口 */
  private needLoginHtml(): string {
    const t = this.i18n;
    return `<div class="spd-empty">
      <div class="spd-empty-title">${esc(T(t, "needLogin", "尚未登录 DuckDuckGo Email Protection"))}</div>
      <div class="spd-empty-hint">${esc(T(t, "needLoginHint", "在插件设置里粘贴 Token，或用邮箱验证码登录。"))}</div>
      <div class="spd-btnrow spd-empty-actions">
        <button class="b3-button b3-button--outline spd-empty-login">${esc(T(t, "otpLogin", "邮箱验证码登录"))}</button>
        <button class="b3-button spd-empty-setting">${esc(T(t, "openSetting", "插件设置"))}</button>
      </div>
    </div>`;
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

  /** 刷新所有已挂载界面的账号与统计；未配置 Token 时显示未登录 */
  private async refreshHeader(manual = false): Promise<void> {
    const targets = this.liveRoots();
    if (!targets.length) return;
    const setHeader = (userText: string, statsText: string) => {
      for (const root of targets) {
        const userEl = root.querySelector(".spd-username") as HTMLElement | null;
        const statsEl = root.querySelector(".spd-stats") as HTMLElement | null;
        if (userEl) userEl.textContent = userText;
        if (statsEl) statsEl.textContent = statsText;
      }
    };
    const client = this.api();
    if (!client) {
      setHeader("", T(this.i18n, "notLoggedIn", "未登录"));
      return;
    }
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
      setHeader(`${stats.username || this.store.config.username || "-"}@duck.com`, statsText);
    } catch (e) {
      setHeader(`${this.store.config.username || "-"}@duck.com`, `⚠️ ${this.errText(e)}`);
    }
  }

  /* ───────────── 操作 ───────────── */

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
