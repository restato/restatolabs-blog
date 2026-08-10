/**
 * The boundary as a visitor meets it: the HTML this repository actually
 * publishes.
 *
 * Source checks can only see what a template says; this file checks what the
 * build emits. It runs its own isolated build into a scratch directory under
 * `node_modules`, so it never reads a stale `dist` and never depends on someone
 * having run a build first.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BLOG_ORIGIN, getBlogAlternates, type BlogAlternate } from '@/lib/blogTranslations';
import {
  HOME_PAGE,
  PUBLISHER,
  TRUST_PAGES,
  getStaticPageAlternates,
  pagePath,
} from '@/lib/publisher';
import { APPROVED_ARTICLE_ROUTES } from './approvedContent';
import { presentTenseEnablingClaims } from './consentCopy';
import { PROHIBITED_ROUTE_NAMESPACES } from './routeBoundary';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));

/** Inside `node_modules`, so the scratch output can never be staged. */
const outputDirectory = join(repositoryRoot, 'node_modules/.astro-rendered-boundary');

/** Loader fragments for analytics and advertising, which Task 5 must not ship. */
const prohibitedScriptTokens = [
  'googletagmanager',
  'google-analytics',
  'gtag(',
  'adsbygoogle',
  'pagead2',
  'partner.googleadservices',
];

interface Page {
  /** The route, as `/about/` or `/ko/`. */
  route: string;
  html: string;
}

let pages: Page[] = [];
let errorDocumentHtml = '';

/** Every static page this repository declares, in both languages. */
const STATIC_ROUTES: readonly string[] = [HOME_PAGE, ...TRUST_PAGES]
  .flatMap(page => [page.en, page.ko]);

/** The article routes the approved documents publish, at this moment in the migration. */
const ARTICLE_ROUTES: readonly string[] = APPROVED_ARTICLE_ROUTES.map(route => route.pathname);

/**
 * The `hreflang` set each route must advertise, derived from the same pair the
 * page builds from rather than restated as a fixed shape: a static page always
 * has both languages, while an article advertises only the translations that
 * were actually copied.
 */
const EXPECTED_ALTERNATES = new Map<string, readonly BlogAlternate[]>([
  ...[HOME_PAGE, ...TRUST_PAGES].flatMap(page =>
    [page.en, page.ko].map(route => [route, getStaticPageAlternates(page)] as const)),
  ...APPROVED_ARTICLE_ROUTES.map(route => [route.pathname, getBlogAlternates(route.pair)] as const),
]);

/** Every URL the page hands the browser: links, scripts, images, stylesheets. */
function referencedUrls(html: string): string[] {
  return [...html.matchAll(/(?:href|src)\s*=\s*"([^"]*)"/gu)].map(match => match[1]!);
}

function pageAt(route: string): Page {
  const page = pages.find(candidate => candidate.route === route);
  if (!page) throw new Error(`no page was built for ${route}`);

  return page;
}

beforeAll(() => {
  rmSync(outputDirectory, { recursive: true, force: true });

  // The astro binary directly, rather than an npm script, so the check cannot
  // pick up the sitemap and verification steps that belong to later tasks.
  execFileSync(
    process.execPath,
    [join(repositoryRoot, 'node_modules/astro/astro.js'), 'build', '--outDir', outputDirectory],
    { cwd: repositoryRoot, encoding: 'utf8', stdio: 'pipe' },
  );

  function walk(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
      const path = join(directory, item.name);
      if (item.isDirectory()) return walk(path);

      return item.name.endsWith('.html') ? [path] : [];
    });
  }

  const renderedFiles = walk(outputDirectory);
  const errorDocument = renderedFiles.find(path => relative(outputDirectory, path) === '404.html');
  errorDocumentHtml = errorDocument ? readFileSync(errorDocument, 'utf8') : '';

  pages = renderedFiles.filter(path => path !== errorDocument).map((path) => {
    const route = `/${relative(outputDirectory, path).split(sep).slice(0, -1).join('/')}`;

    return {
      route: route === '/' ? '/' : `${route}/`,
      html: readFileSync(path, 'utf8'),
    };
  });
}, 180_000);

afterAll(() => {
  rmSync(outputDirectory, { recursive: true, force: true });
});

