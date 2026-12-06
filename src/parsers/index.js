'use strict';

const path = require('node:path');

function parseError(code, message, line) {
  const err = new Error(line ? `${message}（第 ${line} 行）` : message);
  err.code = code;
  if (line) err.line = line;
  return err;
}

function scalar(type, value) {
  return { type, value };
}

function object(entries = []) {
  return { type: 'object', entries };
}

function array(items = []) {
  return { type: 'array', items };
}

function makeEntry(key, node, comment, order, line) {
  return { key, node, comment: comment || null, inlineComment: null, order, line, path: key };
}

function assertUnique(entries, key, line) {
  if (entries.some((entry) => entry.key === key)) {
    throw parseError('DUPLICATE_KEY', `重复键 ${key}`, line);
  }
}

function unquoteKey(text) {
  const value = String(text).trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) return JSON.parse(value);
  if (/^'.*'$/.test(value)) return value.slice(1, -1);
  return value;
}

function splitKeyValue(content) {
  let quote = null;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ':') return { key: unquoteKey(content.slice(0, i)), rest: content.slice(i + 1).trim() };
  }
  return null;
}

function splitInlineComment(text) {
  const s = String(text || '');
  let quote = null;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return { value: s.slice(0, i).trimEnd(), inline: s.slice(i + 1).trim() };
    }
  }
  return { value: s.trimEnd(), inline: null };
}

function parseScalar(raw) {
  const value = String(raw).trim();
  if (value === '' || value === '~' || /^null$/i.test(value)) return scalar('null', null);
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) {
    try {
      return scalar('string', JSON.parse(value));
    } catch {
      return scalar('string', value.slice(1, -1));
    }
  }
  if (/^'.*'$/.test(value)) return scalar('string', value.slice(1, -1).replace(/''/g, "'"));
  if (/^true$/i.test(value)) return scalar('boolean', true);
  if (/^false$/i.test(value)) return scalar('boolean', false);
  if (/^-?\d+$/.test(value)) return scalar('number', Number(value));
  if (/^-?\d+\.\d+$/.test(value)) return scalar('number', Number(value));
  if (/^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.test(value)) return scalar('date', value);
  return scalar('string', value);
}

function parseFlow(raw) {
  const value = String(raw).trim();
  if (value.startsWith('[') && value.endsWith(']')) {
    const items = splitTopLevel(value.slice(1, -1), ',').map((item, index) => {
      const split = splitInlineComment(item);
      const node = parseScalarOrFlow(split.value);
      node.inlineComment = split.inline;
      return { node, order: index };
    });
    return array(items);
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const entries = [];
    for (const pair of splitTopLevel(value.slice(1, -1), ',')) {
      const parsed = splitKeyValue(pair);
      if (!parsed) throw parseError('YAML_PARSE_ERROR', `无法解析内联映射 ${pair}`);
      assertUnique(entries, parsed.key, null);
      const split = splitInlineComment(parsed.rest);
      const node = parseScalarOrFlow(split.value);
      const entry = makeEntry(parsed.key, node, null, entries.length, null);
      entry.inlineComment = split.inline;
      entries.push(entry);
    }
    return object(entries);
  }
  return null;
}

function parseScalarOrFlow(raw) {
  return parseFlow(raw) || parseScalar(raw);
}

function isComment(content) {
  return /^#/.test(String(content || '').trim());
}

