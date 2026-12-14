import { and, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import { lookupGazetteer } from '../../shared/gazetteer';
import { isValidCoord } from '../../shared/places';
import type {
  AssetRole,
  CoordSource,
  DatePrecision,
  EventType,
  FocalPoint,
  GeoPrecision,
  TakenPrecision,
} from '../../shared/types';

export interface CoverCandidateLike {
  id: string;
  width: number;
  height: number;
  aspectRatio: number;
  frameClass: string;
  topLuma: number;
  leftLuma: number;
}

/**
 * Pure, data-driven cover suitability scorer for Home Hero & Explore cards.
 * Strongly prefers high-resolution landscape frames (1.25 <= ar < 2.1, width >= 1600)
 * with balanced left/top luminance for typography readability, and avoids forcing
 * unsuitable portrait or ultra-tall photos as widescreen covers whenever landscape
 * candidates exist. Never hardcodes any filename or asset ID.
 */
export function scoreCoverCandidate(asset: CoverCandidateLike): number {
  let score = 0;

  // 1. Orientation suitability (dominant factor — never pick portrait over viable landscape)
  const ar = asset.aspectRatio;
  if (ar >= 1.3 && ar <= 1.85) {
    score += 100; // Ideal desktop/card landscape (4:3, 3:2, 16:10, 16:9)
  } else if (ar >= 1.15 && ar < 2.1) {
    score += 88;
  } else if (ar >= 0.85 && ar < 1.15) {
    score += 48; // Square
  } else if (ar >= 2.1) {
    score += 42; // Panorama — crops heavily in standard cards
  } else if (ar >= 0.5) {
    score += 12; // Portrait — last resort only
  } else {
    score -= 20; // Ultra-tall — strongly discouraged
  }

  // 2. Resolution adequacy
  if (asset.width >= 3200) score += 24;
  else if (asset.width >= 1920) score += 20;
  else if (asset.width >= 1400) score += 12;
  else if (asset.width >= 960) score += 4;
  else score -= 18;

  // 3. Typography readability (favor moderate-to-dark left & top zones over blown-out white)
  // Ideal leftLuma around 0.15–0.45, topLuma around 0.12–0.48
  const leftPenalty = asset.leftLuma > 0.58 ? (asset.leftLuma - 0.58) * 35 : 0;
  const topPenalty = asset.topLuma > 0.62 ? (asset.topLuma - 0.62) * 20 : 0;
  const tooDarkPenalty = asset.leftLuma < 0.05 && asset.topLuma < 0.05 ? 8 : 0;
  score -= leftPenalty + topPenalty + tooDarkPenalty;

  return +score.toFixed(2);
}

/**
 * Recommend the best cover asset from a candidate list.
 * Returns null if list is empty.
 */
export function recommendCoverAsset<T extends CoverCandidateLike>(
  candidates: T[],
): { best: T; score: number; isLandscapeSuitable: boolean } | null {
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestScore = scoreCoverCandidate(best);
  for (let i = 1; i < candidates.length; i++) {
    const s = scoreCoverCandidate(candidates[i]);
    if (s > bestScore) {
      bestScore = s;
      best = candidates[i];
    }
  }
  return {
    best,
    score: bestScore,
    isLandscapeSuitable: best.aspectRatio >= 1.15 && best.aspectRatio < 2.1 && best.width >= 1200,
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, +v.toFixed(4)));
}

function findMemoryRow(dbCtx: DbContext, idOrSlug: string) {
  const all = dbCtx.db.select().from(schema.memories).all();
  return all.find((m) => !m.deletedAt && (m.id === idOrSlug || m.slug === idOrSlug)) ?? null;
}

export interface LocationUpsertOptions {
  region?: string | null;
  lat?: number | null;
  lng?: number | null;
  countryName?: string | null;
  province?: string | null;
  city?: string | null;
}

