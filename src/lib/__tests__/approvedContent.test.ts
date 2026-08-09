/**
 * The reader the content boundary is built on, exercised against directories a
 * test controls rather than against the one this working tree happens to have.
 *
 * The collection directory is absent in the code-only commit and present once
 * the approved articles land, so both states are real and both are checked here;
 * relying on the current tree would only ever prove the state it is in today.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readApprovedDocuments } from './approvedContent';

const scratchDirectories: string[] = [];

/** A throwaway collection directory, removed when the suite finishes. */
function scratchCollection(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'approved-content-'));
  scratchDirectories.push(root);

  for (const [path, contents] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, contents, 'utf8');
  }

  return root;
}

function frontmatter(fields: Record<string, string>): string {
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${value}`);

  return `---\n${lines.join('\n')}\n---\n\nBody.\n`;
}

afterEach(() => {
  for (const directory of scratchDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('readApprovedDocuments', () => {
  it('reads an absent collection directory as no approved content', () => {
    const missing = join(scratchCollection(), 'never-created');

    expect(readApprovedDocuments(missing)).toEqual([]);
  });

  it('reads a document under the id Astro would give it', () => {
    const root = scratchCollection({
      'en/example.mdx': frontmatter({ lang: 'en', translationKey: 'example', draft: 'false' }),
      'ko/example.md': frontmatter({ lang: 'ko', translationKey: 'example', draft: 'true' }),
    });

    expect(readApprovedDocuments(root)).toEqual([
      { id: 'en/example.mdx', data: { lang: 'en', translationKey: 'example', draft: false } },
      { id: 'ko/example.md', data: { lang: 'ko', translationKey: 'example', draft: true } },
    ]);
  });

  it('reads a null translation key as null rather than as the text', () => {
    const root = scratchCollection({
      'en/example.mdx': frontmatter({ lang: 'en', translationKey: 'null' }),
    });

    expect(readApprovedDocuments(root)).toEqual([
      { id: 'en/example.mdx', data: { lang: 'en', translationKey: null } },
    ]);
  });

  it('ignores a file that is not a content document', () => {
    const root = scratchCollection({
      'en/example.mdx': frontmatter({ lang: 'en' }),
      'en/notes.txt': 'not a document',
      '.DS_Store': 'not a document',
    });

    expect(readApprovedDocuments(root).map(document => document.id)).toEqual(['en/example.mdx']);
  });

  it('reports a document with no frontmatter rather than counting it', () => {
    const root = scratchCollection({ 'en/example.mdx': 'Body with no frontmatter.\n' });

    expect(() => readApprovedDocuments(root)).toThrow(/has no frontmatter block/u);
  });

  it('reports an unreadable draft value rather than assuming it is publishable', () => {
    const root = scratchCollection({
      'en/example.mdx': frontmatter({ lang: 'en', draft: 'yes' }),
    });

    expect(() => readApprovedDocuments(root)).toThrow(/unreadable draft value/u);
  });

  it('reports a collection path that is a file, because only absence is expected', () => {
    const root = scratchCollection({ 'blog': 'a file where a directory belongs' });

    expect(() => readApprovedDocuments(join(root, 'blog'))).toThrow(/ENOTDIR/u);
  });
});
