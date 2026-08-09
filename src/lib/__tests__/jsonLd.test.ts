/**
 * Structured data is embedded in an HTML script element, so it is written into
 * a context that ends at the first `</script` the tokeniser sees — not at the
 * end of the JSON. Article titles and descriptions are author-controlled text,
 * so this boundary is checked twice: once on the serializer, and once on the
 * HTML a real render produces.
 */

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';
import BaseLayout from '@/layouts/BaseLayout.astro';
import { serializeJsonLd } from '@/lib/jsonLd';

/** The payload an author could put in a title if nothing escaped it. */
const BREAKOUT = '</script><script>alert("hi")</script>';

/**
 * The same document with every quoted attribute value blanked out, preserving
 * every offset.
 *
 * A `<script` inside `content="…"` is not markup — an attribute value ends only
 * at its own delimiter, and Astro escapes that delimiter — so a context-blind
 * search would report an injection the parser will never see. Masking first
 * makes the element scan agree with a real tokeniser.
 */
function maskAttributeValues(html: string): string {
  const masked = [...html];
  let delimiter: string | null = null;

  for (let index = 0; index < masked.length; index += 1) {
    const character = masked[index]!;

    if (delimiter !== null) {
      if (character === delimiter) delimiter = null;
      else masked[index] = '.';
      continue;
    }

    if ((character === '"' || character === "'") && masked[index - 1] === '=') {
      delimiter = character;
    }
  }

  return masked.join('');
}

/**
 * Script elements as a browser tokenises them: the element ends at the first
 * `</script`, whatever the JSON intended. Attributes and body are read back out
 * of the original text, which the mask leaves offset-for-offset identical.
 */
function scriptElements(html: string): { attributes: string; body: string }[] {
  const pattern = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gu;

  return [...maskAttributeValues(html).matchAll(pattern)].map((match) => {
    const element = html.slice(match.index, match.index + match[0].length);
    const openEnd = element.indexOf('>');

    return {
      attributes: element.slice('<script'.length, openEnd),
      body: element.slice(openEnd + 1, element.lastIndexOf('</script')),
    };
  });
}

describe('serializeJsonLd', () => {
  it('round-trips ordinary data', () => {
    const data = { '@type': 'BlogPosting', headline: 'Astro on Cloudflare', keywords: ['astro'] };

    expect(JSON.parse(serializeJsonLd(data))).toEqual(data);
  });

  it('escapes a closing script tag out of the serialized text', () => {
    const data = { '@type': 'BlogPosting', headline: BREAKOUT };
    const serialized = serializeJsonLd(data);

    expect(serialized).not.toContain('</script');
    expect(serialized).not.toContain('<');
    expect(JSON.parse(serialized)).toEqual(data);
  });

  it('escapes every character that could end or reopen the element', () => {
    const serialized = serializeJsonLd({ text: '<>&' });

    expect(serialized).toContain('\\u003c');
    expect(serialized).toContain('\\u003e');
    expect(serialized).toContain('\\u0026');
    expect(JSON.parse(serialized)).toEqual({ text: '<>&' });
  });

  it('escapes the line terminators that are legal in JSON but not in JavaScript', () => {
    const data = { text: 'a\u2028b\u2029c' };
    const serialized = serializeJsonLd(data);

    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(JSON.parse(serialized)).toEqual(data);
  });

  it('refuses a value JSON cannot represent rather than emitting an empty element', () => {
    expect(() => serializeJsonLd(undefined)).toThrow();
  });
});

describe('rendered JSON-LD', () => {
  /** One page, rendered through the real layout. */
  async function render(headline: string): Promise<string> {
    const posting = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline,
      description: `also ${headline}`,
    };

    const container = await AstroContainer.create();
    const html = await container.renderToString(BaseLayout, {
      props: {
        title: headline,
        description: headline,
        locale: 'en',
        pathname: '/example/',
        jsonLd: [posting],
      },
    });

    return html;
  }

  it('emits one inert script that still decodes to the original data', async () => {
    const html = await render(BREAKOUT);
    const scripts = scriptElements(html);
    const structured = scripts.filter(script => script.attributes.includes('application/ld+json'));

    expect(structured).toHaveLength(1);
    expect(structured[0]!.body).not.toContain('</script');
    expect(JSON.parse(structured[0]!.body)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: BREAKOUT,
      description: `also ${BREAKOUT}`,
    });

    // The structured-data element legitimately carries the payload as escaped
    // data. What must not exist is any *other* element holding it as code.
    const others = scripts.filter(script => !script.attributes.includes('application/ld+json'));

    expect(others.filter(script => script.body.includes('alert('))).toEqual([]);
  });

  it('creates no script element that a benign title would not have created', async () => {
    const [hostile, benign] = await Promise.all([
      render(BREAKOUT),
      render('Deploying Astro on Cloudflare Pages'),
    ]);

    // The count is compared rather than hard-coded, so the assertion keeps
    // meaning when the shell legitimately gains or loses a script.
    expect(scriptElements(hostile)).toHaveLength(scriptElements(benign).length);
  });
});
