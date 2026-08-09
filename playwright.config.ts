import { defineConfig, devices } from '@playwright/test';

/**
 * Browser coverage for the site as a reader meets it.
 *
 * Everything runs against `astro preview` serving the repository's own `dist`,
 * on loopback. There is no external network dependence and no dependence on a
 * deployment: these specs describe the build this commit produces, so they are
 * meaningful on a pull request from a fork and on a machine with no
 * credentials. Live-deployment claims belong to `scripts/verify-live.mjs`,
 * which is a different question answered against a different origin.
 *
 * `npm run build` rather than a bare `astro build`, so the preview is served
 * from output that has already passed the release gate — a browser test against
 * bytes the gate would reject proves nothing worth knowing.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  // The suite is deterministic: no animation waits, no polling, no network.
  // A retry would hide a real race rather than absorb a flaky one.
  retries: 0,
  forbidOnly: true,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4321',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 5'] } },
  ],
  webServer: {
    command: 'npm run build && npx astro preview --host 127.0.0.1 --port 4321',
    url: 'http://127.0.0.1:4321/',
    // Never reuse. A server already on 4321 might be serving anything —
    // a stale build, another branch, a different project entirely — and the
    // suite would attach its evidence to bytes nobody vouched for.
    reuseExistingServer: false,
    timeout: 180_000,
    // The default, inert configuration: no site environment, no vendor IDs.
    // A spec asserting "no analytics is loaded" is only meaningful if the
    // server it talks to was started without any.
    env: {
      PUBLIC_SITE_ENV: 'development',
      PUBLIC_GA_ID: '',
      PUBLIC_ADSENSE_ENABLED: 'false',
      PUBLIC_ADSENSE_CLIENT: '',
    },
  },
});
