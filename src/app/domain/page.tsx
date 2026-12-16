// app/domain/page.tsx
// 
// Domain Index Page - Shows all published domains organized by category
// Uses Services Layer for data fetching
// Rendered dynamically — see the note on `dynamic` below

import type { Metadata } from 'next';
import Link from 'next/link';
/*
  ⚠️ `ALL_COUNTRIES`, NOT `getUserCountryFromCookies` — this page is static now.
  The cookie-reading helper was removed from this file deliberately; see the long note on
  `revalidate` below. If you are restoring geo-targeting, the import comes back too.
*/
import { ALL_COUNTRIES } from '@/lib/countries';
import { DomainService, CategoryService, type DomainWithCategory, type CategoryFull } from '@/services';
import { buildOpenGraph, buildTwitter, SITE_NAME } from '@/lib/seo';
import { buildOrganizationJsonLd } from '@/lib/structured-data';
import { JsonLd } from '@/components/JsonLd';
import { PageHeading } from '@/components/domain/PageHeading';
import { UpcomingList } from '@/components/domain/UpcomingList';
import { ItemIcon } from '@/components/domain/ItemIcon';

// ============================================
// Rendering Configuration
// ============================================

/**
 * ISR — this page is a STATIC file, rebuilt at most once every 5 minutes.
 * ============================================================================
 *
 * This route was `force-dynamic` until 15 Dec 2026. It is now statically rendered, which
 * is the single largest performance change available to the site: `/` and `/domain` are
 * the most-visited URLs, and they no longer run a serverless function at all for the
 * typical visitor. See PERFORMANCE-AND-COST-FINDINGS.md §3 and Option 3.
 *
 * WHAT `revalidate = 300` MEANS, SINCE IT IS ROUTINELY MISREAD. It is NOT a timer and it
 * does NOT poll the database every 5 minutes. It is a ceiling on staleness:
 *
 *   t+0s    page built, HTML cached
 *   t+240s  visitor → cached HTML, still fresh, NO database access
 *   t+360s  visitor → cached HTML (stale) served INSTANTLY, and a rebuild is kicked off
 *           in the background. That visitor never waits for it.
 *   t+361s  next visitor → the newly built HTML
 *
 * So the rebuild is triggered by a REQUEST, not by the clock. No traffic for six hours
 * means no queries for six hours. Cost scales with traffic, not with time.
 *
 * ⚠️ THE LOCAL BUILD TABLE SAYS `1m`, PRODUCTION SAYS 300s, AND BOTH ARE CORRECT —
 * THEY DESCRIBE DIFFERENT LAYERS. Verified against production on 16 Dec 2026:
 *
 *     X-Nextjs-Prerender: 1        ← the HTML is prerendered, not rendered per request
 *     X-Nextjs-Stale-Time: 300     ← THIS value, governing how long the HTML is served
 *     X-Vercel-Cache: HIT
 *
 *   300s (this line)         how long the CACHED HTML is served before a background rebuild
 *   60s  (the `1m` column)   `CACHE_DURATIONS.MEDIUM` inside `DomainService.getAll` and
 *                            `getUpcoming` — how long the QUERY RESULTS are reused
 *
 * The route table surfaces the shortest duration involved in the render, which is the
 * inner data cache. It is not the page's serving window. Do not "correct" this 300 to 60
 * on the strength of that column.
 *
 * ⚠️ 300s IS NOT HOW LONG AN EDIT TAKES TO GO LIVE. The 14 admin routes call
 * `revalidateTag` (see `src/lib/cache-invalidation.ts:141`), which clears this cached HTML
 * **immediately**. Add a domain and it is live at once — NO REDEPLOY NEEDED. This window
 * only governs drift if a tag invalidation is ever missed, or the database is changed
 * outside the admin UI.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ⚠️⚠️ GEO-TARGETING IS DISABLED ON THIS PAGE. READ THIS BEFORE ADDING A DOMAIN. ⚠️⚠️
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Static rendering and per-visitor content are mutually exclusive BY DEFINITION — one HTML
 * file is served to everyone, so it cannot know who is asking. Making this page static
 * therefore required removing the `cookies()` read below, and the queries now run with
 * `ALL_COUNTRIES` instead of the visitor's country.
 *
 * WHAT THIS MEANS IN PRACTICE: if a domain is ever created with `targetCountries` set to
 * anything other than `['ALL']` — say `['IN']` — **it will be shown to EVERY visitor
 * worldwide from this page and from the site header.** There will be no error, no warning
 * and no visible symptom. It will simply be wrong.
 *
 * WHY THIS WAS JUDGED ACCEPTABLE (15 Dec 2026). Verified directly against the production
 * database: **36 of 36 domains and 3,397 of 3,397 pages have `targetCountries: ['ALL']`.**
 * Not one row uses geo-targeting, and none is planned. Every call to `buildCountryFilter`
 * was already matching on its `has: 'ALL'` branch; the visitor's country branch never
 * fired. So this change alters the query's shape but not, today, its result.
 *
 * ⚠️ HOW TO REVERSE IT, IF GEO-TARGETING IS EVER NEEDED. All three of these, together —
 * any one alone does nothing:
 *   1. This export → `export const dynamic = 'force-dynamic'`
 *   2. `DomainIndexPage` below → restore `getUserCountryFromCookies()` and pass it to
 *      both `DomainService` calls in place of `ALL_COUNTRIES`
 *   3. `src/components/header/SiteHeader.tsx` → the same restoration there, or the header
 *      keeps leaking the geo-targeted domain into the menu on every page of the site
 * The page becomes dynamic again and the performance gain is given back. That is the
 * trade; it was made knowingly.
 *
 * ⚠️ `/domain/[...slug]` IS STILL DYNAMIC and still reads cookies. This change covers the
 * LISTING only. Do not assume the rest of the site follows the same rules.
 */
