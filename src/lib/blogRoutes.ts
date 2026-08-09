/**
 * Route projection for the new blog.
 *
 * The reviewed migration inventory decides which routes exist: a `keep` source
 * anchors one, and any number of `merge` sources may land on one target. A
 * target is therefore valid before its document is written, which is how the
 * six merge-only Claude Code guides get a route at all. Copied documents are
 * attached to the targets they belong to; nothing is published that the
 * inventory did not plan.
 */

import {
  BLOG_CONTENT_EXTENSIONS,
  BLOG_LOCALES,
  BLOG_ORIGIN,
  BlogRouteError,
  KOREAN_ROUTE_PREFIX,
  blogSlugIssue,
  getBlogRoute,
  isBlogLocale,
  parseStoredBlogId,
  type BlogLocale,
  type BlogRouteTarget,
  type BlogTranslationPair,
} from './blogTranslations';

/** The dispositions that publish a route. `archive` and `remove` do not. */
const PROJECTED_DISPOSITIONS: readonly string[] = ['keep', 'merge'];

/** The editorial gate a source must pass before any of it reaches a route. */
const PROJECTED_EDITORIAL_STATUSES: readonly string[] = ['reviewed', 'verified'];

/**
 * The fields route projection reads from a migration entry. `MigrationEntry`
 * satisfies it; the looser `disposition` and `editorialStatus` types are
 * deliberate, so an unrecognised value is decided here instead of assumed away.
 */
export interface BlogInventoryEntry {
  sourcePath: string;
  language: string;
  translationKey: string | null;
  targetUrl: string | null;
  disposition: string;
  editorialStatus: string;
}

/** The fields route projection reads from a copied content document. */
export interface BlogDocument {
  /**
   * The Astro collection entry id, which keeps the file extension:
   * `en/<slug>.mdx`, `ko/<slug>.mdx` or `<slug>.mdx`, and the same three with
   * `.md`. Nothing in this repository produces an id any other way, so an
   * extensionless one is a defect rather than a supported synthetic shape.
   */
  id: string;
  data: {
    lang?: string;
    translationKey?: string | null;
    draft?: boolean;
  };
}

export interface BlogRoute<Doc extends BlogDocument = BlogDocument> {
  locale: BlogLocale;
  slug: string;
  pathname: string;
  translationKey: string;
  /** Every inventory source that lands here, ordered by code points. */
  sources: readonly string[];
  /** null when the target is planned but no publishable document exists yet. */
  document: Doc | null;
  /**
   * The locales that have an attached publishable document, and the only pair
   * an alternate may be built from. A planned locale with no document, or one
   * whose document is still a draft, is absent — advertising it would point
   * `hreflang` at a page that will not be built.
   */
  pair: BlogTranslationPair<BlogRouteTarget>;
  /**
   * Every locale the reviewed inventory plans for this topic, whether or not a
   * document exists yet. For planning only; never for advertising.
   */
  plannedPair: BlogTranslationPair<BlogRouteTarget>;
}

export interface BlogRouteProjectionInput<Doc extends BlogDocument = BlogDocument> {
  entries: readonly BlogInventoryEntry[];
  documents?: readonly Doc[];
}

export interface BlogRouteProjection<Doc extends BlogDocument = BlogDocument> {
  en: BlogRoute<Doc>[];
  ko: BlogRoute<Doc>[];
}

interface TargetDraft {
  locale: BlogLocale;
  slug: string;
  pathname: string;
  sources: string[];
  keepSources: string[];
}

/** Code-point ordering, so an ordering reads the same under every ICU build. */
function compareCodePoints(left: string, right: string): number {
  if (left < right) return -1;

  return left > right ? 1 : 0;
}

/** The reason a locale's segments are not an exact route, or null. */
function shapeIssue(locale: BlogLocale, segments: string[]): string | null {
  if (locale === 'ko') {
    if (segments[1] === 'blog') return 'a Korean targetUrl must not keep the /ko/blog/ prefix';
    if (segments.length !== 2) return 'a Korean targetUrl must be exactly /ko/<slug>/';

    return null;
  }

  if (segments[0] === 'blog') return 'an English targetUrl must not keep the /blog/ prefix';
  if (segments.length !== 1) return 'an English targetUrl must be exactly /<slug>/';

  return null;
}

