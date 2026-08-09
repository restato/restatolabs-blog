/**
 * What the consent copy may and may not say while no measurement exists.
 *
 * Not a test file: the source-level check and the rendered-HTML check share
 * these patterns, and importing a `*.test.ts` from another test would run that
 * suite a second time.
 *
 * The rule this encodes is narrow and factual. This release ships no analytics
 * loader, so accepting cannot start anything — it records a preference for a
 * measurement implementation that does not exist yet. Copy that says accepting
 * "turns on" measurement describes a behaviour the button does not have.
 */

/** The surfaces that describe the consent control to a reader. */
export const CONSENT_COPY_SURFACES: readonly string[] = [
  'src/components/ConsentBanner.astro',
  'src/pages/privacy.astro',
  'src/pages/ko/privacy.astro',
];

/**
 * Present-tense claims that accepting switches measurement on.
 *
 * Each of these was true of no code in the repository: there is no loader for
 * them to describe. They are listed rather than inferred because a general
 * "does this sentence overclaim" detector is not something a regular expression
 * can be trusted with; these are the phrasings that actually appeared.
 */
export const PRESENT_TENSE_ENABLING_CLAIMS: readonly RegExp[] = [
  /accepting turns on/iu,
  /turns on (?:visit )?measurement/iu,
  /enables? (?:visit )?measurement/iu,
  /measurement is used only to count/iu,
  /starts? measuring/iu,
  /loads no analytics until you/iu,
  /동의하시면[^.]{0,40}사용합니다/u,
  /동의하면[^.]{0,40}사용하며/u,
  /동의하시면[^.]{0,40}측정합니다/u,
  /동의하기 전에는[^.]{0,40}불러오지 않습니다/u,
];

/**
 * A source or a built page reduced to the sentences a visitor reads.
 *
 * A long line of copy is written in a template as adjacent string literals
 * joined by `+`, and as HTML wrapped across lines. Both split a sentence in the
 * middle, so matching a phrase against the raw text would miss copy that reads
 * perfectly on the page. Rejoining the literals and collapsing whitespace makes
 * an assertion describe what is published rather than how it is typed.
 */
export function visibleCopy(text: string): string {
  return text
    .replace(/'\s*\+\s*'/gu, '')
    .replace(/\s+/gu, ' ');
}

/** Every present-tense enabling claim the copy makes, as a visitor would read it. */
export function presentTenseEnablingClaims(text: string): RegExp[] {
  const copy = visibleCopy(text);

  return PRESENT_TENSE_ENABLING_CLAIMS.filter(pattern => pattern.test(copy));
}
