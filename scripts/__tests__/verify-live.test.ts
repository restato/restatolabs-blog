/**
 * The live release check, proved against a mock origin this file controls.
 *
 * Nothing here touches the real site. Every case is served by a local HTTP
 * server whose responses the test writes, so a failure means the verifier is
 * wrong rather than that production happened to be down — and so the suite can
 * exercise the states production must never reach: a hijacked canonical, a
 * cross-origin redirect, a sitemap that disagrees with what is served, an ad
 * unit nobody configured, a deployment serving a different commit.
 *
 * The verifier is fail-closed. A run that cannot complete produces no report at
 * all, because a partial report reads as a partial pass.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { COMMIT_SHA_PATTERN, DEPLOYMENT_COMMIT_META } from '@/lib/runtimeEnvironment';
import { verifyLive, VerifyLiveError, parseLiveArguments } from '../verify-live.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const liveCli = join(repositoryRoot, 'scripts', 'verify-live.mjs');

const COMMIT = '4b81124c01d1726482f76a5d027ff65f6d128e3d';
const OTHER_COMMIT = 'a'.repeat(40);

const servers: Server[] = [];
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

afterAll(() => {
  for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true });
});

function reportPath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'restato-live-'));
  temporaryDirectories.push(directory);

  return join(directory, 'nested', 'live-verification.json');
}

interface PageOptions {
  canonical?: string | null;
  extraCanonical?: string;
  title?: string | null;
  lang?: string;
  alternates?: readonly (readonly [string, string])[];
  jsonLd?: string | null;
  commit?: string | null;
  extraCommit?: boolean;
  body?: string;
  robots?: string;
}

/** A page shaped as the production layout renders one. */
function page(origin: string, route: string, options: PageOptions = {}): string {
  const locale = options.lang ?? (route.startsWith('/ko/') || route === '/ko/' ? 'ko' : 'en');
  const canonical = options.canonical === undefined ? `${origin}${route}` : options.canonical;
  const twin = route.startsWith('/ko/') ? (route.replace(/^\/ko/u, '') || '/') : `/ko${route}`;
  const alternates = options.alternates ?? [
    ['en', `${origin}${route.startsWith('/ko/') ? twin : route}`],
    ['ko', `${origin}${route.startsWith('/ko/') ? route : twin}`],
  ];
  const commit = options.commit === undefined ? COMMIT : options.commit;
  const isArticle = route !== '/' && route !== '/ko/';
  // Shaped as `src/lib/publisher.ts` really builds it: an article names its
  // author, a WebSite does not. A fixture that omitted the author would have
  // hidden the check that requires one.
  const schema = options.jsonLd === undefined
    ? JSON.stringify({
        '@context': 'https://schema.org',
        '@type': isArticle ? 'BlogPosting' : 'WebSite',
        name: 'Restato Labs',
        url: `${origin}${route}`,
        inLanguage: locale,
        publisher: { '@type': 'Organization', name: 'Restato Labs' },
        ...(isArticle ? { author: { '@type': 'Organization', name: 'Restato Labs' } } : {}),
      })
    : options.jsonLd;

  return [
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">`,
    options.title === null ? '' : `<title>${options.title ?? 'Example'}</title>`,
    canonical === null ? '' : `<link rel="canonical" href="${canonical}">`,
    options.extraCanonical === undefined ? '' : `<link rel="canonical" href="${options.extraCanonical}">`,
    ...alternates.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`),
    options.robots === undefined ? '' : `<meta name="robots" content="${options.robots}">`,
    commit === null ? '' : `<meta name="${DEPLOYMENT_COMMIT_META}" content="${commit}">`,
    options.extraCommit === true ? `<meta name="${DEPLOYMENT_COMMIT_META}" content="${commit}">` : '',
    schema === null ? '' : `<script type="application/ld+json">${schema}</script>`,
    '</head><body><h1>Example</h1>',
    options.body ?? '',
    '</body></html>',
  ].join('');
}

/** The routes a healthy mock origin serves. */
const ROUTES = ['/', '/ko/', '/example/', '/ko/example/'];

interface SiteOptions {
  pages?: Record<string, PageOptions>;
  /** Replace a whole response, for status and redirect cases. */
  responses?: Record<string, { status: number; headers?: Record<string, string>; body?: string }>;
  sitemapRoutes?: readonly string[];
  sitemapExtra?: string;
  robots?: string | null;
  llms?: string | null;
  feed?: string | null;
  koFeed?: string | null;
  /** Replaces the whole sitemap document, for malformed-loc cases. */
  sitemapBody?: string;
  /** Milliseconds to stall every response, for the timeout case. */
  delayMs?: number;
}

/** Starts a mock origin and returns its base URL. */
async function startSite(options: SiteOptions = {}): Promise<string> {
  // Captured once the socket is bound, never re-read per request: a stalled
  // `delayMs` response can fire after the suite closed the server, and by then
  // `server.address()` is null.
  let origin = '';

  const server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0];

    const send = () => {
      const override = options.responses?.[path];
      if (override) {
        response.writeHead(override.status, {
          'content-type': 'text/html; charset=utf-8',
          ...override.headers,
        });
        response.end(override.body ?? '');

        return;
      }

      if (path === '/robots.txt') {
        if (options.robots === null) { response.writeHead(404); response.end(); return; }
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end(options.robots ?? `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);

        return;
      }

      if (path === '/llms.txt') {
        if (options.llms === null) { response.writeHead(404); response.end(); return; }
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end(options.llms ?? `# Restato Labs\n\n- [Home](${origin}/)\n`);

        return;
      }

      if (path === '/sitemap.xml') {
        const routes = options.sitemapRoutes ?? ROUTES;
        response.writeHead(200, { 'content-type': 'application/xml' });
        if (options.sitemapBody !== undefined) {
          response.end(options.sitemapBody.replaceAll('ORIGIN', origin));

          return;
        }
        response.end([
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          ...routes.map(route => `  <url><loc>${origin}${route}</loc></url>`),
          options.sitemapExtra ?? '',
          '</urlset>',
        ].join('\n'));

        return;
      }

      if (path === '/rss.xml' || path === '/ko/rss.xml') {
        const configured = path === '/rss.xml' ? options.feed : options.koFeed;
        if (configured === null) { response.writeHead(404); response.end(); return; }
        response.writeHead(200, { 'content-type': 'application/xml' });
        const item = `${origin}${path === '/rss.xml' ? '/example/' : '/ko/example/'}`;
        response.end(configured ?? [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<rss version="2.0"><channel><title>Restato Labs</title>',
          `<description>Notes.</description><link>${origin}/</link>`,
          `<item><title>Example</title><link>${item}</link>`,
          `<guid isPermaLink="true">${item}</guid></item>`,
          '</channel></rss>',
        ].join(''));

        return;
      }

      if (ROUTES.includes(path)) {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(page(origin, path, options.pages?.[path] ?? {}));

        return;
      }

      response.writeHead(404, { 'content-type': 'text/html' });
      response.end('<!doctype html><html lang="en"><head><title>Not found</title></head><body></body></html>');
    };

    if (options.delayMs) setTimeout(send, options.delayMs);
    else send();
  });

  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return origin;
}

