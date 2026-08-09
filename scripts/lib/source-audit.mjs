import { FrontmatterError, parseFrontmatter } from './frontmatter.mjs';
import {
  LANGUAGES,
  OLD_ORIGIN,
  compareCodePoints,
  isFullCommitSha,
  isNonBlankString,
  isNonNegativeInteger,
  isPlainObject,
  isSourcePath,
  isTranslationKey,
  oldUrlIssue,
} from './migration-inventory.mjs';

/** Where the old blog stored every article. */
export const CONTENT_ROOT = 'src/content/blog';

/** The two subdirectories the old router treated as translation pairs. */
export const PAIRED_DIRECTORIES = ['en', 'ko'];

/** The languages the new blog publishes. */
const AUDITABLE_LANGUAGES = LANGUAGES;

/** The only tool allowed to have produced an audit artifact. */
export const AUDIT_GENERATOR = 'scripts/audit-source-content.mjs';

/** The audit envelope, exactly: no missing key and no extra key. */
export const AUDIT_FIELDS = [
  'generator',
  'sourceCommit',
  'contentRoot',
  'oldOrigin',
  'rowCount',
  'rows',
];

/** Every field an audit row carries, exactly. */
export const AUDIT_ROW_FIELDS = [
  'sourcePath',
  'oldUrl',
  'language',
  'translationKey',
  'title',
  'description',
  'wordCount',
  'titleTokens',
];

const DOCUMENT_EXTENSION = /\.mdx?$/u;
const HANGUL = /\p{Script=Hangul}/u;
const WORD_TOKEN = /[\p{Letter}\p{Number}]+/gu;

export { OLD_ORIGIN };

/** Raised with every issue found, so one run reports the whole repair list. */
export class SourceAuditError extends Error {
  /** @param {string[]} issues */
  constructor(issues) {
    super(`source content audit failed:\n  ${issues.join('\n  ')}`);
    this.name = 'SourceAuditError';
    /** @type {string[]} */
    this.issues = issues;
  }
}

/** @param {string} path a repository-relative POSIX path */
export function isAuditableSourcePath(path) {
  return path.startsWith(`${CONTENT_ROOT}/`) && DOCUMENT_EXTENSION.test(path);
}

/**
 * The distinct case-folded word tokens of a title, for spotting near-duplicate
 * articles across the legacy and translated trees.
 *
 * @param {string} title
 * @returns {string[]}
 */
export function normalizeTitleTokens(title) {
  const tokens = title.normalize('NFKC').toLowerCase().match(WORD_TOKEN) ?? [];

  return [...new Set(tokens)].sort(compareCodePoints);
}

/**
 * Whitespace-delimited tokens of the document body, markdown syntax and fenced
 * code included. It is a size signal for editorial triage, not a prose metric.
 *
 * @param {string} body
 * @returns {number}
 */
export function countWords(body) {
  return body.split(/\s+/u).filter(token => token.length > 0).length;
}

/** @param {unknown} value */
function scalar(value) {
  return typeof value === 'string' ? value : null;
}

/**
 * Mirrors `getStoredBlogLocale` and `projectEnglishRoutes` in the source
 * repository: a root document is published under `/blog/` whatever language it
 * is written in, and only `en/` and `ko/` documents carry a stored locale.
 *
 * @param {string} path
 * @returns {{storedLocale: 'en' | 'ko' | null, publicSlug: string} | null}
 */
function resolveStorage(path) {
  const segments = path.slice(CONTENT_ROOT.length + 1).split('/');
  const publicSlug = segments[segments.length - 1].replace(DOCUMENT_EXTENSION, '');

  if (segments.length === 1) return { storedLocale: null, publicSlug };
  if (segments.length === 2 && PAIRED_DIRECTORIES.includes(segments[0])) {
    return { storedLocale: /** @type {'en' | 'ko'} */ (segments[0]), publicSlug };
  }

  return null;
}

/**
 * @param {{path: string, text: string}} document
 * @param {(issue: string) => void} report
 * @returns {Record<string, unknown> | null}
 */
