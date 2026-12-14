import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ulid } from 'ulid';

export interface StoredObjectMeta {
  key: string;
  byteSize: number;
  mtimeMs: number;
}

export interface CopyArchiveResult {
  key: string;
  sha256: string;
  byteSize: number;
  verified: boolean;
}

export interface StorageDriver {
  readonly rootDir: string;
  resolveSafePath(key: string): string;
  putBuffer(key: string, data: Buffer): Promise<{ key: string; byteSize: number; sha256: string }>;
  putFileCopy(sourcePath: string, key: string): Promise<CopyArchiveResult>;
  readBuffer(key: string): Promise<Buffer>;
  getStream(key: string, range?: { start?: number; end?: number }): fs.ReadStream;
  head(key: string): Promise<StoredObjectMeta | null>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) < 32) return true;
  }
  return false;
}

export function normalizeStorageKey(key: string): string {
  if (
    !key ||
    key.startsWith('/') ||
    key.startsWith('\\') ||
    /^[a-zA-Z]:/.test(key) ||
    key.includes('..') ||
    hasControlChars(key)
  ) {
    throw new Error(`INVALID_STORAGE_KEY: unsafe storage key "${key}"`);
  }
  const cleaned = key.replace(/\\/g, '/');
  const parts = cleaned.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) {
    throw new Error(`INVALID_STORAGE_KEY: path traversal rejected for "${key}"`);
  }
  return cleaned;
}

export async function sha256File(filePath: string): Promise<{ sha256: string; byteSize: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      byteSize += buf.length;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), byteSize }));
  });
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Local filesystem StorageDriver with path-traversal protection, atomic writes
 * (`.tmp` -> `fsync` -> `rename`), and post-copy SHA-256 verification (D-04 & Constraint E).
 */
export class LocalFsStorageDriver implements StorageDriver {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  resolveSafePath(key: string): string {
    const safeKey = normalizeStorageKey(key);
    const full = path.resolve(this.rootDir, ...safeKey.split('/'));
    const rel = path.relative(this.rootDir, full);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`PATH_TRAVERSAL_BLOCKED: "${key}" escapes storage root`);
    }
    return full;
  }

  async putBuffer(key: string, data: Buffer): Promise<{ key: string; byteSize: number; sha256: string }> {
    const safeKey = normalizeStorageKey(key);
    const target = this.resolveSafePath(safeKey);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmpPath = `${target}.${ulid()}.tmp`;

    const fh = await fsp.open(tmpPath, 'w');
    try {
      await fh.writeFile(data);
      await fh.sync();
    } catch (err) {
      await fh.close().catch(() => {});
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
    await fh.close();

    try {
      await fsp.rename(tmpPath, target);
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }

    return {
      key: safeKey,
      byteSize: data.length,
      sha256: sha256Buffer(data),
    };
  }

  /**
   * Byte-for-byte lossless copy from read-only source to vault storage.
   * Never modifies, moves, hard-links, or re-encodes the source file.
   * Re-computes SHA-256 on the written destination after atomic rename to confirm integrity.
   */
  async putFileCopy(sourcePath: string, key: string): Promise<CopyArchiveResult> {
    const safeKey = normalizeStorageKey(key);
    const target = this.resolveSafePath(safeKey);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmpPath = `${target}.${ulid()}.tmp`;

    const srcHash = crypto.createHash('sha256');
    let copiedBytes = 0;

    const srcHandle = await fsp.open(sourcePath, fs.constants.O_RDONLY);
    const dstHandle = await fsp.open(tmpPath, 'w');
    try {
      const chunkBuf = Buffer.allocUnsafe(256 * 1024);
      let offset = 0;
      while (true) {
        const { bytesRead } = await srcHandle.read(chunkBuf, 0, chunkBuf.length, offset);
        if (bytesRead === 0) break;
        const slice = bytesRead === chunkBuf.length ? chunkBuf : chunkBuf.subarray(0, bytesRead);
        srcHash.update(slice);
        await dstHandle.write(slice, 0, bytesRead, offset);
        offset += bytesRead;
        copiedBytes += bytesRead;
      }
      await dstHandle.sync();
    } catch (err) {
      await srcHandle.close().catch(() => {});
      await dstHandle.close().catch(() => {});
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
    await srcHandle.close();
    await dstHandle.close();

    let targetPreExisted: boolean;
    try {
      await fsp.stat(target);
      targetPreExisted = true;
    } catch {
      targetPreExisted = false;
    }

    try {
      await fsp.rename(tmpPath, target);
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }

    const expectedSha = srcHash.digest('hex');
    try {
      const verifiedRes = await sha256File(target);
      if (verifiedRes.sha256 !== expectedSha || verifiedRes.byteSize !== copiedBytes) {
        throw new Error(
          `COPY_INTEGRITY_MISMATCH: expected ${expectedSha} (${copiedBytes}B), got ${verifiedRes.sha256} (${verifiedRes.byteSize}B)`,
        );
      }
    } catch (err) {
      // Only remove the destination file when this call newly created it; never unlink pre-existing files.
      if (!targetPreExisted) {
        await fsp.unlink(target).catch(() => {});
      }
      throw err;
    }

    return {
      key: safeKey,
      sha256: expectedSha,
      byteSize: copiedBytes,
      verified: true,
    };
  }

  async readBuffer(key: string): Promise<Buffer> {
    const target = this.resolveSafePath(key);
    return fsp.readFile(target);
  }

  getStream(key: string, range?: { start?: number; end?: number }): fs.ReadStream {
    const target = this.resolveSafePath(key);
    return fs.createReadStream(target, range);
  }

  async head(key: string): Promise<StoredObjectMeta | null> {
    const safeKey = normalizeStorageKey(key);
    const target = this.resolveSafePath(safeKey);
    try {
      const st = await fsp.stat(target);
      if (!st.isFile()) return null;
      return {
        key: safeKey,
        byteSize: st.size,
        mtimeMs: st.mtimeMs,
      };
    } catch {
      return null;
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.head(key)) !== null;
  }

  async delete(key: string): Promise<boolean> {
    const target = this.resolveSafePath(key);
    try {
      await fsp.unlink(target);
      return true;
    } catch {
      return false;
    }
  }
}

export function nodeStreamToWeb(stream: fs.ReadStream): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
}
