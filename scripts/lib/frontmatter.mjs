/**
 * A deliberately small reader for the YAML front matter the blog actually uses:
 * flat `key: value` pairs whose values are quoted strings, plain scalars, flow
 * sequences, or block sequences. Anything richer — nested mappings, block
 * scalars, anchors, tags — raises instead of being guessed at, because an audit
 * that silently misreads a title is worse than one that stops.
 *
 * This keeps the repository free of a YAML dependency it would otherwise carry
 * only for this one contract.
 */

export class FrontmatterError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'FrontmatterError';
  }
}

const DELIMITER = /^---\s*$/u;
const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_-]*):(?: (.*))?$/u;
const BLOCK_ITEM = /^ +- (.*)$/u;
const UNSUPPORTED_VALUE_START = /^[|>&*!{]/u;

/**
 * @param {string} raw
 * @param {number} line
 * @returns {string}
 */
function readDoubleQuoted(raw, line) {
  let value = '';

  for (let index = 1; index < raw.length; index += 1) {
    const character = raw[index];

    if (character === '\\') {
      const escaped = raw[index + 1];
      const replacement = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/' }[escaped];
      if (replacement === undefined) {
        throw new FrontmatterError(`line ${line}: unsupported escape "\\${escaped ?? ''}"`);
      }

      value += replacement;
      index += 1;
      continue;
    }

    if (character === '"') {
      if (raw.slice(index + 1).trim() !== '') {
        throw new FrontmatterError(`line ${line}: trailing text after a quoted value`);
      }

      return value;
    }

    value += character;
  }

  throw new FrontmatterError(`line ${line}: unterminated double-quoted value`);
}

/**
 * @param {string} raw
 * @param {number} line
 * @returns {string}
 */
function readSingleQuoted(raw, line) {
  let value = '';

  for (let index = 1; index < raw.length; index += 1) {
    if (raw[index] !== "'") {
      value += raw[index];
      continue;
    }

    if (raw[index + 1] === "'") {
      value += "'";
      index += 1;
      continue;
    }

    if (raw.slice(index + 1).trim() !== '') {
      throw new FrontmatterError(`line ${line}: trailing text after a quoted value`);
    }

    return value;
  }

  throw new FrontmatterError(`line ${line}: unterminated single-quoted value`);
}

/**
 * @param {string} raw
 * @param {number} line
 * @returns {string}
 */
function readScalar(raw, line) {
  if (raw.startsWith('"')) return readDoubleQuoted(raw, line);
  if (raw.startsWith("'")) return readSingleQuoted(raw, line);
  if (UNSUPPORTED_VALUE_START.test(raw)) {
    throw new FrontmatterError(`line ${line}: unsupported YAML value "${raw}"`);
  }

  return raw.trim();
}

/**
 * @param {string} raw a `[a, b]` flow sequence
 * @param {number} line
 * @returns {string[]}
 */
function readFlowSequence(raw, line) {
  if (!raw.endsWith(']')) {
    throw new FrontmatterError(`line ${line}: unterminated flow sequence`);
  }

  const inner = raw.slice(1, -1).trim();
  if (inner === '') return [];

  /** @type {string[]} */
  const items = [];
  let current = '';
  let quote = '';

  for (const character of inner) {
    if (quote !== '') {
      current += character;
      if (character === quote) quote = '';
      continue;
    }

    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }

    if (character === ',') {
      items.push(current);
      current = '';
      continue;
    }

    current += character;
  }

  if (quote !== '') throw new FrontmatterError(`line ${line}: unterminated quote in a flow sequence`);
  items.push(current);

  // `[a,,b]`, `[,a]` and `[a,]` are ambiguous rather than empty-valued, and
  // guessing at them would break the fail-rather-than-guess contract.
  if (items.some(item => item.trim() === '')) {
    throw new FrontmatterError(`line ${line}: flow sequence has an empty item`);
  }

  return items.map(item => readScalar(item.trim(), line));
}

/**
 * @param {string} text a whole document
 * @returns {{data: Record<string, string | string[] | null>, body: string}}
 */
export function parseFrontmatter(text) {
  const normalized = text.replace(/^﻿/u, '').replace(/\r\n/gu, '\n');
  const lines = normalized.split('\n');

  if (!DELIMITER.test(lines[0] ?? '')) {
    throw new FrontmatterError('document does not open with a --- frontmatter block');
  }

  const closing = lines.findIndex((line, index) => index > 0 && DELIMITER.test(line));
  if (closing === -1) {
    throw new FrontmatterError('frontmatter block is never closed with ---');
  }

  /** @type {Record<string, string | string[] | null>} */
  const data = Object.create(null);
  /** @type {string | null} */
  let pendingSequenceKey = null;

  for (let index = 1; index < closing; index += 1) {
    const raw = lines[index];
    const line = index + 1;

    if (raw.trim() === '' || raw.startsWith('#')) continue;

    const blockItem = BLOCK_ITEM.exec(raw);
    if (blockItem) {
      if (pendingSequenceKey === null) {
        throw new FrontmatterError(`line ${line}: sequence item without a key to attach to`);
      }

      const existing = data[pendingSequenceKey];
      data[pendingSequenceKey] = [
        ...(Array.isArray(existing) ? existing : []),
        readScalar(blockItem[1].trim(), line),
      ];
      continue;
    }

    const keyLine = KEY_LINE.exec(raw);
    if (!keyLine) {
      throw new FrontmatterError(`line ${line}: expected a top-level "key: value" pair`);
    }

    const [, key, rawValue = ''] = keyLine;
    if (key in data) throw new FrontmatterError(`line ${line}: duplicate key "${key}"`);

    const value = rawValue.trim();
    if (value === '') {
      data[key] = null;
      pendingSequenceKey = key;
      continue;
    }

    pendingSequenceKey = null;
    data[key] = value.startsWith('[') ? readFlowSequence(value, line) : readScalar(value, line);
  }

  return { data, body: lines.slice(closing + 1).join('\n') };
}
