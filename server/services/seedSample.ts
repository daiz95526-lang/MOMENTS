import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema, upsertSearchIndex } from '../db';
import { LocalFsStorageDriver, sha256Buffer } from '../media/storage';
import { isOwnerConfigured, setupOwner } from '../auth/service';
import { classifyAspectRatio, parseCssFocal } from '../../shared/format';
import {
  EVENT_PRESENTATION,
  HOME_RECENT_ORDER,
  HOME_SCENES,
  PLACES,
  SAMPLE_EVENTS,
} from '../../src/data/events';

interface GeneratedMediaRecord {
  id: string;
  width: number;
  height: number;
  variants: Array<{ w: number; h: number; src: string }>;
  thumb: string;
  ambientSrc: string;
  lqip: string;
  ambient: number[];
  glow: number[];
  topLuma: number;
  credit: { author: string; license: string; sourceUrl: string };
}

function purposeForWidth(w: number, idx: number, totalNonOriginal: number): string {
  if (w <= 480) return 'thumb';
  if (w <= 960) return 'preview';
  if (w <= 1600) return 'display';
  if (w <= 2560) return 'viewer';
  if (idx === totalNonOriginal - 1) return 'viewer_hd';
  return 'viewer';
}

/**
 * Seeds the Phase 06 sample archive into an ISOLATED SQLite database + LocalFs vault
 * so the full `SQLite -> Hono API -> /media/derivatives/* -> React` path can be verified
 * end-to-end without touching any real personal photos or the real `MOMENTS-Data` directory.
 */
