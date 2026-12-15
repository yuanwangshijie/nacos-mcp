import process from "node:process";

export type NacosEntry = {
  name: string;
  url: string;
  username?: string;
  password?: string;
  namespace?: string;
  group: string;
};

export type Config = {
  nacos: NacosEntry[];
  allowWrite: boolean;
  maxListItems: number;
  timeoutMs: number;
};

const DEFAULT_GROUP = "DEFAULT_GROUP";

// 环境变量名大小写不敏感，兼容 Linux 上写小写的情况
function env(key: string): string | undefined {
  const direct = process.env[key] ?? process.env[key.toUpperCase()];
  if (direct !== undefined && direct.trim() !== "") return direct.trim();

  const target = key.toUpperCase();
  for (const [name, value] of Object.entries(process.env)) {
    if (name.toUpperCase() !== target || value === undefined) continue;
    const trimmed = value.trim();
    if (trimmed !== "") return trimmed;
  }
  return undefined;
}

function num(key: string, fallback: number): number {
  const value = env(key);
  const parsed = value === undefined ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(key: string, fallback = false): boolean {
  const value = env(key)?.toLowerCase();
  if (value === undefined) return fallback;
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

// public 在 v1 API 里用空串表示
export function normalizeNamespace(value?: string): string {
  const raw = (value ?? "").trim();
  if (!raw || raw.toLowerCase() === "public") return "";
  return raw;
}

function displayNamespace(value?: string): string {
  return value && value.trim() !== "" ? value.trim() : "public";
}

// NACOS_<名称>_URL / _USERNAME / _PASSWORD / _NAMESPACE / _GROUP
const KEY_SUFFIXES = ["_URL", "_USERNAME", "_PASSWORD", "_NAMESPACE", "_GROUP"];
const ENV_PREFIX = "NACOS_";

function toName(raw: string): string {
  return /^\d+$/.test(raw) ? `nacos${raw}` : raw.toLowerCase();
}

function namedFromEnv(): NacosEntry[] {
  const rawNames = new Set<string>();
  for (const key of Object.keys(process.env)) {
    const upperKey = key.toUpperCase();
    if (!upperKey.startsWith(ENV_PREFIX)) continue;
    const rest = upperKey.slice(ENV_PREFIX.length);
    const suffix = KEY_SUFFIXES.find((item) => rest.endsWith(item));
    if (!suffix) continue;
    const raw = rest.slice(0, -suffix.length);
    if (raw) rawNames.add(raw);
  }

  return [...rawNames].sort().map((raw) => {
    const url = env(`${ENV_PREFIX}${raw}_URL`);
    if (!url) {
      throw new Error(`NACOS_${raw}_* 缺少 NACOS_${raw}_URL`);
    }
    return {
      name: toName(raw),
      url: normalizeUrl(url),
      username: env(`${ENV_PREFIX}${raw}_USERNAME`),
      password: env(`${ENV_PREFIX}${raw}_PASSWORD`),
      namespace: normalizeNamespace(env(`${ENV_PREFIX}${raw}_NAMESPACE`)),
      group: env(`${ENV_PREFIX}${raw}_GROUP`) ?? DEFAULT_GROUP,
    };
  });
}

function singleFromEnv(): NacosEntry | undefined {
  const url = env("NACOS_URL");
  if (!url) return undefined;
  return {
    name: env("NACOS_NAME") ?? "default",
    url: normalizeUrl(url),
    username: env("NACOS_USERNAME"),
    password: env("NACOS_PASSWORD"),
    namespace: normalizeNamespace(env("NACOS_NAMESPACE")),
    group: env("NACOS_GROUP") ?? DEFAULT_GROUP,
  };
}

function assertValid(entries: NacosEntry[]): void {
  const names = new Set<string>();
  for (const entry of entries) {
    if (names.has(entry.name)) throw new Error(`Nacos 实例名重复：${entry.name}`);
    names.add(entry.name);
    if (!/^https?:\/\//i.test(entry.url)) {
      throw new Error(`Nacos "${entry.name}" 的 URL 必须以 http:// 或 https:// 开头`);
    }
    // 允许免鉴权实例只配 URL；只配一半凭据视为配置错误
    if (Boolean(entry.username) !== Boolean(entry.password)) {
      throw new Error(
        `Nacos "${entry.name}" 凭据不完整：需要同时设置 _USERNAME 与 _PASSWORD；免鉴权实例则两者都不设`,
      );
    }
  }
}

export function loadConfig(): Config {
  let entries = namedFromEnv();

  if (entries.length === 0) {
    const single = singleFromEnv();
    if (!single) {
      throw new Error(
        "缺少配置：按 NACOS_<名称>_URL / _USERNAME / _PASSWORD 设置，如 NACOS_TEST_URL=http://host:8848/nacos",
      );
    }
    entries = [single];
  }

  assertValid(entries);

  return {
    nacos: entries,
    allowWrite: bool("MCP_ALLOW_WRITE"),
    maxListItems: num("MCP_MAX_LIST_ITEMS", 50),
    timeoutMs: num("MCP_TIMEOUT_MS", 20000),
  };
}

export function namespaceLabel(value?: string): string {
  return displayNamespace(value);
}
