# LLD — 开发库知识库 MCP 服务 (devlib-kb)

> **文档类型**：低层设计 (Low-Level Design)
> **版本**：3.0
> **日期**：2026-07-13
> **状态**：已实现（v3：包不带文档，配置显式化，本地/HTTP 双数据源）

---

## 1. 文件结构

```
mcp/
├── package.json                        # name=devlib-kb, version=3.0.0; files=[dist,README,config.example]
├── tsconfig.json                       # TypeScript 编译配置（types:["node"]）
├── .gitignore
├── README.md
├── devlib-kb.config.example.json       # 配置文件模板（随包发布，供复制）
├── docs/
│   ├── HLD.md                          # 高层设计文档
│   └── LLD.md                          # 本文档
├── scripts/
│   └── seed-kb.ts                      # 首次部署：把源码内 libraries/ 种子拷到 kbDir
├── src/
│   ├── index.ts                        # 入口：McpServer 创建 + 工具注册 + stdio 启动
│   ├── tools.ts                        # 4 个工具的定义、schema、handler（全部 await loader）
│   └── libraryLoader.ts                # 配置解析（CLI>env>file）+ 本地 readFileSync / HTTP fetch
├── libraries/                          # ★仅源码仓库可见，不入 npm 包；用作 seed 源
│   ├── config.json                     # 库注册表（索引）
│   └── example-lib/{1.0.0,2.0.0}/{info.md,usage.md}
└── dist/                               # 编译输出（gitignore），npm publish 会带
```

---

## 2. 模块设计

### 2.1 `src/index.ts` — 入口模块

#### 职责

- 创建 `McpServer` 实例，设置服务名与版本
- 调用 `registerTools()` 注册全部工具
- 创建 `StdioServerTransport` 并连接
- 错误处理：启动失败时输出到 stderr 并退出

#### 核心流程

```
main()
  ├── new McpServer({ name: "devlib-kb", version: "1.0.0" })
  ├── registerTools(server)           // 委托给 tools.ts
  ├── new StdioServerTransport()
  ├── server.connect(transport)       // 开始监听 stdin
  └── console.error("已启动")          // 日志输出到 stderr
```

#### 关键约定

- **日志输出到 stderr**：MCP 协议使用 stdout 传输 JSON-RPC，任何非协议输出必须走 stderr
- **shebang 行**：`#!/usr/bin/env node`，支持直接作为可执行文件运行

---

### 2.2 `src/tools.ts` — 工具模块

#### 职责

- 定义 4 个 MCP 工具的名称、描述、参数 schema
- 实现 handler 逻辑，调用 `libraryLoader` 获取数据
- 将结果格式化为 MCP `CallToolResult`（`{ content: [{ type: "text", text }] }`）

#### 导出函数

```typescript
function registerTools(server: McpServer): void
```

调用 `server.registerTool(name, config, handler)` 注册每个工具。

#### 辅助函数

```typescript
function textContent(text: string): { content: [{ type: "text", text: string }] }
```

将纯文本包装为 MCP 标准返回结构。

#### 工具详细设计

##### 2.2.1 `list_libraries`

| 属性 | 值 |
|------|----|
| title | 列出所有开发库 |
| description | 列出知识库中所有已注册的开发库及其摘要（id、名称、简介、标签、所有可用版本、最新版本） |
| 参数 | 无 |
| 调用 | `listLibraries()` |
| 输出格式 | 无库时返回提示文本；有库时逐条列出，每条含名称、id、描述、标签、版本列表与最新版本 |

输出示例：
```
共 2 个库：

- **HTTP Client** (id: `http-client`)
  轻量级 HTTP 客户端...
  标签: HTTP, 网络
  版本: 1.2.0, 2.0.0（最新: 2.0.0）
```

##### 2.2.2 `get_library_info`

| 属性 | 值 |
|------|----|
| title | 获取开发库能力概述 |
| description | 根据 libraryId 获取指定开发库的能力概述（Markdown）... |
| 参数 | `libraryId`（必填，string）、`version`（可选，string） |
| 调用 | `getLibraryInfo(libraryId, version)` |
| 错误处理 | 库不存在 → 返回提示并建议调用 `list_libraries`；版本不存在 → 返回错误并列出可用版本；文档缺失 → 返回缺失路径 |

