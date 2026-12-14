/**
 * MOMENTS. 此刻 — Unified Earth Globe Device Quality & Resource Budget Resolver
 * (Phase 09.1-B OPT-1 + Phase 09.1-C 5-Tier High-Fidelity Extension)
 *
 * Pure, deterministic, orientation-invariant quality decision engine that combines:
 * - User rendering quality preference (`auto` | `eco` | `balanced` | `high` | `ultra`)
 * - Viewport short/long side (prevents landscape phone/tablet accidental desktop 8K upgrade)
 * - Touch & pointer capabilities (coarse pointer, fine hover, maxTouchPoints)
 * - Device Pixel Ratio & safe pixel ceiling (clamped per device class)
 * - Actual WebGL MAX_TEXTURE_SIZE hardware limit
 * - Actual texture pixel dimensions & estimated RGBA8 + Mipmap memory budget
 * - Honest handling of missing `navigator.deviceMemory` (Safari/WebKit/Firefox never assumed high-end)
 *
 * Safety invariant: `ultra` always means the highest safe fidelity within the current device's
 * hardware/memory budget — NEVER bypassing phone (2K / DPR <= 1.5) or tablet (4K / DPR <= 1.75) limits.
 */

export type RenderQualityPreference = 'auto' | 'eco' | 'balanced' | 'high' | 'ultra';
export type EffectiveQualityTier = 'eco' | 'balanced' | 'high' | 'ultra';
export type GlobeTextureTier = '8k' | '4k' | '2k';
export type GlobeDeviceClass = 'phone' | 'tablet' | 'desktop';
export type RegionalPatchPolicy = 'eager-near-region' | 'zoom-only' | 'disabled';

export interface GlobeTextureSpec {
  url: string;
  width: number;
  height: number;
  estimatedGpuMb: number;
}

export interface GlobeTierAssetSet {
  day: GlobeTextureSpec;
  night: GlobeTextureSpec;
  surface: GlobeTextureSpec;
  clouds: GlobeTextureSpec;
  baseEstimatedGpuMb: number;
  maxTextureDimension: number;
}

