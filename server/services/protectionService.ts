import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { desc, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { ServerConfig } from '../config';
import type { DbContext } from '../db';
import { openDatabase, schema } from '../db';
import { sha256File, type StorageDriver } from '../media/storage';
import {
  isPhysicalSubPath,
  normalizePathForCompare,
  pathsOverlap,
  resolveCanonicalPath,
  resolveSafeFileWithinRoot,
  resolveVerifiedLocalPath,
} from '../media/pathGuard';
import {
  collectArchiveSummaryFromSqlite,
  createConsistentLocalBackup,
  validateBackupTargetDirectory,
  verifyBackupBundle,
  verifyRestoredArchiveConsistency,
  type LocalBackupManifest,
} from '../media/backup';
import { findMissingDerivativesForAsset, rebuildAssetDerivatives } from '../media/ingest';
import { getHomeCurationConfig } from './archiveService';
import { recordAuditLog, recordSystemRun } from './auditService';
import type {
  BackupFailureRecordDTO,
  BackupsOverviewDTO,
  BackupSummaryDTO,
  BackupVerificationDTO,
  DerivativeRebuildResultDTO,
  IntegrityCheckResultDTO,
  IsolatedRestoreResultDTO,
  RestoreDryRunResultDTO,
  StorageOverviewDTO,
} from '../../shared/types';

/**
 * In-process exclusive target reservation registry (canonical normalized physical path -> opId).
 * Combined with an OS-level `O_CREAT | O_EXCL` (`wx`) lock file in the target's parent directory
 * for cross-process exclusion on the same host (IA-03).
 */
const activeRestoreTargets = new Map<string, string>();

function acquireInProcessRestoreLock(canonicalPhysicalTarget: string, opId: string): string {
  const key = normalizePathForCompare(canonicalPhysicalTarget);
  for (const [existingKey] of activeRestoreTargets) {
    if (isPhysicalSubPath(existingKey, key) || isPhysicalSubPath(key, existingKey)) {
      throw new Error(
        'TARGET_RESTORE_IN_PROGRESS: 目标目录正在执行另一项恢复任务，请勿并发写入同一恢复目录。',
      );
    }
  }
  activeRestoreTargets.set(key, opId);
  return key;
}

function checkDiskSpace(dir: string, requiredBytes: number): { ok: boolean; freeBytes: number | null } {
  let probe = path.resolve(dir);
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  try {
    const stat = fs.statfsSync(probe);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    return { ok: freeBytes >= requiredBytes, freeBytes };
  } catch {
    return { ok: true, freeBytes: null };
  }
}

async function walkDirStats(
  dir: string,
  baseDir = dir,
): Promise<Array<{ relativePath: string; fullPath: string; byteSize: number }>> {
  const results: Array<{ relativePath: string; fullPath: string; byteSize: number }> = [];
  if (!fs.existsSync(dir)) return results;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      const sub = await walkDirStats(full, baseDir);
      results.push(...sub);
    } else if (ent.isFile()) {
      const st = await fsp.stat(full);
      results.push({
        relativePath: path.relative(baseDir, full).replace(/\\/g, '/'),
        fullPath: full,
        byteSize: st.size,
      });
    }
  }
  return results;
}

function getBackupSearchRoots(dbCtx: DbContext, config: ServerConfig): string[] {
  const roots = new Set<string>([path.resolve(config.backupsDir)]);
  const runs = dbCtx.db
    .select()
    .from(schema.studioSystemRecords)
    .where(eq(schema.studioSystemRecords.kind, 'backup_run'))
    .all();
  for (const r of runs) {
    try {
      const det = JSON.parse(r.detailsJson) as { targetDir?: string };
      if (det.targetDir && path.isAbsolute(det.targetDir) && fs.existsSync(det.targetDir)) {
        roots.add(path.resolve(det.targetDir));
      }
    } catch {
      // ignore malformed record
    }
  }
  return [...roots];
}

async function discoverBackupBundles(
  dbCtx: DbContext,
  config: ServerConfig,
): Promise<Array<{ id: string; bundleDir: string }>> {
  const roots = getBackupSearchRoots(dbCtx, config);
  const found: Array<{ id: string; bundleDir: string }> = [];
  const seenDirs = new Set<string>();

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.isSymbolicLink() || !ent.name.startsWith('backup-')) continue;
      const full = path.resolve(root, ent.name);
      const norm = normalizePathForCompare(full);
      if (seenDirs.has(norm)) continue;
      seenDirs.add(norm);
      found.push({ id: ent.name, bundleDir: full });
    }
  }
  return found.sort((a, b) => b.id.localeCompare(a.id));
}

async function resolveBackupBundleById(
  dbCtx: DbContext,
  config: ServerConfig,
  backupId: string,
): Promise<{ id: string; bundleDir: string }> {
  if (!/^backup-[A-Za-z0-9._-]+$/.test(backupId) || backupId.includes('..')) {
    throw new Error(`INVALID_BACKUP_ID: 非法的备份标识 "${backupId}"`);
  }
  const all = await discoverBackupBundles(dbCtx, config);
  const match = all.find((b) => b.id === backupId);
  if (!match) {
    throw new Error(`BACKUP_NOT_FOUND: 未找到备份 "${backupId}"`);
  }
  return match;
}

function inspectLegacySnapshotSummary(bundleDir: string, dbSnapshotFile: string) {
  try {
    const dbPath = resolveSafeFileWithinRoot(bundleDir, dbSnapshotFile || 'db/moments.db');
    if (!fs.existsSync(dbPath)) return null;
    const sqlite = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      return collectArchiveSummaryFromSqlite(sqlite);
    } finally {
      sqlite.close();
    }
  } catch {
    return null;
  }
}

