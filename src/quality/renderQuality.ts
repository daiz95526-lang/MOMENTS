/**
 * MOMENTS. 此刻 — Unified Rendering Quality Control System (Phase 09.1-C Track C)
 *
 * Single source of truth for rendering fidelity across the entire application:
 * - 5 explicit user preferences: `auto` | `eco` | `balanced` | `high` | `ultra`
 * - Device-aware, orientation-invariant safety budgets (reusing `globeQuality.ts`)
 * - Governs 3D Earth resolution/textures/sampling, photographic variant selection,
 *   Cinema image fidelity, and optical ambient/halo/dithering precision
 * - Preserves full semantic independence from Ambient artistic settings (enabled, preset, 5 sliders)
 * - Harmonizes legacy Ambient `performance` preference so zero conflicting states exist
 * - Local browser persistence (`moments.quality.v1`), cross-tab sync, reduced-motion & hidden-tab aware
 */

import { useSyncExternalStore } from 'react';
import type { AmbientEffectiveTier, AmbientPerformancePreference } from '../../shared/ambient';
import {
  collectBrowserGlobeCapabilities,
  resolveGlobeQualityProfile,
  type EffectiveQualityTier,
  type GlobeDeviceCapabilities,
  type GlobeDeviceClass,
  type GlobeQualityProfile,
  type RenderQualityPreference,
} from '../components/globe/globeQuality';

export type { EffectiveQualityTier, RenderQualityPreference };

export interface PhotoQualityPolicy {
  /** Maximum responsive variant width allowed in general browsing `<Photo>` (`srcSet` ceiling) */
  maxBrowsingWidth: number;
  /** Whether full-bleed Hero / Featured Showcase slots may include `viewer_hd` (3840w) when present */
  allowHeroViewerHd: boolean;
  /** Whether Lightbox / PhotoSwipe prioritizes `viewer_hd` (3840w) on HiDPI screens when present */
  preferLightboxHd: boolean;
  /** Cinema playback image tier preference (`compact` <= 960w, `display` <= 1600w, `viewer` <= 2560w, `viewer_hd` <= 3840w) */
  cinemaMaxTier: 'preview' | 'display' | 'viewer' | 'viewer_hd';
  /** Number of upcoming scenes preloaded in CinemaPreloader */
  cinemaPreloadWindow: number;
  /** DPR cap used for photo variant selection */
  photoDprCap: number;
}

export interface OpticalQualityPolicy {
  /** Effective AmbientVisualEngine performance tier (`high` | `balanced` | `reduced`) */
  ambientTier: AmbientEffectiveTier;
  /** Use smooth 5-stop eased radial falloff instead of 2-stop linear alpha decay */
  multiStopGradient: boolean;
  /** Enable ultra-fine static film-grain micro-dither overlay to eliminate 8-bit dark banding */
  microDither: boolean;
  /** Enable refined multi-layer feathering on SpatialHalo */
  refinedHalo: boolean;
  /** Enable subtle specular top-edge optical polish on `.glass` / `.glass-strong` surfaces */
  glassSpecular: boolean;
}

export interface RenderQualitySnapshot {
  preference: RenderQualityPreference;
  effectiveTier: EffectiveQualityTier;
  deviceClass: GlobeDeviceClass;
  reducedMotion: boolean;
  pageHidden: boolean;
  globe: GlobeQualityProfile;
  photo: PhotoQualityPolicy;
  optical: OpticalQualityPolicy;
  safetyCapped: boolean;
  revision: number;
}

export const RENDER_QUALITY_STORAGE_KEY = 'moments.quality.v1';
const LEGACY_AMBIENT_STORAGE_KEY = 'moments.ambient.v1';

export const RENDER_QUALITY_OPTIONS: Array<{
  id: RenderQualityPreference;
  label: string;
  enLabel: string;
  shortDesc: string;
}> = [
  {
    id: 'auto',
    label: '自动',
    enLabel: 'Auto',
    shortDesc: '依据设备与屏幕密度自动匹配最佳安全画质',
  },
  {
    id: 'eco',
    label: '节能',
    enLabel: 'Eco',
    shortDesc: '2K 地球与轻量化光场，最低功耗与内存占用',
  },
  {
    id: 'balanced',
    label: '均衡',
    enLabel: 'Balanced',
    shortDesc: '流畅优先，兼顾清晰照片与多层环境光场',
  },
  {
    id: 'high',
    label: '高画质',
    enLabel: 'High',
    shortDesc: '桌面 8K+21K 地球、16× 过滤、高清影院与防色带光学',
  },
  {
    id: 'ultra',
    label: '极致',
    enLabel: 'Ultra',
    shortDesc: '设备安全预算内的最高精度、超清派生图与光学质感',
  },
];

export const QUALITY_TIER_LABEL: Record<EffectiveQualityTier, string> = {
  eco: '节能',
  balanced: '均衡',
  high: '高画质',
  ultra: '极致',
};

