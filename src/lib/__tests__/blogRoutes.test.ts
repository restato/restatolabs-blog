import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BlogRouteError, getBlogAlternates } from '@/lib/blogTranslations';
import {
  projectBlogRoutes,
  projectEnglishRoutes,
  projectKoreanRoutes,
  type BlogDocument,
  type BlogInventoryEntry,
} from '@/lib/blogRoutes';

function entry(overrides: Partial<BlogInventoryEntry> = {}): BlogInventoryEntry {
  return {
    sourcePath: 'src/content/blog/en/example.mdx',
    language: 'en',
    translationKey: 'example',
    targetUrl: 'https://blog.restatolabs.com/example/',
    disposition: 'keep',
    editorialStatus: 'reviewed',
    ...overrides,
  };
}

function koreanEntry(overrides: Partial<BlogInventoryEntry> = {}): BlogInventoryEntry {
  return entry({
    sourcePath: 'src/content/blog/ko/example.mdx',
    language: 'ko',
    targetUrl: 'https://blog.restatolabs.com/ko/example/',
    ...overrides,
  });
}

function blogDocument(overrides: Partial<BlogDocument> = {}): BlogDocument {
  return { id: 'en/example.mdx', data: {}, ...overrides };
}

/** The reported issues, so a test asserts the reason rather than "it threw". */
function issuesFor(act: () => unknown): string[] {
  try {
    act();
  } catch (error) {
    if (error instanceof BlogRouteError) return error.issues;

    throw error;
  }

  return [];
}

describe('projectEnglishRoutes', () => {
  it('projects a reviewed keep source at the site root', () => {
    const routes = projectEnglishRoutes({ entries: [entry()] });

    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      locale: 'en',
      slug: 'example',
      pathname: '/example/',
      translationKey: 'example',
      sources: ['src/content/blog/en/example.mdx'],
      document: null,
    });
  });

  it('attaches the copied document when one exists', () => {
    const copied = blogDocument();
    const routes = projectEnglishRoutes({ entries: [entry()], documents: [copied] });

    expect(routes[0]?.document).toBe(copied);
  });

  it('attaches a document stored as markdown rather than MDX', () => {
    const copied = blogDocument({ id: 'en/example.md' });
    const routes = projectEnglishRoutes({ entries: [entry()], documents: [copied] });

    expect(routes[0]?.document).toBe(copied);
  });

  it('attaches a root-stored English document', () => {
    const copied = blogDocument({ id: 'example.mdx', data: { lang: 'en' } });
    const routes = projectEnglishRoutes({ entries: [entry()], documents: [copied] });

    expect(routes[0]?.document).toBe(copied);
  });

  it('projects a merge-only target that has no copied document yet', () => {
    const routes = projectEnglishRoutes({
      entries: [
        entry({
          sourcePath: 'src/content/blog/claude-code-installation-guide.mdx',
          translationKey: null,
          targetUrl: 'https://blog.restatolabs.com/claude-code-setup-guide/',
          disposition: 'merge',
        }),
        entry({
          sourcePath: 'src/content/blog/claude-code-deep-dive.mdx',
          translationKey: null,
          targetUrl: 'https://blog.restatolabs.com/claude-code-setup-guide/',
          disposition: 'merge',
        }),
      ],
    });

    expect(routes).toEqual([
      {
        locale: 'en',
        slug: 'claude-code-setup-guide',
        pathname: '/claude-code-setup-guide/',
        translationKey: 'claude-code-setup-guide',
        sources: [
          'src/content/blog/claude-code-deep-dive.mdx',
          'src/content/blog/claude-code-installation-guide.mdx',
        ],
        document: null,
        pair: {
          translationKey: 'claude-code-setup-guide',
          slug: 'claude-code-setup-guide',
        },
        plannedPair: {
          translationKey: 'claude-code-setup-guide',
          slug: 'claude-code-setup-guide',
          en: {
            locale: 'en',
            slug: 'claude-code-setup-guide',
            pathname: '/claude-code-setup-guide/',
          },
        },
      },
    ]);
  });

  it('lets one keep source and its merge sources share a target', () => {
    const routes = projectEnglishRoutes({
      entries: [
        entry({ translationKey: null }),
        entry({
          sourcePath: 'src/content/blog/supporting-note.mdx',
          translationKey: null,
          disposition: 'merge',
        }),
      ],
    });

    expect(routes).toHaveLength(1);
    expect(routes[0]?.sources).toEqual([
      'src/content/blog/en/example.mdx',
      'src/content/blog/supporting-note.mdx',
    ]);
  });

  it.each(['archive', 'remove'])('drops a %s source', (disposition) => {
    const routes = projectEnglishRoutes({
      entries: [entry({ disposition, targetUrl: null, translationKey: null })],
    });

    expect(routes).toEqual([]);
  });

  it('drops an entry whose editorial status is not reviewed', () => {
    expect(projectEnglishRoutes({ entries: [entry({ editorialStatus: 'draft' })] })).toEqual([]);
  });

  it('drops an entry whose disposition is not a known publishing decision', () => {
    expect(projectEnglishRoutes({ entries: [entry({ disposition: 'defer' })] })).toEqual([]);
  });

  it('projects a verified entry alongside a reviewed one', () => {
    const routes = projectEnglishRoutes({ entries: [entry({ editorialStatus: 'verified' })] });

    expect(routes).toHaveLength(1);
  });

  it('orders routes by slug regardless of inventory order', () => {
    const routes = projectEnglishRoutes({
      entries: [
        entry({
          sourcePath: 'src/content/blog/zulu.mdx',
          translationKey: null,
          targetUrl: 'https://blog.restatolabs.com/zulu/',
        }),
        entry({
          sourcePath: 'src/content/blog/mike.mdx',
          translationKey: null,
          targetUrl: 'https://blog.restatolabs.com/mike/',
        }),
        entry({
          sourcePath: 'src/content/blog/alpha.mdx',
          translationKey: null,
          targetUrl: 'https://blog.restatolabs.com/alpha/',
        }),
      ],
    });

    expect(routes.map(route => route.slug)).toEqual(['alpha', 'mike', 'zulu']);
  });
});

