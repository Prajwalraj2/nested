// app/domain/[...slug]/page.tsx
// 
// Dynamic Page Routing - Handles nested domain pages
// Supports: direct, hierarchical, section_based, table, rich_text layouts
// Uses Services Layer for data fetching
// Rendered dynamically — see the note on `dynamic` below

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
// #38 — the one place the "is this long enough to borrow for search" number lives.
import { META_BORROW_FLOOR } from '@/lib/descriptions';
import { SubcategorySelector } from '@/components/domain/SubcategorySelector';
import { SectionBasedLayout } from '@/components/domain/SectionBasedLayout';
import { NarrativeLayout } from '@/components/domain/NarrativeLayout';
import { TableLayout } from '@/components/domain/TableLayout';
import { RichTextLayout } from '@/components/domain/RichTextLayout';
import { RoadmapLayout } from '@/components/domain/RoadmapLayout';
/*
  ⚠️ `getUserCountryFromCookies` IS GONE FROM THIS FILE, DELIBERATELY. It was called twice
  (in `generateMetadata` and in `DomainPage`), and `cookies()` is a Dynamic API — those two
  calls were what kept 3,397 pages rendering per-request. Both now use `ALL_COUNTRIES`.
  `isContentVisibleToUser` stays: the visibility RULE is unchanged, only the value fed to it.
  See the note on `revalidate` below before restoring the import.
*/
import { isContentVisibleToUser } from '@/lib/server-country';
import { ALL_COUNTRIES } from '@/lib/countries';
import { DomainService, PageService, NavigationService } from '@/services';
// JSON-LD structured data — see src/lib/structured-data.ts for what it buys us and its
// honest limits (it is a click-through improvement, not a ranking factor).
import { buildBreadcrumbJsonLd } from '@/lib/structured-data';
import { JsonLd } from '@/components/JsonLd';
import {
  stripEmoji,
  truncate,
  htmlToText,
  isGloballyIndexable,
  buildOpenGraph,
  buildTwitter,
  TITLE_SEPARATOR,
} from '@/lib/seo';

// ============================================
// Rendering Configuration
// ============================================

/**
 * ON-DEMAND ISR — 3,397 pages, each rendered once on first request, then cached.
 * ============================================================================
 *
 * This route was `force-dynamic` until 16 Dec 2026, meaning a serverless function ran and
 * re-rendered on EVERY request to any of the 3,397 pages. It carries the whole site:
 * 2,882 tables, 395 rich_text, 73 subcategory_list, 45 section_based, 2 roadmaps. It is
 * where the traffic and the crawl budget go, so it was also where dynamic rendering cost
 * the most — measured 15 Dec 2026, **43.7% of all traffic is bots**, and every one of
 * those requests ran a function here.
 *
 * ⚠️⚠️ `generateStaticParams` BELOW IS NOT OPTIONAL, EVEN THOUGH IT RETURNS `[]`.
 * Deleting it does NOT give you "on-demand ISR for everything" — it silently turns ISR
 * OFF and the route goes back to rendering per request. This was established by
 * experiment, having first got it wrong:
 *
 *     revalidate + dynamicParams, NO generateStaticParams          →  ƒ  (Dynamic)
 *     the same + generateStaticParams returning ONE path           →  ●  (ISR)
 *     the same + generateStaticParams returning `[]`               →  ●  (ISR)
 *
 * The distinction is the EXPORT, not its contents: `dynamicParams = true` extends ISR to
 * paths outside the prerendered set, but only once the route is an ISR route at all, and
 * it is this export that makes it one. An empty set still counts. The build table tells
 * you which you have: `ƒ` is uncached, `●` is ISR.
 *
 * ⚠️ IT DOES NOT NEED TO LIST ALL 3,397 PATHS, and deliberately does not. Enumerating
 * them would stretch the build from ~1m to many minutes to save only the FIRST visitor to
 * each page. Verified: with `generateStaticParams` returning an EMPTY array, every path
 * still returned `x-nextjs-cache: HIT` in ~5ms once warm. So the export switches ISR on
 * and every real page caches itself on first request. With 43.7% of traffic being bots,
 * the cache warms itself for free.
 *
 * ⚠️ `revalidate = 300` IS A STALENESS CEILING, NOT A TIMER. Nothing polls. A request
 * arriving after the window serves the CACHED copy instantly and triggers a background
 * rebuild; the next request gets the new HTML. No traffic means no rebuilds and no
 * queries. And 300s is not how long an edit takes to appear — the admin routes call
 * `revalidateTag` (`src/lib/cache-invalidation.ts`), which clears this immediately.
 * NO REDEPLOY IS NEEDED to publish content.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ⚠️⚠️ GEO-TARGETING IS DISABLED ACROSS ALL 3,397 PAGES. ⚠️⚠️
 * ────────────────────────────────────────────────────────────────────────────
 *
 * One cached HTML file is served to everyone, so it cannot vary by visitor. The two
 * `getUserCountryFromCookies()` calls (in `generateMetadata` and in `DomainPage`) are now
 * `ALL_COUNTRIES`. A page created with `targetCountries: ['IN']` would be served to every
 * visitor worldwide, silently — no error, no warning.
 *
 * Verified against production 15 Dec 2026: **3,397 of 3,397 pages and 36 of 36 domains are
 * `['ALL']`.** Every `buildCountryFilter` call was already matching its `has: 'ALL'`
 * branch. This changes the queries' shape, not their result.
 *
 * ⚠️ TO REVERSE, ALL FOUR TOGETHER — any one alone does nothing:
 *   1. This export → `export const dynamic = 'force-dynamic'`
 *   2. `generateMetadata` → restore `getUserCountryFromCookies()`
 *   3. `DomainPage` → restore it there too, with the IDENTICAL value
 *   4. `src/components/header/SiteHeader.tsx` → restore it there, or the header still
 *      leaks geo-targeted domains into the menu on every page
 *
 * ⚠️ `searchParams` CANNOT BE READ ANYWHERE IN THIS FILE while this export exists — not
 * even in a branch. See the note on the `Props` type for the experiment proving it fails
 * at REQUEST time with a clean build.
 *
 * Full reasoning and measurements: PERFORMANCE-AND-COST-FINDINGS.md §3, §5, §9, Option 4.
 */
