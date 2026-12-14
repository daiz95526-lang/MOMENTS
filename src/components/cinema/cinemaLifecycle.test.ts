import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { navStore } from '../../state/navStore';
import {
  AUDIO_EMERGENCY_DRIFT_SEC,
  AUDIO_EMERGENCY_SEEK_COOLDOWN_MS,
  CinemaAudioController,
} from './CinemaAudioController';
import {
  CINEMA_HUD_SYNC_INTERVAL_MS,
  computeMotionTransform,
  reconcileCinemaClockMs,
  shouldSyncCinemaHud,
} from './CinemaPlayer';
import { CinemaPreloader } from './CinemaPreloader';
import type { CinemaAudioTrackDTO, CinemaSceneDTO, MediaAssetDTO } from '../../../shared/types';

function makeAsset(id: string): MediaAssetDTO {
  return {
    id,
    eventId: 'ev-1',
    kind: 'photo',
    width: 1200,
    height: 800,
    aspectRatio: 1.5,
    frameClass: 'landscape',
    variants: [
      { purpose: 'display', format: 'webp', w: 1200, h: 800, src: `/media/derivatives/${id}/display?v=1&cp=2` },
    ],
    thumb: `/media/derivatives/${id}/thumb?v=1&cp=2`,
    ambientSrc: `/media/derivatives/${id}/ambient?v=1&cp=2`,
    lqip: 'data:image/jpeg;base64,/9j/2w==',
    ambient: [30, 40, 50],
    glow: [140, 150, 170],
    ambientPalette: null,
    topLuma: 0.3,
    leftLuma: 0.3,
    focal: { x: 0.5, y: 0.5 },
    mobileFocal: null,
    takenAt: null,
    takenPrecision: 'unknown',
    place: null,
    caption: id,
    visibility: 'private',
    source: 'archive',
  };
}

function makeScene(assetId: string): CinemaSceneDTO {
  return {
    id: `scene-${assetId}`,
    index: 0,
    act: 'opening',
    shotType: 'establishing',
    layout: 'opening_hero',
    startMs: 0,
    endMs: 4000,
    durationMs: 4000,
    transitionMs: 400,
    transitionStyle: 'crossfade',
    assets: [makeAsset(assetId)],
    motions: [{ style: 'slow_push', fromScale: 1, toScale: 1.05, fromX: 0, toX: 0, fromY: 0, toY: 0 }],
    beatSnapped: false,
  };
}

describe('Phase 08.6-R1 — Cinema Lifecycle & Vault Ephemeral State Invariants', () => {
  const OriginalImage = globalThis.Image;

  beforeEach(() => {
    navStore.unlockPersist();
    navStore.resetPrivateState();
  });

  afterEach(() => {
    globalThis.Image = OriginalImage;
    vi.restoreAllMocks();
  });

  it('persists ephemeral Memories vault selection & theme overrides in session and clears them on logout reset', () => {
    navStore.patchMemories({
      selectedSlug: 'macau',
      themeOverrides: { macau: 'into_nature' },
      presetOverrides: { macau: 'director-cut' },
    });

    expect(navStore.get().memories).toEqual({
      selectedSlug: 'macau',
      themeOverrides: { macau: 'into_nature' },
      presetOverrides: { macau: 'director-cut' },
    });

    // Logout / session revocation clears all private vault selections cleanly
    navStore.resetPrivateState({ lockPersist: true });
    expect(navStore.get().memories).toEqual({
      selectedSlug: '',
      themeOverrides: {},
      presetOverrides: {},
    });
    navStore.unlockPersist();
  });

  it('CinemaPreloader aborts waitForInitialScenes immediately on AbortSignal and clear() without leaking timers', async () => {
    // Mock slow Image that never completes on its own
    class HangingImage {
      decoding = 'async';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        // intentionally never settles
      }
    }
    globalThis.Image = HangingImage as unknown as typeof Image;

    const preloader = new CinemaPreloader();
    const ctrl = new AbortController();
    const start = performance.now();
    const pending = preloader.waitForInitialScenes([makeScene('slow-1')], 0, false, 5000, ctrl.signal);
    setTimeout(() => ctrl.abort(), 30);
    const completed = await pending;
    const elapsed = performance.now() - start;

    expect(completed).toBe(false);
    expect(elapsed).toBeLessThan(1000);

    // Calling clear() resolves any active waiter immediately with `false`
    const pending2 = preloader.waitForInitialScenes([makeScene('slow-2')], 0, false, 5000);
    setTimeout(() => preloader.clear(), 25);
    const completed2 = await pending2;
    expect(completed2).toBe(false);
  });

  it('throttles low-frequency HUD updates to 4Hz while forcing immediate sync on seek/scene/end (OPT-2)', () => {
    expect(CINEMA_HUD_SYNC_INTERVAL_MS).toBe(250);
    // Initial render / uninitialized clock always syncs
    expect(shouldSyncCinemaHud(100, -1, false)).toBe(true);
    // Within 250ms window during continuous rAF: skip HUD DOM write
    expect(shouldSyncCinemaHud(104, 100, false)).toBe(false);
    expect(shouldSyncCinemaHud(349, 100, false)).toBe(false);
    // Boundary at 250ms: sync allowed (4Hz)
    expect(shouldSyncCinemaHud(350, 100, false)).toBe(true);
    // Forced sync (seek, pause, scene change, end) bypasses throttle immediately
    expect(shouldSyncCinemaHud(104, 100, true)).toBe(true);
  });

  it('computes deterministic compositor transforms across normal and reduced-motion playback', () => {
    const push = { style: 'slow_push' as const, fromScale: 1, toScale: 1.08, fromX: 0, toX: 2, fromY: 0, toY: -1 };
    expect(computeMotionTransform(push, 0, false)).toBe('translate3d(0.000%, 0.000%, 0) scale(1.0000)');
    expect(computeMotionTransform(push, 1, false)).toBe('translate3d(2.000%, -1.000%, 0) scale(1.0800)');
    // Reduced motion damps travel to 12% while preserving detail_crop baseline
    const detail = { style: 'detail_crop' as const, fromScale: 1.24, toScale: 1.32, fromX: -2, toX: 2, fromY: 0, toY: 0 };
    expect(computeMotionTransform(detail, 0, true)).toContain('scale(1.2400)');
    expect(computeMotionTransform(detail, 1, true)).toContain('scale(1.2496)');
    // Clamping out-of-range progress
    expect(computeMotionTransform(push, -0.5, false)).toBe(computeMotionTransform(push, 0, false));
    expect(computeMotionTransform(push, 1.5, false)).toBe(computeMotionTransform(push, 1, false));
  });
});