async function summarizeBackupBundle(bundleDir: string, id: string): Promise<BackupSummaryDTO> {
  const manifestPath = path.join(bundleDir, 'manifest.json');
  const issues: string[] = [];

  if (!fs.existsSync(manifestPath)) {
    return {
      id,
      bundleName: id,
      bundleDir,
      manifestVersion: 0,
      schemaVersion: null,
      createdAt: new Date(fs.statSync(bundleDir).mtimeMs).toISOString(),
      totalByteSize: 0,
      dbByteSize: 0,
      dbSnapshotSha256: '',
      includesOriginals: false,
      includesAudio: false,
      regenerableDerivativesExcluded: true,
      photoVersionCount: 0,
      audioTrackCount: 0,
      integrityStatus: 'corrupt',
      summary: null,
      issues: ['缺少 manifest.json 备份清单文件'],
    };
  }

  let manifest: LocalBackupManifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8')) as LocalBackupManifest;
  } catch {
    return {
      id,
      bundleName: id,
      bundleDir,
      manifestVersion: 0,
      schemaVersion: null,
      createdAt: new Date(fs.statSync(bundleDir).mtimeMs).toISOString(),
      totalByteSize: 0,
      dbByteSize: 0,
      dbSnapshotSha256: '',
      includesOriginals: false,
      includesAudio: false,
      regenerableDerivativesExcluded: true,
      photoVersionCount: 0,
      audioTrackCount: 0,
      integrityStatus: 'corrupt',
      summary: null,
      issues: ['manifest.json 格式损坏'],
    };
  }

  let totalBytes = manifest.totalByteSize ?? 0;
  let dbByteSize = manifest.dbByteSize ?? 0;
  if (!totalBytes || !dbByteSize) {
    const files = await walkDirStats(bundleDir);
    totalBytes = files.reduce((sum, f) => sum + f.byteSize, 0);
    const dbFile = files.find((f) => f.relativePath === (manifest.dbSnapshotFile || 'db/moments.db'));
    dbByteSize = dbFile?.byteSize ?? 0;
  }

  const manifestVersion = manifest.manifestVersion ?? 1;
  const includesAudio = Boolean(manifest.includesAudio);
  let summary = manifest.archiveSummary ?? null;

  if (manifest.missingOriginalCount > 0) {
    issues.push(`备份记录显示缺少 ${manifest.missingOriginalCount} 个原始照片文件`);
  }
  if ((manifest.hashMismatchCount ?? 0) > 0) {
    issues.push(`备份记录存在 ${manifest.hashMismatchCount} 个照片哈希不匹配`);
  }
  if ((manifest.missingAudioCount ?? 0) > 0) {
    issues.push(`备份记录显示缺少 ${manifest.missingAudioCount} 个私人音频文件`);
  }
  if ((manifest.audioHashMismatchCount ?? 0) > 0) {
    issues.push(`备份记录存在 ${manifest.audioHashMismatchCount} 个音频哈希不匹配`);
  }
  if (manifestVersion < 2) {
    if (!summary) {
      summary = inspectLegacySnapshotSummary(bundleDir, manifest.dbSnapshotFile || 'db/moments.db');
    }
    const snapAudioTotal = (summary?.audioTracks ?? 0) + (summary?.trashedAudioTracks ?? 0);
    if (snapAudioTotal > 0) {
      issues.push(
        `历史 v1 不完整/部分备份：快照数据库包含 ${snapAudioTotal} 首私人音频，但 v1 清单未包含音频文件，禁止用于完整档案恢复（建议新建 v2 完整备份）`,
      );
    } else {
      issues.push('该备份为早期 v1 清单（仅含照片原件与数据库快照，未含私人音频目录；建议新建 v2 完整备份）');
    }
  }

  const integrityStatus: BackupSummaryDTO['integrityStatus'] =
    (manifest.hashMismatchCount ?? 0) > 0 ||
    (manifest.audioHashMismatchCount ?? 0) > 0 ||
    manifest.missingOriginalCount > 0 ||
    (manifest.missingAudioCount ?? 0) > 0
      ? 'corrupt'
      : issues.length > 0
        ? 'warning'
        : 'verified';

  return {
    id,
    bundleName: id,
    bundleDir,
    manifestVersion,
    schemaVersion: manifest.schemaVersion ?? null,
    createdAt: manifest.createdAt,
    totalByteSize: totalBytes,
    dbByteSize,
    dbSnapshotSha256: manifest.dbSnapshotSha256,
    includesOriginals: Boolean(manifest.includesOriginals),
    includesAudio,
    regenerableDerivativesExcluded: Boolean(manifest.regenerableDerivativesExcluded),
    photoVersionCount: manifest.referencedOriginalVersions?.length ?? 0,
    audioTrackCount: manifest.referencedAudioTracks?.length ?? 0,
    integrityStatus,
    summary,
    issues,
  };
}

export async function getBackupsOverview(
  dbCtx: DbContext,
  config: ServerConfig,
): Promise<BackupsOverviewDTO> {
  const bundles = await discoverBackupBundles(dbCtx, config);
  const summaries: BackupSummaryDTO[] = [];
  for (const b of bundles) {
    summaries.push(await summarizeBackupBundle(b.bundleDir, b.id));
  }

  const runs = dbCtx.db
    .select()
    .from(schema.studioSystemRecords)
    .where(eq(schema.studioSystemRecords.kind, 'backup_run'))
    .orderBy(desc(schema.studioSystemRecords.createdAt))
    .all()
    .slice(0, 12);

  const recentRuns: BackupFailureRecordDTO[] = runs.map((r) => {
    let parsed: { targetDir?: string; errorMessage?: string };
    try {
      parsed = JSON.parse(r.detailsJson) as { targetDir?: string; errorMessage?: string };
    } catch {
      parsed = {};
    }
    return {
      id: r.id,
      createdAt: r.createdAt,
      status: r.status as BackupFailureRecordDTO['status'],
      summary: r.summary,
      targetDir: parsed.targetDir,
      errorMessage: parsed.errorMessage,
    };
  });

  const lastOk =
    summaries.find((s) => s.integrityStatus === 'verified')?.createdAt ??
    summaries.find((s) => s.integrityStatus !== 'corrupt')?.createdAt ??
    null;
  const disk = checkDiskSpace(config.backupsDir, 0);

  return {
    defaultBackupDir: config.backupsDir,
    lastSuccessfulBackupAt: lastOk,
    sameDiskWarning:
      '重要提示：存储在同一块硬盘上的本地备份无法防范硬盘物理损坏或整机丢失，请定期将备份包完整复制到外接移动硬盘或离线异地介质。',
    derivativeStrategyNote:
      '备份完整覆盖 SQLite 一致性快照（含记忆/标签/首页策展/艺术馆/影片配置/人生档案/回收站）、全部无损原始照片及全部私人音频；WebP 派生图属于可从原件 100% 确定性重建的缓存，已明确排除以控制备份体积。',
    formalOverwritePolicyNote:
      '出于数据安全保护，Web 端不开放直接覆盖当前运行中正式档案库的危险按钮；请使用「恢复预演」校验可恢复性，或通过「恢复到独立目录」生成完整独立档案库后，在停服状态下安全切换数据目录。',
    backups: summaries,
    recentRuns,
    freeDiskBytes: disk.freeBytes,
  };
}

