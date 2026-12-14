/**
 * MOMENTS. 此刻 — Shared Ambient Visual System Color Science & Contracts (Phase 08.5.2)
 *
 * Pure, zero-DOM module shared by server media pipeline, backfill CLI, and frontend
 * Ambient Visual Engine.
 *
 * Design principles ("Light follows memory"):
 * - True photographic hues: dominant ambient, rich chromatic core, harmonious secondary,
 *   luminous highlight, and deep grounded shadow base.
 * - Graceful handling of grayscale, low-key night, high-key sky/snow, and vivid neon scenes:
 *   never washes out to flat gray, never overpowers foreground typography or photography,
 *   and never produces mechanical esports RGB lighting.
 */

import type { AmbientPaletteDTO, MediaAssetDTO } from './types';

export type RgbTuple = [number, number, number];

export type AmbientPresetId = 'subtle' | 'balanced' | 'immersive' | 'custom';

export type AmbientPerformancePreference = 'auto' | 'high' | 'balanced' | 'reduced';
export type AmbientEffectiveTier = 'high' | 'balanced' | 'reduced';

export interface AmbientParams {
  /** Global ambient light field presence (0.25 - 1.65) */
  ambientStrength: number;
  /** Localized spatial halo behind featured subjects (0.00 - 1.60) */
  haloStrength: number;
  /** Light field spread radius percentage (48 - 120) */
  spread: number;
  /** Chromatic saturation multiplier (0.60 - 1.80) */
  saturation: number;
  /** Cross-buffer content transition duration in ms (200 - 1800) */
  transitionMs: number;
}

export interface AmbientPresetSpec extends AmbientParams {
  id: Exclude<AmbientPresetId, 'custom'>;
  label: string;
  shortLabel: string;
  description: string;
}

export interface AmbientSettings {
  enabled: boolean;
  preset: AmbientPresetId;
  params: AmbientParams;
  performance: AmbientPerformancePreference;
}

export interface ResolvedAmbientPalette extends AmbientPaletteDTO {
  /** Richer mid-tone chromatic color used for primary spatial light lobe and halos */
  primaryRich: RgbTuple;
  /** Normalized perceived scene luminance (0..1) */
  luma: number;
  /** Normalized scene chromaticity (0..1), low for monochrome/grayscale photography */
  chroma: number;
  /** Subtle organic focal bias (0..1, 0..1) so light lobes avoid mechanical symmetry */
  spatialBias: { x: number; y: number };
  /** Whether derived from true multi-color palette or synthesized from legacy rgb fields */
  origin: 'palette' | 'legacy_fallback' | 'default';
}

export const AMBIENT_PARAM_BOUNDS: Record<
  keyof AmbientParams,
  { min: number; max: number; step: number }
> = {
  ambientStrength: { min: 0.25, max: 1.65, step: 0.05 },
  haloStrength: { min: 0.0, max: 1.6, step: 0.05 },
  spread: { min: 48, max: 120, step: 2 },
  saturation: { min: 0.6, max: 1.8, step: 0.05 },
  transitionMs: { min: 200, max: 1800, step: 50 },
};

export const AMBIENT_PRESETS: Record<Exclude<AmbientPresetId, 'custom'>, AmbientPresetSpec> = {
  subtle: {
    id: 'subtle',
    label: '克制',
    shortLabel: '克制',
    description: '轻柔暗室氛围，低干扰长时间浏览与密集画墙首选。',
    ambientStrength: 0.65,
    haloStrength: 0.48,
    spread: 70,
    saturation: 1.05,
    transitionMs: 850,
  },
  balanced: {
    id: 'balanced',
    label: '平衡',
    shortLabel: '平衡',
    description: '推荐默认基线：清晰可感知的多色空间光场与柔和主体溢光，兼顾对比度与性能。',
    ambientStrength: 1.08,
    haloStrength: 0.94,
    spread: 88,
    saturation: 1.38,
    transitionMs: 760,
  },
  immersive: {
    id: 'immersive',
    label: '沉浸',
    shortLabel: '沉浸',
    description: '宽广深邃的电影级空间包裹与光晕扩散，适合全幅观片与夜间沉浸浏览。',
    ambientStrength: 1.42,
    haloStrength: 1.32,
    spread: 108,
    saturation: 1.62,
    transitionMs: 1100,
  },
};