function auditDocument(document, report) {
  const storage = resolveStorage(document.path);
  if (!storage) {
    report(
      `${document.path}: lives outside the published layout (expected a root document, en/, or ko/)`,
    );
    return null;
  }

  let parsed;
  try {
    parsed = parseFrontmatter(document.text);
  } catch (error) {
    report(`${document.path}: ${error instanceof FrontmatterError ? error.message : String(error)}`);
    return null;
  }

  const { data, body } = parsed;
  const title = scalar(data.title);
  const description = scalar(data.description);
  const translationKey = scalar(data.translationKey);
  const lang = scalar(data.lang);
  const draft = scalar(data.draft);
  let failed = false;

  if (title === null || title.trim() === '') {
    report(`${document.path}: frontmatter has no "title"`);
    failed = true;
  }

  if (description === null || description.trim() === '') {
    report(`${document.path}: frontmatter has no "description"`);
    failed = true;
  }

  if (draft !== null && draft !== 'true' && draft !== 'false') {
    report(`${document.path}: "draft" must be true or false, found "${draft}"`);
    failed = true;
  } else if (draft === 'true') {
    report(`${document.path}: "draft: true" was never published, so it has no old URL`);
    failed = true;
  }

  if (lang !== null && !AUDITABLE_LANGUAGES.includes(lang)) {
    report(`${document.path}: "lang: ${lang}" is not a language the new blog publishes`);
    failed = true;
  }

  if (storage.storedLocale === null) {
    if (translationKey !== null) {
      report(`${document.path}: a root document must not declare a "translationKey"`);
      failed = true;
    }
  } else {
    if (translationKey !== storage.publicSlug) {
      report(
        `${document.path}: "translationKey" must be "${storage.publicSlug}" for the old router to publish it, found ${translationKey === null ? 'none' : `"${translationKey}"`}`,
      );
      failed = true;
    }

    if (lang !== null && lang !== storage.storedLocale) {
      report(`${document.path}: "lang: ${lang}" contradicts the ${storage.storedLocale}/ directory`);
      failed = true;
    }
  }

  if (failed || title === null || description === null) return null;

  const language =
    storage.storedLocale ??
    (lang !== null ? lang : HANGUL.test(`${title} ${description}`) ? 'ko' : 'en');
  const routePrefix = storage.storedLocale === 'ko' ? '/ko/blog/' : '/blog/';

  return {
    sourcePath: document.path,
    oldUrl: `${OLD_ORIGIN}${routePrefix}${storage.publicSlug}/`,
    language,
    translationKey,
    title,
    description,
    wordCount: countWords(body),
    titleTokens: normalizeTitleTokens(title),
  };
}

/**
 * @param {{path: string, text: string}[]} documents every auditable document in
 *   the commit snapshot
 * @returns {Record<string, unknown>[]} one row per document, ordered by path
 * @throws {SourceAuditError}
 */
export function buildAuditRows(documents) {
  /** @type {string[]} */
  const issues = [];
  const report = (/** @type {string} */ issue) => issues.push(issue);

  const rows = documents
    .map(document => auditDocument(document, report))
    .filter(row => row !== null)
    .sort((left, right) => compareCodePoints(String(left.sourcePath), String(right.sourcePath)));

  /** @type {Map<string, string[]>} */
  const byUrl = new Map();
  for (const row of rows) {
    const url = String(row.oldUrl);
    byUrl.set(url, [...(byUrl.get(url) ?? []), String(row.sourcePath)]);
  }

  for (const [url, paths] of byUrl) {
    if (paths.length > 1) issues.push(`route collision at ${url}: ${paths.join(', ')}`);
  }

  if (issues.length > 0) throw new SourceAuditError(issues);

  return rows;
}

/**
 * @param {Record<string, unknown>} row
 * @param {(issue: string) => void} report
 */
