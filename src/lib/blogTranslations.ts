/**
 * Locale, slug and alternate rules for the new blog.
 *
 * The old site published under `/blog/` and `/ko/blog/`. This site publishes
 * English at `/<slug>/` and Korean at `/ko/<slug>/`, so `ko` is the only
 * reserved first path segment and a slug is always exactly one segment.
 */

export type BlogLocale = 'en' | 'ko';

/** Declaration order is also alternate order, so output never depends on input order. */
export const BLOG_LOCALES: readonly BlogLocale[] = ['en', 'ko'];

/** The only origin this blog serves from. */
export const BLOG_ORIGIN = 'https://blog.restatolabs.com';

/** The only path segment reserved for a locale namespace. */
export const KOREAN_ROUTE_PREFIX = 'ko';

/**
 * The same shape the migration inventory uses for translation keys, so a key,
 * a target slug and a route segment cannot drift apart. It admits exactly one
 * lowercase kebab-case segment, which rules out a blank slug, a nested path, a
 * `.` or `..` segment, a query, a fragment and any percent-encoding.
 */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/**
 * The file extensions a document may be stored under.
 *
 * An Astro content collection entry id keeps the extension of the file it was
 * loaded from — `en/example.mdx`, not `en/example` — so the id is a filename,
 * not a slug. `.mdx` is what this repository writes; `.md` is the extension
 * Astro's markdown pipeline loads with no integration configured, so a `.md`
 * document dropped into the collection is a real entry that must route rather
 * than silently disappear. Everything else — `.markdown`, `.mdoc`, an asset —
 * needs configuration this project does not have, so it fails closed.
 */
export const BLOG_CONTENT_EXTENSIONS: readonly string[] = ['md', 'mdx'];

/**
 * `<slug>.mdx`, `en/<slug>.mdx` or `ko/<slug>.mdx` (and the same three with
 * `.md`) — the only ids a document may be stored under.
 *
 * The base segment is matched before exactly one extension is removed, so a
 * double extension leaves `example.mdx` as the slug and a dot segment leaves
 * `..`: both are then refused by {@link blogSlugIssue} rather than repaired
 * here. The extensions are matched lower-case only, because two spellings of
 * one filename would be two ids for one route.
 */
const STORED_ID_PATTERN = new RegExp(
  String.raw`^(?:(en|ko)/)?([^/]+)\.(?:${BLOG_CONTENT_EXTENSIONS.join('|')})$`,
  'u',
);

export interface BlogAlternate {
  lang: BlogLocale | 'x-default';
  url: string;
}

/**
 * One editorial topic across locales. A locale field is set only when that
 * locale really exists, so a missing translation can never be advertised.
 * `T` is whatever the caller already holds — a document, a route target, or
 * any presence marker.
 */
export interface BlogTranslationPair<T = unknown> {
  translationKey: string;
  slug: string;
  en?: T;
  ko?: T;
}

/** Where one locale of a topic is published. */
export interface BlogRouteTarget {
  locale: BlogLocale;
  slug: string;
  pathname: string;
}

/** How a document is stored, before its locale is resolved. */
export interface StoredBlogId {
  prefix: BlogLocale | null;
  slug: string;
}

/** Raised with every issue found, so one run reports the whole repair list. */
export class BlogRouteError extends Error {
  issues: string[];

  constructor(issues: string[]) {
    super(`blog routes are invalid:\n  ${issues.join('\n  ')}`);
    this.name = 'BlogRouteError';
    this.issues = issues;
  }
}

export function isBlogLocale(value: unknown): value is BlogLocale {
  return value === 'en' || value === 'ko';
}

/**
 * The reason a value cannot be a route slug, or null when it can.
 *
 * Malformed input is never repaired into a route: trimming or stripping
 * separators would let two spellings address one page, and would publish a
 * path the author never wrote.
 *
 * @returns the issue text, or null when the value is a usable slug
 */
export function blogSlugIssue(value: unknown): string | null {
  if (typeof value !== 'string') return `slug ${JSON.stringify(value ?? null)} must be a string`;

  if (!SLUG_PATTERN.test(value)) {
    return `slug ${JSON.stringify(value)} must be lowercase kebab-case with no path separator, `
      + 'dot segment, query, fragment or percent-encoding';
  }

  // `/ko/` is a locale namespace, so an article may not occupy it in either
  // locale: `/ko/` would shadow the Korean root and `/ko/ko/` only reads as it.
  if (value === KOREAN_ROUTE_PREFIX) {
    return `slug "${value}" is reserved for the Korean route prefix`;
  }

  return null;
}

export function isBlogSlug(value: unknown): value is string {
  return blogSlugIssue(value) === null;
}

/**
 * The pathname one locale of an article is published at.
 *
 * @throws {BlogRouteError} when the locale or slug would not produce an exact
 * `/<slug>/` or `/ko/<slug>/` route
 */
