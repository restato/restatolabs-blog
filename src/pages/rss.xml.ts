/**
 * The English feed, at `/rss.xml`.
 *
 * It is built from the same projection the English pages are, so a feed item
 * can only ever address a page that was actually rendered: a planned target
 * with no copied article, an unreviewed source and a draft are all absent from
 * `publishedRoutes`, and therefore absent here.
 *
 * `site` is the production origin rather than `Astro.site`, for the reason
 * `BaseLayout.astro` resolves canonicals the same way: a preview build must not
 * be able to publish preview URLs. Item links are site-absolute paths, which
 * `@astrojs/rss` resolves against that origin, so every `<link>` and `<guid>`
 * in the output is an absolute production URL.
 */

import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { projectSiteRoutes, publishedRoutes } from '@/lib/blogSite';
import { BLOG_ORIGIN } from '@/lib/blogTranslations';
import { BLOG_TITLE } from '@/lib/publisher';

export const prerender = true;

const locale = 'en' as const;

export async function GET() {
  const articles = publishedRoutes(projectSiteRoutes(await getCollection('blog'))[locale]).sort(
    (left, right) => right.document.data.date.getTime() - left.document.data.date.getTime(),
  );

  return rss({
    title: BLOG_TITLE,
    description:
      'Reviewed software engineering articles from Restato Labs, drawn from build pipelines, '
      + 'deployments and developer tooling we operate, and from primary sources we read and '
      + 'verify ourselves.',
    site: `${BLOG_ORIGIN}/`,
    trailingSlash: true,
    items: articles.map(route => ({
      title: route.document.data.title,
      description: route.document.data.description,
      pubDate: route.document.data.date,
      link: route.pathname,
      categories: [...route.document.data.tags],
    })),
  });
}
