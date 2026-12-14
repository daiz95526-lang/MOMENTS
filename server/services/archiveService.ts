import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { DbContext } from '../db';
import { schema } from '../db';
import type { RequestActor } from '../auth/service';
import {
  canReadAsset,
  canReadMemory,
  canReadOriginal,
  canReadPersistedLifeStageMetadata,
  isOwnerActor,
} from '../auth/permissions';
import { resolveAmbientPalette } from '../../shared/ambient';
import { EVENT_TYPE_LABEL, SORT_LABEL, eventSortDate, eventYear } from '../../shared/format';
import { buildDerivativeUrl, buildOriginalUrl, DERIVATIVE_CACHE_POLICY_REV } from '../../shared/mediaUrls';
import { extractAmbientPaletteFromFile } from '../media/processor';
import type { StorageDriver } from '../media/storage';
import { buildGalleryOverview, filterGalleryItems, resolveAssetWarmth } from '../../shared/gallery';
import { buildPlacesOverview, resolvePlaceGeo } from '../../shared/places';
import { buildTimelineOverview, filterTimelineEvents } from '../../shared/timeline';
import { runLocalArchiveSearch } from '../../shared/search';
import { recommendCoverAsset, scoreCoverCandidate } from './curationService';
import type {
  AmbientPaletteDTO,
  AssetRole,
  CoordSource,
  EventDate,
  EventType,
  ExifSummaryDTO,
  FrameClass,
  GalleryAssetItemDTO,
  GalleryAssetsQuery,
  GalleryMemoryLinkDTO,
  GalleryOverviewDTO,
  GeoPrecision,
  GlobalSearchResultDTO,
  GlobeAssetDTO,
  HomeCurationConfigDTO,
  HomePayloadDTO,
  MediaAssetDTO,
  MediaCreditDTO,
  MediaKind,
  MediaVariantDTO,
  MemoryDetailDTO,
  MemoryEventDTO,
  MemoryFacetsDTO,
  MemoryQuery,
  PaginatedResult,
  PlaceDTO,
  PlacesOverviewDTO,
  SiteAccessMode,
  SiteConfigSummaryDTO,
  SortKey,
  SourceOrigin,
  TakenPrecision,
  TakenSource,
  TimelineEventsQuery,
  TimelineOverviewDTO,
  TimelineOverviewQuery,
  VariantPurpose,
  Visibility,
} from '../../shared/types';

const VARIANT_ORDER: Record<string, number> = {
  thumb: 0,
  preview: 1,
  display: 2,
  viewer: 3,
  viewer_hd: 4,
};

// Re-export the unified media URL contract for backward compatibility with existing callers/tests.
export { DERIVATIVE_CACHE_POLICY_REV, buildDerivativeUrl };

/**
 * Read-only in-memory cache of derived multi-color palettes for legacy assets whose
 * `ambient_palette_json` is still NULL in SQLite. Never writes to the database or files.
 *
 * Track E (Phase 08.5-R2): Derived palettes are staged off-cache during cold start and
 * committed atomically upon completion with a monotonic `runtimeAmbientPaletteVersion`,
 * preventing partial mid-warm warmth drift and allowing clients to invalidate stale
 * gallery query caches cleanly once runtime derivation settles.
 */
const runtimeAmbientPaletteCache = new Map<string, AmbientPaletteDTO>();
let runtimeAmbientPaletteVersion = 0;

export function getRuntimeAmbientPaletteVersion(): number {
  return runtimeAmbientPaletteVersion;
}

/**
 * Safely derives genuine multi-color palettes in memory from existing local derivatives
 * (`thumb` or `ambient` WebP) for legacy photos with NULL `ambient_palette_json`.
 * 100% read-only: zero DB writes, zero original file reads, zero external network calls.
 */
export async function warmRuntimeAmbientPalettes(
  dbCtx: DbContext,
  storage: StorageDriver,
): Promise<{ totalMissing: number; derived: number; fallback: number }> {
  const missingAssets = dbCtx.db
    .select({
      id: schema.mediaAssets.id,
      ambientPaletteJson: schema.mediaAssets.ambientPaletteJson,
    })
    .from(schema.mediaAssets)
    .all()
    .filter((a) => !a.ambientPaletteJson || a.ambientPaletteJson.trim().length <= 2);

  if (missingAssets.length === 0) {
    return { totalMissing: 0, derived: 0, fallback: 0 };
  }

  const allVariants = dbCtx.db.select().from(schema.mediaVariants).all();
  const bestVariantByAsset = new Map<string, string>();
  for (const v of allVariants) {
    if (v.purpose === 'thumb') {
      bestVariantByAsset.set(v.assetId, v.storageKey);
    } else if (v.purpose === 'ambient' && !bestVariantByAsset.has(v.assetId)) {
      bestVariantByAsset.set(v.assetId, v.storageKey);
    }
  }

  const staged = new Map<string, AmbientPaletteDTO>();
  let derived = 0;
  let fallback = 0;
  for (const asset of missingAssets) {
    if (runtimeAmbientPaletteCache.has(asset.id)) {
      derived++;
      continue;
    }
    const key = bestVariantByAsset.get(asset.id);
    if (!key) {
      fallback++;
      continue;
    }
    try {
      const fullPath = storage.resolveSafePath(key);
      if (!fs.existsSync(fullPath)) {
        fallback++;
        continue;
      }
      const pal = await extractAmbientPaletteFromFile(fullPath);
      if (pal) {
        staged.set(asset.id, pal);
        derived++;
      } else {
        fallback++;
      }
    } catch {
      fallback++;
    }
  }

  if (staged.size > 0) {
    for (const [id, pal] of staged.entries()) {
      runtimeAmbientPaletteCache.set(id, pal);
    }
    runtimeAmbientPaletteVersion += 1;
  }

  return { totalMissing: missingAssets.length, derived, fallback };
}

