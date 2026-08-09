import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Route segments that belong to the application half of
 * `restato/restato.github.io`. This repository is blog-only and must never grow
 * them back, under any page or component root.
 */
const applicationRouteSegments = [
  'tools',
  'games',
  'projects',
  'jobs',
  'chat',
  'anonymous-chat',
];

/** Roots whose path segments address a page route or a component tree. */
const routeRoots = ['src/pages', 'src/components'];

/** Directories that only ever held application content or application assets. */
const forbiddenDirectories = ['src/content/projects', 'public/models'];

/** Suffixes of application asset artifacts: ONNX weights and PDF tooling assets. */
const forbiddenFileSuffixes = ['.onnx', '.onnx.data', '.pdf'];

/** Packages that only ever existed to serve the application half. */
const forbiddenDependencies = [
  '@imgly/background-removal',
  'firebase',
  'onnxruntime-web',
  'pdf-lib',
  'pdfjs-dist',
  'peerjs',
];

/** Every direct dependency map npm honours in a package.json. */
const dependencySections = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

type PackageJson = Partial<Record<(typeof dependencySections)[number], Record<string, string>>>;

/**
 * A segment matches a prohibited name only when it *is* that name, or is that
 * name plus a file extension. `tools` and `tools.astro` are the application
 * half; `tools-for-writers.astro` and `toolsmith` are ordinary blog names.
 */
function segmentIs(segment: string, name: string): boolean {
  return segment === name || segment.startsWith(`${name}.`);
}

function isWithin(path: string, directory: string): boolean {
  return path === directory || path.startsWith(`${directory}/`);
}

function hasApplicationRouteSegment(path: string): boolean {
  const root = routeRoots.find(candidate => path.startsWith(`${candidate}/`));
  if (root === undefined) {
    return false;
  }

  return path
    .slice(root.length + 1)
    .split('/')
    .some(segment => applicationRouteSegments.some(name => segmentIs(segment, name)));
}

function isForbiddenPath(path: string): boolean {
  const normalized = path.toLowerCase();

  return (
    hasApplicationRouteSegment(normalized) ||
    forbiddenDirectories.some(directory => isWithin(normalized, directory)) ||
    forbiddenFileSuffixes.some(suffix => normalized.endsWith(suffix))
  );
}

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

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(repositoryRoot, 'package.json'), 'utf8'));
}

/** Reported as `section.name` so a failure names the map that has to change. */
function declaredForbiddenDependencies(packageJson: PackageJson): string[] {
  return dependencySections.flatMap(section =>
    forbiddenDependencies
      .filter(name => packageJson[section]?.[name] !== undefined)
      .map(name => `${section}.${name}`),
  );
}

describe('repository boundary', () => {
  it('carries no application-half source path', () => {
    const paths = listRepositoryPaths();

    expect(paths.filter(isForbiddenPath)).toEqual([]);
  });

  it('rejects every prohibited surface', () => {
    const prohibited = [
      'src/pages/tools/index.astro',
      'src/pages/games/tetris.astro',
      'src/pages/projects.astro',
      'src/pages/jobs/index.astro',
      'src/pages/chat.astro',
      'src/pages/anonymous-chat/index.astro',
      'src/pages/ko/tools/index.astro',
      'src/components/tools/Cropper.astro',
      'src/components/chat/Room.astro',
      'src/content/projects/portfolio.md',
      'public/models/u2net.onnx',
      'public/models/u2net.onnx.data',
      'public/assets/resume.pdf',
    ];

    expect(prohibited.filter(path => !isForbiddenPath(path))).toEqual([]);
  });

  it('keeps blog paths that merely begin with an application word', () => {
    const benign = [
      'src/pages/tools-for-writers.astro',
      'src/pages/index.astro',
      'src/pages/[slug].astro',
      'src/pages/ko/[slug].astro',
      'src/components/toolsmith/Anvil.astro',
      'src/components/BlogCard.astro',
      'src/content/blog/en/projects-i-shipped.md',
      'src/content/config.ts',
      'public/fonts/pretendard.woff2',
    ];

    expect(benign.filter(isForbiddenPath)).toEqual([]);
  });

  it('declares no application-half dependency in any direct dependency map', () => {
    expect(declaredForbiddenDependencies(readPackageJson())).toEqual([]);
  });
});
