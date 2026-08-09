/**
 * The release gate, proved twice: against a rendered tree this file controls,
 * so every rejection is demonstrated rather than asserted, and against the site
 * this repository actually builds, so the gate is known to pass on real output.
 *
 * The real-output half runs its own isolated build into a scratch directory
 * under `node_modules`, for the same reason `renderedBoundary.test.ts` does: a
 * checked-out repository has no `dist`, and a stale one would prove nothing.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APPROVED_ARTICLE_ROUTES } from '@/lib/__tests__/approvedContent';
import { HOME_PAGE, TRUST_PAGES } from '@/lib/publisher';
import {
  PRODUCTION_ORIGIN,
  generateSitemap,
  readRenderedPages,
  readSitemapEntries,
} from '../generate-sitemap.mjs';
import {
  MAX_FILES,
  MAX_FILE_BYTES,
  REQUIRED_OUTPUT_FILES,
  inspectDist,
  verifyDist,
} from '../verify-dist.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const verifyCli = join(repositoryRoot, 'scripts', 'verify-dist.mjs');

/** Inside `node_modules`, so the scratch output can never be staged. */
const builtSite = join(repositoryRoot, 'node_modules/.astro-release-gate');

const temporaryDirectories: string[] = [];

afterAll(() => {
  for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true });
});

interface PageOptions {
  title?: string;
  description?: string | null;
  canonical?: string | null;
  ogUrl?: string;
  lang?: string;
  /** `[hreflang, href]` pairs; defaults to the reciprocal pair for the route. */
  alternates?: readonly (readonly [string, string])[];
  jsonLd?: readonly unknown[] | string;
  /**
   * The RSS autodiscovery links to render. Defaults to the one the route's
   * locale must advertise; an explicit list drives the missing, wrong-locale,
   * off-origin and duplicate cases.
   */
  feeds?: readonly (readonly [string, string])[];
  /** Extra markup appended to the body, for link and asset cases. */
  body?: string;
}

/** The date every fixture article renders, and therefore is dated by. */
const ARTICLE_MODIFIED = '2026-03-04T00:00:00.000Z';

function articleJsonLd(url: string, locale: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: 'Example',
    description: 'An example article.',
    url,
    mainEntityOfPage: url,
    inLanguage: locale,
    datePublished: '2026-01-02T00:00:00.000Z',
    dateModified: ARTICLE_MODIFIED,
    author: { '@type': 'Organization', name: 'Restato Labs' },
    publisher: { '@type': 'Organization', name: 'Restato Labs' },
  };
}