export async function createStudioBackup(
  dbCtx: DbContext,
  storage: StorageDriver,
  config: ServerConfig,
  options: { targetDir?: string; simulateFailureAfterCopy?: boolean } = {},
): Promise<{ backup: BackupSummaryDTO; verification: BackupVerificationDTO }> {
  let targetDir = config.backupsDir;
  const backupGuards = {
    dataDir: config.dataDir,
    vaultDir: config.vaultDir,
    dbDir: path.dirname(config.dbPath),
    stagingDir: path.join(config.dataDir, 'staging'),
    repoRoot: config.repoRoot,
    allowInsideRepoForTest: config.allowInsideRepoForTest,
  };

  try {
    if (options.targetDir) {
      targetDir = validateBackupTargetDirectory(options.targetDir, backupGuards);
    } else {
      targetDir = validateBackupTargetDirectory(config.backupsDir, backupGuards);
    }

    // Estimate required disk space (DB + originals + audio) * 1.2
    const origBytes = dbCtx.db
      .select({ byteSize: schema.mediaFileVersions.byteSize })
      .from(schema.mediaFileVersions)
      .all()
      .reduce((s, r) => s + r.byteSize, 0);
    const audioBytes = dbCtx.db
      .select({ byteSize: schema.cinemaAudioTracks.byteSize })
      .from(schema.cinemaAudioTracks)
      .all()
      .reduce((s, r) => s + r.byteSize, 0);
    const dbSize = fs.existsSync(config.dbPath) ? fs.statSync(config.dbPath).size : 0;
    const requiredBytes = Math.ceil((origBytes + audioBytes + dbSize + 4 * 1024 * 1024) * 1.2);

    await fsp.mkdir(targetDir, { recursive: true });
    // Re-verify target directory physical path after creation (IA-04)
    validateBackupTargetDirectory(targetDir, backupGuards);

    const disk = checkDiskSpace(targetDir, requiredBytes);
    if (!disk.ok) {
      throw new Error(
        `INSUFFICIENT_DISK_SPACE: 目标磁盘可用空间不足（需要约 ${Math.ceil(requiredBytes / 1024 / 1024)} MB）。`,
      );
    }

    const res = await createConsistentLocalBackup(dbCtx, storage, targetDir, {
      includeOriginals: true,
      simulateFailureAfterCopy: options.simulateFailureAfterCopy,
    });
    const bundleDir = res.bundleDir!;
    const backupId = path.basename(bundleDir);
    const verification = await verifyBackupBundle(bundleDir, backupId);
    const summary = await summarizeBackupBundle(bundleDir, backupId);

    const status = verification.ok ? 'ok' : 'warning';
    recordSystemRun(dbCtx, {
      kind: 'backup_run',
      status,
      summary: verification.ok
        ? `已创建完整备份 ${backupId}（${verification.verifiedPhotoFiles} 张原照 + ${verification.verifiedAudioFiles} 首音频全部通过校验）`
        : `已创建备份 ${backupId}，但检测到 ${verification.issues.length} 项警告`,
      details: {
        backupId,
        targetDir,
        ok: verification.ok,
        verifiedPhotoFiles: verification.verifiedPhotoFiles,
        verifiedAudioFiles: verification.verifiedAudioFiles,
      },
    });

    recordAuditLog(dbCtx, {
      action: 'backup.create',
      category: 'backup',
      targetType: 'backup',
      targetId: backupId,
      summary: `创建本地完整备份 ${backupId}（原照 ${verification.verifiedPhotoFiles} · 音频 ${verification.verifiedAudioFiles}）`,
      status,
      meta: { targetDir, verified: verification.ok, totalByteSize: verification.totalByteSize },
    });

    return { backup: summary, verification };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordSystemRun(dbCtx, {
      kind: 'backup_run',
      status: 'failed',
      summary: `创建备份失败：${msg.slice(0, 140)}`,
      details: { targetDir, errorMessage: msg },
    });
    recordAuditLog(dbCtx, {
      action: 'backup.create',
      category: 'backup',
      targetType: 'backup',
      targetId: null,
      summary: `创建本地备份失败：${msg.slice(0, 140)}`,
      status: 'failed',
      meta: { targetDir },
    });
    throw err;
  }
}

export async function verifyStudioBackup(
  dbCtx: DbContext,
  config: ServerConfig,
  backupId: string,
): Promise<BackupVerificationDTO> {
  const bundle = await resolveBackupBundleById(dbCtx, config, backupId);
  const verification = await verifyBackupBundle(bundle.bundleDir, bundle.id);

  recordAuditLog(dbCtx, {
    action: 'backup.verify',
    category: 'backup',
    targetType: 'backup',
    targetId: bundle.id,
    summary: verification.ok
      ? `备份 ${bundle.id} 完整性校验通过（DB + ${verification.verifiedPhotoFiles} 原照 + ${verification.verifiedAudioFiles} 音频）`
      : `备份 ${bundle.id} 校验发现 ${verification.issues.length} 项异常`,
    status: verification.ok ? 'ok' : 'failed',
    meta: {
      ok: verification.ok,
      isPartialBackup: verification.isPartialBackup ?? false,
      uncoveredAudioCount: verification.uncoveredAudioCount ?? 0,
      missingPhotoFiles: verification.missingPhotoFiles,
      corruptPhotoFiles: verification.corruptPhotoFiles,
      missingAudioFiles: verification.missingAudioFiles,
      corruptAudioFiles: verification.corruptAudioFiles,
    },
  });

  return verification;
}

async function copyVerifiedBundleIntoDir(
  bundleDir: string,
  targetDir: string,
  options: { simulateFailureMidRestore?: boolean } = {},
): Promise<{
  dbPath: string;
  manifest: LocalBackupManifest;
  verifiedPhotoFiles: number;
  verifiedAudioFiles: number;
  totalBytesWritten: number;
}> {
  const manifestPath = resolveSafeFileWithinRoot(bundleDir, 'manifest.json', 'UNSAFE_MANIFEST_PATH');
  const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8')) as LocalBackupManifest;

  const dbDir = path.join(targetDir, 'db');
  const vaultDir = path.join(targetDir, 'vault');
  await fsp.mkdir(dbDir, { recursive: true });
  await fsp.mkdir(path.join(vaultDir, 'originals'), { recursive: true });
  await fsp.mkdir(path.join(vaultDir, 'derivatives'), { recursive: true });
  await fsp.mkdir(path.join(vaultDir, 'audio'), { recursive: true });
  await fsp.mkdir(path.join(targetDir, 'backups'), { recursive: true });
  await fsp.mkdir(path.join(targetDir, 'staging'), { recursive: true });

  // 1. Copy SQLite snapshot & re-verify SHA-256
  const srcDb = resolveSafeFileWithinRoot(
    bundleDir,
    manifest.dbSnapshotFile || 'db/moments.db',
    'RESTORE_PATH_ESCAPE',
  );
  const dstDb = path.join(dbDir, 'moments.db');
  await fsp.copyFile(srcDb, dstDb);
  const copiedDbHash = await sha256File(dstDb);
  if (copiedDbHash.sha256 !== manifest.dbSnapshotSha256) {
    throw new Error('RESTORE_DB_HASH_MISMATCH: 恢复后的数据库 SHA-256 校验失败。');
  }
  let totalBytesWritten = copiedDbHash.byteSize;

  // 2. Copy all original photo files & re-verify SHA-256
  let verifiedPhotoFiles = 0;
  for (const entry of manifest.referencedOriginalVersions ?? []) {
    if (!entry.backupRelativePath) {
      throw new Error(`RESTORE_MISSING_ORIGINAL: 备份缺少原始照片 ${entry.storageKey}`);
    }
    const src = resolveSafeFileWithinRoot(bundleDir, entry.backupRelativePath, 'RESTORE_PATH_ESCAPE');
    const dst = resolveSafeFileWithinRoot(vaultDir, entry.storageKey, 'RESTORE_PATH_ESCAPE');
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    await fsp.copyFile(src, dst);
    const h = await sha256File(dst);
    if (h.sha256 !== entry.sha256 || h.byteSize !== entry.byteSize) {
      throw new Error(`RESTORE_FILE_HASH_MISMATCH: 照片 ${entry.storageKey} 恢复后校验失败。`);
    }
    totalBytesWritten += h.byteSize;
    verifiedPhotoFiles++;
  }

  if (options.simulateFailureMidRestore) {
    throw new Error('SIMULATED_RESTORE_INTERRUPTION: 模拟恢复过程中断，已触发安全回滚。');
  }

  // 3. Copy all private audio files & re-verify SHA-256
  let verifiedAudioFiles = 0;
  for (const entry of manifest.referencedAudioTracks ?? []) {
    if (!entry.backupRelativePath) {
      throw new Error(`RESTORE_MISSING_AUDIO: 备份缺少私人音频 ${entry.title}`);
    }
    const src = resolveSafeFileWithinRoot(bundleDir, entry.backupRelativePath, 'RESTORE_PATH_ESCAPE');
    const dst = resolveSafeFileWithinRoot(vaultDir, entry.storageKey, 'RESTORE_PATH_ESCAPE');
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    await fsp.copyFile(src, dst);
    const h = await sha256File(dst);
    if ((entry.sha256 && h.sha256 !== entry.sha256) || h.byteSize !== entry.byteSize) {
      throw new Error(`RESTORE_AUDIO_HASH_MISMATCH: 音频「${entry.title}」恢复后校验失败。`);
    }
    totalBytesWritten += h.byteSize;
    verifiedAudioFiles++;
  }

  return { dbPath: dstDb, manifest, verifiedPhotoFiles, verifiedAudioFiles, totalBytesWritten };
}

