import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { ArchiveApiError } from './adapters/apiEvents';
import { sessionLifecycle, SessionRevokedError } from '../auth/sessionLifecycle';
import type {
  ApiErrorEnvelope,
  AssetRole,
  AuditLogCategory,
  BackupsOverviewDTO,
  BackupSummaryDTO,
  BackupVerificationDTO,
  BatchUpdateAssetsInput,
  CinemaFilmDTO,
  CinemaThemeId,
  CreateMemoryInput,
  DatePrecision,
  DerivativeRebuildResultDTO,
  EventType,
  FocalPoint,
  HomeCurationConfigDTO,
  IntegrityCheckResultDTO,
  IsolatedRestoreResultDTO,
  MemoryDetailDTO,
  PaginatedResult,
  RestoreDryRunResultDTO,
  SecurityOverviewDTO,
  StorageOverviewDTO,
  StudioAssetDTO,
  StudioAssetQuery,
  StudioAudioLibraryDTO,
  StudioGalleryDTO,
  StudioImportBatchResultDTO,
  StudioLifeArchiveDTO,
  StudioMemorySummaryDTO,
  StudioOverviewDTO,
  StudioTagDTO,
  TagCategory,
  TakenPrecision,
  TrashEntityType,
  TrashImpactDTO,
  TrashOverviewDTO,
  TrashRestoreResultDTO,
} from '../../shared/types';

async function studioFetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const reqCtx = sessionLifecycle.getRequestContext();
  const signal =
    init.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([reqCtx.signal, init.signal])
      : reqCtx.signal;

  const res = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    signal,
    headers: {
      Accept: 'application/json',
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!sessionLifecycle.isEpochCurrent(reqCtx.epoch)) {
    throw new SessionRevokedError();
  }

  if (!res.ok) {
    let code = 'HTTP_ERROR';
    let message = `操作失败（HTTP ${res.status}）`;
    try {
      const errBody = (await res.json()) as Partial<ApiErrorEnvelope>;
      if (errBody?.error?.code) code = errBody.error.code;
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {}
    if (res.status === 401) {
      sessionLifecycle.onApiUnauthorized(reqCtx.epoch);
    }
    throw new ArchiveApiError(res.status, code, message);
  }

  const data = (await res.json()) as T;
  if (!sessionLifecycle.isEpochCurrent(reqCtx.epoch)) {
    throw new SessionRevokedError();
  }
  return data;
}

export function serializeStudioAssetQueryKey(query: Omit<StudioAssetQuery, 'cursor'>): string {
  return JSON.stringify({
    q: query.q?.trim() || '',
    tagId: query.tagId && query.tagId !== 'all' ? query.tagId : 'all',
    eventType: query.eventType && query.eventType !== 'all' ? query.eventType : 'all',
    year: query.year && query.year !== 'all' ? query.year : 'all',
    placeId: query.placeId && query.placeId !== 'all' ? query.placeId : 'all',
    memoryId: query.memoryId && query.memoryId !== 'all' ? query.memoryId : 'all',
    featured: query.featured && query.featured !== 'all' ? query.featured : 'all',
    frameClass: query.frameClass && query.frameClass !== 'all' ? query.frameClass : 'all',
    sort: query.sort ?? 'imported',
    limit: query.limit ?? 120,
  });
}

export const studioQueryKeys = {
  all: ['studio'] as const,
  overview: ['studio', 'overview'] as const,
  assets: (q: StudioAssetQuery) => ['studio', 'assets', q] as const,
  assetsInfinite: (q: Omit<StudioAssetQuery, 'cursor'>) =>
    ['studio', 'assets', 'infinite', serializeStudioAssetQueryKey(q)] as const,
  assetDetail: (id: string) => ['studio', 'asset', id] as const,
  memories: ['studio', 'memories'] as const,
  tags: ['studio', 'tags'] as const,
  homeCuration: ['studio', 'home-curation'] as const,
  gallery: ['studio', 'gallery'] as const,
  audioLibrary: ['studio', 'audio'] as const,
  lifeArchive: ['studio', 'life'] as const,
  trash: ['studio', 'trash'] as const,
  backups: ['studio', 'backups'] as const,
  storage: ['studio', 'health', 'storage'] as const,
  security: (category: AuditLogCategory | 'all') => ['studio', 'security', category] as const,
};

