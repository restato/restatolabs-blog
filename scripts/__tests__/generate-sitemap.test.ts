/**
 * The sitemap contract, proved against a rendered tree the test controls.
 *
 * Every fixture is written to disk as HTML files, because the generator's whole
 * point is that it reads the build output rather than the content tree: a check
 * that handed it objects would prove nothing about the file it actually runs on.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BLOG_ORIGIN } from '@/lib/blogTranslations';
import {
  PRODUCTION_ORIGIN,
  SITEMAP_PATH,
  SitemapError,
  buildSitemapXml,
  collectSitemapEntries,
  generateSitemap,
  readRenderedPages,
  readSitemapEntries,
  readSitemapUrls,
  sitemapDateIssue,
} from '../generate-sitemap.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const sitemapCli = join(repositoryRoot, 'scripts', 'generate-sitemap.mjs');

const temporaryDirectories: string[] = [];

afterAll(() => {
  for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true });
});

interface PageOptions {
  /** Defaults to the production URL of the route, which is the passing case. */
  canonical?: string | null;
  /** Extra `<link rel="canonical">` elements, for the "more than one" case. */
  extraCanonicals?: readonly string[];
  robots?: string;
  /** Raw structured-data documents; strings are embedded verbatim. */
  jsonLd?: readonly (string | Record<string, unknown>)[];
}

/**
 * A `BlogPosting` carrying whichever dates the case under test needs. A field
 * set to null is left out entirely, which is how "no authoritative value" is
 * distinguished from "an unusable one".
 */
function blogPosting(
  dates: { dateModified?: string | null; datePublished?: string | null } = {},
): Record<string, unknown> {
  const { dateModified = '2026-03-04T00:00:00.000Z', datePublished = '2026-01-02T00:00:00.000Z' } = dates;

  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: 'Example',
    ...(datePublished === null ? {} : { datePublished }),
    ...(dateModified === null ? {} : { dateModified }),
  };
}

/** One rendered page, minimal but shaped exactly as the layout emits one. */
function pageHtml(route: string, options: PageOptions = {}): string {
  const canonical = options.canonical === undefined ? `${PRODUCTION_ORIGIN}${route}` : options.canonical;
  const locale = route.startsWith('/ko/') || route === '/ko/' ? 'ko' : 'en';

  return [
    '<!DOCTYPE html><html lang="', locale, '"><head><meta charset="utf-8">',
    options.robots === undefined ? '' : `<meta name="robots" content="${options.robots}">`,
    canonical === null ? '' : `<link rel="canonical" href="${canonical}">`,
    ...(options.extraCanonicals ?? []).map(href => `<link rel="canonical" href="${href}">`),
    ...(options.jsonLd ?? []).map(document => '<script type="application/ld+json">'
      + `${typeof document === 'string' ? document : JSON.stringify(document)}</script>`),
    '<title>page</title></head><body><h1>page</h1></body></html>',
  ].join('');
}

/** Writes a rendered tree and returns its directory. */
function renderFixture(files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), 'restato-sitemap-'));
  temporaryDirectories.push(directory);

  for (const [relativePath, contents] of Object.entries(files)) {
    const path = join(directory, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, 'utf8');
  }

  return directory;
}

/** A tree with both homes and one article in both languages. */
function bilingualFixture(overrides: Record<string, string> = {}): string {
  return renderFixture({
    'index.html': pageHtml('/'),
    'ko/index.html': pageHtml('/ko/'),
    'example/index.html': pageHtml('/example/'),
    'ko/example/index.html': pageHtml('/ko/example/'),
    ...overrides,
  });
}

function issuesOf(directory: string): string[] {
  try {
    generateSitemap(directory);
  } catch (error) {
    if (error instanceof SitemapError) return error.issues;

    throw error;
  }

  return [];
}

