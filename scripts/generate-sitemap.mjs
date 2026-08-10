#!/usr/bin/env node
/**
 * Builds `sitemap.xml` from the HTML this repository actually rendered.
 *
 * The sitemap is derived from the build output rather than from the content
 * tree, because the two can disagree in ways only the output shows: a document
 * the projection dropped, a target the inventory planned but nobody wrote, a
 * page that went `noindex`. Enumerating source files would advertise the plan;
 * reading the render advertises the site.
 *
 * Every listed URL is the page's own `<link rel="canonical">`, so the sitemap
 * can never name an address the page itself does not claim. That makes the
 * canonical the single source of truth, and it is why the checks here are
 * fail-closed: a page with no canonical, with more than one, with a canonical
 * on any other origin, with a canonical addressing some other page, or two
 * pages claiming one canonical all abort the run. A repaired sitemap would be a
 * guess about which URL a crawler should index, and there is no safe guess.
 *
 * Plain ESM on purpose. Node 22.17 cannot import TypeScript, so this CLI stays
 * `.mjs`; `src/lib/blogTranslations.ts` publishes the same origin to typed
 * callers, and `scripts/__tests__/generate-sitemap.test.ts` holds the two
 * spellings together.
 *
 * Usage:
 *   node scripts/generate-sitemap.mjs [dist]
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The only origin this blog serves from. Mirrors `BLOG_ORIGIN`. */
export const PRODUCTION_ORIGIN = 'https://blog.restatolabs.com';

/** Where the sitemap is written, relative to the rendered output root. */
export const SITEMAP_PATH = 'sitemap.xml';

/** Cloudflare Pages' static error document, not a publishable content route. */
export const ERROR_DOCUMENT_PATH = '404.html';

/** The sitemaps protocol limit. A larger site needs an index, not a bigger file. */
export const MAX_SITEMAP_URLS = 50_000;

/**
 * W3C Datetime, which is the only format `<lastmod>` accepts: a bare date, or a
 * full instant with an offset. Deliberately narrower than `Date.parse`, which
 * accepts "4 March 2026" and a dozen other spellings no crawler is obliged to
 * read the same way.
 */
const W3C_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:(Z)|[+-](\d{2}):(\d{2})))?$/u;

/**
 * The BlogPosting fields a page may be dated by, most authoritative first. The
 * first one the page renders decides; it is never skipped because it is
 * unusable, because "this article changed on a date we cannot read" is a defect
 * and falling through to an older date would publish a quieter wrong answer.
 */
const LASTMOD_FIELDS = ['dateModified', 'datePublished'];

const USAGE = 'usage: node scripts/generate-sitemap.mjs [dist]';
/** Wrong invocation. */
const EXIT_USAGE = 2;
/** The rendered output cannot produce a sitemap. */
const EXIT_OUTPUT = 1;

/**
 * @typedef {object} RenderedPage
 * @property {string} route the directory route, as `/` or `/ko/example/`
 * @property {string} relativePath the file below the output root
 * @property {string} html
 */

/**
 * @typedef {object} SitemapEntry
 * @property {string} loc the page's own canonical URL
 * @property {string | null} lastmod a rendered W3C datetime, or null when the
 *   page renders no authoritative one — never a build timestamp
 */

/** Raised with every issue found, so one run reports the whole repair list. */
export class SitemapError extends Error {
  /** @param {string[]} issues */
  constructor(issues) {
    super(`sitemap cannot be generated from the rendered output:\n  ${issues.join('\n  ')}`);
    this.name = 'SitemapError';
    /** @type {string[]} */
    this.issues = issues;
  }
}

/**
 * Code-point ordering, so the emitted order reads the same under every ICU
 * build and a sitemap diff only ever shows a real change.
 *
 * @param {string} left
 * @param {string} right
 */
export function compareCodePoints(left, right) {
  if (left < right) return -1;

  return left > right ? 1 : 0;
}

/**
 * @param {string} directory
 * @returns {string[]}
 */
function htmlFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const path = join(directory, item.name);
    if (item.isDirectory()) return htmlFiles(path);

    return item.isFile() && item.name.endsWith('.html') ? [path] : [];
  });
}

/**
 * The route a rendered file publishes.
 *
 * Only `index.html` becomes a directory route. Anything else keeps its filename,
 * so `/example.html` reaches the canonical check as itself and is rejected there
 * rather than being quietly rewritten into the route it resembles.
 *
 * @param {string} relativePath
 */
function routeOf(relativePath) {
  if (relativePath === 'index.html') return '/';
  if (relativePath.endsWith('/index.html')) {
    return `/${relativePath.slice(0, -'index.html'.length)}`;
  }

  return `/${relativePath}`;
}