export function findOrCreateLocation(
  dbCtx: DbContext,
  name: string,
  regionOrOpts?: string | null | LocationUpsertOptions,
): string {
  const opts: LocationUpsertOptions =
    typeof regionOrOpts === 'string' || regionOrOpts === null || regionOrOpts === undefined
      ? { region: regionOrOpts }
      : regionOrOpts;

  const cleanName = name.trim();
  const cleanRegion = opts.region?.trim() || null;
  const hasExplicitCoord = isValidCoord(opts.lat, opts.lng);
  const clearExplicitCoord = opts.lat === null && opts.lng === null;
  const gaz = lookupGazetteer(cleanName, cleanRegion);

  const existing = dbCtx.db.select().from(schema.locations).where(eq(schema.locations.name, cleanName)).all();

  const exact = existing.find((l) => (l.region ?? null) === cleanRegion) ?? existing[0];
  const now = new Date().toISOString();

  if (exact) {
    const patch: Partial<typeof schema.locations.$inferInsert> = {};
    if (cleanRegion && exact.region !== cleanRegion) patch.region = cleanRegion;
    if (opts.countryName !== undefined) patch.countryName = opts.countryName?.trim() || null;
    if (opts.province !== undefined) patch.province = opts.province?.trim() || null;
    if (opts.city !== undefined) patch.city = opts.city?.trim() || null;

    if (hasExplicitCoord) {
      patch.lat = +(opts.lat as number).toFixed(6);
      patch.lng = +(opts.lng as number).toFixed(6);
      patch.coordSource = 'manual_confirmed';
      patch.geoPrecision = 'exact';
      patch.source = 'manual';
    } else if (clearExplicitCoord) {
      if (gaz) {
        patch.lat = gaz.lat;
        patch.lng = gaz.lng;
        patch.coordSource = 'reference_gazetteer';
        patch.geoPrecision = gaz.geoPrecision;
        patch.countryCode = exact.countryCode ?? gaz.countryCode;
        patch.countryName = exact.countryName ?? gaz.countryName;
        patch.province = exact.province ?? gaz.province;
        patch.city = exact.city ?? gaz.city;
        patch.region = patch.region ?? exact.region ?? gaz.region;
      } else {
        patch.lat = null;
        patch.lng = null;
        patch.coordSource = 'unknown';
        patch.geoPrecision = 'unknown';
      }
    } else if (exact.lat === null && exact.lng === null && gaz) {
      patch.lat = gaz.lat;
      patch.lng = gaz.lng;
      patch.coordSource = 'reference_gazetteer';
      patch.geoPrecision = gaz.geoPrecision;
      patch.countryCode = exact.countryCode ?? gaz.countryCode;
      patch.countryName = exact.countryName ?? gaz.countryName;
      patch.province = exact.province ?? gaz.province;
      patch.city = exact.city ?? gaz.city;
      if (!exact.region && !patch.region) patch.region = gaz.region;
    }

    if (Object.keys(patch).length > 0) {
      patch.updatedAt = now;
      dbCtx.db.update(schema.locations).set(patch).where(eq(schema.locations.id, exact.id)).run();
    }
    return exact.id;
  }

  const id = ulid();
  const coordSource: CoordSource = hasExplicitCoord
    ? 'manual_confirmed'
    : gaz
      ? 'reference_gazetteer'
      : 'unknown';
  const geoPrecision: GeoPrecision = hasExplicitCoord ? 'exact' : gaz ? gaz.geoPrecision : 'unknown';

  dbCtx.db
    .insert(schema.locations)
    .values({
      id,
      name: cleanName,
      region: cleanRegion ?? gaz?.region ?? null,
      countryCode: gaz?.countryCode ?? null,
      countryName: opts.countryName?.trim() || gaz?.countryName || null,
      province: opts.province?.trim() || gaz?.province || null,
      city: opts.city?.trim() || gaz?.city || null,
      lat: hasExplicitCoord ? +(opts.lat as number).toFixed(6) : (gaz?.lat ?? null),
      lng: hasExplicitCoord ? +(opts.lng as number).toFixed(6) : (gaz?.lng ?? null),
      precisionM: null,
      geoPrecision,
      coordSource,
      source: hasExplicitCoord ? 'manual' : gaz ? 'offline_geocode' : 'manual',
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return id;
}

export interface MemoryCurationPatch {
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
  placeCountry?: string | null;
  placeProvince?: string | null;
  placeCity?: string | null;
  tagIds?: string[];
}

export function updateMemoryCuration(
  dbCtx: DbContext,
  idOrSlug: string,
  patch: MemoryCurationPatch,
): { memoryId: string; slug: string } {
  const mem = findMemoryRow(dbCtx, idOrSlug);
  if (!mem) {
    throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);
  }

  const updates: Partial<typeof schema.memories.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };

  if (patch.title !== undefined) {
    updates.title = patch.title.trim();
    if (patch.shortTitle === undefined && mem.shortTitle === mem.title) {
      updates.shortTitle = patch.title.trim().slice(0, 20);
    }
  }
  if (patch.shortTitle !== undefined) updates.shortTitle = patch.shortTitle.trim();
  if (patch.summary !== undefined) updates.summary = patch.summary;
  if (patch.storyMd !== undefined) updates.storyMd = patch.storyMd;
  if (patch.eventType !== undefined) updates.eventType = patch.eventType;

  if (patch.coverAssetId !== undefined) {
    if (patch.coverAssetId === null) {
      updates.coverAssetId = null;
    } else {
      const [asset] = dbCtx.db
        .select()
        .from(schema.mediaAssets)
        .where(eq(schema.mediaAssets.id, patch.coverAssetId))
        .all();
      if (!asset || asset.deletedAt) {
        throw new Error(`ASSET_NOT_FOUND: ${patch.coverAssetId}`);
      }
      updates.coverAssetId = asset.id;
    }
  }

  if (patch.coverFocal !== undefined) {
    if (patch.coverFocal === null) {
      updates.coverFocalX = null;
      updates.coverFocalY = null;
    } else {
      updates.coverFocalX = clamp01(patch.coverFocal.x);
      updates.coverFocalY = clamp01(patch.coverFocal.y);
    }
  }

  if (patch.coverMobileFocal !== undefined) {
    if (patch.coverMobileFocal === null) {
      updates.coverMobileFocalX = null;
      updates.coverMobileFocalY = null;
    } else {
      updates.coverMobileFocalX = clamp01(patch.coverMobileFocal.x);
      updates.coverMobileFocalY = clamp01(patch.coverMobileFocal.y);
    }
  }

  if (patch.homeSceneRank !== undefined) updates.homeSceneRank = patch.homeSceneRank;
  if (patch.featuredRank !== undefined) updates.featuredRank = patch.featuredRank;
  if (patch.isMilestone !== undefined) updates.isMilestone = patch.isMilestone ? 1 : 0;
  if (patch.lifeStage !== undefined) {
    updates.lifeStage = patch.lifeStage?.trim() || null;
  }

  if (patch.datePrecision !== undefined) {
    updates.datePrecision = patch.datePrecision;
    if (patch.datePrecision === 'unknown') {
      updates.dateStart = null;
      updates.dateEnd = null;
      updates.isOngoing = 0;
    }
  }
  if (patch.dateStart !== undefined && patch.datePrecision !== 'unknown') {
    updates.dateStart = patch.dateStart;
  }
  if (patch.dateEnd !== undefined && patch.datePrecision !== 'unknown') {
    updates.dateEnd = patch.dateEnd;
  }
  if (patch.isOngoing !== undefined) {
    updates.isOngoing = patch.isOngoing ? 1 : 0;
  }

  if (patch.placeName !== undefined) {
    if (patch.placeName === null || patch.placeName.trim() === '') {
      updates.primaryLocationId = null;
    } else {
      updates.primaryLocationId = findOrCreateLocation(dbCtx, patch.placeName, {
        region: patch.placeRegion,
        lat: patch.placeLat,
        lng: patch.placeLng,
        countryName: patch.placeCountry,
        province: patch.placeProvince,
        city: patch.placeCity,
      });
    }
  }

  const tx = dbCtx.sqlite.transaction(() => {
    dbCtx.db.update(schema.memories).set(updates).where(eq(schema.memories.id, mem.id)).run();
    if (patch.tagIds !== undefined) {
      dbCtx.db.delete(schema.memoryTags).where(eq(schema.memoryTags.memoryId, mem.id)).run();
      if (patch.tagIds.length > 0) {
        const validTags = new Set(
          dbCtx.db
            .select({ id: schema.tags.id })
            .from(schema.tags)
            .all()
            .map((t) => t.id),
        );
        for (const tagId of new Set(patch.tagIds)) {
          if (!validTags.has(tagId)) continue;
          dbCtx.db.insert(schema.memoryTags).values({ memoryId: mem.id, tagId }).onConflictDoNothing().run();
        }
      }
    }
  });
  tx();
  return { memoryId: mem.id, slug: mem.slug };
}

