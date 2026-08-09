#!/usr/bin/env node
/**
 * Live release verification: proof that the production origin is serving the
 * commit we think it is, and serving it correctly.
 *
 * `verify-dist.mjs` proves what a build *would* publish. This proves what a
 * deployment *is* publishing, which is a different claim: a build can be
 * perfect and still be behind a stale deployment, a mis-pointed domain, or a
 * cached edge. The two facts that make this evidence rather than reassurance
 * are the exact URL and the deployed commit — a cache-busted request that
 * happens to succeed proves nothing about the canonical address, and a page
 * that renders proves nothing about which commit produced it.
 *
 * Cloudflare Pages publishes no response header naming the source commit, so
 * the deployment states it itself: `BaseLayout.astro` renders a
 * `restatolabs:deployment-commit` meta element from `CF_PAGES_COMMIT_SHA` on
 * the production surface only. Every indexable page must carry exactly one, and
 * every one must equal the commit this run was told to expect.
 *
 * Fail-closed throughout, in two senses. Every defect is collected and the run
 * fails if any is found; and the report is written **atomically, only after a
 * fully completed inspection**, because a half-written report reads as a
 * partial pass. A run that cannot finish leaves no report at all.
 *
 * Nothing here sends credentials, and nothing it records could carry one: the
 * report holds public URLs, public metadata and issue text.
 *
 * Usage:
 *   node scripts/verify-live.mjs \
 *     --origin https://blog.restatolabs.com \
 *     --expected-commit "$(git rev-parse origin/master)" \
 *     --report artifacts/live-verification.json
 */

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRODUCTION_ORIGIN, readSitemapEntries } from './generate-sitemap.mjs';

/** The meta element a production deployment names its commit in. */
export const DEPLOYMENT_COMMIT_META = 'restatolabs:deployment-commit';

/** A git commit: forty lowercase hex characters, and nothing else. */
export const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/u;

/** How many requests may be in flight at once. Polite, and bounded. */
export const DEFAULT_CONCURRENCY = 6;

/** Per-request budget. A live check that hangs is a failed live check. */
export const DEFAULT_TIMEOUT_MS = 15_000;

/** Hosts that must never appear in anything the live site hands out. */
const FORBIDDEN_HOSTS = [
  'restato.github.io',
  'pages.dev',
  'workers.dev',
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
];

/** The publisher every page and every article must name. */
const PUBLISHER_NAME = 'Restato Labs';

/** Fragments that mean an advertising vendor is present. */
const AD_TOKENS = ['adsbygoogle', 'pagead2', 'googlesyndication', 'partner.googleadservices'];

/** The discovery surfaces a release must serve. */
const DISCOVERY = {
  robots: '/robots.txt',
  sitemap: '/sitemap.xml',
  llms: '/llms.txt',
};

/** Each feed and the locale prefix its items must carry. */
const FEEDS = { '/rss.xml': 'en', '/ko/rss.xml': 'ko' };

const USAGE = [
  'usage: node scripts/verify-live.mjs \\',
  '  --origin https://blog.restatolabs.com \\',
  '  --expected-commit <40-hex-sha> \\',
  '  --report artifacts/live-verification.json \\',
  '  [--timeout-ms 15000] [--concurrency 6]',
].join('\n');

/** Wrong invocation. */
const EXIT_USAGE = 2;
/** The deployment does not satisfy the release contract. */
const EXIT_OUTPUT = 1;

/** Raised with every issue found, so one run reports the whole repair list. */
export class VerifyLiveError extends Error {
  /** @param {string[]} issues */
  constructor(issues) {
    super(`the live deployment is not verified:\n  ${issues.join('\n  ')}`);
    this.name = 'VerifyLiveError';
    /** @type {string[]} */
    this.issues = issues;
  }
}

/** Raised for a malformed invocation, which is a different exit code. */
export class VerifyLiveUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VerifyLiveUsageError';
  }
}

/**
 * The one origin this command may check, unless a test explicitly opts out.
 *
 * Same discipline as everywhere else: exact origin, no credentials, no query,
 * no fragment, no path below the root, and a spelling that round-trips.
 *
 * @param {string} value
 * @param {boolean} allowAny whether a non-production origin is permitted
 */
