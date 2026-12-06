'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const parsers = require('../src/parsers');
const emitters = require('../src/emitters');
const normalize = require('../src/normalize');
const convert = require('../src/convert');
const diff = require('../src/diff');
const cli = require('../src/cli');

const BIN = path.resolve(__dirname, '../bin/cfguni.js');
const FIX = path.resolve(__dirname, 'fixtures');
const YAML_PATH = path.join(FIX, 'real-configmap.yaml');
const TOML_PATH = path.join(FIX, 'real-rustfmt.toml');
const JSON_PATH = path.join(FIX, 'real-package.json');
const DEPLOY_PATH = path.join(FIX, 'real-deployment.yaml');
const YAML = fs.readFileSync(YAML_PATH, 'utf8');
const TOML = fs.readFileSync(TOML_PATH, 'utf8');
const JSON_TEXT = fs.readFileSync(JSON_PATH, 'utf8');

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfguni-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', ...options });
}

function warningCodes(result) {
  return result.warnings.map((w) => w.code);
}

test('CU-01 真实 YAML 解析保留键序与注释', () => {
  const tree = parsers.parse(YAML, 'yaml');
  const plain = normalize.toPlain(tree);
  assert.deepEqual(Object.keys(plain), ['apiVersion', 'kind', 'metadata', 'data']);
  assert.equal(plain.data.LOG_LEVEL, 'INFO');
  assert.equal(plain.data.MAX_REACT_STEPS, '8');
  assert.ok(normalize.countComments(tree) >= 7);
});

test('CU-02 YAML→JSON 键序保持且注释丢失有 warning', () => {
  const result = convert.convert(YAML, 'yaml', 'json');
  const out = JSON.parse(result.text);
  assert.deepEqual(Object.keys(out), ['apiVersion', 'kind', 'metadata', 'data']);
  assert.ok(warningCodes(result).includes('comment-dropped'));
  assert.ok(result.warnings.find((w) => w.code === 'comment-dropped').count >= 7);
  assert.equal(result.text.includes('K8sOps'), false);
});

test('CU-03 JSON→TOML 嵌套对象结构正确且可往返', () => {
  const source = { name: 'demo', nested: { alpha: 1, beta: true }, list: [1, 2, 3] };
  const toml = convert.convert(JSON.stringify(source), 'json', 'toml').text;
  assert.match(toml, /\[nested\]/);
  assert.match(toml, /alpha = 1/);
  const back = convert.convert(toml, 'toml', 'json').text;
  assert.deepEqual(JSON.parse(back), source);
});

test('CU-04 真实 YAML→TOML→JSON 语义一致', () => {
  const toml = convert.convert(YAML, 'yaml', 'toml').text;
  const back = convert.convert(toml, 'toml', 'json').text;
  assert.deepEqual(JSON.parse(back), normalize.toPlain(parsers.parse(YAML, 'yaml')));
});

test('CU-05 真实 TOML→YAML→JSON 语义一致', () => {
  const yaml = convert.convert(TOML, 'toml', 'yaml').text;
  const back = convert.convert(yaml, 'yaml', 'json').text;
  assert.deepEqual(JSON.parse(back), normalize.toPlain(parsers.parse(TOML, 'toml')));
});

test('CU-06 真实 TOML→JSON 发射成功', () => {
  const result = convert.convert(TOML, 'toml', 'json');
  assert.equal(JSON.parse(result.text).max_width, 120);
  assert.equal(JSON.parse(result.text).hard_tabs, false);
});

test('CU-07 真实 JSON→YAML 发射成功且可往返', () => {
  const yaml = convert.convert(JSON_TEXT, 'json', 'yaml').text;
  const back = convert.convert(yaml, 'yaml', 'json').text;
  assert.deepEqual(JSON.parse(back), JSON.parse(JSON_TEXT));
});

test('CU-08 YAML 锚点与合并键被拒绝并指出行号', () => {
  assert.throws(() => parsers.parse('defaults: &d\n  a: 1\nthing:\n  <<: *d\n', 'yaml'), (err) => {
    assert.equal(err.code, 'UNSUPPORTED_ANCHOR');
    assert.equal(err.line, 1);
    return true;
  });
});