/**
 * Every page the build rendered, ordered by route.
 *
 * @param {string} distDirectory
 * @returns {RenderedPage[]}
 */
export function readRenderedPages(distDirectory) {
  return htmlFiles(distDirectory)
    .map((path) => {
      const relativePath = relative(distDirectory, path).split(sep).join('/');

      return { route: routeOf(relativePath), relativePath, html: readFileSync(path, 'utf8') };
    })
    .filter(page => page.relativePath !== ERROR_DOCUMENT_PATH)
    .sort((left, right) => compareCodePoints(left.route, right.route));
}

/**
 * The value of one double-quoted attribute of a tag, or null.
 *
 * @param {string} tag
 * @param {string} name
 * @returns {string | null}
 */
function attribute(tag, name) {
  const match = new RegExp(String.raw`\b${name}\s*=\s*"([^"]*)"`, 'iu').exec(tag);

  return match ? match[1] : null;
}

/**
 * Every `<link>` element of a page, as the attributes discovery reads.
 *
 * @param {string} html
 * @returns {{rel: string | null, href: string | null, hreflang: string | null,
 *   type: string | null, title: string | null}[]}
 */
export function readLinkElements(html) {
  return [...html.matchAll(/<link\b[^>]*>/giu)].map(match => ({
    rel: attribute(match[0], 'rel'),
    href: attribute(match[0], 'href'),
    hreflang: attribute(match[0], 'hreflang'),
    type: attribute(match[0], 'type'),
    title: attribute(match[0], 'title'),
  }));
}

/**
 * Every `<meta>` element of a page, as the two attributes discovery reads.
 *
 * @param {string} html
 * @returns {{name: string | null, property: string | null, content: string | null}[]}
 */
export function readMetaElements(html) {
  return [...html.matchAll(/<meta\b[^>]*>/giu)].map(match => ({
    name: attribute(match[0], 'name'),
    property: attribute(match[0], 'property'),
    content: attribute(match[0], 'content'),
  }));
}

/**
 * The canonical URLs a page declares. Zero and two are both defects, so the
 * count is returned rather than the first match.
 *
 * @param {string} html
 * @returns {string[]}
 */
export function canonicalHrefs(html) {
  return readLinkElements(html)
    .filter(link => link.rel?.toLowerCase() === 'canonical')
    .map(link => link.href ?? '');
}

/**
 * Whether a page asks not to be indexed.
 *
 * A `noindex` page is left out of the sitemap without failing the run: it is a
 * legitimate publishing decision, and the sitemap exists to name the pages that
 * *are* indexable.
 *
 * @param {string} html
 */
export function isNoindex(html) {
  return readMetaElements(html)
    .filter(meta => ['robots', 'googlebot'].includes((meta.name ?? '').toLowerCase()))
    .some(meta => (meta.content ?? '')
      .toLowerCase()
      .split(',')
      .map(directive => directive.trim())
      .some(directive => directive === 'noindex' || directive === 'none'));
}

/**
 * The structured-data documents a page embeds, as raw text.
 *
 * @param {string} html
 * @returns {string[]}
 */
export function jsonLdSources(html) {
  return [...html.matchAll(
    /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/giu,
  )].map(match => match[1]);
}

/**
 * The reason a value cannot be a `<lastmod>`, or null.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function sitemapDateIssue(value) {
  if (typeof value !== 'string') return 'must be a string';

  const match = W3C_DATETIME.exec(value);
  if (!match) {
    return 'must be a W3C datetime, either "YYYY-MM-DD" or a full instant with an offset';
  }

  // Every field is range-checked here rather than deferred to `Date.parse`,
  // which is lenient in exactly the places a sitemap cannot afford. Two
  // concrete leaks it has: "2026-02-30T00:00:00Z" parses as 2 March, and
  // "2026-03-04T24:00:00Z" — legal ISO 8601 for the instant ending the day —
  // parses as the 5th. Either would publish a date the page never rendered.
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // `setUTCFullYear` rather than `Date.UTC`, which maps a two-digit year into
  // the 1900s and would misreport the reason a year-26 date is unusable.
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);

  if (calendar.getUTCFullYear() !== year
    || calendar.getUTCMonth() + 1 !== month
    || calendar.getUTCDate() !== day) {
    return 'names a day that does not exist';
  }

  // A date-only value has no time or offset to check.
  if (match[4] === undefined) return null;

  if (Number(match[4]) > 23) return 'names an hour outside 00-23';
  if (Number(match[5]) > 59) return 'names a minute outside 00-59';
  if (Number(match[6]) > 59) return 'names a second outside 00-59';

  if (match[7] !== 'Z') {
    if (Number(match[8]) > 23) return 'names a UTC offset hour outside 00-23';
    if (Number(match[9]) > 59) return 'names a UTC offset minute outside 00-59';
  }

  // A backstop for a spelling the field checks above do not anticipate. It
  // should be unreachable; it stays because failing closed is cheaper than
  // trusting this function to be exhaustive.
  if (Number.isNaN(new Date(value).getTime())) return 'is not a real date';

  return null;
}

/**
 * The date a page authoritatively renders for itself, and every reason it
 * cannot be read.
 *
 * A `BlogPosting` is the only thing on this site that states when its subject
 * last changed, so it is the only source of a `<lastmod>`. A page without one —
 * every static page — is simply undated: the alternative is stamping it with
 * the moment the build ran, which would tell a crawler that all fourteen trust
 * pages changed every time any article did.
 *
 * @param {string} html
 * @returns {{lastmod: string | null, issues: string[]}}
 */
