import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { AuthMeDTO } from '../../shared/types';
import {
  AUTH_EVENT_STORAGE_KEY,
  sessionLifecycle,
  type SessionSyncEvent,
} from './sessionLifecycle';
import { navStore } from '../state/navStore';
import { ambientEngine } from '../ambient/ambientEngine';
import { registerRouteCleanup } from '../motion/routeCleanup';
import {
  clearLoadedImageMemory,
  getCachedImageUrl,
  getPrivateBlobCacheStats,
  loadImageHandle,
} from '../net/loadScheduler';

const OWNER_AUTH: AuthMeDTO = {
  authenticated: true,
  role: 'owner',
  ownerConfigured: true,
  accessMode: 'private_only',
  siteTitle: 'MOMENTS. 此刻',
  siteSubtitle: 'Private archive',
  avatarUrl: null,
  dataMode: 'api',
};

const GUEST_PRIVATE_AUTH: AuthMeDTO = {
  ...OWNER_AUTH,
  authenticated: false,
  role: 'guest',
};

const GUEST_PUBLIC_AUTH: AuthMeDTO = {
  ...GUEST_PRIVATE_AUTH,
  accessMode: 'curated_public',
};

function createMockWindow() {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const winListeners = new Map<string, Set<EventListener>>();
  const docListeners = new Map<string, Set<EventListener>>();

  const makeStorage = (map: Map<string, string>) => ({
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  });

  const addL = (bag: Map<string, Set<EventListener>>, type: string, fn: EventListener) => {
    const set = bag.get(type) ?? new Set();
    set.add(fn);
    bag.set(type, set);
  };
  const rmL = (bag: Map<string, Set<EventListener>>, type: string, fn: EventListener) => {
    bag.get(type)?.delete(fn);
  };
  const emitL = (bag: Map<string, Set<EventListener>>, type: string, event: unknown) => {
    for (const fn of bag.get(type) ?? []) {
      fn(event as Event);
    }
  };

  const mockWindow = {
    localStorage: makeStorage(localMap),
    sessionStorage: makeStorage(sessionMap),
    addEventListener: (type: string, fn: EventListener) => addL(winListeners, type, fn),
    removeEventListener: (type: string, fn: EventListener) => rmL(winListeners, type, fn),
    dispatch: (type: string, event: unknown) => emitL(winListeners, type, event),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };

  const mockDocument = {
    visibilityState: 'visible',
    documentElement: {
      style: { setProperty: () => {} },
      dataset: {} as Record<string, string>,
    },
    addEventListener: (type: string, fn: EventListener) => addL(docListeners, type, fn),
    removeEventListener: (type: string, fn: EventListener) => rmL(docListeners, type, fn),
    dispatch: (type: string, event: unknown) => emitL(docListeners, type, event),
  };

  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true });

  return { localMap, sessionMap, mockWindow, mockDocument };
}

