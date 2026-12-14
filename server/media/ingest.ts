import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import { isSubPath } from '../config';
import {
  detectMagicFileType,
  extractMediaMetadata,
  probeVideoOptional,
  type DetectedFileType,
} from './metadata';
import { processImageFile, RESPONSIVE_TIERS, type GeneratedVariant } from './processor';
import { sha256File, type StorageDriver } from './storage';
import type { HeicBackendName } from './heic';
import type { ComponentRole, SourceOrigin, Visibility } from '../../shared/types';

export interface IngestOptions {
  sourceDir: string;
  dryRun?: boolean;
  sourceOrigin?: SourceOrigin;
  visibility?: Visibility;
  memoryId?: string;
  forceHeicBackend?: HeicBackendName;
  /** Optional hook used in tests to simulate an interruption after N files */
  simulateInterruptAfter?: number;
  /** Forbid scanning protected directories such as MOMENTS-Media unless explicitly authorized */
  forbiddenSourceDirs?: string[];
  /** Explicit opt-in required when scanning the sibling MOMENTS-Media directory (Phase 07.3+) */
  allowAuthorizedMediaDir?: boolean;
}

export interface IngestFileOutcome {
  relativePath: string;
  status: 'imported' | 'deduplicated' | 'rebuilt' | 'skipped' | 'failed' | 'dry_run';
  assetId?: string;
  fileVersionId?: string;
  sha256?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface IngestRunResult {
  jobId: string;
  status: 'completed' | 'completed_with_errors' | 'interrupted' | 'failed';
  dryRun: boolean;
  totalFiles: number;
  imported: number;
  deduplicated: number;
  rebuilt: number;
  skipped: number;
  failed: number;
  livePairsDetected: number;
  outcomes: IngestFileOutcome[];
}

interface ScannedEntry {
  absPath: string;
  relativePath: string;
  byteSize: number;
  dirKey: string;
  baseStem: string;
  extLower: string;
}

async function scanDirectoryReadOnly(rootDir: string): Promise<ScannedEntry[]> {
  const entries: ScannedEntry[] = [];
  const rootAbs = path.resolve(rootDir);

  async function walk(cur: string) {
    const dirents = await fsp.readdir(cur, { withFileTypes: true });
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const d of dirents) {
      if (d.name.startsWith('.') || d.name === 'Thumbs.db' || d.name === 'desktop.ini') continue;
      const full = path.join(cur, d.name);
      if (d.isDirectory()) {
        await walk(full);
      } else if (d.isFile()) {
        const st = await fsp.stat(full);
        const rel = path.relative(rootAbs, full).replace(/\\/g, '/');
        const parsed = path.parse(rel);
        entries.push({
          absPath: full,
          relativePath: rel,
          byteSize: st.size,
          dirKey: parsed.dir,
          baseStem: parsed.name.toLowerCase(),
          extLower: parsed.ext.toLowerCase(),
        });
      }
    }
  }

  await walk(rootAbs);
  return entries;
}

function originalStorageKey(
  assetId: string,
  versionNumber: number,
  ext: string,
  takenAt: string | null,
  role: ComponentRole,
): string {
  const datePart =
    takenAt && /^\d{4}-\d{2}/.test(takenAt) ? `${takenAt.slice(0, 4)}/${takenAt.slice(5, 7)}` : 'undated';
  const suffix = role === 'live_video' ? `_live_v${versionNumber}` : `_v${versionNumber}`;
  const cleanExt = ext.replace(/^\./, '').toLowerCase() || 'bin';
  return `originals/${datePart}/${assetId}${suffix}.${cleanExt}`;
}

function derivativeStorageKey(assetId: string, purpose: string, format: string, versionHash: string): string {
  return `derivatives/${assetId}/${purpose}-${versionHash}.${format}`;
}

async function persistVariants(
  dbCtx: DbContext,
  storage: StorageDriver,
  assetId: string,
  fileVersionId: string,
  variants: GeneratedVariant[],
): Promise<void> {
  const now = new Date().toISOString();
  for (const v of variants) {
    const versionHash = ulid().slice(-8).toLowerCase();
    const key = derivativeStorageKey(assetId, v.purpose, v.format, versionHash);
    const stored = await storage.putBuffer(key, v.buffer);
    const shortHash = stored.sha256.slice(0, 12);

    dbCtx.db
      .insert(schema.mediaVariants)
      .values({
        id: ulid(),
        assetId,
        fileVersionId,
        purpose: v.purpose,
        format: v.format,
        width: v.width,
        height: v.height,
        byteSize: stored.byteSize,
        storageKey: stored.key,
        versionHash: shortHash,
        status: 'ready',
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.mediaVariants.assetId, schema.mediaVariants.purpose, schema.mediaVariants.format],
        set: {
          fileVersionId,
          width: v.width,
          height: v.height,
          byteSize: stored.byteSize,
          storageKey: stored.key,
          versionHash: shortHash,
          status: 'ready',
          createdAt: now,
        },
      })
      .run();
  }
}

function expectedVariantPurposes(sourceWidth: number): string[] {
  const purposes: string[] = [];
  for (const tier of RESPONSIVE_TIERS) {
    if (tier.minSourceWidth && sourceWidth < tier.minSourceWidth) continue;
    if (!tier.minSourceWidth && tier.width > sourceWidth && purposes.length > 0) continue;
    purposes.push(tier.purpose);
  }
  purposes.push('ambient');
  return purposes;
}

export async function findMissingDerivativesForAsset(
  dbCtx: DbContext,
  storage: StorageDriver,
  assetId: string,
): Promise<string[]> {
  const [asset] = dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)).all();
  if (!asset || asset.mediaKind === 'video') return [];

  const rows = dbCtx.db
    .select()
    .from(schema.mediaVariants)
    .where(eq(schema.mediaVariants.assetId, assetId))
    .all();
  const byPurpose = new Map(rows.map((r) => [r.purpose, r]));

  const missing: string[] = [];
  for (const purpose of expectedVariantPurposes(asset.width)) {
    const row = byPurpose.get(purpose);
    if (!row || row.status !== 'ready' || !(await storage.exists(row.storageKey))) {
      missing.push(purpose);
    }
  }
  return missing;
}

/**
 * Rebuild missing or stale derivatives for a single logical asset directly from its
 * current lossless original in `vault/originals/`.
 */
export async function rebuildAssetDerivatives(
  dbCtx: DbContext,
  storage: StorageDriver,
  assetId: string,
  options: { forceHeicBackend?: HeicBackendName } = {},
): Promise<{ rebuilt: boolean; variantCount: number }> {
  const [asset] = dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)).all();
  if (!asset || asset.mediaKind === 'video') {
    return { rebuilt: false, variantCount: 0 };
  }

  const [stillVersion] = dbCtx.db
    .select()
    .from(schema.mediaFileVersions)
    .where(
      and(
        eq(schema.mediaFileVersions.assetId, assetId),
        eq(schema.mediaFileVersions.componentRole, 'still'),
        eq(schema.mediaFileVersions.isCurrent, 1),
      ),
    )
    .all();
  if (!stillVersion) {
    throw new Error(`MISSING_CURRENT_ORIGINAL: no current still version for asset ${assetId}`);
  }

  const origPath = storage.resolveSafePath(stillVersion.storageKey);
  const processed = await processImageFile(origPath, stillVersion.mimeType, {
    forceHeicBackend: options.forceHeicBackend,
  });

  await persistVariants(dbCtx, storage, assetId, stillVersion.id, processed.variants);

  dbCtx.db
    .update(schema.mediaAssets)
    .set({
      width: processed.width,
      height: processed.height,
      aspectRatio: processed.aspectRatio,
      frameClass: processed.frameClass,
      ambientRgb: JSON.stringify(processed.ambientRgb),
      glowRgb: JSON.stringify(processed.glowRgb),
      ambientPaletteJson: JSON.stringify(processed.ambientPalette),
      topLuma: processed.topLuma,
      leftLuma: processed.leftLuma,
      lqipDataUri: processed.lqipDataUri,
      ingestStatus: 'ready_full',
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.mediaAssets.id, assetId))
    .run();

  return { rebuilt: true, variantCount: processed.variants.length };
}

