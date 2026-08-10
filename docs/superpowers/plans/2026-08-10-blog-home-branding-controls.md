# Blog Home Branding and Header Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the supplied Restato Labs banner and profile artwork, replace the long bilingual home introduction with a compact blog overview, and unify language and Light/Dark/System controls in the header.

**Architecture:** A shared `HomeProfile.astro` component owns the branded home hero while each locale page supplies natural localized copy. The Astro header owns two dependency-free, Lucide-style utility menus; an early head component restores the saved theme before paint, and CSS tokens support explicit Light and Dark overrides plus System mode.

**Tech Stack:** Astro 5.18, TypeScript 5.7, Tailwind CSS 3.4, Vitest 4.1, Playwright 1.61, inline Lucide-compatible SVG.

## Global Constraints

- Apply the same structure to `/` and `/ko/`.
- Keep Editorial policy pages, footer links, article links, trust-page registry, feeds, sitemaps, analytics, and advertising behavior unchanged.
- Do not initialize shadcn, React, or Radix and do not add an icon dependency.
- Use inline Lucide-compatible SVG with localized accessible names and 44 px minimum pointer targets.
- System is the default theme and follows `prefers-color-scheme`; explicit Light or Dark choices persist in `localStorage`.
- Preserve article ordering and every existing article card.
- Keep the supplied artwork unchanged apart from responsive browser cropping.

---

### Task 1: Header navigation boundary

**Files:**
- Modify: `src/lib/__tests__/publisherBoundary.test.ts`
- Modify: `src/lib/publisher.ts`

**Interfaces:**
- Consumes: `TRUST_PAGES: readonly SitePage[]`
- Produces: `HEADER_PAGES: readonly SitePage[]` containing only the About page while `TRUST_PAGES` retains Editorial policy.

- [ ] **Step 1: Write the failing navigation-boundary test**

Import `HEADER_PAGES` and add:

```ts
it('keeps editorial policy in trust navigation but out of the masthead', () => {
  expect(HEADER_PAGES.map(page => page.key)).toEqual(['about']);
  expect(TRUST_PAGES.map(page => page.key)).toContain('editorial-policy');
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `npm test -- --run src/lib/__tests__/publisherBoundary.test.ts`

Expected: FAIL because `HEADER_PAGES` still contains `editorial-policy`.

- [ ] **Step 3: Restrict `HEADER_PAGES` to About**

Change the filter in `src/lib/publisher.ts` to:

```ts
export const HEADER_PAGES: readonly SitePage[] = TRUST_PAGES.filter(
  page => page.key === 'about',
);
```

- [ ] **Step 4: Run the focused test and verify it passes**

Run: `npm test -- --run src/lib/__tests__/publisherBoundary.test.ts`

Expected: PASS, including all trust-page coverage assertions.

- [ ] **Step 5: Commit the navigation boundary**

```bash
git add src/lib/publisher.ts src/lib/__tests__/publisherBoundary.test.ts
git commit -m "feat: simplify blog header navigation"
```

### Task 2: Branded bilingual home overview

**Files:**
- Create: `public/images/brand/restato-labs-profile.jpg`
- Create: `public/images/brand/restato-labs-banner.jpg`
- Create: `src/components/HomeProfile.astro`
- Modify: `src/pages/index.astro`
- Modify: `src/pages/ko/index.astro`
- Modify: `src/styles/global.css`
- Modify: `src/lib/__tests__/renderedBoundary.test.ts`

**Interfaces:**
- Consumes: localized `title`, `description`, `topics`, `bannerAlt`, and `profileAlt` props.
- Produces: one `.home-profile` region with `/images/brand/restato-labs-banner.jpg`, `/images/brand/restato-labs-profile.jpg`, a single page `h1`, the concise overview, and three topic chips.

- [ ] **Step 1: Add failing rendered-home assertions**

Add a rendered-boundary test that checks both home pages:

```ts
it('renders the branded overview on both homes without the editorial checklist', () => {
  for (const route of ['/', '/ko/']) {
    const html = pageAt(route).html;
    expect(html).toContain('/images/brand/restato-labs-banner.jpg');
    expect(html).toContain('/images/brand/restato-labs-profile.jpg');
    expect(html).toContain('class="home-profile"');
    expect(html.match(/class="topic-chip"/gu)).toHaveLength(3);
  }

  expect(pageAt('/').html).not.toContain('How an article gets published');
  expect(pageAt('/ko/').html).not.toContain('글이 발행되기까지');
});
```

- [ ] **Step 2: Run the rendered-boundary test and verify it fails**

Run: `npm test -- --run src/lib/__tests__/renderedBoundary.test.ts`

Expected: FAIL because the assets and `.home-profile` markup do not exist.

- [ ] **Step 3: Copy the supplied assets with stable public names**

Copy the 1254 × 1254 source to `public/images/brand/restato-labs-profile.jpg` and the 1280 × 720 source to `public/images/brand/restato-labs-banner.jpg`. Confirm dimensions with:

```bash
sips -g pixelWidth -g pixelHeight public/images/brand/restato-labs-profile.jpg public/images/brand/restato-labs-banner.jpg
```

Expected: profile 1254 × 1254; banner 1280 × 720.

- [ ] **Step 4: Create `HomeProfile.astro`**

Define the localized interface and render reserved image dimensions:

```astro
---
interface Props {
  title: string;
  description: string;
  topics: readonly string[];
  bannerAlt: string;
  profileAlt: string;
}

