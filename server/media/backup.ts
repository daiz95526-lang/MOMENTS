import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { MIGRATIONS } from '../db/migrations';
import { sha256File, type StorageDriver } from './storage';
import {
  isPhysicalSubPath,
  normalizePathForCompare,
  pathsOverlap,
  resolveCanonicalPath,
  resolveSafeFileWithinRoot,
  resolveVerifiedLocalPath,
} from './pathGuard';
import type { BackupArchiveSummaryDTO, BackupVerificationDTO } from '../../shared/types';

export interface BackupOriginalEntry {
  versionId: string;
  assetId: string;
  componentRole: string;
  versionNumber: number;
  isCurrent: boolean;
  storageKey: string;
  sha256: string;
  byteSize: number;
  presentInVault: boolean;
  backupRelativePath?: string;
  backupSha256Verified?: boolean;
}

export interface BackupAudioEntry {
  trackId: string;
  title: string;
  boundTheme: string | null;
  deletedAt: string | null;
  storageKey: string;
  sha256: string;
  byteSize: number;
  dbSha256BaselinePresent?: boolean;
  presentInVault: boolean;
  backupRelativePath?: string;
  backupSha256Verified?: boolean;
}

export interface LocalBackupManifest {
  manifestVersion?: number;
  schemaVersion?: string | null;
  createdAt: string;
  bundleDir?: string;
  dbSnapshotFile: string;
  dbSnapshotSha256: string;
  dbByteSize?: number;
  totalByteSize?: number;
  includesOriginals?: boolean;
  includesAudio?: boolean;
  regenerableDerivativesExcluded: true;
  derivativeStrategy?: 'regenerate_from_originals';
  archiveSummary?: BackupArchiveSummaryDTO;
  referencedOriginalVersions: BackupOriginalEntry[];
  referencedAudioTracks?: BackupAudioEntry[];
  missingOriginalCount: number;
  verifiedOriginalCount?: number;
  hashMismatchCount?: number;
  missingAudioCount?: number;
  verifiedAudioCount?: number;
  audioHashMismatchCount?: number;
}

export interface LocalBackupOptions {
  /** When true, builds a self-contained recoverable backup bundle containing DB snapshot, all referenced original photos, and all private audio files with SHA-256 verification. */
  includeOriginals?: boolean;
  /** Optional fault injection hook for automated interruption & rollback testing (never set in production). */
  simulateFailureAfterCopy?: boolean;
}

interface SnapshotPhotoVersionRow {
  id: string;
  asset_id: string;
  component_role: string;
  version_number: number;
  is_current: number;
  sha256: string;
  storage_key: string;
  byte_size: number;
}

