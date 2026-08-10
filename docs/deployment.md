# Deploying the Restato Labs blog

This describes how the blog is built and how a release is proved. The first
production deployment was completed on 2026-08-09. Cloudflare Pages serves the
`master` branch at `https://blog.restatolabs.com`, and the production
`pages.dev` hostname redirects to that canonical origin while preserving the
path and query string.

## Current production status

- Pages project: `restatolabs-blog`
- Production branch: `master`
- Initial verified application commit: `12fbaa7c86a40c63da90d91b9f9cf1bc244696d9`
- Initial verified application deployment ID: `c070ffe3-b4e8-4d62-bb08-3df38060b495`
- Live verification: 63 direct-200 routes and 63 sitemap URLs passed
- Production domain: DNS, TLS and Pages association active
- `restatolabs-blog.pages.dev`: 301 redirect active with path and query preservation
- Preview environment: `PUBLIC_SITE_ENV=preview`, advertising disabled, no production-origin declaration

## Cloudflare Pages — Git integration settings

Set these exactly. They are the settings the repository is built and tested for;
a different build command or output directory produces a deployment this
repository cannot verify.

```text
Repository:               restato/restatolabs-blog
Production branch:        master
Build command:            npm run verify
Build output directory:   dist
Node version:             22.17.0
Production domain:        blog.restatolabs.com
Pages domain:             restatolabs-blog.pages.dev
```

The build command is `npm run verify` rather than `npm run build` on purpose.
`verify` runs the content-inventory check, the unit suite, the type check and
then the build — and the build ends in `scripts/verify-dist.mjs`, which refuses
to finish on output that should not ship. A deployment therefore cannot exist
for a tree that fails the gate.

`Node version` is set through a `NODE_VERSION` build environment variable, or by
Pages reading `engines.node` from `package.json`, which already pins `22.17.0`.
Both must agree.

## Environment separation

Production and preview are configured **separately** in Pages. Preview must
never be able to measure real traffic or serve advertising, and the variables
below are what enforce that — together with `src/lib/runtimeEnvironment.ts`,
which disables every vendor unless the environment says `production` *and* the
canonical origin is exactly `https://blog.restatolabs.com`.

| Variable | Production | Preview |
| --- | --- | --- |
| `PUBLIC_SITE_ENV` | `production` | `preview` |
| `PUBLIC_SITE_ORIGIN` | `https://blog.restatolabs.com` | the preview URL, or leave unset |
| `PUBLIC_GA_ID` | *(empty — see below)* | empty |
| `PUBLIC_ADSENSE_ENABLED` | `false` | `false` |
| `PUBLIC_ADSENSE_CLIENT` | empty | empty |
| `PUBLIC_ADSENSE_SLOT_IN_BODY` | empty | empty |
| `PUBLIC_ADSENSE_SLOT_AFTER_BODY` | empty | empty |

Every one of these is a `PUBLIC_` variable, meaning its value is compiled into
the published HTML and is readable by anyone. **No secret belongs in any of
them**, and none is needed: this site calls no authenticated API.

A note on `PUBLIC_SITE_ORIGIN`: an explicitly *blank* value is treated as a
declaration that resolves to nothing, and disables every vendor. Only an absent
variable falls back to the origin `astro.config.mjs` declares. That asymmetry is
deliberate — a deployment that blanks the variable is misconfigured, and a
misconfigured deployment must not be validated as production.

## Analytics and advertising: currently off, and why

- **No live GA4 property exists.** `PUBLIC_GA_ID` is empty, so no measurement is
  configured and no Google endpoint appears anywhere in the output. When a real
  property exists, setting the ID switches on a loader that still runs only
  after a visitor allows it through the on-page consent control, and the consent
  banner and both privacy pages automatically change to name Google Analytics.
- **No live AdSense account exists.** `PUBLIC_ADSENSE_ENABLED` is `false`, there
  is no publisher ID, there are no slot IDs, and **no `public/ads.txt`** — an
  `ads.txt` naming a publisher we are not would be a false declaration to the
  advertising network. Before advertising may be enabled, all four preconditions
  in `.env.example` must hold, including a Google-certified consent management
  platform. The site's analytics control is **not** one: it governs measurement
  only, and reading it as advertising permission would serve ads on a consent
  nobody gave.

## Commit evidence

Cloudflare Pages publishes no response header naming the source commit a
deployment was built from. Without one, a live check can confirm that *a* site
is serving and cannot confirm *which* commit it is serving — so the deployment
states it itself.

On the production surface only, `BaseLayout.astro` renders:

```html
<meta name="restatolabs:deployment-commit" content="<40-hex-sha>">
```

The value comes from `CF_PAGES_COMMIT_SHA`, which Pages sets from the commit it
actually checked out. It is validated as forty lowercase hex characters and is
never invented: an absent or malformed value renders no marker at all, and live
verification then fails for want of evidence rather than passing on a guess. A
non-Pages builder can supply the same fact as `PUBLIC_DEPLOYMENT_COMMIT`. A
commit SHA of a public repository is not sensitive, and nothing else about the
build environment is exposed.

## Proving a release

Two rules, both learned the hard way:

1. **The proof is the canonical branch commit and the exact production URL.**
   Not a preview URL, not `restatolabs-blog.pages.dev`, not a redirect that
   happens to land somewhere reasonable.
2. **A cache-busted success is not proof.** Appending a query string to defeat
   the edge cache tests a URL nobody visits. Verification must request the
   canonical address as a reader would, and a cross-origin redirect is a failure
   rather than something to follow.

Once a production deployment exists:

