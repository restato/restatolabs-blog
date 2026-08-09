import { expect, test } from '@playwright/test';
import { representativeRoutes } from './routes';

const routes = representativeRoutes();

test('uses locale-aware readable measures on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const [path, maximum] of [[routes.bilingual.en, 736], [routes.bilingual.ko, 672]] as const) {
    await page.goto(path);
    const width = await page.locator('.prose').evaluate(element => element.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(maximum - 32);
    expect(width).toBeLessThanOrEqual(maximum + 1);
  }
});

test('uses the wide home shell without stretching prose', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  const shellWidth = await page.locator('main .shell').evaluate(element => element.getBoundingClientRect().width);
  const proseWidth = await page.locator('main .prose').first().evaluate(element => element.getBoundingClientRect().width);

  expect(shellWidth).toBeGreaterThan(1100);
  expect(proseWidth).toBeLessThanOrEqual(736);
});

test('uses two readable home card columns at tablet and three at wide desktop', async ({ page }) => {
  for (const { width, expectedColumns } of [
    { width: 1000, expectedColumns: 2 },
    { width: 1440, expectedColumns: 3 },
  ]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');

    const cards = page.locator('.card-grid > .card');
    expect(await cards.count()).toBeGreaterThanOrEqual(3);
    expect(await page.locator('.card-grid > a').count()).toBe(0);

    const columns = await cards.evaluateAll(elements => new Set(
      elements.map(element => Math.round(element.getBoundingClientRect().left)),
    ).size);

    expect(columns).toBe(expectedColumns);
  }
});

test('keeps Korean prose within its locale reading measure on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.bilingual.ko);

  const width = await page.locator('.prose').evaluate(element => element.getBoundingClientRect().width);

  expect(width).toBeGreaterThan(640);
  expect(width).toBeLessThanOrEqual(672);
});

test('restores an explicit dark preference before the page is interactive', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('restatolabs.theme', 'dark'));
  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'dark');
});

test('cycles and persists all three labelled theme modes', async ({ page }) => {
  await page.goto('/');
  const switcher = page.getByRole('button', { name: /theme|테마/iu });

  await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'light');
  await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'dark');
  await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');

  expect(await page.evaluate(() => localStorage.getItem('restatolabs.theme'))).toBe('system');
});

test('reports a resolved theme when a reader changes the preference', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    document.addEventListener('themechange', event => {
      (window as typeof window & { lastThemeChange?: unknown }).lastThemeChange = (
        event as CustomEvent
      ).detail;
    }, { once: true });
  });

  await page.getByRole('button', { name: /theme|테마/iu }).click();

  await expect.poll(() => page.evaluate(() => (
    window as typeof window & { lastThemeChange?: unknown }
  ).lastThemeChange)).toEqual({ preference: 'light', resolved: 'light' });
});

test('follows system colour changes only while the system preference is active', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  const switcher = page.getByRole('button', { name: /theme|테마/iu });
  await switcher.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'light');
  await expect(switcher).toHaveAccessibleName(/theme: light/iu);

  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