export const revalidate = 300;

/**
 * Serve paths that were never prerendered, rather than 404ing them.
 *
 * ⚠️ WITHOUT THIS, EVERY PAGE WOULD 404. There is no `generateStaticParams` above, so the
 * prerendered set is EMPTY — `dynamicParams = false` would mean "404 anything not in that
 * empty set", i.e. the entire site. This export is what makes the on-demand strategy work.
 *
 * Genuinely missing pages still 404 correctly: the `notFound()` calls in the component
 * below handle a slug with no matching database row.
 */
export const dynamicParams = true;

/**
 * Exists ONLY to switch ISR on. Returns nothing, prerenders nothing.
 * ============================================================================
 *
 * ⚠️ THE EMPTY ARRAY IS CORRECT AND DELIBERATE — DO NOT "FIX" IT BY ADDING A SLUG.
 *
 * This function's EXISTENCE is the entire point; its return value is not. Without the
 * export the route is `ƒ` (re-rendered per request, nothing cached). With it — even
 * returning `[]` — the route is `●` and every one of the 3,397 paths is cached after its
 * own first request. `dynamicParams = true` is what extends ISR to paths outside the
 * prerendered set, and an empty set is a perfectly good set to extend.
 *
 * Verified against a production build, third request to each path, all `x-nextjs-cache:
 * HIT` in ~5ms: /domain/gdesign, /domain/gdesign/ytube, /domain/gdesign/roadmap,
 * /domain/webdev, /domain/appdev, and a nonexistent slug (whose 404 caches too).
 *
 * ⚠️ WHY NOT PRERENDER A REAL SLUG. The first version of this returned
 * `[{ slug: ['gdesign'] }]` to avoid building a 404. That worked, but it hardcoded a
 * DATABASE VALUE IN SOURCE: rename or unpublish that domain and the line silently wastes
 * its one prerender, with nothing to flag it. The empty array has no such coupling and
 * measures identically.
 *
 * ⚠️ WHY NOT RETURN ALL 3,397 PATHS. It would add many minutes to a ~1m build and buy
 * only the first visitor to each page a faster response. They cache themselves on first
 * request anyway, and with 43.7% of traffic being bots they are warmed constantly.
 *
 * ⚠️ IF A WARM-FROM-DEPLOY SET IS EVER WANTED, query the database here for the top N
 * domains rather than typing slugs — self-maintaining, and it cannot go stale.
 */
export async function generateStaticParams() {
  return [];
}

