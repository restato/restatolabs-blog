#!/usr/bin/env node
/**
 * The release gate: what may be published, checked on the bytes that would be.
 *
 * Source-level checks can only prove what a template says. This one reads the
 * rendered tree — every HTML page, both feeds, the crawler directives, the
 * sitemap and every other file — and refuses to let a build finish when any of
 * them would mislead a reader, a crawler or a model:
 *
 *   - a route outside `/<slug>/` and `/ko/<slug>/`, or inside a namespace this
 *     repository deliberately does not publish;
 *   - a page missing its title, description, canonical, `og:url` or language,
 *     or claiming a canonical that is not its own production URL;
 *   - structured data that does not parse, names another publisher, or attaches
 *     a `BlogPosting` to the wrong address;
 *   - an `hreflang` that is off-origin, addresses an unbuilt page, or is not
 *     reciprocated by the page it names;
 *   - an internal link or asset that resolves to nothing;
 *   - a sitemap that disagrees with the rendered pages, a `robots.txt` naming
 *     any other sitemap, or an `llms.txt` leaking a private path or a host that
 *     is not production;
 *   - a feed item that is relative, off-origin, cross-locale or unbuilt;
 *   - a file over 25 MiB, a tree over 20,000 files, or an application-half
 *     asset that has no business in a blog.
 *
 * Every issue is collected rather than thrown at first sight, so one run reports
 * the whole repair list. The module is imported by
 * `scripts/__tests__/verify-dist.test.ts` and run as a command by
 * `npm run build`, so the gate the tests prove is the gate the build enforces.
 *
 * Usage:
 *   node scripts/verify-dist.mjs [dist]
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PRODUCTION_ORIGIN,
  canonicalHrefs,
  canonicalIssue,
  collectSitemapEntries,
  compareCodePoints,
  jsonLdSources,
  readLinkElements,
  readMetaElements,
  readRenderedPages,
  readSitemapEntries,
  sitemapDateIssue,
} from './generate-sitemap.mjs';

/** Cloudflare Pages refuses a larger asset, so a larger one is an unshippable build. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Well above this site's size; a tree this large means something is generating files. */
export const MAX_FILES = 20_000;

/** The discovery surfaces a release must carry, relative to the output root. */
export const REQUIRED_OUTPUT_FILES = [
  'robots.txt',
  'llms.txt',
  'sitemap.xml',
  'rss.xml',
  'ko/rss.xml',
];

/** Each feed and the locale it is the only feed for. */
export const FEEDS = { '/rss.xml': 'en', '/ko/rss.xml': 'ko' };

/**
 * Route namespaces owned by the application half of
 * `restato/restato.github.io`, plus the tag archives the initial release
 * deliberately does not generate. Mirrors `PROHIBITED_ROUTE_NAMESPACES`.
 */
export const FORBIDDEN_ROUTE_NAMESPACES = [
  '/tools/',
  '/games/',
  '/projects/',
  '/jobs/',
  '/chat/',
  '/anonymous-chat/',
  '/tag/',
  '/tags/',
  '/blog/',
];

/**
 * Hosts that must never appear in anything this site hands out: the origin the
 * blog moved off, the preview hosts a deployment platform issues, and the
 * loopback addresses a development server binds. Checked on referenced URLs and
 * on the crawler directives — not on article prose, where `localhost` is
 * ordinary technical writing.
 */
export const FORBIDDEN_HOSTS = [
  'restato.github.io',
  'pages.dev',
  'workers.dev',
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
];

/** The one origin the site moved off; it may not survive anywhere in the HTML. */
const OLD_ORIGIN = 'restato.github.io';

/** Loader fragments for analytics and advertising, which this release does not ship. */
const FORBIDDEN_SCRIPT_TOKENS = [
  'googletagmanager',
  'google-analytics',
  'gtag(',
  'adsbygoogle',
  'pagead2',
  'partner.googleadservices',
];