function invalidateAllData(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['studio'] });
  qc.invalidateQueries({ queryKey: ['archive'] });
}

export function useStudioOverview(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.overview,
    queryFn: () => studioFetchJson<StudioOverviewDTO>('/api/v1/studio/overview'),
    enabled,
  });
}

function buildStudioAssetsParams(query: StudioAssetQuery): string {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.tagId && query.tagId !== 'all') params.set('tagId', query.tagId);
  if (query.eventType && query.eventType !== 'all') params.set('eventType', query.eventType);
  if (query.year && query.year !== 'all') params.set('year', query.year);
  if (query.placeId && query.placeId !== 'all') params.set('placeId', query.placeId);
  if (query.memoryId && query.memoryId !== 'all') params.set('memoryId', query.memoryId);
  if (query.featured && query.featured !== 'all') params.set('featured', query.featured);
  if (query.frameClass && query.frameClass !== 'all') params.set('frameClass', query.frameClass);
  if (query.sort) params.set('sort', query.sort);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  return params.toString();
}

export function useStudioAssets(query: StudioAssetQuery, enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.assets(query),
    queryFn: ({ signal }) => {
      const qs = buildStudioAssetsParams(query);
      return studioFetchJson<PaginatedResult<StudioAssetDTO>>(
        `/api/v1/studio/assets${qs ? `?${qs}` : ''}`,
        { signal },
      );
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * Cursor-paginated Studio media library hook (OPT-3).
 * - Isolates every filter/sort combination under its own serialized query key.
 * - Forwards React Query's AbortSignal so stale filter requests abort cleanly and never pollute new results.
 */
export function useStudioAssetsInfinite(
  query: Omit<StudioAssetQuery, 'cursor'>,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: studioQueryKeys.assetsInfinite(query),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      const qs = buildStudioAssetsParams({
        ...query,
        cursor: pageParam,
        limit: query.limit ?? 120,
      });
      return studioFetchJson<PaginatedResult<StudioAssetDTO>>(
        `/api/v1/studio/assets${qs ? `?${qs}` : ''}`,
        { signal },
      );
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/**
 * Bounds inactive Studio infinite query caches to prevent unbounded memory growth
 * when switching across many filter/sort combinations.
 */
export function trimStudioInfiniteCache(
  qc: QueryClient,
  activeKey: readonly unknown[],
  maxInactive = 3,
): void {
  const activeHash = JSON.stringify(activeKey);
  const all = qc.getQueryCache().findAll({ queryKey: ['studio', 'assets', 'infinite'] });
  const inactive = all
    .filter((q) => JSON.stringify(q.queryKey) !== activeHash)
    .sort((a, b) => (a.state.dataUpdatedAt ?? 0) - (b.state.dataUpdatedAt ?? 0));
  while (inactive.length > maxInactive) {
    const oldest = inactive.shift();
    if (oldest) {
      qc.removeQueries({ queryKey: oldest.queryKey, exact: true });
    }
  }
}

export function useStudioAssetDetail(assetId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.assetDetail(assetId ?? ''),
    queryFn: () => studioFetchJson<StudioAssetDTO>(`/api/v1/studio/assets/${encodeURIComponent(assetId!)}`),
    enabled: Boolean(assetId) && enabled,
  });
}

export function useStudioMemories(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.memories,
    queryFn: async () => {
      const res = await studioFetchJson<{ items: StudioMemorySummaryDTO[] }>('/api/v1/studio/memories');
      return res.items;
    },
    enabled,
  });
}

