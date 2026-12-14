import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { navStore } from './navStore';

function installMockSessionStorage() {
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, 'window', {
    value: { sessionStorage },
    configurable: true,
    writable: true,
  });
  return { store, sessionStorage };
}

describe('navStore cross-page & reload state recovery', () => {
  beforeEach(() => {
    installMockSessionStorage();
    navStore.hydrateFromStorage();
  });

  afterEach(() => {
    // @ts-expect-error clean up mock window in node test env
    delete globalThis.window;
  });

  it('defaults to direct origin with empty active event ID (no sample hardcoding) when sessionStorage is empty (BUG-003)', () => {
    const state = navStore.get();
    expect(state.from).toBe('direct');
    expect(state.homeRailScrollLeft).toBe(0);
    expect(state.homeActiveEventId).toBe('');
    expect(state.explore.activeEventId).toBe('');
    expect(state.explore.mode).toBe('immersive');
    expect(state.explore.place).toBe('all');
  });

  it('clears persisted session navigation state on logout via resetPrivateState', () => {
    navStore.setFrom('explore');
    navStore.patchExplore({ activeEventId: 'private-trip', place: 'secret' });
    expect(globalThis.window.sessionStorage.getItem('moments.navMemory.v1')).toBeTruthy();

    navStore.resetPrivateState();
    expect(globalThis.window.sessionStorage.getItem('moments.navMemory.v1')).toBeNull();
    expect(navStore.get().explore.activeEventId).toBe('');
    expect(navStore.get().explore.place).toBe('all');
  });

  it('persists and hydrates Home scene, vertical scroll, rail scrollLeft, and focused event (BUG-002)', () => {
    navStore.setFrom('home');
    navStore.patchHome({
      scrollY: 1680,
      sceneIndex: 1,
      railScrollLeft: 778,
      activeEventId: 'flight',
    });

    // Mutate in-memory state via empty storage first, then restore saved payload to simulate page reload
    const raw = globalThis.window.sessionStorage.getItem('moments.navMemory.v1');
    expect(raw).toBeTruthy();

    globalThis.window.sessionStorage.clear();
    navStore.hydrateFromStorage();
    expect(navStore.get().homeRailScrollLeft).toBe(0);

    globalThis.window.sessionStorage.setItem('moments.navMemory.v1', raw!);
    const restored = navStore.hydrateFromStorage();
    expect(restored.from).toBe('home');
    expect(restored.homeScrollY).toBe(1680);
    expect(restored.homeSceneIndex).toBe(1);
    expect(restored.homeRailScrollLeft).toBe(778);
    expect(restored.homeActiveEventId).toBe('flight');
  });

  it('persists Explore gallery & archive mode and active filters across detail page reload (BUG-003)', () => {
    navStore.setFrom('explore');
    navStore.patchExplore({
      mode: 'archive',
      sublens: 'all',
      density: 'spacious',
      tag: '海风',
      warmth: 'warm',
      frame: 'landscape',
      activeAssetId: 'asset-01',
      activeEventId: 'hk',
      place: 'hongkong',
      type: 'travel',
      year: '2023',
      sort: 'oldest',
      scrollY: 420,
      querySignature: '{"tag":"海风","warmth":"warm","frame":"landscape","limit":120}',
      loadedCount: 240,
      pendingRestore: true,
    });

    const restored = navStore.hydrateFromStorage();
    expect(restored.from).toBe('explore');
    expect(restored.explore).toEqual({
      mode: 'archive',
      sublens: 'all',
      density: 'spacious',
      tag: '海风',
      warmth: 'warm',
      frame: 'landscape',
      activeAssetId: 'asset-01',
      activeEventId: 'hk',
      place: 'hongkong',
      type: 'travel',
      year: '2023',
      sort: 'oldest',
      scrollY: 420,
      querySignature: '{"tag":"海风","warmth":"warm","frame":"landscape","limit":120}',
      loadedCount: 240,
      pendingRestore: true,
    });
  });

  it('falls back safely without fabricating invalid values when sessionStorage JSON is malformed', () => {
    globalThis.window.sessionStorage.setItem('moments.navMemory.v1', '{not-valid-json');
    const broken = navStore.hydrateFromStorage();
    expect(broken.from).toBe('direct');
    expect(broken.explore.mode).toBe('immersive');

    globalThis.window.sessionStorage.setItem(
      'moments.navMemory.v1',
      JSON.stringify({ from: 'unknown-origin', explore: { mode: 'invalid', sort: 'invalid' } }),
    );
    const sanitized = navStore.hydrateFromStorage();
    expect(sanitized.from).toBe('direct');
    expect(sanitized.explore.mode).toBe('immersive');
    expect(sanitized.explore.sort).toBe('newest');
    expect(sanitized.timeline.scale).toBe('year');
    expect(sanitized.timeline.scope).toBe('dated');
  });

  it('persists, restores, and clears Temporal Zoom timeline state across detail return and logout', () => {
    navStore.setFrom('timeline');
    navStore.patchTimeline({
      scale: 'event',
      scope: 'dated',
      year: 2026,
      month: 6,
      lifeStage: '远行岁月',
      milestoneOnly: true,
      activeEventId: 'hk',
      scrollIndex: 2,
      dateFrom: '2025-01-01',
      dateTo: '2026-12-31',
      sort: 'oldest',
    });

    const restored = navStore.hydrateFromStorage();
    expect(restored.from).toBe('timeline');
    expect(restored.timeline).toEqual({
      scale: 'event',
      scope: 'dated',
      year: 2026,
      month: 6,
      lifeStage: '远行岁月',
      milestoneOnly: true,
      activeEventId: 'hk',
      scrollIndex: 2,
      dateFrom: '2025-01-01',
      dateTo: '2026-12-31',
      sort: 'oldest',
    });

    navStore.resetPrivateState();
    expect(navStore.get().timeline.scale).toBe('year');
    expect(navStore.get().timeline.activeEventId).toBe('');
    expect(navStore.get().timeline.year).toBeNull();
    expect(navStore.get().timeline.lifeStage).toBe('all');
    expect(navStore.get().timeline.milestoneOnly).toBe(false);
  });

  it('persists, restores, and clears Spatial Discovery places state across detail return and logout', () => {
    navStore.setFrom('places');
    navStore.patchPlaces({
      scale: 'city',
      scope: 'located',
      selectedLocationId: 'loc-hk',
      activeEventId: 'hk',
      cameraLat: 22.3193,
      cameraLng: 114.1694,
      cameraDistance: 1.52,
      cardScrollLeft: 320,
      lightingMode: 'daynight',
    });

    const restored = navStore.hydrateFromStorage();
    expect(restored.from).toBe('places');
    expect(restored.places).toEqual({
      scale: 'city',
      scope: 'located',
      selectedLocationId: 'loc-hk',
      activeEventId: 'hk',
      cameraLat: 22.3193,
      cameraLng: 114.1694,
      cameraDistance: 1.52,
      cardScrollLeft: 320,
      lightingMode: 'daynight',
    });

    navStore.resetPrivateState();
    expect(navStore.get().places.scale).toBe('globe');
    expect(navStore.get().places.selectedLocationId).toBe('');
    expect(navStore.get().places.cameraLat).toBeNull();
    expect(navStore.get().places.cameraDistance).toBeNull();
  });
});
