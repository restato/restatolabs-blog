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

function validate(rows: Row[], entries: Entry[], inventoryCommit = SOURCE_COMMIT) {
  const directory = writeFixture({
    'audit.json': `${JSON.stringify({ sourceCommit: SOURCE_COMMIT, rowCount: rows.length, rows }, null, 2)}\n`,
    'inventory.json': `${JSON.stringify({ sourceCommit: inventoryCommit, entries }, null, 2)}\n`,
  });

  return runValidator([
    '--audit',
    join(directory, 'audit.json'),
    '--inventory',
    join(directory, 'inventory.json'),
  ]);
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
      'audit.json': JSON.stringify({ sourceCommit: SOURCE_COMMIT, rows: [auditRow()] }),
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
