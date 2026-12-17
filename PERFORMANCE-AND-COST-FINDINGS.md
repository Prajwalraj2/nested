# Performance & Cost Findings — Vercel + Neon

**Investigated:** 15 December 2026
**Status:** Findings only. **Nothing has been changed.** This is the evidence and the options.

**Scope:** why `atno.io` / `/domain` / `/domain/*` are slower than they need to be, what is
consuming Vercel Function invocations and Neon compute + network transfer, and what can be
done about each.

---

## Table of contents

1. [The one-paragraph summary](#1-the-one-paragraph-summary)
2. [How a visit to `atno.io` actually works today](#2-how-a-visit-to-atnoio-actually-works-today)
3. [Finding A — `force-dynamic` on the two public routes](#3-finding-a--force-dynamic-on-the-two-public-routes)
4. [Finding B — `/api/page-context` fires on `/` where it is no longer needed](#4-finding-b--apipage-context-fires-on--where-it-is-no-longer-needed)
5. [Finding C — `SiteHeader` reads cookies on every page of the site](#5-finding-c--siteheader-reads-cookies-on-every-page-of-the-site)
6. [Finding D — table rows are fetched client-side](#6-finding-d--table-rows-are-fetched-client-side)
7. [What a Vercel "Function Invocation" is, and what it costs](#7-what-a-vercel-function-invocation-is-and-what-it-costs)
8. [What is costing money on Neon](#8-what-is-costing-money-on-neon)
9. [Why the invocation count looks far too high for the traffic](#9-why-the-invocation-count-looks-far-too-high-for-the-traffic)
10. [The geo-targeting question](#10-the-geo-targeting-question)
11. [NOT a blocker — `next build` is fine (corrected)](#11-not-a-blocker--next-build-is-fine-corrected-15-dec-2026)
    + [11b. What the deployment summary proves](#11b-what-the-deployment-summary-proves)
12. [Options, ordered by value for effort](#12-options-ordered-by-value-for-effort)
13. [Open questions](#13-open-questions)

---

## 1. The one-paragraph summary

Every public page on the site is **force-dynamic**, meaning every single request — human or
bot — runs a serverless function on Vercel that queries Postgres in **AWS US East 1 (Virginia)**.
Nothing is served from the CDN as a pre-built file. On top of that, each page load fires a
**second** function call to `/api/page-context`, including on `/`, where the sidebar it feeds is
no longer rendered. The database is 100% geo-neutral — **all 36 domains and all 3,397 pages are
`targetCountries: ["ALL"]`** — so the cookie read that forces all of this dynamic rendering is
currently filtering nothing at all.

---

## 2. How a visit to `atno.io` actually works today

### The route chain

`/` is a **rewrite**, not a redirect (`next.config.ts`). So `atno.io` renders
`src/app/domain/page.tsx` directly, with no extra round trip. Both `/` and `/domain` are live.

### Layout nesting

```
src/app/layout.tsx                 ← root: fonts, GA, Vercel Analytics. NO DB work.
  └─ src/app/domain/layout.tsx     ← PageContextProvider + SiteHeader + DomainChrome
       └─ src/app/domain/page.tsx  ← the listing
```

### What runs, in order

| # | Step | Where | Cost |
|---|---|---|---|
| 1 | `cookies()` read for `user-country` | Server | Forces dynamic rendering |
| 2 | `SiteHeader` → `DomainService.getAll()` | Server | Memo hit (see Finding C) |
| 3 | `Promise.all` of 3 service calls | Server | 3 SQL queries if cache cold |
| 4 | HTML streams to browser | — | — |
| 5 | **Browser** fires `fetch('/api/page-context?country=XX')` | **Second function** | More SQL |

**Two Vercel Function invocations per cold visit to the home page**, not one.

### The three service calls at step 3

`src/app/domain/page.tsx:198`

```ts
const [domains, categories, upcomingDomains] = await Promise.all([
  DomainService.getAll(userCountry),       // SELECT Domain WHERE status='PUBLISHED' + JOIN category
  CategoryService.getActive(),             // SELECT DomainCategory WHERE isActive=true
  DomainService.getUpcoming(userCountry),  // SELECT Domain WHERE status='UPCOMING' + JOIN category
]);
```

Run **in parallel**, so you pay the slowest, not the sum. That part is well built.

### The two caching layers (these are doing real work)

1. **React `cache()`** — per-request memo. Two components asking for the same data = one query.
2. **`unstable_cache`** — cross-request Data Cache, tagged.
   - `getAll`, `getUpcoming` → 60s (`CACHE_DURATIONS.MEDIUM`)
   - `getActive` → 300s (`CACHE_DURATIONS.LONG`)

**So in the common case the page makes 0 SQL queries.** The cost that remains is the *function
invocation itself* plus the render — which is what static rendering would remove.

> ⚠️ The cache key includes `userCountry`, so caches are **per country**. IN, US and GB each
> keep their own entry and each pays its own cold miss.

---

## 3. Finding A — `force-dynamic` on the two public routes

### Where

| File | Lines |
|---|---|
| `src/app/domain/page.tsx` | 23, 26 |
| `src/app/domain/[...slug]/page.tsx` | 39, 42 |

### The contradiction

Both files contain **two directives that fight each other**:

```ts
export const revalidate = 60;              // "ISR — rebuild every 60s"
export const dynamic = 'force-dynamic';    // "never cache, render every request"
```

**`force-dynamic` wins. `revalidate = 60` is dead code.** The header comment in
`domain/page.tsx:5` still claims *"Includes ISR for optimal performance"* — no longer true.

The 60-second behaviour that actually exists comes from `CACHE_DURATIONS.MEDIUM` inside the
services, **not** from this line.

### Removing the directive alone changes nothing

Both files call `getUserCountryFromCookies()`, which calls `cookies()` — a **Dynamic API**.
Touching it opts the route into dynamic rendering whether the directive is present or not:

- `domain/page.tsx:189`
- `domain/[...slug]/page.tsx:94` **and** `:387` (two separate reads)

**To get static rendering, both the directive AND the cookie read must go.**

### What this costs right now

| | Today (dynamic) | If static + ISR |
|---|---|---|
| First byte | Cold start → render → query Virginia | **CDN edge, pre-built file** |
| Est. latency | ~200–800ms | **~10–30ms** |
| Function per request | **1 (always)** | 0 |
| DB hit | Every cache miss, per country | Only on revalidation, shared globally |
| Bot traffic | **Costs a function every time** | **Free** |

The Virginia round trip matters a lot: the Neon project is in **AWS US East 1**, and the traffic
is largely from India.

---

## 4. Finding B — `/api/page-context` fires on `/` where it is no longer needed

### The code

`src/hooks/usePageContext.ts:422-468`

```ts
useEffect(() => {
  if (staticDataFetchedRef.current) return;

  // ⚠️ `pathname !== '/'` — this EXPLICITLY includes the home page
  if (!pathname.startsWith('/domain') && pathname !== '/') {
    setStaticLoading(false);
    return;
  }

  const response = await fetch(buildPageContextUrl('/domain'));
  ...
}, []);
```

Mounted via `PageContextProvider` in `src/app/domain/layout.tsx`, which wraps **everything**
under `/domain/*` — including the listing served at `/`.

### Why this is now questionable

We **removed the sidebar and breadcrumb from `/` and `/domain`** in commit `c769e8e`.
`DomainChrome.tsx:56` defines:

```ts
const LISTING_PATHS = new Set(['/', '/domain']);
```

On those two paths `AppSidebar` and `BreadcrumbDemo` are **not rendered at all**. But the
provider above them still fetches their data.

The response payload contains `header`, `sidebar`, `pageSidebar`, `breadcrumb`. On `/`:

- `sidebar` → **not rendered** ❌
- `breadcrumb` → **not rendered** ❌
- `pageSidebar` → **not rendered** ❌
- `header` → rendered, **but server-rendered already by `SiteHeader`** (see Finding C)

### ✅ Investigated — one consumer IS live, but it gets nothing useful

Every consumer of `PageContext` was traced:

| Consumer | Rendered on `/` or `/domain`? |
|---|---|
| `src/components/bread/bread.tsx` (breadcrumb) | ❌ Excluded by `DomainChrome` |
| `src/components/sidebar/PageSidebar.tsx` | ❌ Excluded |
| `src/components/sidebar/SidebarDomain.tsx` | ❌ Excluded |
| `src/components/sidebar/SidebarPage.tsx` | ❌ Excluded |
| `src/components/domain/TableLayout.tsx` | ❌ Listing has no tables |
| **`src/components/domain/ShareButton.tsx`** | ✅ **YES — live** |

**Why `ShareButton` is on the listing:** `PageHeading` defaults to `share = true`
(`src/components/domain/PageHeading.tsx:144`, rendered at `:304`), and the listing calls it
without `share={false}` at `src/app/domain/page.tsx:260`.

**But it gets nothing from the context.** `ShareButton` reads
`usePageContextValue().currentPage?.title`, and its own comment at
`src/components/domain/ShareButton.tsx:216` records that this *"is only populated in 'page'
mode."* On the listing `sidebarMode` is `'domain'`, so the value is **always `undefined`** there.

### Conclusion

**`/` fetches the entire navigation payload — header, sidebar, pageSidebar, breadcrumb — to
serve one button that cannot use any of it.**

The call is effectively redundant, but removing it is **not** a one-line deletion. It needs:

1. The guard at `src/hooks/usePageContext.ts:427` narrowed so the fetch skips the listing paths, **and**
2. A fallback in `ShareButton` for when no context data is present (it must still share the
   current URL, which it can derive from `usePathname()` without the API).

**Risk:** low. **Effort:** small. Still the cheapest real win.

### Evidence in the logs

From the Vercel Function Invocations log, repeatedly:

```
16:17:53.84  GET  /api/page-context
16:17:53.82  GET  /domain
16:17:53.74  GET  /
16:17:53.17  GET  /api/page-context
```

`/`, `/domain` and `/api/page-context` interleaved — the second call shadowing each page load.

### Caching status of that route

`src/app/api/page-context/route.ts` is **well built** and already fixed one serious bug:

- Country in the **query string** (not the cookie) → one shared cache entry per country
- Previously `Vary: Cookie` keyed on the whole Cookie header (session token + analytics IDs),
  so **every visitor minted a unique key and the cache hit 0%**
- Now sends `s-maxage=60, stale-while-revalidate=300` when it sees a recognised country
- Falls back to `private, no-store` if the param is missing

So the route is CDN-cacheable now. **But a cached response still costs the first invocation per
country per 60s window, and removing the call entirely on `/` costs nothing at all.**

---

## 5. Finding C — `SiteHeader` reads cookies on every page of the site

### The code

`src/components/header/SiteHeader.tsx:32-34`

```ts
export async function SiteHeader() {
  const userCountry = await getUserCountryFromCookies();   // ⚠️ Dynamic API
  const domains = await DomainService.getAll(userCountry);
```

### Why this matters more than it looks

`SiteHeader` is rendered in **two** layouts:

- `src/app/domain/layout.tsx` — everything under `/domain/*`, and therefore `/`
- `src/app/(site)/layout.tsx` — `/about`, `/contact`, `/submit`, `/blogs`, `/careers`, …

So **this one cookie read opts practically the entire public site into dynamic rendering**, even
pages that have no geo-targeted content and no other reason to be dynamic.

### The claim in the comment is correct — but incomplete

The file says, at line 21:

> *"THE QUERY IS FREE IN PRACTICE. `DomainService.getAll` is wrapped in React `cache()` and
> `unstable_cache`, and the domain listing page already calls it with the same argument on the
> same request — so on `/` this is a memo hit."*

**The query is free. The `cookies()` call is not.** Being a memo hit saves the database round
trip; it does not undo the dynamic-rendering opt-in. That is the cost nobody accounted for.

### Why it is server-rendered at all (do not undo this)

Line 15-19 records the reason: it was moved to the server deliberately so the ~25 domain links
land in the **initial HTML** for crawlers. Finding #30. **Keep that.** The fix is to remove the
cookie dependency, not to move the component back to the client.

---

## 6. Finding D — table rows are fetched client-side

Already logged as **item 4 in `OPEN-ITEMS.md`**; repeated here because it interacts with
everything above.

- **2,882 of 3,397 pages** are `contentType='table'` (85%)
- **2,796** `Table` records, **36,842** data rows
- `src/components/domain/TableLayout.tsx` is `'use client'` and fetches rows in `useEffect`
  (line ~101) via `/api/domain/tables/by-page/<id>`

Visible in the logs:

```
16:16:54.82  GET  /api/domain/tables/by-page/ec1b6aae-5e05-43e3-8dca-7c03f66034da
```

### Interaction with static rendering

Making a table page static makes the **shell** instant but does **not** move the rows into the
HTML. The sequence would become:

1. Static HTML shell → instant ✅
2. Table rows → still a client fetch + a function invocation ⏳

**The two fixes are complementary, not alternatives.** Static shell is worth doing on its own,
and it makes fixing the table fetch more valuable afterwards, not less.

Also noted in `OPEN-ITEMS.md`: `buildPageDescription` has a branch for rich-text prose but
**none for table data**, so all 2,882 table pages emit the same templated meta description.

---

## 7. What a Vercel "Function Invocation" is, and what it costs

### Does every invocation mean a DB call?

**No.** This is the key distinction.

| | Invocation? | DB query? |
|---|---|---|
| Dynamic page, cache **cold** | ✅ Yes | ✅ Yes |
| Dynamic page, cache **warm** | ✅ **Yes** | ❌ No |
| Static page from CDN | ❌ **No** | ❌ No |
| `/icons/*.svg`, CSS, JS chunks | ❌ No | ❌ No |

**A function still runs even when the data cache hits.** The function boots, renders React to
HTML, and returns — it just skips Postgres. That is why invocation counts can be enormous while
Neon compute stays flat.

### The two separate billing axes

Vercel bills **invocations** (count) and **GB-hours / CPU time** (duration × memory) separately.
The Pro plan ($20) includes a generous allowance of both.

Reading from the screenshots: **$1.19 / $20 used, Build CPU Minutes $0.45.** That is comfortable.

> ⚠️ The service suspension last month happened on the **Hobby** plan, whose limits are far
> tighter. On Pro you are not currently near a wall. The reason to act is **latency and Neon
> network transfer**, not an imminent Vercel bill.

### What does NOT cost invocations

- Static files from the CDN
- `/icons/*.svg` — served with `max-age=31536000, immutable` (`next.config.ts`), so each icon is
  fetched once per browser, ever. **These are not your problem.**

---

## 8. What is costing money on Neon

From the Neon console (15 Dec 2026, "Since Dec 1"):

| Metric | Value | Reading |
|---|---|---|
| **Network transfer** | **4.25 GB — 84.9% of allowance** | ⚠️ **The actual problem** |
| Compute | 83.19 CU-hrs | Moderate |
| Storage | 49.4 MB | Trivial |
| History | 2.13 MB | Trivial |
| Region | **AWS US East 1 (N. Virginia)** | Far from Indian traffic |
| Plan | **Free** | The allowance being hit |

### Why network transfer is the binding constraint

Every uncached query ships result rows **from Virginia to the Vercel function**. The heaviest
payloads are the table reads — 36,842 rows across 2,796 tables.

It rose from **4.15 GB → 4.25 GB in roughly 50 minutes** between two screenshots. That is a
steady, continuous drain, not a spike — consistent with crawler traffic (Finding 9).

### What reduces it

| Action | Effect on transfer |
|---|---|
| Static rendering of pages | ✅ Large — only revalidation queries |
| Removing the `/` page-context call | ✅ Moderate |
| Longer `revalidate` windows | ✅ Proportional |
| Moving Neon to a region near Vercel's function region | ⚠️ Latency only, not volume |
| Upgrading the Neon plan | 💸 Buys headroom, fixes nothing |

---

## 9. Why the invocation count looks far too high for the traffic

### The numbers do not match

- Vercel Analytics: **1,057 visitors / 1,982 page views in 7 days**
- Google Search Console: **45.8K impressions / 220 clicks in 3 months**
- Vercel logs: dense, continuous invocations every few seconds

### The smoking gun

From the Function Invocations log, one burst:

```
16:16:55.20  /domain/appdev/crossplatform/courses
16:16:55.23  /domain/appdev/crossplatform/ytube
16:16:55.23  /domain/appdev/crossplatform/nichesubfields
16:16:55.23  /domain/appdev/crossplatform/ytubeplaylists
16:16:55.30  /domain/appdev/crossplatform/podcasts
16:16:55.57  /domain/appdev/crossplatform/books
16:16:55.59  /domain/appdev/crossplatform/references
16:16:55.61  /domain/appdev/crossplatform/crossplatformframeworks
16:16:55.64  /domain/appdev/crossplatform/blogs
16:16:55.64  /domain/appdev/crossplatform/newsletters
16:16:55.87  /domain/appdev/crossplatform/hybridframeworks
16:16:55.92  /domain/appdev/crossplatform/kotlinmultiplatform
16:16:55.94  /domain/appdev/crossplatform/nativebridge
16:16:55.95  /domain/appdev/crossplatform/uilibraries
16:16:55.97  /domain/appdev/crossplatform/desktopframeworks
16:16:56.16  /domain/appdev/crossplatform/nativeplugins
16:16:56.45  /domain/appdev/crossplatform/databases
16:16:56.47  /domain/appdev/crossplatform/apidevelopment
16:16:56.49  /domain/appdev/crossplatform/backendframeworks
16:16:56.51  /domain/appdev/crossplatform/auth
16:16:56.52  /domain/appdev/crossplatform/baas
```

**21 sibling pages in ~1.3 seconds**, all children of one parent. An earlier burst showed 10
different *domains* in 600ms. **No human browses like this.**

### ✅ CONFIRMED by Vercel Bot Management (15 Dec 2026, Past Day)

> The inference below was **verified with real data**. No filter or extra tooling was needed —
> Vercel's Firewall → Bot Management page already measures this.

| Metric | Value |
|---|---|
| **Total bot traffic** | **43.7%** — 15.8K requests |
| Verified bots | 11.7% — 4.2K |
| **Unknown bots** | **28.6% — 6.1K** |

**Verified sources:**

| Bot | Requests/day | Brings traffic? |
|---|---|---|
| **`meta-externalagent`** | **2.3K** | ❌ Meta AI training scraper |
| `googleother` | 476 | ~ |
| `googlebot` | 448 | ✅ Yes — the 45.8K impressions |
| `amazonbot` | 383 | ❌ |
| `ahrefsbot` | 183 | ❌ SEO tool crawler |
| Others | 496 | — |

**Unknown sources:**

| Source | Requests/day |
|---|---|
| **`ai_scraper`** | **2.5K** |
| `headless_chrome` | 1.4K |
| `automated_browser` | 1K |
| `http_library` | 701 |
| `unknown_crawler` | 499 |

**Nearly half of all traffic is automated.** Every one of those requests hits a `force-dynamic`
route, so **every one is a billable function invocation** and a potential Neon query. This is the
measured explanation for "1,057 human visitors but constant invocations".

⚠️ The single largest consumer is **`meta-externalagent` (2.3K/day)** — Meta's AI training
crawler — followed by **`ai_scraper` (2.5K/day)**. Together ~4.8K requests/day that return
**zero** search traffic.

### Two candidate causes, both likely contributing

**1. Crawlers.** 45.8K impressions means Google is crawling hard. Bingbot, AhrefsBot and others
add to it. Every bot hit = 1 function + possible DB query, **and bots do not appear in Vercel
Analytics**, which only counts browsers running its script. That alone explains the mismatch
between 1,057 visitors and the log density.

**2. Next.js `<Link>` prefetching.** In production, `<Link>` prefetches routes as they enter the
viewport. On a page listing 21 sibling links, scrolling past them can trigger 21 prefetches.
Because the routes are **force-dynamic**, each prefetch is a **real function invocation**.

> ⚠️ **This is the single most important consequence of `force-dynamic`.** If those routes were
> static, both crawler hits and prefetches would be served from the CDN for free. The cost is
> not driven by your human traffic at all.

### Also visible: repeating `/submit`

```
16:17:59.37  /submit
16:17:58.18  /submit
16:17:57.00  /submit
16:17:53.74  /submit
16:17:53.03  /submit
16:17:36.93  /submit
```

Six invocations in ~22 seconds. `src/app/(site)/submit/page.tsx:32` is **also** `force-dynamic`.
Worth a separate look — either a hot link, a bot, or a polling loop.

---

## 10. The geo-targeting question

### Verified against the live database (15 Dec 2026)

```
TOTAL DOMAINS: 36
DOMAINS NOT TARGETED TO EXACTLY ["ALL"]: 0
DISTINCT targetCountries ACROSS DOMAINS:  ["ALL"] => 36

TOTAL PAGES: 3397
DISTINCT targetCountries ACROSS PAGES:    ["ALL"] => 3397
```

**Not one geo-targeted record exists anywhere.** `buildCountryFilter` is running on every
request to filter precisely nothing.

### Content changes do NOT require a redeploy

Worth stating plainly, because it is the usual objection to static rendering and **it does not
apply here**:

```
Admin saves a domain
   └─ POST/PATCH /api/admin/domains/[id]
        ├─ prisma.domain.update(...)
        └─ invalidateDomains()            ← src/lib/cache-invalidation.ts:141
             ├─ revalidateTag('domains')
             ├─ revalidateTag('pages')
             ├─ revalidateTag('navigation')
             └─ invalidateSitemap()
```

**14 admin routes already call these functions.** `revalidateTag` clears both the Data Cache and
the cached HTML for anything carrying the tag. The next visitor triggers a fresh render.
**No build, no deploy, seconds not minutes.**

| Action | Redeploy needed? |
|---|---|
| Add / edit / reorder / publish a domain | ❌ No |
| Edit page content, table rows | ❌ No |
| Change a `.tsx` file | ✅ Yes |

### The env-var toggle idea does not work

```ts
export const dynamic = process.env.GEO_ENABLED ? 'force-dynamic' : 'auto';  // ❌
```

Next.js reads route segment config at **build time** by static analysis. These exports must be
literal values. A variable either fails the build or is silently ignored — **the worst outcome,
because you would believe geo-targeting was active when it was not.**

### What to do instead

Keep `targetCountries` in the schema. Keep `buildCountryFilter` in the services. Remove only the
`cookies()` reads from the page components, with a loud comment recording:

- that geo-targeting is deliberately bypassed,
- the exact lines to restore,
- and that restoring means adding `force-dynamic` back.

**The capability becomes dormant and documented, not deleted.** Restoring it is a ~2-line,
one-commit change.

---

## 11. NOT a blocker — `next build` is fine (corrected 15 Dec 2026)

> ⚠️ **An earlier version of this document claimed the production build was broken and that this
> blocked static rendering. That was wrong.** Recorded here rather than deleted, because the
> underlying latent issue is real and worth knowing about.

### What actually happens

`package.json` builds with **Turbopack**:

```
prisma generate && next build --turbopack
```

Verified from the Vercel build log (line 48) of the latest production deployment, which
completed **successfully in 54s**.

| Command | Result |
|---|---|
| `next build --turbopack` — Vercel and `npm run build` | ✅ **Passes** |
| `npx next build` — plain webpack | ❌ Fails on `NODE_SELECT` |

### The latent issue

`src/app/api/admin/roadmaps/[pageId]/route.ts:38` has `export const NODE_SELECT = {...}`.
Next.js forbids arbitrary exports from route files, and the **webpack** builder enforces this by
generating `.next/types/app/**/route.ts` validation files:

```
.next/types/app/api/admin/roadmaps/[pageId]/route.ts:12:13
Property 'NODE_SELECT' is incompatible with index signature.
```

**Turbopack does not generate those validation files**, so the rule is never checked.

### Why it matters anyway

The error surfaces if:

- the `--turbopack` flag is ever dropped,
- a future Next.js version makes Turbopack emit route-type checks,
- or anyone runs a plain `next build` locally.

**Fix when convenient:** move `NODE_SELECT` to a non-route file (e.g.
`src/lib/roadmap-select.ts`) and import it. Small, low-risk, **not urgent, and not a
prerequisite for anything below.**

`npx tsc --noEmit` passes clean either way.

---

## 11b. What the deployment summary proves

From the Vercel Deployment Summary of the latest production build — this is direct evidence for
the findings above, not inference.

### Static Assets — 647 total

| Type | Count | Reading |
|---|---|---|
| **HTML** | **2** | ⚠️ **Only two pre-built pages on the entire site** |
| JS | 77 | Normal |
| CSS | 2 | Normal |
| Image | 551 | The icons — CDN, immutable, not a cost concern |
| Font | 11 | Normal |
| Misc | 4 | — |

**Two HTML files** confirms Finding A directly: essentially nothing is statically rendered.

### Functions — 73 total

| Type | Count | Reading |
|---|---|---|
| **Page** | **26** | The `force-dynamic` footprint — every one renders on demand |
| API | 43 | Route handlers |
| Meta | 4 | sitemap, robots, etc. |

### ISR Functions — 10

Ten routes already use ISR. **Proof the pattern works in this codebase** — the change proposed
in Options 3–4 is extending something already in use, not introducing something new.

### "Generating static pages (44/44)"

These are the 44 **route shells**, not content pages. None of the 3,397 domain pages are
pre-rendered. Only 2 of the 44 ended up as actual HTML files.

### ✅ The baseline already exists — Speed Insights Plus is live

> ⚠️ **Correction.** An earlier version of this document said Speed Insights was "Not Enabled"
> and suggested turning it on. It is in fact **already running** (Speed Insights Plus, a paid
> add-on — roughly $10/mo, not free as previously stated) with 7 days of data. The code side was
> already wired: `@vercel/speed-insights@^2.0.0` is installed and `<SpeedInsights />` renders at
> `src/app/layout.tsx:305`.

**Desktop, Production, Last 7 Days:**

| Metric | Value | Verdict |
|---|---|---|
| Real Experience Score | **99** | ✅ Great |
| First Contentful Paint | 1.88s | 🟡 OK |
| Largest Contentful Paint | 1.61s | ✅ Good |
| Interaction to Next Paint | 88ms | ✅ Good |
| Cumulative Layout Shift | 0 | ✅ Perfect |
| **Time to First Byte** | **1.38s** | ⚠️ **POOR** |

**TTFB is the single bad metric, and it is precisely what Findings A and C predict**:
`force-dynamic` rendering plus a Postgres round trip to Virginia on every request. Google's
"good" threshold is **< 0.8s**; this is nearly double.

Everything the browser does after the first byte is already fast. **The server is the
bottleneck, not the front end.** That is the strongest argument for Options 3–5.

**Per-route scores:**

| Route | Samples | RES | Note |
|---|---|---|---|
| `/domain/[...slug]` | 2.7K | 98 | ✅ |
| `/admin/pages` | 343 | 100 | ✅ |
| `/` | 166 | 100 | ✅ |
| `/admin` | 105 | 99 | ✅ |
| **`/submit`** | **183** | **88** | ⚠️ Needs Improvement — the only flagged route |

`/submit` being the one weak route lines up with the repeated `/submit` invocations in §9.

> **This means no waiting period is needed before making changes.** The before-measurement is
> already captured; re-check TTFB after any change to measure the gain.

### BotID — recommended: do NOT set up

Investigated and rejected, with reasons, so it is not revisited:

- **BotID Basic** requires `npm i botid` plus calling `checkBotId()` on each protected route
- It is an **invisible CAPTCHA for high-value routes** (login, checkout, forms) — a *blocking*
  tool
- **Deep Analysis** is the paid Kasada tier
- **The bot data it would provide is already available for free** in Firewall → Bot Management
  (see §9)

Installing it would add code and dependencies for **zero new information**.

### Current firewall settings — leave as they are

| Setting | Current | Recommendation |
|---|---|---|
| Bot Protection | **Off** | ✅ Keep off — challenging traffic risks Googlebot |
| AI Bots | **Allow** | ⚠️ See below |
| BotID | Not set up | ✅ Keep |
| Custom Rules | 0 | ✅ |
| DDoS Mitigation | Active (568 past day) | ✅ Automatic |

Firewall Overview (Past Day): Allowed 35.2K, Denied 144, Challenged 424.

#### A later decision: blocking AI crawlers

Configure Bot Management → **AI Bots** has `AI Crawlers` and `AI Assistants`, both currently set
to **Log**. Switching to **Block** would cut `meta-externalagent` + `ai_scraper` — roughly
**4.8K requests/day** that return zero search traffic — **without touching Googlebot**.

⚠️ **This is a product decision, not a technical one** (do you want Meta/OpenAI training on your
content, and do you want to appear in AI-assistant answers?). **Park it until after the rendering
work**, since static rendering makes those hits nearly free anyway and would remove the cost
motive entirely.

### Other deployment notes

**Node.js Version Override** is flagged on the deployment — worth confirming the pinned version
is current.

---

## 12. Options, ordered by value for effort

> None of these have been done. Listed so each can be decided separately.

### Option 0 — Move `NODE_SELECT` out of the route file *(housekeeping, NOT a prerequisite)*

Turbopack does not enforce the route-export rule, so the build passes today (see §11). Doing
this removes a latent trap for the day the `--turbopack` flag changes or someone runs a plain
`next build`. **Nothing below depends on it.**
**Risk:** none. **Effort:** minutes.

### Option 1 — Remove the `/api/page-context` call on `/` and `/domain` *(cheapest real win)*

The sidebar and breadcrumb it feeds are no longer rendered there (`DomainChrome.tsx:56`).
Eliminates one function invocation per home-page visit.

**✅ Consumers traced (see §4).** Only `ShareButton` still reads the context on the listing, and
the field it wants (`currentPage?.title`) is always `undefined` there anyway.

✅ **DONE — shipped 15 Dec 2026 (`43f9264`).** One change, not the two listed here: the
`ShareButton` fallback was never needed — it reads `usePathname()` and `document.title`, not
this context. See Open Question 1 for the bug this shipped with and how it was caught.

### ~~Option 2 — Clean up the dead `revalidate` / `force-dynamic` contradiction~~ ✅ **DONE (`43f9264`)**

`revalidate = 60` was dead code in both public routes, and `domain/page.tsx:5` claimed ISR
that was not happening. Documentation only, zero behaviour change. (`/domain` has since
become genuinely static — see Option 3.)

### ~~Option 3 — Make the domain listing static~~ ✅ **DONE — shipped 16 Dec 2026 (PR #109, `b844547`)**

Done together with Option 5, which turned out to be a prerequisite rather than a separate
item. Measured on production, `atno.io`:

| Page | Before | After |
|---|---|---|
| `/domain` | `X-Vercel-Cache: MISS`, `no-store` | **`HIT`**, 0.13s |
| `/` | `MISS`, `no-store` | **`HIT`**, 0.12s |
| `/changelog` | **HTTP 500** | **200, `HIT`** |
| `/about`, `/terms`, `/contact`, `/privacy` | dynamic | **`HIT`** |
| `/domain/[...slug]` | `MISS`, 1.25s | unchanged — that is Option 4 |

```
X-Nextjs-Prerender: 1
X-Nextjs-Stale-Time: 300
```

**Three things forced dynamic rendering and all had to go together.** The directive, the
`cookies()` read in the page, and — the one easily missed — the `cookies()` read in
`SiteHeader`, which sits in the layout and dragged the route back regardless of what the
page declared.

#### Three things this taught that were not in the plan

**1. The blast radius was larger than described.** Removing the header's cookie read made
*every* page under `(site)/layout.tsx` eligible for prerendering — those pages were dynamic
only by inheriting the header's dynamic opt-in. Five flipped to static unplanned. A net win,
but it should have been predicted rather than discovered in a failing build.

**2. It exposed a live 500 that had been called "latent."** `/changelog` crashed the build
with `TypeError: a.updatedAt.toISOString is not a function`. `unstable_cache` serialises
through JSON, so `updatedAt` is a `Date` on a cache miss and an **ISO string** on a hit.
This was initially written off as a dormant bug that "nothing was exercising" — **wrong:
`atno.io/changelog` was returning HTTP 500 in production at that moment**, and had been.
The dynamic page hit the same warm-cache path per request that the build hit cold.
TypeScript cannot see this: `unstable_cache` preserves the wrapped function's declared
return type while the runtime value differs. **Audit done — `/changelog` was the only
instance;** the blogs and admin pages query Prisma directly, so their `Date`s are real.

**3. The local route table's `Revalidate` column is not the page's serving window.** It
showed `1m` while production serves `X-Nextjs-Stale-Time: 300`. The column surfaces the
*shortest* duration in the render — here the inner `unstable_cache` at
`CACHE_DURATIONS.MEDIUM` — which governs when the data is refetched, not how long the HTML
is served. Two layers; easy to conflate, and conflated once already.

**Accepted trade:** geo-targeting is off on the listing and in the header. 36/36 domains and
3,397/3,397 pages are `['ALL']`, so this changes the query's shape but not its result. A
future geo-targeted domain would be shown to everyone, silently. The three-part reversal
procedure is documented in `src/app/domain/page.tsx`.

### ~~Option 4 — Make `/domain/[...slug]` static~~ ✅ **DONE — 16 Dec 2026**

All 3,397 pages now cache. Measured locally against a production build:

| URL | Before | After |
|---|---|---|
| `/domain/gdesign` | `no-store`, 4.3s | **`HIT`, 0.07s** |
| `/domain/gdesign/ytube` | `no-store`, 3.5s | **`HIT`, 0.02s** |
| `/domain/gdesign/roadmap` | dynamic | **`HIT`, 0.02s** |
| `/domain/nonexistent` | dynamic 404 | **`HIT`, 0.02s** — 404s cache too |

Route table went `ƒ` → `●`. Build time unchanged (~1m).

#### Three traps found, each only by running the server

**1. `generateStaticParams` is NOT optional, even for an on-demand strategy.** The plan was
"no param list, everything renders on first request and caches." That is wrong, and the
route silently stayed uncached:

```
revalidate + dynamicParams, NO generateStaticParams  →  ƒ   (per-request, nothing cached)
          + generateStaticParams returning ONE path  →  ●   (ISR)
```

`dynamicParams = true` only governs paths OUTSIDE the prerendered set; with no set there is
nothing to extend. The fix is cheap — one real slug (`gdesign`) is enough to switch ISR on,
and a path never listed still returns `x-nextjs-cache: HIT` on its second request. **Read
the build table: `ƒ` means uncached, `●` means ISR.**

**2. An ISR route cannot read `searchParams` anywhere — not even in a branch.** Proven with
a throwaway route whose branch called `connection()` then read `searchParams`: it **built
cleanly** and returned **500 `DYNAMIC_SERVER_USAGE`** at request time. `?topic=` therefore
moved to the client (`RoadmapView` + `useSearchParams()`).

**3. `useSearchParams()` in a prerendered route needs a `<Suspense>` boundary.** Without
one the bailout propagates to the whole page: both roadmap pages returned **HTTP 500**
(`BAILOUT_TO_CLIENT_SIDE_RENDERING`) — again after a clean build. Fixed in `RoadmapLayout`.

> **The pattern across all three: the build passed every time.** Type-checks and builds
> cannot see these failures. Only `next start` plus real requests can. Budget for that step.

**Deferred:** `?topic=` URLs no longer get `index: false`, because `generateMetadata` can no
longer see the parameter. The `canonical` still points at the bare URL — the signal Google
actually consolidates on — and Google does not execute `useSearchParams()`, so it gains no
new reason to discover these URLs. Affects **2 pages of 3,397**. If roadmaps multiply or
`?topic=` URLs appear in Search Console coverage, give roadmaps their own dynamic route
segment.

### ~~Option 5 — Make `SiteHeader` country-independent~~ ✅ **DONE — shipped with Option 3**

Not a separate change in the end: Option 3 was impossible without it, because the header's
`cookies()` call opted every page under both layouts into dynamic rendering regardless of
what the page itself declared. It remains **server-rendered** — the crawler-visibility
reasoning in its comment is sound and was deliberately preserved. See Option 3 above.

### Option 6 — Server-render table rows *(PARKED 17 Dec 2026 — investigated, plan blocked)*

> **Status: parked by choice, not abandoned.** Investigation is done and the two feasibility
> checks passed. A third check — run before writing any code — found a blocker that
> invalidates the obvious implementation. Resume from "What to do instead" below.

**The goal.** Table rows are fetched client-side, so every view of a table page costs a
second round trip, and **Googlebot sees a skeleton instead of 36,842 rows of curated
content.** Server-rendering them removes the invocation *and* puts the content in front of
crawlers — the SEO gain is the bigger prize.

#### ✅ Check 1 — render sites: PASSED

Exactly **one** call site, `src/app/domain/[...slug]/page.tsx:783`, which is already a
server component. No client-component parent to fight. Every other `TableLayout` match in
the codebase is prose inside comments.

#### ✅ Check 2 — serialisation: PASSED

`DataTable` receives four props: `schema`, `data`, `settings`, `images`. All are plain JSON
(`Json` columns in Prisma; `images` is `Record<string, string>`). The only `Date` in
`getPublicTable`'s return is `updatedAt`, which is **not** passed to `DataTable`. So the
`/changelog` class of bug (a `Date` that `unstable_cache` turns into a string) cannot occur
here.

#### ✅ Payload sizes: SAFE

Measured against production:

| | |
|---|---|
| Tables | 2,796 |
| Rows | 36,842 |
| Median payload | **3.7 KB** |
| p95 | 8.7 KB |
| Largest | 26.2 KB |
| Total | 11.7 MB |

Inlining a median 3.7 KB into already-cached HTML is a good trade. Page weight was the main
worry and it is not close to a problem.

#### ⛔ Check 3 — geo-targeting: **FAILED. THIS IS THE BLOCKER.**

The plan was to call `getPublicTable(page.id, ALL_COUNTRIES)`, matching what Options 3 and 4
already do for domains and pages. That assumption does **not** carry over:

```
rows: 36,842  |  geo-targeted rows: 3,765  (10.2%)
```

**Row-level geo-targeting is real, in use, and spread across many tables** — Air Cargo
Tracking (10), YouTube Channels (242), Customs House Agents (25), Domestic B2B Marketplaces
(19), Container Booking (19), and more. It is visibly India-specific logistics content.

Unlike domains (36/36 `ALL`) and pages (3,397/3,397 `ALL`), this is a **live feature serving
different content by country today.** Passing `ALL_COUNTRIES` would show Indian-only rows to
every visitor worldwide. That is not a documentable trade like the others — it is a
regression.

#### What to do instead — three options, not yet decided

| Option | What it does | Trade |
|---|---|---|
| **A. Server-render only non-geo tables** *(recommended)* | Tables with zero geo rows render server-side; the rest keep fetching | Keeps both code paths. Most of the SEO + invocation win, far less risk |
| **B. Inline all rows, filter client-side** | `DataTable` hides geo rows by cookie | **Leaks** which rows target which country, and Google indexes rows some visitors cannot see |
| **C. Make table pages dynamic again** | Correct, but gives back the Option 4 gain | Not worth it |

**The number that decides whether A is worth doing has not been measured yet:** how many of
the 2,796 tables contain **zero** geo-targeted rows. If it is ~95%, A captures nearly the
full benefit at a fraction of the risk. If geo rows are spread thinly across most tables, A
helps much less and B or C deserve another look. **Measure that first when resuming.**

#### Other notes for whoever picks this up

- **Leave `/api/domain/tables/by-page/[pageId]` in place** even after it has no caller.
  Deleting it is a separate, reversible decision, and keeping it is an instant rollback path.
- **`PageHeading` has margin logic keyed to loading vs loaded** (`mb-6` vs `mb-15`, see its
  comment). Removing the loading state may leave a layout quirk — check it.
- **`DataTable` stays `'use client'`.** Sorting, filtering, column visibility, resizing and
  density are all `useState`. Only the *fetching* moves to the server; the split is the
  existing design and is correct.
- This would touch the content type on **2,882 of 3,397 pages**. If it breaks, it breaks most
  of the site. Verify locally harder than usual.

### Option 7 — Investigate `/submit`

Six invocations in 22 seconds, and it is `force-dynamic`. Cause unknown — hot link, bot, or
polling loop. **Diagnose before acting.**

### ~~Option 8 — Duplicate `/api/domain/tables/by-page/*` call~~ *(RESOLVED — dev-only, no action)*

> **✅ CLOSED 15 Dec 2026, same evening.** Verified against a real production build
> (`npm run build && npx next start`, build exit 0). On the identical click-through journey
> the table endpoint fired **exactly once**. The duplicate was React StrictMode's
> development double-invoke of effects. **It does not bill in production — no fix needed.**
> The original finding is kept below because the *reasoning* is reusable, and because the
> temptation to dismiss it as "probably StrictMode" without checking was the whole point.

<details>
<summary>Original finding (kept for reference)</summary>

**Observed in DevTools** while verifying Steps 1–2 on `/domain/gdesign/ytube`. The table
endpoint fires **twice with a byte-identical URL**, milliseconds apart:

```
88a9bf4d-0897-42ba-9c29-16b56e5cca73?country=US   200   9.9 kB   3.56 s
88a9bf4d-0897-42ba-9c29-16b56e5cca73?country=US   200   9.9 kB   3.55 s
```

Same page id, same country, same moment. Initiator column names **`TableLayout.tsx`**.
Reproduced on two separate page loads (screenshots 2 and 4 of that session).

**Why it matters.** Unlike the two `page-context` calls — which look similar but carry
different `path=` values and are two different payloads by design — this is the *same*
request answered twice: two Vercel invocations and two Neon round-trips for one result.
At 9.9 kB a copy across 3,397 pages, this is the same class of waste as Finding B, on the
route with the most traffic.

**Leading hypothesis, NOT yet confirmed.** React StrictMode double-invokes effects in
development, which would make this a dev-only artefact that never bills in production.
That explanation is convenient enough to be worth distrusting — **confirm against a
production trace or a `next build && next start` run before concluding anything.** If it
reproduces in production, find the effect in `TableLayout.tsx` and look for the same
missing-guard pattern that `staticDataFetchedRef` solves in `usePageContext.ts`.

**Untouched by Steps 1–2.** Noted here so it is not lost. **Risk:** low. **Effort:** small
to diagnose; unknown to fix.

</details>

**Outcome:** the hypothesis was right, but it was confirmed rather than assumed — a
five-minute production build. Worth repeating for any future "it's probably just dev"
observation, especially since the Steps 1–2 bug earlier the same evening was precisely a
case where dev and production behaved differently and the convenient assumption was wrong.

### Not recommended

- **Upgrading the Neon plan** to clear the transfer warning — buys headroom, fixes nothing.
- **Disabling `<Link>` prefetch** — would hurt real navigation speed. Static rendering makes
  prefetch cheap instead, which is the better answer.

---

## 13. Open questions

1. ~~**Does anything on `/` or `/domain` still consume `PageContext`?**~~
   **✅ ANSWERED (§4).** Only `ShareButton`, and it does **not** use this context at all — it
   reads `usePathname()` and `document.title`. No fallback was needed; Option 1 was a
   guard change only.

   ⚠️ **One hard-won lesson from implementing it (15 Dec 2026).** The first version of the
   guard shipped broken and was caught in dev. The static-data effect in
   `usePageContext.ts` had an **empty dependency array** — it ran once at mount and never
   again. Adding a path-based skip to a once-only effect meant *the URL the visitor entered
   on decided the answer for their whole session*: enter on `atno.io`, click into a domain,
   and the sidebar stayed empty and the breadcrumb fell back to slug text ("Gdesign"
   instead of "Graphic Designing"). A hard refresh masked it completely, so it looked fine
   when tested the obvious way. Fixed by depending on `[pathname]` and claiming
   `staticDataFetchedRef` **before** the await rather than after, which keeps it to one
   fetch per session and closes a double-fetch race the re-runs would otherwise open.
   **Takeaway: a type-check and a build cannot see this class of bug. Test click-through,
   not refresh.**
2. **Why is `/submit` invoked so often?** Six invocations in ~22s in the logs, and Speed Insights
   rates it **88 / "Needs Improvement"** — the only flagged route, on 183 samples. Cause still
   unknown: hot link, bot target, or a polling loop. It is `force-dynamic`
   (`src/app/(site)/submit/page.tsx:32`).
3. ~~**What fraction of invocations are bots?**~~
   **✅ ANSWERED (§9).** 43.7% of all traffic. Measured via Firewall → Bot Management; no extra
   tooling was needed.
4. **`generateStaticParams` or pure on-demand ISR for 3,397 pages?** Build time vs. first-visit
   latency. Affects Option 4's shape.
5. **Should the Neon region move closer to the Vercel function region?** Helps latency on
   revalidation, not transfer volume. Lower priority if Options 3–4 land.
