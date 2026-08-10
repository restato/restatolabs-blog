/**
 * The publisher boundary: who this site says it is, where it says it lives, and
 * what it is not allowed to grow back.
 *
 * Two kinds of check live here on purpose. The structured-data helpers are
 * exercised as code, because a JSON-LD publisher that drifts from the visible
 * one is the exact failure Google reads as an inconsistent property. The page,
 * layout and component sources are read as text, because the prohibited
 * surfaces — application navigation, tag archives, the old origin, analytics
 * and advertising loaders — are things a template can reintroduce without any
 * module ever importing them.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BLOG_ORIGIN } from '@/lib/blogTranslations';
import {
  BLOG_TITLE,
  CONTACT_EMAIL,
  HEADER_PAGES,
  HOME_PAGE,
  PUBLISHER,
  TRUST_PAGES,
  absoluteUrl,
  buildBlogPostingJsonLd,
  buildOrganizationJsonLd,
  buildWebSiteJsonLd,
  getStaticPageAlternates,
} from '@/lib/publisher';
import { isAdvertisingEnabled } from '@/lib/adConfig';
import { getAnalyticsConfig, isAnalyticsConfigured } from '@/lib/runtimeEnvironment';
import { CONSENT_COPY_SURFACES, presentTenseEnablingClaims, visibleCopy } from './consentCopy';
import { prohibitedRouteReferences } from './routeBoundary';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));

/** The roots that render HTML. Everything a visitor can click starts here. */
const renderedRoots = ['src/pages', 'src/layouts', 'src/components'];

/**
 * The only modules allowed to name an analytics or advertising vendor.
 *
 * Two components render one behind a fail-closed gate; two config modules state
 * its endpoint so the loader and the privacy disclosure cannot describe
 * different destinations. Nothing else may mention one, in any root.
 */
const VENDOR_TOKEN_OWNERS: readonly string[] = [
  'src/components/Analytics.astro',
  'src/components/AdSlot.astro',
  'src/lib/runtimeEnvironment.ts',
  'src/lib/adConfig.ts',
];

/** Rendered sources plus `src/lib`, which the Task 5 scan never covered. */
function vendorTokenSources(): { path: string; text: string }[] {
  return [...renderedSources, ...readSourcesUnder('src/lib')];
}


/** Loader fragments for analytics and advertising, which Task 5 must not ship. */
const prohibitedScriptTokens = [
  'googletagmanager',
  'google-analytics',
  'gtag(',
  'adsbygoogle',
  'pagead2',
  'partner.googleadservices',
];

/** Claims the site has no evidence for and must never make. */
const prohibitedClaimPatterns = [
  /adsense[^.]{0,60}\b(approved|approval|verified)\b/iu,
  /\baward[- ]winning\b/iu,
  /\b(certified|accredited)\b/iu,
];

/**
 * Privacy promises with no process behind them.
 *
 * Nothing operational exists yet: there is no deletion workflow, no agreement
 * with a named host, and no measured retention period. A page may describe what
 * the site does today and undertake to update itself, but it may not describe a
 * practice that has never been carried out.
 */
const unsupportedPrivacyPromises = [
  /deleted afterwards/iu,
  /and then deleted/iu,
  /short operational period/iu,
  /do not export or archive/iu,
  /correspondence you sent us deleted/iu,
  /삭제합니다/u,
  /짧은 운영 기간/u,
  /축적하지 않습니다/u,
  /삭제를 요청/u,
];

/** The pages that state what the site does with data. */
const privacySurfaces = [
  'src/pages/privacy.astro',
  'src/pages/ko/privacy.astro',
  'src/pages/contact.astro',
  'src/pages/ko/contact.astro',
];

/**
 * The surfaces that describe the evidence standard to a reader.
 *
 * The approved inventory keeps carefully sourced primary-source syntheses as
 * well as first-party build and operation write-ups, so copy that promises only
 * the latter would misdescribe what this blog will publish.
 */
const evidenceSurfaces = [
  'src/pages/index.astro',
  'src/pages/ko/index.astro',
  'src/pages/about.astro',
  'src/pages/ko/about.astro',
  'src/components/Footer.astro',
];