/**
 * Constraint A: Replace an existing logical asset's physical original file (e.g. upgrading
 * a compressed photo to the lossless high-res original) while preserving:
 * - stable logical `media_assets.id`
 * - all `memory_assets` event associations, sort order, role, caption overrides
 * - `memories.cover_asset_id`, `cover_focal_x/y`, `focal_x/y`, `asset_tags`, `caption`
 * - superseded version record (`is_current = 0`, `replaced_by_id`, `superseded_at`)
 * and regenerating all responsive derivatives from the new version.
 *
 * Atomicity & failure compensation (DATA-072-01):
 * 1. Stages the read-only source into `staging/` with SHA-256 verification and runs
 *    dedup + metadata extraction + full image decode BEFORE touching `vault/originals/` or DB.
 * 2. Writes new derivatives to fresh unique keys and promotes the formal original to `vault/originals/`.
 * 3. Commits version switch, asset metadata, and variant rows in ONE SQLite transaction.
 * 4. On any failure (decode, derivative write, formal copy, or DB commit), compensates by
 *    deleting ONLY newly written unreferenced keys (never touching referenced or shared files),
 *    and always removes the staging copy in `finally`.
 */
export async function replaceAssetOriginalVersion(
  dbCtx: DbContext,
  storage: StorageDriver,
  params: {
    assetId: string;
    newSourcePath: string;
    notes?: string;
    forceHeicBackend?: HeicBackendName;
  },
): Promise<{
  assetId: string;
  previousVersionId: string | null;
  newVersionId: string;
  versionNumber: number;
  width: number;
  height: number;
  sha256: string;
}> {
  const { assetId, newSourcePath, notes, forceHeicBackend } = params;
  const [asset] = dbCtx.db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.id, assetId)).all();
  if (!asset) {
    throw new Error(`ASSET_NOT_FOUND: ${assetId}`);
  }

  const detected = await detectMagicFileType(newSourcePath);
  if (detected.category !== 'image') {
    throw new Error(`UNSUPPORTED_REPLACEMENT_TYPE: ${detected.mime}`);
  }

  // Step 1: Isolate staging copy inside try/finally so any failure (including staging read-back EIO) cleans up
  const stagingKey = `staging/replace-${assetId}-${ulid()}.${detected.ext || 'bin'}`;

  let formalOriginalKey: string | null = null;
  const writtenDerivatives: Array<{
    purpose: string;
    format: string;
    width: number;
    height: number;
    byteSize: number;
    storageKey: string;
    versionHash: string;
  }> = [];

  const isOriginalReferenced = (key: string): boolean =>
    dbCtx.db
      .select({ id: schema.mediaFileVersions.id })
      .from(schema.mediaFileVersions)
      .where(eq(schema.mediaFileVersions.storageKey, key))
      .all().length > 0;

  const isVariantReferenced = (key: string): boolean =>
    dbCtx.db
      .select({ id: schema.mediaVariants.id })
      .from(schema.mediaVariants)
      .where(eq(schema.mediaVariants.storageKey, key))
      .all().length > 0;

  try {
    const staged = await storage.putFileCopy(newSourcePath, stagingKey);
    const stagedPath = storage.resolveSafePath(staged.key);

    // Exact duplicate check using the verified staged hash (avoids source TOCTOU)
    const dup = dbCtx.db
      .select()
      .from(schema.mediaFileVersions)
      .where(eq(schema.mediaFileVersions.sha256, staged.sha256))
      .all();
    if (dup.length > 0) {
      throw new Error(`DUPLICATE_FILE_HASH: identical file already stored in version ${dup[0].id}`);
    }

    const existingVersions = dbCtx.db
      .select()
      .from(schema.mediaFileVersions)
      .where(
        and(
          eq(schema.mediaFileVersions.assetId, assetId),
          eq(schema.mediaFileVersions.componentRole, 'still'),
        ),
      )
      .all();

    const currentVersion = existingVersions.find((v) => v.isCurrent === 1) ?? null;
    const nextVersionNumber = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;

    // Validate metadata & full image decode on staged copy BEFORE mutating vault/originals or DB
    const meta = await extractMediaMetadata(stagedPath);
    const processed = await processImageFile(stagedPath, detected.mime, {
      forceHeicBackend,
    });

    const storageKey = originalStorageKey(
      assetId,
      nextVersionNumber,
      detected.ext,
      meta.takenAt ?? asset.takenAt,
      'still',
    );

    // Step 2: Write new derivatives to fresh unique keys first (old derivatives stay intact until DB commit)
    for (const v of processed.variants) {
      const key = derivativeStorageKey(assetId, v.purpose, v.format, ulid().slice(-8).toLowerCase());
      const stored = await storage.putBuffer(key, v.buffer);
      writtenDerivatives.push({
        purpose: v.purpose,
        format: v.format,
        width: v.width,
        height: v.height,
        byteSize: stored.byteSize,
        storageKey: stored.key,
        versionHash: stored.sha256.slice(0, 12),
      });
    }

    // Guard against overwriting any existing or DB-referenced original before registering formalOriginalKey
    if (isOriginalReferenced(storageKey) || (await storage.exists(storageKey))) {
      throw new Error(`ORIGINAL_KEY_COLLISION: destination original key already exists (${storageKey})`);
    }
    formalOriginalKey = storageKey;

    // Promote verified staged file to formal vault/originals/ path with post-copy SHA-256 check
    const copied = await storage.putFileCopy(stagedPath, storageKey);
    if (copied.sha256 !== staged.sha256) {
      throw new Error(`COPY_INTEGRITY_MISMATCH: staged ${staged.sha256} != promoted ${copied.sha256}`);
    }
    formalOriginalKey = copied.key;

    const oldVariants = dbCtx.db
      .select()
      .from(schema.mediaVariants)
      .where(eq(schema.mediaVariants.assetId, assetId))
      .all();

    const now = new Date().toISOString();
    const newVersionId = ulid();

    // Step 3: Commit version switch, asset update, and variant table swap atomically in SQLite
    const tx = dbCtx.sqlite.transaction(() => {
      if (currentVersion) {
        dbCtx.db
          .update(schema.mediaFileVersions)
          .set({
            isCurrent: 0,
            replacedById: newVersionId,
            supersededAt: now,
          })
          .where(eq(schema.mediaFileVersions.id, currentVersion.id))
          .run();
      }

      dbCtx.db
        .insert(schema.mediaFileVersions)
        .values({
          id: newVersionId,
          assetId,
          componentRole: 'still',
          versionNumber: nextVersionNumber,
          isCurrent: 1,
          sha256: copied.sha256,
          originalFilename: path.basename(newSourcePath),
          storageKey: copied.key,
          mimeType: detected.mime,
          format: detected.ext,
          byteSize: copied.byteSize,
          width: processed.width,
          height: processed.height,
          notes: notes ?? 'original_replaced',
          createdAt: now,
        })
        .run();

      dbCtx.db
        .update(schema.mediaAssets)
        .set({
          currentFileVersionId: newVersionId,
          width: processed.width,
          height: processed.height,
          aspectRatio: processed.aspectRatio,
          frameClass: processed.frameClass,
          orientationTag: meta.orientation,
          // Preserve existing manual takenAt if already known; only backfill if previously unknown
          takenAt: asset.takenAt ?? meta.takenAt,
          takenTzOffset: asset.takenTzOffset ?? meta.takenTzOffset,
          takenPrecision: asset.takenPrecision !== 'unknown' ? asset.takenPrecision : meta.takenPrecision,
          yearMonth: asset.yearMonth ?? meta.yearMonth,
          exifJson: meta.exifSummary ? JSON.stringify(meta.exifSummary) : asset.exifJson,
          hdrInfoJson: meta.hdrInfo ? JSON.stringify(meta.hdrInfo) : asset.hdrInfoJson,
          ambientRgb: JSON.stringify(processed.ambientRgb),
          glowRgb: JSON.stringify(processed.glowRgb),
          ambientPaletteJson: JSON.stringify(processed.ambientPalette),
          topLuma: processed.topLuma,
          leftLuma: processed.leftLuma,
          lqipDataUri: processed.lqipDataUri,
          ingestStatus: 'ready_full',
          updatedAt: now,
        })
        .where(eq(schema.mediaAssets.id, assetId))
        .run();

      dbCtx.db.delete(schema.mediaVariants).where(eq(schema.mediaVariants.assetId, assetId)).run();
      for (const wd of writtenDerivatives) {
        dbCtx.db
          .insert(schema.mediaVariants)
          .values({
            id: ulid(),
            assetId,
            fileVersionId: newVersionId,
            purpose: wd.purpose,
            format: wd.format,
            width: wd.width,
            height: wd.height,
            byteSize: wd.byteSize,
            storageKey: wd.storageKey,
            versionHash: wd.versionHash,
            status: 'ready',
            createdAt: now,
          })
          .run();
      }
    });
    tx();

    // Step 4: Post-commit best-effort cleanup of superseded derivative files (old original kept!)
    const newDerivKeys = new Set(writtenDerivatives.map((d) => d.storageKey));
    for (const ov of oldVariants) {
      if (!newDerivKeys.has(ov.storageKey) && !isVariantReferenced(ov.storageKey)) {
        await storage.delete(ov.storageKey).catch(() => {});
      }
    }

    return {
      assetId,
      previousVersionId: currentVersion?.id ?? null,
      newVersionId,
      versionNumber: nextVersionNumber,
      width: processed.width,
      height: processed.height,
      sha256: copied.sha256,
    };
  } catch (err) {
    // Compensate: delete ONLY unreferenced files written during this failed replacement
    if (formalOriginalKey && !isOriginalReferenced(formalOriginalKey)) {
      await storage.delete(formalOriginalKey).catch(() => {});
    }
    for (const wd of writtenDerivatives) {
      if (!isVariantReferenced(wd.storageKey)) {
        await storage.delete(wd.storageKey).catch(() => {});
      }
    }
    throw err;
  } finally {
    await storage.delete(stagingKey).catch(() => {});
  }
}