export function clearRuntimeAmbientPaletteCache() {
  runtimeAmbientPaletteCache.clear();
  runtimeAmbientPaletteVersion = 0;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getSiteConfigRow(dbCtx: DbContext) {
  const [cfg] = dbCtx.db.select().from(schema.siteConfig).all();
  return (
    cfg ?? {
      id: 1,
      accessMode: 'private_only',
      siteTitle: 'MOMENTS. 此刻',
      siteSubtitle: '一个关于旅行、日常与成长的个人记忆空间。',
      ownerAvatarAssetId: null,
      defaultVisibility: 'private',
      homeCurationJson: null,
      updatedAt: new Date().toISOString(),
    }
  );
}

export function createDefaultHomeCuration(siteSubtitle?: string): HomeCurationConfigDTO {
  return {
    isCustom: false,
    heroEyebrow: 'MOMENTS',
    heroTitle: '生活，仍在继续。',
    heroSubtitle: siteSubtitle?.trim() || '一个关于旅行、日常与成长的个人记忆空间。',
    narrativeEyebrow: 'MEMORIES IN MOTION',
    narrativeTitle: '一段段正在展开的生活片段',
    recentEnabled: true,
    recentTitle: '最近的记忆',
    recentDesc: '刚刚记录的生活片段',
    rediscoverEnabled: true,
    rediscoverTitle: '重新发现过去',
    rediscoverDesc: '在时间与地点之间，找回那些值得回味的瞬间。',
    scenes: [],
    stageMemoryIds: [],
    recentMemoryIds: [],
  };
}

export function getHomeCurationConfig(dbCtx: DbContext): HomeCurationConfigDTO {
  const cfg = getSiteConfigRow(dbCtx);
  const defaults = createDefaultHomeCuration(cfg.siteSubtitle);
  const raw = safeJsonParse<Partial<HomeCurationConfigDTO> | null>(cfg.homeCurationJson, null);
  if (!raw) return defaults;
  return {
    ...defaults,
    ...raw,
    isCustom: true,
    heroSubtitle: raw.heroSubtitle ?? defaults.heroSubtitle,
    scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
    stageMemoryIds: Array.isArray(raw.stageMemoryIds) ? raw.stageMemoryIds : [],
    recentMemoryIds: Array.isArray(raw.recentMemoryIds) ? raw.recentMemoryIds : [],
  };
}

/**
 * Loads ALL memory rows referenced by an asset in `memory_assets` (including soft-deleted
 * memories!). Retaining soft-deleted memories in `linkedMemories` is an essential security
 * invariant: moving a private (or public) memory to trash must NEVER make its linked assets
 * appear as standalone (`linkedMemories.length === 0`) public photos.
 */
export function loadAssetActualLinkedMemories(
  dbCtx: DbContext,
  assetId: string,
): Array<typeof schema.memories.$inferSelect> {
  const links = dbCtx.db
    .select()
    .from(schema.memoryAssets)
    .where(eq(schema.memoryAssets.assetId, assetId))
    .all();
  return links
    .map((lk) => dbCtx.db.select().from(schema.memories).where(eq(schema.memories.id, lk.memoryId)).all()[0])
    .filter((m): m is typeof schema.memories.$inferSelect => !!m);
}

/**
 * Single authoritative per-request visibility & safe projection scope (Phase 08.5-R2).
 *
 * Security invariants enforced structurally:
 * 1. Content references (home scene cover overrides, memory covers, cinema chapters, etc.)
 *    can NEVER elevate access permissions of the referenced object.
 * 2. Every asset authorization decision evaluates `canReadAsset` strictly against the asset's
 *    REAL `memory_assets` associations (including soft-deleted memories) and the current actor.
 * 3. `toAuthorizedAssetDTO` refuses to serialize any asset outside `visibleAssetIds` and always
 *    binds real associations so nested objects, LQIP bytes, captions, IDs, variants, and
 *    original-access flags remain strictly within the authorized scope.
 */
export interface ArchiveVisibilityScope {
  actor: RequestActor;
  siteMode: SiteAccessMode;
  isOwner: boolean;
  allMemories: Array<typeof schema.memories.$inferSelect>;
  allAssets: Array<typeof schema.mediaAssets.$inferSelect>;
  allLinks: Array<typeof schema.memoryAssets.$inferSelect>;
  memoryById: Map<string, typeof schema.memories.$inferSelect>;
  assetById: Map<string, typeof schema.mediaAssets.$inferSelect>;
  linksByMemory: Map<string, Array<typeof schema.memoryAssets.$inferSelect>>;
  actualLinkedMemoriesByAsset: Map<string, Array<typeof schema.memories.$inferSelect>>;
  visibleMemoryIds: Set<string>;
  visibleAssetIds: Set<string>;
  maps: ReturnType<typeof loadAssetContextMaps>;
  canReadMemoryRow: (mem: { id: string } | null | undefined) => boolean;
  canReadAssetRow: (asset: { id: string } | null | undefined) => boolean;
  getActualLinkedMemories: (assetId: string) => Array<typeof schema.memories.$inferSelect>;
  getVisibleLinkedMemories: (assetId: string) => Array<typeof schema.memories.$inferSelect>;
  toAuthorizedAssetDTO: (
    asset: typeof schema.mediaAssets.$inferSelect | null | undefined,
    opts: {
      eventId?: string;
      role?: AssetRole;
      captionOverride?: string | null;
    },
  ) => MediaAssetDTO | null;
}

export function buildArchiveVisibilityScope(dbCtx: DbContext, actor: RequestActor): ArchiveVisibilityScope {
  const cfg = getSiteConfigRow(dbCtx);
  const siteMode = cfg.accessMode as SiteAccessMode;
  const isOwner = isOwnerActor(actor);
  const maps = loadAssetContextMaps(dbCtx);

  const allMemories = dbCtx.db.select().from(schema.memories).all();
  const memoryById = new Map(allMemories.map((m) => [m.id, m]));

  const allAssets = dbCtx.db.select().from(schema.mediaAssets).all();
  const assetById = new Map(allAssets.map((a) => [a.id, a]));

  const allLinks = dbCtx.db.select().from(schema.memoryAssets).all();
  const linksByMemory = new Map<string, Array<typeof schema.memoryAssets.$inferSelect>>();
  const actualLinkedMemoriesByAsset = new Map<string, Array<typeof schema.memories.$inferSelect>>();

  for (const lk of allLinks) {
    const mLinks = linksByMemory.get(lk.memoryId) ?? [];
    mLinks.push(lk);
    linksByMemory.set(lk.memoryId, mLinks);

    const mem = memoryById.get(lk.memoryId);
    if (mem) {
      const aMems = actualLinkedMemoriesByAsset.get(lk.assetId) ?? [];
      aMems.push(mem);
      actualLinkedMemoriesByAsset.set(lk.assetId, aMems);
    }
  }

  const visibleMemoryIds = new Set<string>();
  const visibleMemoryKeys = new Set<string>();
  for (const mem of allMemories) {
    if (canReadMemory(actor, siteMode, mem)) {
      visibleMemoryIds.add(mem.id);
      visibleMemoryKeys.add(mem.id);
      if (mem.slug) visibleMemoryKeys.add(mem.slug);
    }
  }

  const visibleAssetIds = new Set<string>();
  for (const asset of allAssets) {
    const actualLinked = actualLinkedMemoriesByAsset.get(asset.id) ?? [];
    if (canReadAsset(actor, siteMode, asset, actualLinked)) {
      visibleAssetIds.add(asset.id);
    }
  }

  const canReadMemoryRow = (mem: { id: string } | null | undefined): boolean =>
    Boolean(mem && visibleMemoryIds.has(mem.id));

  const canReadAssetRow = (asset: { id: string } | null | undefined): boolean =>
    Boolean(asset && visibleAssetIds.has(asset.id));

  const getActualLinkedMemories = (assetId: string): Array<typeof schema.memories.$inferSelect> =>
    actualLinkedMemoriesByAsset.get(assetId) ?? [];

  const getVisibleLinkedMemories = (assetId: string): Array<typeof schema.memories.$inferSelect> =>
    getActualLinkedMemories(assetId).filter((m) => visibleMemoryIds.has(m.id));

  const toAuthorizedAssetDTO: ArchiveVisibilityScope['toAuthorizedAssetDTO'] = (asset, opts) => {
    if (!asset || !visibleAssetIds.has(asset.id)) return null;
    const actualLinked = getActualLinkedMemories(asset.id);
    const visibleLinked = actualLinked.filter((m) => visibleMemoryIds.has(m.id));
    const safeEventId =
      opts.eventId && visibleMemoryKeys.has(opts.eventId)
        ? opts.eventId
        : (visibleLinked[0]?.slug ?? visibleLinked[0]?.id ?? '');

    return toAssetDTO(asset, {
      eventId: safeEventId,
      role: opts.role,
      captionOverride: opts.captionOverride,
      actor,
      siteMode,
      linkedMemories: actualLinked,
      ...maps,
    });
  };

  return {
    actor,
    siteMode,
    isOwner,
    allMemories,
    allAssets,
    allLinks,
    memoryById,
    assetById,
    linksByMemory,
    actualLinkedMemoriesByAsset,
    visibleMemoryIds,
    visibleAssetIds,
    maps,
    canReadMemoryRow,
    canReadAssetRow,
    getActualLinkedMemories,
    getVisibleLinkedMemories,
    toAuthorizedAssetDTO,
  };
}

export function getSiteConfigSummary(dbCtx: DbContext, actor: RequestActor): SiteConfigSummaryDTO {
  const cfg = getSiteConfigRow(dbCtx);
  let avatarUrl: string | null = null;
  if (cfg.ownerAvatarAssetId) {
    const [asset] = dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.id, cfg.ownerAvatarAssetId))
      .all();
    const avatarLinkedMemories = asset ? loadAssetActualLinkedMemories(dbCtx, asset.id) : [];
    if (asset && canReadAsset(actor, cfg.accessMode as SiteAccessMode, asset, avatarLinkedMemories)) {
      const variants = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, asset.id))
        .all()
        .filter((v) => v.status === 'ready');
      const thumb = variants.find((v) => v.purpose === 'thumb') ?? variants[0];
      if (thumb) {
        avatarUrl = buildDerivativeUrl(asset.id, thumb.purpose, thumb.versionHash);
      }
    }
  }
  return {
    accessMode: cfg.accessMode as SiteAccessMode,
    siteTitle: cfg.siteTitle,
    siteSubtitle: cfg.siteSubtitle,
    avatarUrl,
  };
}

