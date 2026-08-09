/**
 * The migration inventory contract, in plain ESM so the Node 22 CLIs can import
 * it directly. `src/lib/contentMigration.ts` re-exports the same functions with
 * the published TypeScript types; nothing here is duplicated there.
 */

/** The only origin the old blog ever served from. */
export const OLD_ORIGIN = 'https://restato.github.io';

/** The only origin the new blog serves from. */
export const NEW_ORIGIN = 'https://blog.restatolabs.com';

/** The two path prefixes the old blog published articles under. */
export const OLD_PATH_PREFIXES = ['/blog/', '/ko/blog/'];

export const DISPOSITIONS = ['keep', 'merge', 'archive', 'remove'];
export const LANGUAGES = ['en', 'ko'];
export const EVIDENCE_QUALITIES = ['first-party', 'primary-sourced', 'weak'];
export const EDITORIAL_STATUSES = ['reviewed', 'verified'];

/** A disposition that survives the migration has to say where it lands. */
const REDIRECTING_DISPOSITIONS = ['keep', 'merge'];

/** A rationale shorter than this is a label, not a decision. */
export const MIN_RATIONALE_LENGTH = 20;

/** Every field an entry must carry, and nothing else. */
export const ENTRY_FIELDS = [
  'sourcePath',
  'language',
  'translationKey',
  'oldUrl',
  'targetUrl',
  'disposition',
  'rationale',
  'sourceCommit',
  'evidenceQuality',
  'editorialStatus',
];

const SOURCE_PATH_PATTERN =
  /^src\/content\/blog\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.mdx?$/u;
const TRANSLATION_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/u;

/**
 * Shared with the source audit contract so a path, key or commit means the same
 * thing in both artifacts.
 *
 * @param {unknown} value
 */
export function isSourcePath(value) {
  return typeof value === 'string' && SOURCE_PATH_PATTERN.test(value);
}

/** @param {unknown} value */
export function isTranslationKey(value) {
  return typeof value === 'string' && TRANSLATION_KEY_PATTERN.test(value);
}

/** @param {unknown} value */
export function isFullCommitSha(value) {
  return typeof value === 'string' && FULL_SHA_PATTERN.test(value);
}

/** @param {unknown} value */
export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
export function isNonNegativeInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** @param {unknown} value */
export function isNonBlankString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Code-point ordering, so a check reads the same under every ICU build.
 *
 * @param {string} left
 * @param {string} right
 */
export function compareCodePoints(left, right) {
  if (left < right) return -1;

  return left > right ? 1 : 0;
}

/** Raised with every issue found, so one run reports the whole repair list. */
export class MigrationInventoryError extends Error {
  /** @param {string[]} issues */
  constructor(issues) {
    super(`migration inventory is invalid:\n  ${issues.join('\n  ')}`);
    this.name = 'MigrationInventoryError';
    /** @type {string[]} */
    this.issues = issues;
  }
}

/**
 * A URL is usable only when it round-trips through `URL` unchanged: that rules
 * out `//` runs, uppercase hosts, default ports and percent-encoding drift, so
 * two entries cannot describe one route in two spellings.
 *
 * Userinfo is rejected outright. `URL.origin` drops it, so
 * `https://user:pass@restato.github.io/blog/x/` would otherwise pass an origin
 * check while addressing a different request than it appears to.
 *
 * @param {unknown} value
 * @returns {URL | null}
 */
export function canonicalUrl(value) {
  if (typeof value !== 'string') return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.toString() !== value) return null;
  if (url.search !== '' || url.hash !== '') return null;
  if (url.username !== '' || url.password !== '') return null;

  return url;
}

/** @param {string} pathname */
function hasCleanSegments(pathname) {
  return pathname
    .split('/')
    .slice(1, -1)
    .every(segment => segment.length > 0 && segment !== '.' && segment !== '..');
}

/**
 * @param {unknown} value
 * @returns {string | null} the reason it is not a publishable old URL
 */
export function oldUrlIssue(value) {
  const url = canonicalUrl(value);
  if (!url) {
    return 'oldUrl must be a canonical absolute URL with no query, fragment or credentials';
  }
  if (url.origin !== OLD_ORIGIN) return `oldUrl must be served from ${OLD_ORIGIN}`;
  if (!url.pathname.endsWith('/')) return 'oldUrl must end with a trailing slash';
  if (!hasCleanSegments(url.pathname)) return 'oldUrl must not contain empty or relative segments';

  const prefix = OLD_PATH_PREFIXES.find(candidate => url.pathname.startsWith(candidate));
  if (!prefix) return `oldUrl must start with ${OLD_PATH_PREFIXES.join(' or ')}`;
  if (url.pathname === prefix) return 'oldUrl must address an article, not the index';

  return null;
}

