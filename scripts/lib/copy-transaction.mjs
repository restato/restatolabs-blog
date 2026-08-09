/**
 * The commit phase of a reviewed copy, as a transaction.
 *
 * Planning already refused every destination it could inspect, but a write can
 * still fail for reasons no preflight can rule out: a full disk, a revoked
 * permission, a directory that changed under the run. When that happens the
 * half-written migration is worse than no migration, because the next run sees
 * documents it did not write and cannot tell them from a reviewed copy.
 *
 * So every directory and file this call creates is recorded, and a failure
 * unwinds them in reverse. Only what this call created is removed: a directory
 * that already existed is left alone, and a file that already existed was never
 * rewritten in the first place. The error that escapes carries a
 * repository-relative path and an error code, never a stack, an absolute path
 * or any file content.
 */

import { existsSync, lstatSync, mkdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A write failed and everything this run had created was removed again. */
export class CopyTransactionError extends Error {
  /**
   * @param {string} message already sanitized
   * @param {{createdFiles: string[], createdDirectories: string[], removed: boolean}} detail
   */
  constructor(message, detail) {
    super(message);
    this.name = 'CopyTransactionError';
    /** @type {string[]} repository-relative */
    this.createdFiles = detail.createdFiles;
    /** @type {string[]} repository-relative */
    this.createdDirectories = detail.createdDirectories;
    /** @type {boolean} whether the unwind itself completed */
    this.removed = detail.removed;
  }
}

/**
 * The filesystem operations the transaction needs, so a test can make exactly
 * one of them fail without making the rest pretend.
 */
export const nodeFileSystem = {
  /** @param {string} path */
  exists: path => existsSync(path),
  /** @param {string} path */
  isDirectory: (path) => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  },
  /**
   * @param {string} path
   * @returns {void}
   */
  makeDirectory: (path) => {
    mkdirSync(path);
  },
  /**
   * @param {string} path
   * @param {Buffer} contents
   * @returns {void}
   */
  writeFile: (path, contents) => {
    writeFileSync(path, contents);
  },
  /**
   * @param {string} path
   * @returns {void}
   */
  removeFile: (path) => {
    unlinkSync(path);
  },
  /**
   * @param {string} path
   * @returns {void}
   */
  removeDirectory: (path) => {
    rmdirSync(path);
  },
};

/** The error code of a failure, with nothing else from it. */
function errorCode(error) {
  const code = /** @type {{code?: unknown}} */ (error)?.code;

  return typeof code === 'string' ? code : 'unknown error';
}

/**
 * Writes every planned file, or writes none of them.
 *
 * @param {object} input
 * @param {string} input.root the destination repository root
 * @param {{path: string, status: string, contents: Buffer}[]} input.files planned files;
 *   `unchanged` entries are skipped because their bytes are already on disk
 * @param {typeof nodeFileSystem} [input.fileSystem]
 * @returns {{createdFiles: string[], createdDirectories: string[]}} repository-relative
 * @throws {CopyTransactionError} after removing everything it had created
 */
export function commitPlannedFiles({ root, files, fileSystem = nodeFileSystem }) {
  /** @type {string[]} */
  const createdFiles = [];
  /** @type {string[]} */
  const createdDirectories = [];
  /** @type {string | null} */
  let failedPath = null;

  try {
    for (const file of files) {
      if (file.status === 'unchanged') continue;

      failedPath = file.path;
      const segments = file.path.split('/');

      let current = root;
      for (const segment of segments.slice(0, -1)) {
        current = join(current, segment);
        if (fileSystem.exists(current)) continue;

        fileSystem.makeDirectory(current);
        createdDirectories.push(current);
      }

      fileSystem.writeFile(join(root, ...segments), file.contents);
      createdFiles.push(join(root, ...segments));
    }
  } catch (error) {
    const removed = unwind(fileSystem, createdFiles, createdDirectories);

    throw new CopyTransactionError(
      `writing ${failedPath} failed (${errorCode(error)}); `
        + `${createdFiles.length} file(s) created by this run were ${removed ? 'removed again' : 'left in place because the rollback also failed'}`,
      {
        createdFiles: createdFiles.map(path => relativize(root, path)),
        createdDirectories: createdDirectories.map(path => relativize(root, path)),
        removed,
      },
    );
  }

  return {
    createdFiles: createdFiles.map(path => relativize(root, path)),
    createdDirectories: createdDirectories.map(path => relativize(root, path)),
  };
}

/** @param {string} root @param {string} path */
function relativize(root, path) {
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

/**
 * Removes what this run created, newest first, and reports whether it managed
 * to remove all of it. A directory that is no longer empty is left alone: it
 * holds something this run did not put there.
 *
 * @returns {boolean}
 */
function unwind(fileSystem, createdFiles, createdDirectories) {
  let complete = true;

  for (const path of [...createdFiles].reverse()) {
    try {
      if (fileSystem.exists(path)) fileSystem.removeFile(path);
    } catch {
      complete = false;
    }
  }

  for (const path of [...createdDirectories].reverse()) {
    try {
      if (fileSystem.exists(path)) fileSystem.removeDirectory(path);
    } catch {
      complete = false;
    }
  }

  return complete;
}