function buildPlaceDTO(
  loc: typeof schema.locations.$inferSelect | undefined,
  includeCoords: boolean,
  allowExactGps = false,
): PlaceDTO | null {
  if (!loc) return null;
  const rawCoordSource = (loc.coordSource as CoordSource | undefined) ?? 'unknown';
  const rawGeoPrecision = (loc.geoPrecision as GeoPrecision | undefined) ?? 'unknown';
  const isExactPhotoGps = rawCoordSource === 'photo_gps';

  // Privacy guard: never expose exact photo GPS coordinates to guests/public links.
  const canUseStoredCoords =
    includeCoords && loc.lat !== null && loc.lng !== null && (!isExactPhotoGps || allowExactGps);

  const base: PlaceDTO = {
    id: loc.id,
    name: loc.name,
    region: loc.region ?? undefined,
    countryCode: loc.countryCode ?? undefined,
    countryName: loc.countryName ?? undefined,
    province: loc.province ?? undefined,
    city: loc.city ?? undefined,
    lat: canUseStoredCoords ? (loc.lat ?? undefined) : undefined,
    lng: canUseStoredCoords ? (loc.lng ?? undefined) : undefined,
    geoPrecision: canUseStoredCoords ? rawGeoPrecision : undefined,
    coordSource: canUseStoredCoords ? rawCoordSource : undefined,
  };

  if (!includeCoords) {
    return {
      id: base.id,
      name: base.name,
      region: base.region,
      countryCode: base.countryCode,
      countryName: base.countryName,
      province: base.province,
      city: base.city,
      geoPrecision: 'unknown',
      coordSource: 'unknown',
    };
  }

  return resolvePlaceGeo(base);
}

function loadAssetContextMaps(dbCtx: DbContext) {
  const allLocations = dbCtx.db.select().from(schema.locations).all();
  const locationById = new Map(allLocations.map((l) => [l.id, l]));

  const allVariants = dbCtx.db.select().from(schema.mediaVariants).all();
  const variantsByAsset = new Map<string, Array<typeof schema.mediaVariants.$inferSelect>>();
  for (const v of allVariants) {
    if (v.status !== 'ready') continue;
    const list = variantsByAsset.get(v.assetId) ?? [];
    list.push(v);
    variantsByAsset.set(v.assetId, list);
  }

  const allFileVersions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const versionsByAsset = new Map<string, Array<typeof schema.mediaFileVersions.$inferSelect>>();
  for (const fv of allFileVersions) {
    const list = versionsByAsset.get(fv.assetId) ?? [];
    list.push(fv);
    versionsByAsset.set(fv.assetId, list);
  }

  const allTags = dbCtx.db.select().from(schema.tags).all();
  const tagNameById = new Map(allTags.map((t) => [t.id, t.name]));
  const allAssetTags = dbCtx.db.select().from(schema.assetTags).all();
  const tagNamesByAsset = new Map<string, string[]>();
  for (const at of allAssetTags) {
    const name = tagNameById.get(at.tagId);
    if (!name) continue;
    const list = tagNamesByAsset.get(at.assetId) ?? [];
    list.push(name);
    tagNamesByAsset.set(at.assetId, list);
  }

  return { locationById, variantsByAsset, versionsByAsset, tagNamesByAsset };
}

