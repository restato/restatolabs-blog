#!/usr/bin/env node
/**
 * Checks the editorial migration inventory against the deterministic source
 * audit: every audited document must have exactly one entry, every entry must
 * describe a document the audit actually found, and both files must be recorded
 * against the same source commit.
 *
 * Plain ESM on purpose. Node 22.17 cannot import TypeScript, so this CLI and
 * the modules it loads stay `.mjs`; `src/lib/contentMigration.ts` publishes the
 * same rules to typed callers.
 *
 * Usage:
 *   node scripts/validate-content-migration.mjs [--audit <file>] [--inventory <file>]
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  MigrationInventoryError,
  compareAuditToInventory,
  isFullCommitSha,
  validateMigrationInventory,
} from './lib/migration-inventory.mjs';
import { validateSourceAudit } from './lib/source-audit.mjs';

const USAGE = 'usage: node scripts/validate-content-migration.mjs [--audit <file>] [--inventory <file>]';
/** Wrong invocation, or a file that is missing, unreadable or malformed. */
const EXIT_USAGE = 2;
/** Both files were read, but the inventory does not satisfy the contract. */
const EXIT_CONTENT = 1;

const DEFAULT_AUDIT = fileURLToPath(new URL('../data/source-content-audit.json', import.meta.url));
const DEFAULT_INVENTORY = fileURLToPath(new URL('../data/content-migration.json', import.meta.url));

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
  const options = { audit: DEFAULT_AUDIT, inventory: DEFAULT_INVENTORY };
  const names = { '--audit': 'audit', '--inventory': 'inventory' };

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

  return options;
}

/**
 * @param {string} path
 * @returns {Record<string, unknown>}
 */
function readJsonObject(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return fail(EXIT_USAGE, `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return fail(EXIT_USAGE, `cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return fail(EXIT_USAGE, `${path} must hold a JSON object`);
  }

  return parsed;
}

/**
 * The inventory is hand-edited, so its envelope is checked here and every entry
 * is checked by `validateMigrationInventory` below.
 *
 * @param {string} path
 * @param {Record<string, unknown>} document
 * @returns {Record<string, unknown>[]}
 */
function readInventoryEntries(path, document) {
  if (!Array.isArray(document.entries)) fail(EXIT_USAGE, `${path} must hold an "entries" array`);
  if (!isFullCommitSha(document.sourceCommit)) {
    fail(EXIT_USAGE, `${path} must record a full 40-character lowercase "sourceCommit"`);
  }

  return /** @type {Record<string, unknown>[]} */ (document.entries);
}

function main() {
  const options = parseOptions(process.argv.slice(2));

  const auditDocument = readJsonObject(options.audit);
  const auditIssues = validateSourceAudit(auditDocument);
  if (auditIssues.length > 0) {
    fail(EXIT_USAGE, `${options.audit} is not a source content audit:\n  ${auditIssues.join('\n  ')}`);
  }

  const rows = /** @type {Record<string, unknown>[]} */ (auditDocument.rows);

  const inventoryDocument = readJsonObject(options.inventory);
  const entries = readInventoryEntries(options.inventory, inventoryDocument);

  /** @type {string[]} */
  const issues = [];

  if (inventoryDocument.sourceCommit !== auditDocument.sourceCommit) {
    issues.push(
      `the inventory records source commit ${String(inventoryDocument.sourceCommit)} but the audit records ${String(auditDocument.sourceCommit)}`,
    );
  }

  try {
    validateMigrationInventory(entries);
  } catch (error) {
    if (!(error instanceof MigrationInventoryError)) throw error;
    issues.push(...error.issues);
  }

  entries.forEach((entry, index) => {
    if (entry?.sourceCommit !== inventoryDocument.sourceCommit) {
      issues.push(
        `entry[${index}]: sourceCommit ${String(entry?.sourceCommit)} does not match the inventory source commit ${String(inventoryDocument.sourceCommit)}`,
      );
    }
  });

  issues.push(
    ...compareAuditToInventory(
      /** @type {{sourcePath: string, oldUrl: string, language: string, translationKey: string | null}[]} */ (
        /** @type {unknown} */ (rows)
      ),
      entries,
    ),
  );

  if (issues.length > 0) {
    fail(
      EXIT_CONTENT,
      `content migration inventory is not aligned with the source audit:\n  ${issues.join('\n  ')}`,
    );
  }

  process.stdout.write(
    `content migration inventory matches the source audit: ${entries.length} entries for ${rows.length} audited documents at ${String(auditDocument.sourceCommit)}\n`,
  );
}

main();