/** One rendered page, shaped exactly as `BaseLayout.astro` emits one. */
function pageHtml(route: string, options: PageOptions = {}): string {
  const locale = options.lang ?? (route.startsWith('/ko/') || route === '/ko/' ? 'ko' : 'en');
  const production = `${PRODUCTION_ORIGIN}${route}`;
  const canonical = options.canonical === undefined ? production : options.canonical;
  const twin = route.startsWith('/ko/') ? route.replace(/^\/ko/u, '') || '/' : `/ko${route}`;
  const alternates = options.alternates ?? [
    ['en', `${PRODUCTION_ORIGIN}${route.startsWith('/ko/') ? twin : route}`],
    ['ko', `${PRODUCTION_ORIGIN}${route.startsWith('/ko/') ? route : twin}`],
    ['x-default', `${PRODUCTION_ORIGIN}${route.startsWith('/ko/') ? twin : route}`],
  ];
  const description = options.description === undefined ? 'An example page.' : options.description;
  const documents = typeof options.jsonLd === 'string'
    ? [options.jsonLd]
    : (options.jsonLd ?? [articleJsonLd(production, locale)]).map(value => JSON.stringify(value));

  const feeds = options.feeds ?? [[
    locale === 'ko' ? `${PRODUCTION_ORIGIN}/ko/rss.xml` : `${PRODUCTION_ORIGIN}/rss.xml`,
    locale === 'ko' ? 'Restato Labs (한국어)' : 'Restato Labs',
  ]];

  return [
    `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8">`,
    `<title>${options.title ?? 'Example'}</title>`,
    description === null ? '' : `<meta name="description" content="${description}">`,
    canonical === null ? '' : `<link rel="canonical" href="${canonical}">`,
    ...alternates.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`),
    ...feeds.map(([href, title]) =>
      `<link rel="alternate" type="application/rss+xml" title="${title}" href="${href}">`),
    `<meta property="og:url" content="${options.ogUrl ?? canonical ?? ''}">`,
    ...documents.map(text => `<script type="application/ld+json">${text}</script>`),
    '<link rel="stylesheet" href="/_astro/site.css">',
    '</head><body><h1>Example</h1>',
    `<a href="/">Home</a><a href="/ko/" hreflang="ko">한국어</a>`,
    '<a href="#main">Skip</a><a href="mailto:restatolabs@gmail.com">Mail</a>',
    '<a href="https://astro.build/">Astro</a>',
    options.body ?? '',
    '</body></html>',
  ].join('');
}

function feedXml(locale: 'en' | 'ko', links: readonly string[]): string {
  const home = locale === 'ko' ? `${PRODUCTION_ORIGIN}/ko/` : `${PRODUCTION_ORIGIN}/`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    '<title>Restato Labs</title><description>Reviewed engineering notes.</description>',
    `<link>${home}</link>`,
    ...links.map(link =>
      `<item><title>Example</title><link>${link}</link>`
      + `<guid isPermaLink="true">${link}</guid></item>`),
    '</channel></rss>',
  ].join('');
}

const ROBOTS_TXT = `User-agent: *\nAllow: /\n\nSitemap: ${PRODUCTION_ORIGIN}/sitemap.xml\n`;

const LLMS_TXT = [
  '# Restato Labs',
  '',
  '> Reviewed software engineering articles in English and Korean.',
  '',
  '## Start here',
  '',
  `- [English home](${PRODUCTION_ORIGIN}/)`,
  `- [Korean home](${PRODUCTION_ORIGIN}/ko/)`,
  `- [Example](${PRODUCTION_ORIGIN}/example/)`,
  '',
  '## Feeds',
  '',
  `- [English feed](${PRODUCTION_ORIGIN}/rss.xml)`,
  `- [Korean feed](${PRODUCTION_ORIGIN}/ko/rss.xml)`,
  `- [Sitemap](${PRODUCTION_ORIGIN}/sitemap.xml)`,
  '',
].join('\n');

function writeFixture(files: Record<string, string | Buffer>): string {
  const directory = mkdtempSync(join(tmpdir(), 'restato-dist-'));
  temporaryDirectories.push(directory);
  writeInto(directory, files);

  return directory;
}

function writeInto(directory: string, files: Record<string, string | Buffer>): void {
  for (const [relativePath, contents] of Object.entries(files)) {
    const path = join(directory, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
}

/**
 * A complete, valid rendered site: both homes, one article in both languages,
 * the crawler directives, both feeds and a generated sitemap.
 */
function validSite(overrides: Record<string, string | Buffer> = {}): string {
  const directory = writeFixture({
    'index.html': pageHtml('/', { jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'Restato Labs', url: `${PRODUCTION_ORIGIN}/` }] }),
    'ko/index.html': pageHtml('/ko/', { jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'Restato Labs', url: `${PRODUCTION_ORIGIN}/ko/` }] }),
    'example/index.html': pageHtml('/example/'),
    'ko/example/index.html': pageHtml('/ko/example/'),
    '_astro/site.css': 'body{color:#111}',
    'robots.txt': ROBOTS_TXT,
    'llms.txt': LLMS_TXT,
    'rss.xml': feedXml('en', [`${PRODUCTION_ORIGIN}/example/`]),
    'ko/rss.xml': feedXml('ko', [`${PRODUCTION_ORIGIN}/ko/example/`]),
  });

  generateSitemap(directory);
  writeInto(directory, overrides);

  return directory;
}

/** The gate's verdict on a site, as a single searchable string. */
function issuesOf(directory: string): string {
  return inspectDist(directory).issues.join('\n');
}

describe('release gate against a controlled rendered tree', () => {
  it('accepts a complete, well-formed site', () => {
    const report = inspectDist(validSite());

    expect(report.issues).toEqual([]);
    expect(report.summary.pages).toBe(4);
    expect(report.summary.indexable).toBe(4);
    expect(report.summary.sitemapUrls).toBe(4);
    expect(report.summary.feedItems).toEqual({ '/rss.xml': 1, '/ko/rss.xml': 1 });
  });

  it('rejects a route outside /<slug>/ and /ko/<slug>/', () => {
    const forbidden = [
      'tag/astro/index.html',
      'tools/index.html',
      'blog/example/index.html',
      'ko/blog/example/index.html',
      'a/b/c/index.html',
      'Example/index.html',
      'ko/ko/index.html',
    ];

    for (const file of forbidden) {
      const route = `/${file.slice(0, -'index.html'.length)}`;
      const issues = issuesOf(validSite({ [file]: pageHtml(route) }));

      expect(issues).toContain(route);
    }

    // And the assertion the brief states directly: nothing forbidden survives.
    const forbiddenRoutesInDist = inspectDist(validSite()).summary.forbiddenRoutes;
    expect(forbiddenRoutesInDist).toEqual([]);
  });

  it('rejects a page that references an application route or a tag archive', () => {
    const issues = issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { body: '<a href="/tag/astro/">astro</a>' }),
    }));

    expect(issues).toContain('/tag/astro/');
  });

  it('rejects missing or duplicated page metadata', () => {
    expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { description: null }) })))
      .toMatch(/description/u);
    expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { title: '' }) })))
      .toMatch(/title/u);
    expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { lang: 'ko' }) })))
      .toMatch(/lang/u);
  });

  it('rejects a canonical or og:url that is not the production URL of the page', () => {
    const wrong = [
      'https://restato.github.io/example/',
      'https://restatolabs-blog.pages.dev/example/',
      'http://localhost:4321/example/',
      `${PRODUCTION_ORIGIN}/other/`,
    ];

    for (const canonical of wrong) {
      expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { canonical }) })))
        .not.toBe('');
    }

    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { ogUrl: `${PRODUCTION_ORIGIN}/other/` }),
    }))).toMatch(/og:url/u);
  });

  it('rejects unparseable or misattributed structured data', () => {
    expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { jsonLd: '{oops' }) })))
      .toMatch(/ld\+json|structured data/u);

    expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { jsonLd: [] }) })))
      .toMatch(/structured data/u);

    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [{ ...articleJsonLd(`${PRODUCTION_ORIGIN}/example/`, 'en'), publisher: { name: 'Someone Else' } }],
      }),
    }))).toMatch(/Someone Else|publisher/u);

    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [articleJsonLd(`${PRODUCTION_ORIGIN}/other/`, 'en')],
      }),
    }))).toMatch(/BlogPosting/u);
  });

  it('rejects a one-way, off-origin or self-omitting alternate', () => {
    // The Korean twin no longer names the English page: the pair is one-way.
    expect(issuesOf(validSite({
      'ko/example/index.html': pageHtml('/ko/example/', {
        alternates: [['ko', `${PRODUCTION_ORIGIN}/ko/example/`]],
      }),
    }))).toMatch(/reciprocate/u);

    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        alternates: [
          ['en', `${PRODUCTION_ORIGIN}/example/`],
          ['ko', 'https://restatolabs-blog.pages.dev/ko/example/'],
        ],
      }),
    }))).toContain('pages.dev');

    // An alternate set that never names the page it is on.
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        alternates: [['ko', `${PRODUCTION_ORIGIN}/ko/example/`]],
      }),
    }))).not.toBe('');

    // An alternate addressing a page that was never built.
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        alternates: [
          ['en', `${PRODUCTION_ORIGIN}/example/`],
          ['ko', `${PRODUCTION_ORIGIN}/ko/missing/`],
        ],
      }),
    }))).toContain('/ko/missing/');
  });

  it('rejects an internal link or asset that resolves to nothing', () => {
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { body: '<a href="/never-built/">gone</a>' }),
    }))).toContain('/never-built/');

    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { body: '<img src="/images/missing.png">' }),
    }))).toContain('/images/missing.png');

    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { body: '<a href="../elsewhere/">up</a>' }),
    }))).toContain('../elsewhere/');
  });

  it('rejects a file over 25 MiB and a tree over 20,000 files', () => {
    expect(MAX_FILE_BYTES).toBe(25 * 1024 * 1024);
    expect(MAX_FILES).toBe(20_000);

    expect(issuesOf(validSite({ '_astro/huge.bin': Buffer.alloc(MAX_FILE_BYTES + 1) })))
      .toMatch(/25 MiB|_astro\/huge\.bin/u);

    const crowded = validSite();
    const filler: Record<string, string> = {};
    for (let index = 0; index <= MAX_FILES; index += 1) filler[`_astro/f${index}.txt`] = '';
    writeInto(crowded, filler);

    expect(issuesOf(crowded)).toMatch(/20,?000|file count/u);
  });

  it('rejects a forbidden application asset', () => {
    for (const file of ['models/u2net.onnx', 'assets/resume.pdf']) {
      expect(issuesOf(validSite({ [file]: 'x' }))).toContain(file);
    }
  });

  it('rejects a missing discovery file', () => {
    expect(REQUIRED_OUTPUT_FILES).toEqual(['robots.txt', 'llms.txt', 'sitemap.xml', 'rss.xml', 'ko/rss.xml']);

    for (const required of REQUIRED_OUTPUT_FILES) {
      const directory = validSite();
      rmSync(join(directory, required));

      expect(issuesOf(directory)).toContain(required);
    }
  });

  it('rejects a robots.txt that names any sitemap but the canonical one', () => {
    expect(issuesOf(validSite({
      'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: https://restato.github.io/sitemap.xml\n`,
    }))).toContain('restato.github.io');

    expect(issuesOf(validSite({ 'robots.txt': 'User-agent: *\nAllow: /\n' })))
      .toMatch(/Sitemap/u);
  });

  it('rejects an llms.txt that leaks a private path, a preview host or an address', () => {
    const leaks = [
      `${LLMS_TXT}\n- [Preview](https://restatolabs-blog.pages.dev/)\n`,
      `${LLMS_TXT}\n- [Old](https://restato.github.io/blog/example/)\n`,
      `${LLMS_TXT}\n- [Tags](${PRODUCTION_ORIGIN}/tag/astro/)\n`,
      `${LLMS_TXT}\nContact ops at oncall@example.com.\n`,
      `${LLMS_TXT}\nCLOUDFLARE_API_TOKEN=abcdef\n`,
      `${LLMS_TXT}\n- [Draft](${PRODUCTION_ORIGIN}/never-built/)\n`,
    ];

    for (const contents of leaks) {
      expect(issuesOf(validSite({ 'llms.txt': contents }))).not.toBe('');
    }
  });

  it('rejects a feed that publishes a relative, off-origin or cross-locale link', () => {
    expect(issuesOf(validSite({ 'rss.xml': feedXml('en', ['/example/']) })))
      .toMatch(/rss\.xml/u);

    expect(issuesOf(validSite({ 'rss.xml': feedXml('en', ['https://restato.github.io/example/']) })))
      .toContain('restato.github.io');

    expect(issuesOf(validSite({ 'rss.xml': feedXml('en', [`${PRODUCTION_ORIGIN}/ko/example/`]) })))
      .toContain('/ko/example/');

    expect(issuesOf(validSite({ 'ko/rss.xml': feedXml('ko', [`${PRODUCTION_ORIGIN}/example/`]) })))
      .toContain('/example/');

    expect(issuesOf(validSite({ 'rss.xml': feedXml('en', [`${PRODUCTION_ORIGIN}/never-built/`]) })))
      .toContain('/never-built/');
  });

  it('requires exactly one on-origin RSS autodiscovery link per locale', () => {
    const koreanFeed = `${PRODUCTION_ORIGIN}/ko/rss.xml`;
    const englishFeed = `${PRODUCTION_ORIGIN}/rss.xml`;

    // Missing entirely.
    expect(issuesOf(validSite({ 'example/index.html': pageHtml('/example/', { feeds: [] }) })))
      .toMatch(/0 RSS autodiscovery links/u);

    // The other locale's feed.
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { feeds: [[koreanFeed, 'Restato Labs']] }),
    }))).toContain('/ko/rss.xml');

    expect(issuesOf(validSite({
      'ko/example/index.html': pageHtml('/ko/example/', { feeds: [[englishFeed, 'Restato Labs']] }),
    }))).toContain('/rss.xml');

    // Off-origin.
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        feeds: [['https://restatolabs-blog.pages.dev/rss.xml', 'Restato Labs']],
      }),
    }))).toContain('pages.dev');

    // Duplicated.
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', {
        feeds: [[englishFeed, 'Restato Labs'], [englishFeed, 'Restato Labs']],
      }),
    }))).toMatch(/2 RSS/u);

    // Untitled, so a reader's feed client would show a bare URL.
    expect(issuesOf(validSite({
      'example/index.html': pageHtml('/example/', { feeds: [[englishFeed, '']] }),
    }))).toMatch(/title/u);
  });

  it('rejects a sitemap whose lastmod disagrees with the page or is unusable', () => {
    const sitemapWith = (lastmod: string | null) => [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      `  <url><loc>${PRODUCTION_ORIGIN}/</loc></url>`,
      `  <url><loc>${PRODUCTION_ORIGIN}/example/</loc>`
      + `${lastmod === null ? '' : `<lastmod>${lastmod}</lastmod>`}</url>`,
      `  <url><loc>${PRODUCTION_ORIGIN}/ko/</loc></url>`,
      `  <url><loc>${PRODUCTION_ORIGIN}/ko/example/</loc><lastmod>${ARTICLE_MODIFIED}</lastmod></url>`,
      '</urlset>',
      '',
    ].join('\n');

    // A date the page does not render.
    expect(issuesOf(validSite({ 'sitemap.xml': sitemapWith('2020-01-01T00:00:00.000Z') })))
      .toMatch(/dates \S+\/example\/ "2020-01-01T00:00:00\.000Z", but the page renders/u);

    // Dropped, though the page renders an authoritative one.
    expect(issuesOf(validSite({ 'sitemap.xml': sitemapWith(null) })))
      .toMatch(/dates \S+\/example\/ null, but the page renders/u);

    // Present but not a W3C datetime.
    expect(issuesOf(validSite({ 'sitemap.xml': sitemapWith('4 March 2026') })))
      .toMatch(/W3C datetime/u);

    // Two of them in one url element.
    expect(issuesOf(validSite({
      'sitemap.xml': sitemapWith(`${ARTICLE_MODIFIED}</lastmod><lastmod>${ARTICLE_MODIFIED}`),
    }))).toMatch(/declares 2 lastmod values/u);

    // And the generated document is accepted, so the rule is not vacuous.
    expect(issuesOf(validSite({ 'sitemap.xml': sitemapWith(ARTICLE_MODIFIED) }))).toBe('');
  });

  it('requires exactly one non-empty loc in every url block', () => {
    /** The correct document, with one `<url>` block swapped for a broken one. */
    const sitemapWithBlock = (block: string) => [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      `  <url><loc>${PRODUCTION_ORIGIN}/</loc></url>`,
      `  ${block}`,
      `  <url><loc>${PRODUCTION_ORIGIN}/ko/</loc></url>`,
      `  <url><loc>${PRODUCTION_ORIGIN}/ko/example/</loc><lastmod>${ARTICLE_MODIFIED}</lastmod></url>`,
      '</urlset>',
      '',
    ].join('\n');

    const correct = `<url><loc>${PRODUCTION_ORIGIN}/example/</loc>`
      + `<lastmod>${ARTICLE_MODIFIED}</lastmod></url>`;

    // The rule is not vacuous: the well-formed block passes.
    expect(issuesOf(validSite({ 'sitemap.xml': sitemapWithBlock(correct) }))).toBe('');

    // A second loc smuggled into one block. Reading only the first would let an
    // address the site never published ride along inside a valid-looking entry.
    expect(issuesOf(validSite({
      'sitemap.xml': sitemapWithBlock(
        `<url><loc>${PRODUCTION_ORIGIN}/example/</loc><loc>https://restato.github.io/example/</loc>`
        + `<lastmod>${ARTICLE_MODIFIED}</lastmod></url>`,
      ),
    }))).toMatch(/2 loc elements/u);

    // No loc at all.
    expect(issuesOf(validSite({
      'sitemap.xml': sitemapWithBlock(`<url><lastmod>${ARTICLE_MODIFIED}</lastmod></url>`),
    }))).toMatch(/0 loc elements/u);

    // Present but empty.
    expect(issuesOf(validSite({
      'sitemap.xml': sitemapWithBlock(`<url><loc></loc><lastmod>${ARTICLE_MODIFIED}</lastmod></url>`),
    }))).toMatch(/empty loc/u);

    // Whitespace only, which is empty once trimmed.
    expect(issuesOf(validSite({
      'sitemap.xml': sitemapWithBlock('<url><loc>   </loc></url>'),
    }))).toMatch(/empty loc/u);
  });

  it('rejects a sitemap that disagrees with the rendered pages', () => {
    const extra = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      `  <url><loc>${PRODUCTION_ORIGIN}/</loc></url>`,
      `  <url><loc>${PRODUCTION_ORIGIN}/tag/astro/</loc></url>`,
      '</urlset>',
      '',
    ].join('\n');

    expect(issuesOf(validSite({ 'sitemap.xml': extra }))).toContain('/tag/astro/');
  });

  it('throws and exits non-zero rather than reporting a defective site as clean', () => {
    const directory = validSite({ 'example/index.html': pageHtml('/example/', { canonical: null }) });

    expect(() => verifyDist(directory)).toThrow(/example/u);

    const failed = spawnSync(process.execPath, [verifyCli, directory], { encoding: 'utf8' });
    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toContain('/example/');

    const passed = spawnSync(process.execPath, [verifyCli, validSite()], { encoding: 'utf8' });
    expect(passed.status).toBe(0);
  });
});