export function useStudioTags(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.tags,
    queryFn: async () => {
      const res = await studioFetchJson<{ items: StudioTagDTO[] }>('/api/v1/studio/tags');
      return res.items;
    },
    enabled,
  });
}

export async function uploadStudioPhotosBatch(
  files: File[],
  options?: { memoryId?: string; tagIds?: string[] },
): Promise<StudioImportBatchResultDTO> {
  const fd = new FormData();
  for (const f of files) {
    fd.append('files', f);
  }
  if (options?.memoryId) fd.append('memoryId', options.memoryId);
  if (options?.tagIds && options.tagIds.length > 0) {
    fd.append('tagIds', JSON.stringify(options.tagIds));
  }
  return studioFetchJson<StudioImportBatchResultDTO>('/api/v1/studio/assets/import', {
    method: 'POST',
    body: fd,
  });
}

export interface UpdateStudioAssetPatch {
  caption?: string;
  focal?: FocalPoint;
  mobileFocal?: FocalPoint | null;
  isFeatured?: boolean;
  galleryRank?: number | null;
  galleryCaption?: string | null;
  tagIds?: string[];
  takenAt?: string | null;
  takenPrecision?: TakenPrecision;
  takenTzOffset?: string | null;
  restoreExifDate?: boolean;
  placeName?: string | null;
  placeRegion?: string | null;
  placeLat?: number | null;
  placeLng?: number | null;
}