export function readLastmod(html) {
  /** @type {Record<string, unknown>[]} */
  const postings = [];

  for (const source of jsonLdSources(html)) {
    let document;
    try {
      document = JSON.parse(source);
    } catch (error) {
      return {
        lastmod: null,
        issues: [
          `embeds structured data that does not parse, so it cannot be dated: ${error instanceof Error ? error.message : String(error)}`,
        ],
      };
    }

    if (document !== null && typeof document === 'object' && !Array.isArray(document)
      && document['@type'] === 'BlogPosting') {
      postings.push(document);
    }
  }

  if (postings.length === 0) return { lastmod: null, issues: [] };
  if (postings.length > 1) {
    return {
      lastmod: null,
      issues: [`embeds ${postings.length} BlogPosting documents, so its date is ambiguous`],
    };
  }

  const posting = postings[0];

  for (const field of LASTMOD_FIELDS) {
    if (!(field in posting)) continue;

    const value = posting[field];
    const issue = sitemapDateIssue(value);
    if (issue) return { lastmod: null, issues: [`BlogPosting ${field} ${JSON.stringify(value ?? null)} ${issue}`] };

    return { lastmod: /** @type {string} */ (value), issues: [] };
  }

  return { lastmod: null, issues: [] };
}

/**
 * The reason a canonical cannot be published for this route, or null.
 *
 * `URL.origin` drops userinfo and normalises spelling, so credentials, a query,
 * a fragment and any non-round-tripping spelling are rejected on the text as
 * well: two spellings of one address are two entries for one page.
 *
 * @param {string} route
 * @param {string} href
 * @returns {string | null}
 */
export function canonicalIssue(route, href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return `canonical ${JSON.stringify(href)} must be an absolute URL`;
  }

  if (url.username !== '' || url.password !== '') {
    return `canonical ${JSON.stringify(href)} must carry no credentials`;
  }

  if (url.search !== '' || url.hash !== '' || href.includes('?') || href.includes('#')) {
    return `canonical ${JSON.stringify(href)} must carry no query or fragment`;
  }

  if (url.origin !== PRODUCTION_ORIGIN) {
    return `canonical ${JSON.stringify(href)} must be served from ${PRODUCTION_ORIGIN}`;
  }

  if (url.toString() !== href) return `canonical ${JSON.stringify(href)} must be spelled canonically`;

  if (url.pathname !== route) {
    return `canonical ${JSON.stringify(href)} does not address this page`;
  }

  return null;
}

/**
 * The entries a sitemap may list, and every reason the rendered output cannot
 * produce one.
 *
 * Duplicate detection runs over the declared canonicals before the
 * addresses-this-page check, so two pages claiming one URL are reported as the
 * collision they are rather than as two unrelated mismatches. The date is read
 * before the `noindex` test, because unreadable structured data is a defect
 * whether or not the page it is on ends up listed.
 *
 * @param {readonly RenderedPage[]} pages
 * @returns {{entries: SitemapEntry[], issues: string[]}}
 */
export function collectSitemapEntries(pages) {
  /** @type {string[]} */
  const issues = [];
  /** @type {Map<string, string[]>} */
  const claimed = new Map();
  /** @type {SitemapEntry[]} */
  const indexable = [];

  for (const page of pages) {
    const hrefs = canonicalHrefs(page.html);

    if (hrefs.length !== 1) {
      issues.push(`${page.route}: declares ${hrefs.length} canonical links, expected exactly 1`);
      continue;
    }

    const href = hrefs[0];
    claimed.set(href, [...(claimed.get(href) ?? []), page.route]);

    const issue = canonicalIssue(page.route, href);
    if (issue) {
      issues.push(`${page.route}: ${issue}`);
      continue;
    }

    const { lastmod, issues: dateIssues } = readLastmod(page.html);
    if (dateIssues.length > 0) {
      issues.push(...dateIssues.map(dateIssue => `${page.route}: ${dateIssue}`));
      continue;
    }

    if (isNoindex(page.html)) continue;

    indexable.push({ loc: href, lastmod });
  }

  for (const [href, routes] of [...claimed.entries()].sort(
    (left, right) => compareCodePoints(left[0], right[0]),
  )) {
    if (routes.length > 1) {
      issues.push(`duplicate canonical ${JSON.stringify(href)} claimed by ${routes.join(', ')}`);
    }
  }

  if (indexable.length > MAX_SITEMAP_URLS) {
    issues.push(
      `${indexable.length} indexable pages exceeds the ${MAX_SITEMAP_URLS}-URL sitemap limit`,
    );
  }

  return {
    entries: [...indexable].sort((left, right) => compareCodePoints(left.loc, right.loc)),
    issues,
  };
}