export function reorderMemoryAssets(
  dbCtx: DbContext,
  idOrSlug: string,
  orderedAssetIds: string[],
): { memoryId: string; count: number } {
  const mem = findMemoryRow(dbCtx, idOrSlug);
  if (!mem) {
    throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);
  }

  const existingLinks = dbCtx.db
    .select()
    .from(schema.memoryAssets)
    .where(eq(schema.memoryAssets.memoryId, mem.id))
    .all()
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const existingSet = new Set(existingLinks.map((l) => l.assetId));
  const seen = new Set<string>();
  const finalOrder: string[] = [];

  for (const id of orderedAssetIds) {
    if (existingSet.has(id) && !seen.has(id)) {
      seen.add(id);
      finalOrder.push(id);
    }
  }
  // Append any remaining linked assets in their previous relative order so nothing is lost
  for (const lk of existingLinks) {
    if (!seen.has(lk.assetId)) {
      seen.add(lk.assetId);
      finalOrder.push(lk.assetId);
    }
  }

  const tx = dbCtx.sqlite.transaction(() => {
    finalOrder.forEach((assetId, idx) => {
      dbCtx.db
        .update(schema.memoryAssets)
        .set({ sortOrder: idx })
        .where(and(eq(schema.memoryAssets.memoryId, mem.id), eq(schema.memoryAssets.assetId, assetId)))
        .run();
    });
    dbCtx.db
      .update(schema.memories)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.memories.id, mem.id))
      .run();
  });
  tx();

  return { memoryId: mem.id, count: finalOrder.length };
}