/**
 * The new blog serves English articles at `/<slug>/` and Korean articles at
 * `/ko/<slug>/`. Both are exact shapes: no deeper nesting, and neither keeps the
 * old `/blog/` segment.
 *
 * @param {unknown} value
 * @param {unknown} language
 * @returns {string | null}
 */
function targetUrlIssue(value, language) {
  const url = canonicalUrl(value);
  if (!url) {
    return 'targetUrl must be a canonical absolute URL with no query, fragment or credentials';
  }
  if (url.origin !== NEW_ORIGIN) return `targetUrl must be served from ${NEW_ORIGIN}`;
  if (!url.pathname.endsWith('/')) return 'targetUrl must end with a trailing slash';
  if (!hasCleanSegments(url.pathname)) {
    return 'targetUrl must not contain empty or relative segments';
  }

  const segments = url.pathname.split('/').slice(1, -1);
  if (language === 'ko') {
    if (segments[0] !== 'ko') return 'a Korean targetUrl must live under /ko/';
    if (segments[1] === 'blog') return 'a Korean targetUrl must not keep the /ko/blog/ prefix';
    if (segments.length !== 2) return 'a Korean targetUrl must be exactly /ko/<slug>/';

    return null;
  }

  if (segments[0] === 'ko') return 'an English targetUrl must not live under /ko/';
  if (segments[0] === 'blog') return 'an English targetUrl must not keep the /blog/ prefix';
  if (segments.length !== 1) return 'an English targetUrl must be exactly /<slug>/';

  return null;
}

/**
 * @param {Record<string, unknown>} entry
 * @param {(issue: string) => void} report
 */
function checkEntryFields(entry, report) {
  for (const field of Object.keys(entry)) {
    if (!ENTRY_FIELDS.includes(field)) report(`unknown field "${field}"`);
  }

  const missing = ENTRY_FIELDS.filter(field => !Object.hasOwn(entry, field));
  for (const field of missing) report(`missing field "${field}"`);
  if (missing.length > 0) return;

  if (!isSourcePath(entry.sourcePath)) {
    report('sourcePath must be a repository path under src/content/blog ending in .md or .mdx');
  }

  if (typeof entry.language !== 'string' || !LANGUAGES.includes(entry.language)) {
    report(`language must be one of ${LANGUAGES.join(', ')}`);
  }

  if (entry.translationKey !== null && !isTranslationKey(entry.translationKey)) {
    report('translationKey must be null or a kebab-case slug');
  }

  const oldIssue = oldUrlIssue(entry.oldUrl);
  if (oldIssue) report(oldIssue);

  if (entry.targetUrl !== null) {
    const targetIssue = targetUrlIssue(entry.targetUrl, entry.language);
    if (targetIssue) report(targetIssue);
  }

  if (typeof entry.disposition !== 'string' || !DISPOSITIONS.includes(entry.disposition)) {
    report(`disposition must be one of ${DISPOSITIONS.join(', ')}`);
  } else if (REDIRECTING_DISPOSITIONS.includes(entry.disposition)) {
    if (entry.targetUrl === null) {
      report(`disposition "${entry.disposition}" requires a targetUrl`);
    }
  } else if (entry.targetUrl !== null) {
    report(`disposition "${entry.disposition}" requires targetUrl to be null`);
  }

  if (typeof entry.rationale !== 'string' || entry.rationale.trim().length < MIN_RATIONALE_LENGTH) {
    report(`rationale must be at least ${MIN_RATIONALE_LENGTH} characters of prose`);
  }

  if (!isFullCommitSha(entry.sourceCommit)) {
    report('sourceCommit must be a full 40-character lowercase commit SHA');
  }

  if (typeof entry.evidenceQuality !== 'string' || !EVIDENCE_QUALITIES.includes(entry.evidenceQuality)) {
    report(`evidenceQuality must be one of ${EVIDENCE_QUALITIES.join(', ')}`);
  }

  if (typeof entry.editorialStatus !== 'string' || !EDITORIAL_STATUSES.includes(entry.editorialStatus)) {
    report(`editorialStatus must be one of ${EDITORIAL_STATUSES.join(', ')}`);
  }
}

/**
 * Reports one issue per repeated value rather than one per extra occurrence, so
 * the issue count matches the number of collisions to resolve. Positions are
 * the entry's index in the inventory as written, so the message points at the
 * line an editor has to open.
 *
 * @param {{entry: Record<string, unknown>, index: number}[]} candidates
 * @param {string} field
 * @param {(entry: Record<string, unknown>) => unknown} select
 * @param {string} label
 * @param {string} [positionLabel]
 * @returns {string[]}
 */
function duplicateIssues(candidates, field, select, label, positionLabel = 'entries') {
  /** @type {Map<string, number[]>} */
  const positions = new Map();

  for (const { entry, index } of candidates) {
    const value = select(entry);
    if (typeof value !== 'string') continue;
    positions.set(value, [...(positions.get(value) ?? []), index]);
  }

  return [...positions.entries()]
    .filter(([, indexes]) => indexes.length > 1)
    .map(
      ([value, indexes]) =>
        `${label} ${field} "${value}" at ${positionLabel} ${indexes.join(', ')}`,
    );
}

