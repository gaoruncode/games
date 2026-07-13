# HLD — 开发库知识库 MCP 服务 (devlib-kb)

> **文档类型**：高层设计 (High-Level Design)
> **版本**：3.0
> **日期**：2026-07-12
> **状态**：已实现（v3：包不带文档，配置显式化）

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

### 1.3 设计原则（v3）

1. **npm 包不携带文档**：文档独立管理，避免"文档版本被 npm 包版本凝固"，依赖方不必为文档更新升级包
2. **配置显式**：未配置 KB 数据源则启动失败，拒绝隐式行为（不猜路径、不读包内资源）
3. **配置直观**：服务端配置首选配置文件（`devlib-kb.config.json`），比 CLI/env 更易读、易审阅
4. **本地优先**：默认数据源是本地目录（零网络），HTTP 是可选项
5. **热重载**：每次工具调用实时读取，文档改了立即生效

### 1.4 非目标

- 不提供库的源码或二进制下载
- npm 包不内嵌任何文档内容
- 远程 KB 模式下不需要业务逻辑 KB 服务端（纯静态文件 GET 即可）
- 不实现 MCP 服务自身的用户认证（远程 KB 模式下可选 Bearer Token）

---

## 2. 系统架构

### 2.1 架构总览（v3）

```
┌─────────────────────────────────────────────────────────┐
│                    MCP 客户端 (LLM)                      │
│              ZCode / Claude Desktop / ...                │
└────────────────────────┬────────────────────────────────┘
                         │ JSON-RPC 2.0 over stdio
                         │
┌────────────────────────▼────────────────────────────────┐
│              devlib-kb MCP 服务（agent 本地进程）         │
│                                                         │
│   启动时读配置：                                          │
│     CLI (--kb-dir / --kb-url)                           │
│     > env (DEVLIB_KB_DIR / DEVLIB_KB_URL)               │
│     > ./devlib-kb.config.json                          │
│   三者都未给 → exit 1                                    │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │   index.ts   │  │   tools.ts   │  │ libraryLoader │  │
│  │  (入口/传输)  │→ │  (工具注册)  │→ │  .ts (数据)   │  │
│  └──────────────┘  └──────────────┘  └───────┬───────┘  │
└──────────────────────────────────────────────┼──────────┘
                                               │
                ┌──────────────────────────────┴──────────────┐
                │                                              │
                ▼ kbDir 模式（本地）                          ▼ kbUrl 模式（HTTP）
   ┌─────────────────────────────┐           ┌──────────────────────────────┐
   │ KB 目录（独立部署，与包无关）│           │ 远程 KB（HTTP 静态文件）      │
   │  /var/lib/devlib-kb/...      │           │  https://kb..../config.json  │
   │  config.json                 │           │  https://kb..../example-lib/ │
   │  example-lib/1.0.0/info.md  │           │    1.0.0/info.md            │
   └─────────────────────────────┘           └──────────────────────────────┘
```

**v2 → v3 关键变化**：

- npm 包**不再携带 `libraries/`**（v2 默认模式曾让包带文档，v3 纠正：文档与包解耦）
- **必须显式配置**数据源（v2 有"读包内路径"的隐式默认，v3 删除）
- 配置**首选配置文件**（`devlib-kb.config.json`，cwd 下），CLI/env 仅作覆盖

### 2.2 组件说明