class MockSafariAudioElement {
  static instances: MockSafariAudioElement[] = [];
  preload = '';
  loop = false;
  muted = false;
  volume = 1;
  paused = true;
  ended = false;
  seeking = false;
  readyState = 0;
  networkState = 1;
  duration = 45;
  src = '';
  buffered = { length: 0, start: () => 0, end: () => 0 };
  private _ct = 0;
  currentTimeWrites: number[] = [];
  private listeners = new Map<string, Set<() => void>>();

  constructor() {
    MockSafariAudioElement.instances.push(this);
  }

  get currentTime() {
    return this._ct;
  }
  set currentTime(val: number) {
    this.currentTimeWrites.push(val);
    this._ct = val;
  }
  addEventListener(ev: string, fn: () => void) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(fn);
  }
  removeEventListener(ev: string, fn: () => void) {
    this.listeners.get(ev)?.delete(fn);
  }
  emit(ev: string) {
    for (const fn of this.listeners.get(ev) ?? []) fn();
  }
  play() {
    this.paused = false;
    this.emit('play');
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.emit('pause');
  }
  removeAttribute(attr: string) {
    if (attr === 'src') this.src = '';
  }
  load() {}
}

function makeTrack(id = 'track-1', durationMs = 45000): CinemaAudioTrackDTO {
  return {
    id,
    title: 'Test Score',
    artist: 'Tester',
    source: 'builtin',
    isFallback: true,
    themeHint: 'into_nature',
    src: '/audio/cinema/into-nature.wav',
    durationMs,
    bpm: 64,
    beatMarkersMs: [],
    accentMarkersMs: [],
    energyPeaksMs: [],
    recommendedSegmentStartMs: 0,
    analyzed: false,
    license: 'CC0',
  };
}

