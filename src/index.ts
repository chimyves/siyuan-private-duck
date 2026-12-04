import { Plugin, Dialog, Setting, showMessage, confirm, getFrontend, saveLayout, openTab } from "siyuan";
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
/** 完整管理界面的标签页类型。addTab 注册的模型与 openTab 的 custom.id 用的都是 `${插件名}${type}` */
const TAB_TYPE = "spd-manager";

/** 管理界面的三种宿主：侧栏 Dock 面板用紧凑布局，标签页和弹窗用完整布局 */
type UiMode = "dock" | "tab" | "dialog";

/** 账号切换下拉里「添加账号」一项的值。真实用户名不会是它（Duck 用户名只能是字母数字） */
const ADD_ACCOUNT_OPTION = "__add__";

export default class PrivateDuckPlugin extends Plugin {
  store: DuckStore;
  mirror: AvMirror;
  private managerDialog: Dialog | null = null;
  /** 当前打开的登录窗口，避免重复点击叠开多个 */
  private loginDialog: Dialog | null = null;
  /** 所有已挂载管理界面的容器（Dock 面板 / 标签页 / 弹出对话框），渲染时同步更新 */
  private uiRoots: Set<HTMLElement> = new Set();
  /** 当前环境能否把完整界面开成标签页（移动端不支持，addTab 返回 undefined） */
  private canOpenTab = false;
  // Setting.open() 每次打开都会重新创建控件，所以开关的引用在 createActionElement 里刷新
  private setSyncTokenInput!: HTMLInputElement;
  private setMirrorInput!: HTMLInputElement;
  /** 设置窗口里的账号列表，每次打开设置时重建；设置开着时账号有增减或切换要原地刷新 */
  private settingAccountsBox: HTMLElement | null = null;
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
      this.addDock({
        type: DOCK_TYPE,
        config: {
          position: "LeftTop",
          // height 只在面板与别的面板上下分栏、或被拖到底部 Dock 时生效；单独打开时占满整列
          size: { width: 300, height: 320 },
          icon: DOCK_ICON,
          title: T(this.i18n, "dockTitle", "Duck 地址管理"),
        },
        data: {},
        ...this.uiModel("dock"),
      });
    }
    // 完整管理界面：标签页会随布局保存并在重启后由框架重新调用 init 重建
    this.canOpenTab = Boolean(this.addTab({ type: TAB_TYPE, ...this.uiModel("tab") }));
    await this.store.load();
    // 面板可能先于数据加载完成挂载，这里统一刷新一次
    this.refreshAll();
    if (this.store.config.mirror.enabled && this.store.activeAccount?.token) {
      this.mirror.schedule();
    }
  }

  /**
   * Dock 和标签页都是框架把管理界面交给一个页签模型托管：init 时挂载，destroy 时摘除。
   * 容器的登记与摘除必须显式成对——不能靠“元素是否还连在文档上”推断，init 被调用时容器未必已挂载。
   * 框架以页签模型为 this 调用这两个回调，所以用 this.element 就能对应到具体实例。
   */
  private uiModel(mode: UiMode): { init: (custom: any) => void; destroy: (this: any) => void } {
    const plugin = this;
    return {
      init: (custom: any) => plugin.mountManagerUI(custom.element, mode),
      destroy(this: any) {
        plugin.uiRoots.delete(this.element);
      },
    };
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
    // 设置对话框由框架在调用 onunload 之前自行关闭，这里只清理自己弹出的窗口
    this.loginDialog?.destroy();
    this.loginDialog = null;
    if (this.managerDialog) {
      this.managerDialog.destroy();
      this.managerDialog = null;
    }
  }

  /** petal 数据被其他设备同步/其他窗口修改时触发 */
  async onDataChanged(): Promise<void> {
    await this.store.load();
    this.refreshAll();
    if (this.store.config.mirror.enabled && this.store.activeAccount?.token) {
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
      title: T(t, "setAccounts", "账号"),
      description: T(t, "setAccountsHint", "可以登录多个账号。生成别名和列表都用「当前」账号，面板头部可以快速切换。"),
      direction: "row",
      createActionElement: () => {
        const box = document.createElement("div");
        this.settingAccountsBox = box;
        this.renderAccountList(box);
        return box;
      },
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
      d.config.syncToken = this.setSyncTokenInput.checked;
      d.config.mirror.enabled = this.setMirrorInput.checked;
    });
    showMessage(T(this.i18n, "saved", "已保存"));
    if (this.store.config.mirror.enabled && this.store.activeAccount?.token) {
      this.mirror.schedule();
    }
  }

  /** 设置窗口里的账号列表：每个账号一行，「当前」那个不用切，其余可以设为当前；都能移除 */
  private renderAccountList(box: HTMLElement): void {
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
      row.innerHTML = `<span class="fn__flex-1 spd-account-row-name">${esc(a.username)}@duck.com${
        current ? ` <span class="spd-account-badge">${esc(T(t, "accountCurrent", "当前"))}</span>` : ""
      }${a.token ? "" : ` <span class="spd-account-badge">${esc(T(t, "notLoggedIn", "未登录"))}</span>`}</span>`;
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
  private async switchAccount(username: string): Promise<void> {
    await this.store.setActive(username);
    this.refreshAll();
  }

  private removeAccount(username: string): void {
    const t = this.i18n;
    confirm(
      "🦆 Duck",
      `${esc(T(t, "confirmRemoveAccount", "移除账号"))} <b>${esc(username)}@duck.com</b>？<br>${esc(T(t, "removeAccountHint", "只忘记这个账号的登录状态；别名记录会保留，重新登录后恢复显示。"))}`,
      async () => {
        await this.store.removeAccount(username);
        showMessage(`${T(t, "accountRemoved", "已移除账号")} ${username}`);
        this.refreshAll();
      },
    );
  }

  /* ───────────── 登录 ───────────── */

  private clientOf(account: { token: string } | undefined): DuckClient | null {
    return account?.token ? new DuckClient(account.token) : null;
  }

  /** 当前账号的客户端；当前账号没有 Token（未登录）时返回 null */
  private api(): DuckClient | null {
    return this.clientOf(this.store.activeAccount);
  }

  /** 会话 Token 的客户端：dashboard 统计只认 /auth/login 的 30 分钟 JWT，过期后统计静默隐藏 */
  private sessionClientOf(account: { sessionToken?: string } | undefined): DuckClient | null {
    return account?.sessionToken ? new DuckClient(account.sessionToken) : null;
  }

  /** 某条别名所属账号的客户端。启停、核验必须用它所属的账号，换一个账号去操作服务端会返回 404 */
  private apiFor(rec: DuckAddress | undefined): DuckClient | null {
    return this.clientOf(this.store.accountOf(rec?.username) || this.store.activeAccount);
  }

  private requireApi(): DuckClient | null {
    const client = this.api();
    if (!client) {
      showMessage(T(this.i18n, "needToken", "尚未登录，请先登录"));
      this.openLogin();
    }
    return client;
  }

  private errText(e: any): string {
    if (e instanceof DuckApiError) return e.message;
    return e?.message || String(e);
  }

  /** 登录窗口：验证码登录或粘贴 Token。已有账号时打开它就是添加/更新账号，登录成功后设为当前账号 */
  openLogin(): void {
    const t = this.i18n;
    // 当前账号还没有 Token（换了设备、Token 没同步过来）时预填它的用户名；已登录状态下是添加新账号，留空
    const active = this.store.activeAccount;
    const prefill = active && !active.token ? active.username : "";
    const loggedIn = this.store.accounts.filter((a) => a.token).map((a) => `${a.username}@duck.com`);
    // 重复点击（面板按钮、生成命令、设置里的入口）不叠开多个登录窗口
    this.loginDialog?.destroy();
    const dlg = new Dialog({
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
        ${
          loggedIn.length
            ? `<div class="spd-login-help">${esc(T(t, "loginExisting", "已登录：${accounts}。再登录其中某个账号会更新它的 Token。").replace("${accounts}", loggedIn.join("、")))}</div>`
            : ""
        }
      </div>`,
      width: "520px",
      destroyCallback: () => {
        if (this.loginDialog === dlg) this.loginDialog = null;
      },
    });
    this.loginDialog = dlg;
    const el = dlg.element;
    const q = (sel: string) => el.querySelector(sel) as HTMLInputElement;
    // 用户名照 Qwacky 的处理：允许带 @duck.com，提交时去掉
    const user = () => q(".spd-login-user").value.trim().replace(/@duck\.com$/i, "");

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
      // 验证码是 4 个英文单词：粘贴进来的换行、多余空格都压成单个空格
      const otp = q(".spd-login-otp").value.trim().split(/\s+/).join(" ");
      if (!u || !otp) return showMessage(T(t, "needUserOtp", "请填写用户名和验证码"));
      try {
        // 登录接口签发的是 30 分钟会话 Token；dashboard 用来换长效 access_token 和规范用户名
        const token = await DuckClient.login(u, otp);
        await this.finishLogin(dlg, await this.resolveAccount(u, token));
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });

    el.querySelector(".spd-save-token").addEventListener("click", async () => {
      const token = q(".spd-login-token").value.trim();
      if (!token) return showMessage(T(t, "tokenEmpty", "Token 不能为空"));
      try {
        // 先按会话 Token 处理（能读 dashboard 就顺带拿到长效 Token 和用户名）；
        // 不是会话 Token 时可能是长效 access_token，用一次无副作用的查询核实，用户名需要自己填
        let account: { username: string; token: string; sessionToken: string };
        try {
          account = await this.resolveAccount(user(), token);
        } catch (e) {
          // 不是会话 Token：先核实它是不是长效 access_token，再要求填用户名
          if (!(await new DuckClient(token).probe())) throw e;
          const username = user();
          if (!username) return showMessage(T(t, "needUsername", "请先填写用户名"));
          account = { username, token, sessionToken: "" };
        }
        if (!account.username) return showMessage(T(t, "needUsername", "请先填写用户名"));
        await this.finishLogin(dlg, account);
      } catch (e) {
        showMessage(`❌ ${this.errText(e)}`);
      }
    });
  }

  /**
   * 用 Token 取一次 dashboard：核实有效性并拿到规范的用户名。
   * 返回的仍是传入的 Token——/auth/login 签发的就是长效 access_token（Qwacky 等客户端直接用它）；
   * dashboard 里的 user.access_token 不是调 API 用的那个，存它会导致之后一律 401 invalid_token。
   */
  private async resolveAccount(username: string, token: string): Promise<{ username: string; token: string; sessionToken: string }> {
    // 会话 Token（/auth/login 的 30 分钟 JWT）只用来读 dashboard；长效 access_token 靠它换回来
    const { stats, accessToken } = await new DuckClient(token).dashboard();
    if (!accessToken) throw new DuckApiError("没能从 DuckDuckGo 取到长效 Token，请重试", 0);
    return { username: stats.username || username, token: accessToken, sessionToken: token };
  }

  private async finishLogin(dlg: Dialog, account: { username: string; token: string; sessionToken: string }): Promise<void> {
    await this.store.upsertAccount(account.username, account.token, account.sessionToken);
    showMessage(`✅ ${T(this.i18n, "loginOk", "登录成功")}`);
    dlg.destroy();
    this.refreshAll();
    this.mirror.schedule();
  }

  /* ───────────── 管理界面（Dock 面板 / 标签页 / 弹出对话框共用同一套渲染） ───────────── */

  private mountManagerUI(root: HTMLElement, mode: UiMode): void {
    root.innerHTML = this.managerHtml(mode === "dock");
    root.classList.add(`spd-${mode}-host`);
    this.bindManagerEvents(root);
    this.uiRoots.add(root);
    this.refreshAll();
  }

  /** 账号有增减、切换，或数据刚加载完：设置里的账号列表、头部下拉、列表、统计一起刷新 */
  private refreshAll(): void {
    // 插件设置可能正开着（从它里面添加或移除账号）
    if (this.settingAccountsBox) this.renderAccountList(this.settingAccountsBox);
    this.renderAccountPicker();
    this.renderList();
    this.refreshHeader();
  }

  /** 打开完整管理界面：支持标签页的环境在编辑区开成标签页（已开着就切过去），否则弹出对话框 */
  openManager(): void {
    if (this.canOpenTab) {
      openTab({
        app: this.app,
        custom: {
          id: `${this.name}${TAB_TYPE}`,
          icon: DOCK_ICON,
          title: T(this.i18n, "managerTitle", "🦆 Duck 地址管理"),
          data: {},
        },
      });
      return;
    }
    if (this.managerDialog) {
      this.managerDialog.destroy();
    }
    this.managerDialog = new Dialog({
      title: T(this.i18n, "managerTitle", "🦆 Duck 地址管理"),
      content: `<div class="b3-dialog__content spd-dialog-root"></div>`,
      width: "820px",
      destroyCallback: () => {
        this.managerDialog = null;
        if (dialogRoot) this.uiRoots.delete(dialogRoot);
      },
    });
    const dialogRoot = this.managerDialog.element.querySelector(".spd-dialog-root") as HTMLElement;
    this.mountManagerUI(dialogRoot, "dialog");
  }

  /** compact = 侧栏 Dock 面板：窄栏里只放常用操作，其余功能在完整界面里 */
  private managerHtml(compact: boolean): string {
    const t = this.i18n;
    const gear = `<button class="b3-button b3-button--text spd-setting" title="${esc(T(t, "openSetting", "插件设置"))}"><svg><use xlink:href="#iconSettings"></use></svg></button>`;
    const generate = `<button class="b3-button spd-generate">${esc(T(t, "generate", "生成新别名"))}</button>`;
    // 头部右侧：窄栏只有齿轮；完整布局把「刷新账户」「生成新别名」放在这里
    const headerRight = compact
      ? gear
      : `<div class="spd-header-actions">${gear}
        <button class="b3-button b3-button--outline spd-refresh-stats">${esc(T(t, "refreshStats", "刷新账户"))}</button>
        ${generate}
      </div>`;
    // 窄栏里生成按钮单独占一行，旁边是「展开」
    const primaryRow = compact
      ? `<div class="spd-primary">${generate}
        <button class="b3-button b3-button--outline spd-expand" title="${esc(T(t, "expandTip", "在标签页中打开完整面板（可编辑备注、启停、导入导出）"))}">${esc(T(t, "expand", "展开"))}</button>
      </div>`
      : "";
    const tools = compact
      ? ""
      : `<button class="b3-button b3-button--outline spd-import">${esc(T(t, "import", "导入"))}</button>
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
    // 账号下拉每次都整块重绘，所以事件挂在容器上
    root.addEventListener("change", (e: any) => {
      if (e.target?.classList?.contains("spd-account-select")) this.onAccountSelect(e.target);
    });
    // 以下按钮只在完整布局里存在
    q(".spd-expand")?.addEventListener("click", () => this.openManager());
    q(".spd-refresh-stats")?.addEventListener("click", () => this.refreshHeader());
    q(".spd-import")?.addEventListener("click", () => this.openImport());
    q(".spd-export")?.addEventListener("click", () => this.exportBackup());
    q(".spd-batch-status")?.addEventListener("click", () => this.batchVerifyStatus());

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

  private renderList(): void {
    for (const root of this.uiRoots) {
      this.renderListInto(root);
    }
  }

  /** 头部的账号切换下拉：列出已登录账号，最后一项是「添加账号」；一个账号都没有时留空 */
  private renderAccountPicker(): void {
    const accounts = this.store.accounts;
    const active = this.store.activeAccount?.username;
    for (const root of this.uiRoots) {
      const box = root.querySelector(".spd-account-name");
      if (!box) continue;
      box.innerHTML = accounts.length
        ? `<select class="b3-select spd-account-select" title="${esc(T(this.i18n, "switchAccountTip", "切换当前账号；生成新别名会用当前账号"))}">
          ${accounts.map(
            (a) => `<option value="${esc(a.username)}"${a.username === active ? " selected" : ""}>${esc(a.username)}@duck.com</option>`
          ).join("")}
          <option value="${ADD_ACCOUNT_OPTION}">＋ ${esc(T(this.i18n, "accountAdd", "添加账号…"))}</option>
        </select>`
        : "";
    }
  }

  private onAccountSelect(select: HTMLSelectElement): void {
    if (select.value === ADD_ACCOUNT_OPTION) {
      // 选了「添加账号」：下拉先弹回当前账号，再开登录窗口
      this.renderAccountPicker();
      this.openLogin();
      return;
    }
    void this.switchAccount(select.value);
  }

  private renderListInto(root: HTMLElement): void {
    const listEl = root.querySelector(".spd-list") as HTMLElement | null;
    const footerEl = root.querySelector(".spd-footer") as HTMLElement | null;
    if (!listEl || !footerEl) return;

    // 未登录时侧栏只留头部和登录入口：生成、搜索此时都用不上，留着只会把登录按钮挤出可视区
    const account = this.store.activeAccount;
    const needLogin = !account?.token;
    root.classList.toggle("spd-need-login", needLogin);
    if (needLogin) {
      listEl.innerHTML = this.needLoginHtml();
      footerEl.textContent = "";
      return;
    }

    // 只看当前账号的别名
    let records: DuckAddress[] = this.store.addressesOf(account.username);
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

    const count = (records.length > MAX
      ? T(this.i18n, "footerMore", "显示前 ${n} 条，共 ${total} 条")
      : T(this.i18n, "footer", "共 ${total} 条"))
      .replace("${n}", String(MAX))
      .replace("${total}", String(records.length));
    const compact = root.classList.contains("spd-dock-host");
    if (!shown.length) {
      listEl.innerHTML = `<div class="spd-empty"><div class="spd-empty-hint">${esc(T(this.i18n, "emptyList", "暂无记录，点击「生成新别名」开始"))}</div></div>`;
    } else {
      // 侧栏不固定页脚（高度宝贵），条数跟着列表末尾滚动
      listEl.innerHTML =
        shown.map((r) => this.rowHtml(r, compact)).join("") +
        (compact ? `<div class="spd-list-end">${esc(count)}</div>` : "");
    }
    footerEl.textContent = compact ? "" : `${count} · ${T(this.i18n, "footerStorage", "数据随思源同步多端同步")}`;
  }

  /** 未配置 Token 时的面板内容：给出登录和设置两个入口 */
  private needLoginHtml(): string {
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
  private rowHtml(r: DuckAddress, compact: boolean): string {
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
  private async refreshHeader(): Promise<void> {
    const targets = [...this.uiRoots];
    if (!targets.length) return;
    const setHeader = (statsText: string) => {
      for (const root of targets) {
        const statsEl = root.querySelector(".spd-stats") as HTMLElement | null;
        if (statsEl) {
          statsEl.textContent = statsText;
          statsEl.hidden = !statsText;
        }
        // 侧栏不显示统计行（给列表省高度），悬停账号时能看到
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
      // 没有会话 Token（例如只粘贴了长效 Token）：统计不显示，也不报错
      setHeader("");
      return;
    }
    try {
      const { stats, accessToken } = await client.dashboard();
      // 等待期间用户可能已经切走了账号，这时不能再按旧账号的结果刷新头部
      if (this.store.activeAccount?.username !== account.username) return;
      // dashboard 顺带回传长效 access_token：用它更新生成/启停用的 Token
      if (accessToken && accessToken !== account.token) {
        await this.store.update((d) => {
          const a = d.config.accounts.find((x) => x.username === account.username);
          if (a) a.token = accessToken;
        });
      }
      // 统计字段名没有公开文档：按固定顺序只显示认识的字段，未识别的键不展示
      // addresses_generated 不显示：它可能把主地址也算进去，容易被误读成别名数量
      const labels: Record<string, string> = {
        emails_forwarded: T(this.i18n, "statForwarded", "已转发"),
        emails_blocked: T(this.i18n, "statBlocked", "已拦截"),
        tracker_requests_blocked: T(this.i18n, "statTrackers", "追踪拦截"),
      };
      const parts = Object.entries(labels)
        .filter(([k]) => typeof stats.counts[k] === "number")
        .map(([k, label]) => `${label} ${stats.counts[k]}`);
      setHeader(parts.join(" · "));
    } catch (e) {
      // 会话 Token 30 分钟后就过期：统计藏起来，不显示“token 已失效”去打扰用户
      console.warn("stats refresh failed:", e);
      setHeader("");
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
    const rec = this.store.find(value);
    const client = this.apiFor(rec);
    if (!client) return;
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
    const client = this.apiFor(this.store.find(value));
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
    const targets = this.store.addressesOf(this.store.activeAccount?.username || "").filter((r) => !r.deleted);
    if (!targets.length) return;
    showMessage(`${T(this.i18n, "batchStart", "开始核验")} ${targets.length} ${T(this.i18n, "batchCount", "条…")}`);
    let ok = 0;
    let fail = 0;
    for (const r of targets) {
      // 每条别名用它所属账号的 Token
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
    showMessage(`✅ ${T(this.i18n, "batchDone", "核验完成")}（${ok} ok, ${fail} fail）`);
    this.renderList();
  }

  private openImport(): void {
    const t = this.i18n;
    const dlg = new Dialog({
      title: T(t, "importTitle", "导入别名列表"),
      content: `<div class="b3-dialog__content spd-import">
        <div class="spd-dialog-label">${esc(T(t, "importHint", "每行一个别名（支持 @duck.com 全称或仅前缀），也可粘贴 Qwacky 导出的 JSON："))}</div>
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
