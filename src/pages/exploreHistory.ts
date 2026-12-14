import type {
  GalleryFrameFilter,
  GallerySublens,
  GalleryWarmth,
} from '../../shared/types';
import { navStore } from '../state/navStore';

export interface ExploreRouteSnapshot {
  sublens: GallerySublens;
  tagFilter: string;
  warmthFilter: GalleryWarmth | 'all';
  frameFilter: GalleryFrameFilter;
  activeAssetId: string;
  scrollY: number;
  loadedCount: number;
  querySignature: string;
  resetGeneration: number;
}

export interface ExploreResolvedState {
  sublens: GallerySublens;
  tagFilter: string;
  warmthFilter: GalleryWarmth | 'all';
  frameFilter: GalleryFrameFilter;
  activeAssetId: string;
  scrollY: number;
  loadedCount: number;
  querySignature: string;
  fromDeepLink: boolean;
  shouldRestoreScroll: boolean;
}

const MAX_HISTORY_SNAPSHOTS = 40;
const historySnapshots = new Map<string, ExploreRouteSnapshot>();

export function parseSublensParam(v: string | null): GallerySublens | null {
  return v === 'curated' || v === 'all' || v === 'themes' || v === 'spatial' ? v : null;
}

export function parseWarmthParam(v: string | null): GalleryWarmth | 'all' | null {
  return v === 'all' || v === 'warm' || v === 'cool' || v === 'neutral' ? v : null;
}

export function parseFrameParam(v: string | null): GalleryFrameFilter | null {
  return v === 'all' || v === 'landscape' || v === 'portrait' || v === 'square' || v === 'panorama'
    ? v
    : null;
}

export function saveExploreHistorySnapshot(
  locationKey: string,
  snapshot: Omit<ExploreRouteSnapshot, 'resetGeneration'>,
): void {
  if (!locationKey) return;
  const gen = navStore.getResetGeneration();
  // Evict stale entries from prior sessions
  for (const [k, v] of historySnapshots.entries()) {
    if (v.resetGeneration !== gen) historySnapshots.delete(k);
  }
  historySnapshots.delete(locationKey);
  historySnapshots.set(locationKey, { ...snapshot, resetGeneration: gen });
  while (historySnapshots.size > MAX_HISTORY_SNAPSHOTS) {
    const oldestKey = historySnapshots.keys().next().value;
    if (!oldestKey) break;
    historySnapshots.delete(oldestKey);
  }
}

export function getExploreHistorySnapshot(locationKey: string): ExploreRouteSnapshot | null {
  if (!locationKey) return null;
  const entry = historySnapshots.get(locationKey);
  if (!entry) return null;
  if (entry.resetGeneration !== navStore.getResetGeneration()) {
    historySnapshots.clear();
    return null;
  }
  return entry;
}

export function clearExploreHistorySnapshots(): void {
  historySnapshots.clear();
}

/**
 * Resolve Explore's initial state on mount from URL query parameters and `navStore`.
 * - Explicit URL query parameters always define the exact query (preventing stale
 *   `navStore` warmth/frame/tag filters from leaking into Global Search or deep links).
 * - Plain `/explore` (empty query) hydrates cleanly from the history snapshot (if any)
 *   or `navStore` so IA0851-02 deep pagination return & F5 reload remain intact.
 */
export function resolveInitialExploreState(
  searchParams: URLSearchParams,
  locationKey: string,
  saved: {
    sublens: GallerySublens;
    tag: string;
    warmth: GalleryWarmth | 'all';
    frame: GalleryFrameFilter;
    activeAssetId: string;
    scrollY: number;
    loadedCount: number;
    querySignature: string;
  },
): {
  sublens: GallerySublens;
  tagFilter: string;
  warmthFilter: GalleryWarmth | 'all';
  frameFilter: GalleryFrameFilter;
  activeAssetId: string;
  hasExplicitQuery: boolean;
  matchedHistorySnap: ExploreRouteSnapshot | null;
} {
  const hasExplicitQuery = searchParams.toString().length > 0;
  const urlSublens = parseSublensParam(searchParams.get('sublens'));
  const urlTag = searchParams.get('tag');
  const urlWarmth = parseWarmthParam(searchParams.get('warmth'));
  const urlFrame = parseFrameParam(searchParams.get('frame'));
  const urlAsset = searchParams.get('asset') || '';

  const historySnap = getExploreHistorySnapshot(locationKey);

  if (hasExplicitQuery) {
    const tagFilter = urlTag !== null ? urlTag : '';
    const warmthFilter = urlWarmth ?? 'all';
    const frameFilter = urlFrame ?? 'all';
    const hasFilterOrAsset = Boolean(
      urlAsset || tagFilter || warmthFilter !== 'all' || frameFilter !== 'all' || urlTag !== null,
    );
    const sublens = urlSublens ?? (hasFilterOrAsset ? 'all' : saved.sublens);
    return {
      sublens,
      tagFilter,
      warmthFilter,
      frameFilter,
      activeAssetId: urlAsset || (historySnap?.activeAssetId ?? ''),
      hasExplicitQuery: true,
      matchedHistorySnap: historySnap,
    };
  }

  if (historySnap) {
    return {
      sublens: historySnap.sublens,
      tagFilter: historySnap.tagFilter,
      warmthFilter: historySnap.warmthFilter,
      frameFilter: historySnap.frameFilter,
      activeAssetId: historySnap.activeAssetId,
      hasExplicitQuery: false,
      matchedHistorySnap: historySnap,
    };
  }

  return {
    sublens: saved.sublens,
    tagFilter: saved.tag && saved.tag !== 'all' ? saved.tag : '',
    warmthFilter: saved.warmth,
    frameFilter: saved.frame,
    activeAssetId: saved.activeAssetId,
    hasExplicitQuery: false,
    matchedHistorySnap: null,
  };
}

