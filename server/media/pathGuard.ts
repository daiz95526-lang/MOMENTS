import fs from 'node:fs';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';

const WIN_RESERVED_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) < 32) return true;
  }
  return false;
}

/**
 * Normalizes a resolved filesystem path for containment / equality comparisons.
 * On Windows, filesystem paths and drive letters are case-insensitive.
 */
export function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  if (!IS_WIN) return resolved;
  const lowered = resolved.toLowerCase();
  const root = path.parse(lowered).root;
  if (lowered.length > root.length && (lowered.endsWith('\\') || lowered.endsWith('/'))) {
    return lowered.slice(0, -1);
  }
  return lowered;
}

/**
 * Case-aware physical containment check: returns true if `candidate` is equal to or inside `parent`.
 * Uses whole path segments: only a first segment of exactly `..` denotes a parent traversal, so
 * ordinary entries such as `..photos` / `..backup` are correctly treated as descendants (R2 / R1-02).
 * A cross-drive result (absolute relative path) is never contained.
 */
export function isPhysicalSubPath(parentDir: string, candidateDir: string): boolean {
  const parent = normalizePathForCompare(parentDir);
  const candidate = normalizePathForCompare(candidateDir);
  const rel = path.relative(parent, candidate);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  const firstSegment = rel.split(/[\\/]+/)[0];
  return firstSegment !== '..';
}

export function pathsOverlap(a: string, b: string): boolean {
  return isPhysicalSubPath(a, b) || isPhysicalSubPath(b, a);
}

/**
 * Resolves the canonical physical path of an existing path or its deepest existing ancestor
 * (re-appending non-existent tail segments). Never throws on missing leaf directories.
 */
