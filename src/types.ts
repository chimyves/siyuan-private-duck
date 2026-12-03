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
  avID?: string;
  docID?: string;
  blockID?: string;
  docPath?: string;
  keys?: {
    address?: string;
    notes?: string;
    tags?: string;
    status?: string;
    created?: string;
    source?: string;
  };
}

export interface DuckConfig {
  username: string;
  token: string;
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