参数 schema (zod)：
```typescript
{
  libraryId: z.string().describe("库的唯一标识 id，如 \"example-lib\""),
  version: z.string().optional().describe("可选。指定版本号；不传则返回最新版本。"),
}
```

##### 2.2.3 `get_usage_guide`

| 属性 | 值 |
|------|----|
| title | 获取开发库使用方法 |
| description | 根据 libraryId 获取指定开发库的使用方法文档（Markdown）... |
| 参数 | `libraryId`（必填）、`version`（可选）、`topic`（可选） |
| 调用 | `getUsageGuide(libraryId, version, topic)` |
| topic 行为 | 不传 → 返回全文；传入 → 按 Markdown 标题分节，返回标题或正文含关键词的章节；无匹配 → 返回全文并附加提示 |

参数 schema (zod)：
```typescript
{
  libraryId: z.string().describe("库的唯一标识 id"),
  version: z.string().optional().describe("可选。指定版本号；不传则返回最新版本。"),
  topic: z.string().optional().describe("可选。指定主题关键词，仅返回相关章节。"),
}
```

##### 2.2.4 `search_libraries`

| 属性 | 值 |
|------|----|
| title | 搜索开发库 |
| description | 按关键词搜索（匹配 id、名称、简介、标签）... |
| 参数 | `query`（必填，string） |
| 调用 | `searchLibraries(query)` |
| 输出格式 | 无匹配 → 返回未找到提示；有匹配 → 同 list_libraries 的条目格式 |

---

### 2.3 `src/libraryLoader.ts` — 数据层模块

#### 职责

- **启动时解析配置**：CLI > env > 配置文件（`devlib-kb.config.json`，cwd）三层优先级
- 三者都未给 → `process.exit(1)`（fail-fast，stderr 给明确提示）
- `kbDir` 与 `kbUrl` 互斥；`kbDir` 必须绝对路径且存在，否则 exit 1
- 选定 `kbDir` → 本地 `readFileSync`；选定 `kbUrl` → HTTP `fetch`
- 按 libraryId 查找库条目
- 按 version 解析具体版本（支持 semver 比较）
- 加载 Markdown 文档全文
- 按 topic 提取文档章节
- 按关键词搜索库

#### 配置解析与数据源路由

```typescript
// 服务端配置文件（cwd/devlib-kb.config.json）字段
interface DevlibKbConfig {
  kbDir?: string;   // 本地 KB 目录（绝对路径）
  kbUrl?: string;   // 远程 HTTP KB URL
}

// 三层优先级合并：CLI > env > configFile
function resolveSource(): { source: Source; origin: string } {
  const cli = parseCliArgs();                       // --kb-dir= / --kb-url=
  const file = loadConfigFile();                   // cwd/devlib-kb.config.json
  const env = { kbDir: process.env.DEVLIB_KB_DIR, kbUrl: process.env.DEVLIB_KB_URL };

  const url = cli.kbUrl ?? env.kbUrl ?? file.kbUrl;  // 同字段内 CLI>env>file
  const dir = cli.kbDir ?? env.kbDir ?? file.kbDir;

  if (url && dir) throw new Error("KB 配置冲突：kbUrl 与 kbDir 互斥");
  if (url)  return { source: { kind: "remote", url }, origin: `URL via ${originOf(url)}` };
  if (dir)  {
    if (!isAbsolute(dir)) throw new Error("kbDir 必须绝对路径");
    if (!existsSync(dir)) throw new Error("kbDir 目录不存在");
    return { source: { kind: "local", dir: resolve(dir) }, origin: `dir via ${originOf(dir)}` };
  }
  throw new Error("未配置 KB 数据源 …");  // → 调用方 catch 后 process.exit(1)
}

// I/O 抽象：根据 source.kind 走本地或 HTTP
async function readText(relPath: string): Promise<string> {
  if (source.kind === "remote") {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(buildUrl(relPath), { headers });
    if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
    return res.text();
  }
  return readFileSync(join(source.dir, relPath), "utf-8");
}
```

> v3 与 v2 的核心差异：v2 把 `libraries/` 路径写死为包内 `PROJECT_ROOT/libraries`（默认读包内）；v3 **不读包内任何路径**，`kbDir` 必须由配置显式给出，且必须是绝对路径。npm 包不再携带 `libraries/`。