/** Runs the verifier and returns its issues, never throwing. */
async function issuesOf(origin: string, overrides: Record<string, unknown> = {}): Promise<string[]> {
  try {
    await verifyLive({
      origin,
      expectedCommit: COMMIT,
      report: reportPath(),
      allowNonProductionOrigin: true,
      timeoutMs: 3_000,
      ...overrides,
    });

    return [];
  } catch (error) {
    if (error instanceof VerifyLiveError) return error.issues;

    throw error;
  }
}

describe('command contract', () => {
  it('requires an origin, an expected commit and a report path', () => {
    for (const argv of [
      [],
      ['--origin', 'https://blog.restatolabs.com'],
      ['--origin', 'https://blog.restatolabs.com', '--expected-commit', COMMIT],
      ['--expected-commit', COMMIT, '--report', 'artifacts/live.json'],
    ]) {
      expect(() => parseLiveArguments(argv), argv.join(' ')).toThrow();
    }

    expect(parseLiveArguments([
      '--origin', 'https://blog.restatolabs.com',
      '--expected-commit', COMMIT,
      '--report', 'artifacts/live-verification.json',
    ])).toMatchObject({
      origin: 'https://blog.restatolabs.com',
      expectedCommit: COMMIT,
      report: 'artifacts/live-verification.json',
    });
  });

  it('accepts only the production origin, exactly', () => {
    const rejected = [
      'https://restatolabs-blog.pages.dev',
      'https://restato.github.io',
      'http://localhost:4321',
      'http://blog.restatolabs.com',
      'https://blog.restatolabs.com:8443',
      'https://blog.restatolabs.com/preview/',
      'https://blog.restatolabs.com/?x=1',
      ' https://blog.restatolabs.com',
      'blog.restatolabs.com',
      '',
    ];

    for (const origin of rejected) {
      expect(() => parseLiveArguments([
        '--origin', origin, '--expected-commit', COMMIT, '--report', 'r.json',
      ]), origin).toThrow();
    }
  });

  it('accepts only a strict 40-character lowercase commit', () => {
    expect(COMMIT_SHA_PATTERN.test(COMMIT)).toBe(true);

    for (const commit of ['', 'HEAD', 'master', COMMIT.toUpperCase(), COMMIT.slice(0, 39), `${COMMIT}0`, ` ${COMMIT}`]) {
      expect(() => parseLiveArguments([
        '--origin', 'https://blog.restatolabs.com', '--expected-commit', commit, '--report', 'r.json',
      ]), commit).toThrow();
    }
  });

  it('refuses an unknown option rather than ignoring it', () => {
    expect(() => parseLiveArguments([
      '--origin', 'https://blog.restatolabs.com', '--expected-commit', COMMIT,
      '--report', 'r.json', '--skip-ads',
    ])).toThrow();
  });
});

