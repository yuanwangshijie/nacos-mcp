import type { Config, NacosEntry } from "./config.js";
import { namespaceLabel } from "./config.js";
import { NacosClient } from "./nacos.js";

export type Target = {
  instance: string;
  client: NacosClient;
  defaultNamespace: string;
  defaultGroup: string;
};

type Entry = { cfg: NacosEntry; client: NacosClient };

// 管理多个 Nacos 实例，把 instance 参数解析为目标实例
export class Registry {
  private entries: Entry[];

  constructor(config: Config) {
    this.entries = config.nacos.map((cfg) => ({
      cfg,
      client: new NacosClient({
        baseUrl: cfg.url,
        username: cfg.username,
        password: cfg.password,
        timeoutMs: config.timeoutMs,
      }),
    }));
  }

  private describe(): string {
    return this.entries.map((entry) => entry.cfg.name).join(", ");
  }

  list(): { name: string; url: string; namespace: string; group: string; auth: boolean }[] {
    return this.entries.map((entry) => ({
      name: entry.cfg.name,
      url: entry.cfg.url,
      namespace: namespaceLabel(entry.cfg.namespace),
      group: entry.cfg.group,
      auth: Boolean(entry.cfg.username),
    }));
  }

  clientOf(name: string): NacosClient {
    const entry = this.entries.find((item) => item.cfg.name === name.toLowerCase());
    if (!entry) throw new Error(`未知的 Nacos 实例 "${name}"。已配置：${this.describe()}`);
    return entry.client;
  }

  // 单实例时自动选中，多实例必须显式传 instance
  resolve(input?: string): Target {
    const raw = input?.trim().toLowerCase();
    if (!raw && this.entries.length > 1) {
      throw new Error(`存在多个 Nacos 实例，请传 instance。可选：${this.describe()}`);
    }
    const entry = raw ? this.entries.find((item) => item.cfg.name === raw) : this.entries[0];
    if (!entry) {
      throw new Error(`未知的 Nacos 实例 "${input}"。已配置：${this.describe()}`);
    }
    return {
      instance: entry.cfg.name,
      client: entry.client,
      defaultNamespace: entry.cfg.namespace ?? "",
      defaultGroup: entry.cfg.group,
    };
  }
}
