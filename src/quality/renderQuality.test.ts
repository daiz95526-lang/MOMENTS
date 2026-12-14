import { describe, expect, it } from 'vitest';
import { selectCinemaImageUrl } from '../../shared/cinema';
import type { MediaAssetDTO } from '../../shared/types';
import {
  resolveGlobeQualityProfile,
  type GlobeDeviceCapabilities,
} from '../components/globe/globeQuality';
import { selectResponsiveVariantsForPolicy } from '../components/photo/Photo';
import {
  ambientPrefToQualityPref,
  qualityPrefToAmbientPref,
  resolveRenderQualityPolicy,
} from './renderQuality';

const DESKTOP_HIGH_END: GlobeDeviceCapabilities = {
  viewportWidth: 1440,
  viewportHeight: 900,
  devicePixelRatio: 2,
  maxTextureSize: 16384,
  coarsePointer: false,
  anyCoarsePointer: false,
  fineHover: true,
  maxTouchPoints: 0,
  deviceMemory: 8,
  hardwareConcurrency: 16,
};

const DESKTOP_DPR1: GlobeDeviceCapabilities = {
  ...DESKTOP_HIGH_END,
  devicePixelRatio: 1,
};

const IPHONE_16_PORTRAIT: GlobeDeviceCapabilities = {
  viewportWidth: 393,
  viewportHeight: 852,
  devicePixelRatio: 3,
  maxTextureSize: 4096,
  coarsePointer: true,
  anyCoarsePointer: true,
  fineHover: false,
  maxTouchPoints: 5,
  deviceMemory: undefined,
  hardwareConcurrency: 6,
};

const IPHONE_16_LANDSCAPE: GlobeDeviceCapabilities = {
  ...IPHONE_16_PORTRAIT,
  viewportWidth: 852,
  viewportHeight: 393,
};

const IPAD_AIR7_PORTRAIT: GlobeDeviceCapabilities = {
  viewportWidth: 820,
  viewportHeight: 1180,
  devicePixelRatio: 2,
  maxTextureSize: 8192,
  coarsePointer: true,
  anyCoarsePointer: true,
  fineHover: false,
  maxTouchPoints: 5,
  deviceMemory: undefined,
  hardwareConcurrency: 8,
};

const IPAD_AIR7_LANDSCAPE: GlobeDeviceCapabilities = {
  ...IPAD_AIR7_PORTRAIT,
  viewportWidth: 1180,
  viewportHeight: 820,
};

const SAMPLE_MULTI_TIER_ASSET: MediaAssetDTO = {
  id: 'asset-hd-01',
  eventId: 'ev-1',
  kind: 'photo',
  width: 6000,
  height: 4000,
  aspectRatio: 1.5,
  frameClass: 'landscape',
  variants: [
    { purpose: 'thumb', format: 'webp', w: 480, h: 320, src: '/media/t/480.webp' },
    { purpose: 'preview', format: 'webp', w: 960, h: 640, src: '/media/t/960.webp' },
    { purpose: 'display', format: 'webp', w: 1600, h: 1067, src: '/media/t/1600.webp' },
    { purpose: 'viewer', format: 'webp', w: 2560, h: 1707, src: '/media/t/2560.webp' },
    { purpose: 'viewer_hd', format: 'webp', w: 3840, h: 2560, src: '/media/t/3840.webp' },
    { purpose: 'original', format: 'jpeg', w: 6000, h: 4000, src: '/media/t/original.jpg' },
    { purpose: 'ambient', format: 'webp', w: 48, h: 32, src: '/media/t/ambient.webp' },
  ],
  thumb: '/media/t/480.webp',
  ambientSrc: '/media/t/ambient.webp',
  lqip: 'data:image/webp;base64,AA==',
  ambient: [30, 40, 60],
  glow: [200, 180, 140],
  topLuma: 0.3,
  leftLuma: 0.3,
  visibility: 'public',
  caption: 'Test HD Photo',
  tags: [],
  takenAt: null,
  takenPrecision: 'unknown',
  focal: { x: 0.5, y: 0.5 },
  mobileFocal: null,
  isFeatured: false,
  galleryCaption: null,
  place: null,
  exif: null,
  hasOriginalAccess: false,
  originalUrl: null,
  source: 'archive',
};

