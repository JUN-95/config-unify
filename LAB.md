# 实验手册：cfguni（配置格式统一器）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:58-60`（接口契约）、`TECH.md:67-69`（退出码）。

## 0. 这个实验能让你认识到什么

1. **配置漂移的日常**：同一份配置有 YAML 和 JSON 两个版本，改一边忘另一边（`PROMPT.md:15`）。
2. **在线转换器的代价**：要上传、丢注释、打乱键序（`PROMPT.md:16`）。
3. **`--check` 的价值**：CI 需要"格式是否已统一"的可判定检查，而不是人工目视（`PROMPT.md:17`）。
4. **注释与键序保留是难点**：工具只保留注释"归属关系"，不保留精确排版位置（`TECH.md:143`）。

预计耗时：12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| 工作目录 | `E:\Tools\tool-ideas\config-unify` | |
| 输入上限 | 规格默认 2MB，超限拒绝（`PROMPT.md:86`） | 样本远小于此 |

**注意**：工具名 `config-unify`，CLI 命令名 `cfguni`（`PROMPT.md:58`）。规格里目标描述用 `--check` 说法（`PROMPT.md:11,29`），但接口块定义为**子命令 `check`**（`PROMPT.md:59`）——以接口块为准。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:58-60，当前没有实现
cfguni convert <file> --to yaml|json|toml [--out <file>] [--dry-run]
cfguni check <file> --format yaml|json|toml
```

退出码：`0` = 一致/成功；`1` = 需转换；`2` = 解析错误或不支持特性（`PROMPT.md:60`）。默认输出 unified diff，写入必须显式 `--out`（`PROMPT.md:30,118`）。

## 3. 手工等价实验

### 实验 A：造两份"不同步"的配置

**步骤 A1**：写一份带注释的 YAML 和一份漏改的 JSON。

```bash
LAB=$(mktemp -d)
cat > "$LAB/config.yaml" <<'EOF'
# 服务配置
port: 8080 # 对外端口
host: localhost
debug: false
EOF
cat > "$LAB/config.json" <<'EOF'
{"debug": false, "host": "localhost", "port": 3000}
EOF
```

注意：YAML 里 `port: 8080`，JSON 里 `port: 3000`——两边不同步；YAML 有注释和键序，JSON 没有。

### 实验 B：键值对账（等价 `cfguni check`）

**步骤 B1**：用 node 把两边解析成键值，找出差异。

```bash
cat > "$LAB/check.js" <<'EOF'
const fs = require('fs');
// 极简 YAML 解析：只取顶层 key: value（演示用）
function parseYaml(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([\w-]+)\s*:\s*([^#]+?)\s*(?:#.*)?$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
const yaml = parseYaml(process.argv[2]);
const json = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const keys = [...new Set([...Object.keys(yaml), ...Object.keys(json)])];
console.log('## 配置一致性检查\n');
let diff = 0;
for (const k of keys) {
  const a = String(yaml[k] ?? '<missing>');
  const b = String(json[k] ?? '<missing>');
  if (a !== b) { console.log(`DIFF ${k}: yaml=${a} json=${b}`); diff++; }
}
console.log(`\n共 ${diff} 处不一致。`);
process.exit(diff ? 1 : 0);   // 1 = 需转换
EOF
node "$LAB/check.js" "$LAB/config.yaml" "$LAB/config.json"; echo "退出码=$?"
```

**预期输出**：

```text
## 配置一致性检查

DIFF port: yaml=8080 json=3000

共 1 处不一致。
退出码=1
```

**观察点**：`--check` 的语义是"发现问题就退出 1"，与"程序报错"不同（`PROMPT.md:60`）。退出 1 正好让 CI 能判定"格式未统一"。

### 实验 C：转换并观察注释丢失（等价 `cfguni convert`）

**步骤 C1**：把 YAML 转成 JSON。

```bash
node "$LAB/check.js" "$LAB/config.yaml" "$LAB/config.json" >/dev/null 2>&1
node -e "
const fs=require('fs');const lines=fs.readFileSync(process.argv[1],'utf8').split(/\r?\n/);
const out={};for(const line of lines){const m=line.match(/^([\w-]+)\s*:\s*([^#]+?)\s*(?:#.*)?$/);if(m)out[m[1]]=m[2].trim();}
console.log(JSON.stringify(out,null,2));
console.error('warning: comment-dropped 2');
" "$LAB/config.yaml" > "$LAB/converted.json"
cat "$LAB/converted.json"
```

**预期输出**：

```json
{
  "port": "8080",
  "host": "localhost",
  "debug": "false"
}
warning: comment-dropped 2
```

**观察点**：
- 键序保留了（`port` → `host` → `debug`，与 YAML 一致）。
- 两条注释（`# 服务配置` 和 `# 对外端口`）丢失了，所以有 `comment-dropped` warning（`PROMPT.md:78`）。真实工具会保留注释归属关系，这个手工脚本做不到——正是工具的价值所在。

### 实验 D：验证幂等与 diff

**步骤 D1**：转出来的 JSON 再转回 YAML，值应保持一致。

```bash
node -e "
const j=require(process.argv[1]);
for(const [k,v] of Object.entries(j)) console.log(k+': '+v);
" "$LAB/converted.json" > "$LAB/back.yaml"
cat "$LAB/back.yaml"
diff <(grep -v '#' "$LAB/config.yaml" | sed '/^$/d') "$LAB/back.yaml" && echo "值一致 ✅（注释除外）"
```

**预期**：`diff` 无输出，打印 `值一致 ✅（注释除外）`——证明转换的值是可逆的，差异只在注释和空白。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `cfguni` 命令不存在 | 工具未实现 | 用手工脚本；等实现后再跑规格命令 |
| 解析出的值带引号 | 极简 YAML 解析不处理引号 | 手工脚本是演示；真实工具按类型解析（`PROMPT.md:52` `ConfigNode.type`） |
| 退出码 1 以为出错 | 1 = 需转换，是设计契约 | 见 `PROMPT.md:60` |
| 注释全没了 | 手工脚本不保留注释 | 真实工具有 `comment-dropped` warning 并保留归属（`PROMPT.md:78`） |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `cfguni` 命令、`ConfigNode` / `ConvertResult` 数据契约全部来自规格，**当前没有实现**（`PROMPT.md:52-60`）。
- 手工脚本只处理顶层简单键值，不支持嵌套、YAML 锚点/合并键、多文档 YAML——这些被规格明确拒绝或另作处理（`PROMPT.md:35,65`）。
- 真实工具保留注释归属但不保留精确排版位置（`TECH.md:143`）；手工脚本两者都不保留。
- 样本是合成配置，不含真实服务参数。

## 7. 资料来源

- `config-unify/PROMPT.md:15-17`：配置漂移与在线转换器痛点。
- `config-unify/PROMPT.md:52-60`：数据契约、接口契约、退出码。
- `config-unify/PROMPT.md:78` / `TECH.md:143`：`comment-dropped` warning 与注释归属。
- `config-unify/TECH.md:67-69`：退出码。
- `config-unify/PROMPT.md:86`：2MB 输入上限。
