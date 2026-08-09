#!/usr/bin/env node
/**
 * Copies the reviewed `keep` articles, and only those, out of an exact commit
 * of the old blog and into this repository.
 *
 * The tool is a transaction: it verifies the source repository's identity, its
 * cleanliness and its `HEAD`, validates the whole inventory, plans every byte it
 * would write, and only then writes. A single unusable entry stops the run
 * before any file is created, so a failed copy never leaves half a migration on
 * disk. Rerunning the same commit rewrites nothing and reports the files as
 * unchanged; a destination that diverged is reported rather than overwritten.
 *
 * Content is read from the commit through `git show`, never from the working
 * tree, and assets are copied byte for byte. Nothing is interpolated into a
 * shell, so a path containing spaces is ordinary input.
 *
 * Usage:
 *   node scripts/copy-reviewed-content.mjs --source <repo> \
 *     [--inventory data/content-migration.json] [--destination <repo>] [--dry-run]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CopyTransactionError, commitPlannedFiles } from './lib/copy-transaction.mjs';
import {
  MigrationInventoryError,
  compareCodePoints,
  destinationForOldPath,
  isFullCommitSha,
  validateMigrationInventory,
} from './lib/migration-inventory.mjs';
import {
  ASSET_ROOT,
  OFFICIAL_SOURCE_REPOSITORY,
  buildDocument,
  destinationForTarget,
  isAllowedDestination,
  isOfficialSourceRemote,
  selectApprovedKeepEntries,
} from './lib/reviewed-content.mjs';

const GENERATOR = 'scripts/copy-reviewed-content.mjs';
const USAGE =
  'usage: node scripts/copy-reviewed-content.mjs --source <repo> '
  + '[--inventory <file>] [--destination <repo>] [--dry-run]';

/** Wrong invocation, or a source or destination tree that cannot be trusted. */
const EXIT_USAGE = 2;
/** Both trees were readable, but the reviewed content does not satisfy the contract. */
const EXIT_CONTENT = 1;

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_INVENTORY = join(repositoryRoot, 'data', 'content-migration.json');

/**
 * @param {number} code
 * @param {string} message
 * @returns {never}
 */
function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

/**
 * @param {string} label
 * @param {string[]} issues
 * @returns {never}
 */
function failWithIssues(label, issues) {
  return fail(EXIT_CONTENT, `${label}:\n  ${issues.join('\n  ')}`);
}

/** @param {string[]} argv */
function parseOptions(argv) {
  const options = {
    source: /** @type {string | null} */ (null),
    inventory: DEFAULT_INVENTORY,
    destination: repositoryRoot,
    dryRun: false,
  };
  const names = { '--source': 'source', '--inventory': 'inventory', '--destination': 'destination' };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === '--dry-run') {
      options.dryRun = true;
      continue;
    }

    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);
    const key = names[/** @type {keyof typeof names} */ (name)];

    // Only the option name is echoed: the value may be a path or a secret.
    if (key === undefined) fail(EXIT_USAGE, `unknown option ${name}\n${USAGE}`);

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

  return options;
}

/**
 * @param {string} directory
 * @param {string[]} args
 * @returns {{status: number, stdout: Buffer, stderr: string}}
 */
function git(directory, args) {
  const result = spawnSync('git', ['-C', directory, ...args], { maxBuffer: 256 * 1024 * 1024 });

  if (result.error) fail(EXIT_USAGE, `git could not be run (${errorCode(result.error)})`);

  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: (result.stderr ?? Buffer.alloc(0)).toString('utf8'),
  };
}

/**
 * @param {string} directory
 * @param {string[]} args
 * @returns {{status: number, text: string}}
 */
function gitText(directory, args) {
  const result = git(directory, args);

  return { status: result.status, text: result.stdout.toString('utf8') };
}

/**
 * Confirms the source is the root of a clean checkout of the official old blog.
 * All three checks run before anything is read: a fork, a dirty tree or a
 * detached fragment of another repository would each produce content nobody
 * reviewed.
 *
 * @param {string} source
 * @returns {{root: string, head: string}}
 */