/** Application-half artifacts: ONNX weights and PDF tooling assets. */
const FORBIDDEN_FILE_SUFFIXES = ['.onnx', '.onnx.data', '.pdf'];

/** The publisher every page and every structured-data document must name. */
const PUBLISHER_NAME = 'Restato Labs';

/** The `hreflang` values this site is allowed to advertise. */
const ALTERNATE_LANGUAGES = ['en', 'ko', 'x-default'];

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** Schemes a page may hand a browser without addressing a file in the output. */
const OPAQUE_SCHEME = /^(?:mailto|tel|data|sms):/iu;

const USAGE = 'usage: node scripts/verify-dist.mjs [dist]';
/** Wrong invocation. */
const EXIT_USAGE = 2;
/** The rendered output does not satisfy the release contract. */
const EXIT_OUTPUT = 1;

/**
 * @typedef {object} DistSummary
 * @property {number} files
 * @property {number} pages
 * @property {number} indexable
 * @property {number} english
 * @property {number} korean
 * @property {number} sitemapUrls
 * @property {number} datedUrls
 * @property {Record<string, number>} feedItems
 * @property {string[]} forbiddenRoutes
 */

/** Raised with every issue found, so one run reports the whole repair list. */
export class DistVerificationError extends Error {
  /** @param {string[]} issues */
  constructor(issues) {
    super(`the rendered output is not publishable:\n  ${issues.join('\n  ')}`);
    this.name = 'DistVerificationError';
    /** @type {string[]} */
    this.issues = issues;
  }
}

/** @returns {DistSummary} */
function emptySummary() {
  return {
    files: 0,
    pages: 0,
    indexable: 0,
    english: 0,
    korean: 0,
    sitemapUrls: 0,
    datedUrls: 0,
    feedItems: Object.fromEntries(Object.keys(FEEDS).map(path => [path, 0])),
    forbiddenRoutes: [],
  };
}

/**
 * Every file in the rendered tree with its size, ordered by path.
 *
 * @param {string} directory
 * @param {string} [root]
 * @returns {{relativePath: string, bytes: number}[]}
 */
function readOutputFiles(directory, root = directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((item) => {
      const path = join(directory, item.name);
      if (item.isDirectory()) return readOutputFiles(path, root);
      if (!item.isFile()) return [];

      // `statSync`, not `readFileSync().length`: measuring a 25 MiB asset must
      // not require reading it into memory first.
      return [{
        relativePath: relative(root, path).split(sep).join('/'),
        bytes: statSync(path).size,
      }];
    })
    .sort((left, right) => compareCodePoints(left.relativePath, right.relativePath));
}

/** The locale a route publishes in. */
function localeOf(route) {
  return route === '/ko/' || route.startsWith('/ko/') ? 'ko' : 'en';
}

/**
 * The reason a route is not one this site publishes, or null.
 *
 * `/`, `/ko/`, `/<slug>/` and `/ko/<slug>/` are the whole route table. Anything
 * else is a namespace nobody approved, a nested path this site has no model
 * for, or a file that never became a directory route.
 *
 * @param {string} route
 * @returns {string | null}
 */
export function routeIssue(route) {
  if (!route.startsWith('/') || !route.endsWith('/')) {
    return 'is not a directory route ending in "/"';
  }

  const namespace = FORBIDDEN_ROUTE_NAMESPACES.find(candidate => route.startsWith(candidate));
  if (namespace) return `is published under the forbidden namespace ${namespace}`;

  const segments = route.split('/').slice(1, -1);
  const rest = segments[0] === 'ko' ? segments.slice(1) : segments;
  if (rest.length === 0) return null;

  if (rest.length > 1) return 'is not "/<slug>/" or "/ko/<slug>/"';
  if (!SLUG_PATTERN.test(rest[0])) {
    return `slug ${JSON.stringify(rest[0])} must be lowercase kebab-case`;
  }
  if (rest[0] === 'ko') return 'slug "ko" is reserved for the Korean namespace';

  return null;
}

