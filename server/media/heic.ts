import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ulid } from 'ulid';
import sharp from 'sharp';
import heicConvert from 'heic-convert';

const execFileAsync = promisify(execFile);

export type HeicBackendName = 'pillow-heif' | 'heic-convert-wasm' | 'sharp-native';

export interface HeicDecodeResult {
  buffer: Buffer;
  backend: HeicBackendName;
  orientationAlreadyApplied: boolean;
  elapsedMs: number;
}

let cachedPillowHeifAvailable: boolean | null = null;

export async function isPillowHeifAvailable(): Promise<boolean> {
  if (cachedPillowHeifAvailable !== null) return cachedPillowHeifAvailable;
  try {
    await execFileAsync('python', ['-c', 'import pillow_heif, PIL.Image'], {
      timeout: 5000,
      windowsHide: true,
    });
    cachedPillowHeifAvailable = true;
  } catch {
    cachedPillowHeifAvailable = false;
  }
  return cachedPillowHeifAvailable;
}

export async function detectHeicToolchain(): Promise<{
  pillowHeif: boolean;
  heicConvertWasm: boolean;
  sharpNativeHeic: boolean;
  preferredBackend: HeicBackendName;
}> {
  const pillowHeif = await isPillowHeifAvailable();
  const sharpNativeHeic = Boolean(sharp.format.heif?.input?.fileSuffix?.includes('.heic'));
  const heicConvertWasm = typeof heicConvert === 'function';
  const preferredBackend: HeicBackendName = pillowHeif
    ? 'pillow-heif'
    : sharpNativeHeic
      ? 'sharp-native'
      : 'heic-convert-wasm';
  return { pillowHeif, heicConvertWasm, sharpNativeHeic, preferredBackend };
}

/**
 * Decode HEIC/HEIF into a lossless PNG intermediate buffer (with ICC profile preserved
 * when available via pillow-heif) so `sharp` can perform accurate sRGB conversion & WebP tiering.
 *
 * Orientation safety (Constraint D):
 * Both `pillow-heif` (via `ImageOps.exif_transpose`) and `heic-convert` apply HEIC container/EXIF
 * orientation into the output pixel buffer and strip the orientation tag from the intermediate PNG,
 * preventing any double-rotation in `sharp`.
 */
export async function decodeHeicToBuffer(
  inputPathOrBuffer: string | Buffer,
  options: { forceBackend?: HeicBackendName } = {},
): Promise<HeicDecodeResult> {
  const started = performance.now();
  const preferPillow =
    options.forceBackend === 'pillow-heif' ||
    (!options.forceBackend && (await isPillowHeifAvailable()));

  if (preferPillow) {
    try {
      const buf = await decodeWithPillowHeif(inputPathOrBuffer);
      return {
        buffer: buf,
        backend: 'pillow-heif',
        orientationAlreadyApplied: true,
        elapsedMs: +(performance.now() - started).toFixed(1),
      };
    } catch (err) {
      if (options.forceBackend === 'pillow-heif') throw err;
      // Fall through to WASM fallback if Python bridge fails on a specific file
    }
  }

  // Fallback: heic-convert (WASM)
  const rawBuffer =
    typeof inputPathOrBuffer === 'string' ? await fsp.readFile(inputPathOrBuffer) : inputPathOrBuffer;
  const converted = await heicConvert({
    buffer: rawBuffer as unknown as ArrayBufferLike,
    format: 'PNG',
  });
  const outBuf = Buffer.isBuffer(converted) ? converted : Buffer.from(converted);
  return {
    buffer: outBuf,
    backend: 'heic-convert-wasm',
    orientationAlreadyApplied: true,
    elapsedMs: +(performance.now() - started).toFixed(1),
  };
}

const PILLOW_HEIF_DECODE_SCRIPT = `
import sys
from PIL import Image, ImageOps
import pillow_heif

pillow_heif.register_heif_opener()
src, dst = sys.argv[1], sys.argv[2]
with Image.open(src) as im:
    icc = im.info.get("icc_profile")
    im = ImageOps.exif_transpose(im)
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGB")
    save_kwargs = {"format": "PNG", "compress_level": 1}
    if icc:
        save_kwargs["icc_profile"] = icc
    im.save(dst, **save_kwargs)
`;

async function decodeWithPillowHeif(inputPathOrBuffer: string | Buffer): Promise<Buffer> {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'moments-heic-'));
  const dstPath = path.join(tmpDir, `${ulid()}.png`);
  let srcPath: string;
  try {
    if (typeof inputPathOrBuffer === 'string') {
      srcPath = inputPathOrBuffer;
    } else {
      srcPath = path.join(tmpDir, `${ulid()}.heic`);
      await fsp.writeFile(srcPath, inputPathOrBuffer);
    }
    await execFileAsync('python', ['-c', PILLOW_HEIF_DECODE_SCRIPT, srcPath, dstPath], {
      timeout: 30_000,
      windowsHide: true,
    });
    return await fsp.readFile(dstPath);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