type Props = {
  params: Promise<{ slug: string[] }>;
  /*
    ⚠️ THERE IS NO `searchParams` HERE ANY MORE, AND IT CANNOT COME BACK.
    ==========================================================================

    It used to carry `?topic=`, which deep-links a roadmap topic's Sheet. The note that
    stood here predicted this exact moment: reading `searchParams` was "free" only because
    the route was already `force-dynamic`, and it warned that making the route static would
    require revisiting it. That is what happened on 16 Dec 2026.

    ⚠️ THIS IS NOT A STYLE PREFERENCE — IT IS A HARD CONSTRAINT, VERIFIED BY EXPERIMENT. A
    route with `revalidate` CANNOT read `searchParams`, not even inside a branch that only
    some URLs reach. A throwaway route was built to test exactly that: a `[...slug]` page
    with `revalidate = 300` whose roadmap-equivalent branch called `connection()` and then
    read `searchParams`. Results:

        /zzprobe/static-one   (prerendered)      200, x-nextjs-cache: HIT
        /zzprobe/ondemand     (on-demand ISR)    200
        /zzprobe/dyn?topic=x  (connection + sp)  500  DYNAMIC_SERVER_USAGE

    ⚠️ AND THE BUILD PASSED. The failure is at REQUEST time, not build time — so adding a
    `searchParams` read back here would ship green and 500 in production on the roadmap
    pages only. Do not trust a clean build on this point.

    WHERE `?topic=` LIVES NOW: `RoadmapView` reads it client-side with `useSearchParams()`.
    It already held `openTopic` in `useState`, so this moved the READ to where the state
    already was. Deep links still work; the Sheet opens a moment after paint instead of
    being open in the server HTML.
  */
};

// ============================================
// Metadata
// ============================================

