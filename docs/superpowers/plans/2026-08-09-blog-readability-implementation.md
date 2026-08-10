# Restato Labs Blog Readability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the approved Editorial Engineering design system to the Restato Labs Blog, with locale-aware reading widths, progressive article navigation, and persistent system/light/dark themes.

**Architecture:** Keep Astro's existing static-rendered content and shared layout boundaries. Add a small pure theme model, a first-paint theme controller, a header switcher, and a pure table-of-contents model fed by Astro's rendered heading metadata; CSS semantic tokens own the visual system and Playwright verifies the rendered behaviour.

**Tech Stack:** Astro 5.18.2, MDX 4.3.14, TypeScript 5.7.3, Tailwind CSS 3.4.19 preflight, Vitest 4.1.10, Playwright 1.61.1, axe-core 4.11.2, Cloudflare Pages.

## Global Constraints

- Editorial Engineering is the selected visual direction: warm editorial surfaces, serif display typography, sans-serif body and interface typography, and restrained rust accents.
- The global shell is at most `75rem`; English article text is at most `46rem`; Korean article text is at most `42rem`.
- Long-form navigation activates only when an article has at least four `h2` headings.
- Theme preference supports exactly `system`, `light`, and `dark`, stored under `restatolabs.theme`; invalid or unavailable storage falls back to `system`.
- No external webfont, client-side router, left documentation tree, search application, account system, content rewrite, taxonomy change, or canonical URL change.
- Normal text contrast is at least 4.5:1, interactive targets are at least 44px, and 200% zoom must not create page-level horizontal scrolling.
- Existing static HTML, SEO metadata, JSON-LD, sitemap, analytics consent, advertising boundaries, 63 production routes, and canonical redirect behaviour must remain intact.
- JavaScript enhances theme choice and current-section indication only; article content and table-of-contents links remain usable without it.
- Implementation starts from `origin/master` in an isolated worktree and uses a `codex/` branch.

---

## File map

### Create

- `design-system/MASTER.md` — durable source of truth for approved visual tokens and component rules.
- `src/lib/theme.ts` — pure theme types, validation, cycling, and system resolution.
- `src/lib/__tests__/theme.test.ts` — theme-model unit coverage.
- `src/components/ThemeController.astro` — first-paint theme resolution in `<head>`.
- `src/components/ThemeSwitcher.astro` — accessible three-state header control and browser persistence.
- `src/lib/articleToc.ts` — pure heading normalization and long-article threshold.
- `src/lib/__tests__/articleToc.test.ts` — table-of-contents model unit coverage.
- `src/components/ArticleToc.astro` — desktop sticky and mobile disclosure navigation.
- `src/components/TocLinks.astro` — one semantic nested-link renderer shared by desktop and mobile TOCs.
- `tests/e2e/readability.spec.ts` — computed-layout, theme, table-of-contents, reflow, and overflow checks.

### Modify

- `src/styles/global.css` — semantic theme tokens, typography, responsive shell, article grid, table of contents, cards, code, tables, and component states.
- `src/layouts/BaseLayout.astro` — locale hook and first-paint theme controller.
- `src/components/Header.astro` — theme switcher placement.
- `src/components/BlogArticle.astro` — heading input, article grid, and table-of-contents placement.
- `src/components/BlogCard.astro` — card hierarchy hooks only where existing classes are insufficient.
- `src/components/ui/PageShell.astro` — wide editorial header and consistent content measure hooks.
- `src/pages/[...slug].astro` — pass Astro's rendered heading metadata.
- `src/pages/ko/[...slug].astro` — pass Astro's rendered heading metadata.
- `tests/e2e/accessibility.spec.ts` — theme and table-of-contents keyboard and axe coverage.
- `tests/e2e/blog.spec.ts` — persistent theme navigation and static fallback assertions.
- `docs/deployment.md` — preview and production verification checklist for the redesign.

---

### Task 1: Persist the approved design system and semantic token contract

**Files:**
- Create: `design-system/MASTER.md`
- Modify: `src/styles/global.css`
- Test: `tests/e2e/readability.spec.ts`

**Interfaces:**
- Consumes: approved values from `docs/superpowers/specs/2026-08-09-blog-readability-design.md`.
- Produces: semantic CSS custom properties including `--color-canvas`, `--color-surface`, `--color-surface-subtle`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-accent`, `--color-accent-strong`, `--font-display`, `--font-body`, `--font-mono`, `--measure-en`, `--measure-ko`, and `--shell-max`.

- [ ] **Step 1: Generate the skill baseline, then make the approved specification authoritative**

Run:

```bash
python3 /Users/direcision/.codex/skills/ui-ux-pro-max/scripts/search.py \
  "engineering blog editorial readability technical documentation" \
  --design-system --persist -p "Restato Labs Blog"
