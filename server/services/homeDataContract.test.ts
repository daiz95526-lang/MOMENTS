import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema, type DbContext } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import { createOwnerSession } from '../auth/service';
import { homePayloadSchema, cinemaOverviewSchema, cinemaFilmSchema } from '../../shared/schemas';
import { isCompliantDerivativeUrl, DERIVATIVE_CACHE_POLICY_REV } from '../../shared/mediaUrls';
import type { HomePayloadDTO } from '../../shared/types';

const tmpDirs: string[] = [];
const openDbs: DbContext[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore close errors during cleanup
    }
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

/**
 * Contract parity assertion: verifies that running a schema parser over a raw HTTP payload
 * does not silently drop any top-level keys (catching the exact Phase 08.6 P1 failure mode).
 */
function assertNoSilentTopLevelKeyDrops(
  rawObj: Record<string, unknown>,
  parsedObj: Record<string, unknown>,
  endpointLabel: string,
) {
  const rawKeys = Object.keys(rawObj).sort();
  const parsedKeys = Object.keys(parsedObj).sort();
  const dropped = rawKeys.filter((k) => !(k in parsedObj) || parsedObj[k] === undefined);
  expect(dropped, `${endpointLabel}: runtime schema silently dropped keys`).toEqual([]);
  expect(parsedKeys, `${endpointLabel}: parsed key set drifted from server payload`).toEqual(rawKeys);
}

async function buildIsolatedMultiPhotoArchive() {
  const dataDir = makeTmpDir('moments-086r1-data-');
  const srcDir = makeTmpDir('moments-086r1-src-');

  const specs = [
    { file: 'm1-cover.jpg', bg: { r: 215, g: 135, b: 80 } },
    { file: 'm1-featured-noncover.jpg', bg: { r: 70, g: 175, b: 105 } },
    { file: 'm2-cover.jpg', bg: { r: 45, g: 85, b: 185 } },
    { file: 'm2-featured-noncover.jpg', bg: { r: 195, g: 95, b: 145 } },
    { file: 'private-only.jpg', bg: { r: 30, g: 30, b: 40 } },
    { file: 'trashed-photo.jpg', bg: { r: 120, g: 40, b: 40 } },
  ];

  for (const sp of specs) {
    await sharp({ create: { width: 1200, height: 800, channels: 3, background: sp.bg } })
      .jpeg({ quality: 85 })
      .toFile(path.join(srcDir, sp.file));
  }

  const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  openDbs.push(dbCtx);
  const storage = new LocalFsStorageDriver(config.vaultDir);
  await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });

  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const byFile = (file: string) => versions.find((v) => v.originalFilename === file)!.assetId;

  const ids = {
    m1Cover: byFile('m1-cover.jpg'),
    m1Alt: byFile('m1-featured-noncover.jpg'),
    m2Cover: byFile('m2-cover.jpg'),
    m2Alt: byFile('m2-featured-noncover.jpg'),
    privOnly: byFile('private-only.jpg'),
    trashed: byFile('trashed-photo.jpg'),
  };

  const now = new Date().toISOString();

  // Mark public assets & featured flags so non-cover photos sort ahead in lightTableAssets
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public', isFeatured: 0, caption: 'M1 Cover' })
    .where(eq(schema.mediaAssets.id, ids.m1Cover))
    .run();
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public', isFeatured: 1, caption: 'M1 Non-Cover Featured' })
    .where(eq(schema.mediaAssets.id, ids.m1Alt))
    .run();
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public', isFeatured: 0, caption: 'M2 Cover' })
    .where(eq(schema.mediaAssets.id, ids.m2Cover))
    .run();
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public', isFeatured: 1, caption: 'M2 Non-Cover Featured' })
    .where(eq(schema.mediaAssets.id, ids.m2Alt))
    .run();
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'private', caption: 'SECRET_PRIVATE_PHOTO' })
    .where(eq(schema.mediaAssets.id, ids.privOnly))
    .run();
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public', deletedAt: now, caption: 'SECRET_TRASHED_PHOTO' })
    .where(eq(schema.mediaAssets.id, ids.trashed))
    .run();

  dbCtx.db
    .insert(schema.memories)
    .values([
      {
        id: 'db-mem-1',
        slug: 'public-harbor',
        title: 'Public Harbor',
        shortTitle: 'Harbor',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2026-06-01',
        coverAssetId: ids.m1Cover,
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'db-mem-2',
        slug: 'public-mountain',
        title: 'Public Mountain',
        shortTitle: 'Mountain',
        eventType: 'nature',
        datePrecision: 'day',
        dateStart: '2026-06-02',
        coverAssetId: ids.m2Cover,
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'db-mem-3',
        slug: 'private-journal',
        title: 'SECRET_PRIVATE_MEMORY',
        shortTitle: 'Private',
        eventType: 'daily',
        datePrecision: 'unknown',
        coverAssetId: ids.privOnly,
        visibility: 'private',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  dbCtx.db
    .insert(schema.memoryAssets)
    .values([
      { memoryId: 'db-mem-1', assetId: ids.m1Cover, sortOrder: 0, role: 'normal', createdAt: now },
      { memoryId: 'db-mem-1', assetId: ids.m1Alt, sortOrder: 1, role: 'hero', createdAt: now },
      { memoryId: 'db-mem-1', assetId: ids.trashed, sortOrder: 2, role: 'normal', createdAt: now },
      { memoryId: 'db-mem-2', assetId: ids.m2Cover, sortOrder: 0, role: 'normal', createdAt: now },
      { memoryId: 'db-mem-2', assetId: ids.m2Alt, sortOrder: 1, role: 'hero', createdAt: now },
      { memoryId: 'db-mem-3', assetId: ids.privOnly, sortOrder: 0, role: 'hero', createdAt: now },
    ])
    .run();

  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });
  const ownerToken = createOwnerSession(dbCtx, { ttlHours: 1 }).rawToken;
  const ownerCookie = `moments_session=${ownerToken}`;
  return { app, dbCtx, storage, config, ids, ownerCookie };
}

