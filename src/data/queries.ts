import {
  keepPreviousData,
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { archiveRepository, sampleSync } from './modeRuntime';
import { ArchiveApiError, onPaletteVersionChanged } from './adapters/apiEvents';
import type {
  CinemaAudioAnalysisDTO,
  CinemaThemeId,
  GalleryAssetsQuery,
  MemoryQuery,
  TimelineEventsQuery,
  TimelineOverviewQuery,
  UpdateCinemaConfigInput,
} from '../../shared/types';
import { isSessionRevokedError, sessionLifecycle } from '../auth/sessionLifecycle';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (isSessionRevokedError(error)) return false;
        if (error instanceof ArchiveApiError && [401, 403, 404].includes(error.status)) {
          return false;
        }
        return failureCount < 1;
      },
    },
  },
});

// Track E (Phase 08.5-R2) & Phase 08.6-R1: When server cold-start runtime palette derivation
// commits atomically, invalidate cached gallery & home queries so warmth filters and Act III
// Chromatic Light Table stay synchronized with the live API.
onPaletteVersionChanged(() => {
  void queryClient.invalidateQueries({ queryKey: ['archive', 'gallery'] });
  void queryClient.invalidateQueries({ queryKey: ['archive', 'home'] });
});

export const queryKeys = {
  authMe: ['auth', 'me'] as const,
  home: ['archive', 'home'] as const,
  facets: ['archive', 'facets'] as const,
  memories: (q: MemoryQuery) => ['archive', 'memories', q] as const,
  memoryDetail: (id: string) => ['archive', 'memory', id] as const,
  galleryOverview: ['archive', 'gallery', 'overview'] as const,
  galleryAssets: (q: GalleryAssetsQuery = {}) => ['archive', 'gallery', 'assets', q] as const,
  galleryAssetsInfinite: (q: Omit<GalleryAssetsQuery, 'cursor'> = {}) =>
    ['archive', 'gallery', 'assets', 'infinite', q] as const,
  timelineOverview: (q: TimelineOverviewQuery = {}) => ['archive', 'timeline', 'overview', q] as const,
  timelineEvents: (q: TimelineEventsQuery) => ['archive', 'timeline', 'events', q] as const,
  placesOverview: ['archive', 'places', 'overview'] as const,
  placeMemories: (locationId: string) => ['archive', 'places', 'memories', locationId] as const,
  cinemaOverview: ['archive', 'cinema', 'overview'] as const,
  cinemaFilm: (id: string, preset?: string) => ['archive', 'cinema', 'film', id, preset ?? 'default'] as const,
  search: (q: string, limit = 8) => ['archive', 'search', q, limit] as const,
};

export function useAuthMe() {
  return useQuery({
    queryKey: queryKeys.authMe,
    queryFn: () => archiveRepository.getAuthMe(),
    staleTime: 30_000,
    ...(sampleSync ? { initialData: sampleSync.getInitialAuth } : {}),
  });
}

export function useSetupOwner() {
  return useMutation({
    mutationFn: ({ password, displayName }: { password: string; displayName?: string }) =>
      archiveRepository.setupOwner(password, displayName),
    onSuccess: (me) => {
      sessionLifecycle.onLocalLoginSuccess(me);
    },
  });
}

export function useLogin() {
  return useMutation({
    mutationFn: (password: string) => archiveRepository.login(password),
    onSuccess: (me) => {
      sessionLifecycle.onLocalLoginSuccess(me);
    },
  });
}

export function useLogout() {
  return useMutation({
    mutationFn: () => archiveRepository.logout(),
    onSettled: async () => {
      // Constraint B & IA085-02: immediately purge local private state, abort in-flight requests,
      // broadcast same-origin session end to sibling tabs, and revalidate server authority.
      await sessionLifecycle.onLocalLogoutSettled();
    },
  });
}

export function useHomePayload(enabled = true) {
  return useQuery({
    queryKey: queryKeys.home,
    queryFn: () => archiveRepository.getHomePayload(),
    enabled,
    ...(sampleSync ? { initialData: sampleSync.getInitialHome } : {}),
  });
}