export async function runRestoreDryRun(
  dbCtx: DbContext,
  config: ServerConfig,
  backupId: string,
): Promise<RestoreDryRunResultDTO> {
  const bundle = await resolveBackupBundleById(dbCtx, config, backupId);
  const verification = await verifyBackupBundle(bundle.bundleDir, bundle.id);
  const issues = [...verification.issues];
  const requiredBytes = Math.ceil((verification.totalByteSize + 4 * 1024 * 1024) * 1.2);
  const disk = checkDiskSpace(os.tmpdir(), requiredBytes);
  const enoughDiskSpace = disk.ok;
  if (!enoughDiskSpace) {
    issues.push('系统临时目录可用磁盘空间不足以完成恢复预演。');
  }

  if (!verification.ok || !enoughDiskSpace) {
    recordSystemRun(dbCtx, {
      kind: 'restore_drill',
      status: 'failed',
      summary: `备份 ${bundle.id} 恢复预演被拒绝（发现 ${issues.length} 项校验异常）`,
      details: { backupId: bundle.id, issues },
    });
    recordAuditLog(dbCtx, {
      action: 'restore.dry_run',
      category: 'restore',
      targetType: 'backup',
      targetId: bundle.id,
      summary: `备份 ${bundle.id} 恢复预演拒绝：完整性校验未通过`,
      status: 'failed',
      meta: { issueCount: issues.length },
    });
    return {
      backupId: bundle.id,
      ok: false,
      checkedAt: new Date().toISOString(),
      verification,
      requiredBytes,
      availableBytes: disk.freeBytes,
      enoughDiskSpace,
      restoredDbCounts: null,
      issues,
    };
  }

  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'moments-restore-dryrun-'));
  let restoredCounts: RestoreDryRunResultDTO['restoredDbCounts'] = null;
  try {
    const copied = await copyVerifiedBundleIntoDir(bundle.bundleDir, tempDir);
    // Open restored DB using full openDatabase (validates migrations + schema + FK + queries)
    const testDb = openDatabase(copied.dbPath);
    try {
      const ic = testDb.sqlite.pragma('integrity_check') as Array<{ integrity_check?: string }>;
      const fk = testDb.sqlite.pragma('foreign_key_check') as unknown[];
      if (ic.length !== 1 || ic[0]?.integrity_check !== 'ok') {
        issues.push('预演恢复后的 SQLite 数据库 integrity_check 失败。');
      }
      if (fk.length > 0) {
        issues.push(`预演恢复后的数据库外键检查发现 ${fk.length} 处异常。`);
      }

      restoredCounts = {
        assets: testDb.db.select().from(schema.mediaAssets).all().length,
        fileVersions: testDb.db.select().from(schema.mediaFileVersions).all().length,
        memories: testDb.db.select().from(schema.memories).all().length,
        audioTracks: testDb.db.select().from(schema.cinemaAudioTracks).all().length,
        tags: testDb.db.select().from(schema.tags).all().length,
        lifeStages: testDb.db.select().from(schema.lifeStages).all().length,
        cinemaConfigs: testDb.db.select().from(schema.memoryCinemaConfigs).all().length,
        trashSnapshots: testDb.db.select().from(schema.trashSnapshots).all().length,
      };
    } finally {
      testDb.close();
    }

    // Post-restore 3-way verification: restored DB references <-> actual files on disk (IA-01)
    const postCheck = await verifyRestoredArchiveConsistency(tempDir, copied.manifest);
    if (!postCheck.ok) {
      issues.push(...postCheck.issues);
    }
  } catch (err) {
    issues.push(err instanceof Error ? err.message : String(err));
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }

  const ok = issues.length === 0 && restoredCounts !== null;
  recordSystemRun(dbCtx, {
    kind: 'restore_drill',
    status: ok ? 'ok' : 'failed',
    summary: ok
      ? `备份 ${bundle.id} 独立临时目录恢复预演通过（${restoredCounts!.assets} 张照片 · ${restoredCounts!.memories} 组记忆 · ${restoredCounts!.audioTracks} 首音频）`
      : `备份 ${bundle.id} 恢复预演失败：${issues[0] ?? '未知错误'}`,
    details: { backupId: bundle.id, ok, restoredCounts, issues },
  });
  recordAuditLog(dbCtx, {
    action: 'restore.dry_run',
    category: 'restore',
    targetType: 'backup',
    targetId: bundle.id,
    summary: ok ? `完成备份 ${bundle.id} 独立目录恢复预演（校验通过）` : `备份 ${bundle.id} 恢复预演失败`,
    status: ok ? 'ok' : 'failed',
    meta: { ok, restoredCounts },
  });

  return {
    backupId: bundle.id,
    ok,
    checkedAt: new Date().toISOString(),
    verification,
    requiredBytes,
    availableBytes: disk.freeBytes,
    enoughDiskSpace,
    restoredDbCounts: restoredCounts,
    issues,
  };
}