describe('a healthy deployment', () => {
  it('passes and writes a complete report', async () => {
    const origin = await startSite();
    const report = reportPath();

    const result = await verifyLive({
      origin, expectedCommit: COMMIT, report, allowNonProductionOrigin: true, timeoutMs: 3_000,
    });

    expect(result.passed).toBe(true);

    const written = JSON.parse(readFileSync(report, 'utf8'));
    expect(written.passed).toBe(true);
    expect(written.origin).toBe(origin);
    expect(written.expectedCommit).toBe(COMMIT);
    expect(written.observedCommit).toBe(COMMIT);
    expect(written.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u);
    expect(written.issues).toEqual([]);
    expect(written.routes).toHaveLength(ROUTES.length);
    expect(written.routes[0]).toMatchObject({
      status: 200, title: expect.any(String), canonical: expect.any(String),
      lang: expect.any(String), schemaTypes: expect.any(Array),
      alternates: expect.any(Array), adUnits: 0,
    });
    expect(written.discovery).toMatchObject({
      robots: { status: 200 }, sitemap: { status: 200, urls: ROUTES.length },
      llms: { status: 200 }, feeds: expect.any(Object),
    });
  });

  it('writes no report at all when the inspection cannot complete', async () => {
    const report = reportPath();

    await expect(verifyLive({
      origin: 'http://127.0.0.1:1', expectedCommit: COMMIT, report,
      allowNonProductionOrigin: true, timeoutMs: 1_000,
    })).rejects.toThrow();

    // A half-written report reads as a partial pass, so there must be none.
    expect(existsSync(report)).toBe(false);
  });

  it('records no credential or private value', async () => {
    const origin = await startSite();
    const report = reportPath();

    await verifyLive({
      origin, expectedCommit: COMMIT, report, allowNonProductionOrigin: true, timeoutMs: 3_000,
    });

    const raw = readFileSync(report, 'utf8');
    for (const secret of ['authorization', 'cookie', 'token', 'api_key', 'password', 'set-cookie']) {
      expect(raw.toLowerCase()).not.toContain(secret);
    }
  });
});