export async function seedSampleArchive(
  dbCtx: DbContext,
  storage: LocalFsStorageDriver,
  options: {
    repoRoot?: string;
    ownerPassword?: string;
    accessMode?: 'private_only' | 'curated_public';
    visibility?: 'private' | 'public';
  } = {},
): Promise<{ memoriesSeeded: number; assetsSeeded: number; ownerInitialized: boolean }> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const genPath = path.join(repoRoot, 'src', 'data', 'media.generated.json');
  const publicDir = path.join(repoRoot, 'public');
  const generated = JSON.parse(fs.readFileSync(genPath, 'utf-8')) as {
    media: Record<string, GeneratedMediaRecord>;
  };

  const now = new Date().toISOString();
  const visibility = options.visibility ?? 'private';

  // 1. Seed places
  for (const place of Object.values(PLACES)) {
    dbCtx.db
      .insert(schema.locations)
      .values({
        id: place.id,
        name: place.name,
        region: place.region ?? null,
        lat: place.lat ?? null,
        lng: place.lng ?? null,
        source: 'sample',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
  }

  let memoriesSeeded = 0;
  let assetsSeeded = 0;
  let hkCoverAssetId: string | null = null;

  for (const ev of SAMPLE_EVENTS) {
    const validMediaIds = ev.mediaIds.filter((id) => Boolean(generated.media[id]));
    if (validMediaIds.length === 0) continue;

    const pres = EVENT_PRESENTATION[ev.id];
    const coverFocal = parseCssFocal(pres?.focal);
    const homeSceneIdx = HOME_SCENES.indexOf(ev.id);
    const recentIdx = HOME_RECENT_ORDER.indexOf(ev.id);

    const existingMem = dbCtx.db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.slug, ev.id))
      .all()[0];

    const memoryId = existingMem?.id ?? ev.id;

    if (!existingMem) {
      dbCtx.db
        .insert(schema.memories)
        .values({
          id: memoryId,
          slug: ev.id,
          title: ev.title,
          shortTitle: ev.shortTitle,
          eventType: ev.type,
          datePrecision: ev.date.precision,
          dateStart: ev.date.precision === 'unknown' ? null : ev.date.start,
          dateEnd: ev.date.precision === 'unknown' ? null : ev.date.end ?? null,
          isOngoing: ev.date.precision !== 'unknown' && ev.date.ongoing ? 1 : 0,
          primaryLocationId: ev.place?.id ?? null,
          summary: ev.summary,
          coverAssetId: null,
          coverFocalX: coverFocal.x,
          coverFocalY: coverFocal.y,
          homeSceneRank: homeSceneIdx >= 0 ? homeSceneIdx : null,
          featuredRank: recentIdx >= 0 ? recentIdx : null,
          visibility,
          sourceOrigin: 'sample',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      memoriesSeeded++;
    }

    // Tags
    for (const tagName of ev.tags) {
      let [tagRow] = dbCtx.db.select().from(schema.tags).where(eq(schema.tags.name, tagName)).all();
      if (!tagRow) {
        const tagId = ulid();
        dbCtx.db
          .insert(schema.tags)
          .values({ id: tagId, name: tagName, category: 'general', createdAt: now })
          .run();
        tagRow = { id: tagId, name: tagName, category: 'general', createdAt: now };
      }
      dbCtx.db
        .insert(schema.memoryTags)
        .values({ memoryId, tagId: tagRow.id })
        .onConflictDoNothing()
        .run();
    }

    let resolvedCoverId: string | null = null;

    for (let i = 0; i < validMediaIds.length; i++) {
      const mid = validMediaIds[i];
      const g = generated.media[mid];
      const placeOverride = pres?.mediaPlaces?.[i];
      const resolvedPlace = placeOverride === null ? null : placeOverride ?? ev.place ?? null;
      const caption = pres?.captions[i] ?? '';

      const existingAsset = dbCtx.db
        .select()
        .from(schema.mediaAssets)
        .where(eq(schema.mediaAssets.id, mid))
        .all()[0];

      if (!existingAsset) {
        const origVariant = g.variants[g.variants.length - 1];
        const origDiskPath = path.join(publicDir, origVariant.src.replace(/^\/+/, ''));
        const origKey = `originals/sample/${mid}_v1.jpg`;
        const copied = await storage.putFileCopy(origDiskPath, origKey);
        const fileVersionId = ulid();

        dbCtx.db
          .insert(schema.mediaAssets)
          .values({
            id: mid,
            mediaKind: 'photo',
            sourceOrigin: 'sample',
            currentFileVersionId: fileVersionId,
            width: g.width,
            height: g.height,
            aspectRatio: +(g.width / Math.max(1, g.height)).toFixed(4),
            frameClass: classifyAspectRatio(g.width, g.height),
            orientationTag: 1,
            takenAt: null,
            takenTzOffset: null,
            takenPrecision: 'unknown',
            locationId: resolvedPlace?.id ?? null,
            caption,
            focalX: coverFocal.x,
            focalY: coverFocal.y,
            ambientRgb: JSON.stringify(g.ambient),
            glowRgb: JSON.stringify(g.glow),
            topLuma: g.topLuma,
            leftLuma: g.topLuma,
            lqipDataUri: g.lqip,
            creditJson: JSON.stringify(g.credit),
            visibility,
            ingestStatus: 'ready_full',
            importedAt: now,
            updatedAt: now,
          })
          .run();

        dbCtx.db
          .insert(schema.mediaFileVersions)
          .values({
            id: fileVersionId,
            assetId: mid,
            componentRole: 'still',
            versionNumber: 1,
            isCurrent: 1,
            sha256: copied.sha256,
            originalFilename: `${mid}.jpg`,
            storageKey: copied.key,
            mimeType: 'image/jpeg',
            format: 'jpg',
            byteSize: copied.byteSize,
            width: g.width,
            height: g.height,
            createdAt: now,
          })
          .run();

        // Copy derivative WebP files into vault/derivatives
        const webVariants = g.variants.filter((v) => !v.src.endsWith('original.jpg'));
        for (let vi = 0; vi < webVariants.length; vi++) {
          const v = webVariants[vi];
          const srcFile = path.join(publicDir, v.src.replace(/^\/+/, ''));
          if (!fs.existsSync(srcFile)) continue;
          const buf = fs.readFileSync(srcFile);
          const hash = sha256Buffer(buf).slice(0, 12);
          const purpose = purposeForWidth(v.w, vi, webVariants.length);
          const key = `derivatives/${mid}/${purpose}-${hash}.webp`;
          const stored = await storage.putBuffer(key, buf);
          dbCtx.db
            .insert(schema.mediaVariants)
            .values({
              id: ulid(),
              assetId: mid,
              fileVersionId,
              purpose,
              format: 'webp',
              width: v.w,
              height: v.h,
              byteSize: stored.byteSize,
              storageKey: stored.key,
              versionHash: hash,
              status: 'ready',
              createdAt: now,
            })
            .onConflictDoNothing()
            .run();
        }

        // Ambient blur image
        const ambFile = path.join(publicDir, g.ambientSrc.replace(/^\/+/, ''));
        if (fs.existsSync(ambFile)) {
          const buf = fs.readFileSync(ambFile);
          const hash = sha256Buffer(buf).slice(0, 12);
          const key = `derivatives/${mid}/ambient-${hash}.webp`;
          const stored = await storage.putBuffer(key, buf);
          dbCtx.db
            .insert(schema.mediaVariants)
            .values({
              id: ulid(),
              assetId: mid,
              fileVersionId,
              purpose: 'ambient',
              format: 'webp',
              width: 48,
              height: Math.max(1, Math.round((48 * g.height) / Math.max(1, g.width))),
              byteSize: stored.byteSize,
              storageKey: stored.key,
              versionHash: hash,
              status: 'ready',
              createdAt: now,
            })
            .onConflictDoNothing()
            .run();
        }

        assetsSeeded++;
      }

      if (mid === ev.coverId || !resolvedCoverId) {
        resolvedCoverId = mid;
      }

      dbCtx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId,
          assetId: mid,
          sortOrder: i,
          role: i < 5 ? 'highlight' : 'normal',
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    }

    if (resolvedCoverId) {
      dbCtx.db
        .update(schema.memories)
        .set({ coverAssetId: resolvedCoverId })
        .where(eq(schema.memories.id, memoryId))
        .run();
      if (ev.id === 'hk') hkCoverAssetId = resolvedCoverId;
    }

    upsertSearchIndex(dbCtx.sqlite, {
      entityType: 'memory',
      entityId: memoryId,
      title: ev.title,
      body: ev.summary,
      locationText: ev.place ? `${ev.place.name} ${ev.place.region ?? ''}` : '',
      tagsText: ev.tags.join(' '),
    });
  }

  // Update site_config avatar & access mode
  dbCtx.db
    .update(schema.siteConfig)
    .set({
      accessMode: options.accessMode ?? 'private_only',
      ownerAvatarAssetId: hkCoverAssetId,
      updatedAt: now,
    })
    .where(eq(schema.siteConfig.id, 1))
    .run();

  let ownerInitialized = false;
  if (options.ownerPassword && !isOwnerConfigured(dbCtx)) {
    await setupOwner(dbCtx, options.ownerPassword, 'Owner');
    ownerInitialized = true;
  }

  return { memoriesSeeded, assetsSeeded, ownerInitialized };
}
