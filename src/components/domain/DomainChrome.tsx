'use client';

import { usePathname } from 'next/navigation';
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import AppSidebar from '@/components/sidebar/app-sidebar';
import BreadcrumbDemo from '@/components/bread/bread';
import { Separator } from '@/components/ui/separator';

/**
 * The sidebar + breadcrumb chrome around every page under `/domain/*` — EXCEPT the listing
 * itself.
 * ============================================================================
 *
 * WHAT THIS SOLVES
 * ----------------
 * The domain listing is served at BOTH `/` and `/domain` (one rewrite, see next.config.ts),
 * and on that page both pieces of chrome were dead weight:
 *
 *   • The breadcrumb renders exactly one crumb, "Domains", linking to `/domain` — the page
 *     the visitor is already on. A breadcrumb answers "where am I in the hierarchy"; at the
 *     root the answer is "the top", so there is no trail to draw.
 *
 *   • The sidebar lists every domain — which is the same list the page's own three-column
 *     grid already shows, and the same list the header's "Domains" dropdown already shows.
 *     Three copies of one list on one screen.
 *
 * Both earn their place the moment a visitor is INSIDE a domain: the breadcrumb gains a real
 * trail, and the sidebar becomes the way to reach other domains without going back. So they
 * are not removed, only withheld where they say nothing.
 *
 * WHY A CLIENT COMPONENT
 * ----------------------
 * `src/app/domain/layout.tsx` is a server component and a layout, so it cannot read the
 * pathname — layouts do not receive `params` for the segments below them, and `headers()`
 * would be a second reason for the route to be dynamic (see the #8-DR note in the route).
 * `usePathname()` is the cheap, correct answer, and this component is tiny: the expensive
 * children (`AppSidebar`, `BreadcrumbDemo`) were already client components reading from
 * `PageContextProvider`.
 *
 * ⚠️ `{children}` IS A SERVER-RENDERED TREE PASSED THROUGH, NOT RE-RENDERED HERE. Marking
 * this file `'use client'` does NOT make the pages inside it client components — React
 * hands them over already rendered. This is the same arrangement the layout already relies
 * on for `SiteHeader` inside `PageContextProvider`; the comment there says so explicitly.
 *
 * ⚠️ BOTH PATHS MUST BE LISTED. `/` and `/domain` are the SAME PAGE via a rewrite, so the
 * URL bar can read either one depending on how the visitor arrived. Matching only `/domain`
 * would leave the chrome on the homepage, which is the case that prompted this.
 */

/**
 * The paths that render the domain listing and therefore get no chrome.
 *
 * ⚠️ A `Set` of exact strings, NOT a prefix test. `startsWith('/domain')` would also match
 * `/domain/gdesign` — every page on the site — and silently remove the chrome everywhere.
 */
const LISTING_PATHS = new Set(['/', '/domain']);

export function DomainChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  /*
    The listing: no sidebar, no breadcrumb bar, no `SidebarProvider` at all.

    ⚠️ `SidebarProvider` IS DELIBERATELY ABSENT RATHER THAN PRESENT-BUT-EMPTY. It renders
    `<div class="flex min-h-svh w-full">` and supplies the context `SidebarTrigger` reads —
    with no sidebar and no trigger beneath it, it would be a flex wrapper around a single
    child, i.e. a no-op that still costs a provider and a DOM node.

    ⚠️ `w-full`, AND `flex-1` ALONE WAS A REAL BUG — the listing rendered hard against the
    left edge of the window with a wide empty gutter on the right.

    WHY: `flex-1` only does anything to a FLEX ITEM. The parent chain here is
    `div.flex.flex-col` → `div.flex-1` → this `<main>`, and that middle div is a plain
    BLOCK, not a flex container. So `<main>` is an ordinary block whose `flex-basis: 0%`
    has no effect at all; it shrinks to its content width and sits left, which left the
    page's own `max-w-7xl mx-auto` centring inside a box narrower than the viewport —
    so it could not centre anything.

    It worked before this component existed because `SidebarProvider` rendered
    `<div class="flex min-h-svh w-full">`, which DID make `<main>` a flex item. Removing
    the provider on the listing silently removed the thing that made `flex-1` mean
    something. `w-full` restores the width without reintroducing the provider.

    ⚠️ `flex-1` IS KEPT alongside it, harmlessly, so this branch stays visually identical
    to the one below if the layout above ever does become a flex row.

    ⚠️ THE `min-w-0` FROM THE OLD `<main>` IS NOT NEEDED HERE, and that is worth stating
    because it looks like an omission. That class existed to stop a wide table dragging a
    FLEX ITEM past the viewport (see the note on the other branch). This is not a flex
    item, and the listing has no tables either way.
  */
  if (LISTING_PATHS.has(pathname)) {
    return <main className="w-full flex-1">{children}</main>;
  }

  /*
    Everything else — every real page under a domain — keeps exactly what it had.
    The markup below is unchanged from `domain/layout.tsx`; see that file's history for the
    reasoning behind `min-w-0`, `top-16` and `z-20`, which is reproduced in the comments here
    because it is load-bearing and easy to "tidy away".
  */
  return (
    <SidebarProvider>
      <AppSidebar />
      {/*
        ⚠️ `min-w-0` IS LOAD-BEARING — without it a wide table scrolls the WHOLE PAGE.
        `SidebarProvider` renders a flex ROW, so this `<main>` is a flex item, and a flex
        item's default `min-width: auto` refuses to shrink below its content's intrinsic
        min-content width. Table cells carry `whitespace-nowrap`, so a 5-column table drags
        this container past the viewport and the document scrolls sideways — taking the
        sticky breadcrumb bar with it while the fixed sidebar stays put.

        The two `overflow-x-auto` containers further down (`DataTable.tsx`, `ui/table.tsx`)
        cannot help: they are `w-full` of an ancestor this class allows to grow, so they are
        never narrower than their content. This class does not add scrolling; it removes the
        thing that disabled it.
      */}
      <main className="flex-1 min-w-0">
        {/*
          ⚠️ `top-16`, NOT `top-0` — the site header occupies the first 64px, so a bar
          sticking to `top-0` slides underneath it on scroll.

          ⚠️ `z-20` matters in BOTH directions: below the header's `z-50`, and above `z-10`
          because `z-10` was a TIE with the sticky table header in `DataTable.tsx`, and a tie
          is decided by DOM order — the table comes later and won. Page content must stay at
          `z-10` or below.
        */}
        <div className="flex items-center gap-2 p-4 m-4 border rounded-lg bg-background z-20 sticky top-16">
          <SidebarTrigger className="text-4xl text-muted-foreground hover:text-foreground cursor-pointer" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <BreadcrumbDemo />

          {/*
            ⚠️ THE THEME TOGGLE USED TO BE HERE AND MOVED TO THE SITE HEADER (20 Aug 2026).
            This bar renders only under `/domain/*`, so a control living here was absent from
            every page in the `(site)` group. Do not add it back — two toggles on one screen
            is what that would produce.

            The wrapper and the commented `ShareButton` are KEPT deliberately. Share is
            mounted once, here, rather than beside each of the five layout components that
            render their own heading — see the block comment in `ShareButton.tsx`.
          */}
          <div className="ml-auto flex items-center gap-2">{/* <ShareButton /> */}</div>
        </div>
        {children}
      </main>
    </SidebarProvider>
  );
}