describe('transport failures', () => {
  it('rejects a non-200 on any fetched resource', async () => {
    const origin = await startSite({ responses: { '/example/': { status: 500 } } });

    expect((await issuesOf(origin)).join('\n')).toMatch(/\/example\/.*500/su);
  });

  it('rejects any redirect at all, same-origin included', async () => {
    // Exact-URL evidence means a direct 200. A same-origin redirect still means
    // the canonical address is not the address that served the bytes, and a
    // report that followed one would attest to a URL nobody verified.
    for (const location of [
      'https://restatolabs-blog.pages.dev/example/',
      '/example/index.html',
      '/other/',
    ]) {
      const origin = await startSite({
        responses: { '/example/': { status: 301, headers: { location } } },
      });

      expect((await issuesOf(origin)).join('\n'), location).toMatch(/redirect/iu);
    }

    // Discovery surfaces are held to the same rule.
    const redirected = await startSite({
      responses: { '/sitemap.xml': { status: 302, headers: { location: '/sitemap.xml?v=2' } } },
    });
    expect((await issuesOf(redirected)).join('\n')).toMatch(/redirect/iu);
  });

  it('rejects a request that exceeds the timeout', async () => {
    const origin = await startSite({ delayMs: 500 });

    expect((await issuesOf(origin, { timeoutMs: 60 })).join('\n')).toMatch(/timed out|timeout/iu);
  });
});

describe('per-page contract', () => {
  it('rejects a canonical that is missing, duplicated or off-origin', async () => {
    expect((await issuesOf(await startSite({ pages: { '/example/': { canonical: null } } }))).join('\n'))
      .toMatch(/canonical/iu);

    expect((await issuesOf(await startSite({
      pages: { '/example/': { extraCanonical: 'https://blog.restatolabs.com/example/' } },
    }))).join('\n')).toMatch(/canonical/iu);

    expect((await issuesOf(await startSite({
      pages: { '/example/': { canonical: 'https://restatolabs-blog.pages.dev/example/' } },
    }))).join('\n')).toMatch(/pages\.dev|canonical/iu);
  });

  it('rejects a canonical that addresses another page', async () => {
    const origin = await startSite();
    const issues = await issuesOf(origin, {});
    expect(issues).toEqual([]);

    const drifted = await startSite({ pages: { '/example/': { canonical: 'http://127.0.0.1:1/other/' } } });
    expect((await issuesOf(drifted)).join('\n')).toMatch(/canonical/iu);
  });

  it('rejects a missing or empty title', async () => {
    expect((await issuesOf(await startSite({ pages: { '/example/': { title: null } } }))).join('\n'))
      .toMatch(/title/iu);
    expect((await issuesOf(await startSite({ pages: { '/example/': { title: '' } } }))).join('\n'))
      .toMatch(/title/iu);
  });

  it('rejects structured data that is missing or unparseable', async () => {
    expect((await issuesOf(await startSite({ pages: { '/example/': { jsonLd: null } } }))).join('\n'))
      .toMatch(/schema|structured data/iu);
    expect((await issuesOf(await startSite({ pages: { '/example/': { jsonLd: '{oops' } } }))).join('\n'))
      .toMatch(/schema|structured data|parse/iu);
  });

  it('rejects an alternate that is off-origin, unbuilt or not reciprocated', async () => {
    expect((await issuesOf(await startSite({
      pages: { '/example/': { alternates: [['en', 'https://restatolabs-blog.pages.dev/example/']] } },
    }))).join('\n')).toMatch(/alternate|pages\.dev/iu);

    expect((await issuesOf(await startSite({
      pages: { '/example/': { alternates: [['en', 'http://127.0.0.1:1/example/'], ['ko', 'http://127.0.0.1:1/ko/missing/']] } },
    }))).join('\n')).toMatch(/alternate/iu);

    // The Korean twin stops naming the English page: the pair is one-way.
    expect((await issuesOf(await startSite({
      pages: { '/ko/example/': { alternates: [['ko', 'PLACEHOLDER']] } },
    }))).join('\n')).toMatch(/alternate|reciproc/iu);
  });

  it('rejects an unexpected advertising unit', async () => {
    const origin = await startSite({
      pages: {
        '/example/': {
          body: '<ins class="adsbygoogle" data-ad-client="ca-pub-1234567890123456"></ins>'
            + '<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>',
        },
      },
    });

    expect((await issuesOf(origin)).join('\n')).toMatch(/advertis|adsbygoogle/iu);
  });

  it('rejects a forbidden host referenced anywhere on a page', async () => {
    for (const host of [
      'https://restato.github.io/blog/example/',
      'https://restatolabs-blog.pages.dev/example/',
      'http://localhost:4321/example/',
    ]) {
      const origin = await startSite({ pages: { '/example/': { body: `<a href="${host}">x</a>` } } });

      expect((await issuesOf(origin)).join('\n'), host).toMatch(/forbidden host|restato\.github\.io|pages\.dev|localhost/iu);
    }
  });
});