export interface GlobeDeviceCapabilities {
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
  maxTextureSize: number;
  coarsePointer: boolean;
  anyCoarsePointer?: boolean;
  fineHover?: boolean;
  maxTouchPoints: number;
  /** `undefined` on Safari / WebKit / Firefox; NEVER blindly treated as >= 8 GB */
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

export interface GlobeQualityProfile {
  requestedPreference: RenderQualityPreference;
  effectiveQualityTier: EffectiveQualityTier;
  deviceClass: GlobeDeviceClass;
  tier: GlobeTextureTier;
  /** Settled full-precision DPR within device pixel budget */
  dpr: number;
  maxDpr: number;
  /** Dynamic resolution multiplier applied during active drag/zoom/flight (1.0 = disabled) */
  interactiveDprScale: number;
  /** Maximum anisotropic filtering taps requested (clamped to WebGL MAX_TEXTURE_MAX_ANISOTROPY_EXT) */
  anisotropyCap: number;
  /** Sub-LSB Interleaved Gradient Noise dithering to remove 8-bit dark limb & terminator banding */
  shaderDither: boolean;
  /** Enhanced optical micro-relief & sunlit cloud scattering precision */
  opticalRefinement: boolean;
  powerPreference: 'default' | 'high-performance';
  sphereSegments: { width: number; height: number };
  surfaceTexel: { x: number; y: number };
  assets: GlobeTierAssetSet;
  regionalPatch: {
    policy: RegionalPatchPolicy;
    allowed: boolean;
    maxTriggerDistance: number;
    spec: GlobeTextureSpec;
  };
  textureBudgetMb: number;
  estimatedBaseGpuMb: number;
  estimatedMaxGpuMb: number;
  /** True if requested preference exceeded device safety bounds and was safely clamped */
  safetyCapped: boolean;
  downgradeReasons: string[];
}

const BYTES_PER_RGBA8_PIXEL_WITH_MIPMAPS = 4 * (4 / 3);
const DESKTOP_ULTRA_MAX_PIXELS = 6_250_000; // ~2500×2500 or 3125×2000 safe GPU fill cap
const DESKTOP_HIGH_MAX_PIXELS = 5_400_000;

export function estimateTextureGpuMb(width: number, height: number): number {
  const bytes = width * height * BYTES_PER_RGBA8_PIXEL_WITH_MIPMAPS;
  return +(bytes / (1024 * 1024)).toFixed(1);
}

function makeTex(url: string, width: number, height: number): GlobeTextureSpec {
  return {
    url,
    width,
    height,
    estimatedGpuMb: estimateTextureGpuMb(width, height),
  };
}

export const REGIONAL_EAST_ASIA_PATCH_SPEC: GlobeTextureSpec = makeTex(
  '/textures/earth/earth-east-asia-hd.webp',
  3000,
  2400,
);

function buildTierAssets(tier: GlobeTextureTier, deviceClass: GlobeDeviceClass): GlobeTierAssetSet {
  if (tier === '8k') {
    const day = makeTex('/textures/earth/earth-day-8k.webp', 8192, 4096);
    const night = makeTex('/textures/earth/earth-night-8k.webp', 8192, 4096);
    const surface = makeTex('/textures/earth/earth-surface-4k.webp', 4096, 2048);
    const clouds = makeTex('/textures/earth/earth-clouds-4k.webp', 4096, 2048);
    return {
      day,
      night,
      surface,
      clouds,
      baseEstimatedGpuMb: +(
        day.estimatedGpuMb +
        night.estimatedGpuMb +
        surface.estimatedGpuMb +
        clouds.estimatedGpuMb
      ).toFixed(1),
      maxTextureDimension: 8192,
    };
  }
  if (tier === '4k') {
    const day = makeTex('/textures/earth/earth-day-4k.webp', 4096, 2048);
    const night = makeTex('/textures/earth/earth-night-4k.webp', 4096, 2048);
    const surface = makeTex('/textures/earth/earth-surface-2k.webp', 2048, 1024);
    // Desktop 4K keeps 4K clouds; tablet 4K uses 2K clouds to keep total footprint comfortably inside iPadOS budget
    const clouds =
      deviceClass === 'desktop'
        ? makeTex('/textures/earth/earth-clouds-4k.webp', 4096, 2048)
        : makeTex('/textures/earth/earth-clouds-2k.webp', 2048, 1024);
    return {
      day,
      night,
      surface,
      clouds,
      baseEstimatedGpuMb: +(
        day.estimatedGpuMb +
        night.estimatedGpuMb +
        surface.estimatedGpuMb +
        clouds.estimatedGpuMb
      ).toFixed(1),
      maxTextureDimension: 4096,
    };
  }
  const day = makeTex('/textures/earth/earth-day-2k.webp', 2048, 1024);
  const night = makeTex('/textures/earth/earth-night-2k.webp', 2048, 1024);
  const surface = makeTex('/textures/earth/earth-surface-2k.webp', 2048, 1024);
  const clouds = makeTex('/textures/earth/earth-clouds-2k.webp', 2048, 1024);
  return {
    day,
    night,
    surface,
    clouds,
    baseEstimatedGpuMb: +(
      day.estimatedGpuMb +
      night.estimatedGpuMb +
      surface.estimatedGpuMb +
      clouds.estimatedGpuMb
    ).toFixed(1),
    maxTextureDimension: 2048,
  };
}

/**
 * Classifies device strictly using orientation-invariant viewport dimensions (shortSide/longSide)
 * plus pointer/touch/memory signals so rotating a phone or tablet NEVER upgrades its class.
 */
export function classifyGlobeDevice(caps: GlobeDeviceCapabilities): GlobeDeviceClass {
  const w = Math.max(1, Number.isFinite(caps.viewportWidth) ? caps.viewportWidth : 1024);
  const h = Math.max(1, Number.isFinite(caps.viewportHeight) ? caps.viewportHeight : 768);
  const shortSide = Math.min(w, h);
  const fineHover = caps.fineHover ?? !caps.coarsePointer;
  const hasTouch = caps.maxTouchPoints > 0 || caps.coarsePointer || Boolean(caps.anyCoarsePointer);

  // Phones (e.g. iPhone 16: 393×852 or 852×393 -> shortSide = 393)
  if (shortSide <= 540 || (caps.coarsePointer && shortSide <= 600)) {
    return 'phone';
  }

  // Tablets (e.g. iPad Air 7: 820×1180 or 1180×820 -> shortSide = 820, touch, missing deviceMemory on Safari)
  // Note: Windows touch laptops have defined deviceMemory + fineHover=true + coarsePointer=false, so they remain 'desktop'.
  const isTouchPrimaryTablet = caps.coarsePointer && !fineHover && shortSide <= 1120;
  const isSafariIpadLike =
    hasTouch && shortSide <= 1050 && (caps.deviceMemory === undefined || !fineHover);
  if (isTouchPrimaryTablet || isSafariIpadLike) {
    return 'tablet';
  }

  return 'desktop';
}

const TIER_ORDER: GlobeTextureTier[] = ['2k', '4k', '8k'];

function minTier(a: GlobeTextureTier, b: GlobeTextureTier): GlobeTextureTier {
  return TIER_ORDER.indexOf(a) <= TIER_ORDER.indexOf(b) ? a : b;
}

function clampDprToPixelBudget(
  targetDpr: number,
  viewportW: number,
  viewportH: number,
  maxPixels: number,
): number {
  const cssPixels = Math.max(1, viewportW * viewportH);
  const budgetDpr = Math.sqrt(maxPixels / cssPixels);
  return +Math.max(1, Math.min(targetDpr, budgetDpr)).toFixed(2);
}

/**
 * Resolves the safe, orientation-invariant Earth Globe quality profile for a given device
 * and user rendering quality preference (`auto` | `eco` | `balanced` | `high` | `ultra`).
 */
export function resolveGlobeQualityProfile(
  caps: GlobeDeviceCapabilities,
  preference: RenderQualityPreference = 'auto',
): GlobeQualityProfile {
  const downgradeReasons: string[] = [];
  const deviceClass = classifyGlobeDevice(caps);
  const vpW = Math.max(1, Number.isFinite(caps.viewportWidth) ? caps.viewportWidth : 1024);
  const vpH = Math.max(1, Number.isFinite(caps.viewportHeight) ? caps.viewportHeight : 768);
  const shortSide = Math.min(vpW, vpH);
  const longSide = Math.max(vpW, vpH);
  const maxTex = Math.max(0, Number.isFinite(caps.maxTextureSize) ? caps.maxTextureSize : 2048);
  const rawDpr = Math.max(1, Number.isFinite(caps.devicePixelRatio) ? caps.devicePixelRatio : 1);
  const mem =
    typeof caps.deviceMemory === 'number' && Number.isFinite(caps.deviceMemory) && caps.deviceMemory > 0
      ? caps.deviceMemory
      : undefined;
  const cores =
    typeof caps.hardwareConcurrency === 'number' &&
    Number.isFinite(caps.hardwareConcurrency) &&
    caps.hardwareConcurrency > 0
      ? caps.hardwareConcurrency
      : undefined;

  // 1. Hardware & device-class safety ceilings (never violated even under `ultra`)
  let safeMaxTier: GlobeTextureTier;
  let safeMaxDpr: number;
  let safeTextureBudgetMb: number;

  if (deviceClass === 'phone') {
    safeMaxTier = '2k';
    safeMaxDpr = 1.5;
    safeTextureBudgetMb = 64;
  } else if (deviceClass === 'tablet') {
    safeMaxTier = '4k';
    safeMaxDpr = 1.75;
    safeTextureBudgetMb = 160;
  } else {
    safeMaxDpr = preference === 'ultra' ? 2.5 : 2;
    if (mem !== undefined) {
      if (mem >= 4) {
        safeMaxTier = '8k';
        safeTextureBudgetMb = 520;
      } else if (mem > 2) {
        safeMaxTier = '4k';
        safeTextureBudgetMb = 220;
        downgradeReasons.push(`deviceMemory=${mem}GB<4GB`);
      } else {
        safeMaxTier = '2k';
        safeTextureBudgetMb = 80;
        downgradeReasons.push(`deviceMemory=${mem}GB<=2GB`);
      }
    } else {
      // Missing navigator.deviceMemory (e.g. Safari/Firefox) MUST NOT be blindly assumed high-end.
      // Only promote to 8K on non-touch desktop when corroborated by >=16384 GPU texture limit + >=8 CPU threads + desktop viewport
      // (supports 1080p laptops at 125% scaling where innerHeight is ~720-760px).
      const corroboratedHighEndDesktop =
        maxTex >= 16384 &&
        (cores ?? 0) >= 8 &&
        shortSide >= 640 &&
        longSide >= 1100 &&
        caps.maxTouchPoints === 0;
      if (corroboratedHighEndDesktop) {
        safeMaxTier = '8k';
        safeTextureBudgetMb = 520;
      } else {
        safeMaxTier = '4k';
        safeTextureBudgetMb = 220;
        downgradeReasons.push('deviceMemory-missing-conservative-cap');
      }
    }
  }

  // 2. Apply explicit low-memory / low-core safety caps across all device classes
  if (mem !== undefined && mem <= 2) {
    safeMaxTier = minTier(safeMaxTier, '2k');
    safeMaxDpr = Math.min(safeMaxDpr, 1.25);
    safeTextureBudgetMb = Math.min(safeTextureBudgetMb, 64);
    if (!downgradeReasons.includes(`deviceMemory=${mem}GB<=2GB`)) {
      downgradeReasons.push(`deviceMemory=${mem}GB<=2GB`);
    }
  } else if (mem !== undefined && mem < 4 && safeMaxTier === '8k') {
    safeMaxTier = '4k';
    safeTextureBudgetMb = Math.min(safeTextureBudgetMb, 200);
    downgradeReasons.push(`deviceMemory=${mem}GB<4GB`);
  }

  if (cores !== undefined && cores <= 2 && safeMaxTier !== '2k') {
    safeMaxTier = '2k';
    safeMaxDpr = Math.min(safeMaxDpr, 1.5);
    safeTextureBudgetMb = Math.min(safeTextureBudgetMb, 80);
    downgradeReasons.push(`hardwareConcurrency=${cores}<=2`);
  }

  // 3. Enforce actual WebGL MAX_TEXTURE_SIZE hardware limit against asset dimensions
  if (safeMaxTier === '8k' && maxTex < 8192) {
    safeMaxTier = '4k';
    downgradeReasons.push(`maxTextureSize=${maxTex}<8192`);
  }
  if (safeMaxTier === '4k' && maxTex < 4096) {
    safeMaxTier = '2k';
    downgradeReasons.push(`maxTextureSize=${maxTex}<4096`);
  }

  // 4. Resolve effective quality tier (`eco` | `balanced` | `high` | `ultra`) from preference + hardware
  let effectiveQualityTier: EffectiveQualityTier;
  if (preference === 'auto') {
    if ((mem !== undefined && mem <= 2) || (cores !== undefined && cores <= 2)) {
      effectiveQualityTier = 'eco';
    } else if (deviceClass === 'phone') {
      effectiveQualityTier = 'balanced';
    } else if (deviceClass === 'tablet') {
      effectiveQualityTier = 'high';
    } else if (safeMaxTier === '8k') {
      effectiveQualityTier = 'high';
    } else {
      effectiveQualityTier = 'balanced';
    }
  } else {
    effectiveQualityTier = preference;
  }

  // 5. Map effectiveQualityTier onto desired Earth texture tier, DPR cap, anisotropy, tessellation, and optical precision
  let desiredTier: GlobeTextureTier;
  let desiredMaxDpr: number;
  let anisotropyCap: number;
  let interactiveDprScale: number;
  let shaderDither: boolean;
  let opticalRefinement: boolean;

  if (effectiveQualityTier === 'eco') {
    desiredTier = '2k';
    desiredMaxDpr = deviceClass === 'phone' ? 1.0 : 1.25;
    anisotropyCap = 2;
    interactiveDprScale = 1.0;
    shaderDither = false;
    opticalRefinement = false;
  } else if (effectiveQualityTier === 'balanced') {
    desiredTier = deviceClass === 'phone' ? '2k' : '4k';
    desiredMaxDpr = deviceClass === 'phone' ? 1.5 : deviceClass === 'tablet' ? 1.5 : 1.5;
    anisotropyCap = deviceClass === 'phone' ? 4 : 8;
    interactiveDprScale = deviceClass === 'phone' ? 0.85 : 0.82;
    shaderDither = false;
    opticalRefinement = false;
  } else if (effectiveQualityTier === 'high') {
    desiredTier = '8k';
    desiredMaxDpr = deviceClass === 'phone' ? 1.5 : deviceClass === 'tablet' ? 1.75 : 2.0;
    anisotropyCap = deviceClass === 'phone' ? 8 : deviceClass === 'tablet' ? 8 : 16;
    interactiveDprScale = deviceClass === 'desktop' ? 0.88 : 0.84;
    shaderDither = true;
    opticalRefinement = true;
  } else {
    // `ultra`: highest safe fidelity within current device hardware & memory budget
    desiredTier = '8k';
    desiredMaxDpr = deviceClass === 'phone' ? 1.5 : deviceClass === 'tablet' ? 1.75 : 2.5;
    anisotropyCap = deviceClass === 'phone' ? 8 : deviceClass === 'tablet' ? 12 : 16;
    interactiveDprScale = deviceClass === 'desktop' ? 0.92 : 0.86;
    shaderDither = true;
    opticalRefinement = true;
  }

  // Clamp desired tier & DPR strictly to device safety ceilings
  let tier = minTier(desiredTier, safeMaxTier);
  const maxDpr = Math.min(desiredMaxDpr, safeMaxDpr);
  const textureBudgetMb = safeTextureBudgetMb;

  let safetyCapped = false;
  if (TIER_ORDER.indexOf(tier) < TIER_ORDER.indexOf(desiredTier)) {
    safetyCapped = true;
    if (deviceClass === 'phone' && !downgradeReasons.includes('phone-safety-cap-2k')) {
      downgradeReasons.push('phone-safety-cap-2k');
    } else if (deviceClass === 'tablet' && !downgradeReasons.includes('tablet-safety-cap-4k')) {
      downgradeReasons.push('tablet-safety-cap-4k');
    }
  }

  // 6. Enforce texture budget against actual tier asset footprint
  let assets = buildTierAssets(tier, deviceClass);
  if (tier === '8k' && assets.baseEstimatedGpuMb > textureBudgetMb) {
    tier = '4k';
    assets = buildTierAssets(tier, deviceClass);
    safetyCapped = true;
    downgradeReasons.push(`budget=${textureBudgetMb}MB`);
  }
  if (tier === '4k' && assets.baseEstimatedGpuMb > textureBudgetMb) {
    tier = '2k';
    assets = buildTierAssets(tier, deviceClass);
    safetyCapped = true;
    downgradeReasons.push(`budget=${textureBudgetMb}MB`);
  }

  // 7. Regional 21K East Asia HD patch policy: independently gated by tier, maxTextureSize, asset size, and budget
  const patchRequiredTex = Math.max(
    REGIONAL_EAST_ASIA_PATCH_SPEC.width,
    REGIONAL_EAST_ASIA_PATCH_SPEC.height,
  );
  const fitsGpuLimit = maxTex >= 4096 && maxTex >= patchRequiredTex;
  const fitsMemoryBudget =
    assets.baseEstimatedGpuMb + REGIONAL_EAST_ASIA_PATCH_SPEC.estimatedGpuMb <= textureBudgetMb;
  const lowExplicitMemory = mem !== undefined && mem < 4;

  let regionalPolicy: RegionalPatchPolicy = 'disabled';
  let maxTriggerDistance = 0;

  if (fitsGpuLimit && fitsMemoryBudget && !lowExplicitMemory && effectiveQualityTier !== 'eco') {
    if (deviceClass === 'desktop' && tier !== '2k') {
      if (effectiveQualityTier === 'balanced' && preference === 'balanced') {
        // Explicit Balanced mode streams 21K regional patch on zoom to keep overview lightweight
        regionalPolicy = 'zoom-only';
        maxTriggerDistance = 2.45;
      } else {
        regionalPolicy = 'eager-near-region';
        maxTriggerDistance = 4.25;
      }
    } else if (deviceClass === 'tablet' && tier === '4k') {
      // Tablets NEVER load the desktop 21K patch unconditionally on globe overview;
      // only stream on-demand when zoomed close into East Asia and within budget.
      regionalPolicy = 'zoom-only';
      maxTriggerDistance = 2.25;
    }
  }

  const regionalAllowed = regionalPolicy !== 'disabled';
  const estimatedMaxGpuMb = +(
    assets.baseEstimatedGpuMb + (regionalAllowed ? REGIONAL_EAST_ASIA_PATCH_SPEC.estimatedGpuMb : 0)
  ).toFixed(1);

  // 8. Compute settled DPR:
  // In Desktop Ultra, gently supersample low-DPR (1.0x) screens up to 1.5x (or native DPR up to 2.5x on HiDPI)
  // while strictly staying inside the desktop safe pixel ceiling (~6.25M pixels).
  let targetDpr = Math.min(rawDpr, maxDpr);
  if (deviceClass === 'desktop' && effectiveQualityTier === 'ultra' && !safetyCapped) {
    const ultraFloor = rawDpr < 1.5 ? 1.5 : Math.min(rawDpr * 1.125, maxDpr);
    targetDpr = Math.min(Math.max(targetDpr, ultraFloor), maxDpr);
    targetDpr = clampDprToPixelBudget(targetDpr, vpW, vpH, DESKTOP_ULTRA_MAX_PIXELS);
  } else if (deviceClass === 'desktop' && effectiveQualityTier === 'high') {
    targetDpr = clampDprToPixelBudget(targetDpr, vpW, vpH, DESKTOP_HIGH_MAX_PIXELS);
  }
  const dpr = +Math.min(targetDpr, maxDpr).toFixed(2);

  // 9. Sphere tessellation: smoother planetary horizon & Rayleigh limb in High/Ultra on desktop
  const sphereSegments =
    deviceClass === 'desktop' && effectiveQualityTier === 'ultra' && tier === '8k'
      ? { width: 224, height: 168 }
      : deviceClass === 'desktop' && effectiveQualityTier === 'high' && tier === '8k'
        ? { width: 176, height: 132 }
        : tier === '8k'
          ? { width: 144, height: 108 }
          : tier === '4k'
            ? { width: 128, height: 96 }
            : { width: 96, height: 64 };

  const surfaceTexel =
    assets.surface.width >= 4096
      ? { x: 1 / 4096, y: 1 / 2048 }
      : { x: 1 / 2048, y: 1 / 1024 };

  return {
    requestedPreference: preference,
    effectiveQualityTier,
    deviceClass,
    tier,
    dpr,
    maxDpr,
    interactiveDprScale,
    anisotropyCap,
    shaderDither,
    opticalRefinement,
    powerPreference:
      deviceClass === 'desktop' && effectiveQualityTier !== 'eco' ? 'high-performance' : 'default',
    sphereSegments,
    surfaceTexel,
    assets,
    regionalPatch: {
      policy: regionalPolicy,
      allowed: regionalAllowed,
      maxTriggerDistance,
      spec: REGIONAL_EAST_ASIA_PATCH_SPEC,
    },
    textureBudgetMb,
    estimatedBaseGpuMb: assets.baseEstimatedGpuMb,
    estimatedMaxGpuMb,
    safetyCapped,
    downgradeReasons,
  };
}

/**
 * Collects live browser/WebGL device capabilities for `resolveGlobeQualityProfile`.
 */
export function collectBrowserGlobeCapabilities(maxTextureSize: number): GlobeDeviceCapabilities {
  const hasWindow = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';
  const mm = hasWindow && typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null;

  const coarsePointer = Boolean(mm?.('(pointer: coarse)').matches);
  const anyCoarsePointer = Boolean(mm?.('(any-pointer: coarse)').matches);
  const fineHover = Boolean(mm?.('(hover: hover) and (pointer: fine)').matches);
  const navExt = hasNav
    ? (navigator as Navigator & { deviceMemory?: number; maxTouchPoints?: number })
    : undefined;

  return {
    viewportWidth: hasWindow ? window.innerWidth : 1440,
    viewportHeight: hasWindow ? window.innerHeight : 900,
    devicePixelRatio: hasWindow ? window.devicePixelRatio || 1 : 1,
    maxTextureSize,
    coarsePointer,
    anyCoarsePointer,
    fineHover,
    maxTouchPoints: navExt?.maxTouchPoints ?? 0,
    deviceMemory: navExt?.deviceMemory,
    hardwareConcurrency: navExt?.hardwareConcurrency,
  };
}
