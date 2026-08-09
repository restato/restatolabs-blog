/**
 * The rules that decide what a reviewed copy contains.
 *
 * Everything here is pure: it reads inventory entries and document text and
 * returns a plan plus every reason the plan is unusable. The CLI owns git and
 * the filesystem, so these rules can be tested without either.
 *
 * The contract is fail-closed throughout. A document is copied only when the
 * approved inventory says `keep`, the editorial gate passed, the target URL
 * names an exact route, and every frontmatter field is one the live content
 * schema keeps. Anything else raises rather than being repaired, because a
 * silently repaired article publishes an editorial fact nobody approved.
 */

import { FrontmatterError, parseFrontmatter } from './frontmatter.mjs';
import { NEW_ORIGIN, OLD_PATH_PREFIXES, compareCodePoints } from './migration-inventory.mjs';

/** The one repository a reviewed copy may be taken from. */
export const OFFICIAL_SOURCE_REPOSITORY = 'restato/restato.github.io';

/** Where the new repository stores articles, by locale. */
export const DOCUMENT_ROOTS = { en: 'src/content/blog/en', ko: 'src/content/blog/ko' };

/** The one public directory a migrated article may reference an asset from. */
export const ASSET_ROOT = 'public/images/blog';

/** The site path that addresses {@link ASSET_ROOT}. */
export const ASSET_URL_PREFIX = '/images/blog/';

/** Every root a write is allowed to land in. */
export const ALLOWED_DESTINATION_ROOTS = [
  `${DOCUMENT_ROOTS.en}/`,
  `${DOCUMENT_ROOTS.ko}/`,
  `${ASSET_ROOT}/`,
];

/** The editorial gate a source must pass before any of it is copied. */
export const APPROVED_EDITORIAL_STATUSES = ['reviewed', 'verified'];

/**
 * The frontmatter this copier emits, in the order it emits it, so two runs of
 * the same commit produce byte-identical documents.
 */
export const OUTPUT_FIELD_ORDER = [
  'title',
  'description',
  'date',
  'tags',
  'image',
  'lang',
  'translationKey',
  'draft',
  'editorialStatus',
  'sourceCommit',
  'maintenanceStatus',
];

/**
 * The two output fields a document may legitimately not carry: an article
 * without a lead image, and an article with no approved translation. Every
 * other field in {@link OUTPUT_FIELD_ORDER} is written to every document.
 */
export const CONDITIONAL_OUTPUT_FIELDS = ['image', 'translationKey'];

/**
 * The frontmatter keys a source document may carry. Anything else would be
 * dropped by the live `src/content/config.ts` schema, which is a silent content
 * change, so it stops the copy instead.
 */
const READABLE_SOURCE_FIELDS = [
  'title',
  'description',
  'date',
  'tags',
  'image',
  'draft',
  'lang',
  'translationKey',
  'editorialStatus',
  'sourceCommit',
  'maintenanceStatus',
];

/** Provenance the inventory owns: a source may restate it, never contradict it. */
const PROVENANCE_FIELDS = ['editorialStatus', 'sourceCommit', 'maintenanceStatus'];

/** The maintenance status a freshly migrated article carries. */
export const MAINTENANCE_STATUS = 'current';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const KOREAN_ROUTE_PREFIX = 'ko';

/** Schemes whose targets live somewhere this repository does not publish. */
const IGNORED_SCHEMES = ['http', 'https', 'data', 'mailto', 'tel'];

/** Raised with every issue found, so one run reports the whole repair list. */
export class ReviewedContentError extends Error {
  /** @param {string[]} issues */
  constructor(issues) {
    super(`reviewed content copy failed:\n  ${issues.join('\n  ')}`);
    this.name = 'ReviewedContentError';
    /** @type {string[]} */
    this.issues = issues;
  }
}