```

Retain the generated `design-system/MASTER.md` structure, but replace conflicting recommendations with the exact approved colours, typography, measures, accessibility rules, and anti-patterns from the spec. The resulting document must explicitly say that the approved spec overrides generated suggestions.

- [ ] **Step 2: Write the failing rendered contrast test**

Create `tests/e2e/readability.spec.ts` with this first test:

```ts
import { expect, test } from '@playwright/test';
import { representativeRoutes } from './routes';

const routes = representativeRoutes();

test('keeps normal text readable in light and dark colour schemes', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto(routes.bilingual.en);
    const contrast = await page.locator('body').evaluate(element => {
      const parse = (value: string): number[] =>
        value.match(/[0-9.]+/gu)!.slice(0, 3).map(Number);
      const luminance = (rgb: number[]): number => {
        const [red, green, blue] = rgb.map(channel => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      const style = getComputedStyle(element);
      const foreground = luminance(parse(style.color));
      const background = luminance(parse(style.backgroundColor));
      return (Math.max(foreground, background) + 0.05)
        / (Math.min(foreground, background) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
});
```

- [ ] **Step 3: Run the focused browser test and confirm the contract is absent**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts --project=desktop --grep "normal text readable"
```

Expected: FAIL in at least one colour scheme because the approved surface/text contract is not applied yet.

- [ ] **Step 4: Replace the root palette and dimensions with semantic roles**

At the start of `src/styles/global.css`, define this contract and migrate existing consumers from `--ink`, `--paper`, `--rule`, `--accent`, `--font-serif`, `--font-sans`, `--measure`, and `--shell`:

```css
:root {
  color-scheme: light;
  --color-canvas: #fbf7ef;
  --color-surface: #fffdf8;
  --color-surface-subtle: #f3eadc;
  --color-text: #29231d;
  --color-text-muted: #665e55;
  --color-border: #ded2c1;
  --color-accent: #a24b2a;
  --color-accent-strong: #7f351c;
  --color-on-solid: #fffdf8;
  --font-display: 'Iowan Old Style', 'Palatino Linotype', 'Source Serif 4',
    'Noto Serif KR', Georgia, serif;
  --font-body: system-ui, -apple-system, 'Segoe UI', Pretendard,
    'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
  --shell-max: 75rem;
  --measure-en: 46rem;
  --measure-ko: 42rem;
  --gutter: 1.25rem;
  --radius-sm: 0.375rem;
  --radius-md: 0.625rem;
  --tap-size: 2.75rem;
}

:root[data-theme='dark'] {
  color-scheme: dark;
  --color-canvas: #1d1916;
  --color-surface: #26211d;
  --color-surface-subtle: #171411;
  --color-text: #f2e9dc;
  --color-text-muted: #b8aa9a;
  --color-border: #4a4037;
  --color-accent: #e2a06f;
  --color-accent-strong: #f0b98e;
  --color-on-solid: #1d1916;
}
```

Keep a `@media (prefers-color-scheme: dark)` fallback scoped to `:root:not([data-theme])` so the no-JavaScript system mode remains correct.

- [ ] **Step 5: Run the focused test and the existing Vitest suite**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts --project=desktop --grep "normal text readable"
npm test -- --run
```

Expected: the focused Playwright test passes and the existing Vitest suite remains green.

- [ ] **Step 6: Commit the design-system foundation**

```bash
git add design-system/MASTER.md src/styles/global.css tests/e2e/readability.spec.ts
git commit -m "feat: establish blog design system"
```

---

### Task 2: Add persistent system, light, and dark themes

**Files:**
- Create: `src/lib/theme.ts`
- Create: `src/lib/__tests__/theme.test.ts`
- Create: `src/components/ThemeController.astro`
- Create: `src/components/ThemeSwitcher.astro`
- Modify: `src/layouts/BaseLayout.astro`
- Modify: `src/components/Header.astro`
- Modify: `src/styles/global.css`
- Test: `tests/e2e/readability.spec.ts`

**Interfaces:**
- Produces: `ThemePreference = 'system' | 'light' | 'dark'`, `ResolvedTheme = 'light' | 'dark'`, `THEME_STORAGE_KEY = 'restatolabs.theme'`, `isThemePreference(value: unknown): value is ThemePreference`, `nextThemePreference(current: ThemePreference): ThemePreference`, and `resolveTheme(preference: ThemePreference, systemDark: boolean): ResolvedTheme`.
- Produces DOM state: `html[data-theme="light|dark"][data-theme-preference="system|light|dark"]` and a `themechange` custom event with `{ preference, resolved }`.
- Consumes: Task 1 semantic colour properties.

- [ ] **Step 1: Write failing unit tests for the complete state machine**

Create `src/lib/__tests__/theme.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { isThemePreference, nextThemePreference, resolveTheme } from '../theme';

describe('theme preference', () => {
  it.each(['system', 'light', 'dark'] as const)('accepts %s', value => {
    expect(isThemePreference(value)).toBe(true);
  });

  it.each([null, '', 'auto', 'sepia'])('rejects %s', value => {
    expect(isThemePreference(value)).toBe(false);
  });

  it('cycles system to light to dark to system', () => {
    expect(nextThemePreference('system')).toBe('light');
    expect(nextThemePreference('light')).toBe('dark');
    expect(nextThemePreference('dark')).toBe('system');
  });

  it('resolves system and explicit choices', () => {
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
```

- [ ] **Step 2: Run the unit test and confirm the module is missing**

Run: `npm test -- --run src/lib/__tests__/theme.test.ts`

Expected: FAIL because `src/lib/theme.ts` does not exist.

- [ ] **Step 3: Implement the pure theme model**

Create `src/lib/theme.ts`:

```ts
export const THEME_STORAGE_KEY = 'restatolabs.theme';
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = Exclude<ThemePreference, 'system'>;

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string'
    && THEME_PREFERENCES.includes(value as ThemePreference);
}

export function nextThemePreference(current: ThemePreference): ThemePreference {
  const index = THEME_PREFERENCES.indexOf(current);
  return THEME_PREFERENCES[(index + 1) % THEME_PREFERENCES.length];
}

export function resolveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  return preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
}
```

- [ ] **Step 4: Add first-paint and persisted-behaviour browser tests**

Append to `tests/e2e/readability.spec.ts`:

```ts
test('restores an explicit dark preference before the page is interactive', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('restatolabs.theme', 'dark'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'dark');
});

test('cycles and persists all three labelled theme modes', async ({ page }) => {
  await page.goto('/');
  const switcher = page.getByRole('button', { name: /theme|테마/iu });

  await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'light');
  await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'dark');
  await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');

  expect(await page.evaluate(() => localStorage.getItem('restatolabs.theme'))).toBe('system');
});
```

- [ ] **Step 5: Run the new browser tests and confirm the controls are absent**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts --project=desktop --grep "theme"
```

Expected: FAIL because no theme dataset or switcher exists.

- [ ] **Step 6: Implement `ThemeController.astro` and mount it in `<head>`**

`ThemeController.astro` must render a small `is:inline` script using `define:vars` for the key and valid preferences. Its first synchronous statements must:

```js
const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
let preference = 'system';
try {
  const stored = localStorage.getItem(storageKey);
  if (preferences.includes(stored)) preference = stored;
} catch {}
const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
document.documentElement.dataset.theme = resolved;
document.documentElement.dataset.themePreference = preference;
```

Import and render `<ThemeController />` in `BaseLayout.astro` immediately after `<meta name="viewport">`. Add `data-locale={locale}` to `<html>` for locale-aware CSS.

- [ ] **Step 7: Implement the accessible header switcher**

`ThemeSwitcher.astro` accepts `{ locale: BlogLocale }`, renders one `.theme-switcher` button with a 44px target, a decorative SVG using `aria-hidden="true"`, and a visible or visually-hidden localized state label. Its bundled script must read `data-theme-preference`, call the same three-state transition, tolerate read/write storage errors, update both datasets, update the label, and dispatch:

```ts
document.dispatchEvent(new CustomEvent('themechange', {
  detail: { preference, resolved },
}));
```

It must also listen to `matchMedia('(prefers-color-scheme: dark)')` changes while preference is `system`. Mount it after the language switch in `Header.astro`.

The component's bundled script must use this state transition shape, importing the pure helpers from `@/lib/theme`:

```ts
import {
  THEME_STORAGE_KEY,
  isThemePreference,
  nextThemePreference,
  resolveTheme,
  type ThemePreference,
} from '@/lib/theme';

const media = window.matchMedia('(prefers-color-scheme: dark)');
const button = document.querySelector<HTMLButtonElement>('[data-theme-switcher]');

function applyTheme(preference: ThemePreference): void {
  const resolved = resolveTheme(preference, media.matches);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = preference;
  button?.setAttribute('data-theme-preference', preference);
  button?.setAttribute('aria-label', button?.dataset[`${preference}Label`] ?? preference);
  document.dispatchEvent(new CustomEvent('themechange', {
    detail: { preference, resolved },
  }));
}

button?.addEventListener('click', () => {
  const raw = document.documentElement.dataset.themePreference;
  const current = isThemePreference(raw) ? raw : 'system';
  const next = nextThemePreference(current);
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}
  applyTheme(next);
});

media.addEventListener('change', () => {
  if (document.documentElement.dataset.themePreference === 'system') applyTheme('system');
});
```

- [ ] **Step 8: Run unit, browser, type, and accessibility checks**

Run:

```bash
npm test -- --run src/lib/__tests__/theme.test.ts
npx playwright test tests/e2e/readability.spec.ts --project=desktop --grep "theme"
npm run check
npx playwright test tests/e2e/accessibility.spec.ts --project=desktop
```

Expected: all commands pass; the switcher has an accessible name and no axe violation.

- [ ] **Step 9: Commit theme support**

```bash
git add src/lib/theme.ts src/lib/__tests__/theme.test.ts \
  src/components/ThemeController.astro src/components/ThemeSwitcher.astro \
  src/layouts/BaseLayout.astro src/components/Header.astro \
  src/styles/global.css tests/e2e/readability.spec.ts
git commit -m "feat: add persistent blog themes"
```

---

### Task 3: Apply the responsive editorial shell and listing hierarchy

**Files:**
- Modify: `src/styles/global.css`
- Modify: `src/components/ui/PageShell.astro`
- Modify: `src/components/BlogCard.astro`
- Test: `tests/e2e/readability.spec.ts`

**Interfaces:**
- Consumes: `html[data-locale]`, Task 1 semantic tokens, existing `.shell`, `.shell--reading`, `.measure`, `.card-grid`, and `.card` hooks.
- Produces: locale-aware `--reading-measure`, a `75rem` shell, a two-column normal desktop card grid with a conditional third column, and stable responsive gutters.

- [ ] **Step 1: Write failing layout tests using rendered geometry**

Append:

```ts
test('uses locale-aware readable measures on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const [path, maximum] of [[routes.bilingual.en, 736], [routes.bilingual.ko, 672]] as const) {
    await page.goto(path);
    const width = await page.locator('.prose').evaluate(element => element.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(maximum - 32);
    expect(width).toBeLessThanOrEqual(maximum + 1);
  }
});

test('uses the wide home shell without stretching prose', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  const shellWidth = await page.locator('main .shell').evaluate(element => element.getBoundingClientRect().width);
  const proseWidth = await page.locator('main .prose').first().evaluate(element => element.getBoundingClientRect().width);
  expect(shellWidth).toBeGreaterThan(1100);
  expect(proseWidth).toBeLessThanOrEqual(736);
});
```

- [ ] **Step 2: Run the layout tests and confirm the current 30rem measure fails**

Run: `npx playwright test tests/e2e/readability.spec.ts --project=desktop --grep "measure|wide home"`

Expected: FAIL because the article width is about 480px and the wide page reuses the narrow measure too aggressively.

- [ ] **Step 3: Implement locale-aware measures and responsive card layout**

Add and apply:

```css
html { --reading-measure: var(--measure-en); }
html[data-locale='ko'] { --reading-measure: var(--measure-ko); }

.shell { max-width: var(--shell-max); }
.shell--reading { max-width: calc(var(--reading-measure) + 2 * var(--gutter)); }
.measure,
.prose,
.lede { max-width: var(--reading-measure); }

@media (min-width: 48rem) {
  .card-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (min-width: 72rem) {
  .card-grid { grid-template-columns: repeat(3, minmax(20rem, 1fr)); }
}
```

Keep home prose constrained while allowing the page header and article grid to occupy the wide shell. Refine card padding, metadata hierarchy, border hover, and display-title usage without making the entire card a link.

- [ ] **Step 4: Run layout, content-boundary, and type checks**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts --project=desktop --grep "measure|wide home"
npm test -- --run src/lib/__tests__/publisherBoundary.test.ts
npm run check
```

Expected: all pass; no public-copy or route boundary changes.

- [ ] **Step 5: Commit the responsive shell**

```bash
git add src/styles/global.css src/components/ui/PageShell.astro \
  src/components/BlogCard.astro tests/e2e/readability.spec.ts
git commit -m "feat: widen editorial blog layout"
```

---

### Task 4: Add progressive long-article navigation

**Files:**
- Create: `src/lib/articleToc.ts`
- Create: `src/lib/__tests__/articleToc.test.ts`
- Create: `src/components/ArticleToc.astro`
- Modify: `src/components/BlogArticle.astro`
- Modify: `src/pages/[...slug].astro`
- Modify: `src/pages/ko/[...slug].astro`
- Modify: `src/styles/global.css`
- Test: `tests/e2e/readability.spec.ts`

**Interfaces:**
- Produces: `ArticleHeading { depth: number; slug: string; text: string }`, `ArticleTocItem { slug: string; text: string; children: ArticleTocChild[] }`, `ARTICLE_TOC_MIN_H2 = 4`, `buildArticleToc(headings: readonly ArticleHeading[]): ArticleTocItem[]`, and `shouldShowArticleToc(items: readonly ArticleTocItem[]): boolean`.
- `BlogArticle` gains `headings?: readonly ArticleHeading[]`, defaulting to `[]`.
- Consumes: Astro `render(document).headings` and Task 3 reading measures.

- [ ] **Step 1: Write failing pure-model tests**

Create `src/lib/__tests__/articleToc.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildArticleToc, shouldShowArticleToc } from '../articleToc';

describe('article table of contents', () => {
  it('groups h3 headings under the preceding h2 and ignores deeper or orphan headings', () => {
    const items = buildArticleToc([
      { depth: 3, slug: 'orphan', text: 'Orphan' },
      { depth: 2, slug: 'start', text: 'Start' },
      { depth: 3, slug: 'detail', text: 'Detail' },
      { depth: 4, slug: 'deep', text: 'Deep' },
    ]);
    expect(items).toEqual([
      { slug: 'start', text: 'Start', children: [{ slug: 'detail', text: 'Detail' }] },
    ]);
  });

  it('activates only at four h2 headings', () => {
    const make = (count: number) => Array.from({ length: count }, (_, index) => ({
      slug: `section-${index}`,
      text: `Section ${index}`,
      children: [],
    }));
    expect(shouldShowArticleToc(make(3))).toBe(false);
    expect(shouldShowArticleToc(make(4))).toBe(true);
  });
});
```

- [ ] **Step 2: Run the model test and confirm the module is missing**

Run: `npm test -- --run src/lib/__tests__/articleToc.test.ts`

Expected: FAIL because `src/lib/articleToc.ts` does not exist.

- [ ] **Step 3: Implement the pure table-of-contents model**

Create `src/lib/articleToc.ts`:

```ts
export interface ArticleHeading {
  depth: number;
  slug: string;
  text: string;
}

export interface ArticleTocChild {
  slug: string;
  text: string;
}

export interface ArticleTocItem extends ArticleTocChild {
  children: ArticleTocChild[];
}

export const ARTICLE_TOC_MIN_H2 = 4;

export function buildArticleToc(
  headings: readonly ArticleHeading[],
): ArticleTocItem[] {
  const items: ArticleTocItem[] = [];
  for (const heading of headings) {
    if (heading.depth === 2) {
      items.push({ slug: heading.slug, text: heading.text, children: [] });
    } else if (heading.depth === 3 && items.length > 0) {
      items.at(-1)!.children.push({ slug: heading.slug, text: heading.text });
    }
  }
  return items;
}

export function shouldShowArticleToc(items: readonly ArticleTocItem[]): boolean {
  return items.length >= ARTICLE_TOC_MIN_H2;
}
```

- [ ] **Step 4: Add the article component and data flow**

Change both route files from:

```ts
const { Content } = await render(route.document);
```

to:

```ts
const { Content, headings } = await render(route.document);
```

Pass `headings={headings}` to `BlogArticle`. Inside `BlogArticle`, normalize with `buildArticleToc`, render `ArticleToc` only when `shouldShowArticleToc` is true, and apply an `.article-layout--with-toc` class only in that state.

Replace the current `shell shell--reading` wrapper with `shell article-shell`, adding `article-shell--with-toc` only when `showToc` is true. Inside it, add one `article-layout` wrapper. Move the existing `<article>` into that wrapper and give it `class="article-main"`; do not change any of its header, prose, ad-slot, review-notice, or link children. Render `<ArticleToc items={tocItems} locale={locale} />` as the article's sibling, after the closing `</article>`, only when `showToc` is true. Keep the existing conditional ad-loader script after the `article-layout` wrapper so its one-per-page boundary is unchanged.

`ArticleToc.astro` must render two views from the same `items` prop:

```astro
<details class="article-toc article-toc--mobile">
  <summary>{copy.title}</summary>
  <TocLinks items={items} />
</details>
<nav class="article-toc article-toc--desktop" aria-label={copy.title}>
  <p class="article-toc__title">{copy.title}</p>
  <TocLinks items={items} />
</nav>
```

Create `src/components/TocLinks.astro` with the single responsibility of rendering nested anchor lists. Each anchor uses `href={`#${item.slug}`}` and `data-toc-link`; child anchors add `class="article-toc__child"`. `ArticleToc.astro` renders this component once inside the mobile disclosure and once inside the desktop navigation.

- [ ] **Step 5: Add static and enhanced behaviour tests**

Append browser assertions:

```ts
test('long article navigation targets real headings', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.bilingual.en);

  const navigation = page.locator('.article-toc--desktop');
  await expect(navigation).toBeVisible();
  const hashes = await navigation.locator('a[data-toc-link]').evaluateAll(links =>
    links.map(link => new URL((link as HTMLAnchorElement).href).hash.slice(1)));
  expect(hashes.length).toBeGreaterThanOrEqual(4);
  for (const hash of hashes) {
    expect(hash).toMatch(/^[a-z0-9-]+$/u);
    await expect(page.locator(`#${hash}`)).toHaveCount(1);
  }
});