export const DEFAULT_AMBIENT_SETTINGS: AmbientSettings = {
  enabled: true,
  preset: 'balanced',
  params: {
    ambientStrength: AMBIENT_PRESETS.balanced.ambientStrength,
    haloStrength: AMBIENT_PRESETS.balanced.haloStrength,
    spread: AMBIENT_PRESETS.balanced.spread,
    saturation: AMBIENT_PRESETS.balanced.saturation,
    transitionMs: AMBIENT_PRESETS.balanced.transitionMs,
  },
  performance: 'auto',
};

export const DEFAULT_AMBIENT_PALETTE: ResolvedAmbientPalette = {
  primary: [34, 42, 60],
  primaryRich: [64, 82, 118],
  secondary: [52, 46, 68],
  highlight: [198, 174, 148],
  shadow: [13, 15, 22],
  warmth: 'neutral',
  luma: 0.24,
  chroma: 0.18,
  spatialBias: { x: 0.24, y: 0.22 },
  origin: 'default',
};

export function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function clampAmbientParams(partial: Partial<AmbientParams>): AmbientParams {
  const base = DEFAULT_AMBIENT_SETTINGS.params;
  return {
    ambientStrength: +clampNum(
      partial.ambientStrength ?? base.ambientStrength,
      AMBIENT_PARAM_BOUNDS.ambientStrength.min,
      AMBIENT_PARAM_BOUNDS.ambientStrength.max,
    ).toFixed(2),
    haloStrength: +clampNum(
      partial.haloStrength ?? base.haloStrength,
      AMBIENT_PARAM_BOUNDS.haloStrength.min,
      AMBIENT_PARAM_BOUNDS.haloStrength.max,
    ).toFixed(2),
    spread: Math.round(
      clampNum(
        partial.spread ?? base.spread,
        AMBIENT_PARAM_BOUNDS.spread.min,
        AMBIENT_PARAM_BOUNDS.spread.max,
      ),
    ),
    saturation: +clampNum(
      partial.saturation ?? base.saturation,
      AMBIENT_PARAM_BOUNDS.saturation.min,
      AMBIENT_PARAM_BOUNDS.saturation.max,
    ).toFixed(2),
    transitionMs: Math.round(
      clampNum(
        partial.transitionMs ?? base.transitionMs,
        AMBIENT_PARAM_BOUNDS.transitionMs.min,
        AMBIENT_PARAM_BOUNDS.transitionMs.max,
      ),
    ),
  };
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = clampNum(r, 0, 255) / 255;
  const gn = clampNum(g, 0, 255) / 255;
  const bn = clampNum(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): RgbTuple {
  const hh = ((h % 1) + 1) % 1;
  const ss = clampNum(s, 0, 1);
  const ll = clampNum(l, 0, 1);
  if (ss === 0) {
    const v = Math.round(ll * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  return [
    Math.round(clampNum(hue2rgb(p, q, hh + 1 / 3) * 255, 0, 255)),
    Math.round(clampNum(hue2rgb(p, q, hh) * 255, 0, 255)),
    Math.round(clampNum(hue2rgb(p, q, hh - 1 / 3) * 255, 0, 255)),
  ];
}

export function rgbLuma(rgb: RgbTuple): number {
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

export function rgbChroma(rgb: RgbTuple): number {
  return (Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])) / 255;
}

export function isValidRgbTuple(value: unknown): value is RgbTuple {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

/**
 * Perceptual saturation & luminance adjustment used during rendering.
 * Preserves grayscale neutrality when base chroma is very low and enforces a safe
 * luminance ceiling so background fields never bleach out foreground UI text.
 */
export function tuneAmbientRgb(
  rgb: RgbTuple,
  satMul: number,
  lumaLift = 0,
  maxLuma = 0.62,
): RgbTuple {
  const [r, g, b] = rgb;
  const baseChroma = rgbChroma(rgb);
  // Keep truly monochrome/grayscale tones dignified and neutral
  const effectiveSat = baseChroma < 0.045 ? Math.min(satMul, 1.04) : satMul;
  const avg = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  let nr = clampNum(avg + (r - avg) * effectiveSat + lumaLift, 0, 255);
  let ng = clampNum(avg + (g - avg) * effectiveSat + lumaLift, 0, 255);
  let nb = clampNum(avg + (b - avg) * effectiveSat + lumaLift, 0, 255);

  // Soft luminance ceiling so bright-sky photos never turn the page background milky
  const lum = (0.2126 * nr + 0.7152 * ng + 0.0722 * nb) / 255;
  if (lum > maxLuma && lum > 0.001) {
    const scale = maxLuma / lum;
    nr *= scale;
    ng *= scale;
    nb *= scale;
  }

  return [Math.round(nr), Math.round(ng), Math.round(nb)];
}

/**
 * Computes a refined multi-color AmbientPaletteDTO directly from raw RGB(A) pixels.
 * Shared by the server ingest pipeline, read-only runtime derivation for legacy assets,
 * and offline palette backfill scripts.
 *
 * Handles edge cases cleanly:
 * - Grayscale / monochrome: restrained silver-charcoal tonal palette without false color
 * - Low-key night: gently lifts dark chromatic reflections while keeping deep room base
 * - High-key sky / snow: clamps background lightness so foreground text stays legible
 * - Vivid neon / high chroma: soft saturation ceiling preventing harsh RGB esports look
 */
export function extractPaletteFromRawRgb(
  data: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4 = 3,
): {
  ambientRgb: RgbTuple;
  glowRgb: RgbTuple;
  ambientPalette: AmbientPaletteDTO;
  topLuma: number;
  leftLuma: number;
} {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const pixelCount = Math.max(1, w * h);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let chromaSum = 0;

  const topRows = Math.max(1, Math.round(h * 0.18));
  const leftCols = Math.max(1, Math.round(w * 0.45));
  let topLumaSum = 0;
  let topCount = 0;
  let leftLumaSum = 0;
  let leftCount = 0;

  // 18 hue buckets (20 deg each) for refined color separation
  const BUCKETS = 18;
  const hueBuckets = Array.from({ length: BUCKETS }, (_, idx) => ({
    idx,
    count: 0,
    weight: 0,
    r: 0,
    g: 0,
    b: 0,
  }));

  // 4 spatial quadrants to capture natural upper/lower & left/right color splits (e.g. sky vs city)
  const quadAcc = Array.from({ length: 4 }, () => ({ r: 0, g: 0, b: 0, count: 0 }));
  const halfW = w * 0.5;
  const halfH = h * 0.5;

  const pixels: Array<{ r: number; g: number; b: number; lum: number; score: number }> = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * channels;
      const r = data[idx] ?? 0;
      const g = data[idx + 1] ?? 0;
      const b = data[idx + 2] ?? 0;

      sumR += r;
      sumG += g;
      sumB += b;

      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (y < topRows) {
        topLumaSum += lum;
        topCount++;
      }
      if (x < leftCols) {
        leftLumaSum += lum;
        leftCount++;
      }

      const qIdx = (y >= halfH ? 2 : 0) + (x >= halfW ? 1 : 0);
      const q = quadAcc[qIdx];
      q.r += r;
      q.g += g;
      q.b += b;
      q.count++;

      const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      chromaSum += chroma;

      // Score pixels for natural highlight bloom (favors luminous chromatic mid-highs, avoids pure clipped white)
      const clipPenalty = lum > 0.94 ? 0.45 : 1;
      const score = (lum * 0.54 + chroma * 0.46) * clipPenalty;
      pixels.push({ r, g, b, lum, score });

      // Include even dimmer colored pixels for night scenes (lum >= 0.05) while ignoring clipped white
      if (chroma >= 0.065 && lum >= 0.05 && lum <= 0.94) {
        const [ph, ps] = rgbToHsl(r, g, b);
        const bucketIdx = Math.min(BUCKETS - 1, Math.floor(ph * BUCKETS));
        const midWeight = 1 - Math.abs(lum - 0.48) * 0.6;
        const weight = (0.28 + ps * 0.72) * Math.max(0.25, midWeight);
        const bkt = hueBuckets[bucketIdx];
        bkt.count++;
        bkt.weight += weight;
        bkt.r += r * weight;
        bkt.g += g * weight;
        bkt.b += b * weight;
      }
    }
  }

  const avgR = sumR / pixelCount;
  const avgG = sumG / pixelCount;
  const avgB = sumB / pixelCount;
  const avgChroma = chromaSum / pixelCount;
  const [ah, as, al] = rgbToHsl(avgR, avgG, avgB);
  const isMonochrome = avgChroma < 0.055 && as < 0.09;

  const rankedBuckets = hueBuckets
    .filter((bkt) => bkt.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  const dominantBucket = rankedBuckets[0];

  // Primary deep ambient color: anchored to dominant chromatic bucket when present, else scene average
  let ambientRgb: RgbTuple;
  if (isMonochrome || !dominantBucket) {
    const baseL = clampNum(al * 0.34, 0.11, 0.21);
    ambientRgb = hslToRgb(ah, Math.min(0.14, as * 0.65), baseL);
  } else {
    const [dh, ds, dl] = rgbToHsl(
      dominantBucket.r / dominantBucket.weight,
      dominantBucket.g / dominantBucket.weight,
      dominantBucket.b / dominantBucket.weight,
    );
    // Low-key night photos get a small lightness floor so their true hues remain tangible
    const targetL = al < 0.24 ? clampNum(dl * 0.56, 0.16, 0.26) : clampNum(dl * 0.44, 0.13, 0.24);
    const targetS = clampNum(ds * 0.78, 0.14, 0.52);
    ambientRgb = hslToRgb(dh, targetS, targetL);
  }

  // Grounded deep shadow base
  const [ambH, ambS] = rgbToHsl(ambientRgb[0], ambientRgb[1], ambientRgb[2]);
  const shadowRgb = hslToRgb(
    ambH,
    isMonochrome ? Math.min(0.1, ambS * 0.6) : Math.min(0.32, ambS * 0.68),
    clampNum(al * 0.18, 0.055, 0.105),
  );

  // Highlight glow from top-scoring 8% pixels
  pixels.sort((a, b) => b.score - a.score);
  const topSlice = pixels.slice(0, Math.max(1, Math.floor(pixelCount / 12)));
  let gr = 0;
  let gg = 0;
  let gb = 0;
  for (const p of topSlice) {
    gr += p.r;
    gg += p.g;
    gb += p.b;
  }
  const [gh, gs, gl] = rgbToHsl(gr / topSlice.length, gg / topSlice.length, gb / topSlice.length);
  const glowRgb = isMonochrome
    ? hslToRgb(gh, Math.min(0.12, gs * 0.5), clampNum(gl, 0.48, 0.66))
    : hslToRgb(gh, clampNum(gs * 0.82, 0.18, 0.62), clampNum(gl, 0.46, 0.68));

  // Secondary companion color: prefer distinct hue bucket (>= 40 deg away),
  // otherwise pick most distinct spatial quadrant, otherwise gentle analogous drift.
  let secondaryRgb: RgbTuple;
  if (isMonochrome) {
    secondaryRgb = hslToRgb(
      (ambH + 0.06) % 1,
      Math.min(0.12, ambS * 0.75),
      clampNum(al * 0.42, 0.16, 0.27),
    );
  } else {
    const distinctBucket = rankedBuckets.find((bkt) => {
      if (!dominantBucket) return false;
      const dist = Math.min(
        Math.abs(bkt.idx - dominantBucket.idx),
        BUCKETS - Math.abs(bkt.idx - dominantBucket.idx),
      );
      return dist >= 2 && bkt.weight >= dominantBucket.weight * 0.1;
    });

    if (distinctBucket) {
      const [sh, ss, sl] = rgbToHsl(
        distinctBucket.r / distinctBucket.weight,
        distinctBucket.g / distinctBucket.weight,
        distinctBucket.b / distinctBucket.weight,
      );
      secondaryRgb = hslToRgb(
        sh,
        clampNum(ss * 0.76, 0.18, 0.5),
        clampNum(sl * 0.56, 0.16, 0.34),
      );
    } else {
      // Fall back to the quadrant with highest color distance from primary
      let bestQuad: RgbTuple | null = null;
      let bestDist = -1;
      for (const q of quadAcc) {
        if (q.count === 0) continue;
        const qr = q.r / q.count;
        const qg = q.g / q.count;
        const qb = q.b / q.count;
        const dist =
          Math.abs(qr - avgR) + Math.abs(qg - avgG) + Math.abs(qb - avgB);
        if (dist > bestDist) {
          bestDist = dist;
          bestQuad = [qr, qg, qb];
        }
      }
      if (bestQuad && bestDist > 26) {
        const [qh, qs, ql] = rgbToHsl(bestQuad[0], bestQuad[1], bestQuad[2]);
        secondaryRgb = hslToRgb(
          qh,
          clampNum(qs * 0.75, 0.16, 0.46),
          clampNum(ql * 0.52, 0.15, 0.32),
        );
      } else {
        secondaryRgb = hslToRgb(
          (ambH + 0.085) % 1,
          clampNum(ambS * 0.82, 0.14, 0.42),
          clampNum(al * 0.48, 0.15, 0.28),
        );
      }
    }
  }

  // Warmth classification using chromatic weighted balance + dominant hue
  const warmDiff = avgR - avgB + (glowRgb[0] - glowRgb[2]) * 0.25;
  const warmth: AmbientPaletteDTO['warmth'] = isMonochrome
    ? 'neutral'
    : warmDiff > 16
      ? 'warm'
      : warmDiff < -16
        ? 'cool'
        : 'neutral';

  return {
    ambientRgb,
    glowRgb,
    ambientPalette: {
      primary: ambientRgb,
      secondary: secondaryRgb,
      highlight: glowRgb,
      shadow: shadowRgb,
      warmth,
    },
    topLuma: +(topLumaSum / Math.max(1, topCount)).toFixed(3),
    leftLuma: +(leftLumaSum / Math.max(1, leftCount)).toFixed(3),
  };
}

export type AmbientAssetLike = Partial<
  Pick<MediaAssetDTO, 'id' | 'ambient' | 'glow' | 'ambientPalette' | 'topLuma' | 'ambientSrc'>
>;

/**
 * Resolves any photo asset (with full ambientPalette, legacy ambient/glow only,
 * or null/missing) into a complete, calibrated ResolvedAmbientPalette.
 */
export function resolveAmbientPalette(
  asset: AmbientAssetLike | null | undefined,
): ResolvedAmbientPalette {
  if (!asset) return DEFAULT_AMBIENT_PALETTE;

  const topLuma = typeof asset.topLuma === 'number' && Number.isFinite(asset.topLuma)
    ? clampNum(asset.topLuma, 0, 1)
    : 0.35;

  const rawPal = asset.ambientPalette;
  if (
    rawPal &&
    isValidRgbTuple(rawPal.primary) &&
    isValidRgbTuple(rawPal.secondary) &&
    isValidRgbTuple(rawPal.highlight) &&
    isValidRgbTuple(rawPal.shadow)
  ) {
    const [ph, ps, pl] = rgbToHsl(rawPal.primary[0], rawPal.primary[1], rawPal.primary[2]);
    const chroma = Math.max(
      rgbChroma(rawPal.primary),
      rgbChroma(rawPal.secondary),
      rgbChroma(rawPal.highlight) * 0.75,
    );
    const isGray = chroma < 0.065;
    // Derive primaryRich: luminous enough to create visible atmospheric depth without washing out
    const richL = isGray
      ? clampNum(pl + 0.1, 0.2, 0.34)
      : topLuma > 0.72
        ? clampNum(pl + 0.12, 0.22, 0.36)
        : clampNum(pl + 0.16, 0.24, 0.42);
    const richS = isGray ? Math.min(0.1, ps) : clampNum(ps * 1.24, 0.2, 0.64);
    const primaryRich = hslToRgb(ph, richS, richL);

    // Subtle deterministic spatial bias based on palette hue so each photo breathes uniquely
    const biasX = +(0.16 + ((ph * 0.73 + 0.11) % 0.18)).toFixed(3);
    const biasY = +(0.16 + ((pl * 0.9 + 0.08) % 0.16)).toFixed(3);

    return {
      primary: rawPal.primary,
      primaryRich,
      secondary: rawPal.secondary,
      highlight: rawPal.highlight,
      shadow: rawPal.shadow,
      warmth: rawPal.warmth === 'warm' || rawPal.warmth === 'cool' ? rawPal.warmth : 'neutral',
      luma: +((rgbLuma(rawPal.primary) * 0.5 + topLuma * 0.5)).toFixed(3),
      chroma: +chroma.toFixed(3),
      spatialBias: { x: biasX, y: biasY },
      origin: 'palette',
    };
  }

  // Legacy fallback: synthesize harmonious multi-color palette from ambient + glow
  if (isValidRgbTuple(asset.ambient) || isValidRgbTuple(asset.glow)) {
    const baseAmb: RgbTuple = isValidRgbTuple(asset.ambient) ? asset.ambient : [36, 42, 58];
    const baseGlow: RgbTuple = isValidRgbTuple(asset.glow) ? asset.glow : [186, 168, 146];

    const [ah, as, al] = rgbToHsl(baseAmb[0], baseAmb[1], baseAmb[2]);
    const [gh, gs, gl] = rgbToHsl(baseGlow[0], baseGlow[1], baseGlow[2]);
    const chroma = Math.max(rgbChroma(baseAmb), rgbChroma(baseGlow) * 0.8);
    const isGray = chroma < 0.065;

    const primaryRich = isGray
      ? hslToRgb(ah, Math.min(0.1, as), clampNum(al + 0.1, 0.2, 0.34))
      : hslToRgb(
          as < 0.12 && gs > 0.16 ? gh : ah,
          clampNum(Math.max(as, gs * 0.72) * 1.15, 0.18, 0.58),
          clampNum(Math.max(al + 0.14, 0.24), 0.22, 0.4),
        );

    // Derive secondary harmoniously shifted between ambient & glow
    const hueDelta = ((gh - ah + 1.5) % 1) - 0.5;
    const secHue = Math.abs(hueDelta) > 0.06 ? gh : (ah + 0.09) % 1;
    const secondary = isGray
      ? hslToRgb(secHue, Math.min(0.1, as), clampNum(al + 0.08, 0.18, 0.3))
      : hslToRgb(
          secHue,
          clampNum(Math.max(as * 0.85, gs * 0.65), 0.18, 0.48),
          clampNum(Math.max(al + 0.08, gl * 0.45), 0.17, 0.34),
        );

    const shadow = hslToRgb(
      ah,
      isGray ? Math.min(0.08, as) : Math.min(0.3, as * 0.7),
      clampNum(al * 0.45, 0.055, 0.105),
    );

    const warmDiff = baseAmb[0] - baseAmb[2] + (baseGlow[0] - baseGlow[2]) * 0.45;
    const warmth: AmbientPaletteDTO['warmth'] = isGray
      ? 'neutral'
      : warmDiff > 16
        ? 'warm'
        : warmDiff < -16
          ? 'cool'
          : 'neutral';

    return {
      primary: baseAmb,
      primaryRich,
      secondary,
      highlight: baseGlow,
      shadow,
      warmth,
      luma: +((rgbLuma(baseAmb) * 0.5 + topLuma * 0.5)).toFixed(3),
      chroma: +chroma.toFixed(3),
      spatialBias: {
        x: +(0.17 + ((ah * 0.67 + 0.09) % 0.17)).toFixed(3),
        y: +(0.17 + ((al * 0.83 + 0.07) % 0.15)).toFixed(3),
      },
      origin: 'legacy_fallback',
    };
  }

  return DEFAULT_AMBIENT_PALETTE;
}

/**
 * Generates the multi-lobe organic radial gradient string for the unified light field.
 * Uses elliptical asymmetric lobes anchored to real photo palette colors + spatial bias,
 * strictly avoiding harsh uniform circles or high-key washout.
 */
export function buildAmbientFieldGradient(
  palette: ResolvedAmbientPalette,
  params: AmbientParams,
  options: {
    sceneFieldScale?: number;
    tier?: AmbientEffectiveTier;
    cinemaTheme?: 'urban_light' | 'into_nature' | 'everyday_moments' | null;
  } = {},
): string {
  const sceneScale = options.sceneFieldScale ?? 1;
  const tier = options.tier ?? 'high';
  const effectiveStr = clampNum(params.ambientStrength * sceneScale, 0, 1.8);

  if (effectiveStr <= 0.02) {
    return 'radial-gradient(ellipse 100% 100% at 50% 50%, #101216 0%, #0b0d12 100%)';
  }

  const sp = params.spread;
  const sat = params.saturation;
  // Bright-sky / high-key protection: gently dampen background luminance when photo is bright
  const highKeyDamp = palette.luma > 0.65 ? 0.84 : 1;
  const maxLuma = palette.luma > 0.65 ? 0.48 : 0.58;

  const [rr, rg, rb] = tuneAmbientRgb(palette.primaryRich, sat, 12, maxLuma);
  const [sr, sg, sb] = tuneAmbientRgb(palette.secondary, sat, 8, maxLuma * 0.94);
  const [hr, hg, hb] = tuneAmbientRgb(palette.highlight, Math.min(1.5, sat * 0.94), 4, 0.68);
  const [dr, dg, db] = palette.shadow;

  // Deep base canvas color adapted softly for cinema themes
  const baseHex =
    options.cinemaTheme === 'urban_light'
      ? '#05060a'
      : options.cinemaTheme === 'into_nature'
        ? '#070a09'
        : options.cinemaTheme === 'everyday_moments'
          ? '#120f0d'
          : '#0b0d12';

  if (tier === 'reduced') {
    const aSingle = clampNum(0.42 * effectiveStr * highKeyDamp, 0.08, 0.62).toFixed(3);
    return [
      `radial-gradient(ellipse 96% 84% at 48% 36%, rgba(${rr}, ${rg}, ${rb}, ${aSingle}), rgba(${dr}, ${dg}, ${db}, 0.86) 72%, ${baseHex} 100%)`,
    ].join(', ');
  }

  const rx = Math.round(sp * 0.98);
  const ry = Math.round(sp * 0.82);
  const rx2 = Math.round(sp * 0.92);
  const ry2 = Math.round(sp * 0.78);
  const rxHi = Math.round(sp * 0.76);
  const ryHi = Math.round(sp * 0.6);

  const bx = Math.round(palette.spatialBias.x * 100);
  const by = Math.round(palette.spatialBias.y * 100);
  const bx2 = clampNum(100 - bx + 4, 66, 88);
  const by2 = clampNum(100 - by - 2, 66, 86);
  const hiX = clampNum(Math.round(50 + (bx - 22) * 0.6), 38, 64);
  const hiY = clampNum(Math.round(22 + (by - 18) * 0.5), 14, 34);

  const a1Num = clampNum(0.54 * effectiveStr * highKeyDamp, 0.08, 0.82);
  const a2Num = clampNum(0.46 * effectiveStr * highKeyDamp, 0.06, 0.74);
  const a3Num = clampNum(0.28 * effectiveStr * highKeyDamp, 0.04, 0.52);
  const aBase = clampNum(0.76 + (1 - Math.min(1, effectiveStr)) * 0.14, 0.66, 0.92).toFixed(3);

  // Smooth multi-stop eased radial falloff eliminates harsh 2-stop radial edge rings & dark-room banding
  const lobe = (
    rxPct: number,
    ryPct: number,
    cx: number,
    cy: number,
    r: number,
    g: number,
    b: number,
    peak: number,
    endPct: number,
  ) =>
    `radial-gradient(ellipse ${rxPct}% ${ryPct}% at ${cx}% ${cy}%, rgba(${r}, ${g}, ${b}, ${peak.toFixed(3)}) 0%, rgba(${r}, ${g}, ${b}, ${(peak * 0.68).toFixed(3)}) ${Math.round(endPct * 0.32)}%, rgba(${r}, ${g}, ${b}, ${(peak * 0.31).toFixed(3)}) ${Math.round(endPct * 0.62)}%, rgba(${r}, ${g}, ${b}, ${(peak * 0.08).toFixed(3)}) ${Math.round(endPct * 0.84)}%, transparent ${endPct}%)`;

  return [
    lobe(rx, ry, bx, by, rr, rg, rb, a1Num, 76),
    lobe(rx2, ry2, bx2, by2, sr, sg, sb, a2Num, 78),
    lobe(rxHi, ryHi, hiX, hiY, hr, hg, hb, a3Num, 72),
    `radial-gradient(ellipse 108% 102% at 50% 52%, rgba(${dr}, ${dg}, ${db}, ${aBase}) 0%, rgba(${dr}, ${dg}, ${db}, ${(Number(aBase) * 0.88).toFixed(3)}) 56%, ${baseHex} 100%)`,
  ].join(', ');
}
