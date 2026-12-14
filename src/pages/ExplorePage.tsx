import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router';
import {
  ArrowUpRight,
  Box,
  Compass,
  Grid3x3,
  LayoutGrid,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Tag,
} from 'lucide-react';
import { focalToCss } from '../../shared/format';
import type {
  GalleryAssetItemDTO,
  GalleryDensity,
  GalleryFrameFilter,
  GallerySublens,
  GalleryWarmth,
  MediaAssetDTO,
  MemoryEventDTO,
} from '../../shared/types';
import {
  buildCinemaPlayUrl,
  buildPlacesUrl,
  buildStudioUrl,
  buildTimelineUrlForEvent,
  hasRealPlace,
} from '../navigation/memoryContext';
import { useQueryClient } from '@tanstack/react-query';
import { DATA_MODE } from '../data/archiveClient';
import {
  queryKeys,
  serializeGalleryQueryKey,
  trimGalleryInfiniteCache,
  useAuthMe,
  useGalleryAssetsInfinite,
  useGalleryOverview,
} from '../data/queries';
import { AmbientBackdrop, applyAmbient } from '../components/AmbientBackdrop';
import { SpatialHalo } from '../components/ambient/SpatialHalo';
import { GalleryLightbox } from '../components/gallery/GalleryLightbox';
import {
  JustifiedPhotoWall,
  type JustifiedPhotoWallHandle,
} from '../components/gallery/JustifiedPhotoWall';
import { recoverableLazy } from '../utils/recoverableLazy';
import { Photo } from '../components/photo/Photo';

const SpatialMemoryDeck = recoverableLazy(() =>
  import('../components/gallery/SpatialMemoryDeck').then((m) => ({
    default: m.SpatialMemoryDeck,
  })),
);
import { resolveResponsiveFocal, useIsCompactViewport } from '../components/photo/useResponsiveFocal';
import { setShared } from '../motion/shared';
import { navStore } from '../state/navStore';
import { ui } from '../state/ui';
import {
  resolveExploreTransitionState,
  resolveInitialExploreState,
  saveExploreHistorySnapshot,
} from './exploreHistory';
import './ExplorePage.css';

const SUBLENS_OPTIONS: { value: GallerySublens; label: string; icon: 'curated' | 'all' | 'themes' | 'spatial' }[] = [
  { value: 'curated', label: '精选展厅', icon: 'curated' },
  { value: 'all', label: '全部作品', icon: 'all' },
  { value: 'themes', label: '主题展墙', icon: 'themes' },
  { value: 'spatial', label: '记忆空间 · 3D', icon: 'spatial' },
];

const DENSITY_OPTIONS: { value: GalleryDensity; label: string }[] = [
  { value: 'spacious', label: '舒展' },
  { value: 'balanced', label: '均衡' },
  { value: 'compact', label: '紧凑' },
];

const WARMTH_OPTIONS: { value: GalleryWarmth | 'all'; label: string }[] = [
  { value: 'all', label: '全部色温' },
  { value: 'warm', label: '暖调' },
  { value: 'cool', label: '冷调' },
  { value: 'neutral', label: '中性' },
];

const FRAME_OPTIONS: { value: GalleryFrameFilter; label: string }[] = [
  { value: 'all', label: '全部画幅' },
  { value: 'landscape', label: '横幅' },
  { value: 'portrait', label: '竖幅' },
  { value: 'square', label: '方幅' },
  { value: 'panorama', label: '全景' },
];

const PAGE_LIMIT = 120;
const MAX_RESTORE_FETCH_PAGES = 35;

interface ExploreRestoreTarget {
  assetId: string;
  scrollY: number;
  targetLoadedCount: number;
  querySignature: string;
  fetchedPages: number;
  fromDeepLink: boolean;
}

