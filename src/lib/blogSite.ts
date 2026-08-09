/**
 * The bridge between the reviewed migration inventory and the pages that render
 * it.
 *
 * The inventory decides which routes exist; the content collection decides
 * which of them can actually be published. Keeping both decisions here means a
 * page never re-derives them, and never publishes a route the inventory did not
 * plan or a page whose article has not been copied yet.
 */

import inventoryDocument from '../../data/content-migration.json';
import {
  projectBlogRoutes,
  type BlogDocument,
  type BlogInventoryEntry,
  type BlogRoute,
  type BlogRouteProjection,
} from './blogRoutes';

/** Every reviewed disposition the migration inventory records. */
export const INVENTORY_ENTRIES = inventoryDocument.entries as readonly BlogInventoryEntry[];

/** A route whose article exists and is publishable. */
export type PublishedRoute<Doc extends BlogDocument> = BlogRoute<Doc> & { document: Doc };

/** Every planned route, English and Korean, for the documents copied so far. */
export function projectSiteRoutes<Doc extends BlogDocument>(
  documents: readonly Doc[],
): BlogRouteProjection<Doc> {
  return projectBlogRoutes({ entries: INVENTORY_ENTRIES, documents });
}

/**
 * Only the routes with an attached document.
 *
 * A planned target with no copied article is a decision, not a page: building
 * it would publish a thin placeholder at a URL the inventory promised real
 * writing for.
 */
export function publishedRoutes<Doc extends BlogDocument>(
  routes: readonly BlogRoute<Doc>[],
): PublishedRoute<Doc>[] {
  return routes.filter((route): route is PublishedRoute<Doc> => route.document !== null);
}