test('mobile uses a native article navigation disclosure', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(routes.bilingual.en);
  await expect(page.locator('.article-toc--desktop')).toBeHidden();
  await expect(page.locator('details.article-toc--mobile')).toBeVisible();
});

test('marks the current article section without hiding static links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.bilingual.en);
  const target = page.locator('.prose h2').nth(1);
  const id = await target.getAttribute('id');
  expect(id).not.toBeNull();
  await target.scrollIntoViewIfNeeded();
  await expect(page.locator(`.article-toc--desktop a[href="#${id}"]`))
    .toHaveAttribute('aria-current', 'location');
});
```

The pure unit tests remain authoritative for the short/long threshold.

- [ ] **Step 6: Implement progressive current-section enhancement**

Use one `IntersectionObserver` in `ArticleToc.astro` to watch only heading IDs referenced by the TOC. When an entry becomes the current section, remove `aria-current` from all matching links and set it to `location` on links whose decoded hash matches the heading ID. If `IntersectionObserver` is unavailable, do nothing; static anchors remain fully usable.

- [ ] **Step 7: Implement responsive article-grid CSS**

Use a centered single column by default. At a desktop breakpoint that leaves room for both columns, use:

```css
.article-layout--with-toc {
  display: grid;
  grid-template-columns: minmax(0, var(--reading-measure)) minmax(12rem, 14rem);
  column-gap: 3rem;
  align-items: start;
}

