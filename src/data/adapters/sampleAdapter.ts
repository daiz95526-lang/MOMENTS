import generated from '../media.generated.json';
import generatedPalettes from '../samplePalettes.generated.json';
import {
  EVENT_PRESENTATION,
  HOME_RECENT_ORDER,
  HOME_SCENES,
  SAMPLE_EVENTS,
} from '../events';
import {
  classifyAspectRatio,
  EVENT_TYPE_LABEL,
  eventSortDate,
  eventYear,
  parseCssFocal,
  SORT_LABEL,
} from '../../../shared/format';
import {
  buildGalleryOverview,
  filterGalleryItems,
  resolveAssetWarmth,
} from '../../../shared/gallery';
import { buildPlacesOverview } from '../../../shared/places';
import { runLocalArchiveSearch } from '../../../shared/search';
import { buildTimelineOverview, filterTimelineEvents } from '../../../shared/timeline';
import {
  BUILTIN_CINEMA_TRACKS,
  buildCinemaTimeline,
  createDefaultCinemaConfig,
} from '../../../shared/cinema';
import type {
  ArchiveRepository,
  AuthMeDTO,
  CinemaAudioTrackDTO,
  CinemaConfigDTO,
  CinemaFilmDTO,
  CinemaOverviewDTO,
  CinemaScreeningItemDTO,
  GalleryAssetItemDTO,
  GalleryAssetsQuery,
  GalleryMemoryLinkDTO,
  GalleryOverviewDTO,
  GlobalSearchResultDTO,
  GlobeAssetDTO,
  HomePayloadDTO,
  MediaAssetDTO,
  MediaVariantDTO,
  MemoryDetailDTO,
  MemoryEventDTO,
  MemoryFacetsDTO,
  MemoryQuery,
  PaginatedResult,
  PlaceDTO,
  PlacesOverviewDTO,
  SortKey,
  TimelineEventsQuery,
  TimelineOverviewDTO,
  TimelineOverviewQuery,
  UpdateCinemaConfigInput,
  VariantPurpose,
} from '../../../shared/types';

interface GeneratedMedia {
  id: string;
  width: number;
  height: number;
  variants: { w: number; h: number; src: string }[];
  thumb: string;
  ambientSrc: string;
  lqip: string;
  ambient: number[];
  glow: number[];
  topLuma: number;
  credit: { author: string; license: string; licenseUrl?: string; sourceUrl: string; title?: string };
}

const GEN = generated as unknown as {
  media: Record<string, GeneratedMedia>;
  globe: GlobeAssetDTO | null;
};

const SAMPLE_PALETTES = generatedPalettes as unknown as Record<
  string,
  NonNullable<MediaAssetDTO['ambientPalette']>
>;

function inferSamplePurpose(v: { w: number; src: string }): VariantPurpose {
  if (v.src.endsWith('original.jpg')) return 'original';
  if (v.w <= 480) return 'thumb';
  if (v.w <= 960) return 'preview';
  if (v.w <= 1600) return 'display';
  if (v.w <= 2560) return 'viewer';
  return 'viewer_hd';
}

