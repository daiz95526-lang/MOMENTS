/**
 * MOMENTS. 此刻 — HomePage Optical Aperture Kinematics & Reticle Motion Model (Phase 09.1-B OPT-6)
 *
 * Pure, deterministic helpers separating high-frequency compositor-friendly visual math
 * from low-frequency React interactive/accessibility boundary gates.
 */

export interface CorridorSlotConfig {
  x: number;
  y: number;
  startZ: number;
  endZ: number;
  rotY: number;
  portrait: boolean;
}

export const CORRIDOR_SLOTS: CorridorSlotConfig[] = [
  { x: -30, y: -14, startZ: -900, endZ: 340, rotY: 14, portrait: false },
  { x: 29, y: -6, startZ: -1350, endZ: 300, rotY: -13, portrait: false },
  { x: -24, y: 16, startZ: -1800, endZ: 260, rotY: 10, portrait: true },
  { x: 25, y: 14, startZ: -2250, endZ: 240, rotY: -11, portrait: false },
  { x: -16, y: -18, startZ: -2700, endZ: 220, rotY: 8, portrait: false },
  { x: 18, y: 8, startZ: -3150, endZ: 200, rotY: -8, portrait: false },
];

export const RETICLE_SETTLE_EPSILON = 0.05;
export const RETICLE_INERTIA_FACTOR = 0.11;
/** Reticle opacity is max(0, 1 - scrollP * 2.8); becomes 0 at scrollP >= 0.3572 */
export const RETICLE_OFFSCREEN_SCROLL_P = 0.36;

export interface Point2D {
  x: number;
  y: number;
}

export interface ReticleStepResult {
  next: Point2D;
  settled: boolean;
}

export function stepReticleInertia(
  current: Point2D,
  target: Point2D,
  factor = RETICLE_INERTIA_FACTOR,
  epsilon = RETICLE_SETTLE_EPSILON,
): ReticleStepResult {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  if (Math.abs(dx) < epsilon && Math.abs(dy) < epsilon) {
    return {
      next: { x: target.x, y: target.y },
      settled: true,
    };
  }
  const nx = current.x + dx * factor;
  const ny = current.y + dy * factor;
  const remX = Math.abs(target.x - nx);
  const remY = Math.abs(target.y - ny);
  if (remX < epsilon && remY < epsilon) {
    return {
      next: { x: target.x, y: target.y },
      settled: true,
    };
  }
  return {
    next: { x: nx, y: ny },
    settled: false,
  };
}

export function shouldReticleAnimate(params: {
  useSpatialCorridor: boolean;
  isLowGpu: boolean;
  documentHidden: boolean;
  scrollP: number;
}): boolean {
  if (!params.useSpatialCorridor || params.isLowGpu || params.documentHidden) {
    return false;
  }
  return params.scrollP < RETICLE_OFFSCREEN_SCROLL_P;
}

export interface OdysseyKinematics {
  heroScale: number;
  heroOpacity: number;
  heroCopyOpacity: number;
  heroCopyTranslateY: number;
  scrollCueOpacity: number;
  reticleOpacity: number;
  corridorProgress: number;
  corridorReveal: number;
  corridorHeaderOpacity: number;
  dynamicAmbientScale: number;
  heroStageInteractive: boolean;
  heroCopyInteractive: boolean;
  scrollCueInteractive: boolean;
  corridorInteractive: boolean;
}

export function computeOdysseyKinematics(scrollP: number, useSpatialCorridor: boolean): OdysseyKinematics {
  if (!useSpatialCorridor) {
    return {
      heroScale: 1,
      heroOpacity: 1,
      heroCopyOpacity: 1,
      heroCopyTranslateY: 0,
      scrollCueOpacity: 0.72,
      reticleOpacity: 0,
      corridorProgress: 0,
      corridorReveal: 0,
      corridorHeaderOpacity: 0,
      dynamicAmbientScale: 0.92,
      heroStageInteractive: true,
      heroCopyInteractive: true,
      scrollCueInteractive: true,
      corridorInteractive: false,
    };
  }

  const p = Math.max(0, Math.min(1, scrollP));
  const heroProgress = Math.min(1, p / 0.34);
  const heroScale = 1 + heroProgress * 0.14;
  const heroOpacity = Math.max(0, 1 - Math.max(0, (p - 0.14) / 0.24));
  const heroCopyOpacity = Math.max(0, 1 - Math.min(1, p / 0.16));
  const heroCopyTranslateY = -p * 140;
  const scrollCueOpacity = Math.max(0, 1 - p * 7);
  const reticleOpacity = Math.max(0, 1 - p * 2.8);
  const corridorProgress = Math.max(0, Math.min(1, (p - 0.18) / 0.78));
  const corridorReveal = Math.max(0, Math.min(1, (p - 0.16) / 0.14));
  const corridorHeaderOpacity =
    p < 0.2
      ? 0
      : p < 0.32
        ? (p - 0.2) / 0.12
        : p > 0.88
          ? Math.max(0, (1 - p) / 0.12)
          : 1;

  const dynamicAmbientScale = p < 0.14 ? 0.58 : p < 0.85 ? 1.06 : 0.92;

  return {
    heroScale,
    heroOpacity,
    heroCopyOpacity,
    heroCopyTranslateY,
    scrollCueOpacity,
    reticleOpacity,
    corridorProgress,
    corridorReveal,
    corridorHeaderOpacity,
    dynamicAmbientScale,
    heroStageInteractive: p < 0.2,
    heroCopyInteractive: heroCopyOpacity > 0.08,
    scrollCueInteractive: scrollCueOpacity > 0.15,
    corridorInteractive: p > 0.2 && p < 0.96,
  };
}