export function validateIsolatedRestoreTarget(
  targetDir: string,
  config: ServerConfig,
  bundleDir?: string,
): string {
  // Reject UNC, Windows device paths, relative paths, control chars, symlinks, NTFS junctions & reparse points (IA-04)
  const { resolved, physical } = resolveVerifiedLocalPath(targetDir, 'INVALID_RESTORE_TARGET', '恢复目标');

  // Strictly forbid overwriting or nesting inside live formal archive roots (checked on real physical paths!)
  const liveProtectedRoots = [
    config.dataDir,
    config.vaultDir,
    path.dirname(config.dbPath),
    path.join(config.dataDir, 'staging'),
  ];
  for (const root of liveProtectedRoots) {
    const rootReal = resolveCanonicalPath(root);
    if (pathsOverlap(rootReal, physical) || pathsOverlap(root, resolved)) {
      throw new Error(
        'LIVE_ARCHIVE_PROTECTED: 禁止直接覆盖或嵌套写入当前运行中的正式档案目录，请指定完全独立的新目录。',
      );
    }
  }

  // Strictly forbid overlapping MOMENTS-Media original source directory or repoRoot (outside test mode)
  const sourceMedia = path.resolve(config.repoRoot, '..', 'MOMENTS-Media');
  const sourceMediaReal = resolveCanonicalPath(sourceMedia);
  if (pathsOverlap(sourceMediaReal, physical) || pathsOverlap(sourceMedia, resolved)) {
    throw new Error('UNSAFE_RESTORE_TARGET: 恢复目标不能与原始照片源目录（MOMENTS-Media）重叠。');
  }
  if (!config.allowInsideRepoForTest) {
    const repoReal = resolveCanonicalPath(config.repoRoot);
    if (pathsOverlap(repoReal, physical) || pathsOverlap(config.repoRoot, resolved)) {
      throw new Error('UNSAFE_RESTORE_TARGET: 恢复目标不能位于项目代码仓库目录内部。');
    }
  }

  if (bundleDir) {
    const bundleReal = resolveCanonicalPath(bundleDir);
    if (pathsOverlap(bundleReal, physical) || pathsOverlap(bundleDir, resolved)) {
      throw new Error('UNSAFE_RESTORE_TARGET: 恢复目标不能与源备份目录重叠。');
    }
  }

  if (fs.existsSync(resolved)) {
    const st = fs.lstatSync(resolved);
    if (!st.isDirectory()) {
      throw new Error('INVALID_RESTORE_TARGET: 目标路径已存在且不是目录。');
    }
    const entries = fs.readdirSync(resolved);
    if (entries.length > 0) {
      throw new Error(
        'TARGET_DIR_NOT_EMPTY: 目标恢复目录必须为空目录或尚未创建的新目录，防止误覆盖已有文件。',
      );
    }
  }

  return resolved;
}

export async function executeIsolatedRestore(
  dbCtx: DbContext,
  config: ServerConfig,
  input: { backupId: string; targetDir: string; simulateFailureMidRestore?: boolean },
): Promise<IsolatedRestoreResultDTO> {
  const opId = ulid();

  // 1. Synchronously validate target path & reserve in-process canonical target lock BEFORE any await (IA-03 & IA-04)
  const preValidatedTarget = validateIsolatedRestoreTarget(input.targetDir, config);
  const canonicalLockKey = acquireInProcessRestoreLock(resolveCanonicalPath(preValidatedTarget), opId);

  let lockFilePath: string | null = null;
  let acquiredFsLock = false;
  let stageDir: string | null = null;
  const publishedByThisOp: string[] = [];
  let resolvedBundleId = input.backupId;
  let resolvedTarget = preValidatedTarget;

  try {
    const bundle = await resolveBackupBundleById(dbCtx, config, input.backupId);
    resolvedBundleId = bundle.id;

    // Re-validate with bundleDir overlap check
    resolvedTarget = validateIsolatedRestoreTarget(input.targetDir, config, bundle.bundleDir);

    // 2. Mandatory pre-restore 3-way integrity verification — incomplete/partial/corrupt backups strictly rejected!
    const verification = await verifyBackupBundle(bundle.bundleDir, bundle.id);
    if (!verification.ok) {
      recordAuditLog(dbCtx, {
        action: 'restore.isolated',
        category: 'restore',
        targetType: 'backup',
        targetId: bundle.id,
        summary: `拒绝恢复不完整或损坏备份 ${bundle.id}：${verification.issues[0] ?? '完整性校验未通过'}`,
        status: 'failed',
        meta: { targetDir: resolvedTarget, issueCount: verification.issues.length },
      });
      throw new Error(
        `CORRUPT_BACKUP_REJECTED: 备份完整性校验未通过，已拒绝恢复（${verification.issues[0] ?? '校验失败'}）。`,
      );
    }

    // 3. Check free disk space & ensure parent directory exists safely
    const requiredBytes = Math.ceil((verification.totalByteSize + 4 * 1024 * 1024) * 1.2);
    const parentDir = path.dirname(resolvedTarget);
    await fsp.mkdir(parentDir, { recursive: true });

    // Re-verify real physical paths after parentDir creation (IA-04)
    validateIsolatedRestoreTarget(resolvedTarget, config, bundle.bundleDir);

    const disk = checkDiskSpace(parentDir, requiredBytes);
    if (!disk.ok) {
      throw new Error('INSUFFICIENT_DISK_SPACE: 目标磁盘可用空间不足，无法完成独立目录恢复。');
    }

    // 4. Acquire OS-level atomic exclusive lock file (`wx` = O_CREAT | O_EXCL) for cross-process exclusion (IA-03)
    lockFilePath = path.join(parentDir, `.${path.basename(resolvedTarget)}.moments-restore.lock`);
    let lockFd: number;
    try {
      lockFd = fs.openSync(lockFilePath, 'wx');
    } catch (lockErr) {
      const code = (lockErr as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST') {
        throw new Error(
          'TARGET_RESTORE_IN_PROGRESS: 目标目录正在执行另一项恢复任务（存在活动恢复锁），请勿并发写入同一恢复目录。',
          { cause: lockErr },
        );
      }
      throw lockErr;
    }
    // Ownership is registered IMMEDIATELY after exclusive creation succeeds (R2 / R1-01), so any
    // catchable failure while writing lock metadata still flows through the unified `finally` cleanup.
    acquiredFsLock = true;
    try {
      fs.writeFileSync(
        lockFd,
        JSON.stringify({
          opId,
          pid: process.pid,
          targetDir: resolvedTarget,
          startedAt: new Date().toISOString(),
        }),
        'utf-8',
      );
    } finally {
      try {
        fs.closeSync(lockFd);
      } catch {
        // descriptor already closed or invalid; ownership cleanup still handled in outer finally
      }
    }

    // Re-check target emptiness AFTER acquiring both in-process and filesystem locks
    const targetPreExisted = fs.existsSync(resolvedTarget);
    if (targetPreExisted) {
      const st = fs.lstatSync(resolvedTarget);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error('REPARSE_POINT_REJECTED: 目标路径异常或包含符号链接/目录联接。');
      }
      if (fs.readdirSync(resolvedTarget).length > 0) {
        throw new Error(
          'TARGET_DIR_NOT_EMPTY: 目标恢复目录必须为空目录或尚未创建的新目录，防止误覆盖已有文件。',
        );
      }
    }

    // 5. Create operation-scoped isolated staging directory (NEVER write directly into target before verification!)
    stageDir = path.join(parentDir, `.moments-restore-stage-${opId}`);
    fs.mkdirSync(stageDir, { recursive: false });

    const copied = await copyVerifiedBundleIntoDir(bundle.bundleDir, stageDir, {
      simulateFailureMidRestore: input.simulateFailureMidRestore,
    });

    // Post-restore DB schema/integrity/FK check inside staging
    const testDb = openDatabase(copied.dbPath);
    try {
      const ic = testDb.sqlite.pragma('integrity_check') as Array<{ integrity_check?: string }>;
      const fk = testDb.sqlite.pragma('foreign_key_check') as unknown[];
      if (ic.length !== 1 || ic[0]?.integrity_check !== 'ok' || fk.length > 0) {
        throw new Error('RESTORE_DB_INTEGRITY_FAILED: 恢复后的数据库完整性检查未通过。');
      }
    } finally {
      testDb.close();
    }

    // Post-restore 3-way consistency verification: restored DB references <-> actual files on disk (IA-01)
    const postVerify = await verifyRestoredArchiveConsistency(stageDir, copied.manifest);
    if (!postVerify.ok) {
      throw new Error(
        `RESTORE_VERIFICATION_FAILED: 恢复后目标数据库与落盘媒体核对未通过（${postVerify.issues[0] ?? '未知错误'}）。`,
      );
    }

    // 6. Publish verified staging directory into targetDir (never overwriting existing non-empty directory!)
    // Re-run the unified protected-root boundary check immediately before publish (R2 / R1-02).
    validateIsolatedRestoreTarget(resolvedTarget, config, bundle.bundleDir);
    if (!fs.existsSync(resolvedTarget)) {
      await fsp.rename(stageDir, resolvedTarget);
      stageDir = null; // Ownership transferred atomically to resolvedTarget
    } else {
      const st = fs.lstatSync(resolvedTarget);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error('REPARSE_POINT_REJECTED: 目标目录在发布前被替换为非法路径。');
      }
      if (fs.readdirSync(resolvedTarget).length > 0) {
        throw new Error('TARGET_DIR_NOT_EMPTY: 目标恢复目录在发布前已非空，已中止写入并保留现有内容。');
      }
      const entries = await fsp.readdir(stageDir);
      for (const name of entries) {
        const srcEntry = path.join(stageDir, name);
        const dstEntry = path.join(resolvedTarget, name);
        await fsp.rename(srcEntry, dstEntry);
        publishedByThisOp.push(dstEntry);
      }
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
      stageDir = null;
    }

    const finalDbPath = path.join(resolvedTarget, 'db', 'moments.db');

    recordAuditLog(dbCtx, {
      action: 'restore.isolated',
      category: 'restore',
      targetType: 'backup',
      targetId: bundle.id,
      summary: `已将备份 ${bundle.id} 完整恢复至独立目录 ${resolvedTarget}`,
      status: 'ok',
      meta: {
        opId,
        targetDir: resolvedTarget,
        verifiedPhotoFiles: postVerify.verifiedPhotoFiles,
        verifiedAudioFiles: postVerify.verifiedAudioFiles,
        totalBytesWritten: copied.totalBytesWritten,
      },
    });

    return {
      backupId: bundle.id,
      ok: true,
      targetDir: resolvedTarget,
      restoredAt: new Date().toISOString(),
      dbPath: finalDbPath,
      verifiedPhotoFiles: postVerify.verifiedPhotoFiles,
      verifiedAudioFiles: postVerify.verifiedAudioFiles,
      totalBytesWritten: copied.totalBytesWritten,
      derivativeNote:
        '恢复完成后，可在指向该目录启动服务后通过「档案健康 -> 重建缺失派生图」无损生成 WebP 派生缓存。',
      nextStepHint: `如需启用此恢复副本：先停止当前服务，将环境变量 MOMENTS_DATA_DIR="${resolvedTarget}" 启动验收无误后，再决定是否离线归档旧目录。`,
    };
  } catch (err) {
    // Strictly operation-scoped rollback: ONLY clean staging dir & entries published by THIS opId!
    // NEVER touch resolvedTarget if it belongs to another task or failed pre-validation.
    if (stageDir) {
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
    for (const createdEntry of publishedByThisOp) {
      await fsp.rm(createdEntry, { recursive: true, force: true }).catch(() => {});
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('CORRUPT_BACKUP_REJECTED')) {
      recordAuditLog(dbCtx, {
        action: 'restore.isolated',
        category: 'restore',
        targetType: 'backup',
        targetId: resolvedBundleId,
        summary: `独立目录恢复中止并已安全清理本次暂存：${msg.slice(0, 120)}`,
        status: 'failed',
        meta: { opId, targetDir: resolvedTarget },
      });
    }
    throw err;
  } finally {
    if (acquiredFsLock && lockFilePath) {
      // Only remove the lock this operation created: an empty/partial file means our own metadata
      // write failed; a parsable file must carry our opId. Never delete another task's lock.
      let ownedByThisOp = true;
      try {
        const raw = await fsp.readFile(lockFilePath, 'utf-8');
        if (raw.trim()) {
          try {
            const parsed: unknown = JSON.parse(raw);
            ownedByThisOp =
              parsed !== null &&
              typeof parsed === 'object' &&
              (parsed as { opId?: string }).opId === opId;
          } catch {
            ownedByThisOp = true; // partial metadata written by this op's failed write
          }
        }
      } catch {
        ownedByThisOp = false; // already gone or unreadable
      }
      if (ownedByThisOp) {
        await fsp.unlink(lockFilePath).catch(() => {});
      }
    }
    if (activeRestoreTargets.get(canonicalLockKey) === opId) {
      activeRestoreTargets.delete(canonicalLockKey);
    }
  }
}