function classifyError(err: unknown): { code: string; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('UNSUPPORTED')) return { code: 'UNSUPPORTED_FORMAT', message: msg };
  if (msg.includes('Input image exceeds pixel limit')) return { code: 'PIXEL_LIMIT_EXCEEDED', message: msg };
  if (msg.includes('COPY_INTEGRITY_MISMATCH')) return { code: 'COPY_INTEGRITY_MISMATCH', message: msg };
  if (msg.includes('HEIC') || msg.includes('heif')) return { code: 'CORRUPT_HEIC_CONTAINER', message: msg };
  return { code: 'MEDIA_DECODE_FAILED', message: msg };
}

/**
 * Scan a read-only local directory and ingest photos / Live Photo pairs / videos.
 * Supports dry-run, exact SHA-256 deduplication, single-file failure isolation,
 * Live Photo pairing, missing derivative rebuild, and resumable job tracking.
 */
export async function ingestDirectory(
  dbCtx: DbContext,
  storage: StorageDriver,
  options: IngestOptions,
): Promise<IngestRunResult> {
  const sourceDir = path.resolve(options.sourceDir);
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error(`SOURCE_DIR_NOT_FOUND: ${sourceDir}`);
  }

  const defaultForbidden = options.allowAuthorizedMediaDir
    ? []
    : [path.resolve(process.cwd(), '..', 'MOMENTS-Media')];
  // Never ingest from the storage vault itself
  const storageRoot = path.resolve(storage.rootDir);
  if (isSubPath(storageRoot, sourceDir) || isSubPath(sourceDir, storageRoot)) {
    throw new Error(`FORBIDDEN_SOURCE_DIR: 禁止扫描保险库自身目录 (${storageRoot})`);
  }
  for (const f of [...defaultForbidden, ...(options.forbiddenSourceDirs ?? [])]) {
    if (isSubPath(f, sourceDir) || isSubPath(sourceDir, f)) {
      throw new Error(`FORBIDDEN_SOURCE_DIR: 禁止扫描受保护目录 (${f})`);
    }
  }

  const dryRun = Boolean(options.dryRun);
  const sourceOrigin: SourceOrigin = options.sourceOrigin ?? 'archive';
  const visibility: Visibility = options.visibility ?? 'private';

  const scanned = await scanDirectoryReadOnly(sourceDir);
  const jobId = ulid();
  const startedAt = new Date().toISOString();

  dbCtx.db
    .insert(schema.ingestJobs)
    .values({
      id: jobId,
      sourceType: 'local_scan',
      sourcePath: sourceDir,
      mode: dryRun ? 'dry_run' : 'import',
      status: 'running',
      totalFiles: scanned.length,
      startedAt,
    })
    .run();

  // Pre-register all scanned items so interruptions leave pending rows ready for resume
  const itemRows = scanned.map((entry) => {
    const id = ulid();
    dbCtx.db
      .insert(schema.ingestJobItems)
      .values({
        id,
        jobId,
        relativePath: entry.relativePath,
        fileSize: entry.byteSize,
        status: 'pending',
        attempts: 0,
        updatedAt: startedAt,
      })
      .run();
    return { id, entry };
  });

  return executeJobItems(dbCtx, storage, {
    jobId,
    sourceDir,
    itemRows,
    dryRun,
    sourceOrigin,
    visibility,
    memoryId: options.memoryId,
    forceHeicBackend: options.forceHeicBackend,
    simulateInterruptAfter: options.simulateInterruptAfter,
  });
}

/**
 * Resume an interrupted or partially failed ingest job by re-running pending,
 * processing, or failed items in that job.
 */