const { title, description, topics, bannerAlt, profileAlt } = Astro.props;
---

<header class="home-profile">
  <img class="home-profile__banner" src="/images/brand/restato-labs-banner.jpg" width="1280" height="720" alt={bannerAlt} />
  <div class="home-profile__identity">
    <img class="home-profile__avatar" src="/images/brand/restato-labs-profile.jpg" width="1254" height="1254" alt={profileAlt} />
    <div class="home-profile__copy">
      <p class="eyebrow">Restato Labs</p>
      <h1 class="page-title">{title}</h1>
      <p class="lede">{description}</p>
      <ul class="topic-list" aria-label={title}>
        {topics.map(topic => <li class="topic-chip">{topic}</li>)}
      </ul>
    </div>
  </div>
</header>
```

- [ ] **Step 5: Replace both long home introductions**

Render `HomeProfile` inside a wide `.shell`, followed directly by the localized Articles/글 목록 heading and the unchanged article grid. Use these localized topic labels:

```ts
// English
['AI-assisted engineering', 'Developer tools and automation', 'Build and deployment']

// Korean
['AI 활용 엔지니어링', '개발 도구와 자동화', '빌드와 배포']
```

Use at most two overview sentences per locale and remove the home-only editorial workflow prose and now-unused `CONTACT_EMAIL`, `PageShell`, and `trustPage` imports.

- [ ] **Step 6: Add responsive profile styles**

Add focused `.home-profile`, banner, avatar, identity, topic-list, and topic-chip rules. Use `aspect-ratio: 16 / 9`, `object-fit: cover`, a circular avatar with a paper-colored border, a negative top margin for overlap, and mobile sizing that cannot exceed the viewport. Do not place text over the banner.

- [ ] **Step 7: Run the rendered boundary and focused build**

Run: `npm test -- --run src/lib/__tests__/renderedBoundary.test.ts && npm run check`

Expected: PASS with one `h1` per page and no missing asset/type errors.

- [ ] **Step 8: Commit the branded home**

```bash
git add public/images/brand src/components/HomeProfile.astro src/pages/index.astro src/pages/ko/index.astro src/styles/global.css src/lib/__tests__/renderedBoundary.test.ts
git commit -m "feat: add branded blog home overview"
```

### Task 3: Unified language and theme menus

**Files:**
- Create: `src/components/ThemeBootstrap.astro`
- Modify: `src/layouts/BaseLayout.astro`
- Modify: `src/components/Header.astro`
- Modify: `src/styles/global.css`
- Modify: `tests/e2e/blog.spec.ts`
- Modify: `tests/e2e/accessibility.spec.ts`

**Interfaces:**
- Consumes: `locale`, `translationPath`, existing theme tokens, `prefers-color-scheme`, and localStorage.
- Produces: `#language-menu-trigger`, `#theme-menu-trigger`, menus with selected states, and the `restatolabs.theme` preference whose values are `light | dark | system`.

- [ ] **Step 1: Add failing browser tests for menu behavior**

Add tests that assert:

```ts
await expect(page.getByRole('button', { name: 'Change language' })).toHaveAttribute('aria-expanded', 'false');
await page.getByRole('button', { name: 'Change language' }).click();
await expect(page.getByRole('link', { name: '한국어' })).toHaveAttribute('href', '/ko/');

await page.getByRole('button', { name: 'Choose color theme' }).click();
await page.getByRole('menuitemradio', { name: 'Dark' }).click();
await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
expect(await page.evaluate(() => localStorage.getItem('restatolabs.theme'))).toBe('dark');

await page.getByRole('button', { name: 'Choose color theme' }).click();
await page.getByRole('menuitemradio', { name: 'System' }).click();
await expect(page.locator('html')).not.toHaveAttribute('data-theme');
```

