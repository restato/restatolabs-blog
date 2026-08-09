/**
 * The advertising gate.
 *
 * Two properties matter more than the parsing detail. First, advertising is
 * disabled unless every field is present and well-formed — this repository has
 * no live AdSense account, no publisher ID and no slot IDs, so the honest default is
 * off and the numeric slots below are fixtures, not production values. Second,
 * advertising is independent of analytics: granting analytics consent must not
 * be readable as permission to serve ads, so nothing in this module consults it.
 */

import { describe, expect, it } from 'vitest';
import {
  AD_PLACEMENTS,
  ADSENSE_CLIENT_PATTERN,
  ADSENSE_SLOT_PATTERN,
  getAdSlotConfig,
  getArticleAdSlots,
  isAdvertisingEnabled,
} from '@/lib/adConfig';
import { BLOG_ORIGIN } from '@/lib/blogTranslations';

/** Fixture values only. No production publisher or slot ID exists to use. */
const ENABLED = {
  PUBLIC_SITE_ENV: 'production',
  PUBLIC_SITE_ORIGIN: 'https://blog.restatolabs.com',
  PUBLIC_ADSENSE_ENABLED: 'true',
  PUBLIC_ADSENSE_CLIENT: 'ca-pub-1234567890123456',
  PUBLIC_ADSENSE_SLOT_IN_BODY: '1234567890',
  PUBLIC_ADSENSE_SLOT_AFTER_BODY: '9876543210',
} as const;

function env(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...ENABLED, ...overrides };
}

describe('advertising placements', () => {
  it('declares exactly the two the article template may mount', () => {
    expect(AD_PLACEMENTS).toEqual(['in-body', 'after-body']);
  });
});

describe('advertising enablement', () => {
  it('is off unless the flag is exactly true', () => {
    // The literal from the plan's failing test, and every neighbour of it.
    expect(getAdSlotConfig({ PUBLIC_ADSENSE_ENABLED: 'false' }, 'in-body')).toBeNull();

    for (const value of ['false', 'False', 'TRUE', 'True', ' true', 'true ', 'true\n', '1', 'yes', 'on', '', ' ']) {
      expect(isAdvertisingEnabled(env({ PUBLIC_ADSENSE_ENABLED: value }))).toBe(false);
      expect(getAdSlotConfig(env({ PUBLIC_ADSENSE_ENABLED: value }), 'in-body')).toBeNull();
    }

    for (const value of [undefined, null, true, 1, {}]) {
      expect(isAdvertisingEnabled(env({ PUBLIC_ADSENSE_ENABLED: value }))).toBe(false);
    }

    expect(isAdvertisingEnabled(env())).toBe(true);
  });

  it('requires the production surface, exactly as analytics does', () => {
    expect(isAdvertisingEnabled(env({ PUBLIC_SITE_ENV: 'preview' }))).toBe(false);
    expect(isAdvertisingEnabled(env({ PUBLIC_SITE_ENV: 'development' }))).toBe(false);
    expect(isAdvertisingEnabled(env({ PUBLIC_SITE_ORIGIN: 'https://restatolabs-blog.pages.dev' })))
      .toBe(false);
  });

  it('needs no analytics consent, and reads none', () => {
    // Advertising consent is Google's supported CMP flow, not this site's
    // analytics switch. Enablement must not change with the analytics fields.
    expect(isAdvertisingEnabled(env({ PUBLIC_GA_ID: 'G-ABCD123456' }))).toBe(true);
    expect(isAdvertisingEnabled(env({ PUBLIC_GA_ID: undefined }))).toBe(true);
  });
});

