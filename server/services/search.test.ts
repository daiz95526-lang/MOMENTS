import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { eq } from 'drizzle-orm';
import { loadServerConfig, ensureDataLayout } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import type {
  GalleryOverviewDTO,
  GlobalSearchResultDTO,
  HomePayloadDTO,
  TimelineOverviewDTO,
} from '../../shared/types';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/moments_session=([^;]+)/);
  return match ? `moments_session=${match[1]}` : '';
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows handle cleanup delay
    }
  }
});

describe('GET /api/v1/search (Phase 08.5.3 Local Global Memory Search)', () => {
  it('enforces private_only 401, searches local memories/photos/places/tags/years/lifeStages, and excludes trashed items', async () => {
    const dataDir = makeTmpDir('moments-search-data-');
    const srcDir = makeTmpDir('moments-search-src-');

    await sharp({
      create: { width: 1000, height: 700, channels: 3, background: { r: 210, g: 145, b: 95 } },
    })
      .jpeg({ quality: 84 })
      .toFile(path.join(srcDir, 'kyoto-autumn.jpg'));

    await sharp({
      create: { width: 900, height: 900, channels: 3, background: { r: 80, g: 120, b: 170 } },
    })
      .jpeg({ quality: 84 })
      .toFile(path.join(srcDir, 'trashed-shot.jpg'));

    const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
    const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
    const byName = new Map(versions.map((v) => [v.originalFilename, v.assetId]));
    const kyotoAssetId = byName.get('kyoto-autumn.jpg')!;
    const trashedAssetId = byName.get('trashed-shot.jpg')!;

    const now = new Date().toISOString();
    const placeId = 'loc-kyoto';
    dbCtx.db
      .insert(schema.locations)
      .values({
        id: placeId,
        name: '京都鸭川',
        region: '日本',
        countryName: '日本',
        lat: 35.0116,
        lng: 135.7681,
        geoPrecision: 'city',
        coordSource: 'manual_confirmed',
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const stageId = ulid();
    dbCtx.db
      .insert(schema.lifeStages)
      .values({
        id: stageId,
        name: '远行与山海',
        periodLabel: '2025 – 2026',
        description: '跨越季节的旅途记忆',
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const tagId = ulid();
    dbCtx.db
      .insert(schema.tags)
      .values({ id: tagId, name: '京都秋枫', createdAt: now })
      .run();

    const memId = ulid();
    dbCtx.db
      .insert(schema.memories)
      .values({
        id: memId,
        slug: 'kyoto-autumn-walk',
        title: '京都鸭川秋行',
        shortTitle: '京都秋行',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2025-11-12',
        dateEnd: '2025-11-14',
        primaryLocationId: placeId,
        summary: '微凉河风与满岸枫叶。',
        coverAssetId: kyotoAssetId,
        visibility: 'private',
        isMilestone: 1,
        lifeStage: '远行与山海',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    dbCtx.db
      .insert(schema.memoryAssets)
      .values({
        memoryId: memId,
        assetId: kyotoAssetId,
        sortOrder: 0,
        role: 'highlight',
        captionOverride: '黄昏时分鸭川边最后一缕金光',
        createdAt: now,
      })
      .run();

    dbCtx.db
      .insert(schema.assetTags)
      .values({ assetId: kyotoAssetId, tagId })
      .run();

    dbCtx.db
      .insert(schema.memoryTags)
      .values({ memoryId: memId, tagId })
      .run();

    // Soft-delete the second asset so it must never appear in search results
    dbCtx.db
      .update(schema.mediaAssets)
      .set({ caption: '京都已删除测试照片', deletedAt: now })
      .where(eq(schema.mediaAssets.id, trashedAssetId))
      .run();

    const { app } = createApp({ dbCtx, storage, config });

    // Setup owner (defaults to private_only)
    const setupRes = await app.request('/api/v1/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'TestPassword123!', displayName: 'Owner' }),
    });
    expect(setupRes.status).toBe(201);
    const cookie = extractSessionCookie(setupRes);
    expect(cookie).toContain('moments_session=');

    // 1. Unauthenticated request in private_only must return 401
    const unauthRes = await app.request('/api/v1/search?q=%E4%BA%AC%E9%83%BD');
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('cache-control')).toContain('no-store');

    // 2. Authenticated Chinese search across memories, photos, places, tags
    const res = await app.request('/api/v1/search?q=%E4%BA%AC%E9%83%BD', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const body = (await res.json()) as GlobalSearchResultDTO;

    expect(body.memories.some((m) => m.slug === 'kyoto-autumn-walk')).toBe(true);
    expect(body.photos.some((p) => p.id === kyotoAssetId)).toBe(true);
    expect(body.photos.some((p) => p.id === trashedAssetId)).toBe(false);
    expect(body.places.some((p) => p.id === placeId)).toBe(true);
    expect(body.tags.some((t) => t.name === '京都秋枫')).toBe(true);

    // 3. Year & life-stage search
    const yearRes = await app.request('/api/v1/search?q=2025', {
      headers: { Cookie: cookie },
    });
    const yearBody = (await yearRes.json()) as GlobalSearchResultDTO;
    expect(yearBody.years.some((y) => y.year === 2025)).toBe(true);

    const stageRes = await app.request('/api/v1/search?q=%E8%BF%9C%E8%A1%8C', {
      headers: { Cookie: cookie },
    });
    const stageBody = (await stageRes.json()) as GlobalSearchResultDTO;
    expect(stageBody.lifeStages.some((s) => s.id === stageId)).toBe(true);

    dbCtx.close();
  });

  it('IA085-01: enforces strict curated_public isolation for life stages, milestones, search, timeline, gallery, and home curation', async () => {
    const dataDir = makeTmpDir('moments-ia08501-data-');
    const srcDir = makeTmpDir('moments-ia08501-src-');

    await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 210, g: 160, b: 100 } },
    })
      .jpeg({ quality: 84 })
      .toFile(path.join(srcDir, 'public-photo.jpg'));

    await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 90, g: 110, b: 150 } },
    })
      .jpeg({ quality: 84 })
      .toFile(path.join(srcDir, 'private-photo.jpg'));

    await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 120, g: 150, b: 120 } },
    })
      .jpeg({ quality: 84 })
      .toFile(path.join(srcDir, 'public-flag-private-mem.jpg'));

    const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    try {
      await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
      const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
      const byName = new Map(versions.map((v) => [v.originalFilename, v.assetId]));
      const publicAssetId = byName.get('public-photo.jpg')!;
      const privateAssetId = byName.get('private-photo.jpg')!;
      const publicFlagPrivateMemAssetId = byName.get('public-flag-private-mem.jpg')!;

      const now = '2026-12-03T00:00:00.000Z';

      // Mark public assets explicitly public; private asset stays private
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ visibility: 'public', caption: '公开摄影作品说明', galleryCaption: '公开海风展签' })
        .where(eq(schema.mediaAssets.id, publicAssetId))
        .run();
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ visibility: 'private', caption: '绝密私人照片说明', galleryCaption: '绝密私人展签' })
        .where(eq(schema.mediaAssets.id, privateAssetId))
        .run();
      // Asset with visibility=public but linked ONLY to a private memory must NEVER leak as standalone
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ visibility: 'public', caption: '仅关联私密记忆的照片', galleryCaption: '私密关联展签' })
        .where(eq(schema.mediaAssets.id, publicFlagPrivateMemAssetId))
        .run();

      // 4 life stages covering every permission boundary:
      // (a) private-only stage, (b) public-only stage, (c) mixed stage, (d) unused stage
      dbCtx.db
        .insert(schema.lifeStages)
        .values([
          {
            id: 'stage-private-only',
            name: '私密阶段边界',
            periodLabel: '2018-2019-私密纪年',
            description: '绝密私密阶段描述_边界令牌',
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'stage-public-only',
            name: '公开阶段边界',
            periodLabel: '2022-2023-仅主人可见起止',
            description: '公开阶段内部未授权说明_边界令牌',
            sortOrder: 1,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'stage-mixed',
            name: '混合阶段边界',
            periodLabel: '2024-2025-混合纪年',
            description: '混合阶段内部说明_边界令牌',
            sortOrder: 2,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'stage-unused',
            name: '未使用阶段边界',
            periodLabel: '2010-2011-未启用',
            description: '未使用草稿说明_边界令牌',
            sortOrder: 3,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      // Memories covering:
      // 1. Private memory in private-only stage + private milestone
      // 2. Public memory in public-only stage + public milestone
      // 3. Private memory in mixed stage
      // 4. Public memory in mixed stage
      dbCtx.db
        .insert(schema.memories)
        .values([
          {
            id: 'mem-priv-1',
            slug: 'mem-priv-1',
            title: '私人里程碑事件边界',
            shortTitle: '私人里程碑',
            eventType: 'milestone',
            datePrecision: 'day',
            dateStart: '2019-05-01',
            summary: '私人里程碑摘要边界',
            coverAssetId: privateAssetId,
            visibility: 'private',
            isMilestone: 1,
            lifeStage: '私密阶段边界',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'mem-pub-1',
            slug: 'mem-pub-1',
            title: '公开里程碑事件边界',
            shortTitle: '公开里程碑',
            eventType: 'milestone',
            datePrecision: 'day',
            dateStart: '2023-06-15',
            summary: '公开里程碑摘要边界',
            coverAssetId: publicAssetId,
            visibility: 'public',
            isMilestone: 1,
            lifeStage: '公开阶段边界',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'mem-mixed-priv',
            slug: 'mem-mixed-priv',
            title: '混合阶段私人事件边界',
            shortTitle: '混合私人',
            eventType: 'daily',
            datePrecision: 'day',
            dateStart: '2024-08-01',
            summary: '混合阶段私人摘要',
            coverAssetId: publicFlagPrivateMemAssetId,
            visibility: 'private',
            isMilestone: 0,
            lifeStage: '混合阶段边界',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'mem-mixed-pub',
            slug: 'mem-mixed-pub',
            title: '混合阶段公开事件边界',
            shortTitle: '混合公开',
            eventType: 'travel',
            datePrecision: 'day',
            dateStart: '2025-03-10',
            summary: '混合阶段公开摘要',
            coverAssetId: publicAssetId,
            visibility: 'public',
            isMilestone: 0,
            lifeStage: '混合阶段边界',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      dbCtx.db
        .insert(schema.memoryAssets)
        .values([
          { memoryId: 'mem-priv-1', assetId: privateAssetId, sortOrder: 0, role: 'hero', createdAt: now },
          { memoryId: 'mem-pub-1', assetId: publicAssetId, sortOrder: 0, role: 'hero', createdAt: now },
          { memoryId: 'mem-mixed-priv', assetId: publicFlagPrivateMemAssetId, sortOrder: 0, role: 'hero', createdAt: now },
          { memoryId: 'mem-mixed-pub', assetId: publicAssetId, sortOrder: 0, role: 'hero', createdAt: now },
        ])
        .run();

      // Home curation referencing both private and public memories
      dbCtx.db
        .update(schema.siteConfig)
        .set({
          homeCurationJson: JSON.stringify({
            isCustom: true,
            scenes: [
              { memoryId: 'mem-priv-1', coverAssetId: privateAssetId, enabled: true },
              { memoryId: 'mem-pub-1', coverAssetId: publicAssetId, enabled: true },
            ],
            stageMemoryIds: ['mem-priv-1', 'mem-pub-1'],
            recentMemoryIds: ['mem-priv-1', 'mem-mixed-priv', 'mem-pub-1'],
          }),
        })
        .run();

      const { app } = createApp({ dbCtx, storage, config });
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'TestPassword123!', displayName: 'Owner' }),
      });
      expect(setupRes.status).toBe(201);
      const cookie = extractSessionCookie(setupRes);

      // Matrix 1: private_only anonymous guest -> 401 across read APIs
      for (const endpoint of [
        '/api/v1/search?q=%E8%BE%B9%E7%95%8C',
        '/api/v1/timeline/overview',
        '/api/v1/gallery/overview',
        '/api/v1/home',
      ]) {
        const r = await app.request(endpoint);
        expect(r.status).toBe(401);
      }

      // Matrix 3: authenticated owner sees all 4 life stages with full metadata & all milestones
      const ownerSearchRes = await app.request(
        '/api/v1/search?' + new URLSearchParams({ q: '边界', limit: '20' }),
        { headers: { Cookie: cookie } },
      );
      expect(ownerSearchRes.status).toBe(200);
      const ownerSearch = (await ownerSearchRes.json()) as GlobalSearchResultDTO;
      expect(ownerSearch.lifeStages.map((s) => s.name).sort()).toEqual(
        ['公开阶段边界', '未使用阶段边界', '混合阶段边界', '私密阶段边界'].sort(),
      );
      expect(ownerSearch.lifeStages.find((s) => s.name === '混合阶段边界')?.memoryCount).toBe(2);
      expect(ownerSearch.lifeStages.find((s) => s.name === '私密阶段边界')?.description).toContain('绝密私密阶段描述');

      const ownerTlRes = await app.request('/api/v1/timeline/overview', {
        headers: { Cookie: cookie },
      });
      const ownerTl = (await ownerTlRes.json()) as TimelineOverviewDTO;
      expect(ownerTl.lifeStages?.length).toBe(4);
      expect(ownerTl.stats.milestoneCount).toBe(2);
      expect(ownerTl.stats.totalEvents).toBe(4);

      // Switch to curated_public
      dbCtx.db.update(schema.siteConfig).set({ accessMode: 'curated_public' }).run();

      // Matrix 2, 4, 5, 6, 7, 8, 9: curated_public anonymous guest
      const guestSearchRes = await app.request(
        '/api/v1/search?' + new URLSearchParams({ q: '边界', limit: '20' }),
      );
      expect(guestSearchRes.status).toBe(200);
      const guestSearch = (await guestSearchRes.json()) as GlobalSearchResultDTO;

      // Only public memories returned
      expect(guestSearch.memories.map((m) => m.id).sort()).toEqual(['mem-mixed-pub', 'mem-pub-1']);
      // Private-only stage & unused stage MUST NOT appear
      expect(guestSearch.lifeStages.map((s) => s.name).sort()).toEqual(['公开阶段边界', '混合阶段边界']);
      // Mixed stage memoryCount MUST reflect only visible public memory (1, not 2)
      expect(guestSearch.lifeStages.find((s) => s.name === '混合阶段边界')?.memoryCount).toBe(1);
      // Conservative minimal disclosure: persisted stage descriptions & periodLabels MUST NOT be disclosed
      for (const st of guestSearch.lifeStages) {
        expect(st.description).toBe('');
        expect(st.periodLabel).toBeNull();
      }
      expect(JSON.stringify(guestSearch)).not.toContain('私密阶段边界');
      expect(JSON.stringify(guestSearch)).not.toContain('未使用阶段边界');
      expect(JSON.stringify(guestSearch)).not.toContain('边界令牌');
      expect(JSON.stringify(guestSearch)).not.toContain('仅主人可见起止');
      expect(JSON.stringify(guestSearch)).not.toContain('混合纪年');

      // Searching directly for private stage description or periodLabel MUST return 0 hits
      const tokenSearchRes = await app.request(
        '/api/v1/search?' + new URLSearchParams({ q: '边界令牌' }),
      );
      const tokenSearch = (await tokenSearchRes.json()) as GlobalSearchResultDTO;
      expect(tokenSearch.totalHits).toBe(0);
      expect(tokenSearch.lifeStages).toEqual([]);

      const periodSearchRes = await app.request(
        '/api/v1/search?' + new URLSearchParams({ q: '仅主人可见起止' }),
      );
      const periodSearch = (await periodSearchRes.json()) as GlobalSearchResultDTO;
      expect(periodSearch.totalHits).toBe(0);
      expect(periodSearch.lifeStages).toEqual([]);

      // Timeline overview consistency with Search for guest
      const guestTlRes = await app.request('/api/v1/timeline/overview');
      expect(guestTlRes.status).toBe(200);
      const guestTl = (await guestTlRes.json()) as TimelineOverviewDTO;
      expect(guestTl.stats.totalEvents).toBe(2);
      expect(guestTl.stats.milestoneCount).toBe(1); // only public milestone
      expect(guestTl.years.map((y) => y.year).sort()).toEqual([2023, 2025]); // 2019 & 2024 private years excluded
      expect((guestTl.lifeStages ?? []).map((s) => s.name).sort()).toEqual(
        guestSearch.lifeStages.map((s) => s.name).sort(),
      );
      expect(
        (guestTl.lifeStages ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          memoryCount: s.memoryCount,
          periodLabel: s.periodLabel,
          description: s.description,
        })),
      ).toEqual(
        guestSearch.lifeStages
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((s) => ({
            id: s.id,
            name: s.name,
            memoryCount: s.memoryCount,
            periodLabel: s.periodLabel,
            description: s.description,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      expect(JSON.stringify(guestTl)).not.toContain('私密阶段边界');
      expect(JSON.stringify(guestTl)).not.toContain('未使用阶段边界');
      expect(JSON.stringify(guestTl)).not.toContain('边界令牌');

      // Gallery must NOT leak asset whose visibility='public' is linked ONLY to a private memory
      const guestGalleryRes = await app.request('/api/v1/gallery/overview');
      expect(guestGalleryRes.status).toBe(200);
      const guestGallery = (await guestGalleryRes.json()) as GalleryOverviewDTO;
      expect(guestGallery.facets.totalPhotos).toBe(1);
      expect(guestGallery.facets.memoryCount).toBe(2);
      expect(JSON.stringify(guestGallery)).not.toContain(publicFlagPrivateMemAssetId);
      expect(JSON.stringify(guestGallery)).not.toContain(privateAssetId);

      // Home curation payload must NOT leak private memory IDs or private asset IDs
      const guestHomeRes = await app.request('/api/v1/home');
      expect(guestHomeRes.status).toBe(200);
      const guestHome = (await guestHomeRes.json()) as HomePayloadDTO;
      expect(JSON.stringify(guestHome)).not.toContain('mem-priv-1');
      expect(JSON.stringify(guestHome)).not.toContain('mem-mixed-priv');
      expect(JSON.stringify(guestHome)).not.toContain(privateAssetId);

      // Matrix 10: Owner logout + switching back to private_only revokes access immediately
      const logoutRes = await app.request('/api/v1/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(logoutRes.status).toBe(200);

      // Revoked session cookie in curated_public is treated as guest (no private stages)
      const revokedInPublicRes = await app.request(
        '/api/v1/search?' + new URLSearchParams({ q: '边界', limit: '20' }),
        { headers: { Cookie: cookie } },
      );
      expect(revokedInPublicRes.status).toBe(200);
      const revokedInPublic = (await revokedInPublicRes.json()) as GlobalSearchResultDTO;
      expect(revokedInPublic.lifeStages.map((s) => s.name).sort()).toEqual(['公开阶段边界', '混合阶段边界']);

      // Switching back to private_only denies both guest and revoked cookie with 401
      dbCtx.db.update(schema.siteConfig).set({ accessMode: 'private_only' }).run();
      const afterSwitchRes = await app.request(
        '/api/v1/search?' + new URLSearchParams({ q: '边界' }),
        { headers: { Cookie: cookie } },
      );
      expect(afterSwitchRes.status).toBe(401);
    } finally {
      dbCtx.close();
    }
  });
});
