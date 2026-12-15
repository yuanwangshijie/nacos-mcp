import type { Config } from "./config.js";
import { loadConfig } from "./config.js";
import { Registry } from "./registry.js";
import { errorMessage } from "./util.js";

function line(label: string, value: string): void {
  console.log(`  ${label}: ${value}`);
}

export async function runDoctor(): Promise<void> {
  console.log("== Nacos MCP 自检 ==\n");

  let cfg: Config;
  try {
    cfg = loadConfig();
  } catch (error) {
    console.log(`✗ 配置错误：${errorMessage(error)}`);
    process.exitCode = 1;
    return;
  }

  const registry = new Registry(cfg);
  const list = registry.list();
  line("Nacos 实例", `${list.length} 个（${list.length === 1 ? "单实例自动使用" : "多实例需传 instance"}）`);
  line("写操作", cfg.allowWrite ? "开启" : "关闭");
  console.log("");

  let allOk = true;
  for (const item of list) {
    console.log(`[${item.name}] ${item.url}`);
    line("默认", `namespace=${item.namespace} group=${item.group} auth=${item.auth ? "账号密码" : "免鉴权"}`);
    const client = registry.clientOf(item.name);

    try {
      const state = await client.api<any>("/v1/console/server/state");
      line("版本", `✓ ${state?.version ?? "未知"}（auth_enabled=${state?.auth_enabled}）`);
    } catch (error) {
      allOk = false;
      line("版本", `✗ ${errorMessage(error)}`);
      console.log("");
      continue;
    }

    try {
      if (item.auth) {
        await client.login();
        line("登录", "✓ accessToken 获取成功");
      } else {
        line("登录", "跳过（未配置账号）");
      }
    } catch (error) {
      allOk = false;
      line("登录", `✗ ${errorMessage(error)}`);
      console.log("");
      continue;
    }

    try {
      const namespaces = await client.api<any>("/v1/console/namespaces");
      const data: any[] = namespaces?.data ?? [];
      line("命名空间", `✓ ${data.length} 个`);
    } catch (error) {
      allOk = false;
      line("命名空间", `✗ ${errorMessage(error)}`);
    }

    try {
      const configs = await client.api<any>("/v1/cs/configs", {
        query: { dataId: "", group: "", search: "blur", pageNo: "1", pageSize: "1" },
      });
      line("配置", `✓ ${configs?.totalCount ?? 0} 条`);
    } catch (error) {
      allOk = false;
      line("配置", `✗ ${errorMessage(error)}`);
    }

    try {
      const services = await client.api<any>("/v1/ns/catalog/services", {
        query: { pageNo: "1", pageSize: "1" },
      });
      line("服务", `✓ ${services?.count ?? 0} 个`);
    } catch (error) {
      allOk = false;
      line("服务", `✗ ${errorMessage(error)}`);
    }

    console.log("");
  }

  if (allOk) {
    console.log("自检通过，可以接入 MCP 客户端。");
  } else {
    console.log("自检未完全通过，请按上面的 ✗ 项排查。");
    process.exitCode = 1;
  }
}