export async function resumeIngestJob(
  dbCtx: DbContext,
  storage: StorageDriver,
  jobId: string,
  options: {
    sourceOrigin?: SourceOrigin;
    visibility?: Visibility;
    memoryId?: string;
    forceHeicBackend?: HeicBackendName;
    retryFailed?: boolean;
  } = {},
): Promise<IngestRunResult> {
  const [job] = dbCtx.db.select().from(schema.ingestJobs).where(eq(schema.ingestJobs.id, jobId)).all();
  if (!job) throw new Error(`INGEST_JOB_NOT_FOUND: ${jobId}`);

  const allItems = dbCtx.db
    .select()
    .from(schema.ingestJobItems)
    .where(eq(schema.ingestJobItems.jobId, jobId))
    .all();

  const runnable = allItems.filter(
    (it) =>
      it.status === 'pending' ||
      it.status === 'processing' ||
      (options.retryFailed && it.status === 'failed'),
  );

  dbCtx.db
    .update(schema.ingestJobs)
    .set({ status: 'running', finishedAt: null })
    .where(eq(schema.ingestJobs.id, jobId))
    .run();

  const itemRows: Array<{ id: string; entry: ScannedEntry }> = [];
  for (const row of runnable) {
    const absPath = path.join(job.sourcePath, row.relativePath);
    const parsed = path.parse(row.relativePath);
    let byteSize = row.fileSize ?? 0;
    try {
      byteSize = fs.statSync(absPath).size;
    } catch {}
    itemRows.push({
      id: row.id,
      entry: {
        absPath,
        relativePath: row.relativePath,
        byteSize,
        dirKey: parsed.dir,
        baseStem: parsed.name.toLowerCase(),
        extLower: parsed.ext.toLowerCase(),
      },
    });
  }

  return executeJobItems(dbCtx, storage, {
    jobId,
    sourceDir: job.sourcePath,
    itemRows,
    dryRun: job.mode === 'dry_run',
    sourceOrigin: options.sourceOrigin ?? 'archive',
    visibility: options.visibility ?? 'private',
    memoryId: options.memoryId,
    forceHeicBackend: options.forceHeicBackend,
  });
}