| 组件 | 文件 | 职责 |
|------|------|------|
| **入口层** | `src/index.ts` | 创建 MCP Server 实例，注册工具，启动 stdio 传输监听 |
| **工具层** | `src/tools.ts` | 定义 4 个 MCP 工具的 schema 与 handler；调用 loader 全部用 `await` |
| **数据层** | `src/libraryLoader.ts` | 启动时解析配置（CLI > env > 配置文件，互斥校验，未配置则 exit 1）；按 kbDir/kbUrl 选择本地 `readFileSync` 或 HTTP `fetch`；版本解析与搜索 |
| **服务端配置** | `devlib-kb.config.json`（cwd） | kbDir 或 kbUrl 二选一；agent/部署方维护 |
| **本地 KB 数据** | kbDir 指向的目录 | 独立部署，与 npm 包无关；KB owner 维护 |
| **远程 KB 数据** | kbUrl 指向的 HTTP 服务 | 纯静态文件 GET；KB owner 维护 |
| **npm 包携带物** | `package.json` `files` | 仅 `dist/`、`README.md`、`devlib-kb.config.example.json`——**不含 libraries/** |

### 2.3 数据流

```
[启动]
  libraryLoader 读配置：CLI > env > ./devlib-kb.config.json
  → 解析出 Source（local dir 或 remote url）
  → 三者都未给 → exit 1
  → kbDir 与 kbUrl 同时给 → exit 1（互斥）
  → stderr 打印 "KB 数据源: ..."

[每次工具调用]
  LLM 调用工具 (如 get_library_info)
    │
    ▼
  MCP SDK 接收 JSON-RPC 请求，路由到 tools.ts handler
    │
    ▼
  handler await libraryLoader 对应函数
    │
    ▼
  libraryLoader 按 Source 选择 I/O：
     - local: readFileSync(kbDir/<relPath>)
     - remote: fetch(kbUrl/<relPath>)
    │
    ▼
  返回 Markdown 原文 → tools.ts 包装为 CallToolResult → MCP SDK 返回
```

**关键特性**：

- **链路无内存缓存**，每次工具调用实时读取，保留热重载优势
- **数据源在启动时选定**，运行时不变；切换需重启进程
- **配置错误 fail-fast**：未配置 / 冲突 / 路径不存在 → 启动即 exit 1，stderr 给明确提示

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
| **npm 包是否带文档** | **不带** | 文档与代码解耦；文档更新不必发版包，依赖方不必升级包拿文档 |
| **数据源配置** | **显式必填**（CLI/env/配置文件三选一） | 拒绝隐式行为；未配置 fail-fast |
| **配置首选方式** | **配置文件** `devlib-kb.config.json` | 比 CLI/env 直观、易审阅；CLI/env 仅作覆盖 |
| 数据源类型 | 本地目录（kbDir）或 HTTP（kbUrl），互斥 | 本地零网络优先；HTTP 用于多 agent 共享 |
| 缓存策略 | 无内存缓存（每次实时读取） | 知识内容修改后立即生效，无需重启服务；本地读盘 / HTTP 拉取均毫秒级 |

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

### 6.1 npm 包发布

`package.json` 的 `files` 字段规定 tarball 携带：

| 文件/目录 | 内容 | 是否 KB 数据 |
|----------|------|-------------|
| `dist/` | 编译产物（index.js / libraryLoader.js / tools.js + .map） | 否 |
| `devlib-kb.config.example.json` | 配置文件模板 | 否 |
| `README.md` | 使用说明 | 否 |
| `package.json` | npm 元信息 | 否 |

**不含 `libraries/`**——文档必须独立管理与部署。

### 6.2 数据源配置（三选一，优先级从高到低）

| 优先级 | 方式 | 字段/参数 | 适用 |
|--------|------|----------|------|
| ① 最高 | CLI 参数 | `--kb-dir=<abs-path>` 或 `--kb-url=<url>` | 临时覆盖、脚本 |
| ② | 环境变量 | `DEVLIB_KB_DIR=<abs-path>` 或 `DEVLIB_KB_URL=<url>` | 容器化、CI |
| ③ 最低 | **配置文件** | cwd 下 `devlib-kb.config.json`，字段 `kbDir` 或 `kbUrl` | **日常推荐** |

约束：

- `kbDir` 与 `kbUrl` **互斥**，同时给则启动失败
- `kbDir` 必须为**绝对路径**，且**必须存在**，否则启动失败
- 三者都未给 → 启动失败（exit 1），stderr 给明确提示

启动后 stderr 打印一行确认（含来源）：

```
[devlib-kb] KB 数据源: 本地目录 /var/lib/devlib-kb/libraries (dir via config-file)
[devlib-kb] KB 数据源: HTTP 远程拉取 https://kb..../libraries (URL via env)
```

### 6.3 运行方式

```
MCP 客户端 (ZCode / Claude Desktop)
  └─ 启动子进程: npx -y devlib-kb [args]
       ├─ cwd 含 devlib-kb.config.json（推荐）或通过 CLI/env 配
       ├─ stdin  ← JSON-RPC 请求
       ├─ stdout → JSON-RPC 响应
       └─ stderr → 日志（不影响协议）
```

### 6.4 agent 配置示例

**配置文件方式（推荐）**——把 cwd 指向放有 `devlib-kb.config.json` 的目录：

```json
{
  "mcpServers": {
    "devlib-kb": {
      "command": "npx",
      "args": ["-y", "devlib-kb"],
      "cwd": "/opt/devlib-kb"
    }
  }
}
```

`/opt/devlib-kb/devlib-kb.config.json` 内容为 `{ "kbDir": "/var/lib/devlib-kb/libraries" }`。

**环境变量方式**（容器场景）：

```json
{
  "mcpServers": {
    "devlib-kb": {
      "command": "npx",
      "args": ["-y", "devlib-kb"],
      "env": { "DEVLIB_KB_DIR": "/var/lib/devlib-kb/libraries" }
    }
  }
}
```

### 6.5 首次部署：从源码种子初始化 KB 目录

源码仓库保留 `libraries/` 作为种子（不入 npm 包）。首次部署到目标机器时：

```bash
DEVLIB_KB_DIR=/var/lib/devlib-kb/libraries npm run seed
# 或
npm run seed -- --kb-dir=/var/lib/devlib-kb/libraries
```

之后该目录与代码仓库解耦，可独立用 git 管理。

### 6.6 运行环境要求

- Node.js >= 18（内置 `fetch`，本地模式未用上，HTTP 模式需要）
- 本地模式：零网络依赖
- HTTP 模式：依赖 KB 服务可达
- 无数据库

---

## 7. 安全考量

| 风险 | 处理方式 |
|------|----------|
| 知识内容泄露（本地模式） | 纯本地运行，知识文件不离开宿主机；MCP 仅在 stdio 通道返回 |
| 知识内容泄露（HTTP 模式） | KB 服务端由 KB owner 控制访问范围；可选 Bearer Token（`DEVLIB_KB_TOKEN`）限制 |
| 路径遍历攻击 | `config.json` 中路径为相对路径，由 KB owner 控制；不接受 LLM 传入的文件路径参数；`kbDir` 必须为绝对路径 |
| 配置被篡改 | `devlib-kb.config.json` 在 cwd，由部署方文件权限保护；CLI/env 优先级高于配置文件，可强制覆盖 |
| 远程 KB 服务接管攻击 | HTTP 模式需显式提供 `kbUrl`；URL 应由内网策略限制合法地址 |

---

## 8. 扩展性

| 扩展场景 | 方式 | 是否需改代码 |
|----------|------|---------------|
| 添加新库 | KB 目录/服务加 `<id>/<version>/` + 写 md + 改 config.json | 否 |
| 修改库文档 | 直接编辑 md | 否（热重载） |
| 切换数据源（本地↔HTTP） | 改 `devlib-kb.config.json` 后重启进程 | 否 |
| 切换 KB 路径 | 改 `kbDir`/`kbUrl` 后重启进程 | 否 |
| 首次部署初始化 KB 目录 | `npm run seed -- --kb-dir=<path>` | 否 |
| 新增 MCP 工具 | 在 `tools.ts` 注册 + 在 `libraryLoader.ts` 实现 | 是 |
| 更换传输方式（如 HTTP/SSE MCP 协议） | 修改 `index.ts` 中 Transport 实现 | 是 |
| 支持其他文档格式（如纯 JSON） | 扩展 `libraryLoader.ts` 的读取逻辑 | 是 |
