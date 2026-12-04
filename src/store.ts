import { Plugin } from "siyuan";
import { DuckAccount, DuckAddress, DuckConfig, DuckData } from "./types";

const DATA_FILE = "data.json";
const LOCAL_MIRROR_KEY = "spd-local-mirror";
const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1000; // 30 天后清理墓碑

const now = () => Date.now();
const modAt = (r: DuckAddress) => r.lastModified || r.timestamp;

export const defaultConfig = (): DuckConfig => ({
  accounts: [],
  syncToken: true,
  mirror: { enabled: true },
});

/**
 * 0.2.0 及之前是单账号：配置里只有 username / token 两个字段。这里统一成 accounts 列表（按用户名去重）。
 * 入参是同步来的原始配置；旧字段由调用方从合并后的配置里删掉，避免再被写回同步文件。
 */
function normalizeAccounts(raw: any): DuckAccount[] {
  // 旧版关闭 Token 同步时同步文件里的 token 是空的，所以看 username 判断是否配置过账号
  const list = Array.isArray(raw?.accounts)
    ? raw.accounts
    : raw?.username
      ? [{ username: raw.username, token: raw.token }]
      : [];
  const byName = new Map<string, DuckAccount>();
  for (const a of list) {
    if (!a || typeof a.username !== "string") continue;
    byName.set(a.username, { username: a.username, token: a.token || byName.get(a.username)?.token || "" });
  }
  return [...byName.values()];
}

const dedup = (arr: string[]) => [...new Set(arr.filter(Boolean))];

/** 合并同时间戳记录的 notes/tags（参考 Qwacky 策略） */
function mergeSame(a: DuckAddress, b: DuckAddress): DuckAddress {
  const notes =
    b.notes && !(a.notes || "").includes(b.notes)
      ? `${a.notes ? a.notes + " | " : ""}${b.notes}`
      : a.notes || b.notes || "";
  const tags = dedup([...(a.tags || []), ...(b.tags || [])]);
  return { ...a, notes, tags: tags.length ? tags : a.tags };
}