function resolveSourceRepository(source) {
  let resolved;
  try {
    if (!statSync(source).isDirectory()) fail(EXIT_USAGE, '--source is not a directory');
    resolved = realpathSync(source);
  } catch {
    return fail(EXIT_USAGE, '--source is not a readable directory');
  }

  const toplevel = gitText(resolved, ['rev-parse', '--show-toplevel']);
  if (toplevel.status !== 0) fail(EXIT_USAGE, '--source is not a git repository');

  const root = realpathSync(toplevel.text.trim());
  if (root !== resolved) fail(EXIT_USAGE, '--source is not a git repository root');

  const remote = gitText(root, ['remote', 'get-url', 'origin']);
  if (remote.status !== 0) {
    fail(EXIT_USAGE, '--source has no "origin" remote to identify it by');
  }

  // The rejected spelling is deliberately not echoed. A remote may carry a
  // token, and a message is the easiest place for one to end up in a log.
  if (!isOfficialSourceRemote(remote.text)) {
    fail(
      EXIT_USAGE,
      `--source origin does not identify ${OFFICIAL_SOURCE_REPOSITORY} over HTTPS or Git SSH; `
        + 'reviewed content may only be copied from the official repository',
    );
  }

  const status = gitText(root, ['status', '--porcelain', '--untracked-files=all']);
  if (status.status !== 0) fail(EXIT_USAGE, '--source status could not be read');

  const dirty = status.text.split('\n').filter(line => line.trim() !== '').length;
  if (dirty > 0) {
    // The count, never the names: an untracked filename in a private checkout
    // is itself information this tool has no business republishing.
    fail(
      EXIT_USAGE,
      `--source is not clean (${dirty} entr${dirty === 1 ? 'y' : 'ies'} differ from HEAD), `
        + 'so its working tree is not the reviewed commit',
    );
  }

  const head = gitText(root, ['rev-parse', 'HEAD']);
  if (head.status !== 0) fail(EXIT_USAGE, '--source HEAD could not be read');

  return { root, head: head.text.trim() };
}

/** The error code of a failure, with nothing else from it. */
function errorCode(error) {
  const code = /** @type {{code?: unknown}} */ (error)?.code;

  return typeof code === 'string' ? code : 'unknown error';
}

/**
 * Reads the inventory. Failures name the option rather than the path, because
 * an absolute path identifies the operator's machine and belongs in no log.
 *
 * @param {string} path
 * @returns {Record<string, unknown>}
 */
function readJsonObject(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return fail(EXIT_USAGE, `--inventory could not be read (${errorCode(error)})`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(EXIT_USAGE, '--inventory does not hold valid JSON');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return fail(EXIT_USAGE, '--inventory must hold a JSON object');
  }

  return parsed;
}

/**
 * The mode of a path in the commit, or null when the commit does not have it.
 *
 * @param {string} root
 * @param {string} commit
 * @param {string} path
 * @returns {string | null}
 */
function treeEntryMode(root, commit, path) {
  const listed = gitText(root, ['ls-tree', '--full-tree', '-z', commit, '--', path]);
  if (listed.status !== 0) return null;

  const record = listed.text.split('\0').find(line => line !== '');
  if (record === undefined) return null;

  return record.slice(0, record.indexOf(' '));
}

/**
 * @param {string} root
 * @param {string} commit
 * @param {string} path
 * @returns {Buffer}
 */
function readBlob(root, commit, path) {
  const shown = git(root, ['show', `${commit}:${path}`]);
  if (shown.status !== 0) fail(EXIT_USAGE, `could not read ${path} at ${commit}`);

  return shown.stdout;
}

/** Text as the audit reads it: no BOM, LF line endings. */
function decodeDocument(buffer) {
  return buffer.toString('utf8').replace(/^﻿/u, '').replace(/\r\n/gu, '\n');
}

/**
 * Every reason a destination path cannot be written to.
 *
 * Each existing component is inspected, not just the last one. A symbolic link
 * anywhere on the path is refused rather than followed, because a linked
 * directory would place reviewed content outside the destination repository
 * entirely. An existing component that is not a directory is refused for a
 * plainer reason: `mkdir` would fail on it *during* the write, after earlier
 * documents had already landed. Both belong in planning, where a refusal costs
 * nothing.
 *
 * `lstat` rather than `existsSync`, because `existsSync` follows the link it is
 * asked about and answers false for a broken one.
 *
 * @param {string} destinationRoot
 * @param {string} path repository-relative
 * @returns {string[]}
 */