/**
 * Per-page `<title>`, `<meta description>`, canonical URL and Open Graph tags.
 * ============================================================================
 *
 * THE PROBLEM THIS SOLVES
 * -----------------------
 * Before this existed, the site had exactly one `metadata` export (the root layout)
 * and zero `generateMetadata` functions — so EVERY url returned the identical head:
 *
 *     <title>ATNO - Domain Explorer</title>
 *
 * `/domain/genai/videogen`, `/domain/appdev/ios`, `/domain/webdev/withcode` — all the
 * same. The `<title>` is the single strongest on-page ranking factor, and site-wide
 * duplicate titles are a direct quality problem: Google has no way to tell the pages
 * apart, and search results show the same meaningless line for every one of them.
 *
 * WHY THIS COSTS NO EXTRA DATABASE QUERIES
 * ----------------------------------------
 * Next.js runs `generateMetadata` and the page component for the same request, and
 * every service method is wrapped in React's `cache()` — a per-request memo. Calling
 * `DomainService.getWithPages(domainSlug)` here and again in the component below
 * executes ONE query; the second call is served from the memo.
 *
 * ⚠️ That only holds while the ARGUMENTS MATCH EXACTLY. `cache()` keys on the
 * argument list, so `getByPath(domain.id, restSlug, pageType, userCountry)` here must
 * pass the identical values the component passes. Change one call and you silently
 * double the query count for every page view. The calls below are deliberately
 * identical to the ones in `DomainPage`.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const awaitedParams = await params;
  const [domainSlug, ...restSlug] = awaitedParams.slug;
  /*
    ⚠️ `ALL_COUNTRIES`, NOT THE VISITOR'S COUNTRY — this route is statically rendered now,
    so there is no visitor at render time. This line read
    `await getUserCountryFromCookies()`, and that cookie read was one of the three things
    keeping the route dynamic. See the note on `revalidate` above.

    ⚠️ IT MUST MATCH THE COMPONENT'S ARGUMENT EXACTLY. `isContentVisibleToUser` below and
    the identical call in `DomainPage` both take this value, and the service layer's
    `cache()` keys on the argument list. If these two ever diverge, every page view
    silently runs the queries twice — the trap the long note below already warns about.
  */
  const userCountry = ALL_COUNTRIES;

  const domain = await DomainService.getWithPages(domainSlug);

  // No such domain → the component below returns notFound(). Metadata for a 404
  // barely matters (Google won't index a 404 regardless), but `noindex` here costs
  // nothing and is correct if the status ever changes.
  if (!domain) {
    return { title: 'Not Found', robots: { index: false, follow: false } };
  }

  // Domain exists but isn't targeted at this visitor's country → also a 404.
  if (!isContentVisibleToUser(domain.targetCountries, userCountry)) {
    return { title: 'Not Found', robots: { index: false, follow: false } };
  }

  /*
    Not published → 404, so the metadata must say so too. Mirrors the identical guard in the
    page component below; see the long note there for why this gate did not exist before.

    ⚠️ Both places need it. `generateMetadata` and the component run independently, so a
    component-only guard would emit a real title and canonical URL for a page that then 404s —
    telling a crawler the page is genuine while serving it a 404.
  */
  if (domain.status !== 'PUBLISHED') {
    return { title: 'Not Found', robots: { index: false, follow: false } };
  }

  // Titles in the DB carry emoji ('🖌️ Graphic Designing'). Keep them in the UI,
  // strip them here — see the reasoning in src/lib/seo.ts.
  const domainName = stripEmoji(domain.name);

  // --------------------------------------------------------------------------
  // Domain root — /domain/gdesign
  // --------------------------------------------------------------------------
  if (restSlug.length === 0) {
    const path = `/domain/${domain.slug}`;
    /*
      #38 / O-4 — the same three-rung chain the nested-page branch uses, so a domain root and a
      page under it cannot disagree about which field wins.

        domain.metaDescription   used verbatim, no floor — a deliberate choice
        domain.description       borrowed only at >= META_BORROW_FLOOR
        the template             what every domain got before this

      ⚠️ IT IS THE DOMAIN'S FIELDS, NOT THE `__main__` PAGE'S — matching the heading rule in
      `SectionBasedLayout` and `SubcategorySelector`. Setting a description on `__main__` changes
      neither the heading nor the meta tag on a domain root, which is surprising exactly once.
    */
    const authoredDomainMeta = domain.metaDescription?.trim();
    const domainOnPage = domain.description?.trim();
    const description = authoredDomainMeta
      ? truncate(authoredDomainMeta)
      : domainOnPage && domainOnPage.length >= META_BORROW_FLOOR
        ? truncate(domainOnPage)
        : truncate(
            `Curated tools, resources and channels for ${domainName}. Hand-picked and organised on ATNO.`
          );

    return {
      // The `template` in src/app/layout.tsx turns this into
      // "Graphic Designing | ATNO".
      title: domainName,
      description,
      alternates: {
        // Relative on purpose — `metadataBase` in the root layout expands this to
        // https://atno.io/..., so BOTH production hostnames emit the same canonical
        // and Google stops treating nested-two.vercel.app as a second site.
        canonical: path,
      },
      // Via the builders so `og:type` / `og:site_name` / `og:locale` are included —
      // Next.js REPLACES the layout's openGraph object rather than merging into it,
      // so anything omitted here would silently disappear from the rendered head.
      openGraph: buildOpenGraph({ title: domainName, description, url: path }),
      twitter: buildTwitter({ title: domainName, description }),
      robots: buildRobots(isGloballyIndexable(domain.targetCountries)),
    };
  }

  // --------------------------------------------------------------------------
  // Nested page — /domain/webdev/courses, /domain/webdev/withcode/ytube
  // --------------------------------------------------------------------------
  // Identical arguments to the component's call → one query, not two.
  const page = await PageService.getByPath(
    domain.id,
    restSlug,
    domain.pageType as 'direct' | 'hierarchical',
    userCountry
  );

  if (!page) {
    return { title: 'Not Found', robots: { index: false, follow: false } };
  }

  const pageTitle = stripEmoji(page.title);
  const path = `/domain/${domain.slug}/${restSlug.join('/')}`;

  // "YouTube Channels · Graphic Designing" → rendered by the layout's template as
  // "YouTube Channels · Graphic Designing · ATNO". Only the page and its own domain
  // are included, not every intermediate path segment, so deep paths don't produce
  // unreadably long titles.
  //
  // ⚠️ Separator is `·` not `|` — see TITLE_SEPARATOR in src/lib/seo.ts. Several
  // domain names contain literal pipes ("AI | ML | DL [ Traditional ]").
  const title = `${pageTitle}${TITLE_SEPARATOR}${domainName}`;
  const description = buildPageDescription(page, pageTitle, domainName);

  /*
    ⚠️ `?topic=` MUST NOT BE INDEXED, AND MUST CANONICALISE TO THE BARE URL (L-8).
    ==========================================================================
    A roadmap deep-links every topic — `…/roadmap/frontend?topic=kubernetes` — and each of those
    URLs serves THE WHOLE PAGE with one panel open. They are not separate documents.

    Left alone, a 50-topic roadmap becomes 50 near-identical URLs competing with the page they
    came from, which is textbook keyword cannibalisation: Google picks one arbitrarily, and it
    may not be the canonical one.

    Two parts, and BOTH are needed:
      • `canonical: path` — the bare URL, with the parameter dropped. `path` is built from the
        route segments above and never contains a query string, so this is correct by
        construction rather than by stripping.
      • `index: false, follow: true` — keep the variant out of the index, but still crawl
        through it.

    ⚠️ `follow: true`, not `noindex, nofollow`. The panel's content is real content, and its
    links are worth discovering. This says "do not list this URL", not "ignore what is on it".

    ──────────────────────────────────────────────────────────────────────────
    ⚠️⚠️ HALF OF THIS IS CURRENTLY UNENFORCED — A KNOWN, DEFERRED GAP (16 Dec 2026).
    ──────────────────────────────────────────────────────────────────────────

    `generateMetadata` can no longer see `?topic=`: reading `searchParams` is incompatible
    with the ISR rendering this route now uses (see the note on the `Props` type for the
    experiment that proved it). So of the two parts above:

      ✅ `canonical: path`  STILL CORRECT AND STILL ENFORCED. `path` is built from the route
                            segments and never contained the query string, so dropping the
                            parameter was always "by construction" rather than by stripping.
                            This is the part that does the heavy lifting against
                            cannibalisation — it tells Google which URL is the real one.

      ⚠️ `index: false`     NO LONGER APPLIED to `?topic=` URLs. The server cannot
                            distinguish them, so every variant now gets the bare page's
                            robots value.

    WHY THIS WAS JUDGED ACCEPTABLE RATHER THAN BLOCKING. There are exactly **2 roadmap
    pages** out of 3,397 (verified by a `contentType` groupBy against production:
    table 2882, rich_text 395, subcategory_list 73, section_based 45, roadmap 2). The
    canonical still points every variant at the bare URL, which is the signal Google
    actually consolidates on. Google does not execute client-side `useSearchParams()`, so
    it has no new reason to discover `?topic=` URLs in the first place — they enter the
    index only if someone links one.

    ⚠️ THIS IS DEFERRED WORK, NOT A DECISION THAT IT DOES NOT MATTER. If roadmap pages
    multiply, or if `?topic=` URLs start appearing in Search Console's coverage report,
    the fix is to give roadmaps their own route segment that stays dynamic. Tracked in
    PERFORMANCE-AND-COST-FINDINGS.md.
  */
  const isTopicVariant = false;

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: buildOpenGraph({ title, description, url: path }),
    twitter: buildTwitter({ title, description }),
    // BOTH the domain and the page must be globally targeted for this URL to be
    // indexable. See isGloballyIndexable() in src/lib/seo.ts for why — it prevents
    // the soft-404 chain described in finding #15.4.
    robots: isTopicVariant
      ? { index: false, follow: true }
      : buildRobots(isGloballyIndexable(domain.targetCountries, page.targetCountries)),
  };
}