describe('Phase 09.1-C Unified Render Quality Policy', () => {
  it('provides distinct, monotonic fidelity progression across Eco / Balanced / High / Ultra on desktop', () => {
    const eco = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'eco', false);
    const bal = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'balanced', false);
    const high = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'high', false);
    const ultra = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'ultra', false);
    const auto = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'auto', false);

    // Auto resolves to High on capable desktop (preserving 8K + 21K flagship quality)
    expect(auto.effectiveTier).toBe('high');
    expect(auto.globe.tier).toBe('8k');
    expect(auto.globe.regionalPatch.policy).toBe('eager-near-region');

    // Clear progression across tiers
    expect(eco.globe.tier).toBe('2k');
    expect(eco.globe.anisotropyCap).toBe(2);
    expect(eco.globe.regionalPatch.allowed).toBe(false);
    expect(eco.optical.ambientTier).toBe('reduced');
    expect(eco.optical.microDither).toBe(false);

    expect(bal.globe.tier).toBe('4k');
    expect(bal.globe.dpr).toBe(1.5);
    expect(bal.globe.anisotropyCap).toBe(8);
    expect(bal.globe.regionalPatch.policy).toBe('zoom-only');
    expect(bal.optical.ambientTier).toBe('balanced');
    expect(bal.optical.multiStopGradient).toBe(true);
    expect(bal.optical.microDither).toBe(false);

    expect(high.globe.tier).toBe('8k');
    expect(high.globe.dpr).toBe(2);
    expect(high.globe.anisotropyCap).toBe(16);
    expect(high.globe.shaderDither).toBe(true);
    expect(high.globe.sphereSegments.width).toBe(176);
    expect(high.photo.cinemaMaxTier).toBe('viewer');
    expect(high.optical.ambientTier).toBe('high');
    expect(high.optical.microDither).toBe(true);
    expect(high.optical.glassSpecular).toBe(false);

    expect(ultra.globe.tier).toBe('8k');
    expect(ultra.globe.dpr).toBeGreaterThan(high.globe.dpr);
    expect(ultra.globe.anisotropyCap).toBe(16);
    expect(ultra.globe.sphereSegments.width).toBe(224);
    expect(ultra.photo.cinemaMaxTier).toBe('viewer_hd');
    expect(ultra.optical.glassSpecular).toBe(true);
  });

  it('safely supersamples Desktop DPR=1 under Ultra while respecting pixel ceiling', () => {
    const high1x = resolveGlobeQualityProfile(DESKTOP_DPR1, 'high');
    const ultra1x = resolveGlobeQualityProfile(DESKTOP_DPR1, 'ultra');
    expect(high1x.dpr).toBe(1);
    expect(ultra1x.dpr).toBe(1.5);
    expect(1440 * 900 * ultra1x.dpr * ultra1x.dpr).toBeLessThanOrEqual(6_250_000);
  });

  it('enforces iPhone 16 safety ceiling even under Ultra and stays orientation-invariant', () => {
    const portraitUltra = resolveRenderQualityPolicy(IPHONE_16_PORTRAIT, 'ultra', false);
    const landscapeUltra = resolveRenderQualityPolicy(IPHONE_16_LANDSCAPE, 'ultra', false);

    for (const p of [portraitUltra, landscapeUltra]) {
      expect(p.deviceClass).toBe('phone');
      expect(p.globe.tier).toBe('2k');
      expect(p.globe.dpr).toBeLessThanOrEqual(1.5);
      expect(p.globe.regionalPatch.allowed).toBe(false);
      expect(p.globe.textureBudgetMb).toBeLessThanOrEqual(64);
      expect(p.safetyCapped).toBe(true);
      expect(p.photo.allowHeroViewerHd).toBe(false);
      expect(p.photo.cinemaMaxTier).toBe('display');
    }
    expect(portraitUltra.globe.tier).toBe(landscapeUltra.globe.tier);
    expect(portraitUltra.globe.dpr).toBe(landscapeUltra.globe.dpr);
  });

  it('enforces iPad Air 7 safety ceiling even under Ultra and stays orientation-invariant', () => {
    const portraitUltra = resolveRenderQualityPolicy(IPAD_AIR7_PORTRAIT, 'ultra', false);
    const landscapeUltra = resolveRenderQualityPolicy(IPAD_AIR7_LANDSCAPE, 'ultra', false);

    for (const p of [portraitUltra, landscapeUltra]) {
      expect(p.deviceClass).toBe('tablet');
      expect(p.globe.tier).toBe('4k');
      expect(p.globe.dpr).toBeLessThanOrEqual(1.75);
      expect(p.globe.regionalPatch.policy).toBe('zoom-only');
      expect(p.globe.textureBudgetMb).toBeLessThanOrEqual(160);
      expect(p.safetyCapped).toBe(true);
    }
    expect(portraitUltra.globe.tier).toBe(landscapeUltra.globe.tier);
    expect(portraitUltra.globe.dpr).toBe(landscapeUltra.globe.dpr);
  });

  it('respects prefers-reduced-motion across all tiers including Ultra', () => {
    const ultraReduced = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'ultra', true);
    expect(ultraReduced.optical.ambientTier).toBe('reduced');
    expect(ultraReduced.optical.microDither).toBe(false);
    expect(ultraReduced.optical.glassSpecular).toBe(false);
  });

  it('selects photography and cinema variants strictly from derivatives without ever leaking original', () => {
    const eco = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'eco', false);
    const bal = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'balanced', false);
    const high = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'high', false);
    const ultra = resolveRenderQualityPolicy(DESKTOP_HIGH_END, 'ultra', false);

    // Cinema progression: display -> display -> viewer -> viewer_hd
    expect(selectCinemaImageUrl(SAMPLE_MULTI_TIER_ASSET, false, eco.photo.cinemaMaxTier)).toBe('/media/t/1600.webp');
    expect(selectCinemaImageUrl(SAMPLE_MULTI_TIER_ASSET, false, bal.photo.cinemaMaxTier)).toBe('/media/t/1600.webp');
    expect(selectCinemaImageUrl(SAMPLE_MULTI_TIER_ASSET, false, high.photo.cinemaMaxTier)).toBe('/media/t/2560.webp');
    expect(selectCinemaImageUrl(SAMPLE_MULTI_TIER_ASSET, false, ultra.photo.cinemaMaxTier)).toBe('/media/t/3840.webp');

    // Standard browsing never includes original or viewer_hd; Hero includes viewer_hd in High/Ultra
    const stdUltra = selectResponsiveVariantsForPolicy(SAMPLE_MULTI_TIER_ASSET, ultra.photo, 'standard');
    expect(stdUltra.some((v) => v.purpose === 'original' || v.purpose === 'viewer_hd')).toBe(false);

    const heroUltra = selectResponsiveVariantsForPolicy(SAMPLE_MULTI_TIER_ASSET, ultra.photo, 'hero');
    expect(heroUltra.some((v) => v.purpose === 'viewer_hd')).toBe(true);
    expect(heroUltra.some((v) => v.purpose === 'original' || v.purpose === 'ambient')).toBe(false);

    const heroEco = selectResponsiveVariantsForPolicy(SAMPLE_MULTI_TIER_ASSET, eco.photo, 'hero');
    expect(heroEco.some((v) => v.purpose === 'viewer_hd')).toBe(false);
  });

  it('maintains coherent bidirectional mapping with Ambient performance tiers', () => {
    expect(ambientPrefToQualityPref('reduced')).toBe('eco');
    expect(ambientPrefToQualityPref('balanced')).toBe('balanced');
    expect(ambientPrefToQualityPref('high')).toBe('high');
    expect(ambientPrefToQualityPref('auto')).toBe('auto');

    expect(qualityPrefToAmbientPref('eco')).toBe('reduced');
    expect(qualityPrefToAmbientPref('balanced')).toBe('balanced');
    expect(qualityPrefToAmbientPref('high')).toBe('high');
    expect(qualityPrefToAmbientPref('ultra')).toBe('high');
    expect(qualityPrefToAmbientPref('auto')).toBe('auto');
  });
});
