/**
 * The blog as a reader meets it, in a real browser, against the default build.
 *
 * "Default" is the point of most of this: the site ships with no analytics and
 * no advertising configured, and the strongest way to say so is to watch every
 * request a browser makes and find no vendor among them. A source-level check
 * cannot see a script that a script inserted.
 */

import { expect, test, type Request } from '@playwright/test';
import { representativeRoutes, VENDOR_HOSTS, VENDOR_TOKENS } from './routes';

const routes = representativeRoutes();

/** Records every request the page makes, so a vendor call cannot hide. */
function recordRequests(page: import('@playwright/test').Page): Request[] {
  const requests: Request[] = [];
  page.on('request', request => requests.push(request));

  return requests;
}

test.describe('the published site', () => {
  test('serves both homes with the right language and one heading', async ({ page }) => {
    for (const [path, lang] of [['/', 'en'], ['/ko/', 'ko']] as const) {
      await page.goto(path);

      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page).toHaveTitle(/Restato Labs/u);
    }
  });

  test('serves a bilingual article in both languages and links each to the other', async ({ page }) => {
    await page.goto(routes.bilingual.en);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('h1')).toHaveCount(1);

    const koreanLink = page.locator(`link[rel="alternate"][hreflang="ko"]`);
    await expect(koreanLink).toHaveCount(1);
    await expect(koreanLink).toHaveAttribute('href', new RegExp(`${routes.bilingual.slug}/$`, 'u'));

    await page.goto(routes.bilingual.ko);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    await expect(page.locator(`link[rel="alternate"][hreflang="en"]`)).toHaveCount(1);
  });

  test('advertises no Korean twin for an English-only article', async ({ page }) => {
    await page.goto(routes.englishOnly.en);

    // A dead hreflang is worse than none: it sends a reader to a 404.
    await expect(page.locator('link[rel="alternate"][hreflang="ko"]')).toHaveCount(0);
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);
  });

  test('loads no analytics or advertising, in markup or on the network', async ({ page }) => {
    const requests = recordRequests(page);

    for (const path of ['/', '/ko/', routes.bilingual.en, routes.bilingual.ko]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');

      const html = await page.content();
      expect(VENDOR_TOKENS.filter(token => html.includes(token))).toEqual([]);
      await expect(page.locator('ins.adsbygoogle')).toHaveCount(0);
      await expect(page.locator('[data-ad-placement]')).toHaveCount(0);
    }

    const vendorCalls = requests
      .map(request => new URL(request.url()).host)
      .filter(host => VENDOR_HOSTS.some(vendor => host === vendor || host.endsWith(`.${vendor}`)));

    expect(vendorCalls).toEqual([]);
  });

  test('defines no measurement globals when nothing is configured', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Read off the window by name rather than through a cast: the globals a
    // vendor would install are not declared anywhere, which is the point.
    const globals = await page.evaluate(() => ['gtag', 'dataLayer', 'adsbygoogle']
      .filter(name => name in window));

    expect(globals).toEqual([]);
  });

  test('resolves every internal link on the home pages', async ({ page, request }) => {
    for (const path of ['/', '/ko/']) {
      await page.goto(path);

      const hrefs = await page.locator('a[href^="/"]').evaluateAll(
        anchors => [...new Set(anchors.map(anchor => anchor.getAttribute('href') ?? ''))],
      );

      expect(hrefs.length).toBeGreaterThan(0);

      for (const href of hrefs) {
        const response = await request.get(href);
        expect(response.status(), `${path} -> ${href}`).toBe(200);
      }
    }
  });

  test('serves the discovery surfaces', async ({ request }) => {
    for (const path of ['/robots.txt', '/llms.txt', '/sitemap.xml', '/rss.xml', '/ko/rss.xml']) {
      const response = await request.get(path);

      expect(response.status(), path).toBe(200);
      expect((await response.text()).length, path).toBeGreaterThan(0);
    }

    expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:');
    expect(await (await request.get('/rss.xml')).text()).toContain('<rss');
  });

  test('carries no deployment marker in a build that is not production', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('meta[name="restatolabs:deployment-commit"]')).toHaveCount(0);
  });

  test('returns a real 404 for a route it does not publish', async ({ request }) => {
    const response = await request.get('/this-route-does-not-exist/');

    expect(response.status()).toBe(404);
  });
});

test.describe('analytics consent', () => {
  test('records a decision and stops asking, per browser context', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto('/');
    const banner = page.locator('#consent-banner');
    await expect(banner).toBeVisible();

    await page.getByRole('button', { name: 'Allow' }).click();
    await expect(banner).toBeHidden();

    expect(await page.evaluate(
      () => window.localStorage.getItem('restatolabs.analytics-consent'),
    )).toBe('granted');
    await expect(page.locator('html')).toHaveAttribute('data-analytics-consent', 'granted');

    // The decision survives a navigation, which is the whole point of storing it.
    await page.goto('/ko/');
    await expect(page.locator('#consent-banner')).toBeHidden();

    await context.close();
  });

  test('records a refusal just as durably', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto('/');
    await page.getByRole('button', { name: 'Decline' }).click();

    expect(await page.evaluate(
      () => window.localStorage.getItem('restatolabs.analytics-consent'),
    )).toBe('denied');

    await page.reload();
    await expect(page.locator('#consent-banner')).toBeHidden();

    await context.close();
  });

  test('asks a fresh visitor again, because the choice is per browser', async ({ browser }) => {
    // An isolated context proves the state lives in storage rather than in some
    // shared place a second reader would inherit.
    const first = await browser.newContext();
    const firstPage = await first.newPage();
    await firstPage.goto('/');
    await firstPage.getByRole('button', { name: 'Allow' }).click();
    await first.close();

    const second = await browser.newContext();
    const secondPage = await second.newPage();
    await secondPage.goto('/');

    await expect(secondPage.locator('#consent-banner')).toBeVisible();
    await second.close();
  });

  test('loads no measurement even after consent is granted, because none is configured', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const requests = recordRequests(page);

    await page.goto('/');
    await page.getByRole('button', { name: 'Allow' }).click();
    await page.goto(routes.bilingual.en);
    await page.waitForLoadState('networkidle');

    const vendorCalls = requests
      .map(request => new URL(request.url()).host)
      .filter(host => VENDOR_HOSTS.some(vendor => host === vendor || host.endsWith(`.${vendor}`)));

    expect(vendorCalls).toEqual([]);
    await context.close();
  });
});

test.describe('header utilities', () => {
  test('switches language through the matching icon menu', async ({ page }) => {
    await page.goto('/');

    const trigger = page.getByRole('button', { name: 'Change language' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('menuitemradio', { name: '한국어' })).toHaveAttribute('href', '/ko/');
    await expect(page.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
  });

  test('persists explicit themes and returns to system mode', async ({ page }) => {
    await page.goto('/');

    const trigger = page.getByRole('button', { name: 'Choose color theme' });
    await trigger.click();
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('restatolabs.theme'))).toBe('dark');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await trigger.click();
    await page.getByRole('menuitemradio', { name: 'System' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
    await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/u);
    expect(await page.evaluate(() => localStorage.getItem('restatolabs.theme'))).toBe('system');
  });
});
