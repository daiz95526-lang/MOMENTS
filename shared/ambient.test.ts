import { describe, expect, it } from 'vitest';
import {
  AMBIENT_PRESETS,
  buildAmbientFieldGradient,
  clampAmbientParams,
  DEFAULT_AMBIENT_PALETTE,
  extractPaletteFromRawRgb,
  resolveAmbientPalette,
  rgbChroma,
  rgbLuma,
  tuneAmbientRgb,
} from './ambient';

function makeSolidImage(w: number, h: number, r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    buf[i * 3] = r;
    buf[i * 3 + 1] = g;
    buf[i * 3 + 2] = b;
  }
  return buf;
}

function makeSplitImage(
  w: number,
  h: number,
  topColor: [number, number, number],
  bottomColor: [number, number, number],
): Uint8Array {
  const buf = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const [r, g, b] = y < h / 2 ? topColor : bottomColor;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 3;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
    }
  }
  return buf;
}

describe('shared/ambient — color science & multi-color palette engine', () => {
  it('extracts distinct multi-color palette from warm-cool split scene (e.g. city sunset)', () => {
    const raw = makeSplitImage(32, 32, [28, 72, 138], [228, 134, 68]);
    const res = extractPaletteFromRawRgb(raw, 32, 32, 3);
    expect(res.ambientPalette.primary).toHaveLength(3);
    expect(res.ambientPalette.secondary).toHaveLength(3);
    expect(res.ambientPalette.highlight).toHaveLength(3);
    expect(res.ambientPalette.shadow).toHaveLength(3);
    // Primary and secondary should reflect distinct hues, not identical flat colors
    const diff =
      Math.abs(res.ambientPalette.primary[0] - res.ambientPalette.secondary[0]) +
      Math.abs(res.ambientPalette.primary[2] - res.ambientPalette.secondary[2]);
    expect(diff).toBeGreaterThan(25);
  });

  it('keeps grayscale / monochrome photography dignified without inventing fake hues', () => {
    const raw = makeSolidImage(24, 24, 128, 128, 128);
    const res = extractPaletteFromRawRgb(raw, 24, 24, 3);
    expect(res.ambientPalette.warmth).toBe('neutral');
    expect(rgbChroma(res.ambientPalette.primary)).toBeLessThan(0.08);
    expect(rgbChroma(res.ambientPalette.secondary)).toBeLessThan(0.08);
    expect(rgbChroma(res.ambientPalette.highlight)).toBeLessThan(0.08);

    const tuned = tuneAmbientRgb(res.ambientPalette.primary, 1.75, 10);
    expect(rgbChroma(tuned)).toBeLessThan(0.08);
  });

  it('protects foreground legibility on high-key bright sky/snow scenes', () => {
    const raw = makeSolidImage(24, 24, 238, 244, 250);
    const res = extractPaletteFromRawRgb(raw, 24, 24, 3);
    expect(res.topLuma).toBeGreaterThan(0.9);
    // Primary ambient & shadow stay strictly dark enough for crisp white foreground text
    expect(rgbLuma(res.ambientPalette.primary)).toBeLessThan(0.32);
    expect(rgbLuma(res.ambientPalette.shadow)).toBeLessThan(0.16);
  });

  it('preserves chromatic breathing on low-key night scenes instead of pure black', () => {
    const raw = makeSplitImage(24, 24, [12, 22, 46], [42, 26, 16]);
    const res = extractPaletteFromRawRgb(raw, 24, 24, 3);
    expect(rgbLuma(res.ambientPalette.primary)).toBeGreaterThan(0.08);
    expect(rgbChroma(res.ambientPalette.highlight)).toBeGreaterThan(0.05);
  });

  it('resolves valid palette, legacy rgb fallback, and null default cleanly', () => {
    expect(resolveAmbientPalette(null).origin).toBe('default');
    expect(resolveAmbientPalette(undefined)).toEqual(DEFAULT_AMBIENT_PALETTE);

    const legacy = resolveAmbientPalette({
      id: 'legacy-1',
      ambient: [46, 56, 82],
      glow: [230, 172, 118],
      topLuma: 0.42,
      ambientPalette: null,
    });
    expect(legacy.origin).toBe('legacy_fallback');
    expect(legacy.primary).toEqual([46, 56, 82]);
    expect(legacy.highlight).toEqual([230, 172, 118]);
    expect(legacy.secondary).toHaveLength(3);

    const native = resolveAmbientPalette({
      id: 'native-1',
      ambient: [40, 52, 74],
      glow: [210, 180, 140],
      topLuma: 0.3,
      ambientPalette: {
        primary: [40, 52, 74],
        secondary: [78, 48, 52],
        highlight: [224, 184, 136],
        shadow: [14, 18, 26],
        warmth: 'cool',
      },
    });
    expect(native.origin).toBe('palette');
    expect(native.warmth).toBe('cool');
    expect(native.primaryRich).toHaveLength(3);
  });

  it('clamps out-of-range custom parameters and generates tier-aware gradients', () => {
    const clamped = clampAmbientParams({
      ambientStrength: 99,
      haloStrength: -5,
      spread: 999,
      saturation: 0.1,
      transitionMs: 50000,
    });
    expect(clamped.ambientStrength).toBe(1.65);
    expect(clamped.haloStrength).toBe(0);
    expect(clamped.spread).toBe(120);
    expect(clamped.saturation).toBe(0.6);
    expect(clamped.transitionMs).toBe(1800);

    const pal = resolveAmbientPalette({
      ambient: [30, 62, 92],
      glow: [240, 190, 130],
    });
    const highGrad = buildAmbientFieldGradient(pal, AMBIENT_PRESETS.balanced, { tier: 'high' });
    const reducedGrad = buildAmbientFieldGradient(pal, AMBIENT_PRESETS.balanced, {
      tier: 'reduced',
    });
    expect(highGrad.split('radial-gradient(').length - 1).toBe(4);
    expect(reducedGrad.split('radial-gradient(').length - 1).toBe(1);
  });
});