/* ----------------------------------------------------- Track D: Storage & Health */

export async function getStorageOverview(
  dbCtx: DbContext,
  storage: StorageDriver,
  config: ServerConfig,
): Promise<StorageOverviewDTO> {
  const assets = dbCtx.db.select().from(schema.mediaAssets).all();
  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const memories = dbCtx.db.select().from(schema.memories).all();
  const tracks = dbCtx.db.select().from(schema.cinemaAudioTracks).all();

  const trashedAssetIds = new Set(assets.filter((a) => Boolean(a.deletedAt)).map((a) => a.id));
  const origByteSize = versions.reduce((s, v) => s + v.byteSize, 0);
  const trashAssetBytes = versions
    .filter((v) => trashedAssetIds.has(v.assetId))
    .reduce((s, v) => s + v.byteSize, 0);
  const audioByteSize = tracks.reduce((s, t) => s + t.byteSize, 0);
  const trashAudioBytes = tracks.filter((t) => Boolean(t.deletedAt)).reduce((s, t) => s + t.byteSize, 0);

  const derivFiles = await walkDirStats(path.join(storage.rootDir, 'derivatives'));
  const derivByteSize = derivFiles.reduce((s, f) => s + f.byteSize, 0);

  const dbByteSize = fs.existsSync(config.dbPath) ? fs.statSync(config.dbPath).size : 0;
  const walPath = `${config.dbPath}-wal`;
  const shmPath = `${config.dbPath}-shm`;
  const walByteSize =
    (fs.existsSync(walPath) ? fs.statSync(walPath).size : 0) +
    (fs.existsSync(shmPath) ? fs.statSync(shmPath).size : 0);

  const bundles = await discoverBackupBundles(dbCtx, config);
  let backupsByteSize = 0;
  let lastSuccessfulBackupAt: string | null = null;
  for (const b of bundles) {
    const files = await walkDirStats(b.bundleDir);
    backupsByteSize += files.reduce((s, f) => s + f.byteSize, 0);
    if (!lastSuccessfulBackupAt) {
      const sum = await summarizeBackupBundle(b.bundleDir, b.id);
      if (sum.integrityStatus === 'verified') {
        lastSuccessfulBackupAt = sum.createdAt;
      }
    }
  }

  let freeBytes: number | null;
  let totalBytes: number | null = null;
  try {
    const stat = fs.statfsSync(config.dataDir);
    freeBytes = Number(stat.bavail) * Number(stat.bsize);
    totalBytes = Number(stat.blocks) * Number(stat.bsize);
  } catch {
    freeBytes = checkDiskSpace(config.dataDir, 0).freeBytes;
  }

  const [lastCheck] = dbCtx.db
    .select()
    .from(schema.studioSystemRecords)
    .where(eq(schema.studioSystemRecords.kind, 'health_check'))
    .orderBy(desc(schema.studioSystemRecords.createdAt))
    .all();

  const trashedMemCount = memories.filter((m) => Boolean(m.deletedAt)).length;
  const trashedAudioCount = tracks.filter((t) => Boolean(t.deletedAt)).length;

  return {
    originals: {
      count: assets.filter((a) => !a.deletedAt).length,
      versionCount: versions.length,
      byteSize: origByteSize,
    },
    audio: {
      count: tracks.filter((t) => !t.deletedAt).length,
      byteSize: audioByteSize,
    },
    derivatives: {
      fileCount: derivFiles.length,
      byteSize: derivByteSize,
    },
    database: {
      byteSize: dbByteSize,
      walByteSize,
    },
    backups: {
      count: bundles.length,
      byteSize: backupsByteSize,
    },
    trash: {
      itemCount: trashedAssetIds.size + trashedMemCount + trashedAudioCount,
      assetCount: trashedAssetIds.size,
      memoryCount: trashedMemCount,
      audioCount: trashedAudioCount,
      byteSize: trashAssetBytes + trashAudioBytes,
    },
    disk: { freeBytes, totalBytes },
    lastSuccessfulBackupAt,
    lastIntegrityCheck: lastCheck
      ? {
          checkedAt: lastCheck.createdAt,
          status: lastCheck.status as 'ok' | 'warning' | 'failed',
          summary: lastCheck.summary,
        }
      : null,
  };
}