export function ExplorePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const isCompact = useIsCompactViewport(768);
  const initialNav = useMemo(() => navStore.get(), []);
  const saved = initialNav.explore;

  const initialResolved = useMemo(
    () => resolveInitialExploreState(searchParams, location.key, saved),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const urlAsset = searchParams.get('asset') || '';

  const { data: authMe } = useAuthMe();
  const isOwner = DATA_MODE === 'api' && Boolean(authMe?.authenticated && authMe.role === 'owner');

  const [sublens, setSublens] = useState<GallerySublens>(initialResolved.sublens);
  const [density, setDensity] = useState<GalleryDensity>(saved.density);
  const [tagFilter, setTagFilter] = useState<string>(initialResolved.tagFilter);
  const [warmthFilter, setWarmthFilter] = useState<GalleryWarmth | 'all'>(
    initialResolved.warmthFilter,
  );
  const [frameFilter, setFrameFilter] = useState<GalleryFrameFilter>(initialResolved.frameFilter);
  const [activeAssetId, setActiveAssetId] = useState<string>(initialResolved.activeAssetId);

  const wallRef = useRef<JustifiedPhotoWallHandle>(null);

  const [lightboxState, setLightboxState] = useState<{
    items: GalleryAssetItemDTO[];
    index: number;
    originRect: DOMRect | null;
  } | null>(null);

  const [ambientMedia, setAmbientMedia] = useState<MediaAssetDTO | null>(null);

  const {
    data: overview,
    isLoading: overviewLoading,
    isError: overviewError,
    refetch: refetchOverview,
  } = useGalleryOverview(sublens !== 'spatial');

  const baseAssetsQuery = useMemo(
    () => ({
      tag: tagFilter || undefined,
      warmth: warmthFilter,
      frame: frameFilter,
      limit: PAGE_LIMIT,
    }),
    [tagFilter, warmthFilter, frameFilter],
  );

  const querySignature = useMemo(
    () => serializeGalleryQueryKey(baseAssetsQuery),
    [baseAssetsQuery],
  );

  const activeInfiniteKey = useMemo(
    () => queryKeys.galleryAssetsInfinite(baseAssetsQuery),
    [baseAssetsQuery],
  );

  const {
    data: assetsPagesData,
    isLoading: assetsLoading,
    isError: assetsError,
    isFetchNextPageError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch: refetchAssets,
  } = useGalleryAssetsInfinite(baseAssetsQuery, sublens === 'curated' || sublens === 'all');

  // Keep inactive gallery infinite query caches bounded in memory
  useEffect(() => {
    trimGalleryInfiniteCache(queryClient, activeInfiniteKey);
  }, [queryClient, activeInfiniteKey]);

  const wallItems = useMemo(() => {
    const pages = assetsPagesData?.pages ?? [];
    if (pages.length === 0) return [];
    const seen = new Set<string>();
    const merged: GalleryAssetItemDTO[] = [];
    for (const page of pages) {
      for (const it of page.items) {
        if (!seen.has(it.asset.id)) {
          seen.add(it.asset.id);
          merged.push(it);
        }
      }
    }
    return merged;
  }, [assetsPagesData?.pages]);

  const totalMatching = assetsPagesData?.pages[0]?.total ?? wallItems.length;
  const featuredItems = useMemo(() => overview?.featured ?? [], [overview?.featured]);
  const themes = useMemo(() => overview?.themes ?? [], [overview?.themes]);
  const facets = overview?.facets;

  const hasWallFilters = Boolean(tagFilter) || warmthFilter !== 'all' || frameFilter !== 'all';

  // Deep pagination & anchor restore target (IA0851-02)
  const restoreTargetRef = useRef<ExploreRestoreTarget | null>(null);
  const restoreInitRef = useRef(false);
  if (!restoreInitRef.current) {
    restoreInitRef.current = true;
    const initSig = serializeGalleryQueryKey({
      tag: initialResolved.tagFilter || undefined,
      warmth: initialResolved.warmthFilter,
      frame: initialResolved.frameFilter,
      limit: PAGE_LIMIT,
    });
    const histSnap = initialResolved.matchedHistorySnap;
    if (urlAsset) {
      restoreTargetRef.current = {
        assetId: urlAsset,
        scrollY: 0,
        targetLoadedCount: 0,
        querySignature: initSig,
        fetchedPages: 0,
        fromDeepLink: true,
      };
    } else if (
      histSnap &&
      (histSnap.activeAssetId || histSnap.scrollY > 40 || histSnap.loadedCount > PAGE_LIMIT) &&
      (!histSnap.querySignature || histSnap.querySignature === initSig)
    ) {
      restoreTargetRef.current = {
        assetId: histSnap.activeAssetId,
        scrollY: histSnap.scrollY,
        targetLoadedCount: histSnap.loadedCount,
        querySignature: initSig,
        fetchedPages: 0,
        fromDeepLink: false,
      };
    } else if (
      (saved.pendingRestore || initialNav.from === 'explore') &&
      (saved.activeAssetId || saved.scrollY > 0 || saved.loadedCount > PAGE_LIMIT) &&
      (!saved.querySignature || saved.querySignature === initSig)
    ) {
      restoreTargetRef.current = {
        assetId: saved.activeAssetId,
        scrollY: saved.scrollY,
        targetLoadedCount: saved.loadedCount,
        querySignature: initSig,
        fetchedPages: 0,
        fromDeepLink: false,
      };
    }
  }

  const cancelRestore = useCallback(() => {
    if (restoreTargetRef.current) {
      restoreTargetRef.current = null;
      navStore.patchExplore({ pendingRestore: false, scrollY: 0, loadedCount: 0 });
    }
  }, []);

  // Track latest browsing state for unmount / beforeunload / history-entry preservation
  const latestBrowseRef = useRef({
    sublens,
    density,
    tagFilter,
    warmthFilter,
    frameFilter,
    activeAssetId,
    querySignature,
    loadedCount: wallItems.length,
  });
  latestBrowseRef.current = {
    sublens,
    density,
    tagFilter,
    warmthFilter,
    frameFilter,
    activeAssetId,
    querySignature,
    loadedCount: wallItems.length,
  };

  // Bidirectional synchronization between URL/history entries and Explore filter state (IA085-03).
  // Handles same-route PUSH (Global Search), query param clearing, and POP (Back/Forward).
  const searchParamsKey = searchParams.toString();
  const routeToken = `${location.key}|${searchParamsKey}`;
  const prevRouteTokenRef = useRef(routeToken);
  const prevLocationKeyRef = useRef(location.key);
  const skipNextUrlSyncRef = useRef(false);

  useEffect(() => {
    if (prevRouteTokenRef.current === routeToken) return;
    const departingKey = prevLocationKeyRef.current;
    prevRouteTokenRef.current = routeToken;
    prevLocationKeyRef.current = location.key;

    if (skipNextUrlSyncRef.current) {
      skipNextUrlSyncRef.current = false;
      return;
    }

    // Snapshot the departing history entry before switching so Browser Back/Forward
    // faithfully restores its exact query/filter/scroll context.
    if (departingKey && departingKey !== location.key) {
      const cur = latestBrowseRef.current;
      saveExploreHistorySnapshot(departingKey, {
        sublens: cur.sublens,
        tagFilter: cur.tagFilter,
        warmthFilter: cur.warmthFilter,
        frameFilter: cur.frameFilter,
        activeAssetId: cur.activeAssetId,
        scrollY: window.scrollY,
        loadedCount: cur.loadedCount,
        querySignature: cur.querySignature,
      });
    }

    const next = resolveExploreTransitionState({
      searchParams,
      locationKey: location.key,
      navigationType,
      currentSublens: latestBrowseRef.current.sublens,
      pageLimit: PAGE_LIMIT,
    });

    setLightboxState(null);
    setSublens(next.sublens);
    setTagFilter(next.tagFilter);
    setWarmthFilter(next.warmthFilter);
    setFrameFilter(next.frameFilter);
    setActiveAssetId(next.activeAssetId);

    const nextSig = serializeGalleryQueryKey({
      tag: next.tagFilter || undefined,
      warmth: next.warmthFilter,
      frame: next.frameFilter,
      limit: PAGE_LIMIT,
    });

    if (next.shouldRestoreScroll) {
      restoreTargetRef.current = {
        assetId: next.activeAssetId,
        scrollY: next.scrollY,
        targetLoadedCount: next.loadedCount,
        querySignature: nextSig,
        fetchedPages: 0,
        fromDeepLink: next.fromDeepLink,
      };
    } else {
      restoreTargetRef.current = null;
      navStore.patchExplore({ pendingRestore: false, scrollY: 0, loadedCount: 0 });
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    }
  }, [routeToken, location.key, navigationType, searchParams]);

  // Helper to keep parameterized URLs in sync when the user manually modifies/clears filters
  const syncUrlParamsIfParameterized = useCallback(
    (next: {
      sublens?: GallerySublens;
      tag?: string;
      warmth?: GalleryWarmth | 'all';
      frame?: GalleryFrameFilter;
    }) => {
      if (!searchParams.toString()) return;
      const params = new URLSearchParams();
      const targetSublens = next.sublens ?? latestBrowseRef.current.sublens;
      const targetTag = next.tag !== undefined ? next.tag : latestBrowseRef.current.tagFilter;
      const targetWarmth =
        next.warmth !== undefined ? next.warmth : latestBrowseRef.current.warmthFilter;
      const targetFrame =
        next.frame !== undefined ? next.frame : latestBrowseRef.current.frameFilter;

      if (targetSublens !== 'curated' || targetTag || targetWarmth !== 'all' || targetFrame !== 'all') {
        params.set('sublens', targetSublens);
      }
      if (targetTag) params.set('tag', targetTag);
      if (targetWarmth !== 'all') params.set('warmth', targetWarmth);
      if (targetFrame !== 'all') params.set('frame', targetFrame);

      if (params.toString() !== searchParams.toString()) {
        skipNextUrlSyncRef.current = true;
        setSearchParams(params, { replace: true });
      }
    },
    [searchParams, setSearchParams],
  );

  // Sync navStore, active history snapshot & global nav highlight
  useEffect(() => {
    ui.setNavSection('explore');
    navStore.patchExplore({
      sublens,
      density,
      tag: tagFilter || 'all',
      warmth: warmthFilter,
      frame: frameFilter,
      activeAssetId,
      querySignature,
      loadedCount: wallItems.length,
    });
    saveExploreHistorySnapshot(location.key, {
      sublens,
      tagFilter,
      warmthFilter,
      frameFilter,
      activeAssetId,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
      loadedCount: wallItems.length,
      querySignature,
    });
  }, [
    location.key,
    sublens,
    density,
    tagFilter,
    warmthFilter,
    frameFilter,
    activeAssetId,
    querySignature,
    wallItems.length,
  ]);

  // Persist scrollY & pagination snapshot on unmount or reload so browser Back & F5 recover faithfully
  const explicitNavSavedRef = useRef(false);
  const locationKeyRef = useRef(location.key);
  locationKeyRef.current = location.key;
  useEffect(() => {
    const mountResetGen = navStore.getResetGeneration();
    const saveSnapshot = () => {
      if (explicitNavSavedRef.current) return;
      // Never re-populate sessionStorage after logout cleared private navigation state
      if (navStore.getResetGeneration() !== mountResetGen) return;
      const cur = latestBrowseRef.current;
      if (cur.sublens === 'spatial') return;
      const y = window.scrollY;
      const shouldRestore = y > 40 || cur.loadedCount > PAGE_LIMIT;
      navStore.patchExplore({
        sublens: cur.sublens,
        density: cur.density,
        tag: cur.tagFilter || 'all',
        warmth: cur.warmthFilter,
        frame: cur.frameFilter,
        activeAssetId: cur.activeAssetId,
        querySignature: cur.querySignature,
        loadedCount: cur.loadedCount,
        scrollY: y,
        pendingRestore: shouldRestore,
      });
      saveExploreHistorySnapshot(locationKeyRef.current, {
        sublens: cur.sublens,
        tagFilter: cur.tagFilter,
        warmthFilter: cur.warmthFilter,
        frameFilter: cur.frameFilter,
        activeAssetId: cur.activeAssetId,
        scrollY: y,
        loadedCount: cur.loadedCount,
        querySignature: cur.querySignature,
      });
    };
    window.addEventListener('beforeunload', saveSnapshot);
    return () => {
      window.removeEventListener('beforeunload', saveSnapshot);
      saveSnapshot();
    };
  }, []);

  // Execute layout-aware scroll restoration once target anchor data is loaded and wall is measured
  const restoreRafRef = useRef<number>(0);
  const attemptScrollRestore = useCallback(() => {
    const target = restoreTargetRef.current;
    if (!target || sublens === 'spatial' || sublens === 'themes') return;
    if (target.querySignature !== querySignature) {
      restoreTargetRef.current = null;
      return;
    }

    const wall = wallRef.current;
    if (!wall) return;
    const wallMetrics = wall.getWallMetrics();
    if (!wallMetrics.measured || wallMetrics.totalHeight <= 0) return;

    const hasAnchorAsset = Boolean(
      target.assetId && wallItems.some((it) => it.asset.id === target.assetId),
    );
    const needMoreForAsset = Boolean(target.assetId && !hasAnchorAsset);
    const needMoreForCount = !target.assetId && wallItems.length < target.targetLoadedCount;

    // Wait while cold-cache recovery pages are still being fetched
    if (
      (needMoreForAsset || needMoreForCount) &&
      hasNextPage &&
      target.fetchedPages < MAX_RESTORE_FETCH_PAGES
    ) {
      return;
    }

    const assetMetrics = hasAnchorAsset ? wall.getAssetMetrics(target.assetId) : null;
    let desiredY = 0;

    if (assetMetrics) {
      const savedCoversAsset =
        !target.fromDeepLink &&
        target.scrollY > 0 &&
        assetMetrics.docTop >= target.scrollY - 260 &&
        assetMetrics.docTop <= target.scrollY + window.innerHeight + 260;
      desiredY = savedCoversAsset
        ? target.scrollY
        : Math.max(0, Math.round(assetMetrics.docTop - Math.max(120, window.innerHeight * 0.28)));
    } else if (target.scrollY > 0) {
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      desiredY = Math.min(target.scrollY, maxScroll);
    } else {
      restoreTargetRef.current = null;
      navStore.patchExplore({ pendingRestore: false });
      return;
    }

    window.scrollTo({ top: desiredY, behavior: 'instant' as ScrollBehavior });
    wall.syncViewportWindow();

    if (restoreRafRef.current) window.cancelAnimationFrame(restoreRafRef.current);
    restoreRafRef.current = window.requestAnimationFrame(() => {
      restoreRafRef.current = 0;
      if (Math.abs(window.scrollY - desiredY) > 12) {
        window.scrollTo({ top: desiredY, behavior: 'instant' as ScrollBehavior });
      }
      wallRef.current?.syncViewportWindow();
      restoreTargetRef.current = null;
      navStore.patchExplore({ pendingRestore: false });
    });
  }, [sublens, querySignature, wallItems, hasNextPage]);

  useEffect(() => {
    return () => {
      if (restoreRafRef.current) window.cancelAnimationFrame(restoreRafRef.current);
    };
  }, []);

  // Cold-cache / reload / deep-link anchor page recovery loop
  useEffect(() => {
    const target = restoreTargetRef.current;
    if (!target || sublens === 'spatial' || sublens === 'themes') return;
    if (target.querySignature !== querySignature) {
      restoreTargetRef.current = null;
      return;
    }
    if (assetsLoading) return;

    const hasAnchorAsset = Boolean(
      target.assetId && wallItems.some((it) => it.asset.id === target.assetId),
    );
    const needMore =
      (Boolean(target.assetId) && !hasAnchorAsset) ||
      (!target.assetId && wallItems.length < target.targetLoadedCount);

    if (needMore && hasNextPage && target.fetchedPages < MAX_RESTORE_FETCH_PAGES) {
      if (!isFetchingNextPage) {
        target.fetchedPages += 1;
        void fetchNextPage();
      }
      return;
    }

    attemptScrollRestore();
  }, [
    sublens,
    querySignature,
    assetsLoading,
    wallItems,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    attemptScrollRestore,
  ]);

  const exploreScene =
    sublens === 'all'
      ? 'explore-wall'
      : sublens === 'spatial'
        ? 'explore-spatial'
        : 'explore-curated';

  // Set default ambient photograph cleanly once data arrives
  useEffect(() => {
    if (sublens === 'spatial') return;
    const fallback =
      featuredItems[0]?.asset ?? wallItems[0]?.asset ?? themes[0]?.coverAssets[0] ?? null;
    if (fallback && !ambientMedia) {
      setAmbientMedia(fallback);
      applyAmbient(fallback, { layer: 'scene-default', label: fallback.galleryCaption || fallback.caption || '探索展厅' });
    }
  }, [sublens, featuredItems, wallItems, themes, ambientMedia]);

  const loadMore = useCallback(async () => {
    if (!hasNextPage || isFetchingNextPage) return;
    await fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Sentinel observer to auto-load next batch seamlessly for large archives
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasNextPage || (sublens !== 'curated' && sublens !== 'all')) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (restoreTargetRef.current) return;
        if (entries.some((e) => e.isIntersecting)) {
          void loadMore();
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [hasNextPage, loadMore, sublens]);

  const openLightbox = useCallback(
    (sourceItems: GalleryAssetItemDTO[], idx: number, rect: DOMRect | null) => {
      const target = sourceItems[idx];
      if (!target) return;
      setActiveAssetId(target.asset.id);
      setAmbientMedia(target.asset);
      applyAmbient(target.asset, {
        layer: 'viewer-overlay',
        label: target.asset.galleryCaption || target.asset.caption || target.primaryMemory?.title,
        immediate: true,
      });
      setLightboxState({ items: sourceItems, index: idx, originRect: rect });
    },
    [],
  );

  const persistExploreAnchor = useCallback(() => {
    explicitNavSavedRef.current = true;
    const y = window.scrollY;
    navStore.setFrom('explore');
    navStore.patchExplore({
      sublens,
      density,
      tag: tagFilter || 'all',
      warmth: warmthFilter,
      frame: frameFilter,
      activeAssetId,
      querySignature,
      loadedCount: wallItems.length,
      scrollY: y,
      pendingRestore: true,
    });
    saveExploreHistorySnapshot(locationKeyRef.current, {
      sublens,
      tagFilter,
      warmthFilter,
      frameFilter,
      activeAssetId,
      scrollY: y,
      loadedCount: wallItems.length,
      querySignature,
    });
  }, [
    sublens,
    density,
    tagFilter,
    warmthFilter,
    frameFilter,
    activeAssetId,
    querySignature,
    wallItems.length,
  ]);

  const openMemory = useCallback(
    (memoryId: string, imgEl?: HTMLImageElement | null) => {
      persistExploreAnchor();
      if (imgEl) {
        setShared(`event-${memoryId}`, imgEl, 18, '50% 50%');
      }
      navigate(`/memory/${memoryId}`, { state: { from: 'explore' } });
    },
    [persistExploreAnchor, navigate],
  );

  const openInTimeline = useCallback(
    (ev: MemoryEventDTO) => {
      persistExploreAnchor();
      navigate(buildTimelineUrlForEvent(ev), { state: { from: 'explore' } });
    },
    [persistExploreAnchor, navigate],
  );

  const openInPlaces = useCallback(
    (ev: MemoryEventDTO) => {
      if (!hasRealPlace(ev)) return;
      persistExploreAnchor();
      navigate(buildPlacesUrl({ locationId: ev.place.id, eventId: ev.id }), {
        state: { from: 'explore' },
      });
    },
    [persistExploreAnchor, navigate],
  );

  const playInCinema = useCallback(
    (ev: MemoryEventDTO) => {
      persistExploreAnchor();
      navStore.setCinemaReturn('/explore', 'explore');
      navigate(buildCinemaPlayUrl(ev.slug || ev.id), {
        state: { from: 'explore', returnPath: '/explore', autoplay: true },
      });
    },
    [persistExploreAnchor, navigate],
  );

  const openInStudio = useCallback(
    (assetId: string) => {
      persistExploreAnchor();
      navigate(buildStudioUrl({ section: 'library', assetId }));
    },
    [persistExploreAnchor, navigate],
  );

  const resetWallFilters = () => {
    cancelRestore();
    setTagFilter('');
    setWarmthFilter('all');
    setFrameFilter('all');
    syncUrlParamsIfParameterized({ tag: '', warmth: 'all', frame: 'all' });
  };

  const handleSelectTag = (tag: string) => {
    cancelRestore();
    const nextTag = tagFilter === tag ? '' : tag;
    const nextSublens = sublens === 'themes' ? 'all' : sublens;
    setTagFilter(nextTag);
    if (sublens === 'themes') {
      setSublens('all');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    syncUrlParamsIfParameterized({ sublens: nextSublens, tag: nextTag });
  };

  const handleHoverItem = useCallback((item: GalleryAssetItemDTO) => {
    setAmbientMedia(item.asset);
    applyAmbient(item.asset, {
      layer: 'hover-preview',
      label: item.asset.galleryCaption || item.asset.caption || item.primaryMemory?.title,
    });
  }, []);

  const handleCuratedFocus = useCallback((item: GalleryAssetItemDTO) => {
    setActiveAssetId(item.asset.id);
    setAmbientMedia(item.asset);
    applyAmbient(item.asset, {
      layer: 'page-primary',
      label: item.asset.galleryCaption || item.asset.caption || item.primaryMemory?.title,
    });
  }, []);

  // Split featured into Editorial Asymmetric spreads:
  // Hero spread (0) + alternating asymmetric diptych pairs (1..n)
  const featuredHero = featuredItems[0] ?? null;
  const featuredPairs = useMemo(() => {
    const rest = featuredItems.slice(1);
    const pairs: GalleryAssetItemDTO[][] = [];
    for (let i = 0; i < rest.length; i += 2) {
      pairs.push(rest.slice(i, i + 2));
    }
    return pairs;
  }, [featuredItems]);

  const isLoadingInitial =
    sublens !== 'spatial' && overviewLoading && !overview;
  const isWallFetchingInitial =
    (sublens === 'curated' || sublens === 'all') && assetsLoading && !assetsPagesData;
  const isErrorState = overviewError || (assetsError && !assetsPagesData);

  return (
    <div className={`explore page explore--gallery explore--sublens-${sublens}`}>
      <AmbientBackdrop
        media={ambientMedia}
        scene={exploreScene}
        layer="scene-default"
      />

      <header className="gal-head">
        <div className="gal-head__intro">
          <div className="gal-head__eyebrow">
            <span>MOMENTS GALLERY · 摄影艺术馆</span>
            {facets && (
              <span className="gal-head__counts">
                {facets.totalPhotos} 幅作品 · {facets.memoryCount} 组记忆
                {facets.featuredCount > 0 ? ` · ${facets.featuredCount} 幅精选` : ''}
              </span>
            )}
          </div>
          <h1 className="gal-head__title">探索</h1>
          <p className="gal-head__sub">
            以单幅摄影作品的构图、光影与色温为主角，在无裁剪的策展画墙间自由漫步。
          </p>
        </div>

        <nav className="gal-sublens glass" role="tablist" aria-label="探索展厅视角">
          {SUBLENS_OPTIONS.map((opt) => {
            const active = sublens === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                data-sublens={opt.value}
                className={`gal-sublens__btn ${active ? 'is-active' : ''}`}
                onClick={() => {
                  cancelRestore();
                  setSublens(opt.value);
                  syncUrlParamsIfParameterized({ sublens: opt.value });
                  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
                }}
              >
                {opt.icon === 'curated' && <Sparkles size={14} strokeWidth={1.8} aria-hidden="true" />}
                {opt.icon === 'all' && <Grid3x3 size={14} strokeWidth={1.8} aria-hidden="true" />}
                {opt.icon === 'themes' && <Tag size={14} strokeWidth={1.8} aria-hidden="true" />}
                {opt.icon === 'spatial' && <Box size={14} strokeWidth={1.8} aria-hidden="true" />}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {sublens === 'spatial' ? (
        <Suspense
          fallback={
            <div className="explore__empty" role="status" aria-live="polite">
              <p className="explore__empty-desc">正在加载 3D 记忆空间…</p>
            </div>
          }
        >
          <SpatialMemoryDeck />
        </Suspense>
      ) : isErrorState ? (
        <div className="explore__empty">
          <p className="explore__empty-title">加载摄影画廊失败</p>
          <p className="explore__empty-desc">无法从本地档案服务获取作品数据，请稍后重试。</p>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              void refetchOverview();
              void refetchAssets();
            }}
          >
            <RotateCcw size={14} />
            <span>重新加载</span>
          </button>
        </div>
      ) : isLoadingInitial ? (
        <div className="explore__empty">
          <p className="explore__empty-desc">正在布展摄影画墙…</p>
        </div>
      ) : sublens === 'themes' ? (
        <section className="gal-themes" data-testid="gallery-themes-view">
          {themes.length === 0 ? (
            <div className="explore__empty gal-empty-card glass">
              <Compass size={26} strokeWidth={1.5} className="gal-empty-card__icon" />
              <p className="explore__empty-title">尚未为照片添加主题标签</p>
              <p className="explore__empty-desc">
                主题展墙严格基于 Studio 中为照片标注的真实标签自动成展，绝不虚构分类。
              </p>
              <div className="gal-empty-card__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setSublens('all')}
                >
                  <LayoutGrid size={14} />
                  <span>浏览全部作品</span>
                </button>
                {isOwner && (
                  <Link to="/studio/gallery" className="btn btn--accent">
                    <span>前往 Studio 整理标签</span>
                    <ArrowUpRight size={14} />
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <div className="gal-themes__grid">
              {themes.map((theme) => (
                <button
                  key={theme.name}
                  type="button"
                  className="gal-theme-card glass"
                  data-theme-name={theme.name}
                  onClick={() => handleSelectTag(theme.name)}
                >
                  <div
                    className={`gal-theme-card__collage gal-theme-card__collage--n${Math.min(3, theme.coverAssets.length)}`}
                  >
                    {theme.coverAssets.slice(0, 3).map((asset) => (
                      <div key={asset.id} className="gal-theme-card__plate">
                        <Photo
                          media={asset}
                          sizes="(max-width: 768px) 45vw, 22vw"
                          position={focalToCss(
                            resolveResponsiveFocal(asset.focal, asset.mobileFocal, isCompact),
                          )}
                          className="gal-theme-card__img"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="gal-theme-card__body">
                    <span className="gal-theme-card__name">#{theme.name}</span>
                    <span className="gal-theme-card__count">{theme.count} 幅作品</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <main className="gal-main">
          {sublens === 'curated' && (
            <section className="gal-curated" data-testid="gallery-curated-wing">
              {featuredItems.length === 0 ? (
                <div className="gal-curated__empty glass">
                  <div className="gal-curated__empty-copy">
                    <span className="gal-section-kicker">CURATED SALON · 策展精选展厅</span>
                    <h2>精选展墙虚位以待</h2>
                    <p>
                      当前档案尚未在 Studio 标记精选摄影作品。下方已为你完整展开全部作品画墙，你也可以随时挑选代表作登上精选主墙。
                    </p>
                  </div>
                  <div className="gal-curated__empty-actions">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setSublens('all')}
                    >
                      <span>进入全部作品</span>
                    </button>
                    {isOwner && (
                      <Link to="/studio/gallery" className="btn btn--accent">
                        <span>在 Studio 策展精选</span>
                        <ArrowUpRight size={14} />
                      </Link>
                    )}
                  </div>
                </div>
              ) : (
                <div className="gal-salon">
                  <div className="gal-section-head">
                    <div>
                      <span className="gal-section-kicker">CURATED SALON · 策展精选展厅</span>
                      <h2 className="gal-section-title">主墙精选 · {featuredItems.length} 幅</h2>
                    </div>
                    {isOwner && (
                      <Link to="/studio/gallery" className="gal-studio-link">
                        <span>调整精选排序</span>
                        <ArrowUpRight size={13} />
                      </Link>
                    )}
                  </div>

                  {featuredHero && (
                    <article className="gal-hero-spread">
                      <div className="gal-halo-wrap">
                        <SpatialHalo asset={featuredHero.asset} variant="hero" active />
                        <button
                          type="button"
                          className="gal-hero-spread__plate"
                          data-asset-id={featuredHero.asset.id}
                          onClick={(e) =>
                            openLightbox(featuredItems, 0, e.currentTarget.getBoundingClientRect())
                          }
                          onMouseEnter={() => handleCuratedFocus(featuredHero)}
                        >
                          <Photo
                            media={featuredHero.asset}
                            sizes="(max-width: 768px) 94vw, 72vw"
                            fidelity="hero"
                            priority
                            position={focalToCss(
                              resolveResponsiveFocal(
                                featuredHero.asset.focal,
                                featuredHero.asset.mobileFocal,
                                isCompact,
                              ),
                            )}
                            className="gal-hero-spread__img"
                          />
                        </button>
                      </div>

                      <div className="gal-hero-spread__placard">
                        <span className="gal-hero-spread__num">NO. 01 · CURATED LEAD</span>
                        <h3 className="gal-hero-spread__caption">
                          {featuredHero.asset.galleryCaption ||
                            featuredHero.asset.caption ||
                            featuredHero.primaryMemory?.title ||
                            '精选作品'}
                        </h3>
                        {featuredHero.primaryMemory && (
                          <button
                            type="button"
                            className="gal-hero-spread__mem"
                            onClick={() => openMemory(featuredHero.primaryMemory!.id)}
                          >
                            <span>所属记忆 · {featuredHero.primaryMemory.title}</span>
                            <ArrowUpRight size={13} />
                          </button>
                        )}
                        {(featuredHero.asset.tags ?? []).length > 0 && (
                          <div className="gal-hero-spread__tags">
                            {(featuredHero.asset.tags ?? []).slice(0, 4).map((t) => (
                              <button
                                key={t}
                                type="button"
                                className="gal-chip-mini"
                                onClick={() => handleSelectTag(t)}
                              >
                                #{t}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  )}

                  {featuredPairs.map((pair, pairIdx) => {
                    const flipped = pairIdx % 2 === 1;
                    const single = pair.length === 1;
                    return (
                      <div
                        key={pair.map((p) => p.asset.id).join('-')}
                        className={`gal-diptych ${flipped ? 'is-flipped' : ''} ${single ? 'is-single' : ''}`}
                      >
                        {pair.map((item, offset) => {
                          const globalIdx = 1 + pairIdx * 2 + offset;
                          const cap = item.asset.galleryCaption || item.asset.caption || '';
                          const focal = resolveResponsiveFocal(
                            item.asset.focal,
                            item.asset.mobileFocal,
                            isCompact,
                          );
                          return (
                            <figure key={item.asset.id} className="gal-diptych__item">
                              <div className="gal-halo-wrap">
                                <SpatialHalo
                                  asset={item.asset}
                                  variant="curated"
                                  active={activeAssetId === item.asset.id}
                                />
                                <button
                                  type="button"
                                  className="gal-diptych__plate"
                                  data-asset-id={item.asset.id}
                                  style={{
                                    aspectRatio: String(
                                      Math.max(0.68, Math.min(2.1, item.asset.aspectRatio || 1.5)),
                                    ),
                                  }}
                                  onClick={(e) =>
                                    openLightbox(
                                      featuredItems,
                                      globalIdx,
                                      e.currentTarget.getBoundingClientRect(),
                                    )
                                  }
                                  onMouseEnter={() => handleCuratedFocus(item)}
                                >
                                  <Photo
                                    media={item.asset}
                                    sizes="(max-width: 768px) 92vw, 48vw"
                                    position={focalToCss(focal)}
                                    className="gal-diptych__img"
                                  />
                                </button>
                              </div>
                              <figcaption className="gal-diptych__meta">
                                <span className="gal-diptych__idx">
                                  {String(globalIdx + 1).padStart(2, '0')}
                                </span>
                                <span className="gal-diptych__text">
                                  {cap || item.primaryMemory?.shortTitle || ''}
                                </span>
                                {item.primaryMemory && (
                                  <button
                                    type="button"
                                    className="gal-diptych__mem"
                                    onClick={() => openMemory(item.primaryMemory!.id)}
                                  >
                                    <span>{item.primaryMemory.shortTitle}</span>
                                    <ArrowUpRight size={12} />
                                  </button>
                                )}
                              </figcaption>
                            </figure>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Filter & Density Control Ribbon */}
          <section className="gal-wall-section" aria-label="全部摄影作品画墙">
            <div className="gal-wall-header">
              <div className="gal-wall-header__title-row">
                <div>
                  <span className="gal-section-kicker">
                    {sublens === 'curated' ? 'COLLECTION WALL · 馆藏全览画墙' : 'ALL WORKS · 全部作品'}
                  </span>
                  <h2 className="gal-section-title">
                    {hasWallFilters
                      ? `筛选结果 · ${totalMatching} 幅`
                      : `全部摄影作品 · ${totalMatching} 幅`}
                  </h2>
                </div>

                <div className="gal-density glass" role="radiogroup" aria-label="画墙密度切换">
                  {DENSITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={density === opt.value}
                      data-density={opt.value}
                      className={`gal-density__btn ${density === opt.value ? 'is-active' : ''}`}
                      onClick={() => setDensity(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gal-filters" role="region" aria-label="摄影作品筛选">
                <div className="gal-filter-group">
                  <span className="gal-filter-label">
                    <SlidersHorizontal size={12} />
                    <span>色温</span>
                  </span>
                  {WARMTH_OPTIONS.map((opt) => {
                    const count =
                      opt.value === 'all'
                        ? facets?.totalPhotos
                        : facets?.warmthCounts[opt.value];
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-warmth-filter={opt.value}
                        className={`gal-pill ${warmthFilter === opt.value ? 'is-active' : ''}`}
                        onClick={() => {
                          cancelRestore();
                          setWarmthFilter(opt.value);
                          syncUrlParamsIfParameterized({ warmth: opt.value });
                        }}
                      >
                        {opt.value !== 'all' && (
                          <span className={`gal-warmth-dot gal-warmth-dot--${opt.value}`} />
                        )}
                        <span>{opt.label}</span>
                        {typeof count === 'number' && count > 0 && (
                          <span className="gal-pill__n">{count}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="gal-filter-group">
                  <span className="gal-filter-label">画幅</span>
                  {FRAME_OPTIONS.map((opt) => {
                    const count =
                      opt.value === 'all' ? undefined : facets?.frameCounts[opt.value];
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-frame-filter={opt.value}
                        className={`gal-pill ${frameFilter === opt.value ? 'is-active' : ''}`}
                        onClick={() => {
                          cancelRestore();
                          setFrameFilter(opt.value);
                          syncUrlParamsIfParameterized({ frame: opt.value });
                        }}
                      >
                        <span>{opt.label}</span>
                        {typeof count === 'number' && count > 0 && (
                          <span className="gal-pill__n">{count}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {themes.length > 0 && (
                  <div className="gal-filter-group">
                    <span className="gal-filter-label">主题</span>
                    {themes.slice(0, 10).map((t) => (
                      <button
                        key={t.name}
                        type="button"
                        data-tag-filter={t.name}
                        className={`gal-pill ${tagFilter === t.name ? 'is-active' : ''}`}
                        onClick={() => handleSelectTag(t.name)}
                      >
                        <span>#{t.name}</span>
                        <span className="gal-pill__n">{t.count}</span>
                      </button>
                    ))}
                  </div>
                )}

                {hasWallFilters && (
                  <button
                    type="button"
                    className="gal-pill gal-pill--reset"
                    onClick={resetWallFilters}
                  >
                    <RotateCcw size={12} />
                    <span>清除筛选</span>
                  </button>
                )}
              </div>
            </div>

            {isWallFetchingInitial ? (
              <div className="explore__empty gal-empty-card glass" role="status" aria-live="polite">
                <p className="explore__empty-desc">
                  {hasWallFilters ? '正在加载筛选结果…' : '正在布展摄影画墙…'}
                </p>
              </div>
            ) : wallItems.length === 0 ? (
              <div className="explore__empty gal-empty-card glass">
                <p className="explore__empty-title">
                  {hasWallFilters ? '当前筛选条件下暂无符合的作品' : '摄影画廊暂为空'}
                </p>
                <p className="explore__empty-desc">
                  {hasWallFilters
                    ? '放宽色温、画幅或主题筛选条件，重新浏览全部作品。'
                    : '导入照片并在 Studio 发布后，你的摄影作品将在这里无裁剪呈现。'}
                </p>
                {hasWallFilters && (
                  <button type="button" className="btn btn--ghost" onClick={resetWallFilters}>
                    <RotateCcw size={14} />
                    <span>显示全部作品</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                <JustifiedPhotoWall
                  ref={wallRef}
                  items={wallItems}
                  density={density}
                  activeAssetId={activeAssetId}
                  onSelect={(_item, idx, rect) => openLightbox(wallItems, idx, rect)}
                  onHoverItem={handleHoverItem}
                  onLayoutReady={attemptScrollRestore}
                />

                {hasNextPage && (
                  <div ref={sentinelRef} className="gal-load-more">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      disabled={isFetchingNextPage}
                      onClick={() => void loadMore()}
                    >
                      {isFetchingNextPage
                        ? '正在加载更多作品…'
                        : isFetchNextPageError
                          ? '加载失败，点击重试下一页'
                          : `加载更多作品（已展示 ${wallItems.length} / ${totalMatching}）`}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </main>
      )}

      {lightboxState && (
        <GalleryLightbox
          items={lightboxState.items}
          index={lightboxState.index}
          originRect={lightboxState.originRect}
          isOwner={isOwner}
          onChangeIndex={(nextIdx) => {
            const nextItem = lightboxState.items[nextIdx];
            if (nextItem) setActiveAssetId(nextItem.asset.id);
            setLightboxState((prev) => (prev ? { ...prev, index: nextIdx } : null));
          }}
          onClose={() => setLightboxState(null)}
          onSelectTag={(tag) => {
            cancelRestore();
            setTagFilter(tag);
            setSublens('all');
          }}
          onOpenMemory={openMemory}
          onOpenInTimeline={openInTimeline}
          onOpenInPlaces={openInPlaces}
          onPlayCinema={playInCinema}
          onOpenInStudio={openInStudio}
        />
      )}
    </div>
  );
}
