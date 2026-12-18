import { createTwoFilesPatch, diffLines } from "diff";
import { parse as parseYaml } from "yaml";
import type { Config } from "./config.js";

export function text(value: string): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: value }] };
}

export function json(value: unknown): { content: { type: "text"; text: string }[] } {
  return text(JSON.stringify(value, null, 2));
}

export function guardWrite(cfg: Config, action: string): void {
  if (!cfg.allowWrite) {
    throw new Error(`写操作已禁用：${action} 需要设置 MCP_ALLOW_WRITE=true 后才能执行`);
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function validateXml(raw: string, label = "XML"): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error(`${label} 不能为空`);
  if (!trimmed.startsWith("<")) throw new Error(`${label} 不是合法的 XML：需以 < 开头`);
  if (!trimmed.endsWith(">")) throw new Error(`${label} 不完整：需以 > 结尾（可能被截断）`);
  const stripped = trimmed.replace(/^<\?xml[^>]*\?>\s*/i, "").replace(/^(?:<!--[\s\S]*?-->\s*)+/, "");
  if (/^<(?:!doctype\s+html|html[\s>])/i.test(stripped)) {
    throw new Error(`${label} 看起来是 HTML 页面而不是目标 XML（可能被重定向到登录页）`);
  }
  const rootMatch = /^<([A-Za-z_][A-Za-z0-9_.:-]*)(?=[\s/>])/.exec(stripped);
  if (!rootMatch) throw new Error(`${label} 缺少根元素`);
  const root = rootMatch[1];
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`^<${escaped}[^>]*/>\\s*$`, "s").test(stripped)) return root;
  if (!new RegExp(`</${escaped}>\\s*$`).test(stripped)) {
    throw new Error(`${label} 结构不完整：缺少 </${root}> 结束标签（可能被截断）`);
  }
  return root;
}

export function diffSummary(oldText: string, newText: string, maxPreview = 4000) {
  let addedLines = 0;
  let removedLines = 0;
  for (const part of diffLines(oldText, newText)) {
    const count = part.count ?? part.value.split("\n").length;
    if (part.added) addedLines += count;
    else if (part.removed) removedLines += count;
  }
  const patch = createTwoFilesPatch("before", "after", oldText, newText, "", "", { context: 3 });
  const diff = patch.length > maxPreview ? `${patch.slice(0, maxPreview)}\n...（diff 已截断）` : patch;
  return { addedLines, removedLines, diff };
}


export function validateConfigContent(dataId: string, content: string, type?: string): string | undefined {
  let effective = type?.toLowerCase();
  if (!effective) {
    if (/\.json$/i.test(dataId)) effective = "json";
    else if (/\.ya?ml$/i.test(dataId)) effective = "yaml";
    else if (/\.xml$/i.test(dataId)) effective = "xml";
    else if (/\.html?$/i.test(dataId)) effective = "html";
  }
  if (effective === "json") {
    try {
      JSON.parse(content);
    } catch (error) {
      throw new Error(`配置内容不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
    }
  } else if (effective === "yaml" || effective === "yml") {
    try {
      parseYaml(content);
    } catch (error) {
      throw new Error(`配置内容不是合法 YAML：${error instanceof Error ? error.message : String(error)}`);
    }
  } else if (effective === "xml") {
    validateXml(content, "配置内容");
  }
  return effective;
}
