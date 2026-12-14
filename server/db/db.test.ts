import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import { openDatabase, schema, upsertSearchIndex } from './index';
import { runMigrations } from './migrations';
import { validateDataDirectory } from '../config';

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-db-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Track A: SQLite database, Drizzle schema & directory isolation', () => {
  it('runs migrations repeatedly and idempotently with WAL, foreign keys, and FTS5 enabled', () => {
    const dir = makeTmpDir();
    const dbPath = path.join(dir, 'moments.db');

    const ctx = openDatabase(dbPath);
    try {
      const mode = ctx.sqlite.pragma('journal_mode', { simple: true });
      const fk = ctx.sqlite.pragma('foreign_keys', { simple: true });
      expect(String(mode).toLowerCase()).toBe('wal');
      expect(fk).toBe(1);

      // Re-run migrations a second and third time
      const second = runMigrations(ctx.sqlite);
      expect(second.applied).toEqual([]);
      expect(second.skipped).toContain('0001_initial_schema');

      const third = runMigrations(ctx.sqlite);
      expect(third.applied).toEqual([]);

      // Default site_config follows D-01 private_only
      const [cfg] = ctx.db.select().from(schema.siteConfig).all();
      expect(cfg.accessMode).toBe('private_only');
      expect(cfg.defaultVisibility).toBe('private');

      // FTS5 virtual table works
      upsertSearchIndex(ctx.sqlite, {
        entityType: 'memory',
        entityId: 'mem-1',
        title: '香港之旅',
        body: '维港晚风与山顶夜色',
        locationText: '香港',
        tagsText: '维港 夜色',
      });
      const hits = ctx.sqlite
        .prepare("SELECT entity_id FROM search_fts WHERE search_fts MATCH '维港'")
        .all() as { entity_id: string }[];
      expect(hits.map((h) => h.entity_id)).toEqual(['mem-1']);
    } finally {
      ctx.close();
    }
  });

  it('supports stable logical media ID with version replacement and multi-file Live Photo components', () => {
    const ctx = openDatabase(':memory:');
    try {
      const now = new Date().toISOString();
      const assetId = ulid();
      const memId = ulid();
      const v1Id = ulid();
      const v2Id = ulid();
      const movId = ulid();

      ctx.db
        .insert(schema.mediaAssets)
        .values({
          id: assetId,
          mediaKind: 'live_photo',
          sourceOrigin: 'archive',
          width: 1200,
          height: 800,
          aspectRatio: 1.5,
          frameClass: 'landscape',
          caption: '初始图注',
          focalX: 0.62,
          focalY: 0.35,
          importedAt: now,
          updatedAt: now,
        })
        .run();

      // Version 1 still + Live Photo MOV component
      ctx.db
        .insert(schema.mediaFileVersions)
        .values([
          {
            id: v1Id,
            assetId,
            componentRole: 'still',
            versionNumber: 1,
            isCurrent: 1,
            sha256: 'a'.repeat(64),
            originalFilename: 'IMG_0001_compressed.jpg',
            storageKey: `originals/2026/11/${assetId}_v1.jpg`,
            mimeType: 'image/jpeg',
            format: 'jpeg',
            byteSize: 120_000,
            width: 1200,
            height: 800,
            createdAt: now,
          },
          {
            id: movId,
            assetId,
            componentRole: 'live_video',
            versionNumber: 1,
            isCurrent: 1,
            sha256: 'b'.repeat(64),
            originalFilename: 'IMG_0001.MOV',
            storageKey: `originals/2026/11/${assetId}_live.mov`,
            mimeType: 'video/quicktime',
            format: 'mov',
            byteSize: 2_400_000,
            durationMs: 2800,
            createdAt: now,
          },
        ])
        .run();

      // Link asset to memory as cover and ordered item
      ctx.db
        .insert(schema.memories)
        .values({
          id: memId,
          slug: 'test-memory',
          title: '测试记忆',
          shortTitle: '测试',
          eventType: 'travel',
          coverAssetId: assetId,
          coverFocalX: 0.62,
          coverFocalY: 0.35,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId: memId,
          assetId,
          sortOrder: 0,
          role: 'highlight',
          createdAt: now,
        })
        .run();

      // Simulate upgrading to high-res original (Constraint A)
      ctx.db
        .update(schema.mediaFileVersions)
        .set({ isCurrent: 0, replacedById: v2Id, supersededAt: now })
        .where(eq(schema.mediaFileVersions.id, v1Id))
        .run();
      ctx.db
        .insert(schema.mediaFileVersions)
        .values({
          id: v2Id,
          assetId,
          componentRole: 'still',
          versionNumber: 2,
          isCurrent: 1,
          sha256: 'c'.repeat(64),
          originalFilename: 'IMG_0001.HEIC',
          storageKey: `originals/2026/11/${assetId}_v2.heic`,
          mimeType: 'image/heic',
          format: 'heic',
          byteSize: 4_500_000,
          width: 4032,
          height: 3024,
          createdAt: now,
        })
        .run();
      ctx.db
        .update(schema.mediaAssets)
        .set({ currentFileVersionId: v2Id, width: 4032, height: 3024, updatedAt: now })
        .where(eq(schema.mediaAssets.id, assetId))
        .run();

      // Verify logical asset, cover, focal point, caption, and version history remain intact
      const [mem] = ctx.db.select().from(schema.memories).where(eq(schema.memories.id, memId)).all();
      expect(mem.coverAssetId).toBe(assetId);
      expect(mem.coverFocalX).toBe(0.62);

      const versions = ctx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.assetId, assetId))
        .all();
      expect(versions).toHaveLength(3);
      expect(versions.find((v) => v.id === v1Id)?.isCurrent).toBe(0);
      expect(versions.find((v) => v.id === v1Id)?.replacedById).toBe(v2Id);
      expect(versions.find((v) => v.id === v2Id)?.isCurrent).toBe(1);
      expect(versions.find((v) => v.id === movId)?.componentRole).toBe('live_video');

      // Foreign key constraint rejects invalid asset_id
      expect(() => {
        ctx.db
          .insert(schema.memoryAssets)
          .values({
            memoryId: memId,
            assetId: 'non-existent-asset',
            sortOrder: 1,
            role: 'normal',
            createdAt: now,
          })
          .run();
      }).toThrow();
    } finally {
      ctx.close();
    }
  });

  it('rejects data directories inside the git repository or overlapping MOMENTS-Media and checks disk space', () => {
    const repoRoot = process.cwd();
    const inside = validateDataDirectory(path.join(repoRoot, 'data-inside'), { repoRoot });
    expect(inside.ok).toBe(false);
    expect(inside.reason).toContain('DATA_DIR_INSIDE_REPO');

    const mediaOverlap = validateDataDirectory(path.resolve(repoRoot, '..', 'MOMENTS-Media'), { repoRoot });
    expect(mediaOverlap.ok).toBe(false);
    expect(mediaOverlap.reason).toContain('DATA_DIR_OVERLAPS_FORBIDDEN');

    const externalOk = validateDataDirectory(path.join(os.tmpdir(), 'moments-valid-data-check'), {
      repoRoot,
      minFreeBytes: 1024,
    });
    expect(externalOk.ok).toBe(true);
    expect(externalOk.freeBytes).toBeGreaterThan(0);

    const impossibleDisk = validateDataDirectory(path.join(os.tmpdir(), 'moments-huge-check'), {
      repoRoot,
      minFreeBytes: Number.MAX_SAFE_INTEGER,
    });
    expect(impossibleDisk.ok).toBe(false);
    expect(impossibleDisk.reason).toContain('INSUFFICIENT_DISK_SPACE');
  });
});
