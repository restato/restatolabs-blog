import { describe, expect, it } from 'vitest';
import {
  BLOG_ORIGIN,
  BlogRouteError,
  getBlogAlternates,
  getBlogRoute,
  getBlogUrl,
  getPublicBlogSlug,
  getStoredBlogLocale,
  isBlogSlug,
  parseStoredBlogId,
  type BlogTranslationPair,
} from '@/lib/blogTranslations';

/** A pair carries whatever the caller already has; presence is the only signal. */
function pair(overrides: Partial<BlogTranslationPair<string>> = {}): BlogTranslationPair<string> {
  return { translationKey: 'example', slug: 'example', ...overrides };
}

/** The reported issues, so a test asserts the reason rather than "it threw". */
function issuesFor(act: () => unknown): string[] {
  try {
    act();
  } catch (error) {
    if (error instanceof BlogRouteError) return error.issues;

    throw error;
  }

  return [];
}

describe('getBlogRoute', () => {
  it('serves English articles from the site root', () => {
    expect(getBlogRoute('en', 'example')).toBe('/example/');
  });

  it('serves Korean articles under the /ko/ prefix', () => {
    expect(getBlogRoute('ko', 'example')).toBe('/ko/example/');
  });

  it('keeps the old /blog/ segment out of both locales', () => {
    expect(getBlogRoute('en', 'example')).not.toContain('/blog/');
    expect(getBlogRoute('ko', 'example')).not.toContain('/blog/');
  });

  it.each([
    ['', 'blank'],
    ['   ', 'whitespace'],
    ['/', 'a bare separator'],
    ['/example/', 'a slash-wrapped slug'],
    ['nested/example', 'a nested path'],
    ['.', 'a dot segment'],
    ['..', 'a parent segment'],
    ['example?utm=1', 'a query'],
    ['example#top', 'a fragment'],
    ['example%2Fnested', 'an encoded separator'],
    ['%2e%2e', 'an encoded parent segment'],
    ['Example', 'an uppercase slug'],
    ['example_post', 'an underscore'],
    ['example post', 'an inner space'],
    ['-example', 'a leading hyphen'],
    ['example-', 'a trailing hyphen'],
    ['예제', 'a non-ASCII slug'],
  ])('rejects %j because it is %s', (slug) => {
    expect(isBlogSlug(slug)).toBe(false);
    expect(() => getBlogRoute('en', slug)).toThrow(BlogRouteError);
    expect(() => getBlogRoute('ko', slug)).toThrow(BlogRouteError);
  });

  it('rejects a non-string slug', () => {
    expect(isBlogSlug(undefined)).toBe(false);
    expect(() => getBlogRoute('en', 42 as unknown as string)).toThrow(BlogRouteError);
  });

  it('rejects a slug that smuggles in the Korean route prefix', () => {
    expect(issuesFor(() => getBlogRoute('en', 'ko'))).toEqual([
      'slug "ko" is reserved for the Korean route prefix',
    ]);
    expect(() => getBlogRoute('ko', 'ko')).toThrow(BlogRouteError);
    expect(() => getBlogRoute('en', 'ko/example')).toThrow(BlogRouteError);
  });

  it('names the offending slug so a caller can repair it', () => {
    expect(issuesFor(() => getBlogRoute('en', 'nested/example'))).toEqual([
      'slug "nested/example" must be lowercase kebab-case with no path separator, '
        + 'dot segment, query, fragment or percent-encoding',
    ]);
  });

  it('rejects an unknown locale', () => {
    expect(issuesFor(() => getBlogRoute('jp' as never, 'example'))).toEqual([
      'locale "jp" must be one of en, ko',
    ]);
  });
});

