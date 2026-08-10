import { describe, expect, it } from 'vitest';
import { buildArticleToc, shouldShowArticleToc } from '../articleToc';

describe('article table of contents', () => {
  it('groups h3 headings under the preceding h2 and ignores deeper or orphan headings', () => {
    const items = buildArticleToc([
      { depth: 3, slug: 'orphan', text: 'Orphan' },
      { depth: 2, slug: 'start', text: 'Start' },
      { depth: 3, slug: 'detail', text: 'Detail' },
      { depth: 4, slug: 'deep', text: 'Deep' },
    ]);

    expect(items).toEqual([
      { slug: 'start', text: 'Start', children: [{ slug: 'detail', text: 'Detail' }] },
    ]);
  });

  it('activates only at four h2 headings', () => {
    const make = (count: number) => Array.from({ length: count }, (_, index) => ({
      slug: `section-${index}`,
      text: `Section ${index}`,
      children: [],
    }));

    expect(shouldShowArticleToc(make(3))).toBe(false);
    expect(shouldShowArticleToc(make(4))).toBe(true);
  });
});