interface SnapshotAudioTrackRow {
  id: string;
  title: string;
  bound_theme: string | null;
  deleted_at: string | null;
  storage_key: string;
  sha256: string | null;
  byte_size: number;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function normalizeKey(key: string): string {
  return key.replace(/\\/g, '/');
}

function getLatestSchemaVersion(sqlite: Database.Database): string | null {
  try {
    const row = sqlite.prepare('SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1').get() as
      { id?: string } | undefined;
    return row?.id ?? null;
  } catch {
    return null;
  }
}

function hasTable(sqlite: Database.Database, tableName: string): boolean {
  const row = sqlite
    .prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='table' AND name=?")
    .get(tableName) as { c?: number } | undefined;
  return (row?.c ?? 0) > 0;
}

function hasColumn(sqlite: Database.Database, tableName: string, columnName: string): boolean {
  if (!hasTable(sqlite, tableName)) return false;
  const cols = sqlite.pragma(`table_info(${tableName})`) as Array<{ name?: string }>;
  return cols.some((c) => c.name === columnName);
}

export function collectArchiveSummaryFromSqlite(sqlite: Database.Database): BackupArchiveSummaryDTO {
  const count = (sql: string): number => {
    try {
      return (sqlite.prepare(sql).get() as { c?: number } | undefined)?.c ?? 0;
    } catch {
      return 0;
    }
  };

  const hasAssetDeleted = hasColumn(sqlite, 'media_assets', 'deleted_at');
  const hasAssetFeatured = hasColumn(sqlite, 'media_assets', 'is_featured');
  const hasMemDeleted = hasColumn(sqlite, 'memories', 'deleted_at');
  const hasAudioTable = hasTable(sqlite, 'cinema_audio_tracks');
  const hasAudioDeleted = hasColumn(sqlite, 'cinema_audio_tracks', 'deleted_at');
  const hasLifeStages = hasTable(sqlite, 'life_stages');
  const hasCinemaConfigs = hasTable(sqlite, 'memory_cinema_configs');
  const hasHomeCuration = hasColumn(sqlite, 'site_config', 'home_curation_json');

  return {
    photoAssets: hasAssetDeleted
      ? count('SELECT COUNT(*) as c FROM media_assets WHERE deleted_at IS NULL')
      : count('SELECT COUNT(*) as c FROM media_assets'),
    trashedAssets: hasAssetDeleted
      ? count('SELECT COUNT(*) as c FROM media_assets WHERE deleted_at IS NOT NULL')
      : 0,
    fileVersions: count('SELECT COUNT(*) as c FROM media_file_versions'),
    memories: hasMemDeleted
      ? count('SELECT COUNT(*) as c FROM memories WHERE deleted_at IS NULL')
      : count('SELECT COUNT(*) as c FROM memories'),
    trashedMemories: hasMemDeleted
      ? count('SELECT COUNT(*) as c FROM memories WHERE deleted_at IS NOT NULL')
      : 0,
    audioTracks: !hasAudioTable
      ? 0
      : hasAudioDeleted
        ? count('SELECT COUNT(*) as c FROM cinema_audio_tracks WHERE deleted_at IS NULL')
        : count('SELECT COUNT(*) as c FROM cinema_audio_tracks'),
    trashedAudioTracks:
      hasAudioTable && hasAudioDeleted
        ? count('SELECT COUNT(*) as c FROM cinema_audio_tracks WHERE deleted_at IS NOT NULL')
        : 0,
    tags: hasTable(sqlite, 'tags') ? count('SELECT COUNT(*) as c FROM tags') : 0,
    lifeStages: hasLifeStages ? count('SELECT COUNT(*) as c FROM life_stages') : 0,
    cinemaConfigs: hasCinemaConfigs ? count('SELECT COUNT(*) as c FROM memory_cinema_configs') : 0,
    featuredPhotos:
      hasAssetFeatured && hasAssetDeleted
        ? count('SELECT COUNT(*) as c FROM media_assets WHERE deleted_at IS NULL AND is_featured = 1')
        : hasAssetFeatured
          ? count('SELECT COUNT(*) as c FROM media_assets WHERE is_featured = 1')
          : 0,
    hasHomeCuration: hasHomeCuration
      ? count('SELECT COUNT(*) as c FROM site_config WHERE home_curation_json IS NOT NULL') > 0
      : false,
  };
}

function querySnapshotPhotoVersions(sqlite: Database.Database): SnapshotPhotoVersionRow[] {
  if (!hasTable(sqlite, 'media_file_versions')) return [];
  return sqlite
    .prepare(
      `SELECT id, asset_id, component_role, version_number, is_current, sha256, storage_key, byte_size
       FROM media_file_versions
       ORDER BY id`,
    )
    .all() as SnapshotPhotoVersionRow[];
}

function querySnapshotAudioTracks(sqlite: Database.Database): SnapshotAudioTrackRow[] {
  if (!hasTable(sqlite, 'cinema_audio_tracks')) return [];
  const hasSha = hasColumn(sqlite, 'cinema_audio_tracks', 'sha256');
  const hasDeleted = hasColumn(sqlite, 'cinema_audio_tracks', 'deleted_at');
  const hasBoundTheme = hasColumn(sqlite, 'cinema_audio_tracks', 'bound_theme');
  return sqlite
    .prepare(
      `SELECT id, title,
              ${hasBoundTheme ? 'bound_theme' : 'NULL AS bound_theme'},
              ${hasDeleted ? 'deleted_at' : 'NULL AS deleted_at'},
              storage_key,
              ${hasSha ? 'sha256' : 'NULL AS sha256'},
              byte_size
       FROM cinema_audio_tracks
       ORDER BY id`,
    )
    .all() as SnapshotAudioTrackRow[];
}

export function isSubPath(parentDir: string, candidateDir: string): boolean {
  return isPhysicalSubPath(parentDir, candidateDir);
}

export function validateBackupTargetDirectory(
  targetDir: string,
  guards: {
    dataDir: string;
    vaultDir: string;
    dbDir: string;
    stagingDir: string;
    repoRoot?: string;
    sourceMediaDir?: string;
    allowInsideRepoForTest?: boolean;
  },
): string {
  // Reject UNC, Windows device paths, relative paths, control chars, symlinks, NTFS junctions & reparse points
  const { resolved, physical } = resolveVerifiedLocalPath(targetDir, 'INVALID_BACKUP_TARGET', '备份目标');

  const dataReal = resolveCanonicalPath(guards.dataDir);
  const vaultReal = resolveCanonicalPath(guards.vaultDir);
  const dbReal = resolveCanonicalPath(guards.dbDir);
  const stagingReal = resolveCanonicalPath(guards.stagingDir);

  // Guard against writing inside or overlapping vault/db/staging (checked on BOTH lexical and real physical paths)
  const forbiddenOverlap = [vaultReal, dbReal, stagingReal, guards.vaultDir, guards.dbDir, guards.stagingDir];
  for (const dir of forbiddenOverlap) {
    if (pathsOverlap(dir, physical) || pathsOverlap(dir, resolved)) {
      throw new Error('UNSAFE_BACKUP_TARGET: 禁止将备份写入保险库、数据库或暂存目录内部或与之重叠。');
    }
  }

  // Guard against writing into Git repo (when not in test override mode) or source media directory
  if (guards.repoRoot && !guards.allowInsideRepoForTest) {
    const repoReal = resolveCanonicalPath(guards.repoRoot);
    if (pathsOverlap(repoReal, physical) || pathsOverlap(guards.repoRoot, resolved)) {
      throw new Error('UNSAFE_BACKUP_TARGET: 禁止将备份写入项目代码仓库目录内部。');
    }
  }
  const sourceMedia =
    guards.sourceMediaDir ??
    (guards.repoRoot ? path.resolve(guards.repoRoot, '..', 'MOMENTS-Media') : undefined);
  if (sourceMedia) {
    const mediaReal = resolveCanonicalPath(sourceMedia);
    if (pathsOverlap(mediaReal, physical) || pathsOverlap(sourceMedia, resolved)) {
      throw new Error('UNSAFE_BACKUP_TARGET: 禁止将备份写入原始照片源目录（MOMENTS-Media）。');
    }
  }

  // Guard against parent directory recursion (targetDir contains dataDir -> would risk recursive inclusion)
  if (
    (isPhysicalSubPath(physical, dataReal) &&
      normalizePathForCompare(physical) !== normalizePathForCompare(dataReal)) ||
    (isPhysicalSubPath(resolved, guards.dataDir) &&
      normalizePathForCompare(resolved) !== normalizePathForCompare(guards.dataDir))
  ) {
    throw new Error('RECURSIVE_BACKUP_TARGET: 备份目标不能是正式档案目录的上级目录，避免递归包含。');
  }
  if (
    normalizePathForCompare(physical) === normalizePathForCompare(dataReal) ||
    normalizePathForCompare(resolved) === normalizePathForCompare(guards.dataDir)
  ) {
    throw new Error(
      'UNSAFE_BACKUP_TARGET: 请指定独立的备份子目录（如 MOMENTS-Data\\backups 或其他磁盘目录）。',
    );
  }

  // Guard against writing inside an existing backup-* bundle
  const parts = physical.split(/[\\/]+/);
  if (parts.some((p) => /^backup-\d{4}-/.test(p))) {
    throw new Error('RECURSIVE_BACKUP_TARGET: 禁止在已有备份包内部嵌套创建新备份。');
  }

  return resolved;
}

/**
 * Creates a consistent, atomic online local backup snapshot (Manifest v2):
 * 1. Checkpoints SQLite WAL cleanly and executes `VACUUM INTO` for a single-file consistent snapshot.
 * 2. Opens THAT SQLite snapshot file read-only so EVERY manifest entry, asset status, audio list,
 *    and archive summary originates strictly from the exact same point-in-time snapshot (IA-02).
 * 3. Copies all referenced `media_file_versions` (including historical & trashed originals) and
 *    all `cinema_audio_tracks` (active & trashed private soundtracks) into a temporary staging bundle,
 *    verifying non-symlink vault source paths + post-copy SHA-256 + byte size.
 * 4. Runs full 3-way verification (snapshot DB <-> manifest <-> staged files) BEFORE atomic promotion
 *    to `backup-<stamp>`, ensuring an interrupted or inconsistent backup is never published.
 * 5. Explicitly excludes regenerable WebP `vault/derivatives/` (deterministic regeneration from originals).
 */
async function renameDirWithWindowsRetry(srcDir: string, dstDir: string): Promise<void> {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fsp.rename(srcDir, dstDir);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const isTransientWindowsLock =
        process.platform === 'win32' && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES');
      if (!isTransientWindowsLock || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, attempt * 40));
    }
  }
}

