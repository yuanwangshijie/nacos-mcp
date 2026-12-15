import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Config } from "../config.js";
import { namespaceLabel, normalizeNamespace } from "../config.js";
import type { Registry, Target } from "../registry.js";
import { errorMessage, json, text } from "../util.js";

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

function pageSizeSchema() {
  return z.number().int().min(1).max(500).optional();
}

export function registerReadTools(server: McpServer, registry: Registry, cfg: Config): void {
  server.registerTool(
    "nacos_list_servers",
    {
      title: "列出 Nacos 实例",
      description:
        "列出已配置的 Nacos 实例及其默认命名空间、默认分组。其他工具的 instance 参数取实例名（多实例时必填）。",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      json({
        usage: "instance 传实例名，namespace / group 省略时用实例默认值",
        instances: registry.list(),
      }),
  );

  server.registerTool(
    "nacos_list_namespaces",
    {
      title: "列出命名空间",
      description: "列出 Nacos 实例中的全部命名空间及其配置数量。查询或发布配置前可用它确认 namespace。",
      inputSchema: { nacos: nacosParam },
      annotations: { readOnlyHint: true },
    },
    async ({ nacos }) => {
      try {
        const target = registry.resolve(nacos);
        const body = await target.client.api<any>("/v1/console/namespaces");
        const namespaces = (body?.data ?? []).map((item: any) => ({
          namespace: item.namespace === "" ? "public" : item.namespace,
          showName: item.namespaceShowName,
          desc: item.namespaceDesc ?? undefined,
          configCount: item.configCount,
          quota: item.quota,
          type: item.type,
        }));
        return json({ instance: target.instance, total: namespaces.length, namespaces });
      } catch (error) {
        return text(`查询命名空间失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_list_configs",
    {
      title: "列出配置",
      description:
        "分页列出/搜索配置，返回 dataId、group、type、namespace 等元数据，不返回配置内容（内容用 nacos_get_config 获取）。" +
        "dataId 支持 * 通配，group 省略时列出所有分组。search=blur 模糊匹配，accurate 精确匹配。",
      inputSchema: {
        nacos: nacosParam,
        namespace: namespaceParam,
        dataId: z.string().optional().describe("配置 dataId，支持 * 通配，如 blade-*.yaml"),
        group: z.string().optional().describe("配置分组，省略表示所有分组"),
        appName: z.string().optional(),
        search: z.enum(["blur", "accurate"]).optional().describe("搜索方式，默认 blur"),
        pageNo: z.number().int().min(1).optional().describe("页码，从 1 开始"),
        pageSize: pageSizeSchema(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ nacos, namespace, dataId, group, appName, search, pageNo, pageSize }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const body = await target.client.api<any>("/v1/cs/configs", {
          query: {
            dataId: dataId ?? "",
            group: group?.trim() ?? "",
            appName,
            search: search ?? "blur",
            pageNo: String(pageNo ?? 1),
            pageSize: String(pageSize ?? cfg.maxListItems),
            tenant: ns,
          },
        });
        const items = (body?.pageItems ?? []).map((item: any) => ({
          dataId: item.dataId,
          group: item.group,
          type: item.type ?? "text",
          appName: item.appName || undefined,
          namespace: namespaceLabel(item.tenant || ns),
          contentLength: String(item.content ?? "").length,
          md5: item.md5 ?? undefined,
        }));
        const total = Number(body?.totalCount ?? items.length);
        return json({
          instance: target.instance,
          namespace: namespaceLabel(ns),
          group: group?.trim() || "(all)",
          pageNo: Number(body?.pageNumber ?? pageNo ?? 1),
          pageSize: pageSize ?? cfg.maxListItems,
          total,
          pages: Number(body?.pagesAvailable ?? 0),
          returned: items.length,
          items,
        });
      } catch (error) {
        return text(`查询配置列表失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_get_config",
    {
      title: "获取配置内容",
      description:
        "获取指定 dataId + group 的配置全文（yaml/json/properties 等原样返回）。不会返回脱敏内容，注意配置中可能含密码。",
      inputSchema: {
        dataId: z.string().describe("配置 dataId"),
        group: groupParam,
        namespace: namespaceParam,
        nacos: nacosParam,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ dataId, group, namespace, nacos }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const content = await target.client.api<string>("/v1/cs/configs", {
          query: { dataId, group: groupOf(target, group), tenant: ns },
        });
        return text(typeof content === "string" ? content : JSON.stringify(content));
      } catch (error) {
        return text(`获取配置失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_list_config_history",
    {
      title: "查看配置变更历史",
      description:
        "列出指定配置的历史版本（按时间倒序），返回每条记录的 nid、操作类型、修改人/来源 IP、时间。" +
        "需要查看历史内容时把 nid 传给 nacos_get_config_history_detail。",
      inputSchema: {
        dataId: z.string().describe("配置 dataId"),
        group: groupParam,
        namespace: namespaceParam,
        nacos: nacosParam,
        pageNo: z.number().int().min(1).optional().describe("页码，从 1 开始"),
        pageSize: z.number().int().min(1).max(100).optional().describe("每页条数，默认 10"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ dataId, group, namespace, nacos, pageNo, pageSize }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const body = await target.client.api<any>("/v1/cs/history", {
          query: {
            search: "accurate",
            dataId,
            group: groupOf(target, group),
            tenant: ns,
            pageNo: String(pageNo ?? 1),
            pageSize: String(pageSize ?? 10),
          },
        });
        const items = (body?.pageItems ?? []).map((item: any) => ({
          nid: String(item.id),
          opType: item.opType,
          srcUser: item.srcUser ?? undefined,
          srcIp: item.srcIp ?? undefined,
          createdTime: item.createdTime,
          lastModifiedTime: item.lastModifiedTime ?? undefined,
        }));
        return json({
          instance: target.instance,
          namespace: namespaceLabel(ns),
          dataId,
          group: groupOf(target, group),
          pageNo: Number(body?.pageNumber ?? pageNo ?? 1),
          total: Number(body?.totalCount ?? items.length),
          returned: items.length,
          items,
        });
      } catch (error) {
        return text(`查询配置历史失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_get_config_history_detail",
    {
      title: "查看历史版本内容",
      description: "获取指定历史版本（nid）的配置内容与元信息。先用 nacos_list_config_history 拿到 nid。",
      inputSchema: {
        dataId: z.string().describe("配置 dataId"),
        nid: z.string().describe("历史记录 ID（nacos_list_config_history 返回的 nid）"),
        group: groupParam,
        namespace: namespaceParam,
        nacos: nacosParam,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ dataId, nid, group, namespace, nacos }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const body = await target.client.api<any>("/v1/cs/history", {
          query: { dataId, group: groupOf(target, group), nid, tenant: ns },
        });
        return json({
          instance: target.instance,
          namespace: namespaceLabel(ns),
          nid: String(body?.id ?? nid),
          dataId: body?.dataId ?? dataId,
          group: body?.group ?? groupOf(target, group),
          opType: body?.opType,
          srcUser: body?.srcUser ?? undefined,
          srcIp: body?.srcIp ?? undefined,
          createdTime: body?.createdTime,
          lastModifiedTime: body?.lastModifiedTime ?? undefined,
          md5: body?.md5 ?? undefined,
          content: body?.content ?? "",
        });
      } catch (error) {
        return text(`查询历史版本失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_list_services",
    {
      title: "列出服务",
      description:
        "分页列出服务发现中的服务，返回服务名、分组、集群数、实例数、健康实例数。可按分组或服务名筛选。",
      inputSchema: {
        nacos: nacosParam,
        namespace: namespaceParam,
        groupName: z.string().optional().describe("按服务分组过滤"),
        serviceName: z.string().optional().describe("按服务名模糊过滤"),
        pageNo: z.number().int().min(1).optional().describe("页码，从 1 开始"),
        pageSize: pageSizeSchema(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ nacos, namespace, groupName, serviceName, pageNo, pageSize }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const size = pageSize ?? cfg.maxListItems;
        const body = await target.client.api<any>("/v1/ns/catalog/services", {
          query: {
            namespaceId: ns,
            groupNameParam: groupName,
            serviceNameParam: serviceName,
            pageNo: String(pageNo ?? 1),
            pageSize: String(size),
          },
        });
        const items = (body?.serviceList ?? []).map((item: any) => ({
          name: item.name,
          groupName: item.groupName,
          clusterCount: item.clusterCount,
          ipCount: item.ipCount,
          healthyInstanceCount: item.healthyInstanceCount,
          triggerFlag: item.triggerFlag,
        }));
        return json({
          instance: target.instance,
          namespace: namespaceLabel(ns),
          groupName: groupName ?? "(all)",
          pageNo: pageNo ?? 1,
          total: Number(body?.count ?? items.length),
          returned: items.length,
          items,
        });
      } catch (error) {
        return text(`查询服务列表失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_get_service",
    {
      title: "查看服务详情",
      description: "获取服务的元数据、保护阈值、选择器与集群信息。",
      inputSchema: {
        serviceName: z.string().describe("服务名"),
        groupName: groupParam,
        namespace: namespaceParam,
        nacos: nacosParam,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ serviceName, groupName, namespace, nacos }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const group = groupOf(target, groupName);
        const body = await target.client.api<any>("/v1/ns/service", {
          query: { serviceName, groupName: group, namespaceId: ns },
        });
        return json({
          instance: target.instance,
          namespace: namespaceLabel(ns),
          service: {
            name: body?.name ?? serviceName,
            groupName: body?.groupName ?? group,
            namespaceId: body?.namespaceId ?? namespaceLabel(ns),
            protectThreshold: body?.protectThreshold,
            metadata: body?.metadata,
            selector: body?.selector,
            clusters: body?.clusters,
          },
        });
      } catch (error) {
        return text(`查询服务详情失败：${errorMessage(error)}`);
      }
    },
  );

  server.registerTool(
    "nacos_list_service_instances",
    {
      title: "查看服务实例",
      description:
        "列出指定服务的实例（IP、端口、健康状态、权重、集群、元数据等）。排查调用不通时看这里。",
      inputSchema: {
        serviceName: z.string().describe("服务名"),
        groupName: groupParam,
        namespace: namespaceParam,
        nacos: nacosParam,
        healthyOnly: z.boolean().optional().describe("只返回健康实例"),
        clusters: z.string().optional().describe("只返回指定集群的实例，逗号分隔"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ serviceName, groupName, namespace, nacos, healthyOnly, clusters }) => {
      try {
        const target = registry.resolve(nacos);
        const ns = nsOf(target, namespace);
        const group = groupOf(target, groupName);
        const body = await target.client.api<any>("/v1/ns/instance/list", {
          query: {
            serviceName,
            groupName: group,
            namespaceId: ns,
            healthyOnly: healthyOnly ? "true" : undefined,
            clusters: clusters?.trim() || undefined,
          },
        });
        const items = (body?.hosts ?? []).map((host: any) => ({
          ip: host.ip,
          port: host.port,
          healthy: host.healthy,
          enabled: host.enabled,
          weight: host.weight,
          clusterName: host.clusterName,
          ephemeral: host.ephemeral,
          instanceId: host.instanceId,
          metadata: host.metadata && Object.keys(host.metadata).length > 0 ? host.metadata : undefined,
        }));
        return json({
          instance: target.instance,
          namespace: namespaceLabel(ns),
          groupName: group,
          serviceName,
          total: items.length,
          healthy: items.filter((item: { healthy?: boolean }) => item.healthy).length,
          items,
        });
      } catch (error) {
        return text(`查询服务实例失败：${errorMessage(error)}`);
      }
    },
  );
}
