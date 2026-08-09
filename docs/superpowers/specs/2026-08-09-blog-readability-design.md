# Restato Labs Blog Readability Design

- **Date:** 2026-08-09
- **Status:** Approved design
- **Product:** Restato Labs Blog
**Production URL:** `https://blog.restatolabs.com`

## Context

The blog is correct, accessible, and intentionally restrained, but its desktop reading column is too narrow. The current `30rem` measure is roughly 480px and leaves excessive unused space on a wide screen. Long technical articles also lack local navigation, while the site follows the operating-system colour scheme without giving the reader a direct choice.

Readability is the primary product feature. The redesign must make long English and Korean technical articles easier to scan and read without turning the blog into a product-documentation portal.

## Goals

- Give article text a comfortable desktop measure while preserving short line lengths.
- Use a warm editorial identity with technical-document clarity.
- Add useful navigation to long articles without burdening short articles.
- Provide persistent system, light, and dark theme choices.
- Establish reusable semantic tokens and component rules for every page.
- Preserve the static-first architecture, accessibility, performance, SEO, structured data, advertising boundaries, and existing content routes.

## Non-goals

- No left-hand documentation tree, search application, account system, or client-side router.
- No content rewrite, taxonomy redesign, tag archive, or change to canonical URLs.
- No external webfont dependency.
- No change to analytics or advertising consent semantics.
- No ranking, indexing, traffic, or advertising-approval promise.

## Considered directions

### A. Quiet Technical

Sans-serif typography throughout, neutral surfaces, and restrained rust accents. This gives the clearest documentation feel but underplays the blog's editorial identity.

### B. Editorial Engineering — selected

Warm paper and charcoal surfaces, serif display typography, sans-serif body and interface typography, and restrained rust accents. This keeps the publication distinctive while preserving technical readability.

### C. Product Docs

Cool slate and blue styling with a denser documentation character. It offers strong utility but makes an independent engineering publication resemble a product manual.

## Design principles

1. **Reading before decoration.** Typography, measure, contrast, and hierarchy take priority over effects.
2. **Editorial titles, technical body.** Serif is reserved for the brand, page titles, and section titles; long-form body text and controls use sans serif.
3. **Progressive navigation.** A table of contents appears only when an article is long enough to benefit.
4. **Static first.** Content, headings, and table-of-contents links work without JavaScript. JavaScript enhances theme choice and current-section indication.
5. **Semantic tokens.** Components consume named roles instead of inventing colours or spacing values.
6. **Equivalent themes.** Light and dark modes express the same hierarchy and meet the same accessibility requirements.

## Design system

### Colour roles

| Role | Light | Dark | Purpose |
| --- | --- | --- | --- |
| Canvas | `#fbf7ef` | `#1d1916` | Page background |
| Surface | `#fffdf8` | `#26211d` | Cards and elevated regions |
| Surface subtle | `#f3eadc` | `#171411` | Code, notices, and quiet regions |
| Text | `#29231d` | `#f2e9dc` | Primary text |
| Text muted | `#665e55` | `#b8aa9a` | Metadata and secondary copy |
| Border | `#ded2c1` | `#4a4037` | Dividers and component boundaries |
| Accent | `#a24b2a` | `#e2a06f` | Links, focus, and active state |
| Accent strong | `#7f351c` | `#f0b98e` | Hover and emphasized state |

Final values may be adjusted only to meet or exceed WCAG AA contrast. Pure white and pure black are not used as page canvases.

### Typography

- Display stack: `Iowan Old Style`, `Palatino Linotype`, `Source Serif 4`, `Noto Serif KR`, Georgia, serif.
- Body and interface stack: system UI, Pretendard, `Apple SD Gothic Neo`, `Noto Sans KR`, `Segoe UI`, sans-serif.
- Mono stack: `ui-monospace`, `SFMono-Regular`, Menlo, Consolas, monospace.
- Mobile body: at least `1.0625rem`.
- Desktop article body: `1.125rem` with approximately `1.75` line height.
- Page title: responsive `clamp()` scale with a compact line height and no more than two visually dominant levels per page.
- Paragraph spacing and heading margins use the shared spacing scale; headings are never stranded at the bottom of a viewport when CSS fragmentation controls can prevent it.

### Measures and layout

- Global shell: maximum `75rem` with responsive gutters.
- English article measure: maximum `46rem`.
- Korean article measure: maximum `42rem`.
- Article with desktop table of contents: reading column plus a `12rem` to `14rem` navigation rail and a clear inter-column gap.
- Wide code blocks and tables may extend beyond the reading measure up to the article grid boundary.
- Only code and table wrappers may scroll horizontally on narrow screens; the page itself must not.
- Home cards use an auto-fitting grid with a practical minimum width. Two columns are the normal desktop layout; a third is allowed only when titles and descriptions retain a readable measure.

### Spacing, shape, and motion

- Use a small, named spacing scale derived from `0.25rem`, with article rhythm concentrated at `0.75rem`, `1rem`, `1.5rem`, `2rem`, `3rem`, and `4rem`.
- Borders provide most grouping. Shadows are subtle and reserved for elevated interactive surfaces.
- Corner radii remain modest; editorial content must not look like a collection of application widgets.
- Hover and theme transitions run for 150–200ms using opacity and colour.
- `prefers-reduced-motion` removes nonessential transitions.