export function useUpdateStudioAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ assetId, patch }: { assetId: string; patch: UpdateStudioAssetPatch }) =>
      studioFetchJson<{ ok: true; studioAsset: StudioAssetDTO }>(
        `/api/v1/studio/assets/${encodeURIComponent(assetId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useBatchUpdateStudioAssets() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BatchUpdateAssetsInput) =>
      studioFetchJson<{ ok: true; updatedCount: number; memoryAddedCount: number }>(
        '/api/v1/studio/assets/batch',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useCreateStudioMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMemoryInput) =>
      studioFetchJson<{ ok: true; memoryId: string; slug: string; detail: MemoryDetailDTO | null }>(
        '/api/v1/studio/memories',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export interface UpdateStudioMemoryPatch {
  title?: string;
  shortTitle?: string;
  summary?: string;
  storyMd?: string | null;
  eventType?: EventType;
  coverAssetId?: string | null;
  coverFocal?: FocalPoint | null;
  coverMobileFocal?: FocalPoint | null;
  homeSceneRank?: number | null;
  featuredRank?: number | null;
  isMilestone?: boolean;
  lifeStage?: string | null;
  datePrecision?: DatePrecision;
  dateStart?: string | null;
  dateEnd?: string | null;
  isOngoing?: boolean;
  placeName?: string | null;
  placeRegion?: string | null;
  placeLat?: number | null;
  placeLng?: number | null;
  tagIds?: string[];
}

export function useUpdateStudioMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, patch }: { idOrSlug: string; patch: UpdateStudioMemoryPatch }) =>
      studioFetchJson<{ ok: true; memoryId: string; slug: string; detail: MemoryDetailDTO | null }>(
        `/api/v1/studio/memories/${encodeURIComponent(idOrSlug)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useAddAssetsToMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, assetIds }: { idOrSlug: string; assetIds: string[] }) =>
      studioFetchJson<{ ok: true; added: number; total: number }>(
        `/api/v1/studio/memories/${encodeURIComponent(idOrSlug)}/assets`,
        {
          method: 'POST',
          body: JSON.stringify({ assetIds }),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useUnlinkAssetFromMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, assetId }: { idOrSlug: string; assetId: string }) =>
      studioFetchJson<{ ok: true; removed: boolean; remaining: number }>(
        `/api/v1/studio/memories/${encodeURIComponent(idOrSlug)}/assets/${encodeURIComponent(assetId)}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useReorderMemoryAssets() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, assetIds }: { idOrSlug: string; assetIds: string[] }) =>
      studioFetchJson<{ ok: true; count: number }>(
        `/api/v1/studio/memories/${encodeURIComponent(idOrSlug)}/order`,
        {
          method: 'PUT',
          body: JSON.stringify({ assetIds }),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useUpdateMemoryAssetLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      idOrSlug,
      assetId,
      patch,
    }: {
      idOrSlug: string;
      assetId: string;
      patch: { role?: AssetRole; captionOverride?: string | null };
    }) =>
      studioFetchJson<{ ok: true }>(
        `/api/v1/studio/memories/${encodeURIComponent(idOrSlug)}/assets/${encodeURIComponent(assetId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useCreateStudioTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; category: TagCategory }) =>
      studioFetchJson<StudioTagDTO>('/api/v1/studio/tags', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useUpdateStudioTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tagId, patch }: { tagId: string; patch: { name?: string; category?: TagCategory } }) =>
      studioFetchJson<StudioTagDTO>(`/api/v1/studio/tags/${encodeURIComponent(tagId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useUpdateTagAssetLinks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      tagId,
      addAssetIds,
      removeAssetIds,
    }: {
      tagId: string;
      addAssetIds?: string[];
      removeAssetIds?: string[];
    }) =>
      studioFetchJson<StudioTagDTO>(`/api/v1/studio/tags/${encodeURIComponent(tagId)}/assets`, {
        method: 'POST',
        body: JSON.stringify({ addAssetIds, removeAssetIds }),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

// =========================================================================
// PHASE 08.4.2 CREATIVE CURATION HOOKS
// =========================================================================

export function useStudioHomeCuration(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.homeCuration,
    queryFn: () => studioFetchJson<HomeCurationConfigDTO>('/api/v1/studio/home-curation'),
    enabled,
  });
}

export function useSaveStudioHomeCuration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: HomeCurationConfigDTO) =>
      studioFetchJson<HomeCurationConfigDTO>('/api/v1/studio/home-curation', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useResetStudioHomeCuration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      studioFetchJson<HomeCurationConfigDTO>('/api/v1/studio/home-curation/reset', {
        method: 'POST',
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useStudioGallery(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.gallery,
    queryFn: () => studioFetchJson<StudioGalleryDTO>('/api/v1/studio/gallery'),
    enabled,
  });
}

export function useReorderStudioGallery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assetIds: string[]) =>
      studioFetchJson<{ ok: true; count: number }>('/api/v1/studio/gallery/order', {
        method: 'PUT',
        body: JSON.stringify({ assetIds }),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useResetCinemaAuto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (idOrSlug: string) =>
      studioFetchJson<CinemaFilmDTO>(
        `/api/v1/studio/cinema/memories/${encodeURIComponent(idOrSlug)}/reset`,
        { method: 'POST' },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useStudioAudioLibrary(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.audioLibrary,
    queryFn: () => studioFetchJson<StudioAudioLibraryDTO>('/api/v1/studio/audio'),
    enabled,
  });
}

export function useRestoreThemeFallbackAudio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (theme: CinemaThemeId) =>
      studioFetchJson<StudioAudioLibraryDTO>(
        `/api/v1/studio/audio/slots/${encodeURIComponent(theme)}/restore-fallback`,
        { method: 'POST' },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useStudioLifeArchive(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.lifeArchive,
    queryFn: () => studioFetchJson<StudioLifeArchiveDTO>('/api/v1/studio/life'),
    enabled,
  });
}

export function useCreateLifeStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; periodLabel?: string | null; description?: string }) =>
      studioFetchJson<{ id: string; name: string }>('/api/v1/studio/life/stages', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useUpdateLifeStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      stageId,
      patch,
    }: {
      stageId: string;
      patch: { name?: string; periodLabel?: string | null; description?: string };
    }) =>
      studioFetchJson<{ id: string; name: string }>(
        `/api/v1/studio/life/stages/${encodeURIComponent(stageId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useReorderLifeStages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (stageIds: string[]) =>
      studioFetchJson<{ ok: true; count: number }>('/api/v1/studio/life/stages/order', {
        method: 'PUT',
        body: JSON.stringify({ stageIds }),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

// =========================================================================
// PHASE 08.4.3 ARCHIVE PROTECTION HOOKS
// =========================================================================

export function useStudioTrash(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.trash,
    queryFn: () => studioFetchJson<TrashOverviewDTO>('/api/v1/studio/trash'),
    enabled,
  });
}

export function useFetchDeleteImpact() {
  return useMutation({
    mutationFn: ({ entityType, entityId }: { entityType: TrashEntityType; entityId: string }) =>
      studioFetchJson<TrashImpactDTO>(
        `/api/v1/studio/trash/impact/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`,
      ),
  });
}

export function useSoftDeleteEntity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { entityType: TrashEntityType; entityId: string }) =>
      studioFetchJson<{ ok: true; impact: TrashImpactDTO; deletedAt: string }>(
        '/api/v1/studio/trash/delete',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    onSuccess: (_data, vars) => {
      if (vars.entityType === 'memory') {
        qc.setQueryData<StudioMemorySummaryDTO[]>(studioQueryKeys.memories, (old) =>
          old ? old.filter((m) => m.dbId !== vars.entityId && m.event.slug !== vars.entityId) : old,
        );
        qc.removeQueries({ queryKey: ['archive', 'memory'] });
      }
      invalidateAllData(qc);
    },
  });
}