export const revalidate = 300;

// ============================================
// Metadata
// ============================================

/**
 * Static metadata — this is a single, fixed page, so there's nothing to compute
 * per-request and no need for `generateMetadata`.
 *
 * This is the site's real landing page, and since M-1 it is served at BOTH `/` and `/domain` —
 * `next.config.ts` rewrites the root here, so `atno.io` renders this component with no redirect
 * and no round trip. (It used to be a 308; the full reasoning for the change is beside the
 * rewrite rule.)
 *
 * ⚠️ The canonical below is still `/domain`, so that remains the URL Google indexes and the one
 * inbound links to `atno.io` consolidate onto. Unchanged behaviour — but now that both URLs
 * serve, "which one should be canonical" is a live question rather than a settled one.
 */
const DESCRIPTION =
  'Browse every domain on ATNO — curated tools, resources and channels across design, development, AI, ecommerce and more.';

/**
 * The line shown UNDER THE HEADING on this page (#38, O-3).
 *
 * ⚠️ A SECOND CONSTANT RATHER THAN A SHORTER `DESCRIPTION`, and the reason is the same one that
 * made `Page.description` and `Page.metaDescription` two fields instead of one: the two strings
 * have different jobs and different ideal lengths.
 *
 *   DESCRIPTION       ~120 chars, for a search result. Names the site ("on ATNO") because a
 *                     searcher has not arrived yet and needs to know whose page this is.
 *   PAGE_DESCRIPTION  ~60 chars, for someone already looking at the page. Naming the site here is
 *                     redundant, and the length that reads well under an <h1> is roughly half what
 *                     reads well in a SERP.
 *
 * Shortening the one constant to suit the page would have quietly weakened the search snippet —
 * the kind of trade that is invisible until traffic drops.
 */
const PAGE_DESCRIPTION = 'Curated tools, resources and channels for every field we cover.';

/**
 * Used for both the `<title>` and the Open Graph / Twitter title, so the search
 * result and the chat-app link preview say the same thing.
 *
 * Note `og:title` does NOT go through the layout's `%s · ATNO` template — that
 * only applies to `metadata.title`. Without spelling it out here, previews would
 * have shown a bare "Domains" while search showed the full brand-led title.
 */
const TITLE = `${SITE_NAME} - Curated Tools & Resources, by Domain`;

