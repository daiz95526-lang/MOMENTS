import sharp, { type Sharp } from 'sharp';
import { extractPaletteFromRawRgb } from '../../shared/ambient';
import { classifyAspectRatio } from '../../shared/format';
import type { AmbientPaletteDTO, FrameClass, VariantPurpose } from '../../shared/types';
import { decodeHeicToBuffer, type HeicBackendName } from './heic';

export const PIXEL_LIMIT = 268_402_689; // ~16384x16384 anti-pixel-bomb limit

export interface TierSpec {
  purpose: Extract<VariantPurpose, 'thumb' | 'preview' | 'display' | 'viewer' | 'viewer_hd'>;
  width: number;
  quality: number;
  minSourceWidth?: number;
}

/**
 * Responsive WebP tiers (Constraint D):
 * - Standard tiers: 480 / 960 / 1600 / 2560
 * - Reserved high-DPI / deep-zoom tier: 3840 (`viewer_hd`) when source >= 3200px
 * - Never upscales low-resolution sources (`withoutEnlargement: true` + tier width filter)
 */
export const RESPONSIVE_TIERS: TierSpec[] = [
  { purpose: 'thumb', width: 480, quality: 78 },
  { purpose: 'preview', width: 960, quality: 82 },
  { purpose: 'display', width: 1600, quality: 83 },
  { purpose: 'viewer', width: 2560, quality: 84 },
  { purpose: 'viewer_hd', width: 3840, quality: 86, minSourceWidth: 3200 },
];

export interface GeneratedVariant {
  purpose: VariantPurpose;
  format: 'webp';
  width: number;
  height: number;
  buffer: Buffer;
}

export interface ProcessedImageResult {
  width: number;
  height: number;
  aspectRatio: number;
  frameClass: FrameClass;
  ambientRgb: [number, number, number];
  glowRgb: [number, number, number];
  ambientPalette: AmbientPaletteDTO;
  topLuma: number;
  leftLuma: number;
  lqipDataUri: string;
  variants: GeneratedVariant[];
  heicBackendUsed?: HeicBackendName;
}

/**
 * Extracts clamped deep ambient color, highlight glow, multi-color AmbientPaletteDTO,
 * top nav luma, and left hero text luma using shared Phase 08.5.2 color science.
 */
async function extractVisualMetrics(baseImage: Sharp): Promise<{
  ambientRgb: [number, number, number];
  glowRgb: [number, number, number];
  ambientPalette: AmbientPaletteDTO;
  topLuma: number;
  leftLuma: number;
}> {
  const { data, info } = await baseImage
    .clone()
    .resize({ width: 64, withoutEnlargement: false })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return extractPaletteFromRawRgb(data, info.width, info.height, 3);
}

/**
 * Read-only local palette extraction from any existing derivative or image file (e.g. 48px
 * ambient.webp or thumb.webp). Never modifies source files, never calls external APIs.
 */
export async function extractAmbientPaletteFromFile(
  filePath: string,
): Promise<AmbientPaletteDTO | null> {
  try {
    const { data, info } = await sharp(filePath, {
      limitInputPixels: PIXEL_LIMIT,
      failOn: 'error',
    })
      .resize({ width: 64, withoutEnlargement: true })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const metrics = extractPaletteFromRawRgb(data, info.width, info.height, 3);
    return metrics.ambientPalette;
  } catch {
    return null;
  }
}

/**
 * Decodes an image (JPEG/PNG/WebP/HEIC/AVIF), normalizes orientation & sRGB color space,
 * strips all EXIF/GPS/XMP metadata from derivatives, never upscales low-res sources,
 * and generates responsive WebP variants + ambient blur + LQIP + visual metrics.
 */
export async function processImageFile(
  filePath: string,
  mimeType: string,
  options: { forceHeicBackend?: HeicBackendName } = {},
): Promise<ProcessedImageResult> {
  let sharpInput: string | Buffer = filePath;
  let heicBackendUsed: HeicBackendName | undefined;
  let orientationAlreadyApplied = false;

  if (mimeType === 'image/heic' || mimeType === 'image/heif') {
    const decoded = await decodeHeicToBuffer(filePath, { forceBackend: options.forceHeicBackend });
    sharpInput = decoded.buffer;
    heicBackendUsed = decoded.backend;
    orientationAlreadyApplied = decoded.orientationAlreadyApplied;
  }

  // Normalize pixels once into an in-memory oriented sRGB pipeline:
  // - Avoids double rotation for HEIC decoded buffers
  // - Converts Display P3 / ICC profiles accurately to sRGB (Constraint D)
  // - Strips ALL EXIF/GPS/IPTC/XMP metadata by default (no `.withMetadata()`)
  let pipeline = sharp(sharpInput, {
    limitInputPixels: PIXEL_LIMIT,
    failOn: 'error',
  });
  if (!orientationAlreadyApplied) {
    pipeline = pipeline.rotate();
  }

  const normalized = await pipeline
    .toColourspace('srgb')
    .removeAlpha()
    .png({ compressionLevel: 1 })
    .toBuffer({ resolveWithObject: true });

  const width = normalized.info.width;
  const height = normalized.info.height;
  if (!width || !height) {
    throw new Error('INVALID_IMAGE_DIMENSIONS: unable to decode image dimensions');
  }

  const base = sharp(normalized.data, { limitInputPixels: PIXEL_LIMIT });
  const variants: GeneratedVariant[] = [];

  for (const tier of RESPONSIVE_TIERS) {
    if (tier.minSourceWidth && width < tier.minSourceWidth) continue;
    // Never upscale low-res images: skip standard tiers larger than source once at least one tier exists;
    // for reserved `viewer_hd` (>= 3200w), emit at Math.min(3840, width) without upscaling.
    if (!tier.minSourceWidth && tier.width > width && variants.length > 0) continue;

    const targetW = Math.min(tier.width, width);
    const out = await base
      .clone()
      .resize({ width: targetW, withoutEnlargement: true, fit: 'inside' })
      .webp({ quality: tier.quality, effort: 4 })
      .toBuffer({ resolveWithObject: true });

    variants.push({
      purpose: tier.purpose,
      format: 'webp',
      width: out.info.width,
      height: out.info.height,
      buffer: out.data,
    });
  }

  // Ambient blurred 48w WebP
  const ambW = Math.min(48, width);
  const ambOut = await base
    .clone()
    .resize({ width: ambW, withoutEnlargement: true })
    .blur(1.6)
    .webp({ quality: 70, effort: 3 })
    .toBuffer({ resolveWithObject: true });
  variants.push({
    purpose: 'ambient',
    format: 'webp',
    width: ambOut.info.width,
    height: ambOut.info.height,
    buffer: ambOut.data,
  });

  // 20w inline LQIP base64 WebP
  const lqW = Math.min(20, width);
  const lqipBuf = await base
    .clone()
    .resize({ width: lqW, withoutEnlargement: true })
    .webp({ quality: 50, effort: 3 })
    .toBuffer();
  const lqipDataUri = `data:image/webp;base64,${lqipBuf.toString('base64')}`;

  const metrics = await extractVisualMetrics(base);

  return {
    width,
    height,
    aspectRatio: +(width / Math.max(1, height)).toFixed(4),
    frameClass: classifyAspectRatio(width, height),
    ambientRgb: metrics.ambientRgb,
    glowRgb: metrics.glowRgb,
    ambientPalette: metrics.ambientPalette,
    topLuma: metrics.topLuma,
    leftLuma: metrics.leftLuma,
    lqipDataUri,
    variants,
    heicBackendUsed,
  };
}