.article-shell {
  max-width: calc(var(--reading-measure) + 2 * var(--gutter));
}

.article-shell--with-toc {
  max-width: calc(var(--reading-measure) + 17rem + 2 * var(--gutter));
}

.article-main { min-width: 0; }
.article-toc--desktop { position: sticky; top: 2rem; }
```

The article header, prose, ad slots, and review notice stay in the first column. Hide the desktop navigation and show native `details` below the desktop breakpoint; reverse those display states above it.

- [ ] **Step 8: Run model, browser, component, and full type checks**

Run:

```bash
npm test -- --run src/lib/__tests__/articleToc.test.ts
npx playwright test tests/e2e/readability.spec.ts --grep "table of contents|current section"
npm test -- --run src/components/__tests__/adPlacement.test.ts
npm run check
```

Expected: all pass; ad placement counts and mount boundaries are unchanged.

- [ ] **Step 9: Commit progressive navigation**

```bash
git add src/lib/articleToc.ts src/lib/__tests__/articleToc.test.ts \
  src/components/ArticleToc.astro src/components/TocLinks.astro \
  src/components/BlogArticle.astro src/pages/'[...slug].astro' \
  src/pages/ko/'[...slug].astro' src/styles/global.css \
  tests/e2e/readability.spec.ts
git commit -m "feat: add long-article navigation"
```

---

### Task 5: Finish long-form typography, code, table, and editorial boundaries

**Files:**
- Modify: `src/styles/global.css`
- Modify: `src/components/BlogArticle.astro`
- Test: `tests/e2e/readability.spec.ts`
- Test: `src/components/__tests__/adPlacement.test.ts`

**Interfaces:**
- Consumes: Task 1 tokens, Task 3 measures, Task 4 article grid.
- Produces: consistent display/body type hierarchy, wide-but-contained code and table wrappers, distinct advertisement and human-review boundaries, and no viewport overflow.

- [ ] **Step 1: Write failing typography and overflow tests**

Append:

```ts
test('uses editorial display type and technical body type', async ({ page }) => {
  await page.goto(routes.bilingual.en);
  const fonts = await page.evaluate(() => ({
    title: getComputedStyle(document.querySelector('.page-title')!).fontFamily,
    body: getComputedStyle(document.querySelector('.prose p')!).fontFamily,
    bodySize: Number.parseFloat(getComputedStyle(document.querySelector('.prose p')!).fontSize),
    bodyLineHeight: Number.parseFloat(getComputedStyle(document.querySelector('.prose p')!).lineHeight),
  }));
  expect(fonts.title).not.toBe(fonts.body);
  expect(fonts.bodyLineHeight / fonts.bodySize).toBeGreaterThanOrEqual(1.7);
});

