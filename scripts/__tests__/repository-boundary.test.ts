import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Paths that belong to the application half of `restato/restato.github.io`.
 * This repository is blog-only and must never grow them back.
 */
const forbiddenPaths = [
  /src\/pages\/(?:tools|games|projects|jobs|anonymous-chat)/u,
  /src\/components\/tools/u,
  /src\/content\/projects/u,
];

/** Runtime dependencies that only ever existed to serve the application half. */
const forbiddenDependencies = [
  '@imgly/background-removal',
  'firebase',
  'onnxruntime-web',
  'pdf-lib',
  'pdfjs-dist',
  'peerjs',
];

/**
 * Every path git would carry: files already committed plus new files that are
 * not ignored. Staging is irrelevant, so a forbidden file is caught the moment
 * it lands on disk rather than one commit later.
 */
function listRepositoryPaths(): string[] {
  const output = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard'],
    { cwd: repositoryRoot, encoding: 'utf8' },
  );

  return output.split('\n').filter(line => line.length > 0);
}

function readPackageJson(): {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
} {
  return JSON.parse(readFileSync(join(repositoryRoot, 'package.json'), 'utf8'));
}

describe('repository boundary', () => {
  it('carries no application-half source path', () => {
    const paths = listRepositoryPaths();

    expect(paths.filter(path => forbiddenPaths.some(pattern => pattern.test(path)))).toEqual([]);
  });

  it('declares no application-half dependency', () => {
    const packageJson = readPackageJson();

    expect(forbiddenDependencies.filter(name => packageJson.dependencies?.[name])).toEqual([]);
    expect(forbiddenDependencies.filter(name => packageJson.devDependencies?.[name])).toEqual([]);
  });
});