const XML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** @param {string} text */
function escapeXml(text) {
  return text.replace(/[&<>"']/gu, character => XML_ESCAPES[/** @type {'&'} */ (character)]);
}

/** @param {string} text */
function unescapeXml(text) {
  return text
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, '&');
}

/**
 * @param {readonly SitemapEntry[]} entries
 * @returns {string}
 */
export function buildSitemapXml(entries) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(entry => `  <url><loc>${escapeXml(entry.loc)}</loc>`
      + (entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : '')
      + '</url>'),
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * The URLs a sitemap document lists, for callers that verify one.
 *
 * @param {string} xml
 * @returns {string[]}
 */
export function readSitemapUrls(xml) {
  return [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/gu)].map(match => unescapeXml(match[1].trim()));
}

/**
 * The entries a sitemap document lists.
 *
 * A `<url>` carrying anything other than exactly one `<loc>` reads as having no
 * address, and one carrying more than one `<lastmod>` reads as undated. Neither
 * is repaired by picking the first: reading only the first `<loc>` would let a
 * second, unpublished address ride along inside an entry that otherwise looks
 * correct. The verifier reports both shapes structurally, so a hand-edited
 * document cannot pass by being ambiguous in a convenient way.
 *
 * @param {string} xml
 * @returns {SitemapEntry[]}
 */
export function readSitemapEntries(xml) {
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gu)].map((match) => {
    const locs = [...match[1].matchAll(/<loc>([\s\S]*?)<\/loc>/gu)]
      .map(found => unescapeXml(found[1].trim()));
    const lastmods = [...match[1].matchAll(/<lastmod>([\s\S]*?)<\/lastmod>/gu)]
      .map(found => unescapeXml(found[1].trim()));

    return {
      loc: locs.length === 1 ? locs[0] : '',
      lastmod: lastmods.length === 1 ? lastmods[0] : null,
    };
  });
}

/**
 * Writes `sitemap.xml` into a rendered output directory.
 *
 * @param {string} distDirectory
 * @returns {{path: string, entries: SitemapEntry[], urls: string[], dated: number, pages: number}}
 * @throws {SitemapError} listing every reason the output cannot be published
 */
export function generateSitemap(distDirectory) {
  if (!existsSync(distDirectory)) {
    throw new SitemapError([`${distDirectory} does not exist; build before generating a sitemap`]);
  }

  const pages = readRenderedPages(distDirectory);
  if (pages.length === 0) {
    throw new SitemapError([`${distDirectory} contains no rendered HTML page`]);
  }

  const { entries, issues } = collectSitemapEntries(pages);
  if (issues.length > 0) throw new SitemapError(issues);

  // An all-noindex build is a defect rather than a site with nothing to say:
  // publishing an empty sitemap would withdraw every page from indexing.
  if (entries.length === 0) throw new SitemapError([`${distDirectory} contains no indexable page`]);

  const path = join(distDirectory, SITEMAP_PATH);
  writeFileSync(path, buildSitemapXml(entries), 'utf8');

  return {
    path,
    entries,
    urls: entries.map(entry => entry.loc),
    dated: entries.filter(entry => entry.lastmod !== null).length,
    pages: pages.length,
  };
}

/** @param {string[]} argv */
function main(argv) {
  if (argv.length > 1 || argv[0]?.startsWith('-')) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(EXIT_USAGE);
  }

  const distDirectory = argv[0] ?? fileURLToPath(new URL('../dist', import.meta.url));

  try {
    const { urls, dated, pages } = generateSitemap(distDirectory);
    process.stdout.write(
      `${SITEMAP_PATH} lists ${urls.length} indexable pages of ${pages} rendered pages, `
      + `${dated} dated by a rendered lastmod\n`,
    );
  } catch (error) {
    if (!(error instanceof SitemapError)) throw error;

    process.stderr.write(`${error.message}\n`);
    process.exit(EXIT_OUTPUT);
  }
}

// Only when run as a command: the verifier and the tests import this module.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