test('never creates page-level horizontal overflow', async ({ page }) => {
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(routes.bilingual.en);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});
```

- [ ] **Step 2: Run the focused tests and observe the current hierarchy mismatch**

Run: `npx playwright test tests/e2e/readability.spec.ts --grep "editorial display|horizontal overflow"`

Expected: at least the typography contract fails before the final styles are applied.

- [ ] **Step 3: Implement the final prose rhythm and wide content rules**

Apply the approved typography and containment contract:

```css
body {
  font-family: var(--font-body);
  font-size: 1.0625rem;
  line-height: 1.7;
}

.brand,
.page-title,
.section-title,
.prose h2,
.prose h3,
.card__title {
  font-family: var(--font-display);
}

.article-layout,
.article-layout > *,
.prose,
.prose .table-scroll,
.prose pre {
  min-width: 0;
}

.prose p,
.prose li {
  line-height: 1.75;
}

.prose .table-scroll,
.prose pre {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
}

@media (min-width: 48rem) {
  .prose { font-size: 1.125rem; }
}
```

Use display type only for brand, `h1`, `h2`, `h3`, and card titles. Preserve focusable `.table-scroll` and semantic table display.

Style `.notice` and `[data-ad-placement]` with distinct labels, spacing, and borders using semantic tokens. Do not move, add, or remove ad mount points.

- [ ] **Step 4: Verify ad boundaries, overflow, and rendered structure**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts
npm test -- --run src/components/__tests__/adPlacement.test.ts
npm test -- --run src/lib/__tests__/renderedBoundary.test.ts
```