describe('sitemap generation', () => {
  it('lists every canonical page the build rendered, in both languages', () => {
    const directory = bilingualFixture();

    const result = generateSitemap(directory);
    const sitemapUrls = readSitemapUrls(readFileSync(join(directory, SITEMAP_PATH), 'utf8'));

    expect(sitemapUrls).toContain('https://blog.restatolabs.com/example/');
    expect(sitemapUrls).toContain('https://blog.restatolabs.com/ko/example/');
    expect(sitemapUrls).toEqual(result.urls);
    expect(sitemapUrls.some(url => url.includes('/tag/'))).toBe(false);

    const canonicalHosts = [...new Set(sitemapUrls.map(url => new URL(url).host))];
    expect(canonicalHosts).toEqual(['blog.restatolabs.com']);
  });

  it('is derived from the rendered output, not from the source tree', () => {
    // Only three of the four routes were rendered, so only three are listed.
    const directory = bilingualFixture();
    rmSync(join(directory, 'ko/example'), { recursive: true, force: true });

    expect(generateSitemap(directory).urls).toEqual([
      'https://blog.restatolabs.com/',
      'https://blog.restatolabs.com/example/',
      'https://blog.restatolabs.com/ko/',
    ]);
  });

  it('serves the one production origin the site module declares', () => {
    expect(PRODUCTION_ORIGIN).toBe(BLOG_ORIGIN);
    expect(PRODUCTION_ORIGIN).toBe('https://blog.restatolabs.com');
  });

  it('leaves a noindex page out without failing the run', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', { robots: 'noindex, follow' }),
    });

    const { urls } = generateSitemap(directory);

    expect(urls).not.toContain('https://blog.restatolabs.com/example/');
    expect(urls).toContain('https://blog.restatolabs.com/ko/example/');
  });

  it('refuses a canonical served from anywhere but production', () => {
    const offOrigin = [
      'https://restato.github.io/example/',
      'https://restatolabs-blog.pages.dev/example/',
      'http://localhost:4321/example/',
      'https://blog.restatolabs.com:8443/example/',
    ];

    for (const canonical of offOrigin) {
      const directory = bilingualFixture({ 'example/index.html': pageHtml('/example/', { canonical }) });

      expect(issuesOf(directory).join('\n')).toContain(canonical);
    }
  });

  it('refuses a canonical carrying credentials, a query or a fragment', () => {
    const malformed = [
      'https://user:secret@blog.restatolabs.com/example/',
      'https://blog.restatolabs.com/example/?utm_source=rss',
      'https://blog.restatolabs.com/example/#top',
      '/example/',
    ];

    for (const canonical of malformed) {
      const directory = bilingualFixture({ 'example/index.html': pageHtml('/example/', { canonical }) });

      expect(issuesOf(directory)).not.toEqual([]);
    }
  });

  it('refuses two pages that claim one canonical', () => {
    const directory = bilingualFixture({
      'ko/example/index.html': pageHtml('/ko/example/', {
        canonical: 'https://blog.restatolabs.com/example/',
      }),
    });

    expect(issuesOf(directory).join('\n')).toMatch(/duplicate canonical/u);
  });

  it('refuses a page with no canonical, or with more than one', () => {
    expect(issuesOf(bilingualFixture({ 'example/index.html': pageHtml('/example/', { canonical: null }) })))
      .not.toEqual([]);

    expect(issuesOf(bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        extraCanonicals: ['https://blog.restatolabs.com/example/'],
      }),
    }))).not.toEqual([]);
  });

  it('refuses a canonical that addresses a different page', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        canonical: 'https://blog.restatolabs.com/other-example/',
      }),
    });

    expect(issuesOf(directory).join('\n')).toContain('/example/');
  });

  it('refuses a rendered file that is not a directory route', () => {
    const directory = bilingualFixture({ 'example.html': pageHtml('/example/') });

    expect(issuesOf(directory)).not.toEqual([]);
  });

  it('refuses a dist that is missing or rendered nothing', () => {
    expect(() => generateSitemap(join(tmpdir(), 'restato-sitemap-absent')))
      .toThrow(SitemapError);
    expect(() => generateSitemap(renderFixture({ 'robots.txt': 'User-agent: *\n' })))
      .toThrow(SitemapError);
  });

  it('writes a namespaced, escaped, deterministically ordered document', () => {
    const directory = bilingualFixture();
    generateSitemap(directory);
    const xml = readFileSync(join(directory, SITEMAP_PATH), 'utf8');

    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(readSitemapUrls(xml)).toEqual([...readSitemapUrls(xml)].sort());

    const escaped = buildSitemapXml([{ loc: 'https://blog.restatolabs.com/a/?x=1&y=2', lastmod: null }]);
    expect(escaped).toContain('<loc>https://blog.restatolabs.com/a/?x=1&amp;y=2</loc>');
    expect(readSitemapUrls(escaped)).toEqual(['https://blog.restatolabs.com/a/?x=1&y=2']);
  });

  it('reads a rendered tree as routes rather than as file paths', () => {
    const routes = readRenderedPages(bilingualFixture()).map(page => page.route);

    expect(routes).toEqual(['/', '/example/', '/ko/', '/ko/example/']);
    expect(collectSitemapEntries(readRenderedPages(bilingualFixture())).issues).toEqual([]);
  });

  it('carries no lastmod for a page that renders no authoritative date', () => {
    // Both homes and both articles here embed no BlogPosting, so there is no
    // rendered value to date them by and none is invented.
    const xml = readFileSync(join(generateSitemap(bilingualFixture()).path), 'utf8');

    expect(xml).not.toContain('<lastmod>');
    expect(readSitemapEntries(xml).every(entry => entry.lastmod === null)).toBe(true);
  });

  it('fails the build script when the rendered output is malformed', () => {
    const good = spawnSync(process.execPath, [sitemapCli, bilingualFixture()], { encoding: 'utf8' });
    expect(good.status).toBe(0);

    const directory = bilingualFixture({ 'example/index.html': pageHtml('/example/', { canonical: null }) });
    const bad = spawnSync(process.execPath, [sitemapCli, directory], { encoding: 'utf8' });

    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain('/example/');
  });
});