#### 类型定义

```typescript
interface VersionEntry {
  version: string;      // 语义化版本号 "1.0.0"
  infoDoc: string;      // info.md 相对路径（本地 kbDir 或远程 kbUrl 通用）
  usageDoc: string;     // usage.md 相对路径
}

interface LibraryEntry {
  id: string;
  name: string;
  description: string;
  tags: string[];
  versions: VersionEntry[];
}

interface Registry {
  libraries: LibraryEntry[];
}

interface LibrarySummary {        // 列表/搜索返回的摘要
  id: string;
  name: string;
  description: string;
  tags: string[];
  versions: string[];
  latestVersion: string;
}

interface MarkdownSection {       // 内部：文档分节
  heading: string;
  body: string;
}
```

#### 导出函数（全部 async）

| 函数 | 签名 | 说明 |
|------|------|------|
| `loadRegistry` | `() => Promise<Registry>` | 按数据源读取并解析 config.json；不可达或格式错误时抛异常 |
| `listLibraries` | `() => Promise<LibrarySummary[]>` | 返回所有库摘要（含版本列表与最新版本），不读取 md 正文 |
| `findLibrary` | `(libraryId: string) => Promise<LibraryEntry \| null>` | 按 id 查找库条目 |
| `listVersions` | `(libraryId: string) => Promise<string[] \| null>` | 获取库的所有版本号 |
| `getLibraryInfo` | `(libraryId: string, version?: string) => Promise<string>` | 返回 info.md 内容；库/版本不存在或文档缺失时返回错误提示文本 |
| `getUsageGuide` | `(libraryId: string, version?: string, topic?: string) => Promise<string>` | 返回 usage.md 内容；支持 topic 章节过滤 |
| `searchLibraries` | `(query: string) => Promise<LibrarySummary[]>` | 按关键词搜索，匹配 id/name/description/tags |

#### 内部函数

| 函数 | 签名 | 说明 |
|------|------|------|
| `loadConfigFile` | `() => DevlibKbConfig` | 读取 cwd 下 `devlib-kb.config.json`；不存在/损坏返回 `{}` |
| `parseCliArgs` | `() => CliArgs` | 解析 `--kb-dir=` / `--kb-url=` |
| `resolveSource` | `() => { source: Source; origin: string }` | 三层合并（CLI>env>file），互斥校验，未配置抛错 |
| `readText` | `(relPath: string) => Promise<string>` | I/O 抽象：根据 source.kind 走本地 readFileSync 或 HTTP fetch |
| `readJSON` | `(relPath: string) => Promise<T>` | 包装 readText + JSON.parse |
| `buildRemoteUrl` | `(relPath: string) => string` | 拼接 kbUrl + relPath，处理末尾斜杠 |
| `extractSections` | `(content: string) => MarkdownSection[]` | 按 Markdown 标题行（`#{1,6}`）拆分文档为章节 |
| `toSummary` | `(lib: LibraryEntry) => LibrarySummary` | 将 LibraryEntry 转为摘要，附带版本列表与最新版本 |
| `resolveVersion` | `(lib: LibraryEntry, version?: string) => VersionEntry \| null` | 版本解析：空则返回最新，精确匹配则返回对应版本 |
| `pickLatest` | `(versions: string[]) => string` | 从版本号数组中选出最新的（semver 降序排列取第一个） |
| `compareSemver` | `(a: string, b: string) => number` | 语义化版本比较，返回负/零/正 |
| `parseSemver` | `(version: string) => [number, number, number]` | 解析版本号为三元组，无效输入视为 `[0, 0, 0]` |
| `seedLocalKbDirIfEmpty` | `() => { seeded: boolean; reason?: string }` | dev-time 辅助：把包内 libraries/ 种子拷到 `DEVLIB_KB_DIR`（仅源码态有效） |

#### 关键算法

##### 版本解析流程 (`resolveVersion`)

```
输入: lib (LibraryEntry), version (string | undefined)

1. version 为空或空白？
   ├─ 是 → pickLatest(所有版本号) → 找到对应 VersionEntry → 返回
   │       (若 versions 为空数组，返回 null)
   └─ 否 → 继续

2. 在 lib.versions 中查找 version === version 的条目
   ├─ 找到 → 返回该 VersionEntry
   └─ 未找到 → 返回 null
```