test('CU-09 多文档 YAML 被拒绝', () => {
  assert.throws(() => parsers.parse('a: 1\n---\nb: 2\n', 'yaml'), (err) => {
    assert.equal(err.code, 'UNSUPPORTED_MULTIDOC');
    return true;
  });
});

test('CU-10 check 规范文本退出 0 且不写文件', (t) => {
  const dir = tmpDir(t);
  const canonical = convert.convert(JSON_TEXT, 'json', 'json').text;
  const file = path.join(dir, 'canonical.json');
  fs.writeFileSync(file, canonical);
  const before = fs.readdirSync(dir);
  const run = runCli(['check', file, '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(fs.readdirSync(dir), before);
});

test('CU-11 check 真实 YAML 不规范退出 1 且不写文件', (t) => {
  const dir = tmpDir(t);
  const before = fs.readdirSync(dir);
  const run = runCli(['check', YAML_PATH, '--format', 'yaml']);
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(fs.readdirSync(dir), before);
});

test('CU-12 unified diff 含增删行', () => {
  const text = diff.unified('a\nb\n', 'a\nc\n');
  assert.match(text, /-b/);
  assert.match(text, /\+c/);
  assert.match(text, /@@/);
});

test('CU-13 默认只输出 diff，不写文件', (t) => {
  const dir = tmpDir(t);
  const run = runCli(['convert', YAML_PATH, '--to', 'json'], { cwd: dir });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /@@/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('CU-14 输出已存在需 --force，原文件字节不变', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'out.json');
  fs.writeFileSync(out, 'KEEP');
  const args = ['convert', JSON_PATH, '--to', 'json', '--out', out];
  const blocked = runCli(args);
  assert.equal(blocked.status, 2);
  assert.equal(fs.readFileSync(out, 'utf8'), 'KEEP');
  const forced = runCli([...args, '--force']);
  assert.equal(forced.status, 0, forced.stderr);
  assert.notEqual(fs.readFileSync(out, 'utf8'), 'KEEP');
});

test('CU-15 dry-run 即使给 --out 也不写盘', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'never.json');
  const run = runCli(['convert', JSON_PATH, '--to', 'json', '--out', out, '--dry-run']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.existsSync(out), false);
});

test('CU-16 超过 2MB 输入被拒绝', () => {
  assert.throws(() => convert.convert('x'.repeat(2 * 1024 * 1024 + 1), 'json', 'json'), (err) => {
    assert.equal(err.code, 'INPUT_TOO_LARGE');
    return true;
  });
});

test('CU-17 日期样值标记 type-coerced 并写为字符串', () => {
  const result = convert.convert('when: 2026-12-06\n', 'yaml', 'json');
  assert.ok(warningCodes(result).includes('type-coerced'));
  assert.equal(JSON.parse(result.text).when, '2026-12-06');
});

test('CU-18 引号内的 # 不被当成行内注释', () => {
  const tree = parsers.parse('url: "http://x/#frag"   # note\n', 'yaml');
  const plain = normalize.toPlain(tree);
  assert.equal(plain.url, 'http://x/#frag');
  assert.equal(tree.entries[0].inlineComment, 'note');
});

test('CU-19 未知 --to 退出 2', () => {
  const run = runCli(['convert', YAML_PATH, '--to', 'xml']);
  assert.equal(run.status, 2);
});

test('CU-20 往返语义幂等（YAML→JSON→YAML→JSON）', () => {
  const first = convert.convert(YAML, 'yaml', 'json').text;
  const yaml = convert.convert(first, 'json', 'yaml').text;
  const second = convert.convert(yaml, 'yaml', 'json').text;
  assert.deepEqual(JSON.parse(second), JSON.parse(first));
});

test('CU-21 配置中的表达式原样保留，不执行', () => {
  const text = 'token: ${process.env.SECRET}\n';
  const result = convert.convert(text, 'yaml', 'json');
  assert.equal(JSON.parse(result.text).token, '${process.env.SECRET}');
});