/** `owner/repository`, with the optional `.git` suffix removed. */
const REMOTE_PATH = /^([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*?)(?:\.git)?$/u;

/** `git@host:owner/repo` — the only SCP spelling GitHub publishes. */
const SCP_REMOTE = /^git@([A-Za-z0-9.-]+):(.+)$/u;

/**
 * A remote reduced to `host/owner/repository`, or null when the spelling is not
 * one this tool trusts.
 *
 * Only two transports are accepted: plain HTTPS and Git over SSH. `file://`,
 * `git://`, `ftp://` and bare `http://` are refused because none of them is a
 * spelling of the published repository — a local path or an unauthenticated
 * transport would let a tree nobody reviewed answer to the official name.
 * Credentials, a query string and a fragment are refused for the same reason,
 * and because carrying them forward is how a token ends up in a log.
 *
 * The caller never learns which spelling was rejected, only that it was.
 *
 * @param {string} remote
 * @returns {string | null}
 */
export function normalizeRemote(remote) {
  const trimmed = remote.trim();
  if (trimmed === '' || CONTROL_CHARACTERS.test(trimmed)) return null;

  const scp = SCP_REMOTE.exec(trimmed);
  if (scp && !trimmed.includes('://')) {
    return readRemotePath(scp[1].toLowerCase(), scp[2]);
  }

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.search !== '' || url.hash !== '') return null;
  if (trimmed.includes('?') || trimmed.includes('#')) return null;
  if (url.port !== '') return null;
  if (url.password !== '') return null;

  // `ssh://` addresses GitHub only as the `git` user, which is a transport
  // detail rather than a credential. HTTPS carries no userinfo at all: a
  // token there would be a secret this tool must never read, hold or echo.
  if (url.protocol === 'ssh:') {
    if (url.username !== 'git') return null;
  } else if (url.protocol === 'https:') {
    if (url.username !== '') return null;
  } else {
    return null;
  }

  return readRemotePath(url.hostname.toLowerCase(), url.pathname.replace(/^\/+/u, ''));
}

/** @param {string} host @param {string} path */
function readRemotePath(host, path) {
  const match = REMOTE_PATH.exec(path);
  if (!match) return null;

  return `${host}/${match[1]}/${match[2]}`;
}

/** Whether a remote addresses the official old blog. */
export function isOfficialSourceRemote(remote) {
  return normalizeRemote(remote) === `github.com/${OFFICIAL_SOURCE_REPOSITORY}`;
}

/**
 * The locale and slug an approved target URL publishes, or null with the reason
 * it is not an exact route. Deliberately the same shape `src/lib/blogRoutes.ts`
 * enforces, so a planned destination and a generated route cannot drift apart.
 *
 * @param {unknown} targetUrl
 * @param {unknown} language
 * @returns {{locale: 'en' | 'ko', slug: string, path: string} | {issue: string}}
 */
export function destinationForTarget(targetUrl, language) {
  if (typeof targetUrl !== 'string') return { issue: 'a keep entry requires a targetUrl' };

  let url;
  try {
    url = new URL(targetUrl);
  } catch {
    return { issue: `targetUrl ${JSON.stringify(targetUrl)} must be a canonical absolute URL` };
  }

  if (url.toString() !== targetUrl || url.origin !== NEW_ORIGIN) {
    return { issue: `targetUrl must be a canonical URL served from ${NEW_ORIGIN}` };
  }

  if (!url.pathname.endsWith('/')) return { issue: 'targetUrl must end with a trailing slash' };

  const segments = url.pathname.split('/').slice(1, -1);
  const locale = segments[0] === KOREAN_ROUTE_PREFIX ? 'ko' : 'en';

  if (language !== locale) {
    return {
      issue: `language ${JSON.stringify(language)} does not match the ${locale} target ${targetUrl}`,
    };
  }

  const expected = locale === 'ko' ? 2 : 1;
  if (segments.length !== expected || segments[0] === 'blog' || segments[1] === 'blog') {
    return {
      issue:
        locale === 'ko'
          ? 'a Korean targetUrl must be exactly /ko/<slug>/'
          : 'an English targetUrl must be exactly /<slug>/',
    };
  }

  const slug = locale === 'ko' ? segments[1] : segments[0];
  if (!SLUG_PATTERN.test(slug) || slug === KOREAN_ROUTE_PREFIX) {
    return { issue: `target slug ${JSON.stringify(slug)} is not a publishable slug` };
  }

  return { locale, slug, path: `${DOCUMENT_ROOTS[locale]}/${slug}.mdx` };
}

/**
 * The keep entries the editorial gate approved.
 *
 * A `keep` entry that is not `reviewed` or `verified` is a contradiction rather
 * than something to skip quietly: skipping would report a complete copy while
 * an approved topic silently went missing.
 *
 * @param {Record<string, unknown>[]} entries
 * @param {(issue: string) => void} report
 * @returns {Record<string, unknown>[]}
 */
