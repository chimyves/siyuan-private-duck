import { fetchSyncPost } from "siyuan";
import { DashboardStats } from "./types";

/** SiYuan 内核通用响应 */
interface KernelResponse<T = any> {
  code: number;
  msg: string;
  data: T;
}

async function post<T = any>(url: string, data: any): Promise<KernelResponse<T>> {
  const res: any = await fetchSyncPost(url, data);
  return (res || { code: -1, msg: "empty response", data: null }) as KernelResponse<T>;
}

/**
 * 通过思源内核转发代理发起 HTTP 请求（规避渲染进程 CORS）。
 * 兼容新旧内核：headers 为单键值对象数组。
 */
async function forward(url: string, opts: {
  method?: string;
  headers?: Record<string, string>;
  payload?: any;
  timeout?: number;
} = {}): Promise<{ status: number; body: any; raw: string }> {
  const headers = Object.entries(opts.headers || {}).map(([k, v]) => ({ [k]: v }));
  const req: any = {
    url,
    method: (opts.method || "GET").toUpperCase(),
    timeout: opts.timeout || 15000,
    headers,
  };
  if (opts.payload !== undefined) {
    req.contentType = "application/json";
    req.payload = opts.payload;
  }
  const res = await post("/api/network/forwardProxy", req);
  if (res.code !== 0) {
    throw new Error(res.msg || "kernel forward proxy failed");
  }
  const d = res.data || {};
  let body: any = null;
  try {
    body = JSON.parse(d.body);
  } catch {
    body = d.body;
  }
  return { status: d.status || 0, body, raw: d.body || "" };
}

const DDG = "https://quack.duckduckgo.com/api";
// 与 Qwacky 一致带浏览器 UA（请求经内核转发，否则是 Go 客户端的默认 UA）
const baseHeaders = {
  accept: "application/json",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36",
};

export class DuckApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function mapStatusError(status: number, fallback: string): DuckApiError {
  if (status === 401) return new DuckApiError("token 已失效，请重新登录", 401);
  if (status === 403) return new DuckApiError("DuckDuckGo 拒绝了请求（可能被限流），请稍后再试", 403);
  if (status === 404) return new DuckApiError("该地址不存在或不属于此账号", 404);
  if (status === 429) return new DuckApiError("请求过于频繁，被 DuckDuckGo 限流", 429);
  return new DuckApiError(fallback, status);
}

export class DuckClient {
  token: string;

  constructor(token: string) {
    this.token = token;
  }

  private authHeaders(extra: Record<string, string> = {}) {
    return { ...baseHeaders, authorization: `Bearer ${this.token}`, ...extra };
  }

  /** 生成一个新私有别名 */
  async generate(): Promise<string> {
    const r = await forward(`${DDG}/email/addresses`, {
      method: "POST",
      headers: this.authHeaders({ "content-type": "application/json" }),
      payload: {},
    });
    if (r.status !== 200) throw mapStatusError(r.status, `生成失败（HTTP ${r.status}）`);
    const address = r.body?.address;
    if (!address) throw new DuckApiError("响应中没有 address 字段", r.status);
    return `${address}@duck.com`;
  }

  /** 获取 dashboard：用户信息 + 统计。只认 /auth/login 的会话 Token（30 分钟 JWT），返回长效 access_token */
  async dashboard(): Promise<{ stats: DashboardStats; accessToken?: string }> {
    const r = await forward(`${DDG}/email/dashboard`, { headers: this.authHeaders() });
    if (r.status !== 200) throw mapStatusError(r.status, `获取账户信息失败（HTTP ${r.status}）`);
    const s = r.body?.stats || {};
    // 统计字段名没有公开文档、也没能实测：数值项原样留下，认识的键在界面上换成本地化标签
    const counts: Record<string, number> = {};
    for (const [k, v] of Object.entries(s)) {
      if (typeof v === "number") counts[k] = v;
    }
    const stats: DashboardStats = { username: r.body?.user?.username, counts };
    return { stats, accessToken: r.body?.user?.access_token };
  }

  /** 用一次无副作用的查询核实长效 access_token 是否可用（dashboard 只认会话 Token） */
  async probe(): Promise<boolean> {
    const r = await forward(`${DDG}/email/addresses?address=duck-manage-probe@duck.com`, { headers: this.authHeaders() });
    if (r.status === 401) return false;
    if (r.status === 200 || r.status === 404) return true;
    throw mapStatusError(r.status, `校验 Token 失败（HTTP ${r.status}）`);
  }

  /** 查询单个别名启用状态 */
  async getStatus(address: string): Promise<boolean> {
    const url = `${DDG}/email/addresses?address=${encodeURIComponent(address)}`;
    const r = await forward(url, { headers: this.authHeaders() });
    if (r.status !== 200) throw mapStatusError(r.status, `查询状态失败（HTTP ${r.status}）`);
    return !!r.body?.active;
  }

  /** 启用/停用单个别名 */
  async setStatus(address: string, active: boolean): Promise<boolean> {
    const url = `${DDG}/email/addresses?address=${encodeURIComponent(address)}&active=${active}`;
    const r = await forward(url, { method: "PUT", headers: this.authHeaders() });
    if (r.status !== 200) throw mapStatusError(r.status, `更新状态失败（HTTP ${r.status}）`);
    return !!r.body?.active;
  }

  /** 让 DDG 发送登录验证码邮件 */
  static async requestLoginLink(username: string): Promise<void> {
    const r = await forward(`${DDG}/auth/loginlink?user=${encodeURIComponent(username)}`, { headers: baseHeaders });
    if (r.status !== 200) throw mapStatusError(r.status, "发送验证码失败，请检查用户名");
  }

  /** 用验证码登录，返回长效 access_token */
  static async login(username: string, otp: string): Promise<string> {
    // encodeURIComponent 会把空格编码为 %20、+ 编码为 %2B，服务端解码后还原为原始输入
    const url = `${DDG}/auth/login?user=${encodeURIComponent(username)}&otp=${encodeURIComponent(otp.trim())}`;
    const r = await forward(url, { headers: baseHeaders });
    const token = r.status === 200 ? r.body?.token : undefined;
    if (token) return token;
    // 实测（2026-12-04）：验证码不对或过期时返回 401 {"error":"invalid_login_credentials"}，
    // 这里的 401 不是“token 失效”，不能套用 mapStatusError
    throw new DuckApiError(
      r.status === 429
        ? "请求过于频繁，被 DuckDuckGo 限流，请稍后再试"
        : r.status === 401 || r.status === 200
          ? "验证码不对或已过期：请对照最新一封邮件里的 4 个英文单词重新填写"
          : `登录失败（HTTP ${r.status}）`,
      r.status,
    );
  }
}
