# 示例开发库 v2.0.0 — 使用方法

## 安装

```bash
npm install @example/example-lib@2.0.0
# 或
pnpm add @example/example-lib@2.0.0
```

## 基本用法

```typescript
import { convert, validate, pipe } from "@example/example-lib";

// 将 JSON 转换为 CSV
const json = [{ name: "Alice", age: 30 }, { name: "Bob", age: 25 }];
const csv = convert(json, { from: "json", to: "csv" });

// v2.0.0 新增：管道式处理
const result = pipe(
  json,
  (data) => data.filter((d) => d.age >= 18),
  (data) => convert(data, { from: "json", to: "yaml" })  // v2.0.0 新增 yaml
);
```

## API 参考

### convert(data, options) — 通用格式转换

将数据从一种格式转换为另一种。

| 参数 | 类型 | 说明 |
|------|------|------|
| data | `unknown` | 输入数据 |
| options.from | `"json" \| "csv" \| "xml" \| "yaml"` | 源格式（**v2.0.0 新增 yaml**） |
| options.to | `"json" \| "csv" \| "xml" \| "yaml"` | 目标格式 |

### pipe(data, ...transforms) — 管道式处理 【v2.0.0 新增】

将数据依次通过多个 transform 函数处理，返回最终结果。

```typescript
function pipe<T, R>(
  data: T,
  ...transforms: Array<(input: T) => T>
): R
```

**示例：**

```typescript
const output = pipe(
  rawData,
  (data) => validate(data, { rules: schema }),  // 校验
  (data) => data.filter(d => d.active),          // 过滤
  (data) => convert(data, { from: "json", to: "csv" })  // 转换
);
```

### validate(data, schema) — 数据校验

基于 schema 规则校验数据结构。

| 参数 | 类型 | 说明 |
|------|------|------|
| data | `unknown` | 待校验数据 |
| schema.rules | `Record<string, Rule>` | 字段名到规则的映射 |

返回 `{ valid: boolean, errors: string[] }`。

### batchProcess(items, fn, options) — 批量处理

流式批量处理数据集。

| 参数 | 类型 | 说明 |
|------|------|------|
| items | `T[]` | 待处理数据数组 |
| fn | `(item: T) => Promise<R>` | 处理函数 |
| options.concurrency | `number` | 并发数，默认 4 |

返回处理结果数组 `R[]`。

## 代码示例

### 从 v1.0.0 迁移

```typescript
// v1.0.0 写法（仍兼容）
import { convert } from "@example/example-lib";
const csv = convert(data, { from: "json", to: "csv" });

// v2.0.0 推荐写法：用 pipe 组合多步
import { pipe, convert, validate } from "@example/example-lib";
const csv = pipe(
  data,
  (d) => validate(d, { rules: schema }),
  (d) => convert(d, { from: "json", to: "csv" })
);
```

## 常见问题

### Q: v2.0.0 与 v1.0.0 是否向后兼容？

大部分 API 向后兼容。`convert()` 原有行为不变，仅新增了 yaml 格式支持。
新增的 `pipe()` 是独立 API，不影响旧代码。最低 Node.js 版本从 16 提升至 18。

### Q: 如何选择版本？

新项目建议直接使用 v2.0.0。如仍在 Node.js 16 环境或不需要管道式处理，
可继续使用 v1.0.0。