describe('sitemap update metadata', () => {
  /** The entry for one route, as the generated document holds it. */
  function entryFor(directory: string, loc: string) {
    const xml = readFileSync(join(generateSitemap(directory).path), 'utf8');

    return readSitemapEntries(xml).find(entry => entry.loc === loc);
  }

  it('dates an article by the dateModified its BlogPosting renders', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [blogPosting({ dateModified: '2026-03-04T00:00:00.000Z' })],
      }),
    });

    expect(entryFor(directory, 'https://blog.restatolabs.com/example/'))
      .toEqual({ loc: 'https://blog.restatolabs.com/example/', lastmod: '2026-03-04T00:00:00.000Z' });
  });

  it('falls back to datePublished when no dateModified is rendered', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [blogPosting({ dateModified: null, datePublished: '2026-01-02T00:00:00.000Z' })],
      }),
    });

    expect(entryFor(directory, 'https://blog.restatolabs.com/example/')?.lastmod)
      .toBe('2026-01-02T00:00:00.000Z');
  });

  it('omits lastmod when a BlogPosting renders neither date', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [blogPosting({ dateModified: null, datePublished: null })],
      }),
    });

    expect(entryFor(directory, 'https://blog.restatolabs.com/example/')?.lastmod).toBeNull();
  });

  it('leaves a static page undated rather than inventing a build timestamp', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', { jsonLd: [blogPosting()] }),
    });
    const xml = readFileSync(join(generateSitemap(directory).path), 'utf8');
    const entries = readSitemapEntries(xml);

    expect(entries.find(entry => entry.loc === 'https://blog.restatolabs.com/')?.lastmod).toBeNull();
    expect(entries.filter(entry => entry.lastmod !== null)).toHaveLength(1);

    // Nothing in the document may resemble "now": every date is a rendered one.
    const thisYear = String(new Date().getFullYear());
    expect(xml.includes(`<lastmod>${thisYear}-`) && !xml.includes('2026-03-04')).toBe(false);
  });

  it('refuses a date that is not a W3C datetime', () => {
    const malformed = [
      '4 March 2026',
      '2026-3-4',
      '2026-02-30T00:00:00.000Z',
      '2026-03-04T99:00:00.000Z',
      '',
    ];

    for (const dateModified of malformed) {
      const directory = bilingualFixture({
        'example/index.html': pageHtml('/example/', { jsonLd: [blogPosting({ dateModified })] }),
      });

      expect(issuesOf(directory).join('\n')).toContain('/example/');
    }
  });

  it('refuses a date that is not a string at all', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [{ ...blogPosting(), dateModified: 1_772_000_000_000 }],
      }),
    });

    expect(issuesOf(directory)).not.toEqual([]);
  });

  it('refuses structured data it cannot read a date out of', () => {
    expect(issuesOf(bilingualFixture({
      'example/index.html': pageHtml('/example/', { jsonLd: ['{oops'] }),
    }))).not.toEqual([]);

    expect(issuesOf(bilingualFixture({
      'example/index.html': pageHtml('/example/', { jsonLd: [blogPosting(), blogPosting()] }),
    })).join('\n')).toMatch(/BlogPosting/u);
  });

  it('accepts a date-only W3C value, which the protocol allows', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', { jsonLd: [blogPosting({ dateModified: '2026-03-04' })] }),
    });

    expect(entryFor(directory, 'https://blog.restatolabs.com/example/')?.lastmod).toBe('2026-03-04');
  });

  it('writes lastmod inside its url element, escaped and deterministically ordered', () => {
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', { jsonLd: [blogPosting()] }),
      'ko/example/index.html': pageHtml('/ko/example/', {
        jsonLd: [blogPosting({ dateModified: '2026-05-06T00:00:00.000Z' })],
      }),
    });
    const xml = readFileSync(join(generateSitemap(directory).path), 'utf8');

    expect(xml).toContain(
      '<url><loc>https://blog.restatolabs.com/example/</loc><lastmod>2026-03-04T00:00:00.000Z</lastmod></url>',
    );
    expect(readSitemapEntries(xml).map(entry => entry.loc))
      .toEqual([...readSitemapEntries(xml).map(entry => entry.loc)].sort());

    const roundTrip = buildSitemapXml([{ loc: `${PRODUCTION_ORIGIN}/a/?x=1&y=2`, lastmod: '2026-03-04' }]);
    expect(roundTrip).toContain('<loc>https://blog.restatolabs.com/a/?x=1&amp;y=2</loc><lastmod>2026-03-04</lastmod>');
    expect(readSitemapEntries(roundTrip))
      .toEqual([{ loc: `${PRODUCTION_ORIGIN}/a/?x=1&y=2`, lastmod: '2026-03-04' }]);
  });
});

