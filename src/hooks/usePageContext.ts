'use client';

/**
 * Unified Page Context Hook
 * 
 * Single hook that provides ALL navigation data:
 * - Header data (for navigation dropdown)
 * - Sidebar data (for domain navigation)
 * - Page sidebar data (for page navigation)
 * - Breadcrumb data (for navigation trail)
 * 
 * This REPLACES 4 separate hooks:
 * - useHeaderData
 * - useSidebarData
 * - usePageSidebarData
 * - useBreadcrumbData
 * 
 * SMART FETCHING:
 * - Static data (header, sidebar) → Fetched ONCE on mount
 * - Page sidebar → Fetched only when mode changes OR domain/parent changes
 * - Breadcrumb → Derived from URL (no fetch needed)
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
// Synchronous, validated cookie reader. Used instead of the useUserCountry() hook so
// the first fetch already carries the right country — see buildPageContextUrl below.
import { getUserCountryFromCookie } from '@/hooks/useUserCountry';

// ============================================
// Types (consolidated from all old hooks)
// ============================================

/**
 * Build a `/api/page-context` URL with the visitor's country in the QUERY STRING.
 * ============================================================================
 *
 * WHY THE COUNTRY GOES IN THE URL
 * The route previously read the country from the cookie and sent `Vary: Cookie` so
 * the CDN wouldn't serve one country's navigation to another. But `Vary: Cookie`
 * keys on the WHOLE Cookie header — which contains a session token and analytics
 * IDs — so every visitor minted a unique cache key and the cache hit 0% of the
 * time. Every page load executed the function and queried Postgres.
 *
 * With the country in the URL, all visitors from one country share one cache entry.
 *
 * ⚠️ Sending this param is what makes the response cacheable. The route only sends
 * shared-cache headers when it sees a recognised `country` in the URL; if the param
 * is missing it falls back to the cookie and marks the response `private, no-store`,
 * because a cookie-derived answer must never land in a shared cache. So omitting it
 * is safe but slow — see src/app/api/page-context/route.ts.
 *
 * WHY IT READS document.cookie DIRECTLY RATHER THAN USING useUserCountry()
 * `useUserCountry()` returns DEFAULT_COUNTRY on the first render and corrects itself
 * in an effect. Routing the fetch through that state would either fire with the
 * wrong country or fire twice. `document.cookie` is synchronous, and this function
 * is only ever called from inside an effect or a callback — never during render — so
 * `document` always exists and there is no hydration concern.
 *
 * `getUserCountryFromCookie` also validates against SUPPORTED_COUNTRIES, so a junk
 * cookie value becomes DEFAULT_COUNTRY rather than a junk cache key.
 */
function buildPageContextUrl(contextPath: string): string {
  const country = getUserCountryFromCookie(
    typeof document === 'undefined' ? null : document.cookie
  );
  return `/api/page-context?path=${encodeURIComponent(contextPath)}&country=${encodeURIComponent(country)}`;
}

export type HeaderDomain = {
  id: string;
  name: string;
  slug: string;
  url: string;
};

export type HeaderCategory = {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  description: string | null;
};

export type HeaderCategoryGroup = {
  category: HeaderCategory;
  domains: HeaderDomain[];
};

export type HeaderData = {
  columnData: { [key: number]: HeaderCategoryGroup[] };
  totalDomains: number;
  totalCategories: number;
};

export type SidebarPage = {
  id: string;
  title: string;
  /** Icon id from public/icons/, or null to fall back to the emoji in the title. */
  icon?: string | null;
  slug: string;
  contentType: string;
  parentId: string | null;
  order: number;
  url: string;
};

export type SidebarDomain = {
  id: string;
  name: string;
  /** Icon id from public/icons/, or null to fall back to the emoji in the name. */
  icon?: string | null;
  slug: string;
  pageType: string;
  url: string;
  pages: SidebarPage[];
  categoryId: string | null;
  categoryOrder: number;
  columnPosition: number;
};

export type SidebarCategory = {
  id: string;
  name: string;
  slug: string;
  columnPosition: number;
  categoryOrder: number;
  isActive: boolean;
};