export function resolveCanonicalPath(p: string): string {
  const resolved = path.resolve(p);
  const tail: string[] = [];
  let cur = resolved;

  while (true) {
    try {
      const real = fs.realpathSync.native(cur);
      return tail.length > 0 ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) {
        return resolved;
      }
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * Strict syntax validation for local absolute directory paths BEFORE any filesystem access.
 * Rejects UNC shares (`\\host\share`), Windows device paths (`\\?\`, `\\.\`),
 * relative or drive-relative paths, control chars / NUL bytes, and reserved DOS device names.
 */
export function assertSafeLocalAbsolutePath(rawPath: string, errorCode: string, label: string): string {
  const raw = rawPath.trim();
  if (!raw || hasControlChars(raw)) {
    throw new Error(`${errorCode}: ${label}路径无效或包含非法控制字符。`);
  }

  // Reject Windows device paths (`\\?\...`, `\\.\...`) and UNC network paths (`\\server\share`, `//server/share`)
  if (/^(\\\\|\/\/)[?.][\\/]/.test(raw)) {
    throw new Error(`${errorCode}: 禁止使用 Windows 设备路径（${raw}）。`);
  }
  if (raw.startsWith('\\\\') || raw.startsWith('//')) {
    throw new Error(`${errorCode}: 禁止使用网络共享路径（UNC），请指定本机独立目录。`);
  }

  if (IS_WIN) {
    // Must be a full drive-letter absolute path like C:\... or D:/... (rejects root-relative `\foo` or drive-relative `C:foo`)
    if (!/^[a-zA-Z]:[\\/]/.test(raw)) {
      throw new Error(`${errorCode}: ${label}必须是本机盘符绝对路径（例如 D:\\MOMENTS-Backups）。`);
    }
  } else if (!path.isAbsolute(raw)) {
    throw new Error(`${errorCode}: ${label}必须是本机绝对路径。`);
  }

  // Check raw segments for reserved Windows device names & alternate data streams (`:`)
  const withoutDrive = IS_WIN ? raw.slice(2) : raw;
  const rawSegments = withoutDrive.split(/[\\/]+/).filter(Boolean);
  for (const seg of rawSegments) {
    if (IS_WIN && (WIN_RESERVED_DEVICE_RE.test(seg) || seg.includes(':'))) {
      throw new Error(`${errorCode}: 路径包含非法系统保留名称或数据流语法（${seg}）。`);
    }
  }

  return path.resolve(raw);
}

/**
 * Walks every existing component of `resolved` from filesystem root down to the deepest existing node
 * and rejects any symbolic link, NTFS directory junction, or reparse/mount point redirect.
 * Returns both the normalized lexical path and the verified physical path.
 */
export function resolveVerifiedLocalPath(
  rawPath: string,
  errorCode: string,
  label: string,
): { resolved: string; physical: string } {
  const resolved = assertSafeLocalAbsolutePath(rawPath, errorCode, label);
  const parsed = path.parse(resolved);
  const root = parsed.root;
  const relFromRoot = resolved.slice(root.length);
  const segments = relFromRoot.split(/[\\/]+/).filter(Boolean);

  let cur = root;
  let prevReal: string | null;
  try {
    prevReal = fs.realpathSync.native(root);
  } catch {
    prevReal = root;
  }

  const remainingSegments: string[] = [];
  let hitMissing = false;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (hitMissing) {
      remainingSegments.push(seg);
      continue;
    }

    const next = path.join(cur, seg);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(next);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        hitMissing = true;
        remainingSegments.push(seg);
        continue;
      }
      throw new Error(
        `${errorCode}: 无法访问${label}路径组件 (${next})：${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    if (lst.isSymbolicLink()) {
      throw new Error(
        `REPARSE_POINT_REJECTED: 检测到符号链接或目录联接（${next}），出于档案隔离安全已拒绝。`,
      );
    }

    // Also verify realpath parent continuity to catch Windows NTFS junctions / mount points
    // even when a platform/filesystem reports them via reparse tags rather than isSymbolicLink().
    let nextReal: string;
    try {
      nextReal = fs.realpathSync.native(next);
    } catch (err) {
      throw new Error(
        `REPARSE_POINT_REJECTED: 无法解析${label}的真实物理路径 (${next})：${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    if (prevReal !== null) {
      const nextRealParent = path.dirname(nextReal);
      if (normalizePathForCompare(nextRealParent) !== normalizePathForCompare(prevReal)) {
        throw new Error(
          `REPARSE_POINT_REJECTED: 路径组件（${next}）指向重定向物理位置（${nextReal}），已拒绝潜在的联接或挂载点绕过。`,
        );
      }
    }

    cur = next;
    prevReal = nextReal;
  }

  const physical =
    remainingSegments.length > 0 && prevReal
      ? path.join(prevReal, ...remainingSegments)
      : (prevReal ?? resolved);

  return { resolved, physical };
}

/**
 * Resolves a relative path strictly inside `rootDir` while rejecting traversal, absolute paths,
 * symbolic links, NTFS junctions, and any physical realpath escape outside `rootDir`.
 */
export function resolveSafeFileWithinRoot(
  rootDir: string,
  relativePath: string,
  errorCode = 'UNSAFE_RELATIVE_PATH',
): string {
  if (!relativePath || hasControlChars(relativePath)) {
    throw new Error(`${errorCode}: 非法相对路径`);
  }
  const cleaned = relativePath.replace(/\\/g, '/');
  if (
    cleaned.startsWith('/') ||
    cleaned.includes('..') ||
    /^[a-zA-Z]:/.test(cleaned) ||
    cleaned.startsWith('//')
  ) {
    throw new Error(`${errorCode}: ${relativePath}`);
  }
  const segments = cleaned.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..' || (IS_WIN && WIN_RESERVED_DEVICE_RE.test(s)))) {
    throw new Error(`${errorCode}: ${relativePath}`);
  }

  const rootResolved = path.resolve(rootDir);
  const rootReal = resolveCanonicalPath(rootResolved);
  const full = path.resolve(rootResolved, ...segments);

  if (!isPhysicalSubPath(rootResolved, full)) {
    throw new Error(`${errorCode}: ${relativePath}`);
  }

  // Walk each existing segment under rootDir to reject symlinks/junctions
  let cur = rootResolved;
  let prevReal = rootReal;
  for (const seg of segments) {
    const next = path.join(cur, seg);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(next);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        // File/subdir does not exist yet — lexical containment already checked above
        return full;
      }
      throw new Error(`${errorCode}: ${relativePath}`, { cause: err });
    }

    if (lst.isSymbolicLink()) {
      throw new Error(`REPARSE_POINT_REJECTED: 禁止通过符号链接或目录联接访问路径（${relativePath}）。`);
    }
    const nextReal = fs.realpathSync.native(next);
    if (
      normalizePathForCompare(path.dirname(nextReal)) !== normalizePathForCompare(prevReal) ||
      !isPhysicalSubPath(rootReal, nextReal)
    ) {
      throw new Error(`REPARSE_POINT_REJECTED: 路径物理位置逃逸允许根目录（${relativePath}）。`);
    }
    cur = next;
    prevReal = nextReal;
  }

  return full;
}
