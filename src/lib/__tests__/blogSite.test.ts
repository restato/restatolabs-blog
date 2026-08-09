/**
 * What the article routes and listings are allowed to build from: the tracked
 * migration inventory, and the documents actually copied so far.
 *
 * The date helpers are checked here too, because they belong to the same
 * article surface: a visible date that disagrees with its `datetime` attribute
 * is the same class of inconsistency as a route built without content.
 */

import { describe, expect, it } from 'vitest';
import { INVENTORY_ENTRIES, projectSiteRoutes, publishedRoutes } from '@/lib/blogSite';
import { formatArticleDate, toDateAttribute } from '@/lib/format';
import type { BlogDocument } from '@/lib/blogRoutes';
import { APPROVED_ARTICLE_ROUTES, APPROVED_DOCUMENTS } from './approvedContent';

const projection = projectSiteRoutes([]);

describe('site route projection', () => {
  it('reads the tracked inventory', () => {
    expect(INVENTORY_ENTRIES.length).toBeGreaterThan(0);
    expect(INVENTORY_ENTRIES.every(entry => typeof entry.sourcePath === 'string')).toBe(true);
  });

  it('projects the tracked inventory without a contract violation', () => {
    expect(projection.en.length).toBeGreaterThan(0);
    expect(projection.ko.length).toBeGreaterThan(0);
  });

  it('publishes English at the root and Korean below /ko/', () => {
    expect(projection.en.filter(route => !/^\/[a-z0-9-]+\/$/u.test(route.pathname))).toEqual([]);
    expect(projection.ko.filter(route => !/^\/ko\/[a-z0-9-]+\/$/u.test(route.pathname))).toEqual([]);
  });

  it('builds nothing for a target whose article has not been copied', () => {
    expect(publishedRoutes(projection.en)).toEqual([]);
    expect(publishedRoutes(projection.ko)).toEqual([]);
    expect(projection.en.every(route => route.document === null)).toBe(true);
  });

  it('publishes only the route the copied document belongs to', () => {
    const target = projection.en[0]!;
    const document: BlogDocument = { id: `en/${target.slug}.mdx`, data: { draft: false } };

    const published = publishedRoutes(projectSiteRoutes([document]).en);

    expect(published.map(route => route.pathname)).toEqual([target.pathname]);
    expect(published[0]?.document).toBe(document);
  });

  it('never publishes a draft, even at a reviewed target', () => {
    const target = projection.en[0]!;
    const draft: BlogDocument = { id: `en/${target.slug}.mdx`, data: { draft: true } };

    expect(publishedRoutes(projectSiteRoutes([draft]).en)).toEqual([]);
  });

  it('advertises no translation until the translation itself is published', () => {
    const target = projection.en.find(route => route.plannedPair.ko !== undefined);
    // The inventory is expected to plan bilingual topics; if it stops doing so,
    // this assumption is worth failing on rather than skipping silently.
    expect(target).toBeDefined();

    const document: BlogDocument = { id: `en/${target!.slug}.mdx`, data: { draft: false } };
    const published = publishedRoutes(projectSiteRoutes([document]).en)[0]!;

    expect(published.pair.en).toBeDefined();
    expect(published.pair.ko).toBeUndefined();
  });
});

/**
 * The same projection, run against the documents this repository really holds.
 *
 * The suite above proves the rules on documents a test invented; these prove
 * the rules survive contact with the ids Astro actually reports, which is the
 * assumption the first real content build found to be wrong.
 */
describe('the approved content checked in today', () => {
  it('attaches every publishable approved document to a reviewed target', () => {
    const publishable = APPROVED_DOCUMENTS.filter(document => document.data.draft !== true);

    expect(APPROVED_ARTICLE_ROUTES).toHaveLength(publishable.length);
    expect(APPROVED_ARTICLE_ROUTES.every(route => route.document !== null)).toBe(true);
  });

  it('publishes each approved document at the route its stored id spells', () => {
    const offenders = APPROVED_ARTICLE_ROUTES
      .filter((route) => {
        const expected = route.locale === 'ko' ? `/ko/${route.slug}/` : `/${route.slug}/`;

        return route.pathname !== expected
          || !route.document.id.startsWith(`${route.locale}/`)
          || !route.document.id.startsWith(`${route.locale}/${route.slug}.`);
      })
      .map(route => route.document.id);

    expect(offenders).toEqual([]);
  });

  it('advertises a translation only where the other locale is published too', () => {
    const published = new Set(APPROVED_ARTICLE_ROUTES.map(route => route.pathname));
    const offenders = APPROVED_ARTICLE_ROUTES
      .filter(route =>
        (route.pair.en !== undefined) !== published.has(`/${route.slug}/`)
        || (route.pair.ko !== undefined) !== published.has(`/ko/${route.slug}/`))
      .map(route => route.pathname);

    expect(offenders).toEqual([]);
  });
});

describe('article dates', () => {
  it('shows the same UTC day it puts in the datetime attribute', () => {
    const date = new Date('2026-08-09T23:30:00Z');

    expect(toDateAttribute(date)).toBe('2026-08-09');
    expect(formatArticleDate(date, 'en')).toBe('9 August 2026');
    expect(formatArticleDate(date, 'ko')).toBe('2026년 8월 9일');
  });
});
