import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const auditCli = join(repositoryRoot, 'scripts', 'audit-source-content.mjs');

const LEGACY_POST = `---
title: "정적 블로그를 Astro로 옮긴 기록"
description: "Jekyll에서 Astro로 이사하며 정리한 빌드 파이프라인 메모."
date: 2025-03-04
tags: ["astro", "blog"]
---

Astro 마이그레이션은 빌드 시간을 절반으로 줄였습니다.

한 문장 더 적어 둡니다.
`;

const ENGLISH_POST = `---
title: "Edge Cache Invalidation Playbook"
description: "How we purge Cloudflare edge caches without a thundering herd."
date: 2026-02-11
tags: ["cloudflare", "caching"]
lang: en
translationKey: edge-cache-invalidation-playbook
---

Purge by tag first. Fall back to a full zone purge only when the tag index is stale.
`;

const KOREAN_POST = `---
title: "엣지 캐시 무효화 플레이북"
description: "썬더링 허드 없이 Cloudflare 엣지 캐시를 비우는 방법."
date: 2026-02-11
tags: ["cloudflare", "caching"]
lang: ko
translationKey: edge-cache-invalidation-playbook
---

태그 단위로 먼저 비웁니다. 태그 인덱스가 오래되었을 때만 전체 존을 비웁니다.
`;

/** The three shapes the old blog stored: legacy root, `en/`, and `ko/`. */
const FIXTURE_FILES: Record<string, string> = {
  'README.md': '# fixture\n',
  'src/pages/index.astro': '<h1>home</h1>\n',
  'src/content/config.ts': 'export const collections = {};\n',
  'src/content/blog/building-a-personal-blog-with-astro.mdx': LEGACY_POST,
  'src/content/blog/en/edge-cache-invalidation-playbook.mdx': ENGLISH_POST,
  'src/content/blog/ko/edge-cache-invalidation-playbook.mdx': KOREAN_POST,
  'src/content/blog/en/cover.png': 'not markdown\n',
};

const temporaryDirectories: string[] = [];

function writeFiles(directory: string, files: Record<string, string>): void {
  for (const [path, contents] of Object.entries(files)) {
    const absolute = join(directory, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents, 'utf8');
  }
}

function git(directory: string, args: string[]): string {
  const result = spawnSync('git', ['-C', directory, ...args], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  }

  return result.stdout.trim();
}

/** A throwaway source checkout holding exactly `files`, committed once. */
function createSourceRepository(files: Record<string, string>): { directory: string; commit: string } {
  const directory = mkdtempSync(join(tmpdir(), 'restato-source-'));
  temporaryDirectories.push(directory);

  git(directory, ['init', '--quiet', '--initial-branch=main']);
  writeFiles(directory, files);
  git(directory, ['add', '--all']);
  git(directory, [
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '--message=fixture snapshot',
  ]);

  return { directory, commit: git(directory, ['rev-parse', 'HEAD']) };
}

function runAudit(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [auditCli, ...args], { encoding: 'utf8' });

  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function auditFixture(files: Record<string, string>): { status: number; stdout: string; stderr: string } {
  const { directory, commit } = createSourceRepository(files);

  return runAudit(['--source', directory, '--source-commit', commit]);
}

