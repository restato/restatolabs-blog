import { describe, expect, it } from 'vitest';
import {
  MigrationInventoryError,
  destinationForOldPath,
  validateMigrationInventory,
  type MigrationEntry,
} from '@/lib/contentMigration';

const SOURCE_COMMIT = 'cf7b15799ac810c4f592200b7ce2a3b035e0139b';

function englishEntry(overrides: Partial<MigrationEntry> = {}): MigrationEntry {
  return {
    sourcePath: 'src/content/blog/en/ai-sdk-7-production-agent-guide.mdx',
    language: 'en',
    translationKey: 'ai-sdk-7-production-agent-guide',
    oldUrl: 'https://restato.github.io/blog/ai-sdk-7-production-agent-guide/',
    targetUrl: 'https://blog.restatolabs.com/ai-sdk-7-production-agent-guide/',
    disposition: 'keep',
    rationale: 'First-party runtime guide that still earns search traffic.',
    sourceCommit: SOURCE_COMMIT,
    evidenceQuality: 'first-party',
    editorialStatus: 'verified',
    ...overrides,
  };
}

function koreanEntry(overrides: Partial<MigrationEntry> = {}): MigrationEntry {
  return englishEntry({
    sourcePath: 'src/content/blog/ko/ai-sdk-7-production-agent-guide.mdx',
    language: 'ko',
    oldUrl: 'https://restato.github.io/ko/blog/ai-sdk-7-production-agent-guide/',
    targetUrl: 'https://blog.restatolabs.com/ko/ai-sdk-7-production-agent-guide/',
    ...overrides,
  });
}

/** The reported issues, so a test asserts the reason rather than "it threw". */
function issuesFor(entries: unknown): string[] {
  try {
    validateMigrationInventory(entries);
  } catch (error) {
    if (error instanceof MigrationInventoryError) {
      return error.issues;
    }

    throw error;
  }

  return [];
}

