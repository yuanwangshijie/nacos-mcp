export function log(...args: unknown[]): void {
  // stdio 模式下 stdout 属于协议通道，日志一律走 stderr
  console.error("[nacos-mcp]", ...args);
}

export class NacosError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "NacosError";
  }
}

export type NacosClientOptions = {
  baseUrl: string;
  username?: string;
  password?: string;
  timeoutMs: number;
};

export type RequestOptions = {
  method?: string;
  query?: Record<string, string | undefined>;
  form?: Record<string, string | undefined>;
};

export class NacosClient {
  private accessToken?: string;
  private tokenExpiresAt = 0;
  private loginPromise?: Promise<void>;

  constructor(private readonly options: NacosClientOptions) {}

  get baseUrl(): string {
    return this.options.baseUrl;
  }

  private get hasCredentials(): boolean {
    return Boolean(this.options.username && this.options.password);
  }

  private async fetchRaw(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${this.options.baseUrl}${path}`, {
      ...init,
      headers: {
        accept: "application/json, text/plain, */*",
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: AbortSignal.timeout(this.options.timeoutMs),
    });
  }

  // Nacos 用 /v1/auth/login 换 accessToken，后续以 query 参数携带
  async login(): Promise<void> {
    if (!this.hasCredentials) return;
    if (this.accessToken && Date.now() < this.tokenExpiresAt) return;
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = this.doLogin().finally(() => {
      this.loginPromise = undefined;
    });
    return this.loginPromise;
  }

  private async doLogin(): Promise<void> {
    const res = await this.fetchRaw("/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username: this.options.username ?? "",
        password: this.options.password ?? "",
      }),
    });
    const raw = await res.text();
    const body = parseBody(raw);
    if (!res.ok || !body || typeof body !== "object" || !body.accessToken) {
      throw new NacosError(this.errorText(res.status, body, "/v1/auth/login"), res.status);
    }
    const ttl = Number(body.tokenTtl ?? 18000);
    this.accessToken = body.accessToken;
    // 提前 60 秒过期，避免边界失效
    this.tokenExpiresAt = Date.now() + Math.max(ttl * 1000 - 60_000, 30_000);
  }

  private errorText(status: number, body: any, path: string): string {
    const message =
      (body && typeof body === "object" && (body.message || body.error)) ||
      (typeof body === "string" ? body.replace(/\s+/g, " ").slice(0, 300) : "");
    if (status === 403 || status === 401) {
      const hint = this.hasCredentials
        ? "请检查用户名/密码或账号权限"
        : "该实例开启了鉴权，请配置 _USERNAME 与 _PASSWORD";
      return `Nacos 认证失败 (HTTP ${status}) ${path}：${message || "无权限"}（${hint}）`;
    }
    if (status === 404) {
      return `资源不存在 (HTTP 404) ${path}${message ? `：${message}` : ""}`;
    }
    return `Nacos 请求失败 (HTTP ${status}) ${path}${message ? `：${message}` : ""}`;
  }

  private async doRequest(path: string, options: RequestOptions): Promise<Response> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) search.set(key, value);
    }
    if (this.accessToken) search.set("accessToken", this.accessToken);
    const query = search.toString();

    const init: RequestInit = { method: options.method ?? "GET" };
    if (options.form) {
      const form = new URLSearchParams();
      for (const [key, value] of Object.entries(options.form)) {
        if (value !== undefined) form.set(key, value);
      }
      init.headers = { "content-type": "application/x-www-form-urlencoded" };
      init.body = form;
    }
    return this.fetchRaw(`${path}${query ? `?${query}` : ""}`, init);
  }

  // 调用 Nacos v1/v2 HTTP API，鉴权失效时自动重登一次
  async api<T = any>(path: string, options: RequestOptions = {}): Promise<T> {
    await this.login();

    let res = await this.doRequest(path, options);
    if ((res.status === 401 || res.status === 403) && this.hasCredentials) {
      log("accessToken 失效或被拒绝，重新登录");
      this.accessToken = undefined;
      this.tokenExpiresAt = 0;
      await this.login();
      res = await this.doRequest(path, options);
    }

    const raw = await res.text();
    const body = parseBody(raw);
    if (!res.ok) {
      throw new NacosError(this.errorText(res.status, body, path), res.status);
    }
    // 部分接口以 HTTP 200 + {code,message} 返回业务错误
    if (body && typeof body === "object" && typeof body.code === "number" && body.code !== 200) {
      const message = body.message || `业务错误 code=${body.code}`;
      throw new NacosError(`Nacos 返回错误 ${path}：${message}`, res.status);
    }
    return body as T;
  }

  // 获取原始文本（不 trim），用于配置文件内容
  async text(path: string, options: RequestOptions = {}): Promise<string> {
    await this.login();
    let res = await this.doRequest(path, options);
    if ((res.status === 401 || res.status === 403) && this.hasCredentials) {
      this.accessToken = undefined;
      this.tokenExpiresAt = 0;
      await this.login();
      res = await this.doRequest(path, options);
    }
    const raw = await res.text();
    if (!res.ok) {
      throw new NacosError(this.errorText(res.status, parseBody(raw), path), res.status);
    }
    return raw;
  }
}

function parseBody(raw: string): any {
  const value = raw.trim();
  if (!value) return "";
  if (value.startsWith("{") || value.startsWith("[")) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}