test('CU-22 扩展名推断格式大小写不敏感', () => {
  assert.equal(parsers.detectFormat('a.YML'), 'yaml');
  assert.equal(parsers.detectFormat('a.TOML'), 'toml');
  assert.equal(parsers.detectFormat('a.JSON'), 'json');
  assert.throws(() => parsers.detectFormat('a.ini'), (err) => err.code === 'UNSUPPORTED_FORMAT');
});

test('CU-23 CLI 警告走 stderr，不污染 stdout', () => {
  const run = runCli(['convert', YAML_PATH, '--to', 'json']);
  assert.equal(run.status, 0);
  assert.match(run.stderr, /comment-dropped/);
  assert.equal(run.stdout.includes('comment-dropped'), false);
});

test('CU-24 emitters 直接调用也保留键序', () => {
  const tree = parsers.parse('{"z":1,"a":2}', 'json');
  const emitted = emitters.emit(tree, 'json');
  assert.deepEqual(Object.keys(JSON.parse(emitted.text)), ['z', 'a']);
});

test('CU-26 真实 Deployment YAML 的序列与嵌套 map 往返一致', () => {
  const text = fs.readFileSync(DEPLOY_PATH, 'utf8');
  const tree = parsers.parse(text, 'yaml');
  const plain = normalize.toPlain(tree);
  assert.equal(plain.spec.template.spec.containers[0].name, 'agent');
  assert.equal(plain.spec.template.spec.containers[0].ports[0].containerPort, 8000);
  assert.equal(plain.spec.template.spec.containers[0].envFrom[1].secretRef.name, 'k8sops-secret');
  const json = convert.convert(text, 'yaml', 'json').text;
  const back = convert.convert(json, 'json', 'yaml').text;
  assert.deepEqual(normalize.toPlain(parsers.parse(back, 'yaml')), plain);
});

test('CU-25 真实 JSON 路径经 CLI 转换后语义一致', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'out.yaml');
  const run = runCli(['convert', JSON_PATH, '--to', 'yaml', '--out', out]);
  assert.equal(run.status, 0, run.stderr);
  const back = convert.convert(fs.readFileSync(out, 'utf8'), 'yaml', 'json').text;
  assert.deepEqual(JSON.parse(back), JSON.parse(JSON_TEXT));
});

test('CU-27 YAML 空流式集合被解析为集合而非字符串', () => {
  const text = 'items: []\nmeta: {}\n';
  assert.deepEqual(normalize.toPlain(parsers.parse(text, 'yaml')), { items: [], meta: {} });
  assert.deepEqual(JSON.parse(convert.convert(text, 'yaml', 'json').text), { items: [], meta: {} });
});

test('CU-28 YAML 内联流式值保留元素类型', () => {
  const text = 'list: [1, two, true]\nmap: {a: 1, b: two}\n';
  assert.deepEqual(normalize.toPlain(parsers.parse(text, 'yaml')), {
    list: [1, 'two', true], map: { a: 1, b: 'two' }
  });
});

test('CU-29 TOML 嵌套数组往返不丢数据', () => {
  const source = { matrix: [[1, 2], [3, 4]] };
  const toml = convert.convert(JSON.stringify(source), 'json', 'toml').text;
  assert.match(toml, /matrix = \[\[1, 2\], \[3, 4\]\]/);
  assert.deepEqual(JSON.parse(convert.convert(toml, 'toml', 'json').text), source);
});

test('CU-30 TOML 混合数组不得静默丢失', () => {
  assert.throws(() => convert.convert('{"items":[1,{"a":2}]}', 'json', 'toml'), (err) => {
    assert.equal(err.code, 'UNREPRESENTABLE');
    return true;
  });
});

test('CU-31 YAML/TOML 重复键被拒绝并给出行号', () => {
  assert.throws(() => parsers.parse('a: 1\na: 2\n', 'yaml'), (err) => {
    assert.equal(err.code, 'DUPLICATE_KEY');
    assert.equal(err.line, 2);
    return true;
  });
  assert.throws(() => parsers.parse('a = 1\na = 2\n', 'toml'), (err) => {
    assert.equal(err.code, 'DUPLICATE_KEY');
    assert.equal(err.line, 2);
    return true;
  });
});
