# HLD — 开发库知识库 MCP 服务 (devlib-kb)

> **文档类型**：高层设计 (High-Level Design)
> **版本**：1.0
> **日期**：2026-07-11
> **状态**：已实现

---

## 1. 概述

### 1.1 项目背景

企业内部拥有大量私有开发库，LLM 在辅助开发时缺乏对这些库的能力和使用方法的了解。
需要一个机制让 LLM 能够按需查询企业私有库的文档，而无需将文档暴露到公网或嵌入到 LLM 的上下文中。

### 1.2 目标

构建一个基于 Model Context Protocol (MCP) 的本地知识库服务，使 LLM 能够：

- 查询有哪些开发库可用
- 获取指定库的能力概述（能做什么）
- 获取指定库的使用方法（怎么用，含代码示例）
- 按关键词搜索相关库
- 查询同一库的不同版本

### 1.3 非目标

- 不提供库的源码或二进制下载
- 不从公网动态拉取文档
- 不提供交互式执行环境
- 不实现用户认证与权限管理（纯本地运行，信任宿主环境）

---

## 2. 系统架构

### 2.1 架构总览

```
┌─────────────────────────────────────────────────────────┐
│                    MCP 客户端 (LLM)                      │
│              ZCode / Claude Desktop / ...                │
└────────────────────────┬────────────────────────────────┘
                         │ JSON-RPC 2.0 over stdio
                         │
┌────────────────────────▼────────────────────────────────┐
│                  devlib-kb MCP 服务                      │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │   index.ts   │  │   tools.ts   │  │ libraryLoader │  │
│  │  (入口/传输)  │→ │  (工具注册)  │→ │   .ts (数据)  │  │
│  └──────────────┘  └──────────────┘  └───────┬───────┘  │
│                                              │          │
└──────────────────────────────────────────────┼──────────┘
                                               │ readFileSync
                                    ┌──────────▼──────────┐
                                    │   libraries/ (磁盘)  │
                                    │                     │
                                    │  config.json (索引)  │
                                    │  example-lib/       │
                                    │    1.0.0/info.md    │
                                    │    1.0.0/usage.md   │
                                    │    2.0.0/info.md    │
 │    2.0.0/usage.md   │
                                    └─────────────────────┘
```

### 2.2 组件说明

| 组件 | 文件 | 职责 |
|------|------|------|
| **入口层** | `src/index.ts` | 创建 MCP Server 实例，注册工具，启动 stdio 传输监听 |
| **工具层** | `src/tools.ts` | 定义 4 个 MCP 工具的 schema 与 handler，负责格式化输出 |
| **数据层** | `src/libraryLoader.ts` | 读取 `config.json` 注册表，加载 Markdown 文档，版本解析与搜索 |
| **知识存储** | `libraries/` 目录 | 库注册表 (`config.json`) + 各库的 Markdown 文档 |

### 2.3 数据流

```
LLM 调用工具 (如 get_library_info)
    │
    ▼
MCP SDK 接收 JSON-RPC 请求，路由到 tools.ts 中注册的 handler
    │
    ▼
handler 调用 libraryLoader.ts 的对应函数 (如 getLibraryInfo)
    │
    ▼
libraryLoader 从磁盘读取 config.json → 查找库 → 读取 info.md
    │
    ▼
返回 Markdown 原文 → tools.ts 包装为 CallToolResult → MCP SDK 返回
```

**关键特性**：整个链路无缓存，每次调用都从磁盘现读，因此知识内容修改后立即生效。

---

## 3. 技术选型

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 语言 | TypeScript | 类型安全，与 MCP 官方 SDK 生态一致 |
| MCP SDK | `@modelcontextprotocol/sdk` | 官方 TypeScript SDK，维护有保障 |
| 传输方式 | stdio | 最简单可靠，被 ZCode / Claude Desktop 等原生支持 |
| 参数校验 | zod | 与 MCP SDK 的 `registerTool` 原生集成 |
| 知识格式 | Markdown | 自然语言友好，LLM 原生理解，编写维护直观 |
| 索引格式 | JSON (config.json) | 结构化，便于程序解析；与 Markdown 文档分离，列表查询快 |
| 缓存策略 | 无缓存（每次磁盘读取） | 知识内容修改后立即生效，无需重启服务；知识库规模有限，磁盘 IO 不是瓶颈 |