describe('release gate against the site this repository builds', () => {
  beforeAll(() => {
    rmSync(builtSite, { recursive: true, force: true });
    execFileSync(
      process.execPath,
      [join(repositoryRoot, 'node_modules/astro/astro.js'), 'build', '--outDir', builtSite],
      { cwd: repositoryRoot, encoding: 'utf8', stdio: 'pipe' },
    );
    generateSitemap(builtSite);
  }, 180_000);

  afterAll(() => {
    rmSync(builtSite, { recursive: true, force: true });
  });

  it('passes the release gate on real output', () => {
    expect(inspectDist(builtSite).issues).toEqual([]);
  });

  it('publishes exactly the declared static pages and approved articles', () => {
    const staticRoutes = [HOME_PAGE, ...TRUST_PAGES].flatMap(page => [page.en, page.ko]);
    const { summary } = inspectDist(builtSite);

    expect(summary.pages).toBe(staticRoutes.length + APPROVED_ARTICLE_ROUTES.length);
    expect(summary.indexable).toBe(summary.pages);
    expect(summary.sitemapUrls).toBe(summary.pages);
    expect(summary.forbiddenRoutes).toEqual([]);
  });

  it('publishes one feed per locale, carrying every approved article of that locale', () => {
    const { summary } = inspectDist(builtSite);
    const byLocale = (locale: string) =>
      APPROVED_ARTICLE_ROUTES.filter(route => route.locale === locale).length;

    expect(summary.feedItems).toEqual({
      '/rss.xml': byLocale('en'),
      '/ko/rss.xml': byLocale('ko'),
    });

    const feed = readFileSync(join(builtSite, 'rss.xml'), 'utf8');
    expect(feed).toContain(`<link>${PRODUCTION_ORIGIN}/</link>`);
    expect(feed).not.toContain(`${PRODUCTION_ORIGIN}/ko/`);
  });

  it('advertises its locale feed for autodiscovery on every rendered page', () => {
    const pages = readRenderedPages(builtSite);
    const discovery = /<link rel="alternate" type="application\/rss\+xml" title="([^"]*)" href="([^"]*)"/gu;

    const offenders = pages.flatMap((page) => {
      const found = [...page.html.matchAll(discovery)];
      const korean = page.route === '/ko/' || page.route.startsWith('/ko/');
      const expected = `${PRODUCTION_ORIGIN}${korean ? '/ko/rss.xml' : '/rss.xml'}`;

      if (found.length !== 1) return [`${page.route}: ${found.length} feed links`];
      if (found[0][2] !== expected) return [`${page.route}: ${found[0][2]} != ${expected}`];

      return found[0][1].trim() === '' ? [`${page.route}: untitled feed link`] : [];
    });

    expect(offenders).toEqual([]);
    expect(pages).toHaveLength(APPROVED_ARTICLE_ROUTES.length + 14);
  });

  it('dates every article in the sitemap by the date its BlogPosting renders', () => {
    const entries = readSitemapEntries(readFileSync(join(builtSite, 'sitemap.xml'), 'utf8'));
    const byLoc = new Map(entries.map(entry => [entry.loc, entry.lastmod]));

    // Every approved article is dated, and by the value the page itself renders
    // rather than by anything this test knows independently.
    const undated = APPROVED_ARTICLE_ROUTES
      .map(route => `${PRODUCTION_ORIGIN}${route.pathname}`)
      .filter(loc => byLoc.get(loc) === null || byLoc.get(loc) === undefined);

    expect(undated).toEqual([]);

    for (const page of readRenderedPages(builtSite)) {
      const rendered = /"dateModified":"([^"]+)"/u.exec(page.html)?.[1] ?? null;
      expect(byLoc.get(`${PRODUCTION_ORIGIN}${page.route}`) ?? null).toBe(rendered);
    }

    // The static pages render no BlogPosting, so nothing dates them.
    expect(byLoc.get(`${PRODUCTION_ORIGIN}/`)).toBeNull();
    expect(byLoc.get(`${PRODUCTION_ORIGIN}/about/`)).toBeNull();
  });
});
