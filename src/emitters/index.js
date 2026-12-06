'use strict';

const normalize = require('../normalize');

function emitError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function quoteKey(key) {
  return /^[A-Za-z0-9_-]+$/.test(String(key)) ? String(key) : JSON.stringify(String(key));
}

function formatScalar(node) {
  if (!node) return 'null';
  if (node.type === 'string' || node.type === 'date') return JSON.stringify(node.value);
  if (node.type === 'boolean' || node.type === 'number') return String(node.value);
  return 'null';
}

function isScalar(node) {
  return !node || (node.type !== 'object' && node.type !== 'array');
}

function emitYamlNode(node, indent, lines) {
  if (!node) return;
  if (node.type === 'object') {
    for (const entry of node.entries || []) emitYamlEntry(entry, indent, lines);
    return;
  }
  if (node.type === 'array') {
    for (const item of node.items || []) emitYamlItem(item, indent, lines);
  }
}

function emitComments(comment, indent, lines) {
  if (!comment) return;
  for (const line of String(comment).split('\n')) {
    lines.push(`${' '.repeat(indent)}# ${line}`);
  }
}

function inline(value) {
  return value ? ` # ${value}` : '';
}

function emitYamlEntry(entry, indent, lines) {
  const pad = ' '.repeat(indent);
  emitComments(entry.comment, indent, lines);
  const node = entry.node;
  const key = quoteKey(entry.key);
  if (node && node.type === 'object' && (node.entries || []).length) {
    lines.push(`${pad}${key}:`);
    emitYamlNode(node, indent + 2, lines);
  } else if (node && node.type === 'array' && (node.items || []).length) {
    lines.push(`${pad}${key}:`);
    emitYamlNode(node, indent + 2, lines);
  } else if (node && node.type === 'object') {
    lines.push(`${pad}${key}: {}${inline(entry.inlineComment)}`);
  } else if (node && node.type === 'array') {
    lines.push(`${pad}${key}: []${inline(entry.inlineComment)}`);
  } else {
    lines.push(`${pad}${key}: ${formatScalar(node)}${inline(entry.inlineComment)}`);
  }
}

function emitYamlItem(item, indent, lines) {
  const pad = ' '.repeat(indent);
  emitComments(item.comment, indent, lines);
  const node = item.node;
  if (node && node.type === 'object' && (node.entries || []).length) {
    const [first, ...rest] = node.entries;
    const firstKey = quoteKey(first.key);
    if (first.node && (first.node.type === 'object' || first.node.type === 'array')) {
      const childIsEmpty = (first.node.type === 'object' && !(first.node.entries || []).length) ||
        (first.node.type === 'array' && !(first.node.items || []).length);
      if (childIsEmpty) {
        lines.push(`${pad}- ${firstKey}: ${first.node.type === 'object' ? '{}' : '[]'}${inline(first.inlineComment)}`);
      } else {
        lines.push(`${pad}- ${firstKey}:`);
        emitYamlNode(first.node, indent + 4, lines);
      }
    } else {
      lines.push(`${pad}- ${firstKey}: ${formatScalar(first.node)}${inline(first.inlineComment)}`);
    }
    for (const entry of rest) emitYamlEntry(entry, indent + 2, lines);
    return;
  }
  if (node && node.type === 'array' && (node.items || []).length) {
    lines.push(`${pad}-`);
    emitYamlNode(node, indent + 2, lines);
    return;
  }
  lines.push(`${pad}- ${formatScalar(node)}${inline(item.inlineComment)}`);
}

function emitYaml(tree) {
  const lines = [];
  emitYamlNode(tree, 0, lines);
  return lines.join('\n') + '\n';
}

function formatTomlValue(node) {
  if (node && node.type === 'array') {
    const items = node.items || [];
    return `[${items.map((item) => formatTomlValue(item.node)).join(', ')}]`;
  }
  if (node && node.type === 'object') {
    throw emitError('UNREPRESENTABLE', 'TOML 不支持此处的内联对象，请使用表或数组表');
  }
  return formatScalar(node);
}

function isInlineTomlArray(node) {
  if (!node || node.type !== 'array') return false;
  return (node.items || []).every((item) => {
    const child = item.node;
    return isScalar(child) || (child && child.type === 'array' && isInlineTomlArray(child));
  });
}

function emitTomlTable(node, prefix, lines) {
  for (const entry of node.entries || []) {
    const child = entry.node;
    const inlineArray = isInlineTomlArray(child);
    if (!isScalar(child) && !inlineArray) continue;
    emitComments(entry.comment, 0, lines);
    const value = inlineArray ? formatTomlValue(child) : formatScalar(child);
    lines.push(`${quoteKey(entry.key)} = ${value}${inline(entry.inlineComment)}`);
  }
  for (const entry of node.entries || []) {
    const child = entry.node;
    const name = prefix ? `${quoteKey(prefix)}.${quoteKey(entry.key)}` : quoteKey(entry.key);
    if (child && child.type === 'object') {
      emitComments(entry.comment, 0, lines);
      if (lines.length && lines[lines.length - 1] !== '') lines.push('');
      lines.push(`[${name}]`);
      emitTomlTable(child, name, lines);
    } else if (child && child.type === 'array' && (child.items || []).length &&
      (child.items || []).every((item) => item.node && item.node.type === 'object')) {
      for (const item of child.items) {
        emitComments(item.comment, 0, lines);
        if (lines.length && lines[lines.length - 1] !== '') lines.push('');
        lines.push(`[[${name}]]`);
        emitTomlTable(item.node, name, lines);
      }
    } else if (child && child.type === 'array' && !isInlineTomlArray(child)) {
      throw emitError('UNREPRESENTABLE', `数组 ${quoteKey(entry.key)} 混合了对象与标量，TOML 无法无损表示`);
    }
  }
}

function emitToml(tree) {
  const lines = [];
  emitTomlTable(tree, '', lines);
  return lines.join('\n') + '\n';
}

function emit(tree, format) {
  if (format === 'json') return { text: JSON.stringify(normalize.toPlain(tree), null, 2) + '\n' };
  if (format === 'yaml') return { text: emitYaml(tree) };
  if (format === 'toml') return { text: emitToml(tree) };
  throw emitError('UNSUPPORTED_FORMAT', `不支持的目标格式 ${format}`);
}

module.exports = { emit, emitYaml, emitToml, formatScalar, quoteKey };
