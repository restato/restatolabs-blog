import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const validatorCli = join(repositoryRoot, 'scripts', 'validate-content-migration.mjs');
const SOURCE_COMMIT = 'cf7b15799ac810c4f592200b7ce2a3b035e0139b';

const temporaryDirectories: string[] = [];

type Row = Record<string, unknown>;
type Entry = Record<string, unknown>;

function auditRow(overrides: Row = {}): Row {
  return {
    sourcePath: 'src/content/blog/en/edge-cache-invalidation-playbook.mdx',
    oldUrl: 'https://restato.github.io/blog/edge-cache-invalidation-playbook/',
    language: 'en',
    translationKey: 'edge-cache-invalidation-playbook',
    title: 'Edge Cache Invalidation Playbook',
    description: 'How we purge Cloudflare edge caches without a thundering herd.',
    wordCount: 18,
    titleTokens: ['cache', 'edge', 'invalidation', 'playbook'],
    ...overrides,
  };
}

function koreanAuditRow(overrides: Row = {}): Row {
  return auditRow({
    sourcePath: 'src/content/blog/ko/edge-cache-invalidation-playbook.mdx',
    oldUrl: 'https://restato.github.io/ko/blog/edge-cache-invalidation-playbook/',
    language: 'ko',
    title: '엣지 캐시 무효화 플레이북',
    description: '썬더링 허드 없이 Cloudflare 엣지 캐시를 비우는 방법.',
    wordCount: 11,
    titleTokens: ['무효화', '엣지', '캐시', '플레이북'],
    ...overrides,
  });
}

function entryFor(row: Row, overrides: Entry = {}): Entry {
  const korean = row.language === 'ko';

  return {
    sourcePath: row.sourcePath,
    language: row.language,
    translationKey: row.translationKey,
    oldUrl: row.oldUrl,
    targetUrl: `https://blog.restatolabs.com/${korean ? 'ko/' : ''}edge-cache-invalidation-playbook/`,
    disposition: 'keep',
    rationale: 'First-party cache runbook that still earns search traffic.',
    sourceCommit: SOURCE_COMMIT,
    evidenceQuality: 'first-party',
    editorialStatus: 'verified',
    ...overrides,
  };
}

function writeFixture(files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), 'restato-inventory-'));
  temporaryDirectories.push(directory);

  for (const [name, contents] of Object.entries(files)) {
    writeFileSync(join(directory, name), contents, 'utf8');
  }

  return directory;
}

function runValidator(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [validatorCli, ...args], { encoding: 'utf8' });

  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

/** The envelope `scripts/audit-source-content.mjs` actually emits. */
function auditDocument(rows: Row[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    generator: 'scripts/audit-source-content.mjs',
    sourceCommit: SOURCE_COMMIT,
    contentRoot: 'src/content/blog',
    oldOrigin: 'https://restato.github.io',
    rowCount: rows.length,
    rows,
    ...overrides,
  };
}

function runOnFixture(audit: unknown, inventory: unknown) {
  const directory = writeFixture({
    'audit.json': `${JSON.stringify(audit, null, 2)}\n`,
    'inventory.json': `${JSON.stringify(inventory, null, 2)}\n`,
  });

  return runValidator([
    '--audit',
    join(directory, 'audit.json'),
    '--inventory',
    join(directory, 'inventory.json'),
  ]);
}

function validate(rows: Row[], entries: Entry[], inventoryCommit = SOURCE_COMMIT) {
  return runOnFixture(auditDocument(rows), { sourceCommit: inventoryCommit, entries });
}

