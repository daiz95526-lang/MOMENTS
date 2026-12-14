import fs from 'node:fs';
import path from 'node:path';

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  vaultDir: string;
  originalsDir: string;
  derivativesDir: string;
  audioDir: string;
  trashDir: string;
  backupsDir: string;
  minFreeBytes: number;
  sessionTtlHours: number;
  cookieSecure: boolean;
  privateDeployment: boolean;
  repoRoot: string;
  allowInsideRepoForTest: boolean;
}

export const DEFAULT_MIN_FREE_BYTES = 256 * 1024 * 1024; // 256 MB safety floor

export function resolveRepoRoot(): string {
  return path.resolve(process.cwd());
}

export function resolveDefaultDataDir(repoRoot = resolveRepoRoot()): string {
  // D-03: Default sibling directory MOMENTS-Data outside the git repository
  return path.resolve(repoRoot, '..', 'MOMENTS-Data');
}

export function isSubPath(parent: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel.split(/[\\/]+/)[0] !== '..';
}

export interface DataDirCheckResult {
  ok: boolean;
  dataDir: string;
  freeBytes: number | null;
  reason?: string;
}

/**
 * Validates directory isolation & available disk space before creating or initializing
 * a data directory (Decision D-03 & Constraint E).
 */
export function validateDataDirectory(
  dataDir: string,
  options: {
    repoRoot?: string;
    forbiddenPaths?: string[];
    minFreeBytes?: number;
    allowInsideRepo?: boolean;
  } = {},
): DataDirCheckResult {
  const resolved = path.resolve(dataDir);
  const repoRoot = path.resolve(options.repoRoot ?? resolveRepoRoot());
  const minFreeBytes = options.minFreeBytes ?? DEFAULT_MIN_FREE_BYTES;

  if (!options.allowInsideRepo && isSubPath(repoRoot, resolved)) {
    return {
      ok: false,
      dataDir: resolved,
      freeBytes: null,
      reason: `DATA_DIR_INSIDE_REPO: 数据目录 (${resolved}) 不得位于 Git 仓库 (${repoRoot}) 内部`,
    };
  }

  const forbidden = [path.resolve(repoRoot, '..', 'MOMENTS-Media'), ...(options.forbiddenPaths ?? [])];
  for (const rawForbidden of forbidden) {
    const f = path.resolve(rawForbidden);
    if (isSubPath(f, resolved) || isSubPath(resolved, f)) {
      return {
        ok: false,
        dataDir: resolved,
        freeBytes: null,
        reason: `DATA_DIR_OVERLAPS_FORBIDDEN: 数据目录 (${resolved}) 不得与受保护源目录 (${f}) 重叠`,
      };
    }
  }

  // Walk up to the nearest existing ancestor to inspect filesystem free space
  let probe = resolved;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  let freeBytes: number | null;
  try {
    const stats = fs.statfsSync(probe);
    freeBytes = Number(stats.bavail) * Number(stats.bsize);
  } catch {
    freeBytes = null;
  }

  if (freeBytes !== null && freeBytes < minFreeBytes) {
    return {
      ok: false,
      dataDir: resolved,
      freeBytes,
      reason: `INSUFFICIENT_DISK_SPACE: 可用磁盘空间 (${Math.round(freeBytes / (1024 * 1024))} MB) 低于最低安全阈值 (${Math.round(minFreeBytes / (1024 * 1024))} MB)`,
    };
  }

  return { ok: true, dataDir: resolved, freeBytes };
}

export function loadServerConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const repoRoot = overrides.repoRoot ?? resolveRepoRoot();
  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.MOMENTS_DATA_DIR ?? resolveDefaultDataDir(repoRoot),
  );
  const vaultDir = path.join(dataDir, 'vault');
  return {
    // Constraint B: default localhost-only bind
    host: overrides.host ?? process.env.MOMENTS_HOST ?? '127.0.0.1',
    port: overrides.port ?? Number(process.env.MOMENTS_PORT ?? 3001),
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'db', 'moments.db'),
    vaultDir,
    originalsDir: path.join(vaultDir, 'originals'),
    derivativesDir: path.join(vaultDir, 'derivatives'),
    audioDir: path.join(vaultDir, 'audio'),
    trashDir: path.join(vaultDir, 'trash'),
    backupsDir: path.join(dataDir, 'backups'),
    minFreeBytes:
      overrides.minFreeBytes ?? Number(process.env.MOMENTS_MIN_FREE_BYTES ?? DEFAULT_MIN_FREE_BYTES),
    sessionTtlHours: overrides.sessionTtlHours ?? Number(process.env.MOMENTS_SESSION_TTL_HOURS ?? 24 * 14),
    cookieSecure: overrides.cookieSecure ?? process.env.MOMENTS_COOKIE_SECURE === 'true',
    privateDeployment: overrides.privateDeployment ?? process.env.MOMENTS_PRIVATE_DEPLOYMENT === 'true',
    repoRoot,
    allowInsideRepoForTest: overrides.allowInsideRepoForTest ?? process.env.MOMENTS_ALLOW_TEST_DIR === 'true',
  };
}

export function ensureDataLayout(config: ServerConfig): DataDirCheckResult {
  const check = validateDataDirectory(config.dataDir, {
    repoRoot: config.repoRoot,
    minFreeBytes: config.minFreeBytes,
    allowInsideRepo: config.allowInsideRepoForTest,
  });
  if (!check.ok) {
    throw new Error(check.reason);
  }
  for (const dir of [
    config.dataDir,
    path.dirname(config.dbPath),
    config.vaultDir,
    config.originalsDir,
    config.derivativesDir,
    config.audioDir,
    config.trashDir,
    config.backupsDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return check;
}