export function updateMemoryAssetLink(
  dbCtx: DbContext,
  idOrSlug: string,
  assetId: string,
  patch: {
    role?: AssetRole;
    sortOrder?: number;
    captionOverride?: string | null;
  },
): { memoryId: string; assetId: string } {
  const mem = findMemoryRow(dbCtx, idOrSlug);
  if (!mem) throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);

  const [existing] = dbCtx.db
    .select()
    .from(schema.memoryAssets)
    .where(and(eq(schema.memoryAssets.memoryId, mem.id), eq(schema.memoryAssets.assetId, assetId)))
    .all();
  if (!existing) {
    throw new Error(`MEMORY_ASSET_LINK_NOT_FOUND: ${mem.slug}/${assetId}`);
  }

  const updates: Partial<typeof schema.memoryAssets.$inferInsert> = {};
  if (patch.role !== undefined) updates.role = patch.role;
  if (patch.sortOrder !== undefined) updates.sortOrder = patch.sortOrder;
  if (patch.captionOverride !== undefined) updates.captionOverride = patch.captionOverride;

  if (Object.keys(updates).length > 0) {
    dbCtx.db
      .update(schema.memoryAssets)
      .set(updates)
      .where(and(eq(schema.memoryAssets.memoryId, mem.id), eq(schema.memoryAssets.assetId, assetId)))
      .run();
    dbCtx.db
      .update(schema.memories)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.memories.id, mem.id))
      .run();
  }

  return { memoryId: mem.id, assetId };
}

export interface AssetCurationPatch {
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
  placeCountry?: string | null;
  placeProvince?: string | null;
  placeCity?: string | null;
}