describe('validateMigrationInventory', () => {
  it('accepts one entry per disposition', () => {
    const entries = [
      englishEntry(),
      koreanEntry(),
      englishEntry({
        sourcePath: 'src/content/blog/welcome-to-jekyll.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/welcome-to-jekyll/',
        targetUrl: null,
        disposition: 'remove',
        rationale: 'Jekyll scaffolding post with no engineering substance.',
        evidenceQuality: 'weak',
        editorialStatus: 'reviewed',
      }),
      englishEntry({
        sourcePath: 'src/content/blog/quotes-collection.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/quotes-collection/',
        targetUrl: null,
        disposition: 'archive',
        rationale: 'Kept for the record but not worth a live route.',
        evidenceQuality: 'weak',
        editorialStatus: 'reviewed',
      }),
    ];

    expect(validateMigrationInventory(entries)).toEqual(entries);
  });

  it('lets two merged entries fold into one target', () => {
    const entries = [
      englishEntry({
        sourcePath: 'src/content/blog/astro-part-one.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/astro-part-one/',
        targetUrl: 'https://blog.restatolabs.com/building-a-blog-with-astro/',
        disposition: 'merge',
        rationale: 'Folded into the consolidated Astro build guide.',
      }),
      englishEntry({
        sourcePath: 'src/content/blog/astro-part-two.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/astro-part-two/',
        targetUrl: 'https://blog.restatolabs.com/building-a-blog-with-astro/',
        disposition: 'merge',
        rationale: 'Folded into the consolidated Astro build guide.',
      }),
    ];

    expect(validateMigrationInventory(entries)).toHaveLength(2);
  });

  it('rejects an inventory that is not an array', () => {
    expect(issuesFor({ entries: [] })).toEqual([
      expect.stringContaining('inventory must be an array'),
    ]);
  });

  it('rejects an element that is not an object', () => {
    expect(issuesFor(['src/content/blog/a.mdx'])).toEqual([
      expect.stringContaining('entry[0]: must be an object'),
    ]);
  });

  it('rejects a missing required field', () => {
    const { rationale: _dropped, ...withoutRationale } = englishEntry();

    expect(issuesFor([withoutRationale])).toEqual([
      expect.stringContaining('entry[0]: missing field "rationale"'),
    ]);
  });

  it('rejects an unknown field', () => {
    expect(issuesFor([{ ...englishEntry(), notes: 'extra' }])).toEqual([
      expect.stringContaining('entry[0]: unknown field "notes"'),
    ]);
  });

  it('rejects a source path outside the blog content root', () => {
    expect(issuesFor([englishEntry({ sourcePath: 'src/pages/index.astro' })])).toEqual([
      expect.stringContaining('sourcePath'),
    ]);
  });

  it('rejects a language outside en and ko', () => {
    expect(issuesFor([englishEntry({ language: 'ja' as MigrationEntry['language'] })])).toEqual([
      expect.stringContaining('language'),
    ]);
  });

  it('rejects a translation key that is not kebab-case', () => {
    expect(issuesFor([englishEntry({ translationKey: 'AI SDK 7' })])).toEqual([
      expect.stringContaining('translationKey'),
    ]);
  });

  it('rejects an old URL on a foreign host', () => {
    const entries = [
      englishEntry({ oldUrl: 'https://restato.github.io.example.com/blog/a-post/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('oldUrl')]);
  });

  it('rejects an old URL that already points at the new origin', () => {
    expect(issuesFor([englishEntry({ oldUrl: 'https://blog.restatolabs.com/a-post/' })])).toEqual([
      expect.stringContaining('oldUrl'),
    ]);
  });

  it('rejects an old URL that smuggles credentials past the host check', () => {
    const entries = [
      englishEntry({
        oldUrl: 'https://user:pass@restato.github.io/blog/ai-sdk-7-production-agent-guide/',
      }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('oldUrl')]);
  });

  it('rejects an old URL carrying a username alone', () => {
    const entries = [
      englishEntry({ oldUrl: 'https://user@restato.github.io/blog/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('oldUrl')]);
  });

  it('rejects a target URL that smuggles credentials past the host check', () => {
    const entries = [
      englishEntry({
        targetUrl: 'https://user:pass@blog.restatolabs.com/ai-sdk-7-production-agent-guide/',
      }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects an old URL outside the two blog prefixes', () => {
    expect(issuesFor([englishEntry({ oldUrl: 'https://restato.github.io/tools/age/' })])).toEqual([
      expect.stringContaining('oldUrl'),
    ]);
  });

  it('rejects an old URL without a trailing slash', () => {
    expect(issuesFor([englishEntry({ oldUrl: 'https://restato.github.io/blog/a-post' })])).toEqual([
      expect.stringContaining('oldUrl'),
    ]);
  });

  it('rejects a target URL on a foreign host', () => {
    expect(issuesFor([englishEntry({ targetUrl: 'https://restato.github.io/a-post/' })])).toEqual([
      expect.stringContaining('targetUrl'),
    ]);
  });

  it('rejects a Korean target outside /ko/', () => {
    const entries = [
      koreanEntry({ targetUrl: 'https://blog.restatolabs.com/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects an English target under /ko/', () => {
    const entries = [
      englishEntry({ targetUrl: 'https://blog.restatolabs.com/ko/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects a target that keeps the /blog/ prefix', () => {
    const entries = [
      englishEntry({ targetUrl: 'https://blog.restatolabs.com/blog/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects a Korean target that keeps the /ko/blog/ prefix', () => {
    const entries = [
      koreanEntry({ targetUrl: 'https://blog.restatolabs.com/ko/blog/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects an English target nested below the site root', () => {
    const entries = [
      englishEntry({ targetUrl: 'https://blog.restatolabs.com/guides/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects a Korean target nested below /ko/', () => {
    const entries = [
      koreanEntry({ targetUrl: 'https://blog.restatolabs.com/ko/guides/ai-sdk-7-production-agent-guide/' }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('targetUrl')]);
  });

  it('rejects a kept entry with no target', () => {
    expect(issuesFor([englishEntry({ disposition: 'keep', targetUrl: null })])).toEqual([
      expect.stringContaining('disposition "keep" requires a targetUrl'),
    ]);
  });

  it('rejects a merged entry with no target', () => {
    expect(issuesFor([englishEntry({ disposition: 'merge', targetUrl: null })])).toEqual([
      expect.stringContaining('disposition "merge" requires a targetUrl'),
    ]);
  });

  it('rejects an archived entry that still has a target', () => {
    expect(issuesFor([englishEntry({ disposition: 'archive' })])).toEqual([
      expect.stringContaining('disposition "archive" requires targetUrl to be null'),
    ]);
  });

  it('rejects a removed entry that still has a target', () => {
    expect(issuesFor([englishEntry({ disposition: 'remove' })])).toEqual([
      expect.stringContaining('disposition "remove" requires targetUrl to be null'),
    ]);
  });

  it('rejects a rationale under 20 characters', () => {
    expect(issuesFor([englishEntry({ rationale: 'still ranks well' })])).toEqual([
      expect.stringContaining('rationale'),
    ]);
  });

  it('rejects an abbreviated source commit', () => {
    expect(issuesFor([englishEntry({ sourceCommit: 'cf7b157' })])).toEqual([
      expect.stringContaining('sourceCommit'),
    ]);
  });

  it('rejects an uppercase source commit', () => {
    expect(issuesFor([englishEntry({ sourceCommit: SOURCE_COMMIT.toUpperCase() })])).toEqual([
      expect.stringContaining('sourceCommit'),
    ]);
  });

  it('rejects an unknown evidence quality', () => {
    const entries = [
      englishEntry({ evidenceQuality: 'anecdotal' as MigrationEntry['evidenceQuality'] }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('evidenceQuality')]);
  });

  it('rejects an unknown editorial status', () => {
    const entries = [
      englishEntry({ editorialStatus: 'draft' as MigrationEntry['editorialStatus'] }),
    ];

    expect(issuesFor(entries)).toEqual([expect.stringContaining('editorialStatus')]);
  });

  it('rejects two entries that claim the same old URL', () => {
    const entries = [
      englishEntry(),
      englishEntry({
        sourcePath: 'src/content/blog/ai-sdk-7-production-agent-guide.mdx',
        translationKey: null,
        targetUrl: 'https://blog.restatolabs.com/ai-sdk-7-runtime-boundaries/',
      }),
    ];

    expect(issuesFor(entries)).toEqual([
      expect.stringContaining('duplicate oldUrl'),
    ]);
  });

  it('rejects two kept entries that claim the same target', () => {
    const entries = [
      englishEntry(),
      englishEntry({
        sourcePath: 'src/content/blog/ai-sdk-7-runtime-boundaries.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/ai-sdk-7-runtime-boundaries/',
      }),
    ];

    expect(issuesFor(entries)).toEqual([
      expect.stringContaining('duplicate keep targetUrl'),
    ]);
  });

  it('points at the colliding entries by their position in the inventory', () => {
    const entries = [
      englishEntry(),
      englishEntry({
        sourcePath: 'src/content/blog/astro-part-one.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/astro-part-one/',
        targetUrl: 'https://blog.restatolabs.com/building-a-blog-with-astro/',
        disposition: 'merge',
        rationale: 'Folded into the consolidated Astro build guide.',
      }),
      englishEntry({
        sourcePath: 'src/content/blog/ai-sdk-7-runtime-boundaries.mdx',
        translationKey: null,
        oldUrl: 'https://restato.github.io/blog/ai-sdk-7-runtime-boundaries/',
      }),
    ];

    expect(issuesFor(entries)).toEqual([
      expect.stringContaining('duplicate keep targetUrl'),
    ]);
    expect(issuesFor(entries)[0]).toContain('at entries 0, 2');
  });

  it('rejects two entries for the same source path', () => {
    const entries = [
      englishEntry(),
      englishEntry({
        oldUrl: 'https://restato.github.io/blog/ai-sdk-7-runtime-boundaries/',
        targetUrl: 'https://blog.restatolabs.com/ai-sdk-7-runtime-boundaries/',
      }),
    ];

    expect(issuesFor(entries)).toEqual([
      expect.stringContaining('duplicate sourcePath'),
    ]);
  });

  it('reports every broken field of an entry at once', () => {
    const entries = [
      englishEntry({ rationale: 'short', sourceCommit: 'cf7b157', targetUrl: null }),
    ];

    expect(issuesFor(entries)).toHaveLength(3);
  });
});

describe('destinationForOldPath', () => {
  const entries = validateMigrationInventory([
    englishEntry(),
    koreanEntry(),
    englishEntry({
      sourcePath: 'src/content/blog/quotes-collection.mdx',
      translationKey: null,
      oldUrl: 'https://restato.github.io/blog/quotes-collection/',
      targetUrl: null,
      disposition: 'archive',
      rationale: 'Kept for the record but not worth a live route.',
      evidenceQuality: 'weak',
      editorialStatus: 'reviewed',
    }),
  ]);

  it('resolves an English target from the old pathname', () => {
    expect(destinationForOldPath(entries, '/blog/ai-sdk-7-production-agent-guide/')).toBe(
      'https://blog.restatolabs.com/ai-sdk-7-production-agent-guide/',
    );
  });

  it('resolves a Korean target from the old pathname', () => {
    expect(destinationForOldPath(entries, '/ko/blog/ai-sdk-7-production-agent-guide/')).toBe(
      'https://blog.restatolabs.com/ko/ai-sdk-7-production-agent-guide/',
    );
  });

  it('resolves a pathname written without a trailing slash', () => {
    expect(destinationForOldPath(entries, '/blog/ai-sdk-7-production-agent-guide')).toBe(
      'https://blog.restatolabs.com/ai-sdk-7-production-agent-guide/',
    );
  });

  it('resolves a full old URL', () => {
    const oldUrl = 'https://restato.github.io/blog/ai-sdk-7-production-agent-guide/';

    expect(destinationForOldPath(entries, oldUrl)).toBe(
      'https://blog.restatolabs.com/ai-sdk-7-production-agent-guide/',
    );
  });

  it('ignores a query string and fragment', () => {
    const pathname = '/blog/ai-sdk-7-production-agent-guide/?utm_source=rss#intro';

    expect(destinationForOldPath(entries, pathname)).toBe(
      'https://blog.restatolabs.com/ai-sdk-7-production-agent-guide/',
    );
  });

  it('returns null for a full URL on a host the old blog never served', () => {
    const foreign = 'https://restato.github.io.example.com/blog/ai-sdk-7-production-agent-guide/';

    expect(destinationForOldPath(entries, foreign)).toBeNull();
  });

  it('returns null for a full URL that is already on the new origin', () => {
    const migrated = 'https://blog.restatolabs.com/blog/ai-sdk-7-production-agent-guide/';

    expect(destinationForOldPath(entries, migrated)).toBeNull();
  });

  it('returns null for a full URL that hides credentials behind the old host', () => {
    const spoofed = 'https://user:pass@restato.github.io/blog/ai-sdk-7-production-agent-guide/';

    expect(destinationForOldPath(entries, spoofed)).toBeNull();
  });

  it('returns null for an archived entry', () => {
    expect(destinationForOldPath(entries, '/blog/quotes-collection/')).toBeNull();
  });

  it('returns null for a path no entry claims', () => {
    expect(destinationForOldPath(entries, '/blog/never-published/')).toBeNull();
  });
});
