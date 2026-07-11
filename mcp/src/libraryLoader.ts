import { readFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 类型定义 ──────────────────────────────────────────────

/** 库的某个版本条目 */
export interface VersionEntry {
  /** 语义化版本号，如 "1.0.0" */
  version: string;
  /** 能力概述文档（相对 libraries/ 的路径） */
  infoDoc: string;
  /** 使用方法文档（相对 libraries/ 的路径） */
  usageDoc: string;
}

/** 库注册表中的单个库条目（可包含多个版本） */
export interface LibraryEntry {
  /** 唯一标识，用于工具调用时引用 */
  id: string;
  /** 库的显示名称 */
  name: string;
  /** 一句话简介 */
  description: string;
  /** 标签，便于分类和搜索 */
  tags: string[];
  /** 该库的所有版本 */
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
  /** 所有可用版本号 */
  versions: string[];
  /** 解析出的最新版本号 */
  latestVersion: string;
}

// ── 路径解析 ──────────────────────────────────────────────

// 无论通过 node dist/index.js 还是 tsx src/index.ts 运行，
// libraries/ 都相对于项目根目录（即 package.json 所在位置）。
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, "..");
export const LIBRARIES_DIR = join(PROJECT_ROOT, "libraries");
const CONFIG_PATH = join(LIBRARIES_DIR, "config.json");

// ── 加载逻辑 ──────────────────────────────────────────────

/**
 * 读取并解析库注册表 config.json。
 * 如果文件不存在或格式错误，抛出带清晰提示的异常。
 */
export function loadRegistry(): Registry {
  if (!existsSync(CONFIG_PATH)) {
    throw new Error(
      `库注册表不存在: ${CONFIG_PATH}\n请创建 libraries/config.json 并至少注册一个库。`
    );
  }

  const raw = readFileSync(CONFIG_PATH, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`config.json 解析失败: ${(e as Error).message}`);
  }

  const registry = parsed as Registry;
  if (!Array.isArray(registry.libraries)) {
    throw new Error("config.json 格式错误: 缺少 \"libraries\" 数组");
  }

  return registry;
}

/**
 * 获取所有库的摘要列表（不读取 Markdown 正文，速度快）。
 * 每个库返回所有可用版本号及解析出的最新版本号。
 */
export function listLibraries(): LibrarySummary[] {
  return loadRegistry().libraries.map(toSummary);
}

/**
 * 按 id 查找库条目，找不到则返回 null。
 */
export function findLibrary(libraryId: string): LibraryEntry | null {
  return loadRegistry().libraries.find((lib) => lib.id === libraryId) ?? null;
}

/**
 * 获取指定库的所有版本号列表。
 * 库不存在时返回 null。
 */
export function listVersions(libraryId: string): string[] | null {
  const lib = findLibrary(libraryId);
  return lib ? lib.versions.map((v) => v.version) : null;
}

/**
 * 读取指定库的能力概述文档（info.md）。
 *
 * @param libraryId 库 id
 * @param version   可选版本号；不传或传空则返回最新版本（按 semver 比较）
 */
export function getLibraryInfo(libraryId: string, version?: string): string {
  const lib = findLibrary(libraryId);
  if (!lib) {
    return `错误: 找不到 ID 为 "${libraryId}" 的库。请先调用 list_libraries 查看可用的库。`;
  }

  const versionEntry = resolveVersion(lib, version);
  if (!versionEntry) {
    return `错误: 库 "${lib.name}" 不存在版本 "${version}"。可用版本: ${lib.versions.map((v) => v.version).join(", ")}。`;
  }

  const docPath = join(LIBRARIES_DIR, versionEntry.infoDoc);
  if (!existsSync(docPath)) {
    return `错误: 库 "${lib.name}" v${versionEntry.version} 的能力概述文档缺失（期望路径: ${versionEntry.infoDoc}）。`;
  }

  return readFileSync(docPath, "utf-8");
}

/**
 * 读取指定库的使用方法文档（usage.md）。
 * 若提供 topic 参数，会尝试从文档中提取与该 topic 相关的章节
 * （匹配 Markdown 标题行），返回相关片段；否则返回全文。
 *
 * @param libraryId 库 id
 * @param version   可选版本号；不传或传空则返回最新版本
 * @param topic     可选主题关键词，仅返回文档中相关的章节
 */