export const QUALITY_PREF_LABEL: Record<RenderQualityPreference, string> = {
  auto: '自动',
  eco: '节能',
  balanced: '均衡',
  high: '高画质',
  ultra: '极致',
};

export function isValidRenderQualityPreference(v: unknown): v is RenderQualityPreference {
  return v === 'auto' || v === 'eco' || v === 'balanced' || v === 'high' || v === 'ultra';
}

export function ambientPrefToQualityPref(pref: AmbientPerformancePreference): RenderQualityPreference {
  if (pref === 'reduced') return 'eco';
  if (pref === 'balanced') return 'balanced';
  if (pref === 'high') return 'high';
  return 'auto';
}

export function qualityPrefToAmbientPref(pref: RenderQualityPreference): AmbientPerformancePreference {
  if (pref === 'eco') return 'reduced';
  if (pref === 'balanced') return 'balanced';
  if (pref === 'high' || pref === 'ultra') return 'high';
  return 'auto';
}

/**
 * Pure policy resolver mapping (device capabilities + user preference + reducedMotion)
 * into concrete 3D Globe, Photography, and Optical rendering parameters.
 */
export function resolveRenderQualityPolicy(
  caps: GlobeDeviceCapabilities,
  preference: RenderQualityPreference,
  reducedMotion: boolean,
): Omit<RenderQualitySnapshot, 'pageHidden' | 'revision'> {
  const globe = resolveGlobeQualityProfile(caps, preference);
  const { deviceClass, effectiveQualityTier } = globe;

  // Photo & Cinema variant selection policy (strictly respects device memory & network safety budgets)
  let photo: PhotoQualityPolicy;
  if (effectiveQualityTier === 'eco') {
    photo = {
      maxBrowsingWidth: deviceClass === 'phone' ? 960 : 1600,
      allowHeroViewerHd: false,
      preferLightboxHd: false,
      cinemaMaxTier: deviceClass === 'phone' ? 'preview' : 'display',
      cinemaPreloadWindow: 2,
      photoDprCap: 1.25,
    };
  } else if (effectiveQualityTier === 'balanced') {
    photo = {
      maxBrowsingWidth: deviceClass === 'phone' ? 1600 : 2560,
      allowHeroViewerHd: false,
      preferLightboxHd: false,
      cinemaMaxTier: deviceClass === 'phone' ? 'preview' : 'display',
      cinemaPreloadWindow: 3,
      photoDprCap: deviceClass === 'phone' ? 1.5 : 1.75,
    };
  } else if (effectiveQualityTier === 'high') {
    photo = {
      maxBrowsingWidth: 2560,
      allowHeroViewerHd: deviceClass === 'desktop',
      preferLightboxHd: deviceClass === 'desktop',
      cinemaMaxTier: deviceClass === 'phone' ? 'display' : 'viewer',
      cinemaPreloadWindow: 3,
      photoDprCap: deviceClass === 'phone' ? 1.75 : 2.0,
    };
  } else {
    // Ultra: highest safe photographic resolution within device class
    photo = {
      maxBrowsingWidth: 2560,
      allowHeroViewerHd: deviceClass !== 'phone',
      preferLightboxHd: deviceClass !== 'phone',
      cinemaMaxTier:
        deviceClass === 'desktop'
          ? 'viewer_hd'
          : deviceClass === 'tablet'
            ? 'viewer'
            : 'display',
      cinemaPreloadWindow: deviceClass === 'phone' ? 3 : 4,
      photoDprCap: deviceClass === 'phone' ? 2.0 : 2.5,
    };
  }

  // Optical ambient / halo / glass / dithering precision (always defers to prefers-reduced-motion)
  const ambientTier: AmbientEffectiveTier = reducedMotion
    ? 'reduced'
    : effectiveQualityTier === 'eco'
      ? 'reduced'
      : effectiveQualityTier === 'balanced'
        ? 'balanced'
        : 'high';

  const optical: OpticalQualityPolicy = {
    ambientTier,
    multiStopGradient: !reducedMotion && effectiveQualityTier !== 'eco',
    microDither: !reducedMotion && (effectiveQualityTier === 'high' || effectiveQualityTier === 'ultra'),
    refinedHalo: !reducedMotion && (effectiveQualityTier === 'high' || effectiveQualityTier === 'ultra'),
    glassSpecular: !reducedMotion && effectiveQualityTier === 'ultra',
  };

  return {
    preference,
    effectiveTier: effectiveQualityTier,
    deviceClass,
    reducedMotion,
    globe,
    photo,
    optical,
    safetyCapped: globe.safetyCapped,
  };
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function loadStoredPreference(): RenderQualityPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(RENDER_QUALITY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { preference?: unknown };
      if (isValidRenderQualityPreference(parsed?.preference)) {
        return parsed.preference;
      }
    }
    // Seamless one-way read of legacy ambient performance preference if user had previously set one
    const legacyRaw = window.localStorage.getItem(LEGACY_AMBIENT_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as { performance?: unknown };
      if (
        legacy?.performance === 'auto' ||
        legacy?.performance === 'high' ||
        legacy?.performance === 'balanced' ||
        legacy?.performance === 'reduced'
      ) {
        return ambientPrefToQualityPref(legacy.performance);
      }
    }
  } catch {
    // Ignore storage read errors in private browsing
  }
  return 'auto';
}

