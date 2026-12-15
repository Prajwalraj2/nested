import { ReactNode } from 'react';
/*
  ⚠️ THE SIDEBAR AND BREADCRUMB IMPORTS MOVED TO `DomainChrome`, NOT DELETED.

  They are rendered on every page under `/domain/*` EXCEPT the listing itself, which is
  served at both `/` and `/domain`. That condition needs the pathname, and this file is a
  server component — a layout receives no `params` for the segments below it, and reading
  `headers()` here would be a second reason for the route to be dynamic (see the #8-DR note
  in `domain/[...slug]/page.tsx`).

  So the conditional lives one level down in a small client component. See the block comment
  at the top of `DomainChrome.tsx` for why each piece is withheld on the listing.
*/
import { DomainChrome } from "@/components/domain/DomainChrome";
import { PageContextProvider } from "@/contexts/PageContextProvider";
import { ClarityAnalytics } from "@/components/analytics/ClarityAnalytics";
import { SiteHeader } from "@/components/header/SiteHeader";

export default function DomainLayout({ children }: { children: ReactNode }) {
  return (
    // ============================================
    // NEW: PageContextProvider wraps everything
    // This provides unified data to all navigation components
    // (header, sidebar, breadcrumb) from a SINGLE API call
    // ============================================
    <PageContextProvider>
      {/*
        Microsoft Clarity.
        ======================================================================
        ⚠️ MOUNTED HERE, NOT IN THE ROOT LAYOUT — and it is the ONLY collector of the four
        that is. GA4, Vercel Web Analytics and Vercel Speed Insights all sit in
        `src/app/layout.tsx`. The divergence is deliberate, so that nobody "tidies it up"
        by moving this line up to join them.

        WHY CLARITY IS DIFFERENT: it records the SCREEN, not just events. Mounted at the
        root it would capture the admin panel — content being authored, tables being
        edited, and the `/login` form. Clarity masks input values by default, but the
        right answer is not to send it at all: there is no analytical value in watching
        recordings of the one person who runs the site, and it is a privacy surface the
        other three simply do not have.

        WHAT THIS MOUNT POINT COSTS: the unknown-URL 404s from `src/app/not-found.tsx`
        (e.g. `/foo`) are outside this layout, so Clarity does not see them. Acceptable —
        `src/app/domain/not-found.tsx` IS inside it, and that is the 404 that matters here,
        since renaming a slug 404s every page beneath it. GA covers both regardless.

        ⚠️ PRODUCTION ONLY, for the same reason as GA and NOT for the same reason as the
        Vercel pair. Clarity has ONE project with no environment filter, so a `npm run dev`
        session or a PR preview would land in the same recordings list as real visitors.
        Vercel separates environments server-side, which is why those two need no gate;
        Clarity does not, so it gets one. `VERCEL_ENV` is undefined under plain
        `npm run dev`, so localhost is excluded for free.
      */}
      {process.env.VERCEL_ENV === 'production' && <ClarityAnalytics />}

      <div className="flex flex-col min-h-screen">
        {/*
          The site header (M-2).

          ⚠️ IT SITS HERE, ABOVE THE SIDEBAR, RATHER THAN INSIDE `SidebarProvider`. This wrapper
          was already `flex flex-col` with the sidebar area as `flex-1`, so there was a slot for
          it — no restructuring, and the sidebar keeps the full remaining height.

          ⚠️ WHY THE DOMAIN TREE GETS A HEADER AT ALL, when it already has a sidebar and a
          breadcrumb: since M-1, `/` serves this section, so the domain listing IS the homepage —
          and a homepage with no way to reach About, the blog or the changelog would be odd. The
          three layers do different jobs: the header is site-wide navigation, the sidebar is
          within-domain, the breadcrumb is where-am-I. That is the standard documentation-site
          arrangement, not an accident.

          ⚠️ A server component inside a client-provider tree is fine — `PageContextProvider`
          receives it as `children`, already rendered. It does NOT become a client component by
          being nested here, which is what keeps its ~25 domain links in the HTML.
        */}
        <SiteHeader />

        {/*
          Main content area.

          ⚠️ THE SIDEBAR AND BREADCRUMB BAR LIVE IN `DomainChrome` NOW, and it decides per
          route whether to render them: every page under `/domain/*` gets them EXCEPT the
          listing itself, which is served at BOTH `/` and `/domain` (one rewrite — see
          next.config.ts).

          On that listing both were dead weight. The breadcrumb drew a single crumb, "Domains",
          linking to the page the visitor was already on. The sidebar repeated the domain list
          that the page's own grid AND the header's "Domains" dropdown both already show —
          three copies of one list on one screen. Both earn their place the moment a visitor is
          inside a domain, which is exactly where they still appear.

          ⚠️ The `min-w-0` / `top-16` / `z-20` reasoning MOVED WITH THE MARKUP rather than
          being dropped. It is load-bearing and is reproduced in full in `DomainChrome.tsx`.
        */}
        <div className="flex-1">
          <DomainChrome>{children}</DomainChrome>
        </div>
      </div>
    </PageContextProvider>
  );
}

// ============================================
// OLD LAYOUT (before API consolidation)
// ============================================
// Previously, each component made its own API call:
// - AppHeader → /api/header-domains
// - AppSidebar → /api/sidebar + /api/page-sidebar
// - BreadcrumbDemo → /api/breadcrumb
//
// Total: 4 API calls per page load
//
// Now with PageContextProvider:
// - All components share data from ONE /api/page-context call
// - Total: 1 API call per page load
