/**
 * Reader-facing formatting.
 *
 * Dates are formatted in UTC so the same build produces the same text wherever
 * it runs, and so the visible date always matches the ISO date in the
 * `datetime` attribute and in `BlogPosting`.
 */

import type { BlogLocale } from './blogTranslations';

const FORMATTERS: Record<BlogLocale, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }),
  ko: new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }),
};

/** The publication date as a reader sees it. */
export function formatArticleDate(date: Date, locale: BlogLocale): string {
  return FORMATTERS[locale].format(date);
}

/** The same date as a machine reads it, matching the visible text exactly. */
export function toDateAttribute(date: Date): string {
  return date.toISOString().slice(0, 10);
}
