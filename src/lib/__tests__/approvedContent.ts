/**
 * The approved documents exactly as they are checked in, and the routes they
 * publish.
 *
 * Not a test file: it is shared by the projection checks and the rendered-output
 * boundary, and importing a `*.test.ts` from another test would run that suite a
 * second time.
 *
 * Expectations are derived from the content tree rather than written down as a
 * count, because a hardcoded count is only true on the day it is written: it
 * passes while the collection is empty, and it has to be edited again when the
 * six merge-only guides land. Reading the tree instead means the boundary says
 * "every approved document, and nothing else" at every stage of the migration.
 *
 * The id is spelled the way Astro spells a collection entry id — the path below
 * `src/content/blog`, extension included — so this helper exercises the same
 * parser the build does instead of a friendlier synthetic shape.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BlogDocument } from '@/lib/blogRoutes';
import { projectSiteRoutes, publishedRoutes, type PublishedRoute } from '@/lib/blogSite';
import { BLOG_CONTENT_EXTENSIONS } from '@/lib/blogTranslations';

const contentDirectory = fileURLToPath(new URL('../../content/blog', import.meta.url));

/** The frontmatter fields route projection reads. */
interface DocumentData {
  lang?: string;
  translationKey?: string | null;
  draft?: boolean;
}

/** Every content file below `src/content/blog`, ordered by path. */
function contentFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => (left.name < right.name ? -1 : 1))
    .flatMap((item) => {
      const path = join(directory, item.name);
      if (item.isDirectory()) return contentFiles(path);

      const extension = item.name.split('.').pop() ?? '';

      return BLOG_CONTENT_EXTENSIONS.includes(extension) ? [path] : [];
    });
}

/**
 * The three fields the route contract depends on, read literally.
 *
 * A missing frontmatter block or an unreadable `draft` value throws rather than
 * defaulting: a document whose publication state cannot be read must not be
 * quietly counted as publishable.
 */
function readDocumentData(path: string): DocumentData {
  const source = readFileSync(path, 'utf8');
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(source)?.[1];
  if (frontmatter === undefined) throw new Error(`${path} has no frontmatter block`);

  const fields = new Map<string, string>();
  for (const line of frontmatter.split(/\r?\n/u)) {
    const field = /^([a-zA-Z]+):[ \t]*(.*)$/u.exec(line);
    if (field) fields.set(field[1]!, field[2]!.trim());
  }

  const draft = fields.get('draft');
  if (draft !== undefined && draft !== 'true' && draft !== 'false') {
    throw new Error(`${path} declares an unreadable draft value ${JSON.stringify(draft)}`);
  }

  const translationKey = fields.get('translationKey');

  return {
    ...(fields.has('lang') ? { lang: fields.get('lang')! } : {}),
    ...(translationKey === undefined
      ? {}
      : { translationKey: translationKey === 'null' ? null : translationKey }),
    ...(draft === undefined ? {} : { draft: draft === 'true' }),
  };
}

/**
 * Whether the collection directory is simply not there.
 *
 * Absence is a legitimate stage of this migration, not a broken checkout: the
 * route and boundary code is committed before the approved articles are, and
 * that commit has to stay testable on its own. Only absence is absorbed — a
 * permission error, or a path that turns out to be a file, still throws, because
 * those are defects rather than "nothing has been copied yet".
 */
function isAbsent(directory: string): boolean {
  try {
    statSync(directory);

    return false;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'ENOENT') return true;

    throw error;
  }
}

/**
 * Every document below `directory`, id-spelled as Astro's content loader spells
 * it, or none at all when the collection has not been copied yet.
 *
 * Exported so the absent and populated states can both be proved against a
 * directory a test controls; the working tree only ever demonstrates the one it
 * is in.
 */
export function readApprovedDocuments(directory: string): BlogDocument[] {
  if (isAbsent(directory)) return [];

  return contentFiles(directory).map(path => ({
    id: relative(directory, path).split(sep).join('/'),
    data: readDocumentData(path),
  }));
}

/** Every checked-in document, id-spelled as Astro's content loader spells it. */
export const APPROVED_DOCUMENTS: readonly BlogDocument[] = readApprovedDocuments(contentDirectory);

const approvedProjection = projectSiteRoutes(APPROVED_DOCUMENTS);

/**
 * Every article route the approved documents actually publish, English first.
 *
 * A planned target with no document — the six merge-only guides — is absent, so
 * adding one later moves it into this list without any expectation being edited.
 */
export const APPROVED_ARTICLE_ROUTES: readonly PublishedRoute<BlogDocument>[] = [
  ...publishedRoutes(approvedProjection.en),
  ...publishedRoutes(approvedProjection.ko),
];
