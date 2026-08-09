/**
 * Where advertising and measurement may appear, proved on rendered markup.
 *
 * The components are rendered through Astro's container API rather than read as
 * text, because the question is what reaches a browser: a template that merely
 * mentions an ad unit inside a branch nobody takes is not a page that carries
 * one. Both halves are checked — the default build, which must be inert, and a
 * fully configured one, which must still not collect anything before consent.
 *
 * The publisher and slot IDs here are fixtures. This repository has no live AdSense
 * account and no live IDs, and none are invented anywhere outside these tests.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';
import AdSlot from '@/components/AdSlot.astro';
import Analytics from '@/components/Analytics.astro';
import BlogArticle from '@/components/BlogArticle.astro';
import { BLOG_ORIGIN } from '@/lib/blogTranslations';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));

/** Fixture configuration; no production ID exists to put here. */
const CONFIGURED = {
  PUBLIC_SITE_ENV: 'production',
  PUBLIC_SITE_ORIGIN: BLOG_ORIGIN,
  PUBLIC_GA_ID: 'G-ABCD123456',
  PUBLIC_ADSENSE_ENABLED: 'true',
  PUBLIC_ADSENSE_CLIENT: 'ca-pub-1234567890123456',
  PUBLIC_ADSENSE_SLOT_IN_BODY: '1234567890',
  PUBLIC_ADSENSE_SLOT_AFTER_BODY: '9876543210',
};

/** What an unconfigured checkout builds with: nothing set at all. */
const DEFAULT_ENV = {};

/** Every vendor fragment that means a Google request or collection call. */
const VENDOR_TOKENS = [
  'googletagmanager',
  'google-analytics',
  'gtag(',
  'adsbygoogle',
  'pagead2',
  'googlesyndication',
];

const ARTICLE_PROPS = {
  title: 'Example',
  description: 'An example article.',
  date: new Date('2026-01-02T00:00:00Z'),
  maintenanceStatus: 'current' as const,
};

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

function readSource(relativePath: string): string {
  return readFileSync(join(repositoryRoot, relativePath), 'utf8');
}

async function renderArticle(env: Record<string, unknown>, locale: 'en' | 'ko' = 'en') {
  return container.renderToString(BlogArticle, {
    props: { ...ARTICLE_PROPS, locale, env },
    slots: { default: '<p>Body text.</p>' },
  });
}

async function renderArticleWithH2Count(count: number) {
  const headings = Array.from({ length: count }, (_, index) => ({
    depth: 2,
    slug: `section-${index + 1}`,
    text: `Section ${index + 1}`,
  }));

  return container.renderToString(BlogArticle, {
    props: { ...ARTICLE_PROPS, locale: 'en', env: DEFAULT_ENV, headings },
    slots: {
      default: headings
        .map(heading => `<h2 id="${heading.slug}">${heading.text}</h2><p>Body text.</p>`)
        .join(''),
    },
  });
}

