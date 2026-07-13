# 开发库知识库 MCP 服务 (devlib-kb)

一个基于 [Model Context Protocol](https://modelcontextprotocol.io/) 的 MCP 服务，让 LLM 查询企业私有开发库的**能力概述**与**使用方法**。

> **v3.0 核心设计**：
> - npm 包**只携带代码，绝不携带文档**——避免"文档版本被 npm 包版本凝固"
> - 文档位置由服务侧**显式配置**，未配置则启动失败
> - 配置走**配置文件**最直观，CLI/env 也能临时覆盖
> - 支持本地目录（零网络）与 HTTP 远程 KB 两种数据源

---

## 这是给谁用的

| 角色 | 关心什么 | 看哪一节 |
|------|---------|---------|
| **MCP 部署者**（运维/agent owner） | 怎么配 KB 路径、怎么启动 | [→ 配置数据源](#配置数据源) |
| **KB owner**（文档维护） | 怎么写文档、放哪 | [→ KB owner 视角](#kb-owner-视角维护文档) |

---

## 一分钟上手

1. **安装**（agent 端任选其一）：

   ```bash
   npx -y devlib-kb           # 临时跑
   npm i -g devlib-kb          # 全局装
   ```

2. **写一份配置文件**（放在 devlib-kb 进程的 cwd 下，文件名 `devlib-kb.config.json`）：

   ```json
   {
     "kbDir": "/var/lib/devlib-kb/libraries"
   }
   ```

   或指向远程 KB：

   ```json
   {
     "kbUrl": "https://kb.your-company.com/libraries"
   }
   ```

3. **启动**。完成。

> 没配置文件、也没 CLI/env？进程会**启动失败**，stderr 给出明确提示。

---

## 配置数据源

### 配置方式（三选一，优先级从高到低）

| 优先级 | 方式 | 示例 | 适用 |
|--------|------|------|------|
| ① 最高 | CLI 参数 | `devlib-kb --kb-dir=/path` 或 `--kb-url=https://...` | 临时覆盖、脚本 |
| ② | 环境变量 | `DEVLIB_KB_DIR=/path` 或 `DEVLIB_KB_URL=https://...` | 容器化、CI |
| ③ 最低 | **配置文件** | cwd 下 `devlib-kb.config.json` | **日常推荐，最直观** |

三者可组合：高优先级覆盖低优先级。但 `kbDir` 和 `kbUrl` **互斥**——同时出现则启动失败。

### 配置文件格式

文件名固定 `devlib-kb.config.json`，放在 devlib-kb 进程的工作目录（cwd）下。字段二选一：

```json
{
  "kbDir": "/var/lib/devlib-kb/libraries"
}
```

或：

```json
{
  "kbUrl": "https://kb.your-company.com/libraries"
}
```

包内附带 [`devlib-kb.config.example.json`](devlib-kb.config.example.json) 作为模板，复制改一下即可。

### 配置文件查找位置

- **当前工作目录**（cwd）下的 `devlib-kb.config.json`
- 不会递归向上查找，不会去 `~` 找——**就在 cwd**

> 这意味着：通常把 devlib-kb 部署在固定目录（如 `/opt/devlib-kb`），并把 `devlib-kb.config.json` 也放在那。MCP client 启动 devlib-kb 时把 cwd 设到该目录即可。

### 三种数据源对比

| 模式 | 字段 | 网络开销 | 适合 |
|------|------|---------|------|
| 本地目录 | `kbDir` | **零**（每次 `readFileSync`） | 文档不常变、单机/单 agent、对延迟敏感 |
| HTTP 远程 | `kbUrl` | 每次调用一次 HTTP GET | 多 agent 共享、文档频繁更新、需要集中鉴权 |

---

## KB owner 视角：维护文档

### 文档结构

```
<KB 根目录>/                    ← kbDir 指向这里，或 kbUrl 的根
├── config.json                 ← 库注册表（索引）
└── <library-id>/
    └── <version>/
        ├── info.md             ← 能力概述（能做什么）
        └── usage.md            ← 使用方法（怎么用，含代码示例）
```

### config.json

```json
{
  "libraries": [
    {
      "id": "pay-utils",
      "name": "支付工具库",
      "description": "内部统一的支付/退款/对账 SDK",
      "tags": ["支付", "金融"],
      "versions": [
        { "version": "1.0.0", "infoDoc": "pay-utils/1.0.0/info.md", "usageDoc": "pay-utils/1.0.0/usage.md" },
        { "version": "2.1.0", "infoDoc": "pay-utils/2.1.0/info.md", "usageDoc": "pay-utils/2.1.0/usage.md" }
      ]
    }
  ]
}
```

### info.md / usage.md 推荐结构

**info.md**：库简介、核心能力（表格）、适用/不适用场景、依赖与兼容性。

**usage.md**：安装、基本用法（完整代码示例）、API 参考、进阶示例、FAQ。

### 首次部署：从代码库种子初始化

代码仓库保留了一份示例 `libraries/`（不入 npm 包，仅源码仓库可见）。首次部署到目标机器时，用 seed 脚本一键拷贝：

```bash
# 在源码仓库目录下
DEVLIB_KB_DIR=/var/lib/devlib-kb/libraries npm run seed
# 或
npm run seed -- --kb-dir=/var/lib/devlib-kb/libraries
```

之后该目录就是独立内容，与代码仓库解耦，可独立用 git 管理。

### 修改 / 增删文档

| 操作 | 是否需改 devlib-kb 配置 | 是否需重启 devlib-kb |
|------|------------------------|---------------------|
| 修改 config.json | 否 | 否（下次调用即时生效） |
| 修改 info.md / usage.md | 否 | 否 |
| 新增库 / 新版本 | 否 | 否 |
| **改 KB 路径** | 改 `devlib-kb.config.json` | **是**（重启进程读新配置） |

> **热重载**：每次工具调用实时读盘 / HTTP 拉取，无内存缓存。文档改了，下次调用立即看到。

---

## MCP 暴露的工具（4 个）

| 工具名 | 参数 | 作用 |
|--------|------|------|
| `list_libraries` | 无 | 列出所有库的 id、名称、简介、标签、**所有可用版本**、最新版本 |
| `get_library_info` | `libraryId`、`version`(可选) | 返回指定库的能力概述（Markdown）；不传 version 返回最新版本 |
| `get_usage_guide` | `libraryId`、`version`(可选)、`topic`(可选) | 返回使用方法与代码示例；提供 topic 仅返回相关章节 |
| `search_libraries` | `query`(必填) | 按关键词在名称、简介、标签中搜索，返回匹配的库列表 |

> 版本解析：`version` 不传时按 semver 自动返回最新版；不存在则返回错误并列出可用版本。

---

## agent 接入示例

agent 配置（典型）——把 cwd 指向放有 `devlib-kb.config.json` 的目录：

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

其中 `/opt/devlib-kb/devlib-kb.config.json` 内容为 `{ "kbDir": "/var/lib/devlib-kb/libraries" }`。

不想用配置文件、走 env 的场景（如容器）：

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

---

## npm 包结构

`npm publish` 出去的 tarball：

```
dist/                                  ← 编译产物
├── index.js
├── libraryLoader.js
└── tools.js
devlib-kb.config.example.json          ← 配置模板
README.md
package.json
```

**不携带 `libraries/`**——文档必须独立管理与部署。

---

## 设计原则

1. **包不携带文档**：避免文档版本被 npm 包版本凝固；依赖方不必为文档更新升级包
2. **配置显式**：未配置则启动失败，拒绝隐式行为（不猜路径、不读包内资源）
3. **配置直观**：配置文件是首选方式，比 CLI/env 更易读、易审阅
4. **本地优先**：默认数据源是本地目录（零网络），HTTP 是可选项
5. **热重载**：每次工具调用实时读取，文档改了立即生效

---

## 项目结构（源码仓库）

```
mcp/                                   ← MCP 服务源码仓库
├── package.json                       # name=devlib-kb, version=3.0.0
├── tsconfig.json
├── README.md                          # 本文件
├── devlib-kb.config.example.json      # 配置模板（随包发布）
├── docs/{HLD.md,LLD.md}               # 设计文档
├── scripts/seed-kb.ts                 # 首次部署：拷贝种子到 kbDir
├── src/
│   ├── index.ts                       # 入口：McpServer + stdio
│   ├── tools.ts                       # 4 个工具定义与 handler
│   └── libraryLoader.ts               # 配置解析（CLI>env>file）+ 本地/HTTP I/O
├── libraries/                         # ★仅源码仓库可见，不入 npm 包；用作 seed 源
│   ├── config.json
│   └── example-lib/{1.0.0,2.0.0}/{info.md,usage.md}
└── dist/                              # 编译输出（npm publish 会带）
```

---

## 技术栈

- Node.js >= 18（内置 `fetch`）
- `@modelcontextprotocol/sdk`（官方 MCP TypeScript SDK）
- `zod`（参数校验）
- stdio 传输

## 许可证

MIT
