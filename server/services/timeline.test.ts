import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { loadServerConfig, ensureDataLayout } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import type { MemoryEventDTO, PaginatedResult, TimelineOverviewDTO } from '../../shared/types';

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

async function createSyntheticTimelineHarness() {
  const dataDir = makeTmpDir('moments-tl-data-');
  const srcDir = makeTmpDir('moments-tl-src-');

  const colors = [
    { name: 'a-2026-jun.jpg', r: 210, g: 130, b: 90, w: 1200, h: 800 },
    { name: 'b-2026-apr.jpg', r: 60, g: 110, b: 170, w: 1200, h: 800 },
    { name: 'c-2025-cross.jpg', r: 80, g: 150, b: 110, w: 1200, h: 800 },
    { name: 'd-2025-yearonly.jpg', r: 150, g: 90, b: 150, w: 1200, h: 800 },
    { name: 'e-undated.jpg', r: 110, g: 120, b: 135, w: 1200, h: 800 },
    { name: 'f-private-child.jpg', r: 40, g: 50, b: 60, w: 1200, h: 800 },
  ];

  for (const c of colors) {
    await sharp({
      create: { width: c.w, height: c.h, channels: 3, background: { r: c.r, g: c.g, b: c.b } },
    })
      .jpeg({ quality: 86 })
      .toFile(path.join(srcDir, c.name));
  }

  const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const assetByName = new Map(versions.map((v) => [v.originalFilename, v.assetId]));

  const now = new Date().toISOString();
  const makeMem = (
    slug: string,
    title: string,
    datePrecision: string,
    dateStart: string | null,
    dateEnd: string | null,
    visibility: 'private' | 'public',
    coverFile: string,
  ) => {
    const id = ulid();
    const coverAssetId = assetByName.get(coverFile)!;
    dbCtx.db
      .insert(schema.memories)
      .values({
        id,
        slug,
        title,
        shortTitle: title,
        eventType: 'travel',
        datePrecision,
        dateStart,
        dateEnd,
        coverAssetId,
        visibility,
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    dbCtx.db
      .insert(schema.memoryAssets)
      .values({ memoryId: id, assetId: coverAssetId, sortOrder: 0, role: 'highlight', createdAt: now })
      .run();
    return { id, coverAssetId };
  };

  // Mark public assets for curated_public boundary test
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public' })
    .where(eq(schema.mediaAssets.id, assetByName.get('a-2026-jun.jpg')!))
    .run();

  const mJun = makeMem('trip-2026-jun', '盛夏海岸', 'day', '2026-06-12', '2026-06-18', 'public', 'a-2026-jun.jpg');
  // Link a private child asset inside public memory to ensure guest timeline NEVER counts it!
  dbCtx.db
    .insert(schema.memoryAssets)
    .values({
      memoryId: mJun.id,
      assetId: assetByName.get('f-private-child.jpg')!,
      sortOrder: 1,
      role: 'normal',
      createdAt: now,
    })
    .run();

  makeMem('city-2026-apr', '四月微风', 'month', '2026-04', null, 'private', 'b-2026-apr.jpg');
  makeMem('cross-2025-dec', '跨年雪旅', 'day', '2025-12-29', '2026-01-03', 'private', 'c-2025-cross.jpg');
  makeMem('year-2025-only', '二零二五旧影', 'year', '2025', null, 'private', 'd-2025-yearonly.jpg');
  makeMem('undated-film', '待整理胶片', 'unknown', null, null, 'private', 'e-undated.jpg');

  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 50 });
  return { app, dbCtx, assetByName };
}

const openDbs: Array<{ close: () => void }> = [];

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // already closed
    }
  }
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore transient Windows handle release
    }
  }
});

