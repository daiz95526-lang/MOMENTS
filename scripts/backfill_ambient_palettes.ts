/**
 * Safe, Idempotent, Recoverable Local CLI for Ambient Palette Backfill (Phase 08.5.2 Track C)
 *
 * - Default mode is READ-ONLY `--dry-run` (writes nothing, reports missing palette count).
 * - Requires explicit `--apply` to write `ambient_palette_json` for assets where it is NULL.
 * - NEVER modifies original photographs, EXIF metadata, dates, places, or other columns.
 * - NEVER calls external APIs or uploads data; reads local WebP derivatives only.
 * - Per-asset atomic update so partial failure can be resumed cleanly on re-run.
 *
 * Usage:
 *   npx tsx scripts/backfill_ambient_palettes.ts --data-dir <path> [--apply] [--force]
 */

import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { loadServerConfig } from '../server/config';
import { openDatabase, schema } from '../server/db';
import { LocalFsStorageDriver } from '../server/media/storage';
import { extractAmbientPaletteFromFile } from '../server/media/processor';

export interface BackfillResult {
  dryRun: boolean;
  dataDir: string;
  scanned: number;
  missingBefore: number;
  wouldUpdate: number;
  updated: number;
  skipped: number;
  failed: Array<{ assetId: string; reason: string }>;
}

export async function runAmbientPaletteBackfill(options: {
  dataDir?: string;
  apply?: boolean;
  force?: boolean;
}): Promise<BackfillResult> {
  const config = loadServerConfig(options.dataDir ? { dataDir: options.dataDir } : {});
  const dryRun = !options.apply;

  if (!fs.existsSync(config.dbPath)) {
    throw new Error(`DB_NOT_FOUND: ${config.dbPath}`);
  }

  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  try {
    const assets = dbCtx.db.select().from(schema.mediaAssets).all();
    const variants = dbCtx.db.select().from(schema.mediaVariants).all();

    const bestVariantByAsset = new Map<string, string>();
    for (const v of variants) {
      if (v.purpose === 'thumb') {
        bestVariantByAsset.set(v.assetId, v.storageKey);
      } else if (v.purpose === 'ambient' && !bestVariantByAsset.has(v.assetId)) {
        bestVariantByAsset.set(v.assetId, v.storageKey);
      }
    }

    const targets = assets.filter(
      (a) =>
        !a.deletedAt &&
        (options.force || !a.ambientPaletteJson || a.ambientPaletteJson.trim().length <= 2),
    );

    const result: BackfillResult = {
      dryRun,
      dataDir: config.dataDir,
      scanned: assets.filter((a) => !a.deletedAt).length,
      missingBefore: targets.length,
      wouldUpdate: 0,
      updated: 0,
      skipped: assets.filter((a) => !a.deletedAt).length - targets.length,
      failed: [],
    };

    for (const asset of targets) {
      const key = bestVariantByAsset.get(asset.id);
      if (!key) {
        result.failed.push({ assetId: asset.id, reason: 'NO_LOCAL_DERIVATIVE' });
        continue;
      }
      const fullPath = storage.resolveSafePath(key);
      if (!fs.existsSync(fullPath)) {
        result.failed.push({ assetId: asset.id, reason: 'DERIVATIVE_FILE_MISSING' });
        continue;
      }
      const pal = await extractAmbientPaletteFromFile(fullPath);
      if (!pal) {
        result.failed.push({ assetId: asset.id, reason: 'PALETTE_DECODE_FAILED' });
        continue;
      }

      result.wouldUpdate += 1;
      if (!dryRun) {
        dbCtx.db
          .update(schema.mediaAssets)
          .set({
            ambientPaletteJson: JSON.stringify(pal),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(schema.mediaAssets.id, asset.id))
          .run();
        result.updated += 1;
      }
    }

    return result;
  } finally {
    dbCtx.close();
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry).endsWith(path.join('scripts', 'backfill_ambient_palettes.ts'));
}

if (isDirectRun()) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const force = args.includes('--force');
  const dirFlagIdx = args.indexOf('--data-dir');
  const dataDir = dirFlagIdx >= 0 ? args[dirFlagIdx + 1] : undefined;

  runAmbientPaletteBackfill({ dataDir, apply, force })
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error('[backfill_ambient_palettes]', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    });
}