describe('sessionLifecycle (IA085-02 cross-tab & request-epoch session isolation)', () => {
  let qc: QueryClient;

  beforeEach(() => {
    sessionLifecycle.__resetForTest();
    ambientEngine.__resetForTest();
    navStore.unlockPersist();
    qc = new QueryClient();
  });

  afterEach(() => {
    sessionLifecycle.__resetForTest();
    navStore.unlockPersist();
    qc.clear();
  });

  it('purges private caches/navStore, aborts in-flight requests, preserves ambient prefs, and broadcasts minimal logout event', async () => {
    const { localMap, sessionMap } = createMockWindow();
    localMap.set('moments.ambient.settings.v1', JSON.stringify({ enabled: true, preset: 'immersive' }));

    qc.setQueryData(['auth', 'me'], OWNER_AUTH);
    qc.setQueryData(['archive', 'search', '秘密', 8], { query: '秘密', totalHits: 3 });
    qc.setQueryData(['studio', 'assets', {}], { items: [{ id: 'a1' }], total: 1 });

    navStore.patchExplore({ activeAssetId: 'secret-asset-1', tag: '私密标签', scrollY: 4200 });
    expect(sessionMap.get('moments.navMemory.v1')).toContain('secret-asset-1');

    const fetchAuthMe = vi.fn(async () => GUEST_PRIVATE_AUTH);
    sessionLifecycle.install({
      queryClient: qc,
      authMeQueryKey: ['auth', 'me'],
      fetchAuthMe,
      isApiMode: true,
    });

    const reqBeforeLogout = sessionLifecycle.getRequestContext();
    expect(reqBeforeLogout.signal.aborted).toBe(false);
    const shellBefore = sessionLifecycle.getSnapshot().shellGeneration;

    await sessionLifecycle.onLocalLogoutSettled();

    // In-flight request signal is immediately aborted and epoch invalidated
    expect(reqBeforeLogout.signal.aborted).toBe(true);
    expect(sessionLifecycle.isEpochCurrent(reqBeforeLogout.epoch)).toBe(false);
    expect(sessionLifecycle.getSnapshot().shellGeneration).toBeGreaterThan(shellBefore);

    // Private caches & navStore purged
    expect(qc.getQueryData(['archive', 'search', '秘密', 8])).toBeUndefined();
    expect(qc.getQueryData(['studio', 'assets', {}])).toBeUndefined();
    expect(sessionMap.get('moments.navMemory.v1')).toBeUndefined();

    // Unmounting components writing to navStore during logout cannot repopulate sessionStorage
    navStore.patchExplore({ activeAssetId: 'stale-unmount-write' });
    expect(sessionMap.get('moments.navMemory.v1')).toBeUndefined();

    // Public ambient preferences in localStorage remain intact
    expect(localMap.get('moments.ambient.settings.v1')).toContain('immersive');

    // Broadcast payload contains ONLY minimal non-sensitive metadata
    const rawEvt = localMap.get(AUTH_EVENT_STORAGE_KEY);
    expect(rawEvt).toBeTruthy();
    const parsed = JSON.parse(rawEvt!) as SessionSyncEvent;
    expect(Object.keys(parsed).sort()).toEqual(['eventId', 'tabId', 'ts', 'type']);
    expect(parsed.type).toBe('logout');
    expect(rawEvt).not.toContain('秘密');
    expect(rawEvt).not.toContain('secret-asset-1');

    // Authoritative auth updated
    expect(qc.getQueryData(['auth', 'me'])).toEqual(GUEST_PRIVATE_AUTH);
  });

  it('reacts immediately to cross-tab storage logout event, deduplicates repeats, and handles BFCache/foreground revocation', async () => {
    const { mockWindow } = createMockWindow();
    qc.setQueryData(['auth', 'me'], OWNER_AUTH);
    qc.setQueryData(['archive', 'search', 'private-hit', 8], { query: 'private-hit', totalHits: 1 });

    let serverAuth: AuthMeDTO = GUEST_PUBLIC_AUTH;
    const fetchAuthMe = vi.fn(async () => serverAuth);
    sessionLifecycle.install({
      queryClient: qc,
      authMeQueryKey: ['auth', 'me'],
      fetchAuthMe,
      isApiMode: true,
    });

    const inflight = sessionLifecycle.getRequestContext();
    const remoteEvt: SessionSyncEvent = {
      type: 'logout',
      eventId: 'logout-remote-1',
      tabId: 'other-tab',
      ts: Date.now(),
    };

    mockWindow.dispatch('storage', {
      key: AUTH_EVENT_STORAGE_KEY,
      newValue: JSON.stringify(remoteEvt),
    });

    // Synchronously cleared & aborted BEFORE server revalidation even resolves
    expect(inflight.signal.aborted).toBe(true);
    expect(qc.getQueryData(['archive', 'search', 'private-hit', 8])).toBeUndefined();
    expect(sessionLifecycle.getSnapshot().transitioning).toBe(true);

    // Duplicate eventId is ignored
    const shellAfterFirst = sessionLifecycle.getSnapshot().shellGeneration;
    mockWindow.dispatch('storage', {
      key: AUTH_EVENT_STORAGE_KEY,
      newValue: JSON.stringify(remoteEvt),
    });
    expect(sessionLifecycle.getSnapshot().shellGeneration).toBe(shellAfterFirst);

    // Wait for server revalidation to complete
    await vi.waitFor(() => {
      expect(sessionLifecycle.getSnapshot().transitioning).toBe(false);
    });
    expect(qc.getQueryData(['auth', 'me'])).toEqual(GUEST_PUBLIC_AUTH);

    // Re-login unlocks navStore and latest-wins revalidation
    serverAuth = OWNER_AUTH;
    sessionLifecycle.onLocalLoginSuccess(OWNER_AUTH);
    expect(qc.getQueryData(['auth', 'me'])).toEqual(OWNER_AUTH);

    // Simulate server-side session revocation detected on BFCache pageshow
    serverAuth = GUEST_PRIVATE_AUTH;
    qc.setQueryData(['archive', 'home'], { scenes: [{ id: 'priv-scene' }] });
    mockWindow.dispatch('pageshow', { persisted: true });
    await vi.waitFor(() => {
      expect(qc.getQueryData(['auth', 'me'])).toEqual(GUEST_PRIVATE_AUTH);
    });
    expect(qc.getQueryData(['archive', 'home'])).toBeUndefined();
  });

  it('purges private state immediately when an API call returns 401 on an active owner session', async () => {
    createMockWindow();
    qc.setQueryData(['auth', 'me'], OWNER_AUTH);
    qc.setQueryData(['archive', 'gallery', 'overview'], { featured: [{ id: 'p1' }] });

    const fetchAuthMe = vi.fn(async () => GUEST_PRIVATE_AUTH);
    sessionLifecycle.install({
      queryClient: qc,
      authMeQueryKey: ['auth', 'me'],
      fetchAuthMe,
      isApiMode: true,
    });

    const reqCtx = sessionLifecycle.getRequestContext();
    sessionLifecycle.onApiUnauthorized();

    expect(reqCtx.signal.aborted).toBe(true);
    expect(qc.getQueryData(['archive', 'gallery', 'overview'])).toBeUndefined();

    await vi.waitFor(() => {
      expect(sessionLifecycle.getSnapshot().transitioning).toBe(false);
    });
    expect(qc.getQueryData(['auth', 'me'])).toEqual(GUEST_PRIVATE_AUTH);
  });

  it('activates synchronous privacy shield on pagehide before BFCache, keeps shield until delayed auth/me confirms, and handles fail-closed errors & re-leave races', async () => {
    const { mockWindow, mockDocument } = createMockWindow();
    qc.setQueryData(['auth', 'me'], OWNER_AUTH);
    qc.setQueryData(['archive', 'search', '秘密', 8], { query: '秘密', totalHits: 8 });

    let resolveFirstAuth!: (v: AuthMeDTO) => void;
    let rejectSecondAuth!: (e: Error) => void;
    let callCount = 0;
    const fetchAuthMe = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<AuthMeDTO>((resolve) => {
          resolveFirstAuth = resolve;
        });
      }
      if (callCount === 2) {
        return new Promise<AuthMeDTO>((_resolve, reject) => {
          rejectSecondAuth = reject;
        });
      }
      return Promise.resolve(GUEST_PRIVATE_AUTH);
    });

    sessionLifecycle.install({
      queryClient: qc,
      authMeQueryKey: ['auth', 'me'],
      fetchAuthMe,
      isApiMode: true,
    });

    const inflightBeforeHide = sessionLifecycle.getRequestContext();

    // 1. Entering BFCache (`pagehide`) synchronously activates privacy shield BEFORE freeze
    mockWindow.dispatch('pagehide', { persisted: true });
    expect(mockDocument.documentElement.dataset.sessionShield).toBe('revalidating');
    expect(sessionLifecycle.getSnapshot().shieldState).toBe('revalidating');
    // Pre-navigation in-flight fetch is aborted, while valid caches remain intact pending confirm
    expect(inflightBeforeHide.signal.aborted).toBe(true);
    expect(qc.getQueryData(['archive', 'search', '秘密', 8])).toBeDefined();

    // 2. Restoring from BFCache (`pageshow.persisted = true`) keeps shield active during delayed auth/me
    mockWindow.dispatch('pageshow', { persisted: true });
    expect(mockDocument.documentElement.dataset.sessionShield).toBe('revalidating');
    expect(fetchAuthMe).toHaveBeenCalledTimes(1);

    // 3. Leaving AGAIN before delayed auth/me settles invalidates the first auth/me response
    mockWindow.dispatch('pagehide', { persisted: true });
    resolveFirstAuth(OWNER_AUTH);
    await Promise.resolve();
    await Promise.resolve();
    // Stale first auth/me MUST NOT lift the shield!
    expect(mockDocument.documentElement.dataset.sessionShield).toBe('revalidating');
    expect(sessionLifecycle.getSnapshot().shieldState).toBe('revalidating');

    // 4. Returning again when auth/me fails (network error) -> fail-closed (`failed`), NEVER uncovers private DOM
    mockWindow.dispatch('pageshow', { persisted: true });
    expect(fetchAuthMe).toHaveBeenCalledTimes(2);
    rejectSecondAuth(new Error('network down'));
    await vi.waitFor(() => {
      expect(sessionLifecycle.getSnapshot().shieldState).toBe('failed');
    });
    expect(mockDocument.documentElement.dataset.sessionShield).toBe('failed');

    // 5. Retrying revalidation when server reports expired session -> purges private cache & lifts shield
    await sessionLifecycle.retryShieldRevalidation();
    expect(qc.getQueryData(['auth', 'me'])).toEqual(GUEST_PRIVATE_AUTH);
    expect(qc.getQueryData(['archive', 'search', '秘密', 8])).toBeUndefined();
    expect(sessionLifecycle.getSnapshot().shieldState).toBe('none');
    expect(mockDocument.documentElement.dataset.sessionShield).toBeUndefined();
  });

  it('preserves valid owner session caches & state when BFCache restore confirms active session', async () => {
    const { mockWindow, mockDocument } = createMockWindow();
    qc.setQueryData(['auth', 'me'], OWNER_AUTH);
    qc.setQueryData(['archive', 'search', '京都', 8], { query: '京都', totalHits: 4 });
    const shellBefore = sessionLifecycle.getSnapshot().shellGeneration;

    const fetchAuthMe = vi.fn(async () => OWNER_AUTH);
    sessionLifecycle.install({
      queryClient: qc,
      authMeQueryKey: ['auth', 'me'],
      fetchAuthMe,
      isApiMode: true,
    });

    mockWindow.dispatch('pagehide', { persisted: true });
    expect(mockDocument.documentElement.dataset.sessionShield).toBe('revalidating');

    mockWindow.dispatch('pageshow', { persisted: true });
    await vi.waitFor(() => {
      expect(sessionLifecycle.getSnapshot().shieldState).toBe('none');
    });
    expect(mockDocument.documentElement.dataset.sessionShield).toBeUndefined();
    expect(sessionLifecycle.getSnapshot().shellGeneration).toBe(shellBefore);
    expect(qc.getQueryData(['archive', 'search', '京都', 8])).toEqual({ query: '京都', totalHits: 4 });
  });

  it('triggers unified session revocation on private media 401, purges blobs & overlays once under concurrent 401s, and ignores late 401s after re-login (IA093-01)', async () => {
    const origImage = globalThis.Image;
    const origFetch = globalThis.fetch;
    const origCreateObj = URL.createObjectURL;
    const origRevokeObj = URL.revokeObjectURL;

    const { localMap } = createMockWindow();
    const revokedUrls: string[] = [];
    let objSeq = 0;

    Object.defineProperty(globalThis, 'Image', {
      value: class FakeImage {
        decoding = 'async';
        complete = false;
        naturalWidth = 0;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          if (!_v) return;
          this.complete = true;
          this.naturalWidth = 480;
          queueMicrotask(() => this.onload?.());
        }
        decode() {
          return Promise.resolve();
        }
      },
      configurable: true,
      writable: true,
    });
    URL.createObjectURL = vi.fn(() => `blob:moments-ia093-${++objSeq}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revokedUrls.push(u);
    });

    const overlayTeardown = vi.fn();
    const unregisterOverlay = registerRouteCleanup(overlayTeardown);

    try {
      clearLoadedImageMemory();
      qc.setQueryData(['auth', 'me'], OWNER_AUTH);
      qc.setQueryData(['archive', 'gallery', 'overview'], { featured: [{ id: 'p-priv-1' }] });

      const fetchAuthMe = vi.fn(async () => GUEST_PRIVATE_AUTH);
      sessionLifecycle.install({
        queryClient: qc,
        authMeQueryKey: ['auth', 'me'],
        fetchAuthMe,
        isApiMode: true,
      });

      // 1. Load one private photo into volatile Blob cache while authenticated
      globalThis.fetch = vi.fn(async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'image/webp' },
        }),
      ) as unknown as typeof fetch;

      const cachedUrl = '/media/derivatives/cached-01/thumb?cp=2';
      const blob1 = await loadImageHandle({ url: cachedUrl, priority: 1, isPrivate: true }).promise;
      expect(blob1).toBe('blob:moments-ia093-1');
      expect(getCachedImageUrl(cachedUrl, true)).toBe('blob:moments-ia093-1');

      // 2. Non-401 (403/404) MUST NOT revoke session or purge cached blob
      globalThis.fetch = vi.fn(async (u: string) =>
        new Response(null, { status: u.includes('403') ? 403 : 404 }),
      ) as unknown as typeof fetch;

      await expect(
        loadImageHandle({ url: '/media/derivatives/err-403/thumb?cp=2', priority: 1, maxRetries: 0, isPrivate: true }).promise,
      ).rejects.toThrow(/403/);
      await expect(
        loadImageHandle({ url: '/media/derivatives/err-404/thumb?cp=2', priority: 1, maxRetries: 0, isPrivate: true }).promise,
      ).rejects.toThrow(/404/);
      expect(qc.getQueryData<AuthMeDTO>(['auth', 'me'])?.authenticated).toBe(true);
      expect(getCachedImageUrl(cachedUrl, true)).toBe('blob:moments-ia093-1');

      // 3. Concurrent private media 401s + a slow in-flight old-session request
      const deferreds: Array<(res: Response) => void> = [];
      globalThis.fetch = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            deferreds.push(resolve);
          }),
      ) as unknown as typeof fetch;

      const shellBefore = sessionLifecycle.getSnapshot().shellGeneration;
      const h401a = loadImageHandle({ url: '/media/derivatives/rev-a/thumb?cp=2', priority: 1, isPrivate: true });
      const h401b = loadImageHandle({ url: '/media/derivatives/rev-b/thumb?cp=2', priority: 1, isPrivate: true });
      const hLate200 = loadImageHandle({ url: '/media/derivatives/late-200/thumb?cp=2', priority: 1, isPrivate: true });
      const hLate401 = loadImageHandle({ url: '/media/derivatives/late-401/thumb?cp=2', priority: 1, isPrivate: true });

      const settled = Promise.allSettled([h401a.promise, h401b.promise, hLate200.promise, hLate401.promise]);

      // Resolve two concurrent 401s back-to-back
      deferreds[0](new Response(null, { status: 401 }));
      deferreds[1](new Response(null, { status: 401 }));
      await Promise.resolve();
      await Promise.resolve();

      // Synchronously revoked ONCE, old blob revoked, overlay torn down, logout broadcast written
      expect(revokedUrls).toEqual(['blob:moments-ia093-1']);
      expect(getCachedImageUrl(cachedUrl, true)).toBeNull();
      expect(getPrivateBlobCacheStats().count).toBe(0);
      expect(overlayTeardown).toHaveBeenCalledTimes(1);
      expect(sessionLifecycle.getSnapshot().shellGeneration).toBe(shellBefore + 1);
      expect(qc.getQueryData(['archive', 'gallery', 'overview'])).toBeUndefined();
      expect(JSON.parse(localMap.get(AUTH_EVENT_STORAGE_KEY)!).type).toBe('logout');

      await vi.waitFor(() => {
        expect(sessionLifecycle.getSnapshot().transitioning).toBe(false);
      });
      expect(fetchAuthMe).toHaveBeenCalledTimes(1);
      expect(qc.getQueryData(['auth', 'me'])).toEqual(GUEST_PRIVATE_AUTH);

      // 4. Re-login cleanly, then let the old session's late 200 & late 401 arrive!
      sessionLifecycle.onLocalLoginSuccess(OWNER_AUTH);
      const shellAfterRelogin = sessionLifecycle.getSnapshot().shellGeneration;
      const epochAfterRelogin = sessionLifecycle.getSessionEpoch();

      // Late 200 from old session MUST NOT repopulate privateBlobCache
      deferreds[2](
        new Response(new Uint8Array([5, 6, 7]), {
          status: 200,
          headers: { 'Content-Type': 'image/webp' },
        }),
      );
      // Late 401 from old session MUST NOT revoke newly established valid session
      deferreds[3](new Response(null, { status: 401 }));
      await settled;
      await Promise.resolve();
      await Promise.resolve();

      expect(getPrivateBlobCacheStats().count).toBe(0);
      expect(qc.getQueryData(['auth', 'me'])).toEqual(OWNER_AUTH);
      expect(sessionLifecycle.getSnapshot().shellGeneration).toBe(shellAfterRelogin);
      expect(sessionLifecycle.getSessionEpoch()).toBe(epochAfterRelogin);
      expect(fetchAuthMe).toHaveBeenCalledTimes(1);

      // 5. After re-login, new private photo loads cleanly
      globalThis.fetch = vi.fn(async () =>
        new Response(new Uint8Array([7, 8, 9]), {
          status: 200,
          headers: { 'Content-Type': 'image/webp' },
        }),
      ) as unknown as typeof fetch;

      const blobAfterRelogin = await loadImageHandle({
        url: '/media/derivatives/fresh-01/thumb?cp=2',
        priority: 1,
        isPrivate: true,
      }).promise;
      expect(blobAfterRelogin).toBe('blob:moments-ia093-2');
      expect(getCachedImageUrl('/media/derivatives/fresh-01/thumb?cp=2', true)).toBe('blob:moments-ia093-2');
    } finally {
      unregisterOverlay();
      clearLoadedImageMemory();
      Object.defineProperty(globalThis, 'Image', { value: origImage, configurable: true, writable: true });
      globalThis.fetch = origFetch;
      URL.createObjectURL = origCreateObj;
      URL.revokeObjectURL = origRevokeObj;
    }
  });
});
