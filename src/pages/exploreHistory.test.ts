import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearExploreHistorySnapshots,
  resolveExploreTransitionState,
  resolveInitialExploreState,
  saveExploreHistorySnapshot,
} from './exploreHistory';
import { navStore } from '../state/navStore';

describe('exploreHistory (IA085-03 route-history & filter state sync)', () => {
  beforeEach(() => {
    navStore.unlockPersist();
    clearExploreHistorySnapshots();
  });

  it('restores unfiltered 1200 wall when popping back from a Global Search tag URL to plain /explore', () => {
    // Entry K1: user clicked "全部作品" on /explore (no query params)
    saveExploreHistorySnapshot('k1', {
      sublens: 'all',
      tagFilter: '',
      warmthFilter: 'all',
      frameFilter: 'all',
      activeAssetId: '',
      scrollY: 0,
      loadedCount: 120,
      querySignature: '{"tag":"","warmth":"all","frame":"all","limit":120}',
    });

    // Global Search PUSHes /explore?sublens=all&tag=QA+暖光 (key k2)
    const pushed = resolveExploreTransitionState({
      searchParams: new URLSearchParams('sublens=all&tag=QA+%E6%9A%96%E5%85%89'),
      locationKey: 'k2',
      navigationType: 'PUSH',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(pushed.sublens).toBe('all');
    expect(pushed.tagFilter).toBe('QA 暖光');
    expect(pushed.warmthFilter).toBe('all');

    saveExploreHistorySnapshot('k2', {
      sublens: pushed.sublens,
      tagFilter: pushed.tagFilter,
      warmthFilter: pushed.warmthFilter,
      frameFilter: pushed.frameFilter,
      activeAssetId: '',
      scrollY: 0,
      loadedCount: 120,
      querySignature: '{"tag":"QA 暖光","warmth":"all","frame":"all","limit":120}',
    });

    // Browser Back (POP) to /explore (key k1, empty query params)
    const back = resolveExploreTransitionState({
      searchParams: new URLSearchParams(''),
      locationKey: 'k1',
      navigationType: 'POP',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(back.sublens).toBe('all');
    expect(back.tagFilter).toBe('');
    expect(back.warmthFilter).toBe('all');
    expect(back.frameFilter).toBe('all');

    // Browser Forward (POP) back to /explore?sublens=all&tag=QA+暖光 (key k2)
    const forward = resolveExploreTransitionState({
      searchParams: new URLSearchParams('sublens=all&tag=QA+%E6%9A%96%E5%85%89'),
      locationKey: 'k2',
      navigationType: 'POP',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(forward.sublens).toBe('all');
    expect(forward.tagFilter).toBe('QA 暖光');
  });

  it('restores prior non-empty filter when navigating filtered -> new search -> back -> forward', () => {
    saveExploreHistorySnapshot('k-warm', {
      sublens: 'all',
      tagFilter: '',
      warmthFilter: 'warm',
      frameFilter: 'landscape',
      activeAssetId: 'a-10',
      scrollY: 3200,
      loadedCount: 240,
      querySignature: '{"tag":"","warmth":"warm","frame":"landscape","limit":120}',
    });

    // Global Search jumps to tag=海风
    const next = resolveExploreTransitionState({
      searchParams: new URLSearchParams('sublens=all&tag=%E6%B5%B7%E9%A3%8E'),
      locationKey: 'k-tag',
      navigationType: 'PUSH',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(next.tagFilter).toBe('海风');
    expect(next.warmthFilter).toBe('all');
    expect(next.frameFilter).toBe('all');

    // POP back restores warm + landscape + scrollY + loadedCount
    const popped = resolveExploreTransitionState({
      searchParams: new URLSearchParams(''),
      locationKey: 'k-warm',
      navigationType: 'POP',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(popped.tagFilter).toBe('');
    expect(popped.warmthFilter).toBe('warm');
    expect(popped.frameFilter).toBe('landscape');
    expect(popped.activeAssetId).toBe('a-10');
    expect(popped.scrollY).toBe(3200);
    expect(popped.loadedCount).toBe(240);
    expect(popped.shouldRestoreScroll).toBe(true);
  });

  it('resets filters cleanly on POP to empty URL without a history snapshot and handles invalid params safely', () => {
    const poppedUnknown = resolveExploreTransitionState({
      searchParams: new URLSearchParams(''),
      locationKey: 'k-unknown',
      navigationType: 'POP',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(poppedUnknown.tagFilter).toBe('');
    expect(poppedUnknown.warmthFilter).toBe('all');
    expect(poppedUnknown.frameFilter).toBe('all');

    const invalidInit = resolveInitialExploreState(
      new URLSearchParams('sublens=bogus&warmth=neon&frame=ultra'),
      'k-bad',
      {
        sublens: 'all',
        tag: 'old-tag',
        warmth: 'cool',
        frame: 'portrait',
        activeAssetId: 'old-asset',
        scrollY: 500,
        loadedCount: 240,
        querySignature: '',
      },
    );
    // Explicit URL query overrides stale saved filters; invalid enum params fall back to 'all'
    expect(invalidInit.tagFilter).toBe('');
    expect(invalidInit.warmthFilter).toBe('all');
    expect(invalidInit.frameFilter).toBe('all');
  });

  it('invalidates history snapshots after navStore.resetPrivateState() on logout', () => {
    saveExploreHistorySnapshot('k-priv', {
      sublens: 'all',
      tagFilter: '私密标签',
      warmthFilter: 'warm',
      frameFilter: 'all',
      activeAssetId: 'secret-1',
      scrollY: 1200,
      loadedCount: 240,
      querySignature: '',
    });

    navStore.resetPrivateState();

    const afterLogout = resolveExploreTransitionState({
      searchParams: new URLSearchParams(''),
      locationKey: 'k-priv',
      navigationType: 'POP',
      currentSublens: 'all',
      pageLimit: 120,
    });
    expect(afterLogout.tagFilter).toBe('');
    expect(afterLogout.warmthFilter).toBe('all');
    expect(afterLogout.activeAssetId).toBe('');
  });
});