export function useRestoreTrashItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: Array<{ entityType: TrashEntityType; entityId: string }>) =>
      studioFetchJson<TrashRestoreResultDTO>('/api/v1/studio/trash/restore', {
        method: 'POST',
        body: JSON.stringify({ items }),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useStudioBackups(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.backups,
    queryFn: () => studioFetchJson<BackupsOverviewDTO>('/api/v1/studio/backups'),
    enabled,
  });
}

export function useCreateStudioBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input?: { targetDir?: string }) =>
      studioFetchJson<{ backup: BackupSummaryDTO; verification: BackupVerificationDTO }>(
        '/api/v1/studio/backups',
        {
          method: 'POST',
          body: JSON.stringify(input ?? {}),
        },
      ),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useVerifyStudioBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (backupId: string) =>
      studioFetchJson<BackupVerificationDTO>('/api/v1/studio/backups/verify', {
        method: 'POST',
        body: JSON.stringify({ backupId }),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useRunRestoreDryRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (backupId: string) =>
      studioFetchJson<RestoreDryRunResultDTO>('/api/v1/studio/restore/dry-run', {
        method: 'POST',
        body: JSON.stringify({ backupId }),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useExecuteIsolatedRestore() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { backupId: string; targetDir: string; confirmPhrase: 'RESTORE_ISOLATED' }) =>
      studioFetchJson<IsolatedRestoreResultDTO>('/api/v1/studio/restore/isolated', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useStudioStorageOverview(enabled = true) {
  return useQuery({
    queryKey: studioQueryKeys.storage,
    queryFn: () => studioFetchJson<StorageOverviewDTO>('/api/v1/studio/health/storage'),
    enabled,
  });
}

export function useRunArchiveIntegrityCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      studioFetchJson<IntegrityCheckResultDTO>('/api/v1/studio/health/check', {
        method: 'POST',
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useRebuildStudioDerivatives() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assetIds?: string[]) =>
      studioFetchJson<DerivativeRebuildResultDTO>('/api/v1/studio/health/rebuild-derivatives', {
        method: 'POST',
        body: JSON.stringify(assetIds ? { assetIds } : {}),
      }),
    onSuccess: () => invalidateAllData(qc),
  });
}

export function useStudioSecurityOverview(
  category: AuditLogCategory | 'all' = 'all',
  enabled = true,
) {
  return useQuery({
    queryKey: studioQueryKeys.security(category),
    queryFn: () =>
      studioFetchJson<SecurityOverviewDTO>(
        `/api/v1/studio/security?category=${encodeURIComponent(category)}&limit=100`,
      ),
    enabled,
  });
}
