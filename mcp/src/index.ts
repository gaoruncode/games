#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools.js";

/**
 * 开发库知识库 MCP 服务
 *
 * 让 LLM 通过工具调用查询企业私有开发库的能力概述与使用方法。
 * 知识内容以 Markdown 文档形式存储在 libraries/ 目录下。
 */

async function main(): Promise<void> {
  const server = new McpServer({
    name: "devlib-kb",
    version: "1.0.0",
  });

  // 注册所有工具
  registerTools(server);

  // 通过 stdio 传输启动服务
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // 连接成功后，服务通过 stdin/stdout 持续监听请求。
  // 将日志输出到 stderr，避免污染 stdout（MCP 协议使用 stdout）。
  console.error("[devlib-kb] MCP 服务已启动，通过 stdio 监听请求");
}

main().catch((err) => {
  console.error("[devlib-kb] 启动失败:", err);
  process.exit(1);
});