describe('projectKoreanRoutes', () => {
  it('projects a reviewed Korean keep source under /ko/', () => {
    const routes = projectKoreanRoutes({ entries: [koreanEntry()] });

    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      locale: 'ko',
      slug: 'example',
      pathname: '/ko/example/',
      sources: ['src/content/blog/ko/example.mdx'],
    });
  });

  it('leaves the English root untouched', () => {
    const projection = projectBlogRoutes({ entries: [koreanEntry()] });

    expect(projection.en).toEqual([]);
    expect(projection.ko).toHaveLength(1);
  });
});

describe('translation pairs', () => {
  const bothLocales = [entry(), koreanEntry()];

  it('produces reciprocal alternates when both documents are publishable', () => {
    const projection = projectBlogRoutes({
      entries: bothLocales,
      documents: [blogDocument(), blogDocument({ id: 'ko/example.mdx' })],
    });
    const english = projection.en[0];
    const korean = projection.ko[0];

    expect(english?.pair).toEqual(korean?.pair);
    expect(getBlogAlternates(english!.pair)).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/example/' },
      { lang: 'ko', url: 'https://blog.restatolabs.com/ko/example/' },
      { lang: 'x-default', url: 'https://blog.restatolabs.com/example/' },
    ]);
  });

  it('never advertises a planned locale that has no document yet', () => {
    const projection = projectBlogRoutes({
      entries: bothLocales,
      documents: [blogDocument()],
    });

    expect(projection.en[0]?.pair.ko).toBeUndefined();
    expect(getBlogAlternates(projection.en[0]!.pair)).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/example/' },
    ]);
  });

  it('never advertises a planned locale whose document is still a draft', () => {
    const projection = projectBlogRoutes({
      entries: bothLocales,
      documents: [blogDocument(), blogDocument({ id: 'ko/example.mdx', data: { draft: true } })],
    });

    expect(projection.ko[0]?.document).toBeNull();
    expect(projection.en[0]?.document).not.toBeNull();
    expect(projection.en[0]?.pair.ko).toBeUndefined();
    expect(getBlogAlternates(projection.en[0]!.pair)).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/example/' },
    ]);
  });

  it('advertises nothing at all until a document exists', () => {
    const routes = projectEnglishRoutes({ entries: [entry()] });

    expect(routes[0]?.document).toBeNull();
    expect(routes[0]?.pair).toEqual({ translationKey: 'example', slug: 'example' });
    expect(getBlogAlternates(routes[0]!.pair)).toEqual([]);
  });

  it('never names English for a Korean-only pair', () => {
    const routes = projectKoreanRoutes({
      entries: [koreanEntry()],
      documents: [blogDocument({ id: 'ko/example.mdx' })],
    });

    expect(routes[0]?.pair.en).toBeUndefined();
    expect(getBlogAlternates(routes[0]!.pair)).toEqual([
      { lang: 'ko', url: 'https://blog.restatolabs.com/ko/example/' },
    ]);
  });

  it('keeps the planned pair for a target whose document is still missing', () => {
    const projection = projectBlogRoutes({
      entries: bothLocales,
      documents: [blogDocument()],
    });

    expect(projection.en[0]?.plannedPair).toEqual({
      translationKey: 'example',
      slug: 'example',
      en: { locale: 'en', slug: 'example', pathname: '/example/' },
      ko: { locale: 'ko', slug: 'example', pathname: '/ko/example/' },
    });
    expect(projection.ko[0]?.plannedPair).toEqual(projection.en[0]?.plannedPair);
  });
});