/**
 * @param {unknown} entries
 * @returns {Record<string, unknown>[]} the same entries, once every rule holds
 * @throws {MigrationInventoryError}
 */
export function validateMigrationInventory(entries) {
  if (!Array.isArray(entries)) {
    throw new MigrationInventoryError(['inventory must be an array of migration entries']);
  }

  /** @type {string[]} */
  const issues = [];

  entries.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      issues.push(`entry[${index}]: must be an object`);
      return;
    }

    checkEntryFields(entry, issue => issues.push(`entry[${index}]: ${issue}`));
  });

  const objects = entries
    .map((entry, index) => ({ entry, index }))
    .filter(candidate => isPlainObject(candidate.entry));

  issues.push(
    ...duplicateIssues(objects, 'sourcePath', entry => entry.sourcePath, 'duplicate'),
    ...duplicateIssues(objects, 'oldUrl', entry => entry.oldUrl, 'duplicate'),
    ...duplicateIssues(
      objects.filter(candidate => candidate.entry.disposition === 'keep'),
      'targetUrl',
      entry => entry.targetUrl,
      'duplicate keep',
    ),
  );

  if (issues.length > 0) throw new MigrationInventoryError(issues);

  return [...entries];
}

/**
 * A full URL is accepted only when it is served from {@link OLD_ORIGIN}: a
 * look-alike host must never resolve to a redirect target just because its path
 * happens to match.
 *
 * @param {string} pathname a pathname or a full old-blog URL
 * @returns {string | null}
 */
function normalizeOldPathname(pathname) {
  let value = pathname.split('#')[0].split('?')[0];

  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(value)) {
    const url = canonicalUrl(value);
    if (url === null || url.origin !== OLD_ORIGIN) return null;
    value = url.pathname;
  }

  if (!value.startsWith('/')) value = `/${value}`;
  if (!value.endsWith('/')) value = `${value}/`;

  return value;
}

/**
 * The redirect target for an old blog path, or null when the path is unmapped
 * or its entry was archived or removed.
 *
 * @param {Record<string, unknown>[]} entries
 * @param {string} pathname
 * @returns {string | null}
 */
export function destinationForOldPath(entries, pathname) {
  const normalized = normalizeOldPathname(pathname);
  if (normalized === null) return null;

  const match = entries.find(entry => {
    const url = canonicalUrl(entry.oldUrl);
    return url !== null && url.pathname === normalized;
  });

  return typeof match?.targetUrl === 'string' ? match.targetUrl : null;
}

/**
 * Pairs every audited source document with exactly one migration entry and
 * confirms the entry describes the same document the audit found.
 *
 * @param {{sourcePath: string, oldUrl: string, language: string, translationKey: string | null}[]} rows
 * @param {Record<string, unknown>[]} entries
 * @returns {string[]}
 */
export function compareAuditToInventory(rows, entries) {
  /** @type {string[]} */
  const issues = [];

  // A repeated audit row would otherwise let one entry stand in for two
  // documents, which reads as full coverage while one document is unmapped.
  const positioned = rows.map((entry, index) => ({
    entry: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (entry)),
    index,
  }));
  issues.push(
    ...duplicateIssues(positioned, 'sourcePath', row => row.sourcePath, 'duplicate audited', 'rows'),
    ...duplicateIssues(positioned, 'oldUrl', row => row.oldUrl, 'duplicate audited', 'rows'),
  );

  const byPath = new Map(entries.map(entry => [entry.sourcePath, entry]));

  for (const row of rows) {
    const entry = byPath.get(row.sourcePath);
    if (!entry) {
      issues.push(`missing migration entry for audited source ${row.sourcePath}`);
      continue;
    }

    if (entry.oldUrl !== row.oldUrl) {
      issues.push(`${row.sourcePath}: oldUrl is ${String(entry.oldUrl)} but the audit found ${row.oldUrl}`);
    }

    if (entry.language !== row.language) {
      issues.push(
        `${row.sourcePath}: language is ${String(entry.language)} but the audit found ${row.language}`,
      );
    }

    if ((entry.translationKey ?? null) !== row.translationKey) {
      issues.push(
        `${row.sourcePath}: translationKey is ${String(entry.translationKey)} but the audit found ${String(row.translationKey)}`,
      );
    }
  }

  const audited = new Set(rows.map(row => row.sourcePath));
  for (const entry of entries) {
    if (typeof entry.sourcePath === 'string' && !audited.has(entry.sourcePath)) {
      issues.push(`extra migration entry for unaudited source ${entry.sourcePath}`);
    }
  }

  return issues;
}