describe('deployment identity', () => {
  it('rejects a deployment serving a different commit', async () => {
    const origin = await startSite({ pages: { '/': { commit: OTHER_COMMIT } } });

    expect((await issuesOf(origin)).join('\n')).toMatch(new RegExp(OTHER_COMMIT, 'u'));
  });

  it('rejects a page carrying no marker, or more than one', async () => {
    expect((await issuesOf(await startSite({ pages: { '/example/': { commit: null } } }))).join('\n'))
      .toMatch(/deployment commit|marker/iu);

    expect((await issuesOf(await startSite({ pages: { '/example/': { extraCommit: true } } }))).join('\n'))
      .toMatch(/deployment commit|marker/iu);
  });

  it('rejects a marker that is not a strict SHA', async () => {
    const origin = await startSite({ pages: { '/example/': { commit: 'HEAD' } } });

    expect((await issuesOf(origin)).join('\n')).toMatch(/deployment commit|marker|HEAD/iu);
  });
});

describe('discovery surfaces', () => {
  it('rejects a sitemap that disagrees with what is served', async () => {
    expect((await issuesOf(await startSite({ sitemapRoutes: ['/', '/ko/', '/example/'] }))).join('\n'))
      .toMatch(/sitemap/iu);

    expect((await issuesOf(await startSite({
      sitemapRoutes: [...ROUTES, '/never-built/'],
    }))).join('\n')).toMatch(/never-built|sitemap/iu);
  });

  it('rejects a sitemap listing a URL twice or off-origin', async () => {
    expect((await issuesOf(await startSite({ sitemapRoutes: [...ROUTES, '/example/'] }))).join('\n'))
      .toMatch(/2 times, expected once/u);

    expect((await issuesOf(await startSite({
      sitemapExtra: '  <url><loc>https://restatolabs-blog.pages.dev/example/</loc></url>',
    }))).join('\n')).toMatch(/sitemap|pages\.dev/iu);
  });

  it('rejects a sitemap page that asks not to be indexed', async () => {
    const origin = await startSite({ pages: { '/example/': { robots: 'noindex' } } });

    expect((await issuesOf(origin)).join('\n')).toMatch(/noindex/iu);
  });

  it('rejects missing robots, llms or either feed', async () => {
    for (const missing of [{ robots: null }, { llms: null }, { feed: null }, { koFeed: null }]) {
      expect((await issuesOf(await startSite(missing))).join('\n'), JSON.stringify(missing))
        .toMatch(/404|robots|llms|rss/iu);
    }
  });
});