afterAll(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('validate-content-migration CLI', () => {
  it('accepts an inventory that maps every audited row exactly once', () => {
    const rows = [auditRow(), koreanAuditRow()];
    const result = validate(rows, rows.map(row => entryFor(row)));

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/2/u);
  });

  it('rejects an audited row with no migration entry', () => {
    const rows = [auditRow(), koreanAuditRow()];
    const result = validate(rows, [entryFor(rows[0])]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/missing migration entry for audited source/u);
    expect(result.stderr).toMatch(/ko\/edge-cache-invalidation-playbook\.mdx/u);
  });

  it('rejects a migration entry with no audited row', () => {
    const rows = [auditRow()];
    const stray = entryFor(koreanAuditRow());
    const result = validate(rows, [entryFor(rows[0]), stray]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/extra migration entry for unaudited source/u);
  });

  it('rejects two migration entries for one audited row', () => {
    const rows = [auditRow()];
    const duplicate = entryFor(rows[0], {
      targetUrl: 'https://blog.restatolabs.com/edge-cache-playbook/',
      oldUrl: 'https://restato.github.io/blog/edge-cache-playbook/',
    });
    const result = validate(rows, [entryFor(rows[0]), duplicate]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/duplicate sourcePath/u);
  });

  it('rejects two audit rows that let one entry cover two documents', () => {
    const rows = [auditRow(), auditRow()];
    const result = validate(rows, [entryFor(rows[0])]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/duplicate audited sourcePath/u);
    expect(result.stderr).toMatch(/en\/edge-cache-invalidation-playbook\.mdx/u);
  });

  it('rejects two audit rows that claim the same old URL', () => {
    const rows = [
      auditRow(),
      auditRow({
        sourcePath: 'src/content/blog/edge-cache-invalidation-playbook.mdx',
        translationKey: null,
      }),
    ];
    const result = validate(rows, [entryFor(rows[0])]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/duplicate audited oldUrl/u);
  });

  it('rejects an entry whose old URL disagrees with the audit', () => {
    const rows = [auditRow()];
    const entry = entryFor(rows[0], {
      oldUrl: 'https://restato.github.io/ko/blog/edge-cache-invalidation-playbook/',
    });
    const result = validate(rows, [entry]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/oldUrl is .* but the audit found/u);
  });

  it('rejects an entry whose language disagrees with the audit', () => {
    const rows = [koreanAuditRow()];
    const entry = entryFor(rows[0], {
      language: 'en',
      targetUrl: 'https://blog.restatolabs.com/edge-cache-invalidation-playbook/',
    });
    const result = validate(rows, [entry]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/language is en but the audit found ko/u);
  });

  it('rejects an entry whose translation key disagrees with the audit', () => {
    const rows = [auditRow()];
    const result = validate(rows, [entryFor(rows[0], { translationKey: null })]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/translationKey is null but the audit found/u);
  });

  it('rejects an entry that breaks the inventory schema', () => {
    const rows = [auditRow()];
    const result = validate(rows, [entryFor(rows[0], { rationale: 'ranks' })]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/rationale/u);
  });

  it('rejects an inventory recorded against a different source commit', () => {
    const rows = [auditRow()];
    const otherCommit = '1'.repeat(40);
    const result = validate(rows, [entryFor(rows[0], { sourceCommit: otherCommit })], otherCommit);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/source commit/u);
  });

  it('rejects an entry recorded against a different commit than its inventory', () => {
    const rows = [auditRow()];
    const result = validate(rows, [entryFor(rows[0], { sourceCommit: '1'.repeat(40) })]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/sourceCommit/u);
  });

  it('rejects an inventory that is not valid JSON', () => {
    const directory = writeFixture({
      'audit.json': JSON.stringify(auditDocument([auditRow()])),
      'inventory.json': '{ "entries": [',
    });

    const result = runValidator([
      '--audit',
      join(directory, 'audit.json'),
      '--inventory',
      join(directory, 'inventory.json'),
    ]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/inventory\.json/u);
  });

  it('rejects an audit file that is missing', () => {
    const directory = writeFixture({ 'inventory.json': '{ "entries": [] }' });
    const result = runValidator([
      '--audit',
      join(directory, 'audit.json'),
      '--inventory',
      join(directory, 'inventory.json'),
    ]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/audit\.json/u);
  });

  it('rejects an audit file whose rows are not an array', () => {
    const directory = writeFixture({
      'audit.json': JSON.stringify({ sourceCommit: SOURCE_COMMIT, rows: {} }),
      'inventory.json': JSON.stringify({ sourceCommit: SOURCE_COMMIT, entries: [] }),
    });

    const result = runValidator([
      '--audit',
      join(directory, 'audit.json'),
      '--inventory',
      join(directory, 'inventory.json'),
    ]);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/rows/u);
  });

  it('rejects an unknown flag', () => {
    expect(runValidator(['--strict']).status).toBe(2);
  });
});

/**
 * The audit is a generated artifact, so a malformed one means the validator was
 * pointed at the wrong file or the generator drifted. Either way it is a usage
 * failure (exit 2), not an editorial misalignment.
 */