describe('publisher client ID', () => {
  it('accepts only a strict ca-pub- publisher ID', () => {
    expect(ADSENSE_CLIENT_PATTERN.test('ca-pub-1234567890123456')).toBe(true);
    expect(getAdSlotConfig(env(), 'in-body')).toEqual({
      placement: 'in-body',
      client: 'ca-pub-1234567890123456',
      slot: '1234567890',
    });
  });

  it('refuses a publisher ID that is malformed, padded or invented', () => {
    const rejected = [
      'ca-pub-', 'ca-pub-123', 'ca-pub-12345678901234567', 'ca-pub-123456789012345',
      'pub-1234567890123456', 'CA-PUB-1234567890123456', 'ca-pub-12345678901234ab',
      ' ca-pub-1234567890123456', 'ca-pub-1234567890123456 ', 'ca-pub-1234567890123456\n',
      '', 'true',
    ];

    for (const value of rejected) {
      expect(getAdSlotConfig(env({ PUBLIC_ADSENSE_CLIENT: value }), 'in-body')).toBeNull();
    }

    for (const value of [undefined, null, 1234567890123456, {}]) {
      expect(getAdSlotConfig(env({ PUBLIC_ADSENSE_CLIENT: value }), 'in-body')).toBeNull();
    }
  });
});

describe('slot IDs', () => {
  it('resolves each placement from its own variable', () => {
    expect(getAdSlotConfig(env(), 'in-body')?.slot).toBe('1234567890');
    expect(getAdSlotConfig(env(), 'after-body')?.slot).toBe('9876543210');
  });

  it('refuses a slot that is not a non-empty run of digits', () => {
    const rejected = ['', ' ', '  1234567890', '1234567890 ', '12345678a0', '1234-567890', 'slot', 'null', '-1234567890', '1.234567890'];

    for (const value of rejected) {
      expect(ADSENSE_SLOT_PATTERN.test(value)).toBe(false);
      expect(getAdSlotConfig(env({ PUBLIC_ADSENSE_SLOT_IN_BODY: value }), 'in-body')).toBeNull();
    }

    for (const value of [undefined, null, 1234567890, {}]) {
      expect(getAdSlotConfig(env({ PUBLIC_ADSENSE_SLOT_IN_BODY: value }), 'in-body')).toBeNull();
    }
  });

  it('disables one placement without disabling the other', () => {
    // A half-configured account is a real state; it must degrade to one slot
    // rather than to an <ins> with no slot for AdSense to fill.
    const half = env({ PUBLIC_ADSENSE_SLOT_AFTER_BODY: '' });

    expect(getAdSlotConfig(half, 'in-body')?.slot).toBe('1234567890');
    expect(getAdSlotConfig(half, 'after-body')).toBeNull();
  });

  it('refuses a placement it does not define', () => {
    expect(getAdSlotConfig(env(), 'sidebar' as never)).toBeNull();
    expect(getAdSlotConfig(env(), '' as never)).toBeNull();
  });
});

describe('article slots', () => {
  it('offers nothing at all by default', () => {
    expect(getArticleAdSlots({})).toEqual([]);
    expect(getArticleAdSlots({ PUBLIC_ADSENSE_ENABLED: 'false' })).toEqual([]);
  });

  it('offers at most one unit per placement, in template order', () => {
    const slots = getArticleAdSlots(env());

    expect(slots.map(slot => slot.placement)).toEqual(['in-body', 'after-body']);
    expect(slots).toHaveLength(2);
    expect(new Set(slots.map(slot => slot.placement)).size).toBe(slots.length);
  });

  it('drops only the placement that is unconfigured', () => {
    expect(getArticleAdSlots(env({ PUBLIC_ADSENSE_SLOT_IN_BODY: '' })).map(s => s.placement))
      .toEqual(['after-body']);
  });

  it('falls back to the renderer origin only when the environment declares none', () => {
    // `PUBLIC_SITE_ORIGIN` wins when present, which is how a preview deployment
    // disables itself by telling the truth about where it is served from. The
    // fallback is what a build gets when it declares no origin of its own.
    const { PUBLIC_SITE_ORIGIN: _declared, ...undeclared } = env();

    expect(getArticleAdSlots(undeclared, 'https://restatolabs-blog.pages.dev')).toEqual([]);
    expect(getArticleAdSlots(undeclared, BLOG_ORIGIN)).toHaveLength(2);
    expect(getArticleAdSlots(undeclared)).toEqual([]);

    // And the declared origin is authoritative even against a production caller.
    expect(getArticleAdSlots(
      env({ PUBLIC_SITE_ORIGIN: 'https://restatolabs-blog.pages.dev' }),
      BLOG_ORIGIN,
    )).toEqual([]);
  });
});