afterAll(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('audit-source-content CLI', () => {
  let source: { directory: string; commit: string };
  let stdout: string;
  let audit: {
    sourceCommit: string;
    contentRoot: string;
    oldOrigin: string;
    rowCount: number;
    rows: Record<string, unknown>[];
  };

  beforeAll(() => {
    source = createSourceRepository(FIXTURE_FILES);
    const result = runAudit(['--source', source.directory, '--source-commit', source.commit]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    stdout = result.stdout;
    audit = JSON.parse(stdout);
  });

  it('audits every blog document and nothing else, ordered by source path', () => {
    expect(audit.rows.map(row => row.sourcePath)).toEqual([
      'src/content/blog/building-a-personal-blog-with-astro.mdx',
      'src/content/blog/en/edge-cache-invalidation-playbook.mdx',
      'src/content/blog/ko/edge-cache-invalidation-playbook.mdx',
    ]);
    expect(audit.rowCount).toBe(3);
  });

  it('records the commit it audited and the old origin it inferred from', () => {
    expect(audit.sourceCommit).toBe(source.commit);
    expect(audit.contentRoot).toBe('src/content/blog');
    expect(audit.oldOrigin).toBe('https://restato.github.io');
  });

  it('keeps a Korean legacy post on the English /blog/ route the old router served', () => {
    expect(audit.rows[0]).toEqual({
      sourcePath: 'src/content/blog/building-a-personal-blog-with-astro.mdx',
      oldUrl: 'https://restato.github.io/blog/building-a-personal-blog-with-astro/',
      language: 'ko',
      translationKey: null,
      title: '정적 블로그를 Astro로 옮긴 기록',
      description: 'Jekyll에서 Astro로 이사하며 정리한 빌드 파이프라인 메모.',
      wordCount: 11,
      titleTokens: ['astro로', '기록', '블로그를', '옮긴', '정적'],
    });
  });

  it('routes an en/ document to /blog/ under its translation key', () => {
    expect(audit.rows[1]).toEqual({
      sourcePath: 'src/content/blog/en/edge-cache-invalidation-playbook.mdx',
      oldUrl: 'https://restato.github.io/blog/edge-cache-invalidation-playbook/',
      language: 'en',
      translationKey: 'edge-cache-invalidation-playbook',
      title: 'Edge Cache Invalidation Playbook',
      description: 'How we purge Cloudflare edge caches without a thundering herd.',
      wordCount: 18,
      titleTokens: ['cache', 'edge', 'invalidation', 'playbook'],
    });
  });

  it('routes a ko/ document to /ko/blog/ under its translation key', () => {
    expect(audit.rows[2]).toEqual({
      sourcePath: 'src/content/blog/ko/edge-cache-invalidation-playbook.mdx',
      oldUrl: 'https://restato.github.io/ko/blog/edge-cache-invalidation-playbook/',
      language: 'ko',
      translationKey: 'edge-cache-invalidation-playbook',
      title: '엣지 캐시 무효화 플레이북',
      description: '썬더링 허드 없이 Cloudflare 엣지 캐시를 비우는 방법.',
      wordCount: 11,
      titleTokens: ['무효화', '엣지', '캐시', '플레이북'],
    });
  });

  it('leaks no machine-specific path or timestamp into the audit', () => {
    expect(stdout).not.toContain(source.directory);
    expect(stdout).not.toContain(tmpdir());
    expect(Object.keys(audit)).not.toContain('generatedAt');
  });

  it('produces byte-identical output when run again', () => {
    const repeated = runAudit(['--source', source.directory, '--source-commit', source.commit]);

    expect(repeated.stdout).toBe(stdout);
  });

  it('audits the commit snapshot rather than the working tree', () => {
    writeFiles(source.directory, {
      'src/content/blog/building-a-personal-blog-with-astro.mdx': '---\ntitle: "덮어쓴 제목"\n---\n\n망가진 본문.\n',
      'src/content/blog/en/added-after-the-commit.mdx': ENGLISH_POST,
    });
    rmSync(join(source.directory, 'src/content/blog/ko/edge-cache-invalidation-playbook.mdx'));

    const afterEdits = runAudit(['--source', source.directory, '--source-commit', source.commit]);

    expect(afterEdits.status).toBe(0);
    expect(afterEdits.stdout).toBe(stdout);
  });
});

describe('audit-source-content CLI argument handling', () => {
  it('refuses to run without a source commit', () => {
    const { directory } = createSourceRepository(FIXTURE_FILES);
    const result = runAudit(['--source', directory]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/--source-commit/u);
  });

  it('refuses an abbreviated commit', () => {
    const { directory, commit } = createSourceRepository(FIXTURE_FILES);
    const result = runAudit(['--source', directory, '--source-commit', commit.slice(0, 7)]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/40-character/u);
  });

  it('refuses an unknown flag', () => {
    const { directory, commit } = createSourceRepository(FIXTURE_FILES);
    const result = runAudit(['--source', directory, '--source-commit', commit, '--dirty']);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/--dirty/u);
  });

  it('refuses a commit the source repository does not contain', () => {
    const { directory } = createSourceRepository(FIXTURE_FILES);
    const absent = '0'.repeat(40);
    const result = runAudit(['--source', directory, '--source-commit', absent]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/0{40}/u);
  });

  it('refuses a source directory that is not a git repository', () => {
    const directory = mkdtempSync(join(tmpdir(), 'restato-not-a-repo-'));
    temporaryDirectories.push(directory);
    writeFiles(directory, FIXTURE_FILES);

    const result = runAudit(['--source', directory, '--source-commit', '0'.repeat(40)]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/git repository/u);
  });

  it('refuses a commit that holds no blog content, the loudest wrong-tree symptom', () => {
    const { directory, commit } = createSourceRepository({ 'README.md': '# empty\n' });
    const result = runAudit(['--source', directory, '--source-commit', commit]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/src\/content\/blog/u);
  });

  it('refuses a source directory that does not exist', () => {
    const result = runAudit([
      '--source',
      join(tmpdir(), 'restato-missing-source-directory'),
      '--source-commit',
      '0'.repeat(40),
    ]);

    expect(result.status).toBe(2);
  });
});

describe('audit-source-content CLI content failures', () => {
  it('refuses a document with no frontmatter', () => {
    const result = auditFixture({
      'src/content/blog/no-frontmatter.mdx': 'Just a body.\n',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/no-frontmatter\.mdx/u);
    expect(result.stderr).toMatch(/frontmatter/u);
  });

  it('refuses a document with no title', () => {
    const result = auditFixture({
      'src/content/blog/untitled.mdx': '---\ndescription: "No title here."\ndate: 2026-01-01\n---\n\nBody.\n',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/title/u);
  });

  it('refuses frontmatter it cannot parse without guessing', () => {
    const result = auditFixture({
      'src/content/blog/block-scalar.mdx': '---\ntitle: |\n  Multi\n  line\ndescription: "x"\n---\n\nBody.\n',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/block-scalar\.mdx/u);
  });

  it.each([
    ['leading', '[, "astro", "blog"]'],
    ['interior', '["astro", , "blog"]'],
    ['trailing', '["astro", "blog", ]'],
  ])('refuses a flow sequence with a %s empty item', (_position, sequence) => {
    const result = auditFixture({
      'src/content/blog/empty-tag.mdx': LEGACY_POST.replace('tags: ["astro", "blog"]', `tags: ${sequence}`),
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/empty-tag\.mdx/u);
  });

  it('still reads an empty flow sequence', () => {
    const result = auditFixture({
      'src/content/blog/no-tags.mdx': LEGACY_POST.replace('tags: ["astro", "blog"]', 'tags: []'),
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).rowCount).toBe(1);
  });

  it('refuses a draft, which the old router never published', () => {
    const result = auditFixture({
      'src/content/blog/unpublished.mdx': `---
title: "Unpublished Draft"
description: "Never routed."
date: 2026-01-01
draft: true
---

Body.
`,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/draft/u);
  });

  it('refuses an en/ document whose translation key does not match its filename', () => {
    const result = auditFixture({
      'src/content/blog/en/edge-cache-invalidation-playbook.mdx': ENGLISH_POST.replace(
        'translationKey: edge-cache-invalidation-playbook',
        'translationKey: edge-cache-playbook',
      ),
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/translationKey/u);
  });

  it('refuses a root document that declares a translation key the old router ignored', () => {
    const result = auditFixture({
      'src/content/blog/edge-cache-invalidation-playbook.mdx': `${LEGACY_POST.trimEnd()}\n`.replace(
        'tags: ["astro", "blog"]',
        'tags: ["astro", "blog"]\ntranslationKey: edge-cache-invalidation-playbook',
      ),
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/translationKey/u);
  });

  it('refuses a nested directory the old router never published', () => {
    const result = auditFixture({
      'src/content/blog/notes/2026/scratch.mdx': ENGLISH_POST,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/notes\/2026\/scratch\.mdx/u);
  });

  it('refuses a route collision between a legacy post and a paired post', () => {
    const result = auditFixture({
      'src/content/blog/edge-cache-invalidation-playbook.mdx': LEGACY_POST,
      'src/content/blog/en/edge-cache-invalidation-playbook.mdx': ENGLISH_POST,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/https:\/\/restato\.github\.io\/blog\/edge-cache-invalidation-playbook\//u);
  });

  it('refuses a lang that contradicts the directory it is stored in', () => {
    const result = auditFixture({
      'src/content/blog/ko/edge-cache-invalidation-playbook.mdx': KOREAN_POST.replace(
        'lang: ko',
        'lang: en',
      ),
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/lang/u);
  });

  it('refuses a language the new blog does not publish', () => {
    const result = auditFixture({
      'src/content/blog/japanese-post.mdx': LEGACY_POST.replace(
        'tags: ["astro", "blog"]',
        'tags: ["astro"]\nlang: ja',
      ),
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/ja/u);
  });
});