/**
 * The locale and slug a target URL publishes, with every reason it is unusable.
 *
 * Independent defects accumulate so one run reports the whole repair list. Two
 * short-circuits are deliberate, because the later check would otherwise invent
 * an issue from unreadable input: an unparseable URL has no parts to inspect,
 * and without a trailing slash the path segments are not a route shape. A
 * malformed shape likewise means no segment is the slug, so slug validation is
 * skipped rather than run against the wrong segment.
 */
function readTarget(
  targetUrl: string,
  language: string,
): { target: { locale: BlogLocale; slug: string } | null; issues: string[] } {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return { target: null, issues: ['targetUrl must be a canonical absolute URL'] };
  }

  const issues: string[] = [];

  // A bare "?" or "#" leaves `search` and `hash` empty while still changing the
  // published URL, so the delimiter is checked on the spelling as well.
  if (url.search !== '' || url.hash !== '' || targetUrl.includes('?') || targetUrl.includes('#')) {
    issues.push('targetUrl must carry no query or fragment');
  }

  // `URL.origin` drops userinfo, so a credential-bearing target would otherwise
  // pass the origin check while addressing a different request than it appears to.
  if (url.username !== '' || url.password !== '') issues.push('targetUrl must carry no credentials');

  // Anything that does not round-trip — a default port, an uppercase host,
  // percent-encoding drift — would let two spellings describe one route.
  if (url.toString() !== targetUrl) issues.push('targetUrl must be spelled canonically');

  if (url.origin !== BLOG_ORIGIN) issues.push(`targetUrl must be served from ${BLOG_ORIGIN}`);

  if (!url.pathname.endsWith('/')) {
    issues.push('targetUrl must end with a trailing slash');

    return { target: null, issues };
  }

  const segments = url.pathname.split('/').slice(1, -1);
  const locale: BlogLocale = segments[0] === KOREAN_ROUTE_PREFIX ? 'ko' : 'en';

  // The URL decides the locale, so a source filed under the wrong language is
  // reported rather than silently published in the other locale.
  if (language !== locale) {
    issues.push(
      `language ${JSON.stringify(language)} does not match the ${locale} target `
        + `${JSON.stringify(targetUrl)}`,
    );
  }

  const shape = shapeIssue(locale, segments);
  if (shape) {
    issues.push(shape);

    return { target: null, issues };
  }

  const slug = locale === 'ko' ? segments[1]! : segments[0]!;
  const slugIssue = blogSlugIssue(slug);
  if (slugIssue) {
    issues.push(slugIssue);

    return { target: null, issues };
  }

  return { target: { locale, slug }, issues };
}

/**
 * Reports one issue per repeated value rather than one per extra occurrence, so
 * the issue count matches the number of collisions to resolve.
 */
function duplicateSourceIssues(entries: readonly BlogInventoryEntry[]): string[] {
  const positions = new Map<string, number[]>();

  entries.forEach((entry, index) => {
    if (typeof entry.sourcePath !== 'string') return;
    positions.set(entry.sourcePath, [...(positions.get(entry.sourcePath) ?? []), index]);
  });

  return [...positions.entries()]
    .filter(([, indexes]) => indexes.length > 1)
    .map(([sourcePath, indexes]) => `duplicate source "${sourcePath}" at entries ${indexes.join(', ')}`);
}

