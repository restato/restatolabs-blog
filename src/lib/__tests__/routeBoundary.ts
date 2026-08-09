/**
 * The route namespaces this repository must never link to, and how to find
 * them.
 *
 * Not a test file: it is shared by the source-level boundary check and the
 * rendered-output one, and importing a `*.test.ts` from another test would run
 * that suite a second time.
 */

/**
 * Route namespaces owned by the application half of
 * `restato/restato.github.io`, plus the tag archives the initial release
 * deliberately does not generate. A local link to any of them would publish a
 * route this repository has no page for.
 */
export const PROHIBITED_ROUTE_NAMESPACES: readonly string[] = [
  '/tools/',
  '/games/',
  '/projects/',
  '/jobs/',
  '/chat/',
  '/anonymous-chat/',
  '/tag/',
  '/tags/',
  '/blog/',
];

const PROHIBITED_ROUTE_PATTERN = new RegExp(
  PROHIBITED_ROUTE_NAMESPACES.map(namespace => namespace.replaceAll('/', '\\/')).join('|'),
  'gu',
);

/**
 * Every prohibited route namespace a source mentions, wherever it mentions it.
 *
 * Reading `href="…"` values is not enough: `href={"/tools/"}`, a template
 * literal, or a path assembled into a variable all reach the browser as a link
 * while matching no attribute pattern. The namespaces are distinctive enough
 * that their mere presence in a page, layout or component is the defect —
 * `/tools-for-writers/` and `toolsmith` do not contain `/tools/`, so ordinary
 * editorial names are unaffected.
 */
export function prohibitedRouteReferences(text: string): string[] {
  return [...text.matchAll(PROHIBITED_ROUTE_PATTERN)].map(match => match[0]);
}
