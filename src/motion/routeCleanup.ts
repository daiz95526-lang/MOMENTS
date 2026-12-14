/**
 * Lightweight zero-dependency route-transition cleanup registry (Phase 09.1-R1 · RS-002).
 *
 * Allows lazy-loaded imperative overlays (PhotoSwipe viewer, Temporal FLIP flights)
 * to register immediate teardown hooks without pulling PhotoSwipe or GSAP into the main entry chunk.
 */

type CleanupFn = () => void;

const routeCleanups = new Set<CleanupFn>();

export function registerRouteCleanup(fn: CleanupFn): () => void {
  routeCleanups.add(fn);
  return () => {
    routeCleanups.delete(fn);
  };
}

export function runRouteCleanups(): void {
  for (const fn of [...routeCleanups]) {
    try {
      fn();
    } catch {
      // Never allow one overlay teardown error to block route transition recovery
    }
  }
}
