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
import { BLOG_ORIGIN } from '@/lib/blogTranslations';
import { HOME_PAGE, TRUST_PAGES, pagePath } from '@/lib/publisher';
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

  pages = walk(outputDirectory).map((path) => {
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
  it('builds exactly the declared static pages and no article route', () => {
    const declared = [HOME_PAGE, ...TRUST_PAGES]
      .flatMap(page => [page.en, page.ko])
      .sort();

    // Equality in both directions: a missing trust page fails, and so does any
    // extra route — which is how "no article was published" is proved, because
    // every reviewed inventory target is still without a document.
    expect(pages.map(page => page.route).sort()).toEqual(declared);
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
    const offenders = pages
      .filter((page) => {
        const alternates = [...page.html.matchAll(/hreflang="([^"]*)" href="([^"]*)"/gu)];
        const languages = alternates.map(match => match[1]);

        return languages.join(',') !== 'en,ko,x-default'
          || alternates.some(match => !match[2]!.startsWith(`${BLOG_ORIGIN}/`));
      })
      .map(page => page.route);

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

  it('leaves no scratch output behind for staging', () => {
    expect(outputDirectory.includes(`${sep}node_modules${sep}`)).toBe(true);
    expect(existsSync(join(repositoryRoot, 'node_modules'))).toBe(true);
  });
});
