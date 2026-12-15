import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Config } from "../config.js";
import { namespaceLabel, normalizeNamespace } from "../config.js";
import type { Registry, Target } from "../registry.js";
import { errorMessage, guardWrite, json, text } from "../util.js";

const nacosParam = z
  .string()
  .optional()
  .describe("Nacos 实例名，多实例时必填；单实例可省略");
const namespaceParam = z
  .string()
  .optional()
  .describe("命名空间 ID，省略时用实例默认；public 可写 public 或留空");
const groupParam = z
  .string()
  .optional()
  .describe("分组名，省略时用实例默认（通常为 DEFAULT_GROUP）");

function nsOf(target: Target, input?: string): string {
  return normalizeNamespace(input ?? target.defaultNamespace);
}

function groupOf(target: Target, input?: string): string {
  const value = input?.trim();
  return value || target.defaultGroup;
}

function isTrue(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  return String(value).trim().toLowerCase() === "true";
}

export function registerWriteTools(server: McpServer, registry: Registry, cfg: Config): void {
  server.registerTool(
    "nacos_publish_config",
    {
      title: "发布/更新配置",
      description:
        "发布或覆盖已有配置（dataId 已存在时覆盖内容）。写操作，必须显式传 confirm=true；" +
        "执行前请先用 nacos_get_config 确认原内容并向用户说明将要变更的配置。",
      inputSchema: {
        dataId: z.string().describe("配置 dataId"),
        content: z.string().describe("配置内容全文"),
        type: z
          .enum(["text", "json", "xml", "yaml", "html", "properties"])
          .optional()
          .describe("配置类型，省略则沿用 Nacos 按 dataId 推断"),
        group: groupParam,
        namespace: namespaceParam,
        appName: z.string().optional().describe("配置归属应用名"),
        desc: z.string().optional().describe("配置描述"),
        nacos: nacosParam,
        confirm: z.boolean().describe("确认为真实变更，必须为 true"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ dataId, content, type, group, namespace, appName, desc, nacos, confirm }) => {
      try {
        guardWrite(cfg, "发布配置");
        if (confirm !== true) {
          return text("已拒绝执行：confirm 必须为 true。请先向用户确认目标配置与变更内容。");
        }
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const targetGroup = groupOf(target, group);
        const result = await target.client.api<string>("/v1/cs/configs", {
          method: "POST",
          form: {
            dataId,
            group: targetGroup,
            content,
            type,
            appName,
            desc,
            tenant: ns,
          },
        });
        if (!isTrue(result)) {
          return text(`发布配置失败：Nacos 返回 ${JSON.stringify(result)}`);
        }
        return json({
          ok: true,
          instance: target.instance,
          namespace: namespaceLabel(ns),
          dataId,
          group: targetGroup,
          type: type ?? "(auto)",
          contentLength: content.length,
        });
      } catch (error) {
        return text(`发布配置失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_delete_config",
    {
      title: "删除配置",
      description:
        "删除指定配置。写操作，必须显式传 confirm=true；删除不可回滚（历史记录仍保留在变更历史中）。" +
        "执行前请先向用户确认 dataId + group + namespace。",
      inputSchema: {
        dataId: z.string().describe("配置 dataId"),
        group: groupParam,
        namespace: namespaceParam,
        nacos: nacosParam,
        confirm: z.boolean().describe("确认为真实变更，必须为 true"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ dataId, group, namespace, nacos, confirm }) => {
      try {
        guardWrite(cfg, "删除配置");
        if (confirm !== true) {
          return text("已拒绝执行：confirm 必须为 true。请先向用户确认要删除的配置。");
        }
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const targetGroup = groupOf(target, group);
        const result = await target.client.api<string>("/v1/cs/configs", {
          method: "DELETE",
          query: { dataId, group: targetGroup, tenant: ns },
        });
        if (!isTrue(result)) {
          return text(`删除配置失败：Nacos 返回 ${JSON.stringify(result)}`);
        }
        return json({
          ok: true,
          instance: target.instance,
          namespace: namespaceLabel(ns),
          dataId,
          group: targetGroup,
        });
      } catch (error) {
        return text(`删除配置失败：${errorMessage(error)}`);
      }
    },
  );
}
