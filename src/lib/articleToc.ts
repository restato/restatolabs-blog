export interface ArticleHeading {
  depth: number;
  slug: string;
  text: string;
}

export interface ArticleTocChild {
  slug: string;
  text: string;
}

export interface ArticleTocItem extends ArticleTocChild {
  children: ArticleTocChild[];
}

export const ARTICLE_TOC_MIN_H2 = 4;

export function buildArticleToc(
  headings: readonly ArticleHeading[],
): ArticleTocItem[] {
  const items: ArticleTocItem[] = [];

  for (const heading of headings) {
    if (heading.depth === 2) {
      items.push({ slug: heading.slug, text: heading.text, children: [] });
    } else if (heading.depth === 3 && items.length > 0) {
      items.at(-1)!.children.push({ slug: heading.slug, text: heading.text });
    }
  }

  return items;
}

export function shouldShowArticleToc(items: readonly ArticleTocItem[]): boolean {
  return items.length >= ARTICLE_TOC_MIN_H2;
}
