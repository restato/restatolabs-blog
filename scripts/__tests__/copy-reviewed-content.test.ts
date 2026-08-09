import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const copyCli = join(repositoryRoot, 'scripts', 'copy-reviewed-content.mjs');

/** The one remote a reviewed copy may be taken from. */
const OFFICIAL_REMOTE = 'https://github.com/restato/restato.github.io.git';

/** The approved source commit the merged inventory is recorded against. */
const APPROVED_COMMIT = '2b2e7bd75a6d9ca7d35d5aea1d03ac70f239b464';

const temporaryDirectories: string[] = [];

afterAll(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);

  return directory;
}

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

function commitAll(directory: string, message: string): string {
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
    `--message=${message}`,
  ]);

  return git(directory, ['rev-parse', 'HEAD']);
}

interface SourceRepository {
  directory: string;
  commit: string;
}

/** A throwaway checkout of the old blog, on the official remote by default. */
function createSourceRepository(
  files: Record<string, string>,
  options: { remote?: string; prefix?: string } = {},
): SourceRepository {
  const directory = temporaryDirectory(options.prefix ?? 'restato-copy-source-');

  git(directory, ['init', '--quiet', '--initial-branch=main']);
  git(directory, ['remote', 'add', 'origin', options.remote ?? OFFICIAL_REMOTE]);
  writeFiles(directory, files);

  return { directory, commit: commitAll(directory, 'fixture snapshot') };
}

interface CopyResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runCopy(args: string[]): CopyResult {
  const result = spawnSync(process.execPath, [copyCli, ...args], { encoding: 'utf8' });

  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

interface CopySummary {
  generator: string;
  sourceCommit: string;
  dryRun: boolean;
  documents: { selected: number; created: number; unchanged: number };
  assets: { referenced: number; created: number; unchanged: number };
  legacyLinks: { total: number; mapped: number; unmapped: number; unresolved: unknown[] };
  files: { path: string; kind: string; status: string }[];
}

/** Every file below `directory`, repository-relative and ordered. */
function listFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];

  const walk = (current: string): string[] =>
    readdirSync(current, { withFileTypes: true }).flatMap((item) => {
      const absolute = join(current, item.name);

      return item.isDirectory() ? walk(absolute) : [relative(directory, absolute)];
    });

  return walk(directory).sort();
}

const LEGACY_POST = `---
title: "Edge Cache Invalidation Playbook"
description: "How we purge Cloudflare edge caches without a thundering herd."
date: 2026-02-11
tags: ["cloudflare", "caching"]
---

Purge by tag first. See the [older note](/blog/merge-source/) and the
[retired note](/blog/removed-note/).

![Cache diagram](/images/blog/diagram.svg)

\`\`\`html
<img src="/images/blog/never-referenced-from-a-fence.svg" alt="ignored" />
\`\`\`
`;

const ENGLISH_POST = `---
title: "Paired Guide"
description: "The English half of a reviewed bilingual pair."
date: 2026-03-02
tags: ["astro"]
lang: en
translationKey: paired-guide
---

English body.

<img src="/images/blog/nested/chart.svg" alt="Chart" />
`;

const KOREAN_POST = `---
title: "짝을 이룬 가이드"
description: "검토된 이중 언어 쌍의 한국어 쪽."
date: 2026-03-02
tags: ["astro"]
lang: ko
translationKey: paired-guide
---

한국어 본문.
`;

const MERGE_POST = `---
title: "Merge Source"
description: "Absorbed into the paired guide."
date: 2026-01-05
tags: ["astro"]
---

Merge body.
`;

const PLAIN_POST = `---
title: "Plain Note"
description: "A note with no assets and no links."
date: 2026-01-06
tags: []
---

Plain body.
`;

const DIAGRAM_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><title>다이어그램</title></svg>';
const CHART_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><title>chart</title></svg>';