## Page composition

### Shared header

The header retains the brand, trust-page navigation, language switch, and one theme control. Navigation remains compact and wraps safely on small screens. Every interactive target is at least 44px high and has a visible focus state.

### Home and listings

The home page uses a wider editorial introduction followed by a clear article section. Article cards prioritize title, date, description, then tags. The title remains the explicit link rather than making an entire card an ambiguous nested target.

### Article header

The header presents maintenance status, title, standfirst, publisher, date, and tags in that order. Metadata is visually quieter than the title and description. The article header aligns with the reading column even when the body participates in the wider table-of-contents grid.

### Article body

Body paragraphs use the locale-specific measure. Headings establish strong scan points. Block quotes, notices, inline code, fenced code, and tables each have distinct but quiet treatment. Advertising slots and the human-review notice remain visibly separate from editorial content.

## Components and behaviour

### Theme controller

An inline head script reads `restatolabs.theme`, whose valid values are `system`, `light`, and `dark`. It applies the resolved theme before first paint to avoid a colour flash. Invalid or unavailable storage falls back to `system`. With JavaScript disabled, CSS media queries continue to follow the operating-system preference.

### Theme switcher

The header control cycles `system → light → dark → system`, persists the choice when storage is available, and updates an accessible Korean or English label. State is communicated through text as well as an icon. Storage failures apply the selection to the current page without breaking navigation.

### Article layout

Astro's content renderer supplies the static heading list to the article component. The article layout receives only the headings it needs and owns the decision to render long-form navigation.

### Article table of contents

- Activate when the article has at least four `h2` headings.
- Render static anchor links for `h2` headings and their `h3` children.
- On desktop, place the table of contents in a sticky right rail.
- On mobile, place the same links in a native `details` disclosure near the article start.
- Use `aria-current="location"`, stronger weight, and a leading rule for the enhanced current-section state.
- If enhancement fails, every anchor remains visible and usable; no reading content is hidden.

### Design primitives

The existing shell, measure, stack, card, chip, notice, button, code, and table rules become documented primitives backed by semantic tokens. Page-specific rules may compose primitives but must not duplicate the theme palette or invent one-off spacing systems.

## Responsive behaviour

- Mobile first, with a single reading column and no viewport-level horizontal scrolling.
- The desktop table-of-contents rail appears only when both content length and viewport width justify it.
- Navigation, metadata, tags, and consent actions wrap without overlap.
- At 200% browser zoom, the layout reflows to a single column before text or controls collide.
- Theme and language controls remain reachable in the source-order keyboard flow.

## Accessibility requirements

- Normal text contrast is at least 4.5:1 in both themes.
- Focus indicators are visible against every surface.
- Long-form line length remains below approximately 80 Latin characters and approximately 40 Korean glyphs in the default presentation.
- Text remains resizable to 200% without page-level horizontal scrolling.
- Current table-of-contents position never relies on colour alone.
- The theme control has an accessible name that includes the active mode.
- Native landmarks, semantic headings, skip link, link underlines, and reduced-motion support remain intact.

## Performance and failure handling

- No external font request is introduced.
- The initial theme script is the only render-critical behaviour added and stays small and inline.
- Current-section tracking uses one shared observer and degrades to static links.
- Missing or malformed heading data disables the table of contents rather than the article.
- Unavailable `localStorage` never prevents theme switching for the current page.
- Existing analytics and advertising scripts remain gated by their independent production and consent rules.

## Verification

### Automated

- Unit tests for theme parsing, cycling, storage fallback, and resolved mode.
- Component tests for accessible theme labels and 44px control targets.
- Article tests for the short/long table-of-contents threshold and valid heading anchors.
- Rendering tests for English and Korean articles.
- Accessibility checks using axe and keyboard-focused Playwright coverage.
- Existing content inventory, publisher boundary, advertising placement, JSON-LD, route, and rendered-output tests remain green.
- `npm run verify` passes in the same production-like environment used by Cloudflare Pages.

### Visual

- Review at 375px, 768px, and 1440px.
- Review system, light, and dark states, including first paint and persisted reload.
- Review a short article, a long article, the English home, the Korean home, a trust page, code, a table, focus states, and 200% zoom.
- Confirm that mobile has no page-level horizontal overflow and that the desktop table of contents does not overlap the footer.

### Deployment

- Use a Cloudflare Pages preview before production merge.
- Verify canonical metadata, structured data, crawl directives, sitemap inventory, internal links, and representative rendering on the preview.
- After merge, verify the exact production commit at `https://blog.restatolabs.com`, all production routes, and the canonical `pages.dev` redirect.

## Acceptance criteria

The design is complete when the approved Editorial Engineering system is applied consistently, articles meet their locale-specific measures, long articles gain progressive navigation, all three theme modes work without first-paint flashing, accessibility and full repository verification pass, and the exact merged commit is confirmed on Cloudflare production.