/** 按别名值合并两条记录集：lastModified 新者胜，同时间合并字段 */
export function mergeRecords(a: DuckAddress[], b: DuckAddress[]): DuckAddress[] {
  const map = new Map<string, DuckAddress>();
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

/** 清理过期墓碑 */
export function pruneTombstones(records: DuckAddress[]): DuckAddress[] {
  const t = now();
  return records.filter((r) => !r.deleted || modAt(r) > t - TOMBSTONE_TTL);
}

export class DuckStore {
  private plugin: Plugin;
  data: DuckData;
  /**
   * 当前账号的用户名。只存本机（localStorage 镜像），不随同步走——它是“现在看着哪个账号”的界面状态，
   * 每台设备可以停在不同账号上。
   */
  activeUsername = "";

  constructor(plugin: Plugin) {
    this.plugin = plugin;
    this.data = { version: 1, config: defaultConfig(), addresses: [] };
  }

  /** 从 petal 同步文件 + 本地镜像加载并合并 */
  async load(): Promise<void> {
    let synced: any = {};
    try {
      synced = (await this.plugin.loadData(DATA_FILE)) || {};
    } catch {
      synced = {};
    }
    let mirror: any = {};
    try {
      mirror = JSON.parse(localStorage.getItem(LOCAL_MIRROR_KEY) || "{}");
    } catch {
      mirror = {};
    }

    const raw: any = synced.config || {};
    const cfg: DuckConfig = { ...defaultConfig(), ...raw };
    // 只看同步来的字段：默认值里的 accounts 是空数组，不能据此认为数据已经是多账号格式
    cfg.accounts = normalizeAccounts(raw);
    delete (cfg as any).username;
    delete (cfg as any).token;
    // syncToken=false 时同步文件里的 token 是空的，真正的 token 只在本机镜像里
    if (!cfg.syncToken) {
      const localAccounts: DuckAccount[] = Array.isArray(mirror.accounts) ? mirror.accounts : [];
      const localTokens = new Map(localAccounts.map((a) => [a.username, a.token]));
      // 0.2.0 的镜像把 Token 存在顶层 token 字段，属于同步配置里的那个 username
      if (raw.username && mirror.token && !localTokens.has(raw.username)) localTokens.set(raw.username, mirror.token);
      cfg.accounts = cfg.accounts.map((a) => ({ ...a, token: localTokens.get(a.username) || a.token }));
    }
    // 会话 Token（/auth/login 的 30 分钟 JWT）只在本机，用来读 dashboard 统计
    const sessions: Record<string, string> = mirror.sessions && typeof mirror.sessions === "object" ? mirror.sessions : {};
    for (const a of cfg.accounts) {
      if (!a.sessionToken && sessions[a.username]) a.sessionToken = sessions[a.username];
      // 0.4.1–0.4.4 把会话 JWT 当成长效 Token 存了：挪到 sessionToken，token 留空等 dashboard 补回
      if (a.token && a.token.split(".").length === 3) {
        a.sessionToken = a.token;
        a.token = "";
      }
    }
    this.data.config = cfg;
    // 镜像里记的当前账号还在就用它，否则用第一个
    this.activeUsername =
      cfg.accounts.find((a) => a.username === mirror.active)?.username ?? cfg.accounts[0]?.username ?? "";
    this.data.addresses = pruneTombstones(
      mergeRecords(mirror.addresses || [], synced.addresses || [])
    );
    await this.persist();
  }

  /** 写入 petal 同步文件 + 本机镜像（同步文件内容无变化时跳过写入，避免同步回写循环） */
  async persist(): Promise<void> {
    const { accounts, syncToken, ...rest } = this.data.config;
    // 会话 Token 只在本机，不写进同步文件；不同步 Token 时长效 Token 也只留用户名
    const publicAccounts = accounts.map((a) => ({ username: a.username, token: syncToken ? a.token : "" }));
    const publicData: DuckData = {
      version: this.data.version,
      config: { ...rest, syncToken, accounts: publicAccounts },
      addresses: this.data.addresses,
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
    // 本机镜像每次都写：切换当前账号不会改变上面的 json
    const sessions: Record<string, string> = {};
    for (const a of accounts) if (a.sessionToken) sessions[a.username] = a.sessionToken;
    const local = {
      addresses: this.data.addresses,
      accounts: syncToken ? [] : accounts.map((a) => ({ username: a.username, token: a.token })),
      active: this.activeUsername,
      sessions,
    };
    try {
      localStorage.setItem(LOCAL_MIRROR_KEY, JSON.stringify(local));
    } catch (e) {
      console.error("localStorage save failed:", e);
    }
  }

  private lastPersistedJson = "";

  get config(): DuckConfig {
    return this.data.config;
  }

  get addresses(): DuckAddress[] {
    return this.data.addresses;
  }

  get accounts(): DuckAccount[] {
    return this.data.config.accounts;
  }

  /** 当前账号；只有一个账号时就是它 */
  get activeAccount(): DuckAccount | undefined {
    const list = this.data.config.accounts;
    return list.find((a) => a.username === this.activeUsername) ?? (list.length === 1 ? list[0] : undefined);
  }

  /** 某条别名所属的账号 */
  accountOf(username?: string): DuckAccount | undefined {
    return this.data.config.accounts.find((a) => a.username === username);
  }

  /** 某个账号下的别名。没有归属的记录（旧数据、外部脚本写入）在所有账号下都可见 */
  addressesOf(username: string): DuckAddress[] {
    return this.data.addresses.filter((r) => !r.username || r.username === username);
  }

  /** 切换当前账号（只影响本机） */
  async setActive(username: string): Promise<void> {
    this.activeUsername = username;
    await this.persist();
  }

  /** 登录成功：把这个账号加入列表（已有则更新），并设为当前账号 */
  upsertAccount(username: string, token: string, sessionToken = ""): Promise<void> {
    this.activeUsername = username;
    return this.update((d) => {
      d.config.accounts = [
        { username, token, sessionToken },
        ...d.config.accounts.filter((a) => a.username !== username),
      ];
    });
  }

  /** 移除账号：只动账号列表，别名记录保留，重新登录后恢复显示 */
  removeAccount(username: string): Promise<void> {
    return this.update((d) => {
      d.config.accounts = d.config.accounts.filter((a) => a.username !== username);
      if (this.activeUsername === username) this.activeUsername = d.config.accounts[0]?.username ?? "";
    });
  }

  /** 应用一次修改并持久化（含防抖镜像同步由调用方负责） */
  async update(mutator: (data: DuckData) => void): Promise<void> {
    mutator(this.data);
    this.data.addresses = pruneTombstones(this.data.addresses);
    await this.persist();
  }

  addAddress(value: string, source: DuckAddress["source"] = "generate", notes = "", tags: string[] = []): DuckAddress {
    const rec: DuckAddress = {
      value,
      timestamp: now(),
      lastModified: now(),
      notes,
      tags,
      username: this.activeAccount?.username || "",
      source,
    };
    this.update((d) => {
      d.addresses = [rec, ...d.addresses.filter((a) => a.value.toLowerCase() !== value.toLowerCase())];
    });
    return rec;
  }

  patchAddress(value: string, patch: Partial<DuckAddress>): void {
    const t = now();
    this.update((d) => {
      d.addresses = d.addresses.map((a) =>
        a.value.toLowerCase() === value.toLowerCase() ? { ...a, ...patch, lastModified: t } : a
      );
    });
  }

  deleteAddress(value: string): void {
    const t = now();
    this.update((d) => {
      d.addresses = d.addresses.map((a) =>
        a.value.toLowerCase() === value.toLowerCase() ? { ...a, deleted: true, lastModified: t } : a
      );
    });
  }

  restoreAddress(value: string): void {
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

  purgeAddress(value: string): void {
    this.update((d) => {
      d.addresses = d.addresses.filter((a) => a.value.toLowerCase() !== value.toLowerCase());
    });
  }

  find(value: string): DuckAddress | undefined {
    return this.data.addresses.find((a) => a.value.toLowerCase() === value.toLowerCase());
  }

  exportJson(): string {
    const { accounts, mirror } = this.data.config;
    return JSON.stringify(
      {
        app: "siyuan-private-duck",
        version: 1,
        exportedAt: new Date().toISOString(),
        // 只导出用户名，不带 Token
        config: { accounts: accounts.map((a) => a.username), mirror },
        addresses: this.data.addresses,
      },
      null,
      2
    );
  }
}