function buildSampleStore() {
  const mediaById = new Map<string, MediaAssetDTO>();
  const events: MemoryEventDTO[] = [];

  for (const raw of SAMPLE_EVENTS) {
    const validIds = raw.mediaIds.filter((id) => Boolean(GEN.media[id]));
    if (validIds.length === 0) continue;

    const pres = EVENT_PRESENTATION[raw.id];
    const coverFocal = parseCssFocal(pres?.focal);
    const homeSceneIdx = HOME_SCENES.indexOf(raw.id);

    validIds.forEach((id, i) => {
      const g = GEN.media[id];
      const placeOverride = pres?.mediaPlaces?.[i];
      const resolvedPlace = placeOverride === null ? null : placeOverride ?? raw.place ?? null;
      const variants: MediaVariantDTO[] = g.variants.map((v) => ({
        purpose: inferSamplePurpose(v),
        format: v.src.endsWith('.jpg') ? 'jpeg' : 'webp',
        w: v.w,
        h: v.h,
        src: v.src,
      }));
      const webVariants = variants.filter((v) => v.purpose !== 'original');
      const origVariant = variants.find((v) => v.purpose === 'original');

      mediaById.set(id, {
        id,
        eventId: raw.id,
        kind: 'photo',
        width: g.width,
        height: g.height,
        aspectRatio: +(g.width / Math.max(1, g.height)).toFixed(4),
        frameClass: classifyAspectRatio(g.width, g.height),
        variants: webVariants,
        thumb: g.thumb,
        ambientSrc: g.ambientSrc,
        lqip: g.lqip,
        ambient: g.ambient as [number, number, number],
        glow: g.glow as [number, number, number],
        ambientPalette: SAMPLE_PALETTES[id] ?? null,
        topLuma: g.topLuma,
        leftLuma: g.topLuma,
        focal: coverFocal,
        mobileFocal: null,
        takenAt: null,
        takenTzOffset: null,
        takenPrecision: 'unknown',
        place: resolvedPlace,
        caption: pres?.captions[i] ?? '',
        role: i < 5 ? 'highlight' : 'normal',
        isFeatured: Boolean(raw.featured && i === 0),
        galleryRank: raw.featured && i === 0 ? events.length + 1 : null,
        galleryCaption: raw.featured && i === 0 ? pres?.captions[i] ?? null : null,
        tags: raw.tags.slice(0, 3),
        exif: null,
        hasLiveVideo: false,
        hasOriginalAccess: Boolean(origVariant),
        originalUrl: origVariant?.src ?? null,
        credit: {
          author: g.credit.author,
          license: g.credit.license,
          sourceUrl: g.credit.sourceUrl,
        },
        visibility: raw.visibility,
        source: 'sample',
      });
    });

    const coverId = mediaById.has(raw.coverId) ? raw.coverId : validIds[0];
    events.push({
      id: raw.id,
      slug: raw.id,
      title: raw.title,
      shortTitle: raw.shortTitle,
      type: raw.type,
      date: raw.date,
      place: raw.place ?? null,
      summary: raw.summary,
      storyMd: null,
      tags: raw.tags,
      coverId,
      cover: mediaById.get(coverId) ?? null,
      coverFocal,
      mediaCount: validIds.length,
      mediaIds: validIds,
      featured: raw.featured,
      homeSceneRank: homeSceneIdx >= 0 ? homeSceneIdx : null,
      visibility: raw.visibility,
      source: 'sample',
    });
  }

  const eventById = new Map(events.map((e) => [e.id, e]));
  const scenes = HOME_SCENES.map((id) => eventById.get(id)).filter((e): e is MemoryEventDTO => !!e);
  const recent = HOME_RECENT_ORDER.map((id) => eventById.get(id)).filter(
    (e): e is MemoryEventDTO => !!e,
  );
  const firstAvatar = scenes[0]?.cover?.thumb ?? recent[0]?.cover?.thumb ?? null;

  return { events, eventById, mediaById, scenes, recent, firstAvatar };
}

const SAMPLE_STORE = buildSampleStore();

export function getSampleInitialHome(): HomePayloadDTO {
  const lightTableAssets: HomePayloadDTO['lightTableAssets'] = [];
  const seenAssetIds = new Set<string>();
  const seenMemoryIds = new Set<string>();
  const orderedMemories: MemoryEventDTO[] = [];
  for (const ev of [...SAMPLE_STORE.recent, ...SAMPLE_STORE.events]) {
    if (seenMemoryIds.has(ev.id)) continue;
    seenMemoryIds.add(ev.id);
    orderedMemories.push(ev);
  }
  const queues = orderedMemories.map((ev) => ({
    ev,
    ids: ev.mediaIds,
    cursor: 0,
  }));
  let added = true;
  while (lightTableAssets.length < 24 && added) {
    added = false;
    for (const q of queues) {
      if (lightTableAssets.length >= 24) break;
      while (q.cursor < q.ids.length) {
        const mid = q.ids[q.cursor++];
        if (!mid || seenAssetIds.has(mid)) continue;
        const asset = SAMPLE_STORE.mediaById.get(mid);
        if (!asset) continue;
        seenAssetIds.add(mid);
        lightTableAssets.push({
          asset,
          eventId: q.ev.id,
          eventSlug: q.ev.slug,
          eventTitle: q.ev.title,
          date: q.ev.date,
          place: asset.place ?? q.ev.place ?? null,
        });
        added = true;
        break;
      }
    }
  }

  return {
    scenes: SAMPLE_STORE.scenes,
    recent: SAMPLE_STORE.recent,
    lightTableAssets,
    globe: GEN.globe,
    stats: {
      memoryCount: SAMPLE_STORE.events.length,
      assetCount: SAMPLE_STORE.mediaById.size,
    },
    site: {
      accessMode: 'curated_public',
      siteTitle: 'MOMENTS. 此刻',
      siteSubtitle: '一个关于旅行、日常与成长的个人记忆空间。',
      avatarUrl: SAMPLE_STORE.firstAvatar,
    },
  };
}