describe('the default build', () => {
  it('shows article navigation only from the fourth second-level heading', async () => {
    const shortArticle = await renderArticleWithH2Count(3);
    const longArticle = await renderArticleWithH2Count(4);

    expect(shortArticle).not.toContain('article-shell--with-toc');
    expect(shortArticle).not.toContain('article-toc--mobile');
    expect(shortArticle).not.toContain('article-toc--desktop');
    expect(longArticle).toContain('article-shell--with-toc');
    expect(longArticle).toContain('article-toc--mobile');
    expect(longArticle).toContain('article-toc--desktop');
  });

  it('renders no analytics markup and requests no Google script', async () => {
    const html = await container.renderToString(Analytics, { props: { env: DEFAULT_ENV } });

    expect(html.trim()).toBe('');
    expect(VENDOR_TOKENS.filter(token => html.includes(token))).toEqual([]);
  });

  it('renders no ad unit, in either locale', async () => {
    for (const locale of ['en', 'ko'] as const) {
      const html = await renderArticle(DEFAULT_ENV, locale);

      expect(VENDOR_TOKENS.filter(token => html.includes(token))).toEqual([]);
      expect(html).not.toContain('data-ad-placement');
      expect(html).not.toContain('<ins');
    }
  });

  it('keeps a localized human-review boundary even when advertising is absent', async () => {
    for (const [locale, label] of [['en', 'Human review notice'], ['ko', '사람 검토 안내']] as const) {
      const html = await renderArticle(DEFAULT_ENV, locale);

      expect(html).toContain('data-review-notice');
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toMatch(new RegExp(`class="notice__label"[^>]*>${label}`, 'u'));
    }
  });

  it('renders no ad unit when asked for one directly', async () => {
    for (const placement of ['in-body', 'after-body'] as const) {
      const html = await container.renderToString(AdSlot, {
        props: { placement, locale: 'en', env: DEFAULT_ENV },
      });

      expect(html.trim()).toBe('');
    }
  });

  it('stays inert for every partially configured environment', async () => {
    const partial = [
      { ...CONFIGURED, PUBLIC_SITE_ENV: 'preview' },
      { ...CONFIGURED, PUBLIC_SITE_ORIGIN: 'https://restatolabs-blog.pages.dev' },
      { ...CONFIGURED, PUBLIC_ADSENSE_ENABLED: 'false' },
      { ...CONFIGURED, PUBLIC_ADSENSE_CLIENT: '' },
      { ...CONFIGURED, PUBLIC_GA_ID: 'UA-12345678-1' },
    ];

    for (const env of partial) {
      const analytics = await container.renderToString(Analytics, { props: { env } });
      const article = await renderArticle(env);

      if (env.PUBLIC_GA_ID !== 'G-ABCD123456' || env.PUBLIC_SITE_ENV !== 'production'
        || env.PUBLIC_SITE_ORIGIN !== BLOG_ORIGIN) {
        expect(analytics.trim()).toBe('');
      }

      if (env.PUBLIC_ADSENSE_ENABLED !== 'true' || env.PUBLIC_ADSENSE_CLIENT === ''
        || env.PUBLIC_SITE_ENV !== 'production' || env.PUBLIC_SITE_ORIGIN !== BLOG_ORIGIN) {
        expect(article).not.toContain('adsbygoogle');
      }
    }
  });
});