function destinationIssues(destinationRoot, path) {
  const issues = [];
  const segments = path.split('/');

  let current = destinationRoot;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);

    let stats;
    try {
      stats = lstatSync(current);
    } catch {
      // Nothing exists here, so nothing below it exists either.
      break;
    }

    const component = current.slice(destinationRoot.length + 1);

    if (stats.isSymbolicLink()) {
      issues.push(`${path}: ${component} is a symbolic link`);
      break;
    }

    const isLast = index === segments.length - 1;
    if (isLast ? !stats.isFile() : !stats.isDirectory()) {
      issues.push(
        `${path}: ${component} exists and is not a ${isLast ? 'regular file' : 'directory'}`,
      );
      break;
    }
  }

  return issues;
}

/**
 * Plans one file: the bytes to write, and whether the destination already holds
 * them. A destination that holds something else stops the run, because the
 * difference is a local edit this tool has no authority to discard.
 *
 * @param {object} input
 * @param {string} input.destinationRoot
 * @param {string} input.path
 * @param {'document' | 'asset'} input.kind
 * @param {Buffer} input.contents
 * @param {(issue: string) => void} input.report
 * @returns {{path: string, kind: string, status: string, contents: Buffer} | null}
 */
function planFile({ destinationRoot, path, kind, contents, report }) {
  if (!isAllowedDestination(path)) {
    report(`${path}: is outside the roots a reviewed copy may write to`);
    return null;
  }

  const issues = destinationIssues(destinationRoot, path);
  for (const issue of issues) report(issue);
  if (issues.length > 0) return null;

  const absolute = join(destinationRoot, ...path.split('/'));
  if (existsSync(absolute)) {
    const existing = readFileSync(absolute);
    if (existing.equals(contents)) return { path, kind, status: 'unchanged', contents };

    report(`${path}: the destination diverged from the reviewed source; resolve it by hand`);
    return null;
  }

  return { path, kind, status: 'created', contents };
}

