import { describe, expect, it } from 'vitest';
import {
  computeCorridorPlateKinematics,
  computeOdysseyKinematics,
  computeScrollInteractionGates,
  gatesEqual,
  RETICLE_OFFSCREEN_SCROLL_P,
  shouldReticleAnimate,
  stepReticleInertia,
} from './homeMotionModel';

describe('homeMotionModel (OPT-6 reticle settle-to-sleep & scroll gates)', () => {
  it('converges reticle inertia and settles to stop rAF in bounded frames', () => {
    let cur = { x: 0, y: 0 };
    const target = { x: 22, y: -16 };
    let ticks = 0;
    let settled = false;
    while (!settled && ticks < 200) {
      const res = stepReticleInertia(cur, target);
      cur = res.next;
      settled = res.settled;
      ticks++;
    }
    expect(settled).toBe(true);
    expect(ticks).toBeGreaterThan(5);
    expect(ticks).toBeLessThan(80);
    expect(cur).toEqual(target);

    // Subsequent idle tick immediately stays settled
    const idleCheck = stepReticleInertia(cur, target);
    expect(idleCheck.settled).toBe(true);
  });

  it('halts reticle animation when scrolled off-screen (Act II/III/IV), hidden, compact, or low-GPU', () => {
    expect(
      shouldReticleAnimate({
        useSpatialCorridor: true,
        isLowGpu: false,
        documentHidden: false,
        scrollP: 0,
      }),
    ).toBe(true);

    expect(
      shouldReticleAnimate({
        useSpatialCorridor: true,
        isLowGpu: false,
        documentHidden: false,
        scrollP: RETICLE_OFFSCREEN_SCROLL_P,
      }),
    ).toBe(false);

    expect(
      shouldReticleAnimate({
        useSpatialCorridor: true,
        isLowGpu: false,
        documentHidden: true,
        scrollP: 0,
      }),
    ).toBe(false);

    expect(
      shouldReticleAnimate({
        useSpatialCorridor: false,
        isLowGpu: false,
        documentHidden: false,
        scrollP: 0,
      }),
    ).toBe(false);

    expect(
      shouldReticleAnimate({
        useSpatialCorridor: true,
        isLowGpu: true,
        documentHidden: false,
        scrollP: 0,
      }),
    ).toBe(false);
  });

  it('keeps React scroll gates stable across continuous scroll frames inside the same act band', () => {
    const g1 = computeScrollInteractionGates(computeOdysseyKinematics(0.01, true), 6, -1, false);
    const g2 = computeScrollInteractionGates(computeOdysseyKinematics(0.05, true), 6, -1, false);
    expect(gatesEqual(g1, g2)).toBe(true);
    expect(g1.heroCopyInteractive).toBe(true);
    expect(g1.corridorInteractive).toBe(false);
    expect(g1.interactivePlateMask).toBe(0);

    // Crossing into Act II flips heroCopyInteractive off and corridorInteractive on
    const gAct2 = computeScrollInteractionGates(computeOdysseyKinematics(0.45, true), 6, -1, false);
    expect(gAct2.heroCopyInteractive).toBe(false);
    expect(gAct2.corridorInteractive).toBe(true);
    expect(gAct2.interactivePlateMask).toBeGreaterThan(0);

    // Reversing back to Act I cleanly restores initial gates
    const gBack = computeScrollInteractionGates(computeOdysseyKinematics(0.0, true), 6, -1, false);
    expect(gatesEqual(gBack, g1)).toBe(true);
  });

  it('removes blur and straightens angle when a corridor plate is focused', () => {
    const blurred = computeCorridorPlateKinematics({
      slotIndex: 0,
      totalPlates: 6,
      corridorProgress: 0.05,
      corridorReveal: 1,
      corridorInteractive: true,
      isFocused: false,
      isLowGpu: false,
    });
    const focused = computeCorridorPlateKinematics({
      slotIndex: 0,
      totalPlates: 6,
      corridorProgress: 0.05,
      corridorReveal: 1,
      corridorInteractive: true,
      isFocused: true,
      isLowGpu: false,
    });
    expect(blurred.blurPx).toBeGreaterThan(0);
    expect(focused.blurPx).toBe(0);
    expect(focused.rotY).toBe(0);
    expect(focused.scale).toBe(1.07);
  });
});
