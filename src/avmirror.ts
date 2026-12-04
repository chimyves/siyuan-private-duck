import { fetchSyncPost, showMessage } from "siyuan";
import { DuckAddress, MirrorConfig } from "./types";

async function post<T = any>(url: string, data: any): Promise<T> {
  const res: any = await fetchSyncPost(url, data);
  if (res && res.code !== 0) throw new Error(res.msg || `kernel error ${res.code}`);
  return res?.data as T;
}

/** 生成思源节点 ID：14 位时间戳 + '-' + 7 位随机 */
export function genNodeID(): string {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let rand = "";
  for (let i = 0; i < 7; i++) rand += chars[Math.floor(Math.random() * chars.length)];
  return `${ts}-${rand}`;
}

const COL_DEFS: Array<{ name: string; type: string; field: "account" | "notes" | "tags" | "status" | "created" | "source" }> = [
  { name: "账号", type: "text", field: "account" },
  { name: "备注", type: "text", field: "notes" },
  { name: "标签", type: "mSelect", field: "tags" },
  { name: "状态", type: "select", field: "status" },
  { name: "创建时间", type: "date", field: "created" },
  { name: "来源", type: "text", field: "source" },
];

const STATUS_ACTIVE = "启用";
const STATUS_INACTIVE = "停用";

/** 镜像放在插件自己的笔记本里，和用户的其他笔记本（工作、知识…）平级 */
const MIRROR_NOTEBOOK = "🦆 Duck";
const MIRROR_DOC_TITLE = "🦆 Duck 地址管理";
const MIRROR_DOC_PATH = `/${MIRROR_DOC_TITLE}`;

export class AvMirror {
  private plugin: any;
  private syncing = false;
  private pending = false;
  private timer: any = null;
  readonly debounceMs = 5000;

  constructor(plugin: any) {
    this.plugin = plugin;
  }

  private get mirror(): MirrorConfig {
    return this.plugin.store.config.mirror;
  }

