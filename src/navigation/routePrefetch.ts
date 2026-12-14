/**
 * Shared route-chunk loaders & smart prefetching (Phase 09.2-C-R1).
 *
 * Uses the exact same dynamic import factories as `App.tsx` so hovering/focusing a TopNav link
 * warms the real route chunk ahead of the click, and actual route transitions signal
 * `beginRouteTransition()` so background HD image/texture upgrades pause until navigation lands.
 */

import { beginRouteTransition, isConstrainedNetwork } from '../net/loadScheduler';

type RouteKey = 'explore' | 'timeline' | 'places' | 'memories' | 'cinema' | 'detail' | 'studio' | 'search';

const loadedKeys = new Set<RouteKey>();
const prefetchedKeys = new Set<RouteKey>();

function trackNavigationLoad<T>(key: RouteKey, factory: () => Promise<T>): () => Promise<T> {
  return async () => {
    if (loadedKeys.has(key)) {
      return factory();
    }
    const end = beginRouteTransition();
    try {
      const mod = await factory();
      loadedKeys.add(key);
      return mod;
    } finally {
      end();
    }
  };
}

const rawFactories = {
  explore: () => import('../pages/ExplorePage').then((m) => ({ default: m.ExplorePage })),
  timeline: () => import('../pages/TimelinePage').then((m) => ({ default: m.TimelinePage })),
  places: () => import('../pages/PlacesPage').then((m) => ({ default: m.PlacesPage })),
  memories: () => import('../pages/MemoriesPage').then((m) => ({ default: m.MemoriesPage })),
  cinema: () => import('../pages/MemoryCinemaPlayPage').then((m) => ({ default: m.MemoryCinemaPlayPage })),
  detail: () => import('../pages/MemoryDetailPage').then((m) => ({ default: m.MemoryDetailPage })),
  studio: () => import('../pages/StudioPage').then((m) => ({ default: m.StudioPage })),
  search: () => import('../components/search/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal })),
};

export const routeLoaders = {
  explore: trackNavigationLoad('explore', rawFactories.explore),
  timeline: trackNavigationLoad('timeline', rawFactories.timeline),
  places: trackNavigationLoad('places', rawFactories.places),
  memories: trackNavigationLoad('memories', rawFactories.memories),
  cinema: trackNavigationLoad('cinema', rawFactories.cinema),
  detail: trackNavigationLoad('detail', rawFactories.detail),
  studio: trackNavigationLoad('studio', rawFactories.studio),
  search: trackNavigationLoad('search', rawFactories.search),
};

function pathToKey(pathname: string): RouteKey | null {
  if (pathname.startsWith('/explore')) return 'explore';
  if (pathname.startsWith('/timeline')) return 'timeline';
  if (pathname.startsWith('/places')) return 'places';
  if (pathname.startsWith('/memories/play/')) return 'cinema';
  if (pathname.startsWith('/memories')) return 'memories';
  if (pathname.startsWith('/memory/')) return 'detail';
  if (pathname.startsWith('/studio')) return 'studio';
  return null;
}

/**
 * Prefetch a route chunk on hover/focus/pointerdown so clicking navigates with < 300ms response.
 */
export function prefetchRoutePath(pathname: string): void {
  const key = pathToKey(pathname);
  if (!key || loadedKeys.has(key) || prefetchedKeys.has(key)) return;
  prefetchedKeys.add(key);
  rawFactories[key]()
    .then(() => {
      loadedKeys.add(key);
    })
    .catch(() => {
      // Allow future retry if prefetch failed transiently
      prefetchedKeys.delete(key);
    });
}

let idlePrefetchScheduled = false;

/**
 * Gently warm lightweight primary navigation chunks (Explore / Timeline / Memories)
 * strictly after initial Hero paint + browser idle. Heavy 3D `PlacesPage` (`vendor-three`)
 * is intentionally NOT auto-prefetched on cold load so it never competes with active pages;
 * it warms on hover/focus/pointerdown of the "足迹" nav link.
 */
export function scheduleIdleRoutePrefetch(): void {
  if (idlePrefetchScheduled || typeof window === 'undefined') return;
  idlePrefetchScheduled = true;

  const run = () => {
    // On constrained links (< 4 Mbps / high RTT), NEVER compete with hero or visible photos;
    // rely on hover/focus/pointerdown instant prefetch instead.
    if (isConstrainedNetwork()) {
      return;
    }
    const targets = ['/explore', '/timeline', '/memories'];
    targets.forEach((p, idx) => {
      window.setTimeout(() => {
        if (!isConstrainedNetwork()) prefetchRoutePath(p);
      }, idx * 750);
    });
  };

  // Defer well past initial hero LCP & first-screen paint so startup bandwidth is 100% dedicated to LCP
  window.setTimeout(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(run, { timeout: 2500 });
    } else {
      run();
    }
  }, 3500);
}