Expected: all pass; default builds still render no advertising nodes or vendor tokens.

- [ ] **Step 5: Commit long-form styling**

```bash
git add src/styles/global.css src/components/BlogArticle.astro \
  tests/e2e/readability.spec.ts src/components/__tests__/adPlacement.test.ts
git commit -m "feat: refine technical article typography"
```

---

### Task 6: Complete accessibility, keyboard, reflow, and theme regression coverage

**Files:**
- Modify: `tests/e2e/accessibility.spec.ts`
- Modify: `tests/e2e/blog.spec.ts`
- Modify: `tests/e2e/readability.spec.ts`
- Modify: `src/styles/global.css`
- Modify only if a test proves it necessary: `src/components/ThemeSwitcher.astro`, `src/components/ArticleToc.astro`

**Interfaces:**
- Consumes: complete rendered UI from Tasks 1–5.
- Produces: automated evidence for keyboard access, persistent theme state, accessible names, 200% reflow, both colour schemes, and table-of-contents fallback.

- [ ] **Step 1: Add failing keyboard and persistence coverage**

Add tests that:

```ts
test('theme choice survives navigation without changing analytics consent', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /theme/iu }).click();
  const preference = await page.locator('html').getAttribute('data-theme-preference');
  await page.goto('/ko/');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', preference!);
  await expect(page.locator('html')).not.toHaveAttribute('data-analytics-consent', preference!);
});

test('reflows at 200 percent without page-level horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 900 });
  await page.goto(routes.bilingual.ko);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
});
```