async function executeJobItems(
  dbCtx: DbContext,
  storage: StorageDriver,
  ctx: {
    jobId: string;
    sourceDir: string;
    itemRows: Array<{ id: string; entry: ScannedEntry }>;
    dryRun: boolean;
    sourceOrigin: SourceOrigin;
    visibility: Visibility;
    memoryId?: string;
    forceHeicBackend?: HeicBackendName;
    simulateInterruptAfter?: number;
  },
): Promise<IngestRunResult> {
  // Detect Live Photo companion pairs (still image + MOV in same directory with same stem or same ContentIdentifier)
  // Order images BEFORE videos so still asset exists when companion MOV is processed.
  const typedEntries: Array<{
    id: string;
    entry: ScannedEntry;
    detected: DetectedFileType | null;
    detectErr?: unknown;
  }> = [];

  for (const row of ctx.itemRows) {
    try {
      const detected = await detectMagicFileType(row.entry.absPath);
      typedEntries.push({ ...row, detected });
    } catch (err) {
      typedEntries.push({ ...row, detected: null, detectErr: err });
    }
  }

  typedEntries.sort((a, b) => {
    const rank = (d: DetectedFileType | null) =>
      d?.category === 'image' ? 0 : d?.category === 'video' ? 1 : 2;
    return rank(a.detected) - rank(b.detected) || a.entry.relativePath.localeCompare(b.entry.relativePath);
  });

  const stillByStem = new Map<string, string>(); // `${dirKey}/${baseStem}` -> assetId
  const stillByGroupId = new Map<string, string>(); // Apple ContentIdentifier -> assetId

  // Also preload existing livePhotoGroupIds from DB for resumed jobs
  const existingLiveAssets = dbCtx.db
    .select({ id: schema.mediaAssets.id, livePhotoGroupId: schema.mediaAssets.livePhotoGroupId })
    .from(schema.mediaAssets)
    .all();
  for (const a of existingLiveAssets) {
    if (a.livePhotoGroupId) stillByGroupId.set(a.livePhotoGroupId, a.id);
  }

  const outcomes: IngestFileOutcome[] = [];
  let imported = 0;
  let deduplicated = 0;
  let rebuilt = 0;
  const skipped = 0;
  let failed = 0;
  let livePairsDetected = 0;
  let processedInRun = 0;
  let interrupted = false;

  const linkToMemoryIfNeeded = (assetId: string) => {
    if (!ctx.memoryId) return;
    const existing = dbCtx.db
      .select()
      .from(schema.memoryAssets)
      .where(and(eq(schema.memoryAssets.memoryId, ctx.memoryId), eq(schema.memoryAssets.assetId, assetId)))
      .all();
    if (existing.length > 0) return;
    const count = dbCtx.db
      .select()
      .from(schema.memoryAssets)
      .where(eq(schema.memoryAssets.memoryId, ctx.memoryId))
      .all().length;
    dbCtx.db
      .insert(schema.memoryAssets)
      .values({
        memoryId: ctx.memoryId,
        assetId,
        sortOrder: count,
        role: 'normal',
        createdAt: new Date().toISOString(),
      })
      .run();
  };

  for (const item of typedEntries) {
    if (ctx.simulateInterruptAfter !== undefined && processedInRun >= ctx.simulateInterruptAfter) {
      interrupted = true;
      break;
    }

    const now = new Date().toISOString();
    dbCtx.db
      .update(schema.ingestJobItems)
      .set({ status: 'processing', attempts: 1, updatedAt: now })
      .where(eq(schema.ingestJobItems.id, item.id))
      .run();

    try {
      if (item.detectErr) throw item.detectErr;
      const detected = item.detected;
      if (!detected || detected.category === 'unsupported') {
        throw new Error(
          `UNSUPPORTED_FORMAT: file "${item.entry.relativePath}" has unsupported magic type (${detected?.mime ?? 'unknown'})`,
        );
      }

      const { sha256, byteSize } = await sha256File(item.entry.absPath);
      const stemKey = `${item.entry.dirKey}/${item.entry.baseStem}`;

      // Exact SHA-256 deduplication check (Constraint A & E)
      const [existingVersion] = dbCtx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.sha256, sha256))
        .all();

      if (existingVersion) {
        if (existingVersion.componentRole === 'still') {
          stillByStem.set(stemKey, existingVersion.assetId);
        }
        if (ctx.dryRun) {
          deduplicated++;
          outcomes.push({
            relativePath: item.entry.relativePath,
            status: 'dry_run',
            assetId: existingVersion.assetId,
            fileVersionId: existingVersion.id,
            sha256,
          });
          dbCtx.db
            .update(schema.ingestJobItems)
            .set({
              fileSha256: sha256,
              assetId: existingVersion.assetId,
              fileVersionId: existingVersion.id,
              status: 'deduplicated',
              updatedAt: new Date().toISOString(),
            })
            .where(eq(schema.ingestJobItems.id, item.id))
            .run();
          processedInRun++;
          continue;
        }

        // Check if derivatives are missing and auto-rebuild them!
        const missing = await findMissingDerivativesForAsset(dbCtx, storage, existingVersion.assetId);
        if (missing.length > 0 && existingVersion.componentRole === 'still') {
          await rebuildAssetDerivatives(dbCtx, storage, existingVersion.assetId, {
            forceHeicBackend: ctx.forceHeicBackend,
          });
          linkToMemoryIfNeeded(existingVersion.assetId);
          rebuilt++;
          outcomes.push({
            relativePath: item.entry.relativePath,
            status: 'rebuilt',
            assetId: existingVersion.assetId,
            fileVersionId: existingVersion.id,
            sha256,
          });
          dbCtx.db
            .update(schema.ingestJobItems)
            .set({
              fileSha256: sha256,
              assetId: existingVersion.assetId,
              fileVersionId: existingVersion.id,
              status: 'rebuilt',
              updatedAt: new Date().toISOString(),
            })
            .where(eq(schema.ingestJobItems.id, item.id))
            .run();
        } else {
          linkToMemoryIfNeeded(existingVersion.assetId);
          deduplicated++;
          outcomes.push({
            relativePath: item.entry.relativePath,
            status: 'deduplicated',
            assetId: existingVersion.assetId,
            fileVersionId: existingVersion.id,
            sha256,
          });
          dbCtx.db
            .update(schema.ingestJobItems)
            .set({
              fileSha256: sha256,
              assetId: existingVersion.assetId,
              fileVersionId: existingVersion.id,
              status: 'deduplicated',
              updatedAt: new Date().toISOString(),
            })
            .where(eq(schema.ingestJobItems.id, item.id))
            .run();
        }
        processedInRun++;
        continue;
      }

      const meta = await extractMediaMetadata(item.entry.absPath);

      if (ctx.dryRun) {
        imported++;
        outcomes.push({
          relativePath: item.entry.relativePath,
          status: 'dry_run',
          sha256,
        });
        dbCtx.db
          .update(schema.ingestJobItems)
          .set({
            fileSha256: sha256,
            status: 'skipped',
            updatedAt: new Date().toISOString(),
          })
          .where(eq(schema.ingestJobItems.id, item.id))
          .run();
        processedInRun++;
        continue;
      }

      if (detected.category === 'image') {
        const assetId = ulid();
        const fileVersionId = ulid();
        const storageKey = originalStorageKey(assetId, 1, detected.ext, meta.takenAt, 'still');
        // Never overwrite any existing or DB-referenced original file
        const origRef = dbCtx.db
          .select({ id: schema.mediaFileVersions.id })
          .from(schema.mediaFileVersions)
          .where(eq(schema.mediaFileVersions.storageKey, storageKey))
          .all();
        if (origRef.length > 0 || (await storage.exists(storageKey))) {
          throw new Error(`ORIGINAL_KEY_COLLISION: destination original key already exists (${storageKey})`);
        }
        // D-04 & E: Byte-for-byte lossless copy + post-copy SHA-256 verification
        const copied = await storage.putFileCopy(item.entry.absPath, storageKey);
        const archivedPath = storage.resolveSafePath(copied.key);

        let processed;
        try {
          processed = await processImageFile(archivedPath, detected.mime, {
            forceHeicBackend: ctx.forceHeicBackend,
          });
        } catch (decodeErr) {
          // Clean up unreferenced archived copy on decode failure so vault stays clean
          await storage.delete(copied.key).catch(() => {});
          throw decodeErr;
        }

        const ts = new Date().toISOString();
        const tx = dbCtx.sqlite.transaction(() => {
          dbCtx.db
            .insert(schema.mediaAssets)
            .values({
              id: assetId,
              mediaKind: 'photo',
              sourceOrigin: ctx.sourceOrigin,
              currentFileVersionId: fileVersionId,
              livePhotoGroupId: meta.livePhotoGroupId,
              width: processed.width,
              height: processed.height,
              aspectRatio: processed.aspectRatio,
              frameClass: processed.frameClass,
              orientationTag: meta.orientation,
              takenAt: meta.takenAt,
              takenTzOffset: meta.takenTzOffset,
              takenPrecision: meta.takenPrecision,
              takenSource: meta.takenAt ? 'exif' : 'unknown',
              exifTakenAt: meta.takenAt,
              yearMonth: meta.yearMonth,
              gpsLat: meta.gpsLat,
              gpsLng: meta.gpsLng,
              caption: '',
              focalX: 0.5,
              focalY: 0.5,
              ambientRgb: JSON.stringify(processed.ambientRgb),
              glowRgb: JSON.stringify(processed.glowRgb),
              ambientPaletteJson: JSON.stringify(processed.ambientPalette),
              topLuma: processed.topLuma,
              leftLuma: processed.leftLuma,
              lqipDataUri: processed.lqipDataUri,
              exifJson: meta.exifSummary ? JSON.stringify(meta.exifSummary) : null,
              hdrInfoJson: meta.hdrInfo ? JSON.stringify(meta.hdrInfo) : null,
              visibility: ctx.visibility,
              ingestStatus: 'ready_basic',
              importedAt: ts,
              updatedAt: ts,
            })
            .run();

          dbCtx.db
            .insert(schema.mediaFileVersions)
            .values({
              id: fileVersionId,
              assetId,
              componentRole: 'still',
              versionNumber: 1,
              isCurrent: 1,
              sha256: copied.sha256,
              originalFilename: path.basename(item.entry.absPath),
              storageKey: copied.key,
              mimeType: detected.mime,
              format: detected.ext,
              byteSize: copied.byteSize,
              width: processed.width,
              height: processed.height,
              createdAt: ts,
            })
            .run();
        });
        tx();

        await persistVariants(dbCtx, storage, assetId, fileVersionId, processed.variants);

        dbCtx.db
          .update(schema.mediaAssets)
          .set({ ingestStatus: 'ready_full', updatedAt: new Date().toISOString() })
          .where(eq(schema.mediaAssets.id, assetId))
          .run();

        linkToMemoryIfNeeded(assetId);
        stillByStem.set(stemKey, assetId);
        if (meta.livePhotoGroupId) {
          stillByGroupId.set(meta.livePhotoGroupId, assetId);
        }

        imported++;
        outcomes.push({
          relativePath: item.entry.relativePath,
          status: 'imported',
          assetId,
          fileVersionId,
          sha256: copied.sha256,
        });
        dbCtx.db
          .update(schema.ingestJobItems)
          .set({
            fileSha256: copied.sha256,
            assetId,
            fileVersionId,
            status: 'imported',
            errorCode: null,
            errorMessage: null,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(schema.ingestJobItems.id, item.id))
          .run();
      } else {
        // Video or Live Photo MOV companion (Constraint C & D-05)
        const pairedAssetId =
          (meta.livePhotoGroupId ? stillByGroupId.get(meta.livePhotoGroupId) : undefined) ??
          stillByStem.get(stemKey);

        const videoProbe = await probeVideoOptional(item.entry.absPath);
        const durationMs = videoProbe?.durationMs ?? meta.durationMs;

        if (pairedAssetId) {
          // Attach companion live_video file version to the existing logical still asset!
          const existingLiveVersions = dbCtx.db
            .select({ versionNumber: schema.mediaFileVersions.versionNumber })
            .from(schema.mediaFileVersions)
            .where(
              and(
                eq(schema.mediaFileVersions.assetId, pairedAssetId),
                eq(schema.mediaFileVersions.componentRole, 'live_video'),
              ),
            )
            .all();
          const nextLiveVersion =
            existingLiveVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
          const fileVersionId = ulid();
          const storageKey = originalStorageKey(
            pairedAssetId,
            nextLiveVersion,
            detected.ext,
            meta.takenAt,
            'live_video',
          );
          const liveRef = dbCtx.db
            .select({ id: schema.mediaFileVersions.id })
            .from(schema.mediaFileVersions)
            .where(eq(schema.mediaFileVersions.storageKey, storageKey))
            .all();
          if (liveRef.length > 0 || (await storage.exists(storageKey))) {
            throw new Error(
              `ORIGINAL_KEY_COLLISION: destination original key already exists (${storageKey})`,
            );
          }
          const copied = await storage.putFileCopy(item.entry.absPath, storageKey);
          const ts = new Date().toISOString();

          const tx = dbCtx.sqlite.transaction(() => {
            dbCtx.db
              .insert(schema.mediaFileVersions)
              .values({
                id: fileVersionId,
                assetId: pairedAssetId,
                componentRole: 'live_video',
                versionNumber: nextLiveVersion,
                isCurrent: 1,
                sha256: copied.sha256,
                originalFilename: path.basename(item.entry.absPath),
                storageKey: copied.key,
                mimeType: detected.mime,
                format: detected.ext,
                byteSize: copied.byteSize,
                width: videoProbe?.width ?? null,
                height: videoProbe?.height ?? null,
                durationMs,
                createdAt: ts,
              })
              .run();

            dbCtx.db
              .update(schema.mediaAssets)
              .set({
                mediaKind: 'live_photo',
                durationMs: durationMs ?? undefined,
                livePhotoGroupId: meta.livePhotoGroupId ?? undefined,
                updatedAt: ts,
              })
              .where(eq(schema.mediaAssets.id, pairedAssetId))
              .run();
          });
          tx();

          livePairsDetected++;
          imported++;
          outcomes.push({
            relativePath: item.entry.relativePath,
            status: 'imported',
            assetId: pairedAssetId,
            fileVersionId,
            sha256: copied.sha256,
          });
          dbCtx.db
            .update(schema.ingestJobItems)
            .set({
              fileSha256: copied.sha256,
              assetId: pairedAssetId,
              fileVersionId,
              status: 'imported',
              updatedAt: new Date().toISOString(),
            })
            .where(eq(schema.ingestJobItems.id, item.id))
            .run();
        } else {
          // Standalone video: archive lossless original; graceful degradation when ffmpeg absent (D-05)
          const assetId = ulid();
          const fileVersionId = ulid();
          const storageKey = originalStorageKey(assetId, 1, detected.ext, meta.takenAt, 'video');
          const videoRef = dbCtx.db
            .select({ id: schema.mediaFileVersions.id })
            .from(schema.mediaFileVersions)
            .where(eq(schema.mediaFileVersions.storageKey, storageKey))
            .all();
          if (videoRef.length > 0 || (await storage.exists(storageKey))) {
            throw new Error(
              `ORIGINAL_KEY_COLLISION: destination original key already exists (${storageKey})`,
            );
          }
          const copied = await storage.putFileCopy(item.entry.absPath, storageKey);
          const ts = new Date().toISOString();
          const vw = videoProbe?.width ?? 1920;
          const vh = videoProbe?.height ?? 1080;

          const tx = dbCtx.sqlite.transaction(() => {
            dbCtx.db
              .insert(schema.mediaAssets)
              .values({
                id: assetId,
                mediaKind: 'video',
                sourceOrigin: ctx.sourceOrigin,
                currentFileVersionId: fileVersionId,
                width: vw,
                height: vh,
                aspectRatio: +(vw / Math.max(1, vh)).toFixed(4),
                frameClass: vw >= vh ? 'landscape' : 'portrait',
                orientationTag: meta.orientation,
                durationMs,
                takenAt: meta.takenAt,
                takenTzOffset: meta.takenTzOffset,
                takenPrecision: meta.takenPrecision,
                yearMonth: meta.yearMonth,
                gpsLat: meta.gpsLat,
                gpsLng: meta.gpsLng,
                visibility: ctx.visibility,
                ingestStatus: 'ready_basic', // Video transcoding deferred to Phase 08 (D-05)
                importedAt: ts,
                updatedAt: ts,
              })
              .run();

            dbCtx.db
              .insert(schema.mediaFileVersions)
              .values({
                id: fileVersionId,
                assetId,
                componentRole: 'video',
                versionNumber: 1,
                isCurrent: 1,
                sha256: copied.sha256,
                originalFilename: path.basename(item.entry.absPath),
                storageKey: copied.key,
                mimeType: detected.mime,
                format: detected.ext,
                byteSize: byteSize,
                width: vw,
                height: vh,
                durationMs,
                createdAt: ts,
              })
              .run();
          });
          tx();

          linkToMemoryIfNeeded(assetId);
          imported++;
          outcomes.push({
            relativePath: item.entry.relativePath,
            status: 'imported',
            assetId,
            fileVersionId,
            sha256: copied.sha256,
          });
          dbCtx.db
            .update(schema.ingestJobItems)
            .set({
              fileSha256: copied.sha256,
              assetId,
              fileVersionId,
              status: 'imported',
              updatedAt: new Date().toISOString(),
            })
            .where(eq(schema.ingestJobItems.id, item.id))
            .run();
        }
      }
    } catch (err) {
      // Single-file failure NEVER aborts the batch!
      const { code, message } = classifyError(err);
      failed++;
      outcomes.push({
        relativePath: item.entry.relativePath,
        status: 'failed',
        errorCode: code,
        errorMessage: message,
      });
      dbCtx.db
        .update(schema.ingestJobItems)
        .set({
          status: 'failed',
          errorCode: code,
          errorMessage: message,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.ingestJobItems.id, item.id))
        .run();
    }

    processedInRun++;
  }

  // Recompute job-level aggregates from DB so resumed jobs report full accurate totals
  const allItems = dbCtx.db
    .select()
    .from(schema.ingestJobItems)
    .where(eq(schema.ingestJobItems.jobId, ctx.jobId))
    .all();

  const totalFailed = allItems.filter((i) => i.status === 'failed').length;
  const totalPending = allItems.filter((i) => i.status === 'pending' || i.status === 'processing').length;
  const totalProcessed = allItems.length - totalPending;
  const totalSkipped = allItems.filter((i) => i.status === 'deduplicated' || i.status === 'skipped').length;

  const finalStatus: IngestRunResult['status'] = interrupted
    ? 'interrupted'
    : totalFailed > 0
      ? 'completed_with_errors'
      : 'completed';

  dbCtx.db
    .update(schema.ingestJobs)
    .set({
      status: finalStatus,
      processedFiles: totalProcessed,
      skippedFiles: totalSkipped,
      failedFiles: totalFailed,
      summaryJson: JSON.stringify({
        imported,
        deduplicated,
        rebuilt,
        skipped,
        failed,
        livePairsDetected,
      }),
      finishedAt: interrupted ? null : new Date().toISOString(),
    })
    .where(eq(schema.ingestJobs.id, ctx.jobId))
    .run();

  return {
    jobId: ctx.jobId,
    status: finalStatus,
    dryRun: ctx.dryRun,
    totalFiles: allItems.length,
    imported,
    deduplicated,
    rebuilt,
    skipped,
    failed,
    livePairsDetected,
    outcomes,
  };
}

