import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileTypeFromFile } from 'file-type';
import { ExifTool, ExifDateTime, type Tags } from 'exiftool-vendored';
import type { ExifSummaryDTO, TakenPrecision } from '../../shared/types';

const execFileAsync = promisify(execFile);

let sharedExifTool: ExifTool | null = null;

export function getExifTool(): ExifTool {
  if (!sharedExifTool || sharedExifTool.ended) {
    sharedExifTool = new ExifTool({
      taskTimeoutMillis: 15_000,
      maxProcs: 2,
    });
  }
  return sharedExifTool;
}

export async function closeExifTool(): Promise<void> {
  if (sharedExifTool && !sharedExifTool.ended) {
    await sharedExifTool.end();
  }
  sharedExifTool = null;
}

export const SUPPORTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/avif',
]);

export const SUPPORTED_VIDEO_MIMES = new Set(['video/quicktime', 'video/mp4']);

export interface DetectedFileType {
  mime: string;
  ext: string;
  category: 'image' | 'video' | 'unsupported';
}

export async function detectMagicFileType(filePath: string): Promise<DetectedFileType> {
  const ft = await fileTypeFromFile(filePath);
  if (!ft) {
    return { mime: 'application/octet-stream', ext: '', category: 'unsupported' };
  }
  if (SUPPORTED_IMAGE_MIMES.has(ft.mime)) {
    return { mime: ft.mime, ext: ft.ext, category: 'image' };
  }
  if (SUPPORTED_VIDEO_MIMES.has(ft.mime)) {
    return { mime: ft.mime, ext: ft.ext, category: 'video' };
  }
  return { mime: ft.mime, ext: ft.ext, category: 'unsupported' };
}

export interface ExtractedMetadata {
  orientation: number;
  takenAt: string | null;
  takenTzOffset: string | null;
  takenPrecision: TakenPrecision;
  yearMonth: string | null;
  gpsLat: number | null;
  gpsLng: number | null;
  livePhotoGroupId: string | null;
  durationMs: number | null;
  exifSummary: ExifSummaryDTO | null;
  hdrInfo: Record<string, unknown> | null;
}

function formatTzOffsetMinutes(mins: number): string {
  const sign = mins >= 0 ? '+' : '-';
  const abs = Math.abs(mins);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

function parseExifDateField(
  raw: unknown,
  explicitOffsetTag?: unknown,
): { takenAt: string | null; tzOffset: string | null; precision: TakenPrecision; yearMonth: string | null } {
  if (!raw) return { takenAt: null, tzOffset: null, precision: 'unknown', yearMonth: null };

  // Never fabricate timezone when EXIF lacks an explicit offset (Constraint C)
  const explicitOffset =
    typeof explicitOffsetTag === 'string' && /^[+-]\d{2}:\d{2}$/.test(explicitOffsetTag.trim())
      ? explicitOffsetTag.trim()
      : null;

  if (raw instanceof ExifDateTime) {
    const y = String(raw.year).padStart(4, '0');
    const mo = String(raw.month).padStart(2, '0');
    const d = String(raw.day).padStart(2, '0');
    const hh = String(raw.hour ?? 0).padStart(2, '0');
    const mm = String(raw.minute ?? 0).padStart(2, '0');
    const ss = String(raw.second ?? 0).padStart(2, '0');
    const tzOffset =
      explicitOffset ??
      (typeof raw.tzoffsetMinutes === 'number' && !raw.inferredZone
        ? formatTzOffsetMinutes(raw.tzoffsetMinutes)
        : null);
    const isoLocal = `${y}-${mo}-${d}T${hh}:${mm}:${ss}${tzOffset ?? ''}`;
    return {
      takenAt: isoLocal,
      tzOffset,
      precision: 'exact',
      yearMonth: `${y}-${mo}`,
    };
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const m = trimmed.match(
      /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]\d{2}:\d{2})?$/,
    );
    if (m) {
      const [, y, mo, d, hh, mm, ss, z] = m;
      const tzOffset = explicitOffset ?? (z === 'Z' ? '+00:00' : z ?? null);
      const iso = hh
        ? `${y}-${mo}-${d}T${hh}:${mm}:${ss ?? '00'}${tzOffset ?? ''}`
        : `${y}-${mo}-${d}`;
      return {
        takenAt: iso,
        tzOffset,
        precision: hh ? 'exact' : 'day',
        yearMonth: `${y}-${mo}`,
      };
    }
  }

  return { takenAt: null, tzOffset: null, precision: 'unknown', yearMonth: null };
}

function asCleanString(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const s = v.trim();
    return s.length > 0 ? s : undefined;
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    return String(v);
  }
  return undefined;
}

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeShutter(v: unknown): string | undefined {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    if (v >= 1) return `${+v.toFixed(1)}s`;
    return `1/${Math.round(1 / v)}s`;
  }
  return undefined;
}

