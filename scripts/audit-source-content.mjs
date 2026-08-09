#!/usr/bin/env node
/**
 * Audits the old blog's content from a named commit of the source checkout and
 * prints one JSON row per published article on stdout.
 *
 * The commit is read through `git ls-tree` and `git show`, never from the
 * working tree, so a source checkout that sits on an unmerged branch or holds
 * uncommitted edits still audits exactly the snapshot that was asked for. The
 * output carries no absolute path and no timestamp, so the same commit produces
 * byte-identical JSON on any machine.
 *
 * Usage:
 *   node scripts/audit-source-content.mjs --source <repo> --source-commit <sha>
 */

import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';

import { CONTENT_ROOT, OLD_ORIGIN, SourceAuditError, buildAuditRows, isAuditableSourcePath } from './lib/source-audit.mjs';

const USAGE = 'usage: node scripts/audit-source-content.mjs --source <repo> --source-commit <sha>';
const FULL_SHA = /^[0-9a-f]{40}$/u;

/** Wrong invocation or wrong source tree. */
const EXIT_USAGE = 2;
/** The commit was read, but its content does not satisfy the audit contract. */
const EXIT_CONTENT = 1;

/**
 * @param {number} code
 * @param {string} message
 * @returns {never}
 */
function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

/** @param {string[]} argv */
function parseOptions(argv) {
  /** @type {{source: string | null, sourceCommit: string | null}} */
  const options = { source: null, sourceCommit: null };
  const names = { '--source': 'source', '--source-commit': 'sourceCommit' };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);
    const key = names[/** @type {keyof typeof names} */ (name)];

    if (key === undefined) fail(EXIT_USAGE, `unknown option ${argument}\n${USAGE}`);

    if (separator !== -1) {
      options[key] = argument.slice(separator + 1);
      continue;
    }

    const value = argv[index + 1];
    if (value === undefined) fail(EXIT_USAGE, `${name} needs a value\n${USAGE}`);
    options[key] = value;
    index += 1;
  }

  if (options.source === null) fail(EXIT_USAGE, `missing --source\n${USAGE}`);
  if (options.sourceCommit === null) fail(EXIT_USAGE, `missing --source-commit\n${USAGE}`);

  return options;
}

/**
 * @param {string} directory
 * @param {string[]} args
 * @returns {{status: number, stdout: string, stderr: string}}
 */
function git(directory, args) {
  const result = spawnSync('git', ['-C', directory, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) fail(EXIT_USAGE, `could not run git: ${result.error.message}`);

  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Confirms `source` is the root of a git repository that contains `commit` as a
 * commit object, so the audit cannot quietly fall through to a parent
 * repository or to an annotated tag pointing somewhere else.
 *
 * @param {string} source
 * @param {string} commit
 * @returns {string} the resolved repository root
 */
function resolveSourceRepository(source, commit) {
  let resolved;
  try {
    if (!statSync(source).isDirectory()) fail(EXIT_USAGE, `--source ${source} is not a directory`);
    resolved = realpathSync(source);
  } catch {
    fail(EXIT_USAGE, `--source ${source} is not a readable directory`);
  }

  const toplevel = git(resolved, ['rev-parse', '--show-toplevel']);
  if (toplevel.status !== 0) fail(EXIT_USAGE, `--source ${source} is not a git repository`);

  const root = realpathSync(toplevel.stdout.trim());
  if (root !== resolved) {
    fail(EXIT_USAGE, `--source ${source} is not a git repository root (its root is ${root})`);
  }

  const verified = git(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
  if (verified.status !== 0 || verified.stdout.trim() !== commit) {
    fail(EXIT_USAGE, `--source-commit ${commit} is not a commit in ${source}`);
  }

  return root;
}

/**
 * @param {string} root
 * @param {string} commit
 * @returns {string[]}
 */
function listAuditablePaths(root, commit) {
  const listed = git(root, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', commit, '--', CONTENT_ROOT]);
  if (listed.status !== 0) fail(EXIT_USAGE, `could not list ${CONTENT_ROOT} at ${commit}`);

  return listed.stdout.split('\0').filter(isAuditableSourcePath);
}

/**
 * @param {string} root
 * @param {string} commit
 * @param {string} path
 * @returns {string}
 */
function readBlob(root, commit, path) {
  const shown = spawnSync('git', ['-C', root, 'show', `${commit}:${path}`], {
    maxBuffer: 64 * 1024 * 1024,
  });

  if (shown.status !== 0) fail(EXIT_USAGE, `could not read ${path} at ${commit}`);

  return shown.stdout.toString('utf8').replace(/^﻿/u, '').replace(/\r\n/gu, '\n');
}

function main() {
  const options = parseOptions(process.argv.slice(2));
  const commit = options.sourceCommit;
  if (!FULL_SHA.test(commit)) {
    fail(EXIT_USAGE, `--source-commit must be a full 40-character lowercase SHA, found "${commit}"`);
  }

  const root = resolveSourceRepository(options.source, commit);
  const paths = listAuditablePaths(root, commit);
  if (paths.length === 0) {
    fail(EXIT_USAGE, `commit ${commit} has no documents under ${CONTENT_ROOT}`);
  }

  const documents = paths.map(path => ({ path, text: readBlob(root, commit, path) }));

  let rows;
  try {
    rows = buildAuditRows(documents);
  } catch (error) {
    if (!(error instanceof SourceAuditError)) throw error;
    fail(EXIT_CONTENT, error.message);
  }

  const audit = {
    generator: 'scripts/audit-source-content.mjs',
    sourceCommit: commit,
    contentRoot: CONTENT_ROOT,
    oldOrigin: OLD_ORIGIN,
    rowCount: rows.length,
    rows,
  };

  process.stdout.write(`${JSON.stringify(audit, null, 2)}\n`);
}

main();
