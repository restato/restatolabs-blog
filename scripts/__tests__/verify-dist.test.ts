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
  readDeploymentCommit,
  readVendorExpectation,
  verifyDist,
} from '../verify-dist.mjs';
import { GOOGLE_TAG_ORIGIN, getAnalyticsConfig } from '@/lib/runtimeEnvironment';
import { ADSENSE_LOADER_ORIGIN, getArticleAdSlots } from '@/lib/adConfig';

/** Fixture vendor values. No live account exists, so none of these is real. */
const GA_ID = 'G-ABCD123456';
const AD_CLIENT = 'ca-pub-1234567890123456';
const SLOT_IN = '1234567890';
const SLOT_AFTER = '9876543210';
const TAG_URL = `${GOOGLE_TAG_ORIGIN}/gtag/js?id=${GA_ID}`;
const AD_LOADER_URL = `${ADSENSE_LOADER_ORIGIN}/pagead/js/adsbygoogle.js?client=${AD_CLIENT}`;

/** The analytics loader exactly as `Analytics.astro` renders it. */
function analyticsScript(options: { id?: string; tagUrl?: string } = {}): string {
  const id = options.id ?? GA_ID;

  return '<script>(function(){'
    + `const measurementId = "${id}"; const tagUrl = "${options.tagUrl ?? TAG_URL}";`
    + " var STORAGE_KEY = 'restatolabs.analytics-consent'; var loaded = false;"
    + ' function isGranted(){ return document.documentElement.dataset.analyticsConsent === "granted"; }'
    + ' function load(){ if (loaded) return; loaded = true; window.dataLayer = window.dataLayer || [];'
    + ' function gtag(){ window.dataLayer.push(arguments); }'
    + ` gtag('js', new Date()); gtag('config', measurementId);`
    + ' var tag = document.createElement("script"); tag.src = tagUrl; document.head.appendChild(tag); }'
    + " if (isGranted()) load(); document.addEventListener('analyticsconsentchange', function(e){"
    + " if (e.detail && e.detail.analyticsConsent === 'granted') load(); });"
    + '})();</script>';
}

/** One ad unit exactly as `AdSlot.astro` renders it. */
function adUnit(placement: string, client = AD_CLIENT, slot = SLOT_IN): string {
  return `<aside class="ad-slot" data-ad-placement="${placement}" aria-label="Advertisement">`
    + '<p class="ad-slot__label">Advertisement</p>'
    + `<ins class="adsbygoogle" style="display:block" data-ad-client="${client}" data-ad-slot="${slot}"`
    + ' data-ad-format="auto" data-full-width-responsive="true"></ins>'
    + '<script>(window.adsbygoogle = window.adsbygoogle || []).push({});</script>'
    + '</aside>';
}

/** The AdSense loader exactly as `BlogArticle.astro` renders it. */
function adLoader(url = AD_LOADER_URL): string {
  return `<script async data-ad-loader src="${url}" crossorigin="anonymous"></script>`;
}

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const verifyCli = join(repositoryRoot, 'scripts', 'verify-dist.mjs');

/**
 * Controlled fixtures model an unconfigured build, even when the test runner
 * itself is executing inside a production deployment environment.
 */
const FIXTURE_GATE_OPTIONS = { deploymentCommit: null } as const;
const FIXTURE_PROCESS_ENV = {
  ...process.env,
  PUBLIC_SITE_ENV: 'test',
  CF_PAGES_COMMIT_SHA: '',
  PUBLIC_DEPLOYMENT_COMMIT: '',
};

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
    '404.html': '<!doctype html><html lang="en"><head><title>Page not found</title><meta name="robots" content="noindex"><link rel="canonical" href="https://blog.restatolabs.com/404.html"></head><body><main><h1>Page not found</h1><a href="/">Home</a></main></body></html>',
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
  return inspectDist(directory, FIXTURE_GATE_OPTIONS).issues.join('\n');
}

