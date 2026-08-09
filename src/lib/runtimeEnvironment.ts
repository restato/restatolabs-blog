/**
 * Whether this build is the production surface, and what measurement it may
 * therefore configure.
 *
 * Everything here is a pure function of an environment record. Nothing reads
 * `import.meta.env` itself, so the rules can be exercised against every
 * environment a deployment might present rather than only the one the test
 * process happens to have.
 *
 * The disposition is fail-closed throughout, and deliberately unforgiving:
 *
 *   - a value must be a string, spelled exactly. `" production"` is not
 *     `"production"`, and it is refused rather than trimmed — trimming would
 *     publish a configuration nobody wrote, and a value that is only correct
 *     after repair is a value nobody reviewed.
 *   - the origin must be exactly {@link BLOG_ORIGIN}. A preview host, the old
 *     origin, a loopback address and a look-alike domain are all rejected, so a
 *     preview deployment that declares its real origin disables itself.
 *   - a measurement ID must match the GA4 shape. An ID is never invented,
 *     defaulted or partially accepted; the absence of one means no analytics.
 *
 * These are necessary conditions for *configuring* analytics, not permission to
 * run it. Whether a visitor has allowed measurement is a separate question,
 * answered at runtime by the consent state `ConsentBanner.astro` owns.
 */

import { BLOG_ORIGIN } from './blogTranslations';

/** An environment record, as `import.meta.env` or a deployment presents one. */
export type EnvironmentRecord = Readonly<Record<string, unknown>>;

/** The three surfaces this project deploys, named exactly. */
export const SITE_ENVIRONMENTS = ['production', 'preview', 'development'] as const;

export type SiteEnvironment = (typeof SITE_ENVIRONMENTS)[number];

/**
 * A GA4 measurement ID: `G-` and an uppercase alphanumeric run.
 *
 * Google issues ten characters today. The bound is a little wider so a valid ID
 * is not rejected if that changes, and a great deal narrower than "starts with
 * G-": `UA-…`, `GTM-…`, a lowercase spelling, an empty tail and a comma-joined
 * pair are all refused.
 */
export const GA4_MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,16}$/u;

/** What a configured analytics surface knows. */
export interface AnalyticsConfig {
  measurementId: string;
}

/**
 * The endpoint the Google tag is fetched from, stated once so the privacy
 * disclosure and the loader cannot describe different destinations.
 */
export const GOOGLE_TAG_ORIGIN = 'https://www.googletagmanager.com';

/** The script the loader appends once measurement has been allowed. */
export function googleTagUrl(measurementId: string): string {
  return `${GOOGLE_TAG_ORIGIN}/gtag/js?id=${encodeURIComponent(measurementId)}`;
}

/**
 * An environment value, only when it is a string spelled exactly as given.
 *
 * A value carrying surrounding whitespace is returned as-is rather than
 * repaired, so the caller's own exact comparison rejects it.
 */
export function readEnvValue(env: EnvironmentRecord, key: string): string | null {
  const value = env[key];

  return typeof value === 'string' ? value : null;
}

/**
 * The surface this build is for, or null when the name is missing or is not one
 * of the three this project deploys.
 */
export function getSiteEnvironment(env: EnvironmentRecord): SiteEnvironment | null {
  const value = readEnvValue(env, 'PUBLIC_SITE_ENV');

  return SITE_ENVIRONMENTS.find(candidate => candidate === value) ?? null;
}

/**
 * The canonical origin this build serves from, or null when it is not exactly
 * the production one.
 *
 * `PUBLIC_SITE_ORIGIN` wins over the supplied fallback, which is what lets a
 * preview deployment turn measurement off by telling the truth about where it
 * is served from. The parsing is the same discipline the sitemap uses:
 * `URL.origin` drops userinfo and normalises spelling, so credentials, a query,
 * a fragment and any path below the root are checked explicitly.
 *
 * @param fallback the origin the renderer knows, typically `Astro.site`
 */
export function resolveCanonicalOrigin(
  env: EnvironmentRecord,
  fallback?: URL | string,
): string | null {
  const declared = readEnvValue(env, 'PUBLIC_SITE_ORIGIN');
  const candidate = declared ?? (fallback === undefined ? null : fallback.toString());
  if (candidate === null) return null;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (url.username !== '' || url.password !== '') return null;
  if (url.search !== '' || url.hash !== '') return null;
  if (candidate.includes('?') || candidate.includes('#')) return null;
  if (url.pathname !== '/') return null;
  if (url.origin !== BLOG_ORIGIN) return null;

  // A spelling that does not round-trip — a stray space, a default port written
  // out, percent-encoding drift — is refused rather than normalised.
  if (candidate !== url.origin && candidate !== `${url.origin}/`) return null;

  return url.origin;
}

/**
 * Whether this build is the production surface: the production name *and* the
 * production origin. Both are required, so neither alone can switch a vendor on.
 */
export function isProductionSurface(env: EnvironmentRecord, origin?: URL | string): boolean {
  return getSiteEnvironment(env) === 'production' && resolveCanonicalOrigin(env, origin) !== null;
}

/**
 * The analytics configuration this build may use, or null.
 *
 * Null is the default and the safe answer: an unconfigured checkout, every
 * preview, every development run, and any production build whose measurement ID
 * is missing or malformed all get it.
 */
export function getAnalyticsConfig(
  env: EnvironmentRecord,
  origin?: URL | string,
): AnalyticsConfig | null {
  if (!isProductionSurface(env, origin)) return null;

  const measurementId = readEnvValue(env, 'PUBLIC_GA_ID');
  if (measurementId === null || !GA4_MEASUREMENT_ID_PATTERN.test(measurementId)) return null;

  return { measurementId };
}

/** Whether this build has analytics configured at all, for conditional copy. */
export function isAnalyticsConfigured(env: EnvironmentRecord, origin?: URL | string): boolean {
  return getAnalyticsConfig(env, origin) !== null;
}

/**
 * The meta element a production deployment uses to name the commit it was built
 * from. Read by `scripts/verify-live.mjs`, rendered by `BaseLayout.astro`.
 */
export const DEPLOYMENT_COMMIT_META = 'restatolabs:deployment-commit';

/** A git commit: forty lowercase hex characters, and nothing else. */
export const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/u;

/**
 * The commit this deployment was built from, or null.
 *
 * Cloudflare Pages exposes no response header naming the commit it built, so a
 * live check cannot ask the platform what it deployed — the deployment has to
 * say so itself. `CF_PAGES_COMMIT_SHA` is the value Pages sets from the commit
 * it actually checked out, which makes it evidence rather than an assertion the
 * repository could fabricate. `PUBLIC_DEPLOYMENT_COMMIT` is the documented
 * equivalent for any other builder; Pages wins when both are set.
 *
 * Production only, and strict: a short, uppercase, padded, branch-named or
 * absent value renders no marker at all. Live verification then fails for want
 * of evidence, which is the right outcome — a marker that could be wrong is
 * worse than no marker, because it would certify the wrong deployment.
 *
 * A commit SHA of a public repository is not sensitive; nothing else from the
 * build environment is exposed.
 */
export function getDeploymentCommit(
  env: EnvironmentRecord,
  origin?: URL | string,
): string | null {
  if (!isProductionSurface(env, origin)) return null;

  const declared = readEnvValue(env, 'CF_PAGES_COMMIT_SHA')
    ?? readEnvValue(env, 'PUBLIC_DEPLOYMENT_COMMIT');

  return declared !== null && COMMIT_SHA_PATTERN.test(declared) ? declared : null;
}