/**
 * Turn "is this indexable?" into the `robots` metadata field.
 *
 * Returning `undefined` when indexable is deliberate: Next.js then emits no robots
 * meta tag at all, and the absence of a tag already means "index, follow" — that's
 * the default. Emitting `<meta name="robots" content="index, follow">` would be
 * redundant noise on every page.
 *
 * When NOT indexable we use `index: false, follow: true` — "keep this page out of
 * search results, but still crawl its links". We still want Google discovering
 * deeper pages through it; we just don't want this URL itself in the index, because
 * it 404s for most of the world.
 */
function buildRobots(indexable: boolean): Metadata['robots'] {
  return indexable ? undefined : { index: false, follow: true };
}

/**
 * Build a meta description for a page.
 *
 * Preference order:
 *   1. The page's ACTUAL rich-text prose, if it has any. This is the only place on
 *      the site with real written content, so it makes a genuinely useful search
 *      snippet instead of a generated sentence.
 *   2. A template shaped by `contentType`, so a table page and a listing page don't
 *      describe themselves identically.
 *
 * `page.richTextContent.htmlContent` is already loaded — `pageWithContentSelect` in
 * src/services/page.service.ts selects it — so reading it here costs nothing.
 *
 * ⚠️ Honest limitation: templated descriptions are near-duplicates across pages,
 * varying only by title. Google largely ignores meta description for RANKING (it's a
 * snippet hint, and Google often writes its own from page content anyway), so this is
 * acceptable. It is not a substitute for real written intros on category pages —
 * that's product work, noted at the end of finding #14.
 */