Extend keyboard traversal to require the theme switcher and mobile TOC summary to be reachable and visibly focused. Add both light and dark representative pages to the axe audit by setting the preference before navigation.

- [ ] **Step 2: Run all browser specs and capture actionable failures**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts \
  tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts
```

Expected: new tests fail only where implementation or styling still misses the approved contract.

- [ ] **Step 3: Apply the explicit reflow and target-size safety contract**

Ensure the final stylesheet contains these rules, correcting the responsible component rather than relaxing assertions:

```css
.theme-switcher,
.article-toc summary,
.article-toc a {
  min-height: var(--tap-size);
}

.theme-switcher,
.article-toc summary {
  display: inline-flex;
  align-items: center;
}

.article-layout,
.article-layout > *,
.site-header__inner,
.site-nav {
  min-width: 0;
}

@media (max-width: 63.99rem) {
  .article-layout--with-toc { display: block; }
  .article-toc--desktop { display: none; }
}

@media (min-width: 64rem) {
  .article-toc--mobile { display: none; }
}
```

If a contrast assertion fails, adjust only the affected semantic colour token and re-run axe; do not suppress the rule or weaken the required 4.5:1 ratio.

- [ ] **Step 4: Run both themes, both viewports, and all browser suites**

Run:

```bash
npx playwright test tests/e2e/readability.spec.ts \
  tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts
```

Expected: desktop and mobile projects pass with zero axe A/AA violations.

- [ ] **Step 5: Perform the explicit visual matrix**

Using the local preview, inspect English and Korean homes, one short article, one long article, and one trust page at 375px, 768px, and 1440px in system, light, and dark modes. At 200% zoom confirm reflow; tab through the skip link, header, theme control, mobile TOC, prose links, consent controls, and footer. Save screenshots under the ignored `artifacts/` directory and do not commit browser state or reports.

- [ ] **Step 6: Commit accessibility coverage and final corrections**

```bash
git add tests/e2e/accessibility.spec.ts tests/e2e/blog.spec.ts \
  tests/e2e/readability.spec.ts src/styles/global.css \
  src/components/ThemeSwitcher.astro src/components/ArticleToc.astro
