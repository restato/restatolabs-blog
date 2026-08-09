/**
 * JSON-LD serialization for embedding in an HTML `script` element.
 *
 * `JSON.stringify` produces valid JSON, but a script element is not a JSON
 * context: the HTML tokeniser ends it at the first `</script`, wherever that
 * appears. An article title is author-controlled text, so a title containing
 * `</script><script>…` would close the structured-data element and open an
 * executable one. Escaping is therefore part of serialization, not something a
 * template is trusted to remember.
 */

/**
 * `<` and `>` end or begin a tag; `&` starts a character reference, which
 * matters in the XHTML parsing mode; U+2028 and U+2029 are legal inside a JSON
 * string but terminate a line in JavaScript, which breaks any consumer that
 * evaluates rather than parses the text.
 *
 * Replacing them over the whole serialized string is safe because none of them
 * is ever produced as JSON structure — `{}[]",:` and the bare literals are the
 * only unquoted output — so every match is inside a string, where `\uXXXX` is a
 * valid escape that parses back to the original character.
 */
const UNSAFE_PATTERN = /[<>&\u2028\u2029]/gu;

const ESCAPES: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/**
 * The text to place inside `<script type="application/ld+json">`.
 *
 * @throws {TypeError} when the value has no JSON representation, so a page
 * fails loudly instead of publishing an empty structured-data element
 */
export function serializeJsonLd(value: unknown): string {
  const serialized = JSON.stringify(value);

  if (serialized === undefined) {
    throw new TypeError('JSON-LD value has no JSON representation');
  }

  return serialized.replace(UNSAFE_PATTERN, character => ESCAPES[character]!);
}