function validateOrigin(value, allowAny) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new VerifyLiveUsageError(`--origin ${JSON.stringify(value)} must be an absolute URL`);
  }

  if (url.username !== '' || url.password !== '') {
    throw new VerifyLiveUsageError('--origin must carry no credentials');
  }
  if (url.search !== '' || url.hash !== '' || value.includes('?') || value.includes('#')) {
    throw new VerifyLiveUsageError('--origin must carry no query or fragment');
  }
  if (url.pathname !== '/') {
    throw new VerifyLiveUsageError('--origin must be the origin root');
  }
  if (value !== url.origin && value !== `${url.origin}/`) {
    throw new VerifyLiveUsageError('--origin must be spelled canonically');
  }
  if (!allowAny && url.origin !== PRODUCTION_ORIGIN) {
    throw new VerifyLiveUsageError(`--origin must be ${PRODUCTION_ORIGIN}`);
  }

  return url.origin;
}

/**
 * The parsed command line, or a usage error.
 *
 * Every option is required except the two budgets, and an unknown option is an
 * error rather than something to ignore: a misspelled flag that silently does
 * nothing would let a run claim to have checked something it did not.
 *
 * @param {string[]} argv
 */
export function parseLiveArguments(argv) {
  const names = {
    '--origin': 'origin',
    '--expected-commit': 'expectedCommit',
    '--report': 'report',
    '--timeout-ms': 'timeoutMs',
    '--concurrency': 'concurrency',
  };
  /** @type {Record<string, string>} */
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);

    const key = names[name];
    if (key === undefined) throw new VerifyLiveUsageError(`unknown option ${argument}\n${USAGE}`);

    if (separator !== -1) {
      options[key] = argument.slice(separator + 1);
      continue;
    }

    const value = argv[index + 1];
    if (value === undefined) throw new VerifyLiveUsageError(`${name} needs a value\n${USAGE}`);
    options[key] = value;
    index += 1;
  }

  for (const required of ['origin', 'expectedCommit', 'report']) {
    if (typeof options[required] !== 'string' || options[required] === '') {
      throw new VerifyLiveUsageError(`--${required.replace(/[A-Z]/gu, m => `-${m.toLowerCase()}`)} is required\n${USAGE}`);
    }
  }

  // Always the production origin. There is deliberately no flag to relax this:
  // a report headed "passed" for some other origin would look like evidence and
  // be worth nothing. The local-origin seam is programmatic, for the mock-server
  // tests, and is unreachable from the command line.
  const origin = validateOrigin(/** @type {string} */ (options.origin), false);

  const expectedCommit = /** @type {string} */ (options.expectedCommit);
  if (!COMMIT_SHA_PATTERN.test(expectedCommit)) {
    throw new VerifyLiveUsageError(
      `--expected-commit ${JSON.stringify(expectedCommit)} must be 40 lowercase hex characters\n${USAGE}`,
    );
  }

  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(options.timeoutMs);
  const concurrency = options.concurrency === undefined
    ? DEFAULT_CONCURRENCY
    : Number(options.concurrency);

  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new VerifyLiveUsageError('--timeout-ms must be a positive integer');
  }
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new VerifyLiveUsageError('--concurrency must be a positive integer');
  }

  return {
    origin,
    expectedCommit,
    report: /** @type {string} */ (options.report),
    timeoutMs,
    concurrency,
  };
}

/**
 * The reason a URL is not a canonical, on-origin address, or null.
 *
 * The same rule the sitemap generator applies at build time, applied here to
 * what is actually being served: absolute, no credentials, no query, no
 * fragment, on this origin, and spelled so it round-trips. Two spellings of one
 * address are two entries for one page, and a query string is how a
 * cache-busted URL sneaks into evidence.
 */
function canonicalUrlIssue(value, origin) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'is not an absolute URL';
  }

  if (url.username !== '' || url.password !== '') return 'carries credentials';
  if (url.search !== '' || url.hash !== '') return 'carries a query or fragment';
  if (value.includes('?') || value.includes('#')) return 'carries a query or fragment';
  if (url.origin !== origin) return `is not served from ${origin}`;
  if (url.toString() !== value) return 'is not spelled canonically';

  return null;
}

