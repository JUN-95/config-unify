# cfguni（config-unify）

本地配置格式统一器：在 YAML / JSON / TOML 之间互转，尽量保留键序与注释归属；`check` 给出 CI 可判定的一致性检查。零依赖、纯本地、Node.js 18+ / CommonJS，不执行配置中的表达式，不上传任何内容。

## 安装与运行

```bash
node bin/cfguni.js convert config.yaml --to json
node bin/cfguni.js convert config.yaml --to json --out config.json
node bin/cfguni.js convert config.yaml --to toml --out config.toml --force
node bin/cfguni.js convert config.yaml --to json --out preview.json --dry-run
node bin/cfguni.js check config.json --format json
```

- 源格式默认按扩展名推断（`.yaml` / `.yml` / `.json` / `.toml`，大小写不敏感），可用 `--from` 覆盖。
- 默认只把 unified diff 写到 stdout；**只有显式 `--out` 才会写文件**，`--dry-run` 绝不写盘。
- 输出文件已存在时必须显式 `--force`，否则拒绝且不改动原文件。
- 警告（注释丢失、类型强制转换）一律走 stderr，不污染 stdout。

## 数据契约

| 结构 | 字段 |
| --- | --- |
| `ConfigNode` | `key`（数组项为索引）、`value`、`type`、`comment`、`inlineComment`、`order`、`path` |
| `ConvertResult` | `sourceFormat`、`targetFormat`、`text`、`warnings[]` |

中间树保留插入顺序；注释按归属挂到最近的键/数组项，不保证精确排版位置。

## 退出码

| 命令 | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `convert` | 转换/输出完成 | — | 解析错误、不支持特性、输出冲突、参数错误 |
| `check` | 已是目标格式 | 需要转换 | 解析错误、不支持特性、参数错误 |

`check` 比较的是**规范化文本**（换行统一、去除末尾空白），不做复杂语义等价判断；退出 1 表示"需转换"，不是程序故障。

## 警告与失败档位

- **拒绝**：解析失败、YAML 锚点/别名/合并键、多文档 YAML、重复键/重复表头、目标 TOML 无法无损表示混合数组（`UNREPRESENTABLE`）、未知格式、输出已存在且无 `--force`、输入超过 2MB（均 exit 2，不产出部分结果）。
- **放行 + 标记**：目标 JSON 无法承载注释 → `comment-dropped (n)`；日期样值无对应类型 → `type-coerced (n)`，写为字符串。
- **汇总上报**：所有 warning 集中在 stderr 与 `warnings[]` 中列出，不逐条中断。

## 支持范围

| 格式 | 支持 | 明确拒绝 |
| --- | --- | --- |
| YAML | 缩进 map、序列、序列内 map、流式集合 `[]`/`{}`、标量、独立/行内注释、双引号/单引号字符串 | 锚点 `&`、别名 `*`、合并键 `<<`、多文档 `---`、重复键 |
| JSON | 标准对象/数组/标量，键序按原文 | 非标准语法、注释 |
| TOML | 裸键值、表头 `[a.b]`、数组表 `[[a]]`、标量数组、嵌套数组、内联表 | 表达式、外部引用、重复键/重复表头、对象与标量混合数组 |

六条路径（YAML↔JSON↔TOML 两两互转）均已用真实配置样本验证；往返转换语义一致。

## 已知限制（对齐 TECH §11）

- 不保留注释的精确排版位置，只保留归属关系；JSON 目标会丢弃全部注释并给出 `comment-dropped` 计数。
- 不处理多文档 YAML；遇到 `---` 直接拒绝。
- 不做复杂语义等价判断（如数字 `8` 与字符串 `"8"` 的差异，按解析类型原样保留）。
- TOML/YAML 中无对应类型的日期样值统一写为字符串并标记 `type-coerced`。
- 输入上限 2MB；超限时拒绝，不读取剩余内容。
- 不执行配置中的表达式或环境变量插值，`${...}` 原样保留为字符串。
- 受限 YAML/TOML 子集不是完整规范实现；复杂语法会明确拒绝而非猜测。

## 验证证据

| 命令 | 结果 |
| --- | --- |
| `npm run check` | 退出 0（7 个 JS 文件） |
| `npm test`（31 条） | 31 pass / 0 fail / exit 0 |
| 真实 `configmap.yaml` → JSON / TOML | 键序保持；7 条注释显式告警；往返语义一致 |
| 真实 `deployment.yaml` → JSON → YAML | 序列、嵌套 map、`configMapRef`/`secretRef` 往返一致 |
| 真实 `rustfmt.toml` / `package.json` | TOML→YAML/JSON、JSON→YAML 往返语义一致 |
| `check` 规范文件 / 非规范真实 YAML | 分别退出 0 / 1，均不写文件 |
| `--out` 冲突 / `--force` / `--dry-run` | 拒绝覆盖（exit 2）/ 覆盖成功 / 不写盘 |
| 复查：YAML 流式集合 | `[]` / `{}` 及内联值解析为集合，不再变成字符串 |
| 复查：TOML 嵌套数组 | `[[1,2],[3,4]]` 往返一致，不再静默丢数据 |
| 复查：重复键 / 混合数组 | 分别 `DUPLICATE_KEY` / `UNREPRESENTABLE`，拒绝输出 |

样本逐字节复制自本机真实文件，见 `test/fixtures/`。证据与边界见 `../Plan/22. 三工具_真实使用证据.md`、`../Plan/23. 三工具_实现方案.md` 与 `../Plan/24. 三工具_复查缺陷与修复.md`。