export interface CorridorPlateKinematics {
  localZ: number;
  finalOpacity: number;
  blurPx: number;
  xVw: number;
  yVh: number;
  rotY: number;
  scale: number;
  zIndex: number;
  plateInteractive: boolean;
}

export function computeCorridorPlateKinematics(params: {
  slotIndex: number;
  totalPlates: number;
  corridorProgress: number;
  corridorReveal: number;
  corridorInteractive: boolean;
  isFocused: boolean;
  isLowGpu: boolean;
}): CorridorPlateKinematics {
  const slot = CORRIDOR_SLOTS[params.slotIndex % CORRIDOR_SLOTS.length];
  const isSingle = params.totalPlates === 1;
  const localZ = isSingle
    ? -420 + params.corridorProgress * 460
    : slot.startZ + params.corridorProgress * (slot.endZ - slot.startZ + 2100);

  let opacity = 0;
  if (localZ > -1450 && localZ < 440) {
    if (localZ < -650) opacity = (localZ + 1450) / 800;
    else if (localZ > 120) opacity = Math.max(0, 1 - (localZ - 120) / 320);
    else opacity = 1;
  }

  const finalOpacity = Math.max(0, Math.min(1, opacity * params.corridorReveal));
  const blurPx =
    !params.isFocused && !params.isLowGpu && localZ < -520
      ? Math.min(4.5, (-520 - localZ) / 220)
      : 0;
  const xVw = isSingle ? 0 : slot.x;
  const yVh = isSingle ? 2 : slot.y;
  const rotY = isSingle || params.isFocused ? 0 : slot.rotY;
  const plateInteractive = params.corridorInteractive && finalOpacity > 0.35;

  return {
    localZ,
    finalOpacity,
    blurPx,
    xVw,
    yVh,
    rotY,
    scale: params.isFocused ? 1.07 : 1,
    zIndex: Math.round(1000 + localZ),
    plateInteractive,
  };
}

export interface ScrollInteractionGates {
  heroStageInteractive: boolean;
  heroCopyInteractive: boolean;
  scrollCueInteractive: boolean;
  corridorInteractive: boolean;
  interactivePlateMask: number;
}

export function computeScrollInteractionGates(
  kin: OdysseyKinematics,
  plateCount: number,
  focusedIdx: number,
  isLowGpu: boolean,
): ScrollInteractionGates {
  let mask = 0;
  for (let i = 0; i < plateCount; i++) {
    const pk = computeCorridorPlateKinematics({
      slotIndex: i,
      totalPlates: plateCount,
      corridorProgress: kin.corridorProgress,
      corridorReveal: kin.corridorReveal,
      corridorInteractive: kin.corridorInteractive,
      isFocused: focusedIdx === i,
      isLowGpu,
    });
    if (pk.plateInteractive) {
      mask |= 1 << i;
    }
  }
  return {
    heroStageInteractive: kin.heroStageInteractive,
    heroCopyInteractive: kin.heroCopyInteractive,
    scrollCueInteractive: kin.scrollCueInteractive,
    corridorInteractive: kin.corridorInteractive,
    interactivePlateMask: mask,
  };
}

export function gatesEqual(a: ScrollInteractionGates, b: ScrollInteractionGates): boolean {
  return (
    a.heroStageInteractive === b.heroStageInteractive &&
    a.heroCopyInteractive === b.heroCopyInteractive &&
    a.scrollCueInteractive === b.scrollCueInteractive &&
    a.corridorInteractive === b.corridorInteractive &&
    a.interactivePlateMask === b.interactivePlateMask
  );
}