function saveStoredPreference(preference: RenderQualityPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RENDER_QUALITY_STORAGE_KEY,
      JSON.stringify({ preference, version: 1 }),
    );
  } catch {
    // Ignore quota / private browsing errors
  }
}

type Listener = () => void;

class RenderQualityEngine {
  private preference: RenderQualityPreference;
  private reducedMotion: boolean;
  private pageHidden: boolean;
  private maxTextureSize = 16384;
  private revision = 1;
  private listeners = new Set<Listener>();
  private snapshot: RenderQualitySnapshot;
  private envBound = false;

  constructor() {
    this.preference = loadStoredPreference();
    this.reducedMotion = readReducedMotion();
    this.pageHidden = typeof document !== 'undefined' ? document.hidden : false;
    this.snapshot = this.buildSnapshot();
    this.syncRootAttrs(this.snapshot);
    this.bindEnv();
  }

  private bindEnv() {
    if (this.envBound || typeof window === 'undefined') return;
    this.envBound = true;

    if (typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onMotion = (e: MediaQueryListEvent) => {
        if (this.reducedMotion === e.matches) return;
        this.reducedMotion = e.matches;
        this.emit();
      };
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onMotion);
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        const nextHidden = document.hidden;
        if (nextHidden === this.pageHidden) return;
        this.pageHidden = nextHidden;
        this.emit();
      });
    }

    // Recompute safely on resize/orientation change — orientation-invariant classification ensures
    // phone/tablet rotation NEVER upgrades deviceClass or texture tier.
    window.addEventListener(
      'resize',
      () => {
        const next = this.buildSnapshot();
        if (
          next.effectiveTier !== this.snapshot.effectiveTier ||
          next.deviceClass !== this.snapshot.deviceClass ||
          next.globe.tier !== this.snapshot.globe.tier ||
          next.globe.dpr !== this.snapshot.globe.dpr
        ) {
          this.emit();
        }
      },
      { passive: true },
    );

    window.addEventListener('storage', (e: StorageEvent) => {
      if (e.key !== RENDER_QUALITY_STORAGE_KEY) return;
      const nextPref = loadStoredPreference();
      if (nextPref !== this.preference) {
        this.preference = nextPref;
        this.emit();
      }
    });
  }

  private buildSnapshot(): RenderQualitySnapshot {
    const caps = collectBrowserGlobeCapabilities(this.maxTextureSize);
    const resolved = resolveRenderQualityPolicy(caps, this.preference, this.reducedMotion);
    return {
      ...resolved,
      pageHidden: this.pageHidden,
      revision: this.revision,
    };
  }

  private syncRootAttrs(snap: RenderQualitySnapshot) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.renderQualityPref = snap.preference;
    root.dataset.renderQuality = snap.effectiveTier;
    root.dataset.opticalDither = snap.optical.microDither ? 'true' : 'false';
    root.dataset.opticalPrecision = snap.reducedMotion ? 'reduced' : snap.effectiveTier;
    root.dataset.glassSpecular = snap.optical.glassSpecular ? 'true' : 'false';
  }

  private emit() {
    this.revision += 1;
    this.snapshot = this.buildSnapshot();
    this.syncRootAttrs(this.snapshot);
    for (const fn of this.listeners) fn();
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): RenderQualitySnapshot => this.snapshot;

  /** Called by EarthGlobeEngine once real WebGL MAX_TEXTURE_SIZE is probed */
  reportGpuMaxTextureSize(maxTextureSize: number) {
    if (!Number.isFinite(maxTextureSize) || maxTextureSize <= 0) return;
    if (this.maxTextureSize === maxTextureSize) return;
    this.maxTextureSize = maxTextureSize;
    this.emit();
  }

  setPreference(preference: RenderQualityPreference) {
    if (!isValidRenderQualityPreference(preference)) return;
    if (this.preference === preference) return;
    this.preference = preference;
    saveStoredPreference(preference);
    this.emit();
  }

  /** Sync helper invoked when legacy Ambient performance selector changes */
  syncFromAmbientPerformance(pref: AmbientPerformancePreference) {
    const mapped = ambientPrefToQualityPref(pref);
    if (mapped === this.preference) return;
    this.preference = mapped;
    saveStoredPreference(mapped);
    this.emit();
  }

  resetDefaults() {
    if (this.preference === 'auto') return;
    this.preference = 'auto';
    saveStoredPreference('auto');
    this.emit();
  }
}

export const renderQualityEngine = new RenderQualityEngine();

export function useRenderQualitySnapshot(): RenderQualitySnapshot {
  return useSyncExternalStore(renderQualityEngine.subscribe, renderQualityEngine.getSnapshot);
}