export function selectApprovedKeepEntries(entries, report) {
  const selected = [];

  entries.forEach((entry, index) => {
    if (entry?.disposition !== 'keep') return;

    if (!APPROVED_EDITORIAL_STATUSES.includes(/** @type {string} */ (entry.editorialStatus))) {
      report(
        `entry[${index}] (${String(entry.sourcePath)}): keep requires editorialStatus `
          + `${APPROVED_EDITORIAL_STATUSES.join(' or ')}, found ${JSON.stringify(entry.editorialStatus)}`,
      );
      return;
    }

    selected.push(entry);
  });

  return selected.sort((left, right) =>
    compareCodePoints(String(left.sourcePath), String(right.sourcePath)));
}

/**
 * Document text with fenced blocks and inline code spans blanked out.
 *
 * Every `src=`, `import` and image reference this file reads is a *rendered*
 * reference. A fenced example that shows `<img src="/images/blog/x.svg">` is
 * prose about markup, not a dependency, and treating it as one would reject
 * most of the reviewed articles. Fenced lines are replaced rather than removed
 * so a reported line number still points at the right line.
 *
 * @param {string} text
 * @returns {string}
 */
export function blankCode(text) {
  const lines = [];
  /** @type {string | null} */
  let fence = null;

  for (const line of text.split('\n')) {
    const opener = /^\s*(`{3,}|~{3,})/u.exec(line);

    if (fence !== null) {
      if (opener && line.trim().startsWith(fence)) fence = null;
      lines.push('');
      continue;
    }

    if (opener) {
      fence = opener[1];
      lines.push('');
      continue;
    }

    lines.push(line);
  }

  return lines.join('\n').replace(/(`+)[^\n]*?\1/gu, '');
}

/**
 * Where an asset reference resolves, or the reason it cannot be resolved.
 *
 * @param {string} reference
 * @returns {{ignored: true} | {path: string} | {issue: string}}
 */
export function resolveAssetReference(reference) {
  const value = reference.trim();
  const quoted = JSON.stringify(reference);

  if (value === '') return { issue: 'asset reference is empty' };
  if (value.startsWith('<')) return { issue: `asset reference ${quoted} uses an unsupported <...> form` };
  if (value.startsWith('#') || value.startsWith('//')) return { ignored: true };

  const scheme = /^([a-z][a-z0-9+.-]*):/iu.exec(value);
  if (scheme) {
    if (IGNORED_SCHEMES.includes(scheme[1].toLowerCase())) return { ignored: true };

    return { issue: `asset reference ${quoted} uses an unsupported ${scheme[1]} scheme` };
  }

  if (value.includes('${') || value.includes('{')) {
    return { issue: `asset reference ${quoted} is a dynamic expression the copier cannot resolve` };
  }

  if (!value.startsWith('/')) {
    return { issue: `asset reference ${quoted} must be an absolute site path` };
  }

  if (value.includes('?') || value.includes('#') || value.includes('%')) {
    return { issue: `asset reference ${quoted} must carry no query, fragment or percent-encoding` };
  }

  if (!value.startsWith(ASSET_URL_PREFIX)) {
    return { issue: `asset reference ${quoted} must live under ${ASSET_URL_PREFIX}` };
  }

  const rest = value.slice(ASSET_URL_PREFIX.length);
  const segments = rest.split('/');
  if (rest === '' || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
    return { issue: `asset reference ${quoted} must not contain an empty, "." or ".." segment` };
  }

  return { path: `${ASSET_ROOT}/${rest}` };
}

const MARKDOWN_IMAGE = /!\[[^\]\n]*\]\(([^)\s]*)(?:\s+"[^"\n]*")?\)/gu;
const MARKDOWN_LINK = /(?<!!)\[[^\]\n]*\]\(([^)\s]*)(?:\s+"[^"\n]*")?\)/gu;
const HTML_SOURCE = /\bsrc\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)')/gu;
const DYNAMIC_SOURCE = /\bsrc\s*=\s*\{/u;
const REFERENCE_IMAGE = /!\[[^\]\n]*\]\[[^\]\n]*\]/u;
const IMPORT_STATEMENT = /^\s*import\s.*$/mu;
const HTML_HREF = /\bhref\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)')/gu;