export function getSampleInitialAuth(): AuthMeDTO {
  return {
    authenticated: true,
    role: 'owner',
    ownerConfigured: true,
    accessMode: 'curated_public',
    siteTitle: 'MOMENTS. 此刻',
    siteSubtitle: '一个关于旅行、日常与成长的个人记忆空间。',
    avatarUrl: SAMPLE_STORE.firstAvatar,
    dataMode: 'sample',
  };
}

export function querySampleMemoriesSync(query: MemoryQuery): PaginatedResult<MemoryEventDTO> {
  const { type = 'all', year = 'all', place = 'all', tag, sort = 'newest' } = query;
  const list = SAMPLE_STORE.events.filter((e) => {
    if (type !== 'all' && e.type !== type) return false;
    if (year !== 'all') {
      const y = eventYear(e.date);
      if (year === 'unknown' ? y !== null : y !== year) return false;
    }
    if (place !== 'all') {
      if (place === 'unknown' ? !!e.place : e.place?.id !== place) return false;
    }
    if (tag && !e.tags.includes(tag)) return false;
    return true;
  });

  const byDate = (a: MemoryEventDTO, b: MemoryEventDTO) => {
    const da = eventSortDate(a.date);
    const db = eventSortDate(b.date);
    if (da === db) return 0;
    if (da === null) return 1;
    if (db === null) return -1;
    return sort === 'oldest' ? da.localeCompare(db) : db.localeCompare(da);
  };

  const sorted = [...list].sort((a, b) =>
    sort === 'most' ? b.mediaCount - a.mediaCount || byDate(a, b) : byDate(a, b),
  );
  return { items: sorted, nextCursor: null, total: sorted.length };
}

export function getSampleFacetsSync(): MemoryFacetsDTO {
  const source = SAMPLE_STORE.events;
  const types = [...new Set(source.map((e) => e.type))];
  const years = [...new Set(source.map((e) => eventYear(e.date)).filter((y): y is string => !!y))]
    .sort()
    .reverse();
  const hasUnknownYear = source.some((e) => eventYear(e.date) === null);
  const places = new Map<string, PlaceDTO>();
  source.forEach((e) => e.place && places.set(e.place.id, e.place));
  const hasUnknownPlace = source.some((e) => !e.place);

  return {
    type: [
      { value: 'all', label: '全部类型' },
      ...types.map((t) => ({ value: t, label: EVENT_TYPE_LABEL[t] })),
    ],
    year: [
      { value: 'all', label: '全部时间' },
      ...years.map((y) => ({ value: y, label: `${y} 年` })),
      ...(hasUnknownYear ? [{ value: 'unknown', label: '日期未知' }] : []),
    ],
    place: [
      { value: 'all', label: '全部地点' },
      ...[...places.values()].map((p) => ({ value: p.id, label: p.name })),
      ...(hasUnknownPlace ? [{ value: 'unknown', label: '地点未记录' }] : []),
    ],
    sort: (Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ value: k, label: SORT_LABEL[k] })),
  };
}

export function getSampleDetailSync(idOrSlug: string): MemoryDetailDTO | null {
  const ev = SAMPLE_STORE.eventById.get(idOrSlug);
  if (!ev) return null;
  const assets = ev.mediaIds
    .map((id) => SAMPLE_STORE.mediaById.get(id))
    .filter((m): m is MediaAssetDTO => !!m);
  return {
    event: ev,
    highlights: assets.slice(0, 5),
    assets,
    nextCursor: null,
    totalAssets: assets.length,
  };
}