describe('Phase 08.6-R1 — Home Data Contract, Anti-Regression & Pool Identity Closure', () => {
  it('Track B: preserves non-empty lightTableAssets through HTTP and runtime schema parsing with zero key drops', async () => {
    const { app, ids, ownerCookie } = await buildIsolatedMultiPhotoArchive();
    const ownerHeaders = { Cookie: ownerCookie };

    const homeRes = await app.request('/api/v1/home', { headers: ownerHeaders });
    expect(homeRes.status).toBe(200);
    const rawHomeJson = (await homeRes.json()) as Record<string, unknown>;
    const home = homePayloadSchema.parse(rawHomeJson);

    const overviewRes = await app.request('/api/v1/cinema/overview', { headers: ownerHeaders });
    expect(overviewRes.status).toBe(200);
    const rawCinemaOverviewJson = (await overviewRes.json()) as Record<string, unknown>;
    const cinemaOverview = cinemaOverviewSchema.parse(rawCinemaOverviewJson);

    const filmRes = await app.request('/api/v1/cinema/memories/public-harbor', { headers: ownerHeaders });
    expect(filmRes.status).toBe(200);
    const rawCinemaFilmJson = (await filmRes.json()) as Record<string, unknown>;
    const cinemaFilm = cinemaFilmSchema.parse(rawCinemaFilmJson);

    assertNoSilentTopLevelKeyDrops(
      rawHomeJson,
      home as unknown as Record<string, unknown>,
      'GET /api/v1/home',
    );
    assertNoSilentTopLevelKeyDrops(
      rawCinemaOverviewJson,
      cinemaOverview as unknown as Record<string, unknown>,
      'GET /api/v1/cinema/overview',
    );
    assertNoSilentTopLevelKeyDrops(
      rawCinemaFilmJson,
      cinemaFilm as unknown as Record<string, unknown>,
      'GET /api/v1/cinema/memories/public-harbor',
    );

    // Verify exact pool survival, non-cover inclusion, palette, and media URL compliance
    const rawPool = (rawHomeJson as unknown as HomePayloadDTO).lightTableAssets;
    expect(rawPool.length).toBe(5);
    expect(home.lightTableAssets.length).toBe(rawPool.length);
    expect(home.lightTableAssets.map((i) => i.asset.id)).toEqual(rawPool.map((i) => i.asset.id));

    // Non-cover featured photos MUST survive and lead their respective memory rounds
    expect(home.lightTableAssets.map((i) => i.asset.id)).toContain(ids.m1Alt);
    expect(home.lightTableAssets.map((i) => i.asset.id)).toContain(ids.m2Alt);
    expect(home.lightTableAssets.map((i) => i.asset.id)).not.toContain(ids.trashed);

    for (const item of home.lightTableAssets) {
      expect(item.eventId).toBeTruthy();
      expect(item.eventSlug).toBeTruthy();
      expect(item.asset.eventId).toBe(item.eventId);
      expect(item.asset.ambientPalette).toBeTruthy();
      expect(isCompliantDerivativeUrl(item.asset.thumb)).toBe(true);
      for (const variant of item.asset.variants) {
        expect(isCompliantDerivativeUrl(variant.src)).toBe(true);
      }
    }

    // Legitimate empty pool (`[]`) passes validation cleanly
    const emptyPoolPayload: HomePayloadDTO = {
      ...home,
      scenes: [],
      recent: [],
      lightTableAssets: [],
      stats: { memoryCount: 0, assetCount: 0 },
    };
    const parsedEmpty = homePayloadSchema.parse(emptyPoolPayload);
    expect(parsedEmpty.lightTableAssets).toEqual([]);

    // Controlled Negative Test 1: missing `lightTableAssets` field MUST fail schema validation
    const missingFieldPayload = { ...rawHomeJson };
    delete missingFieldPayload.lightTableAssets;
    expect(() => homePayloadSchema.parse(missingFieldPayload)).toThrow();

    // Controlled Negative Test 2: simulate omitting `lightTableAssets` from runtime schema ->
    // our key-drop detector MUST catch the silent strip!
    const brokenSchema = homePayloadSchema.omit({ lightTableAssets: true });
    const strippedResult = brokenSchema.parse(rawHomeJson) as Record<string, unknown>;
    expect('lightTableAssets' in strippedResult).toBe(false);
    expect(() =>
      assertNoSilentTopLevelKeyDrops(rawHomeJson, strippedResult, 'NEGATIVE_MUTATION_OMIT_LIGHT_TABLE'),
    ).toThrow();
  });

  it('Track B/Security: enforces ArchiveVisibilityScope and cp=2 media revocation on non-empty lightTableAssets', async () => {
    const { app, dbCtx, ids, ownerCookie } = await buildIsolatedMultiPhotoArchive();
    const ownerHeaders = { Cookie: ownerCookie };

    // private_only blocks guest
    expect((await app.request('/api/v1/home')).status).toBe(401);

    // Switch to curated_public
    const modeRes = await app.request('/api/v1/studio/site-config', {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessMode: 'curated_public' }),
    });
    expect(modeRes.status).toBe(200);

    const guestRes = await app.request('/api/v1/home');
    expect(guestRes.status).toBe(200);
    expect(guestRes.headers.get('vary')).toContain('Cookie');
    const guestText = await guestRes.text();
    expect(guestText).not.toContain(ids.privOnly);
    expect(guestText).not.toContain(ids.trashed);
    expect(guestText).not.toContain('SECRET_');

    const guestParsed = homePayloadSchema.parse(JSON.parse(guestText));
    expect(guestParsed.lightTableAssets.map((i) => i.asset.id).sort()).toEqual(
      [ids.m1Cover, ids.m1Alt, ids.m2Cover, ids.m2Alt].sort(),
    );

    const sampleUrl = guestParsed.lightTableAssets[0]!.asset.thumb;
    expect(isCompliantDerivativeUrl(sampleUrl)).toBe(true);
    expect(new URL(sampleUrl, 'http://localhost').searchParams.get('cp')).toBe(
      String(DERIVATIVE_CACHE_POLICY_REV),
    );
    const mediaRes = await app.request(sampleUrl);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get('cache-control')).toBe('private, no-store');

    // Tighten public memories to private -> guest pool becomes legitimately `[]` and media URL returns 401
    dbCtx.db.update(schema.memories).set({ visibility: 'private' }).run();
    const tightenedRes = await app.request('/api/v1/home');
    expect(tightenedRes.status).toBe(200);
    const tightenedParsed = homePayloadSchema.parse(await tightenedRes.json());
    expect(tightenedParsed.lightTableAssets).toEqual([]);
    expect((await app.request(sampleUrl)).status).toBe(401);

    // Cinema schemas remain intact for owner
    const overviewParsed = cinemaOverviewSchema.parse(
      await (await app.request('/api/v1/cinema/overview', { headers: ownerHeaders })).json(),
    );
    expect(overviewParsed.items.length).toBe(3);
    const filmParsed = cinemaFilmSchema.parse(
      await (await app.request('/api/v1/cinema/memories/public-harbor', { headers: ownerHeaders })).json(),
    );
    expect(filmParsed.assets.length).toBe(2);
  });

  it('Track C: deduplicates photo pool strictly by DB memory row ID across 2500 photos / 30 memories / 20 curated', async () => {
    const { app, dbCtx, ids, ownerCookie } = await buildIsolatedMultiPhotoArchive();
    const ownerHeaders = { Cookie: ownerCookie };
    const now = new Date().toISOString();

    const sourceAsset = dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.id, ids.m1Cover))
      .get()!;
    const sourceThumb = dbCtx.db
      .select()
      .from(schema.mediaVariants)
      .where(eq(schema.mediaVariants.assetId, ids.m1Cover))
      .all()
      .find((v) => v.purpose === 'thumb')!;

    const totalPhotos = 2500;
    const memoryCount = 30;
    // Mix curated selection keys: first 10 by slug, next 10 by DB row ID to test canonical identity resolution
    const curatedMixedKeys = [
      ...Array.from({ length: 10 }, (_, i) => `scale-reel-${i}`),
      ...Array.from({ length: 10 }, (_, i) => `row-${i + 10}`),
    ];
    const expectedFirst20Slugs = Array.from({ length: 20 }, (_, i) => `scale-reel-${i}`);

    dbCtx.sqlite.transaction(() => {
      dbCtx.db.delete(schema.memoryAssets).run();
      dbCtx.db.delete(schema.memories).run();
      for (let i = 0; i < memoryCount; i++) {
        dbCtx.db
          .insert(schema.memories)
          .values({
            id: `row-${i}`,
            slug: `scale-reel-${i}`,
            title: 'Identical Display Title', // intentionally identical title to prove dedup NEVER uses title
            shortTitle: 'Same',
            datePrecision: 'unknown',
            eventType: 'daily',
            visibility: 'private',
            sourceOrigin: 'archive',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
      for (let i = 0; i < totalPhotos; i++) {
        const aid = `scale-asset-${i}`;
        dbCtx.db
          .insert(schema.mediaAssets)
          .values({
            ...sourceAsset,
            id: aid,
            currentFileVersionId: null,
            ambientPaletteJson: null,
            locationId: null,
            isFeatured: 0,
          })
          .run();
        dbCtx.db
          .insert(schema.mediaVariants)
          .values({
            ...sourceThumb,
            id: `scale-thumb-${i}`,
            assetId: aid,
            fileVersionId: null,
          })
          .run();
        dbCtx.db
          .insert(schema.memoryAssets)
          .values({
            memoryId: `row-${i % memoryCount}`,
            assetId: aid,
            sortOrder: i,
            role: 'normal',
            createdAt: now,
          })
          .run();
      }
    })();

    const saved = await app.request('/api/v1/studio/home-curation', {
      method: 'PUT',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recentMemoryIds: curatedMixedKeys }),
    });
    expect(saved.status).toBe(200);

    const res = await app.request('/api/v1/home', { headers: ownerHeaders });
    expect(res.status).toBe(200);
    const home = homePayloadSchema.parse(await res.json());

    expect(home.stats.assetCount).toBe(totalPhotos);
    expect(home.recent.map((m) => m.id)).toEqual(expectedFirst20Slugs);
    expect(home.lightTableAssets).toHaveLength(24);
    // Studio curation order MUST come first
    expect(home.lightTableAssets.slice(0, 20).map((i) => i.eventId)).toEqual(expectedFirst20Slugs);
    // All 24 first-round slots MUST cover 24 distinct memories (no duplicate queueing of row-0..3)
    const distinctMemories = new Set(home.lightTableAssets.map((i) => i.eventId));
    expect(distinctMemories.size).toBe(24);
    // Missing dates, places, and stored palettes degrade cleanly
    expect(
      home.lightTableAssets.every(
        (i) => i.date.precision === 'unknown' && i.place == null && Boolean(i.asset.ambientPalette),
      ),
    ).toBe(true);
  }, 20000);

  it('Track C: handles < 24 memories round-robin supplement, shared assets, single photo, and empty archive', async () => {
    const { app, dbCtx, ids, ownerCookie } = await buildIsolatedMultiPhotoArchive();
    const ownerHeaders = { Cookie: ownerCookie };
    const now = new Date().toISOString();

    // Link m1Alt into BOTH db-mem-1 and db-mem-2 to verify shared asset is never duplicated in lightTableAssets
    dbCtx.db
      .insert(schema.memoryAssets)
      .values({ memoryId: 'db-mem-2', assetId: ids.m1Alt, sortOrder: 0, role: 'hero', createdAt: now })
      .onConflictDoNothing()
      .run();

    const multiHome = homePayloadSchema.parse(
      await (await app.request('/api/v1/home', { headers: ownerHeaders })).json(),
    );
    const assetIds = multiHome.lightTableAssets.map((i) => i.asset.id);
    expect(new Set(assetIds).size).toBe(assetIds.length);
    // First 3 slots cover all 3 distinct visible memories before round 2 supplements additional photos
    expect(new Set(multiHome.lightTableAssets.slice(0, 3).map((i) => i.eventId)).size).toBe(3);
    expect(multiHome.lightTableAssets.length).toBe(5);

    // Single memory / single photo edge case
    dbCtx.sqlite.transaction(() => {
      dbCtx.db.delete(schema.memoryAssets).run();
      dbCtx.db.delete(schema.memories).run();
      dbCtx.db
        .insert(schema.memories)
        .values({
          id: 'solo-row',
          slug: 'solo-slug',
          title: 'Solo Memory',
          shortTitle: 'Solo',
          eventType: 'daily',
          datePrecision: 'unknown',
          visibility: 'private',
          sourceOrigin: 'archive',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      dbCtx.db
        .insert(schema.memoryAssets)
        .values({ memoryId: 'solo-row', assetId: ids.m1Cover, sortOrder: 0, role: 'normal', createdAt: now })
        .run();
    })();

    const soloHome = homePayloadSchema.parse(
      await (await app.request('/api/v1/home', { headers: ownerHeaders })).json(),
    );
    expect(soloHome.lightTableAssets).toHaveLength(1);
    expect(soloHome.lightTableAssets[0]!.asset.id).toBe(ids.m1Cover);
    expect(soloHome.lightTableAssets[0]!.eventId).toBe('solo-slug');

    // Empty archive edge case
    dbCtx.sqlite.transaction(() => {
      dbCtx.db.delete(schema.memoryAssets).run();
      dbCtx.db.delete(schema.memories).run();
    })();
    const emptyHome = homePayloadSchema.parse(
      await (await app.request('/api/v1/home', { headers: ownerHeaders })).json(),
    );
    expect(emptyHome.lightTableAssets).toEqual([]);
  });
});