export function updateAssetCuration(
  dbCtx: DbContext,
  assetId: string,
  patch: AssetCurationPatch,
): { assetId: string } {
  const [asset] = dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)).all();
  if (!asset || asset.deletedAt) {
    throw new Error(`ASSET_NOT_FOUND: ${assetId}`);
  }

  const updates: Partial<typeof schema.mediaAssets.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };

  if (patch.caption !== undefined) updates.caption = patch.caption;
  if (patch.focal !== undefined) {
    updates.focalX = clamp01(patch.focal.x);
    updates.focalY = clamp01(patch.focal.y);
  }
  if (patch.mobileFocal !== undefined) {
    if (patch.mobileFocal === null) {
      updates.mobileFocalX = null;
      updates.mobileFocalY = null;
    } else {
      updates.mobileFocalX = clamp01(patch.mobileFocal.x);
      updates.mobileFocalY = clamp01(patch.mobileFocal.y);
    }
  }
  if (patch.isFeatured !== undefined) {
    updates.isFeatured = patch.isFeatured ? 1 : 0;
    if (!patch.isFeatured && patch.galleryRank === undefined) {
      updates.galleryRank = null;
    }
  }
  if (patch.galleryRank !== undefined) {
    updates.galleryRank = patch.galleryRank;
  }
  if (patch.galleryCaption !== undefined) {
    updates.galleryCaption = patch.galleryCaption?.trim() || null;
  }

  if (patch.restoreExifDate) {
    if (asset.exifTakenAt) {
      updates.takenAt = asset.exifTakenAt;
      updates.takenSource = 'exif';
      updates.takenPrecision = asset.exifTakenAt.includes('T')
        ? 'exact'
        : asset.exifTakenAt.length >= 10
          ? 'day'
          : asset.exifTakenAt.length >= 7
            ? 'month'
            : 'year';
      const ymMatch = asset.exifTakenAt.match(/^(\d{4}-\d{2})/);
      updates.yearMonth = ymMatch ? ymMatch[1] : null;
    }
  } else {
    if (patch.takenPrecision !== undefined) {
      updates.takenPrecision = patch.takenPrecision;
      if (patch.takenPrecision === 'unknown') {
        updates.takenAt = null;
        updates.takenTzOffset = null;
        updates.yearMonth = null;
        updates.takenSource = 'unknown';
      } else {
        updates.takenSource = 'manual';
      }
    }
    if (patch.takenAt !== undefined && patch.takenPrecision !== 'unknown') {
      updates.takenAt = patch.takenAt;
      const ymMatch = patch.takenAt?.match(/^(\d{4}-\d{2})/);
      updates.yearMonth = ymMatch ? ymMatch[1] : null;
      updates.takenSource = patch.takenAt ? 'manual' : 'unknown';
    }
    if (patch.takenTzOffset !== undefined && patch.takenPrecision !== 'unknown') {
      updates.takenTzOffset = patch.takenTzOffset;
    }
  }
  if (patch.placeName !== undefined) {
    if (patch.placeName === null || patch.placeName.trim() === '') {
      updates.locationId = null;
    } else {
      updates.locationId = findOrCreateLocation(dbCtx, patch.placeName, {
        region: patch.placeRegion,
        lat: patch.placeLat,
        lng: patch.placeLng,
        countryName: patch.placeCountry,
        province: patch.placeProvince,
        city: patch.placeCity,
      });
    }
  }

  const tx = dbCtx.sqlite.transaction(() => {
    dbCtx.db.update(schema.mediaAssets).set(updates).where(eq(schema.mediaAssets.id, assetId)).run();

    if (patch.tagIds !== undefined) {
      dbCtx.db.delete(schema.assetTags).where(eq(schema.assetTags.assetId, assetId)).run();
      if (patch.tagIds.length > 0) {
        const validTags = new Set(
          dbCtx.db
            .select({ id: schema.tags.id })
            .from(schema.tags)
            .all()
            .map((t) => t.id),
        );
        for (const tagId of new Set(patch.tagIds)) {
          if (!validTags.has(tagId)) continue;
          dbCtx.db.insert(schema.assetTags).values({ assetId, tagId }).onConflictDoNothing().run();
        }
      }
    }
  });
  tx();

  return { assetId };
}