function buildPageDescription(
  page: {
    contentType: string;
    /** #38 — the authored search snippet. Wins over everything below it. */
    metaDescription?: string | null;
    /** #38 — the on-page line. Borrowed for search only when it is long enough to serve. */
    description?: string | null;
    richTextContent?: { htmlContent: string } | null;
  },
  pageTitle: string,
  domainName: string
): string {
  /*
    0a. `metaDescription` — somebody deliberately writing a search snippet (#38, O-4).

    ⚠️ NO LENGTH FLOOR ON THIS ONE, unlike every branch below it, and that asymmetry is the whole
    design rather than an oversight. This field exists for the case where the generated description
    is wrong; if an author chose 25 characters, overriding them would make the field untrustworthy —
    and a field you cannot trust to be used is worse than no field.
  */
  const authored = page.metaDescription?.trim();
  if (authored) {
    return truncate(authored);
  }

  /*
    0b. The on-page `description`, BORROWED (#38, O-4).

    ⚠️ THIS ONE DOES GET THE FLOOR, because it was not written for search. It was written to sit
    under a heading, where 36 characters is a good length — that was the measured median of the only
    three author-written descriptions that existed before this feature. As a search snippet, the
    real value "Data analyst roadmpa" is worse than the generated template it would replace.

    So: use it when it is substantial enough to serve two purposes, fall through when it is not.
  */
  const onPage = page.description?.trim();
  if (onPage && onPage.length >= META_BORROW_FLOOR) {
    return truncate(onPage);
  }

  /*
    ⚠️ `Roadmap.description` USED TO BE CHECKED HERE, ABOVE EVERYTHING, and it is gone as of
    #38 / O-5. It was an author-written intro line for exactly one content type — the same job
    `Page.description` now does for all of them — so the two would have been rival sources for one
    piece of text, with an author editing whichever box they found first.

    Branches 0a and 0b above replace it, and they apply to every page type rather than to roadmaps
    alone.
  */

  // 1. Real prose, if this page has any.
  const html = page.richTextContent?.htmlContent;
  if (html) {
    const text = htmlToText(html);
    // Guard against a page that exists but is effectively empty ('<p></p>', or a
    // couple of stray words) — a two-word description is worse than a template.
    if (text.length >= 40) {
      return truncate(text);
    }
  }

  // 2. Fall back to a contentType-aware template.
  switch (page.contentType) {
    case 'table':
      return truncate(
        `${pageTitle} in ${domainName} - a curated, comparable list of options on ATNO.`
      );
    /*
      ⚠️ THIS COMMENT USED TO SAY a roadmap's own `description` was better than this template and
      "not read here yet". It is resolved rather than still pending: `Roadmap.description` no longer
      exists (#38 / O-5), and an author-written line for a roadmap page now arrives through branches
      0a/0b above like every other content type's. A roadmap reaches this template only when nobody
      has written either field — which is the same condition as every other case here.
    */
    case 'roadmap':
      return truncate(
        `A step-by-step ${pageTitle} roadmap for ${domainName} - what to learn, in order, on ATNO.`
      );
    case 'section_based':
    case 'subcategory_list':
      return truncate(
        `Browse ${pageTitle} in ${domainName}. Hand-picked tools, resources and channels, organised by category on ATNO.`
      );
    default:
      return truncate(
        `${pageTitle} in ${domainName}. Hand-picked resources and recommendations on ATNO.`
      );
  }
}

// ============================================
// Main Page Component
// ============================================

