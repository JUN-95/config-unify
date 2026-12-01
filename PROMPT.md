# 提示词：配置格式统一器

> 定位：顺手做 · 开发量小，天花板较低，适合练手或补位
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/config-unify/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `config-unify` 的本地小工具。

一句话目标：本地在 YAML / JSON / TOML 间互转，尽量保留键序与注释，并提供 --check 做格式一致性校验。

## 2. 背景与痛点

- 团队里同一份配置有 YAML 和 JSON 两个版本，改了一边忘了另一边。
- 在线转换器要上传配置，且常常丢注释、打乱键序。
- CI 里需要"格式是否已统一"的可判定检查，而不是人工目视。

## 3. 为什么值得自造

在线转换需上传；多数 CLI 转换器是单向且丢注释，缺少 --check 与 diff 闭环。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 支持 YAML ↔ JSON ↔ TOML 互转
1. 保留键序；注释以最接近的位置尽力保留，无法保留的明确标记
1. --check 仅校验是否已为目标格式，不写文件
1. 默认输出 diff，写入必须显式 --out
1. 幂等：转换后再转回语义一致

### 4.2 明确不做

- 不处理 YAML 锚点/合并键等复杂特性（遇到即拒绝）
- 不执行配置中的任何表达式
- 不上传

## 5. 技术栈与硬约束

1. Node.js 18+，CommonJS，与 FormatHub 同构；零常驻服务，单条命令完成一个任务
1. 本地优先：不上传文件/配置/密钥；网络访问仅限用户显式指定的云 CLI
1. 编排而非重写：调用已有 CLI（terraform / aws / gcloud / k8s 工具），自身只做解析、判断、展示
1. Windows 兼容：路径一律 path.join / path.resolve；.bat/.cmd 用 shell 模式；禁用硬编码本机绝对路径
1. 依赖纪律：默认零新增依赖；确需引入须在 TECH.md 写明理由、许可证与审查结论，并精确锁定版本
1. 验证纪律：沿用 FormatHub 教训——"检测可用 ≠ 能跑"，任何外部命令必须真实样本实跑

## 6. 数据契约

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| ConfigNode | 中间树节点 | key, value, type, comment, order, path |
| ConvertResult | 转换结果 | sourceFormat, targetFormat, text, warnings[] |

## 7. 接口契约

```text
cfguni convert <file> --to yaml|json|toml [--out <file>] [--dry-run]
cfguni check <file> --format yaml|json|toml
exit 0 = 一致/成功；exit 1 = 需转换；exit 2 = 解析错误或不支持特性
```

## 8. 核心算法

1. 按扩展名与 --to 确定源/目标格式；明确指定优先于扩展名推断
1. 解析为中间树：记录键序、值类型、行内注释与独立注释
1. 目标格式发射：JSON 无注释，丢失的注释汇总为 warnings
1. 生成 diff；--check 时只比较规范化后的文本是否一致
1. 写入需 --out 且目录存在，否则只输出到 stdout

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 解析失败（含 YAML 锚点/合并键） | 拒绝该特性，提示具体位置，不产出部分结果 |
| 目标格式不支持注释（JSON） | 放行+标记 comment-dropped，列出条数 |
| 输出路径已存在 | 拒绝覆盖，除非 --force |
| 值类型无法映射（如 YAML 日期） | 放行+标记 type-coerced，写为字符串 |

## 10. 安全边界

- 纯本地解析，不执行配置中的表达式或命令
- 不读取环境变量插值，原样保留字符串
- 大文件设置上限（默认 2MB），超限拒绝

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| YAML → JSON，含行内注释 | 键序保持，注释丢失有 warning |
| JSON → TOML，嵌套对象 | 结构正确，可再转回 JSON 且语义一致 |
| YAML 含锚点 | 拒绝并指出位置 |
| --check 已是目标格式 | exit 0，无输出文件 |
| 往返转换幂等 | 两次转换后文本一致 |

### 11.2 验收标准

1. 三种格式两两互转共 6 条路径均有真实样本用例
1. 注释丢失与类型强制转换均显式披露
1. 默认不写文件有用例

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/parsers/index.js` — 按格式分派解析器
- `src/normalize.js` — 解析结果归一为中间树（含注释与键序）
- `src/emitters/index.js` — 按目标格式发射
- `src/diff.js` — unified diff
- `test/config-unify.test.js` — 覆盖第 11.1 节全部用例
- `README.md` — 安装、命令示例、退出码、已知限制
- `TECH.md` 中"已知限制"逐条与本实现核对，不得宣称未实现的能力

## 13. 禁止事项

- 禁止把敏感值写进日志、stdout 或报告（除非用户显式传入 --show-values 并有警告）
- 禁止静默吞异常：每条失败必须有明确处置（拒绝 / 放行+标记 / 汇总上报）
- 禁止自动修改用户文件：写回必须显式参数 + 备份，默认只读
- 禁止臆测：信息不足时保持沉默并标注 unknown，不猜测语言、字段或资源类型
- 禁止过度设计：不为"未来可能"引入框架、插件机制或抽象层

## 14. 资料来源

- 本会话上一轮「云计算开发效率工具栈」与「自造小工具机会矩阵」结论（2026-12-01）
- FormatHub 项目约定：.ai-memory/project_memory.md（检测可用≠能格式化、本地优先、零账号）
- 行业资料（外部检索，2026-12-01 访问，博客类来源仅作方向参考，非权威统计）：
-   - devhunt.org/free-alternatives：付费工具与开源替代对照
-   - ossalt.com/blog/open-source-devops-stack-complete-guide-2026：开源 DevOps 栈
-   - wpnews.pro/news/agentic-ai-security-starts-before-production：AI Agent 云访问调查摘要
-   - blog.nearsmarter.com/ai-infrastructure-debt-why-devops-teams-are-drowning-in-2026/：IaC 审查与成本治理数据
-   - techresolve.blog/2026/03/09/whats-your-biggest-pain-point-deploying-web-apps：环境变量漂移案例
-   - daily.dev/posts/why-it-worked-on-my-machine-still-happens-in-2026-wu83ivzac：环境漂移成本估算

## 15. 开始执行

1. 先按第 6、7 节冻结数据契约与接口，再写代码。
2. 按第 11.1 节先写失败用例（红灯），再实现（绿灯）。
3. 实现完成后按第 11.2 节逐条自检，并把命令与输出写进交付说明。
4. 若第 4.2 节"明确不做"中出现实现冲动，停下来向人类确认，不要自行扩大范围。
