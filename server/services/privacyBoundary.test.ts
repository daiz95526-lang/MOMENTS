import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema, type DbContext } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import { resolveCinemaTrack } from '../../shared/cinema';
import type {
  CinemaFilmDTO,
  CinemaOverviewDTO,
  GalleryOverviewDTO,
  GlobalSearchResultDTO,
  HomePayloadDTO,
  MediaAssetDTO,
  MemoryDetailDTO,
  PlacesOverviewDTO,
  TimelineOverviewDTO,
} from '../../shared/types';

const tmpDirs: string[] = [];
const openDbs: DbContext[] = [];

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

function makeTinyWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 800;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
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

async function buildSharedPrivacyHarness() {
  const dataDir = makeTmpDir('moments-r2-privacy-data-');
  const srcDir = makeTmpDir('moments-r2-privacy-src-');

  const specs = [
    { file: 'pub-common.jpg', bg: { r: 210, g: 130, b: 80 } },
    { file: 'pub-flagged-priv-parent-only.jpg', bg: { r: 60, g: 190, b: 90 } },
    { file: 'priv-child.jpg', bg: { r: 40, g: 60, b: 170 } },
    { file: 'mixed-linked.jpg', bg: { r: 190, g: 80, b: 150 } },
    { file: 'standalone-pub.jpg', bg: { r: 220, g: 200, b: 90 } },
    { file: 'standalone-priv.jpg', bg: { r: 30, g: 30, b: 40 } },
    { file: 'trashed-asset.jpg', bg: { r: 120, g: 40, b: 40 } },
    { file: 'trashed-mem-only-pub.jpg', bg: { r: 70, g: 140, b: 190 } },
  ];

  for (const sp of specs) {
    await sharp({ create: { width: 1200, height: 800, channels: 3, background: sp.bg } })
      .jpeg({ quality: 86 })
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
    pubCommon: byFile('pub-common.jpg'),
    pubFlaggedPrivParentOnly: byFile('pub-flagged-priv-parent-only.jpg'),
    privChild: byFile('priv-child.jpg'),
    mixedLinked: byFile('mixed-linked.jpg'),
    standalonePub: byFile('standalone-pub.jpg'),
    standalonePriv: byFile('standalone-priv.jpg'),
    trashedAsset: byFile('trashed-asset.jpg'),
    trashedMemOnlyPub: byFile('trashed-mem-only-pub.jpg'),
  };

  const now = new Date().toISOString();

  // Set distinct captions, visibilities & soft-delete flags
  const setAsset = (
    id: string,
    patch: Partial<typeof schema.mediaAssets.$inferInsert>,
  ) => {
    dbCtx.db.update(schema.mediaAssets).set(patch).where(eq(schema.mediaAssets.id, id)).run();
  };

  setAsset(ids.pubCommon, { visibility: 'public', caption: 'CAPTION_PUB_COMMON_SAFE' });
  setAsset(ids.pubFlaggedPrivParentOnly, {
    visibility: 'public',
    caption: 'SECRET_CAPTION_PUB_FLAGGED_PRIV_PARENT_ONLY',
  });
  setAsset(ids.privChild, { visibility: 'private', caption: 'SECRET_CAPTION_PRIV_CHILD' });
  setAsset(ids.mixedLinked, { visibility: 'public', caption: 'CAPTION_MIXED_LINKED_SAFE' });
  setAsset(ids.standalonePub, { visibility: 'public', caption: 'CAPTION_STANDALONE_PUB_SAFE' });
  setAsset(ids.standalonePriv, { visibility: 'private', caption: 'SECRET_CAPTION_STANDALONE_PRIV' });
  setAsset(ids.trashedAsset, {
    visibility: 'public',
    caption: 'SECRET_CAPTION_TRASHED_ASSET',
    deletedAt: now,
  });
  setAsset(ids.trashedMemOnlyPub, {
    visibility: 'public',
    caption: 'SECRET_CAPTION_TRASHED_MEM_ONLY_PUB',
  });

  // Read the restricted assets' real WebP LQIP strings to verify zero embedded byte leakage
  const allAssets = dbCtx.db.select().from(schema.mediaAssets).all();
  const lqipById = new Map(allAssets.map((a) => [a.id, a.lqipDataUri]));

  // Locations: public city vs private exact GPS location
  const pubLocId = ulid();
  const privLocId = ulid();
  dbCtx.db
    .insert(schema.locations)
    .values([
      {
        id: pubLocId,
        name: '杭州',
        region: '浙江',
        lat: 30.2741,
        lng: 120.1551,
        coordSource: 'photo_gps',
        geoPrecision: 'exact',
        source: 'exif',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: privLocId,
        name: 'SECRET_PRIVATE_CITY_R2',
        region: 'SECRET_REGION_R2',
        lat: 39.9042,
        lng: 116.4074,
        coordSource: 'photo_gps',
        geoPrecision: 'exact',
        source: 'exif',
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  // Life stages: public, private-only, mixed, unused
  dbCtx.db
    .insert(schema.lifeStages)
    .values([
      {
        id: 'stage-id-pub-r2',
        name: '公开阶段R2',
        periodLabel: 'SECRET_PERIOD_PUB_STAGE',
        description: 'SECRET_DESC_PUB_STAGE',
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'stage-id-priv-r2',
        name: 'SECRET_PRIV_STAGE_R2',
        periodLabel: 'SECRET_PERIOD_PRIV_STAGE',
        description: 'SECRET_DESC_PRIV_STAGE',
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'stage-id-unused-r2',
        name: 'SECRET_UNUSED_STAGE_R2',
        periodLabel: 'SECRET_PERIOD_UNUSED_STAGE',
        description: 'SECRET_DESC_UNUSED_STAGE',
        sortOrder: 2,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  // Memories: public, public-with-no-public-photos, private, trashed-public
  const memIds = {
    pubMain: ulid(),
    pubEmptyCover: ulid(),
    privOnly: ulid(),
    trashedMem: ulid(),
  };

  dbCtx.db
    .insert(schema.memories)
    .values([
      {
        id: memIds.pubMain,
        slug: 'r2-pub-main',
        title: '公开主记忆R2',
        shortTitle: '公开主记忆',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2026-05-01',
        primaryLocationId: pubLocId,
        summary: '公开摘要R2',
        coverAssetId: ids.pubCommon,
        isMilestone: 1,
        lifeStage: '公开阶段R2',
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memIds.pubEmptyCover,
        slug: 'r2-pub-empty-cover',
        title: '公开无有效封面记忆R2',
        shortTitle: '公开空封面',
        eventType: 'daily',
        datePrecision: 'day',
        dateStart: '2026-05-02',
        primaryLocationId: pubLocId,
        summary: '仅引用受限封面的公开记忆',
        // Deliberately point coverAssetId to pubFlaggedPrivParentOnly (NOT linked to this memory!)
        coverAssetId: ids.pubFlaggedPrivParentOnly,
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memIds.privOnly,
        slug: 'r2-priv-only',
        title: 'SECRET_PRIVATE_MEMORY_TITLE',
        shortTitle: 'SECRET_PRIV_SHORT',
        eventType: 'daily',
        datePrecision: 'day',
        dateStart: '2025-11-11',
        primaryLocationId: privLocId,
        summary: 'SECRET_PRIVATE_MEMORY_SUMMARY',
        coverAssetId: ids.pubFlaggedPrivParentOnly,
        isMilestone: 1,
        lifeStage: 'SECRET_PRIV_STAGE_R2',
        visibility: 'private',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memIds.trashedMem,
        slug: 'r2-trashed-mem',
        title: 'SECRET_TRASHED_MEMORY_TITLE',
        shortTitle: 'SECRET_TRASHED_SHORT',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2024-03-03',
        primaryLocationId: privLocId,
        summary: 'SECRET_TRASHED_MEMORY_SUMMARY',
        coverAssetId: ids.trashedMemOnlyPub,
        visibility: 'public',
        sourceOrigin: 'archive',
        deletedAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  dbCtx.db
    .insert(schema.memoryAssets)
    .values([
      // Public main memory has pubCommon, mixedLinked, privChild (private child!), trashedAsset
      { memoryId: memIds.pubMain, assetId: ids.pubCommon, sortOrder: 0, role: 'highlight', createdAt: now },
      { memoryId: memIds.pubMain, assetId: ids.mixedLinked, sortOrder: 1, role: 'normal', createdAt: now },
      { memoryId: memIds.pubMain, assetId: ids.privChild, sortOrder: 2, role: 'normal', createdAt: now },
      { memoryId: memIds.pubMain, assetId: ids.trashedAsset, sortOrder: 3, role: 'normal', createdAt: now },
      // Public empty-cover memory only links privChild
      { memoryId: memIds.pubEmptyCover, assetId: ids.privChild, sortOrder: 0, role: 'normal', createdAt: now },
      // Private memory links pubFlaggedPrivParentOnly (public flag, private parent ONLY!) + mixedLinked + privChild
      {
        memoryId: memIds.privOnly,
        assetId: ids.pubFlaggedPrivParentOnly,
        sortOrder: 0,
        role: 'highlight',
        createdAt: now,
      },
      { memoryId: memIds.privOnly, assetId: ids.mixedLinked, sortOrder: 1, role: 'normal', createdAt: now },
      { memoryId: memIds.privOnly, assetId: ids.privChild, sortOrder: 2, role: 'normal', createdAt: now },
      // Trashed memory links trashedMemOnlyPub (public flag, trashed parent ONLY!)
      {
        memoryId: memIds.trashedMem,
        assetId: ids.trashedMemOnlyPub,
        sortOrder: 0,
        role: 'normal',
        createdAt: now,
      },
    ])
    .run();

  // Set owner avatar to pubFlaggedPrivParentOnly initially to verify avatar isolation
  dbCtx.db
    .update(schema.siteConfig)
    .set({ ownerAvatarAssetId: ids.pubFlaggedPrivParentOnly, updatedAt: now })
    .where(eq(schema.siteConfig.id, 1))
    .run();

  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });

  // Bootstrap owner session
  const setupRes = await app.request('/api/v1/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'r2-owner-password-2026', displayName: 'Owner' }),
  });
  expect(setupRes.status).toBe(201);
  const ownerCookie = extractSessionCookie(setupRes);

  // Upload private custom audio track via studio API
  const form = new FormData();
  form.append('file', new Blob([makeTinyWavBuffer()], { type: 'audio/wav' }), 'secret-track.wav');
  form.append('title', 'SECRET_PRIVATE_AUDIO_TITLE');
  const audioRes = await app.request('/api/v1/studio/cinema/audio', {
    method: 'POST',
    headers: { Cookie: ownerCookie },
    body: form,
  });
  expect(audioRes.status).toBe(201);
  const audioTrack = (await audioRes.json()) as { id: string; title: string };

  return {
    app,
    dbCtx,
    ownerCookie,
    ids,
    memIds,
    pubLocId,
    privLocId,
    audioTrack,
    lqipById,
  };
}

describe('Phase 08.5-R2 Tracks A/B/C — Public API Privacy Boundary Closure', () => {
  it('Track A (P0): prevents Home curation & memory covers from elevating restricted assets, preserves owner curation, and handles visibility transitions', async () => {
    const { app, dbCtx, ownerCookie, ids, memIds, lqipById } = await buildSharedPrivacyHarness();

    // Switch site to curated_public
    const modeRes = await app.request('/api/v1/studio/site-config', {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessMode: 'curated_public' }),
    });
    expect(modeRes.status).toBe(200);

    // Owner sets Home curation referencing:
    // 1. pubMain with coverAssetId = pubFlaggedPrivParentOnly (P0 exact repro!)
    // 2. pubEmptyCover with coverAssetId = privChild (private photo!)
    // 3. privOnly (private memory!)
    const curationPayload = {
      heroEyebrow: 'MOMENTS',
      heroTitle: '生活，仍在继续。',
      heroSubtitle: 'R2 测试副标题',
      narrativeEyebrow: 'MEMORIES IN MOTION',
      narrativeTitle: '一段段正在展开的生活片段',
      recentEnabled: true,
      recentTitle: '最近的记忆',
      recentDesc: '刚刚记录的生活片段',
      rediscoverEnabled: true,
      rediscoverTitle: '重新发现过去',
      rediscoverDesc: '在时间与地点之间',
      scenes: [
        {
          memoryId: 'r2-pub-main',
          enabled: true,
          coverAssetId: ids.pubFlaggedPrivParentOnly,
          coverFocal: { x: 0.25, y: 0.35 },
        },
        {
          memoryId: 'r2-pub-empty-cover',
          enabled: true,
          coverAssetId: ids.privChild,
          coverFocal: { x: 0.4, y: 0.6 },
        },
        {
          memoryId: 'r2-priv-only',
          enabled: true,
          coverAssetId: ids.privChild,
        },
      ],
      stageMemoryIds: ['r2-pub-main', 'r2-priv-only'],
      recentMemoryIds: ['r2-pub-main', 'r2-pub-empty-cover', 'r2-priv-only'],
    };

    const saveCurRes = await app.request('/api/v1/studio/home-curation', {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(curationPayload),
    });
    expect(saveCurRes.status).toBe(200);

    // Anonymous guest GET /api/v1/home — inspect FULL HTTP response body!
    const guestHomeRes = await app.request('/api/v1/home');
    expect(guestHomeRes.status).toBe(200);
    expect(guestHomeRes.headers.get('vary')).toContain('Cookie');
    const guestHomeRaw = await guestHomeRes.text();
    const guestHome = JSON.parse(guestHomeRaw) as HomePayloadDTO;

    // Zero restricted IDs, captions, or embedded WebP LQIP bytes in full HTTP body!
    const forbiddenStrings = [
      ids.pubFlaggedPrivParentOnly,
      ids.privChild,
      ids.standalonePriv,
      ids.trashedAsset,
      ids.trashedMemOnlyPub,
      memIds.privOnly,
      'r2-priv-only',
      'r2-trashed-mem',
      'SECRET_CAPTION_PUB_FLAGGED_PRIV_PARENT_ONLY',
      'SECRET_CAPTION_PRIV_CHILD',
      'SECRET_CAPTION_TRASHED_ASSET',
      'SECRET_CAPTION_TRASHED_MEM_ONLY_PUB',
      'SECRET_PRIVATE_MEMORY_TITLE',
      'SECRET_TRASHED_MEMORY_TITLE',
      lqipById.get(ids.pubFlaggedPrivParentOnly)!,
      lqipById.get(ids.privChild)!,
      lqipById.get(ids.trashedAsset)!,
      lqipById.get(ids.trashedMemOnlyPub)!,
    ];
    for (const secret of forbiddenStrings) {
      expect(secret.length).toBeGreaterThan(0);
      expect(guestHomeRaw).not.toContain(secret);
    }

    // scenes[] degraded safely: pubMain uses authorized public cover (pubCommon), pubEmptyCover has null cover and is excluded from hero scenes!
    expect(guestHome.scenes.map((s) => s.slug)).toEqual(['r2-pub-main']);
    expect(guestHome.scenes[0].cover?.id).toBe(ids.pubCommon);
    expect(guestHome.scenes[0].coverId).toBe(ids.pubCommon);

    // curation.scenes[] uses the exact same permission boundary: coverAssetId stripped to null, private memory excluded
    expect(guestHome.curation?.scenes.map((s) => s.memoryId)).toEqual(['r2-pub-main', 'r2-pub-empty-cover']);
    expect(guestHome.curation?.scenes[0].coverAssetId).toBeNull();
    expect(guestHome.curation?.scenes[1].coverAssetId).toBeNull();
    expect(guestHome.curation?.stageMemoryIds).toEqual(['r2-pub-main']);
    expect(guestHome.curation?.recentMemoryIds).toEqual(['r2-pub-main', 'r2-pub-empty-cover']);

    // Recent includes pubEmptyCover with cover === null (no unauthorized cover leaked!)
    const guestEmptyMem = guestHome.recent.find((m) => m.slug === 'r2-pub-empty-cover');
    expect(guestEmptyMem).toBeDefined();
    expect(guestEmptyMem?.cover).toBeNull();
    expect(guestEmptyMem?.coverId).toBeNull();

    // Direct asset & derivative checks match home policy
    expect((await app.request(`/api/v1/assets/${ids.pubFlaggedPrivParentOnly}`)).status).toBe(404);
    expect((await app.request(`/media/derivatives/${ids.pubFlaggedPrivParentOnly}/thumb`)).status).toBe(401);
    expect((await app.request(`/api/v1/assets/${ids.trashedMemOnlyPub}`)).status).toBe(404);
    expect((await app.request(`/media/derivatives/${ids.trashedMemOnlyPub}/thumb`)).status).toBe(401);

    // Owner STILL sees full private curation untouched & DB curation was NOT mutated!
    const ownerHomeRes = await app.request('/api/v1/home', { headers: { Cookie: ownerCookie } });
    expect(ownerHomeRes.status).toBe(200);
    expect(ownerHomeRes.headers.get('cache-control')).toBe('no-store');
    const ownerHome = (await ownerHomeRes.json()) as HomePayloadDTO;
    expect(ownerHome.scenes.find((s) => s.slug === 'r2-pub-main')?.cover?.id).toBe(ids.pubFlaggedPrivParentOnly);
    expect(ownerHome.curation?.scenes[0].coverAssetId).toBe(ids.pubFlaggedPrivParentOnly);
    expect(ownerHome.curation?.scenes.map((s) => s.memoryId)).toEqual([
      'r2-pub-main',
      'r2-pub-empty-cover',
      'r2-priv-only',
    ]);

    // Standalone public photo & mixed-linked public photo ARE authorized as scene covers
    const validOverrideRes = await app.request('/api/v1/studio/home-curation', {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...curationPayload,
        scenes: [
          { memoryId: 'r2-pub-main', enabled: true, coverAssetId: ids.standalonePub },
          { memoryId: 'r2-pub-empty-cover', enabled: true, coverAssetId: ids.mixedLinked },
        ],
      }),
    });
    expect(validOverrideRes.status).toBe(200);

    const guestValidHome = (await (await app.request('/api/v1/home')).json()) as HomePayloadDTO;
    expect(guestValidHome.scenes.map((s) => s.cover?.id)).toEqual([ids.standalonePub, ids.mixedLinked]);
    expect(guestValidHome.curation?.scenes.map((s) => s.coverAssetId)).toEqual([
      ids.standalonePub,
      ids.mixedLinked,
    ]);

    // Visibility tightening: flip standalonePub -> private & pubMain -> private => immediate revocation!
    dbCtx.db
      .update(schema.mediaAssets)
      .set({ visibility: 'private' })
      .where(eq(schema.mediaAssets.id, ids.standalonePub))
      .run();
    const afterTighten = (await (await app.request('/api/v1/home')).json()) as HomePayloadDTO;
    expect(afterTighten.scenes[0].cover?.id).toBe(ids.pubCommon);
    expect(afterTighten.curation?.scenes[0].coverAssetId).toBeNull();
  });

  it('Track B (P1/P2): filters Cinema chapter startAssetId & private refs, preserves explicit mute (none), and leaves owner config intact', async () => {
    const { app, ownerCookie, ids, audioTrack } = await buildSharedPrivacyHarness();

    await app.request('/api/v1/studio/site-config', {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessMode: 'curated_public' }),
    });

    // 1. Default preset with private chapter startAssetId, private assetOrder/highlightIds, and private custom audio
    const saveFilmRes = await app.request('/api/v1/studio/cinema/memories/r2-pub-main', {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        presetKey: 'default',
        presetLabel: '默认影片',
        theme: 'everyday_moments',
        pace: 'balanced',
        musicTrackId: audioTrack.id,
        assetOrder: [ids.pubCommon, ids.privChild, ids.mixedLinked, ids.trashedAsset],
        highlightIds: [ids.pubCommon, ids.privChild],
        chapters: [
          { id: 'ch-priv', title: 'SECRET_CHAPTER_TITLE', startAssetId: ids.privChild },
          { id: 'ch-pub', title: '公开章节', startAssetId: ids.pubCommon },
          { id: 'ch-trashed', title: 'SECRET_TRASHED_CHAPTER', startAssetId: ids.trashedAsset },
        ],
        makeDefault: true,
      }),
    });
    expect(saveFilmRes.status).toBe(200);

    // 2. Explicit silent preset (`musicTrackId: 'none'`)
    const saveSilentRes = await app.request('/api/v1/studio/cinema/memories/r2-pub-main', {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        presetKey: 'silent-cut',
        presetLabel: '静音版本',
        theme: 'everyday_moments',
        pace: 'gentle',
        musicTrackId: 'none',
        chapters: [{ id: 'ch-silent-priv', title: 'SECRET_SILENT_CH', startAssetId: ids.privChild }],
        makeDefault: false,
      }),
    });
    expect(saveSilentRes.status).toBe(200);

    // Guest reads default preset film
    const guestFilmRes = await app.request('/api/v1/cinema/memories/r2-pub-main');
    expect(guestFilmRes.status).toBe(200);
    const guestFilmRaw = await guestFilmRes.text();
    const guestFilm = JSON.parse(guestFilmRaw) as CinemaFilmDTO;

    expect(guestFilmRaw).not.toContain(ids.privChild);
    expect(guestFilmRaw).not.toContain(ids.trashedAsset);
    expect(guestFilmRaw).not.toContain(audioTrack.id);
    expect(guestFilmRaw).not.toContain('SECRET_CHAPTER_TITLE');
    expect(guestFilmRaw).not.toContain('SECRET_TRASHED_CHAPTER');
    expect(guestFilmRaw).not.toContain('SECRET_SILENT_CH');
    expect(guestFilmRaw).not.toContain('SECRET_PRIVATE_AUDIO_TITLE');

    expect(guestFilm.assets.map((a) => a.id)).toEqual([ids.pubCommon, ids.mixedLinked]);
    expect(guestFilm.activeConfig.assetOrder).toEqual([ids.pubCommon, ids.mixedLinked]);
    expect(guestFilm.activeConfig.highlightIds).toEqual([ids.pubCommon]);
    expect(guestFilm.activeConfig.chapters).toEqual([
      { id: 'ch-pub', title: '公开章节', startAssetId: ids.pubCommon },
    ]);
    expect(guestFilm.activeConfig.musicTrackId).toBeNull();

    // Guest reads silent preset (`musicTrackId: 'none'` MUST be preserved!)
    const guestSilentRes = await app.request('/api/v1/cinema/memories/r2-pub-main?preset=silent-cut');
    expect(guestSilentRes.status).toBe(200);
    const guestSilent = (await guestSilentRes.json()) as CinemaFilmDTO;
    expect(guestSilent.activeConfig.musicTrackId).toBe('none');
    expect(guestSilent.activeConfig.chapters).toEqual([]);
    expect(resolveCinemaTrack(guestSilent.activeConfig, guestSilent.tracks)).toBeNull();

    // Make silent preset default and check /api/v1/cinema/overview resolvedTrackTitle === null
    await app.request('/api/v1/studio/cinema/memories/r2-pub-main', {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ presetKey: 'silent-cut', musicTrackId: 'none', makeDefault: true }),
    });
    const guestOverviewRes = await app.request('/api/v1/cinema/overview');
    expect(guestOverviewRes.status).toBe(200);
    const guestOverviewRaw = await guestOverviewRes.text();
    const guestOverview = JSON.parse(guestOverviewRaw) as CinemaOverviewDTO;
    expect(guestOverviewRaw).not.toContain(ids.privChild);
    expect(guestOverviewRaw).not.toContain(audioTrack.id);
    expect(guestOverview.items).toHaveLength(1);
    expect(guestOverview.items[0].activeConfig.musicTrackId).toBe('none');
    expect(guestOverview.items[0].resolvedTrackTitle).toBeNull();

    // Owner still has untouched private chapters, private assetOrder, and private audio track!
    const ownerFilmRes = await app.request('/api/v1/cinema/memories/r2-pub-main?preset=default', {
      headers: { Cookie: ownerCookie },
    });
    expect(ownerFilmRes.status).toBe(200);
    const ownerFilm = (await ownerFilmRes.json()) as CinemaFilmDTO;
    expect(ownerFilm.activeConfig.musicTrackId).toBe(audioTrack.id);
    expect(ownerFilm.activeConfig.chapters.map((c) => c.startAssetId)).toContain(ids.privChild);
    expect(ownerFilm.activeConfig.assetOrder).toContain(ids.privChild);
  });

  it('Track C: audits all public read endpoints across private_only, curated_public guest, and owner roles', async () => {
    const { app, ownerCookie, ids, memIds, pubLocId, privLocId, audioTrack, lqipById } =
      await buildSharedPrivacyHarness();

    const catalogEndpoints = [
      '/api/v1/home',
      '/api/v1/memories',
      '/api/v1/memories/facets',
      '/api/v1/memories/r2-pub-main',
      '/api/v1/memories/r2-pub-main/assets',
      '/api/v1/gallery/overview',
      '/api/v1/gallery/assets',
      '/api/v1/timeline/overview',
      '/api/v1/timeline/events',
      '/api/v1/places/overview',
      `/api/v1/places/${pubLocId}/memories`,
      '/api/v1/search?q=公开',
      '/api/v1/cinema/overview',
      '/api/v1/cinema/memories/r2-pub-main',
      `/api/v1/assets/${ids.pubCommon}`,
      `/media/derivatives/${ids.pubCommon}/thumb`,
      `/media/originals/${ids.pubCommon}`,
      `/media/audio/${audioTrack.id}`,
    ];

    // 1. private_only mode: ALL catalog/detail/media endpoints deny anonymous guest with 401
    const mePriv = (await (await app.request('/api/v1/auth/me')).json()) as {
      authenticated: boolean;
      avatarUrl: string | null;
    };
    expect(mePriv.authenticated).toBe(false);
    expect(mePriv.avatarUrl).toBeNull();
    for (const ep of catalogEndpoints) {
      const r = await app.request(ep);
      expect(r.status, `private_only guest should get 401 on ${ep}`).toBe(401);
    }

    // 2. Switch to curated_public
    await app.request('/api/v1/studio/site-config', {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessMode: 'curated_public' }),
    });

    // Avatar is set to pubFlaggedPrivParentOnly -> MUST remain null for guest in curated_public!
    const mePubGuest = (await (await app.request('/api/v1/auth/me')).json()) as { avatarUrl: string | null };
    expect(mePubGuest.avatarUrl).toBeNull();

    const secrets = [
      ids.pubFlaggedPrivParentOnly,
      ids.privChild,
      ids.standalonePriv,
      ids.trashedAsset,
      ids.trashedMemOnlyPub,
      memIds.privOnly,
      memIds.trashedMem,
      'r2-priv-only',
      'r2-trashed-mem',
      privLocId,
      audioTrack.id,
      'SECRET_CAPTION_',
      'SECRET_PRIVATE_',
      'SECRET_TRASHED_',
      'SECRET_PRIV_STAGE_R2',
      'SECRET_UNUSED_STAGE_R2',
      'SECRET_PERIOD_',
      'SECRET_DESC_',
      'SECRET_REGION_R2',
      lqipById.get(ids.pubFlaggedPrivParentOnly)!,
      lqipById.get(ids.privChild)!,
      lqipById.get(ids.trashedMemOnlyPub)!,
    ];

    const publicJsonEndpoints = [
      '/api/v1/home',
      '/api/v1/memories',
      '/api/v1/memories/facets',
      '/api/v1/memories/r2-pub-main',
      '/api/v1/memories/r2-pub-empty-cover',
      '/api/v1/memories/r2-pub-main/assets',
      '/api/v1/gallery/overview',
      '/api/v1/gallery/assets',
      '/api/v1/timeline/overview',
      '/api/v1/timeline/events',
      '/api/v1/places/overview',
      `/api/v1/places/${pubLocId}/memories`,
      `/api/v1/places/${privLocId}/memories`,
      '/api/v1/search?q=公开',
      '/api/v1/search?q=SECRET',
      '/api/v1/cinema/overview',
      '/api/v1/cinema/memories/r2-pub-main',
      `/api/v1/assets/${ids.mixedLinked}`,
      `/api/v1/assets/${ids.standalonePub}`,
    ];

    for (const ep of publicJsonEndpoints) {
      const res = await app.request(ep);
      expect(res.status, `curated_public guest should get 200 on ${ep}`).toBe(200);
      expect(res.headers.get('vary'), `Vary: Cookie required on ${ep}`).toContain('Cookie');
      const bodyText = await res.text();
      for (const secret of secrets) {
        expect(bodyText, `Endpoint ${ep} leaked secret token ${secret.slice(0, 32)}`).not.toContain(secret);
      }
    }

    // Specific structural assertions
    const galleryOv = (await (await app.request('/api/v1/gallery/overview')).json()) as GalleryOverviewDTO;
    // Authorized guest photos: pubCommon, mixedLinked, standalonePub (3 total — excludes privChild, pubFlaggedPrivParentOnly, standalonePriv, trashedAsset, trashedMemOnlyPub)
    expect(galleryOv.facets.totalPhotos).toBe(3);

    const mixedAssetDto = (await (
      await app.request(`/api/v1/assets/${ids.mixedLinked}`)
    ).json()) as MediaAssetDTO;
    expect(mixedAssetDto.eventId).toBe('r2-pub-main');
    expect(mixedAssetDto.originalUrl).toBeNull();
    expect(mixedAssetDto.exif).toBeNull();

    const tlOv = (await (await app.request('/api/v1/timeline/overview')).json()) as TimelineOverviewDTO;
    expect(tlOv.lifeStages?.map((s) => s.name)).toEqual(['公开阶段R2']);
    expect(tlOv.lifeStages?.[0].description).toBe('');
    expect(tlOv.lifeStages?.[0].periodLabel).toBeNull();
    expect(tlOv.stats.milestoneCount).toBe(1);

    const searchSecret = (await (
      await app.request('/api/v1/search?q=SECRET')
    ).json()) as GlobalSearchResultDTO;
    expect(searchSecret.totalHits).toBe(0);

    const placesOv = (await (await app.request('/api/v1/places/overview')).json()) as PlacesOverviewDTO;
    expect(placesOv.locations.map((l) => l.name)).toEqual(['杭州']);
    // Photo GPS exact coordinates must NOT be exposed as photo_gps to guests
    expect(placesOv.locations[0].coordSource).not.toBe('photo_gps');

    const emptyDetail = (await (
      await app.request('/api/v1/memories/r2-pub-empty-cover')
    ).json()) as MemoryDetailDTO;
    expect(emptyDetail.event.cover).toBeNull();
    expect(emptyDetail.assets).toEqual([]);

    // Denied direct endpoints for guests
    expect((await app.request('/api/v1/memories/r2-priv-only')).status).toBe(404);
    expect((await app.request('/api/v1/memories/r2-trashed-mem')).status).toBe(404);
    expect((await app.request('/api/v1/cinema/memories/r2-priv-only')).status).toBe(404);
    expect((await app.request(`/api/v1/assets/${ids.privChild}`)).status).toBe(404);
    expect((await app.request(`/api/v1/assets/${ids.pubFlaggedPrivParentOnly}`)).status).toBe(404);
    expect((await app.request(`/api/v1/assets/${ids.trashedAsset}`)).status).toBe(404);
    expect((await app.request(`/api/v1/assets/${ids.trashedMemOnlyPub}`)).status).toBe(404);
    expect((await app.request(`/media/derivatives/${ids.privChild}/thumb`)).status).toBe(401);
    expect((await app.request(`/media/derivatives/${ids.pubFlaggedPrivParentOnly}/thumb`)).status).toBe(401);
    expect((await app.request(`/media/derivatives/${ids.trashedAsset}/thumb`)).status).toBe(404);
    expect((await app.request(`/media/derivatives/${ids.trashedMemOnlyPub}/thumb`)).status).toBe(401);
    expect((await app.request(`/media/originals/${ids.pubCommon}`)).status).toBe(403);
    expect((await app.request(`/media/audio/${audioTrack.id}`)).status).toBe(401);

    // Owner still retains complete archive visibility
    const ownerTl = (await (
      await app.request('/api/v1/timeline/overview', { headers: { Cookie: ownerCookie } })
    ).json()) as TimelineOverviewDTO;
    expect(ownerTl.lifeStages?.map((s) => s.name)).toEqual([
      '公开阶段R2',
      'SECRET_PRIV_STAGE_R2',
      'SECRET_UNUSED_STAGE_R2',
    ]);
    expect(ownerTl.stats.milestoneCount).toBe(2);
    const ownerMe = (await (
      await app.request('/api/v1/auth/me', { headers: { Cookie: ownerCookie } })
    ).json()) as { avatarUrl: string | null };
    expect(ownerMe.avatarUrl).toContain(ids.pubFlaggedPrivParentOnly);
  });
});