export function toAssetDTO(
  asset: typeof schema.mediaAssets.$inferSelect,
  ctx: {
    eventId: string;
    role?: AssetRole;
    captionOverride?: string | null;
    actor: RequestActor;
    siteMode: SiteAccessMode;
    linkedMemories: Array<{ id: string; visibility: string; deletedAt: string | null }>;
    locationById: Map<string, typeof schema.locations.$inferSelect>;
    variantsByAsset: Map<string, Array<typeof schema.mediaVariants.$inferSelect>>;
    versionsByAsset: Map<string, Array<typeof schema.mediaFileVersions.$inferSelect>>;
    tagNamesByAsset?: Map<string, string[]>;
  },
): MediaAssetDTO {
  const rawVariants = ctx.variantsByAsset.get(asset.id) ?? [];
  const webVariants: MediaVariantDTO[] = rawVariants
    .filter((v) => v.purpose in VARIANT_ORDER)
    .sort((a, b) => (VARIANT_ORDER[a.purpose] ?? 99) - (VARIANT_ORDER[b.purpose] ?? 99))
    .map((v) => ({
      purpose: v.purpose as VariantPurpose,
      format: v.format,
      w: v.width,
      h: v.height,
      src: buildDerivativeUrl(asset.id, v.purpose, v.versionHash),
      byteSize: v.byteSize,
    }));

  const ambVar = rawVariants.find((v) => v.purpose === 'ambient');
  const thumbVar = webVariants[0];
  const ambientSrc = ambVar
    ? buildDerivativeUrl(asset.id, 'ambient', ambVar.versionHash)
    : (thumbVar?.src ?? '');

  const fileVersions = ctx.versionsByAsset.get(asset.id) ?? [];
  const currentStill = fileVersions.find(
    (v) => v.isCurrent === 1 && (v.componentRole === 'still' || v.componentRole === 'video'),
  );
  const hasLiveVideo = fileVersions.some((v) => v.isCurrent === 1 && v.componentRole === 'live_video');

  const isOwner = ctx.actor.authenticated && ctx.actor.role === 'owner';
  const allowOriginal = canReadOriginal(ctx.actor, ctx.siteMode, asset, ctx.linkedMemories);
  const exposeExif = isOwner || Boolean(ctx.actor.shareGrant?.exposeExif);

  // Privacy DTO stripping: exact GPS is NEVER exposed to guests/public; location uses city-level PlaceDTO
  const place = buildPlaceDTO(
    asset.locationId ? ctx.locationById.get(asset.locationId) : undefined,
    isOwner || ctx.actor.shareGrant?.exposeGpsLevel === 'city' || ctx.siteMode === 'curated_public',
    isOwner,
  );

  const credit = safeJsonParse<MediaCreditDTO | null>(asset.creditJson, null);
  const exif = exposeExif ? safeJsonParse<ExifSummaryDTO | null>(asset.exifJson, null) : null;
  const hdrInfo = safeJsonParse<{ hasGainMap?: boolean } | null>(asset.hdrInfoJson, null);

  const parsedAmbient = safeJsonParse<[number, number, number]>(asset.ambientRgb, [22, 26, 34]);
  const parsedGlow = safeJsonParse<[number, number, number]>(asset.glowRgb, [140, 150, 170]);
  const storedPalette = safeJsonParse<AmbientPaletteDTO | null>(asset.ambientPaletteJson, null);
  const cachedRuntimePalette = storedPalette ? null : (runtimeAmbientPaletteCache.get(asset.id) ?? null);
  const effectivePalette: AmbientPaletteDTO =
    storedPalette ??
    cachedRuntimePalette ??
    (() => {
      const resolved = resolveAmbientPalette({
        ambient: parsedAmbient,
        glow: parsedGlow,
        topLuma: asset.topLuma,
      });
      return {
        primary: resolved.primary,
        secondary: resolved.secondary,
        highlight: resolved.highlight,
        shadow: resolved.shadow,
        warmth: resolved.warmth,
      };
    })();

  return {
    id: asset.id,
    eventId: ctx.eventId,
    kind: asset.mediaKind as MediaKind,
    width: asset.width,
    height: asset.height,
    aspectRatio: asset.aspectRatio,
    frameClass: asset.frameClass as FrameClass,
    variants: webVariants,
    thumb: thumbVar?.src ?? '',
    ambientSrc,
    lqip: asset.lqipDataUri,
    ambient: parsedAmbient,
    glow: parsedGlow,
    ambientPalette: effectivePalette,
    topLuma: asset.topLuma,
    leftLuma: asset.leftLuma,
    focal: { x: asset.focalX, y: asset.focalY },
    mobileFocal:
      asset.mobileFocalX !== null && asset.mobileFocalY !== null
        ? { x: asset.mobileFocalX, y: asset.mobileFocalY }
        : null,
    takenAt: asset.takenAt,
    takenTzOffset: asset.takenTzOffset,
    takenPrecision: asset.takenPrecision as TakenPrecision,
    takenSource: (asset.takenSource as TakenSource | undefined) ?? 'unknown',
    exifTakenAt: asset.exifTakenAt ?? null,
    place,
    caption: ctx.captionOverride ?? asset.caption ?? '',
    role: ctx.role,
    isFeatured: asset.isFeatured === 1,
    galleryRank: asset.galleryRank ?? null,
    galleryCaption: asset.galleryCaption ?? null,
    tags: ctx.tagNamesByAsset?.get(asset.id) ?? [],
    exif,
    isHdr: Boolean(hdrInfo?.hasGainMap),
    hasLiveVideo,
    hasOriginalAccess: allowOriginal,
    originalUrl: allowOriginal ? buildOriginalUrl(asset.id) : null,
    credit,
    visibility: asset.visibility as Visibility,
    source: asset.sourceOrigin as SourceOrigin,
    currentVersionNumber: currentStill?.versionNumber,
  };
}

function buildEventDate(m: typeof schema.memories.$inferSelect): EventDate {
  if (m.datePrecision === 'unknown' || !m.dateStart) {
    return { precision: 'unknown' };
  }
  return {
    precision: m.datePrecision as 'day' | 'month' | 'year',
    start: m.dateStart,
    end: m.dateEnd ?? undefined,
    ongoing: m.isOngoing === 1 ? true : undefined,
  };
}

