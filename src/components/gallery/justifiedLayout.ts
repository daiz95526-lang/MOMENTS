import type { GalleryAssetItemDTO, GalleryDensity, MediaAssetDTO } from '../../../shared/types';

export interface JustifiedBox {
  item: GalleryAssetItemDTO;
  index: number;
  width: number;
  height: number;
  aspectRatio: number;
}

export interface JustifiedRow {
  rowIndex: number;
  top: number;
  height: number;
  boxes: JustifiedBox[];
}

export interface JustifiedAssetAnchor {
  rowIndex: number;
  top: number;
  height: number;
  index: number;
}

export interface JustifiedLayoutResult {
  rows: JustifiedRow[];
  totalHeight: number;
  gap: number;
  assetAnchors: Map<string, JustifiedAssetAnchor>;
}

interface DensityConfig {
  targetHeight: number;
  mobileTargetHeight: number;
  gap: number;
  mobileGap: number;
  maxRowHeightRatio: number;
}

export const DENSITY_CONFIG: Record<GalleryDensity, DensityConfig> = {
  spacious: {
    targetHeight: 370,
    mobileTargetHeight: 225,
    gap: 18,
    mobileGap: 10,
    maxRowHeightRatio: 1.32,
  },
  balanced: {
    targetHeight: 268,
    mobileTargetHeight: 168,
    gap: 12,
    mobileGap: 8,
    maxRowHeightRatio: 1.3,
  },
  compact: {
    targetHeight: 184,
    mobileTargetHeight: 126,
    gap: 8,
    mobileGap: 6,
    maxRowHeightRatio: 1.28,
  },
};

/**
 * Resolve the true effective aspect ratio of a photograph without truncating
 * extreme panoramic (e.g. 4:1) or ultra-tall vertical (e.g. 1:3) compositions.
 * Prefers natural width / height to avoid rounding drift in persisted float fields.
 */
export function resolveTrueAspectRatio(
  asset: Pick<MediaAssetDTO, 'width' | 'height' | 'aspectRatio'>,
): number {
  if (asset.width > 0 && asset.height > 0) {
    const exact = asset.width / asset.height;
    if (Number.isFinite(exact) && exact > 0) {
      return Math.max(0.05, Math.min(20, exact));
    }
  }
  if (asset.aspectRatio > 0 && Number.isFinite(asset.aspectRatio)) {
    return Math.max(0.05, Math.min(20, asset.aspectRatio));
  }
  return 1.5;
}

/**
 * Compute zero-crop justified photo wall rows across spacious / balanced / compact
 * densities and desktop / mobile viewports.
 *
 * Invariants guaranteed for EVERY tile (including 4:1 panoramas and 1:3 verticals):
 * 1. `box.width / box.height === ar` (no aspect truncation, no min-width distortion,
 *    no stretched last-tile fill when a row is height-capped).
 * 2. Row total width + gaps never exceeds `containerWidth` (zero horizontal overflow).
 * 3. Extreme panoramas (>= 2.6) avoid squishing adjacent normal photos and receive a
 *    clean panoramic showcase band when they naturally span most of a row.
 * 4. Extreme verticals keep a readable height within container bounds without distorting ratio.
 */
export function computeJustifiedRows(
  items: GalleryAssetItemDTO[],
  containerWidth: number,
  density: GalleryDensity,
  isMobile: boolean,
): JustifiedLayoutResult {
  const assetAnchors = new Map<string, JustifiedAssetAnchor>();
  if (items.length === 0 || containerWidth <= 0) {
    return { rows: [], totalHeight: 0, gap: 12, assetAnchors };
  }

  const cfg = DENSITY_CONFIG[density];
  const gap = isMobile ? cfg.mobileGap : cfg.gap;
  const targetH = isMobile ? cfg.mobileTargetHeight : cfg.targetHeight;

  const rows: JustifiedRow[] = [];
  let current: { item: GalleryAssetItemDTO; index: number; ar: number }[] = [];
  let arSum = 0;
  let y = 0;

  const flush = (isLast: boolean) => {
    if (current.length === 0) return;
    const totalGap = gap * Math.max(0, current.length - 1);
    const availW = Math.max(80, containerWidth - totalGap);
    const exactFillRowH = availW / Math.max(0.05, arSum);
    const maxRowH = isLast ? targetH * 1.12 : targetH * cfg.maxRowHeightRatio;

    let rowH = Math.min(exactFillRowH, maxRowH);

    // Ensure ultra-tall verticals remain legible when the row has headroom inside availW,
    // strictly preserving exact aspect ratio (never overriding width independently of height).
    const minArInRow = current.reduce((min, e) => Math.min(min, e.ar), Infinity);
    const minLegibleW = isMobile ? 36 : 48;
    if (minArInRow * rowH < minLegibleW && exactFillRowH > rowH) {
      const desiredH = minLegibleW / Math.max(0.05, minArInRow);
      rowH = Math.min(exactFillRowH, Math.max(rowH, Math.min(desiredH, maxRowH * 1.35)));
    }

    const rowIndex = rows.length;
    const boxes: JustifiedBox[] = current.map((entry) => ({
      item: entry.item,
      index: entry.index,
      width: entry.ar * rowH,
      height: rowH,
      aspectRatio: entry.ar,
    }));

    for (const box of boxes) {
      assetAnchors.set(box.item.asset.id, {
        rowIndex,
        top: y,
        height: rowH,
        index: box.index,
      });
    }

    rows.push({
      rowIndex,
      top: y,
      height: rowH,
      boxes,
    });
    y += rowH + gap;
    current = [];
    arSum = 0;
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const ar = resolveTrueAspectRatio(item.asset);
    const isExtremePanorama = ar >= 2.6;

    // If adding an ultra-wide panorama would squeeze the already-queued photos below
    // 72% of target height, flush the queued row first so both rows keep balanced scale.
    if (isExtremePanorama && current.length > 0) {
      const nextGap = gap * current.length;
      const nextAvailW = Math.max(80, containerWidth - nextGap);
      if (nextAvailW / (arSum + ar) < targetH * 0.72) {
        flush(false);
      }
    }

    current.push({ item, index: i, ar });
    arSum += ar;

    const totalGap = gap * Math.max(0, current.length - 1);
    const naturalW = arSum * targetH + totalGap;

    // Dedicated panoramic showcase band when a single ultra-wide photo naturally spans
    // at least 72% of container width at targetH (or on compact mobile viewports).
    const soloPanoramaBreak =
      isExtremePanorama &&
      current.length === 1 &&
      (naturalW >= containerWidth * 0.72 || (isMobile && ar >= 2.2));

    const mobileForceBreak =
      isMobile &&
      ((density === 'spacious' && current.length >= 1 && ar >= 1.2) ||
        (current.length >= 2 && naturalW >= containerWidth * 0.65) ||
        current.length >= 3);

    if (soloPanoramaBreak || naturalW >= containerWidth * 0.94 || mobileForceBreak) {
      flush(false);
    }
  }
  flush(true);

  return {
    rows,
    totalHeight: Math.max(0, y - (rows.length > 0 ? gap : 0)),
    gap,
    assetAnchors,
  };
}
