# Restato Labs Blog — Master Design System

> **Authority:** The approved [Blog Readability Design](../docs/superpowers/specs/2026-08-09-blog-readability-design.md) is authoritative and overrides any generated design-system suggestions that conflict with this document.

## Product and design direction

- **Product:** Restato Labs Blog, a static technical publication.
- **Selected direction:** Editorial Engineering — warm paper and charcoal surfaces, serif display typography, technical sans-serif body copy, and restrained rust accents.
- **Principles:** reading before decoration; editorial titles with technical body type; progressive navigation; static-first delivery; semantic tokens; equivalent light and dark themes.

## Colour roles

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| Canvas | `#fbf7ef` | `#1d1916` | Page background |
| Surface | `#fffdf8` | `#26211d` | Cards and elevated regions |
| Surface subtle | `#f3eadc` | `#171411` | Code, notices, and quiet regions |
| Text | `#29231d` | `#f2e9dc` | Primary text |
| Text muted | `#665e55` | `#b8aa9a` | Metadata and secondary copy |
| Border | `#ded2c1` | `#4a4037` | Dividers and component boundaries |
| Accent | `#a24b2a` | `#e2a06f` | Links, focus, and active state |
| Accent strong | `#7f351c` | `#f0b98e` | Hover and emphasized state |
| On solid | `#fffdf8` | `#1d1916` | Text on solid controls |

Use these semantic roles only; components must not introduce one-off palette values. Pure white and pure black are not page canvases.

## Typography

- **Display:** `'Iowan Old Style', 'Palatino Linotype', 'Source Serif 4', 'Noto Serif KR', Georgia, serif` for the brand, page titles, section titles, and article headings.
- **Body/interface:** `system-ui, -apple-system, 'Segoe UI', Pretendard, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif` for long-form copy and controls.
- **Mono:** `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace` for code.
- Mobile body is at least `1.0625rem`; desktop article body is `1.125rem` with approximately `1.75` line height.
- Use responsive `clamp()` page titles with compact line height. Do not create more than two visually dominant type levels per page.

## Layout, spacing, and shape

- Global shell maximum: `75rem`; responsive gutter: `1.25rem` minimum and `2rem` at desktop.
- English reading measure: `46rem`; Korean reading measure: `42rem`.
- Desktop table-of-contents layouts reserve a `12rem`–`14rem` rail and a clear gap.
- Use a named spacing scale derived from `0.25rem`, with editorial rhythm at `0.75rem`, `1rem`, `1.5rem`, `2rem`, `3rem`, and `4rem`.
- Use modest `0.375rem` and `0.625rem` radii. Borders group most content; shadows are reserved for elevated interactive surfaces.

## Component rules

- Preserve the compact shared header, trust-page navigation, language switch, and one theme control.
- Article cards present title, date, description, then tags. The title is the explicit link; cards are not ambiguous nested links.
- Article headers order maintenance status, title, standfirst, publisher, date, and tags.
- Code, tables, notices, inline code, block quotes, advertising slots, and human-review notices have quiet, distinct boundaries using semantic tokens.
- Only code and table wrappers may scroll horizontally on narrow viewports; pages may not.

## Accessibility and responsive rules

- Normal text contrast is at least `4.5:1` in both themes.
- Interactive targets are at least `44px` high and show a visible focus indicator on every surface.
- Links retain underlines; current navigation state never relies on colour alone.
- At 200% zoom, layouts reflow to one column before text or controls collide.
- Respect `prefers-reduced-motion`; colour and opacity transitions last `150ms`–`200ms` when motion is allowed.
- System colour preference remains the no-JavaScript fallback. Theme choices may enhance it but must not block reading.

## Anti-patterns

- Do not turn the blog into a product-documentation portal: no left documentation tree, search app, account system, or client-side router.
- Do not add external webfont dependencies.
- Do not use decorative effects ahead of typography, contrast, measure, and hierarchy.
- Do not duplicate theme palettes or invent page-specific spacing systems.
- Do not use page-level horizontal scrolling, pure-white or pure-black canvases, or oversized application-widget radii.
- Do not hide reading content when table-of-contents enhancement fails.