describe('W3C datetime validation', () => {
  /**
   * Every field is checked against its own range rather than against
   * `Date.parse`, which is lenient in exactly the places a sitemap cannot
   * afford: ISO 8601 lets "T24:00:00" mean midnight ending the day, and V8
   * happily rolls it into the next one. A crawler reading the rolled value
   * would be told the page changed on a day the page never claimed.
   */
  const accepted = [
    '2026-03-04',
    '2024-02-29',
    '2026-03-04T00:00:00Z',
    '2026-03-04T23:59:59Z',
    '2026-03-04T23:59:59.999Z',
    '2026-03-04T00:00:00+09:00',
    '2026-03-04T00:00:00-05:30',
    '2026-03-04T00:00:00+23:59',
  ];

  const rejected: readonly (readonly [string, RegExp])[] = [
    // The gap this suite exists for: hour 24 is legal ISO 8601 and illegal here.
    ['2026-03-04T24:00:00Z', /hour/u],
    ['2026-03-04T25:00:00Z', /hour/u],
    ['2026-03-04T99:00:00Z', /hour/u],
    ['2026-03-04T00:60:00Z', /minute/u],
    ['2026-03-04T00:99:00Z', /minute/u],
    ['2026-03-04T00:00:60Z', /second/u],
    ['2026-03-04T00:00:99Z', /second/u],
    ['2026-03-04T00:00:00+24:00', /offset/u],
    ['2026-03-04T00:00:00-24:00', /offset/u],
    ['2026-03-04T00:00:00+00:60', /offset/u],
    ['2026-02-30T00:00:00Z', /day/u],
    ['2026-13-01T00:00:00Z', /day|month/u],
    ['2026-00-10T00:00:00Z', /day|month/u],
    ['2026-03-00T00:00:00Z', /day/u],
    ['2025-02-29', /day/u],
    ['2026-03-04T00:00:00', /W3C datetime/u],
    ['2026-03-04 00:00:00Z', /W3C datetime/u],
    ['4 March 2026', /W3C datetime/u],
    ['2026-3-4', /W3C datetime/u],
    ['', /W3C datetime/u],
  ];

  it('accepts a date-only value and every in-range instant', () => {
    expect(accepted.filter(value => sitemapDateIssue(value) !== null)).toEqual([]);
  });

  it('names the field that puts a value out of range', () => {
    const offenders = rejected
      .filter(([value, pattern]) => {
        const issue = sitemapDateIssue(value);

        return issue === null || !pattern.test(issue);
      })
      .map(([value]) => `${JSON.stringify(value)}: ${JSON.stringify(sitemapDateIssue(value))}`);

    expect(offenders).toEqual([]);
  });

  it('refuses anything that is not a string', () => {
    for (const value of [null, undefined, 0, 1_772_000_000_000, new Date(), {}, []]) {
      expect(sitemapDateIssue(value)).not.toBeNull();
    }
  });

  it('aborts a build whose page renders an end-of-day hour', () => {
    // Proved through the generator too, not just the predicate: hour 24 must
    // stop a release, not merely fail a unit check.
    const directory = bilingualFixture({
      'example/index.html': pageHtml('/example/', {
        jsonLd: [blogPosting({ dateModified: '2026-03-04T24:00:00Z' })],
      }),
    });

    expect(issuesOf(directory).join('\n')).toMatch(/\/example\/.*hour/su);
  });
});