Add keyboard coverage that opens each trigger with Enter, dismisses with Escape, and verifies both triggers have computed width and height of at least 44 px.

- [ ] **Step 2: Run the focused browser tests and verify they fail**

Run: `npm run build && npx playwright test tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts`

Expected: FAIL because the two menu buttons and theme persistence do not exist.

- [ ] **Step 3: Add the early theme bootstrap**

Create `ThemeBootstrap.astro` with an inline head script that reads `restatolabs.theme`. Set `document.documentElement.dataset.theme` only for `light` or `dark`; remove it for missing, invalid, or `system` values. Import and render it near the start of `<head>` in `BaseLayout.astro`.

- [ ] **Step 4: Replace the header text switch with two icon menus**

Keep the About link. Add matching icon buttons using inline Lucide `Languages` and `SunMoon` paths. Add localized menu labels and option text, link language choices only to real current/counterpart routes, and use `role="menuitemradio"` plus `aria-checked` for theme choices. Include visually hidden text for every icon-only control.

- [ ] **Step 5: Implement dependency-free menu interaction**

In the header client script:

```ts
type ThemePreference = 'light' | 'dark' | 'system';
const THEME_KEY = 'restatolabs.theme';

function applyTheme(preference: ThemePreference): void {
  if (preference === 'light' || preference === 'dark') {
    document.documentElement.dataset.theme = preference;
  } else {
    delete document.documentElement.dataset.theme;
  }
}
```

Open one menu at a time, synchronize `aria-expanded` and `aria-checked`, persist theme choices, close on outside click or Escape, and return focus to the dismissed trigger. System mode relies on the existing media query and therefore responds to operating-system changes without a page reload.

- [ ] **Step 6: Extend the token selectors and menu styles**

Retain light tokens in `:root`, apply dark tokens to `:root[data-theme='dark']`, and make the dark media-query selector `:root:not([data-theme='light'])`. Add shared utility-button, popover, menu-item, selected-check, and visually-hidden styles. Keep both triggers at least `var(--tap)` square and prevent popovers from crossing the viewport edge.

- [ ] **Step 7: Run browser and accessibility verification**

Run: `npm run build && npx playwright test tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts`

Expected: PASS for language links, Light/Dark/System persistence, keyboard dismissal, target size, and Axe audits.

- [ ] **Step 8: Commit the unified controls**

```bash
git add src/components/ThemeBootstrap.astro src/layouts/BaseLayout.astro src/components/Header.astro src/styles/global.css tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts
git commit -m "feat: unify language and theme controls"
```

### Task 4: Full verification and visual QA

**Files:**
- Modify only if a verification failure identifies a defect in files changed by Tasks 1–3.

**Interfaces:**
- Consumes: the complete implementation.
- Produces: a clean, production-buildable branch with verified bilingual desktop/mobile UI.

- [ ] **Step 1: Run the complete repository gate**

Run: `npm run verify`

Expected: inventory validation, all Vitest tests, Astro check, production build, sitemap generation, and dist verification all PASS.

- [ ] **Step 2: Inspect both homes at desktop and mobile widths**

Start `npm run dev -- --host 127.0.0.1`, then inspect `/` and `/ko/` at 1440 × 1000 and 375 × 812. Verify banner crop, avatar overlap, overview length, three chips, article transition, adjacent utility controls, menu viewport containment, and absence of horizontal overflow.

- [ ] **Step 3: Inspect Light, Dark, and System**

For both home routes, select all three theme options. Reload after explicit Light and Dark selections to confirm persistence. Select System, emulate both system color schemes, and confirm the site follows each without leaving a `data-theme` override.

- [ ] **Step 4: Check the final diff and worktree**

Run:

```bash
git diff --check
git status --short
git log --oneline -5
```

Expected: no whitespace errors; only intentional implementation files appear; all task commits are present.

- [ ] **Step 5: Commit any verification-only correction**

If and only if Steps 1–4 required a correction:

```bash
git add src/lib/publisher.ts src/lib/__tests__/publisherBoundary.test.ts \
  src/lib/__tests__/renderedBoundary.test.ts src/components/HomeProfile.astro \
  src/components/ThemeBootstrap.astro src/components/Header.astro \
  src/layouts/BaseLayout.astro src/pages/index.astro src/pages/ko/index.astro \
  src/styles/global.css tests/e2e/blog.spec.ts tests/e2e/accessibility.spec.ts \
  public/images/brand/restato-labs-profile.jpg \
  public/images/brand/restato-labs-banner.jpg
git commit -m "fix: polish blog home controls"
```
