import { readFileSync, existsSync, cpSync, mkdirSync, statSync } from "node:fs";
import { join, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ── 类型定义 ──────────────────────────────────────────────

/** 库的某个版本条目 */
export interface VersionEntry {
  version: string;
  infoDoc: string;
  usageDoc: string;
}

/** 库注册表中的单个库条目 */
export interface LibraryEntry {
  id: string;
  name: string;
  description: string;
  tags: string[];
  versions: VersionEntry[];
}

/** 注册表结构 */
interface Registry {
  libraries: LibraryEntry[];
}

/** 列表/搜索结果中返回的库摘要 */
export interface LibrarySummary {
  id: string;
  name: string;
  description: string;
  tags: string[];
  versions: string[];
  latestVersion: string;
}

// ── 数据源配置 ──────────────────────────────────────────────

/**
 * 服务端配置（devlib-kb.config.json）：
 *
 * 字段（二选一，互斥）：
 *   kbDir: "/abs/path/to/libraries"  本地 KB 目录
 *   kbUrl: "https://kb.../libraries" 远程 HTTP KB 服务
 *
 * 配置按以下优先级（高 → 低）：
 *   1. CLI 参数：     --kb-dir=<path> | --kb-url=<url>
 *   2. 环境变量：     DEVLIB_KB_DIR | DEVLIB_KB_URL
 *   3. 配置文件：     ./devlib-kb.config.json（cwd）
 *
 * 三者都未给 → 启动失败，stderr 报错 exit 1。
 */
interface DevlibKbConfig {
  kbDir?: string;
  kbUrl?: string;
}

// ── 数据源解析（必须显式配置）────────────────────────────────

const CONFIG_FILE_NAME = "devlib-kb.config.json";

/** 读取并解析配置文件（cwd），不存在/损坏时按"无配置"处理 */
function loadConfigFile(): DevlibKbConfig {
  const path = join(process.cwd(), CONFIG_FILE_NAME);
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, "utf-8");
  try {
    const cfg = JSON.parse(raw) as DevlibKbConfig;
    if (typeof cfg !== "object" || cfg === null) {
      console.error(`[devlib-kb] ${CONFIG_FILE_NAME} 格式错误：顶层必须是对象`);
      return {};
    }
    return cfg;
  } catch (e) {
    console.error(`[devlib-kb] ${CONFIG_FILE_NAME} 解析失败: ${(e as Error).message}`);
    return {};
  }
}

interface CliArgs {
  kbDir?: string;
  kbUrl?: string;
}

function parseCliArgs(): CliArgs {
  const out: CliArgs = {};
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--kb-dir=")) out.kbDir = arg.slice("--kb-dir=".length);
    else if (arg.startsWith("--kb-url=")) out.kbUrl = arg.slice("--kb-url=".length);
  }
  return out;
}

/**
 * 三层配置合并：CLI > env > configFile
 * 返回的是"准备好要被消费的对象"，并打印一行来源日志。
 */
function resolveSource(): { source: Source; origin: string } {
  const cli = parseCliArgs();
  const file = loadConfigFile();
  const env = {
    kbDir: process.env.DEVLIB_KB_DIR,
    kbUrl: process.env.DEVLIB_KB_URL,
  };

  // === kbUrl 解析 ===
  // 按优先级：CLI > env > configFile
  const url =
    cli.kbUrl ??
    env.kbUrl ??
    file.kbUrl;

  // === kbDir 解析 ===
  const dir =
    cli.kbDir ??
    env.kbDir ??
    file.kbDir;

  const urlOrigin = cli.kbUrl ? "CLI"
    : env.kbUrl ? "env"
    : file.kbUrl ? "config-file"
    : null;
  const dirOrigin = cli.kbDir ? "CLI"
    : env.kbDir ? "env"
    : file.kbDir ? "config-file"
    : null;

  if (url && dir) {
    throw new Error(
      "KB 配置冲突：不能同时指定 KB URL（kbUrl）和 KB 目录（kbDir）。\n" +
        `  kbUrl 来自 ${urlOrigin}: ${url}\n` +
        `  kbDir 来自 ${dirOrigin}: ${dir}\n` +
        "请只保留其一。"
    );
  }

  if (url) {
    return { source: { kind: "remote", url }, origin: `URL via ${urlOrigin}` };
  }
  if (dir) {
    if (!isAbsolute(dir)) {
      throw new Error(
        `KB 目录路径必须是绝对路径：${dir}\n（来自 ${dirOrigin}，不接受相对路径，避免 cwd 漂移）`
      );
    }
    if (!existsSync(dir)) {
      throw new Error(
        `KB 目录不存在：${dir}\n（来自 ${dirOrigin}）\n` +
          `请先 mkdir 该目录并放入 config.json + 各库 md；或切换到 kbUrl 模式。`
      );
    }
    return { source: { kind: "local", dir: resolve(dir) }, origin: `dir via ${dirOrigin}` };
  }

  throw new Error(
    "未配置 KB 数据源。MCP 服务需要显式指定文档位置（npm 包不再携带 libraries/）。\n" +
      "三种配置方式（优先级从高到低，至少给出其一）：\n" +
      `  1. CLI 参数    devlib-kb --kb-dir=/path/to/libraries\n` +
      `                  devlib-kb --kb-url=https://kb.example.com/libraries\n` +
      `  2. 环境变量    DEVLIB_KB_DIR=/path/to/libraries\n` +
      `                  DEVLIB_KB_URL=https://kb.example.com/libraries\n` +
      `  3. 配置文件    ./${CONFIG_FILE_NAME}\n` +
      `                  { "kbDir": "/path/to/libraries" }   // 或\n` +
      `                  { "kbUrl": "https://kb.../libraries" }\n`
  );
}