/** Collects the reviewed targets the inventory plans, reporting every defect. */
function readTargets(
  entries: readonly BlogInventoryEntry[],
  issues: string[],
): Map<string, TargetDraft> {
  const targets = new Map<string, TargetDraft>();

  entries.forEach((entry, index) => {
    // An unreviewed, archived, removed or unrecognised decision never routes.
    // Failing closed keeps unreviewed writing off the site.
    if (!PROJECTED_DISPOSITIONS.includes(entry.disposition)) return;
    if (!PROJECTED_EDITORIAL_STATUSES.includes(entry.editorialStatus)) return;

    const label = `entry ${index} (${entry.sourcePath})`;

    if (typeof entry.targetUrl !== 'string') {
      issues.push(`${label}: disposition ${JSON.stringify(entry.disposition)} requires a targetUrl`);
      return;
    }

    const { target, issues: targetIssues } = readTarget(entry.targetUrl, entry.language);
    for (const issue of targetIssues) issues.push(`${label}: ${issue}`);
    if (!target) return;

    // Only meaningful once the target slug is known, so it is reported last.
    const keyDisagrees = entry.translationKey !== null && entry.translationKey !== target.slug;
    if (keyDisagrees) {
      issues.push(
        `${label}: translationKey ${JSON.stringify(entry.translationKey)} `
          + `does not match target slug ${JSON.stringify(target.slug)}`,
      );
    }

    // A defective entry never becomes a route, so its target is not recorded.
    if (targetIssues.length > 0 || keyDisagrees) return;

    const pathname = getBlogRoute(target.locale, target.slug);
    const draft = targets.get(pathname) ?? {
      locale: target.locale,
      slug: target.slug,
      pathname,
      sources: [],
      keepSources: [],
    };

    draft.sources.push(entry.sourcePath);
    if (entry.disposition === 'keep') draft.keepSources.push(entry.sourcePath);
    targets.set(pathname, draft);
  });

  return targets;
}

/** Two primary sources for one route is an editorial decision, not a build guess. */
function duplicateKeepIssues(targets: Map<string, TargetDraft>): string[] {
  return [...targets.values()]
    .filter(draft => draft.keepSources.length > 1)
    .sort((left, right) => compareCodePoints(left.pathname, right.pathname))
    .map((draft) => {
      const sources = [...draft.keepSources]
        .sort(compareCodePoints)
        .map(source => `"${source}"`)
        .join(', ');

      return `duplicate keep target "${draft.pathname}" from sources ${sources}`;
    });
}

/** Attaches each publishable document to the one target it belongs to. */
function readDocuments<Doc extends BlogDocument>(
  documents: readonly Doc[],
  targets: Map<string, TargetDraft>,
  issues: string[],
): Map<string, Doc> {
  const byPathname = new Map<string, Doc>();

  documents.forEach((doc, index) => {
    const label = `document ${index} (${doc.id})`;

    // An unreadable id leaves nothing else to check against.
    const parsed = parseStoredBlogId(doc.id);
    if (!parsed) {
      issues.push(
        `${label}: id must be "<slug>", "en/<slug>" or "ko/<slug>" followed by one of `
          + BLOG_CONTENT_EXTENSIONS.map(extension => `.${extension}`).join(', '),
      );
      return;
    }

    const defects: string[] = [];

    const slugIssue = blogSlugIssue(parsed.slug);
    if (slugIssue) defects.push(slugIssue);

    const { lang } = doc.data;
    if (lang !== undefined && !isBlogLocale(lang)) {
      // A language that is not a locale has nothing to compare the storage
      // prefix to, so the mismatch check below is deliberately skipped.
      defects.push(`lang ${JSON.stringify(lang)} must be one of ${BLOG_LOCALES.join(', ')}`);
    } else if (parsed.prefix && lang !== undefined && lang !== parsed.prefix) {
      defects.push(
        `lang ${JSON.stringify(lang)} does not match stored locale `
          + `${JSON.stringify(parsed.prefix)}`,
      );
    }

    const { translationKey } = doc.data;
    if (
      !slugIssue
      && translationKey !== undefined
      && translationKey !== null
      && translationKey !== parsed.slug
    ) {
      defects.push(
        `translationKey ${JSON.stringify(translationKey)} `
          + `does not match slug ${JSON.stringify(parsed.slug)}`,
      );
    }

    if (defects.length > 0) {
      for (const defect of defects) issues.push(`${label}: ${defect}`);
      return;
    }

    const locale = parsed.prefix ?? (isBlogLocale(lang) ? lang : 'en');

    // A draft is not a route, so it is neither attached nor required to have a
    // reviewed target yet.
    if (doc.data.draft === true) return;

    const pathname = getBlogRoute(locale, parsed.slug);
    if (!targets.has(pathname)) {
      issues.push(`${label}: no reviewed inventory target for ${pathname}`);
      return;
    }

    const existing = byPathname.get(pathname);
    if (existing) {
      issues.push(`duplicate document for ${pathname}: "${existing.id}", "${doc.id}"`);
      return;
    }

    byPathname.set(pathname, doc);
  });

  return byPathname;
}