/** One double-quoted attribute of a tag, or null. */
function readAttribute(tag, name) {
  const match = new RegExp(String.raw`\b${name}\s*=\s*"([^"]*)"`, 'iu').exec(tag);

  return match ? match[1] : null;
}

function elements(html, tagName) {
  return [...html.matchAll(new RegExp(String.raw`<${tagName}\b[^>]*>`, 'giu'))].map(m => m[0]);
}

/**
 * Fetches one URL without following a redirect, so a redirect is a fact this
 * command decides about rather than one the client hides.
 *
 * @returns {Promise<{url: string, status: number, headers: Headers, body: string}>}
 */
async function fetchOnce(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'user-agent': 'restatolabs-live-verifier' },
    });
    const body = await response.text();

    return { url, status: response.status, headers: response.headers, body };
  } catch (error) {
    const aborted = controller.signal.aborted;

    throw new Error(aborted
      ? `${url}: timed out after ${timeoutMs}ms`
      : `${url}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs tasks with a bounded number in flight, preserving input order. */
async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;

  async function run() {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));

  return results;
}

/**
 * Fetches one resource, following same-origin redirects only.
 *
 * A redirect that leaves the origin is refused rather than followed: it is
 * exactly how a mis-pointed domain or a hijacked route would look, and
 * following it would validate somebody else's site.
 */
async function fetchResource(origin, path, timeoutMs) {
  const issues = [];
  let url = `${origin}${path}`;
  let response = null;

  try {
    response = await fetchOnce(url, timeoutMs);
  } catch (error) {
    // A transport failure is a finding, not a crash: it is collected like any
    // other defect so one run reports the whole repair list.
    issues.push(error instanceof Error ? error.message : String(error));

    return { path, url, response: null, issues };
  }

  // Every redirect is a failure, same-origin included. The claim this command
  // makes is that a specific URL served specific bytes; a redirect means the
  // canonical address is not the address that answered, and following one would
  // attest to a URL nobody checked. `/example/` redirecting to
  // `/example/index.html` is still not `/example/`.
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    issues.push(location === null
      ? `${path}: redirected with ${response.status} and no location; a canonical URL must answer 200 directly`
      : `${path}: redirects (${response.status}) to ${new URL(location, url).href}; a canonical URL must answer 200 directly`);
  }

  return { path, url, response, issues };
}

/** Every URL a page hands the browser. */
function referencedUrls(html) {
  return [...html.matchAll(/(?:\bhref|\bsrc)\s*=\s*"([^"]*)"/gu)].map(match => match[1]);
}

/**
 * Inspects one HTML page against the live contract.
 *
 * @returns {{route: string, result: object, issues: string[]}}
 */
function inspectPage(origin, path, response, expectedCommit) {
  const issues = [];
  const html = response.body;
  const label = path;

  if (response.status !== 200) {
    return {
      route: path,
      result: { route: path, status: response.status, title: null, canonical: null, lang: null, schemaTypes: [], alternates: [], adUnits: 0, deploymentCommit: null },
      issues: [`${label}: responded ${response.status}, expected 200`],
    };
  }

  const titles = [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/giu)].map(m => m[1].trim());
  if (titles.length !== 1) issues.push(`${label}: has ${titles.length} title elements, expected exactly 1`);
  else if (titles[0] === '') issues.push(`${label}: has an empty title`);

  const links = elements(html, 'link');
  const canonicals = links
    .filter(tag => (readAttribute(tag, 'rel') ?? '').toLowerCase() === 'canonical')
    .map(tag => readAttribute(tag, 'href') ?? '');

  const lang = /<html\b[^>]*\blang="([^"]*)"/iu.exec(html)?.[1] ?? null;
  const expectedLang = path === '/ko/' || path.startsWith('/ko/') ? 'ko' : 'en';
  if (lang !== expectedLang) {
    issues.push(`${label}: declares lang ${JSON.stringify(lang)}, expected ${JSON.stringify(expectedLang)}`);
  }

  let canonical = null;
  if (canonicals.length !== 1) {
    issues.push(`${label}: declares ${canonicals.length} canonical links, expected exactly 1`);
  } else {
    canonical = canonicals[0];
    const expected = `${origin}${path}`;
    if (canonical !== expected) {
      issues.push(`${label}: canonical ${JSON.stringify(canonical)} is not ${expected}`);
    }
  }

  const schemaTypes = [];
  const scripts = [...html.matchAll(
    /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/giu,
  )].map(m => m[1]);

  if (scripts.length === 0) issues.push(`${label}: carries no structured data`);
  for (const source of scripts) {
    let document;
    try {
      document = JSON.parse(source);
    } catch (error) {
      issues.push(`${label}: structured data does not parse: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    schemaTypes.push(String(document?.['@type'] ?? 'unknown'));

    if (document?.['@context'] !== 'https://schema.org') {
      issues.push(`${label}: structured data declares @context ${JSON.stringify(document?.['@context'] ?? null)}`);
    }

    // A BlogPosting identifies this page, so its URL must be the canonical.
    // Organization and WebSite documents identify site-wide entities and may
    // correctly keep the production root URL on every page that embeds them.
    if (document?.['@type'] === 'BlogPosting'
      && typeof document.url === 'string'
      && canonical !== null
      && document.url !== canonical) {
      issues.push(`${label}: structured data claims url ${JSON.stringify(document.url)}, not the canonical ${canonical}`);
    }
    if (typeof document?.inLanguage === 'string' && document.inLanguage !== expectedLang) {
      issues.push(`${label}: structured data declares inLanguage ${JSON.stringify(document.inLanguage)}, expected ${JSON.stringify(expectedLang)}`);
    }
    if (document?.publisher !== undefined && document.publisher?.name !== PUBLISHER_NAME) {
      issues.push(`${label}: structured data names publisher ${JSON.stringify(document.publisher?.name ?? null)}, expected ${PUBLISHER_NAME}`);
    }

    // An article is the one type this site always attributes to itself.
    if (document?.['@type'] === 'BlogPosting') {
      if (document.author?.name !== PUBLISHER_NAME) {
        issues.push(`${label}: BlogPosting names author ${JSON.stringify(document.author?.name ?? null)}, expected ${PUBLISHER_NAME}`);
      }
      if (document.publisher?.name !== PUBLISHER_NAME) {
        issues.push(`${label}: BlogPosting names publisher ${JSON.stringify(document.publisher?.name ?? null)}, expected ${PUBLISHER_NAME}`);
      }
      if (typeof document.url !== 'string') {
        issues.push(`${label}: BlogPosting declares no url to compare with the canonical`);
      }
    }
  }

  const alternates = links
    .filter(tag => (readAttribute(tag, 'rel') ?? '').toLowerCase() === 'alternate'
      && readAttribute(tag, 'hreflang') !== null)
    .map(tag => ({ lang: readAttribute(tag, 'hreflang') ?? '', href: readAttribute(tag, 'href') ?? '' }));

  for (const alternate of alternates) {
    if (!alternate.href.startsWith(`${origin}/`)) {
      issues.push(`${label}: advertises the off-origin alternate ${JSON.stringify(alternate.href)}`);
    }
  }

  const markers = [...html.matchAll(
    new RegExp(String.raw`<meta\b[^>]*name="${DEPLOYMENT_COMMIT_META}"[^>]*>`, 'giu'),
  )].map(tag => readAttribute(tag, 'content') ?? '');

  let deploymentCommit = null;
  if (markers.length !== 1) {
    issues.push(`${label}: carries ${markers.length} deployment commit markers, expected exactly 1`);
  } else if (!COMMIT_SHA_PATTERN.test(markers[0])) {
    issues.push(`${label}: deployment commit marker ${JSON.stringify(markers[0])} is not a 40-character SHA`);
  } else {
    deploymentCommit = markers[0];
    if (deploymentCommit !== expectedCommit) {
      issues.push(`${label}: is serving commit ${deploymentCommit}, expected ${expectedCommit}`);
    }
  }

  const adUnits = [...html.matchAll(/<ins\b[^>]*class="[^"]*adsbygoogle/giu)].length;
  const adTokens = AD_TOKENS.filter(token => html.includes(token));
  if (adTokens.length > 0) {
    issues.push(`${label}: carries unexpected advertising (${adTokens.join(', ')})`);
  }

  for (const reference of referencedUrls(html)) {
    if (!/^[a-z][a-z0-9+.-]*:/iu.test(reference)) continue;

    let host;
    try {
      host = new URL(reference).host.toLowerCase();
    } catch {
      continue;
    }

    const forbidden = FORBIDDEN_HOSTS.find(name => host === name || host.endsWith(`.${name}`)
      || host.startsWith(`${name}:`));
    if (forbidden && new URL(reference).origin !== origin) {
      issues.push(`${label}: references ${JSON.stringify(reference)} on the forbidden host ${forbidden}`);
    }
  }

  const robots = [...html.matchAll(/<meta\b[^>]*name="robots"[^>]*>/giu)]
    .map(tag => (readAttribute(tag, 'content') ?? '').toLowerCase());
  const noindex = robots.some(content => content.split(',').map(t => t.trim())
    .some(directive => directive === 'noindex' || directive === 'none'));
  if (noindex) issues.push(`${label}: is listed in the sitemap but asks not to be indexed (noindex)`);

  return {
    route: path,
    result: {
      route: path,
      status: response.status,
      title: titles[0] ?? null,
      canonical,
      lang,
      schemaTypes,
      alternates,
      adUnits,
      deploymentCommit,
    },
    issues,
  };
}