type Source =
  | { kind: "local"; dir: string }
  | { kind: "remote"; url: string };

const SOURCE_INIT: { source: Source; origin: string } = ((): { source: Source; origin: string } => {
  try {
    return resolveSource();
  } catch (e) {
    console.error(`[devlib-kb] 配置错误: ${(e as Error).message}`);
    process.exit(1);
  }
})();
const SOURCE: Source = SOURCE_INIT.source;
const SOURCE_ORIGIN: string = SOURCE_INIT.origin;

if (SOURCE.kind === "local") {
  console.error(`[devlib-kb] KB 数据源: 本地目录 ${SOURCE.dir} (${SOURCE_ORIGIN})`);
} else {
  console.error(`[devlib-kb] KB 数据源: HTTP 远程拉取 ${SOURCE.url} (${SOURCE_ORIGIN})`);
}

const SOURCE_DESC =
  SOURCE.kind === "local"
    ? `本地目录: ${SOURCE.dir}`
    : `远端 KB: ${SOURCE.url}`;

// ── I/O 抽象：本地 / HTTP ─────────────────────────────────

async function readText(relPath: string): Promise<string> {
  if (SOURCE.kind === "remote") {
    const url = buildRemoteUrl(relPath);
    const headers: Record<string, string> = {};
    if (process.env.DEVLIB_KB_TOKEN) {
      headers["Authorization"] = `Bearer ${process.env.DEVLIB_KB_TOKEN}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`GET ${url} → ${res.status} ${res.statusText}`);
    return res.text();
  }

  const absPath = join(SOURCE.dir, relPath);
  if (!existsSync(absPath)) throw new Error(`本地文件不存在: ${absPath}`);
  return readFileSync(absPath, "utf-8");
}

async function readJSON<T>(relPath: string): Promise<T> {
  return JSON.parse(await readText(relPath)) as T;
}

function buildRemoteUrl(relPath: string): string {
  const base = SOURCE.kind === "remote" ? SOURCE.url.replace(/\/+$/, "") : "";
  const path = relPath.replace(/^\/+/, "");
  return `${base}/${path}`;
}

// ── 加载逻辑 ──────────────────────────────────────────────

export async function loadRegistry(): Promise<Registry> {
  let registry: Registry;
  try {
    registry = await readJSON<Registry>("config.json");
  } catch (e) {
    throw new Error(`库注册表加载失败（${SOURCE_DESC}/config.json）: ${(e as Error).message}`);
  }
  if (!Array.isArray(registry.libraries)) {
    throw new Error('config.json 格式错误: 缺少 "libraries" 数组');
  }
  return registry;
}

export async function listLibraries(): Promise<LibrarySummary[]> {
  return (await loadRegistry()).libraries.map(toSummary);
}

export async function findLibrary(libraryId: string): Promise<LibraryEntry | null> {
  return (await loadRegistry()).libraries.find((lib) => lib.id === libraryId) ?? null;
}

export async function listVersions(libraryId: string): Promise<string[] | null> {
  const lib = await findLibrary(libraryId);
  return lib ? lib.versions.map((v) => v.version) : null;
}

export async function getLibraryInfo(libraryId: string, version?: string): Promise<string> {
  const lib = await findLibrary(libraryId);
  if (!lib) return `错误: 找不到 ID 为 "${libraryId}" 的库。请先调用 list_libraries 查看可用的库。`;
  const versionEntry = resolveVersion(lib, version);
  if (!versionEntry) {
    return `错误: 库 "${lib.name}" 不存在版本 "${version}"。可用版本: ${lib.versions.map((v) => v.version).join(", ")}。`;
  }
  try {
    return await readText(versionEntry.infoDoc);
  } catch (e) {
    return `错误: 库 "${lib.name}" v${versionEntry.version} 的能力概述文档加载失败（${SOURCE_DESC}/${versionEntry.infoDoc}）: ${(e as Error).message}`;
  }
}

export async function getUsageGuide(libraryId: string, version?: string, topic?: string): Promise<string> {
  const lib = await findLibrary(libraryId);
  if (!lib) return `错误: 找不到 ID 为 "${libraryId}" 的库。请先调用 list_libraries 查看可用的库。`;
  const versionEntry = resolveVersion(lib, version);
  if (!versionEntry) {
    return `错误: 库 "${lib.name}" 不存在版本 "${version}"。可用版本: ${lib.versions.map((v) => v.version).join(", ")}。`;
  }
  let content: string;
  try {
    content = await readText(versionEntry.usageDoc);
  } catch (e) {
    return `错误: 库 "${lib.name}" v${versionEntry.version} 的使用方法文档加载失败（${SOURCE_DESC}/${versionEntry.usageDoc}）: ${(e as Error).message}`;
  }
  if (!topic || topic.trim() === "") return content;
  const sections = extractSections(content);
  const keyword = topic.toLowerCase();
  const matched = sections.filter(
    (s) => s.heading.toLowerCase().includes(keyword) || s.body.toLowerCase().includes(keyword)
  );
  if (matched.length === 0) {
    return `未在 "${lib.name}" v${versionEntry.version} 的使用方法文档中找到与 "${topic}" 相关的内容。\n\n以下是完整文档供参考：\n\n${content}`;
  }
  return matched.map((s) => `${s.heading}\n${s.body}`).join("\n\n---\n\n");
}

export async function searchLibraries(query: string): Promise<LibrarySummary[]> {
  const keyword = query.toLowerCase().trim();
  if (!keyword) return [];
  return (await loadRegistry()).libraries
    .filter((lib) => [lib.id, lib.name, lib.description, ...lib.tags].join(" ").toLowerCase().includes(keyword))
    .map(toSummary);
}

// ── 内部工具 ──────────────────────────────────────────────

interface MarkdownSection {
  heading: string;
  body: string;
}

function extractSections(content: string): MarkdownSection[] {
  const lines = content.split("\n");
  const sections: MarkdownSection[] = [];
  let currentHeading = "";
  let currentBody: string[] = [];
  for (const line of lines) {
    if (/^#{1,6}\s+/.test(line)) {
      if (currentHeading) sections.push({ heading: currentHeading, body: currentBody.join("\n") });
      currentHeading = line;
      currentBody = [];
    } else {
      currentBody.push(line);
    }
  }
  if (currentHeading) sections.push({ heading: currentHeading, body: currentBody.join("\n") });
  return sections;
}

function toSummary(lib: LibraryEntry): LibrarySummary {
  return {
    id: lib.id,
    name: lib.name,
    description: lib.description,
    tags: lib.tags,
    versions: lib.versions.map((v) => v.version),
    latestVersion: pickLatest(lib.versions.map((v) => v.version)),
  };
}

function resolveVersion(lib: LibraryEntry, version?: string): VersionEntry | null {
  if (!version || version.trim() === "") {
    const latest = pickLatest(lib.versions.map((v) => v.version));
    return lib.versions.find((v) => v.version === latest) ?? lib.versions[0] ?? null;
  }
  return lib.versions.find((v) => v.version === version) ?? null;
}

function pickLatest(versions: string[]): string {
  if (versions.length === 0) return "";
  return [...versions].sort((a, b) => compareSemver(b, a))[0];
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function parseSemver(version: string): [number, number, number] {
  const parts = version.split(".").map((s) => parseInt(s, 10));
  return [
    Number.isNaN(parts[0]) ? 0 : parts[0],
    Number.isNaN(parts[1]) ? 0 : parts[1],
    Number.isNaN(parts[2]) ? 0 : parts[2],
  ];
}

// ── dev-time seed helper ──────────────────────────────────

/**
 * 仅在开发期（src 直跑）调用：当 DEVLIB_KB_DIR 已配置且指向一个空目录时，
 * 把代码库内的 libraries/ 种子拷贝过去，便于首次启动。
 *
 * 发布态此函数不会被触发（包内不带 libraries/）。
 */
export function seedLocalKbDirIfEmpty(): { seeded: boolean; reason?: string } {
  if (process.env.NODE_ENV === "production") return { seeded: false, reason: "production" };
  const dir = process.env.DEVLIB_KB_DIR;
  if (!dir || !isAbsolute(dir)) return { seeded: false, reason: "未设置 DEVLIB_KB_DIR 或非绝对路径" };
  if (!existsSync(dir)) return { seeded: false, reason: "目录不存在，跳过 seed" };
  const stat = statSync(dir);
  if (!stat.isDirectory()) return { seeded: false, reason: "不是目录" };
  const configPath = join(dir, "config.json");
  if (existsSync(configPath)) return { seeded: false, reason: "目录已有 config.json，跳过 seed" };

  const __filename = fileURLToPath(import.meta.url);
  const seedSrc = join(__filename, "..", "..", "libraries");
  if (!existsSync(seedSrc)) return { seeded: false, reason: "包内种子不存在（发布态正常）" };

  mkdirSync(dir, { recursive: true });
  cpSync(seedSrc, dir, { recursive: true });
  return { seeded: true };
}
