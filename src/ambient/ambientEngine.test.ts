import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AMBIENT_PRESETS } from '../../shared/ambient';
import { ambientEngine, resolveEffectiveTier, sceneIdForPath } from './ambientEngine';

const WARM_ASSET = {
  id: 'asset-warm',
  ambient: [82, 46, 28] as [number, number, number],
  glow: [244, 188, 124] as [number, number, number],
  topLuma: 0.35,
  ambientSrc: '/media/warm/ambient.webp',
  ambientPalette: {
    primary: [82, 46, 28] as [number, number, number],
    secondary: [48, 56, 86] as [number, number, number],
    highlight: [244, 188, 124] as [number, number, number],
    shadow: [20, 14, 12] as [number, number, number],
    warmth: 'warm' as const,
  },
};

const COOL_ASSET = {
  id: 'asset-cool',
  ambient: [24, 48, 78] as [number, number, number],
  glow: [128, 196, 242] as [number, number, number],
  topLuma: 0.28,
  ambientSrc: '/media/cool/ambient.webp',
  ambientPalette: {
    primary: [24, 48, 78] as [number, number, number],
    secondary: [68, 42, 66] as [number, number, number],
    highlight: [128, 196, 242] as [number, number, number],
    shadow: [10, 15, 24] as [number, number, number],
    warmth: 'cool' as const,
  },
};

describe('src/ambient/ambientEngine — focus priority, transitions, presets & route isolation', () => {
  beforeEach(() => {
    ambientEngine.__resetForTest();
  });

  it('resolves priority layers strictly: cinema > viewer > explicit > hover > page-primary > scene-default', () => {
    ambientEngine.setSource('scene-default', WARM_ASSET, { immediate: true });
    expect(ambientEngine.getSnapshot().activeLayer).toBe('scene-default');
    expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-warm');

    ambientEngine.setSource('page-primary', COOL_ASSET, { immediate: true });
    expect(ambientEngine.getSnapshot().activeLayer).toBe('page-primary');
    expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-cool');

    ambientEngine.setSource('viewer-overlay', WARM_ASSET, { immediate: true });
    expect(ambientEngine.getSnapshot().activeLayer).toBe('viewer-overlay');
    expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-warm');

    // Lower priority update while viewer is open must not steal focus
    ambientEngine.setSource('hover-preview', COOL_ASSET, { immediate: true });
    expect(ambientEngine.getSnapshot().activeLayer).toBe('viewer-overlay');
    expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-warm');

    // Closing viewer cleanly restores next highest priority
    ambientEngine.clearSource('viewer-overlay');
    expect(ambientEngine.getSnapshot().activeLayer).toBe('hover-preview');
    expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-cool');
  });

  it('distinguishes live parameter updates (in-place paramRevision) from content swaps (contentRevision)', () => {
    ambientEngine.setSource('page-primary', WARM_ASSET, { immediate: true });
    const before = ambientEngine.getSnapshot();

    // Slider drag must ONLY bump paramRevision, NOT contentRevision (no dual-buffer ping-pong)
    ambientEngine.updateParam('ambientStrength', 1.45);
    ambientEngine.updateParam('haloStrength', 1.25);
    ambientEngine.updateParam('spread', 112);
    ambientEngine.updateParam('saturation', 1.6);
    ambientEngine.updateParam('transitionMs', 1200);

    const afterDrag = ambientEngine.getSnapshot();
    expect(afterDrag.settings.preset).toBe('custom');
    expect(afterDrag.contentRevision).toBe(before.contentRevision);
    expect(afterDrag.paramRevision).toBe(before.paramRevision + 5);

    // Switching photo must bump contentRevision to trigger smooth double-buffer crossfade
    ambientEngine.setSource('page-primary', COOL_ASSET, { immediate: true });
    const afterSwap = ambientEngine.getSnapshot();
    expect(afterSwap.contentRevision).toBe(afterDrag.contentRevision + 1);
    expect(afterSwap.activeSourceId).toBe('asset-cool');
  });

  it('purges stale route light sources including viewer-overlay on cross-module navigation', () => {
    ambientEngine.onRouteChange('/explore');
    ambientEngine.setSource('page-primary', WARM_ASSET, { immediate: true });
    ambientEngine.setSource('viewer-overlay', COOL_ASSET, { immediate: true });
    expect(ambientEngine.getSnapshot().activeLayer).toBe('viewer-overlay');
    expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-cool');

    ambientEngine.onRouteChange('/studio');
    const snap = ambientEngine.getSnapshot();
    expect(snap.scene.id).toBe('studio');
    expect(snap.activeLayer).toBe('default');
    expect(snap.activeSourceId).toBe('default');
    expect(snap.scene.fieldScale).toBeLessThan(0.15);
  });

  it('supports presets, off toggle, reset defaults, and reduced-motion override', () => {
    ambientEngine.setPreset('immersive');
    expect(ambientEngine.getSnapshot().settings.preset).toBe('immersive');
    expect(ambientEngine.getSnapshot().settings.params.ambientStrength).toBe(
      AMBIENT_PRESETS.immersive.ambientStrength,
    );

    ambientEngine.setEnabled(false);
    expect(ambientEngine.getSnapshot().settings.enabled).toBe(false);

    ambientEngine.resetDefaults();
    const reset = ambientEngine.getSnapshot();
    expect(reset.settings.enabled).toBe(true);
    expect(reset.settings.preset).toBe('balanced');
    expect(reset.settings.params).toEqual({
      ambientStrength: AMBIENT_PRESETS.balanced.ambientStrength,
      haloStrength: AMBIENT_PRESETS.balanced.haloStrength,
      spread: AMBIENT_PRESETS.balanced.spread,
      saturation: AMBIENT_PRESETS.balanced.saturation,
      transitionMs: AMBIENT_PRESETS.balanced.transitionMs,
    });

    expect(resolveEffectiveTier('high', true)).toBe('reduced');
    expect(resolveEffectiveTier('balanced', false)).toBe('balanced');
    expect(sceneIdForPath('/memories/play/hk-2026')).toBe('cinema-play');
    expect(sceneIdForPath('/places')).toBe('places');
  });

  it('stabilizes hover transitions using scene hoverStabilizeMs', () => {
    vi.useFakeTimers();
    try {
      ambientEngine.onRouteChange('/explore');
      ambientEngine.setScene('explore-wall');
      ambientEngine.setSource('scene-default', WARM_ASSET, { immediate: true });

      // Rapid sweep across tiles: only final settled tile should take effect
      ambientEngine.setSource('hover-preview', COOL_ASSET);
      expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-warm');

      vi.advanceTimersByTime(120);
      expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-warm');

      vi.advanceTimersByTime(150);
      expect(ambientEngine.getSnapshot().activeSourceId).toBe('asset-cool');
      expect(ambientEngine.getSnapshot().activeLayer).toBe('hover-preview');
    } finally {
      vi.useRealTimers();
    }
  });
});