export default async function DomainPage({ params }: Props) {
  const awaitedParams = await params;
  const [domainSlug, ...restSlug] = awaitedParams.slug;

  /*
    ⚠️ `ALL_COUNTRIES` RATHER THAN THE VISITOR'S COUNTRY. This was
    `await getUserCountryFromCookies()`, and removing it is what allows these 3,397 pages
    to be rendered once and cached instead of rendered per request.

    ⚠️ MUST MATCH `generateMetadata`'s VALUE EXACTLY. Next runs both for the same request
    and the service layer memoises on the argument list, so identical arguments mean ONE
    query. Change one and not the other and every page view silently doubles its queries —
    the trap spelled out in the metadata note above.

    ⚠️ GEO-TARGETING IS THEREFORE OFF ACROSS ALL 3,397 PAGES. `isContentVisibleToUser` and
    the `targetCountries` checks below still run, but they now evaluate against "ALL" rather
    than the visitor, so a page targeted at one country would be served to everyone.
    Verified 15 Dec 2026: 3,397 of 3,397 pages are `['ALL']`, so this changes the query's
    shape and not its result. Full reasoning and the reversal procedure are in the
    `revalidate` note above.
  */
  const userCountry = ALL_COUNTRIES;

  // Find domain with its top-level pages
  const domain = await DomainService.getWithPages(domainSlug);

  if (!domain) return notFound();

  // Check if domain is visible to user's country
  if (!isContentVisibleToUser(domain.targetCountries, userCountry)) {
    return notFound();
  }

  /**
   * ⚠️ THIS GATE DID NOT EXIST. It is a real fix, not a refactor of the status change.
   * ==========================================================================
   *
   * Until now this route checked exactly two things — does the domain exist, and is it
   * targeted at the visitor's country. It never looked at publication at all, and
   * `DomainService.exists()`, the one function that would have, is called by nothing.
   *
   * So publication controlled **listing, not access**: a domain absent from `/domain` was
   * still fully readable by anyone who knew its slug.
   *
   * Confirmed by experiment rather than by reading, since a code path alone could not
   * distinguish "gated" from "happened to fail". Two throwaway domains, identical but for
   * publication, both with no pages: **both returned 404** — the 404 came from having no
   * pages, not from the status. The unpublished one's full record (id, name, slug) also
   * appeared in the RSC flight payload of that 404 response.
   *
   * Nothing was exposed in practice, because all 37 domains were published. But DRAFT and
   * UPCOMING domains are the first records that will ever depend on this, and adding the gate
   * while nothing is unpublished means it can be verified to change nothing today.
   *
   * ⚠️ `!== 'PUBLISHED'` rather than listing the two hidden states. A future `ARCHIVED` then
   * defaults to hidden, which is the safe direction to be wrong in.
   */
  if (domain.status !== 'PUBLISHED') {
    return notFound();
  }

  // Transform domain for component compatibility
  // Components expect pages with content/subPages, but service returns PageBasic
  const domainForComponents = {
    ...domain,
    pages: domain.pages.map(p => ({
      ...p,
      content: [],
      subPages: [],
    })),
  };

  /**
   * The URL path this render corresponds to. Rebuilt from `params` rather than read
   * from `headers()`, because reading headers would be a second reason for this route
   * to be dynamic — and `cookies()` is already one too many (see #8-DR).
   */
  const contextPath = `/domain/${awaitedParams.slug.join('/')}`;

  /**
   * BreadcrumbList structured data.
   * ==========================================================================
   * Puts a readable hierarchy into search results in place of the raw URL:
   *
   *   before:  https://atno.io/domain/webdev/nocode/websitebuilders
   *   after:   ATNO › Domains › Web Development › Website Builders (CMS)
   *
   * ⚠️ THIS RE-ENABLES THE BREADCRUMB QUERIES #7 JUST TURNED OFF — but deliberately,
   * and in a different place. #7 removed them from `/api/page-context`, which the
   * client hits on EVERY page load and which discarded the result. Here the data is
   * actually used, and it runs on the page render instead. `getBreadcrumbData` is
   * `cache()`-wrapped, so it executes once per request no matter how many times it is
   * called.
   *
   * ⚠️ Correct labels depend on the parent-chain fix in `buildBreadcrumbData`. Before
   * it, 20 of 1,163 paths resolved to a DIFFERENT page's title — `websitebuilders`
   * reported "AI Website Builders" for a page actually called
   * "Website Builders (CMS)". Feeding that to Google would have been worse than
   * emitting nothing, which is why the fix landed first.
   */
  const breadcrumb = await NavigationService.getBreadcrumbData(contextPath, userCountry);
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(breadcrumb.items);

  /**
   * The page body is assigned to a variable rather than returned from each branch.
   *
   * WHY: this component previously had six separate `return` statements. Wrapping every
   * one of them in a fragment alongside `<JsonLd>` would mean six chances to forget
   * one — and a missing block is invisible, since nothing renders and no error occurs.
   * One assignment plus one return makes it structural.
   */
  let content: React.ReactNode;

  // Top-level domain access (e.g., /domain/gdesign)
  if (restSlug.length === 0) {
    if (domain.pageType === 'direct') {
      /**
       * Direct domains: show the `__main__` page with its sections.
       *
       * ⚠️ THIS IS A READ. IT MUST STAY A READ. (finding #11)
       *
       * This line used to call `PageService.getOrCreateMainPage(...)`, which did a
       * `findFirst` and then CREATED the `__main__` row if it was missing. That meant a
       * plain `GET` from an anonymous visitor could write to the database. Three problems
       * with that:
       *
       *   1. This route is `force-dynamic`, so it ran on EVERY visit to a direct
       *      domain's root — including every Googlebot crawl. A read request must never
       *      mutate data.
       *
       *   2. `findFirst`-then-`create` is not atomic, and there is no unique constraint
       *      on `Page` for this (only a NON-unique `Page_domainId_parentId_slug_idx`).
       *      Two concurrent first-hits could both pass the check and both insert, leaving
       *      the domain with two competing root pages.
       *
       *   3. It hid a broken invariant. If `__main__` ever went missing the public site
       *      silently repaired itself and nobody found out.
       *
       * SO WHO CREATES `__main__` NOW? The two admin write paths that can produce a
       * `direct` domain, both of which check before inserting:
       *   - `POST /api/admin/domains`           — domain created as `direct`
       *   - `PUT  /api/admin/domains/[id]`      — `hierarchical → direct` switch (:196)
       * plus `POST /api/admin/pages` (:171), which self-heals a missing `__main__` — and
       * that one is fine, because it is already a write request.
       *
       * WAS IT SAFE TO REMOVE THE SAFETY NET? Checked against real data first: all 32
       * `direct` domains have a `__main__` row, 0 have duplicates, and 0 `hierarchical`
       * domains have a stray one. The create branch had never fired.
       *
       * BONUS: `getOrCreateMainPage` was a plain `async` function — deliberately
       * uncached, because it could write. `getMainPage` wraps `unstable_cache`, so these
       * 32 domain roots now hit the Data Cache instead of the database on every view.
       */
      const mainPage = await PageService.getMainPage(domain.id);

      /**
       * A `direct` domain with no `__main__` page has no root content to render, so 404
       * is the honest answer — there is genuinely nothing there.
       *
       * The `console.error` is the point of this branch: it turns a silent
       * self-repairing write into a visible signal in the Vercel logs, naming the exact
       * domain so it can be fixed in the admin UI. Per the audit above this should never
       * fire; if it does, the invariant broke and we want to know.
       */
      if (!mainPage) {
        console.error(
          `[#11] direct domain "${domain.slug}" (${domain.id}) has no __main__ page — ` +
            `its root will 404. Re-save the domain in admin to recreate it.`
        );
        return notFound();
      }

      /*
        Two queries in parallel: the published children that fill the sections, and the upcoming
        ones that fill the block beneath them. They are separate queries rather than one filtered
        two ways because `getChildPages` is PUBLISHED-only by design — the upcoming rows are not
        in its result and could not be recovered from it.
      */
      const [childPages, upcomingChildPages] = await Promise.all([
        PageService.getChildPages(domain.id, mainPage.id, userCountry),
        PageService.getUpcomingChildPages(domain.id, mainPage.id, userCountry),
      ]);

      content = (
        <SectionBasedLayout
          domain={domain}
          page={mainPage}
          childPages={childPages}
          upcomingChildPages={upcomingChildPages}
          currentPath={`/domain/${domain.slug}`}
        />
      );
    } else {
      // Hierarchical domains: show subcategory selection
      content = <SubcategorySelector domain={domainForComponents} />;
    }
  } else {
    // Nested page access (e.g., /domain/webdev/courses)
    const page = await PageService.getByPath(
      domain.id,
      restSlug,
      domain.pageType as 'direct' | 'hierarchical',
      userCountry
    );

    if (!page) return notFound();

    // Transform page for component compatibility
    const pageForComponents = {
      ...page,
      subPages: page.subPages.map(sp => ({
        ...sp,
        content: [],
        subPages: [],
      })),
    };

    // Render based on content type
    switch (page.contentType) {
      case 'section_based': {
        // Same pair as the domain-root branch above — a section-based page nested deeper gets
        // the identical treatment, so the block appears wherever sections do.
        const [childPages, upcomingChildPages] = await Promise.all([
          PageService.getChildPages(domain.id, page.id, userCountry),
          PageService.getUpcomingChildPages(domain.id, page.id, userCountry),
        ]);
        content = (
          <SectionBasedLayout
            page={page}
            domain={domain}
            childPages={childPages}
            upcomingChildPages={upcomingChildPages}
            currentPath={`/domain/${domain.slug}/${restSlug.join('/')}`}
          />
        );
        break;
      }
      case 'subcategory_list':
        content = <SubcategorySelector domain={domainForComponents} page={pageForComponents} />;
        break;
      case 'table':
        content = <TableLayout page={page} domain={domain} />;
        break;
      case 'rich_text':
        content = <RichTextLayout page={page} domain={domain} />;
        break;
      case 'roadmap': {
        /*
          The "Choose your role" options: this page's PUBLISHED roadmap siblings.

          ⚠️ `getChildPages` is PUBLISHED-only and country-filtered by design, which is exactly
          what is wanted — a DRAFT role must be absent from the dropdown AND 404 on its own URL,
          and both follow from the one query rather than from two rules that could disagree.

          ⚠️ A roadmap at the ROOT of a domain has `parentId === null` and therefore no siblings
          to query. That is the single-roadmap case (33.2a) and it is correct: one option means
          the dropdown is not rendered at all.
        */
        const siblingRoles = page.parentId
          ? (await PageService.getChildPages(domain.id, page.parentId, userCountry)).filter(
              (sibling) => sibling.contentType === 'roadmap'
            )
          : [];

        content = (
          <RoadmapLayout
            page={page}
            domain={domain}
            siblingRoles={siblingRoles}
            currentPath={`/domain/${domain.slug}/${restSlug.join('/')}`}
            /*
              ⚠️ ALWAYS `null` FROM THE SERVER NOW. This was `openTopic={topicParam}`, read
              from `searchParams`, which an ISR route cannot do (see the `Props` note).
              `RoadmapView` reads `?topic=` itself with `useSearchParams()`, so deep links
              still open the right Sheet — a moment after paint rather than in the server
              HTML. The prop is kept so the server can still force a topic open if a future
              non-query mechanism needs to.
            */
            openTopic={null}
          />
        );
        break;
      }
      default:
        content = <NarrativeLayout page={page} domain={domain} />;
        break;
    }
  }

  return (
    <>
      <JsonLd data={breadcrumbJsonLd} />
      {content}
    </>
  );
}