describe('the command line', () => {
  /**
   * The local-origin seam is programmatic only. A flag that let the command
   * check some other origin would let a run produce a report headed "passed"
   * for a site that is not production — the evidence would look identical and
   * mean nothing. The tests reach the seam through `verifyLive`; the command
   * cannot.
   */
  it('exposes no way to check anything but production', () => {
    const report = reportPath();

    for (const argv of [
      ['--origin', 'http://127.0.0.1:9', '--expected-commit', COMMIT, '--report', report],
      ['--origin', 'http://127.0.0.1:9', '--expected-commit', COMMIT, '--report', report,
        '--allow-non-production-origin'],
      ['--origin', 'https://restatolabs-blog.pages.dev', '--expected-commit', COMMIT, '--report', report],
    ]) {
      const result = spawnSync(process.execPath, [liveCli, ...argv], { encoding: 'utf8' });

      expect(result.status, argv.join(' ')).toBe(2);
      expect(existsSync(report)).toBe(false);
    }

    // And the parser itself refuses the flag, wherever it is spelled.
    expect(() => parseLiveArguments([
      '--origin', 'https://blog.restatolabs.com', '--expected-commit', COMMIT,
      '--report', 'r.json', '--allow-non-production-origin',
    ])).toThrow(/unknown option/iu);
  });

  it('refuses a malformed invocation with a usage exit code', () => {
    const result = spawnSync(process.execPath, [liveCli, '--origin', 'nope'], { encoding: 'utf8' });

    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/usage/iu);
  });
});


describe('report honesty', () => {
  it('leaves no stale report when a later run cannot be scoped', async () => {
    // The dangerous failure is not a missing report — it is yesterday's passing
    // report still sitting at the path a reader treats as today's evidence.
    const report = reportPath();
    const healthy = await startSite();

    await verifyLive({
      origin: healthy, expectedCommit: COMMIT, report,
      allowNonProductionOrigin: true, timeoutMs: 3_000,
    });
    expect(JSON.parse(readFileSync(report, 'utf8')).passed).toBe(true);

    // Now make the inspection unscopable: the sitemap cannot be read at all.
    const broken = await startSite({ responses: { '/sitemap.xml': { status: 503 } } });

    await expect(verifyLive({
      origin: broken, expectedCommit: COMMIT, report,
      allowNonProductionOrigin: true, timeoutMs: 3_000,
    })).rejects.toThrow();

    expect(existsSync(report), 'a stale passing report survived an unscopable run').toBe(false);
  });

  it('claims no deployment identifier it was not actually given', async () => {
    // A sitemap URL is not a deployment ID. The honest field is the commit the
    // deployment renders; anything else would dress a guess as provenance.
    const origin = await startSite();
    const report = reportPath();

    await verifyLive({
      origin, expectedCommit: COMMIT, report, allowNonProductionOrigin: true, timeoutMs: 3_000,
    });

    const written = JSON.parse(readFileSync(report, 'utf8'));
    expect(written.observedDeploymentId).toBeNull();
    expect(written.observedDeploymentIdReason).toEqual(expect.any(String));
    expect(written.observedCommit).toBe(COMMIT);
  });
});