describe('inventory rejection', () => {
  it('rejects a duplicated source with its path and positions', () => {
    expect(issuesFor(() => projectEnglishRoutes({ entries: [entry(), entry()] }))).toContain(
      'duplicate source "src/content/blog/en/example.mdx" at entries 0, 1',
    );
  });

  it('rejects two keep sources claiming one target', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [
          entry({ translationKey: null }),
          entry({ sourcePath: 'src/content/blog/rival.mdx', translationKey: null }),
        ],
      }));

    expect(issues).toEqual([
      'duplicate keep target "/example/" from sources '
        + '"src/content/blog/en/example.mdx", "src/content/blog/rival.mdx"',
    ]);
  });

  it('rejects a keep entry with no target', () => {
    expect(issuesFor(() => projectEnglishRoutes({ entries: [entry({ targetUrl: null })] }))).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): disposition "keep" requires a targetUrl',
    ]);
  });

  it('rejects a target served from any other origin', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry({ targetUrl: 'https://restato.github.io/example/' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): '
        + 'targetUrl must be served from https://blog.restatolabs.com',
    ]);
  });

  it.each([
    ['https://blog.restatolabs.com/blog/example/', 'an English targetUrl must not keep the /blog/ prefix'],
    ['https://blog.restatolabs.com/nested/example/', 'an English targetUrl must be exactly /<slug>/'],
    ['https://blog.restatolabs.com/example', 'targetUrl must end with a trailing slash'],
    ['https://blog.restatolabs.com/example/?utm=1', 'targetUrl must carry no query or fragment'],
    ['https://blog.restatolabs.com/example/#top', 'targetUrl must carry no query or fragment'],
    ['https://blog.restatolabs.com/example/?', 'targetUrl must carry no query or fragment'],
    ['https://blog.restatolabs.com/example/#', 'targetUrl must carry no query or fragment'],
    ['https://user:pass@blog.restatolabs.com/example/', 'targetUrl must carry no credentials'],
    ['https://user@blog.restatolabs.com/example/', 'targetUrl must carry no credentials'],
    ['https://blog.restatolabs.com:443/example/', 'targetUrl must be spelled canonically'],
    ['https://BLOG.restatolabs.com/example/', 'targetUrl must be spelled canonically'],
    ['/example/', 'targetUrl must be a canonical absolute URL'],
  ])('rejects the malformed target %j', (targetUrl, reason) => {
    expect(issuesFor(() => projectEnglishRoutes({ entries: [entry({ targetUrl })] }))).toEqual([
      `entry 0 (src/content/blog/en/example.mdx): ${reason}`,
    ]);
  });

  it('rejects a target slug that is not routable', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry({ translationKey: null, targetUrl: 'https://blog.restatolabs.com/Example/' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): slug "Example" must be lowercase kebab-case '
        + 'with no path separator, dot segment, query, fragment or percent-encoding',
    ]);
  });

  it.each([
    ['https://blog.restatolabs.com/ko/blog/example/', 'a Korean targetUrl must not keep the /ko/blog/ prefix'],
    ['https://blog.restatolabs.com/ko/nested/example/', 'a Korean targetUrl must be exactly /ko/<slug>/'],
  ])('rejects the malformed Korean target %j', (targetUrl, reason) => {
    expect(issuesFor(() => projectKoreanRoutes({ entries: [koreanEntry({ targetUrl })] }))).toEqual([
      `entry 0 (src/content/blog/ko/example.mdx): ${reason}`,
    ]);
  });

  it('rejects a Korean source pointed at an English route', () => {
    const issues = issuesFor(() =>
      projectKoreanRoutes({
        entries: [koreanEntry({ targetUrl: 'https://blog.restatolabs.com/example/' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/ko/example.mdx): language "ko" does not match the en target '
        + '"https://blog.restatolabs.com/example/"',
    ]);
  });

  it('rejects an English source pointed at a Korean route', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry({ targetUrl: 'https://blog.restatolabs.com/ko/example/' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): language "en" does not match the ko target '
        + '"https://blog.restatolabs.com/ko/example/"',
    ]);
  });

  it('rejects a translation key that disagrees with the target slug', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({ entries: [entry({ translationKey: 'other-key' })] }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): translationKey "other-key" '
        + 'does not match target slug "example"',
    ]);
  });

  it('reports every independent defect of one entry in one pass', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry({ targetUrl: 'https://restato.github.io/example/?utm=1' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): targetUrl must carry no query or fragment',
      'entry 0 (src/content/blog/en/example.mdx): '
        + 'targetUrl must be served from https://blog.restatolabs.com',
    ]);
  });

  it('reports a language disagreement and a retained prefix together', () => {
    const issues = issuesFor(() =>
      projectKoreanRoutes({
        entries: [koreanEntry({ targetUrl: 'https://blog.restatolabs.com/blog/example/' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/ko/example.mdx): language "ko" does not match the en target '
        + '"https://blog.restatolabs.com/blog/example/"',
      'entry 0 (src/content/blog/ko/example.mdx): '
        + 'an English targetUrl must not keep the /blog/ prefix',
    ]);
  });

  it('stops at a missing trailing slash, because the route shape is then unreadable', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry({ targetUrl: 'https://blog.restatolabs.com/nested/example' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): targetUrl must end with a trailing slash',
    ]);
  });

  it('reports every issue in one pass, entries before documents', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry({ targetUrl: null }), entry({ sourcePath: 'src/content/blog/other.mdx', translationKey: 'wrong' })],
        documents: [blogDocument({ id: 'en/orphan.mdx' })],
      }));

    expect(issues).toEqual([
      'entry 0 (src/content/blog/en/example.mdx): disposition "keep" requires a targetUrl',
      'entry 1 (src/content/blog/other.mdx): translationKey "wrong" does not match target slug "example"',
      'document 0 (en/orphan.mdx): no reviewed inventory target for /orphan/',
    ]);
  });
});

