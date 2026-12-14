import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import {
  clearRuntimeAmbientPaletteCache,
  getRuntimeAmbientPaletteVersion,
  getSingleAsset,
  warmRuntimeAmbientPalettes,
} from './archiveService';
import { runAmbientPaletteBackfill } from '../../scripts/backfill_ambient_palettes';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSamplePhoto(filePath: string, c1: string, c2: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient></defs>
    <rect width="320" height="240" fill="url(#g)"/>
  </svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toFile(filePath);
}

afterEach(() => {
  clearRuntimeAmbientPaletteCache();
  sharp.cache(false);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
    } catch {
      // Windows antivirus / sharp libvips transient file handle release
    }
  }
});

describe('Track C — read-only runtime palette enrichment & idempotent backfill', () => {
  it('enriches legacy NULL ambient_palette_json in memory with zero DB writes, and backfills idempotently on isolated archive', async () => {
    const dataDir = makeTempDir('moments-amb-data-');
    const srcDir = makeTempDir('moments-amb-src-');
    const photoA = path.join(srcDir, 'sunset.jpg');
    const photoB = path.join(srcDir, 'harbor.jpg');
    await createSamplePhoto(photoA, '#d86e34', '#2c1816');
    await createSamplePhoto(photoB, '#1d4d82', '#0e1e36');

    const config = loadServerConfig({ dataDir, allowInsideRepoForTest: true });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    try {
      await ingestDirectory(dbCtx, storage, {
        sourceDir: srcDir,
      });

      const assets = dbCtx.db.select().from(schema.mediaAssets).all();
      expect(assets).toHaveLength(2);
      // Newly ingested assets automatically receive ambient_palette_json
      expect(assets.every((a) => Boolean(a.ambientPaletteJson))).toBe(true);

      // Simulate legacy Phase 07.3 assets with NULL ambient_palette_json
      for (const a of assets) {
        dbCtx.db
          .update(schema.mediaAssets)
          .set({ ambientPaletteJson: null })
          .where(eq(schema.mediaAssets.id, a.id))
          .run();
      }

      // 1. Read-only runtime enrichment derives palettes from local derivatives with ZERO DB writes
      expect(getRuntimeAmbientPaletteVersion()).toBe(0);
      const warmRes = await warmRuntimeAmbientPalettes(dbCtx, storage);
      expect(warmRes.totalMissing).toBe(2);
      expect(warmRes.derived).toBe(2);
      expect(getRuntimeAmbientPaletteVersion()).toBe(1);
      // Repeating warm when all are cached does not spuriously bump version
      await warmRuntimeAmbientPalettes(dbCtx, storage);
      expect(getRuntimeAmbientPaletteVersion()).toBe(1);

      // Verify DB rows remain untouched (NULL)
      const afterWarmRows = dbCtx.db.select().from(schema.mediaAssets).all();
      expect(afterWarmRows.every((a) => a.ambientPaletteJson === null)).toBe(true);

      // Verify API DTO returns genuine derived palette
      const dto = getSingleAsset(
        dbCtx,
        { authenticated: true, role: 'owner', shareGrant: null },
        assets[0].id,
      );
      expect(dto?.ambientPalette).toBeTruthy();
      expect(dto?.ambientPalette?.primary).toHaveLength(3);
      expect(dto?.ambientPalette?.secondary).toHaveLength(3);
    } finally {
      dbCtx.close();
    }

    const shaOrNull = (filePath: string) =>
      fs.existsSync(filePath)
        ? crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
        : null;

    // 2. Dry-run backfill writes nothing: wouldUpdate reflects candidates, updated MUST be 0,
    // and steady-state DB + WAL signatures remain byte-for-byte unchanged (IA085-05).
    const dbShaBeforeDry = shaOrNull(config.dbPath);
    const walShaBeforeDry = shaOrNull(`${config.dbPath}-wal`);

    const dryRes = await runAmbientPaletteBackfill({ dataDir, apply: false });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.missingBefore).toBe(2);
    expect(dryRes.wouldUpdate).toBe(2);
    expect(dryRes.updated).toBe(0);
    expect(dryRes.failed).toHaveLength(0);

    expect(shaOrNull(config.dbPath)).toBe(dbShaBeforeDry);
    expect(shaOrNull(`${config.dbPath}-wal`)).toBe(walShaBeforeDry);

    const checkAfterDry = openDatabase(config.dbPath);
    try {
      const rows = checkAfterDry.db.select().from(schema.mediaAssets).all();
      expect(rows.every((a) => a.ambientPaletteJson === null)).toBe(true);
    } finally {
      checkAfterDry.close();
    }

    // 3. Apply backfill updates missing rows atomically; 2nd run is idempotent (0 updated)
    const applyRes = await runAmbientPaletteBackfill({ dataDir, apply: true });
    expect(applyRes.dryRun).toBe(false);
    expect(applyRes.wouldUpdate).toBe(2);
    expect(applyRes.updated).toBe(2);
    expect(applyRes.failed).toHaveLength(0);

    const secondRes = await runAmbientPaletteBackfill({ dataDir, apply: true });
    expect(secondRes.missingBefore).toBe(0);
    expect(secondRes.wouldUpdate).toBe(0);
    expect(secondRes.updated).toBe(0);
    expect(secondRes.skipped).toBe(2);
  });
});