describe('discovery hardening', () => {
  it('rejects a forbidden host named by any discovery surface', async () => {
    const cases: { label: string; options: SiteOptions }[] = [
      {
        label: 'robots.txt',
        options: { robots: 'User-agent: *\nAllow: /\n\nSitemap: https://restato.github.io/sitemap.xml\n' },
      },
      {
        label: 'llms.txt',
        options: { llms: '# Restato Labs\n\n- [Preview](https://restatolabs-blog.pages.dev/)\n' },
      },
      {
        label: 'sitemap.xml',
        options: {
          sitemapBody: [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
            ...ROUTES.map(route => `  <url><loc>ORIGIN${route}</loc></url>`),
            '  <url><loc>https://restato.github.io/example/</loc></url>',
            '</urlset>',
          ].join('\n'),
        },
      },
      {
        label: 'rss.xml',
        options: {
          feed: '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>'
            + '<title>t</title><description>d</description><link>https://restato.github.io/</link>'
            + '</channel></rss>',
        },
      },
    ];

    for (const { label, options } of cases) {
      const issues = (await issuesOf(await startSite(options))).join('\n');

      expect(issues, label).toMatch(/forbidden host|restato\.github\.io|pages\.dev/iu);
    }
  });

  it('requires every sitemap loc to be a canonical on-origin URL', async () => {
    const malformed = [
      'ORIGIN/example/?utm_source=x',
      'ORIGIN/example/#top',
      'https://user:secret@127.0.0.1/example/',
      '/example/',
      'not-a-url',
    ];

    for (const loc of malformed) {
      const origin = await startSite({
        sitemapBody: [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          ...ROUTES.map(route => `  <url><loc>ORIGIN${route}</loc></url>`),
          `  <url><loc>${loc}</loc></url>`,
          '</urlset>',
        ].join('\n'),
      });

      expect((await issuesOf(origin)).join('\n'), loc).not.toBe('');
    }
  });

  it('requires each feed item link and guid to be a built page of that locale', async () => {
    const feedWith = (item: string) => '<?xml version="1.0" encoding="UTF-8"?>'
      + '<rss version="2.0"><channel><title>t</title><description>d</description>'
      + '<link>ORIGIN/</link>' + item + '</channel></rss>';

    const broken: { label: string; feed: string }[] = [
      { label: 'link and guid disagree', feed: feedWith('<item><link>ORIGIN/example/</link><guid isPermaLink="true">ORIGIN/ko/example/</guid></item>') },
      { label: 'guid missing', feed: feedWith('<item><link>ORIGIN/example/</link></item>') },
      { label: 'unbuilt page', feed: feedWith('<item><link>ORIGIN/never-built/</link><guid isPermaLink="true">ORIGIN/never-built/</guid></item>') },
      { label: 'wrong locale', feed: feedWith('<item><link>ORIGIN/ko/example/</link><guid isPermaLink="true">ORIGIN/ko/example/</guid></item>') },
      { label: 'relative link', feed: feedWith('<item><link>/example/</link><guid isPermaLink="true">/example/</guid></item>') },
    ];

    for (const { label, feed } of broken) {
      const server = await startSite({ feed: 'PLACEHOLDER' });
      const origin = server;
      const withOrigin = feed.replaceAll('ORIGIN', origin);
      const site = await startSite({ feed: withOrigin });

      expect((await issuesOf(site)).join('\n'), label).not.toBe('');
    }
  });

  it('requires each feed to be an RSS 2.0 document', async () => {
    const origin = await startSite({
      feed: '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>',
    });

    expect((await issuesOf(origin)).join('\n')).toMatch(/rss 2\.0|rss/iu);
  });
});

describe('structured data on the live page', () => {
  const schema = (fields: Record<string, unknown>) => JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    name: 'Example',
    publisher: { '@type': 'Organization', name: 'Restato Labs' },
    author: { '@type': 'Organization', name: 'Restato Labs' },
    ...fields,
  });

  it('requires a BlogPosting url to be the page canonical', async () => {
    const origin = await startSite({
      pages: { '/example/': { jsonLd: schema({ url: 'https://blog.restatolabs.com/elsewhere/' }) } },
    });

    expect((await issuesOf(origin)).join('\n')).toMatch(/elsewhere|url/iu);
  });

  it('allows an Organization document to identify the site root on an article page', async () => {
    const origin = await startSite({
      pages: {
        '/example/': {
          jsonLd: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Organization',
            name: 'Restato Labs',
            url: 'https://blog.restatolabs.com/',
          }),
        },
      },
    });

    expect(await issuesOf(origin)).toEqual([]);
  });

  it('requires a declared inLanguage to match the page language', async () => {
    const origin = await startSite({
      pages: { '/ko/example/': { jsonLd: schema({ url: 'ORIGIN/ko/example/', inLanguage: 'en' }) } },
    });

    expect((await issuesOf(origin)).join('\n')).toMatch(/inLanguage|language/iu);
  });

  it('requires a BlogPosting to name Restato Labs as publisher and author', async () => {
    for (const fields of [
      { publisher: { '@type': 'Organization', name: 'Someone Else' } },
      { author: { '@type': 'Organization', name: 'Someone Else' } },
    ]) {
      const origin = await startSite({
        pages: { '/example/': { jsonLd: schema({ url: 'ORIGIN/example/', ...fields }) } },
      });

      expect((await issuesOf(origin)).join('\n')).toMatch(/Someone Else|publisher|author/iu);
    }
  });

  it('invents no requirement for a static page type', async () => {
    // A WebSite document has no author and no BlogPosting obligations; the home
    // pages must keep passing exactly as they are.
    expect(await issuesOf(await startSite())).toEqual([]);
  });
});