export const metadata: Metadata = {
  /**
   * ⚠️ `absolute` — this bypasses the `%s · ATNO` template in src/app/layout.tsx.
   *
   * WHY THIS PAGE IS SPECIAL: `atno.io` serves this component directly (M-1's rewrite), and
   * this page's own canonical points at `/domain`. Either way it is the de-facto homepage — the
   * URL people type, link to, and paste into chat.
   *
   * Through the template it would render as `Domains · ATNO`, which describes the
   * page mechanically and says nothing about what ATNO is. For the site's single
   * most-linked URL, the brand and the value proposition should lead. Every OTHER
   * page keeps the template, where a trailing brand is exactly right.
   *
   * Written out in full rather than `Domains` + template so there is only one
   * "ATNO" in the string — the template would otherwise append a second one.
   */
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: {
    // Relative on purpose: `metadataBase` in the root layout expands it to
    // https://atno.io/domain, so both production hostnames emit the same canonical.
    canonical: '/domain',
  },
  // Via the builders, not inline: Next.js replaces (does not merge) the layout's
  // openGraph/twitter objects, so any field omitted here would be dropped entirely.
  openGraph: buildOpenGraph({ title: TITLE, description: DESCRIPTION, url: '/domain' }),
  twitter: buildTwitter({ title: TITLE, description: DESCRIPTION }),
};

// ============================================
// Data Organization Helper
// ============================================

type CategoryGroup = {
  category: CategoryFull | { name: string; slug: string; icon: string; description: string; columnPosition?: number; categoryOrder?: number };
  domains: DomainWithCategory[];
};

type RowData = {
  [column: number]: CategoryGroup | null;
};

function organizeDomainsIntoRows(
  domains: DomainWithCategory[],
  categories: CategoryFull[]
): RowData[] {
  // Group categories by their categoryOrder (row) and columnPosition
  const orderGroups: { [order: number]: { [column: number]: CategoryGroup } } = {};

  // Process all categories
  categories.forEach(category => {
    const categoryDomains = domains
      .filter(domain => domain.category?.id === category.id)
      .sort((a, b) => a.orderInCategory - b.orderInCategory);

    // Skip empty categories
    if (categoryDomains.length === 0) return;

    const categoryGroup: CategoryGroup = {
      category,
      domains: categoryDomains,
    };

    // Group by categoryOrder (row)
    const order = category.categoryOrder;
    if (!orderGroups[order]) {
      orderGroups[order] = {};
    }
    orderGroups[order][category.columnPosition] = categoryGroup;
  });

  // Handle uncategorized domains - add to a special row at the end
  const uncategorizedDomains = domains.filter(domain => !domain.category);
  if (uncategorizedDomains.length > 0) {
    const maxOrder = Math.max(...Object.keys(orderGroups).map(Number), 0);
    const uncategorizedOrder = maxOrder + 1;
    
    if (!orderGroups[uncategorizedOrder]) {
      orderGroups[uncategorizedOrder] = {};
    }
    orderGroups[uncategorizedOrder][1] = {
      category: {
        name: 'Other Domains',
        slug: 'other',
        icon: '📂',
        description: 'Miscellaneous domains',
        columnPosition: 1,
        categoryOrder: uncategorizedOrder,
      },
      domains: uncategorizedDomains,
    };
  }

  // Convert to sorted array of rows
  const sortedOrders = Object.keys(orderGroups)
    .map(Number)
    .sort((a, b) => a - b);

  // Create rows array where each row has columns 1, 2, 3 (or null if empty)
  const rows = sortedOrders.map(order => ({
    1: orderGroups[order][1] || null,
    2: orderGroups[order][2] || null,
    3: orderGroups[order][3] || null,
  }));

  return rows;
}

// ============================================
// Main Page Component
// ============================================