function commentText(content) {
  return String(content || '').trim().replace(/^#\s?/, '');
}

function collectPending(lines, state, indent) {
  while (state.index < lines.length) {
    const line = lines[state.index];
    if (line.indent < indent) break;
    if (isComment(line.content)) {
      state.comments.push(commentText(line.content));
      state.index += 1;
      continue;
    }
    break;
  }
}

function parseMap(lines, start, indent, pending) {
  const entries = [];
  const state = { index: start, comments: [...(pending || [])] };
  let order = 0;
  while (state.index < lines.length) {
    const line = lines[state.index];
    if (line.indent < indent) break;
    if (line.indent > indent) {
      state.index += 1;
      continue;
    }
    if (isComment(line.content)) {
      state.comments.push(commentText(line.content));
      state.index += 1;
      continue;
    }
    if (/^-\s?/.test(line.content)) break;
    const parsed = splitKeyValue(line.content);
    if (!parsed) throw parseError('YAML_PARSE_ERROR', `无法解析映射行 ${line.content}`, line.line);
    const split = splitInlineComment(parsed.rest);
    let node;
    let nextIndex = state.index + 1;
    if (!split.value.trim()) {
      const next = lines[nextIndex];
      if (next && next.indent > indent) {
        const nested = parseBlock(lines, nextIndex, next.indent);
        node = nested.node;
        nextIndex = nested.index;
      } else {
        node = scalar('null', null);
      }
    } else {
      node = parseScalarOrFlow(split.value);
    }
    assertUnique(entries, parsed.key, line.line);
    const entry = makeEntry(parsed.key, node, state.comments.join('\n') || null, order, line.line);
    entry.inlineComment = split.inline;
    entries.push(entry);
    order += 1;
    state.comments = [];
    state.index = nextIndex;
  }
  return { node: object(entries), index: state.index };
}

function parseArray(lines, start, indent, pending) {
  const items = [];
  const state = { index: start, comments: [...(pending || [])] };
  let order = 0;
  while (state.index < lines.length) {
    const line = lines[state.index];
    if (line.indent < indent) break;
    if (isComment(line.content)) {
      state.comments.push(commentText(line.content));
      state.index += 1;
      continue;
    }
    if (!/^-\s?/.test(line.content)) break;
    const rest = line.content.replace(/^-\s*/, '').trim();
    let node;
    let nextIndex = state.index + 1;
    if (!rest) {
      const next = lines[nextIndex];
      if (next && next.indent > indent) {
        const nested = parseBlock(lines, nextIndex, next.indent);
        node = nested.node;
        nextIndex = nested.index;
      } else {
        node = scalar('null', null);
      }
    } else if (splitKeyValue(rest)) {
      const itemLines = [{ indent: indent + 2, content: rest, line: line.line }];
      let j = state.index + 1;
      while (j < lines.length && lines[j].indent > indent) {
        itemLines.push(lines[j]);
        j += 1;
      }
      const nested = parseBlock(itemLines, 0, indent + 2);
      node = nested.node;
      nextIndex = j;
    } else {
      const split = splitInlineComment(rest);
      node = parseScalarOrFlow(split.value);
      node.inlineComment = split.inline;
    }
    items.push({
      node,
      comment: state.comments.join('\n') || null,
      inlineComment: node.inlineComment || null,
      order,
      line: line.line,
      path: `[${order}]`
    });
    order += 1;
    state.comments = [];
    state.index = nextIndex;
  }
  return { node: array(items), index: state.index };
}

function parseBlock(lines, start, indent) {
  const state = { index: start, comments: [] };
  collectPending(lines, state, indent);
  if (state.index >= lines.length) return { node: null, index: state.index };
  const first = lines[state.index];
  if (first.indent < indent) return { node: null, index: state.index };
  if (/^-\s?/.test(first.content)) return parseArray(lines, state.index, indent, state.comments);
  return parseMap(lines, state.index, indent, state.comments);
}

function parseYaml(text) {
  const raw = String(text || '').split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < raw.length; i += 1) {
    const line = raw[i];
    if (/^\s*---\s*$/.test(line)) throw parseError('UNSUPPORTED_MULTIDOC', '不支持多文档 YAML', i + 1);
    if (/^\s*\.\.\.\s*$/.test(line)) continue;
    if (/(^|\s)&[A-Za-z_][\w-]*/.test(line) || /(^|\s|\{)\*[A-Za-z_][\w-]*/.test(line) || /(^|\s)<<\s*:/.test(line)) {
      throw parseError('UNSUPPORTED_ANCHOR', '不支持 YAML 锚点/别名/合并键', i + 1);
    }
    if (!line.trim()) continue;
    lines.push({ indent: (line.match(/^ */) || [''])[0].length, content: line.replace(/^ */, ''), line: i + 1 });
  }
  if (!lines.length) return object([]);
  const result = parseBlock(lines, 0, lines[0].indent);
  if (result.index < lines.length) {
    throw parseError('YAML_PARSE_ERROR', '缩进不一致或无法解析', lines[result.index].line);
  }
  finalizePaths(result.node, '');
  return result.node;
}

function splitTopLevel(text, separator) {
  const out = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const ch of String(text || '')) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[' || ch === '{') depth += 1;
    if (ch === ']' || ch === '}') depth -= 1;
    if (ch === separator && depth === 0) {
      out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function parseTomlValue(raw) {
  const value = String(raw).trim();
  if (value.startsWith('[') && value.endsWith(']')) {
    return array(splitTopLevel(value.slice(1, -1), ',').map((item) => ({ node: parseTomlValue(item), order: 0 })));
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const entries = splitTopLevel(value.slice(1, -1), ',').map((pair, index) => {
      const eq = pair.indexOf('=');
      if (eq < 0) throw parseError('TOML_PARSE_ERROR', `无法解析内联表 ${pair}`);
      return makeEntry(unquoteKey(pair.slice(0, eq)), parseTomlValue(pair.slice(eq + 1)), null, index, null);
    });
    return object(entries);
  }
  return parseScalar(value);
}

function ensureContainer(root, parts, line) {
  let current = root;
  for (const part of parts) {
    let found = current.entries.find((entry) => entry.key === part);
    if (!found) {
      found = makeEntry(part, object([]), null, current.entries.length, line);
      current.entries.push(found);
    }
    if (found.node.type !== 'object') throw parseError('TOML_PARSE_ERROR', `${part} 已是非表字段`, line);
    current = found.node;
  }
  return current;
}

function parseToml(text) {
  const root = object([]);
  const declaredTables = new Set();
  let current = root;
  const raw = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < raw.length; i += 1) {
    const lineNo = i + 1;
    const line = raw[i].trim();
    if (!line || line.startsWith('#')) continue;
    const arrayTable = line.match(/^\[\[(.+)\]\]$/);
    if (arrayTable) {
      const parts = splitTopLevel(arrayTable[1], '.');
      const parent = ensureContainer(root, parts.slice(0, -1), lineNo);
      const key = parts[parts.length - 1];
      let holder = parent.entries.find((entry) => entry.key === key);
      if (!holder) {
        holder = makeEntry(key, array([]), null, parent.entries.length, lineNo);
        parent.entries.push(holder);
      }
      if (holder.node.type !== 'array') throw parseError('TOML_PARSE_ERROR', `${key} 不是数组表`, lineNo);
      const item = object([]);
      holder.node.items.push({ node: item, order: holder.node.items.length, line: lineNo });
      current = item;
      continue;
    }
    const table = line.match(/^\[(.+)\]$/);
    if (table) {
      const parts = splitTopLevel(table[1], '.');
      const name = parts.join('.');
      if (declaredTables.has(name)) throw parseError('DUPLICATE_KEY', `重复表 ${name}`, lineNo);
      declaredTables.add(name);
      current = ensureContainer(root, parts, lineNo);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) throw parseError('TOML_PARSE_ERROR', `无法解析 ${line}`, lineNo);
    const key = unquoteKey(line.slice(0, eq));
    assertUnique(current.entries, key, lineNo);
    const split = splitInlineComment(line.slice(eq + 1));
    const entry = makeEntry(key, parseTomlValue(split.value), null, current.entries.length, lineNo);
    entry.inlineComment = split.inline;
    current.entries.push(entry);
  }
  finalizePaths(root, '');
  return root;
}

function plainToTree(value) {
  if (Array.isArray(value)) {
    return array(value.map((item, index) => ({ node: plainToTree(item), order: index, path: `[${index}]` })));
  }
  if (value && typeof value === 'object') {
    return object(Object.entries(value).map(([key, child], index) => makeEntry(key, plainToTree(child), null, index, null)));
  }
  if (value === null) return scalar('null', null);
  if (typeof value === 'boolean') return scalar('boolean', value);
  if (typeof value === 'number') return scalar('number', value);
  return scalar('string', value);
}

function parseJson(text) {
  let plain;
  try {
    plain = JSON.parse(String(text || ''));
  } catch (err) {
    throw parseError('JSON_PARSE_ERROR', `JSON 解析失败: ${err.message}`);
  }
  if (!plain || typeof plain !== 'object') throw parseError('JSON_PARSE_ERROR', 'JSON 根节点必须是对象或数组');
  const tree = plainToTree(plain);
  finalizePaths(tree, '');
  return tree;
}

function finalizePaths(node, prefix) {
  if (!node) return;
  if (node.type === 'object') {
    for (const entry of node.entries || []) {
      entry.path = prefix ? `${prefix}.${entry.key}` : entry.key;
      finalizePaths(entry.node, entry.path);
    }
  }
  if (node.type === 'array') {
    (node.items || []).forEach((item, index) => {
      item.path = `${prefix}[${index}]`;
      finalizePaths(item.node, item.path);
    });
  }
}

function detectFormat(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.json') return 'json';
  if (ext === '.toml') return 'toml';
  throw parseError('UNSUPPORTED_FORMAT', `不支持的扩展名 ${ext || '(无)'}`);
}

function parse(text, format) {
  if (format === 'yaml') return parseYaml(text);
  if (format === 'toml') return parseToml(text);
  if (format === 'json') return parseJson(text);
  throw parseError('UNSUPPORTED_FORMAT', `不支持的格式 ${format}`);
}

module.exports = {
  parse,
  parseYaml,
  parseToml,
  parseJson,
  detectFormat,
  parseError,
  splitInlineComment,
  splitKeyValue,
  parseScalar
};