export async function createConsistentLocalBackup(
  dbCtx: DbContext,
  storage: StorageDriver,
  backupDir: string,
  options: LocalBackupOptions = {},
): Promise<{
  snapshotPath: string;
  manifestPath: string;
  bundleDir?: string;
  manifest: LocalBackupManifest;
}> {
  const includeOriginals = Boolean(options.includeOriginals);
  // Reject UNC/device/reparse targets even if caller invoked createConsistentLocalBackup directly
  const { resolved: safeBackupDir } = resolveVerifiedLocalPath(
    backupDir,
    'INVALID_BACKUP_TARGET',
    '备份目标',
  );
  await fsp.mkdir(safeBackupDir, { recursive: true });
  // Re-verify after creation
  resolveVerifiedLocalPath(safeBackupDir, 'INVALID_BACKUP_TARGET', '备份目标');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  let finalBundleDir: string | undefined;
  let stagingBundleDir: string | undefined;
  let snapshotName: string;
  let workingSnapshotPath: string;
  let workingManifestPath: string;

  if (includeOriginals) {
    finalBundleDir = path.resolve(safeBackupDir, `backup-${stamp}`);
    stagingBundleDir = path.resolve(safeBackupDir, `.staging-backup-${stamp}-${ulid().slice(-6)}`);
    await fsp.mkdir(path.join(stagingBundleDir, 'db'), { recursive: true });
    snapshotName = 'db/moments.db';
    workingSnapshotPath = path.join(stagingBundleDir, 'db', 'moments.db');
    workingManifestPath = path.join(stagingBundleDir, 'manifest.json');
  } else {
    snapshotName = `moments-backup-${stamp}.db`;
    workingSnapshotPath = path.resolve(safeBackupDir, snapshotName);
    workingManifestPath = path.resolve(safeBackupDir, `moments-backup-${stamp}.manifest.json`);
  }

  try {
    // 1. WAL-aware consistent SQLite snapshot via VACUUM INTO (never raw file copy!)
    try {
      dbCtx.sqlite.pragma('wal_checkpoint(PASSIVE)');
    } catch {
      // Safe to continue: VACUUM INTO always reads a consistent transactional snapshot
    }
    const escaped = workingSnapshotPath.replace(/'/g, "''");
    dbCtx.sqlite.exec(`VACUUM INTO '${escaped}'`);

    const dbHash = await sha256File(workingSnapshotPath);

    // 2. Open the newly created SQLite snapshot READ-ONLY as the single source of truth (IA-02).
    //    NEVER read live `dbCtx` again after VACUUM INTO so concurrent writes cannot cause drift!
    let schemaVersion: string | null;
    let archiveSummary: BackupArchiveSummaryDTO;
    let versions: SnapshotPhotoVersionRow[];
    let audioTracks: SnapshotAudioTrackRow[];

    const snapDb = new Database(workingSnapshotPath, { readonly: true, fileMustExist: true });
    try {
      schemaVersion = getLatestSchemaVersion(snapDb);
      archiveSummary = collectArchiveSummaryFromSqlite(snapDb);
      versions = querySnapshotPhotoVersions(snapDb);
      audioTracks = querySnapshotAudioTracks(snapDb);
    } finally {
      snapDb.close();
    }

    // 3. Original photos (current + restorable historical versions + trashed originals from snapshot)
    const referenced: BackupOriginalEntry[] = [];
    let missingOriginalCount = 0;
    let verifiedOriginalCount = 0;
    let hashMismatchCount = 0;
    let copiedTotalBytes = dbHash.byteSize;

    for (const v of versions) {
      const safeKey = normalizeKey(v.storage_key);
      const present = await storage.exists(safeKey);
      if (!present) missingOriginalCount++;

      let backupRelativePath: string | undefined;
      let backupSha256Verified: boolean | undefined;

      if (includeOriginals && stagingBundleDir && present) {
        const srcPath = resolveSafeFileWithinRoot(storage.rootDir, safeKey, 'UNSAFE_VAULT_SOURCE');
        const rel = `vault/${safeKey}`;
        const dstPath = resolveSafeFileWithinRoot(stagingBundleDir, rel, 'UNSAFE_BACKUP_DEST');
        await fsp.mkdir(path.dirname(dstPath), { recursive: true });
        await fsp.copyFile(srcPath, dstPath);
        const copiedHash = await sha256File(dstPath);
        copiedTotalBytes += copiedHash.byteSize;
        backupRelativePath = rel;
        backupSha256Verified = copiedHash.sha256 === v.sha256 && copiedHash.byteSize === v.byte_size;
        if (backupSha256Verified) verifiedOriginalCount++;
        else hashMismatchCount++;
      }

      referenced.push({
        versionId: v.id,
        assetId: v.asset_id,
        componentRole: v.component_role,
        versionNumber: v.version_number,
        isCurrent: v.is_current === 1,
        storageKey: safeKey,
        sha256: v.sha256,
        byteSize: v.byte_size,
        presentInVault: present,
        ...(backupRelativePath ? { backupRelativePath } : {}),
        ...(backupSha256Verified !== undefined ? { backupSha256Verified } : {}),
      });
    }

    // 4. Official & custom private audio tracks (active + trashed from snapshot)
    const referencedAudio: BackupAudioEntry[] = [];
    let missingAudioCount = 0;
    let verifiedAudioCount = 0;
    let audioHashMismatchCount = 0;

    for (const tr of audioTracks) {
      const safeKey = normalizeKey(tr.storage_key);
      const present = await storage.exists(safeKey);
      if (!present) missingAudioCount++;

      const dbShaBaseline = tr.sha256 ?? null;
      let computedSha = dbShaBaseline ?? '';
      let backupRelativePath: string | undefined;
      let backupSha256Verified: boolean | undefined;

      if (present) {
        const srcPath = resolveSafeFileWithinRoot(storage.rootDir, safeKey, 'UNSAFE_VAULT_SOURCE');
        const srcHash = await sha256File(srcPath);
        if (!computedSha) computedSha = srcHash.sha256;

        if (includeOriginals && stagingBundleDir) {
          const rel = `vault/${safeKey}`;
          const dstPath = resolveSafeFileWithinRoot(stagingBundleDir, rel, 'UNSAFE_BACKUP_DEST');
          await fsp.mkdir(path.dirname(dstPath), { recursive: true });
          await fsp.copyFile(srcPath, dstPath);
          const copiedHash = await sha256File(dstPath);
          copiedTotalBytes += copiedHash.byteSize;
          backupRelativePath = rel;
          const matchesExpectedSha =
            copiedHash.sha256 === computedSha &&
            copiedHash.sha256 === srcHash.sha256 &&
            (!dbShaBaseline || copiedHash.sha256 === dbShaBaseline);
          backupSha256Verified = matchesExpectedSha && copiedHash.byteSize === tr.byte_size;
          if (backupSha256Verified) verifiedAudioCount++;
          else audioHashMismatchCount++;
        }
      }

      referencedAudio.push({
        trackId: tr.id,
        title: tr.title,
        boundTheme: tr.bound_theme ?? null,
        deletedAt: tr.deleted_at ?? null,
        storageKey: safeKey,
        sha256: computedSha,
        byteSize: tr.byte_size,
        dbSha256BaselinePresent: Boolean(dbShaBaseline),
        presentInVault: present,
        ...(backupRelativePath ? { backupRelativePath } : {}),
        ...(backupSha256Verified !== undefined ? { backupSha256Verified } : {}),
      });
    }

    if (options.simulateFailureAfterCopy) {
      throw new Error('SIMULATED_BACKUP_INTERRUPTION: 模拟备份写入中断，已触发安全清理。');
    }

    const manifest: LocalBackupManifest = {
      manifestVersion: 2,
      schemaVersion,
      createdAt: new Date().toISOString(),
      ...(finalBundleDir ? { bundleDir: finalBundleDir } : {}),
      dbSnapshotFile: snapshotName,
      dbSnapshotSha256: dbHash.sha256,
      dbByteSize: dbHash.byteSize,
      totalByteSize: copiedTotalBytes,
      includesOriginals: includeOriginals,
      includesAudio: includeOriginals,
      regenerableDerivativesExcluded: true,
      derivativeStrategy: 'regenerate_from_originals',
      archiveSummary,
      referencedOriginalVersions: referenced,
      referencedAudioTracks: referencedAudio,
      missingOriginalCount,
      missingAudioCount,
      ...(includeOriginals
        ? {
            verifiedOriginalCount,
            hashMismatchCount,
            verifiedAudioCount,
            audioHashMismatchCount,
          }
        : {}),
    };

    await fsp.writeFile(workingManifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

    // 5. Mandatory pre-promotion 3-way consistency verification before atomic rename
    if (stagingBundleDir && finalBundleDir) {
      const prePromote = await verifyBackupBundle(stagingBundleDir, path.basename(finalBundleDir));
      if (!prePromote.ok) {
        throw new Error(
          `BACKUP_VERIFICATION_FAILED: 备份暂存包三方一致性校验未通过，已拒绝发布（${prePromote.issues[0] ?? '文件缺失或校验失败'}）。`,
        );
      }
      await renameDirWithWindowsRetry(stagingBundleDir, finalBundleDir);
      return {
        snapshotPath: path.join(finalBundleDir, 'db', 'moments.db'),
        manifestPath: path.join(finalBundleDir, 'manifest.json'),
        bundleDir: finalBundleDir,
        manifest,
      };
    }

    return {
      snapshotPath: workingSnapshotPath,
      manifestPath: workingManifestPath,
      manifest,
    };
  } catch (err) {
    // Cleanup incomplete staging bundle so failed/interrupted backups never masquerade as valid
    if (stagingBundleDir) {
      await fsp.rm(stagingBundleDir, { recursive: true, force: true }).catch(() => {});
    }
    throw err;
  }
}

const SUPPORTED_MIGRATION_IDS = new Set(MIGRATIONS.map((m) => m.id));

function resolveSafeBundleFile(bundleDir: string, relativePath: string): string {
  return resolveSafeFileWithinRoot(bundleDir, relativePath, 'UNSAFE_MANIFEST_PATH');
}

function makeFailedVerification(
  backupId: string,
  bundleDir: string,
  issues: string[],
): BackupVerificationDTO {
  return {
    backupId,
    bundleDir,
    verifiedAt: new Date().toISOString(),
    ok: false,
    manifestVersion: 0,
    isPartialBackup: false,
    uncoveredAudioCount: 0,
    schemaVersion: null,
    schemaSupported: false,
    dbSha256Valid: false,
    dbIntegrityOk: false,
    dbForeignKeyOk: false,
    totalPhotoFiles: 0,
    verifiedPhotoFiles: 0,
    missingPhotoFiles: 0,
    corruptPhotoFiles: 0,
    totalAudioFiles: 0,
    verifiedAudioFiles: 0,
    missingAudioFiles: 0,
    corruptAudioFiles: 0,
    totalByteSize: 0,
    summary: null,
    issues,
  };
}

/**
 * Authoritative 3-way consistency verification of a local backup bundle (IA-01):
 *   SQLite snapshot (`db/moments.db`) <-> Manifest (`manifest.json`) <-> Actual files on disk.
 *
 * - Rejects symlink/reparse point bundle dirs and unsafe manifest paths.
 * - Opens `db/moments.db` read-only, runs `integrity_check` & `foreign_key_check`,
 *   and enumerates ALL `media_file_versions` (incl. historical & trashed) and ALL `cinema_audio_tracks`.
 * - Treats the SQLite snapshot's asset rows as the authoritative expected set:
 *   detects manifest omissions, duplicates, extra entries, storageKey/hash/size/status mismatches,
 *   missing files, and corrupt files.
 * - Explicitly flags Manifest v1 backups whose snapshot DB references audio rows not covered in
 *   the manifest as partial/incomplete (`isPartialBackup: true`, `ok: false`) so they cannot pass
 *   full restore without altering historical backups or pulling files from the live archive.
 */
export async function verifyBackupBundle(
  bundleDir: string,
  backupId = path.basename(bundleDir),
): Promise<BackupVerificationDTO> {
  let resolvedBundle: string;
  try {
    resolvedBundle = resolveVerifiedLocalPath(bundleDir, 'INVALID_BACKUP_BUNDLE', '备份目录').resolved;
  } catch (err) {
    return makeFailedVerification(backupId, path.resolve(bundleDir), [
      err instanceof Error ? err.message : '备份目录路径非法。',
    ]);
  }

  let manifestPath: string;
  try {
    manifestPath = resolveSafeBundleFile(resolvedBundle, 'manifest.json');
  } catch (err) {
    return makeFailedVerification(backupId, resolvedBundle, [
      err instanceof Error ? err.message : 'manifest.json 路径非法。',
    ]);
  }

  if (!fs.existsSync(manifestPath)) {
    return makeFailedVerification(backupId, resolvedBundle, ['缺少 manifest.json 备份清单文件。']);
  }

  let manifest: LocalBackupManifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8')) as LocalBackupManifest;
  } catch {
    return makeFailedVerification(backupId, resolvedBundle, ['manifest.json 已损坏或无法解析。']);
  }

  const issues: string[] = [];
  const manifestVersion = manifest.manifestVersion ?? 1;
  let dbSha256Valid = false;
  let dbIntegrityOk = false;
  let dbForeignKeyOk = false;
  let schemaVersion: string | null = manifest.schemaVersion ?? null;
  let schemaSupported = true;
  let totalByteSize = 0;
  let dbSummary: BackupArchiveSummaryDTO | null = manifest.archiveSummary ?? null;
  let snapshotOpened = false;
  let expectedPhotos: SnapshotPhotoVersionRow[] = [];
  let expectedAudio: SnapshotAudioTrackRow[] = [];
  let isPartialBackup = false;
  let uncoveredAudioCount = 0;

  // 1. Verify SQLite snapshot & enumerate authoritative expected asset set
  try {
    const dbFile = resolveSafeBundleFile(resolvedBundle, manifest.dbSnapshotFile || 'db/moments.db');
    if (!fs.existsSync(dbFile) || !fs.lstatSync(dbFile).isFile()) {
      issues.push('备份中缺少 SQLite 数据库快照文件。');
    } else {
      const dbHash = await sha256File(dbFile);
      totalByteSize += dbHash.byteSize;
      dbSha256Valid =
        dbHash.sha256 === manifest.dbSnapshotSha256 &&
        (manifest.dbByteSize === undefined || dbHash.byteSize === manifest.dbByteSize);
      if (!dbSha256Valid) {
        issues.push('SQLite 数据库快照 SHA-256 或字节数校验不匹配（文件可能已损坏或被篡改）。');
      }

      let sqlite: Database.Database | null = null;
      try {
        sqlite = new Database(dbFile, { readonly: true, fileMustExist: true });
        snapshotOpened = true;

        const ic = sqlite.pragma('integrity_check') as Array<{ integrity_check?: string }>;
        dbIntegrityOk = ic.length === 1 && ic[0]?.integrity_check === 'ok';
        if (!dbIntegrityOk) {
          issues.push('SQLite PRAGMA integrity_check 未通过。');
        }

        const fk = sqlite.pragma('foreign_key_check') as unknown[];
        dbForeignKeyOk = fk.length === 0;
        if (!dbForeignKeyOk) {
          issues.push(`SQLite 外键检查发现 ${fk.length} 处异常引用。`);
        }

        const latestMig = getLatestSchemaVersion(sqlite);
        if (latestMig) {
          schemaVersion = latestMig;
          schemaSupported = SUPPORTED_MIGRATION_IDS.has(latestMig);
          if (!schemaSupported) {
            issues.push(`备份数据库架构版本 (${latestMig}) 高于当前程序支持范围。`);
          }
        }

        expectedPhotos = querySnapshotPhotoVersions(sqlite);
        expectedAudio = querySnapshotAudioTracks(sqlite);
        dbSummary = collectArchiveSummaryFromSqlite(sqlite);
      } catch (err) {
        issues.push(`无法打开备份 SQLite 快照：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        sqlite?.close();
      }
    }
  } catch (err) {
    issues.push(err instanceof Error ? err.message : '数据库快照路径校验失败');
  }

  // 2. Verify Photo Originals (3-way: snapshot DB <-> manifest <-> backup files on disk)
  const origList = Array.isArray(manifest.referencedOriginalVersions)
    ? manifest.referencedOriginalVersions
    : [];
  let verifiedPhotoFiles = 0;
  let missingPhotoFiles = 0;
  let corruptPhotoFiles = 0;

  const manifestPhotoById = new Map<string, BackupOriginalEntry>();
  const seenPhotoKeys = new Set<string>();
  for (const entry of origList) {
    if (!entry?.versionId || !entry?.storageKey) {
      corruptPhotoFiles++;
      issues.push('备份清单包含缺少 versionId 或 storageKey 的非法照片条目。');
      continue;
    }
    if (manifestPhotoById.has(entry.versionId)) {
      corruptPhotoFiles++;
      issues.push(`备份清单存在重复照片版本条目：${entry.versionId}`);
      continue;
    }
    const normKey = normalizeKey(entry.storageKey);
    if (seenPhotoKeys.has(normKey)) {
      corruptPhotoFiles++;
      issues.push(`备份清单存在重复照片存储键：${normKey}`);
      continue;
    }
    seenPhotoKeys.add(normKey);
    manifestPhotoById.set(entry.versionId, entry);
  }

  if (!manifest.includesOriginals && expectedPhotos.length > 0) {
    isPartialBackup = true;
    missingPhotoFiles += expectedPhotos.length;
    issues.push(`该备份仅包含数据库快照，未包含 ${expectedPhotos.length} 份原始照片文件。`);
  } else if (snapshotOpened) {
    const expectedPhotoIds = new Set(expectedPhotos.map((p) => p.id));
    for (const [verId] of manifestPhotoById) {
      if (!expectedPhotoIds.has(verId)) {
        corruptPhotoFiles++;
        issues.push(`备份清单包含 SQLite 快照中不存在的多余照片版本条目：${verId}`);
      }
    }

    for (const row of expectedPhotos) {
      const expectedKey = normalizeKey(row.storage_key);
      const expectedRel = `vault/${expectedKey}`;
      const entry = manifestPhotoById.get(row.id);

      if (!entry) {
        missingPhotoFiles++;
        issues.push(`备份清单遗漏 SQLite 快照引用的原始照片版本：${row.id} (${expectedKey})`);
        continue;
      }

      if (
        entry.assetId !== row.asset_id ||
        normalizeKey(entry.storageKey) !== expectedKey ||
        entry.sha256 !== row.sha256 ||
        entry.byteSize !== row.byte_size
      ) {
        corruptPhotoFiles++;
        issues.push(`备份清单照片元数据与 SQLite 快照不一致：${row.id} (${expectedKey})`);
        continue;
      }

      if (!entry.backupRelativePath) {
        missingPhotoFiles++;
        issues.push(`原始照片 ${expectedKey} 未包含在备份包中。`);
        continue;
      }

      if (normalizeKey(entry.backupRelativePath) !== expectedRel) {
        corruptPhotoFiles++;
        issues.push(
          `备份清单照片路径 (${entry.backupRelativePath}) 与预期存储路径 (${expectedRel}) 不一致。`,
        );
        continue;
      }

      try {
        const filePath = resolveSafeBundleFile(resolvedBundle, entry.backupRelativePath);
        if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
          missingPhotoFiles++;
          issues.push(`缺少原始照片文件：${entry.backupRelativePath}`);
          continue;
        }
        const h = await sha256File(filePath);
        totalByteSize += h.byteSize;
        if (h.sha256 === row.sha256 && h.byteSize === row.byte_size) {
          verifiedPhotoFiles++;
        } else {
          corruptPhotoFiles++;
          issues.push(`原始照片 SHA-256 或字节数校验失败：${entry.backupRelativePath}`);
        }
      } catch (err) {
        corruptPhotoFiles++;
        issues.push(err instanceof Error ? err.message : `路径非法：${entry.backupRelativePath}`);
      }
    }
  }

  // 3. Verify Private Audio Tracks (3-way: snapshot DB <-> manifest <-> backup files on disk)
  const audioList = Array.isArray(manifest.referencedAudioTracks) ? manifest.referencedAudioTracks : [];
  let verifiedAudioFiles = 0;
  let missingAudioFiles = 0;
  let corruptAudioFiles = 0;

  if (snapshotOpened) {
    const isLegacyPartialAudio =
      expectedAudio.length > 0 &&
      (manifestVersion < 2 || !manifest.includesAudio || !Array.isArray(manifest.referencedAudioTracks));

    if (isLegacyPartialAudio) {
      isPartialBackup = true;
      uncoveredAudioCount = expectedAudio.length;
      missingAudioFiles = expectedAudio.length;
      issues.push(
        `历史 v${manifestVersion} 备份清单未覆盖数据库快照中的 ${expectedAudio.length} 首私人音频（缺少音频文件备份），属于不完整/部分备份，禁止用于完整档案恢复。`,
      );
    } else {
      const manifestAudioById = new Map<string, BackupAudioEntry>();
      const seenAudioKeys = new Set<string>();

      for (const entry of audioList) {
        if (!entry?.trackId || !entry?.storageKey) {
          corruptAudioFiles++;
          issues.push('备份清单包含缺少 trackId 或 storageKey 的非法音频条目。');
          continue;
        }
        if (manifestAudioById.has(entry.trackId)) {
          corruptAudioFiles++;
          issues.push(`备份清单存在重复私人音频条目：${entry.trackId}`);
          continue;
        }
        const normKey = normalizeKey(entry.storageKey);
        if (seenAudioKeys.has(normKey)) {
          corruptAudioFiles++;
          issues.push(`备份清单存在重复私人音频存储键：${normKey}`);
          continue;
        }
        seenAudioKeys.add(normKey);
        manifestAudioById.set(entry.trackId, entry);
      }

      const expectedAudioIds = new Set(expectedAudio.map((a) => a.id));
      for (const [trackId] of manifestAudioById) {
        if (!expectedAudioIds.has(trackId)) {
          corruptAudioFiles++;
          issues.push(`备份清单包含 SQLite 快照中不存在的多余音频条目：${trackId}`);
        }
      }

      for (const row of expectedAudio) {
        const expectedKey = normalizeKey(row.storage_key);
        const expectedRel = `vault/${expectedKey}`;
        const entry = manifestAudioById.get(row.id);

        if (!entry) {
          uncoveredAudioCount++;
          missingAudioFiles++;
          issues.push(`备份清单遗漏 SQLite 快照引用的私人音频：${row.title} (${row.id})`);
          continue;
        }

        if (normalizeKey(entry.storageKey) !== expectedKey || entry.byteSize !== row.byte_size) {
          corruptAudioFiles++;
          issues.push(`备份清单音频存储键或大小与 SQLite 快照不一致：${row.title} (${row.id})`);
          continue;
        }

        if (row.sha256 && entry.sha256 !== row.sha256) {
          corruptAudioFiles++;
          issues.push(`备份清单音频 SHA-256 与 SQLite 快照不一致：${row.title}`);
          continue;
        }

        if (manifestVersion >= 2 && (!entry.sha256 || !SHA256_HEX_RE.test(entry.sha256))) {
          corruptAudioFiles++;
          issues.push(`备份清单音频缺少有效 SHA-256 校验值：${row.title}`);
          continue;
        }

        if ((entry.deletedAt ?? null) !== (row.deleted_at ?? null)) {
          corruptAudioFiles++;
          issues.push(`备份清单音频「${row.title}」的删除状态与 SQLite 快照不一致（疑似快照漂移）。`);
          continue;
        }

        if (!entry.backupRelativePath) {
          missingAudioFiles++;
          issues.push(`私人音频「${row.title}」未包含在备份包中。`);
          continue;
        }

        if (normalizeKey(entry.backupRelativePath) !== expectedRel) {
          corruptAudioFiles++;
          issues.push(
            `备份清单音频路径 (${entry.backupRelativePath}) 与预期存储路径 (${expectedRel}) 不一致。`,
          );
          continue;
        }

        try {
          const filePath = resolveSafeBundleFile(resolvedBundle, entry.backupRelativePath);
          if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
            missingAudioFiles++;
            issues.push(`缺少私人音频文件：${entry.backupRelativePath}`);
            continue;
          }
          const h = await sha256File(filePath);
          totalByteSize += h.byteSize;
          const hashMatches =
            h.byteSize === row.byte_size &&
            (!entry.sha256 || h.sha256 === entry.sha256) &&
            (!row.sha256 || h.sha256 === row.sha256);
          if (hashMatches) {
            verifiedAudioFiles++;
          } else {
            corruptAudioFiles++;
            issues.push(`私人音频 SHA-256 或字节数校验失败：${row.title}`);
          }
        } catch (err) {
          corruptAudioFiles++;
          issues.push(err instanceof Error ? err.message : `音频路径非法：${entry.backupRelativePath}`);
        }
      }
    }
  }

  const totalPhotoFiles = snapshotOpened ? expectedPhotos.length : origList.length;
  const totalAudioFiles = snapshotOpened ? expectedAudio.length : audioList.length;

  const ok =
    snapshotOpened &&
    dbSha256Valid &&
    dbIntegrityOk &&
    dbForeignKeyOk &&
    schemaSupported &&
    !isPartialBackup &&
    uncoveredAudioCount === 0 &&
    missingPhotoFiles === 0 &&
    corruptPhotoFiles === 0 &&
    missingAudioFiles === 0 &&
    corruptAudioFiles === 0 &&
    verifiedPhotoFiles === totalPhotoFiles &&
    verifiedAudioFiles === totalAudioFiles &&
    issues.length === 0;

  return {
    backupId,
    bundleDir: resolvedBundle,
    verifiedAt: new Date().toISOString(),
    ok,
    manifestVersion,
    isPartialBackup,
    uncoveredAudioCount,
    schemaVersion,
    schemaSupported,
    dbSha256Valid,
    dbIntegrityOk,
    dbForeignKeyOk,
    totalPhotoFiles,
    verifiedPhotoFiles,
    missingPhotoFiles,
    corruptPhotoFiles,
    totalAudioFiles,
    verifiedAudioFiles,
    missingAudioFiles,
    corruptAudioFiles,
    totalByteSize,
    summary: dbSummary,
    issues,
  };
}

/**
 * Post-restore 3-way consistency verification (IA-01):
 * Opens the restored SQLite database inside `restoredRootDir` read-only and verifies that
 * EVERY single `media_file_versions` row and EVERY single `cinema_audio_tracks` row in the
 * restored DB has its exact matching file on disk inside `<restoredRootDir>/vault/` with
 * matching byte size, SHA-256, and zero symlink escapes.
 */
export async function verifyRestoredArchiveConsistency(
  restoredRootDir: string,
  manifest?: LocalBackupManifest,
): Promise<{
  ok: boolean;
  verifiedPhotoFiles: number;
  verifiedAudioFiles: number;
  issues: string[];
}> {
  const issues: string[] = [];
  const rootResolved = path.resolve(restoredRootDir);
  const dbPath = resolveSafeFileWithinRoot(rootResolved, 'db/moments.db', 'RESTORE_UNSAFE_PATH');
  const vaultRoot = resolveSafeFileWithinRoot(rootResolved, 'vault', 'RESTORE_UNSAFE_PATH');

  if (!fs.existsSync(dbPath)) {
    return {
      ok: false,
      verifiedPhotoFiles: 0,
      verifiedAudioFiles: 0,
      issues: ['恢复目标中缺少 db/moments.db 数据库文件。'],
    };
  }

  const manifestAudioShaById = new Map<string, string>();
  for (const a of manifest?.referencedAudioTracks ?? []) {
    if (a.trackId && a.sha256) manifestAudioShaById.set(a.trackId, a.sha256);
  }

  let photos: SnapshotPhotoVersionRow[];
  let audio: SnapshotAudioTrackRow[];

  const sqlite = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const ic = sqlite.pragma('integrity_check') as Array<{ integrity_check?: string }>;
    if (ic.length !== 1 || ic[0]?.integrity_check !== 'ok') {
      issues.push('恢复后的数据库 SQLite integrity_check 未通过。');
    }
    const fk = sqlite.pragma('foreign_key_check') as unknown[];
    if (fk.length > 0) {
      issues.push(`恢复后的数据库存在 ${fk.length} 处外键异常引用。`);
    }
    photos = querySnapshotPhotoVersions(sqlite);
    audio = querySnapshotAudioTracks(sqlite);
  } finally {
    sqlite.close();
  }

  let verifiedPhotoFiles = 0;
  for (const row of photos) {
    const safeKey = normalizeKey(row.storage_key);
    try {
      const filePath = resolveSafeFileWithinRoot(vaultRoot, safeKey, 'RESTORE_PATH_ESCAPE');
      if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
        issues.push(`恢复后目标目录缺少原始照片文件：${safeKey}`);
        continue;
      }
      const h = await sha256File(filePath);
      if (h.sha256 !== row.sha256 || h.byteSize !== row.byte_size) {
        issues.push(`恢复后原始照片校验失败：${safeKey}`);
        continue;
      }
      verifiedPhotoFiles++;
    } catch (err) {
      issues.push(err instanceof Error ? err.message : `恢复照片路径非法：${safeKey}`);
    }
  }

  let verifiedAudioFiles = 0;
  for (const row of audio) {
    const safeKey = normalizeKey(row.storage_key);
    try {
      const filePath = resolveSafeFileWithinRoot(vaultRoot, safeKey, 'RESTORE_PATH_ESCAPE');
      if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
        issues.push(`恢复后目标目录缺少私人音频文件：${safeKey}`);
        continue;
      }
      const h = await sha256File(filePath);
      const expectedSha = row.sha256 ?? manifestAudioShaById.get(row.id) ?? null;
      if (h.byteSize !== row.byte_size || (expectedSha && h.sha256 !== expectedSha)) {
        issues.push(`恢复后私人音频校验失败：${row.title} (${safeKey})`);
        continue;
      }
      verifiedAudioFiles++;
    } catch (err) {
      issues.push(err instanceof Error ? err.message : `恢复音频路径非法：${safeKey}`);
    }
  }

  const ok =
    issues.length === 0 && verifiedPhotoFiles === photos.length && verifiedAudioFiles === audio.length;

  return { ok, verifiedPhotoFiles, verifiedAudioFiles, issues };
}