/**
 * Scan all non-deleted photo/live_photo assets and rebuild any missing derivative files.
 */
export async function rebuildAllMissingDerivatives(
  dbCtx: DbContext,
  storage: StorageDriver,
  options: { forceHeicBackend?: HeicBackendName } = {},
): Promise<{ checked: number; rebuiltAssets: string[] }> {
  const assets = dbCtx.db.select().from(schema.mediaAssets).all();
  const rebuiltAssets: string[] = [];
  let checked = 0;

  for (const asset of assets) {
    if (asset.deletedAt || asset.mediaKind === 'video') continue;
    checked++;
    const missing = await findMissingDerivativesForAsset(dbCtx, storage, asset.id);
    if (missing.length > 0) {
      await rebuildAssetDerivatives(dbCtx, storage, asset.id, options);
      rebuiltAssets.push(asset.id);
    }
  }

  return { checked, rebuiltAssets };
}

export interface UploadedFileInput {
  filename: string;
  buffer: Buffer;
}

export interface UploadIngestOptions {
  memoryId?: string;
  tagIds?: string[];
  sourceOrigin?: SourceOrigin;
  visibility?: Visibility;
  forceHeicBackend?: HeicBackendName;
  maxFileBytes?: number;
}

export interface UploadIngestItemOutcome {
  filename: string;
  status: 'imported' | 'deduplicated' | 'rebuilt' | 'failed';
  assetId?: string;
  fileVersionId?: string;
  sha256?: string;
  byteSize?: number;
  originalSaved?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface UploadIngestResult {
  jobId: string;
  status: 'completed' | 'completed_with_errors' | 'failed';
  totalFiles: number;
  imported: number;
  deduplicated: number;
  rebuilt: number;
  failed: number;
  items: UploadIngestItemOutcome[];
}

const DEFAULT_MAX_UPLOAD_BYTES = 64 * 1024 * 1024; // 64 MB per photo

function sanitizeOriginalFilename(raw: string): string {
  const base = path
    .basename(raw || 'upload.jpg')
    .replace(/[\r\n\0]/g, '')
    .trim();
  return base.slice(0, 180) || 'upload.jpg';
}

function attachTagsToAsset(dbCtx: DbContext, assetId: string, tagIds: string[] | undefined) {
  if (!tagIds || tagIds.length === 0) return;
  const existingTags = new Set(
    dbCtx.db
      .select({ id: schema.tags.id })
      .from(schema.tags)
      .all()
      .map((t) => t.id),
  );
  for (const tagId of tagIds) {
    if (!existingTags.has(tagId)) continue;
    dbCtx.db.insert(schema.assetTags).values({ assetId, tagId }).onConflictDoNothing().run();
  }
}

function attachAssetToMemory(dbCtx: DbContext, memoryId: string | undefined, assetId: string) {
  if (!memoryId) return;
  const [mem] = dbCtx.db.select().from(schema.memories).where(eq(schema.memories.id, memoryId)).all();
  if (!mem || mem.deletedAt) return;

  const existing = dbCtx.db
    .select()
    .from(schema.memoryAssets)
    .where(and(eq(schema.memoryAssets.memoryId, mem.id), eq(schema.memoryAssets.assetId, assetId)))
    .all();
  if (existing.length > 0) return;

  const currentLinks = dbCtx.db
    .select({ sortOrder: schema.memoryAssets.sortOrder })
    .from(schema.memoryAssets)
    .where(eq(schema.memoryAssets.memoryId, mem.id))
    .all();
  const nextOrder = currentLinks.length > 0 ? Math.max(...currentLinks.map((l) => l.sortOrder)) + 1 : 0;
  const now = new Date().toISOString();

  dbCtx.db
    .insert(schema.memoryAssets)
    .values({
      memoryId: mem.id,
      assetId,
      sortOrder: nextOrder,
      role: 'normal',
      createdAt: now,
    })
    .run();

  if (!mem.coverAssetId) {
    dbCtx.db
      .update(schema.memories)
      .set({ coverAssetId: assetId, updatedAt: now })
      .where(eq(schema.memories.id, mem.id))
      .run();
  } else {
    dbCtx.db.update(schema.memories).set({ updatedAt: now }).where(eq(schema.memories.id, mem.id)).run();
  }
}

/**
 * Browser-upload photo ingest pipeline for MOMENTS Studio (Phase 08.4.1).
 * Reuses the exact same magic-byte validation, SHA-256 deduplication, authentic EXIF extraction,
 * lossless vault archival with post-copy SHA-256 verification, and stripped WebP derivative generation.
 */
export async function ingestUploadedFiles(
  dbCtx: DbContext,
  storage: StorageDriver,
  files: UploadedFileInput[],
  options: UploadIngestOptions = {},
): Promise<UploadIngestResult> {
  const sourceOrigin: SourceOrigin = options.sourceOrigin ?? 'archive';
  const visibility: Visibility = options.visibility ?? 'private';
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const jobId = ulid();
  const startedAt = new Date().toISOString();

  // Resolve target memory by id or slug if provided
  let resolvedMemoryId: string | undefined;
  if (options.memoryId) {
    const allMems = dbCtx.db.select().from(schema.memories).all();
    const target = allMems.find(
      (m) => !m.deletedAt && (m.id === options.memoryId || m.slug === options.memoryId),
    );
    if (!target) {
      throw new Error(`MEMORY_NOT_FOUND: ${options.memoryId}`);
    }
    resolvedMemoryId = target.id;
  }

  dbCtx.db
    .insert(schema.ingestJobs)
    .values({
      id: jobId,
      sourceType: 'upload',
      sourcePath: 'studio://upload',
      mode: 'import',
      status: 'running',
      totalFiles: files.length,
      startedAt,
    })
    .run();

  const items: UploadIngestItemOutcome[] = [];
  let imported = 0;
  let deduplicated = 0;
  let rebuilt = 0;
  let failed = 0;

  for (const file of files) {
    const cleanName = sanitizeOriginalFilename(file.filename);
    const itemId = ulid();
    const now = new Date().toISOString();

    dbCtx.db
      .insert(schema.ingestJobItems)
      .values({
        id: itemId,
        jobId,
        relativePath: cleanName,
        fileSize: file.buffer.byteLength,
        status: 'processing',
        attempts: 1,
        updatedAt: now,
      })
      .run();

    const extHint =
      path
        .extname(cleanName)
        .replace(/^\./, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'bin';
    const stagingKey = `staging/studio-upload-${ulid()}.${extHint}`;

    try {
      if (file.buffer.byteLength === 0) {
        throw new Error('EMPTY_FILE: 上传的文件为空，无法导入。');
      }
      if (file.buffer.byteLength > maxBytes) {
        throw new Error(
          `FILE_TOO_LARGE: 单个文件大小超过限制（上限 ${Math.round(maxBytes / (1024 * 1024))} MB）。`,
        );
      }

      const staged = await storage.putBuffer(stagingKey, file.buffer);
      const stagedPath = storage.resolveSafePath(staged.key);

      const detected = await detectMagicFileType(stagedPath);
      if (detected.category !== 'image') {
        throw new Error(
          `UNSUPPORTED_FORMAT: 不支持的文件格式（检测到 ${detected.mime}），当前 Studio 批量导入仅支持 JPEG / PNG / WebP / HEIC / AVIF 照片。`,
        );
      }

      const sha256 = staged.sha256;
      const byteSize = staged.byteSize;

      // Exact SHA-256 deduplication check
      const [existingVersion] = dbCtx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.sha256, sha256))
        .all();

      if (existingVersion) {
        const missing = await findMissingDerivativesForAsset(dbCtx, storage, existingVersion.assetId);
        let outcomeStatus: 'deduplicated' | 'rebuilt' = 'deduplicated';
        if (missing.length > 0 && existingVersion.componentRole === 'still') {
          await rebuildAssetDerivatives(dbCtx, storage, existingVersion.assetId, {
            forceHeicBackend: options.forceHeicBackend,
          });
          outcomeStatus = 'rebuilt';
          rebuilt++;
        } else {
          deduplicated++;
        }

        attachAssetToMemory(dbCtx, resolvedMemoryId, existingVersion.assetId);
        attachTagsToAsset(dbCtx, existingVersion.assetId, options.tagIds);

        dbCtx.db
          .update(schema.ingestJobItems)
          .set({
            fileSha256: sha256,
            assetId: existingVersion.assetId,
            fileVersionId: existingVersion.id,
            status: outcomeStatus,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(schema.ingestJobItems.id, itemId))
          .run();

        items.push({
          filename: cleanName,
          status: outcomeStatus,
          assetId: existingVersion.assetId,
          fileVersionId: existingVersion.id,
          sha256,
          byteSize,
        });
        continue;
      }

      const meta = await extractMediaMetadata(stagedPath);
      const processed = await processImageFile(stagedPath, detected.mime, {
        forceHeicBackend: options.forceHeicBackend,
      });

      const assetId = ulid();
      const fileVersionId = ulid();
      const storageKey = originalStorageKey(assetId, 1, detected.ext, meta.takenAt, 'still');

      const origRef = dbCtx.db
        .select({ id: schema.mediaFileVersions.id })
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.storageKey, storageKey))
        .all();
      if (origRef.length > 0 || (await storage.exists(storageKey))) {
        throw new Error(`ORIGINAL_KEY_COLLISION: destination original key already exists (${storageKey})`);
      }

      const copied = await storage.putFileCopy(stagedPath, storageKey);
      if (copied.sha256 !== sha256) {
        await storage.delete(copied.key).catch(() => {});
        throw new Error(`COPY_INTEGRITY_MISMATCH: staged ${sha256} != archived ${copied.sha256}`);
      }

      const ts = new Date().toISOString();
      let committedOriginal: {
        assetId: string;
        fileVersionId: string;
        sha256: string;
        byteSize: number;
      } | null = null;
      try {
        const tx = dbCtx.sqlite.transaction(() => {
          dbCtx.db
            .insert(schema.mediaAssets)
            .values({
              id: assetId,
              mediaKind: 'photo',
              sourceOrigin,
              currentFileVersionId: fileVersionId,
              livePhotoGroupId: meta.livePhotoGroupId,
              width: processed.width,
              height: processed.height,
              aspectRatio: processed.aspectRatio,
              frameClass: processed.frameClass,
              orientationTag: meta.orientation,
              takenAt: meta.takenAt,
              takenTzOffset: meta.takenTzOffset,
              takenPrecision: meta.takenPrecision,
              takenSource: meta.takenAt ? 'exif' : 'unknown',
              exifTakenAt: meta.takenAt,
              yearMonth: meta.yearMonth,
              gpsLat: meta.gpsLat,
              gpsLng: meta.gpsLng,
              caption: '',
              focalX: 0.5,
              focalY: 0.5,
              ambientRgb: JSON.stringify(processed.ambientRgb),
              glowRgb: JSON.stringify(processed.glowRgb),
              ambientPaletteJson: JSON.stringify(processed.ambientPalette),
              topLuma: processed.topLuma,
              leftLuma: processed.leftLuma,
              lqipDataUri: processed.lqipDataUri,
              exifJson: meta.exifSummary ? JSON.stringify(meta.exifSummary) : null,
              hdrInfoJson: meta.hdrInfo ? JSON.stringify(meta.hdrInfo) : null,
              isFeatured: 0,
              visibility,
              ingestStatus: 'ready_basic',
              importedAt: ts,
              updatedAt: ts,
            })
            .run();

          dbCtx.db
            .insert(schema.mediaFileVersions)
            .values({
              id: fileVersionId,
              assetId,
              componentRole: 'still',
              versionNumber: 1,
              isCurrent: 1,
              sha256: copied.sha256,
              originalFilename: cleanName,
              storageKey: copied.key,
              mimeType: detected.mime,
              format: detected.ext,
              byteSize: copied.byteSize,
              width: processed.width,
              height: processed.height,
              createdAt: ts,
            })
            .run();

          // Attach requested memory & tags atomically with original commit so partial derivative failure
          // never drops user-selected organization metadata (IA-06).
          attachAssetToMemory(dbCtx, resolvedMemoryId, assetId);
          attachTagsToAsset(dbCtx, assetId, options.tagIds);
        });
        tx();
        committedOriginal = {
          assetId,
          fileVersionId,
          sha256: copied.sha256,
          byteSize: copied.byteSize,
        };

        await persistVariants(dbCtx, storage, assetId, fileVersionId, processed.variants);

        dbCtx.db
          .update(schema.mediaAssets)
          .set({ ingestStatus: 'ready_full', updatedAt: new Date().toISOString() })
          .where(eq(schema.mediaAssets.id, assetId))
          .run();
      } catch (persistErr) {
        if (committedOriginal) {
          const classified = classifyError(persistErr);
          const partialErrMsg = `原件已无损归档至保险库${resolvedMemoryId ? '并关联目标记忆' : ''}，但 WebP 派生图写入失败（重新导入或执行「重建派生图」即可补建，不会重复存储原件）：${classified.message}`;
          failed++;
          dbCtx.db
            .update(schema.ingestJobItems)
            .set({
              fileSha256: committedOriginal.sha256,
              assetId: committedOriginal.assetId,
              fileVersionId: committedOriginal.fileVersionId,
              status: 'failed',
              errorCode: 'DERIVATIVE_WRITE_FAILED_ORIGINAL_SAVED',
              errorMessage: partialErrMsg,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(schema.ingestJobItems.id, itemId))
            .run();
          items.push({
            filename: cleanName,
            status: 'failed',
            assetId: committedOriginal.assetId,
            fileVersionId: committedOriginal.fileVersionId,
            sha256: committedOriginal.sha256,
            byteSize: committedOriginal.byteSize,
            originalSaved: true,
            errorCode: 'DERIVATIVE_WRITE_FAILED_ORIGINAL_SAVED',
            errorMessage: partialErrMsg,
          });
          continue;
        }
        const isReferenced =
          dbCtx.db
            .select({ id: schema.mediaFileVersions.id })
            .from(schema.mediaFileVersions)
            .where(eq(schema.mediaFileVersions.storageKey, copied.key))
            .all().length > 0;
        if (!isReferenced) {
          await storage.delete(copied.key).catch(() => {});
        }
        throw persistErr;
      }

      imported++;
      dbCtx.db
        .update(schema.ingestJobItems)
        .set({
          fileSha256: copied.sha256,
          assetId,
          fileVersionId,
          status: 'imported',
          errorCode: null,
          errorMessage: null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.ingestJobItems.id, itemId))
        .run();

      items.push({
        filename: cleanName,
        status: 'imported',
        assetId,
        fileVersionId,
        sha256: copied.sha256,
        byteSize: copied.byteSize,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const classified = msg.startsWith('EMPTY_FILE:')
        ? { code: 'EMPTY_FILE', message: msg.replace(/^EMPTY_FILE:\s*/, '') }
        : msg.startsWith('FILE_TOO_LARGE:')
          ? { code: 'FILE_TOO_LARGE', message: msg.replace(/^FILE_TOO_LARGE:\s*/, '') }
          : classifyError(err);
      failed++;
      dbCtx.db
        .update(schema.ingestJobItems)
        .set({
          status: 'failed',
          errorCode: classified.code,
          errorMessage: classified.message,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.ingestJobItems.id, itemId))
        .run();
      items.push({
        filename: cleanName,
        status: 'failed',
        byteSize: file.buffer.byteLength,
        errorCode: classified.code,
        errorMessage: classified.message,
      });
    } finally {
      await storage.delete(stagingKey).catch(() => {});
    }
  }

  const finalStatus: UploadIngestResult['status'] =
    failed > 0 && imported === 0 && deduplicated === 0 && rebuilt === 0
      ? 'failed'
      : failed > 0
        ? 'completed_with_errors'
        : 'completed';

  dbCtx.db
    .update(schema.ingestJobs)
    .set({
      status: finalStatus,
      processedFiles: imported + deduplicated + rebuilt + failed,
      skippedFiles: deduplicated,
      failedFiles: failed,
      summaryJson: JSON.stringify({ imported, deduplicated, rebuilt, failed }),
      finishedAt: new Date().toISOString(),
    })
    .where(eq(schema.ingestJobs.id, jobId))
    .run();

  return {
    jobId,
    status: finalStatus,
    totalFiles: files.length,
    imported,
    deduplicated,
    rebuilt,
    failed,
    items,
  };
}