const SOURCE_FILES: Record<string, string> = {
  'README.md': '# fixture\n',
  'src/content/blog/legacy-cache-playbook.mdx': LEGACY_POST,
  'src/content/blog/en/paired-guide.mdx': ENGLISH_POST,
  'src/content/blog/ko/paired-guide.mdx': KOREAN_POST,
  'src/content/blog/merge-source.mdx': MERGE_POST,
  'src/content/blog/archived-note.mdx': PLAIN_POST,
  'src/content/blog/removed-note.mdx': PLAIN_POST,
  'public/images/blog/diagram.svg': DIAGRAM_SVG,
  'public/images/blog/nested/chart.svg': CHART_SVG,
  'public/images/blog/unused.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  'public/images/gallery/photo.jpg': 'not really a jpeg',
};

interface EntryFields {
  sourcePath: string;
  language: 'en' | 'ko';
  translationKey: string | null;
  oldUrl: string;
  targetUrl: string | null;
  disposition: 'keep' | 'merge' | 'archive' | 'remove';
  rationale: string;
  sourceCommit: string;
  evidenceQuality: 'first-party' | 'primary-sourced' | 'weak';
  editorialStatus: string;
}

function entry(commit: string, overrides: Partial<EntryFields> & { sourcePath: string }): EntryFields {
  return {
    language: 'en',
    translationKey: null,
    oldUrl: `https://restato.github.io/blog/${overrides.sourcePath.split('/').pop()?.replace(/\.mdx?$/u, '')}/`,
    targetUrl: null,
    disposition: 'remove',
    rationale: 'A fixture rationale long enough to satisfy the inventory contract.',
    sourceCommit: commit,
    evidenceQuality: 'first-party',
    editorialStatus: 'reviewed',
    ...overrides,
  };
}

/** The reviewed dispositions the fixture source repository is filed under. */
function fixtureEntries(commit: string): EntryFields[] {
  return [
    entry(commit, {
      sourcePath: 'src/content/blog/legacy-cache-playbook.mdx',
      targetUrl: 'https://blog.restatolabs.com/edge-cache-invalidation-playbook/',
      disposition: 'keep',
    }),
    entry(commit, {
      sourcePath: 'src/content/blog/en/paired-guide.mdx',
      translationKey: 'paired-guide',
      targetUrl: 'https://blog.restatolabs.com/paired-guide/',
      disposition: 'keep',
    }),
    entry(commit, {
      sourcePath: 'src/content/blog/ko/paired-guide.mdx',
      language: 'ko',
      translationKey: 'paired-guide',
      oldUrl: 'https://restato.github.io/ko/blog/paired-guide/',
      targetUrl: 'https://blog.restatolabs.com/ko/paired-guide/',
      disposition: 'keep',
    }),
    entry(commit, {
      sourcePath: 'src/content/blog/merge-source.mdx',
      targetUrl: 'https://blog.restatolabs.com/paired-guide/',
      disposition: 'merge',
    }),
    entry(commit, {
      sourcePath: 'src/content/blog/archived-note.mdx',
      disposition: 'archive',
    }),
    entry(commit, {
      sourcePath: 'src/content/blog/removed-note.mdx',
      disposition: 'remove',
    }),
  ];
}

function writeInventory(commit: string, entries: EntryFields[]): string {
  const directory = temporaryDirectory('restato-copy-inventory-');
  const path = join(directory, 'content-migration.json');
  writeFileSync(path, `${JSON.stringify({ sourceCommit: commit, entries }, null, 2)}\n`, 'utf8');

  return path;
}

interface Scenario {
  source: SourceRepository;
  destination: string;
  inventory: string;
}

function createScenario(
  options: {
    files?: Record<string, string>;
    entries?: (commit: string) => EntryFields[];
    inventoryCommit?: string;
    remote?: string;
    sourcePrefix?: string;
    destinationPrefix?: string;
  } = {},
): Scenario {
  const source = createSourceRepository(options.files ?? SOURCE_FILES, {
    remote: options.remote,
    prefix: options.sourcePrefix,
  });
  const entries = (options.entries ?? fixtureEntries)(source.commit);
  const inventory = writeInventory(options.inventoryCommit ?? source.commit, entries);
  const destination = temporaryDirectory(options.destinationPrefix ?? 'restato-copy-destination-');

  return { source, destination, inventory };
}