/** Every URL a page hands the browser: links, scripts, images, stylesheets. */
function referencedUrls(html) {
  return [...html.matchAll(/(?:\bhref|\bsrc)\s*=\s*"([^"]*)"/gu)].map(match => match[1]);
}

/**
 * The file a site-relative path addresses, or null when the path is not one a
 * static host could serve from this tree.
 *
 * @param {string} distDirectory
 * @param {string} pathname
 * @returns {string | null}
 */
function outputPathFor(distDirectory, pathname) {
  const segments = pathname.split('/').slice(1);
  if (segments.some(segment => segment === '.' || segment === '..')) return null;

  const tail = pathname.endsWith('/') ? `${pathname.slice(1)}index.html` : pathname.slice(1);

  return join(distDirectory, ...tail.split('/'));
}

/**
 * Checks one referenced URL, reporting the reason it may not be published.
 *
 * @param {string} distDirectory
 * @param {string} reference
 * @returns {string | null}
 */
function referenceIssue(distDirectory, reference) {
  const value = reference.trim();

  if (value === '') return 'carries an empty href or src';
  if (value.startsWith('#')) return null;
  if (OPAQUE_SCHEME.test(value)) return null;
  if (/^javascript:/iu.test(value)) return `references the javascript: URL ${JSON.stringify(value)}`;
  if (value.startsWith('//')) return `references the protocol-relative URL ${JSON.stringify(value)}`;

  let pathname = value;

  if (/^[a-z][a-z0-9+.-]*:/iu.test(value)) {
    let url;
    try {
      url = new URL(value);
    } catch {
      return `references the unparseable URL ${JSON.stringify(value)}`;
    }

    const host = url.host.toLowerCase();
    const forbidden = FORBIDDEN_HOSTS.find(name => host === name || host.endsWith(`.${name}`)
      || host.startsWith(`${name}:`));
    if (forbidden) return `references ${JSON.stringify(value)} on the forbidden host ${forbidden}`;

    // An external destination is the author's business; only this site's own
    // addresses have to resolve to something the build produced.
    if (url.origin !== PRODUCTION_ORIGIN) return null;

    pathname = url.pathname;
  } else if (!value.startsWith('/')) {
    return `references ${JSON.stringify(value)} relatively; every internal link is site-absolute`;
  }

  pathname = pathname.split('#')[0].split('?')[0];

  const namespace = FORBIDDEN_ROUTE_NAMESPACES.find(candidate => pathname.startsWith(candidate));
  if (namespace) return `references ${pathname}, in the forbidden namespace ${namespace}`;

  const path = outputPathFor(distDirectory, pathname);
  if (path === null) return `references ${pathname}, which is not a servable path`;
  if (!existsSync(path)) return `references ${pathname}, which the build did not produce`;

  return null;
}

/**
 * Checks the head metadata of one page.
 *
 * @param {{route: string, html: string}} page
 * @param {string | null} canonical the page's canonical when it is usable
 * @returns {string[]}
 */
function metadataIssues(page, canonical) {
  const issues = [];

  const titles = [...page.html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/giu)];
  if (titles.length !== 1) issues.push(`declares ${titles.length} title elements, expected exactly 1`);
  else if (titles[0][1].trim() === '') issues.push('declares an empty title');

  const descriptions = readMetaElements(page.html)
    .filter(meta => (meta.name ?? '').toLowerCase() === 'description');
  if (descriptions.length !== 1) {
    issues.push(`declares ${descriptions.length} description meta elements, expected exactly 1`);
  } else if ((descriptions[0].content ?? '').trim() === '') {
    issues.push('declares an empty description');
  }

  const language = /<html\b[^>]*\blang="([^"]*)"/iu.exec(page.html)?.[1];
  const expected = localeOf(page.route);
  if (language !== expected) {
    issues.push(`declares lang ${JSON.stringify(language ?? null)}, expected ${JSON.stringify(expected)}`);
  }

  const ogUrls = readMetaElements(page.html)
    .filter(meta => (meta.property ?? '').toLowerCase() === 'og:url')
    .map(meta => meta.content ?? '');
  if (ogUrls.length !== 1) {
    issues.push(`declares ${ogUrls.length} og:url properties, expected exactly 1`);
  } else if (canonical !== null && ogUrls[0] !== canonical) {
    issues.push(`declares og:url ${JSON.stringify(ogUrls[0])}, which is not the canonical ${canonical}`);
  }

  return issues;
}