export function useMemoryFacets(enabled = true) {
  return useQuery({
    queryKey: queryKeys.facets,
    queryFn: () => archiveRepository.getMemoryFacets(),
    enabled,
    ...(sampleSync ? { initialData: sampleSync.getFacets } : {}),
  });
}

export function useMemories(query: MemoryQuery, enabled = true) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.memories(query),
    queryFn: () => archiveRepository.listMemories(query),
    enabled,
    placeholderData: keepPreviousData,
    ...(sync ? { initialData: () => sync.queryMemories(query) } : {}),
  });
}

export function useMemoryDetail(idOrSlug: string | undefined, enabled = true) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.memoryDetail(idOrSlug ?? ''),
    queryFn: () => (idOrSlug ? archiveRepository.getMemoryDetail(idOrSlug) : Promise.resolve(null)),
    enabled: Boolean(idOrSlug) && enabled,
    ...(sync && idOrSlug
      ? { initialData: () => sync.getDetail(idOrSlug) }
      : {}),
  });
}

export function useGalleryOverview(enabled = true) {
  return useQuery({
    queryKey: queryKeys.galleryOverview,
    queryFn: () => archiveRepository.getGalleryOverview(),
    enabled,
    ...(sampleSync ? { initialData: sampleSync.getGalleryOverview } : {}),
  });
}

export function useGalleryAssets(query: GalleryAssetsQuery = {}, enabled = true) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.galleryAssets(query),
    queryFn: () => archiveRepository.listGalleryAssets(query),
    enabled,
    placeholderData: keepPreviousData,
    ...(sync ? { initialData: () => sync.listGalleryAssets(query) } : {}),
  });
}

const MAX_RETAINED_GALLERY_INFINITE_QUERIES = 3;

/**
 * Canonical string signature for a gallery filter query so pagination state,
 * navigation anchors, and cache eviction stay strictly isolated per filter set.
 */
export function serializeGalleryQueryKey(
  query: Pick<GalleryAssetsQuery, 'tag' | 'warmth' | 'frame' | 'limit'>,
): string {
  return JSON.stringify({
    tag: query.tag || '',
    warmth: query.warmth ?? 'all',
    frame: query.frame ?? 'all',
    limit: query.limit ?? 120,
  });
}

/**
 * Trim oldest inactive gallery infinite caches so deep pagination across many
 * filter combinations stays bounded in memory without dropping the active query.
 */
export function trimGalleryInfiniteCache(
  qc: QueryClient,
  keepQueryKey: readonly unknown[],
): void {
  const keepSerialized = JSON.stringify(keepQueryKey);
  const queries = qc.getQueryCache().findAll({
    queryKey: ['archive', 'gallery', 'assets', 'infinite'],
  });
  if (queries.length <= MAX_RETAINED_GALLERY_INFINITE_QUERIES) return;
  const removable = queries
    .filter((q) => JSON.stringify(q.queryKey) !== keepSerialized && q.getObserversCount() === 0)
    .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt);
  const overflow = queries.length - MAX_RETAINED_GALLERY_INFINITE_QUERIES;
  for (let i = 0; i < Math.min(overflow, removable.length); i++) {
    qc.removeQueries({ queryKey: removable[i].queryKey, exact: true });
  }
}

/**
 * Query-key-isolated infinite pagination for the Explore photography wall.
 * - Eliminates stale cross-filter response contamination (IA0851-03): every filter
 *   combination owns an isolated page list, cursor, error, and loading state.
 * - Preserves loaded pages across route transitions (IA0851-02) while remaining
 *   fully compatible with `invalidateQueries(['archive'])` and logout cache purge.
 */
export function useGalleryAssetsInfinite(
  query: Omit<GalleryAssetsQuery, 'cursor'> = {},
  enabled = true,
) {
  const sync = sampleSync;
  return useInfiniteQuery({
    queryKey: queryKeys.galleryAssetsInfinite(query),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      archiveRepository.listGalleryAssets({
        ...query,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
    staleTime: 60_000,
    gcTime: 3 * 60_000,
    ...(sync
      ? {
          initialData: () => ({
            pages: [sync.listGalleryAssets(query)],
            pageParams: [undefined],
          }),
        }
      : {}),
  });
}

export function useTimelineOverview(query: TimelineOverviewQuery = {}, enabled = true) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.timelineOverview(query),
    queryFn: () => archiveRepository.getTimelineOverview(query),
    enabled,
    placeholderData: keepPreviousData,
    ...(sync ? { initialData: () => sync.getTimelineOverview(query) } : {}),
  });
}