/** Both halves of the contract, per language. */
const evidenceClaims = {
  en: {
    firstParty: /first-party|systems we (?:build|run|operate)|work we did|we (?:ran|built|operate)/iu,
    primarySource: /primary[- ]source|primary sources?/iu,
  },
  ko: {
    firstParty: /직접/u,
    primarySource: /1차 자료/u,
  },
};

/** Phrasings that promise every article is first-hand operation and nothing else. */
const exclusiveEvidenceClaims = [
  /when we have run the thing/iu,
  /work we have done ourselves/iu,
  /only become clear once you operate/iu,
  /직접 해 본 일만/u,
  /때에만 글을 발행합니다/u,
];

/** Every source file below a root, as `repo/relative/path` plus its text. */
function readSourcesUnder(...roots: string[]): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = [];

  function walk(relativeDirectory: string): void {
    const absolute = join(repositoryRoot, relativeDirectory);
    if (!existsSync(absolute)) return;

    for (const item of readdirSync(absolute, { withFileTypes: true })) {
      const relativePath = `${relativeDirectory}/${item.name}`;
      if (item.isDirectory()) {
        if (item.name !== '__tests__') walk(relativePath);
        continue;
      }

      // Test files are not rendered surfaces: their fixtures and their
      // descriptions of a prohibited thing are not copy anybody reads.
      if (/\.test\.ts$/u.test(item.name)) continue;
      if (!/\.(astro|ts)$/u.test(item.name)) continue;
      files.push({ path: relativePath, text: readFileSync(join(repositoryRoot, relativePath), 'utf8') });
    }
  }

  for (const root of roots) walk(root);

  return files;
}

const renderedSources = readSourcesUnder(...renderedRoots);

function readSource(relativePath: string): string {
  return readFileSync(join(repositoryRoot, relativePath), 'utf8');
}

/** The file that serves a route, accepting both `about.astro` and `about/index.astro`. */
function pageFileFor(pathname: string): string | null {
  const segments = pathname.replace(/^\/|\/$/gu, '');
  const candidates = segments === ''
    ? ['src/pages/index.astro']
    : [`src/pages/${segments}.astro`, `src/pages/${segments}/index.astro`];

  return candidates.find(candidate => existsSync(join(repositoryRoot, candidate))) ?? null;
}

/**
 * The public contact, however a template spells it: pages render it from
 * `CONTACT_EMAIL` rather than repeating the address, and the address itself is
 * asserted against the identity module above.
 */
const CONTACT_REFERENCE = /restatolabs@gmail\.com|CONTACT_EMAIL/u;

/** The topics each trust page must actually cover, in each language. */
const trustCoverage: Record<string, { en: RegExp[]; ko: RegExp[] }> = {
  about: {
    en: [/Restato Labs/u, /editorial/iu, /scope/iu],
    ko: [/Restato Labs/u, /편집/u, /범위/u],
  },
  contact: {
    en: [CONTACT_REFERENCE, /correction/iu],
    ko: [CONTACT_REFERENCE, /정정/u],
  },
  privacy: {
    en: [/consent/iu, /analytic/iu, /advertis/iu, /retain|retention/iu, /local storage|localStorage/iu],
    ko: [/동의/u, /분석/u, /광고/u, /보관/u, /로컬 스토리지/u],
  },
  terms: {
    en: [/copyright|©/iu, /liabilit/iu, /external link/iu],
    ko: [/저작권/u, /책임/u, /외부 링크/u],
  },
  disclaimer: {
    en: [/warrant/iu, /external link/iu, /AI/u],
    ko: [/보증/u, /외부 링크/u, /AI/u],
  },
  'editorial-policy': {
    en: [/AI-assisted|AI assistance/iu, /correction/iu, /review/iu, /external link/iu],
    ko: [/AI/u, /정정/u, /검토/u, /외부 링크/u],
  },
};

