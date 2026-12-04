export interface DuckAddress {
  /** 完整别名，如 xxx@duck.com */
  value: string;
  /** 创建时间戳（毫秒） */
  timestamp: number;
  /** 最后修改时间戳（毫秒），合并策略依据 */
  lastModified: number;
  notes?: string;
  tags?: string[];
  /** 服务端启停状态，未知为 undefined */
  active?: boolean;
  /** 所属 Duck 账号用户名 */
  username?: string;
  /** 记录来源 */
  source?: "generate" | "import" | "login";
  /** 本地删除标记（墓碑），30 天后清理 */
  deleted?: boolean;
}

export interface MirrorConfig {
  enabled: boolean;
  /** 镜像专用笔记本（和用户的其他笔记本平级） */
  notebook?: string;
  avID?: string;
  docID?: string;
  blockID?: string;
  docPath?: string;
  keys?: {
    address?: string;
    account?: string;
    notes?: string;
    tags?: string;
    status?: string;
    created?: string;
    source?: string;
  };
}

/** 一个已登录的 DuckDuckGo Email Protection 账号 */
export interface DuckAccount {
  /** Duck 用户名，即 xxx@duck.com 里的 xxx */
  username: string;
  /** 长效 access_token（dashboard 的 user.access_token），生成/启停别名用它 */
  token: string;
  /** /auth/login 的会话 Token（30 分钟 JWT），只用于读取 dashboard 统计；只存本机 */
  sessionToken?: string;
}

export interface DuckConfig {
  /** 已登录的账号。当前用哪个账号是本机的界面状态，不写在这里（见 DuckStore.activeUsername） */
  accounts: DuckAccount[];
  /** token 是否随 petal 数据同步到其他设备 */
  syncToken: boolean;
  mirror: MirrorConfig;
}

export interface DuckData {
  version: number;
  config: DuckConfig;
  addresses: DuckAddress[];
}

export interface DashboardStats {
  username?: string;
  /** 服务端返回的统计数值项，键名原样保留（字段名没有公开文档） */
  counts: Record<string, number>;
}
