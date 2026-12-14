import {
  authMeSchema,
  cinemaAudioTrackSchema,
  cinemaFilmSchema,
  cinemaOverviewSchema,
  galleryOverviewSchema,
  globalSearchResultSchema,
  homePayloadSchema,
  memoryDetailSchema,
  memoryFacetsSchema,
  paginatedAssetsSchema,
  paginatedGalleryAssetsSchema,
  paginatedMemoriesSchema,
  placesOverviewSchema,
  timelineOverviewSchema,
} from '../../../shared/schemas';
import type {
  ApiErrorEnvelope,
  ArchiveRepository,
  AuthMeDTO,
  CinemaAudioAnalysisDTO,
  CinemaAudioTrackDTO,
  CinemaFilmDTO,
  CinemaOverviewDTO,
  CinemaThemeId,
  GalleryAssetItemDTO,
  GalleryAssetsQuery,
  GalleryOverviewDTO,
  GlobalSearchResultDTO,
  HomePayloadDTO,
  MediaAssetDTO,
  MemoryDetailDTO,
  MemoryEventDTO,
  MemoryFacetsDTO,
  MemoryQuery,
  PaginatedResult,
  PlacesOverviewDTO,
  TimelineEventsQuery,
  TimelineOverviewDTO,
  TimelineOverviewQuery,
  UpdateCinemaConfigInput,
} from '../../../shared/types';

import { sessionLifecycle, SessionRevokedError } from '../../auth/sessionLifecycle';
import {
  ArchiveApiError,
  observePaletteVersionHeader,
  onPaletteVersionChanged,
} from './apiEvents';

export { ArchiveApiError, onPaletteVersionChanged };

function isAuthEndpoint(url: string): boolean {
  return url.includes('/api/v1/auth/');
}

function combineSignals(primary: AbortSignal, secondary?: AbortSignal | null): AbortSignal {
  if (!secondary) return primary;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([primary, secondary]);
  }
  return primary;
}

