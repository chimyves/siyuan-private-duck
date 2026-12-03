import { Plugin } from "siyuan";
import { DuckAddress, DuckConfig, DuckData } from "./types";

const DATA_FILE = "data.json";
const LOCAL_MIRROR_KEY = "spd-local-mirror";
const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1000; // 30 天后清理墓碑

const now = () => Date.now();
const modAt = (r: DuckAddress) => r.lastModified || r.timestamp;

export const defaultConfig = (): DuckConfig => ({
  username: "",
  token: "",
  syncToken: true,
  mirror: { enabled: true },
});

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

    const cfg: DuckConfig = { ...defaultConfig(), ...(synced.config || {}) };
    // syncToken=false 时 token 只存在本地
    if (!cfg.syncToken && mirror.token !== undefined) cfg.token = mirror.token || cfg.token;
    this.data.config = cfg;
    this.data.addresses = pruneTombstones(
      mergeRecords(mirror.addresses || [], synced.addresses || [])
    );
    await this.persist();
  }

  /** 写入 petal 同步文件 + 本地镜像（内容无变化时跳过，避免同步回写循环） */
  async persist(): Promise<void> {
    const { token, syncToken, ...rest } = this.data.config;
    const publicData: DuckData = {
      version: this.data.version,
      config: { ...rest, syncToken, token: syncToken ? token : "" },
      addresses: this.data.addresses,
    };
    const json = JSON.stringify(publicData);
    if (json === this.lastPersistedJson) {
      return;
    }
    this.lastPersistedJson = json;
    try {
      await this.plugin.saveData(DATA_FILE, publicData);
    } catch (e) {
      console.error("saveData failed:", e);
    }
    const local = {
      addresses: this.data.addresses,
      token: syncToken ? "" : token,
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
      username: this.config.username,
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
    const { username, mirror } = this.data.config;
    return JSON.stringify(
      {
        app: "siyuan-private-duck",
        version: 1,
        exportedAt: new Date().toISOString(),
        config: { username, mirror },
        addresses: this.data.addresses,
      },
      null,
      2
    );
  }
}