function main() {
  const options = parseOptions(process.argv.slice(2));

  let destinationRoot;
  try {
    if (!statSync(options.destination).isDirectory()) {
      fail(EXIT_USAGE, '--destination is not a directory');
    }
    destinationRoot = realpathSync(options.destination);
  } catch {
    return fail(EXIT_USAGE, '--destination is not a readable directory');
  }

  const inventoryDocument = readJsonObject(options.inventory);
  if (!Array.isArray(inventoryDocument.entries)) {
    fail(EXIT_USAGE, '--inventory must hold an "entries" array');
  }
  if (!isFullCommitSha(inventoryDocument.sourceCommit)) {
    fail(EXIT_USAGE, '--inventory must record a full 40-character lowercase "sourceCommit"');
  }

  const sourceCommit = /** @type {string} */ (inventoryDocument.sourceCommit);
  const entries = /** @type {Record<string, unknown>[]} */ (inventoryDocument.entries);

  const source = resolveSourceRepository(/** @type {string} */ (options.source));
  if (destinationRoot === source.root) {
    fail(EXIT_USAGE, '--destination must not be the source repository');
  }

  if (source.head !== sourceCommit) {
    fail(
      EXIT_USAGE,
      `--source HEAD is ${source.head} but --inventory was reviewed against ${sourceCommit}; `
        + 'check out the reviewed commit in an isolated worktree before copying',
    );
  }

  /** @type {string[]} */
  const issues = [];

  try {
    validateMigrationInventory(entries);
  } catch (error) {
    if (!(error instanceof MigrationInventoryError)) throw error;
    issues.push(...error.issues);
  }

  entries.forEach((entry, index) => {
    if (entry?.sourceCommit !== sourceCommit) {
      issues.push(
        `entry[${index}]: sourceCommit ${String(entry?.sourceCommit)} does not match the inventory `
          + `sourceCommit ${sourceCommit}`,
      );
    }
  });

  if (issues.length > 0) failWithIssues('--inventory is not a usable migration inventory', issues);

  const selected = selectApprovedKeepEntries(entries, issue => issues.push(issue));
  if (issues.length > 0) failWithIssues('the editorial gate rejected the selection', issues);

  /** @type {Map<string, Buffer>} */
  const documents = new Map();
  /** @type {Set<string>} */
  const assetPaths = new Set();
  /** @type {{sourcePath: string, link: string, destination: string | null}[]} */
  const legacyLinks = [];

  for (const entry of selected) {
    const sourcePath = String(entry.sourcePath);
    const label = `${sourcePath}`;

    const destination = destinationForTarget(entry.targetUrl, entry.language);
    if ('issue' in destination) {
      issues.push(`${label}: ${destination.issue}`);
      continue;
    }

    if (treeEntryMode(source.root, sourceCommit, sourcePath) !== '100644') {
      issues.push(`${label}: is not a regular file in ${sourceCommit}`);
      continue;
    }

    const built = buildDocument({
      entry,
      destination,
      text: decodeDocument(readBlob(source.root, sourceCommit, sourcePath)),
      sourceCommit,
    });

    for (const issue of built.issues) issues.push(`${label}: ${issue}`);
    for (const asset of built.assets) assetPaths.add(asset);
    for (const link of built.legacyLinks) {
      legacyLinks.push({ sourcePath, link, destination: destinationForOldPath(entries, link) });
    }

    if (built.contents === null) continue;

    if (documents.has(destination.path)) {
      issues.push(`${label}: ${destination.path} is already claimed by another approved entry`);
      continue;
    }

    documents.set(destination.path, Buffer.from(built.contents, 'utf8'));
  }

  /** @type {Map<string, Buffer>} */
  const assets = new Map();
  for (const path of [...assetPaths].sort(compareCodePoints)) {
    const mode = treeEntryMode(source.root, sourceCommit, path);

    if (mode === null) {
      issues.push(`${path}: referenced asset is absent from ${sourceCommit}`);
      continue;
    }

    if (mode === '120000') {
      issues.push(`${path}: referenced asset is a symbolic link, which is never copied`);
      continue;
    }

    if (mode !== '100644' && mode !== '100755') {
      issues.push(`${path}: referenced asset is not a regular file in ${sourceCommit}`);
      continue;
    }

    assets.set(path, readBlob(source.root, sourceCommit, path));
  }

  if (issues.length > 0) failWithIssues('the reviewed content does not satisfy the copy contract', issues);

  const planned = [
    ...[...documents].map(([path, contents]) => ({ path, kind: 'document', contents })),
    ...[...assets].map(([path, contents]) => ({ path, kind: 'asset', contents })),
  ].sort((left, right) => compareCodePoints(left.path, right.path));

  const files = planned
    .map(file =>
      planFile({
        destinationRoot,
        path: file.path,
        kind: /** @type {'document' | 'asset'} */ (file.kind),
        contents: file.contents,
        report: issue => issues.push(issue),
      }))
    .filter(file => file !== null);

  if (issues.length > 0) failWithIssues('the destination cannot receive the reviewed copy', issues);

  if (!options.dryRun) {
    try {
      commitPlannedFiles({ root: destinationRoot, files });
    } catch (error) {
      if (!(error instanceof CopyTransactionError)) {
        fail(EXIT_CONTENT, `the reviewed copy could not be written (${errorCode(error)})`);
      }

      fail(EXIT_CONTENT, error.message);
    }
  }

  const count = (kind, status) =>
    files.filter(file => file.kind === kind && file.status === status).length;

  const unresolved = legacyLinks
    .filter(link => link.destination === null)
    .map(link => ({ sourcePath: link.sourcePath, link: link.link }))
    .sort((left, right) =>
      compareCodePoints(`${left.sourcePath} ${left.link}`, `${right.sourcePath} ${right.link}`));

  const summary = {
    generator: GENERATOR,
    sourceCommit,
    dryRun: options.dryRun,
    documents: {
      selected: selected.length,
      created: count('document', 'created'),
      unchanged: count('document', 'unchanged'),
    },
    assets: {
      referenced: assets.size,
      created: count('asset', 'created'),
      unchanged: count('asset', 'unchanged'),
    },
    legacyLinks: {
      total: legacyLinks.length,
      mapped: legacyLinks.length - unresolved.length,
      unmapped: unresolved.length,
      unresolved,
    },
    files: files.map(file => ({ path: file.path, kind: file.kind, status: file.status })),
  };

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main();