describe('rendered site boundary', () => {
  it('builds a noindex Cloudflare Pages error document outside the content routes', () => {
    expect(errorDocumentHtml).toContain('<meta name="robots" content="noindex"');
    expect(errorDocumentHtml).toContain('rel="canonical" href="https://blog.restatolabs.com/404.html"');
    expect(errorDocumentHtml).toContain('<main id="main"');
    expect(errorDocumentHtml).toContain('<h1');
  });

  it('builds every declared static page and every approved article, and nothing else', () => {
    // Equality in both directions, against a list derived from the checked-in
    // content rather than a count: a missing trust page fails, a copied article
    // that did not build fails, and so does any route neither list names — which
    // is how a planned-but-uncopied target is proved not to have been published.
    expect(pages.map(page => page.route).sort())
      .toEqual([...STATIC_ROUTES, ...ARTICLE_ROUTES].sort());
  });

  it('publishes English articles at the root and Korean articles below /ko/', () => {
    const offenders = APPROVED_ARTICLE_ROUTES
      .filter(route => (route.locale === 'ko'
        ? !/^\/ko\/[a-z0-9-]+\/$/u.test(route.pathname)
        : !/^\/[a-z0-9-]+\/$/u.test(route.pathname)))
      .map(route => `${route.document.id} -> ${route.pathname}`);

    expect(offenders).toEqual([]);
    // Proved on the build too, so a correct-looking projection that emitted no
    // file cannot pass this on shape alone.
    expect(ARTICLE_ROUTES.filter(route => !pages.some(page => page.route === route))).toEqual([]);
  });

  it('references no application route and no tag archive', () => {
    const offenders = pages.flatMap(page =>
      referencedUrls(page.html)
        .filter(url => PROHIBITED_ROUTE_NAMESPACES.some(namespace => url.startsWith(namespace)))
        .map(url => `${page.route} -> ${url}`),
    );

    expect(offenders).toEqual([]);
  });

  it('names the old origin nowhere', () => {
    expect(pages.filter(page => page.html.includes('restato.github.io')).map(p => p.route))
      .toEqual([]);
  });

  it('loads no analytics or advertising script', () => {
    const offenders = pages.flatMap(page =>
      prohibitedScriptTokens
        .filter(token => page.html.includes(token))
        .map(token => `${page.route}: ${token}`),
    );

    expect(offenders).toEqual([]);
  });

  it('publishes one canonical per page, always on the production origin', () => {
    const offenders = pages
      .filter((page) => {
        const canonicals = [...page.html.matchAll(/rel="canonical" href="([^"]*)"/gu)];

        return canonicals.length !== 1
          || canonicals[0]![1] !== `${BLOG_ORIGIN}${page.route}`;
      })
      .map(page => page.route);

    expect(offenders).toEqual([]);
  });

  it('publishes reciprocal alternates on the production origin', () => {
    // Compared against the pair the page was built from: a static page must
    // still advertise en, ko and x-default, while an article may only advertise
    // the locales whose article was actually copied. An article with no
    // translation yet therefore names itself alone, and never a dead hreflang.
    const offenders = pages.flatMap((page) => {
      const rendered = [...page.html.matchAll(/hreflang="([^"]*)" href="([^"]*)"/gu)]
        .map(match => `${match[1]}=${match[2]}`);
      const expected = (EXPECTED_ALTERNATES.get(page.route) ?? [])
        .map(alternate => `${alternate.lang}=${alternate.url}`);

      if (rendered.some(alternate => !alternate.includes(`=${BLOG_ORIGIN}/`))) {
        return [`${page.route}: off-origin alternate in ${rendered.join(' ')}`];
      }

      return rendered.join(' ') === expected.join(' ')
        ? []
        : [`${page.route}: ${rendered.join(' ')} != ${expected.join(' ')}`];
    });

    expect(offenders).toEqual([]);
  });

  it('emits BlogPosting on every article and on no other page', () => {
    const articles = new Set(ARTICLE_ROUTES);

    const offenders = pages.flatMap((page) => {
      const postings = [...page.html.matchAll(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu,
      )]
        .map(script => JSON.parse(script[1]!) as Record<string, unknown>)
        .filter(document => document['@type'] === 'BlogPosting');

      if (!articles.has(page.route)) {
        return postings.length === 0 ? [] : [`${page.route}: a static page claims BlogPosting`];
      }

      if (postings.length !== 1) return [`${page.route}: ${postings.length} BlogPosting documents`];

      const posting = postings[0]!;
      const url = `${BLOG_ORIGIN}${page.route}`;
      const identity = [posting.author, posting.publisher] as { name?: unknown }[];
      const defects = [
        posting.url === url ? null : `url ${String(posting.url)}`,
        posting.mainEntityOfPage === url ? null : `mainEntityOfPage ${String(posting.mainEntityOfPage)}`,
        posting.inLanguage === (page.route.startsWith('/ko/') ? 'ko' : 'en')
          ? null
          : `inLanguage ${String(posting.inLanguage)}`,
        identity.every(party => party?.name === PUBLISHER.name) ? null : 'publisher identity',
      ].filter(defect => defect !== null);

      return defects.map(defect => `${page.route}: ${defect}`);
    });

    expect(offenders).toEqual([]);
  });

  it('declares the right language and one heading per page', () => {
    const offenders = pages
      .filter((page) => {
        const language = /<html lang="([a-z]+)"/u.exec(page.html)?.[1];
        const expected = page.route.startsWith('/ko/') || page.route === '/ko/' ? 'ko' : 'en';

        return language !== expected || (page.html.match(/<h1/gu) ?? []).length !== 1;
      })
      .map(page => page.route);

    expect(offenders).toEqual([]);
  });

  it('carries the accessibility landmarks on every page', () => {
    const required = ['class="skip-link"', '<main id="main"', '<header class="site-header"', '<footer class="site-footer"'];
    const offenders = pages.flatMap(page =>
      required.filter(marker => !page.html.includes(marker)).map(marker => `${page.route}: ${marker}`),
    );

    expect(offenders).toEqual([]);
  });

  it('shows the publisher, the contact and the editorial policy on every page', () => {
    const required = ['Restato Labs', 'restatolabs@gmail.com', 'editorial-policy/'];
    const offenders = pages.flatMap(page =>
      required.filter(marker => !page.html.includes(marker)).map(marker => `${page.route}: ${marker}`),
    );

    expect(offenders).toEqual([]);
  });

  it('emits only structured data that parses, with the publisher intact', () => {
    const offenders: string[] = [];

    for (const page of pages) {
      const scripts = [...page.html.matchAll(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu,
      )];

      if (scripts.length === 0) offenders.push(`${page.route}: no structured data`);

      for (const script of scripts) {
        try {
          const parsed = JSON.parse(script[1]!) as Record<string, unknown>;
          const publisher = (parsed.publisher ?? parsed) as Record<string, unknown>;

          if (publisher.name !== 'Restato Labs') {
            offenders.push(`${page.route}: publisher ${String(publisher.name)}`);
          }
        } catch (error) {
          offenders.push(`${page.route}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('promises no visitor that accepting switches measurement on', () => {
    // Proved on the published HTML, not on the template: the build is also
    // where a stray sentence would actually reach a reader. The precondition is
    // asserted first, because the copy rule only holds while nothing runs.
    const loaded = pages.flatMap(page =>
      prohibitedScriptTokens.filter(token => page.html.includes(token)),
    );

    expect(loaded).toEqual([]);

    const offenders = pages.flatMap(page =>
      presentTenseEnablingClaims(page.html).map(pattern => `${page.route}: ${pattern}`),
    );

    expect(offenders).toEqual([]);
  });

  it('tells a visitor in both languages that nothing runs today', () => {
    expect(pageAt('/').html).toMatch(/no analytics(?: or measurement)? runs? on this site today/iu);
    expect(pageAt('/ko/').html).toMatch(/현재[^.]{0,60}실행되지 않습니다/u);
  });

  it('serves both homes and the consent control', () => {
    expect(pageAt(pagePath(HOME_PAGE, 'en')).html).toContain('"@type":"WebSite"');
    expect(pageAt(pagePath(HOME_PAGE, 'ko')).html).toContain('"inLanguage":"ko"');
    expect(pageAt('/').html).toContain('id="consent-banner"');
  });

  it('renders the branded overview on both homes without the editorial checklist', () => {
    for (const route of ['/', '/ko/']) {
      const html = pageAt(route).html;
      expect(html).toContain('/images/brand/restato-labs-banner.jpg');
      expect(html).toContain('/images/brand/restato-labs-profile.jpg');
      expect(html).toContain('class="home-profile"');
      expect(html.match(/class="topic-chip"/gu)).toHaveLength(3);
    }

    expect(pageAt('/').html).not.toContain('How an article gets published');
    expect(pageAt('/ko/').html).not.toContain('글이 발행되기까지');
  });

  it('leaves no scratch output behind for staging', () => {
    expect(outputDirectory.includes(`${sep}node_modules${sep}`)).toBe(true);
    expect(existsSync(join(repositoryRoot, 'node_modules'))).toBe(true);
  });
});