function copy(scenario: Scenario, extra: string[] = []): CopyResult {
  return runCopy([
    '--source',
    scenario.source.directory,
    '--inventory',
    scenario.inventory,
    '--destination',
    scenario.destination,
    ...extra,
  ]);
}

function copySummary(scenario: Scenario, extra: string[] = []): CopySummary {
  const result = copy(scenario, extra);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  return JSON.parse(result.stdout);
}

describe('copy-reviewed-content selection', () => {
  it('copies exactly the reviewed keep entries and nothing else', () => {
    const scenario = createScenario();
    const summary = copySummary(scenario);

    expect(listFiles(scenario.destination)).toEqual([
      'public/images/blog/diagram.svg',
      'public/images/blog/nested/chart.svg',
      'src/content/blog/en/edge-cache-invalidation-playbook.mdx',
      'src/content/blog/en/paired-guide.mdx',
      'src/content/blog/ko/paired-guide.mdx',
    ]);
    expect(summary.documents).toEqual({ selected: 3, created: 3, unchanged: 0 });
    expect(summary.assets).toEqual({ referenced: 2, created: 2, unchanged: 0 });
    expect(summary.sourceCommit).toBe(scenario.source.commit);
    expect(summary.dryRun).toBe(false);
  });

  it('maps English targets to en/ and Korean targets to ko/ by target URL, not source tree', () => {
    const scenario = createScenario();
    copySummary(scenario);

    // The legacy root document is filed under en/ at its *target* slug, which
    // differs from its source filename.
    expect(existsSync(join(scenario.destination, 'src/content/blog/en/edge-cache-invalidation-playbook.mdx'))).toBe(true);
    expect(existsSync(join(scenario.destination, 'src/content/blog/legacy-cache-playbook.mdx'))).toBe(false);
    expect(existsSync(join(scenario.destination, 'src/content/blog/ko/paired-guide.mdx'))).toBe(true);
    expect(existsSync(join(scenario.destination, 'src/content/blog/en/merge-source.mdx'))).toBe(false);
  });

  it('reports every unresolved legacy blog link without rewriting the body', () => {
    const scenario = createScenario();
    const summary = copySummary(scenario);

    expect(summary.legacyLinks.total).toBe(2);
    expect(summary.legacyLinks.mapped).toBe(1);
    expect(summary.legacyLinks.unresolved).toEqual([
      {
        sourcePath: 'src/content/blog/legacy-cache-playbook.mdx',
        link: '/blog/removed-note/',
      },
    ]);

    const copied = readFileSync(
      join(scenario.destination, 'src/content/blog/en/edge-cache-invalidation-playbook.mdx'),
      'utf8',
    );
    expect(copied).toContain('[older note](/blog/merge-source/)');
    expect(copied).toContain('[retired note](/blog/removed-note/)');
  });

  it('refuses a keep entry that is not reviewed or verified', () => {
    const scenario = createScenario({
      entries: commit =>
        fixtureEntries(commit).map(candidate =>
          candidate.sourcePath === 'src/content/blog/en/paired-guide.mdx'
            ? { ...candidate, editorialStatus: 'draft' }
            : candidate,
        ),
    });

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/editorialStatus/u);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('accepts a verified keep entry', () => {
    const scenario = createScenario({
      entries: commit =>
        fixtureEntries(commit).map(candidate =>
          candidate.disposition === 'keep' ? { ...candidate, editorialStatus: 'verified' } : candidate,
        ),
    });

    const summary = copySummary(scenario);

    expect(summary.documents.selected).toBe(3);
    expect(
      readFileSync(join(scenario.destination, 'src/content/blog/ko/paired-guide.mdx'), 'utf8'),
    ).toContain('editorialStatus: verified');
  });
});

describe('copy-reviewed-content schema agreement', () => {
  /**
   * Zod strips an unknown key instead of reporting it, so a field the copier
   * writes but the collection schema does not declare would vanish between the
   * copy and the build with nothing failing. This pins the two together.
   */
  it('writes only frontmatter the live content collection declares', () => {
    const config = readFileSync(join(repositoryRoot, 'src/content/config.ts'), 'utf8');
    const schema = /schema:\s*z\.object\(\{([\s\S]*?)\n\s*\}\)/u.exec(config);
    expect(schema).not.toBeNull();

    const declared = [...schema![1].matchAll(/^\s{4}([A-Za-z][A-Za-z0-9_]*):/gmu)].map(match => match[1]);

    expect(declared).toEqual(
      expect.arrayContaining([
        'title',
        'description',
        'date',
        'tags',
        'image',
        'lang',
        'translationKey',
        'draft',
        'editorialStatus',
        'sourceCommit',
        'maintenanceStatus',
      ]),
    );
  });
});

describe('copy-reviewed-content source identity', () => {
  it('refuses a source repository that is not the official old blog', () => {
    const scenario = createScenario({ remote: 'https://github.com/someone-else/restato.github.io.git' });
    const result = copy(scenario);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/restato\/restato\.github\.io/u);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('refuses a source checkout with uncommitted changes', () => {
    const scenario = createScenario();
    writeFiles(scenario.source.directory, {
      'src/content/blog/en/paired-guide.mdx': ENGLISH_POST.replace('English body.', 'Edited body.'),
    });

    const result = copy(scenario);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/clean/u);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('refuses a source checkout with an untracked file', () => {
    const scenario = createScenario();
    writeFiles(scenario.source.directory, { 'src/content/blog/en/sneaked-in.mdx': ENGLISH_POST });

    const result = copy(scenario);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/clean/u);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('refuses a source HEAD that is not the commit the inventory was reviewed against', () => {
    const scenario = createScenario();
    writeFiles(scenario.source.directory, { 'README.md': '# moved on\n' });
    commitAll(scenario.source.directory, 'second snapshot');

    const result = copy(scenario);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/HEAD/u);
    expect(result.stderr).toContain(scenario.source.commit);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('refuses an inventory whose entries disagree with its own recorded commit', () => {
    const scenario = createScenario({
      entries: commit =>
        fixtureEntries(commit).map((candidate, index) =>
          index === 0 ? { ...candidate, sourceCommit: 'a'.repeat(40) } : candidate,
        ),
    });

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/sourceCommit/u);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('refuses a source directory that is not a git repository', () => {
    const scenario = createScenario();
    const plain = temporaryDirectory('restato-copy-not-a-repo-');
    writeFiles(plain, SOURCE_FILES);

    const result = runCopy([
      '--source',
      plain,
      '--inventory',
      scenario.inventory,
      '--destination',
      scenario.destination,
    ]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/git repository/u);
  });

  it('refuses an unknown option', () => {
    const scenario = createScenario();
    const result = copy(scenario, ['--force']);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/--force/u);
  });
});

describe('copy-reviewed-content frontmatter', () => {
  it('writes deterministic schema-compatible frontmatter and preserves the body', () => {
    const scenario = createScenario();
    copySummary(scenario);

    const contents = readFileSync(
      join(scenario.destination, 'src/content/blog/ko/paired-guide.mdx'),
      'utf8',
    );

    expect(contents).toBe(`---
title: "짝을 이룬 가이드"
description: "검토된 이중 언어 쌍의 한국어 쪽."
date: 2026-03-02
tags: ["astro"]
lang: ko
translationKey: paired-guide
draft: false
editorialStatus: reviewed
sourceCommit: ${scenario.source.commit}
maintenanceStatus: current
---

한국어 본문.
`);
  });

  it('omits a translation key the inventory did not approve', () => {
    const scenario = createScenario();
    copySummary(scenario);

    const contents = readFileSync(
      join(scenario.destination, 'src/content/blog/en/edge-cache-invalidation-playbook.mdx'),
      'utf8',
    );

    expect(contents).toMatch(/^---\ntitle: "Edge Cache Invalidation Playbook"\n/u);
    expect(contents).toContain('lang: en\ndraft: false\n');
    expect(contents).not.toContain('translationKey');
    expect(contents).toContain('Purge by tag first.');
  });

  it.each([
    [
      'a source language that contradicts the approved target',
      'src/content/blog/ko/paired-guide.mdx',
      KOREAN_POST.replace('lang: ko', 'lang: en'),
      /lang/u,
    ],
    [
      'a translation key that contradicts the approved inventory',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('translationKey: paired-guide', 'translationKey: other-guide'),
      /translationKey/u,
    ],
    [
      'a field the live content schema would discard',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('lang: en', 'lang: en\nauthor: "Anonymous"'),
      /author/u,
    ],
    [
      'a duplicate frontmatter key',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('lang: en', 'lang: en\ntitle: "Second Title"'),
      /duplicate/u,
    ],
    [
      'a missing description',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('description: "The English half of a reviewed bilingual pair."\n', ''),
      /description/u,
    ],
    [
      'a date that is not an exact calendar day',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('date: 2026-03-02', 'date: 2026-02-30'),
      /date/u,
    ],
    [
      'a draft the editorial gate never approved',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('lang: en', 'lang: en\ndraft: true'),
      /draft/u,
    ],
    [
      'a provenance field that contradicts the inventory',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('lang: en', 'lang: en\neditorialStatus: verified'),
      /editorialStatus/u,
    ],
    [
      'frontmatter this repository refuses to guess at',
      'src/content/blog/en/paired-guide.mdx',
      ENGLISH_POST.replace('description: "The English half of a reviewed bilingual pair."', 'description: |\n  two\n  lines'),
      /paired-guide/u,
    ],
  ])('refuses %s', (_label, path, contents, pattern) => {
    const scenario = createScenario({ files: { ...SOURCE_FILES, [path]: contents } });
    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(pattern);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('writes nothing at all when a later entry is invalid', () => {
    const scenario = createScenario({
      files: {
        ...SOURCE_FILES,
        'src/content/blog/ko/paired-guide.mdx': KOREAN_POST.replace('title: "짝을 이룬 가이드"\n', ''),
      },
    });

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(listFiles(scenario.destination)).toEqual([]);
  });
});

describe('copy-reviewed-content assets', () => {
  it('copies only referenced assets and preserves their bytes exactly', () => {
    const scenario = createScenario();
    copySummary(scenario);

    expect(existsSync(join(scenario.destination, 'public/images/blog/unused.svg'))).toBe(false);
    expect(existsSync(join(scenario.destination, 'public/images/gallery/photo.jpg'))).toBe(false);

    for (const path of ['public/images/blog/diagram.svg', 'public/images/blog/nested/chart.svg']) {
      expect(readFileSync(join(scenario.destination, path))).toEqual(
        readFileSync(join(scenario.source.directory, path)),
      );
    }
  });

  it('ignores remote, data, mail and fragment references', () => {
    const scenario = createScenario({
      files: {
        ...SOURCE_FILES,
        'src/content/blog/en/paired-guide.mdx': ENGLISH_POST.replace(
          '<img src="/images/blog/nested/chart.svg" alt="Chart" />',
          [
            '![Remote](https://cdn.example.com/a.png)',
            '![Protocol relative](//cdn.example.com/b.png)',
            '![Inline](data:image/gif;base64,R0lGOD)',
            '[Mail](mailto:restatolabs@gmail.com)',
            '[Section](#section)',
          ].join('\n\n'),
        ),
      },
    });

    const summary = copySummary(scenario);

    expect(summary.assets).toEqual({ referenced: 1, created: 1, unchanged: 0 });
    expect(listFiles(scenario.destination)).toContain('public/images/blog/diagram.svg');
  });

  it.each([
    ['a missing asset', '![Gone](/images/blog/absent.svg)', /absent\.svg/u],
    ['a traversing asset path', '![Up](/images/blog/../gallery/photo.jpg)', /gallery|traversal|\.\./u],
    ['an asset outside the approved blog image root', '![Gallery](/images/gallery/photo.jpg)', /images\/blog/u],
    ['a relative asset path', '![Beside](./chart.svg)', /absolute/u],
    ['a dynamic JSX source', '<img src={chart} alt="Chart" />', /dynamic|expression/u],
    [
      'an import-based asset',
      "import chart from '../../../public/images/blog/nested/chart.svg';",
      /import/u,
    ],
    ['a reference-style image', '![Chart][chart]', /reference/u],
  ])('refuses %s', (_label, replacement, pattern) => {
    const scenario = createScenario({
      files: {
        ...SOURCE_FILES,
        'src/content/blog/en/paired-guide.mdx': ENGLISH_POST.replace(
          '<img src="/images/blog/nested/chart.svg" alt="Chart" />',
          replacement,
        ),
      },
    });

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(pattern);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('refuses an asset stored as a symbolic link', () => {
    const directory = temporaryDirectory('restato-copy-symlink-source-');
    git(directory, ['init', '--quiet', '--initial-branch=main']);
    git(directory, ['remote', 'add', 'origin', OFFICIAL_REMOTE]);
    writeFiles(directory, SOURCE_FILES);
    rmSync(join(directory, 'public/images/blog/nested/chart.svg'));
    symlinkSync('../../gallery/photo.jpg', join(directory, 'public/images/blog/nested/chart.svg'));
    const commit = commitAll(directory, 'fixture snapshot with a linked asset');

    const inventory = writeInventory(commit, fixtureEntries(commit));
    const destination = temporaryDirectory('restato-copy-destination-');

    const result = runCopy([
      '--source',
      directory,
      '--inventory',
      inventory,
      '--destination',
      destination,
    ]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/symbolic link/u);
    expect(listFiles(destination)).toEqual([]);
  });
});

describe('copy-reviewed-content destination safety', () => {
  it('leaves an identical rerun unchanged', () => {
    const scenario = createScenario();
    const first = copySummary(scenario);
    const before = listFiles(scenario.destination).map(path =>
      readFileSync(join(scenario.destination, path), 'utf8'),
    );

    const second = copySummary(scenario);

    expect(first.documents).toEqual({ selected: 3, created: 3, unchanged: 0 });
    expect(second.documents).toEqual({ selected: 3, created: 0, unchanged: 3 });
    expect(second.assets).toEqual({ referenced: 2, created: 0, unchanged: 2 });
    expect(second.files.every(file => file.status === 'unchanged')).toBe(true);
    expect(
      listFiles(scenario.destination).map(path => readFileSync(join(scenario.destination, path), 'utf8')),
    ).toEqual(before);
  });

  it('refuses to overwrite a destination that diverged', () => {
    const scenario = createScenario();
    copySummary(scenario);

    const target = join(scenario.destination, 'src/content/blog/ko/paired-guide.mdx');
    writeFileSync(target, `${readFileSync(target, 'utf8')}\nA local edit.\n`, 'utf8');
    const edited = readFileSync(target, 'utf8');

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/ko\/paired-guide\.mdx/u);
    expect(readFileSync(target, 'utf8')).toBe(edited);
  });

  it('refuses to write through a symbolic link in the destination tree', () => {
    const scenario = createScenario();
    const elsewhere = temporaryDirectory('restato-copy-elsewhere-');
    mkdirSync(join(scenario.destination, 'src/content/blog'), { recursive: true });
    symlinkSync(elsewhere, join(scenario.destination, 'src/content/blog/en'));

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/symbolic link/u);
    expect(listFiles(elsewhere)).toEqual([]);
    expect(lstatSync(join(scenario.destination, 'src/content/blog/en')).isSymbolicLink()).toBe(true);
  });

  it('refuses two keep entries that claim one destination', () => {
    const scenario = createScenario({
      entries: commit =>
        fixtureEntries(commit).map(candidate =>
          candidate.sourcePath === 'src/content/blog/legacy-cache-playbook.mdx'
            ? { ...candidate, targetUrl: 'https://blog.restatolabs.com/paired-guide/' }
            : candidate,
        ),
    });

    const result = copy(scenario);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/paired-guide/u);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('works when the source and destination paths contain spaces', () => {
    const parent = temporaryDirectory('restato-copy-spaced-');
    const sourceDirectory = join(parent, 'old blog checkout');
    const destinationDirectory = join(parent, 'new blog repository');
    mkdirSync(sourceDirectory, { recursive: true });
    mkdirSync(destinationDirectory, { recursive: true });

    git(sourceDirectory, ['init', '--quiet', '--initial-branch=main']);
    git(sourceDirectory, ['remote', 'add', 'origin', OFFICIAL_REMOTE]);
    writeFiles(sourceDirectory, SOURCE_FILES);
    const commit = commitAll(sourceDirectory, 'fixture snapshot');

    const result = runCopy([
      '--source',
      sourceDirectory,
      '--inventory',
      writeInventory(commit, fixtureEntries(commit)),
      '--destination',
      destinationDirectory,
    ]);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(listFiles(destinationDirectory)).toContain('src/content/blog/ko/paired-guide.mdx');
  });

  it('plans without writing under --dry-run', () => {
    const scenario = createScenario();
    const summary = copySummary(scenario, ['--dry-run']);

    expect(summary.dryRun).toBe(true);
    expect(summary.documents).toEqual({ selected: 3, created: 3, unchanged: 0 });
    expect(summary.files.map(file => file.path)).toEqual([
      'public/images/blog/diagram.svg',
      'public/images/blog/nested/chart.svg',
      'src/content/blog/en/edge-cache-invalidation-playbook.mdx',
      'src/content/blog/en/paired-guide.mdx',
      'src/content/blog/ko/paired-guide.mdx',
    ]);
    expect(listFiles(scenario.destination)).toEqual([]);
  });

  it('leaks no machine-specific path into the summary', () => {
    const scenario = createScenario();
    const result = copy(scenario, ['--dry-run']);

    expect(result.stdout).not.toContain(scenario.source.directory);
    expect(result.stdout).not.toContain(scenario.destination);
    expect(result.stdout).not.toContain(tmpdir());
  });
});

/**
 * The approved inventory against the real old blog. Skipped where the source
 * checkout is absent, because this repository's gates must pass without it.
 */
const officialCheckout = '/Users/direcision/Workspace/restato.github.io';
const officialCheckoutIsUsable =
  existsSync(join(officialCheckout, '.git')) &&
  spawnSync('git', ['-C', officialCheckout, 'cat-file', '-e', `${APPROVED_COMMIT}^{commit}`]).status === 0;

describe.skipIf(!officialCheckoutIsUsable)('copy-reviewed-content against the approved inventory', () => {
  it('plans exactly the 43 approved keep documents without writing anything', () => {
    const parent = temporaryDirectory('restato-copy-approved-');
    const isolated = join(parent, 'source');

    // A `--shared` clone reads the official checkout's objects and never writes
    // to it, so the reviewer's working branch is untouched.
    expect(
      spawnSync('git', ['clone', '--shared', '--no-checkout', '--quiet', officialCheckout, isolated]).status,
    ).toBe(0);
    git(isolated, ['remote', 'set-url', 'origin', OFFICIAL_REMOTE]);
    git(isolated, ['checkout', '--detach', '--quiet', APPROVED_COMMIT]);

    const destination = join(parent, 'destination');
    mkdirSync(destination, { recursive: true });

    const result = runCopy([
      '--source',
      isolated,
      '--inventory',
      join(repositoryRoot, 'data', 'content-migration.json'),
      '--destination',
      destination,
      '--dry-run',
    ]);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);

    const summary: CopySummary = JSON.parse(result.stdout);
    expect(summary.sourceCommit).toBe(APPROVED_COMMIT);
    expect(summary.documents.selected).toBe(43);
    expect(summary.files.filter(file => file.kind === 'document')).toHaveLength(43);
    expect(summary.files.filter(file => file.kind === 'document').every(file => /^src\/content\/blog\/(?:en|ko)\/[a-z0-9-]+\.mdx$/u.test(file.path))).toBe(true);
    expect(listFiles(destination)).toEqual([]);
  });
});
