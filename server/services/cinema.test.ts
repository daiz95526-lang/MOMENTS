import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { setupOwner } from '../auth/service';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema } from '../db';
import { ingestDirectory } from '../media/ingest';
import { LocalFsStorageDriver } from '../media/storage';

const tempDirs: string[] = [];

function createMinimalWavBuffer(durationSec = 1, sampleRate = 8000): Buffer {
  const numSamples = durationSec * sampleRate;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

async function createCinemaTestEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-cinema-test-'));
  tempDirs.push(root);
  const srcDir = path.join(root, 'src');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(srcDir, { recursive: true });

  await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 44, g: 68, b: 102 } } })
    .jpeg({ quality: 82 })
    .toFile(path.join(srcDir, 'land-1.jpg'));
  await sharp({ create: { width: 800, height: 1200, channels: 3, background: { r: 120, g: 82, b: 64 } } })
    .jpeg({ quality: 82 })
    .toFile(path.join(srcDir, 'port-1.jpg'));
  await sharp({ create: { width: 1400, height: 900, channels: 3, background: { r: 62, g: 112, b: 84 } } })
    .jpeg({ quality: 82 })
    .toFile(path.join(srcDir, 'land-2.jpg'));

  const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
  await setupOwner(dbCtx, 'cinema-test-pass-2026', 'Owner');

  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const assetIds = versions.map((v) => v.assetId);
  const now = new Date().toISOString();
  const memId = ulid();

  dbCtx.db
    .insert(schema.memories)
    .values({
      id: memId,
      slug: 'test-cinema-trip',
      title: '测试海边旅途',
      shortTitle: '海边旅途',
      eventType: 'nature',
      datePrecision: 'day',
      dateStart: '2026-08-10',
      dateEnd: '2026-08-12',
      isOngoing: 0,
      summary: '一段合成测试记忆',
      coverAssetId: assetIds[0],
      homeSceneRank: 1,
      featuredRank: 1,
      visibility: 'private',
      sourceOrigin: 'archive',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  assetIds.forEach((assetId, idx) => {
    dbCtx.db
      .insert(schema.memoryAssets)
      .values({
        memoryId: memId,
        assetId,
        sortOrder: idx,
        role: idx === 2 ? 'highlight' : 'normal',
        createdAt: now,
      })
      .run();
  });

  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });
  return { app, dbCtx, storage, assetIds };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Memory Cinema API, curation persistence, and private audio security', () => {
  it('enforces private_only 401 on all cinema and custom audio routes for unauthenticated requests', async () => {
    const { app, dbCtx } = await createCinemaTestEnv();
    try {
      const overviewRes = await app.request('/api/v1/cinema/overview');
      expect(overviewRes.status).toBe(401);

      const filmRes = await app.request('/api/v1/cinema/memories/test-cinema-trip');
      expect(filmRes.status).toBe(401);

      const saveRes = await app.request('/api/v1/studio/cinema/memories/test-cinema-trip', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: 'urban_light' }),
      });
      expect(saveRes.status).toBe(401);
    } finally {
      dbCtx.close();
    }
  });

  it('supports multiple playback presets without duplicating photos, plus private custom audio upload & Range streaming', async () => {
    const { app, dbCtx, assetIds } = await createCinemaTestEnv();
    try {
      // Login as owner
      const loginRes = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'cinema-test-pass-2026' }),
      });
      expect(loginRes.status).toBe(200);
      const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

      // 1. Overview returns real computed duration
      const ovRes = await app.request('/api/v1/cinema/overview', {
        headers: { Cookie: cookie },
      });
      expect(ovRes.status).toBe(200);
      const ov = (await ovRes.json()) as {
        items: Array<{ durationMs: number; sceneCount: number; event: { slug: string } }>;
        tracks: Array<{ id: string }>;
      };
      expect(ov.items).toHaveLength(1);
      expect(ov.items[0].durationMs).toBeGreaterThan(10000);
      expect(ov.tracks.length).toBeGreaterThanOrEqual(3);

      // 2. Save default curation config + second named preset on the same memory without duplicating assets
      const putDef = await app.request('/api/v1/studio/cinema/memories/test-cinema-trip', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presetKey: 'default',
          presetLabel: '默认山海版',
          titleOverride: '海风里的八月',
          openingText: '轻装出发',
          endingText: '留存此刻',
          theme: 'into_nature',
          pace: 'gentle',
          chapters: [{ id: 'ch-1', title: '海边漫步', startAssetId: assetIds[1] }],
          makeDefault: true,
        }),
      });
      expect(putDef.status).toBe(200);

      const putSecond = await app.request('/api/v1/studio/cinema/memories/test-cinema-trip', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presetKey: 'night-cut',
          presetLabel: '城市节奏版',
          theme: 'urban_light',
          pace: 'rhythmic',
          musicTrackId: 'none',
          makeDefault: false,
        }),
      });
      expect(putSecond.status).toBe(200);
      const secondFilm = (await putSecond.json()) as {
        configs: Array<{ presetKey: string }>;
        assets: Array<{ id: string }>;
      };
      expect(secondFilm.configs.map((c) => c.presetKey).sort()).toEqual(['default', 'night-cut']);
      // Original assets NOT duplicated in DB
      expect(dbCtx.db.select().from(schema.mediaAssets).all()).toHaveLength(3);

      // 3. Upload a private local WAV track bound to Lyria theme slot `urban_light` and verify Range 206 + 401
      const wavBuf = createMinimalWavBuffer(2, 8000);
      const fd = new FormData();
      fd.append('file', new File([wavBuf], 'city-lights.wav', { type: 'audio/wav' }));
      fd.append('title', 'City Lights');
      fd.append('boundTheme', 'urban_light');

      const upRes = await app.request('/api/v1/studio/cinema/audio', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: fd,
      });
      expect(upRes.status).toBe(201);
      const uploadedTrack = (await upRes.json()) as {
        id: string;
        src: string;
        durationMs: number | null;
        boundTheme: string | null;
      };
      expect(uploadedTrack.src).toBe(`/media/audio/${uploadedTrack.id}`);
      expect(uploadedTrack.durationMs).toBe(2000);
      expect(uploadedTrack.boundTheme).toBe('urban_light');

      // Rebind audio track to `into_nature` via PATCH
      const patchAudio = await app.request(`/api/v1/studio/cinema/audio/${uploadedTrack.id}`, {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ boundTheme: 'into_nature', title: 'Beyond the Mountains' }),
      });
      expect(patchAudio.status).toBe(200);
      const rebound = (await patchAudio.json()) as { boundTheme: string | null; title: string };
      expect(rebound.boundTheme).toBe('into_nature');
      expect(rebound.title).toBe('Beyond the Mountains');

      // Unauthenticated request to private audio MUST be rejected with 401
      const unauthAudio = await app.request(uploadedTrack.src);
      expect(unauthAudio.status).toBe(401);

      // Authenticated Range request returns 206 Partial Content
      const rangeAudio = await app.request(uploadedTrack.src, {
        headers: { Cookie: cookie, Range: 'bytes=0-127' },
      });
      expect(rangeAudio.status).toBe(206);
      expect(rangeAudio.headers.get('content-range')).toMatch(/^bytes 0-127\//);
      expect(rangeAudio.headers.get('cache-control')).toBe('private, no-store');

      // Delete custom preset & custom audio cleanly
      const delPreset = await app.request('/api/v1/studio/cinema/memories/test-cinema-trip/night-cut', {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      expect(delPreset.status).toBe(200);

      const delAudio = await app.request(`/api/v1/studio/cinema/audio/${uploadedTrack.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      expect(delAudio.status).toBe(200);

      const deletedFetch = await app.request(uploadedTrack.src, {
        headers: { Cookie: cookie },
      });
      expect(deletedFetch.status).toBe(404);
    } finally {
      dbCtx.close();
    }
  });
});