export function getBlogRoute(locale: BlogLocale, slug: string): string {
  const issues: string[] = [];

  if (!isBlogLocale(locale)) {
    issues.push(`locale ${JSON.stringify(locale)} must be one of ${BLOG_LOCALES.join(', ')}`);
  }

  const slugIssue = blogSlugIssue(slug);
  if (slugIssue) issues.push(slugIssue);
  if (issues.length > 0) throw new BlogRouteError(issues);

  return locale === 'ko' ? `/${KOREAN_ROUTE_PREFIX}/${slug}/` : `/${slug}/`;
}

/**
 * The site every published URL is resolved against.
 *
 * `URL.origin` drops userinfo, so an origin check alone would accept
 * `https://user:pass@blog.restatolabs.com/` and then emit credential-bearing
 * canonicals and alternates. Credentials, query, fragment and any path below
 * the origin root are therefore rejected outright rather than carried along.
 *
 * @throws {BlogRouteError} listing every reason the site is unusable
 */
function resolveSite(site: URL | string): URL {
  const spelling = site.toString();

  let url: URL;
  try {
    url = new URL(spelling);
  } catch {
    throw new BlogRouteError([`site ${JSON.stringify(spelling)} must be an absolute URL`]);
  }

  const issues: string[] = [];

  if (url.username !== '' || url.password !== '') issues.push('site must carry no credentials');

  // A bare "?" or "#" leaves `search` and `hash` empty while still changing the
  // spelling, so the delimiter is checked on the text as well.
  if (url.search !== '' || url.hash !== '' || spelling.includes('?') || spelling.includes('#')) {
    issues.push('site must carry no query or fragment');
  }

  if (url.origin !== BLOG_ORIGIN) {
    issues.push(`site origin ${JSON.stringify(url.origin)} must be ${BLOG_ORIGIN}`);
  }

  if (url.pathname !== '/') {
    issues.push(`site pathname ${JSON.stringify(url.pathname)} must be the origin root "/"`);
  }

  if (issues.length > 0) throw new BlogRouteError(issues);

  return url;
}

/** The absolute URL of one locale of an article. */
export function getBlogUrl(
  locale: BlogLocale,
  slug: string,
  site: URL | string = BLOG_ORIGIN,
): string {
  return new URL(getBlogRoute(locale, slug), resolveSite(site)).toString();
}

/**
 * The reciprocal `hreflang` set for a topic.
 *
 * A locale that does not exist is never named, so an incomplete pair advertises
 * only itself. `x-default` is emitted only for a complete pair, because it is a
 * choice between translations and there is no choice to make otherwise.
 *
 * @throws {BlogRouteError} when the slug is unroutable or the translation key
 * and the route slug disagree
 */
export function getBlogAlternates(
  pair: BlogTranslationPair,
  site: URL | string = BLOG_ORIGIN,
): BlogAlternate[] {
  const resolved = resolveSite(site);

  const slugIssue = blogSlugIssue(pair.slug);
  if (slugIssue) throw new BlogRouteError([slugIssue]);

  if (pair.translationKey !== pair.slug) {
    throw new BlogRouteError([
      `translation key ${JSON.stringify(pair.translationKey)} `
        + `does not match route slug ${JSON.stringify(pair.slug)}`,
    ]);
  }

  const alternates: BlogAlternate[] = BLOG_LOCALES
    .filter(locale => pair[locale] !== undefined)
    .map(locale => ({ lang: locale, url: getBlogUrl(locale, pair.slug, resolved) }));

  if (pair.en !== undefined && pair.ko !== undefined) {
    alternates.push({ lang: 'x-default', url: getBlogUrl('en', pair.slug, resolved) });
  }

  return alternates;
}

/**
 * The storage prefix and slug of a content collection entry id, or null when
 * the id is not one of the shapes this repository stores.
 *
 * The id is the one Astro reports for a collection entry, so it carries the
 * file extension. Exactly one supported extension is removed; the remainder is
 * the slug, and it is validated by {@link blogSlugIssue} rather than trusted.
 * An extensionless id — the shape synthetic fixtures once used — is refused,
 * because no caller in this repository produces one: every document reaching
 * route projection comes from `getCollection`, and accepting a shape the loader
 * cannot emit would only let a fixture drift away from the real contract.
 */
export function parseStoredBlogId(id: string): StoredBlogId | null {
  const match = STORED_ID_PATTERN.exec(id);
  if (!match) return null;

  return { prefix: (match[1] as BlogLocale | undefined) ?? null, slug: match[2]! };
}

/**
 * The locale a document belongs to. The storage prefix wins because it is what
 * the file tree says; an unprefixed document falls back to its declared
 * language and then to English, because the site root is the English namespace.
 *
 * @returns null when the id cannot be read at all
 */
export function getStoredBlogLocale(
  id: string,
  data: { lang?: string } = {},
): BlogLocale | null {
  const parsed = parseStoredBlogId(id);
  if (!parsed) return null;
  if (parsed.prefix) return parsed.prefix;

  return isBlogLocale(data.lang) ? data.lang : 'en';
}

/** The slug a document is published under, with any storage prefix dropped. */
export function getPublicBlogSlug(id: string): string {
  return parseStoredBlogId(id)?.slug ?? id;
}
