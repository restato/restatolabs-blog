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
 *
 * Ownership is decided by the *create*, not by the write. Each target is opened
 * exclusively (`wx`) and recorded the instant that open succeeds — before a
 * single byte goes in. That ordering is what makes the rollback honest in the
 * two cases a create-then-write protocol otherwise gets wrong:
 *
 * - A write that fails partway leaves an empty or half-written file on disk.
 *   Because the target was already recorded, the rollback removes it. Recording
 *   after the write returns would have left exactly that partial document
 *   behind, which is the failure this design exists to prevent.
 * - A file that appears between planning and the open makes the open fail with
 *   `EEXIST`, before any ownership is recorded. It is neither overwritten nor
 *   removed: it belongs to whoever wrote it.
 */

import { closeSync, existsSync, lstatSync, mkdirSync, openSync, rmdirSync, unlinkSync, writeSync } from 'node:fs';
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
   * Creates the file and fails if anything is already there. `wx` is what makes
   * the create step atomic: between preflight and this call another process may
   * have taken the path, and truncating whatever it wrote is not this tool's
   * decision to make.
   *
   * @param {string} path
   * @returns {number} an open descriptor the caller now owns
   */
  openExclusive: path => openSync(path, 'wx'),
  /**
   * @param {number} handle
   * @param {Buffer} contents
   * @returns {void}
   */
  writeAll: (handle, contents) => {
    let offset = 0;
    // `writeSync` may accept fewer bytes than it was given.
    while (offset < contents.length) {
      offset += writeSync(handle, contents, offset, contents.length - offset);
    }
  },
  /**
   * @param {number} handle
   * @returns {void}
   */
  close: (handle) => {
    closeSync(handle);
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

        try {
          fileSystem.makeDirectory(current);
          createdDirectories.push(current);
        } catch (error) {
          // A directory that appeared between the check and the call is not
          // this run's to remove, so ownership is deliberately not recorded.
          if (errorCode(error) !== 'EEXIST') throw error;
        }
      }

      const absolute = join(root, ...segments);

      // Ownership is recorded the instant the exclusive open succeeds, and
      // never before. An open that fails left nothing behind — most importantly
      // `EEXIST`, where the file on disk belongs to whoever won the race — so
      // recording it would make the rollback delete someone else's work. From
      // here on the target exists, empty, and the rollback must remove it even
      // if not one byte is written into it.
      const handle = fileSystem.openExclusive(absolute);
      createdFiles.push(absolute);

      writeAndClose(fileSystem, handle, file.contents);
    }
  } catch (error) {
    const removed = unwind(fileSystem, createdFiles, createdDirectories);
    const raced = errorCode(error) === 'EEXIST'
      ? ' the destination appeared after planning and was left untouched;'
      : '';

    throw new CopyTransactionError(
      `writing ${failedPath} failed (${errorCode(error)});${raced} `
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

/**
 * Writes the bytes and closes the descriptor, whatever happens.
 *
 * The close runs on the failure path too, because a leaked descriptor would
 * outlive the rollback and keep the removed file alive on some platforms. A
 * close that fails on its own is a real failure — buffered bytes may never have
 * reached the disk — but it never replaces an earlier write failure, which is
 * the one that explains what went wrong.
 *
 * @param {typeof nodeFileSystem} fileSystem
 * @param {number} handle
 * @param {Buffer} contents
 * @returns {void}
 */
function writeAndClose(fileSystem, handle, contents) {
  /** @type {unknown} */
  let primary = null;

  try {
    fileSystem.writeAll(handle, contents);
  } catch (error) {
    primary = error;
  }

  try {
    fileSystem.close(handle);
  } catch (error) {
    if (primary === null) primary = error;
  }

  if (primary !== null) throw primary;
}

/** @param {string} root @param {string} path */
function relativize(root, path) {
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

/**
 * Removes what this run created, newest first, and reports whether every owned
 * file is gone.
 *
 * A created file is removed whether or not any bytes reached it: an owned
 * target is owned from the moment it exists, and an empty or half-written
 * document is precisely what must not survive.
 *
 * A directory this run created but that is no longer empty is left in place and
 * is *not* a rollback failure. It holds something this run did not put there —
 * a file that won a race, say — and removing it would destroy exactly the work
 * exclusive creation was there to protect.
 *
 * @returns {boolean} whether every owned file was removed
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
      // ENOTEMPTY and ENOENT are both expected outcomes here, and any other
      // reason a directory survives is still not a lost file.
    }
  }

  return complete;
}
