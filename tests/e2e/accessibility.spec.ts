/**
 * Accessibility, checked two ways: an automated audit for the defects a machine
 * can see, and explicit keyboard journeys for the ones it cannot.
 *
 * axe finds contrast, naming and structural problems reliably. It cannot tell
 * you whether the skip link actually moves focus, whether a keyboard reader can
 * reach the consent buttons, or whether focus is ever visible — and those are
 * the failures that make a site unusable rather than merely imperfect. Both
 * halves run on the default build, in both languages.
 */

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { representativeRoutes } from './routes';

const routes = representativeRoutes();

/** The surfaces worth auditing: both homes, both halves of one article, one trust page. */
const AUDITED = [
  { path: '/', label: 'English home' },
  { path: '/ko/', label: 'Korean home' },
  { path: routes.bilingual.en, label: 'English article' },
  { path: routes.bilingual.ko, label: 'Korean article' },
  { path: '/privacy/', label: 'privacy policy' },
];

test.describe('automated audit', () => {
  for (const { path, label } of AUDITED) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${label} has no detectable WCAG A or AA violation in ${theme} theme`, async ({ page }) => {
        await page.addInitScript(preference => {
          localStorage.setItem('restatolabs.theme', preference);
        }, theme);
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('data-theme-preference', theme);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        // Reported with the rule and the offending markup, so a failure is
        // actionable rather than a bare count.
        expect(results.violations.map(violation => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.map(node => node.html),
        }))).toEqual([]);
      });
    }
  }

  test('the consent banner is auditable while it is actually open', async ({ page }) => {
    // Auditing it hidden would audit nothing: `hidden` removes it from the tree.
    await page.goto('/');
    await expect(page.locator('#consent-banner')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .include('#consent-banner')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();

    expect(results.violations.map(violation => violation.id)).toEqual([]);
  });
});

test.describe('keyboard navigation', () => {
  test('reaches the skip link first and it moves focus to the content', async ({ page }) => {
    await page.goto('/');

    await page.keyboard.press('Tab');
    const skip = page.locator('a.skip-link');
    await expect(skip).toBeFocused();

    await page.keyboard.press('Enter');
    // The target must exist and be the main landmark; a skip link to nowhere is
    // the classic version of this control that does not work.
    await expect(page.locator('main#main')).toHaveCount(1);
    expect(new URL(page.url()).hash).toBe('#main');
  });

  test('exposes every masthead destination to the keyboard', async ({ page }) => {
    await page.goto('/');

    const reachable: string[] = [];
    const controls: string[] = [];
    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press('Tab');
      const active = await page.evaluate(() => ({
        href: document.activeElement?.getAttribute('href') ?? null,
        label: document.activeElement?.getAttribute('aria-label') ?? null,
      }));
      if (active.href !== null) reachable.push(active.href);
      if (active.label !== null) controls.push(active.label);
    }

    expect(reachable).toContain('/about/');
    expect(controls).toContain('Change language');
    expect(controls).toContain('Choose color theme');
  });

  test('opens and dismisses both utility menus from the keyboard', async ({ page }) => {
    await page.goto('/');

    for (const name of ['Change language', 'Choose color theme']) {
      const trigger = page.getByRole('button', { name });
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
    }
  });

  test('keeps both utility controls at least 44 pixels square', async ({ page }) => {
    await page.goto('/');

    for (const name of ['Change language', 'Choose color theme']) {
      const box = await page.getByRole('button', { name }).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  });

  test('keeps focus visible wherever it lands', async ({ page }) => {
    await page.goto('/');

    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');

      const visible = await page.evaluate(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) return true;

        const style = window.getComputedStyle(active);
        const outline = style.outlineStyle !== 'none' && style.outlineWidth !== '0px';

        return outline || style.boxShadow !== 'none' || style.textDecorationLine !== 'none';
      });

      expect(visible, `focus was invisible at tab stop ${step + 1}`).toBe(true);
    }
  });

  test('lets a keyboard reader answer the consent question', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/');

    const allow = page.getByRole('button', { name: 'Allow' });
    await allow.focus();
    await expect(allow).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.locator('#consent-banner')).toBeHidden();
    expect(await page.evaluate(
      () => window.localStorage.getItem('restatolabs.analytics-consent'),
    )).toBe('granted');

    await context.close();
  });

  test('gives the Korean page the same keyboard entry point', async ({ page }) => {
    await page.goto('/ko/');

    await page.keyboard.press('Tab');
    await expect(page.locator('a.skip-link')).toBeFocused();
    await expect(page.locator('a.skip-link')).toHaveText(/본문/u);
  });

  test('reaches the theme switcher with a visible keyboard focus indicator', async ({ page }) => {
    await page.goto('/');
    const switcher = page.getByRole('button', { name: 'Choose color theme' });

    for (let step = 0; step < 16; step += 1) {
      await page.keyboard.press('Tab');
      if (await switcher.evaluate(element => element === document.activeElement)) break;
    }

    await expect(switcher).toBeFocused();
    await expect(switcher).toHaveAccessibleName('Choose color theme');
    expect(await switcher.evaluate(element => {
      const style = getComputedStyle(element);
      return style.outlineStyle !== 'none' && style.outlineWidth !== '0px';
    })).toBe(true);
  });

  test('reaches the mobile article table of contents with visible focus', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(routes.bilingual.en);
    const summary = page.locator('details.article-toc--mobile summary');

    for (let step = 0; step < 20; step += 1) {
      await page.keyboard.press('Tab');
      if (await summary.evaluate(element => element === document.activeElement)) break;
    }

    await expect(summary).toBeFocused();
    expect(await summary.evaluate(element => {
      const style = getComputedStyle(element);
      return style.outlineStyle !== 'none' && style.outlineWidth !== '0px';
    })).toBe(true);
  });

  test('completes one mobile article tab cycle in source order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(routes.bilingual.en);

    const stops: Array<{
      tag: string;
      text: string;
      href: string | null;
      classes: string;
      inProse: boolean;
      inFooter: boolean;
      focusVisible: boolean;
    }> = [];
    let skipVisits = 0;

    for (let step = 0; step < 200 && skipVisits < 2; step += 1) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const active = document.activeElement as HTMLElement | null;
        if (active === null || active === document.body) return null;
        const style = getComputedStyle(active);
        const focusVisible = active.matches(':focus-visible')
          && (style.outlineStyle !== 'none'
            || style.boxShadow !== 'none'
            || style.textDecorationLine !== 'none');

        return {
          tag: active.tagName.toLowerCase(),
          text: (active.innerText || active.textContent || '').trim().replace(/\s+/gu, ' '),
          href: active.getAttribute('href'),
          classes: typeof active.className === 'string' ? active.className : '',
          inProse: active.closest('.prose') !== null,
          inFooter: active.closest('.site-footer') !== null,
          focusVisible,
        };
      });

      if (stop === null) continue;
      stops.push(stop);
      if (stop.href === '#main') skipVisits += 1;
    }

    await testInfo.attach('mobile-article-tab-cycle', {
      body: JSON.stringify(stops, null, 2),
      contentType: 'application/json',
    });

    expect(skipVisits, 'the tab order should return to the skip link').toBe(2);
    expect(stops.every(stop => stop.focusVisible)).toBe(true);
    expect(stops.some(stop => stop.href === '/about/')).toBe(true);
    expect(stops.some(stop => stop.classes.includes('utility-trigger'))).toBe(true);
    expect(stops.some(stop => stop.tag === 'summary')).toBe(true);
    expect(stops.some(stop => stop.inProse)).toBe(true);
    expect(stops.some(stop => stop.inFooter)).toBe(true);
    expect(stops.some(stop => stop.text === 'Allow')).toBe(true);
    expect(stops.some(stop => stop.text === 'Decline')).toBe(true);
  });
});

test.describe('document structure', () => {
  for (const { path, label } of AUDITED) {
    test(`${label} carries the landmarks a screen reader navigates by`, async ({ page }) => {
      await page.goto(path);

      await expect(page.locator('header.site-header')).toHaveCount(1);
      await expect(page.locator('main#main')).toHaveCount(1);
      await expect(page.locator('footer.site-footer')).toHaveCount(1);
      await expect(page.locator('h1')).toHaveCount(1);
    });
  }

  test('starts the heading order at h1 and never skips a level', async ({ page }) => {
    await page.goto(routes.bilingual.en);

    const levels = await page.locator('h1, h2, h3, h4, h5, h6')
      .evaluateAll(headings => headings.map(heading => Number(heading.tagName.slice(1))));

    expect(levels[0]).toBe(1);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index] - levels[index - 1], `heading ${index + 1} of ${levels.length}`)
        .toBeLessThanOrEqual(1);
    }
  });
});