function checkAuditRowFields(row, report) {
  for (const field of Object.keys(row)) {
    if (!AUDIT_ROW_FIELDS.includes(field)) report(`unknown field "${field}"`);
  }

  const missing = AUDIT_ROW_FIELDS.filter(field => !Object.hasOwn(row, field));
  for (const field of missing) report(`missing field "${field}"`);
  if (missing.length > 0) return;

  if (!isSourcePath(row.sourcePath)) {
    report('sourcePath must be a repository path under src/content/blog ending in .md or .mdx');
  }

  const urlIssue = oldUrlIssue(row.oldUrl);
  if (urlIssue) report(urlIssue);

  if (typeof row.language !== 'string' || !AUDITABLE_LANGUAGES.includes(row.language)) {
    report(`language must be one of ${AUDITABLE_LANGUAGES.join(', ')}`);
  }

  if (row.translationKey !== null && !isTranslationKey(row.translationKey)) {
    report('translationKey must be null or a kebab-case slug');
  }

  if (!isNonBlankString(row.title)) report('title must be a non-blank string');
  if (!isNonBlankString(row.description)) report('description must be a non-blank string');
  if (!isNonNegativeInteger(row.wordCount)) report('wordCount must be a non-negative integer');

  if (!Array.isArray(row.titleTokens)) {
    report('titleTokens must be an array');
    return;
  }

  if (!row.titleTokens.every(isNonBlankString)) {
    report('titleTokens must hold only non-blank strings');
    return;
  }

  if (new Set(row.titleTokens).size !== row.titleTokens.length) {
    report('titleTokens must not repeat a token');
  }

  const ordered = [...row.titleTokens].sort(compareCodePoints);
  if (ordered.join(' ') !== row.titleTokens.join(' ')) {
    report('titleTokens must be sorted by code point so the audit stays deterministic');
  }
}

/**
 * Checks a parsed audit artifact against the contract
 * `scripts/audit-source-content.mjs` emits, before anything compares it to the
 * editorial inventory. A malformed audit means the wrong file was supplied or
 * the generator drifted; either way the comparison below it would be
 * meaningless.
 *
 * @param {Record<string, unknown>} audit
 * @returns {string[]} every issue found, in a deterministic order
 */
export function validateSourceAudit(audit) {
  /** @type {string[]} */
  const issues = [];

  for (const field of Object.keys(audit)) {
    if (!AUDIT_FIELDS.includes(field)) issues.push(`unknown field "${field}"`);
  }

  for (const field of AUDIT_FIELDS) {
    if (!Object.hasOwn(audit, field)) issues.push(`missing field "${field}"`);
  }

  if (Object.hasOwn(audit, 'generator') && audit.generator !== AUDIT_GENERATOR) {
    issues.push(`generator must be "${AUDIT_GENERATOR}"`);
  }

  if (Object.hasOwn(audit, 'sourceCommit') && !isFullCommitSha(audit.sourceCommit)) {
    issues.push('sourceCommit must be a full 40-character lowercase commit SHA');
  }

  if (Object.hasOwn(audit, 'contentRoot') && audit.contentRoot !== CONTENT_ROOT) {
    issues.push(`contentRoot must be "${CONTENT_ROOT}"`);
  }

  if (Object.hasOwn(audit, 'oldOrigin') && audit.oldOrigin !== OLD_ORIGIN) {
    issues.push(`oldOrigin must be "${OLD_ORIGIN}"`);
  }

  if (Object.hasOwn(audit, 'rowCount') && !isNonNegativeInteger(audit.rowCount)) {
    issues.push('rowCount must be a non-negative integer');
  }

  if (!Array.isArray(audit.rows)) {
    if (Object.hasOwn(audit, 'rows')) issues.push('rows must be an array');
    return issues;
  }

  if (isNonNegativeInteger(audit.rowCount) && audit.rowCount !== audit.rows.length) {
    issues.push(`rowCount is ${audit.rowCount} but ${audit.rows.length} row(s) are present`);
  }

  audit.rows.forEach((row, index) => {
    if (!isPlainObject(row)) {
      issues.push(`row[${index}]: must be an object`);
      return;
    }

    checkAuditRowFields(row, issue => issues.push(`row[${index}]: ${issue}`));
  });

  return issues;
}