export function getUsageGuide(
  libraryId: string,
  version?: string,
  topic?: string
): string {
  const lib = findLibrary(libraryId);
  if (!lib) {
    return `错误: 找不到 ID 为 "${libraryId}" 的库。请先调用 list_libraries 查看可用的库。`;
  }

  const versionEntry = resolveVersion(lib, version);
  if (!versionEntry) {
    return `错误: 库 "${lib.name}" 不存在版本 "${version}"。可用版本: ${lib.versions.map((v) => v.version).join(", ")}。`;
  }

  const docPath = join(LIBRARIES_DIR, versionEntry.usageDoc);
  if (!existsSync(docPath)) {
    return `错误: 库 "${lib.name}" v${versionEntry.version} 的使用方法文档缺失（期望路径: ${versionEntry.usageDoc}）。`;
  }

  const content = readFileSync(docPath, "utf-8");

  if (!topic || topic.trim() === "") {
    return content;
  }

  // 按 Markdown 标题（## / ### 等）分节，返回标题或正文包含 topic 的章节。
  const sections = extractSections(content);
  const keyword = topic.toLowerCase();
  const matched = sections.filter(
    (s) =>
      s.heading.toLowerCase().includes(keyword) ||
      s.body.toLowerCase().includes(keyword)
  );

  if (matched.length === 0) {
    return `未在 "${lib.name}" v${versionEntry.version} 的使用方法文档中找到与 "${topic}" 相关的内容。\n\n以下是完整文档供参考：\n\n${content}`;
  }

  return matched.map((s) => `${s.heading}\n${s.body}`).join("\n\n---\n\n");
}

/**
 * 按关键词搜索库（匹配 id、name、description、tags）。
 * 返回匹配的库摘要列表（含所有版本信息）。
 */
export function searchLibraries(query: string): LibrarySummary[] {
  const keyword = query.toLowerCase().trim();
  if (!keyword) {
    return [];
  }

  return loadRegistry().libraries
    .filter((lib) => {
      const haystack = [lib.id, lib.name, lib.description, ...lib.tags]
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    })
    .map(toSummary);
}

// ── 内部工具 ──────────────────────────────────────────────

interface MarkdownSection {
  heading: string;
  body: string;
}

/**
 * 将 Markdown 文档按标题行拆分为多个章节。
 * 每个章节包含标题行本身和到下一个同级或更高级标题前的正文。
 */
function extractSections(content: string): MarkdownSection[] {
  const lines = content.split("\n");
  const sections: MarkdownSection[] = [];
  let currentHeading = "";
  let currentBody: string[] = [];

  for (const line of lines) {
    // 匹配 Markdown 标题: # ~ ######
    if (/^#{1,6}\s+/.test(line)) {
      if (currentHeading) {
        sections.push({
          heading: currentHeading,
          body: currentBody.join("\n"),
        });
      }
      currentHeading = line;
      currentBody = [];
    } else {
      currentBody.push(line);
    }
  }

  // 最后一个章节
  if (currentHeading) {
    sections.push({
      heading: currentHeading,
      body: currentBody.join("\n"),
    });
  }

  return sections;
}

/**
 * 将库条目转为摘要（含版本列表与最新版本号）。
 */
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

/**
 * 从库的版本列表中解析出用户请求的版本。
 *
 * - 不传 version 或为空字符串 → 返回最新版本（semver 比较）
 * - 传了精确版本号 → 返回匹配项
 * - 传了不存在的版本 → 返回 null
 */
function resolveVersion(
  lib: LibraryEntry,
  version?: string
): VersionEntry | null {
  if (!version || version.trim() === "") {
    // 返回最新版本
    const latestVersion = pickLatest(lib.versions.map((v) => v.version));
    return (
      lib.versions.find((v) => v.version === latestVersion) ?? lib.versions[0] ?? null
    );
  }

  return (
    lib.versions.find((v) => v.version === version) ?? null
  );
}

/**
 * 从一组版本号中选出最新的（按 semver 风格比较）。
 * 版本号格式如 "1.2.3"，按主.次.修订逐段数值比较。
 * 无法解析的版本视为 0.0.0。
 */
function pickLatest(versions: string[]): string {
  if (versions.length === 0) return "";
  return [...versions].sort((a, b) => compareSemver(b, a))[0];
}

/**
 * 语义化版本比较。
 * @returns 负数 a<b、0 相等、正数 a>b
 */
function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * 将版本字符串解析为长度为 3 的数字数组。
 * "1.2.3" → [1, 2, 3]，"2.0" → [2, 0, 0]，无效输入 → [0, 0, 0]。
 */
function parseSemver(version: string): [number, number, number] {
  const parts = version.split(".").map((s) => parseInt(s, 10));
  return [
    Number.isNaN(parts[0]) ? 0 : parts[0],
    Number.isNaN(parts[1]) ? 0 : parts[1],
    Number.isNaN(parts[2]) ? 0 : parts[2],
  ];
}