export function buildVisibleMemorySummaries(
  dbCtx: DbContext,
  actor: RequestActor,
  existingScope?: ArchiveVisibilityScope,
): {
  siteMode: SiteAccessMode;
  scope: ArchiveVisibilityScope;
  memories: Array<{
    row: typeof schema.memories.$inferSelect;
    dto: MemoryEventDTO;
    visibleAssets: Array<{
      asset: typeof schema.mediaAssets.$inferSelect;
      link: typeof schema.memoryAssets.$inferSelect;
    }>;
  }>;
  maps: ReturnType<typeof loadAssetContextMaps>;
} {
  const scope = existingScope ?? buildArchiveVisibilityScope(dbCtx, actor);
  const { siteMode, maps, isOwner, allMemories, assetById, linksByMemory } = scope;

  const allTags = dbCtx.db.select().from(schema.tags).all();
  const tagById = new Map(allTags.map((t) => [t.id, t.name]));
  const allMemTags = dbCtx.db.select().from(schema.memoryTags).all();
  const tagsByMemory = new Map<string, string[]>();
  for (const mt of allMemTags) {
    const name = tagById.get(mt.tagId);
    if (!name) continue;
    const list = tagsByMemory.get(mt.memoryId) ?? [];
    list.push(name);
    tagsByMemory.set(mt.memoryId, list);
  }

  const results: Array<{
    row: typeof schema.memories.$inferSelect;
    dto: MemoryEventDTO;
    visibleAssets: Array<{
      asset: typeof schema.mediaAssets.$inferSelect;
      link: typeof schema.memoryAssets.$inferSelect;
    }>;
  }> = [];

  for (const mem of allMemories) {
    if (!scope.canReadMemoryRow(mem)) continue;

    const links = (linksByMemory.get(mem.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder);
    const hiddenAssetIdsInMem = new Set(links.filter((lk) => lk.role === 'hidden').map((lk) => lk.assetId));
    const visibleAssets: Array<{
      asset: typeof schema.mediaAssets.$inferSelect;
      link: typeof schema.memoryAssets.$inferSelect;
    }> = [];

    for (const lk of links) {
      if (lk.role === 'hidden') continue;
      const asset = assetById.get(lk.assetId);
      if (!asset) continue;
      // Evaluate strictly via the asset's real association scope — never elevate via parent memory.
      if (!scope.canReadAssetRow(asset)) continue;
      visibleAssets.push({ asset, link: lk });
    }

    // Resolve cover strictly via the asset's real authorization scope (never passing forged `[mem]`)
    let coverRow = mem.coverAssetId ? assetById.get(mem.coverAssetId) : undefined;
    if (
      coverRow &&
      (!scope.canReadAssetRow(coverRow) || (!isOwner && hiddenAssetIdsInMem.has(coverRow.id)))
    ) {
      coverRow = undefined;
    }
    if (!coverRow && visibleAssets.length > 0) {
      const rec = recommendCoverAsset(visibleAssets.map((v) => v.asset));
      coverRow = rec?.best ?? visibleAssets[0].asset;
    }

    const coverDto = scope.toAuthorizedAssetDTO(coverRow, {
      eventId: mem.slug || mem.id,
    });

    const coverFocal = {
      x: mem.coverFocalX ?? coverRow?.focalX ?? 0.5,
      y: mem.coverFocalY ?? coverRow?.focalY ?? 0.5,
    };

    const coverMobileFocal =
      mem.coverMobileFocalX !== null && mem.coverMobileFocalY !== null
        ? { x: mem.coverMobileFocalX, y: mem.coverMobileFocalY }
        : coverRow && coverRow.mobileFocalX !== null && coverRow.mobileFocalY !== null
          ? { x: coverRow.mobileFocalX, y: coverRow.mobileFocalY }
          : null;

    const place = buildPlaceDTO(
      mem.primaryLocationId ? maps.locationById.get(mem.primaryLocationId) : undefined,
      true,
      isOwner,
    );

    const dto: MemoryEventDTO = {
      id: mem.slug || mem.id,
      slug: mem.slug,
      title: mem.title,
      shortTitle: mem.shortTitle,
      type: mem.eventType as EventType,
      date: buildEventDate(mem),
      place,
      summary: mem.summary,
      storyMd: mem.storyMd,
      tags: tagsByMemory.get(mem.id) ?? [],
      coverId: coverDto?.id ?? null,
      cover: coverDto,
      coverFocal,
      coverMobileFocal,
      mediaCount: visibleAssets.length,
      mediaIds: visibleAssets.map((x) => x.asset.id),
      featured: mem.featuredRank !== null,
      homeSceneRank: mem.homeSceneRank,
      featuredRank: mem.featuredRank ?? null,
      isMilestone: mem.isMilestone === 1,
      lifeStage: mem.lifeStage ?? null,
      visibility: mem.visibility as Visibility,
      source: mem.sourceOrigin as SourceOrigin,
    };

    results.push({ row: mem, dto, visibleAssets });
  }

  return { siteMode, scope, memories: results, maps };
}

function getStaticGlobeAsset(): GlobeAssetDTO | null {
  const globe1200 = path.resolve(process.cwd(), 'public', 'media', 'globe', '1200.webp');
  const globe2000 = path.resolve(process.cwd(), 'public', 'media', 'globe', '2000.webp');
  const src: Record<string, string> = {};
  if (fs.existsSync(globe1200)) src['1200'] = '/media/globe/1200.webp';
  if (fs.existsSync(globe2000)) src['2000'] = '/media/globe/2000.webp';
  if (Object.keys(src).length === 0) return null;
  return {
    src,
    credit: {
      author: 'NASA Earth Observatory',
      license: 'Public domain',
      sourceUrl: 'https://earthobservatory.nasa.gov/features/NightLights',
      title: 'Black Marble',
    },
  };
}

export function getHomePayload(dbCtx: DbContext, actor: RequestActor): HomePayloadDTO {
  const { scope, memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const site = getSiteConfigSummary(dbCtx, actor);
  const curation = getHomeCurationConfig(dbCtx);

  const memoryByKey = new Map<string, (typeof memories)[number]>();
  for (const m of memories) {
    memoryByKey.set(m.row.id, m);
    memoryByKey.set(m.row.slug, m);
  }

  /**
   * Single shared cover-override resolver for BOTH `scenes[].cover` and
   * `curation.scenes[].coverAssetId` (Phase 08.5-R2 Track A).
   * Strictly checks `scope.canReadAssetRow(overrideRow)` based on the photo's
   * REAL `memory_assets` associations — NEVER elevates permission via the scene's
   * public memory.
   */
  const resolveAuthorizedSceneOverride = (
    coverAssetId: string | null | undefined,
    found: (typeof memories)[number],
  ): MediaAssetDTO | null => {
    if (!coverAssetId) return null;
    const overrideRow = scope.assetById.get(coverAssetId);
    if (!overrideRow || !scope.canReadAssetRow(overrideRow)) return null;
    return scope.toAuthorizedAssetDTO(overrideRow, {
      eventId: found.dto.id,
    });
  };

  // Automatic fallback scenes (Phase 07.3 scoring)
  const explicitRankScenes = memories
    .filter((m) => m.row.homeSceneRank !== null && m.dto.cover !== null)
    .sort((a, b) => (a.row.homeSceneRank ?? 999) - (b.row.homeSceneRank ?? 999))
    .map((m) => m.dto);

  const fallbackCandidates = memories.filter((m) => m.dto.cover !== null);
  const landscapeOnly = fallbackCandidates.filter(
    (m) => (m.dto.cover?.aspectRatio ?? 0) >= 1.15 && (m.dto.cover?.aspectRatio ?? 0) < 2.1,
  );
  const scenePool = landscapeOnly.length > 0 ? landscapeOnly : fallbackCandidates;
  const autoFallbackScenes = [...scenePool]
    .sort((a, b) => {
      const scoreDiff = scoreCoverCandidate(b.dto.cover!) - scoreCoverCandidate(a.dto.cover!);
      if (Math.abs(scoreDiff) > 6) return scoreDiff;
      const da = eventSortDate(a.dto.date) ?? '';
      const db = eventSortDate(b.dto.date) ?? '';
      return db.localeCompare(da) || b.dto.mediaCount - a.dto.mediaCount;
    })
    .slice(0, 3)
    .map((m) => m.dto);

  const defaultScenes = explicitRankScenes.length > 0 ? explicitRankScenes : autoFallbackScenes;

  // Apply Home Curation hero scenes with safe degradation if any referenced memory/photo is gone or unauthorized
  let scenes: MemoryEventDTO[] = defaultScenes;
  if (curation.isCustom && curation.scenes.length > 0) {
    const curatedScenes: MemoryEventDTO[] = [];
    for (const sc of curation.scenes) {
      if (!sc.enabled) continue;
      const found = memoryByKey.get(sc.memoryId);
      if (!found) continue;
      const hadOverride = Boolean(sc.coverAssetId);
      const authorizedOverride = resolveAuthorizedSceneOverride(sc.coverAssetId, found);
      const cover = authorizedOverride ?? found.dto.cover;
      if (!cover) continue;
      const useOverrideFocal = !hadOverride || Boolean(authorizedOverride);
      curatedScenes.push({
        ...found.dto,
        coverId: cover.id,
        cover,
        coverFocal: useOverrideFocal ? (sc.coverFocal ?? found.dto.coverFocal) : found.dto.coverFocal,
        coverMobileFocal:
          useOverrideFocal && sc.coverMobileFocal !== undefined
            ? sc.coverMobileFocal
            : found.dto.coverMobileFocal,
      });
    }
    if (curatedScenes.length > 0) {
      scenes = curatedScenes;
    }
  }

  // Default recommended memories order (kept as full entries so pool deduplication uses canonical DB row ID)
  const defaultRecentEntries = [...memories].sort((a, b) => {
    const fa = a.row.featuredRank;
    const fb = b.row.featuredRank;
    if (fa !== null && fb !== null) return fa - fb;
    if (fa !== null) return -1;
    if (fb !== null) return 1;
    const da = eventSortDate(a.dto.date);
    const db = eventSortDate(b.dto.date);
    if (da === db) return 0;
    if (da === null) return 1;
    if (db === null) return -1;
    return db.localeCompare(da);
  });
  const defaultRecent = defaultRecentEntries.map((m) => m.dto);

  let recent = defaultRecent;
  if (curation.isCustom && curation.recentMemoryIds.length > 0) {
    const picked: MemoryEventDTO[] = [];
    const seen = new Set<string>();
    for (const key of curation.recentMemoryIds) {
      const found = memoryByKey.get(key);
      if (found && !seen.has(found.row.id)) {
        seen.add(found.row.id);
        picked.push(found.dto);
      }
    }
    if (picked.length > 0) {
      recent = picked;
    }
  }

  // Resolve optional explicit narrative stage supporting cards (cards 2..4 of 5-stage entrance)
  let stageEvents: MemoryEventDTO[] | undefined;
  if (curation.isCustom && curation.stageMemoryIds.length > 0) {
    const picked: MemoryEventDTO[] = [];
    const seen = new Set<string>();
    for (const key of curation.stageMemoryIds) {
      const found = memoryByKey.get(key);
      if (found && found.dto.cover && !seen.has(found.row.id)) {
        seen.add(found.row.id);
        picked.push(found.dto);
      }
    }
    if (picked.length > 0) {
      stageEvents = picked;
    }
  }

  const uniqueAssetIds = new Set<string>();
  for (const m of memories) {
    for (const a of m.visibleAssets) uniqueAssetIds.add(a.asset.id);
  }

  // Bounded, strictly authorized multi-memory photo pool for Home Act II/III (Chromatic Light Table).
  // Round-robin across visible memories so sparse (5 memories / 31 photos) and large (1,000+ photos)
  // archives both yield balanced diversity without bloating payload size or violating visibility scope.
  // Deduplicates candidate memories strictly by immutable DB row primary key (`m.row.id`), never
  // mixing DTO slug (`dto.id`) with DB row ID (`row.id`), while preserving Studio's curated order first.
  const MAX_LIGHT_TABLE_ASSETS = 24;
  const lightTableAssets: HomePayloadDTO['lightTableAssets'] = [];
  const seenLightTableAssetIds = new Set<string>();
  const seenPoolMemoryRowIds = new Set<string>();
  const orderedForPool: Array<(typeof memories)[number]> = [];
  const enqueuePoolMemory = (entry: (typeof memories)[number] | undefined) => {
    if (!entry || seenPoolMemoryRowIds.has(entry.row.id)) return;
    seenPoolMemoryRowIds.add(entry.row.id);
    orderedForPool.push(entry);
  };
  for (const r of recent) {
    enqueuePoolMemory(memoryByKey.get(r.id) ?? memoryByKey.get(r.slug));
  }
  for (const m of defaultRecentEntries) {
    enqueuePoolMemory(m);
  }
  const perMemoryQueues = orderedForPool.map((m) => {
    const sorted = [...m.visibleAssets].sort((a, b) => {
      const rankRole = (role: string | null | undefined, featured: number | null | undefined) =>
        (featured ? 0 : 1) * 10 + (role === 'hero' ? 0 : role === 'highlight' ? 1 : 2);
      return rankRole(a.link.role, a.asset.isFeatured) - rankRole(b.link.role, b.asset.isFeatured);
    });
    return { m, assets: sorted, cursor: 0 };
  });

  let addedInRound = true;
  while (lightTableAssets.length < MAX_LIGHT_TABLE_ASSETS && addedInRound) {
    addedInRound = false;
    for (const entry of perMemoryQueues) {
      if (lightTableAssets.length >= MAX_LIGHT_TABLE_ASSETS) break;
      while (entry.cursor < entry.assets.length) {
        const candidate = entry.assets[entry.cursor++];
        if (!candidate || seenLightTableAssetIds.has(candidate.asset.id)) continue;
        if (!scope.canReadAssetRow(candidate.asset)) continue;
        const dto = scope.toAuthorizedAssetDTO(candidate.asset, { eventId: entry.m.dto.id });
        if (!dto) continue;
        seenLightTableAssetIds.add(candidate.asset.id);
        lightTableAssets.push({
          asset: dto,
          eventId: entry.m.dto.id,
          eventSlug: entry.m.dto.slug,
          eventTitle: entry.m.dto.title,
          date: entry.m.dto.date,
          place: dto.place ?? entry.m.dto.place ?? null,
        });
        addedInRound = true;
        break;
      }
    }
  }

  const publicSafeCuration: HomeCurationConfigDTO = scope.isOwner
    ? curation
    : {
        ...curation,
        scenes: curation.scenes
          .filter((sc) => sc.enabled && memoryByKey.has(sc.memoryId))
          .map((sc) => {
            const found = memoryByKey.get(sc.memoryId)!;
            const authorizedOverride = resolveAuthorizedSceneOverride(sc.coverAssetId, found);
            const strippedUnauthorizedOverride = Boolean(sc.coverAssetId && !authorizedOverride);
            return {
              ...sc,
              coverAssetId: authorizedOverride ? authorizedOverride.id : null,
              coverFocal: strippedUnauthorizedOverride ? null : (sc.coverFocal ?? null),
              coverMobileFocal: strippedUnauthorizedOverride ? null : (sc.coverMobileFocal ?? null),
            };
          }),
        stageMemoryIds: curation.stageMemoryIds.filter((id) => memoryByKey.has(id)),
        recentMemoryIds: curation.recentMemoryIds.filter((id) => memoryByKey.has(id)),
      };

  return {
    scenes,
    ...(stageEvents ? { stageEvents } : {}),
    recent,
    lightTableAssets,
    globe: getStaticGlobeAsset(),
    stats: {
      memoryCount: memories.length,
      assetCount: uniqueAssetIds.size,
    },
    site: {
      ...site,
      siteSubtitle: curation.heroSubtitle || site.siteSubtitle,
    },
    curation: publicSafeCuration,
  };
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf-8').toString('base64url');
}

function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8')) as { o?: number };
    return typeof parsed.o === 'number' && parsed.o >= 0 ? Math.floor(parsed.o) : 0;
  } catch {
    return 0;
  }
}

