/**
 * The routes the browser suite exercises, derived from the build rather than
 * written down.
 *
 * A hardcoded slug is true on the day it is written and wrong the first time an
 * article is renamed or retired. The generated sitemap already names exactly
 * what this build publishes, so the specs read that: they pick a bilingual pair
 * whose English and Korean halves both exist, and an English-only article, and
 * fail loudly if the build offers neither. That keeps the suite honest as the
 * approved inventory changes without anyone remembering to edit it.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sitemapPath = fileURLToPath(new URL('../../dist/sitemap.xml', import.meta.url));

/** Every path the build published, in sitemap order. */
export function publishedPaths(): string[] {
  const xml = readFileSync(sitemapPath, 'utf8');

  return [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/gu)]
    .map(match => new URL(match[1].trim()).pathname);
}

/** The static pages every locale carries, which are never articles. */
const STATIC_SLUGS = new Set([
  'about', 'contact', 'privacy', 'terms', 'disclaimer', 'editorial-policy',
]);

function articleSlugs(paths: readonly string[], prefix: string): string[] {
  return paths
    .filter(path => path.startsWith(prefix) && path !== prefix)
    .map(path => path.slice(prefix.length).replace(/\/$/u, ''))
    .filter(slug => slug !== '' && !slug.includes('/') && !STATIC_SLUGS.has(slug));
}

export interface RepresentativeRoutes {
  /** A topic published in both languages. */
  bilingual: { slug: string; en: string; ko: string };
  /** A topic published in English only, which must advertise no Korean twin. */
  englishOnly: { slug: string; en: string };
}

/**
 * One bilingual topic and one English-only topic, chosen deterministically so a
 * failure names the same article on every run.
 */
export function representativeRoutes(): RepresentativeRoutes {
  const paths = publishedPaths();
  const english = articleSlugs(paths, '/').sort();
  const korean = new Set(articleSlugs(paths, '/ko/'));

  const bilingualSlug = english.find(slug => korean.has(slug));
  const englishOnlySlug = english.find(slug => !korean.has(slug));

  if (bilingualSlug === undefined) {
    throw new Error('the build publishes no article in both languages; the suite has nothing to check');
  }
  if (englishOnlySlug === undefined) {
    throw new Error('the build publishes no English-only article; the suite has nothing to check');
  }

  return {
    bilingual: { slug: bilingualSlug, en: `/${bilingualSlug}/`, ko: `/ko/${bilingualSlug}/` },
    englishOnly: { slug: englishOnlySlug, en: `/${englishOnlySlug}/` },
  };
}

/** The vendor fragments that must never appear in a default build. */
export const VENDOR_TOKENS = [
  'googletagmanager',
  'google-analytics',
  'gtag(',
  'adsbygoogle',
  'pagead2',
  'googlesyndication',
];

/** Hosts a default build must never contact or link to. */
export const VENDOR_HOSTS = [
  'googletagmanager.com',
  'google-analytics.com',
  'googlesyndication.com',
  'googleadservices.com',
  'doubleclick.net',
];
