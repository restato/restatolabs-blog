/**
 * Whether this build may serve advertising, and with which units.
 *
 * Pure functions of an environment record, on the same fail-closed terms as
 * `runtimeEnvironment.ts`: production surface, exact values, no repair, nothing
 * invented. Advertising then needs three more things, all of which this
 * repository currently lacks:
 *
 *   - `PUBLIC_ADSENSE_ENABLED` spelled exactly `true`;
 *   - a publisher ID matching the `ca-pub-` shape AdSense issues;
 *   - a numeric slot ID for the placement being rendered.
 *
 * **This project has no live AdSense account, no publisher ID and no slot IDs.**
 * `.env.example` therefore ships `PUBLIC_ADSENSE_ENABLED=false` with the other
 * fields empty, and no `public/ads.txt` exists, because an `ads.txt` naming a
 * publisher we are not is a false claim to an advertising network. Enabling this
 * requires values from a live AdSense account in good standing and a supported consent
 * flow for advertising — Google's own CMP, not the control below.
 *
 * Nothing here reads the analytics consent state, and nothing may be added that
 * does. That control governs measurement only; treating it as advertising
 * permission would collect an ad consent the visitor never gave.
 */

import { isProductionSurface, readEnvValue, type EnvironmentRecord } from './runtimeEnvironment';

/** The two units an article may carry, in the order the template mounts them. */
export const AD_PLACEMENTS = ['in-body', 'after-body'] as const;

export type AdPlacement = (typeof AD_PLACEMENTS)[number];

/** The variable each placement takes its slot ID from. */
export const AD_SLOT_ENV_KEYS: Readonly<Record<AdPlacement, string>> = {
  'in-body': 'PUBLIC_ADSENSE_SLOT_IN_BODY',
  'after-body': 'PUBLIC_ADSENSE_SLOT_AFTER_BODY',
};

/**
 * An AdSense publisher ID: `ca-pub-` and exactly sixteen digits. Anything
 * shorter, longer, uppercased, padded or missing the prefix is refused.
 */
export const ADSENSE_CLIENT_PATTERN = /^ca-pub-\d{16}$/u;

/**
 * A slot ID: a non-empty run of digits and nothing else. A padded, signed,
 * decimal or alphanumeric value would render an `<ins>` AdSense cannot fill.
 */
export const ADSENSE_SLOT_PATTERN = /^\d{6,20}$/u;

/** The endpoint the AdSense loader is fetched from, stated once. */
export const ADSENSE_LOADER_ORIGIN = 'https://pagead2.googlesyndication.com';

/** The loader script for one publisher. */
export function adsenseLoaderUrl(client: string): string {
  return `${ADSENSE_LOADER_ORIGIN}/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
}

/** One configured advertising unit. */
export interface AdSlotConfig {
  placement: AdPlacement;
  client: string;
  slot: string;
}

/** Whether the build is allowed to serve advertising at all. */
export function isAdvertisingEnabled(env: EnvironmentRecord, origin?: URL | string): boolean {
  if (!isProductionSurface(env, origin)) return false;

  return readEnvValue(env, 'PUBLIC_ADSENSE_ENABLED') === 'true';
}

/** The publisher ID this build may serve under, or null. */
export function getAdClient(env: EnvironmentRecord, origin?: URL | string): string | null {
  if (!isAdvertisingEnabled(env, origin)) return null;

  const client = readEnvValue(env, 'PUBLIC_ADSENSE_CLIENT');

  return client !== null && ADSENSE_CLIENT_PATTERN.test(client) ? client : null;
}

/**
 * The unit for one placement, or null.
 *
 * Each placement is resolved independently, so a half-configured account
 * degrades to the unit it can actually fill rather than to an `<ins>` with no
 * slot.
 */
export function getAdSlotConfig(
  env: EnvironmentRecord,
  placement: AdPlacement,
  origin?: URL | string,
): AdSlotConfig | null {
  const key = AD_PLACEMENTS.includes(placement) ? AD_SLOT_ENV_KEYS[placement] : null;
  if (key === null) return null;

  const client = getAdClient(env, origin);
  if (client === null) return null;

  const slot = readEnvValue(env, key);
  if (slot === null || !ADSENSE_SLOT_PATTERN.test(slot)) return null;

  return { placement, client, slot };
}

/**
 * Every unit an article may mount: at most one per placement, in template
 * order. An empty list is the default and means the article renders no
 * advertising markup at all.
 */
export function getArticleAdSlots(
  env: EnvironmentRecord,
  origin?: URL | string,
): AdSlotConfig[] {
  return AD_PLACEMENTS
    .map(placement => getAdSlotConfig(env, placement, origin))
    .filter((slot): slot is AdSlotConfig => slot !== null);
}