describe('getBlogUrl', () => {
  it('defaults to the only origin the new blog serves from', () => {
    expect(getBlogUrl('en', 'example')).toBe('https://blog.restatolabs.com/example/');
    expect(getBlogUrl('ko', 'example')).toBe('https://blog.restatolabs.com/ko/example/');
  });

  it('rejects any other origin', () => {
    expect(issuesFor(() => getBlogUrl('en', 'example', 'https://restato.github.io'))).toEqual([
      'site origin "https://restato.github.io" must be https://blog.restatolabs.com',
    ]);
  });

  it('rejects a relative site', () => {
    expect(() => getBlogUrl('en', 'example', '/example/')).toThrow(BlogRouteError);
  });

  it.each([
    ['https://user@blog.restatolabs.com/', 'site must carry no credentials'],
    ['https://user:pass@blog.restatolabs.com/', 'site must carry no credentials'],
    ['https://:pass@blog.restatolabs.com/', 'site must carry no credentials'],
    ['https://blog.restatolabs.com/?utm=1', 'site must carry no query or fragment'],
    ['https://blog.restatolabs.com/#top', 'site must carry no query or fragment'],
    ['https://blog.restatolabs.com/?', 'site must carry no query or fragment'],
    ['https://blog.restatolabs.com/#', 'site must carry no query or fragment'],
    ['https://blog.restatolabs.com/base/', 'site pathname "/base/" must be the origin root "/"'],
  ])('rejects the unusable site %j', (site, reason) => {
    expect(issuesFor(() => getBlogUrl('en', 'example', site))).toEqual([reason]);
  });

  it('never lets credentials reach an alternate URL', () => {
    const credentialled = 'https://user:pass@blog.restatolabs.com/';

    expect(() => getBlogUrl('ko', 'example', credentialled)).toThrow(BlogRouteError);
    expect(() => getBlogAlternates(pair({ en: 'x', ko: 'y' }), credentialled))
      .toThrow(BlogRouteError);
  });

  it('accepts the site with or without a trailing root slash', () => {
    expect(getBlogUrl('en', 'example', 'https://blog.restatolabs.com/'))
      .toBe('https://blog.restatolabs.com/example/');
    expect(getBlogUrl('en', 'example', new URL('https://blog.restatolabs.com')))
      .toBe('https://blog.restatolabs.com/example/');
  });
});

describe('getBlogAlternates', () => {
  it('emits reciprocal alternates and x-default for a complete pair', () => {
    expect(getBlogAlternates(pair({ en: 'en-doc', ko: 'ko-doc' }), BLOG_ORIGIN)).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/example/' },
      { lang: 'ko', url: 'https://blog.restatolabs.com/ko/example/' },
      { lang: 'x-default', url: 'https://blog.restatolabs.com/example/' },
    ]);
  });

  it('omits the missing locale and x-default for an English-only pair', () => {
    expect(getBlogAlternates(pair({ en: 'en-doc' }))).toEqual([
      { lang: 'en', url: 'https://blog.restatolabs.com/example/' },
    ]);
  });

  it('omits the missing locale and x-default for a Korean-only pair', () => {
    expect(getBlogAlternates(pair({ ko: 'ko-doc' }))).toEqual([
      { lang: 'ko', url: 'https://blog.restatolabs.com/ko/example/' },
    ]);
  });

  it('emits nothing when neither locale exists', () => {
    expect(getBlogAlternates(pair())).toEqual([]);
  });

  it('rejects a pair whose translation key disagrees with its route slug', () => {
    const inconsistent = pair({ translationKey: 'other-key', en: 'en-doc', ko: 'ko-doc' });

    expect(issuesFor(() => getBlogAlternates(inconsistent))).toEqual([
      'translation key "other-key" does not match route slug "example"',
    ]);
  });

  it('rejects a pair whose slug is not routable', () => {
    expect(() => getBlogAlternates(pair({ translationKey: 'a/b', slug: 'a/b', en: 'x' })))
      .toThrow(BlogRouteError);
  });

  it('rejects a foreign site origin', () => {
    expect(() => getBlogAlternates(pair({ en: 'x' }), 'https://example.com')).toThrow(BlogRouteError);
  });
});

