'use strict';

const fs = require('node:fs');
const path = require('node:path');
const parsers = require('./parsers');
const convert = require('./convert');
const diff = require('./diff');

function invalid(message) {
  const err = new Error(message);
  err.code = 'INVALID_ARGUMENT';
  return err;
}

function parseArgs(args, command) {
  const opts = { to: null, from: null, format: null, out: null, dryRun: false, force: false, file: null };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--to' || arg.startsWith('--to=')) {
      opts.to = arg === '--to' ? args[++i] : arg.slice(5);
    } else if (arg === '--from' || arg.startsWith('--from=')) {
      opts.from = arg === '--from' ? args[++i] : arg.slice(7);
    } else if (arg === '--format' || arg.startsWith('--format=')) {
      opts.format = arg === '--format' ? args[++i] : arg.slice(9);
    } else if (arg === '--out' || arg.startsWith('--out=')) {
      opts.out = arg === '--out' ? args[++i] : arg.slice(6);
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (!arg.startsWith('-') && !opts.file) {
      opts.file = arg;
    } else {
      throw invalid(`未知参数：${arg}`);
    }
  }
  if (!opts.file) throw invalid(`${command} 需要文件路径`);
  if (command === 'convert' && !opts.to) throw invalid('convert 需要 --to yaml|json|toml');
  if (command === 'check' && !opts.format) throw invalid('check 需要 --format yaml|json|toml');
  return opts;
}

function validateFormat(format) {
  if (!['yaml', 'json', 'toml'].includes(format)) throw invalid(`不支持的格式：${format}`);
  return format;
}

async function run(argv, deps = {}) {
  const stdout = deps.stdout || ((text) => process.stdout.write(text));
  const stderr = deps.stderr || ((text) => process.stderr.write(text));
  const readFile = deps.readFile || ((file) => fs.readFileSync(path.resolve(file), 'utf8'));

  try {
    const [command, ...args] = argv || [];
    if (command === 'help' || command === '--help' || command === '-h') {
      stdout('cfguni convert <file> --to yaml|json|toml [--out <file>] [--dry-run] [--force]\ncfguni check <file> --format yaml|json|toml\n');
      return 0;
    }
    if (command !== 'convert' && command !== 'check') {
      throw invalid(`未知子命令：${command || '(空)'}；可用 convert / check`);
    }
    const opts = parseArgs(args, command);
    const sourceFormat = validateFormat(opts.from || parsers.detectFormat(opts.file));
    const original = readFile(opts.file);

    if (command === 'check') {
      const targetFormat = validateFormat(opts.format);
      const result = convert.checkText(original, sourceFormat, targetFormat);
      if (!result.consistent) stderr(`需要转换：${opts.file} 尚未统一为 ${targetFormat} 格式。\n`);
      return result.consistent ? 0 : 1;
    }

    const targetFormat = validateFormat(opts.to);
    const result = convert.convert(original, sourceFormat, targetFormat);
    for (const warning of result.warnings) {
      stderr(`warning: ${warning.code}${warning.count !== undefined ? ` (${warning.count})` : ''}\n`);
    }
    stdout(diff.unified(original, result.text));

    if (opts.out && !opts.dryRun) {
      const output = path.resolve(opts.out);
      if (!fs.existsSync(path.dirname(output))) throw invalid(`输出目录不存在：${path.dirname(output)}`);
      if (fs.existsSync(output) && !opts.force) throw invalid(`输出已存在，需 --force 覆盖：${output}`);
      fs.writeFileSync(output, result.text, 'utf8');
    }
    return 0;
  } catch (err) {
    stderr(`${err.message}\n`);
    return 2;
  }
}

module.exports = { run, parseArgs };