/**
 * Checks the structured data of one page.
 *
 * @param {{route: string, html: string}} page
 * @param {string | null} canonical
 * @returns {string[]}
 */
function structuredDataIssues(page, canonical) {
  const issues = [];
  const sources = jsonLdSources(page.html);

  if (sources.length === 0) return ['carries no structured data'];

  for (const source of sources) {
    let document;
    try {
      document = JSON.parse(source);
    } catch (error) {
      issues.push(
        `embeds structured data that does not parse: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }

    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      issues.push('embeds a structured-data document that is not an object');
      continue;
    }

    if (document['@context'] !== 'https://schema.org') {
      issues.push(`embeds structured data with @context ${JSON.stringify(document['@context'] ?? null)}`);
    }

    const party = document.publisher ?? document;
    if (party?.name !== PUBLISHER_NAME) {
      issues.push(`embeds structured data naming publisher ${JSON.stringify(party?.name ?? null)}`);
    }

    if (document['@type'] !== 'BlogPosting') continue;

    if (canonical !== null && document.url !== canonical) {
      issues.push(`embeds a BlogPosting with url ${JSON.stringify(document.url ?? null)}, not ${canonical}`);
    }
    if (canonical !== null && document.mainEntityOfPage !== canonical) {
      issues.push(
        `embeds a BlogPosting with mainEntityOfPage ${JSON.stringify(document.mainEntityOfPage ?? null)}, not ${canonical}`,
      );
    }
    if (document.inLanguage !== localeOf(page.route)) {
      issues.push(`embeds a BlogPosting in language ${JSON.stringify(document.inLanguage ?? null)}`);
    }
    if (document.author?.name !== PUBLISHER_NAME) {
      issues.push(`embeds a BlogPosting authored by ${JSON.stringify(document.author?.name ?? null)}`);
    }
  }

  return issues;
}

/**
 * The alternates a page advertises, as `hreflang` and absolute href.
 *
 * @param {string} html
 */
function alternatesOf(html) {
  return readLinkElements(html)
    .filter(link => link.rel?.toLowerCase() === 'alternate' && link.hreflang !== null)
    .map(link => ({ lang: link.hreflang ?? '', href: link.href ?? '' }));
}

/**
 * Checks that a page's `hreflang` set is on-origin, self-inclusive, built, and
 * reciprocated by every page it names.
 *
 * @param {{route: string, html: string}} page
 * @param {string | null} canonical
 * @param {Map<string, {route: string, html: string}>} pagesByUrl
 * @returns {string[]}
 */
function alternateIssues(page, canonical, pagesByUrl) {
  const issues = [];
  const alternates = alternatesOf(page.html);
  if (alternates.length === 0) return issues;

  for (const alternate of alternates) {
    if (!ALTERNATE_LANGUAGES.includes(alternate.lang)) {
      issues.push(`advertises hreflang ${JSON.stringify(alternate.lang)}`);
    }

    if (!alternate.href.startsWith(`${PRODUCTION_ORIGIN}/`)) {
      issues.push(`advertises the off-origin alternate ${JSON.stringify(alternate.href)}`);
      continue;
    }

    if (alternate.lang === 'x-default') continue;

    const target = pagesByUrl.get(alternate.href);
    if (!target) {
      issues.push(`advertises the alternate ${alternate.href}, which the build did not produce`);
      continue;
    }

    if (canonical === null) continue;

    if (!alternatesOf(target.html).some(back => back.href === canonical)) {
      issues.push(`advertises ${alternate.href}, which does not reciprocate with ${canonical}`);
    }
  }

  const hrefs = alternates.map(alternate => alternate.href);

  if (canonical !== null && !hrefs.includes(canonical)) {
    issues.push(`advertises alternates that never name this page's own canonical ${canonical}`);
  }

  const defaults = alternates.filter(alternate => alternate.lang === 'x-default');
  for (const fallback of defaults) {
    if (!alternates.some(alternate => alternate.lang !== 'x-default' && alternate.href === fallback.href)) {
      issues.push(`advertises x-default ${fallback.href}, which no hreflang names`);
    }
  }

  return issues;
}

/**
 * Checks the RSS autodiscovery link of one page.
 *
 * Exactly one, on the production origin, titled, and pointing at the feed for
 * the locale the page is published in — a Korean page offering the English feed
 * would silently subscribe a reader to a language they did not ask for.
 *
 * @param {{route: string, html: string}} page
 * @returns {string[]}
 */
function feedDiscoveryIssues(page) {
  const links = readLinkElements(page.html)
    .filter(link => (link.type ?? '').toLowerCase() === 'application/rss+xml');

  if (links.length !== 1) {
    return [`declares ${links.length} RSS autodiscovery links, expected exactly 1`];
  }

  const [link] = links;
  const issues = [];
  const expected = `${PRODUCTION_ORIGIN}${localeOf(page.route) === 'ko' ? '/ko/rss.xml' : '/rss.xml'}`;

  if (!(link.rel ?? '').toLowerCase().split(/\s+/u).includes('alternate')) {
    issues.push(`declares an RSS link with rel ${JSON.stringify(link.rel ?? null)}, expected "alternate"`);
  }

  if (link.href !== expected) {
    issues.push(`advertises the feed ${JSON.stringify(link.href ?? null)}, expected ${expected}`);
  }

  if ((link.title ?? '').trim() === '') issues.push('advertises an RSS feed with no title');

  return issues;
}

/**
 * Checks one feed: static XML, absolute production URLs only, items that were
 * actually built, and no item from the other locale.
 *
 * @param {string} distDirectory
 * @param {string} feedPath
 * @param {string} locale
 * @param {Set<string>} builtUrls
 * @returns {{issues: string[], items: number}}
 */
function feedIssues(distDirectory, feedPath, locale, builtUrls) {
  const path = join(distDirectory, ...feedPath.slice(1).split('/'));
  if (!existsSync(path)) return { issues: [], items: 0 };

  const xml = readFileSync(path, 'utf8');
  const issues = [];

  if (!/<rss\b[^>]*version="2\.0"/u.test(xml)) issues.push('is not an RSS 2.0 document');

  for (const match of xml.matchAll(/<(link|guid)\b[^>]*>([\s\S]*?)<\/\1>/gu)) {
    const value = match[2].trim();
    if (!value.startsWith(`${PRODUCTION_ORIGIN}/`)) {
      issues.push(`publishes ${JSON.stringify(value)}, which is not an absolute production URL`);
    }
  }

  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gu)];

  for (const item of items) {
    const link = /<link>([\s\S]*?)<\/link>/u.exec(item[1])?.[1].trim() ?? '';
    if (!link.startsWith(`${PRODUCTION_ORIGIN}/`)) continue;

    const { pathname } = new URL(link);
    const korean = pathname.startsWith('/ko/');

    if (locale === 'ko' && !korean) issues.push(`publishes the English item ${pathname}`);
    if (locale === 'en' && korean) issues.push(`publishes the Korean item ${pathname}`);
    if (!builtUrls.has(link)) issues.push(`publishes ${pathname}, which the build did not produce`);
  }

  return { issues: issues.map(issue => `${feedPath}: ${issue}`), items: items.length };
}