/**
 * Strictly READ-ONLY archive integrity audit (Track D):
 * Separates inspection from repair — never deletes orphan files or alters originals or DB hash rows.
 * Explicitly distinguishes missing historical audio SHA-256 baselines from actual file corruption.
 */
export async function runArchiveIntegrityCheck(
  dbCtx: DbContext,
  storage: StorageDriver,
  config: ServerConfig,
): Promise<IntegrityCheckResultDTO> {
  const checkedAt = new Date().toISOString();

  // 1. SQLite integrity + foreign key check
  const ic = dbCtx.sqlite.pragma('integrity_check') as Array<{ integrity_check?: string }>;
  const dbIntegrityOk = ic.length === 1 && ic[0]?.integrity_check === 'ok';
  const fk = dbCtx.sqlite.pragma('foreign_key_check') as unknown[];
  const dbForeignKeyOk = fk.length === 0;

  // 2. Original photo SHA-256 verification
  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const referencedKeys = new Set<string>();
  const missingOriginals: IntegrityCheckResultDTO['missingOriginals'] = [];
  const corruptOriginals: IntegrityCheckResultDTO['corruptOriginals'] = [];
  let originalsValid = 0;

  for (const v of versions) {
    referencedKeys.add(v.storageKey.replace(/\\/g, '/'));
    if (!(await storage.exists(v.storageKey))) {
      missingOriginals.push({ assetId: v.assetId, versionId: v.id, storageKey: v.storageKey });
      continue;
    }
    const h = await sha256File(storage.resolveSafePath(v.storageKey));
    if (h.sha256 === v.sha256 && h.byteSize === v.byteSize) {
      originalsValid++;
    } else {
      corruptOriginals.push({
        assetId: v.assetId,
        versionId: v.id,
        storageKey: v.storageKey,
        expected: v.sha256,
        actual: h.sha256,
      });
    }
  }

  // 3. Private audio integrity verification (distinguishing missing historical sha256 baseline vs corruption)
  const tracks = dbCtx.db.select().from(schema.cinemaAudioTracks).all();
  const missingAudio: IntegrityCheckResultDTO['missingAudio'] = [];
  const corruptAudio: IntegrityCheckResultDTO['corruptAudio'] = [];
  const audioMissingSha256Baseline: NonNullable<IntegrityCheckResultDTO['audioMissingSha256Baseline']> = [];
  let audioValid = 0;

  for (const tr of tracks) {
    referencedKeys.add(tr.storageKey.replace(/\\/g, '/'));
    if (!(await storage.exists(tr.storageKey))) {
      missingAudio.push({ trackId: tr.id, title: tr.title, storageKey: tr.storageKey });
      continue;
    }
    const h = await sha256File(storage.resolveSafePath(tr.storageKey));
    if (h.byteSize !== tr.byteSize || (tr.sha256 && h.sha256 !== tr.sha256)) {
      corruptAudio.push({ trackId: tr.id, title: tr.title, storageKey: tr.storageKey });
    } else {
      audioValid++;
      if (!tr.sha256) {
        audioMissingSha256Baseline.push({
          trackId: tr.id,
          title: tr.title,
          storageKey: tr.storageKey,
        });
      }
    }
  }

  // 4. Add referenced derivative keys + detect missing derivatives
  const variants = dbCtx.db.select().from(schema.mediaVariants).all();
  for (const v of variants) {
    referencedKeys.add(v.storageKey.replace(/\\/g, '/'));
  }

  const activeAssets = dbCtx.db
    .select()
    .from(schema.mediaAssets)
    .all()
    .filter((a) => !a.deletedAt);
  const currentFilenameByAsset = new Map<string, string>();
  for (const v of versions) {
    if (v.isCurrent === 1) currentFilenameByAsset.set(v.assetId, v.originalFilename);
  }

  const missingDerivativeAssets: IntegrityCheckResultDTO['missingDerivativeAssets'] = [];
  for (const a of activeAssets) {
    const missingPurposes = await findMissingDerivativesForAsset(dbCtx, storage, a.id);
    if (missingPurposes.length > 0) {
      missingDerivativeAssets.push({
        assetId: a.id,
        filename: currentFilenameByAsset.get(a.id) ?? null,
        missingPurposes,
      });
    }
  }

  // 5. Database logical reference check
  const brokenDbReferences: string[] = [];
  const allMemories = dbCtx.db.select().from(schema.memories).all();
  const activeMemIds = new Set(allMemories.filter((m) => !m.deletedAt).map((m) => m.id));
  const activeMemSlugs = new Set(allMemories.filter((m) => !m.deletedAt).map((m) => m.slug));
  const activeAssetIds = new Set(activeAssets.map((a) => a.id));
  const activeTrackIds = new Set(tracks.filter((t) => !t.deletedAt).map((t) => t.id));

  for (const m of allMemories) {
    if (m.deletedAt) continue;
    if (m.coverAssetId && !activeAssetIds.has(m.coverAssetId)) {
      brokenDbReferences.push(`记忆「${m.title}」的封面指向非活跃照片 (${m.coverAssetId})`);
    }
  }

  const homeCfg = getHomeCurationConfig(dbCtx);
  for (const s of homeCfg.scenes) {
    if (!activeMemIds.has(s.memoryId) && !activeMemSlugs.has(s.memoryId)) {
      brokenDbReferences.push(`首页策展场景引用了已删除或不存在的记忆 (${s.memoryId})，前台已自动降级`);
    }
    if (s.coverAssetId && !activeAssetIds.has(s.coverAssetId)) {
      brokenDbReferences.push(`首页策展场景主视觉照片 (${s.coverAssetId}) 当前非活跃，前台已自动降级`);
    }
  }

  const cinemaConfigs = dbCtx.db.select().from(schema.memoryCinemaConfigs).all();
  for (const c of cinemaConfigs) {
    if (!activeMemIds.has(c.memoryId)) continue;
    if (
      c.musicTrackId &&
      c.musicTrackId !== 'none' &&
      !c.musicTrackId.startsWith('builtin-') &&
      !activeTrackIds.has(c.musicTrackId)
    ) {
      brokenDbReferences.push(
        `影片配置 (${c.presetKey}) 显式引用的音频 (${c.musicTrackId}) 不在活跃音乐库，放映时将自动回退备用音轨`,
      );
    }
  }

  // 6. Unreferenced (orphan) files scan — REPORT ONLY, NEVER AUTO-DELETE!
  const unreferencedFiles: IntegrityCheckResultDTO['unreferencedFiles'] = [];
  for (const area of ['originals', 'audio', 'derivatives'] as const) {
    const areaFiles = await walkDirStats(path.join(storage.rootDir, area));
    for (const f of areaFiles) {
      const key = `${area}/${f.relativePath}`;
      if (!referencedKeys.has(key)) {
        unreferencedFiles.push({ area, relativePath: key, byteSize: f.byteSize });
      }
    }
  }

  // 7. Backup manifest consistency check (latest 5 bundles)
  const bundles = (await discoverBackupBundles(dbCtx, config)).slice(0, 5);
  const backupChecks: IntegrityCheckResultDTO['backupChecks'] = [];
  for (const b of bundles) {
    const v = await verifyBackupBundle(b.bundleDir, b.id);
    backupChecks.push({ backupId: b.id, ok: v.ok, issueCount: v.issues.length });
  }

  const hasCriticalFailure =
    !dbIntegrityOk ||
    !dbForeignKeyOk ||
    missingOriginals.length > 0 ||
    corruptOriginals.length > 0 ||
    missingAudio.length > 0 ||
    corruptAudio.length > 0;
  const hasWarnings =
    audioMissingSha256Baseline.length > 0 ||
    missingDerivativeAssets.length > 0 ||
    unreferencedFiles.length > 0 ||
    brokenDbReferences.length > 0 ||
    backupChecks.some((b) => !b.ok);

  const status: IntegrityCheckResultDTO['status'] = hasCriticalFailure
    ? 'failed'
    : hasWarnings
      ? 'warning'
      : 'ok';

  const baselineNote =
    audioMissingSha256Baseline.length > 0
      ? `；${audioMissingSha256Baseline.length} 首历史音频缺少数据库 SHA-256 基线（文件字节数一致，非损坏）`
      : '';

  const summary =
    status === 'ok'
      ? `完整性检查全部通过：数据库健康，${originalsValid}/${versions.length} 份原照与 ${audioValid}/${tracks.length} 首音频 SHA-256 均无损`
      : status === 'warning'
        ? `核心原件无损坏（${originalsValid}/${versions.length} 原照 · ${audioValid}/${tracks.length} 音频），发现 ${missingDerivativeAssets.length} 项缺失派生图、${unreferencedFiles.length} 个未引用文件、${brokenDbReferences.length} 条引用提示${baselineNote}`
        : `检测到严重完整性异常：缺失原照 ${missingOriginals.length}、损坏原照 ${corruptOriginals.length}、缺失/损坏音频 ${missingAudio.length + corruptAudio.length}`;

  recordSystemRun(dbCtx, {
    kind: 'health_check',
    status,
    summary,
    details: {
      dbIntegrityOk,
      dbForeignKeyOk,
      originalsChecked: versions.length,
      originalsValid,
      audioChecked: tracks.length,
      audioValid,
      audioMissingSha256Baseline: audioMissingSha256Baseline.length,
      missingDerivatives: missingDerivativeAssets.length,
      unreferencedCount: unreferencedFiles.length,
    },
  });

  recordAuditLog(dbCtx, {
    action: 'health.check',
    category: 'health',
    targetType: 'system',
    targetId: null,
    summary,
    status,
    meta: {
      originalsValid,
      originalsChecked: versions.length,
      audioValid,
      audioChecked: tracks.length,
      audioMissingSha256Baseline: audioMissingSha256Baseline.length,
      missingDerivatives: missingDerivativeAssets.length,
      unreferencedCount: unreferencedFiles.length,
    },
  });

  return {
    checkedAt,
    status,
    summary,
    dbIntegrityOk,
    dbForeignKeyOk,
    originalsChecked: versions.length,
    originalsValid,
    missingOriginals,
    corruptOriginals,
    audioChecked: tracks.length,
    audioValid,
    missingAudio,
    corruptAudio,
    audioMissingSha256Baseline,
    brokenDbReferences,
    unreferencedFiles,
    missingDerivativeAssets,
    backupChecks,
  };
}