/**
 * Resolve Explore state whenever URL search params or history entry changes while
 * `ExplorePage` remains mounted (same-route PUSH from Global Search, POP from browser
 * Back/Forward, query parameter clearing, or REPLACE).
 */
export function resolveExploreTransitionState(args: {
  searchParams: URLSearchParams;
  locationKey: string;
  navigationType: 'POP' | 'PUSH' | 'REPLACE';
  currentSublens: GallerySublens;
  pageLimit: number;
}): ExploreResolvedState {
  const { searchParams, locationKey, navigationType, currentSublens, pageLimit } = args;
  const searchStr = searchParams.toString();
  const hasExplicitQuery = searchStr.length > 0;

  const urlSublens = parseSublensParam(searchParams.get('sublens'));
  const hasTagParam = searchParams.has('tag');
  const urlTag = searchParams.get('tag') ?? '';
  const hasWarmthParam = searchParams.has('warmth');
  const urlWarmth = parseWarmthParam(searchParams.get('warmth')) ?? 'all';
  const hasFrameParam = searchParams.has('frame');
  const urlFrame = parseFrameParam(searchParams.get('frame')) ?? 'all';
  const urlAsset = searchParams.get('asset') || '';

  const historySnap = navigationType === 'POP' ? getExploreHistorySnapshot(locationKey) : null;

  if (navigationType === 'POP' && historySnap) {
    // Explicit URL query params always win over stored snapshot; empty query restores the
    // exact state that belonged to that history entry (e.g. unfiltered 1200 wall or prior filter).
    const tagFilter = hasTagParam ? urlTag : hasExplicitQuery ? '' : historySnap.tagFilter;
    const warmthFilter = hasWarmthParam
      ? urlWarmth
      : hasExplicitQuery
        ? 'all'
        : historySnap.warmthFilter;
    const frameFilter = hasFrameParam
      ? urlFrame
      : hasExplicitQuery
        ? 'all'
        : historySnap.frameFilter;
    const sublens =
      urlSublens ??
      (urlAsset || hasTagParam || warmthFilter !== 'all' || frameFilter !== 'all'
        ? 'all'
        : historySnap.sublens);
    const activeAssetId = urlAsset || historySnap.activeAssetId;
    const shouldRestoreScroll =
      Boolean(urlAsset) ||
      historySnap.scrollY > 40 ||
      historySnap.loadedCount > pageLimit;

    return {
      sublens,
      tagFilter,
      warmthFilter,
      frameFilter,
      activeAssetId,
      scrollY: urlAsset ? 0 : historySnap.scrollY,
      loadedCount: urlAsset ? 0 : historySnap.loadedCount,
      querySignature: historySnap.querySignature,
      fromDeepLink: Boolean(urlAsset),
      shouldRestoreScroll,
    };
  }

  // PUSH / REPLACE / POP without an existing entry snapshot:
  // Always derive cleanly from URL parameters so cleared query params reset all filters.
  const tagFilter = hasTagParam ? urlTag : '';
  const warmthFilter = hasWarmthParam ? urlWarmth : 'all';
  const frameFilter = hasFrameParam ? urlFrame : 'all';
  const hasFilterOrAsset = Boolean(
    urlAsset || tagFilter || warmthFilter !== 'all' || frameFilter !== 'all' || hasTagParam,
  );
  const sublens = urlSublens ?? (hasFilterOrAsset ? 'all' : currentSublens);

  return {
    sublens,
    tagFilter,
    warmthFilter,
    frameFilter,
    activeAssetId: urlAsset,
    scrollY: 0,
    loadedCount: 0,
    querySignature: '',
    fromDeepLink: Boolean(urlAsset),
    shouldRestoreScroll: Boolean(urlAsset),
  };
}
