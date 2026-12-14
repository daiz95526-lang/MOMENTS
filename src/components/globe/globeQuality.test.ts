import { describe, expect, it } from 'vitest';
import {
  classifyGlobeDevice,
  estimateTextureGpuMb,
  REGIONAL_EAST_ASIA_PATCH_SPEC,
  resolveGlobeQualityProfile,
  type GlobeDeviceCapabilities,
} from './globeQuality';

describe('globeQuality — unified device adaptive tiering & budget guardrails (OPT-1)', () => {
  // -------------------------------------------------------------------------
  // Positive tests: target device profiles
  // -------------------------------------------------------------------------
  it('retains full 8K + East Asia 21K + 4K clouds on high-performance Windows desktop', () => {
    const profile = resolveGlobeQualityProfile({
      viewportWidth: 1440,
      viewportHeight: 900,
      devicePixelRatio: 1.5,
      maxTextureSize: 16384,
      coarsePointer: false,
      fineHover: true,
      maxTouchPoints: 0,
      deviceMemory: 8,
      hardwareConcurrency: 24,
    });

    expect(profile.deviceClass).toBe('desktop');
    expect(profile.tier).toBe('8k');
    expect(profile.dpr).toBe(1.5);
    expect(profile.maxDpr).toBe(2);
    expect(profile.assets.day.url).toBe('/textures/earth/earth-day-8k.webp');
    expect(profile.assets.night.url).toBe('/textures/earth/earth-night-8k.webp');
    expect(profile.assets.surface.url).toBe('/textures/earth/earth-surface-4k.webp');
    expect(profile.assets.clouds.url).toBe('/textures/earth/earth-clouds-4k.webp');
    expect(profile.regionalPatch.allowed).toBe(true);
    expect(profile.regionalPatch.policy).toBe('eager-near-region');
  });

  it('keeps Windows touchscreen laptop on desktop 8K when deviceMemory & fine hover indicate desktop', () => {
    const profile = resolveGlobeQualityProfile({
      viewportWidth: 1440,
      viewportHeight: 900,
      devicePixelRatio: 2,
      maxTextureSize: 16384,
      coarsePointer: false,
      anyCoarsePointer: true,
      fineHover: true,
      maxTouchPoints: 10,
      deviceMemory: 8,
      hardwareConcurrency: 16,
    });

    expect(profile.deviceClass).toBe('desktop');
    expect(profile.tier).toBe('8k');
    expect(profile.regionalPatch.allowed).toBe(true);
  });

  it('locks iPhone 16 to 2K and DPR<=1.5 in BOTH portrait and landscape with no regional 21K patch', () => {
    const portrait = resolveGlobeQualityProfile({
      viewportWidth: 393,
      viewportHeight: 852,
      devicePixelRatio: 3,
      maxTextureSize: 8192,
      coarsePointer: true,
      anyCoarsePointer: true,
      fineHover: false,
      maxTouchPoints: 5,
      deviceMemory: undefined,
      hardwareConcurrency: 6,
    });

    const landscape = resolveGlobeQualityProfile({
      viewportWidth: 852,
      viewportHeight: 393,
      devicePixelRatio: 3,
      maxTextureSize: 8192,
      coarsePointer: true,
      anyCoarsePointer: true,
      fineHover: false,
      maxTouchPoints: 5,
      deviceMemory: undefined,
      hardwareConcurrency: 6,
    });

    for (const p of [portrait, landscape]) {
      expect(p.deviceClass).toBe('phone');
      expect(p.tier).toBe('2k');
      expect(p.dpr).toBeLessThanOrEqual(1.5);
      expect(p.assets.day.url).toContain('-2k');
      expect(p.assets.clouds.url).toContain('-2k');
      expect(p.regionalPatch.allowed).toBe(false);
      expect(p.regionalPatch.policy).toBe('disabled');
    }
    expect(landscape.tier).toBe(portrait.tier);
    expect(landscape.dpr).toBe(portrait.dpr);
  });

  it('locks iPad Air 7 to 4K and DPR<=1.75 in BOTH portrait and landscape with zoom-gated regional patch', () => {
    const baseIpad: Omit<GlobeDeviceCapabilities, 'viewportWidth' | 'viewportHeight'> = {
      devicePixelRatio: 2,
      maxTextureSize: 8192,
      coarsePointer: false, // Matches Playwright hasTouch:true, isMobile:false emulation too
      anyCoarsePointer: true,
      fineHover: false,
      maxTouchPoints: 5,
      deviceMemory: undefined,
      hardwareConcurrency: 8,
    };

    const portrait = resolveGlobeQualityProfile({
      ...baseIpad,
      viewportWidth: 820,
      viewportHeight: 1180,
    });
    const landscape = resolveGlobeQualityProfile({
      ...baseIpad,
      viewportWidth: 1180,
      viewportHeight: 820,
    });

    for (const p of [portrait, landscape]) {
      expect(p.deviceClass).toBe('tablet');
      expect(p.tier).toBe('4k');
      expect(p.dpr).toBe(1.75);
      expect(p.dpr).toBeLessThanOrEqual(1.75);
      expect(p.assets.day.url).toContain('-4k');
      expect(p.assets.clouds.url).toContain('-2k');
      // Must NOT load desktop 21K patch eagerly on overview; gated to zoom-only + budget
      expect(p.regionalPatch.policy).toBe('zoom-only');
      expect(p.regionalPatch.maxTriggerDistance).toBeLessThanOrEqual(2.3);
      expect(p.estimatedMaxGpuMb).toBeLessThanOrEqual(p.textureBudgetMb);
    }
    expect(landscape.tier).toBe(portrait.tier);
    expect(landscape.dpr).toBe(portrait.dpr);
  });

  // -------------------------------------------------------------------------
  // Negative tests: GPU limits, missing deviceMemory, low memory/cores
  // -------------------------------------------------------------------------
  it('never treats missing deviceMemory as automatically high-end on uncorroborated desktop', () => {
    const safariUnknownDesktop = resolveGlobeQualityProfile({
      viewportWidth: 1440,
      viewportHeight: 900,
      devicePixelRatio: 2,
      maxTextureSize: 8192,
      coarsePointer: false,
      fineHover: true,
      maxTouchPoints: 0,
      deviceMemory: undefined,
      hardwareConcurrency: 4,
    });

    expect(safariUnknownDesktop.deviceClass).toBe('desktop');
    expect(safariUnknownDesktop.tier).toBe('4k');
    expect(safariUnknownDesktop.downgradeReasons).toContain('deviceMemory-missing-conservative-cap');
  });

  it('strictly obeys WebGL MAX_TEXTURE_SIZE hardware limits on all tiers', () => {
    const lowGpuDesktop = resolveGlobeQualityProfile({
      viewportWidth: 2560,
      viewportHeight: 1440,
      devicePixelRatio: 2,
      maxTextureSize: 2048,
      coarsePointer: false,
      fineHover: true,
      maxTouchPoints: 0,
      deviceMemory: 16,
      hardwareConcurrency: 16,
    });

    expect(lowGpuDesktop.tier).toBe('2k');
    expect(lowGpuDesktop.regionalPatch.allowed).toBe(false);
    expect(lowGpuDesktop.downgradeReasons).toContain('maxTextureSize=2048<4096');

    const midGpuDesktop = resolveGlobeQualityProfile({
      viewportWidth: 1920,
      viewportHeight: 1080,
      devicePixelRatio: 1,
      maxTextureSize: 4096,
      coarsePointer: false,
      fineHover: true,
      maxTouchPoints: 0,
      deviceMemory: 16,
      hardwareConcurrency: 16,
    });

    expect(midGpuDesktop.tier).toBe('4k');
    expect(midGpuDesktop.downgradeReasons).toContain('maxTextureSize=4096<8192');

    const lowGpuIpad = resolveGlobeQualityProfile({
      viewportWidth: 1180,
      viewportHeight: 820,
      devicePixelRatio: 2,
      maxTextureSize: 2048,
      coarsePointer: true,
      fineHover: false,
      maxTouchPoints: 5,
      deviceMemory: undefined,
    });
    expect(lowGpuIpad.tier).toBe('2k');
    expect(lowGpuIpad.regionalPatch.allowed).toBe(false);
  });

  it('caps low explicit deviceMemory (<=2GB) to 2K and disables regional patch', () => {
    const lowMemDesktop = resolveGlobeQualityProfile({
      viewportWidth: 1440,
      viewportHeight: 900,
      devicePixelRatio: 2,
      maxTextureSize: 16384,
      coarsePointer: false,
      fineHover: true,
      maxTouchPoints: 0,
      deviceMemory: 2,
      hardwareConcurrency: 8,
    });

    expect(lowMemDesktop.tier).toBe('2k');
    expect(lowMemDesktop.dpr).toBeLessThanOrEqual(1.25);
    expect(lowMemDesktop.regionalPatch.allowed).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Boundary tests: critical widths 820/821/852 & rotation invariance
  // -------------------------------------------------------------------------
  it('handles critical breakpoint widths 820 / 821 / 852 without phone landscape 8K regression', () => {
    for (const width of [820, 821, 852, 932]) {
      const phoneLandscape = resolveGlobeQualityProfile({
        viewportWidth: width,
        viewportHeight: 393,
        devicePixelRatio: 3,
        maxTextureSize: 16384,
        coarsePointer: true,
        fineHover: false,
        maxTouchPoints: 5,
        deviceMemory: undefined,
      });
      expect(phoneLandscape.deviceClass).toBe('phone');
      expect(phoneLandscape.tier).toBe('2k');
      expect(phoneLandscape.dpr).toBeLessThanOrEqual(1.5);
      expect(phoneLandscape.regionalPatch.allowed).toBe(false);
    }

    // Critical 820 vs 821 tablet shortSide boundary
    expect(
      classifyGlobeDevice({
        viewportWidth: 820,
        viewportHeight: 1180,
        devicePixelRatio: 2,
        maxTextureSize: 8192,
        coarsePointer: true,
        fineHover: false,
        maxTouchPoints: 5,
        deviceMemory: undefined,
      }),
    ).toBe('tablet');

    expect(
      classifyGlobeDevice({
        viewportWidth: 1180,
        viewportHeight: 821,
        devicePixelRatio: 2,
        maxTextureSize: 8192,
        coarsePointer: true,
        fineHover: false,
        maxTouchPoints: 5,
        deviceMemory: undefined,
      }),
    ).toBe('tablet');
  });

  it('computes accurate RGBA8+mipmap theoretical budget estimates', () => {
    // 2048*1024*4*(4/3) = 11,184,810.67 bytes = 10.7 MB
    expect(estimateTextureGpuMb(2048, 1024)).toBeCloseTo(10.7, 1);
    expect(REGIONAL_EAST_ASIA_PATCH_SPEC.width).toBe(3000);
    expect(REGIONAL_EAST_ASIA_PATCH_SPEC.height).toBe(2400);
    expect(REGIONAL_EAST_ASIA_PATCH_SPEC.estimatedGpuMb).toBeGreaterThan(35);
  });
});
