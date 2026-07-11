# 示例开发库 — 使用方法

## 安装

```bash
npm install @example/example-lib
# 或
pnpm add @example/example-lib
```

## 基本用法

```typescript
import { convert, validate } from "@example/example-lib";

// 将 JSON 转换为 CSV
const json = [{ name: "Alice", age: 30 }, { name: "Bob", age: 25 }];
const csv = convert(json, { from: "json", to: "csv" });
console.log(csv);
// name,age
// Alice,30
// Bob,25

// 校验数据
const result = validate(json, {
  rules: { name: { type: "string", required: true }, age: { type: "number", min: 0 } },
});
console.log(result.valid); // true
```

## API 参考

### convert(data, options)

将数据从一种格式转换为另一种。

| 参数 | 类型 | 说明 |
|------|------|------|
| data | `unknown` | 输入数据 |
| options.from | `"json" \| "csv" \| "xml"` | 源格式 |
| options.to | `"json" \| "csv" \| "xml"` | 目标格式 |

返回转换后的字符串。

### validate(data, schema)

基于 schema 规则校验数据结构。

| 参数 | 类型 | 说明 |
|------|------|------|
| data | `unknown` | 待校验数据 |
| schema.rules | `Record<string, Rule>` | 字段名到规则的映射 |

返回 `{ valid: boolean, errors: string[] }`。

### batchProcess(items, fn, options)

流式批量处理数据集。

| 参数 | 类型 | 说明 |
|------|------|------|
| items | `T[]` | 待处理数据数组 |
| fn | `(item: T) => Promise<R>` | 处理函数 |
| options.concurrency | `number` | 并发数，默认 4 |

返回处理结果数组 `R[]`。

## 代码示例

### 批量处理文件

```typescript
import { batchProcess } from "@example/example-lib";

const files = ["a.json", "b.json", "c.json"];
const results = await batchProcess(
  files,
  async (file) => {
    const content = await fs.readFile(file, "utf-8");
    return convert(JSON.parse(content), { from: "json", to: "csv" });
  },
  { concurrency: 2 }
);
```

### 错误处理

```typescript
import { validate } from "@example/example-lib";

const result = validate(input, { rules: { id: { type: "number", required: true } } });
if (!result.valid) {
  console.error("校验失败:", result.errors);
  return;
}
// 继续处理...
```

## 常见问题

### Q: 转换时字段顺序不一致？

CSV 输出的字段顺序取决于源数据中字段首次出现的顺序。如需固定顺序，
可在 options 中传入 `columns: ["name", "age"]`。

### Q: 如何处理大文件？

使用 `batchProcess` 配合流式读取，设置合理的 `concurrency` 值（通常 2-8），
避免一次性加载整个文件到内存。

---

> **添加新库时**：在 `usage.md` 中尽量提供完整的代码示例，涵盖安装、基本用法、
> API 参考和常见问题。LLM 会根据这些内容回答使用相关的问题。
