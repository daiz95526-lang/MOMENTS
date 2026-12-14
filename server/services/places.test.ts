import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { createApp } from '../app';
import { loadServerConfig, ensureDataLayout } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import type { PlacesOverviewDTO } from '../../shared/types';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

async function setupPlacesTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-places-test-'));
  tempDirs.push(dir);
  const srcDir = path.join(dir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });

  await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 60, g: 110, b: 170 } },
  })
    .jpeg({ quality: 82 })
    .toFile(path.join(srcDir, 'pub.jpg'));

  await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 170, g: 90, b: 70 } },
  })
    .jpeg({ quality: 82 })
    .toFile(path.join(srcDir, 'priv.jpg'));

  await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 90, g: 140, b: 100 } },
  })
    .jpeg({ quality: 82 })
    .toFile(path.join(srcDir, 'unloc.jpg'));

  const config = loadServerConfig({ dataDir: dir, minFreeBytes: 1024 });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });

  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const byFile = new Map(versions.map((v) => [v.originalFilename, v.assetId]));
  const now = new Date().toISOString();

  // Create a public location with exact photo_gps to verify guest GPS stripping
  const locPubId = ulid();
  dbCtx.db
    .insert(schema.locations)
    .values({
      id: locPubId,
      name: '香港',
      region: '中国香港',
      lat: 22.281234, // exact GPS point inside HK
      lng: 114.158765,
      geoPrecision: 'exact',
      coordSource: 'photo_gps',
      source: 'exif',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  // Create a private location
  const locPrivId = ulid();
  dbCtx.db
    .insert(schema.locations)
    .values({
      id: locPrivId,
      name: '嵩山',
      region: null,
      lat: null,
      lng: null,
      geoPrecision: 'unknown',
      coordSource: 'unknown',
      source: 'manual',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const memPubId = ulid();
  const memPrivId = ulid();
  const memUnlocId = ulid();
  const pubAssetId = byFile.get('pub.jpg')!;
  const privAssetId = byFile.get('priv.jpg')!;
  const unlocAssetId = byFile.get('unloc.jpg')!;

  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public' })
    .where(schema.mediaAssets.id as never)
    .run();
  // Explicitly make ONLY pubAsset public and privAsset + unlocAsset private
  dbCtx.sqlite.prepare('UPDATE media_assets SET visibility = ? WHERE id = ?').run('public', pubAssetId);
  dbCtx.sqlite.prepare('UPDATE media_assets SET visibility = ? WHERE id = ?').run('private', privAssetId);
  dbCtx.sqlite.prepare('UPDATE media_assets SET visibility = ? WHERE id = ?').run('private', unlocAssetId);

  dbCtx.db
    .insert(schema.memories)
    .values([
      {
        id: memPubId,
        slug: 'public-hk',
        title: '公开维港',
        shortTitle: '维港',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2026-07-16',
        primaryLocationId: locPubId,
        coverAssetId: pubAssetId,
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memPrivId,
        slug: 'private-songshan',
        title: '私密嵩山',
        shortTitle: '嵩山',
        eventType: 'nature',
        datePrecision: 'day',
        dateStart: '2026-09-28',
        primaryLocationId: locPrivId,
        coverAssetId: privAssetId,
        visibility: 'private',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memUnlocId,
        slug: 'private-unlocated',
        title: '待定位随拍',
        shortTitle: '随拍',
        eventType: 'daily',
        datePrecision: 'unknown',
        primaryLocationId: null,
        coverAssetId: unlocAssetId,
        visibility: 'private',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  // Link public memory to BOTH pubAsset (public) and privAsset (private) to prove zero private photo count leakage!
  dbCtx.db
    .insert(schema.memoryAssets)
    .values([
      { memoryId: memPubId, assetId: pubAssetId, sortOrder: 0, role: 'highlight', createdAt: now },
      { memoryId: memPubId, assetId: privAssetId, sortOrder: 1, role: 'normal', createdAt: now },
      { memoryId: memPrivId, assetId: privAssetId, sortOrder: 0, role: 'highlight', createdAt: now },
      { memoryId: memUnlocId, assetId: unlocAssetId, sortOrder: 0, role: 'highlight', createdAt: now },
    ])
    .run();

  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });
  return { app, dbCtx, locPubId, locPrivId };
}

describe('Places API access control, GPS privacy, and curation updates', () => {
  it('enforces 401 in private_only, strips private places & exact photo GPS in curated_public, and updates live on curation', async () => {
    const { app, dbCtx, locPubId } = await setupPlacesTestEnv();

    try {
      // 1. Default private_only: unauthenticated gets 401 + no-store
      const rUnauth = await app.request('/api/v1/places/overview');
      expect(rUnauth.status).toBe(401);
      expect(rUnauth.headers.get('cache-control')).toBe('no-store');

      const rUnauthLoc = await app.request(`/api/v1/places/${locPubId}/memories`);
      expect(rUnauthLoc.status).toBe(401);

      // 2. Authenticate as owner
      const rSetup = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'places-owner-password-2026' }),
      });
      expect(rSetup.status).toBe(201);
      const cookie = rSetup.headers.get('set-cookie')!.split(';')[0];

      // Owner sees all 3 memories: HK (photo_gps), Songshan (resolved via gazetteer), and 1 unlocated
      const rOwner = await app.request('/api/v1/places/overview', {
        headers: { Cookie: cookie },
      });
      expect(rOwner.status).toBe(200);
      const ownerData = (await rOwner.json()) as PlacesOverviewDTO;
      expect(ownerData.stats.locatedPlacesCount).toBe(2);
      expect(ownerData.stats.locatedEventsCount).toBe(2);
      expect(ownerData.stats.unlocatedEventsCount).toBe(1);

      const ownerHk = ownerData.locations.find((l) => l.name === '香港')!;
      expect(ownerHk.coordSource).toBe('photo_gps');
      expect(ownerHk.lat).toBeCloseTo(22.281234, 4);
      expect(ownerHk.photoCount).toBe(2); // Owner sees both public + private photos in event

      const ownerSongshan = ownerData.locations.find((l) => l.name === '嵩山')!;
      expect(ownerSongshan.coordSource).toBe('reference_gazetteer');
      expect(ownerSongshan.geoPrecision).toBe('region');

      // 3. Switch site mode to curated_public and query as anonymous guest
      await app.request('/api/v1/studio/site-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ accessMode: 'curated_public' }),
      });

      const rGuest = await app.request('/api/v1/places/overview');
      expect(rGuest.status).toBe(200);
      const guestData = (await rGuest.json()) as PlacesOverviewDTO;
      // Guest MUST NOT see private Songshan, private unlocated event, private photo count, or exact photo GPS!
      expect(guestData.stats.locatedPlacesCount).toBe(1);
      expect(guestData.stats.locatedEventsCount).toBe(1);
      expect(guestData.stats.unlocatedEventsCount).toBe(0);
      expect(guestData.stats.totalPhotos).toBe(1);
      expect(guestData.locations[0].name).toBe('香港');
      expect(guestData.locations[0].photoCount).toBe(1);
      expect(guestData.locations[0].coordSource).toBe('reference_gazetteer');
      expect(guestData.locations[0].lat).not.toBeCloseTo(22.281234, 3); // Degraded to city centroid!

      // 4. Owner updates unlocated memory with custom manual coordinates -> immediately appears on globe!
      const rPatch = await app.request('/api/v1/studio/memories/private-unlocated', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          placeName: '星海湾',
          placeRegion: '自定义海湾',
          placeLat: 22.6123,
          placeLng: 114.4891,
        }),
      });
      expect(rPatch.status).toBe(200);

      const rOwnerAfter = await app.request('/api/v1/places/overview', {
        headers: { Cookie: cookie },
      });
      const afterData = (await rOwnerAfter.json()) as PlacesOverviewDTO;
      expect(afterData.stats.unlocatedEventsCount).toBe(0);
      expect(afterData.stats.locatedPlacesCount).toBe(3);
      const custom = afterData.locations.find((l) => l.name === '星海湾')!;
      expect(custom.coordSource).toBe('manual_confirmed');
      expect(custom.lat).toBeCloseTo(22.6123, 4);
      expect(custom.lng).toBeCloseTo(114.4891, 4);
    } finally {
      dbCtx.close();
    }
  });
});