  /** 数据变更后调用：防抖触发同步 */
  schedule(): void {
    if (!this.mirror.enabled) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), this.debounceMs);
  }

  private cellValue(row: any, keyID?: string): any {
    if (!keyID) return undefined;
    const cell = (row.cells || []).find((c: any) => c.value?.keyID === keyID);
    return cell?.value;
  }

  private textOf(v: any): string {
    return v?.text?.content ?? "";
  }

  /** 别名值存于主键（block 类型列），detached 行读 block.content */
  private addressOf(row: any): string {
    const v = this.cellValue(row, this.mirror.keys?.address);
    if (!v) return "";
    return v.type === "block" ? (v.block?.content ?? "") : this.textOf(v);
  }

  /** 确保镜像数据库存在并嵌入文档，返回渲染结果（供 sync 复用，避免二次渲染） */
  async ensure(): Promise<any | null> {
    const m = this.mirror;
    try {
      if (m.avID && m.docID) {
        const notebook = await this.ensureNotebook();
        if (!notebook) throw new Error("没有可用的镜像笔记本");
        const box = await this.notebookOfDoc(m.docID);
        if (!box) throw new Error("镜像文档不存在");
        if (box !== notebook) {
          // 旧布局（或用户把文档挪走了）：放回镜像笔记本的根目录
          await post("/api/filetree/moveDocsByID", { fromIDs: [m.docID], toID: notebook });
          m.docPath = MIRROR_DOC_PATH;
          await this.plugin.store.persist();
          showMessage("数据库镜像已移到「🦆 Duck」笔记本");
        } else if (m.docPath !== MIRROR_DOC_PATH) {
          // 位置没变但记录的是旧路径（0.3.x 的文件夹布局）：纠正记录
          m.docPath = MIRROR_DOC_PATH;
          await this.plugin.store.persist();
        }
        // 早期用 data-node-type 插入的是 html 块，编辑器不会渲染成数据库；纠正成原生 av 块
        await this.ensureCarrier();
        const rendered = await this.renderAv(m.avID, m.blockID);
        if (rendered) {
          await this.ensureKeys(rendered);
          return rendered;
        }
      }
    } catch (e) {
      console.warn("mirror ensure failed, recreating:", e);
    }
    const created = await this.create();
    if (!created) return null;
    const rendered = await this.renderAv(this.mirror.avID!, this.mirror.blockID);
    if (rendered) await this.ensureKeys(rendered);
    return rendered;
  }

  private async renderAv(avID: string, blockID?: string): Promise<any> {
    try {
      const data = await post("/api/av/renderAttributeView", {
        id: avID,
        blockID: blockID || "",
        pageSize: 100000,
        createIfNotExist: false,
      });
      return data?.view ? data : null;
    } catch {
      return null;
    }
  }

  private async create(): Promise<boolean> {
    // 1. 镜像专用笔记本（和用户的其他笔记本平级）
    const notebook = await this.ensureNotebook();
    if (!notebook) {
      showMessage("没有可用的镜像笔记本，无法创建数据库");
      return false;
    }
    // 2. 承载文档（已存在则按路径复用，保证部分失败后可恢复）
    const docPath = MIRROR_DOC_PATH;
    let docID: string = "";
    try {
      docID = await post<string>("/api/filetree/createDocWithMd", {
        notebook,
        path: docPath,
        markdown: "由 Private Duck 地址管家自动维护，请勿删除文档中的数据库块。\n\n",
      });
    } catch {
      docID = "";
    }
    if (!docID) {
      try {
        docID = await post<string>("/api/filetree/getDocIdByHPath", { notebook, path: docPath });
      } catch {
        docID = "";
      }
    }
    if (!docID) {
      showMessage("创建镜像文档失败，请检查笔记本状态后重试");
      return false;
    }
    // 3. 新建数据库（renderAttributeView createIfNotExist）
    const avID = genNodeID();
    const created = await post("/api/av/renderAttributeView", {
      id: avID,
      blockID: "",
      pageSize: 10,
      createIfNotExist: true,
    });
    if (!created?.view) {
      showMessage("创建数据库失败");
      return false;
    }
    // 4. 在文档中嵌入原生数据库块（data-type，不是 data-node-type，后者会变成 html 块）
    const blockID = await this.insertCarrier(docID, avID);
    if (!blockID) {
      showMessage("在镜像文档里插入数据库块失败");
      return false;
    }
    // 5. 初始化列
    const keys: MirrorConfig["keys"] = {};
    for (const def of COL_DEFS) {
      const keyID = genNodeID();
      await post("/api/av/addAttributeViewKey", {
        avID,
        keyID,
        keyName: def.name,
        keyType: def.type,
        keyIcon: "",
        previousKeyID: "",
      });
      keys[def.field] = keyID;
    }
    const cfg = this.plugin.store.config;
    // 原地更新：sync() 在 ensure() 之前就取了这个对象的引用，替换成新对象会让它读到旧的 keys
    cfg.mirror.enabled = true;
    cfg.mirror.notebook = notebook;
    cfg.mirror.avID = avID;
    cfg.mirror.docID = docID;
    cfg.mirror.blockID = blockID;
    cfg.mirror.docPath = docPath;
    cfg.mirror.keys = keys;
    await this.plugin.store.persist();
    showMessage("已创建思源数据库镜像（🦆 Duck 笔记本）");
    return true;
  }

  /** 文档所在笔记本 */
  private async notebookOfDoc(docID: string): Promise<string> {
    try {
      const rows = await post<any[]>("/api/query/sql", {
        stmt: `SELECT box FROM blocks WHERE id = '${docID.replace(/'/g, "''")}'`,
      });
      return rows?.[0]?.box || "";
    } catch {
      return "";
    }
  }

  /** 镜像专用笔记本：和用户的其他笔记本平级；已存在就复用，否则新建 */
  private async ensureNotebook(): Promise<string> {
    const m = this.mirror;
    let list: any[] = [];
    try {
      const nb = await post<any>("/api/notebook/lsNotebooks", {});
      list = nb?.notebooks || [];
    } catch {
      /* 读不到就往下走，尝试新建 */
    }
    const stored = m.notebook ? list.find((n: any) => n.id === m.notebook) : undefined;
    if (stored) {
      if (stored.closed) {
        try {
          await post("/api/notebook/openNotebook", { notebook: stored.id });
        } catch {
          /* 打不开也先用它 */
        }
      }
      return stored.id;
    }
    const byName = list.find((n: any) => n.name === MIRROR_NOTEBOOK);
    if (byName) {
      m.notebook = byName.id;
      await this.plugin.store.persist();
      if (byName.closed) {
        try {
          await post("/api/notebook/openNotebook", { notebook: byName.id });
        } catch {
          /* 打不开也先用它 */
        }
      }
      return byName.id;
    }
    try {
      const created = await post<any>("/api/notebook/createNotebook", { name: MIRROR_NOTEBOOK });
      const id = created?.notebook?.id || "";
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
  private async insertCarrier(docID: string, avID: string): Promise<string> {
    const res = await post<any[]>("/api/block/insertBlock", {
      dataType: "dom",
      parentID: docID,
      data: `<div data-type="NodeAttributeView" data-av-id="${avID}"></div>`,
    });
    const id = res?.[0]?.doOperations?.[0]?.id || "";
    return id || (await this.avBlockOf(docID));
  }

  /** 早期版本插入的 html 块不会被编辑器渲染成数据库：换成原生 av 块 */
  private async ensureCarrier(): Promise<void> {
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
          /* 已经不在了 */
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
        /* 已经不在了 */
      }
    }
    const blockID = await this.insertCarrier(m.docID, m.avID);
    if (!blockID) throw new Error("无法在镜像文档里插入数据库块");
    m.blockID = blockID;
    await this.plugin.store.persist();
  }

  private async carrierType(blockID: string): Promise<string> {
    try {
      const rows = await post<any[]>("/api/query/sql", {
        stmt: `SELECT type FROM blocks WHERE id = '${blockID.replace(/'/g, "''")}'`,
      });
      return rows?.[0]?.type || "";
    } catch {
      return "";
    }
  }

  private async avBlockOf(docID: string): Promise<string> {
    try {
      const rows = await post<any[]>("/api/query/sql", {
        stmt: `SELECT id FROM blocks WHERE root_id = '${docID.replace(/'/g, "''")}' AND type = 'av' ORDER BY created DESC LIMIT 1`,
      });
      return rows?.[0]?.id || "";
    } catch {
      return "";
    }
  }

  /** 确保列存在（换设备/数据恢复后 keyID 可能丢失，按列名补齐；同时记录主键列 ID） */
  private async ensureKeys(rendered: any): Promise<void> {
    const m = this.mirror;
    const columns = rendered.view?.columns || [];
    let dirty = false;
    // 主键（block 类型）即别名值列
    if (!m.keys?.address) {
      const pk = columns.find((c: any) => c.type === "block");
      if (pk) {
        m.keys = m.keys || {};
        m.keys.address = pk.id;
        dirty = true;
      }
    }
    for (const def of COL_DEFS) {
      if (m.keys?.[def.field]) continue;
      const found = columns.find((c: any) => c.name === def.name);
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
          previousKeyID: "",
        });
        m.keys = m.keys || {};
        m.keys[def.field] = keyID;
        dirty = true;
      }
    }
    if (dirty) await this.plugin.store.persist();
  }

  /** 全量比对同步：新增行/更新单元格/删除已删除行；不触碰用户手动添加的行和列 */
  async sync(): Promise<void> {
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

      const rows: any[] = rendered.view?.rows || [];
      const byValue = new Map<string, any>();
      for (const row of rows) {
        const addr = this.addressOf(row);
        if (addr) byValue.set(addr.toLowerCase(), row);
      }

      const live = this.plugin.store.addresses.filter((a: DuckAddress) => !a.deleted);
      const deletedValues = new Set(
        this.plugin.store.addresses.filter((a: DuckAddress) => a.deleted).map((a: DuckAddress) => a.value.toLowerCase())
      );

      // 删除：库中存在但真源已标记删除
      const toRemove: string[] = [];
      for (const [value, row] of byValue) {
        if (deletedValues.has(value)) toRemove.push(row.id);
      }
      if (toRemove.length) {
        await post("/api/av/removeAttributeViewBlocks", { avID: m.avID, srcIDs: toRemove });
        for (const [value, row] of [...byValue]) {
          if (toRemove.includes(row.id)) byValue.delete(value);
        }
      }

      // 新增：真源有而库中没有
      const missing = live.filter((a) => !byValue.has(a.value.toLowerCase()));
      for (const a of missing) {
        const itemID = genNodeID();
        await post("/api/av/addAttributeViewBlocks", {
          avID: m.avID,
          blockID: m.blockID || "",
          srcs: [{ id: itemID, itemID, isDetached: true, content: a.value }],
          previousID: "",
        });
        await this.writeCells(m, itemID, a);
      }

      // 更新：已存在但字段有变化
      for (const a of live) {
        const row = byValue.get(a.value.toLowerCase());
        if (!row) continue;
        await this.updateIfNeeded(m, row, a);
      }
    } catch (e: any) {
      console.error("av mirror sync failed:", e);
      showMessage(`数据库镜像同步失败：${e?.message || e}`);
    } finally {
      this.syncing = false;
      if (this.pending) {
        this.pending = false;
        this.schedule();
      }
    }
  }

  private async writeCells(m: MirrorConfig, itemID: string, a: DuckAddress): Promise<void> {
    // 别名值已由 addAttributeViewBlocks 的 content 写入主键，这里只写其余列
    await this.setCell(m, itemID, "account", { type: "text", text: { content: a.username || "" } });
    await this.setCell(m, itemID, "notes", { type: "text", text: { content: a.notes || "" } });
    await this.setCell(m, itemID, "tags", {
      type: "mSelect",
      mSelect: (a.tags || []).map((t, i) => ({ content: t, color: String((i % 17) + 1) })),
    });
    await this.setCell(m, itemID, "status", {
      type: "select",
      mSelect: [{ content: a.active === false ? STATUS_INACTIVE : STATUS_ACTIVE, color: a.active === false ? "2" : "1" }],
    });
    await this.setCell(m, itemID, "created", { type: "date", date: { content: a.timestamp, isNotEmpty: true } });
    await this.setCell(m, itemID, "source", { type: "text", text: { content: a.source || "generate" } });
  }

  private async setCell(m: MirrorConfig, itemID: string, field: string, value: any): Promise<void> {
    const keyID = m.keys?.[field];
    if (!keyID) return;
    const params: any = { avID: m.avID, keyID, value };
    // 兼容新旧内核参数名
    params.itemID = itemID;
    params.rowID = itemID;
    await post("/api/av/setAttributeViewBlockAttr", params);
  }

  private async updateIfNeeded(m: MirrorConfig, row: any, a: DuckAddress): Promise<void> {
    // 三个文本列：账号、备注、来源
    const texts = { account: a.username || "", notes: a.notes || "", source: a.source || "generate" };
    for (const field of ["account", "notes", "source"] as const) {
      if (this.textOf(this.cellValue(row, m.keys?.[field])) !== texts[field]) {
        await this.setCell(m, row.id, field, { type: "text", text: { content: texts[field] } });
      }
    }
    const tagsV = this.cellValue(row, m.keys?.tags);
    const existingTags = (tagsV?.mSelect || []).map((o: any) => o.content).sort();
    const wantTags = [...(a.tags || [])].sort();
    if (JSON.stringify(existingTags) !== JSON.stringify(wantTags)) {
      await this.setCell(m, row.id, "tags", {
        type: "mSelect",
        mSelect: (a.tags || []).map((t, i) => ({ content: t, color: String((i % 17) + 1) })),
      });
    }
    const statusV = this.cellValue(row, m.keys?.status);
    const statusText = (statusV?.mSelect || [])[0]?.content;
    const wantStatus = a.active === false ? STATUS_INACTIVE : STATUS_ACTIVE;
    if (statusText !== wantStatus) {
      await this.setCell(m, row.id, "status", {
        type: "select",
        mSelect: [{ content: wantStatus, color: a.active === false ? "2" : "1" }],
      });
    }
    const createdV = this.cellValue(row, m.keys?.created);
    if (createdV?.date?.content !== a.timestamp) {
      await this.setCell(m, row.id, "created", { type: "date", date: { content: a.timestamp, isNotEmpty: true } });
    }
  }
}