/**
 * Checks `robots.txt`: exactly one `Sitemap:` line, naming the canonical
 * sitemap and nothing else.
 *
 * @param {string} distDirectory
 * @returns {string[]}
 */
function robotsIssues(distDirectory) {
  const path = join(distDirectory, 'robots.txt');
  if (!existsSync(path)) return [];

  const text = readFileSync(path, 'utf8');
  const issues = [];

  const sitemaps = [...text.matchAll(/^\s*sitemap\s*:\s*(\S+)\s*$/gimu)].map(match => match[1]);
  const canonical = `${PRODUCTION_ORIGIN}/sitemap.xml`;

  if (sitemaps.length !== 1) {
    issues.push(`names ${sitemaps.length} Sitemap directives, expected exactly 1`);
  }

  for (const sitemap of sitemaps.filter(candidate => candidate !== canonical)) {
    issues.push(`names the sitemap ${JSON.stringify(sitemap)}, not ${canonical}`);
  }

  issues.push(...forbiddenHostIssues(text));

  return issues.map(issue => `robots.txt: ${issue}`);
}

/**
 * Checks `llms.txt`: public purpose and public production routes only.
 *
 * @param {string} distDirectory
 * @param {Set<string>} builtUrls
 * @returns {string[]}
 */
function llmsIssues(distDirectory, builtUrls) {
  const path = join(distDirectory, 'llms.txt');
  if (!existsSync(path)) return [];

  const text = readFileSync(path, 'utf8');
  const issues = [...forbiddenHostIssues(text)];

  const address = /[\w.+-]+@[\w-]+\.[\w.-]+/u.exec(text);
  if (address) issues.push(`names the address ${JSON.stringify(address[0])}`);

  const credential = /(?:api[_-]?key|api[_-]?token|access[_-]?token|secret|password|credential)/iu
    .exec(text);
  if (credential) issues.push(`names the credential field ${JSON.stringify(credential[0])}`);

  for (const match of text.matchAll(/https:\/\/blog\.restatolabs\.com[^\s)\]<>"'`]*/gu)) {
    const url = match[0].replace(/[.,;:]+$/u, '');
    const { pathname } = new URL(url);

    const namespace = FORBIDDEN_ROUTE_NAMESPACES.find(candidate => pathname.startsWith(candidate));
    if (namespace) {
      issues.push(`names ${pathname}, in the forbidden namespace ${namespace}`);
      continue;
    }

    const target = outputPathFor(distDirectory, pathname);
    if (!builtUrls.has(url) && (target === null || !existsSync(target))) {
      issues.push(`names ${pathname}, which the build did not produce`);
    }
  }

  return issues.map(issue => `llms.txt: ${issue}`);
}