export type SidebarData = {
  domains: SidebarDomain[];
  categories: SidebarCategory[];
};

export type PageSidebarSection = {
  title: string;
  column: number;
  order: number;
  pages: PageSidebarPage[];
};

export type PageSidebarPage = {
  id: string;
  title: string;
  /** Icon id from public/icons/, or null to fall back to the emoji in the title. */
  icon?: string | null;
  slug: string;
  contentType: string;
  parentId: string | null;
  order: number;
  url: string;
  hasChildren: boolean;
  children: PageSidebarPage[];
};

export type PageSidebarData = {
  type: 'direct_domain' | 'hierarchical_page';
  domain: {
    name: string;
    slug: string;
  };
  page?: {
    name: string;
    slug: string;
  };
  sections: PageSidebarSection[];
};

export type BreadcrumbItem = {
  label: string;
  url: string;
  type: 'root' | 'domain' | 'page';
  contentType?: string;
};

export type BreadcrumbData = {
  items: BreadcrumbItem[];
  shouldCollapse: boolean;
  visibleItems: {
    first: BreadcrumbItem;
    collapsed: BreadcrumbItem[];
    last: BreadcrumbItem;
  } | null;
};

export type PageContextData = {
  header: HeaderData;
  sidebar: SidebarData;
  pageSidebar: PageSidebarData | null;
  breadcrumb: BreadcrumbData;
  currentPage?: {
    id: string;
    title: string;
    contentType: string;
  };
};

export type SidebarMode = 'domain' | 'page';

// ============================================
// Helper Functions
// ============================================

/**
 * Process breadcrumbs to determine collapse behavior
 */
function processBreadcrumbs(items: BreadcrumbItem[]): BreadcrumbData {
  const shouldCollapse = items.length > 3;

  if (!shouldCollapse) {
    return {
      items,
      shouldCollapse: false,
      visibleItems: null
    };
  }

  const first = items[0];
  const last = items[items.length - 1];
  const collapsed = items.slice(1, -1);

  return {
    items,
    shouldCollapse: true,
    visibleItems: { first, collapsed, last }
  };
}

/**
 * Create fallback breadcrumbs when API fails
 */
function createFallbackBreadcrumbs(pathname: string): BreadcrumbData {
  const segments = pathname.split('/').filter(Boolean);
  const items: BreadcrumbItem[] = [];

  items.push({
    label: 'Domains',
    url: '/domain',
    type: 'root'
  });

  if (segments.length >= 2) {
    const domainSlug = segments[1];
    items.push({
      label: formatSlugToTitle(domainSlug),
      url: `/domain/${domainSlug}`,
      type: 'domain'
    });

    let currentPath = `/domain/${domainSlug}`;
    for (let i = 2; i < segments.length; i++) {
      const pageSlug = segments[i];
      currentPath += `/${pageSlug}`;
      
      items.push({
        label: formatSlugToTitle(pageSlug),
        url: currentPath,
        type: 'page'
      });
    }
  }

  return processBreadcrumbs(items);
}