##### semver 比较 (`compareSemver` + `parseSemver`)

```
parseSemver("2.1.3")  → [2, 1, 3]
parseSemver("2.1")    → [2, 1, 0]
parseSemver("abc")    → [0, 0, 0]

compareSemver(a, b):
  pa = parseSemver(a), pb = parseSemver(b)
  for i in 0..2:
    if pa[i] !== pb[i]: return pa[i] - pb[i]
  return 0

pickLatest(versions):
  return [...versions].sort((a, b) => compareSemver(b, a))[0]
  // 降序排列，第一个即最新
```

##### topic 章节过滤 (`extractSections` + `getUsageGuide`)

```
输入: content (Markdown 全文), topic (关键词)

1. extractSections(content):
   遍历每一行
   - 匹配 /^#{1,6}\s+/ 的行 → 新章节开始，保存上一章节
   - 其他行 → 追加到当前章节 body
   返回 MarkdownSection[]

2. keyword = topic.toLowerCase()
   matched = sections.filter(s =>
     s.heading.toLowerCase().includes(keyword) ||
     s.body.toLowerCase().includes(keyword)
   )

3. matched 为空？
   ├─ 是 → 返回 "未找到相关内容" 提示 + 全文
   └─ 否 → 用 "\n\n---\n\n" 连接各章节返回
```

#### 错误处理策略

`getLibraryInfo` 和 `getUsageGuide` 不抛异常，而是返回**友好的文本提示**（因为 MCP 工具的返回值是给 LLM 看的文本）：

| 场景 | 返回文本 |
|------|----------|
| 库不存在 | `错误: 找不到 ID 为 "xxx" 的库。请先调用 list_libraries 查看可用的库。` |
| 版本不存在 | `错误: 库 "XXX" 不存在版本 "x.x.x"。可用版本: 1.0.0, 2.0.0。` |
| 文档缺失（本地模式） | `错误: 库 "XXX" v1.0.0 的能力概述文档加载失败（本地目录: <abs path>/<rel>）: <原因>` |
| 文档缺失（HTTP 模式） | `错误: 库 "XXX" v1.0.0 的能力概述文档加载失败（远端 KB: <url>/<rel>）: <原因>` |

`loadRegistry` 则**抛异常**（在服务启动或首次调用时触发，属于配置级错误）：

| 场景 | 异常消息 |
|------|----------|
| config.json 不可达 | `库注册表加载失败（<SOURCE_DESC>/config.json）: <网络或磁盘错误>` |
| JSON 解析失败 | （同上，加载失败） |
| 缺少 libraries 数组 | `config.json 格式错误: 缺少 "libraries" 数组` |

`SOURCE_DESC` 在启动时确定（`"本地目录: <abs path>"` 或 `"远端 KB: <url>"`）。

---

## 3. 数据文件规范

### 3.1 config.json

```json
{
  "libraries": [
    {
      "id": "<唯一标识>",
      "name": "<显示名称>",
      "description": "<一句话简介>",
      "tags": ["<标签1>", "<标签2>"],
      "versions": [
        {
          "version": "<语义化版本号>",
          "infoDoc": "<library-id>/<version>/info.md",
          "usageDoc": "<library-id>/<version>/usage.md"
        }
      ]
    }
  ]
}
```

**约束**：
- `id` 全局唯一，建议用 kebab-case
- `versions` 至少包含一个版本
- `infoDoc` / `usageDoc` 路径相对于 `libraries/` 目录
- 版本号建议遵循 semver（`MAJOR.MINOR.PATCH`），非 semver 格式在比较时视为 `0.0.0`

### 3.2 info.md 推荐结构

```markdown
# <库名>

> 版本: x.x.x | 标签: ...

## 简介
（一段话描述库的用途）

## 核心能力
| 能力 | 说明 |
|------|------|
| ... | ... |

## 适用场景
- ...

## 不适用场景
- ...

## 依赖与兼容性
- ...
```

### 3.3 usage.md 推荐结构