/**
 * Every local asset a rendered document depends on, plus every reason it cannot
 * be resolved deterministically.
 *
 * @param {string} rendered text with code already blanked
 * @param {string[]} extra references taken from frontmatter
 * @returns {{paths: string[], issues: string[]}}
 */
export function collectAssetReferences(rendered, extra = []) {
  /** @type {string[]} */
  const issues = [];
  /** @type {Set<string>} */
  const paths = new Set();

  if (DYNAMIC_SOURCE.test(rendered)) {
    issues.push('a src={...} expression cannot be resolved to a file; use a literal path');
  }

  if (REFERENCE_IMAGE.test(rendered)) {
    issues.push('reference-style images are not supported; use ![alt](/images/blog/...)');
  }

  const importStatement = IMPORT_STATEMENT.exec(rendered);
  if (importStatement) {
    issues.push(
      `an import statement cannot be relocated deterministically: ${importStatement[0].trim()}`,
    );
  }

  const references = [...extra];
  for (const pattern of [MARKDOWN_IMAGE, HTML_SOURCE]) {
    for (const match of rendered.matchAll(pattern)) {
      references.push(match[1] ?? match[2] ?? '');
    }
  }

  for (const reference of references) {
    const resolved = resolveAssetReference(reference);
    if ('issue' in resolved) issues.push(resolved.issue);
    else if ('path' in resolved) paths.add(resolved.path);
  }

  return { paths: [...paths].sort(compareCodePoints), issues };
}

/**
 * Every old blog path a rendered document still links to.
 *
 * These are reported, never rewritten: an `archive` or `remove` source has no
 * approved destination, and inventing one would publish a link the editorial
 * review never made.
 *
 * @param {string} rendered text with code already blanked
 * @returns {string[]} distinct old pathnames, ordered
 */
export function collectLegacyLinks(rendered) {
  /** @type {Set<string>} */
  const links = new Set();

  for (const pattern of [MARKDOWN_LINK, MARKDOWN_IMAGE, HTML_HREF, HTML_SOURCE]) {
    for (const match of rendered.matchAll(pattern)) {
      const raw = (match[1] ?? match[2] ?? '').trim();
      if (raw === '') continue;

      let pathname = raw;
      if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(raw)) {
        try {
          const url = new URL(raw);
          if (url.origin !== 'https://restato.github.io') continue;
          pathname = url.pathname;
        } catch {
          continue;
        }
      }

      pathname = pathname.split('#')[0].split('?')[0];
      if (OLD_PATH_PREFIXES.some(prefix => pathname.startsWith(prefix) && pathname !== prefix)) {
        links.add(pathname.endsWith('/') ? pathname : `${pathname}/`);
      }
    }
  }

  return [...links].sort(compareCodePoints);
}

/** @param {string} value */
function quoteScalar(value) {
  return `"${value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`;
}

/** @param {unknown} value */
function isCleanText(value) {
  return typeof value === 'string' && value.trim() !== '' && !CONTROL_CHARACTERS.test(value);
}

/** A calendar day that really exists, so `2026-02-30` never reaches the schema. */
function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;

  const date = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Reads one source document against its approved entry and returns the exact
 * bytes to write, with every reason it cannot be written.
 *
 * @param {object} input
 * @param {Record<string, unknown>} input.entry the approved inventory entry
 * @param {{locale: 'en' | 'ko', slug: string, path: string}} input.destination
 * @param {string} input.text the document as stored in the source commit
 * @param {string} input.sourceCommit the inventory's full source commit
 * @returns {{contents: string | null, assets: string[], legacyLinks: string[], issues: string[]}}
 */