describe('document rejection', () => {
  it('rejects a document with no reviewed inventory target', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({ entries: [entry()], documents: [blogDocument({ id: 'en/orphan.mdx' })] }));

    expect(issues).toEqual(['document 0 (en/orphan.mdx): no reviewed inventory target for /orphan/']);
  });

  it('accepts a draft document with no target, because a draft never routes', () => {
    const routes = projectEnglishRoutes({
      entries: [entry()],
      documents: [blogDocument({ id: 'en/orphan.mdx', data: { draft: true } })],
    });

    expect(routes[0]?.document).toBeNull();
  });

  it('rejects two documents claiming one route', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry()],
        documents: [blogDocument(), blogDocument({ id: 'example.mdx', data: { lang: 'en' } })],
      }));

    expect(issues).toEqual(['duplicate document for /example/: "en/example.mdx", "example.mdx"']);
  });

  it('rejects a document whose language contradicts its stored locale', () => {
    const issues = issuesFor(() =>
      projectBlogRoutes({
        entries: [entry(), koreanEntry()],
        documents: [blogDocument({ id: 'ko/example.mdx', data: { lang: 'en' } })],
      }));

    expect(issues).toEqual([
      'document 0 (ko/example.mdx): lang "en" does not match stored locale "ko"',
    ]);
  });

  it('rejects a document whose translation key contradicts its slug', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry()],
        documents: [blogDocument({ data: { translationKey: 'other-key' } })],
      }));

    expect(issues).toEqual([
      'document 0 (en/example.mdx): translationKey "other-key" does not match slug "example"',
    ]);
  });

  it('rejects a document id that is not a routable slug', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({ entries: [entry()], documents: [blogDocument({ id: 'en/Example.mdx' })] }));

    expect(issues).toEqual([
      'document 0 (en/Example.mdx): slug "Example" must be lowercase kebab-case with no path '
        + 'separator, dot segment, query, fragment or percent-encoding',
    ]);
  });

  it('reports every independent defect of one document in one pass', () => {
    const issues = issuesFor(() =>
      projectBlogRoutes({
        entries: [entry(), koreanEntry()],
        documents: [
          blogDocument({ id: 'ko/example.mdx', data: { lang: 'en', translationKey: 'other-key' } }),
        ],
      }));

    expect(issues).toEqual([
      'document 0 (ko/example.mdx): lang "en" does not match stored locale "ko"',
      'document 0 (ko/example.mdx): translationKey "other-key" does not match slug "example"',
    ]);
  });

  it('stops at an unreadable lang, because the stored locale has nothing to compare to', () => {
    const issues = issuesFor(() =>
      projectBlogRoutes({
        entries: [entry(), koreanEntry()],
        documents: [blogDocument({ id: 'ko/example.mdx', data: { lang: 'jp' } })],
      }));

    expect(issues).toEqual(['document 0 (ko/example.mdx): lang "jp" must be one of en, ko']);
  });

  it.each([
    'en/nested/example.mdx',
    'jp/example.mdx',
    'en/example',
    'en/example.markdown',
    'en/example.mdoc',
    'en/example.txt',
    'en/example.MDX',
    'en/example.mdx?draft=1',
    'en/example.mdx#top',
    'en/.mdx',
  ])('rejects the unreadable document id %j', (id) => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({ entries: [entry()], documents: [blogDocument({ id })] }));

    expect(issues).toEqual([
      `document 0 (${id}): id must be "<slug>", "en/<slug>" or "ko/<slug>" `
        + 'followed by one of .md, .mdx',
    ]);
  });

  it('rejects a double extension, because only one extension is dropped', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry()],
        documents: [blogDocument({ id: 'en/example.mdx.mdx' })],
      }));

    expect(issues).toEqual([
      'document 0 (en/example.mdx.mdx): slug "example.mdx" must be lowercase kebab-case with no '
        + 'path separator, dot segment, query, fragment or percent-encoding',
    ]);
  });

  it('rejects a dot segment left behind by the extension', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({ entries: [entry()], documents: [blogDocument({ id: 'en/...mdx' })] }));

    expect(issues).toEqual([
      'document 0 (en/...mdx): slug ".." must be lowercase kebab-case with no path separator, '
        + 'dot segment, query, fragment or percent-encoding',
    ]);
  });

  it('rejects a document that would occupy the reserved Korean prefix', () => {
    const issues = issuesFor(() =>
      projectKoreanRoutes({
        entries: [koreanEntry()],
        documents: [blogDocument({ id: 'ko/ko.mdx', data: { lang: 'ko' } })],
      }));

    expect(issues).toEqual([
      'document 0 (ko/ko.mdx): slug "ko" is reserved for the Korean route prefix',
    ]);
  });

  it('rejects a document whose declared language is not a blog locale', () => {
    const issues = issuesFor(() =>
      projectEnglishRoutes({
        entries: [entry()],
        documents: [blogDocument({ id: 'example.mdx', data: { lang: 'jp' } })],
      }));

    expect(issues).toEqual(['document 0 (example.mdx): lang "jp" must be one of en, ko']);
  });
});