```markdown
# <库名> — 使用方法

## 安装
（安装命令，标明版本号）

## 基本用法
（完整可运行代码示例）

## API 参考
### funcName(params)
| 参数 | 类型 | 说明 |
|------|------|------|

## 代码示例
（进阶场景示例）

## 常见问题
### Q: ...
```

---

## 4. 编译与运行

### 4.1 TypeScript 配置 (tsconfig.json)

| 配置项 | 值 | 说明 |
|--------|----|------|
| `target` | `ES2022` | 编译目标 |
| `module` | `NodeNext` | ESM 模块系统 |
| `moduleResolution` | `NodeNext` | Node 风格模块解析 |
| `rootDir` | `src` | 源码目录 |
| `outDir` | `dist` | 输出目录 |
| `strict` | `true` | 严格类型检查 |
| `resolveJsonModule` | `true` | 允许 import JSON（备用） |
| `types` | `["node"]` | 显式声明 Node 类型，消除 IDE 的 `process` 未定义告警 |

### 4.2 package.json 关键配置

| 配置项 | 值 |
|--------|----|
| `type` | `"module"` — ESM 模块 |
| `version` | `"3.0.0"` |
| `files` | `["dist", "README.md", "devlib-kb.config.example.json"]` — **不含 libraries/** |
| `bin` | `{ "devlib-kb": "dist/index.js" }` — `npx -y devlib-kb` 入口 |
| `scripts.build` | `tsc` |
| `scripts.start` | `node dist/index.js` |
| `scripts.dev` | `tsx src/index.ts` |
| `scripts.seed` | `tsx scripts/seed-kb.ts` — 首次部署拷贝种子到 kbDir |
| `scripts.inspect` | `npx @modelcontextprotocol/inspector node dist/index.js` |
| `scripts.pack:dry` | `npm pack --dry-run` — 预览发布包内容 |
| `scripts.inspect:remote` | `npx @modelcontextprotocol/inspector node dist/index.js -- --kb-url=http://localhost:8123` |
| `scripts.pack:dry` | `npm pack --dry-run` — 预览发布包内容 |

### 4.3 依赖

| 依赖 | 版本 | 用途 |
|------|------|------|
| `@modelcontextprotocol/sdk` | ^1.12.1 | MCP 服务端 SDK |
| `zod` | ^3.24.1 | 工具参数 schema 定义与校验 |
| `@types/node` | ^22.10.0 | Node.js 类型定义 (dev) |
| `tsx` | ^4.19.2 | 开发期免编译运行 TypeScript (dev) |
| `typescript` | ^5.7.2 | TypeScript 编译器 (dev) |

### 4.4 import 路径约定

SDK 子模块通过精确路径导入（非 bare import）：

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
```

本地模块使用 `.js` 扩展名（NodeNext 模块解析要求）：

```typescript
import { registerTools } from "./tools.js";
import { listLibraries } from "./libraryLoader.js";
```

---

## 5. 热重载机制

### 5.1 设计

所有数据读取函数（`loadRegistry`、`getLibraryInfo`、`getUsageGuide`）**不维护任何内存缓存**，每次调用都实时从数据源（本地 `readFileSync` 或 HTTP `fetch`）拉取最新内容。

### 5.2 效果

| 操作 | 是否需要重启 | 说明 |
|------|-------------|------|
| 修改 kbDir 下的 `config.json` | 否 | 下次调用 `loadRegistry()` 时读取新内容 |
| 修改 kbDir 下的 `info.md` / `usage.md` | 否 | 下次调用 `getLibraryInfo()` / `getUsageGuide()` 时读取新内容 |
| 新增库文件夹 + 注册 | 否 | 下次 `list_libraries` 即可见 |
| 修改 kbUrl 指向的 KB 服务端文件 | 否 | 下次调用 HTTP GET 即可见 |
| **改 `devlib-kb.config.json`（切换 kbDir/kbUrl）** | **是** | 配置在启动时解析，运行时不变；需重启进程 |
| 修改 src/ 下 TypeScript 代码 | 是 | 需 `npm run build` + 重启（重发 npm 包时） |

### 5.3 性能考量

- 本地模式（kbDir）：每次工具调用一次 `readFileSync`，毫秒级
- HTTP 模式（kbUrl）：每次一次 HTTP GET；大流量时在 KB 服务端做响应缓存
- 无内存缓存保留热重载优势，详见 [§6 数据源模式选择](#6-数据源模式选择)

---

## 6. 数据源模式选择

v3 两种数据源的核心取舍：**节省网络 vs 多 agent 共享实时同步**。两种都需显式配置（无隐式默认）。

### 6.1 本地目录模式（kbDir，推荐用于：单一 KB，无频繁更新）

```
配置: devlib-kb.config.json → { "kbDir": "/var/lib/devlib-kb/libraries" }
数据源: 本地目录 readFileSync
```

**优势**：

- ✅ 工具调用零网络开销（最快）
- ✅ 不依赖任何外部服务，离线可用
- ✅ 安全隔离，知识内容不外传

**代价**：

- 多 agent 各自维护一份 kbDir 内容，不会自动同步（可用共享挂载/NFS 缓解）

### 6.2 HTTP 远程模式（kbUrl，推荐用于：KB 频繁更新 / 多 agent 共享）

```
配置: devlib-kb.config.json → { "kbUrl": "https://kb.../libraries" }
数据源: HTTP GET 远程 KB
```

**优势**：

- KB 修改一次，全部 agent 立即看到
- KB 服务端可独立加权限 / 鉴权
- npm 包更新与 KB 更新完全解耦

**代价**：

- 每次工具调用都有 HTTP 请求
- KB 服务需要在线可达

### 6.3 选择决策树

```
KB 文档多久更新一次？
│
├─ 月级或更少 ────────────────────→ kbDir 本地模式
│
├─ 周级
│   ├─ 所有 agent 共享同一份内容？ ──→ kbDir（共享挂载）或 kbUrl
│   └─ 不同 agent 各自维护？ ──────→ kbDir 本地模式
│
└─ 日级或更频繁 ────────────────────→ kbUrl HTTP 模式
```

---

## 7. 测试策略

### 7.1 已验证场景

通过 stdio 直接发送 JSON-RPC 消息进行端到端测试：

| 测试 | 验证点 |
|------|--------|
| `initialize` 握手 | 返回正确的 serverInfo 与 capabilities |
| `tools/list` | 4 个工具定义完整，schema 正确 |
| `list_libraries` | 返回库列表含版本信息与最新版本标记 |
| `get_library_info` 不传 version | 默认返回最新版本 (v2.0.0) |
| `get_library_info` 指定 1.0.0 | 返回 v1.0.0 内容，且不含 v2 新增内容（如"管道式处理"） |
| `get_library_info` 指定不存在版本 | 返回错误 + 可用版本列表 |
| `get_usage_guide` + topic | 返回匹配章节 |
| `search_libraries` | 关键词匹配 id/name/description/tags |
| **未配置**（v3） | 无配置文件/CLI/env → 进程 exit 1，stderr 打印配置错误提示 |
| **配置文件**（v3） | cwd 下 `devlib-kb.config.json` 含 kbDir → 正常启动，origin=config-file |
| **kbDir 本地模式**（v3） | stderr 打印 "KB 数据源: 本地目录 ..."，工具调用走 readFileSync |
| **kbUrl HTTP 模式**（v3） | stderr 打印 "KB 数据源: HTTP 远程拉取 ..."，工具调用走 fetch |
| **优先级**（v3） | CLI > env > 配置文件；同字段高优先级覆盖低优先级 |
| **互斥校验**（v3） | kbDir 与 kbUrl 同时给 → exit 1，提示冲突及各自来源 |
| **kbDir 路径校验**（v3） | 相对路径或不存在 → exit 1 |
| 热重载 | 同一进程中途修改 KB 内 config.json，下次调用立即读取新内容 |

### 7.2 建议补充的测试

| 场景 | 方式 |
|------|------|
| config.json 格式错误 | 单元测试 `loadRegistry()` 抛出正确异常 |
| 空知识库 | config.json 中 libraries 为空数组时 `list_libraries` 的输出 |
| 文档路径不存在 | infoDoc/usageDoc 指向不存在的文件时的错误提示 |
| 版本号为非 semver 格式 | 如 "latest"、"v1.0" 的比较行为 |
| topic 无匹配 | usage.md 中无相关章节时的返回内容 |
