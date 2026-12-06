'use strict';

const parsers = require('./parsers');
const emitters = require('./emitters');
const normalize = require('./normalize');

const MAX_INPUT_BYTES = 2 * 1024 * 1024;

function ensureSize(text) {
  if (Buffer.byteLength(String(text || ''), 'utf8') > MAX_INPUT_BYTES) {
    const err = new Error(`输入超过 ${MAX_INPUT_BYTES} 字节上限`);
    err.code = 'INPUT_TOO_LARGE';
    throw err;
  }
}

function collectWarnings(tree, from, to) {
  const warnings = [];
  const comments = normalize.countComments(tree);
  if (to === 'json' && comments > 0) warnings.push({ code: 'comment-dropped', count: comments });
  const dates = normalize.countDates(tree);
  if (dates > 0) warnings.push({ code: 'type-coerced', count: dates });
  return warnings;
}

function convert(text, from, to) {
  ensureSize(text);
  const tree = parsers.parse(text, from);
  const emitted = emitters.emit(tree, to);
  return {
    sourceFormat: from,
    targetFormat: to,
    text: emitted.text,
    warnings: collectWarnings(tree, from, to)
  };
}

function checkText(text, from, to) {
  ensureSize(text);
  const tree = parsers.parse(text, from);
  const emitted = emitters.emit(tree, to);
  return {
    consistent: normalize.normalizeText(text) === normalize.normalizeText(emitted.text),
    targetText: emitted.text
  };
}

module.exports = { convert, checkText, ensureSize, MAX_INPUT_BYTES };