async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  validator?: { parse: (v: unknown) => T },
): Promise<T> {
  const trackSession = !isAuthEndpoint(url);
  const reqCtx = trackSession ? sessionLifecycle.getRequestContext() : null;

  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    signal: reqCtx ? combineSignals(reqCtx.signal, init.signal) : init.signal,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (reqCtx && !sessionLifecycle.isEpochCurrent(reqCtx.epoch)) {
    throw new SessionRevokedError();
  }

  observePaletteVersionHeader(res);

  if (!res.ok) {
    let code = 'HTTP_ERROR';
    let message = `请求失败（HTTP ${res.status}）`;
    try {
      const errBody = (await res.json()) as Partial<ApiErrorEnvelope>;
      if (errBody?.error?.code) code = errBody.error.code;
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {}
    if (trackSession && res.status === 401) {
      sessionLifecycle.onApiUnauthorized(reqCtx?.epoch);
    }
    throw new ArchiveApiError(res.status, code, message);
  }

  const data: unknown = await res.json();
  if (reqCtx && !sessionLifecycle.isEpochCurrent(reqCtx.epoch)) {
    throw new SessionRevokedError();
  }
  return validator ? validator.parse(data) : (data as T);
}

/**
 * Production API adapter backed by Hono + SQLite.
 * Never falls back to sample data on 401/403 or network error (Constraint B).
 */
export class ApiArchiveAdapter implements ArchiveRepository {
  readonly mode = 'api' as const;
  private readonly baseUrl: string;

  constructor(baseUrl = '') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async getAuthMe(): Promise<AuthMeDTO> {
    return fetchJson(`${this.baseUrl}/api/v1/auth/me`, { cache: 'no-store' }, authMeSchema);
  }

  async setupOwner(password: string, displayName?: string): Promise<AuthMeDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/auth/setup`,
      {
        method: 'POST',
        body: JSON.stringify({ password, displayName }),
      },
      authMeSchema,
    );
  }

  async login(password: string): Promise<AuthMeDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/auth/login`,
      {
        method: 'POST',
        body: JSON.stringify({ password }),
      },
      authMeSchema,
    );
  }

  async logout(): Promise<void> {
    await fetchJson(`${this.baseUrl}/api/v1/auth/logout`, { method: 'POST' });
  }

  async getHomePayload(): Promise<HomePayloadDTO> {
    return fetchJson(`${this.baseUrl}/api/v1/home`, { cache: 'no-store' }, homePayloadSchema);
  }

  async listMemories(query: MemoryQuery): Promise<PaginatedResult<MemoryEventDTO>> {
    const params = new URLSearchParams();
    if (query.type && query.type !== 'all') params.set('type', query.type);
    if (query.year && query.year !== 'all') params.set('year', query.year);
    if (query.place && query.place !== 'all') params.set('place', query.place);
    if (query.tag) params.set('tag', query.tag);
    if (query.sort) params.set('sort', query.sort);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return fetchJson(
      `${this.baseUrl}/api/v1/memories${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' },
      paginatedMemoriesSchema,
    );
  }

  async getMemoryFacets(): Promise<MemoryFacetsDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/memories/facets`,
      { cache: 'no-store' },
      memoryFacetsSchema,
    );
  }

  async getMemoryDetail(idOrSlug: string): Promise<MemoryDetailDTO | null> {
    try {
      return await fetchJson(
        `${this.baseUrl}/api/v1/memories/${encodeURIComponent(idOrSlug)}`,
        { cache: 'no-store' },
        memoryDetailSchema,
      );
    } catch (err) {
      if (err instanceof ArchiveApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  async listMemoryAssets(
    idOrSlug: string,
    cursor?: string,
    limit?: number,
  ): Promise<PaginatedResult<MediaAssetDTO>> {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (limit) params.set('limit', String(limit));
    const qs = params.toString();
    return fetchJson(
      `${this.baseUrl}/api/v1/memories/${encodeURIComponent(idOrSlug)}/assets${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' },
      paginatedAssetsSchema,
    );
  }

  async getGalleryOverview(): Promise<GalleryOverviewDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/gallery/overview`,
      { cache: 'no-store' },
      galleryOverviewSchema,
    );
  }

  async listGalleryAssets(query: GalleryAssetsQuery = {}): Promise<PaginatedResult<GalleryAssetItemDTO>> {
    const params = new URLSearchParams();
    if (query.featured) params.set('featured', 'true');
    if (query.tag && query.tag !== 'all') params.set('tag', query.tag);
    if (query.frame && query.frame !== 'all') params.set('frame', query.frame);
    if (query.warmth && query.warmth !== 'all') params.set('warmth', query.warmth);
    if (query.memoryId) params.set('memoryId', query.memoryId);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return fetchJson(
      `${this.baseUrl}/api/v1/gallery/assets${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' },
      paginatedGalleryAssetsSchema,
    );
  }

  async getTimelineOverview(query: TimelineOverviewQuery = {}): Promise<TimelineOverviewDTO> {
    const params = new URLSearchParams();
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    if (query.lifeStage && query.lifeStage !== 'all') params.set('lifeStage', query.lifeStage);
    if (query.milestoneOnly) params.set('milestoneOnly', 'true');
    const qs = params.toString();
    return fetchJson(
      `${this.baseUrl}/api/v1/timeline/overview${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' },
      timelineOverviewSchema,
    );
  }

  async listTimelineEvents(query: TimelineEventsQuery): Promise<PaginatedResult<MemoryEventDTO>> {
    const params = new URLSearchParams();
    if (query.year !== undefined) params.set('year', String(query.year));
    if (query.month !== undefined) params.set('month', String(query.month));
    if (query.undated) params.set('undated', 'true');
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    if (query.lifeStage && query.lifeStage !== 'all') params.set('lifeStage', query.lifeStage);
    if (query.milestoneOnly) params.set('milestoneOnly', 'true');
    if (query.sort) params.set('sort', query.sort);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return fetchJson(
      `${this.baseUrl}/api/v1/timeline/events${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' },
      paginatedMemoriesSchema,
    );
  }

  async getPlacesOverview(): Promise<PlacesOverviewDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/places/overview`,
      { cache: 'no-store' },
      placesOverviewSchema,
    );
  }

  async listPlaceMemories(
    locationId: string,
    cursor?: string,
    limit?: number,
  ): Promise<PaginatedResult<MemoryEventDTO>> {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (limit) params.set('limit', String(limit));
    const qs = params.toString();
    return fetchJson(
      `${this.baseUrl}/api/v1/places/${encodeURIComponent(locationId)}/memories${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' },
      paginatedMemoriesSchema,
    );
  }

  async getCinemaOverview(): Promise<CinemaOverviewDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/cinema/overview`,
      { cache: 'no-store' },
      cinemaOverviewSchema,
    );
  }

  async getCinemaFilm(idOrSlug: string, presetKey?: string): Promise<CinemaFilmDTO | null> {
    try {
      const qs = presetKey ? `?preset=${encodeURIComponent(presetKey)}` : '';
      return await fetchJson(
        `${this.baseUrl}/api/v1/cinema/memories/${encodeURIComponent(idOrSlug)}${qs}`,
        { cache: 'no-store' },
        cinemaFilmSchema,
      );
    } catch (err) {
      if (err instanceof ArchiveApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  async saveCinemaConfig(idOrSlug: string, input: UpdateCinemaConfigInput): Promise<CinemaFilmDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/studio/cinema/memories/${encodeURIComponent(idOrSlug)}`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      },
      cinemaFilmSchema,
    );
  }

  async deleteCinemaPreset(idOrSlug: string, presetKey: string): Promise<CinemaFilmDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/studio/cinema/memories/${encodeURIComponent(idOrSlug)}/${encodeURIComponent(presetKey)}`,
      { method: 'DELETE' },
      cinemaFilmSchema,
    );
  }

  async uploadCinemaAudio(
    file: File,
    options?: {
      title?: string;
      artist?: string;
      boundTheme?: CinemaThemeId | null;
      durationMs?: number | null;
      analysis?: CinemaAudioAnalysisDTO | null;
    },
  ): Promise<CinemaAudioTrackDTO> {
    const fd = new FormData();
    fd.append('file', file);
    if (options?.title?.trim()) fd.append('title', options.title.trim());
    if (options?.artist?.trim()) fd.append('artist', options.artist.trim());
    if (options?.boundTheme) fd.append('boundTheme', options.boundTheme);
    if (options?.durationMs && options.durationMs > 0) {
      fd.append('durationMs', String(Math.round(options.durationMs)));
    }
    if (options?.analysis) {
      fd.append('analysis', JSON.stringify(options.analysis));
    }

    const reqCtx = sessionLifecycle.getRequestContext();
    const res = await fetch(`${this.baseUrl}/api/v1/studio/cinema/audio`, {
      method: 'POST',
      credentials: 'include',
      signal: reqCtx.signal,
      headers: { Accept: 'application/json' },
      body: fd,
    });
    if (!sessionLifecycle.isEpochCurrent(reqCtx.epoch)) {
      throw new SessionRevokedError();
    }
    if (!res.ok) {
      let code = 'HTTP_ERROR';
      let message = `音频上传失败（HTTP ${res.status}）`;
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
    const data: unknown = await res.json();
    if (!sessionLifecycle.isEpochCurrent(reqCtx.epoch)) {
      throw new SessionRevokedError();
    }
    return cinemaAudioTrackSchema.parse(data);
  }

  async updateCinemaAudio(
    trackId: string,
    patch: { title?: string; artist?: string; boundTheme?: CinemaThemeId | null },
  ): Promise<CinemaAudioTrackDTO> {
    return fetchJson(
      `${this.baseUrl}/api/v1/studio/cinema/audio/${encodeURIComponent(trackId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
      cinemaAudioTrackSchema,
    );
  }

  async deleteCinemaAudio(trackId: string): Promise<void> {
    await fetchJson(`${this.baseUrl}/api/v1/studio/cinema/audio/${encodeURIComponent(trackId)}`, {
      method: 'DELETE',
    });
  }

  async searchArchive(query: string, limit = 8): Promise<GlobalSearchResultDTO> {
    const params = new URLSearchParams();
    params.set('q', query);
    params.set('limit', String(limit));
    return fetchJson(
      `${this.baseUrl}/api/v1/search?${params.toString()}`,
      { cache: 'no-store' },
      globalSearchResultSchema,
    );
  }
}