function formatSlugToTitle(slug: string): string {
  return slug
    .split(/[-_]/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// ============================================
// Paths that render no consumer of this context
// ============================================

/**
 * Paths where `/api/page-context` is NOT fetched, because nothing on them reads the result.
 * ============================================================================
 *
 * ⚠️ BOTH ENTRIES ARE THE SAME PAGE. `next.config.ts` REWRITES `/` TO `/domain` (a rewrite,
 * not a redirect), so the domain listing is served at both URLs and either can be the
 * visitor's `pathname`. Listing one without the other would leave half the traffic still
 * fetching.
 *
 * WHY THESE PATHS NEED NO CONTEXT. The listing lost its sidebar and breadcrumb in commit
 * `c769e8e` — see `LISTING_PATHS` in `src/components/domain/DomainChrome.tsx`, which this
 * set deliberately mirrors. Every consumer of this context was traced before adding it:
 *
 *   bread.tsx        breadcrumb        NOT RENDERED on the listing
 *   PageSidebar      sidebar           NOT RENDERED
 *   SidebarDomain    sidebar           NOT RENDERED
 *   SidebarPage      sidebar           NOT RENDERED
 *   TableLayout      table rows        the listing has no tables
 *   ShareButton      share menu        RENDERED — but does NOT use this context
 *
 * ⚠️ `ShareButton` IS ON THE LISTING AND IS THE EXCEPTION WORTH READING. `PageHeading`
 * renders it by default (`share = true`), so it appears here. It reads `usePathname()` and
 * `document.title` instead of this context, and its own comment explains why:
 * `currentPage?.title` is only populated in 'page' mode, which the listing never enters. So
 * it is unaffected by this skip. Do not "fix" it by wiring it to the context.
 *
 * WHAT THIS SAVES. The response carries header + sidebar + pageSidebar + breadcrumb data.
 * Fetching it here meant one Vercel function invocation, and the Postgres queries behind it,
 * on the site's most-visited URL — to render none of it. The header's links come from
 * `SiteHeader`, which is server-rendered and already has them in the HTML.
 *
 * ⚠️ REMOVE A PATH FROM THIS SET IF THE SIDEBAR OR BREADCRUMB EVER RETURNS TO THE LISTING.
 * The failure would be silent: the chrome would render empty rather than throw.
 *
 * See PERFORMANCE-AND-COST-FINDINGS.md §4.
 */
const CONTEXT_FREE_PATHS = new Set(['/', '/domain']);

// ============================================
// Helper: Extract domain and parent page from path
// Accounts for pageType (direct vs hierarchical)
// ============================================

interface PathInfo {
  domainSlug: string | null;
  segments: string[];
}

function getPathSegments(pathname: string): PathInfo {
  const segments = pathname.split('/').filter(Boolean);
  // /domain/gdesign/ytube → ['domain', 'gdesign', 'ytube']
  
  if (segments.length < 2 || segments[0] !== 'domain') {
    return { domainSlug: null, segments };
  }
  
  return { domainSlug: segments[1], segments };
}

/**
 * Determine sidebar mode based on domain's pageType
 * 
 * Direct domains:
 *   - /domain/gdesign (2 segments) → domain mode
 *   - /domain/gdesign/ytube (3+ segments) → page mode
 * 
 * Hierarchical domains:
 *   - /domain/webdev (2 segments) → domain mode
 *   - /domain/webdev/withcode (3 segments) → STILL domain mode (viewing subcategory)
 *   - /domain/webdev/withcode/ytube (4+ segments) → page mode
 */
function calculateSidebarMode(
  segments: string[],
  pageType: 'direct' | 'hierarchical' | null
): SidebarMode {
  if (segments.length < 2 || segments[0] !== 'domain') {
    return 'domain';
  }

  if (pageType === 'direct') {
    // For direct domains: page mode at 3+ segments
    return segments.length >= 3 ? 'page' : 'domain';
  } else if (pageType === 'hierarchical') {
    // For hierarchical domains: page mode at 4+ segments
    return segments.length >= 4 ? 'page' : 'domain';
  }
  
  // Default: use direct logic if pageType unknown
  return segments.length >= 3 ? 'page' : 'domain';
}

/**
 * Get the "parent context" for determining if we need to refetch page sidebar
 * 
 * Direct domains: parent = domainSlug (same domain = same pages)
 * Hierarchical domains: parent = first-level page slug (same subcategory = same pages)
 */
function getParentContext(
  segments: string[],
  pageType: 'direct' | 'hierarchical' | null
): string | null {
  if (segments.length < 2 || segments[0] !== 'domain') {
    return null;
  }

  const domainSlug = segments[1];

  if (pageType === 'direct') {
    // For direct domains: parent context is the domain itself
    return domainSlug;
  } else if (pageType === 'hierarchical') {
    // For hierarchical domains: parent context is the first-level page
    return segments.length >= 3 ? `${domainSlug}/${segments[2]}` : domainSlug;
  }
  
  return domainSlug;
}

// ============================================
// Main Hook
// ============================================

export function usePageContext() {
  const pathname = usePathname();
  
  // ============================================
  // STATIC DATA - Fetched ONCE on mount
  // ============================================
  const [staticData, setStaticData] = useState<{
    header: HeaderData;
    sidebar: SidebarData;
  } | null>(null);
  const [staticLoading, setStaticLoading] = useState(true);
  const [staticError, setStaticError] = useState<string | null>(null);
  
  // ============================================
  // DYNAMIC DATA - Fetched when needed
  // ============================================
  const [pageSidebar, setPageSidebar] = useState<PageSidebarData | null>(null);
  const [pageSidebarLoading, setPageSidebarLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState<{
    id: string;
    title: string;
    contentType: string;
  } | undefined>(undefined);

  // ============================================
  // TRACKING REFS - To detect real changes
  // ============================================
  const prevModeRef = useRef<SidebarMode>('domain');
  const prevParentContextRef = useRef<string | null>(null);
  const staticDataFetchedRef = useRef(false);

  // UI state for sidebars (preserved from old hooks)
  const [expandedDomains, setExpandedDomains] = useState<Set<string>>(new Set());
  const [expandedPages, setExpandedPages] = useState<Set<string>>(new Set());

  // ============================================
  // Get current domain's pageType from cached sidebar data
  // ============================================
  
  // Memoize path segments to prevent infinite re-renders
  // (arrays are compared by reference, so we need stable references)
  const pathInfo = useMemo(() => getPathSegments(pathname), [pathname]);
  const { domainSlug, segments } = pathInfo;
  
  // Also memoize segments as a string for dependency tracking
  const segmentsKey = useMemo(() => segments.join('/'), [segments]);
  
  const currentDomainPageType = useMemo<'direct' | 'hierarchical' | null>(() => {
    if (!staticData || !domainSlug) return null;
    
    const domain = staticData.sidebar.domains.find(d => d.slug === domainSlug);
    return (domain?.pageType as 'direct' | 'hierarchical') || null;
  }, [staticData, domainSlug]);

  // ============================================
  // Derived sidebar mode - NOW accounts for pageType!
  // ============================================
  const sidebarMode = useMemo<SidebarMode>(() => {
    return calculateSidebarMode(segments, currentDomainPageType);
  }, [segments, currentDomainPageType]);

  // ============================================
  // FETCH STATIC DATA (header + sidebar) - ONCE
  // ============================================
  useEffect(() => {
    /*
      ⚠️ THIS EFFECT IS PATHNAME-AWARE, AND THAT IS LOAD-BEARING. DO NOT GO BACK TO `[]`.
      ============================================================================

      This effect used to have an empty dependency array (`[]`), meaning it ran exactly
      once, at mount, and never again. That was fine while it fetched unconditionally —
      the data is the same for every path, so one fetch covered the whole session.

      It stopped being fine the moment the skip below was added. With `[]`, the URL the
      visitor HAPPENED TO ENTER ON decided the answer for their entire session:

        enter on /, then click into /domain/gdesign  →  skipped at mount, never re-runs,
                                                        sidebar + breadcrumb stay EMPTY
        hard-refresh on /domain/gdesign              →  fetches, everything works

      That is exactly the bug that shipped and was caught in dev: the sidebar read
      "No domains available" and the breadcrumb fell back to `formatSlugToTitle()`
      (showing "Gdesign" / "Ytube" instead of the real titles). Since most visitors
      enter on atno.io, that would have been most visitors.

      WHY RE-RUNNING IS STILL ONLY ONE FETCH. `staticDataFetchedRef` (set below, BEFORE
      the await — see the note there) makes this at-most-once per session. Re-running
      just makes the fetch LAZY instead of eager: it now happens on the first navigation
      that actually needs the data, rather than at mount regardless.
    */

    // Only fetch once per session, no matter how many times this effect re-runs.
    if (staticDataFetchedRef.current) return;

    /*
      ⚠️ TWO SEPARATE REASONS TO SKIP THE FETCH, AND THEY ARE NOT THE SAME TEST.

      1. NOT A DOMAIN PATH AT ALL (`/about`, `/login`, …). Nothing there has ever consumed
         this context. This was the original condition.

      2. THE DOMAIN LISTING (`CONTEXT_FREE_PATHS`). This is the new one, and it is a path
         that DOES start with `/domain` — so it has to be excluded explicitly rather than
         falling out of the first test.

      Both are now SKIPS FOR THIS PATHNAME ONLY, not for the session. Navigating away
      re-runs the effect and re-evaluates them.
    */
    if (!pathname.startsWith('/domain') && pathname !== '/') {
      setStaticLoading(false);
      return;
    }

    if (CONTEXT_FREE_PATHS.has(pathname)) {
      setStaticLoading(false);
      return;
    }

    async function fetchStaticData() {
      setStaticLoading(true);
      setStaticError(null);

      /*
        ⚠️ THE REF IS CLAIMED HERE, BEFORE THE AWAIT — NOT AFTER THE RESPONSE ARRIVES.
        ============================================================================

        It used to be set after `setStaticData(...)`, at the end of the try block. That
        was safe only because the effect ran once (`[]`). Now that the effect re-runs on
        navigation, setting it late would leave a window where the ref is still `false`
        while a fetch is ALREADY IN FLIGHT:

          t=0ms    on /, click into /domain/gdesign  → effect runs, ref false, fetch starts
          t=120ms  click a page before it returns    → effect re-runs, ref STILL false,
                                                       A SECOND IDENTICAL FETCH STARTS
          t=400ms  both return                       → two invocations billed for one result

        Claiming the ref up front closes that window: the second run sees `true` and
        returns immediately.

        WHAT THIS COSTS ON FAILURE. If the fetch throws, the ref stays `true`, so no
        retry is attempted for the rest of the session — the catch block's fallback
        (empty header/sidebar) stands. That is the pre-existing behaviour, not a new
        regression: the old code also never retried, because a thrown error skipped the
        line that set the ref AND the effect never re-ran anyway. `refetch()` below
        deliberately resets the ref to `false`, and remains the way to recover.
      */
      staticDataFetchedRef.current = true;

      try {
        // Fetch with a simple path to get static data.
        // `country` is passed EXPLICITLY so the response is CDN-cacheable — see
        // buildPageContextUrl() at the bottom of this file.
        const response = await fetch(buildPageContextUrl('/domain'));
        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.message || 'Failed to fetch static context');
        }

        setStaticData({
          header: result.header || { columnData: { 1: [], 2: [], 3: [] }, totalDomains: 0, totalCategories: 0 },
          sidebar: result.sidebar || { domains: [], categories: [] },
        });

        // NOTE: the ref was already claimed before the await above — deliberately.
      } catch (err) {
        console.error('Error fetching static context:', err);
        setStaticError(err instanceof Error ? err.message : 'Unknown error');
        
        // Set fallback data
        setStaticData({
          header: { columnData: { 1: [], 2: [], 3: [] }, totalDomains: 0, totalCategories: 0 },
          sidebar: { domains: [], categories: [] },
        });
      } finally {
        setStaticLoading(false);
      }
    }

    fetchStaticData();
    // `pathname` is the ONLY dependency, and it is required — see the long note at the
    // top of this effect. `staticDataFetchedRef` (not state) is what keeps this to one
    // fetch per session; re-running on navigation only makes that one fetch lazy.
  }, [pathname]);

  // ============================================
  // FETCH PAGE SIDEBAR - Only when needed
  // ============================================
  useEffect(() => {
    // Wait for static data to be loaded (we need pageType info)
    if (!staticData) return;
    
    // Get current parent context based on domain type
    const currentParentContext = getParentContext(segments, currentDomainPageType);
    
    // Detect what changed
    const modeChanged = sidebarMode !== prevModeRef.current;
    const parentContextChanged = currentParentContext !== prevParentContextRef.current;
    
    // Update refs for next comparison
    prevModeRef.current = sidebarMode;
    prevParentContextRef.current = currentParentContext;

    // If in domain mode, clear page sidebar
    if (sidebarMode === 'domain') {
      if (pageSidebar !== null) {
        setPageSidebar(null);
        setCurrentPage(undefined);
      }
      return;
    }

    // If in page mode, check if we need to fetch
    if (sidebarMode === 'page') {
      // Only fetch if:
      // 1. Mode just changed to 'page' (entering page mode)
      // 2. OR parent context changed (different domain for direct, different subcategory for hierarchical)
      const needsFetch = modeChanged || parentContextChanged;
      
      if (needsFetch && domainSlug) {
        // For hierarchical domains, we need to pass the first-level page slug
        const pageSlugForApi = currentDomainPageType === 'hierarchical' && segments.length >= 3
          ? segments[2] // e.g., 'withcode' from /domain/webdev/withcode/ytube
          : null;
        
        fetchPageSidebarData(domainSlug, pageSlugForApi);
      }
    }
  }, [pathname, sidebarMode, staticData, currentDomainPageType, segmentsKey, domainSlug]);

  // ============================================
  // Page Sidebar Fetch Function
  // ============================================
  const fetchPageSidebarData = async (domainSlug: string, firstLevelPageSlug: string | null) => {
    setPageSidebarLoading(true);

    try {
      // Build the path first, then hand it to buildPageContextUrl() so the country
      // param is appended the same way as everywhere else.
      // For direct domains:       /domain/gdesign/ytube
      // For hierarchical domains: /domain/webdev/withcode
      let contextPath = `/domain/${domainSlug}`;
      if (firstLevelPageSlug) {
        contextPath += `/${firstLevelPageSlug}`;
      } else if (currentDomainPageType === 'direct' && segments.length >= 3) {
        // For direct domains, include any page slug to trigger pageSidebar
        contextPath += `/${segments[2]}`;
      }

      const response = await fetch(buildPageContextUrl(contextPath));
      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || 'Failed to fetch page sidebar');
      }

      setPageSidebar(result.pageSidebar || null);
      setCurrentPage(result.currentPage);
    } catch (err) {
      console.error('Error fetching page sidebar:', err);
      setPageSidebar(null);
    } finally {
      setPageSidebarLoading(false);
    }
  };

  // ============================================
  // UPDATE CURRENT PAGE INFO - When switching pages within same parent
  // (For updating breadcrumb data without refetching sidebar)
  // ============================================
  useEffect(() => {
    // Only update current page info if we're in page mode, have static data, and pageSidebar
    if (sidebarMode !== 'page' || !staticData || !pageSidebar) return;
    
    // Find current page in pageSidebar sections
    const lastSlug = segments[segments.length - 1];
    
    for (const section of pageSidebar.sections) {
      for (const page of section.pages) {
        if (page.slug === lastSlug) {
          setCurrentPage({
            id: page.id,
            title: page.title,
            contentType: page.contentType,
          });
          return;
        }
        // Check children too
        for (const child of page.children || []) {
          if (child.slug === lastSlug) {
            setCurrentPage({
              id: child.id,
              title: child.title,
              contentType: child.contentType,
            });
            return;
          }
        }
      }
    }
  }, [pathname, sidebarMode, staticData, pageSidebar, segmentsKey]);

  // ============================================
  // Combined loading state
  // ============================================
  const loading = staticLoading || pageSidebarLoading;
  const error = staticError;

  // ============================================
  // Refetch function (for manual refresh)
  // ============================================
  const refetch = useCallback(async () => {
    staticDataFetchedRef.current = false;
    setStaticLoading(true);
    
    try {
      const response = await fetch(buildPageContextUrl(pathname));
      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || 'Failed to fetch page context');
      }

      setStaticData({
        header: result.header || { columnData: { 1: [], 2: [], 3: [] }, totalDomains: 0, totalCategories: 0 },
        sidebar: result.sidebar || { domains: [], categories: [] },
      });
      setPageSidebar(result.pageSidebar || null);
      setCurrentPage(result.currentPage);
      
      staticDataFetchedRef.current = true;
    } catch (err) {
      console.error('Error refetching page context:', err);
    } finally {
      setStaticLoading(false);
    }
  }, [pathname]);

  // ============================================
  // Sidebar State Helpers (preserved from useSidebarData)
  // ============================================

  const toggleDomain = useCallback((domainId: string) => {
    setExpandedDomains(prev => {
      const newSet = new Set(prev);
      if (newSet.has(domainId)) {
        newSet.delete(domainId);
      } else {
        newSet.add(domainId);
      }
      return newSet;
    });
  }, []);

  const togglePage = useCallback((pageId: string) => {
    setExpandedPages(prev => {
      const newSet = new Set(prev);
      if (newSet.has(pageId)) {
        newSet.delete(pageId);
      } else {
        newSet.add(pageId);
      }
      return newSet;
    });
  }, []);

  const isDomainExpanded = useCallback((domainId: string) => {
    return expandedDomains.has(domainId);
  }, [expandedDomains]);

  const isPageExpanded = useCallback((pageId: string) => {
    return expandedPages.has(pageId);
  }, [expandedPages]);

  const isCurrentPage = useCallback((url: string) => {
    return pathname === url;
  }, [pathname]);

  const isDomainCurrent = useCallback((domain: SidebarDomain): boolean => {
    if (isCurrentPage(domain.url)) return true;
    return domain.pages.some(page => isCurrentPage(page.url));
  }, [isCurrentPage]);

  // ============================================
  // Get current domain info from sidebar data
  // ============================================
  const currentDomain = useMemo(() => {
    if (!staticData || !domainSlug) return null;
    const domain = staticData.sidebar.domains.find(d => d.slug === domainSlug);
    if (!domain) return null;
    return {
      id: domain.id,
      name: domain.name,
      slug: domain.slug,
      pageType: domain.pageType,
    };
  }, [staticData, domainSlug]);

  // ============================================
  // Construct combined data for backwards compatibility
  // ============================================
  const data: PageContextData | null = staticData ? {
    header: staticData.header,
    sidebar: staticData.sidebar,
    pageSidebar: pageSidebar,
    breadcrumb: { items: [], shouldCollapse: false, visibleItems: null }, // Breadcrumb is now client-derived
    currentPage: currentPage,
  } : null;

  // ============================================
  // Return Values
  // ============================================

  return {
    // Data
    data,
    loading,
    error,
    pathname,
    sidebarMode,

    // Individual data sections (for backwards compatibility)
    header: staticData?.header || { columnData: { 1: [], 2: [], 3: [] }, totalDomains: 0, totalCategories: 0 },
    sidebar: staticData?.sidebar || { domains: [], categories: [] },
    pageSidebar: pageSidebar,
    breadcrumb: { items: [], shouldCollapse: false, visibleItems: null }, // Breadcrumb is now client-derived
    currentPage: currentPage,
    currentDomain: currentDomain, // For breadcrumb and other components

    // Sidebar UI state
    expandedDomains,
    expandedPages,
    
    // Sidebar actions
    toggleDomain,
    togglePage,
    
    // Sidebar helpers
    isDomainExpanded,
    isPageExpanded,
    isCurrentPage,
    isDomainCurrent,
    
    // Refresh function
    refetch,
  };
}

// ============================================
// OLD HOOKS THIS REPLACES
// ============================================
//
// 1. useHeaderData
//    - Fetched from /api/header-domains
//    - Returned: columnData, totalDomains, totalCategories
//
// 2. useSidebarData
//    - Fetched from /api/sidebar
//    - Returned: domains, categories, expandedDomains, toggleDomain, etc.
//
// 3. usePageSidebarData
//    - Fetched from /api/page-sidebar
//    - Returned: sidebarMode, pageData, expandedPages, togglePageExpansion, etc.
//
// 4. useBreadcrumbData
//    - Fetched from /api/breadcrumb
//    - Returned: breadcrumbs, shouldCollapse, visibleItems
//
// All these are now combined into a single usePageContext() hook
// that makes ONE API call instead of FOUR.