describe('the configured build: analytics', () => {
  let html = '';

  beforeAll(async () => {
    html = await container.renderToString(Analytics, { props: { env: CONFIGURED } });
  });

  it('emits no Google script element and no collection call in the markup itself', () => {
    // Every reference must be inside the loader the consent check guards. A
    // `<script src>` in the served HTML would fetch before any choice exists.
    expect(html).not.toMatch(/<script[^>]+src=["'][^"']*googletagmanager/u);
    expect(html).not.toMatch(/<script[^>]+src=["'][^"']*google-analytics/u);
    expect(html).not.toMatch(/<img[^>]+google/u);
  });

  it('reads the stored choice and the dataset flag before doing anything', () => {
    expect(html).toContain('restatolabs.analytics-consent');
    expect(html).toContain('analyticsConsent');
    expect(html).toContain('granted');
  });

  it('subscribes to the consent event the banner dispatches', () => {
    expect(html).toContain('analyticsconsentchange');
  });

  it('issues no request and no collection call before the guard exists', () => {
    // The endpoint appears near the top as an injected string constant, which is
    // inert: what matters is that nothing *acts* on it first. So the check is on
    // the effects — element creation, insertion, and the collection calls —
    // rather than on where the URL happens to be spelled.
    const preamble = html.slice(0, html.indexOf('function isGranted'));

    expect(preamble).not.toContain('appendChild');
    expect(preamble).not.toContain('createElement');
    expect(preamble).not.toContain('dataLayer.push');
    expect(preamble).not.toMatch(/gtag\s*\(\s*['"]/u);
  });

  it('reaches the loader only from the granted check or the consent event', () => {
    const script = html.replace(/\s+/gu, ' ');
    const calls = [...script.matchAll(/(?<!function )\bload\(\)/gu)];

    // Exactly two call sites, and both are conditional on consent.
    expect(calls).toHaveLength(2);
    expect(script).toContain('if (isGranted()) load();');
    expect(script).toMatch(/analyticsConsent === 'granted'\) load\(\);/u);
  });

  it('loads at most once, however many times consent is announced', () => {
    expect(html).toMatch(/loaded/u);
    expect(html).toMatch(/if\s*\(\s*loaded\s*\)\s*return/u);
  });

  it('uses the standard arguments queue rather than a rest parameter', () => {
    // An arrow function has no `arguments`, and gtag's contract is that the
    // pushed value is the arguments object itself.
    expect(html).toMatch(/function gtag\s*\(\s*\)\s*\{[^}]*arguments[^}]*\}/u);
    expect(html).toContain('dataLayer');
    expect(html).not.toMatch(/gtag\s*=\s*\(\s*\.\.\./u);
  });

  it('carries the configured measurement ID and no other', () => {
    expect(html).toContain('G-ABCD123456');
    expect(html).not.toContain('G-XXXXXXXXXX');
  });
});

describe('the configured build: advertising', () => {
  it('mounts one in-body and one after-body unit on an article', async () => {
    const html = await renderArticle(CONFIGURED);

    expect([...html.matchAll(/data-ad-placement="in-body"/gu)]).toHaveLength(1);
    expect([...html.matchAll(/data-ad-placement="after-body"/gu)]).toHaveLength(1);
    expect([...html.matchAll(/class="adsbygoogle"/gu)]).toHaveLength(2);
  });

  it('inserts the loader exactly once, not once per unit', async () => {
    const html = await renderArticle(CONFIGURED);

    expect([...html.matchAll(/data-ad-loader/gu)]).toHaveLength(1);
    expect([...html.matchAll(/pagead2\.googlesyndication\.com/gu)]).toHaveLength(1);
  });

  it('carries the configured client and both slots', async () => {
    const html = await renderArticle(CONFIGURED);

    expect(html).toContain('ca-pub-1234567890123456');
    expect(html).toContain('data-ad-slot="1234567890"');
    expect(html).toContain('data-ad-slot="9876543210"');
  });

  it('labels each unit so a reader can tell it from the article', async () => {
    for (const locale of ['en', 'ko'] as const) {
      const html = await renderArticle(CONFIGURED, locale);
      const labels = [...html.matchAll(/aria-label="([^"]*)"/gu)].map(match => match[1]);

      expect(labels.filter(label => /Advertisement|광고/u.test(label))).toHaveLength(2);
    }
  });

  it('mounts only the placement that is configured', async () => {
    const html = await renderArticle({ ...CONFIGURED, PUBLIC_ADSENSE_SLOT_IN_BODY: '' });

    expect(html).not.toContain('data-ad-placement="in-body"');
    expect(html).toContain('data-ad-placement="after-body"');
    expect([...html.matchAll(/data-ad-loader/gu)]).toHaveLength(1);
  });

  it('reads no analytics consent state, because that is not ad consent', async () => {
    const withoutAnalytics = { ...CONFIGURED, PUBLIC_GA_ID: '' };
    const html = await renderArticle(withoutAnalytics);

    expect(html).toContain('adsbygoogle');
    expect(html).not.toContain('restatolabs.analytics-consent');
    expect(html).not.toContain('analyticsconsentchange');
  });
});

describe('mount points', () => {
  it('is mounted from the article template and from nowhere else', () => {
    const mounts = ['src/pages', 'src/layouts', 'src/components'];
    const offenders: string[] = [];

    function walk(relativeDirectory: string): void {
      const { readdirSync, existsSync } = require('node:fs') as typeof import('node:fs');
      const absolute = join(repositoryRoot, relativeDirectory);
      if (!existsSync(absolute)) return;

      for (const item of readdirSync(absolute, { withFileTypes: true })) {
        const relativePath = `${relativeDirectory}/${item.name}`;
        if (item.isDirectory()) {
          walk(relativePath);
          continue;
        }
        if (!/\.astro$/u.test(item.name)) continue;
        if (relativePath === 'src/components/AdSlot.astro') continue;
        if (relativePath === 'src/components/BlogArticle.astro') continue;

        const text = readFileSync(join(repositoryRoot, relativePath), 'utf8');
        if (/AdSlot/u.test(text)) offenders.push(relativePath);
      }
    }

    for (const root of mounts) walk(root);

    expect(offenders).toEqual([]);
    expect(readSource('src/components/BlogArticle.astro')).toContain('AdSlot');
  });

  it('mounts analytics from the base layout, so every page shares one decision', () => {
    expect(readSource('src/layouts/BaseLayout.astro')).toContain('Analytics');
  });

  it('leaves the home, trust and feed surfaces without any ad mount', () => {
    const nonArticle = [
      'src/pages/index.astro', 'src/pages/ko/index.astro',
      'src/pages/about.astro', 'src/pages/ko/about.astro',
      'src/pages/privacy.astro', 'src/pages/ko/privacy.astro',
      'src/pages/terms.astro', 'src/pages/ko/terms.astro',
      'src/pages/disclaimer.astro', 'src/pages/ko/disclaimer.astro',
      'src/pages/editorial-policy.astro', 'src/pages/ko/editorial-policy.astro',
      'src/pages/contact.astro', 'src/pages/ko/contact.astro',
      'src/pages/rss.xml.ts', 'src/pages/ko/rss.xml.ts',
    ];

    const offenders = nonArticle.filter(file => /AdSlot|adsbygoogle/u.test(readSource(file)));

    expect(offenders).toEqual([]);
  });
});
