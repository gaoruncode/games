# 开发库知识库 MCP 服务 (devlib-kb)

一个基于 [Model Context Protocol](https://modelcontextprotocol.io/) 的本地知识库服务，让 LLM 能够查询企业私有开发库的**能力概述**与**使用方法**。

所有知识内容以 Markdown 文档形式本地存储，纯本地运行，无网络依赖。

## 特性

- 🔒 **纯本地**：知识内容打包在 `libraries/` 目录，适合企业私有资源
- 📝 **自然语言友好**：知识用 Markdown 编写，LLM 原生理解，编写维护直观
- 🔌 **标准 MCP**：基于官方 TypeScript SDK，stdio 传输，可被 ZCode / Claude Desktop 等客户端直接调用
- 🔧 **4 个工具**：列出库、查能力、查用法、搜索库
- 📦 **零代码扩展**：添加新库只需「建文件夹 + 写两个 md + 改 config.json」
- 🔄 **无需重启**：知识内容（`libraries/` 下的文件）增删改后立即生效，下一次 LLM 调用自动读取最新内容，无需重启服务
- 🏷️ **多版本支持**：同一库可同时保存多个版本，查询时可指定版本，默认返回最新

## 快速开始

### 1. 安装依赖 & 编译

```bash
cd mcp
npm install
npm run build
```

### 2. 运行

```bash
# 编译后运行
npm start

# 或开发期直接用 tsx 运行（免编译）
npm run dev
```

### 3. 用 MCP Inspector 调试（可选）

```bash
npm run inspect
```

这会启动一个 Web 界面，可以手动调用各个工具查看返回结果。

## 在 ZCode 中配置

在 ZCode 的 MCP 配置中添加：

```json
{
  "mcpServers": {
    "devlib-kb": {
      "command": "node",
      "args": ["C:\\Users\\Administrator\\Desktop\\games\\mcp\\dist\\index.js"]
    }
  }
}
```

开发期也可用 `npx tsx` 免编译运行：

```json
{
  "mcpServers": {
    "devlib-kb": {
      "command": "npx",
      "args": ["tsx", "C:\\Users\\Administrator\\Desktop\\games\\mcp\\src\\index.ts"]
    }
  }
}
```

## 暴露的工具

| 工具名 | 参数 | 作用 |
|--------|------|------|
| `list_libraries` | 无 | 列出所有库的 id、名称、简介、标签、**所有可用版本**、最新版本 |
| `get_library_info` | `libraryId`（必填）、`version`（可选） | 返回指定库的能力概述（Markdown）；不传 version 返回最新版本 |
| `get_usage_guide` | `libraryId`（必填）、`version`（可选）、`topic`（可选） | 返回使用方法与代码示例；不传 version 返回最新版本；提供 topic 时仅返回相关章节 |
| `search_libraries` | `query`（必填） | 按关键词在名称、简介、标签中搜索，返回匹配的库列表（含可用版本） |

> **版本解析规则**：`version` 参数不传时，自动返回语义化最新的版本（如 `2.0.0` > `1.0.0`）。
> 传入精确版本号则返回对应版本；版本不存在则返回错误并列出可用版本。

## 添加新的开发库

添加一个企业私有库只需 3 步：

### 第 1 步：创建库文件夹与版本子文件夹

在 `libraries/` 下新建一个以库 id 命名的文件夹，再在其中按版本号建子文件夹：

```
libraries/
└── my-utils/
    ├── 1.0.0/
    │   ├── info.md
    │   └── usage.md
    └── 2.1.0/
        ├── info.md
        └── usage.md
```

> 同一库可保存多个版本；若只需单版本，放一个版本子文件夹即可。

### 第 2 步：编写 Markdown 文档

每个版本文件夹下放两个文件：

**`info.md`** — 能力概述（这个库能做什么）：

```markdown
# My Utils v1.0.0

## 简介
一句话描述这个库的用途。

## 核心能力
| 能力 | 说明 |
|------|------|
| ... | ... |

## 适用场景
- 场景一
- 场景二
```

**`usage.md`** — 使用方法（怎么用）：

```markdown
# My Utils — 使用方法

## 安装
npm install @my-org/my-utils@1.0.0

## 基本用法
（代码示例）

## API 参考
（各函数的签名、参数、返回值）

## 常见问题
（FAQ）
```

> 参考 `libraries/example-lib/` 下各版本的示例文件了解完整格式。

### 第 3 步：在 config.json 中注册

编辑 `libraries/config.json`，在 `libraries` 数组中添加条目，`versions` 数组列出所有版本：

```json
{
  "id": "my-utils",
  "name": "My Utils",
  "description": "内部通用工具函数库",
  "tags": ["工具", "内部"],
  "versions": [
    {
      "version": "1.0.0",
      "infoDoc": "my-utils/1.0.0/info.md",
      "usageDoc": "my-utils/1.0.0/usage.md"
    },
    {
      "version": "2.1.0",
      "infoDoc": "my-utils/2.1.0/info.md",
      "usageDoc": "my-utils/2.1.0/usage.md"
    }
  ]
}
```

保存后立即生效，无需修改任何代码，也无需重启服务。

> **为什么不需要重启？** 本服务每次工具调用时都从磁盘实时读取 `config.json` 和 Markdown 文件，没有内存缓存。因此 `libraries/` 下的任何修改（新增库、修改文档、添加版本）保存后，下一次 LLM 调用自动读到最新内容。
>
> **唯一需要重启的情况**：修改了 MCP 服务自身的代码（`src/` 下的 TypeScript），需要 `npm run build` 后重启进程。知识内容的增删改永远不需要重启。

## 项目结构

```
mcp/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts            # 入口：创建 MCP Server，启动 stdio 传输
│   ├── tools.ts            # 4 个工具的定义与 handler
│   └── libraryLoader.ts    # 读取 config.json，加载 Markdown，版本解析
├── libraries/
│   ├── config.json         # 库注册表（索引）
│   └── example-lib/        # 示例库（格式模板）
│       ├── 1.0.0/
│       │   ├── info.md     # v1.0.0 能力概述
│       │   └── usage.md    # v1.0.0 使用方法
│       └── 2.0.0/
│           ├── info.md     # v2.0.0 能力概述
│           └── usage.md    # v2.0.0 使用方法
└── dist/                   # 编译输出（npm run build 后生成）
```

## 技术栈

- Node.js + TypeScript（ES2022、NodeNext 模块）
- `@modelcontextprotocol/sdk`（官方 MCP TypeScript SDK）
- `zod`（参数校验）
- stdio 传输

## 许可证

MIT
