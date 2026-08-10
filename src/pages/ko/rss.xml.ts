/**
 * 한국어 피드. `/ko/rss.xml`에 발행합니다.
 *
 * 영어 피드와 같은 규칙을 따릅니다. 실제로 렌더링된 한국어 글만 담고, 채널
 * 주소는 한국어 홈이며, 모든 항목 링크는 운영 도메인의 절대 URL입니다.
 */

import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { projectSiteRoutes, publishedRoutes } from '@/lib/blogSite';
import { BLOG_ORIGIN, KOREAN_ROUTE_PREFIX } from '@/lib/blogTranslations';
import { BLOG_TITLE } from '@/lib/publisher';

export const prerender = true;

const locale = 'ko' as const;

export async function GET() {
  const articles = publishedRoutes(projectSiteRoutes(await getCollection('blog'))[locale]).sort(
    (left, right) => right.document.data.date.getTime() - left.document.data.date.getTime(),
  );

  return rss({
    title: `${BLOG_TITLE} (한국어)`,
    description:
      'Restato Labs가 직접 만들고 운영한 빌드 파이프라인·배포·개발 도구 경험과, 직접 읽고 '
      + '확인한 1차 자료를 바탕으로 검토를 마친 소프트웨어 엔지니어링 글입니다.',
    // The Korean home, so the channel addresses the locale it serves. Item
    // links stay site-absolute, so this base path never leaks into them.
    site: `${BLOG_ORIGIN}/${KOREAN_ROUTE_PREFIX}/`,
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
