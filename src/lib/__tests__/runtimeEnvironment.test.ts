/**
 * The gate that decides whether this build is the production surface at all.
 *
 * Everything measurement-related hangs off it, so it is written to fail closed
 * in every direction: an unrecognised environment name, an origin that is not
 * exactly the production one, a measurement ID that is merely plausible, and a
 * value that is only right after trimming all disable analytics. Nothing here
 * repairs input — a repaired value is a value nobody reviewed.
 */

import { describe, expect, it } from 'vitest';
import { BLOG_ORIGIN } from '@/lib/blogTranslations';
import {
  GA4_MEASUREMENT_ID_PATTERN,
  getAnalyticsConfig,
  getSiteEnvironment,
  isProductionSurface,
  resolveCanonicalOrigin,
} from '@/lib/runtimeEnvironment';

/** A fully configured production environment; cases below spoil one field. */
const PRODUCTION = {
  PUBLIC_SITE_ENV: 'production',
  PUBLIC_SITE_ORIGIN: 'https://blog.restatolabs.com',
  PUBLIC_GA_ID: 'G-ABCD123456',
} as const;

function env(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...PRODUCTION, ...overrides };
}

describe('site environment', () => {
  it('reads only the three names this project deploys under', () => {
    expect(getSiteEnvironment({ PUBLIC_SITE_ENV: 'production' })).toBe('production');
    expect(getSiteEnvironment({ PUBLIC_SITE_ENV: 'preview' })).toBe('preview');
    expect(getSiteEnvironment({ PUBLIC_SITE_ENV: 'development' })).toBe('development');
  });

  it('refuses a name it does not know, however close it looks', () => {
    const unknown = [
      'Production', 'PRODUCTION', ' production', 'production ', 'production\n',
      'prod', 'prd', 'live', 'staging', '', ' ', 'true', '1',
    ];

    for (const value of unknown) {
      expect(getSiteEnvironment({ PUBLIC_SITE_ENV: value })).toBeNull();
    }
  });

  it('refuses a value that is missing or is not a string', () => {
    for (const value of [undefined, null, true, 1, {}, [], Symbol('production')]) {
      expect(getSiteEnvironment({ PUBLIC_SITE_ENV: value })).toBeNull();
    }

    expect(getSiteEnvironment({})).toBeNull();
  });
});

describe('canonical origin', () => {
  it('accepts only the one production origin', () => {
    expect(resolveCanonicalOrigin({ PUBLIC_SITE_ORIGIN: BLOG_ORIGIN })).toBe(BLOG_ORIGIN);
    expect(resolveCanonicalOrigin({ PUBLIC_SITE_ORIGIN: `${BLOG_ORIGIN}/` })).toBe(BLOG_ORIGIN);
  });

  it('refuses a preview host, the old origin, a loopback and a near miss', () => {
    const rejected = [
      'https://restatolabs-blog.pages.dev',
      'https://restato.github.io',
      'http://localhost:4321',
      'http://blog.restatolabs.com',
      'https://blog.restatolabs.com:8443',
      'https://www.blog.restatolabs.com',
      'https://blog.restatolabs.com.evil.test',
      'https://user:secret@blog.restatolabs.com',
      'https://blog.restatolabs.com/preview/',
      'https://blog.restatolabs.com/?utm=1',
      'https://blog.restatolabs.com/#top',
      ' https://blog.restatolabs.com',
      'blog.restatolabs.com',
      '',
    ];

    for (const value of rejected) {
      expect(resolveCanonicalOrigin({ PUBLIC_SITE_ORIGIN: value })).toBeNull();
    }
  });

  it('falls back to a supplied origin only when the environment names none', () => {
    expect(resolveCanonicalOrigin({}, BLOG_ORIGIN)).toBe(BLOG_ORIGIN);
    expect(resolveCanonicalOrigin({}, 'https://restatolabs-blog.pages.dev')).toBeNull();
    expect(resolveCanonicalOrigin({}, undefined)).toBeNull();

    // The environment wins, so a preview deployment can disable itself by
    // declaring the origin it is actually served from.
    expect(resolveCanonicalOrigin(
      { PUBLIC_SITE_ORIGIN: 'https://restatolabs-blog.pages.dev' },
      BLOG_ORIGIN,
    )).toBeNull();
  });

  it('accepts a URL object as the supplied fallback', () => {
    expect(resolveCanonicalOrigin({}, new URL(`${BLOG_ORIGIN}/`))).toBe(BLOG_ORIGIN);
  });
});

describe('production surface', () => {
  it('requires the production name and the production origin together', () => {
    expect(isProductionSurface(env())).toBe(true);
    expect(isProductionSurface(env({ PUBLIC_SITE_ENV: 'preview' }))).toBe(false);
    expect(isProductionSurface(env({ PUBLIC_SITE_ORIGIN: 'https://restatolabs-blog.pages.dev' })))
      .toBe(false);
    expect(isProductionSurface({})).toBe(false);
  });
});

describe('analytics configuration', () => {
  it('configures Google Analytics only when every condition holds', () => {
    expect(getAnalyticsConfig(env())).toEqual({ measurementId: 'G-ABCD123456' });
  });

  it('is disabled by default, which is what an unconfigured build gets', () => {
    expect(getAnalyticsConfig({})).toBeNull();
    expect(getAnalyticsConfig({ PUBLIC_SITE_ENV: 'development' })).toBeNull();
    expect(getAnalyticsConfig({ PUBLIC_SITE_ENV: 'preview', PUBLIC_GA_ID: 'G-ABCD123456' }))
      .toBeNull();
  });

  it('refuses a measurement ID that is merely plausible', () => {
    const rejected = [
      'UA-12345678-1', 'GTM-ABCD123', 'G-', 'G-abcd123456', 'g-ABCD123456',
      'G_ABCD123456', 'G-ABCD 123456', ' G-ABCD123456', 'G-ABCD123456 ',
      'G-ABCD123456\n', 'G-ABC', '', 'true', 'G-ABCD123456,G-EFGH789012',
    ];

    for (const value of rejected) {
      expect(getAnalyticsConfig(env({ PUBLIC_GA_ID: value }))).toBeNull();
    }
  });

  it('refuses a measurement ID that is not a string, and never invents one', () => {
    for (const value of [undefined, null, true, 123, {}, []]) {
      expect(getAnalyticsConfig(env({ PUBLIC_GA_ID: value }))).toBeNull();
    }

    const { PUBLIC_GA_ID: _omitted, ...withoutId } = env();
    expect(getAnalyticsConfig(withoutId)).toBeNull();
  });

  it('accepts the measurement ID shapes Google actually issues', () => {
    for (const value of ['G-ABCD123456', 'G-1234567890', 'G-XXXXXXXXXX', 'G-AB12']) {
      expect(GA4_MEASUREMENT_ID_PATTERN.test(value)).toBe(true);
      expect(getAnalyticsConfig(env({ PUBLIC_GA_ID: value }))).toEqual({ measurementId: value });
    }
  });

  it('honours a supplied origin that disagrees with production', () => {
    expect(getAnalyticsConfig(
      { PUBLIC_SITE_ENV: 'production', PUBLIC_GA_ID: 'G-ABCD123456' },
      'https://restatolabs-blog.pages.dev',
    )).toBeNull();

    expect(getAnalyticsConfig(
      { PUBLIC_SITE_ENV: 'production', PUBLIC_GA_ID: 'G-ABCD123456' },
      BLOG_ORIGIN,
    )).toEqual({ measurementId: 'G-ABCD123456' });
  });
});