/** @param {string} text */
function forbiddenHostIssues(text) {
  return FORBIDDEN_HOSTS
    .filter(host => text.includes(host))
    .map(host => `names the forbidden host ${host}`);
}

/**
 * Every reason the rendered output may not be published, with what was found.
 *
 * @param {string} distDirectory
 * @returns {{issues: string[], summary: DistSummary}}
 */
export function inspectDist(distDirectory) {
  if (!existsSync(distDirectory)) {
    return { issues: [`${distDirectory} does not exist; build before verifying`], summary: emptySummary() };
  }

  /** @type {string[]} */
  const issues = [];
  const files = readOutputFiles(distDirectory);
  const pages = readRenderedPages(distDirectory);

  if (pages.length === 0) issues.push(`${distDirectory} contains no rendered HTML page`);

  if (files.length > MAX_FILES) {
    issues.push(`the output holds ${files.length} files, over the ${MAX_FILES.toLocaleString('en-US')}-file limit`);
  }

  for (const file of files) {
    if (file.bytes > MAX_FILE_BYTES) {
      issues.push(`${file.relativePath} is ${file.bytes} bytes, over the 25 MiB per-file limit`);
    }

    const suffix = FORBIDDEN_FILE_SUFFIXES.find(candidate => file.relativePath.toLowerCase().endsWith(candidate));
    if (suffix) issues.push(`${file.relativePath} is a forbidden ${suffix} application asset`);
  }

  for (const required of REQUIRED_OUTPUT_FILES) {
    if (!existsSync(join(distDirectory, ...required.split('/')))) {
      issues.push(`${required} is missing from the rendered output`);
    }
  }

  // The sitemap's own rules decide which canonicals are usable and how a page is
  // dated, so the gate and the generator can never disagree about what the site
  // publishes or when it last changed.
  const { entries: indexable, issues: canonicalIssues } = collectSitemapEntries(pages);
  issues.push(...canonicalIssues);

  /** @type {Map<string, {route: string, html: string}>} */
  const pagesByUrl = new Map();
  /** @type {string[]} */
  const forbiddenRoutes = [];

  for (const page of pages) {
    const hrefs = canonicalHrefs(page.html);
    const canonical = hrefs.length === 1 && canonicalIssue(page.route, hrefs[0]) === null
      ? hrefs[0]
      : null;
    if (canonical !== null) pagesByUrl.set(canonical, page);
  }

  const builtUrls = new Set(pagesByUrl.keys());

  for (const page of pages) {
    /** @type {string[]} */
    const pageIssues = [];

    const route = routeIssue(page.route);
    if (route) {
      pageIssues.push(route);
      if (FORBIDDEN_ROUTE_NAMESPACES.some(candidate => page.route.startsWith(candidate))) {
        forbiddenRoutes.push(page.route);
      }
    }

    const hrefs = canonicalHrefs(page.html);
    const canonical = hrefs.length === 1 && canonicalIssue(page.route, hrefs[0]) === null
      ? hrefs[0]
      : null;

    pageIssues.push(...metadataIssues(page, canonical));
    pageIssues.push(...structuredDataIssues(page, canonical));
    pageIssues.push(...alternateIssues(page, canonical, pagesByUrl));
    pageIssues.push(...feedDiscoveryIssues(page));

    for (const reference of referencedUrls(page.html)) {
      const issue = referenceIssue(distDirectory, reference);
      if (issue) pageIssues.push(issue);
    }

    if (page.html.includes(OLD_ORIGIN)) pageIssues.push(`names the old origin ${OLD_ORIGIN}`);

    for (const token of FORBIDDEN_SCRIPT_TOKENS) {
      if (page.html.includes(token)) pageIssues.push(`loads the measurement or advertising token ${token}`);
    }

    issues.push(...[...new Set(pageIssues)].map(issue => `${page.route}: ${issue}`));
  }

  const sitemapPath = join(distDirectory, 'sitemap.xml');
  const sitemapEntries = existsSync(sitemapPath)
    ? readSitemapEntries(readFileSync(sitemapPath, 'utf8'))
    : [];

  if (existsSync(sitemapPath)) {
    const sitemapXml = readFileSync(sitemapPath, 'utf8');
    const listed = new Map(sitemapEntries.map(entry => [entry.loc, entry.lastmod]));
    const expected = new Map(indexable.map(entry => [entry.loc, entry.lastmod]));

    for (const url of [...listed.keys()].filter(url => !expected.has(url)).sort(compareCodePoints)) {
      issues.push(`sitemap.xml lists ${url}, which is not a canonical indexable page`);
    }
    for (const url of [...expected.keys()].filter(url => !listed.has(url)).sort(compareCodePoints)) {
      issues.push(`sitemap.xml omits the canonical indexable page ${url}`);
    }
    if (sitemapEntries.length !== listed.size) issues.push('sitemap.xml lists a URL more than once');

    // A lastmod must be exactly the value the page renders. A different date, a
    // dropped one, or one the page never claimed all tell a crawler something
    // the site does not say about itself.
    for (const [url, lastmod] of [...expected.entries()].sort(
      (left, right) => compareCodePoints(left[0], right[0]),
    )) {
      if (!listed.has(url) || listed.get(url) === lastmod) continue;

      issues.push(
        `sitemap.xml dates ${url} ${JSON.stringify(listed.get(url) ?? null)}, `
        + `but the page renders ${JSON.stringify(lastmod)}`,
      );
    }

    // Read off the document rather than off the parsed entries, which collapse a
    // repeated element away: a hand-edited file must not pass by being
    // unreadable in exactly the right way. A url block carrying two `<loc>`
    // elements is the sharp case — reading only the first would let an address
    // the site never published ride along inside a valid-looking entry.
    for (const block of sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/gu)) {
      const locs = [...block[1].matchAll(/<loc>([\s\S]*?)<\/loc>/gu)].map(found => found[1].trim());
      const label = locs.find(candidate => candidate !== '') ?? '(no loc)';

      if (locs.length !== 1) {
        issues.push(
          `sitemap.xml declares ${locs.length} loc elements in one url block (${label}), `
          + 'expected exactly 1',
        );
      } else if (locs[0] === '') {
        issues.push('sitemap.xml declares a url block with an empty loc');
      }

      const values = [...block[1].matchAll(/<lastmod>([\s\S]*?)<\/lastmod>/gu)]
        .map(found => found[1].trim());

      if (values.length > 1) {
        issues.push(`sitemap.xml declares ${values.length} lastmod values for ${label}`);
      }

      for (const value of values) {
        const issue = sitemapDateIssue(value);
        if (issue) {
          issues.push(`sitemap.xml dates ${label} with ${JSON.stringify(value)}, which ${issue}`);
        }
      }
    }
  }

  /** @type {Record<string, number>} */
  const feedItems = {};
  for (const [feedPath, locale] of Object.entries(FEEDS)) {
    const report = feedIssues(distDirectory, feedPath, locale, builtUrls);
    issues.push(...report.issues);
    feedItems[feedPath] = report.items;
  }

  issues.push(...robotsIssues(distDirectory));
  issues.push(...llmsIssues(distDirectory, builtUrls));

  // Split by locale rather than by kind: the gate knows which namespace a route
  // is in, and nothing else. Which pages are articles is the inventory's answer,
  // and inventing one here would be a second, disagreeing source of truth.
  const korean = pages.filter(page => localeOf(page.route) === 'ko').length;

  return {
    // Deduplicated: the sitemap rules and the page rules deliberately overlap on
    // structured data, so one defect can be described identically twice.
    issues: [...new Set(issues)],
    summary: {
      files: files.length,
      pages: pages.length,
      indexable: indexable.length,
      english: pages.length - korean,
      korean,
      sitemapUrls: sitemapEntries.length,
      datedUrls: sitemapEntries.filter(entry => entry.lastmod !== null).length,
      feedItems,
      forbiddenRoutes,
    },
  };
}