describe('release gate against a controlled rendered tree', () => {
  it('accepts a complete, well-formed site', () => {
    const report = inspectDist(validSite(), FIXTURE_GATE_OPTIONS);

    expect(report.issues).toEqual([]);
    expect(report.summary.pages).toBe(4);
    expect(report.summary.indexable).toBe(4);
    expect(report.summary.sitemapUrls).toBe(4);
    expect(report.summary.feedItems).toEqual({ '/rss.xml': 1, '/ko/rss.xml': 1 });
    expect(readRenderedPages(validSite()).map(page => page.route)).not.toContain('/404.html');
  });

  it('requires a noindex Cloudflare Pages error document outside the published-page inventory', () => {
    expect(issuesOf(validSite({ '404.html': '' }))).toMatch(/404\.html.*noindex/iu);
    expect(issuesOf(validSite({
      '404.html': '<!doctype html><html lang="en"><head><title>Page not found</title></head><body><h1>Page not found</h1></body></html>',
    }))).toMatch(/404\.html.*noindex/iu);

    const report = inspectDist(validSite(), FIXTURE_GATE_OPTIONS);
    expect(report.summary.pages).toBe(4);
    expect(report.summary.sitemapUrls).toBe(4);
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
    const forbiddenRoutesInDist = inspectDist(validSite(), FIXTURE_GATE_OPTIONS).summary.forbiddenRoutes;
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
    // Writing a 25 MiB file and 20,001 filler files exceeds the default budget
    // whenever the machine is busy, which on a full `verify` run it is.
  }, 60_000);

  it('rejects a forbidden application asset', () => {
    for (const file of ['models/u2net.onnx', 'assets/resume.pdf']) {
      expect(issuesOf(validSite({ [file]: 'x' }))).toContain(file);
    }
  });

  it('rejects a missing discovery file', () => {
    expect(REQUIRED_OUTPUT_FILES).toEqual(['404.html', 'robots.txt', 'llms.txt', 'sitemap.xml', 'rss.xml', 'ko/rss.xml']);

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

    expect(() => verifyDist(directory, FIXTURE_GATE_OPTIONS)).toThrow(/example/u);

    const failed = spawnSync(process.execPath, [verifyCli, directory], {
      encoding: 'utf8',
      env: FIXTURE_PROCESS_ENV,
    });
    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toContain('/example/');

    const passed = spawnSync(process.execPath, [verifyCli, validSite()], {
      encoding: 'utf8',
      env: FIXTURE_PROCESS_ENV,
    });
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


describe('vendor expectation', () => {
  const O = PRODUCTION_ORIGIN;

  /**
   * The gate cannot import the TypeScript parsers, so it restates their rules.
   * This table holds the two spellings together — including the values, not just
   * the booleans — so a build cannot render one thing while the gate expects
   * another.
   */
  const environments: Record<string, unknown>[] = [
    {},
    { PUBLIC_SITE_ENV: 'production' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: O, PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: `${O}/`, PUBLIC_GA_ID: 'G-ABCD123456' },
    // The drift this table exists for: an explicitly blank origin is a declared
    // value, not an absent one, and must not fall back to `Astro.site`.
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: '', PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: '   ', PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: `${O} `, PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: 'https://restatolabs-blog.pages.dev', PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: `${O}/preview/`, PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: null, PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'preview', PUBLIC_GA_ID: 'G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_GA_ID: 'UA-12345678-1' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_GA_ID: ' G-ABCD123456' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'true' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'true', PUBLIC_ADSENSE_CLIENT: AD_CLIENT },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'true', PUBLIC_ADSENSE_CLIENT: AD_CLIENT, PUBLIC_ADSENSE_SLOT_IN_BODY: SLOT_IN },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'true', PUBLIC_ADSENSE_CLIENT: AD_CLIENT, PUBLIC_ADSENSE_SLOT_IN_BODY: SLOT_IN, PUBLIC_ADSENSE_SLOT_AFTER_BODY: SLOT_AFTER },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_SITE_ORIGIN: '', PUBLIC_ADSENSE_ENABLED: 'true', PUBLIC_ADSENSE_CLIENT: AD_CLIENT, PUBLIC_ADSENSE_SLOT_IN_BODY: SLOT_IN },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'false', PUBLIC_ADSENSE_CLIENT: AD_CLIENT },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'true', PUBLIC_ADSENSE_CLIENT: 'ca-pub-123' },
    { PUBLIC_SITE_ENV: 'production', PUBLIC_ADSENSE_ENABLED: 'true', PUBLIC_ADSENSE_CLIENT: AD_CLIENT, PUBLIC_ADSENSE_SLOT_IN_BODY: '12a' },
  ];

  it('agrees with the parsers the build actually rendered from, values and all', () => {
    const disagreements = environments.flatMap((environment) => {
      const expectation = readVendorExpectation(environment);
      // `Astro.site` is the production origin, so a build that declares no
      // origin of its own resolves against that — exactly as the renderer does.
      const analytics = getAnalyticsConfig(environment, PRODUCTION_ORIGIN);
      const slots = getArticleAdSlots(environment, PRODUCTION_ORIGIN);

      const problems: string[] = [];
      const label = JSON.stringify(environment);

      if ((expectation.analytics === null) !== (analytics === null)) {
        problems.push(`${label}: analytics presence disagrees`);
      }
      if (analytics !== null && expectation.analytics?.measurementId !== analytics.measurementId) {
        problems.push(`${label}: measurement ID disagrees`);
      }
      if ((expectation.advertising === null) !== (slots.length === 0 && expectation.advertising === null ? false : slots.length === 0)) {
        // presence is compared through the slot map below instead
      }
      const expectedSlots = expectation.advertising?.slots ?? {};
      const renderedSlots = Object.fromEntries(slots.map(slot => [slot.placement, slot.slot]));
      if (JSON.stringify(expectedSlots) !== JSON.stringify(renderedSlots)) {
        problems.push(`${label}: slot map disagrees ${JSON.stringify(expectedSlots)} != ${JSON.stringify(renderedSlots)}`);
      }
      if (slots.length > 0 && expectation.advertising?.client !== slots[0].client) {
        problems.push(`${label}: client disagrees`);
      }

      return problems;
    });

    expect(disagreements).toEqual([]);
  });

  it('distinguishes a missing origin from an explicitly blank one', () => {
    const base = { PUBLIC_SITE_ENV: 'production', PUBLIC_GA_ID: 'G-ABCD123456' };

    // Missing: the renderer resolves against `Astro.site`, so analytics is real.
    expect(readVendorExpectation(base).analytics)
      .toEqual({ measurementId: 'G-ABCD123456', tagUrl: `${GOOGLE_TAG_ORIGIN}/gtag/js?id=G-ABCD123456` });

    // Declared but unusable: disabled, in every spelling.
    for (const declared of ['', ' ', '   ', '\n', 'blog.restatolabs.com', `${PRODUCTION_ORIGIN} `]) {
      expect(
        readVendorExpectation({ ...base, PUBLIC_SITE_ORIGIN: declared }).analytics,
        `origin ${JSON.stringify(declared)} must disable analytics`,
      ).toBeNull();
    }

    // A non-string declaration is not a declaration, so the fallback applies.
    expect(readVendorExpectation({ ...base, PUBLIC_SITE_ORIGIN: null }).analytics).not.toBeNull();
    expect(readVendorExpectation({ ...base, PUBLIC_SITE_ORIGIN: undefined }).analytics).not.toBeNull();
  });

  it('expects nothing at all from an unconfigured environment', () => {
    expect(readVendorExpectation({})).toEqual({ analytics: null, advertising: null });
  });

  it('carries the exact values the gate must then find in the output', () => {
    const expectation = readVendorExpectation({
      PUBLIC_SITE_ENV: 'production',
      PUBLIC_GA_ID: 'G-ABCD123456',
      PUBLIC_ADSENSE_ENABLED: 'true',
      PUBLIC_ADSENSE_CLIENT: AD_CLIENT,
      PUBLIC_ADSENSE_SLOT_IN_BODY: SLOT_IN,
      PUBLIC_ADSENSE_SLOT_AFTER_BODY: SLOT_AFTER,
    });

    expect(expectation.analytics).toEqual({
      measurementId: 'G-ABCD123456',
      tagUrl: `${GOOGLE_TAG_ORIGIN}/gtag/js?id=G-ABCD123456`,
    });
    expect(expectation.advertising).toEqual({
      client: AD_CLIENT,
      loaderUrl: `${ADSENSE_LOADER_ORIGIN}/pagead/js/adsbygoogle.js?client=${AD_CLIENT}`,
      slots: { 'in-body': SLOT_IN, 'after-body': SLOT_AFTER },
    });
  });
});


describe('release gate against configured vendor output', () => {
  const ANALYTICS_ON = { analytics: { measurementId: GA_ID, tagUrl: TAG_URL }, advertising: null };
  const ADS_ON = {
    analytics: null,
    advertising: {
      client: AD_CLIENT,
      loaderUrl: AD_LOADER_URL,
      slots: { 'in-body': SLOT_IN, 'after-body': SLOT_AFTER },
    },
  };
  const NOTHING = { analytics: null, advertising: null };

  const ALL_PAGES = ['index.html', 'ko/index.html', 'example/index.html', 'ko/example/index.html'];

  /** The valid site with markup appended to the pages named. */
  function siteWith(markup: Record<string, string>): string {
    const overrides: Record<string, string> = {};

    for (const [file, body] of Object.entries(markup)) {
      const route = `/${file.slice(0, -'index.html'.length)}`;
      const isArticle = route !== '/' && route !== '/ko/';
      overrides[file] = pageHtml(route, {
        body,
        ...(isArticle ? {} : { jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'Restato Labs', url: `${PRODUCTION_ORIGIN}${route}` }] }),
      });
    }

    return validSite(overrides);
  }

  /** Every page carries the analytics loader, as `BaseLayout.astro` guarantees. */
  function analyticsEverywhere(overrides: Record<string, string> = {}): Record<string, string> {
    return Object.fromEntries(ALL_PAGES.map(file => [file, overrides[file] ?? analyticsScript()]));
  }

  type Expectation = Parameters<typeof inspectDist>[1] extends { vendors?: infer V } | undefined
    ? V
    : never;

  function issuesFor(markup: Record<string, string>, vendors: Expectation): string {
    return inspectDist(siteWith(markup), {
      vendors,
      ...FIXTURE_GATE_OPTIONS,
    }).issues.join('\n');
  }

  describe('analytics', () => {
    it('accepts the exact consent-gated loader on every page', () => {
      expect(issuesFor(analyticsEverywhere(), ANALYTICS_ON)).toBe('');
    });

    it('rejects a page that carries no loader although one was configured', () => {
      const missing = analyticsEverywhere();
      missing['ko/example/index.html'] = '';

      expect(issuesFor(missing, ANALYTICS_ON)).toMatch(/\/ko\/example\/.*analytics loader/su);
    });

    it('rejects a duplicated inline loader on one page', () => {
      const twice = analyticsEverywhere();
      twice['example/index.html'] = `${analyticsScript()}${analyticsScript()}`;

      expect(issuesFor(twice, ANALYTICS_ON)).toMatch(/2 analytics loaders/u);
    });

    it('rejects a loader carrying a measurement ID this build never configured', () => {
      const wrong = analyticsEverywhere();
      wrong['example/index.html'] = analyticsScript({ id: 'G-ZZZZ999999' });

      const issues = issuesFor(wrong, ANALYTICS_ON);
      expect(issues).toMatch(/G-ZZZZ999999/u);
      expect(issues).toMatch(/foreign measurement ID|does not carry the configured/u);
    });

    it('rejects a tag URL that is not the exact configured one', () => {
      const wrong = analyticsEverywhere();
      wrong['example/index.html'] = analyticsScript({
        tagUrl: `${GOOGLE_TAG_ORIGIN}/gtag/js?id=${GA_ID}&l=dataLayer`,
      });

      expect(issuesFor(wrong, ANALYTICS_ON)).toMatch(/Google tag URL/u);
    });

    it('rejects a page that fetches the tag directly rather than after consent', () => {
      const direct = analyticsEverywhere();
      direct['example/index.html'] = `<script src="${TAG_URL}"></script>`;

      expect(issuesFor(direct, ANALYTICS_ON)).toMatch(/requests the Google tag directly/u);
    });

    it('rejects a loader that drops the consent contract', () => {
      const naked = analyticsEverywhere();
      naked['example/index.html'] =
        `<script>var s=document.createElement("script");s.src="${TAG_URL}";document.head.appendChild(s);</script>`;

      const issues = issuesFor(naked, ANALYTICS_ON);
      expect(issues).toMatch(/restatolabs\.analytics-consent|consent/u);
    });

    it('leaves prose that merely mentions a measurement ID alone', () => {
      // An article about GA4 may print an example ID. That is writing, not a tag.
      const prose = analyticsEverywhere();
      prose['example/index.html'] =
        `${analyticsScript()}<p>Set your measurement ID, for example G-XXXXXXXXXX, in the console.</p>`;

      expect(issuesFor(prose, ANALYTICS_ON)).toBe('');
    });

    it('still rejects every analytics token when none was configured', () => {
      expect(issuesFor({ 'example/index.html': analyticsScript() }, NOTHING))
        .toMatch(/googletagmanager/u);
    });
  });

  describe('advertising', () => {
    /** Articles carry both units and the loader; the homes carry nothing. */
    function articlesWithAds(overrides: Record<string, string> = {}): Record<string, string> {
      return {
        'example/index.html': overrides['example/index.html']
          ?? `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
        'ko/example/index.html': overrides['ko/example/index.html']
          ?? `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
        ...(overrides['index.html'] === undefined ? {} : { 'index.html': overrides['index.html'] }),
        ...(overrides['ko/index.html'] === undefined ? {} : { 'ko/index.html': overrides['ko/index.html'] }),
      };
    }

    it('accepts exactly the configured placements on every article', () => {
      expect(issuesFor(articlesWithAds(), ADS_ON)).toBe('');
    });

    it('rejects any AdSense trace on a non-article page, even when ads are configured', () => {
      const traces: Record<string, string> = {
        'a bare loader': adLoader(),
        'a unit': adUnit('in-body'),
        'a data-ad marker': '<div data-ad-placement="in-body"></div>',
        'the publisher ID': `<div data-ad-client="${AD_CLIENT}"></div>`,
        'an execution token': '<script>(window.adsbygoogle = window.adsbygoogle || []).push({});</script>',
      };

      for (const [label, markup] of Object.entries(traces)) {
        const issues = issuesFor(articlesWithAds({ 'index.html': markup }), ADS_ON);

        expect(issues, `a trust/home page with ${label} must be rejected`).not.toBe('');
        expect(issues).toMatch(/is not an article/u);
      }
    });

    it('rejects a unit whose client or slot is not the configured one', () => {
      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('in-body', 'ca-pub-9999999999999999', SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
      }), ADS_ON)).toMatch(/ca-pub-9999999999999999/u);

      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('in-body', AD_CLIENT, '5555555555')}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
      }), ADS_ON)).toMatch(/5555555555/u);
    });

    it('rejects a missing, duplicated or unexpected placement', () => {
      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adLoader()}`,
      }), ADS_ON)).toMatch(/after-body/u);

      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
      }), ADS_ON)).toMatch(/in-body/u);

      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adUnit('sidebar', AD_CLIENT, SLOT_IN)}${adLoader()}`,
      }), ADS_ON)).toMatch(/sidebar/u);
    });

    it('rejects a missing, duplicated, foreign or unaccompanied loader', () => {
      const units = `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}`;

      expect(issuesFor(articlesWithAds({ 'example/index.html': units }), ADS_ON))
        .toMatch(/loader/u);
      expect(issuesFor(articlesWithAds({ 'example/index.html': `${units}${adLoader()}${adLoader()}` }), ADS_ON))
        .toMatch(/2 advertising loaders/u);
      expect(issuesFor(articlesWithAds({
        'example/index.html': `${units}${adLoader(`${ADSENSE_LOADER_ORIGIN}/pagead/js/adsbygoogle.js?client=ca-pub-9999999999999999`)}`,
      }), ADS_ON)).toMatch(/loads advertising from .*ca-pub-9999999999999999/u);
      expect(issuesFor(articlesWithAds({ 'example/index.html': adLoader() }), ADS_ON))
        .toMatch(/loader/u);
    });

    it('agrees with a partly configured account: one slot means one unit', () => {
      const oneSlot = {
        analytics: null,
        advertising: { client: AD_CLIENT, loaderUrl: AD_LOADER_URL, slots: { 'after-body': SLOT_AFTER } },
      };

      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
        'ko/example/index.html': `${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
      }), oneSlot)).toBe('');

      // The dropped placement must not reappear.
      expect(issuesFor(articlesWithAds({
        'example/index.html': `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
        'ko/example/index.html': `${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`,
      }), oneSlot)).toMatch(/in-body/u);
    });

    it('agrees with an account that has no usable slot: no units, no loader', () => {
      const noSlots = {
        analytics: null,
        advertising: { client: AD_CLIENT, loaderUrl: AD_LOADER_URL, slots: {} },
      };

      expect(issuesFor({}, noSlots)).toBe('');
      expect(issuesFor({ 'example/index.html': adLoader() }, noSlots)).toMatch(/loader/u);
    });

    it('leaves prose containing a slot-shaped number alone', () => {
      const prose = articlesWithAds();
      prose['example/index.html'] =
        `${adUnit('in-body', AD_CLIENT, SLOT_IN)}${adUnit('after-body', AD_CLIENT, SLOT_AFTER)}${adLoader()}`
        + '<p>We processed 1234567890 events, and 9876543210 rows, last quarter.</p>';

      expect(issuesFor(prose, ADS_ON)).toBe('');
    });

    it('still rejects every advertising token when none was configured', () => {
      expect(issuesFor({ 'example/index.html': adUnit('in-body') }, NOTHING))
        .toMatch(/adsbygoogle/u);
    });
  });
});