describe('Phase 09.1-R1 — RS-001 Safari Cinema Audio Continuity Invariants', () => {
  const OriginalAudio = globalThis.Audio;

  afterEach(() => {
    MockSafariAudioElement.instances.length = 0;
    globalThis.Audio = OriginalAudio;
    vi.restoreAllMocks();
  });

  it('never triggers hard-seek stutter loops on sub-second Safari cold-start lag or frame-hitch drift', async () => {
    MockSafariAudioElement.instances.length = 0;
    globalThis.Audio = MockSafariAudioElement as unknown as typeof Audio;

    const ctrl = new CinemaAudioController();
    ctrl.loadTrack(makeTrack(), 0, 35000);
    const instance = MockSafariAudioElement.instances[0]!;
    instance.readyState = 4;
    await ctrl.playAt(0, 35000);
    instance.emit('playing');

    // Simulate 0.55s cold-start lag (previously triggered 4Hz currentTime overwrites on 10834c4)
    instance.currentTimeWrites.length = 0;
    // Direct internal advance without setter
    (instance as unknown as { _ct: number })._ct = 0.05;
    ctrl.syncTick(600, 34400, true);
    ctrl.syncTick(900, 34100, true);
    ctrl.syncTick(1200, 33800, true);

    expect(instance.currentTimeWrites.length).toBe(0);
    expect(ctrl.getDiagnostics().driftCorrectionCount).toBe(0);

    // Master clock sample returns authoritative audio timeline so visual clock gently locks to audio
    const sample = ctrl.sampleMasterClockMs(600);
    expect(sample.active).toBe(true);
    expect(sample.timelineMs).toBeCloseTo(50, 0);

    ctrl.dispose();
  });

  it('never writes currentTime while Safari is seeking, buffering (waiting/stalled), or readyState < 3', async () => {
    MockSafariAudioElement.instances.length = 0;
    globalThis.Audio = MockSafariAudioElement as unknown as typeof Audio;

    const ctrl = new CinemaAudioController();
    ctrl.loadTrack(makeTrack(), 0, 35000);
    const instance = MockSafariAudioElement.instances[0]!;
    instance.readyState = 4;
    await ctrl.playAt(0, 35000);
    instance.currentTimeWrites.length = 0;

    // Even with >4s drift, seeking=true MUST block hard-seek
    instance.seeking = true;
    ctrl.syncTick(5000, 30000, true);
    expect(instance.currentTimeWrites.length).toBe(0);

    // waiting/stalled MUST block hard-seek
    instance.seeking = false;
    instance.emit('waiting');
    ctrl.syncTick(5500, 29500, true);
    expect(instance.currentTimeWrites.length).toBe(0);

    // readyState < 3 MUST block hard-seek
    instance.emit('playing');
    instance.readyState = 2;
    ctrl.syncTick(6000, 29000, true);
    expect(instance.currentTimeWrites.length).toBe(0);

    // Once readyState >= 3 and drift > AUDIO_EMERGENCY_DRIFT_SEC, emergency seek fires ONCE and respects cooldown
    instance.readyState = 4;
    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(20_000);
    ctrl.syncTick(6500, 28500, true);
    expect(instance.currentTimeWrites.length).toBe(1);
    expect(ctrl.getDiagnostics().driftCorrectionCount).toBe(1);

    // Within cooldown (4000ms), a second extreme drift check MUST NOT seek again
    (instance as unknown as { _ct: number })._ct = 0;
    nowSpy.mockReturnValue(20_000 + AUDIO_EMERGENCY_SEEK_COOLDOWN_MS - 500);
    ctrl.syncTick(7000, 28000, true);
    expect(instance.currentTimeWrites.length).toBe(1);
    expect(AUDIO_EMERGENCY_DRIFT_SEC).toBeGreaterThanOrEqual(2.5);

    ctrl.dispose();
  });

  it('defers non-zero segmentStartMs initial seek until loadedmetadata on iOS Safari (readyState=0)', async () => {
    MockSafariAudioElement.instances.length = 0;
    globalThis.Audio = MockSafariAudioElement as unknown as typeof Audio;

    const ctrl = new CinemaAudioController();
    ctrl.loadTrack(makeTrack('long-track', 180000), 12000, 35000);
    const instance = MockSafariAudioElement.instances[0]!;
    expect(instance.readyState).toBe(0);

    await ctrl.playAt(0, 35000);
    // Must NOT force currentTime while readyState === 0
    expect(instance.currentTimeWrites.length).toBe(0);

    // When iOS Safari delivers metadata, deferred seek applies once cleanly
    instance.readyState = 1;
    instance.emit('loadedmetadata');
    expect(instance.currentTimeWrites).toEqual([12]);

    ctrl.dispose();
  });

  it('reconcileCinemaClockMs phase-locks visual clock smoothly and monotonically without backwards jumps', () => {
    // Audio ahead after mobile decode hitch (+400ms): visual catches up smoothly (>1x)
    const caughtUp = reconcileCinemaClockMs(3000, 16, 3400, 30000);
    expect(caughtUp).toBeGreaterThan(3016);
    expect(caughtUp).toBeLessThanOrEqual(3022);

    // Audio slightly behind after cold-start (-450ms): visual eases gently (<1x) but NEVER steps backwards
    const eased = reconcileCinemaClockMs(500, 16, 50, 30000);
    expect(eased).toBeGreaterThanOrEqual(500);
    expect(eased).toBeLessThan(516);

    // Silent / buffering (audioClockMs = null): advances at normal wall clock up to 250ms clamp
    expect(reconcileCinemaClockMs(1000, 180, null, 30000)).toBe(1180);
    expect(reconcileCinemaClockMs(1000, 900, null, 30000)).toBe(1250);
  });
});