function buildSampleGalleryItems(): GalleryAssetItemDTO[] {
  const items: GalleryAssetItemDTO[] = [];
  for (const ev of SAMPLE_STORE.events) {
    const link: GalleryMemoryLinkDTO = {
      id: ev.id,
      slug: ev.slug,
      title: ev.title,
      shortTitle: ev.shortTitle,
      date: ev.date,
      placeName: ev.place?.name ?? null,
      mediaCount: ev.mediaCount,
    };
    for (const id of ev.mediaIds) {
      const asset = SAMPLE_STORE.mediaById.get(id);
      if (!asset) continue;
      items.push({
        asset,
        warmth: resolveAssetWarmth(asset),
        primaryMemory: link,
        linkedMemories: [link],
      });
    }
  }
  return items;
}

const SAMPLE_GALLERY_ITEMS = buildSampleGalleryItems();

export function getSampleGalleryOverviewSync(): GalleryOverviewDTO {
  return buildGalleryOverview(SAMPLE_GALLERY_ITEMS, SAMPLE_STORE.events.length);
}

export function listSampleGalleryAssetsSync(
  query: GalleryAssetsQuery = {},
): PaginatedResult<GalleryAssetItemDTO> {
  const filtered = filterGalleryItems(SAMPLE_GALLERY_ITEMS, query);
  const limit = query.limit ?? 120;
  return {
    items: filtered.slice(0, limit),
    nextCursor: null,
    total: filtered.length,
  };
}

export function getSampleTimelineOverviewSync(
  query: TimelineOverviewQuery = {},
): TimelineOverviewDTO {
  return buildTimelineOverview(SAMPLE_STORE.events, {
    from: query.from,
    to: query.to,
    lifeStage: query.lifeStage,
    milestoneOnly: query.milestoneOnly,
  });
}

export function listSampleTimelineEventsSync(
  query: TimelineEventsQuery,
): PaginatedResult<MemoryEventDTO> {
  const items = filterTimelineEvents(SAMPLE_STORE.events, {
    year: query.year,
    month: query.month,
    undated: query.undated,
    from: query.from,
    to: query.to,
    lifeStage: query.lifeStage,
    milestoneOnly: query.milestoneOnly,
    sort: query.sort ?? 'newest',
  });
  return { items, nextCursor: null, total: items.length };
}

export function getSamplePlacesOverviewSync(): PlacesOverviewDTO {
  return buildPlacesOverview(SAMPLE_STORE.events);
}

export function listSamplePlaceMemoriesSync(
  locationId: string,
): PaginatedResult<MemoryEventDTO> {
  const overview = getSamplePlacesOverviewSync();
  const items =
    locationId === 'unlocated'
      ? overview.unlocated.events
      : overview.locations.find((l) => l.id === locationId)?.events ?? [];
  return { items, nextCursor: null, total: items.length };
}

const sampleCinemaConfigs = new Map<string, CinemaConfigDTO[]>();

function getSampleConfigsForEvent(ev: MemoryEventDTO): CinemaConfigDTO[] {
  const existing = sampleCinemaConfigs.get(ev.id);
  if (existing && existing.length > 0) return existing;
  return [createDefaultCinemaConfig(ev)];
}

