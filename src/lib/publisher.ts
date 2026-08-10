/**
 * Publisher identity, the static page table, and the structured data built from
 * both.
 *
 * One module owns all three so the visible footer, the `hreflang` set and the
 * JSON-LD cannot describe three different publishers. Every URL is resolved
 * against {@link BLOG_ORIGIN}, which is the only origin this site serves from.
 */

import {
  BLOG_ORIGIN,
  KOREAN_ROUTE_PREFIX,
  type BlogAlternate,
  type BlogLocale,
} from './blogTranslations';

/**
 * The publisher, spelled exactly as schema.org expects it so the same object can
 * be embedded in `Organization`, `WebSite` and `BlogPosting` without restating
 * any field. It is also the copy the footer and the trust pages render.
 */
export const PUBLISHER = {
  '@type': 'Organization',
  name: 'Restato Labs',
  url: `${BLOG_ORIGIN}/`,
  email: 'restatolabs@gmail.com',
} as const;

/** The only public contact channel. */
export const CONTACT_EMAIL = PUBLISHER.email;

/** The publisher name used in responsibility, policy, and copyright copy. */
export const SITE_NAME = PUBLISHER.name;

/** What the blog calls itself in visible chrome and discovery metadata. */
export const BLOG_TITLE = 'Restato Labs Blog';

/**
 * The one feed each locale is served by, and the name a reader's feed client
 * will show for it.
 *
 * The title is the feed's own channel title rather than a separate label, so
 * the autodiscovery link and the document it points at cannot disagree about
 * what the reader just subscribed to.
 */
export const FEED_PAGES: Record<BlogLocale, { path: string; title: string }> = {
  en: { path: '/rss.xml', title: BLOG_TITLE },
  ko: { path: `/${KOREAN_ROUTE_PREFIX}/rss.xml`, title: `${BLOG_TITLE} (한국어)` },
};

/** The feed one locale's pages advertise for autodiscovery, absolute. */
export function getFeedLink(locale: BlogLocale): { href: string; title: string } {
  const feed = FEED_PAGES[locale];

  return { href: absoluteUrl(feed.path), title: feed.title };
}

/** One static page, in both languages. */
export interface SitePage {
  key: string;
  en: string;
  ko: string;
  /** The visible link text per locale, so navigation is never machine-named. */
  label: Record<BlogLocale, string>;
}

export const HOME_PAGE: SitePage = {
  key: 'home',
  en: '/',
  ko: '/ko/',
  label: { en: 'Home', ko: '홈' },
};

/**
 * The trust pages every launch-compliance surface links to. Order is link order
 * in the footer, and it is the order a reader needs them: what this is, how to
 * reach us, then the policies.
 */
export const TRUST_PAGES: readonly SitePage[] = [
  { key: 'about', en: '/about/', ko: '/ko/about/', label: { en: 'About', ko: '소개' } },
  { key: 'contact', en: '/contact/', ko: '/ko/contact/', label: { en: 'Contact', ko: '문의' } },
  { key: 'privacy', en: '/privacy/', ko: '/ko/privacy/', label: { en: 'Privacy', ko: '개인정보 처리방침' } },
  { key: 'terms', en: '/terms/', ko: '/ko/terms/', label: { en: 'Terms', ko: '이용약관' } },
  {
    key: 'disclaimer',
    en: '/disclaimer/',
    ko: '/ko/disclaimer/',
    label: { en: 'Disclaimer', ko: '면책 고지' },
  },
  {
    key: 'editorial-policy',
    en: '/editorial-policy/',
    ko: '/ko/editorial-policy/',
    label: { en: 'Editorial policy', ko: '편집 원칙' },
  },
];

/** The pages the header offers, kept short so the masthead stays readable. */
export const HEADER_PAGES: readonly SitePage[] = TRUST_PAGES.filter(
  page => page.key === 'about',
);

/** The trust page with this key, for pages that need to name one directly. */
export function trustPage(key: string): SitePage {
  const page = TRUST_PAGES.find(candidate => candidate.key === key);
  if (!page) throw new Error(`unknown trust page ${JSON.stringify(key)}`);

  return page;
}

/** The absolute URL of a site-relative pathname. */
export function absoluteUrl(pathname: string): string {
  return new URL(pathname, `${BLOG_ORIGIN}/`).toString();
}

/** The other language of a static page, for the language switch. */
export function otherLocale(locale: BlogLocale): BlogLocale {
  return locale === 'en' ? 'ko' : 'en';
}

/** The pathname one locale of a static page is published at. */
export function pagePath(page: SitePage, locale: BlogLocale): string {
  return locale === 'en' ? page.en : page.ko;
}

/**
 * The reciprocal `hreflang` set for a static page.
 *
 * Both languages of every static page are written by hand and always exist, so
 * the pair is always complete and `x-default` always points at English. Article
 * alternates are built from the projected route pair instead, because a
 * translation there may be planned but unwritten.
 */
export function getStaticPageAlternates(page: SitePage): BlogAlternate[] {
  return [
    { lang: 'en', url: absoluteUrl(page.en) },
    { lang: 'ko', url: absoluteUrl(page.ko) },
    { lang: 'x-default', url: absoluteUrl(page.en) },
  ];
}

export interface OrganizationJsonLd {
  '@context': string;
  '@type': string;
  name: string;
  url: string;
  email: string;
}

export interface WebSiteJsonLd {
  '@context': string;
  '@type': 'WebSite';
  name: string;
  url: string;
  inLanguage: BlogLocale;
  publisher: typeof PUBLISHER;
}

export interface BlogPostingJsonLd {
  '@context': string;
  '@type': 'BlogPosting';
  headline: string;
  description: string;
  url: string;
  mainEntityOfPage: string;
  datePublished: string;
  dateModified: string;
  inLanguage: BlogLocale;
  author: typeof PUBLISHER;
  publisher: typeof PUBLISHER;
  keywords?: string;
}

export function buildOrganizationJsonLd(): OrganizationJsonLd {
  return { '@context': 'https://schema.org', ...PUBLISHER };
}

export function buildWebSiteJsonLd(locale: BlogLocale): WebSiteJsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: BLOG_TITLE,
    url: absoluteUrl(pagePath(HOME_PAGE, locale)),
    inLanguage: locale,
    publisher: PUBLISHER,
  };
}

export interface BlogPostingInput {
  locale: BlogLocale;
  pathname: string;
  title: string;
  description: string;
  datePublished: Date;
  /** The last review date; equal to `datePublished` when nothing changed. */
  dateModified: Date;
  tags: readonly string[];
}

/**
 * `BlogPosting` for one article.
 *
 * The publisher is also the author: this blog publishes under one editorial
 * identity, and inventing a person here would be a claim nothing supports.
 */
export function buildBlogPostingJsonLd(input: BlogPostingInput): BlogPostingJsonLd {
  const url = absoluteUrl(input.pathname);

  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: input.title,
    description: input.description,
    url,
    mainEntityOfPage: url,
    datePublished: input.datePublished.toISOString(),
    dateModified: input.dateModified.toISOString(),
    inLanguage: input.locale,
    author: PUBLISHER,
    publisher: PUBLISHER,
    ...(input.tags.length > 0 ? { keywords: input.tags.join(', ') } : {}),
  };
}