---

## 4. MCP 工具设计

### 4.1 工具清单

| 工具名 | 用途 | 关键参数 |
|--------|------|----------|
| `list_libraries` | 列出所有库摘要 | 无 |
| `get_library_info` | 获取库能力概述 | `libraryId`（必填）、`version`（可选） |
| `get_usage_guide` | 获取库使用方法 | `libraryId`（必填）、`version`（可选）、`topic`（可选） |
| `search_libraries` | 关键词搜索库 | `query`（必填） |

### 4.2 设计原则

1. **渐进式发现**：LLM 先 `list_libraries` 了解全貌 → 再 `get_library_info` 深入某库 → 再 `get_usage_guide` 获取具体用法
2. **容错友好**：库不存在、版本不存在时返回带引导的文本提示（而非报错），引导 LLM 调用 `list_libraries`
3. **版本可选**：`version` 参数始终可选，不传则返回最新版本，降低 LLM 调用门槛
4. **topic 过滤**：`get_usage_guide` 支持 `topic` 参数，避免在长文档中返回全文，节省上下文窗口

---

## 5. 数据模型

### 5.1 库注册表 (config.json)

```
Registry
├── libraries: LibraryEntry[]
    ├── id: string                  // 唯一标识
    ├── name: string                // 显示名称
    ├── description: string         // 一句话简介
    ├── tags: string[]              // 分类标签
    └── versions: VersionEntry[]    // 版本列表
        ├── version: string         // 语义化版本号
        ├── infoDoc: string         // info.md 相对路径
        └── usageDoc: string        // usage.md 相对路径
```

### 5.2 文档存储结构

```
libraries/
├── config.json                 # 注册表索引
├── <library-id>/
│   └── <version>/
│       ├── info.md             # 能力概述
│       └── usage.md            # 使用方法
```

### 5.3 版本解析规则

- 不传 `version` → 按 semver 比较返回最新版本
- 传精确版本号 → 返回对应版本
- 版本不存在 → 返回错误并列出所有可用版本

---

## 6. 部署架构

### 6.1 运行方式

```
MCP 客户端 (ZCode / Claude Desktop)
  └─ 启动子进程: node dist/index.js
       ├─ stdin  ← JSON-RPC 请求
       ├─ stdout → JSON-RPC 响应
       └─ stderr → 日志（不影响协议）
```

### 6.2 配置方式

客户端 MCP 配置中添加：

```json
{
  "mcpServers": {
    "devlib-kb": {
      "command": "node",
      "args": ["/path/to/mcp/dist/index.js"]
    }
  }
}
```

### 6.3 运行环境要求

- Node.js >= 16（服务本身）；知识内容中标注的兼容性由各库文档自行说明
- 无网络依赖，无外部服务依赖
- 无数据库，所有数据为本地文件

---

## 7. 安全考量

| 风险 | 处理方式 |
|------|----------|
| 知识内容泄露 | 纯本地运行，知识文件不离开宿主机；MCP 仅在 stdio 通道返回 |
| 路径遍历攻击 | `config.json` 中路径为相对路径，由服务管理者控制；不接受 LLM 传入的文件路径参数 |
| 敏感信息 | 知识文档由企业内部编写，可在文档层面控制不含密钥等敏感信息 |

---

## 8. 扩展性

| 扩展场景 | 方式 | 是否需改代码 |
|----------|------|-------------|
| 添加新库 | 建文件夹 + 写 md + 改 config.json | 否 |
| 添加库的新版本 | 建版本子文件夹 + 写 md + 改 config.json | 否 |
| 修改库文档 | 直接编辑 md 文件 | 否 |
| 新增 MCP 工具 | 在 `tools.ts` 中 `registerTool` + 在 `libraryLoader.ts` 中实现 | 是 |
| 更换传输方式 (如 HTTP/SSE) | 修改 `index.ts` 中 Transport 实现 | 是 |
| 支持其他文档格式 (如纯 JSON) | 扩展 `libraryLoader.ts` 的读取逻辑 | 是 |
