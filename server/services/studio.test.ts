import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../app';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { buildCinemaTimeline } from '../../shared/cinema';
import type {
  CinemaFilmDTO,
  CinemaOverviewDTO,
  HomeCurationConfigDTO,
  HomePayloadDTO,
  MemoryDetailDTO,
  MemoryEventDTO,
  PaginatedResult,
  PlacesOverviewDTO,
  StudioAssetDTO,
  StudioAudioLibraryDTO,
  StudioGalleryDTO,
  StudioImportBatchResultDTO,
  StudioLifeArchiveDTO,
  StudioLifeStageDTO,
  StudioTagDTO,
  TimelineOverviewDTO,
} from '../../shared/types';

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

const tmpDirs: string[] = [];

function makeTempEnv() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-studio-test-'));
  tmpDirs.push(dataDir);
  const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);
  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });
  return { dataDir, config, dbCtx, storage, app };
}

async function makeSyntheticJpeg(w: number, h: number, rgb: [number, number, number]): Promise<Buffer> {
  return sharp({
    create: {
      width: w,
      height: h,
      channels: 3,
      background: { r: rgb[0], g: rgb[1], b: rgb[2] },
    },
  })
    .jpeg({ quality: 88 })
    .toBuffer();
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 08.4.1 MOMENTS Studio API, upload ingest, non-destructive curation & front-stage sync', () => {
  it('enforces private_only 401 isolation on all Studio endpoints for unauthenticated requests', async () => {
    const { dbCtx, app } = makeTempEnv();
    try {
      const checks = await Promise.all([
        app.request('/api/v1/studio/overview'),
        app.request('/api/v1/studio/assets'),
        app.request('/api/v1/studio/memories'),
        app.request('/api/v1/studio/tags'),
        app.request('/api/v1/studio/memories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Unauthorized' }),
        }),
        app.request('/api/v1/studio/tags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: '夜景' }),
        }),
        app.request('/api/v1/studio/assets/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assetIds: ['fake'] }),
        }),
      ]);
      for (const res of checks) {
        expect(res.status).toBe(401);
      }
    } finally {
      dbCtx.close();
    }
  });

  it('supports full workflow: batch import with dedup & error isolation -> create memory -> add/reorder/cover/unlink -> tags -> unified front-stage sync', async () => {
    const { dbCtx, storage, app } = makeTempEnv();
    try {
      // 1. Setup owner & capture session cookie
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'studio-secret-password-2026', displayName: 'Owner' }),
      });
      expect(setupRes.status).toBe(201);
      const cookie = setupRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      expect(cookie).toContain('moments_session=');

      const authHeaders = { Cookie: cookie };
      const jsonHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      // 2. Batch import: 2 valid JPEGs + 1 corrupt unsupported text file
      const jpg1 = await makeSyntheticJpeg(1600, 1000, [198, 128, 86]);
      const jpg2 = await makeSyntheticJpeg(1200, 1600, [68, 114, 158]);
      const badFile = Buffer.from('not a real photograph', 'utf-8');

      const fd1 = new FormData();
      fd1.append('files', new File([jpg1], 'harbor-sunset.jpg', { type: 'image/jpeg' }));
      fd1.append('files', new File([jpg2], 'street-lantern.jpg', { type: 'image/jpeg' }));
      fd1.append('files', new File([badFile], 'broken-note.txt', { type: 'text/plain' }));

      const importRes = await app.request('/api/v1/studio/assets/import', {
        method: 'POST',
        headers: authHeaders,
        body: fd1,
      });
      expect(importRes.status).toBe(201);
      const importData = await readJson<StudioImportBatchResultDTO>(importRes);
      expect(importData.status).toBe('completed_with_errors');
      expect(importData.imported).toBe(2);
      expect(importData.failed).toBe(1);
      expect(importData.items[2].status).toBe('failed');
      expect(importData.items[2].errorCode).toBe('UNSUPPORTED_FORMAT');

      const asset1 = importData.items[0].asset!;
      const asset2 = importData.items[1].asset!;
      expect(asset1.id).toBeTruthy();
      expect(asset1.originalFilename).toBe('harbor-sunset.jpg');
      expect(asset1.ambientPalette).toBeTruthy();
      expect(asset1.ambientPalette?.primary).toHaveLength(3);
      expect(asset1.variants.some((v) => v.purpose === 'thumb')).toBe(true);

      // 3. Re-importing identical file must deduplicate via SHA-256 without creating a second asset
      const fdDup = new FormData();
      fdDup.append('files', new File([jpg1], 'harbor-sunset-copy.jpg', { type: 'image/jpeg' }));
      const dupRes = await app.request('/api/v1/studio/assets/import', {
        method: 'POST',
        headers: authHeaders,
        body: fdDup,
      });
      expect(dupRes.status).toBe(200);
      const dupData = await readJson<StudioImportBatchResultDTO>(dupRes);
      expect(dupData.imported).toBe(0);
      expect(dupData.deduplicated).toBe(1);
      expect(dupData.items[0].assetId).toBe(asset1.id);

      // 4. Create photo-level tags & test duplicate 409 handling + rename
      const tagRes = await app.request('/api/v1/studio/tags', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: '黄昏海风', category: 'mood' }),
      });
      expect(tagRes.status).toBe(201);
      const tag1 = await readJson<StudioTagDTO>(tagRes);

      const tagDupRes = await app.request('/api/v1/studio/tags', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: '黄昏海风', category: 'mood' }),
      });
      expect(tagDupRes.status).toBe(409);

      const tagRenameRes = await app.request(`/api/v1/studio/tags/${tag1.id}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ name: '海岸日落', category: 'theme' }),
      });
      expect(tagRenameRes.status).toBe(200);
      expect((await readJson<StudioTagDTO>(tagRenameRes)).name).toBe('海岸日落');

      // 5. Batch update assets: attach tag + mark featured + set place
      const batchRes = await app.request('/api/v1/studio/assets/batch', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          assetIds: [asset1.id, asset2.id],
          addTagIds: [tag1.id],
          isFeatured: true,
          placeName: '杭州',
          placeRegion: '中国 · 浙江',
        }),
      });
      expect(batchRes.status).toBe(200);
      expect((await readJson<{ updatedCount: number }>(batchRes)).updatedCount).toBe(2);

      // Verify library filter by tag & featured
      const libRes = await app.request(
        `/api/v1/studio/assets?tagId=${encodeURIComponent(tag1.id)}&featured=only`,
        { headers: authHeaders },
      );
      expect(libRes.status).toBe(200);
      const libData = await readJson<PaginatedResult<StudioAssetDTO>>(libRes);
      expect(libData.total).toBe(2);
      expect(libData.items[0].isFeatured).toBe(true);
      expect(libData.items[0].place?.coordSource).toBe('reference_gazetteer');

      // 6. Create memory with partial month date, location, milestone, and photos
      const createMemRes = await app.request('/api/v1/studio/memories', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          title: '西湖秋色漫步',
          eventType: 'travel',
          summary: '十月西湖边与晚风',
          datePrecision: 'month',
          dateStart: '2026-10',
          placeName: '杭州',
          placeRegion: '中国 · 浙江',
          isMilestone: true,
          lifeStage: '秋日旅程',
          tagIds: [tag1.id],
          assetIds: [asset1.id, asset2.id],
          coverAssetId: asset1.id,
        }),
      });
      expect(createMemRes.status).toBe(201);
      const createdMem = await readJson<{
        ok: boolean;
        memoryId: string;
        slug: string;
        detail: MemoryDetailDTO;
      }>(createMemRes);
      expect(createdMem.slug).toBeTruthy();
      expect(createdMem.detail.event.title).toBe('西湖秋色漫步');
      expect(createdMem.detail.event.isMilestone).toBe(true);
      expect(createdMem.detail.event.lifeStage).toBe('秋日旅程');
      expect(createdMem.detail.event.coverId).toBe(asset1.id);

      // Reorder photos & change cover to asset2
      const reorderRes = await app.request(`/api/v1/studio/memories/${createdMem.slug}/order`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ assetIds: [asset2.id, asset1.id] }),
      });
      expect(reorderRes.status).toBe(200);

      const patchMemRes = await app.request(`/api/v1/studio/memories/${createdMem.slug}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({
          coverAssetId: asset2.id,
          coverFocal: { x: 0.35, y: 0.4 },
          coverMobileFocal: { x: 0.5, y: 0.3 },
        }),
      });
      expect(patchMemRes.status).toBe(200);

      // 7. Verify ALL 5 front-stage modules see the updated memory via unified data layer!
      const [homeRes, exploreRes, timelineRes, placesRes, cinemaRes] = await Promise.all([
        app.request('/api/v1/home', { headers: authHeaders }),
        app.request('/api/v1/memories', { headers: authHeaders }),
        app.request('/api/v1/timeline/overview', { headers: authHeaders }),
        app.request('/api/v1/places/overview', { headers: authHeaders }),
        app.request('/api/v1/cinema/overview', { headers: authHeaders }),
      ]);
      expect(homeRes.status).toBe(200);
      expect((await readJson<HomePayloadDTO>(homeRes)).stats.memoryCount).toBe(1);

      const exploreJson = await readJson<PaginatedResult<MemoryEventDTO>>(exploreRes);
      expect(exploreJson.items[0].slug).toBe(createdMem.slug);
      expect(exploreJson.items[0].coverId).toBe(asset2.id);
      expect(exploreJson.items[0].mediaIds).toEqual([asset2.id, asset1.id]);

      const timelineJson = await readJson<TimelineOverviewDTO>(timelineRes);
      expect(timelineJson.years[0].year).toBe(2026);
      expect(timelineJson.years[0].months.find((m) => m.month === 10)?.eventCount).toBe(1);

      const placesJson = await readJson<PlacesOverviewDTO>(placesRes);
      expect(placesJson.locations.some((l) => l.name === '杭州')).toBe(true);

      const cinemaJson = await readJson<CinemaOverviewDTO>(cinemaRes);
      expect(cinemaJson.items[0].event.slug).toBe(createdMem.slug);

      // 8. Non-destructive unlink: removing asset2 from memory MUST NOT delete asset2 or its physical file!
      const [fileVerBefore] = dbCtx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.assetId, asset2.id))
        .all();
      expect(await storage.exists(fileVerBefore.storageKey)).toBe(true);

      const unlinkRes = await app.request(`/api/v1/studio/memories/${createdMem.slug}/assets/${asset2.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      expect(unlinkRes.status).toBe(200);
      const unlinkJson = await readJson<{
        ok: boolean;
        removed: boolean;
        remaining: number;
        detail: MemoryDetailDTO;
      }>(unlinkRes);
      expect(unlinkJson.removed).toBe(true);
      expect(unlinkJson.remaining).toBe(1);
      // Cover safely switched to remaining asset1
      expect(unlinkJson.detail.event.coverId).toBe(asset1.id);

      // Verify asset2 still exists in DB and vault original is completely untouched!
      const asset2StillThere = await app.request(`/api/v1/studio/assets/${asset2.id}`, {
        headers: authHeaders,
      });
      expect(asset2StillThere.status).toBe(200);
      expect(await storage.exists(fileVerBefore.storageKey)).toBe(true);
    } finally {
      dbCtx.close();
    }
  });
});

function makeSyntheticWav(durationSec = 1): Buffer {
  const sampleRate = 8000;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 8000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

describe('Phase 08.4.2 Creative Curation API (Home, Gallery, Cinema, Audio, Life Archive & Date Provenance)', () => {
  it('enforces 401 unauthorized isolation on all Phase 08.4.2 curation endpoints', async () => {
    const { dbCtx, app } = makeTempEnv();
    try {
      const checks = await Promise.all([
        app.request('/api/v1/studio/home-curation'),
        app.request('/api/v1/studio/home-curation', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }),
        app.request('/api/v1/studio/home-curation/reset', { method: 'POST' }),
        app.request('/api/v1/studio/gallery'),
        app.request('/api/v1/studio/gallery/order', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assetIds: [] }),
        }),
        app.request('/api/v1/studio/cinema/memories/fake/reset', { method: 'POST' }),
        app.request('/api/v1/studio/audio'),
        app.request('/api/v1/studio/audio/slots/urban_light/restore-fallback', { method: 'POST' }),
        app.request('/api/v1/studio/life'),
        app.request('/api/v1/studio/life/stages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: '大学时期' }),
        }),
      ]);
      for (const res of checks) {
        expect(res.status).toBe(401);
      }
    } finally {
      dbCtx.close();
    }
  });

  it('persists Home curation, Gallery order, Cinema custom/auto reset, Audio library slots, Life stages & photo date provenance without data loss', async () => {
    const { dbCtx, app } = makeTempEnv();
    try {
      // 1. Setup owner
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'curation-secret-2026', displayName: 'Owner' }),
      });
      expect(setupRes.status).toBe(201);
      const cookie = setupRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      const authHeaders = { Cookie: cookie };
      const jsonHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      // 2. Import 3 synthetic photos & create 2 memories
      const fd = new FormData();
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1600, 1000, [190, 120, 80])], 'a.jpg', { type: 'image/jpeg' }),
      );
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1500, 1000, [70, 110, 150])], 'b.jpg', { type: 'image/jpeg' }),
      );
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1200, 1500, [85, 135, 95])], 'c.jpg', { type: 'image/jpeg' }),
      );
      const imp = await readJson<StudioImportBatchResultDTO>(
        await app.request('/api/v1/studio/assets/import', { method: 'POST', headers: authHeaders, body: fd }),
      );
      expect(imp.imported).toBe(3);
      const [a1, a2, a3] = imp.items.map((i) => i.asset!);

      // Seed EXIF date on a1 directly in DB to verify exif -> manual -> restoreExifDate provenance flow
      dbCtx.db
        .update(schema.mediaAssets)
        .set({
          takenAt: '2025-05-01T10:00:00',
          takenPrecision: 'exact',
          takenSource: 'exif',
          exifTakenAt: '2025-05-01T10:00:00',
        })
        .where(eq(schema.mediaAssets.id, a1.id))
        .run();

      const mem1 = await readJson<{ slug: string; memoryId: string }>(
        await app.request('/api/v1/studio/memories', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            title: '海湾初遇',
            eventType: 'travel',
            summary: '第一组策展记忆',
            datePrecision: 'month',
            dateStart: '2026-07',
            assetIds: [a1.id, a2.id, a3.id],
            coverAssetId: a1.id,
          }),
        }),
      );
      const mem2 = await readJson<{ slug: string; memoryId: string }>(
        await app.request('/api/v1/studio/memories', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            title: '山谷漫步',
            eventType: 'nature',
            summary: '第二组策展记忆',
            datePrecision: 'year',
            dateStart: '2026',
            assetIds: [a2.id],
          }),
        }),
      );

      // --- F4: Date Provenance & EXIF Restore ---
      // a2 has no capture date -> should expose takenSource='unknown' and read-only memoryDateRef
      const a2Before = await readJson<StudioAssetDTO>(
        await app.request(`/api/v1/studio/assets/${a2.id}`, { headers: authHeaders }),
      );
      expect(a2Before.takenSource).toBe('unknown');
      expect(a2Before.takenPrecision).toBe('unknown');
      expect(a2Before.memoryDateRef?.memoryTitle).toBeTruthy();

      // Manually override a1's EXIF date -> takenSource='manual', exifTakenAt preserved
      const a1Manual = await readJson<{ ok: boolean; asset: StudioAssetDTO }>(
        await app.request(`/api/v1/studio/assets/${a1.id}`, {
          method: 'PATCH',
          headers: jsonHeaders,
          body: JSON.stringify({ takenPrecision: 'day', takenAt: '2025-05-03' }),
        }),
      );
      expect(a1Manual.asset.takenSource).toBe('manual');
      expect(a1Manual.asset.takenAt).toBe('2025-05-03');
      expect(a1Manual.asset.exifTakenAt).toBe('2025-05-01T10:00:00');

      // Restore EXIF date -> reverts back to exif
      const a1Restored = await readJson<{ ok: boolean; asset: StudioAssetDTO }>(
        await app.request(`/api/v1/studio/assets/${a1.id}`, {
          method: 'PATCH',
          headers: jsonHeaders,
          body: JSON.stringify({ restoreExifDate: true }),
        }),
      );
      expect(a1Restored.asset.takenSource).toBe('exif');
      expect(a1Restored.asset.takenAt).toBe('2025-05-01T10:00:00');

      // --- Track A: Home Curation ---
      const homeSaveRes = await app.request('/api/v1/studio/home-curation', {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({
          heroEyebrow: 'PERSONAL ARCHIVE',
          heroTitle: '此间光影',
          heroSubtitle: '由 Studio 自主策展的首页叙事',
          narrativeCaption: '定格此时此刻',
          recentTitle: '精选旅程',
          recentDescription: '最近整理的摄影记忆',
          recentEnabled: true,
          rediscoverTitle: '重访时光',
          rediscoverDescription: '再次打开过往的风景',
          rediscoverEnabled: false,
          scenes: [
            {
              memoryId: mem2.slug,
              enabled: true,
              coverAssetId: a2.id,
              coverFocal: { x: 0.3, y: 0.4 },
              coverMobileFocal: { x: 0.6, y: 0.25 },
            },
            {
              memoryId: mem1.slug,
              enabled: true,
              coverAssetId: a3.id,
              coverFocal: { x: 0.5, y: 0.5 },
              coverMobileFocal: null,
            },
          ],
          stageMemoryIds: [mem1.slug, mem2.slug],
          recentMemoryIds: [mem2.slug, mem1.slug],
        }),
      });
      expect(homeSaveRes.status).toBe(200);

      const liveHome = await readJson<HomePayloadDTO>(
        await app.request('/api/v1/home', { headers: authHeaders }),
      );
      expect(liveHome.curation?.heroTitle).toBe('此间光影');
      expect(liveHome.curation?.rediscoverEnabled).toBe(false);
      expect(liveHome.scenes[0].slug).toBe(mem2.slug);
      expect(liveHome.scenes[0].coverFocal).toEqual({ x: 0.3, y: 0.4 });
      expect(liveHome.scenes[0].coverMobileFocal).toEqual({ x: 0.6, y: 0.25 });
      expect(liveHome.scenes[1].coverId).toBe(a3.id);
      expect(liveHome.recent[0].slug).toBe(mem2.slug);
      expect(liveHome.stageEvents?.[0].slug).toBe(mem1.slug);

      // Reset Home curation defaults -> restores default copy without deleting any media
      const resetHomeRes = await app.request('/api/v1/studio/home-curation/reset', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(resetHomeRes.status).toBe(200);
      const resetCfg = await readJson<HomeCurationConfigDTO>(resetHomeRes);
      expect(resetCfg.heroTitle).toBe('生活，仍在继续。');
      expect(resetCfg.scenes).toEqual([]);
      const assetsAfterReset = await readJson<PaginatedResult<StudioAssetDTO>>(
        await app.request('/api/v1/studio/assets', { headers: authHeaders }),
      );
      expect(assetsAfterReset.total).toBe(3);

      // --- Track B: Gallery Curation ---
      await app.request('/api/v1/studio/assets/batch', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ assetIds: [a1.id, a2.id, a3.id], isFeatured: true }),
      });
      await app.request(`/api/v1/studio/assets/${a3.id}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ galleryCaption: '海风吹过的静谧构图' }),
      });
      const reorderGalRes = await app.request('/api/v1/studio/gallery/order', {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ assetIds: [a3.id, a1.id, a2.id] }),
      });
      expect(reorderGalRes.status).toBe(200);
      const gallery = await readJson<StudioGalleryDTO>(
        await app.request('/api/v1/studio/gallery', { headers: authHeaders }),
      );
      expect(gallery.featured.map((f) => f.id)).toEqual([a3.id, a1.id, a2.id]);
      expect(gallery.featured[0].galleryCaption).toBe('海风吹过的静谧构图');
      expect(gallery.featured[0].galleryRank).toBe(1);

      // --- Track C: Cinema Studio (Custom vs Auto Choreography & Photo Subset) ---
      const filmBefore = await readJson<CinemaFilmDTO>(
        await app.request(`/api/v1/cinema/memories/${mem1.slug}`, { headers: authHeaders }),
      );
      expect(filmBefore.activeConfig.isCustom).toBe(false);
      const timelineBefore = buildCinemaTimeline({
        event: filmBefore.event,
        assets: filmBefore.assets,
        config: filmBefore.activeConfig,
        availableTracks: filmBefore.tracks,
      });
      expect(timelineBefore.includedPhotoCount).toBe(3);

      const saveCinemaRes = await app.request(`/api/v1/studio/cinema/memories/${mem1.slug}`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({
          theme: 'urban_light',
          pace: 'rhythmic',
          titleOverride: '海湾夜色短片',
          openingText: '慢放的一段海岸旅程',
          assetOrder: [a3.id, a1.id],
          highlightIds: [a3.id],
        }),
      });
      expect(saveCinemaRes.status).toBe(200);
      const filmCustom = await readJson<CinemaFilmDTO>(
        await app.request(`/api/v1/cinema/memories/${mem1.slug}`, { headers: authHeaders }),
      );
      expect(filmCustom.activeConfig.isCustom).toBe(true);
      expect(filmCustom.activeConfig.titleOverride).toBe('海湾夜色短片');
      // Only the 2 selected photos participate, in exact order
      const timelineCustom = buildCinemaTimeline({
        event: filmCustom.event,
        assets: filmCustom.assets,
        config: filmCustom.activeConfig,
        availableTracks: filmCustom.tracks,
      });
      expect(timelineCustom.includedPhotoCount).toBe(2);
      const photoIdsInTimeline = timelineCustom.scenes.flatMap((s) => s.assets.map((a) => a.id));
      expect(photoIdsInTimeline).toContain(a3.id);
      expect(photoIdsInTimeline).toContain(a1.id);
      expect(photoIdsInTimeline).not.toContain(a2.id);

      const resetCinemaRes = await app.request(`/api/v1/studio/cinema/memories/${mem1.slug}/reset`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(resetCinemaRes.status).toBe(200);
      const filmReset = await readJson<CinemaFilmDTO>(
        await app.request(`/api/v1/cinema/memories/${mem1.slug}`, { headers: authHeaders }),
      );
      expect(filmReset.activeConfig.isCustom).toBe(false);
      const timelineReset = buildCinemaTimeline({
        event: filmReset.event,
        assets: filmReset.assets,
        config: filmReset.activeConfig,
        availableTracks: filmReset.tracks,
      });
      expect(timelineReset.includedPhotoCount).toBe(3);

      // --- Track D: Private Audio Library ---
      const wavFd = new FormData();
      wavFd.append('file', new File([makeSyntheticWav(1)], 'studio-theme-test.wav', { type: 'audio/wav' }));
      wavFd.append('title', '城市夜航测试配乐');
      wavFd.append('boundTheme', 'urban_light');
      wavFd.append('bpm', '104');
      wavFd.append('durationMs', '1000');
      const uploadAudioRes = await app.request('/api/v1/studio/cinema/audio', {
        method: 'POST',
        headers: authHeaders,
        body: wavFd,
      });
      expect(uploadAudioRes.status).toBe(201);

      const audioLib1 = await readJson<StudioAudioLibraryDTO>(
        await app.request('/api/v1/studio/audio', { headers: authHeaders }),
      );
      const uploadedTrack = audioLib1.customTracks.find((t) => t.title === '城市夜航测试配乐');
      expect(uploadedTrack).toBeTruthy();
      expect(uploadedTrack?.sha256).toHaveLength(64);
      expect(uploadedTrack?.boundTheme).toBe('urban_light');
      expect(audioLib1.themeSlots.find((s) => s.theme === 'urban_light')?.boundTrackId).toBe(
        uploadedTrack?.id,
      );

      // Restore built-in fallback -> unbinds slot, preserves custom audio track non-destructively!
      const restoreSlotRes = await app.request('/api/v1/studio/audio/slots/urban_light/restore-fallback', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(restoreSlotRes.status).toBe(200);
      const audioLib2 = await readJson<StudioAudioLibraryDTO>(
        await app.request('/api/v1/studio/audio', { headers: authHeaders }),
      );
      expect(audioLib2.themeSlots.find((s) => s.theme === 'urban_light')?.boundTrackId).toBeNull();
      expect(audioLib2.customTracks.some((t) => t.id === uploadedTrack?.id)).toBe(true);

      // --- Track E: Life Archive ---
      const stage1 = await readJson<StudioLifeStageDTO>(
        await app.request('/api/v1/studio/life/stages', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ name: '大学时期', periodLabel: '2021 — 2025', description: '校园与远行' }),
        }),
      );
      const stage2 = await readJson<StudioLifeStageDTO>(
        await app.request('/api/v1/studio/life/stages', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ name: '工作初期', periodLabel: '2025 至今' }),
        }),
      );

      // Assign memory to stage1 + mark milestone
      await app.request(`/api/v1/studio/memories/${mem1.slug}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ lifeStage: '大学时期', isMilestone: true }),
      });

      // Rename stage1 -> must automatically sync assigned memory's lifeStage!
      const renamedRes = await app.request(`/api/v1/studio/life/stages/${stage1.id}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ name: '求学岁月' }),
      });
      expect(renamedRes.status).toBe(200);

      // Reorder stages
      const reorderStagesRes = await app.request('/api/v1/studio/life/stages/order', {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ stageIds: [stage2.id, stage1.id] }),
      });
      expect(reorderStagesRes.status).toBe(200);

      const lifeArchive = await readJson<StudioLifeArchiveDTO>(
        await app.request('/api/v1/studio/life', { headers: authHeaders }),
      );
      expect(lifeArchive.stages.map((s) => s.name)).toEqual(['工作初期', '求学岁月']);
      expect(lifeArchive.memories.find((m) => m.event.slug === mem1.slug)?.event.lifeStage).toBe('求学岁月');
      expect(lifeArchive.memories.find((m) => m.event.slug === mem1.slug)?.event.isMilestone).toBe(true);

      // --- IA085-04: Owner-protected by-ID asset detail for targets outside current page + trash/invalid/unauth ---
      const page1 = await readJson<PaginatedResult<StudioAssetDTO>>(
        await app.request('/api/v1/studio/assets?limit=1', { headers: authHeaders }),
      );
      expect(page1.items.length).toBe(1);
      const outOfPageAsset = [a1, a2, a3].find((a) => a.id !== page1.items[0].id)!;

      // Unauthorized guest gets 401
      const unauthDetail = await app.request(`/api/v1/studio/assets/${outOfPageAsset.id}`);
      expect(unauthDetail.status).toBe(401);

      // Invalid ID gets 400
      const badIdDetail = await app.request('/api/v1/studio/assets/bad!id', { headers: authHeaders });
      expect(badIdDetail.status).toBe(400);

      // Missing ID gets 404 ASSET_NOT_FOUND
      const missingDetail = await app.request('/api/v1/studio/assets/nonexistent-asset-id', {
        headers: authHeaders,
      });
      expect(missingDetail.status).toBe(404);
      const missingBody = await readJson<{ error: { code: string } }>(missingDetail);
      expect(missingBody.error.code).toBe('ASSET_NOT_FOUND');

      // Out-of-page target resolves cleanly with full StudioAssetDTO
      const targetDetailRes = await app.request(`/api/v1/studio/assets/${outOfPageAsset.id}`, {
        headers: authHeaders,
      });
      expect(targetDetailRes.status).toBe(200);
      const targetDetail = await readJson<StudioAssetDTO>(targetDetailRes);
      expect(targetDetail.id).toBe(outOfPageAsset.id);

      // Soft-deleted target returns 404 ASSET_IN_TRASH for owner
      const trashRes = await app.request('/api/v1/studio/trash/delete', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ entityType: 'asset', entityId: outOfPageAsset.id }),
      });
      expect(trashRes.status).toBe(200);
      const trashedDetailRes = await app.request(`/api/v1/studio/assets/${outOfPageAsset.id}`, {
        headers: authHeaders,
      });
      expect(trashedDetailRes.status).toBe(404);
      const trashedBody = await readJson<{ error: { code: string } }>(trashedDetailRes);
      expect(trashedBody.error.code).toBe('ASSET_IN_TRASH');
    } finally {
      dbCtx.close();
    }
  });
});
