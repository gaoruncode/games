import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  listLibraries,
  getLibraryInfo,
  getUsageGuide,
  searchLibraries,
} from "./libraryLoader.js";

/**
 * 在给定的 McpServer 上注册所有开发库知识库工具。
 *
 * 暴露 4 个工具：
 *   1. list_libraries   — 列出所有库（含可用版本）
 *   2. get_library_info — 获取某库的能力概述（可指定版本）
 *   3. get_usage_guide  — 获取某库的使用方法与代码示例（可指定版本）
 *   4. search_libraries — 按关键词搜索库
 */
export function registerTools(server: McpServer): void {
  // ── 1. list_libraries ────────────────────────────────
  server.registerTool(
    "list_libraries",
    {
      title: "列出所有开发库",
      description:
        "列出知识库中所有已注册的开发库及其摘要（id、名称、简介、标签、所有可用版本、最新版本）。" +
        "调用此工具可了解有哪些库可供进一步查询。",
    },
    async () => {
      const libs = await listLibraries();
      if (libs.length === 0) {
        return textContent("知识库中暂无已注册的库。请在 KB 服务根目录下添加 config.json 与库条目。");
      }

      const lines = libs.map(
        (l) =>
          `- **${l.name}** (id: \`${l.id}\`)\n` +
          `  ${l.description}\n` +
          `  标签: ${l.tags.join(", ") || "无"}\n` +
          `  版本: ${l.versions.join(", ")}（最新: ${l.latestVersion}）`
      );
      return textContent(`共 ${libs.length} 个库：\n\n${lines.join("\n\n")}`);
    }
  );

  // ── 2. get_library_info ──────────────────────────────
  server.registerTool(
    "get_library_info",
    {
      title: "获取开发库能力概述",
      description:
        "根据 libraryId 获取指定开发库的能力概述（Markdown），包含库简介、核心能力列表、适用场景等。" +
        "可通过 version 参数指定版本；不传则返回最新版本。" +
        "如不确定 libraryId 或可用版本，请先调用 list_libraries。",
      inputSchema: {
        libraryId: z.string().describe("库的唯一标识 id，如 \"example-lib\""),
        version: z
          .string()
          .optional()
          .describe("可选。指定库的版本号，如 \"1.0.0\"；不传则返回最新版本。"),
      },
    },
    async ({ libraryId, version }) => {
      const info = await getLibraryInfo(libraryId, version);
      return textContent(info);
    }
  );

  // ── 3. get_usage_guide ───────────────────────────────
  server.registerTool(
    "get_usage_guide",
    {
      title: "获取开发库使用方法",
      description:
        "根据 libraryId 获取指定开发库的使用方法文档（Markdown），包含安装方式、API 说明、代码示例等。" +
        "可通过 version 参数指定版本；不传则返回最新版本。" +
        "可选提供 topic 参数以只返回文档中与该主题相关的章节（如 \"安装\"、\"错误处理\"）。" +
        "如不确定 libraryId 或可用版本，请先调用 list_libraries。",
      inputSchema: {
        libraryId: z.string().describe("库的唯一标识 id，如 \"example-lib\""),
        version: z
          .string()
          .optional()
          .describe("可选。指定库的版本号，如 \"1.0.0\"；不传则返回最新版本。"),
        topic: z
          .string()
          .optional()
          .describe("可选。指定一个主题关键词，仅返回文档中相关的章节。"),
      },
    },
    async ({ libraryId, version, topic }) => {
      const guide = await getUsageGuide(libraryId, version, topic);
      return textContent(guide);
    }
  );

  // ── 4. search_libraries ──────────────────────────────
  server.registerTool(
    "search_libraries",
    {
      title: "搜索开发库",
      description:
        "按关键词搜索知识库中的开发库（匹配 id、名称、简介、标签）。返回匹配的库摘要列表（含可用版本）。" +
        "用于在不确定具体 id 时快速定位相关库。",
      inputSchema: {
        query: z.string().describe("搜索关键词，如 \"HTTP\"、\"日期\"、\"日志\""),
      },
    },
    async ({ query }) => {
      const results = await searchLibraries(query);
      if (results.length === 0) {
        return textContent(`未找到与 "${query}" 匹配的库。`);
      }

      const lines = results.map(
        (l) =>
          `- **${l.name}** (id: \`${l.id}\`)\n` +
          `  ${l.description}\n` +
          `  标签: ${l.tags.join(", ") || "无"}\n` +
          `  版本: ${l.versions.join(", ")}（最新: ${l.latestVersion}）`
      );
      return textContent(
        `找到 ${results.length} 个匹配的库：\n\n${lines.join("\n\n")}`
      );
    }
  );
}

// ── 辅助函数 ──────────────────────────────────────────────

/**
 * 将文本包装为 MCP CallToolResult（单个 text content）。
 */
function textContent(text: string) {
  return {
    content: [{ type: "text" as const, text }],
  };
}
