#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { runDoctor } from "./doctor.js";
import { log } from "./nacos.js";
import { Registry } from "./registry.js";
import { registerTools } from "./tools/index.js";

const INSTRUCTIONS = [
  "本服务通过 Nacos 开放 API 访问多个 Nacos 实例（已兼容 2.x 的 v1 接口）。",
  "instance 参数传实例名；单实例可省略，多实例必填，不确定时先调用 nacos_list_servers。",
  "namespace 省略时用实例默认，public 可写 public 或留空；group 省略时用实例默认分组。",
  "排查配置：nacos_list_configs → nacos_get_config → nacos_list_config_history / nacos_get_config_history_detail。",
  "排查服务：nacos_list_services → nacos_get_service / nacos_list_service_instances。",
  "权限只有两级：只读（默认，只注册只读工具）与可写（MCP_ALLOW_WRITE=true，管理员级别，注册全部写工具并自动允许所有操作）。",
].join("\n");

async function main(): Promise<void> {
  if (process.argv[2] === "doctor") {
    await runDoctor();
    return;
  }

  const cfg = loadConfig();
  const registry = new Registry(cfg);

  const server = new McpServer({ name: "nacos", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  registerTools(server, registry, cfg);

  await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 16 * 1024 * 1024 }));
  log(
    `ready -> ${cfg.nacos.map((k) => `${k.name}:${k.url}`).join(", ")} write=${cfg.allowWrite ? "on" : "off"}`,
  );
}

main().catch((error: unknown) => {
  log("启动失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
