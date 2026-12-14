import { and, desc, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import type { RequestActor } from '../auth/service';
import {
  buildVisibleMemorySummaries,
  createDefaultHomeCuration,
  getHomeCurationConfig,
  getSiteConfigRow,
  toAssetDTO,
} from './archiveService';
import { findOrCreateLocation, recommendCoverAsset, updateAssetCuration } from './curationService';
import { eventSortDate, formatEventDateShort } from '../../shared/format';
import type {
  AssetRole,
  BatchUpdateAssetsInput,
  CreateMemoryInput,
  EventType,
  HomeCurationConfigDTO,
  PaginatedResult,
  SiteAccessMode,
  StudioAssetDTO,
  StudioAssetMemoryRefDTO,
  StudioAssetQuery,
  StudioGalleryDTO,
  StudioLifeArchiveDTO,
  StudioLifeStageDTO,
  StudioMemorySummaryDTO,
  StudioOverviewDTO,
  StudioTagDTO,
  TagCategory,
  TakenSource,
} from '../../shared/types';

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

function makeUniqueMemorySlug(dbCtx: DbContext, title: string): string {
  const existing = new Set(
    dbCtx.db
      .select({ slug: schema.memories.slug })
      .from(schema.memories)
      .all()
      .map((m) => m.slug),
  );
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const base = ascii.length >= 2 ? ascii : `mem-${ulid().slice(-8).toLowerCase()}`;
  if (!existing.has(base)) return base;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${base}-${i}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `mem-${ulid().toLowerCase()}`;
}

function loadStudioContext(dbCtx: DbContext) {
  const cfg = getSiteConfigRow(dbCtx);
  const siteMode = cfg.accessMode as SiteAccessMode;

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
  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const tagNameById = new Map(allTags.map((t) => [t.id, t.name]));

  const allAssetTags = dbCtx.db.select().from(schema.assetTags).all();
  const tagIdsByAsset = new Map<string, string[]>();
  const tagNamesByAsset = new Map<string, string[]>();
  for (const at of allAssetTags) {
    const t = tagById.get(at.tagId);
    if (!t) continue;
    const idList = tagIdsByAsset.get(at.assetId) ?? [];
    idList.push(t.id);
    tagIdsByAsset.set(at.assetId, idList);

    const nameList = tagNamesByAsset.get(at.assetId) ?? [];
    nameList.push(t.name);
    tagNamesByAsset.set(at.assetId, nameList);
  }

  const allMemoryTags = dbCtx.db.select().from(schema.memoryTags).all();
  const tagIdsByMemory = new Map<string, string[]>();
  for (const mt of allMemoryTags) {
    if (!tagById.has(mt.tagId)) continue;
    const list = tagIdsByMemory.get(mt.memoryId) ?? [];
    list.push(mt.tagId);
    tagIdsByMemory.set(mt.memoryId, list);
  }

  const allMemories = dbCtx.db
    .select()
    .from(schema.memories)
    .all()
    .filter((m) => !m.deletedAt);
  const memoryById = new Map(allMemories.map((m) => [m.id, m]));

  const allLinks = dbCtx.db.select().from(schema.memoryAssets).all();
  const linksByAsset = new Map<string, Array<typeof schema.memoryAssets.$inferSelect>>();
  for (const lk of allLinks) {
    if (!memoryById.has(lk.memoryId)) continue;
    const list = linksByAsset.get(lk.assetId) ?? [];
    list.push(lk);
    linksByAsset.set(lk.assetId, list);
  }

  return {
    siteMode,
    locationById,
    variantsByAsset,
    versionsByAsset,
    allTags,
    tagById,
    tagNameById,
    tagIdsByAsset,
    tagNamesByAsset,
    tagIdsByMemory,
    allMemories,
    memoryById,
    linksByAsset,
  };
}

function buildStudioAssetDTO(
  asset: typeof schema.mediaAssets.$inferSelect,
  actor: RequestActor,
  ctx: ReturnType<typeof loadStudioContext>,
): StudioAssetDTO {
  const links = ctx.linksByAsset.get(asset.id) ?? [];
  const linkedMemoriesRows = links
    .map((lk) => ctx.memoryById.get(lk.memoryId))
    .filter((m): m is typeof schema.memories.$inferSelect => !!m);

  const base = toAssetDTO(asset, {
    eventId: linkedMemoriesRows[0]?.slug ?? linkedMemoriesRows[0]?.id ?? '',
    actor,
    siteMode: ctx.siteMode,
    linkedMemories: linkedMemoriesRows,
    locationById: ctx.locationById,
    variantsByAsset: ctx.variantsByAsset,
    versionsByAsset: ctx.versionsByAsset,
    tagNamesByAsset: ctx.tagNamesByAsset,
  });

  const fileVersions = ctx.versionsByAsset.get(asset.id) ?? [];
  const currentStill =
    fileVersions.find(
      (v) => v.isCurrent === 1 && (v.componentRole === 'still' || v.componentRole === 'video'),
    ) ?? fileVersions[0];

  const tagRefs = (ctx.tagIdsByAsset.get(asset.id) ?? [])
    .map((tid) => ctx.tagById.get(tid))
    .filter((t): t is typeof schema.tags.$inferSelect => !!t)
    .map((t) => ({
      id: t.id,
      name: t.name,
      category: (t.category as TagCategory) || 'general',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

  const linkedMemories: StudioAssetMemoryRefDTO[] = links
    .map((lk) => {
      const mem = ctx.memoryById.get(lk.memoryId);
      if (!mem) return null;
      return {
        id: mem.id,
        slug: mem.slug,
        title: mem.title,
        type: mem.eventType as EventType,
        role: lk.role as AssetRole,
        isCover: mem.coverAssetId === asset.id,
      };
    })
    .filter((x): x is StudioAssetMemoryRefDTO => !!x);

  const datedLinkedMemory = linkedMemoriesRows.find(
    (m) => m.datePrecision !== 'unknown' && Boolean(m.dateStart),
  );
  const memoryDateRef = datedLinkedMemory
    ? {
        memoryTitle: datedLinkedMemory.title,
        label: formatEventDateShort({
          date:
            datedLinkedMemory.datePrecision === 'unknown' || !datedLinkedMemory.dateStart
              ? { precision: 'unknown' }
              : {
                  precision: datedLinkedMemory.datePrecision as 'day' | 'month' | 'year',
                  start: datedLinkedMemory.dateStart,
                  end: datedLinkedMemory.dateEnd ?? undefined,
                  ongoing: datedLinkedMemory.isOngoing === 1 ? true : undefined,
                },
        }),
      }
    : null;

  return {
    ...base,
    originalFilename: currentStill?.originalFilename ?? null,
    originalFormat: currentStill?.format ?? null,
    originalMimeType: currentStill?.mimeType ?? null,
    originalByteSize: currentStill?.byteSize ?? null,
    originalSha256: currentStill?.sha256 ?? null,
    versionCount: fileVersions.filter((v) => v.componentRole === 'still' || v.componentRole === 'video')
      .length,
    importedAt: asset.importedAt,
    updatedAt: asset.updatedAt,
    ingestStatus: asset.ingestStatus as StudioAssetDTO['ingestStatus'],
    isFeatured: asset.isFeatured === 1,
    galleryRank: asset.galleryRank ?? null,
    galleryCaption: asset.galleryCaption ?? null,
    takenSource: (asset.takenSource as TakenSource | undefined) ?? 'unknown',
    exifTakenAt: asset.exifTakenAt ?? null,
    memoryDateRef,
    tagRefs,
    linkedMemories,
  };
}

export function listStudioTags(dbCtx: DbContext): StudioTagDTO[] {
  const allTags = dbCtx.db.select().from(schema.tags).all();
  const activeAssets = new Set(
    dbCtx.db
      .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt)
      .map((a) => a.id),
  );
  const activeMemories = new Set(
    dbCtx.db
      .select({ id: schema.memories.id, deletedAt: schema.memories.deletedAt })
      .from(schema.memories)
      .all()
      .filter((m) => !m.deletedAt)
      .map((m) => m.id),
  );

  const assetCounts = new Map<string, number>();
  for (const at of dbCtx.db.select().from(schema.assetTags).all()) {
    if (!activeAssets.has(at.assetId)) continue;
    assetCounts.set(at.tagId, (assetCounts.get(at.tagId) ?? 0) + 1);
  }
  const memoryCounts = new Map<string, number>();
  for (const mt of dbCtx.db.select().from(schema.memoryTags).all()) {
    if (!activeMemories.has(mt.memoryId)) continue;
    memoryCounts.set(mt.tagId, (memoryCounts.get(mt.tagId) ?? 0) + 1);
  }

  return allTags
    .map((t) => ({
      id: t.id,
      name: t.name,
      category: (t.category as TagCategory) || 'general',
      assetCount: assetCounts.get(t.id) ?? 0,
      memoryCount: memoryCounts.get(t.id) ?? 0,
      createdAt: t.createdAt,
    }))
    .sort(
      (a, b) =>
        b.assetCount + b.memoryCount - (a.assetCount + a.memoryCount) ||
        a.name.localeCompare(b.name, 'zh-Hans-CN'),
    );
}

export function createStudioTag(
  dbCtx: DbContext,
  input: { name: string; category?: TagCategory },
): StudioTagDTO {
  const cleanName = input.name.trim();
  const existing = dbCtx.db.select().from(schema.tags).where(eq(schema.tags.name, cleanName)).all();
  if (existing.length > 0) {
    throw new Error(`TAG_ALREADY_EXISTS: 标签「${cleanName}」已存在。`);
  }
  const id = ulid();
  const now = new Date().toISOString();
  const category: TagCategory = input.category ?? 'general';
  dbCtx.db.insert(schema.tags).values({ id, name: cleanName, category, createdAt: now }).run();

  return {
    id,
    name: cleanName,
    category,
    assetCount: 0,
    memoryCount: 0,
    createdAt: now,
  };
}

export function updateStudioTag(
  dbCtx: DbContext,
  tagId: string,
  patch: { name?: string; category?: TagCategory },
): StudioTagDTO {
  const [existing] = dbCtx.db.select().from(schema.tags).where(eq(schema.tags.id, tagId)).all();
  if (!existing) {
    throw new Error(`TAG_NOT_FOUND: ${tagId}`);
  }
  const updates: Partial<typeof schema.tags.$inferInsert> = {};
  if (patch.name !== undefined) {
    const cleanName = patch.name.trim();
    if (cleanName !== existing.name) {
      const clash = dbCtx.db.select().from(schema.tags).where(eq(schema.tags.name, cleanName)).all();
      if (clash.length > 0) {
        throw new Error(`TAG_ALREADY_EXISTS: 标签「${cleanName}」已存在。`);
      }
      updates.name = cleanName;
    }
  }
  if (patch.category !== undefined) {
    updates.category = patch.category;
  }
  if (Object.keys(updates).length > 0) {
    dbCtx.db.update(schema.tags).set(updates).where(eq(schema.tags.id, tagId)).run();
  }
  return listStudioTags(dbCtx).find((t) => t.id === tagId)!;
}

export function updateTagAssetLinks(
  dbCtx: DbContext,
  tagId: string,
  input: { addAssetIds?: string[]; removeAssetIds?: string[] },
): StudioTagDTO {
  const [existing] = dbCtx.db.select().from(schema.tags).where(eq(schema.tags.id, tagId)).all();
  if (!existing) {
    throw new Error(`TAG_NOT_FOUND: ${tagId}`);
  }
  const validAssets = new Set(
    dbCtx.db
      .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt)
      .map((a) => a.id),
  );
  const tx = dbCtx.sqlite.transaction(() => {
    for (const assetId of input.addAssetIds ?? []) {
      if (!validAssets.has(assetId)) continue;
      dbCtx.db.insert(schema.assetTags).values({ assetId, tagId }).onConflictDoNothing().run();
    }
    for (const assetId of input.removeAssetIds ?? []) {
      dbCtx.db
        .delete(schema.assetTags)
        .where(and(eq(schema.assetTags.assetId, assetId), eq(schema.assetTags.tagId, tagId)))
        .run();
    }
  });
  tx();
  return listStudioTags(dbCtx).find((t) => t.id === tagId)!;
}

export function getStudioOverview(dbCtx: DbContext, actor: RequestActor): StudioOverviewDTO {
  const ctx = loadStudioContext(dbCtx);
  const activeAssets = dbCtx.db
    .select()
    .from(schema.mediaAssets)
    .all()
    .filter((a) => !a.deletedAt);

  const visibleMemories = buildVisibleMemorySummaries(dbCtx, actor).memories;
  const tags = listStudioTags(dbCtx);

  let featuredAssets = 0;
  let unlinkedAssets = 0;
  let undatedAssets = 0;
  let untaggedAssets = 0;
  const yearsSet = new Set<string>();
  const placeMap = new Map<string, { id: string; name: string; region?: string }>();

  for (const a of activeAssets) {
    if (a.isFeatured === 1) featuredAssets++;
    if ((ctx.linksByAsset.get(a.id) ?? []).length === 0) unlinkedAssets++;
    if (a.takenPrecision === 'unknown' || !a.takenAt) undatedAssets++;
    else yearsSet.add(a.takenAt.slice(0, 4));
    if ((ctx.tagIdsByAsset.get(a.id) ?? []).length === 0) untaggedAssets++;
    if (a.locationId) {
      const loc = ctx.locationById.get(a.locationId);
      if (loc) placeMap.set(loc.id, { id: loc.id, name: loc.name, region: loc.region ?? undefined });
    }
  }

  const eventTypeCounts: Record<EventType, number> = {
    travel: 0,
    city: 0,
    nature: 0,
    daily: 0,
    campus: 0,
    milestone: 0,
  };
  let undatedMemories = 0;
  let unlocatedMemories = 0;
  let milestoneMemories = 0;

  for (const m of visibleMemories) {
    const et = m.row.eventType as EventType;
    if (et in eventTypeCounts) eventTypeCounts[et]++;
    if (m.row.datePrecision === 'unknown' || !m.row.dateStart) undatedMemories++;
    else yearsSet.add(m.row.dateStart.slice(0, 4));
    if (!m.row.primaryLocationId) unlocatedMemories++;
    else {
      const loc = ctx.locationById.get(m.row.primaryLocationId);
      if (loc) placeMap.set(loc.id, { id: loc.id, name: loc.name, region: loc.region ?? undefined });
    }
    if (m.row.isMilestone === 1 || m.row.eventType === 'milestone') milestoneMemories++;
  }

  const recentJobs = dbCtx.db
    .select()
    .from(schema.ingestJobs)
    .orderBy(desc(schema.ingestJobs.startedAt))
    .limit(8)
    .all()
    .map((j) => ({
      id: j.id,
      sourceType: j.sourceType,
      status: j.status,
      totalFiles: j.totalFiles,
      processedFiles: j.processedFiles,
      skippedFiles: j.skippedFiles,
      failedFiles: j.failedFiles,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
    }));

  const trashedAssets = dbCtx.db
    .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
    .from(schema.mediaAssets)
    .all()
    .filter((a) => Boolean(a.deletedAt)).length;
  const trashedMemories = dbCtx.db
    .select({ id: schema.memories.id, deletedAt: schema.memories.deletedAt })
    .from(schema.memories)
    .all()
    .filter((m) => Boolean(m.deletedAt)).length;
  const trashedAudio = dbCtx.db
    .select({ id: schema.cinemaAudioTracks.id, deletedAt: schema.cinemaAudioTracks.deletedAt })
    .from(schema.cinemaAudioTracks)
    .all()
    .filter((t) => Boolean(t.deletedAt)).length;

  return {
    stats: {
      totalAssets: activeAssets.length,
      featuredAssets,
      unlinkedAssets,
      undatedAssets,
      untaggedAssets,
      totalMemories: visibleMemories.length,
      undatedMemories,
      unlocatedMemories,
      milestoneMemories,
      totalTags: tags.length,
      trashedCount: trashedAssets + trashedMemories + trashedAudio,
    },
    eventTypeCounts,
    facets: {
      years: [...yearsSet].sort().reverse(),
      places: [...placeMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN')),
      memories: visibleMemories
        .map((m) => ({
          id: m.row.id,
          slug: m.row.slug,
          title: m.row.title,
          type: m.row.eventType as EventType,
          mediaCount: m.dto.mediaCount,
        }))
        .sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN')),
      tags,
    },
    recentJobs,
  };
}

export function listStudioAssets(
  dbCtx: DbContext,
  actor: RequestActor,
  query: StudioAssetQuery = {},
): PaginatedResult<StudioAssetDTO> {
  const ctx = loadStudioContext(dbCtx);
  const allAssets = dbCtx.db
    .select()
    .from(schema.mediaAssets)
    .all()
    .filter((a) => !a.deletedAt);

  const dtos = allAssets.map((a) => buildStudioAssetDTO(a, actor, ctx));

  const qLower = query.q?.trim().toLowerCase() ?? '';
  const filtered = dtos.filter((item) => {
    if (query.tagId) {
      if (query.tagId === 'untagged') {
        if (item.tagRefs.length > 0) return false;
      } else if (!item.tagRefs.some((t) => t.id === query.tagId)) {
        return false;
      }
    }
    if (query.eventType && query.eventType !== 'all') {
      if (!item.linkedMemories.some((m) => m.type === query.eventType)) return false;
    }
    if (query.memoryId && query.memoryId !== 'all') {
      if (query.memoryId === 'unlinked') {
        if (item.linkedMemories.length > 0) return false;
      } else if (!item.linkedMemories.some((m) => m.id === query.memoryId || m.slug === query.memoryId)) {
        return false;
      }
    }
    if (query.year && query.year !== 'all') {
      if (query.year === 'unknown') {
        if (item.takenPrecision !== 'unknown' && item.takenAt) return false;
      } else {
        const assetYear = item.takenAt?.slice(0, 4);
        if (assetYear !== query.year) return false;
      }
    }
    if (query.placeId && query.placeId !== 'all') {
      if (query.placeId === 'unknown') {
        if (item.place) return false;
      } else if (item.place?.id !== query.placeId) {
        return false;
      }
    }
    if (query.featured === 'only' && !item.isFeatured) return false;
    if (query.featured === 'not' && item.isFeatured) return false;
    if (query.frameClass && query.frameClass !== 'all' && item.frameClass !== query.frameClass) {
      return false;
    }
    if (qLower) {
      const hay = [
        item.originalFilename ?? '',
        item.caption,
        item.place?.name ?? '',
        item.place?.region ?? '',
        ...item.tagRefs.map((t) => t.name),
        ...item.linkedMemories.map((m) => m.title),
        item.exif?.model ?? '',
        item.exif?.lens ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const sort = query.sort ?? 'newest';
  filtered.sort((a, b) => {
    if (sort === 'imported') {
      return b.importedAt.localeCompare(a.importedAt) || b.id.localeCompare(a.id);
    }
    const ta = a.takenAt ?? '';
    const tb = b.takenAt ?? '';
    if (ta !== tb) {
      if (!ta) return 1;
      if (!tb) return -1;
      return sort === 'oldest' ? ta.localeCompare(tb) : tb.localeCompare(ta);
    }
    return b.importedAt.localeCompare(a.importedAt) || b.id.localeCompare(a.id);
  });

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

export function getStudioAssetDetail(
  dbCtx: DbContext,
  actor: RequestActor,
  assetId: string,
): StudioAssetDTO | null {
  const [asset] = dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)).all();
  if (!asset || asset.deletedAt) return null;
  const ctx = loadStudioContext(dbCtx);
  return buildStudioAssetDTO(asset, actor, ctx);
}

export function listStudioMemories(dbCtx: DbContext, actor: RequestActor): StudioMemorySummaryDTO[] {
  const ctx = loadStudioContext(dbCtx);
  const summaries = buildVisibleMemorySummaries(dbCtx, actor).memories;
  return summaries
    .map((m) => {
      const tagRefs = (ctx.tagIdsByMemory.get(m.row.id) ?? [])
        .map((tid) => ctx.tagById.get(tid))
        .filter((t): t is typeof schema.tags.$inferSelect => !!t)
        .map((t) => ({
          id: t.id,
          name: t.name,
          category: (t.category as TagCategory) || 'general',
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
      return {
        dbId: m.row.id,
        event: m.dto,
        tagRefs,
        updatedAt: m.row.updatedAt,
        createdAt: m.row.createdAt,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createStudioMemory(
  dbCtx: DbContext,
  input: CreateMemoryInput,
): { memoryId: string; slug: string } {
  const title = input.title.trim();
  const shortTitle = (input.shortTitle?.trim() || title).slice(0, 40);
  const slug = makeUniqueMemorySlug(dbCtx, title);
  const id = ulid();
  const now = new Date().toISOString();

  const datePrecision = input.datePrecision ?? 'unknown';
  const dateStart = datePrecision === 'unknown' ? null : input.dateStart?.trim() || null;
  const dateEnd = datePrecision === 'day' ? input.dateEnd?.trim() || null : null;

  let primaryLocationId: string | null = null;
  if (input.placeName && input.placeName.trim()) {
    primaryLocationId = findOrCreateLocation(dbCtx, input.placeName, {
      region: input.placeRegion,
      lat: input.placeLat,
      lng: input.placeLng,
      countryName: input.placeCountry,
      province: input.placeProvince,
      city: input.placeCity,
    });
  }

  const activeAssets = new Map(
    dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt)
      .map((a) => [a.id, a]),
  );

  const validAssetIds = [...new Set(input.assetIds ?? [])].filter((aid) => activeAssets.has(aid));
  let resolvedCoverId: string | null = null;
  if (input.coverAssetId && activeAssets.has(input.coverAssetId)) {
    resolvedCoverId = input.coverAssetId;
  } else if (validAssetIds.length > 0) {
    const rec = recommendCoverAsset(validAssetIds.map((aid) => activeAssets.get(aid)!));
    resolvedCoverId = rec?.best.id ?? validAssetIds[0];
  }

  const validTags = new Set(
    dbCtx.db
      .select({ id: schema.tags.id })
      .from(schema.tags)
      .all()
      .map((t) => t.id),
  );

  const tx = dbCtx.sqlite.transaction(() => {
    dbCtx.db
      .insert(schema.memories)
      .values({
        id,
        slug,
        title,
        shortTitle,
        eventType: input.eventType ?? 'daily',
        datePrecision,
        dateStart,
        dateEnd,
        isOngoing: input.isOngoing ? 1 : 0,
        primaryLocationId,
        summary: input.summary ?? '',
        storyMd: input.storyMd ?? null,
        coverAssetId: resolvedCoverId,
        homeSceneRank: input.homeSceneRank ?? null,
        featuredRank: input.featuredRank ?? null,
        isMilestone: input.isMilestone ? 1 : 0,
        lifeStage: input.lifeStage?.trim() || null,
        visibility: 'private',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    validAssetIds.forEach((assetId, idx) => {
      dbCtx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId: id,
          assetId,
          sortOrder: idx,
          role: 'normal',
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    });

    for (const tagId of new Set(input.tagIds ?? [])) {
      if (!validTags.has(tagId)) continue;
      dbCtx.db.insert(schema.memoryTags).values({ memoryId: id, tagId }).onConflictDoNothing().run();
    }
  });
  tx();

  return { memoryId: id, slug };
}

function resolveActiveMemory(dbCtx: DbContext, idOrSlug: string) {
  const all = dbCtx.db.select().from(schema.memories).all();
  return all.find((m) => !m.deletedAt && (m.id === idOrSlug || m.slug === idOrSlug)) ?? null;
}

export function addAssetsToMemory(
  dbCtx: DbContext,
  idOrSlug: string,
  assetIds: string[],
): { memoryId: string; slug: string; added: number; total: number } {
  const mem = resolveActiveMemory(dbCtx, idOrSlug);
  if (!mem) throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);

  const activeAssets = new Map(
    dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt)
      .map((a) => [a.id, a]),
  );

  const existingLinks = dbCtx.db
    .select()
    .from(schema.memoryAssets)
    .where(eq(schema.memoryAssets.memoryId, mem.id))
    .all();
  const existingSet = new Set(existingLinks.map((l) => l.assetId));
  let nextOrder = existingLinks.length > 0 ? Math.max(...existingLinks.map((l) => l.sortOrder)) + 1 : 0;

  const toAdd = [...new Set(assetIds)].filter((aid) => activeAssets.has(aid) && !existingSet.has(aid));
  const now = new Date().toISOString();

  const tx = dbCtx.sqlite.transaction(() => {
    for (const assetId of toAdd) {
      dbCtx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId: mem.id,
          assetId,
          sortOrder: nextOrder++,
          role: 'normal',
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    }

    let coverAssetId = mem.coverAssetId;
    if (!coverAssetId && toAdd.length > 0) {
      const rec = recommendCoverAsset(toAdd.map((aid) => activeAssets.get(aid)!));
      coverAssetId = rec?.best.id ?? toAdd[0];
    }

    dbCtx.db
      .update(schema.memories)
      .set({ coverAssetId, updatedAt: now })
      .where(eq(schema.memories.id, mem.id))
      .run();
  });
  tx();

  return {
    memoryId: mem.id,
    slug: mem.slug,
    added: toAdd.length,
    total: existingLinks.length + toAdd.length,
  };
}

/**
 * Unlinks a photo from a memory event (`memory_assets` ONLY).
 * Strictly non-destructive: NEVER deletes `media_assets`, `media_file_versions`, or physical originals.
 */
export function unlinkAssetFromMemory(
  dbCtx: DbContext,
  idOrSlug: string,
  assetId: string,
): { memoryId: string; slug: string; removed: boolean; remaining: number } {
  const mem = resolveActiveMemory(dbCtx, idOrSlug);
  if (!mem) throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);

  const existingLinks = dbCtx.db
    .select()
    .from(schema.memoryAssets)
    .where(eq(schema.memoryAssets.memoryId, mem.id))
    .all()
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const hasLink = existingLinks.some((l) => l.assetId === assetId);
  if (!hasLink) {
    return { memoryId: mem.id, slug: mem.slug, removed: false, remaining: existingLinks.length };
  }

  const remainingLinks = existingLinks.filter((l) => l.assetId !== assetId);
  const now = new Date().toISOString();

  let nextCoverId = mem.coverAssetId;
  if (mem.coverAssetId === assetId) {
    if (remainingLinks.length === 0) {
      nextCoverId = null;
    } else {
      const remainingAssets = remainingLinks
        .map(
          (l) =>
            dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, l.assetId)).all()[0],
        )
        .filter((a): a is typeof schema.mediaAssets.$inferSelect => !!a && !a.deletedAt);
      const rec = recommendCoverAsset(remainingAssets);
      nextCoverId = rec?.best.id ?? remainingAssets[0]?.id ?? null;
    }
  }

  const tx = dbCtx.sqlite.transaction(() => {
    dbCtx.db
      .delete(schema.memoryAssets)
      .where(and(eq(schema.memoryAssets.memoryId, mem.id), eq(schema.memoryAssets.assetId, assetId)))
      .run();

    remainingLinks.forEach((lk, idx) => {
      if (lk.sortOrder !== idx) {
        dbCtx.db
          .update(schema.memoryAssets)
          .set({ sortOrder: idx })
          .where(and(eq(schema.memoryAssets.memoryId, mem.id), eq(schema.memoryAssets.assetId, lk.assetId)))
          .run();
      }
    });

    dbCtx.db
      .update(schema.memories)
      .set({ coverAssetId: nextCoverId, updatedAt: now })
      .where(eq(schema.memories.id, mem.id))
      .run();
  });
  tx();

  return {
    memoryId: mem.id,
    slug: mem.slug,
    removed: true,
    remaining: remainingLinks.length,
  };
}

export function batchUpdateStudioAssets(
  dbCtx: DbContext,
  input: BatchUpdateAssetsInput,
): { updatedCount: number; memoryAddedCount: number } {
  const uniqueIds = [...new Set(input.assetIds)];
  const activeSet = new Set(
    dbCtx.db
      .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt)
      .map((a) => a.id),
  );
  const targetIds = uniqueIds.filter((id) => activeSet.has(id));
  if (targetIds.length === 0) {
    return { updatedCount: 0, memoryAddedCount: 0 };
  }

  const validTags = new Set(
    dbCtx.db
      .select({ id: schema.tags.id })
      .from(schema.tags)
      .all()
      .map((t) => t.id),
  );

  let memoryAddedCount = 0;

  const tx = dbCtx.sqlite.transaction(() => {
    for (const assetId of targetIds) {
      const needsAssetPatch =
        input.isFeatured !== undefined ||
        input.takenPrecision !== undefined ||
        input.takenAt !== undefined ||
        input.takenTzOffset !== undefined ||
        input.restoreExifDate !== undefined ||
        input.placeName !== undefined;

      if (needsAssetPatch) {
        updateAssetCuration(dbCtx, assetId, {
          isFeatured: input.isFeatured,
          takenPrecision: input.takenPrecision,
          takenAt: input.takenAt,
          takenTzOffset: input.takenTzOffset,
          restoreExifDate: input.restoreExifDate,
          placeName: input.placeName,
          placeRegion: input.placeRegion,
          placeLat: input.placeLat,
          placeLng: input.placeLng,
        });
      }

      if (input.addTagIds && input.addTagIds.length > 0) {
        for (const tagId of input.addTagIds) {
          if (!validTags.has(tagId)) continue;
          dbCtx.db.insert(schema.assetTags).values({ assetId, tagId }).onConflictDoNothing().run();
        }
      }
      if (input.removeTagIds && input.removeTagIds.length > 0) {
        for (const tagId of input.removeTagIds) {
          dbCtx.db
            .delete(schema.assetTags)
            .where(and(eq(schema.assetTags.assetId, assetId), eq(schema.assetTags.tagId, tagId)))
            .run();
        }
      }
    }
  });
  tx();

  if (input.addToMemoryId) {
    const res = addAssetsToMemory(dbCtx, input.addToMemoryId, targetIds);
    memoryAddedCount = res.added;
  }

  return { updatedCount: targetIds.length, memoryAddedCount };
}

// =========================================================================
// TRACK A: HOME CURATION (Phase 08.4.2)
// =========================================================================

export function getStudioHomeCuration(dbCtx: DbContext): HomeCurationConfigDTO {
  return getHomeCurationConfig(dbCtx);
}

export function saveStudioHomeCuration(
  dbCtx: DbContext,
  input: Omit<HomeCurationConfigDTO, 'isCustom'> & { isCustom?: boolean },
): HomeCurationConfigDTO {
  const now = new Date().toISOString();
  const normalized: HomeCurationConfigDTO = {
    ...input,
    isCustom: true,
    heroEyebrow: input.heroEyebrow.trim() || 'MOMENTS',
    heroTitle: input.heroTitle.trim() || '生活，仍在继续。',
    heroSubtitle: input.heroSubtitle.trim() || '一个关于旅行、日常与成长的个人记忆空间。',
    narrativeEyebrow: input.narrativeEyebrow.trim() || 'MEMORIES IN MOTION',
    narrativeTitle: input.narrativeTitle.trim() || '一段段正在展开的生活片段',
    recentTitle: input.recentTitle.trim() || '最近的记忆',
    recentDesc: input.recentDesc.trim() || '刚刚记录的生活片段',
    rediscoverTitle: input.rediscoverTitle.trim() || '重新发现过去',
    rediscoverDesc: input.rediscoverDesc.trim() || '在时间与地点之间，找回那些值得回味的瞬间。',
  };

  dbCtx.db
    .update(schema.siteConfig)
    .set({
      siteSubtitle: normalized.heroSubtitle,
      homeCurationJson: JSON.stringify(normalized),
      updatedAt: now,
    })
    .where(eq(schema.siteConfig.id, 1))
    .run();

  return getHomeCurationConfig(dbCtx);
}

export function resetStudioHomeCuration(dbCtx: DbContext): HomeCurationConfigDTO {
  const defaults = createDefaultHomeCuration();
  dbCtx.db
    .update(schema.siteConfig)
    .set({
      siteSubtitle: defaults.heroSubtitle,
      homeCurationJson: null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.siteConfig.id, 1))
    .run();
  return getHomeCurationConfig(dbCtx);
}

// =========================================================================
// TRACK B: GALLERY CURATION (Phase 08.4.2)
// =========================================================================

export function getStudioGallery(dbCtx: DbContext, actor: RequestActor): StudioGalleryDTO {
  const ctx = loadStudioContext(dbCtx);
  const allAssets = dbCtx.db
    .select()
    .from(schema.mediaAssets)
    .all()
    .filter((a) => !a.deletedAt);

  const featuredRows = allAssets
    .filter((a) => a.isFeatured === 1)
    .sort((a, b) => {
      const ra = a.galleryRank ?? Number.MAX_SAFE_INTEGER;
      const rb = b.galleryRank ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  return {
    featured: featuredRows.map((a) => buildStudioAssetDTO(a, actor, ctx)),
    totalAssets: allAssets.length,
    featuredCount: featuredRows.length,
  };
}

export function reorderStudioGallery(dbCtx: DbContext, orderedAssetIds: string[]): { count: number } {
  const activeSet = new Set(
    dbCtx.db
      .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt)
      .map((a) => a.id),
  );
  const validOrdered = [...new Set(orderedAssetIds)].filter((id) => activeSet.has(id));
  const now = new Date().toISOString();

  const tx = dbCtx.sqlite.transaction(() => {
    validOrdered.forEach((assetId, idx) => {
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ isFeatured: 1, galleryRank: idx + 1, updatedAt: now })
        .where(eq(schema.mediaAssets.id, assetId))
        .run();
    });
  });
  tx();

  return { count: validOrdered.length };
}

// =========================================================================
// TRACK E: LIFE ARCHIVE & STAGES (Phase 08.4.2)
// =========================================================================

export function getStudioLifeArchive(dbCtx: DbContext, actor: RequestActor): StudioLifeArchiveDTO {
  const memories = listStudioMemories(dbCtx, actor);
  const persistedRows = dbCtx.db
    .select()
    .from(schema.lifeStages)
    .all()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));

  const stageNames = new Set(persistedRows.map((r) => r.name));
  const adhocNames: string[] = [];
  for (const m of memories) {
    const ls = m.event.lifeStage?.trim();
    if (ls && !stageNames.has(ls)) {
      stageNames.add(ls);
      adhocNames.push(ls);
    }
  }

  const computeStageStats = (name: string) => {
    const matched = memories.filter((m) => m.event.lifeStage?.trim() === name);
    const dates = matched
      .map((m) => eventSortDate(m.event.date))
      .filter((d): d is string => Boolean(d))
      .sort();
    return {
      memoryCount: matched.length,
      milestoneCount: matched.filter((m) => m.event.isMilestone || m.event.type === 'milestone').length,
      photoCount: matched.reduce((sum, m) => sum + m.event.mediaCount, 0),
      dateSpan:
        dates.length > 0
          ? ([dates[0].slice(0, 7), dates[dates.length - 1].slice(0, 7)] as [string, string])
          : null,
    };
  };

  const stages: StudioLifeStageDTO[] = [
    ...persistedRows.map((r) => ({
      id: r.id,
      name: r.name,
      periodLabel: r.periodLabel ?? null,
      description: r.description,
      sortOrder: r.sortOrder,
      persisted: true,
      ...computeStageStats(r.name),
    })),
    ...adhocNames.map((name, i) => ({
      id: `adhoc:${name}`,
      name,
      periodLabel: null,
      description: '',
      sortOrder: persistedRows.length + i,
      persisted: false,
      ...computeStageStats(name),
    })),
  ];

  const milestoneCount = memories.filter((m) => m.event.isMilestone || m.event.type === 'milestone').length;
  const stagedCount = memories.filter((m) => Boolean(m.event.lifeStage?.trim())).length;

  return {
    stages,
    memories,
    stats: {
      totalMemories: memories.length,
      milestoneCount,
      stagedCount,
      unstagedCount: memories.length - stagedCount,
      stageCount: stages.length,
    },
  };
}

export function createStudioLifeStage(
  dbCtx: DbContext,
  input: { name: string; periodLabel?: string | null; description?: string },
): { id: string; name: string } {
  const cleanName = input.name.trim();
  const existing = dbCtx.db
    .select()
    .from(schema.lifeStages)
    .where(eq(schema.lifeStages.name, cleanName))
    .all();
  if (existing.length > 0) {
    throw new Error(`LIFE_STAGE_EXISTS: 人生阶段「${cleanName}」已存在。`);
  }
  const all = dbCtx.db.select({ sortOrder: schema.lifeStages.sortOrder }).from(schema.lifeStages).all();
  const nextOrder = all.length > 0 ? Math.max(...all.map((r) => r.sortOrder)) + 1 : 0;
  const id = ulid();
  const now = new Date().toISOString();
  dbCtx.db
    .insert(schema.lifeStages)
    .values({
      id,
      name: cleanName,
      periodLabel: input.periodLabel?.trim() || null,
      description: input.description?.trim() ?? '',
      sortOrder: nextOrder,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return { id, name: cleanName };
}

export function updateStudioLifeStage(
  dbCtx: DbContext,
  stageId: string,
  patch: { name?: string; periodLabel?: string | null; description?: string },
): { id: string; name: string } {
  const [existing] = dbCtx.db.select().from(schema.lifeStages).where(eq(schema.lifeStages.id, stageId)).all();
  if (!existing) {
    throw new Error(`LIFE_STAGE_NOT_FOUND: ${stageId}`);
  }
  const now = new Date().toISOString();
  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (nextName !== existing.name) {
    const clash = dbCtx.db.select().from(schema.lifeStages).where(eq(schema.lifeStages.name, nextName)).all();
    if (clash.length > 0) {
      throw new Error(`LIFE_STAGE_EXISTS: 人生阶段「${nextName}」已存在。`);
    }
  }

  const tx = dbCtx.sqlite.transaction(() => {
    dbCtx.db
      .update(schema.lifeStages)
      .set({
        name: nextName,
        periodLabel:
          patch.periodLabel !== undefined ? patch.periodLabel?.trim() || null : existing.periodLabel,
        description: patch.description !== undefined ? patch.description.trim() : existing.description,
        updatedAt: now,
      })
      .where(eq(schema.lifeStages.id, stageId))
      .run();

    if (nextName !== existing.name) {
      dbCtx.db
        .update(schema.memories)
        .set({ lifeStage: nextName, updatedAt: now })
        .where(eq(schema.memories.lifeStage, existing.name))
        .run();
    }
  });
  tx();

  return { id: stageId, name: nextName };
}

export function reorderStudioLifeStages(dbCtx: DbContext, stageIds: string[]): { count: number } {
  const now = new Date().toISOString();
  const tx = dbCtx.sqlite.transaction(() => {
    stageIds.forEach((id, idx) => {
      dbCtx.db
        .update(schema.lifeStages)
        .set({ sortOrder: idx, updatedAt: now })
        .where(eq(schema.lifeStages.id, id))
        .run();
    });
  });
  tx();
  return { count: stageIds.length };
}