describe('validate-content-migration CLI audit contract', () => {
  function auditOnly(audit: unknown) {
    return runOnFixture(audit, { sourceCommit: SOURCE_COMMIT, entries: [] });
  }

  function withRow(overrides: Row) {
    return auditOnly(auditDocument([auditRow(overrides)]));
  }

  it('rejects an audit whose rowCount disagrees with its rows', () => {
    const result = auditOnly(auditDocument([auditRow()], { rowCount: 7 }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/rowCount/u);
  });

  it('rejects an audit whose rowCount is not a nonnegative integer', () => {
    const result = auditOnly(auditDocument([auditRow()], { rowCount: -1 }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/rowCount/u);
  });

  it('rejects an audit generated by a different tool', () => {
    const result = auditOnly(auditDocument([auditRow()], { generator: 'scripts/other.mjs' }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/generator/u);
  });

  it('rejects an audit recorded against an abbreviated commit', () => {
    const result = auditOnly(auditDocument([auditRow()], { sourceCommit: 'cf7b157' }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/sourceCommit/u);
  });

  it('rejects an audit taken from a different content root', () => {
    const result = auditOnly(auditDocument([auditRow()], { contentRoot: 'src/content/posts' }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/contentRoot/u);
  });

  it('rejects an audit recorded against a different old origin', () => {
    const result = auditOnly(auditDocument([auditRow()], { oldOrigin: 'https://example.com' }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/oldOrigin/u);
  });

  it('rejects an audit envelope carrying an unknown key', () => {
    const result = auditOnly(auditDocument([auditRow()], { generatedAt: '2026-08-09T00:00:00Z' }));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/unknown field "generatedAt"/u);
  });

  it('rejects an audit envelope missing a key', () => {
    const audit = auditDocument([auditRow()]);
    delete audit.oldOrigin;

    const result = auditOnly(audit);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/missing field "oldOrigin"/u);
  });

  it('rejects an audit row that is not an object', () => {
    const result = auditOnly(auditDocument(['src/content/blog/a.mdx' as unknown as Row]));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/row\[0\]/u);
  });

  it('rejects an audit row missing a required field', () => {
    const row = auditRow();
    delete row.title;

    const result = auditOnly(auditDocument([row]));

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/row\[0\]: missing field "title"/u);
  });

  it('rejects an audit row carrying an unknown field', () => {
    const result = withRow({ date: '2026-02-11' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/row\[0\]: unknown field "date"/u);
  });

  it('rejects an audit row whose source path is not a blog document', () => {
    const result = withRow({ sourcePath: 'src/pages/index.astro' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/sourcePath/u);
  });

  it('rejects an audit row whose old URL is not a canonical old blog URL', () => {
    const result = withRow({ oldUrl: 'https://restato.github.io/tools/age/' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/oldUrl/u);
  });

  it('rejects an audit row whose language the new blog does not publish', () => {
    const result = withRow({ language: 'ja' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/language/u);
  });

  it('rejects an audit row whose translation key is not kebab-case', () => {
    const result = withRow({ translationKey: 'Edge Cache' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/translationKey/u);
  });

  it('rejects an audit row with a blank title', () => {
    const result = withRow({ title: '   ' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/title/u);
  });

  it('rejects an audit row with a blank description', () => {
    const result = withRow({ description: '' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/description/u);
  });

  it('rejects an audit row whose word count is not a nonnegative integer', () => {
    const result = withRow({ wordCount: 12.5 });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/wordCount/u);
  });

  it('rejects an audit row whose title tokens are not an array', () => {
    const result = withRow({ titleTokens: 'cache edge' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/titleTokens/u);
  });

  it('rejects an audit row whose title tokens repeat a value', () => {
    const result = withRow({ titleTokens: ['cache', 'cache', 'edge'] });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/titleTokens/u);
  });

  it('rejects an audit row whose title tokens are not deterministically ordered', () => {
    const result = withRow({ titleTokens: ['edge', 'cache', 'invalidation', 'playbook'] });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/titleTokens/u);
  });

  it('rejects an audit row whose title tokens contain a blank string', () => {
    const result = withRow({ titleTokens: ['', 'cache', 'edge'] });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/titleTokens/u);
  });

  it('reports every broken audit row at once', () => {
    const audit = auditDocument([
      auditRow({ language: 'ja' }),
      auditRow({ sourcePath: 'src/content/blog/ko/other.mdx', wordCount: -3 }),
    ]);

    const result = auditOnly(audit);

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/row\[0\]: language/u);
    expect(result.stderr).toMatch(/row\[1\]: wordCount/u);
  });
});

describe('migration CLIs under plain node', () => {
  const clis = ['scripts/audit-source-content.mjs', 'scripts/validate-content-migration.mjs'];

  it.each(clis)('%s imports no TypeScript module', cli => {
    const source = readFileSync(join(repositoryRoot, cli), 'utf8');

    expect(source).not.toMatch(/from\s+'[^']*\.tsx?'/u);
    expect(source).not.toMatch(/from\s+'@\//u);
  });

  it.each(clis)('%s loads under bare node with no loader flags', cli => {
    const result = spawnSync(process.execPath, ['--check', join(repositoryRoot, cli)], {
      encoding: 'utf8',
    });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