/**
 * @param {string} distDirectory
 * @returns {DistSummary}
 * @throws {DistVerificationError} listing every reason the output is unpublishable
 */
export function verifyDist(distDirectory) {
  const { issues, summary } = inspectDist(distDirectory);
  if (issues.length > 0) throw new DistVerificationError(issues);

  return summary;
}

/** @param {string[]} argv */
function main(argv) {
  if (argv.length > 1 || argv[0]?.startsWith('-')) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(EXIT_USAGE);
  }

  const distDirectory = argv[0] ?? fileURLToPath(new URL('../dist', import.meta.url));

  try {
    const summary = verifyDist(distDirectory);
    process.stdout.write(
      `${distDirectory} is publishable: ${summary.pages} pages `
      + `(${summary.english} English, ${summary.korean} Korean), `
      + `${summary.sitemapUrls} sitemap URLs (${summary.datedUrls} dated), `
      + `${Object.entries(summary.feedItems).map(([path, count]) => `${count} items in ${path}`).join(', ')}, `
      + `${summary.files} files\n`,
    );
  } catch (error) {
    if (!(error instanceof DistVerificationError)) throw error;

    process.stderr.write(`${error.message}\n`);
    process.exit(EXIT_OUTPUT);
  }
}

// Only when run as a command: the tests import this module.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