export function buildDocument({ entry, destination, text, sourceCommit }) {
  /** @type {string[]} */
  const issues = [];
  const report = (/** @type {string} */ issue) => issues.push(issue);

  let parsed;
  try {
    parsed = parseFrontmatter(text);
  } catch (error) {
    report(error instanceof FrontmatterError ? error.message : String(error));

    return { contents: null, assets: [], legacyLinks: [], issues };
  }

  const { data, body } = parsed;

  for (const field of Object.keys(data)) {
    if (!READABLE_SOURCE_FIELDS.includes(field)) {
      report(`frontmatter field "${field}" is not part of the live content schema`);
    }
  }

  if (!isCleanText(data.title)) report('frontmatter needs a single-line "title"');
  if (!isCleanText(data.description)) report('frontmatter needs a single-line "description"');
  if (!isCalendarDate(data.date)) {
    report(`frontmatter "date" must be an exact YYYY-MM-DD calendar day, found ${JSON.stringify(data.date ?? null)}`);
  }

  /** @type {string[]} */
  let tags = [];
  if (data.tags === undefined || data.tags === null) {
    tags = [];
  } else if (!Array.isArray(data.tags) || !data.tags.every(isCleanText)) {
    report('frontmatter "tags" must be a sequence of single-line strings');
  } else {
    tags = data.tags;
  }

  if (data.draft !== undefined && data.draft !== 'false') {
    report(`"draft: ${String(data.draft)}" was never approved for publication`);
  }

  if (data.lang !== undefined && data.lang !== destination.locale) {
    report(
      `frontmatter "lang: ${String(data.lang)}" contradicts the approved ${destination.locale} target`,
    );
  }

  // An absent key is normalized to the approved one; a key that is *present*
  // and disagrees is an editorial conflict. `??` cannot tell those apart —
  // `translationKey:` with no value parses to null, which is a statement — so
  // presence is read from the own property, not from the value.
  const approvedKey = entry.translationKey ?? null;
  if (Object.hasOwn(data, 'translationKey') && data.translationKey !== approvedKey) {
    report(
      `frontmatter "translationKey" is ${JSON.stringify(data.translationKey)} but the inventory `
        + `approved ${JSON.stringify(approvedKey)}`,
    );
  }

  if (approvedKey !== null && approvedKey !== destination.slug) {
    report(
      `approved translationKey ${JSON.stringify(approvedKey)} does not match target slug `
        + `${JSON.stringify(destination.slug)}`,
    );
  }

  const provenance = {
    editorialStatus: entry.editorialStatus,
    sourceCommit,
    maintenanceStatus: MAINTENANCE_STATUS,
  };
  for (const field of PROVENANCE_FIELDS) {
    if (data[field] !== undefined && data[field] !== provenance[field]) {
      report(
        `frontmatter "${field}" is ${JSON.stringify(data[field])} but the inventory records `
          + `${JSON.stringify(provenance[field])}`,
      );
    }
  }

  if (body.trim() === '') report('document has no body to publish');

  const rendered = blankCode(body);
  const imageReferences = typeof data.image === 'string' ? [data.image] : [];
  if (data.image !== undefined && !isCleanText(data.image)) {
    report('frontmatter "image" must be a single-line path');
  }

  const { paths: assets, issues: assetIssues } = collectAssetReferences(rendered, imageReferences);
  for (const issue of assetIssues) report(issue);

  const legacyLinks = collectLegacyLinks(rendered);

  if (issues.length > 0) return { contents: null, assets, legacyLinks, issues };

  /** @type {Record<string, string>} */
  const fields = {
    title: quoteScalar(/** @type {string} */ (data.title)),
    description: quoteScalar(/** @type {string} */ (data.description)),
    date: /** @type {string} */ (data.date),
    tags: `[${tags.map(quoteScalar).join(', ')}]`,
    lang: destination.locale,
    draft: 'false',
    editorialStatus: /** @type {string} */ (entry.editorialStatus),
    sourceCommit,
    maintenanceStatus: MAINTENANCE_STATUS,
  };

  if (typeof data.image === 'string') fields.image = quoteScalar(data.image);
  if (approvedKey !== null) fields.translationKey = approvedKey;

  const frontmatter = OUTPUT_FIELD_ORDER.filter(field => fields[field] !== undefined)
    .map(field => `${field}: ${fields[field]}\n`)
    .join('');

  return {
    contents: `---\n${frontmatter}---\n${body.replace(/\n+$/u, '')}\n`,
    assets,
    legacyLinks,
    issues,
  };
}

/** Whether a repository-relative destination is inside a root writes are allowed in. */
export function isAllowedDestination(path) {
  return (
    ALLOWED_DESTINATION_ROOTS.some(root => path.startsWith(root)) &&
    !path.split('/').some(segment => segment === '' || segment === '.' || segment === '..')
  );
}
