'use strict';

function toPlain(node) {
  if (!node) return null;
  if (node.type === 'object') {
    const out = {};
    for (const entry of node.entries || []) out[entry.key] = toPlain(entry.node);
    return out;
  }
  if (node.type === 'array') return (node.items || []).map((item) => toPlain(item.node));
  return node.value;
}

function walk(node, visit) {
  if (!node) return;
  visit(node);
  if (node.type === 'object') {
    for (const entry of node.entries || []) {
      if (entry.comment) visit({ type: 'comment', comment: entry.comment });
      if (entry.inlineComment) visit({ type: 'comment', comment: entry.inlineComment });
      walk(entry.node, visit);
    }
  }
  if (node.type === 'array') {
    for (const item of node.items || []) {
      if (item.comment) visit({ type: 'comment', comment: item.comment });
      if (item.inlineComment) visit({ type: 'comment', comment: item.inlineComment });
      walk(item.node, visit);
    }
  }
}

function countComments(tree) {
  let count = 0;
  walk(tree, (node) => {
    if (node.type === 'comment') count += String(node.comment).split('\n').filter((s) => s.trim()).length;
  });
  return count;
}

function countDates(tree) {
  let count = 0;
  walk(tree, (node) => { if (node.type === 'date') count += 1; });
  return count;
}

function normalizeText(text) {
  return String(text || '').replace(/\r\n/g, '\n').trimEnd();
}

module.exports = { toPlain, walk, countComments, countDates, normalizeText };