export function useTimelineEvents(query: TimelineEventsQuery, enabled = true) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.timelineEvents(query),
    queryFn: () => archiveRepository.listTimelineEvents(query),
    enabled,
    placeholderData: keepPreviousData,
    ...(sync ? { initialData: () => sync.listTimelineEvents(query) } : {}),
  });
}

export function usePlacesOverview(enabled = true) {
  return useQuery({
    queryKey: queryKeys.placesOverview,
    queryFn: () => archiveRepository.getPlacesOverview(),
    enabled,
    ...(sampleSync ? { initialData: sampleSync.getPlacesOverview } : {}),
  });
}

export function usePlaceMemories(locationId: string | null | undefined, enabled = true) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.placeMemories(locationId ?? ''),
    queryFn: () =>
      locationId
        ? archiveRepository.listPlaceMemories(locationId)
        : Promise.resolve({ items: [], nextCursor: null, total: 0 }),
    enabled: Boolean(locationId) && enabled,
    placeholderData: keepPreviousData,
    ...(sync && locationId
      ? { initialData: () => sync.listPlaceMemories(locationId) }
      : {}),
  });
}

export function useCinemaOverview(enabled = true) {
  return useQuery({
    queryKey: queryKeys.cinemaOverview,
    queryFn: () => archiveRepository.getCinemaOverview(),
    enabled,
    ...(sampleSync ? { initialData: sampleSync.getCinemaOverview } : {}),
  });
}

export function useCinemaFilm(
  idOrSlug: string | undefined,
  presetKey?: string,
  enabled = true,
) {
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.cinemaFilm(idOrSlug ?? '', presetKey),
    queryFn: () =>
      idOrSlug ? archiveRepository.getCinemaFilm(idOrSlug, presetKey) : Promise.resolve(null),
    enabled: Boolean(idOrSlug) && enabled,
    ...(sync && idOrSlug
      ? { initialData: () => sync.getCinemaFilm(idOrSlug, presetKey) }
      : {}),
  });
}

export function useGlobalSearch(query: string, enabled = true, limit = 8) {
  const trimmed = query.trim();
  const sync = sampleSync;
  return useQuery({
    queryKey: queryKeys.search(trimmed, limit),
    queryFn: () => archiveRepository.searchArchive(trimmed, limit),
    enabled: enabled && trimmed.length > 0,
    staleTime: 15_000,
    ...(sync && trimmed.length > 0
      ? { initialData: () => sync.searchArchive(trimmed, limit) }
      : {}),
  });
}

export function useSaveCinemaConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, input }: { idOrSlug: string; input: UpdateCinemaConfigInput }) =>
      archiveRepository.saveCinemaConfig(idOrSlug, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['archive'] });
      qc.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}

export function useDeleteCinemaPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, presetKey }: { idOrSlug: string; presetKey: string }) =>
      archiveRepository.deleteCinemaPreset(idOrSlug, presetKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['archive'] });
      qc.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}

export function useUploadCinemaAudio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      file,
      title,
      artist,
      boundTheme,
      durationMs,
      analysis,
    }: {
      file: File;
      title?: string;
      artist?: string;
      boundTheme?: CinemaThemeId | null;
      durationMs?: number | null;
      analysis?: CinemaAudioAnalysisDTO | null;
    }) =>
      archiveRepository.uploadCinemaAudio(file, {
        title,
        artist,
        boundTheme,
        durationMs,
        analysis,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['archive', 'cinema'] });
      qc.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}

export function useUpdateCinemaAudio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      trackId,
      patch,
    }: {
      trackId: string;
      patch: { title?: string; artist?: string; boundTheme?: CinemaThemeId | null };
    }) => archiveRepository.updateCinemaAudio(trackId, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['archive', 'cinema'] });
      qc.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}

export function useDeleteCinemaAudio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (trackId: string) => archiveRepository.deleteCinemaAudio(trackId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['archive', 'cinema'] });
      qc.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}