describe('parseStoredBlogId', () => {
  it('drops the extension Astro keeps in a collection entry id', () => {
    expect(parseStoredBlogId('en/example.mdx')).toEqual({ prefix: 'en', slug: 'example' });
    expect(parseStoredBlogId('ko/example.mdx')).toEqual({ prefix: 'ko', slug: 'example' });
  });

  it('reads a root document as unprefixed', () => {
    expect(parseStoredBlogId('example.mdx')).toEqual({ prefix: null, slug: 'example' });
  });

  it('reads the .md Astro loads with no integration configured', () => {
    expect(parseStoredBlogId('en/example.md')).toEqual({ prefix: 'en', slug: 'example' });
    expect(parseStoredBlogId('example.md')).toEqual({ prefix: null, slug: 'example' });
  });

  it('refuses an id with no extension, because a collection id always carries one', () => {
    expect(parseStoredBlogId('en/example')).toBeNull();
    expect(parseStoredBlogId('ko/example')).toBeNull();
    expect(parseStoredBlogId('example')).toBeNull();
  });

  it.each([
    'en/example.markdown',
    'en/example.mdoc',
    'en/example.txt',
    'en/example.astro',
    'en/example.',
  ])('refuses the unsupported extension %j', (id) => {
    expect(parseStoredBlogId(id)).toBeNull();
  });

  it.each(['en/example.MDX', 'en/example.Md', 'EN/example.mdx'])(
    'refuses the uppercase spelling %j',
    (id) => {
      expect(parseStoredBlogId(id)).toBeNull();
    },
  );

  it.each([
    'en/nested/example.mdx',
    'jp/example.mdx',
    'en/example.mdx?draft=1',
    'en/example.mdx#top',
    '.mdx',
    'en/.mdx',
    '',
  ])('refuses the unreadable id %j', (id) => {
    expect(parseStoredBlogId(id)).toBeNull();
  });

  it('drops exactly one extension, so a double extension is left for the slug rule', () => {
    expect(parseStoredBlogId('en/example.mdx.mdx')).toEqual({
      prefix: 'en',
      slug: 'example.mdx',
    });
    expect(isBlogSlug('example.mdx')).toBe(false);
  });

  it('leaves a dot segment for the slug rule rather than repairing it', () => {
    expect(parseStoredBlogId('en/...mdx')).toEqual({ prefix: 'en', slug: '..' });
    expect(isBlogSlug('..')).toBe(false);
  });
});

describe('getStoredBlogLocale', () => {
  it('prefers the stored locale prefix', () => {
    expect(getStoredBlogLocale('ko/example.mdx', { lang: 'ko' })).toBe('ko');
    expect(getStoredBlogLocale('en/example.mdx')).toBe('en');
  });

  it('falls back to the declared language of a root document', () => {
    expect(getStoredBlogLocale('example.mdx', { lang: 'ko' })).toBe('ko');
  });

  it('treats an undeclared root document as English, because the root is English', () => {
    expect(getStoredBlogLocale('example.mdx')).toBe('en');
  });

  it('reports an unreadable id rather than guessing', () => {
    expect(getStoredBlogLocale('en/nested/example.mdx')).toBeNull();
    expect(getStoredBlogLocale('en/example')).toBeNull();
  });
});

describe('getPublicBlogSlug', () => {
  it('drops the storage locale prefix and the extension', () => {
    expect(getPublicBlogSlug('ko/example.mdx')).toBe('example');
    expect(getPublicBlogSlug('example.mdx')).toBe('example');
  });

  it('leaves an unreadable id untouched', () => {
    expect(getPublicBlogSlug('en/nested/example.mdx')).toBe('en/nested/example.mdx');
    expect(getPublicBlogSlug('en/example')).toBe('en/example');
  });
});