/**
 * Runs the whole live inspection and writes the report.
 *
 * @param {{origin: string, expectedCommit: string, report: string,
 *   timeoutMs?: number, concurrency?: number, allowNonProductionOrigin?: boolean}} options
 * @returns {Promise<{passed: true, report: object}>}
 * @throws {VerifyLiveError} when the deployment does not satisfy the contract
 */
export async function verifyLive(options) {
  const origin = validateOrigin(options.origin, options.allowNonProductionOrigin === true);
  const { expectedCommit } = options;

  if (!COMMIT_SHA_PATTERN.test(expectedCommit)) {
    throw new VerifyLiveUsageError('--expected-commit must be 40 lowercase hex characters');
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;

  /** @type {string[]} */
  const issues = [];

  // Before anything is fetched, the target is cleared. The dangerous failure is
  // not a missing report — it is yesterday's *passing* report still sitting at
  // the path a reader treats as today's evidence. Removing it first means a run
  // that cannot finish leaves an absence, which is unmistakable, rather than a
  // stale pass, which is not. The final write is still atomic.
  rmSync(resolve(options.report), { force: true });

  // Discovery first: the sitemap decides which pages exist to be checked, so a
  // failure to read it ends the run rather than producing a thin report.
  const discoveryPaths = [DISCOVERY.robots, DISCOVERY.sitemap, DISCOVERY.llms, ...Object.keys(FEEDS)];
  const fetched = await mapWithConcurrency(
    discoveryPaths,
    concurrency,
    path => fetchResource(origin, path, timeoutMs),
  );

  /** @type {Record<string, {status: number, url: string}>} */
  const byPath = {};
  for (const item of fetched) {
    issues.push(...item.issues);
    byPath[item.path] = { status: item.response?.status ?? 0, url: item.url };
    if ((item.response?.status ?? 0) !== 200) {
      issues.push(`${item.path}: responded ${item.response?.status ?? 'nothing'}, expected 200`);
    }
  }

  // Every discovery surface is read for a host it must never name. A preview
  // host in `robots.txt` or the old origin in a feed is exactly the shape of a
  // deployment that is serving the wrong thing, and none of it is prose: these
  // are machine-readable files with no legitimate reason to mention any of them.
  for (const item of fetched) {
    const body = item.response?.body ?? '';
    for (const host of FORBIDDEN_HOSTS.filter(candidate => body.includes(candidate))) {
      // The origin under test may legitimately be a loopback address in a local
      // mock run; only hosts other than the one being checked are defects.
      if (origin.includes(host)) continue;
      issues.push(`${item.path}: names the forbidden host ${host}`);
    }
  }

  const sitemapBody = fetched.find(item => item.path === DISCOVERY.sitemap)?.response?.body ?? '';
  const sitemapEntries = readSitemapEntries(sitemapBody);
  const locs = sitemapEntries.map(entry => entry.loc);

  const seen = new Map();
  for (const loc of locs) seen.set(loc, (seen.get(loc) ?? 0) + 1);
  for (const [loc, count] of seen) {
    if (count > 1) issues.push(`sitemap.xml lists ${loc} ${count} times, expected once`);
  }

  /** @type {string[]} */
  const routes = [];
  for (const loc of [...new Set(locs)]) {
    const issue = canonicalUrlIssue(loc, origin);
    if (issue !== null) {
      issues.push(`sitemap.xml lists ${JSON.stringify(loc)}, which ${issue}`);
      continue;
    }

    routes.push(new URL(loc).pathname);
  }

  if (routes.length === 0) issues.push('sitemap.xml lists no page on this origin');

  // The sitemap defines what this run is supposed to inspect. If it could not be
  // read, the run has no scope — and a report describing an inspection that
  // never happened would read as a partial pass, so none is written at all.
  if (byPath[DISCOVERY.sitemap]?.status !== 200 || routes.length === 0) {
    throw new VerifyLiveError([
      ...issues,
      'the inspection could not be scoped, so no report was written',
    ]);
  }

  const robotsBody = fetched.find(item => item.path === DISCOVERY.robots)?.response?.body ?? '';
  const sitemapDirectives = [...robotsBody.matchAll(/^\s*sitemap\s*:\s*(\S+)\s*$/gimu)].map(m => m[1]);
  if (byPath[DISCOVERY.robots]?.status === 200) {
    if (sitemapDirectives.length !== 1) {
      issues.push(`robots.txt names ${sitemapDirectives.length} Sitemap directives, expected exactly 1`);
    } else if (sitemapDirectives[0] !== `${origin}/sitemap.xml`) {
      issues.push(`robots.txt names the sitemap ${JSON.stringify(sitemapDirectives[0])}, expected ${origin}/sitemap.xml`);
    }
  }

  const builtUrls = new Set(routes.map(route => `${origin}${route}`));

  for (const [feedPath, locale] of Object.entries(FEEDS)) {
    const body = fetched.find(item => item.path === feedPath)?.response?.body ?? '';
    if (byPath[feedPath]?.status !== 200) continue;

    if (!/<rss\b[^>]*version="2\.0"/u.test(body)) {
      issues.push(`${feedPath}: is not an RSS 2.0 document`);
      continue;
    }

    for (const match of body.matchAll(/<item>([\s\S]*?)<\/item>/gu)) {
      const link = /<link>([\s\S]*?)<\/link>/u.exec(match[1])?.[1].trim() ?? null;
      const guid = /<guid\b[^>]*>([\s\S]*?)<\/guid>/u.exec(match[1])?.[1].trim() ?? null;

      // A feed item is a promise that this exact URL is a page. Both the link
      // and the permalink guid have to keep it, and they have to agree: a
      // subscriber follows one, a deduplicating reader keys on the other.
      for (const [field, value] of [['link', link], ['guid', guid]]) {
        if (value === null) {
          issues.push(`${feedPath}: publishes an item with no ${field}`);
          continue;
        }

        const issue = canonicalUrlIssue(value, origin);
        if (issue !== null) {
          issues.push(`${feedPath}: publishes a ${field} ${JSON.stringify(value)}, which ${issue}`);
          continue;
        }

        if (!builtUrls.has(value)) {
          issues.push(`${feedPath}: publishes a ${field} ${value}, which the sitemap does not serve`);
          continue;
        }

        const korean = new URL(value).pathname.startsWith('/ko/');
        if (locale === 'ko' && !korean) issues.push(`${feedPath}: publishes the English ${field} ${value}`);
        if (locale === 'en' && korean) issues.push(`${feedPath}: publishes the Korean ${field} ${value}`);
      }

      if (link !== null && guid !== null && link !== guid) {
        issues.push(`${feedPath}: publishes an item whose link ${link} and guid ${guid} disagree`);
      }
    }
  }

  // Every page the sitemap claims, fetched with the same bounded concurrency.
  const pages = await mapWithConcurrency(
    routes,
    concurrency,
    route => fetchResource(origin, route, timeoutMs),
  );

  /** @type {object[]} */
  const routeResults = [];
  /** @type {Map<string, string[]>} */
  const alternatesByCanonical = new Map();
  /** @type {Set<string>} */
  const servedCanonicals = new Set();

  for (const item of pages) {
    issues.push(...item.issues);
    const inspection = inspectPage(origin, item.path, item.response ?? { status: 0, body: '' }, expectedCommit);
    issues.push(...inspection.issues);
    routeResults.push(inspection.result);

    if (inspection.result.canonical !== null) {
      servedCanonicals.add(inspection.result.canonical);
      alternatesByCanonical.set(
        inspection.result.canonical,
        inspection.result.alternates.map(alternate => alternate.href),
      );
    }
  }

  // Alternates are only checkable once every page has been read.
  for (const [canonical, hrefs] of alternatesByCanonical) {
    for (const href of hrefs) {
      if (href === canonical) continue;
      if (!href.startsWith(`${origin}/`)) continue;

      if (!servedCanonicals.has(href)) {
        issues.push(`${new URL(canonical).pathname}: advertises the alternate ${href}, which the sitemap does not serve`);
        continue;
      }

      if (!(alternatesByCanonical.get(href) ?? []).includes(canonical)) {
        issues.push(`${new URL(canonical).pathname}: advertises ${href}, which does not reciprocate`);
      }
    }
  }

  const observedCommits = [...new Set(routeResults
    .map(route => route.deploymentCommit)
    .filter(commit => commit !== null))];
  if (observedCommits.length > 1) {
    issues.push(`the deployment serves ${observedCommits.length} different commits: ${observedCommits.join(', ')}`);
  }

  const report = {
    passed: issues.length === 0,
    origin,
    expectedCommit,
    observedCommit: observedCommits.length === 1 ? observedCommits[0] : null,
    // Cloudflare Pages issues no stable deployment identifier in a response
    // header, and a sitemap URL is not one: it names an address, not a build.
    // The honest answer is null with the reason attached, because the field a
    // reader should trust for provenance is `observedCommit` below — the commit
    // the deployment itself renders.
    observedDeploymentId: null,
    observedDeploymentIdReason:
      'the hosting provider exposes no stable deployment identifier in a response header; '
      + 'observedCommit is the deployment identity evidence',
    checkedAt: new Date().toISOString().replace(/\.\d+Z$/u, 'Z'),
    routes: routeResults,
    discovery: {
      robots: { status: byPath[DISCOVERY.robots]?.status ?? 0, sitemapDirectives },
      sitemap: { status: byPath[DISCOVERY.sitemap]?.status ?? 0, urls: routes.length },
      llms: { status: byPath[DISCOVERY.llms]?.status ?? 0 },
      feeds: Object.fromEntries(Object.keys(FEEDS).map(path => [path, { status: byPath[path]?.status ?? 0 }])),
    },
    issues,
  };

  // Only now, with the inspection complete, is anything written.
  writeReportAtomically(options.report, report);

  if (issues.length > 0) throw new VerifyLiveError(issues);

  return { passed: true, report };
}

/**
 * Writes the report through a temporary file and a rename, so a reader never
 * observes a partially written document.
 */
function writeReportAtomically(path, report) {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });

  const temporary = join(dirname(target), `.${Date.now()}-${process.pid}.live-verification.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

async function main(argv) {
  let options;
  try {
    options = parseLiveArguments(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    if (!String(error?.message ?? '').includes('usage')) process.stderr.write(`${USAGE}\n`);
    process.exit(EXIT_USAGE);

    return;
  }

  try {
    const { report } = await verifyLive(options);
    process.stdout.write(
      `${report.origin} is serving ${report.observedCommit}: `
      + `${report.routes.length} routes, ${report.discovery.sitemap.urls} sitemap URLs, `
      + `report written to ${options.report}\n`,
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(error instanceof VerifyLiveUsageError ? EXIT_USAGE : EXIT_OUTPUT);
  }
}

// Only when run as a command: the tests import this module.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