export function listMemories(
  dbCtx: DbContext,
  actor: RequestActor,
  query: MemoryQuery,
): PaginatedResult<MemoryEventDTO> {
  const { memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const { type = 'all', year = 'all', place = 'all', tag, sort = 'newest', cursor, limit = 48 } = query;

  const filtered = memories
    .map((m) => m.dto)
    .filter((e) => {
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
    if (da === null) return 1; // Unknown dates always last
    if (db === null) return -1;
    return sort === 'oldest' ? da.localeCompare(db) : db.localeCompare(da);
  };

  filtered.sort((a, b) => (sort === 'most' ? b.mediaCount - a.mediaCount || byDate(a, b) : byDate(a, b)));

  const offset = decodeCursor(cursor);
  const page = filtered.slice(offset, offset + limit);
  const nextCursor = offset + limit < filtered.length ? encodeCursor(offset + limit) : null;

  return {
    items: page,
    nextCursor,
    total: filtered.length,
  };
}

export function getMemoryFacets(dbCtx: DbContext, actor: RequestActor): MemoryFacetsDTO {
  const { memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const source = memories.map((m) => m.dto);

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
      ...types.map((t) => ({ value: t, label: EVENT_TYPE_LABEL[t] ?? t })),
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

export function getMemoryDetail(
  dbCtx: DbContext,
  actor: RequestActor,
  idOrSlug: string,
  limit = 120,
): MemoryDetailDTO | null {
  const { scope, memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const found = memories.find((m) => m.row.id === idOrSlug || m.row.slug === idOrSlug);
  if (!found) return null;

  const allAssetDtos = found.visibleAssets
    .map(({ asset, link }) =>
      scope.toAuthorizedAssetDTO(asset, {
        eventId: found.dto.id,
        role: link.role as AssetRole,
        captionOverride: link.captionOverride,
      }),
    )
    .filter((dto): dto is MediaAssetDTO => dto !== null);

  const explicitHighlights = allAssetDtos.filter((a) => a.role === 'hero' || a.role === 'highlight');
  const highlights = (explicitHighlights.length > 0 ? explicitHighlights : allAssetDtos).slice(0, 5);

  const page = allAssetDtos.slice(0, limit);
  const nextCursor = limit < allAssetDtos.length ? encodeCursor(limit) : null;

  return {
    event: found.dto,
    highlights,
    assets: page,
    nextCursor,
    totalAssets: allAssetDtos.length,
  };
}

export function listMemoryAssets(
  dbCtx: DbContext,
  actor: RequestActor,
  idOrSlug: string,
  cursor?: string,
  limit = 120,
): PaginatedResult<MediaAssetDTO> | null {
  const { scope, memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const found = memories.find((m) => m.row.id === idOrSlug || m.row.slug === idOrSlug);
  if (!found) return null;

  const allAssetDtos = found.visibleAssets
    .map(({ asset, link }) =>
      scope.toAuthorizedAssetDTO(asset, {
        eventId: found.dto.id,
        role: link.role as AssetRole,
        captionOverride: link.captionOverride,
      }),
    )
    .filter((dto): dto is MediaAssetDTO => dto !== null);

  const offset = decodeCursor(cursor);
  const page = allAssetDtos.slice(offset, offset + limit);
  const nextCursor = offset + limit < allAssetDtos.length ? encodeCursor(offset + limit) : null;

  return {
    items: page,
    nextCursor,
    total: allAssetDtos.length,
  };
}

export function getSingleAsset(dbCtx: DbContext, actor: RequestActor, assetId: string): MediaAssetDTO | null {
  const cfg = getSiteConfigRow(dbCtx);
  const siteMode = cfg.accessMode as SiteAccessMode;
  const [asset] = dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)).all();
  if (!asset) return null;

  const actualLinkedMemories = loadAssetActualLinkedMemories(dbCtx, asset.id);
  if (!canReadAsset(actor, siteMode, asset, actualLinkedMemories)) return null;

  const visibleLinkedMemories = actualLinkedMemories.filter((m) => canReadMemory(actor, siteMode, m));
  const maps = loadAssetContextMaps(dbCtx);
  return toAssetDTO(asset, {
    eventId: visibleLinkedMemories[0]?.slug ?? visibleLinkedMemories[0]?.id ?? '',
    actor,
    siteMode,
    linkedMemories: actualLinkedMemories,
    ...maps,
  });
}

function buildVisibleGalleryItems(
  dbCtx: DbContext,
  actor: RequestActor,
  existingScope?: ArchiveVisibilityScope,
): { items: GalleryAssetItemDTO[]; visibleMemoryCount: number } {
  const { scope, memories } = buildVisibleMemorySummaries(dbCtx, actor, existingScope);

  // Build map: assetId -> visible linked memories (excluding trashed/hidden links)
  const memLinksByAsset = new Map<
    string,
    Array<{
      row: typeof schema.memories.$inferSelect;
      linkDto: GalleryMemoryLinkDTO;
      role: AssetRole;
      captionOverride: string | null;
    }>
  >();
  for (const m of memories) {
    const linkDto: GalleryMemoryLinkDTO = {
      id: m.dto.id,
      slug: m.dto.slug,
      title: m.dto.title,
      shortTitle: m.dto.shortTitle,
      date: m.dto.date,
      placeName: m.dto.place?.name ?? null,
      mediaCount: m.dto.mediaCount,
    };
    for (const va of m.visibleAssets) {
      const list = memLinksByAsset.get(va.asset.id) ?? [];
      list.push({
        row: m.row,
        linkDto,
        role: va.link.role as AssetRole,
        captionOverride: va.link.captionOverride,
      });
      memLinksByAsset.set(va.asset.id, list);
    }
  }

  const items: GalleryAssetItemDTO[] = [];

  for (const asset of scope.allAssets) {
    if (!scope.canReadAssetRow(asset)) continue;

    const links = memLinksByAsset.get(asset.id) ?? [];
    const primary = links[0] ?? null;
    const dto = scope.toAuthorizedAssetDTO(asset, {
      eventId: primary?.linkDto.id ?? '',
      role: primary?.role,
      captionOverride: primary?.captionOverride,
    });
    if (!dto) continue;

    items.push({
      asset: dto,
      warmth: resolveAssetWarmth(dto),
      primaryMemory: primary?.linkDto ?? null,
      linkedMemories: links.map((l) => l.linkDto),
    });
  }

  // Deterministic ordering for All Works: newest known takenAt first, then importedAt/id desc
  const importedAtById = new Map(scope.allAssets.map((a) => [a.id, a.importedAt]));
  items.sort((a, b) => {
    const ta = a.asset.takenPrecision !== 'unknown' && a.asset.takenAt ? a.asset.takenAt : '';
    const tb = b.asset.takenPrecision !== 'unknown' && b.asset.takenAt ? b.asset.takenAt : '';
    if (ta !== tb) {
      if (!ta) return 1;
      if (!tb) return -1;
      return tb.localeCompare(ta);
    }
    const ia = importedAtById.get(a.asset.id) ?? '';
    const ib = importedAtById.get(b.asset.id) ?? '';
    return ib.localeCompare(ia) || a.asset.id.localeCompare(b.asset.id);
  });

  return { items, visibleMemoryCount: memories.length };
}

export function getGalleryOverview(dbCtx: DbContext, actor: RequestActor): GalleryOverviewDTO {
  const { items, visibleMemoryCount } = buildVisibleGalleryItems(dbCtx, actor);
  return buildGalleryOverview(items, visibleMemoryCount);
}

export function listGalleryAssets(
  dbCtx: DbContext,
  actor: RequestActor,
  query: GalleryAssetsQuery = {},
): PaginatedResult<GalleryAssetItemDTO> {
  const { items } = buildVisibleGalleryItems(dbCtx, actor);
  const filtered = filterGalleryItems(items, query);
  const limit = query.limit ?? 120;
  const offset = decodeCursor(query.cursor);
  const page = filtered.slice(offset, offset + limit);
  const nextCursor = offset + limit < filtered.length ? encodeCursor(offset + limit) : null;
  return {
    items: page,
    nextCursor,
    total: filtered.length,
  };
}

/**
 * Unified server-side visibility boundary for persisted `life_stages` metadata (IA085-01).
 * Authenticated owner receives full persisted stage metadata (including descriptions, period
 * labels, and unused/private stages). Unauthenticated guests in `curated_public` receive `[]`
 * so both Timeline and Global Search derive stages strictly from visible public memories under
 * conservative minimal disclosure (no private descriptions, period labels, or private-only/unused stages).
 */
function getVisiblePersistedLifeStages(
  dbCtx: DbContext,
  actor: RequestActor,
): Array<{
  id: string;
  name: string;
  periodLabel: string | null;
  description: string;
  sortOrder: number;
}> {
  if (!canReadPersistedLifeStageMetadata(actor)) {
    return [];
  }
  return dbCtx.db
    .select()
    .from(schema.lifeStages)
    .all()
    .map((s) => ({
      id: s.id,
      name: s.name,
      periodLabel: s.periodLabel ?? null,
      description: s.description ?? '',
      sortOrder: s.sortOrder,
    }));
}

export function getTimelineOverview(
  dbCtx: DbContext,
  actor: RequestActor,
  query: TimelineOverviewQuery = {},
): TimelineOverviewDTO {
  const { memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const persistedLifeStages = getVisiblePersistedLifeStages(dbCtx, actor);

  return buildTimelineOverview(
    memories.map((m) => m.dto),
    {
      from: query.from,
      to: query.to,
      lifeStage: query.lifeStage,
      milestoneOnly: query.milestoneOnly,
      persistedLifeStages,
    },
  );
}

export function listTimelineEvents(
  dbCtx: DbContext,
  actor: RequestActor,
  query: TimelineEventsQuery = {},
): PaginatedResult<MemoryEventDTO> {
  const { memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const filtered = filterTimelineEvents(
    memories.map((m) => m.dto),
    {
      year: query.year,
      month: query.month,
      undated: query.undated,
      from: query.from,
      to: query.to,
      lifeStage: query.lifeStage,
      milestoneOnly: query.milestoneOnly,
      sort: query.sort ?? 'newest',
    },
  );
  const limit = query.limit ?? 100;
  const offset = decodeCursor(query.cursor);
  const page = filtered.slice(offset, offset + limit);
  const nextCursor = offset + limit < filtered.length ? encodeCursor(offset + limit) : null;
  return {
    items: page,
    nextCursor,
    total: filtered.length,
  };
}

export function getPlacesOverview(dbCtx: DbContext, actor: RequestActor): PlacesOverviewDTO {
  const { memories } = buildVisibleMemorySummaries(dbCtx, actor);
  return buildPlacesOverview(memories.map((m) => m.dto));
}

export function listPlaceMemories(
  dbCtx: DbContext,
  actor: RequestActor,
  locationId: string,
  cursor?: string,
  limit = 100,
): PaginatedResult<MemoryEventDTO> {
  const overview = getPlacesOverview(dbCtx, actor);
  const allMatched =
    locationId === 'unlocated'
      ? overview.unlocated.events
      : (overview.locations.find((l) => l.id === locationId)?.events ?? []);
  const offset = decodeCursor(cursor);
  const page = allMatched.slice(offset, offset + limit);
  const nextCursor = offset + limit < allMatched.length ? encodeCursor(offset + limit) : null;
  return {
    items: page,
    nextCursor,
    total: allMatched.length,
  };
}

export function searchArchive(
  dbCtx: DbContext,
  actor: RequestActor,
  rawQuery: string,
  limit = 8,
): GlobalSearchResultDTO {
  const scope = buildArchiveVisibilityScope(dbCtx, actor);
  const { memories } = buildVisibleMemorySummaries(dbCtx, actor, scope);
  const { items: galleryItems } = buildVisibleGalleryItems(dbCtx, actor, scope);
  const lifeStages = getVisiblePersistedLifeStages(dbCtx, actor);

  return runLocalArchiveSearch(
    {
      memories: memories.map((m) => m.dto),
      galleryItems,
      lifeStages,
    },
    rawQuery,
    limit,
  );
}
