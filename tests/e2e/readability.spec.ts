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

test('uses the wide home shell without stretching the overview', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  const shellWidth = await page.locator('main .shell').evaluate(element => element.getBoundingClientRect().width);
  const overviewWidth = await page.locator('.home-profile__copy').evaluate(element => element.getBoundingClientRect().width);

  expect(shellWidth).toBeGreaterThan(1100);
  expect(overviewWidth).toBeLessThanOrEqual(736);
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

test('selects and persists all three labelled theme modes', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Choose color theme' });

  await trigger.click();
  await expect(page.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');

  await page.getByRole('menuitemradio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'light');
  await trigger.click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'dark');
  await trigger.click();
  await page.getByRole('menuitemradio', { name: 'System' }).click();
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

  await page.getByRole('button', { name: 'Choose color theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Light' }).click();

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

  const trigger = page.getByRole('button', { name: 'Choose color theme' });
  await trigger.click();
  await page.getByRole('menuitemradio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'light');

  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('long article table of contents targets real headings in each language', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const path of [routes.bilingual.en, routes.bilingual.ko]) {
    await page.goto(path);

    const navigation = page.locator('.article-toc--desktop');
    await expect(navigation).toBeVisible();
    const targets = await navigation.locator('a[data-toc-link]').evaluateAll(links => links.map(link => {
      const href = link.getAttribute('href') ?? '';
      let id: string | null = null;

      try {
        id = href.startsWith('#') ? decodeURIComponent(href.slice(1)) : null;
      } catch {
        id = null;
      }

      const target = id === null ? null : document.getElementById(id);
      return { href, id, targetId: target?.id ?? null, targetName: target?.tagName ?? null };
    }));

    expect(targets.filter(target => target.targetName === 'H2').length).toBeGreaterThanOrEqual(4);
    expect(targets.every(target => (
      target.href.startsWith('#')
      && target.id !== null
      && target.targetId === target.id
    ))).toBe(true);
  }
});

test('mobile table of contents uses a native disclosure', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(routes.bilingual.en);

  await expect(page.locator('.article-toc--desktop')).toBeHidden();
  await expect(page.locator('details.article-toc--mobile')).toBeVisible();
});

test('marks the current article section without hiding static links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.bilingual.en);
  const target = page.locator('.prose h2').nth(1);
  const id = await target.getAttribute('id');

  if (id === null) throw new Error('the representative article has no second h2 id');
  await target.evaluate(element => {
    window.scrollTo({
      top: Math.max(0, element.getBoundingClientRect().top + window.scrollY - 48),
    });
  });

  const link = page.locator(
    `.article-toc--desktop a[href="#${encodeURIComponent(id)}"]`,
  );
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('aria-current', 'location');
});

test('uses editorial display type and technical body type', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.bilingual.en);
  const fonts = await page.evaluate(() => ({
    title: getComputedStyle(document.querySelector('.page-title')!).fontFamily,
    body: getComputedStyle(document.querySelector('.prose p')!).fontFamily,
    bodySize: Number.parseFloat(getComputedStyle(document.querySelector('.prose p')!).fontSize),
    bodyLineHeight: Number.parseFloat(getComputedStyle(document.querySelector('.prose p')!).lineHeight),
  }));

  expect(fonts.title).not.toBe(fonts.body);
  expect(fonts.bodySize).toBeGreaterThanOrEqual(18);
  expect(fonts.bodyLineHeight / fonts.bodySize).toBeGreaterThanOrEqual(1.75);
});

test('never creates page-level horizontal overflow', async ({ page }) => {
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(routes.bilingual.en);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);

    expect(overflow).toBeLessThanOrEqual(1);
  }
});

test('theme choice survives navigation without changing analytics consent', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Choose color theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Light' }).click();
  const preference = await page.locator('html').getAttribute('data-theme-preference');

  expect(preference).toBe('light');
  await page.goto('/ko/');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', preference!);
  expect(await page.evaluate(() => localStorage.getItem('restatolabs.analytics-consent'))).toBeNull();
  expect(await page.locator('html').getAttribute('data-analytics-consent')).toBeNull();
});

test('reflows at 200 percent without page-level horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 900 });
  await page.goto(routes.bilingual.ko);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });

  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
});

test('keeps static table of contents links when JavaScript is unavailable', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  await page.goto(routes.bilingual.en);

  const targets = await page.locator('.article-toc--desktop a[data-toc-link]')
    .evaluateAll(elements => elements.map(element => {
      const href = element.getAttribute('href') ?? '';
      let id: string | null = null;

      try {
        id = href.startsWith('#') ? decodeURIComponent(href.slice(1)) : null;
      } catch {
        id = null;
      }

      return {
        href,
        targetName: id === null ? null : document.getElementById(id)?.tagName ?? null,
      };
    }));

  expect(targets.filter(target => target.targetName === 'H2').length).toBeGreaterThanOrEqual(4);
  expect(targets.every(target => target.href.startsWith('#') && target.targetName !== null)).toBe(true);

  await context.close();
});

test('switches long-article navigation at the 64rem rail breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 1023, height: 900 });
  await page.goto(routes.bilingual.en);
  await expect(page.locator('.article-toc--mobile')).toBeVisible();
  await expect(page.locator('.article-toc--desktop')).toBeHidden();

  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(page.locator('.article-toc--mobile')).toBeHidden();
  await expect(page.locator('.article-toc--desktop')).toBeVisible();
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
});