describe('deployment commit marker in the output', () => {
  const SHA = 'a'.repeat(40);
  const MARKER = `<meta name="restatolabs:deployment-commit" content="${SHA}">`;

  function siteWithMarker(markup: Record<string, string>): string {
    const overrides: Record<string, string> = {};
    for (const [file, body] of Object.entries(markup)) {
      const route = `/${file.slice(0, -'index.html'.length)}`;
      const isArticle = route !== '/' && route !== '/ko/';
      overrides[file] = pageHtml(route, {
        body,
        ...(isArticle ? {} : { jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'Restato Labs', url: `${PRODUCTION_ORIGIN}${route}` }] }),
      });
    }

    return validSite(overrides);
  }

  const EVERY_PAGE = ['index.html', 'ko/index.html', 'example/index.html', 'ko/example/index.html'];

  it('reads the commit a production build was given, and nothing else', () => {
    const production = { PUBLIC_SITE_ENV: 'production', CF_PAGES_COMMIT_SHA: SHA };

    expect(readDeploymentCommit(production)).toBe(SHA);
    expect(readDeploymentCommit({ ...production, PUBLIC_SITE_ORIGIN: '' })).toBeNull();
    expect(readDeploymentCommit({ PUBLIC_SITE_ENV: 'preview', CF_PAGES_COMMIT_SHA: SHA })).toBeNull();
    expect(readDeploymentCommit({ PUBLIC_SITE_ENV: 'production', CF_PAGES_COMMIT_SHA: SHA.toUpperCase() }))
      .toBeNull();
    expect(readDeploymentCommit({})).toBeNull();
  });

  it('requires no marker when the build was given no commit', () => {
    expect(inspectDist(siteWithMarker({}), { deploymentCommit: null }).issues).toEqual([]);
  });

  it('rejects a marker in a build that was given no commit', () => {
    const stray = siteWithMarker({ 'example/index.html': MARKER });

    expect(inspectDist(stray, { deploymentCommit: null }).issues.join('\n'))
      .toMatch(/deployment commit marker/u);
  });

  it('requires exactly one marker on every page when a commit was given', () => {
    const all = Object.fromEntries(EVERY_PAGE.map(file => [file, MARKER]));
    expect(inspectDist(siteWithMarker(all), { deploymentCommit: SHA }).issues).toEqual([]);

    const missing = { ...all, 'ko/example/index.html': '' };
    expect(inspectDist(siteWithMarker(missing), { deploymentCommit: SHA }).issues.join('\n'))
      .toMatch(/0 deployment commit markers/u);

    const twice = { ...all, 'example/index.html': `${MARKER}${MARKER}` };
    expect(inspectDist(siteWithMarker(twice), { deploymentCommit: SHA }).issues.join('\n'))
      .toMatch(/2 deployment commit markers/u);
  });

  it('rejects a marker naming a commit this build was not given', () => {
    const wrong = Object.fromEntries(EVERY_PAGE.map(file => [file, MARKER]));
    wrong['example/index.html'] = `<meta name="restatolabs:deployment-commit" content="${'b'.repeat(40)}">`;

    expect(inspectDist(siteWithMarker(wrong), { deploymentCommit: SHA }).issues.join('\n'))
      .toMatch(/bbbbb/u);
  });
});