git commit -m "test: verify readable blog experience"
```

Stage only paths actually changed.

---

### Task 7: Verify, preview, review, merge, and confirm production

**Files:**
- Modify: `docs/deployment.md`
- Generated but ignored: `artifacts/live-verification.json`, Playwright screenshots and reports.

**Interfaces:**
- Consumes: the complete implementation and existing Cloudflare Pages project `restatolabs-blog`.
- Produces: a reviewable PR, passing `quality` check, verified preview, merged production deployment, and exact-commit live evidence.

- [ ] **Step 1: Document the redesign-specific release checks**

Add a section to `docs/deployment.md` requiring theme-mode checks, locale measures, long/short TOC behaviour, 375/768/1440 viewport review, 200% reflow, canonical metadata, and exact commit verification. Keep account-side GA4, Search Console, Naver, and AdSense statuses separate from code deployment.

- [ ] **Step 2: Run a clean full local verification**

Run:

```bash
git diff --check
npm run verify
npx playwright test tests/e2e/readability.spec.ts \
  tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts
```

Expected: inventory passes; all Vitest tests pass; Astro reports zero diagnostics; all 63 routes build; rendered-output verification passes; all desktop and mobile browser tests pass.

- [ ] **Step 3: Commit release documentation**

```bash
git add docs/deployment.md
git commit -m "docs: add readability release checks"
```

- [ ] **Step 4: Push and create a ready pull request**

Create the ignored `artifacts/readability-pr-body.md` with this exact content:

```markdown
## Summary
- apply the approved Editorial Engineering design system
- add persistent system, light, and dark themes
- widen English and Korean reading measures without exceeding readable line lengths
- add progressive navigation to long articles

## Verification
- `npm run verify`
- `npx playwright test tests/e2e/readability.spec.ts tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts`
- manual 375px, 768px, 1440px, dark/light/system, keyboard, and 200% zoom matrix

## Deployment
- verify the Cloudflare preview before merge
- verify the exact merged commit, 63 routes, 63 sitemap URLs, and canonical redirect after merge
```

Then run:

```bash
git push -u origin codex/blog-readability-design
gh pr create --base master --head codex/blog-readability-design \
  --title "Improve Restato Labs blog readability" \
  --body-file artifacts/readability-pr-body.md
```

The PR body must summarize the Editorial Engineering system, three-state theme, locale measures, progressive TOC, automated results, manual visual matrix, and any unchanged external launch-service status.

- [ ] **Step 5: Verify the Cloudflare Pages preview**

Wait for GitHub `quality` and the Cloudflare preview check. On the deployment-specific preview URL, repeat representative light/dark, English/Korean, desktop/mobile, keyboard, no-overflow, metadata, and vendor-boundary checks. Do not use the production `pages.dev` hostname because it intentionally redirects to the custom domain.

- [ ] **Step 6: Merge only after all required evidence is green**

Use the repository's normal merge method. If GitHub CLI reports a local worktree checkout conflict after merging, immediately inspect the remote PR state before retrying; do not duplicate the merge or disturb another worktree.

- [ ] **Step 7: Wait for and verify the exact production deployment**

Resolve the merged `master` SHA, validate that it is a full SHA, wait until Cloudflare Pages reports that exact commit as the production deployment, then run:

```bash
READABILITY_MERGED_SHA="$(git ls-remote origin refs/heads/master | awk '{print $1}')"
test "${#READABILITY_MERGED_SHA}" -eq 40
node scripts/verify-live.mjs \
  --origin https://blog.restatolabs.com \
  --expected-commit "$READABILITY_MERGED_SHA" \
  --report artifacts/live-verification.json

curl -sS -o /dev/null -D - \
  'https://restatolabs-blog.pages.dev/ko/about/?utm_source=readability'
```

Expected: all 63 routes and 63 sitemap URLs pass at the exact commit; the production `pages.dev` hostname returns `301` to `https://blog.restatolabs.com/ko/about/?utm_source=readability` with path and query preserved.

- [ ] **Step 8: Record final deployment evidence separately from external services**

Update the CEO project deployment record with the merged source commit, Cloudflare deployment ID, verification timestamp, route count, sitemap count, and production URL. Continue to report GA4, Google Search Console, Naver Search Advisor, and AdSense site review as pending unless independently completed and observed.

---

## Completion evidence

- `design-system/MASTER.md` matches the approved specification.
- System, light, and dark themes work and persist without first-paint flashing.
- English and Korean article measures match the approved limits.
- Articles with at least four `h2` headings have progressive desktop/mobile navigation; shorter articles do not.
- Theme and table-of-contents controls are keyboard accessible, labelled, and axe-clean.
- 375px, 768px, 1440px, and 200% zoom checks show no page-level horizontal overflow.
- Existing content, SEO, JSON-LD, analytics, advertising, route, and release gates remain green.
- GitHub `quality`, Cloudflare preview, exact merged production commit, 63 routes, 63 sitemap URLs, TLS, custom domain, and canonical redirect are verified.