describe('the reviewed migration inventory', () => {
  const inventoryPath = fileURLToPath(
    new URL('../../../data/content-migration.json', import.meta.url),
  );
  const { entries } = JSON.parse(readFileSync(inventoryPath, 'utf8')) as {
    entries: BlogInventoryEntry[];
  };
  const projection = projectBlogRoutes({ entries });

  it('plans the 30 English and 19 Korean targets the review approved', () => {
    expect(projection.en).toHaveLength(30);
    expect(projection.ko).toHaveLength(19);
  });

  it('plans 19 complete bilingual topics', () => {
    expect(projection.en.filter(route => route.plannedPair.ko).length).toBe(19);
    expect(projection.ko.every(route => route.plannedPair.en !== undefined)).toBe(true);
  });

  it('plans every target before any document is copied', () => {
    const planned = [...projection.en, ...projection.ko];

    expect(planned.every(route => route.document === null)).toBe(true);
    expect(planned.every(route => route.pair.en === undefined && route.pair.ko === undefined))
      .toBe(true);
  });

  it('plans the six merge-only Claude Code guides with every supporting source', () => {
    const guides = projection.en
      .filter(route => route.slug.startsWith('claude-code-'))
      .map(route => [route.pathname, route.sources.length]);

    expect(guides).toEqual([
      ['/claude-code-comparison-guide/', 4],
      ['/claude-code-context-model-cost-guide/', 12],
      ['/claude-code-git-parallel-workflows/', 7],
      ['/claude-code-hooks-mcp-automation/', 7],
      ['/claude-code-permissions-security-guide/', 3],
      ['/claude-code-setup-guide/', 9],
    ]);
  });

  it('gives every planned route a unique pathname', () => {
    const pathnames = [...projection.en, ...projection.ko].map(route => route.pathname);

    expect(new Set(pathnames).size).toBe(pathnames.length);
  });
});