export async function extractMediaMetadata(filePath: string): Promise<ExtractedMetadata> {
  const et = getExifTool();
  let tags: Tags;
  try {
    tags = await et.read(filePath);
  } catch {
    return {
      orientation: 1,
      takenAt: null,
      takenTzOffset: null,
      takenPrecision: 'unknown',
      yearMonth: null,
      gpsLat: null,
      gpsLng: null,
      livePhotoGroupId: null,
      durationMs: null,
      exifSummary: null,
      hdrInfo: null,
    };
  }

  const rawTags = tags as Record<string, unknown>;
  const orientationNum = asFiniteNumber(rawTags.Orientation);
  const orientation =
    orientationNum && orientationNum >= 1 && orientationNum <= 8 ? Math.round(orientationNum) : 1;

  // Strictly only authentic capture timestamps — never FileModifyDate / FileCreateDate
  const dateParsed = parseExifDateField(
    rawTags.DateTimeOriginal ?? rawTags.CreateDate ?? rawTags.MediaCreateDate,
    rawTags.OffsetTimeOriginal ?? rawTags.OffsetTimeDigitized ?? rawTags.OffsetTime,
  );

  const gpsLat = asFiniteNumber(rawTags.GPSLatitude);
  const gpsLng = asFiniteNumber(rawTags.GPSLongitude);

  const livePhotoGroupId =
    asCleanString(rawTags.ContentIdentifier) ??
    asCleanString(rawTags.MediaGroupUUID) ??
    null;

  const durationSec = asFiniteNumber(rawTags.Duration);
  const durationMs = durationSec && durationSec > 0 ? Math.round(durationSec * 1000) : null;

  const exifSummary: ExifSummaryDTO = {};
  const make = asCleanString(rawTags.Make);
  const model = asCleanString(rawTags.Model);
  const lens = asCleanString(rawTags.LensModel ?? rawTags.LensID);
  const focalLength = asCleanString(rawTags.FocalLength);
  const fNum = asFiniteNumber(rawTags.FNumber);
  const shutter = normalizeShutter(rawTags.ExposureTime ?? rawTags.ShutterSpeedValue);
  const iso = asFiniteNumber(rawTags.ISO);
  const colorSpace = asCleanString(rawTags.ProfileDescription ?? rawTags.ColorSpace);

  if (make) exifSummary.make = make;
  if (model) exifSummary.model = model;
  if (lens) exifSummary.lens = lens;
  if (focalLength) exifSummary.focalLength = focalLength;
  if (fNum) exifSummary.aperture = `f/${fNum}`;
  if (shutter) exifSummary.shutter = shutter;
  if (iso) exifSummary.iso = Math.round(iso);
  if (colorSpace) exifSummary.colorSpace = colorSpace;
  if (orientation !== 1) exifSummary.orientation = orientation;

  const hasExif = Object.keys(exifSummary).length > 0;

  const hasGainMap = Boolean(
    rawTags.HDRGainMapVersion ||
      rawTags.HDRHeadroom ||
      rawTags.GainMapImage ||
      String(rawTags.MPImageType ?? '').toLowerCase().includes('gain'),
  );
  const isWideGamut = Boolean(
    colorSpace && /display p3|p3|rec\.?2020|bt\.?2020/i.test(colorSpace),
  );
  const hdrInfo =
    hasGainMap || isWideGamut
      ? {
          hasGainMap,
          colorSpace: colorSpace ?? 'unknown',
          sdrToneMapped: true,
        }
      : null;

  return {
    orientation,
    takenAt: dateParsed.takenAt,
    takenTzOffset: dateParsed.tzOffset,
    takenPrecision: dateParsed.precision,
    yearMonth: dateParsed.yearMonth,
    gpsLat: gpsLat !== null && Math.abs(gpsLat) <= 90 ? gpsLat : null,
    gpsLng: gpsLng !== null && Math.abs(gpsLng) <= 180 ? gpsLng : null,
    livePhotoGroupId,
    durationMs,
    exifSummary: hasExif ? exifSummary : null,
    hdrInfo,
  };
}

let cachedFfprobeAvailable: boolean | null = null;

export async function isFfprobeAvailable(): Promise<boolean> {
  if (cachedFfprobeAvailable !== null) return cachedFfprobeAvailable;
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 3000, windowsHide: true });
    cachedFfprobeAvailable = true;
  } catch {
    cachedFfprobeAvailable = false;
  }
  return cachedFfprobeAvailable;
}

export async function probeVideoOptional(
  filePath: string,
): Promise<{ width?: number; height?: number; durationMs?: number } | null> {
  if (!(await isFfprobeAvailable())) return null;
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', filePath],
      { timeout: 10_000, windowsHide: true },
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
      format?: { duration?: string };
    };
    const v = parsed.streams?.find((s) => s.codec_type === 'video');
    const durSec = parsed.format?.duration ? Number(parsed.format.duration) : NaN;
    return {
      width: v?.width,
      height: v?.height,
      durationMs: Number.isFinite(durSec) ? Math.round(durSec * 1000) : undefined,
    };
  } catch {
    return null;
  }
}
