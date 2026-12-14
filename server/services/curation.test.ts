import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import { openDatabase } from '../db';
import { schema } from '../db';
import { createApp } from '../app';
import { loadServerConfig } from '../config';
import { LocalFsStorageDriver } from '../media/storage';
import {
  recommendCoverAsset,
  reorderMemoryAssets,
  scoreCoverCandidate,
  updateAssetCuration,
  updateMemoryAssetLink,
  updateMemoryCuration,
} from './curationService';
import { getHomePayload, getMemoryDetail } from './archiveService';

const tempDirs: string[] = [];

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-curate-test-'));
  tempDirs.push(dir);
  const config = loadServerConfig({
    dataDir: dir,
    allowInsideRepoForTest: true,
    minFreeBytes: 1024 * 1024,
  });
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);
  return { dir, config, dbCtx, storage };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 07.3 Cover Recommendation & Curation Service', () => {
  it('recommends high-res landscape over portrait and penalizes blown-out bright left edges', () => {
    const portrait = {
      id: 'portrait-1',
      width: 3024,
      height: 4032,
      aspectRatio: 0.75,
      frameClass: 'portrait',
      topLuma: 0.3,
      leftLuma: 0.3,
    };
    const brightLandscape = {
      id: 'land-bright',
      width: 4032,
      height: 3024,
      aspectRatio: 1.3333,
      frameClass: 'landscape',
      topLuma: 0.85,
      leftLuma: 0.88,
    };
    const balancedLandscape = {
      id: 'land-balanced',
      width: 4032,
      height: 3024,
      aspectRatio: 1.3333,
      frameClass: 'landscape',
      topLuma: 0.32,
      leftLuma: 0.28,
    };

    expect(scoreCoverCandidate(balancedLandscape)).toBeGreaterThan(scoreCoverCandidate(portrait));
    expect(scoreCoverCandidate(balancedLandscape)).toBeGreaterThan(
      scoreCoverCandidate(brightLandscape),
    );
    const rec = recommendCoverAsset([portrait, brightLandscape, balancedLandscape]);
    expect(rec?.best.id).toBe('land-balanced');
    expect(rec?.isLandscapeSuitable).toBe(true);
  });

  it('persists title, cover, dual desktop/mobile focal points, order, highlight role, and date/place edits', () => {
    const { dbCtx } = createTempEnv();
    try {
      const now = new Date().toISOString();
      const memId = ulid();
      const a1 = ulid();
      const a2 = ulid();

      dbCtx.db
        .insert(schema.mediaAssets)
        .values([
          {
            id: a1,
            mediaKind: 'photo',
            sourceOrigin: 'archive',
            width: 3024,
            height: 4032,
            aspectRatio: 0.75,
            frameClass: 'portrait',
            takenPrecision: 'unknown',
            visibility: 'private',
            ingestStatus: 'ready_full',
            importedAt: now,
            updatedAt: now,
          },
          {
            id: a2,
            mediaKind: 'photo',
            sourceOrigin: 'archive',
            width: 4032,
            height: 3024,
            aspectRatio: 1.3333,
            frameClass: 'landscape',
            takenPrecision: 'unknown',
            visibility: 'private',
            ingestStatus: 'ready_full',
            importedAt: now,
            updatedAt: now,
          },
        ])
        .run();

      dbCtx.db
        .insert(schema.memories)
        .values({
          id: memId,
          slug: 'sample-trip',
          title: '待确认旅行',
          shortTitle: '待确认',
          eventType: 'travel',
          datePrecision: 'unknown',
          visibility: 'private',
          sourceOrigin: 'archive',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      dbCtx.db
        .insert(schema.memoryAssets)
        .values([
          { memoryId: memId, assetId: a1, sortOrder: 0, role: 'normal', createdAt: now },
          { memoryId: memId, assetId: a2, sortOrder: 1, role: 'normal', createdAt: now },
        ])
        .run();

      const ownerActor = { role: 'owner' as const, authenticated: true };

      // Auto-fallback cover should choose landscape a2 instead of portrait a1
      const before = getMemoryDetail(dbCtx, ownerActor, 'sample-trip');
      expect(before?.event.coverId).toBe(a2);

      // Update title, cover, independent desktop & mobile focal points, homeSceneRank, date & place
      updateMemoryCuration(dbCtx, 'sample-trip', {
        title: '香港维港夜游',
        shortTitle: '香港',
        coverAssetId: a2,
        coverFocal: { x: 0.42, y: 0.36 },
        coverMobileFocal: { x: 0.62, y: 0.28 },
        homeSceneRank: 1,
        datePrecision: 'day',
        dateStart: '2026-05-01',
        dateEnd: '2026-05-03',
        placeName: '香港',
        placeRegion: '中国香港',
      });

      reorderMemoryAssets(dbCtx, 'sample-trip', [a2, a1]);
      updateMemoryAssetLink(dbCtx, 'sample-trip', a2, { role: 'highlight' });
      updateAssetCuration(dbCtx, a1, {
        caption: '雨后的街角',
        focal: { x: 0.5, y: 0.3 },
        mobileFocal: { x: 0.48, y: 0.22 },
        takenAt: '2026-05-02T19:20:00',
        takenPrecision: 'exact',
        placeName: '中环',
      });

      const after = getMemoryDetail(dbCtx, ownerActor, 'sample-trip');
      expect(after?.event.title).toBe('香港维港夜游');
      expect(after?.event.coverFocal).toEqual({ x: 0.42, y: 0.36 });
      expect(after?.event.coverMobileFocal).toEqual({ x: 0.62, y: 0.28 });
      expect(after?.event.date).toEqual({
        precision: 'day',
        start: '2026-05-01',
        end: '2026-05-03',
      });
      expect(after?.event.place?.name).toBe('香港');
      expect(after?.assets.map((x) => x.id)).toEqual([a2, a1]);
      expect(after?.highlights[0]?.id).toBe(a2);
      expect(after?.assets[1]?.caption).toBe('雨后的街角');
      expect(after?.assets[1]?.mobileFocal).toEqual({ x: 0.48, y: 0.22 });
      expect(after?.assets[1]?.takenAt).toBe('2026-05-02T19:20:00');
      expect(after?.assets[1]?.place?.name).toBe('中环');

      const home = getHomePayload(dbCtx, ownerActor);
      expect(home.scenes[0]?.slug).toBe('sample-trip');
    } finally {
      dbCtx.close();
    }
  });

  it('enforces owner authentication on all curation REST endpoints', async () => {
    const { dbCtx, storage, config } = createTempEnv();
    try {
      const { app } = createApp({ dbCtx, storage, config });
      const res1 = await app.request('/api/v1/studio/memories/test', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Unauthorized' }),
      });
      expect(res1.status).toBe(401);

      const res2 = await app.request('/api/v1/studio/memories/test/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetIds: ['a1'] }),
      });
      expect(res2.status).toBe(401);

      const res3 = await app.request('/api/v1/studio/assets/a1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caption: 'nope' }),
      });
      expect(res3.status).toBe(401);
    } finally {
      dbCtx.close();
    }
  });
});