/**
 * Controlled derivative rebuild (Track D):
 * Strictly regenerates WebP derivatives from read-only originals — never alters originals.
 */
export async function rebuildStudioDerivatives(
  dbCtx: DbContext,
  storage: StorageDriver,
  assetIds?: string[],
): Promise<DerivativeRebuildResultDTO> {
  const targetIds: string[] = [];
  if (assetIds && assetIds.length > 0) {
    targetIds.push(...new Set(assetIds));
  } else {
    const active = dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .all()
      .filter((a) => !a.deletedAt);
    for (const a of active) {
      const missing = await findMissingDerivativesForAsset(dbCtx, storage, a.id);
      if (missing.length > 0) targetIds.push(a.id);
    }
  }

  const items: DerivativeRebuildResultDTO['items'] = [];
  let rebuiltCount = 0;
  let failedCount = 0;

  for (const id of targetIds) {
    try {
      const res = await rebuildAssetDerivatives(dbCtx, storage, id);
      if (res.rebuilt) rebuiltCount++;
      items.push({ assetId: id, ok: true, variantCount: res.variantCount });
    } catch (err) {
      failedCount++;
      items.push({
        assetId: id,
        ok: false,
        variantCount: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  recordAuditLog(dbCtx, {
    action: 'health.rebuild_derivatives',
    category: 'health',
    targetType: 'system',
    targetId: null,
    summary:
      targetIds.length === 0
        ? '派生图检查无缺失，无需重建'
        : `受控重建派生图完成：成功 ${rebuiltCount} 张，失败 ${failedCount} 张（原件未修改）`,
    status: failedCount > 0 ? 'warning' : 'ok',
    meta: { requestedCount: targetIds.length, rebuiltCount, failedCount },
  });

  return {
    requestedCount: targetIds.length,
    rebuiltCount,
    failedCount,
    items,
  };
}
