/**
 * 一次性拷贝代码库内 libraries/ 种子到 DEVLIB_KB_DIR。
 * 用法：
 *   DEVLIB_KB_DIR=/var/lib/devlib-kb/libraries npm run seed
 *
 * 仅在开发/首次部署时使用。npm 包发布后，包内不再携带 libraries/，
 * 此脚本用于从源码仓库快速初始化一次目标目录。
 */
import { existsSync, mkdirSync, cpSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, "..");
const SEED_SRC = join(PROJECT_ROOT, "libraries");

const targetArg = process.argv.find((a) => a.startsWith("--kb-dir="))?.split("=").slice(1).join("=");
const target = targetArg ?? process.env.DEVLIB_KB_DIR;

if (!target) {
  console.error("[seed] 未指定目标目录。请通过 env 传：DEVLIB_KB_DIR=/path/to/libraries");
  console.error("[seed] 或 CLI 传：npm run seed -- --kb-dir=/path/to/libraries");
  process.exit(1);
}

if (!existsSync(SEED_SRC)) {
  console.error(`[seed] 源码种子不存在: ${SEED_SRC}`);
  process.exit(1);
}

if (existsSync(target)) {
  const stat = statSync(target);
  if (!stat.isDirectory()) {
    console.error(`[seed] 目标已存在但不是目录: ${target}`);
    process.exit(1);
  }
  if (existsSync(join(target, "config.json"))) {
    console.error(`[seed] 目标目录已有 config.json，跳过（不覆盖）: ${target}`);
    process.exit(1);
  }
} else {
  mkdirSync(target, { recursive: true });
}

cpSync(SEED_SRC, target, { recursive: true });
console.log(`[seed] 已拷贝 ${SEED_SRC} → ${target}`);
console.log(`[seed] 现在可用: devlib-kb --kb-dir=${target}`);