```bash
node scripts/verify-live.mjs \
  --origin https://blog.restatolabs.com \
  --expected-commit "$(git rev-parse origin/master)" \
  --report artifacts/live-verification.json
```

`--origin` accepts only `https://blog.restatolabs.com`. There is deliberately no
flag to check anything else: a report headed "passed" for a preview URL would
look identical to real evidence and be worth nothing.

It fetches `robots.txt`, `sitemap.xml`, `llms.txt`, both feeds and **every page
the sitemap names**, with bounded concurrency and a per-request timeout, and
fails on:

- a non-200, a transport failure or a timeout;
- **any redirect at all, same-origin included.** Exact-URL evidence means a
  direct 200. `/example/` redirecting to `/example/index.html` is still not
  `/example/`, and a report that followed one would attest to a URL nobody
  checked;
- a missing, duplicated or mismatched canonical or title, or a wrong `lang`;
- structured data that is missing or unparseable, declares an `inLanguage` that
  contradicts the page, or names a publisher other than Restato Labs — and a
  `BlogPosting` whose `url` is not the page canonical or that does not name
  Restato Labs as both author and publisher. Site-wide `Organization` and
  `WebSite` documents may correctly identify the production root;
- an alternate that is off-origin, unserved or not reciprocated;
- a sitemap `loc` that is not a canonical on-origin URL (credentials, a query, a
  fragment, a relative path or a non-round-tripping spelling all fail), a
  sitemap that disagrees with what is served or lists a URL twice, and a listed
  page that asks not to be indexed;
- a feed that is not RSS 2.0, or an item whose `link` or `guid` is missing, not
  a canonical on-origin URL, not a page the sitemap serves, in the wrong locale,
  or disagrees between the two;
- a forbidden host — the old origin, a preview host, a loopback — named anywhere
  in `robots.txt`, `sitemap.xml`, `llms.txt`, either feed, or any page;
- any advertising markup;
- a deployment-commit marker that is missing, duplicated, malformed or not the
  expected commit, and a deployment serving more than one commit.

`artifacts/live-verification.json` records pass/fail, the origin, the expected
and observed commit, a UTC timestamp, per-route status, title, canonical, lang,
schema types, alternates and ad count, the discovery results, and every issue.

Two properties make it evidence rather than decoration:

- **The target is cleared before the first request, and the final write is
  atomic.** A run that cannot finish therefore leaves an *absence*, which is
  unmistakable — not yesterday's passing report sitting at the path a reader
  treats as today's evidence.
- **`observedDeploymentId` is `null`, on purpose**, with the reason recorded
  alongside it. Cloudflare Pages exposes no stable deployment identifier in a
  response header, and a sitemap URL is not one — it names an address, not a
  build. The field to trust for provenance is `observedCommit`: the commit the
  deployment itself renders.

`artifacts/` is git-ignored; the file is evidence to attach, not to commit.

## Readability redesign release checks

Run this checklist on the Cloudflare preview before merge and repeat the
production checks after the exact merged commit is deployed:

- Confirm the system, light and dark theme states apply before first paint,
  persist across English/Korean navigation, and do not change analytics consent.
- At 1440px, confirm English article prose stays within 46rem and Korean prose
  stays within 42rem. Home-page cards may use the wider 75rem editorial shell.
- Confirm an article with four or more `h2` headings has a mobile disclosure
  below 64rem and a desktop sticky rail from 64rem. A rendered three-heading
  article must expose neither TOC variant nor the TOC layout modifier.
- Inspect representative English and Korean home, short article, long article,
  and trust page surfaces at 375px, 768px and 1440px in system/light/dark.
- At actual browser zoom 200%, verify the header, article, code, tables and TOC
  reflow without page-level horizontal scrolling. Complete one full Tab cycle
  through the skip link, header links, theme control, mobile TOC, prose links,
  footer links and consent buttons, with visible focus at every stop.
- Confirm each preview page keeps its expected title, description, canonical,
  `hreflang`, JSON-LD, robots and sitemap behavior. Preview traffic must not
  carry production analytics or advertising configuration.
- Before merge, require the GitHub `quality` check and Cloudflare preview to be
  green. After merge, resolve the 40-character `origin/master` SHA, wait for the
  Cloudflare production deployment that names that exact commit, and run
  `scripts/verify-live.mjs` against `https://blog.restatolabs.com`.
- Keep GA4, Google Search Console, Naver Search Advisor and AdSense console
  status separate from source deployment. Never mark those account-side steps
  complete without independently observed console evidence.

## Continuous integration

`.github/workflows/quality.yml` provides the required check, job name `quality`.
It runs `npm ci`, `npm run verify`, installs Chromium, and runs the browser
suite against the build that just passed the gate. It has `contents: read` and
nothing more, and it does not deploy. Live verification is deliberately not in
CI: it needs a deployment to exist, and a check that silently passes when there
is nothing to check is worse than no check.

## Launch checklist

- [x] Create the Cloudflare Pages project and connect `restato/restatolabs-blog`.
- [x] Configure `master`, `npm run verify`, `dist` and Node 22.17.0.
- [x] Configure production and preview environment variables separately.
- [x] Associate `blog.restatolabs.com` through Pages and activate DNS and TLS.
- [x] Redirect the production `pages.dev` hostname to the canonical domain.
- [x] Verify the deployed `master` commit against the exact production origin.
- [ ] Mark `quality` as a required status check on `master`.
- [ ] Create and connect GA4, Google Search Console and Naver Search Advisor.
- [ ] Complete the AdSense account-side site review and add only the issued
  publisher and slot values after approval.

The unchecked items require repository-admin or external service-account work.
They do not change the verified Cloudflare deployment status and must not be
reported as completed until their respective consoles confirm them.