describe('Phase 08.1 Timeline API: aggregation, privacy boundaries, missing dates & live curation sync', () => {
  it('enforces private_only auth, returns accurate multi-year/cross-year/year-only/undated buckets, and updates live when editing dates', { timeout: 15_000 }, async () => {
    const { app, dbCtx } = await createSyntheticTimelineHarness();
    openDbs.push(dbCtx);
    try {
      // 1. Unauthenticated requests blocked in default private_only mode
      expect((await app.request('/api/v1/timeline/overview')).status).toBe(401);
      expect((await app.request('/api/v1/timeline/events?year=2026')).status).toBe(401);

      // 2. Owner bootstrap & login
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'timeline-owner-2026' }),
      });
      expect(setupRes.status).toBe(201);
      const cookie = extractSessionCookie(setupRes);

      // 3. Owner overview matches exact DB records with zero double-counting & zero fabricated dates
      const ovRes = await app.request('/api/v1/timeline/overview', { headers: { Cookie: cookie } });
      expect(ovRes.status).toBe(200);
      expect(ovRes.headers.get('cache-control')).toBe('no-store');
      const ov = (await ovRes.json()) as TimelineOverviewDTO;

      expect(ov.stats.totalEvents).toBe(5);
      expect(ov.stats.datedEvents).toBe(4);
      expect(ov.stats.undatedEvents).toBe(1);
      expect(ov.stats.totalPhotos).toBe(6);
      expect(ov.years.map((y) => y.year)).toEqual([2026, 2025]);

      const y2026 = ov.years[0];
      expect(y2026.eventCount).toBe(2); // June + April (cross-year from 2025-12 NOT duplicated here!)
      expect(y2026.activeMonthCount).toBe(2);
      expect(y2026.months[5].eventIds).toEqual(['trip-2026-jun']);
      expect(y2026.months[3].eventIds).toEqual(['city-2026-apr']);

      const y2025 = ov.years[1];
      expect(y2025.eventCount).toBe(2); // cross-year in Dec + year-only
      expect(y2025.months[11].eventIds).toEqual(['cross-2025-dec']);
      expect(y2025.yearOnlyEventCount).toBe(1);
      expect(y2025.yearOnlyEventIds).toEqual(['year-2025-only']);
      expect(y2025.months[0].eventCount).toBe(0); // year-only NEVER placed in Jan

      // 4. Query year-only & undated & date range via /api/v1/timeline/events
      const yearOnlyRes = await app.request('/api/v1/timeline/events?year=2025&month=year-only', {
        headers: { Cookie: cookie },
      });
      const yearOnlyData = (await yearOnlyRes.json()) as PaginatedResult<MemoryEventDTO>;
      expect(yearOnlyData.items.map((e) => e.slug)).toEqual(['year-2025-only']);

      const undatedRes = await app.request('/api/v1/timeline/events?undated=true', {
        headers: { Cookie: cookie },
      });
      const undatedData = (await undatedRes.json()) as PaginatedResult<MemoryEventDTO>;
      expect(undatedData.items.map((e) => e.slug)).toEqual(['undated-film']);

      const rangeRes = await app.request('/api/v1/timeline/overview?from=2026-05-01&to=2026-12-31', {
        headers: { Cookie: cookie },
      });
      const rangeOv = (await rangeRes.json()) as TimelineOverviewDTO;
      expect(rangeOv.years.map((y) => y.year)).toEqual([2026]);
      expect(rangeOv.stats.datedEvents).toBe(1);

      // 5. Edit undated memory date via existing curation API -> immediately moves into 2024-08!
      const patchRes = await app.request('/api/v1/studio/memories/undated-film', {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ datePrecision: 'month', dateStart: '2024-08' }),
      });
      expect(patchRes.status).toBe(200);

      const ovAfter = (await (
        await app.request('/api/v1/timeline/overview', { headers: { Cookie: cookie } })
      ).json()) as TimelineOverviewDTO;
      expect(ovAfter.stats.undatedEvents).toBe(0);
      expect(ovAfter.stats.datedEvents).toBe(5);
      expect(ovAfter.years.map((y) => y.year)).toEqual([2026, 2025, 2024]);
      expect(ovAfter.years[2].months[7].eventIds).toEqual(['undated-film']);

      // 6. Curated public boundary: guest sees ONLY public memory & public child photo count (1, not 2!)
      dbCtx.db
        .update(schema.siteConfig)
        .set({ accessMode: 'curated_public' })
        .where(eq(schema.siteConfig.id, 1))
        .run();

      const guestOvRes = await app.request('/api/v1/timeline/overview');
      expect(guestOvRes.status).toBe(200);
      const guestOv = (await guestOvRes.json()) as TimelineOverviewDTO;
      expect(guestOv.stats.totalEvents).toBe(1);
      expect(guestOv.stats.totalPhotos).toBe(1); // private child asset excluded!
      expect(guestOv.years.map((y) => y.year)).toEqual([2026]);
    } finally {
      dbCtx.close();
    }
  });
});