/**
 * Two pairs per topic.
 *
 * `published` holds only the locales that have an attached publishable
 * document, because an alternate must address a page that will exist: a
 * planned-but-unwritten or still-draft translation would otherwise be
 * advertised as a dead `hreflang`. `planned` holds every locale the reviewed
 * inventory intends, which is what Task 6 plans against.
 */
function readPairs(
  targets: Map<string, TargetDraft>,
  publishable: Map<string, unknown>,
): {
  published: Map<string, BlogTranslationPair<BlogRouteTarget>>;
  planned: Map<string, BlogTranslationPair<BlogRouteTarget>>;
} {
  const published = new Map<string, BlogTranslationPair<BlogRouteTarget>>();
  const planned = new Map<string, BlogTranslationPair<BlogRouteTarget>>();

  for (const draft of targets.values()) {
    const target: BlogRouteTarget = {
      locale: draft.locale,
      slug: draft.slug,
      pathname: draft.pathname,
    };

    const plannedPair = planned.get(draft.slug) ?? { translationKey: draft.slug, slug: draft.slug };
    plannedPair[draft.locale] = target;
    planned.set(draft.slug, plannedPair);

    const publishedPair = published.get(draft.slug)
      ?? { translationKey: draft.slug, slug: draft.slug };
    if (publishable.has(draft.pathname)) publishedPair[draft.locale] = target;
    published.set(draft.slug, publishedPair);
  }

  return { published, planned };
}

/**
 * Every route the reviewed inventory plans, split by locale and ordered by slug.
 *
 * @throws {BlogRouteError} listing every collision and every malformed target
 * or document, so one run reports the whole repair list
 */
export function projectBlogRoutes<Doc extends BlogDocument>(
  input: BlogRouteProjectionInput<Doc>,
): BlogRouteProjection<Doc> {
  const entries = input.entries ?? [];
  const entryIssues: string[] = [];
  const documentIssues: string[] = [];

  const targets = readTargets(entries, entryIssues);
  const documents = readDocuments(input.documents ?? [], targets, documentIssues);

  const issues = [
    ...entryIssues,
    ...duplicateSourceIssues(entries),
    ...duplicateKeepIssues(targets),
    ...documentIssues,
  ];
  if (issues.length > 0) throw new BlogRouteError(issues);

  const pairs = readPairs(targets, documents);
  const routes = [...targets.values()]
    .sort((left, right) => compareCodePoints(left.slug, right.slug))
    .map(draft => ({
      locale: draft.locale,
      slug: draft.slug,
      pathname: draft.pathname,
      translationKey: draft.slug,
      sources: [...draft.sources].sort(compareCodePoints),
      document: documents.get(draft.pathname) ?? null,
      pair: pairs.published.get(draft.slug)!,
      plannedPair: pairs.planned.get(draft.slug)!,
    }));

  return {
    en: routes.filter(route => route.locale === 'en'),
    ko: routes.filter(route => route.locale === 'ko'),
  };
}

/** Every English route, at `/<slug>/`. */
export function projectEnglishRoutes<Doc extends BlogDocument>(
  input: BlogRouteProjectionInput<Doc>,
): BlogRoute<Doc>[] {
  return projectBlogRoutes(input).en;
}

/** Every Korean route, at `/ko/<slug>/`. */
export function projectKoreanRoutes<Doc extends BlogDocument>(
  input: BlogRouteProjectionInput<Doc>,
): BlogRoute<Doc>[] {
  return projectBlogRoutes(input).ko;
}