export function getSampleCinemaOverviewSync(): CinemaOverviewDTO {
  const items: CinemaScreeningItemDTO[] = SAMPLE_STORE.events.map((ev) => {
    const assets = ev.mediaIds
      .map((id) => SAMPLE_STORE.mediaById.get(id))
      .filter((m): m is MediaAssetDTO => !!m);
    const configs = getSampleConfigsForEvent(ev);
    const activeConfig = configs.find((c) => c.isDefault) ?? configs[0];
    const timeline = buildCinemaTimeline({
      event: ev,
      assets,
      config: activeConfig,
      availableTracks: BUILTIN_CINEMA_TRACKS,
    });
    const previewCovers: MediaAssetDTO[] = [];
    const seenIds = new Set<string>();
    const addPreview = (a: MediaAssetDTO | null | undefined) => {
      if (!a || seenIds.has(a.id) || previewCovers.length >= 3) return;
      seenIds.add(a.id);
      previewCovers.push(a);
    };
    addPreview(ev.cover);
    for (const a of assets) {
      if (a.aspectRatio >= 1.1) addPreview(a);
    }
    for (const a of assets) addPreview(a);

    return {
      event: ev,
      recommended: ev.featured || ev.homeSceneRank !== null,
      activeConfig,
      configs,
      previewCovers,
      durationMs: timeline.totalDurationMs,
      durationByTheme: {
        urban_light: buildCinemaTimeline({
          event: ev,
          assets,
          config: { ...activeConfig, theme: 'urban_light' },
          availableTracks: BUILTIN_CINEMA_TRACKS,
        }).totalDurationMs,
        into_nature: buildCinemaTimeline({
          event: ev,
          assets,
          config: { ...activeConfig, theme: 'into_nature' },
          availableTracks: BUILTIN_CINEMA_TRACKS,
        }).totalDurationMs,
        everyday_moments: buildCinemaTimeline({
          event: ev,
          assets,
          config: { ...activeConfig, theme: 'everyday_moments' },
          availableTracks: BUILTIN_CINEMA_TRACKS,
        }).totalDurationMs,
      },
      sceneCount: timeline.scenes.length,
      highlightCount: timeline.highlightCount,
      resolvedTheme: timeline.theme,
      resolvedTrackTitle: timeline.track?.title ?? null,
    };
  });

  const totalPhotos = items.reduce((sum, it) => sum + it.event.mediaCount, 0);
  const totalDurationMs = items.reduce((sum, it) => sum + it.durationMs, 0);

  return {
    featured: items[0] ?? null,
    items,
    tracks: BUILTIN_CINEMA_TRACKS,
    stats: {
      totalFilms: items.length,
      totalPhotos,
      totalDurationMs,
    },
  };
}

export function getSampleCinemaFilmSync(
  idOrSlug: string,
  presetKey?: string,
): CinemaFilmDTO | null {
  const detail = getSampleDetailSync(idOrSlug);
  if (!detail) return null;
  const configs = getSampleConfigsForEvent(detail.event);
  const activeConfig =
    (presetKey ? configs.find((c) => c.presetKey === presetKey) : undefined) ??
    configs.find((c) => c.isDefault) ??
    configs[0];
  return {
    event: detail.event,
    assets: detail.assets,
    activeConfig,
    configs,
    tracks: BUILTIN_CINEMA_TRACKS,
  };
}

/**
 * Sample-mode adapter (Phase 06 offline demonstration dataset).
 * Strictly isolated from `ApiArchiveAdapter`: never used as a fallback in `api` mode.
 */
export class SampleArchiveAdapter implements ArchiveRepository {
  readonly mode = 'sample' as const;

  async getAuthMe(): Promise<AuthMeDTO> {
    return getSampleInitialAuth();
  }

  async setupOwner(): Promise<AuthMeDTO> {
    return getSampleInitialAuth();
  }

  async login(): Promise<AuthMeDTO> {
    return getSampleInitialAuth();
  }

  async logout(): Promise<void> {
    // No-op in offline sample mode
  }

  async getHomePayload(): Promise<HomePayloadDTO> {
    return getSampleInitialHome();
  }

  async listMemories(query: MemoryQuery): Promise<PaginatedResult<MemoryEventDTO>> {
    return querySampleMemoriesSync(query);
  }

  async getMemoryFacets(): Promise<MemoryFacetsDTO> {
    return getSampleFacetsSync();
  }

  async getMemoryDetail(idOrSlug: string): Promise<MemoryDetailDTO | null> {
    return getSampleDetailSync(idOrSlug);
  }

  async listMemoryAssets(idOrSlug: string): Promise<PaginatedResult<MediaAssetDTO>> {
    const detail = getSampleDetailSync(idOrSlug);
    if (!detail) return { items: [], nextCursor: null, total: 0 };
    return { items: detail.assets, nextCursor: null, total: detail.totalAssets };
  }

  async getGalleryOverview(): Promise<GalleryOverviewDTO> {
    return getSampleGalleryOverviewSync();
  }

  async listGalleryAssets(query: GalleryAssetsQuery = {}): Promise<PaginatedResult<GalleryAssetItemDTO>> {
    return listSampleGalleryAssetsSync(query);
  }

  async getTimelineOverview(query?: TimelineOverviewQuery): Promise<TimelineOverviewDTO> {
    return getSampleTimelineOverviewSync(query);
  }