describe('publisher identity', () => {
  it('keeps editorial policy in trust navigation but out of the masthead', () => {
    expect(HEADER_PAGES.map(page => page.key)).toEqual(['about']);
    expect(TRUST_PAGES.map(page => page.key)).toContain('editorial-policy');
  });

  it('names Restato Labs, the public contact and the canonical origin', () => {
    expect(PUBLISHER).toMatchObject({
      '@type': 'Organization',
      name: 'Restato Labs',
      url: 'https://blog.restatolabs.com/',
      email: 'restatolabs@gmail.com',
    });
    expect(CONTACT_EMAIL).toBe('restatolabs@gmail.com');
    expect(PUBLISHER.url).toBe(`${BLOG_ORIGIN}/`);
  });

  it('names the blog separately from its organization publisher', () => {
    expect(BLOG_TITLE).toBe('Restato Labs Blog');
    expect(buildWebSiteJsonLd('en')).toMatchObject({
      name: 'Restato Labs Blog',
      publisher: { name: 'Restato Labs' },
    });
  });

  it('resolves every page URL against the one canonical origin', () => {
    expect(absoluteUrl('/')).toBe('https://blog.restatolabs.com/');
    expect(absoluteUrl('/ko/about/')).toBe('https://blog.restatolabs.com/ko/about/');
  });

  it('publishes the same publisher in Organization, WebSite and BlogPosting', () => {
    const organization = buildOrganizationJsonLd();
    const website = buildWebSiteJsonLd('en');
    const posting = buildBlogPostingJsonLd({
      locale: 'en',
      pathname: '/example/',
      title: 'Example',
      description: 'An example article.',
      datePublished: new Date('2026-01-02T00:00:00Z'),
      dateModified: new Date('2026-01-03T00:00:00Z'),
      tags: ['astro'],
    });

    expect(organization).toMatchObject({ '@type': 'Organization', name: 'Restato Labs' });
    expect(website['@type']).toBe('WebSite');
    expect(posting['@type']).toBe('BlogPosting');
    expect(website.publisher).toEqual(PUBLISHER);
    expect(posting.publisher).toEqual(PUBLISHER);
    expect(posting.author).toEqual(PUBLISHER);
  });

  it('keeps every structured-data URL on the canonical origin', () => {
    const documents = [
      buildOrganizationJsonLd(),
      buildWebSiteJsonLd('en'),
      buildWebSiteJsonLd('ko'),
      buildBlogPostingJsonLd({
        locale: 'ko',
        pathname: '/ko/example/',
        title: '예시',
        description: '예시 글입니다.',
        datePublished: new Date('2026-01-02T00:00:00Z'),
        dateModified: new Date('2026-01-02T00:00:00Z'),
        tags: [],
      }),
    ];

    const urls = [...JSON.stringify(documents).matchAll(/https?:\/\/[^"']+/gu)].map(match => match[0]);

    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter(url => !url.startsWith(`${BLOG_ORIGIN}/`) && !url.startsWith('https://schema.org')))
      .toEqual([]);
  });

  it('describes the Korean WebSite in Korean and at the Korean home', () => {
    const website = buildWebSiteJsonLd('ko');

    expect(website.inLanguage).toBe('ko');
    expect(website.url).toBe('https://blog.restatolabs.com/ko/');
  });
});

describe('trust routes', () => {
  it('covers exactly the six required trust pages in both languages', () => {
    expect(TRUST_PAGES.map(page => page.key)).toEqual([
      'about',
      'contact',
      'privacy',
      'terms',
      'disclaimer',
      'editorial-policy',
    ]);
    expect(TRUST_PAGES.map(page => page.en)).toEqual([
      '/about/',
      '/contact/',
      '/privacy/',
      '/terms/',
      '/disclaimer/',
      '/editorial-policy/',
    ]);
    expect(TRUST_PAGES.map(page => page.ko)).toEqual([
      '/ko/about/',
      '/ko/contact/',
      '/ko/privacy/',
      '/ko/terms/',
      '/ko/disclaimer/',
      '/ko/editorial-policy/',
    ]);
  });

  it('builds reciprocal alternates for every static page', () => {
    expect(getStaticPageAlternates(HOME_PAGE)).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/' },
      { lang: 'ko', url: 'https://blog.restatolabs.com/ko/' },
      { lang: 'x-default', url: 'https://blog.restatolabs.com/' },
    ]);

    const about = TRUST_PAGES.find(page => page.key === 'about')!;

    expect(getStaticPageAlternates(about)).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/about/' },
      { lang: 'ko', url: 'https://blog.restatolabs.com/ko/about/' },
      { lang: 'x-default', url: 'https://blog.restatolabs.com/about/' },
    ]);
  });

  it('has a page file behind every declared route', () => {
    const declared = [HOME_PAGE, ...TRUST_PAGES].flatMap(page => [page.en, page.ko]);

    expect(declared.filter(pathname => pageFileFor(pathname) === null)).toEqual([]);
  });

  it('covers the required trust topics in both languages', () => {
    const missing: string[] = [];

    for (const page of TRUST_PAGES) {
      const coverage = trustCoverage[page.key]!;

      for (const [locale, patterns] of [['en', coverage.en], ['ko', coverage.ko]] as const) {
        const file = pageFileFor(locale === 'en' ? page.en : page.ko)!;
        const text = readSource(file);

        for (const pattern of patterns) {
          if (!pattern.test(text)) missing.push(`${file}: ${pattern}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('links the editorial policy from the shared footer and the article body', () => {
    for (const file of ['src/components/Footer.astro', 'src/components/BlogArticle.astro']) {
      expect(readSource(file)).toContain('editorial-policy');
    }
  });

  it('renders the publisher name and public contact in the shared footer', () => {
    const footer = readSource('src/components/Footer.astro');

    // Both come from the identity module, so the visible footer and the
    // structured data cannot drift apart by editing one of them.
    expect(footer).toMatch(/SITE_NAME|PUBLISHER\.name|Restato Labs/u);
    expect(footer).toMatch(CONTACT_REFERENCE);
    expect(footer).toContain('mailto:');
  });
});

describe('rendered source boundary', () => {
  it('reads at least the layouts, components and pages it is meant to guard', () => {
    const paths = renderedSources.map(source => source.path);

    expect(paths).toContain('src/layouts/BaseLayout.astro');
    expect(paths).toContain('src/layouts/MainLayout.astro');
    expect(paths).toContain('src/pages/index.astro');
    expect(paths).toContain('src/pages/ko/index.astro');
    expect(paths).toContain('src/pages/[...slug].astro');
    expect(paths).toContain('src/pages/ko/[...slug].astro');
  });

  it('mentions no application route and no tag archive, however it is spelled', () => {
    const offenders = renderedSources.flatMap(source =>
      prohibitedRouteReferences(source.text).map(namespace => `${source.path}: ${namespace}`),
    );

    expect(offenders).toEqual([]);
  });

  it('catches a prohibited route that no href attribute pattern would see', () => {
    // Every one of these reaches the browser as a link, and every one of them
    // escaped the attribute-value scan this check replaced.
    const dynamic = [
      'href={"/tools/"}',
      'href={`${base}/games/`}',
      "const destination = '/jobs/';",
      'const target = ["/chat/", "/anonymous-chat/"][index];',
      '<a href={route}>Play</a> {/* route resolves to "/projects/" */}',
      'const archive = `/tag/${tag}/`;',
    ];

    expect(dynamic.filter(source => prohibitedRouteReferences(source).length === 0)).toEqual([]);
  });

  it('leaves editorial names that merely begin with a prohibited word alone', () => {
    const benign = [
      'href="/tools-for-writers/"',
      'href="/ko/toolsmith-notes/"',
      'href="/taggings-explained/"',
      'href="/ko/about/"',
      'href="/projects-i-shipped/"',
      'const label = "our tools";',
    ];

    expect(benign.filter(source => prohibitedRouteReferences(source).length > 0)).toEqual([]);
  });

  it('declares no prohibited route in the site page table', () => {
    const declared = [HOME_PAGE, ...TRUST_PAGES].flatMap(page => [page.en, page.ko]);

    expect(declared.flatMap(prohibitedRouteReferences)).toEqual([]);
  });

  it('never names the old origin', () => {
    expect(renderedSources.filter(source => source.text.includes('restato.github.io')).map(s => s.path))
      .toEqual([]);
  });

  it('names an analytics or advertising vendor only in the modules that own one', () => {
    // Task 5 banned these tokens outright, because nothing was allowed to load a
    // vendor at all. Task 8 gives exactly four modules a reason to name one: the
    // two components that render a vendor behind a fail-closed gate, and the two
    // config modules that state its endpoint. Everywhere else the ban stands, and
    // the scan is now WIDER than the one it replaces — it also reads `src/lib`,
    // which the old check never looked at.
    const offenders = vendorTokenSources()
      .filter(source => !VENDOR_TOKEN_OWNERS.includes(source.path))
      .flatMap(source =>
        prohibitedScriptTokens
          .filter(token => source.text.includes(token))
          .map(token => `${source.path}: ${token}`),
      );

    expect(offenders).toEqual([]);
  });

  it('keeps that allowlist honest: every named owner exists and still needs it', () => {
    const scanned = vendorTokenSources();

    for (const owner of VENDOR_TOKEN_OWNERS) {
      const source = scanned.find(candidate => candidate.path === owner);

      expect(source, `${owner} is allowlisted but was not scanned`).toBeDefined();
      // An owner that no longer names a vendor must leave the allowlist, so the
      // exemption cannot outlive the reason for it.
      expect(
        prohibitedScriptTokens.some(token => source!.text.includes(token)),
        `${owner} is allowlisted but names no vendor token`,
      ).toBe(true);
    }
  });

  it('still forbids a vendor token in a file that has no business with one', () => {
    // The allowlist is a list of paths, not a pattern, so a new file cannot
    // inherit an exemption by being named similarly.
    const scanned = vendorTokenSources().map(source => source.path);

    expect(scanned).toContain('src/lib/publisher.ts');
    expect(scanned).toContain('src/layouts/BaseLayout.astro');
    expect(VENDOR_TOKEN_OWNERS).not.toContain('src/layouts/BaseLayout.astro');
    expect(VENDOR_TOKEN_OWNERS.filter(owner => !owner.startsWith('src/'))).toEqual([]);
  });

  it('keeps the consent banner to consent state alone', () => {
    const banner = readSource('src/components/ConsentBanner.astro');

    expect(banner).toMatch(/localStorage/u);
    expect(banner).not.toMatch(/script\s+(?:async\s+)?src=/u);
  });

  it('makes no unsupported claim', () => {
    const offenders = renderedSources.flatMap(source =>
      prohibitedClaimPatterns
        .filter(pattern => pattern.test(source.text))
        .map(pattern => `${source.path}: ${pattern}`),
    );

    expect(offenders).toEqual([]);
  });

  it('uses no emoji as an interface icon', () => {
    // `Emoji_Presentation` rather than `Extended_Pictographic`, so a typographic
    // mark that happens to have an emoji code point — "©" in the footer notice —
    // is not mistaken for a pictorial icon. A forced emoji rendering (U+FE0F) is
    // caught either way.
    const emoji = /\p{Emoji_Presentation}|\uFE0F/u;
    const offenders = renderedSources
      .filter(source => emoji.test(source.text))
      .map(source => source.path);

    expect(offenders).toEqual([]);
  });

  it('advertises alternates from the published pair, never the planned one', () => {
    const offenders = renderedSources
      .filter(source => source.text.includes('plannedPair'))
      .map(source => source.path);

    expect(offenders).toEqual([]);
  });

  it('declares the Korean locale on every page below /ko/ and English elsewhere', () => {
    const offenders = renderedSources
      .filter(source => source.path.startsWith('src/pages/'))
      .filter((source) => {
        const expected = source.path.startsWith('src/pages/ko/') ? 'ko' : 'en';

        return !source.text.includes(`locale="${expected}"`) && !source.text.includes(`locale={'${expected}'}`)
          && !source.text.includes(`const locale = '${expected}'`);
      })
      .map(source => source.path);

    expect(offenders).toEqual([]);
  });
});

describe('privacy commitments', () => {
  it('promises no retention, deletion or provider practice it has not established', () => {
    const offenders = privacySurfaces.flatMap(file =>
      unsupportedPrivacyPromises
        .filter(pattern => pattern.test(readSource(file)))
        .map(pattern => `${file}: ${pattern}`),
    );

    expect(offenders).toEqual([]);
  });

  it('undertakes only to update the disclosure before what it describes changes', () => {
    expect(readSource('src/pages/privacy.astro')).toMatch(/this page will be updated before/iu);
    expect(readSource('src/pages/ko/privacy.astro')).toMatch(/적용되기 전에 이 페이지를 먼저/u);
  });

  it('still tells a reader how to ask a privacy question', () => {
    for (const file of ['src/pages/privacy.astro', 'src/pages/ko/privacy.astro']) {
      expect(readSource(file)).toMatch(CONTACT_REFERENCE);
    }
  });
});

describe('editorial evidence standard', () => {
  it('names both first-party work and primary-source research wherever it states the standard', () => {
    const missing: string[] = [];

    for (const file of evidenceSurfaces) {
      const text = readSource(file);
      // The footer carries both languages; a page carries only its own.
      const languages = file.startsWith('src/pages/ko/')
        ? (['ko'] as const)
        : file.startsWith('src/pages/')
          ? (['en'] as const)
          : (['en', 'ko'] as const);

      for (const language of languages) {
        const claims = evidenceClaims[language];
        if (!claims.firstParty.test(text)) missing.push(`${file} (${language}): first-party evidence`);
        if (!claims.primarySource.test(text)) missing.push(`${file} (${language}): primary sources`);
      }
    }

    expect(missing).toEqual([]);
  });

  it('claims nowhere that every article is first-hand operation and nothing else', () => {
    const offenders = renderedSources.flatMap(source =>
      exclusiveEvidenceClaims
        .filter(pattern => pattern.test(source.text))
        .map(pattern => `${source.path}: ${pattern}`),
    );

    expect(offenders).toEqual([]);
  });

  it('keeps the review, accuracy and distinct-intent commitments', () => {
    const policy = readSource('src/pages/editorial-policy.astro');
    const koreanPolicy = readSource('src/pages/ko/editorial-policy.astro');

    expect(policy).toMatch(/a person (?:checks|reviews)|before an article is published/iu);
    expect(policy).toMatch(/no duplicate intent|one reader problem/iu);
    expect(koreanPolicy).toMatch(/사람이/u);
    expect(koreanPolicy).toMatch(/중복하지 않기|독자의 문제 하나/u);
  });
});

describe('analytics consent scope', () => {
  const banner = () => readSource('src/components/ConsentBanner.astro');
  /** The banner's sentences as published, with template line breaks joined. */
  const bannerCopy = () => visibleCopy(banner());

  it('scopes the stored state, the dataset flag and the event to analytics', () => {
    const text = banner();

    expect(text).toContain('restatolabs.analytics-consent');
    expect(text).toContain('analyticsConsent');
    expect(text).toContain('analyticsconsentchange');
    expect(text).toContain('data-analytics-consent-choice');
  });

  it('leaves behind no unscoped consent name that advertising could inherit', () => {
    const text = banner();

    expect(text).not.toMatch(/['"]restatolabs\.consent['"]/u);
    expect(text).not.toMatch(/dataset\.consent\b/u);
    expect(text).not.toMatch(/['"]consentchange['"]/u);
    expect(text).not.toMatch(/['"]data-consent-choice['"]|data-consent-choice=/u);
  });

  it('says in both languages that the choice does not grant advertising consent', () => {
    expect(bannerCopy()).toMatch(/does not .{0,40}advertis/iu);
    expect(bannerCopy()).toMatch(/광고 동의(?:가|는)? 아닙니다|광고에는 적용되지 않습니다/u);
  });

  it('says the same on both privacy pages, and names the scoped key', () => {
    const english = readSource('src/pages/privacy.astro');
    const korean = readSource('src/pages/ko/privacy.astro');

    expect(english).toContain('restatolabs.analytics-consent');
    expect(korean).toContain('restatolabs.analytics-consent');
    expect(visibleCopy(english)).toMatch(/does not .{0,60}advertis/iu);
    expect(korean).toMatch(/광고 동의(?:가|는)? 아닙니다|광고에는 적용되지 않습니다/u);
  });

  it('claims no measurement is switched on while none is configured', () => {
    // Task 5 conditioned this on "no loader exists in the source tree", and said
    // it should be revisited alongside a real loader rather than bypassed. Task 8
    // ships one, so the condition moves to the fact that actually decides whether
    // the copy is true: whether THIS BUILD has analytics configured. It does not
    // — an unconfigured checkout is what `npm run build` produces — so the claim
    // ban is enforced exactly as before, on the same surfaces and patterns.
    expect(getAnalyticsConfig(import.meta.env as unknown as Record<string, unknown>)).toBeNull();
    expect(isAnalyticsConfigured({})).toBe(false);

    const offenders = CONSENT_COPY_SURFACES.flatMap(file =>
      presentTenseEnablingClaims(readSource(file)).map(pattern => `${file}: ${pattern}`),
    );

    expect(offenders).toEqual([]);
  });

  it('keeps a truthful sentence for the configured build on every consent surface', () => {
    // The other half of the same rule: copy that describes measurement must
    // exist for the state where measurement is real, and must name the provider
    // and the condition. Asserted on the source because both branches live
    // there; `adPlacement.test.ts` proves the rendered result.
    const surfaces = [
      'src/components/ConsentBanner.astro',
      'src/pages/privacy.astro',
      'src/pages/ko/privacy.astro',
    ];

    for (const file of surfaces) {
      const text = visibleCopy(readSource(file));

      expect(text, `${file} does not branch on configuration`)
        .toMatch(/isAnalyticsConfigured|analyticsConfigured/u);
      expect(text, `${file} does not name the provider`).toMatch(/Google Analytics/u);
    }

    const english = visibleCopy(readSource('src/components/ConsentBanner.astro'));
    expect(english).toMatch(/loads only if you allow it/iu);
    expect(english).toMatch(/nothing is requested from Google before you do/iu);
    expect(english).toMatch(/허용하셔야만 불러오며/u);

    const privacy = visibleCopy(readSource('src/pages/privacy.astro'));
    expect(privacy).toMatch(/loads only after you allow it/iu);
    expect(privacy).toMatch(/googletagmanager|GOOGLE_TAG_ORIGIN/u);
    expect(visibleCopy(readSource('src/pages/ko/privacy.astro'))).toMatch(/허용하셔야만 불러오며/u);
  });

  it('never describes advertising as active while none is configured', () => {
    expect(isAdvertisingEnabled(import.meta.env as unknown as Record<string, unknown>)).toBe(false);

    // The default branch of every advertising surface is the "none served" one.
    for (const file of ['src/pages/privacy.astro', 'src/pages/ko/privacy.astro',
      'src/pages/disclaimer.astro', 'src/pages/ko/disclaimer.astro',
      'src/pages/editorial-policy.astro', 'src/pages/ko/editorial-policy.astro']) {
      expect(readSource(file), `${file} does not branch on advertising configuration`)
        .toMatch(/advertisingConfigured/u);
    }
  });

  it('says in both languages that nothing runs today and the choice is for the future', () => {
    const text = bannerCopy();

    expect(text).toMatch(/no analytics(?: or measurement)? runs? on this site today/iu);
    expect(text).toMatch(/records your choice for the future/iu);
    expect(text).toMatch(/현재[^.]{0,60}실행되지 않습니다/u);
    expect(text).toMatch(/앞으로를 위해[^.]{0,40}기록/u);
  });

  it('makes future measurement conditional on the privacy page naming the provider', () => {
    const text = bannerCopy();

    expect(text).toMatch(/only after the privacy policy names the provider/iu);
    expect(text).toMatch(/사업자를 밝힌 뒤에만/u);
  });

  it('repeats on both privacy pages that accepting today starts nothing', () => {
    expect(readSource('src/pages/privacy.astro')).toMatch(/accepting today starts nothing/iu);
    expect(readSource('src/pages/ko/privacy.astro')).toMatch(/지금 허용하셔도[^.]{0,40}켜지는 것은 없습니다/u);
  });
});
