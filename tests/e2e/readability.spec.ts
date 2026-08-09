import { expect, test } from '@playwright/test';
import { representativeRoutes } from './routes';

const routes = representativeRoutes();

test('keeps Korean prose within its locale reading measure on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.bilingual.ko);

  const width = await page.locator('.prose').evaluate(element => element.getBoundingClientRect().width);

  expect(width).toBeGreaterThan(640);
  expect(width).toBeLessThanOrEqual(672);
});
