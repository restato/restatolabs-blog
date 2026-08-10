# Blog home branding and header controls design

**Date:** 2026-08-10
**Status:** Approved

## Goal

Make the Restato Labs blog home explain the publication at a glance, give the site a recognizable visual identity, and present language and color-scheme controls as one coherent utility group.

The change applies to both the English home at `/` and the Korean home at `/ko/`.

## Scope

- Add the supplied 1280 × 720 artwork as the home-page banner.
- Add the supplied 1254 × 1254 artwork as the circular profile image associated with the blog identity.
- Replace the long editorial introduction on both home pages with a compact overview.
- Remove Editorial policy from the header navigation only.
- Keep the Editorial policy pages, article references, footer link, and all other trust pages.
- Replace the text language switch with an icon-triggered language menu.
- Add a matching icon-triggered theme menu with Light, Dark, and System choices.
- Preserve the existing article archive and card ordering.

This change does not alter article content, content schemas, advertising, analytics, feeds, sitemap behavior, or publication policy.

## Home-page composition

The home begins with one branded profile block before the article archive:

1. A 16:9 banner spans the available content width. It uses the supplied landscape artwork, keeps its original composition, and crops only when needed on narrow screens.
2. The supplied square artwork appears as a circular profile image overlapping the lower edge of the banner. A paper-colored border separates it from the banner in both color schemes.
3. The identity block follows with the localized blog name and a short overview.
4. Three compact topic labels summarize the archive:
   - AI-assisted engineering
   - Developer tools and automation
   - Build and deployment
5. The article list follows directly after the overview.

The Korean home uses natural Korean equivalents for the title, summary, and topic labels. The English and Korean pages share the same visual structure.

The existing “What this blog publishes” and “How an article gets published” sections are removed from the home pages. Their detailed trust information remains available through About and Editorial policy pages and through footer links.

## Overview copy

The overview is deliberately short: one heading and no more than two sentences per locale. It should tell a new reader that Restato Labs publishes practical software-engineering notes drawn from systems it builds and operates, supported by checked primary sources. It should not repeat the editorial checklist or explain the publication workflow.

The document metadata descriptions remain accurate, concise summaries for search and sharing. They may be shortened to match the new overview, but the publisher identity and bilingual scope remain unchanged.

## Header navigation

The header keeps the Restato Labs brand and the About link. Editorial policy is removed from `HEADER_PAGES`, not from the trust-page registry, so it remains available everywhere outside the header where it is currently referenced.

The right side of the header contains two adjacent square utility controls:

- A Lucide-style `Languages` icon opens the language menu.
- A Lucide-style `SunMoon` icon opens the theme menu.

Both controls use the same dimensions, border, radius, hover treatment, focus ring, and minimum 44 px pointer target. Icons are rendered as inline SVG following Lucide geometry, which matches shadcn's icon language without introducing React, Radix, or the full shadcn scaffold into this Astro site.

## Language menu

The language menu contains English and 한국어. Selecting a language navigates to the translated counterpart supplied by the page's existing `translationPath` contract. The current language is identified visually with a check icon and programmatically with the appropriate selected state.

The trigger has a localized accessible name. Keyboard users can open the menu, move between choices, select an item, and dismiss it with Escape or by moving focus away. When a translated counterpart does not exist, the existing page contract continues to suppress unavailable navigation rather than inventing a route.

## Theme menu

The theme menu contains three explicit choices with Lucide-style icons:

- Light with `Sun`
- Dark with `Moon`
- System with `Monitor`

System is the default when no saved preference exists. A chosen preference is stored in `localStorage`. Light and Dark apply an explicit class or data attribute to the document root; System removes the explicit override and follows `prefers-color-scheme`.

A small inline bootstrap script runs before the page is painted, so a saved theme does not flash through the wrong color scheme. System mode continues to react when the operating-system preference changes. The selected option is marked with a check icon and an accessible selected state.

The existing color tokens remain the source of truth. Their dark values are moved from a media-query-only rule into selectors that support explicit Light, Dark, and System behavior without duplicating component styles.

## Responsive behavior

- On wide screens the brand, About link, language control, and theme control stay on one line.
- On narrow screens navigation may wrap, but the two utility buttons remain adjacent and retain their 44 px targets.
- The banner keeps a stable aspect ratio to avoid layout shift.
- The profile image scales down on small screens without obscuring the banner subject or overview heading.
- Menus align within the viewport and layer above page content.

## Assets and performance

The supplied images are copied into a dedicated public brand-assets directory with descriptive, ASCII filenames. Their intrinsic width and height are declared in markup to reserve layout space. The banner is the primary above-the-fold visual and loads normally; the smaller profile image may share browser caching but is not duplicated as encoded markup.

Both images receive useful localized alternative text. The profile image is not used as a decorative background because it carries the Restato Labs identity.

## Accessibility

- Icon-only triggers have localized accessible names and visible focus indicators.
- Menus expose trigger expansion state and selected items.
- Controls are usable with keyboard and pointer input.
- Images have meaningful localized alternative text.
- Text remains readable over the existing paper backgrounds; no text is placed directly over the artwork.
- Reduced-motion preferences remain honored, and the menus require no animation to function.

## Implementation boundaries

The implementation should extend the existing Astro components rather than initialize a shadcn application or add a React island. A focused header utility-menu component may be introduced if it keeps the two menu behaviors isolated and testable. Shared home branding markup should be extracted only when doing so reduces English/Korean duplication without hiding localized copy.

No unrelated redesign, typography replacement, article-card refactor, or trust-page rewrite is included.

## Verification

Automated verification must cover:

- `HEADER_PAGES` contains About but not Editorial policy.
- Footer and trust-page navigation still contain Editorial policy.
- English and Korean homes render the banner, profile image, concise overview, topic labels, and articles.
- Both language choices point to real localized routes.
- Theme choice persists and Light, Dark, and System produce the expected root state.
- Icon triggers have accessible names, expansion state, keyboard operation, and 44 px targets.
- No horizontal overflow occurs at a 375 px viewport.

Run the repository's full `npm run verify` command. Also inspect both home pages in a browser at desktop and mobile widths in Light, Dark, and System modes, checking the menus, image crop, profile overlap, article transition, and absence of a color-scheme flash.