  async listTimelineEvents(query: TimelineEventsQuery): Promise<PaginatedResult<MemoryEventDTO>> {
    return listSampleTimelineEventsSync(query);
  }

  async getPlacesOverview(): Promise<PlacesOverviewDTO> {
    return getSamplePlacesOverviewSync();
  }

  async listPlaceMemories(locationId: string): Promise<PaginatedResult<MemoryEventDTO>> {
    return listSamplePlaceMemoriesSync(locationId);
  }

  async getCinemaOverview(): Promise<CinemaOverviewDTO> {
    return getSampleCinemaOverviewSync();
  }

  async getCinemaFilm(idOrSlug: string, presetKey?: string): Promise<CinemaFilmDTO | null> {
    return getSampleCinemaFilmSync(idOrSlug, presetKey);
  }

  async saveCinemaConfig(idOrSlug: string, input: UpdateCinemaConfigInput): Promise<CinemaFilmDTO> {
    const detail = getSampleDetailSync(idOrSlug);
    if (!detail) throw new Error('MEMORY_NOT_FOUND');
    const existing = [...getSampleConfigsForEvent(detail.event)];
    const key = input.presetKey?.trim() || 'default';
    const idx = existing.findIndex((c) => c.presetKey === key);
    const base = idx >= 0 ? existing[idx] : createDefaultCinemaConfig(detail.event);
    const updated: CinemaConfigDTO = {
      ...base,
      presetKey: key,
      presetLabel: input.presetLabel?.trim() || base.presetLabel,
      titleOverride: input.titleOverride !== undefined ? input.titleOverride : base.titleOverride,
      openingText: input.openingText !== undefined ? input.openingText : base.openingText,
      endingText: input.endingText !== undefined ? input.endingText : base.endingText,
      theme: input.theme ?? base.theme,
      pace: input.pace ?? base.pace,
      musicTrackId: input.musicTrackId !== undefined ? input.musicTrackId : base.musicTrackId,
      chapters: input.chapters ?? base.chapters,
      assetOrder: input.assetOrder !== undefined ? input.assetOrder : base.assetOrder,
      highlightIds: input.highlightIds !== undefined ? input.highlightIds : base.highlightIds,
      isDefault: input.makeDefault ? true : base.isDefault,
      updatedAt: new Date().toISOString(),
    };
    const nextList = input.makeDefault
      ? existing.map((c) => ({ ...c, isDefault: false }))
      : existing;
    if (idx >= 0) nextList[idx] = updated;
    else nextList.push(updated);
    sampleCinemaConfigs.set(detail.event.id, nextList);
    return getSampleCinemaFilmSync(idOrSlug, key)!;
  }

  async deleteCinemaPreset(idOrSlug: string, presetKey: string): Promise<CinemaFilmDTO> {
    const detail = getSampleDetailSync(idOrSlug);
    if (!detail) throw new Error('MEMORY_NOT_FOUND');
    const filtered = getSampleConfigsForEvent(detail.event).filter((c) => c.presetKey !== presetKey);
    if (filtered.length > 0 && !filtered.some((c) => c.isDefault)) {
      filtered[0] = { ...filtered[0], isDefault: true };
    }
    sampleCinemaConfigs.set(detail.event.id, filtered);
    return getSampleCinemaFilmSync(idOrSlug)!;
  }

  async uploadCinemaAudio(): Promise<CinemaAudioTrackDTO> {
    throw new Error('示意模式不支持上传本地私有音频，请连接正式档案服务使用。');
  }

  async updateCinemaAudio(): Promise<CinemaAudioTrackDTO> {
    throw new Error('示意模式不支持修改本地私有音频绑定。');
  }

  async deleteCinemaAudio(): Promise<void> {
    // No-op in sample mode
  }

  async searchArchive(query: string, limit = 8): Promise<GlobalSearchResultDTO> {
    return searchSampleArchiveSync(query, limit);
  }
}

export function searchSampleArchiveSync(query: string, limit = 8): GlobalSearchResultDTO {
  return runLocalArchiveSearch(
    {
      memories: SAMPLE_STORE.events,
      galleryItems: SAMPLE_GALLERY_ITEMS,
      lifeStages: [],
    },
    query,
    limit,
  );
}