export default async function DomainIndexPage() {
  /*
    Three queries in parallel rather than two.

    ⚠️ `ALL_COUNTRIES` RATHER THAN THE VISITOR'S COUNTRY — this page is statically rendered,
    so there IS no visitor at build time. There used to be a `getUserCountryFromCookies()`
    call on the line above; reading cookies is what kept this route dynamic. The full
    reasoning, the database evidence, and the exact steps to reverse it are in the note on
    `revalidate` at the top of this file. Read that before changing these two arguments.

    ⚠️ BOTH CALLS TAKE THE SAME VALUE, AND THEY MUST CONTINUE TO. `getUpcoming` previously
    took the same `userCountry` as `getAll` for a specific reason: an upcoming domain
    restricted to one country had to stay hidden from everyone else, or "upcoming" became a
    way to leak the existence of geo-restricted content that the published list is careful
    to hide. That invariant is unchanged — the two arguments still match. What changed is
    the value they share.

    ⚠️ DO NOT "OPTIMISE" THIS BY DROPPING THE ARGUMENT. Passing `ALL_COUNTRIES` explicitly
    states the intent at the call site: build the page for the everyone-audience. A missing
    argument would read as an oversight and would change the service signatures besides.
  */
  const [domains, categories, upcomingDomains] = await Promise.all([
    DomainService.getAll(ALL_COUNTRIES),
    CategoryService.getActive(),
    DomainService.getUpcoming(ALL_COUNTRIES),
  ]);

  // Organize domains into rows (grouped by categoryOrder for alignment)
  const rows = organizeDomainsIntoRows(domains, categories);

  return (
    <div className="min-h-screen bg-background">
      {/*
        Organization structured data — emitted ONLY here.

        Tells Google that "ATNO" is a named entity with a canonical URL and a logo,
        rather than leaving it to infer a brand from page text. It can feed a knowledge
        panel and helps disambiguate the name in results.

        ⚠️ Deliberately not on all 1,198 pages. An Organization entity belongs on the
        site's primary entry point — `/` 308-redirects here, so this is it. Repeating an
        identical entity everywhere adds bytes and gives Google conflicting signals
        about which URL is the organisation's home.

        Static, so it costs no database access. See src/lib/structured-data.ts.
      */}
      <JsonLd data={buildOrganizationJsonLd()} />

      {/* Main Content */}
      {/*
        ⚠️ THE PADDING SCALE MIRRORS `SiteNav`'s, AND THE TWO MUST STAY IN STEP.

        This container and the header are both `max-w-7xl mx-auto`, so they share a box —
        but the header insets its content FURTHER with `md:ml-6 md:pl-4 lg:ml-10` on the
        logo and an exact mirror on the action group. Its own comment records the effective
        values: 16px below md, 64px at md, 96px at lg.

        With a plain `px-6` (24px) here, the page text started ~72px LEFT of the header's
        logo at lg — the heading hugged the window edge while the header appeared to leave a
        gap on the right. Easy to misread as a centring bug; it is an alignment one, and it
        only became obvious once the sidebar stopped occupying that space on `/`.

        ⚠️ CHANGE THIS WITH `SiteNav`, NEVER ALONE. If the header's inset changes and this
        does not, the logo and the <h1> stop lining up again.
      */}
      <div className="max-w-7xl mx-auto px-4 md:px-16 lg:px-24 py-8">
        {/* Page Heading */}
        {/*
          #38 / O-3. ⚠️ `PAGE_DESCRIPTION`, NOT `DESCRIPTION` — two constants on purpose. The
          meta one names the site for a searcher who has not arrived; this one is read by someone
          already here, where "on ATNO" is redundant and half the length reads better. See the
          note on both constants above.

          ⚠️ A CONSTANT, NOT A DATABASE COLUMN, and deliberately not an environment variable.
          There is exactly ONE of this page, so a column would be a table with one row; and an
          env var would still need a redeploy to change while disappearing from the repo and
          failing silently as `undefined`. The eventual home is an admin-editable settings
          table, once there are enough site-wide strings to justify one — see decision (g) in
          NEW-IMPROVEMENTS-4.md #38.

          ⚠️ No review badge here: this lists EVERY domain, so there is no single review date
          to show.
        */}
        <PageHeading title="Domains" description={PAGE_DESCRIPTION} />
        
        {/* 3-Column Grid Layout - Row-based rendering for alignment */}
        {/*
            ⚠️ 1 -> 2 -> 3 COLUMNS, AND THE MIDDLE STEP NEEDED MORE THAN A BREAKPOINT.

            This grid was `grid-cols-1 lg:grid-cols-3`, so it jumped straight from one column to
            three at 1024px with nothing in between - which is what the tablet range looked wrong at.

            ⚠️ WHY `md:grid-cols-2` ALONE WOULD HAVE BROKEN IT. This is not a flowing list. It is a
            BOARD: each category carries an admin-set `categoryOrder` (its row) and
            `columnPosition` (its column, 1-3), and the loop below emits three cells per row -
            including EMPTY placeholder cells to hold the alignment. Feed three cells per row into
            a two-column grid and the placeholders become visible holes in the middle of the page,
            with the third cell of each row wrapping under the first.

            The fix is on the placeholder, not here: `hidden lg:block` makes the empty cells exist
            only in the three-column layout that needs them. At two columns they vanish and the
            real cells close up into a natural flow.
          */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-10">
          {/* Render row by row - categories with same order render together */}
          {rows.map((row, rowIndex) => (
            // Each row renders 3 cells (columns 1, 2, 3)
            [1, 2, 3].map(colNum => {
              const categoryGroup = row[colNum];
              return categoryGroup ? (
                <CategoryCell
                  key={`row-${rowIndex}-col-${colNum}`}
                  domains={categoryGroup.domains}
                />
              ) : (
                /*
                  ⚠️ `hidden lg:block` - an alignment spacer, NOT content.

                  It exists only to keep a row's real cells in their admin-assigned columns, which
                  is a three-column idea. Below `lg` there are two columns, the row structure no
                  longer maps onto them, and an empty cell would simply be a hole. Hiding it lets
                  the remaining cells flow.
                */
                <div key={`row-${rowIndex}-col-${colNum}-empty`} className="hidden lg:block" />
              );
            })
          )).flat()}
        </div>

        {/*
          ── Upcoming Domains ──────────────────────────────────────────────
          Domains with status UPCOMING: named here, but with no page behind them.

          ⚠️ OUTSIDE the grid above, not another row inside it. The grid is built from
          `categoryOrder` bands (see `organizeDomainsIntoRows`), and putting these in it would
          mean giving them a category column and row — implying they sit alongside published
          content rather than after it. This is a separate shelf, so it gets a separate block
          with a rule above it.

          ⚠️ Rendered ONLY when there is something to show. A heading over an empty list reads
          as a bug, and promises content that does not exist.
        */}
        {upcomingDomains.length > 0 && (
          <section className="mt-12 border-t pt-8" aria-labelledby="upcoming-domains-heading">
            {/*
              `mb-5` carries the spacing that used to come from the subtitle's own margin.

              The "These are in progress. Check back soon." line was removed at the user's
              request — the heading already says these are upcoming, so the sentence restated
              it. Deleted rather than left commented out: commented-out markup reads as
              unfinished work to the next person, and git already holds the history.
            */}
            <h1
              id="upcoming-domains-heading"
              className="text-foreground mb-3 text-xl font-semibold"
            >
              Upcoming Domains
            </h1>

            {/*
              Only the list is a Client Component — the heading above stays server-rendered.
              See the note in UpcomingList for why the items are buttons, not links.
            */}
            <UpcomingList
              noun="Domain"
              items={upcomingDomains.map((domain) => ({
                id: domain.id,
                name: domain.name,
                icon: domain.icon,
              }))}
            />
          </section>
        )}

        {/* Empty State */}
        {domains.length === 0 && (
          <div className="text-center py-16">
            <div className="text-6xl mb-4">🏗️</div>
            <h3 className="text-xl font-semibold text-foreground mb-2">
              No Domains Available
            </h3>
            <p className="text-muted-foreground">
              Check back soon as we add new domains to explore.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================
// Category Cell Component (Renders domains for a category in a grid cell)
// ============================================

type CategoryCellProps = {
  domains: DomainWithCategory[];
};

function CategoryCell({ domains }: CategoryCellProps) {
  if (domains.length === 0) return null;

  return (
    <div className="space-y-1">
      {domains.map((domain) => (
        <DomainItem key={domain.id} domain={domain} />
      ))}
    </div>
  );
}

// ============================================
// Domain Item Component (Compact with text truncation)
// ============================================

type DomainItemProps = {
  domain: DomainWithCategory;
};

function DomainItem({ domain }: DomainItemProps) {
  return (
    <Link
      href={`/domain/${domain.slug}`}
      /*
        ⚠️ `flex items-center gap-2` replaces a plain `block`, so the icon and the name sit on
        one line. Rows WITHOUT an icon are unaffected: `ItemIcon` renders nothing at all rather
        than a placeholder, so a flex row with one child lays out exactly as the block did.
        That matters — 39 of 41 domains have no icon.
      */
      className="flex items-center gap-2 px-3 py-1 rounded-md hover:bg-accent transition-colors"
      title={domain.name} // Show full name on hover
    >
      <ItemIcon icon={domain.icon} size={18} />
      <span className="text-sm font-medium text-foreground block truncate">
        {domain.name}
      </span>
    </Link>
  );
}
