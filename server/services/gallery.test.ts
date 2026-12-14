import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { loadServerConfig, ensureDataLayout } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import type {
  GalleryAssetItemDTO,
  GalleryOverviewDTO,
  PaginatedResult,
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
      // ignore cleanup race on Windows
    }
  }
});

describe('Phase 08.5.1 Gallery & Life Atlas API: auth, Studio curation sync & trash exclusion', () => {
  it('enforces private_only 401, reflects live Studio gallery/timeline curation, and excludes trashed assets', async () => {
    const dataDir = makeTmpDir('moments-gal-data-');
    const srcDir = makeTmpDir('moments-gal-src-');

    const fixtures = [
      { name: 'warm-landscape.jpg', r: 225, g: 135, b: 65, w: 1200, h: 800 },
      { name: 'cool-portrait.jpg', r: 45, g: 95, b: 195, w: 800, h: 1200 },
      { name: 'neutral-square.jpg', r: 128, g: 128, b: 130, w: 960, h: 960 },
    ];
    for (const fx of fixtures) {
      await sharp({
        create: { width: fx.w, height: fx.h, channels: 3, background: { r: fx.r, g: fx.g, b: fx.b } },
      })
        .jpeg({ quality: 86 })
        .toFile(path.join(srcDir, fx.name));
    }

    const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
    const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
    const assetByName = new Map(versions.map((v) => [v.originalFilename, v.assetId]));

    const warmId = assetByName.get('warm-landscape.jpg')!;
    const coolId = assetByName.get('cool-portrait.jpg')!;
    const neutralId = assetByName.get('neutral-square.jpg')!;

    const now = new Date().toISOString();
    const memId = ulid();
    dbCtx.db
      .insert(schema.memories)
      .values({
        id: memId,
        slug: 'coastal-evening',
        title: '海岸黄昏',
        shortTitle: '海岸',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2026-06-18',
        dateEnd: '2026-06-19',
        summary: '夏夜海风与落日。',
        coverAssetId: warmId,
        visibility: 'private',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    [warmId, coolId, neutralId].forEach((assetId, idx) => {
      dbCtx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId: memId,
          assetId,
          sortOrder: idx,
          role: idx === 0 ? 'hero' : 'normal',
          createdAt: now,
        })
        .run();
    });

    const { app } = createApp({ dbCtx, storage, config });

    // 1. Default private_only denies unauthenticated gallery requests
    const unauthOverview = await app.request('/api/v1/gallery/overview');
    expect(unauthOverview.status).toBe(401);
    const unauthAssets = await app.request('/api/v1/gallery/assets');
    expect(unauthAssets.status).toBe(401);

    // 2. Bootstrap & authenticate owner
    const bootRes = await app.request('/api/v1/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'GalleryPassword2026!', displayName: 'Owner' }),
    });
    expect(bootRes.status).toBe(201);
    const cookie = extractSessionCookie(bootRes);
    expect(cookie).toContain('moments_session=');

    // 3. Initial gallery overview reflects real archive (0 featured, 3 photos, 0 themes)
    const ov1Res = await app.request('/api/v1/gallery/overview', { headers: { Cookie: cookie } });
    expect(ov1Res.status).toBe(200);
    expect(ov1Res.headers.get('cache-control')).toBe('no-store');
    const ov1 = (await ov1Res.json()) as GalleryOverviewDTO;
    expect(ov1.facets.totalPhotos).toBe(3);
    expect(ov1.facets.featuredCount).toBe(0);
    expect(ov1.themes).toEqual([]);

    // 4. Studio curation: create real tags, attach to assets, curate featured photos, rank, galleryCaption, life stage & milestone
    const tNight = (await (
      await app.request('/api/v1/studio/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: '夜色', category: 'mood' }),
      })
    ).json()) as { id: string };
    const tPortrait = (await (
      await app.request('/api/v1/studio/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: '肖像', category: 'subject' }),
      })
    ).json()) as { id: string };

    const studioPatch1 = await app.request(`/api/v1/studio/assets/${coolId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        isFeatured: true,
        galleryCaption: '深蓝夜色中的竖幅构图',
        tagIds: [tNight.id, tPortrait.id],
      }),
    });
    expect(studioPatch1.status).toBe(200);

    const studioPatch2 = await app.request(`/api/v1/studio/assets/${warmId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        isFeatured: true,
        galleryCaption: '金色暮光海岸线',
        tagIds: [tNight.id],
      }),
    });
    expect(studioPatch2.status).toBe(200);

    const reorderRes = await app.request('/api/v1/studio/gallery/order', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ assetIds: [coolId, warmId] }),
    });
    expect(reorderRes.status).toBe(200);

    const stageRes = await app.request('/api/v1/studio/life/stages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: '山海旅居',
        periodLabel: '2026',
        description: '沿海与群山之间的真实记录',
      }),
    });
    expect(stageRes.status).toBe(201);

    const memPatch = await app.request(`/api/v1/studio/memories/coastal-evening`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ lifeStage: '山海旅居', isMilestone: true }),
    });
    expect(memPatch.status).toBe(200);

    // 5. Verify immediate front-stage Gallery & Timeline sync
    const ov2Res = await app.request('/api/v1/gallery/overview', { headers: { Cookie: cookie } });
    const ov2 = (await ov2Res.json()) as GalleryOverviewDTO;
    expect(ov2.featured.map((f) => f.asset.id)).toEqual([coolId, warmId]);
    expect(ov2.featured[0].asset.galleryCaption).toBe('深蓝夜色中的竖幅构图');
    expect(ov2.themes.map((t) => [t.name, t.count])).toEqual([
      ['夜色', 2],
      ['肖像', 1],
    ]);

    const tagFilteredRes = await app.request(
      `/api/v1/gallery/assets?tag=${encodeURIComponent('肖像')}&frame=portrait`,
      { headers: { Cookie: cookie } },
    );
    const tagFiltered = (await tagFilteredRes.json()) as PaginatedResult<GalleryAssetItemDTO>;
    expect(tagFiltered.items.map((i) => i.asset.id)).toEqual([coolId]);

    const tlRes = await app.request('/api/v1/timeline/overview?milestoneOnly=true', {
      headers: { Cookie: cookie },
    });
    const tl = (await tlRes.json()) as TimelineOverviewDTO;
    expect(tl.stats.milestoneCount).toBe(1);
    expect(tl.lifeStages?.some((s) => s.name === '山海旅居' && s.memoryCount === 1)).toBe(true);

    // 6. Soft-delete neutral asset into Trash -> excluded from gallery; restore -> reappears
    const trashRes = await app.request('/api/v1/studio/trash/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ entityType: 'asset', entityId: neutralId }),
    });
    expect(trashRes.status).toBe(200);

    const afterTrashRes = await app.request('/api/v1/gallery/assets', {
      headers: { Cookie: cookie },
    });
    const afterTrash = (await afterTrashRes.json()) as PaginatedResult<GalleryAssetItemDTO>;
    expect(afterTrash.total).toBe(2);
    expect(afterTrash.items.some((i) => i.asset.id === neutralId)).toBe(false);

    const restoreRes = await app.request('/api/v1/studio/trash/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ items: [{ entityType: 'asset', entityId: neutralId }] }),
    });
    expect(restoreRes.status).toBe(200);

    const afterRestoreRes = await app.request('/api/v1/gallery/assets', {
      headers: { Cookie: cookie },
    });
    const afterRestore = (await afterRestoreRes.json()) as PaginatedResult<GalleryAssetItemDTO>;
    expect(afterRestore.total).toBe(3);

    dbCtx.sqlite.close();
  });
});
