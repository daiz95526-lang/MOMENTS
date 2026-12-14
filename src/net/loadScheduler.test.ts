import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLoadedImageMemory,
  evictPrivateMediaUrl,
  getCachedImageUrl,
  getPrivateBlobCacheStats,
  loadImageHandle,
  registerPrivateMediaAuthBridge,
  retainPrivateMediaUrl,
} from './loadScheduler';
import { selectProgressiveVariants } from '../components/photo/Photo';
import type { PhotoQualityPolicy } from '../quality/renderQuality';

const HIGH_POLICY: PhotoQualityPolicy = {
  maxBrowsingWidth: 2560,
  allowHeroViewerHd: true,
  preferLightboxHd: true,
  cinemaMaxTier: 'viewer',
  cinemaPreloadWindow: 3,
  photoDprCap: 2,
};

const SAMPLE_MEDIA = {
  aspectRatio: 1.5,
  thumb: '/media/demo/480.webp',
  lqip: 'data:image/webp;base64,AAAA',
  variants: [
    { purpose: 'thumb' as const, src: '/media/demo/480.webp', w: 480, h: 320, format: 'webp' as const },
    { purpose: 'preview' as const, src: '/media/demo/960.webp', w: 960, h: 640, format: 'webp' as const },
    { purpose: 'display' as const, src: '/media/demo/1600.webp', w: 1600, h: 1067, format: 'webp' as const },
    { purpose: 'viewer' as const, src: '/media/demo/2560.webp', w: 2560, h: 1707, format: 'webp' as const },
    { purpose: 'viewer_hd' as const, src: '/media/demo/3840.webp', w: 3840, h: 2560, format: 'webp' as const },
  ],
};

describe('loadScheduler & Photo progressive selection (Phase 09.2-E)', () => {
  const origWindow = globalThis.window;
  const origDoc = globalThis.document;
  const origImage = globalThis.Image;
  const origFetch = globalThis.fetch;
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;

  beforeEach(() => {
    clearLoadedImageMemory();
  });

  afterEach(() => {
    clearLoadedImageMemory();
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDoc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'Image', { value: origImage, configurable: true, writable: true });
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
  });

  it('deduplicates concurrent private fetches into 1 network request and revokes blob URLs synchronously on clearLoadedImageMemory', async () => {
    const revoked: string[] = [];
    let objSeq = 0;

    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: {
        hidden: false,
        addEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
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
          this.naturalWidth = 960;
          queueMicrotask(() => this.onload?.());
        }
        decode() {
          return Promise.resolve();
        }
      },
      configurable: true,
      writable: true,
    });

    URL.createObjectURL = vi.fn(() => `blob:moments-test-${++objSeq}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u);
    });

    let fetchCount = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCount += 1;
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' },
      });
    }) as unknown as typeof fetch;

    const privUrl = '/media/derivatives/asset-01/preview';
    const h1 = loadImageHandle({ url: privUrl, priority: 3, isPrivate: true });
    const h2 = loadImageHandle({ url: privUrl, priority: 1, isPrivate: true });

    // In-place priority promotion should not abort or duplicate
    h1.setPriority(1);

    const [u1, u2] = await Promise.all([h1.promise, h2.promise]);
    expect(fetchCount).toBe(1);
    expect(u1).toBe('blob:moments-test-1');
    expect(u2).toBe('blob:moments-test-1');
    expect(getCachedImageUrl(privUrl, true)).toBe('blob:moments-test-1');
    expect(getPrivateBlobCacheStats().count).toBe(1);

    const release = retainPrivateMediaUrl(privUrl);
    release();

    // Logout / session revocation MUST immediately revoke ObjectURL and empty cache
    clearLoadedImageMemory();
    expect(revoked).toEqual(['blob:moments-test-1']);
    expect(getCachedImageUrl(privUrl, true)).toBeNull();
    expect(getPrivateBlobCacheStats().count).toBe(0);
  });

  it('selects 960w directly for ~440px card (optical sharpness margin) and respects cover crop magnification', () => {
    Object.defineProperty(globalThis, 'window', {
      value: { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1 },
      configurable: true,
      writable: true,
    });

    // 440px card on DPR 1 -> 440 * 1.15 = 506px -> steps up cleanly to 960w directly in 1 stage
    const card = selectProgressiveVariants(SAMPLE_MEDIA, HIGH_POLICY, 'standard', '440px', 440, 293);
    expect(card.targetW).toBe(960);
    expect(card.previewSrc).toBe(card.targetSrc);

    // Landscape 1.5 photo in tall 360x600 object-fit:cover slot -> effective width = 600*1.5 = 900 * 1.15 = 1035 -> 1600w
    const tallCover = selectProgressiveVariants(SAMPLE_MEDIA, HIGH_POLICY, 'standard', '360px', 360, 600);
    expect(tallCover.targetW).toBe(1600);

    // Hero on DPR 1 1440x900 normal network -> goes directly to 2560w (1440 * 1.15 = 1656 -> 2560w) without blurry 960w hop
    const hero = selectProgressiveVariants(SAMPLE_MEDIA, HIGH_POLICY, 'hero', '100vw');
    expect(hero.targetW).toBe(2560);
    expect(hero.previewSrc).toBe(hero.targetSrc);
  });

  it('guarantees fast recognizable Stage 1 (480w card / 960w hero) for Private Edition while preserving full HD target', () => {
    Object.defineProperty(globalThis, 'window', {
      value: { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 2 },
      configurable: true,
      writable: true,
    });

    const PRIVATE_MEDIA = {
      aspectRatio: 1.5,
      thumb: '/media/derivatives/priv-01/thumb?v=1&cp=2',
      lqip: 'data:image/webp;base64,AAAA',
      variants: [
        { purpose: 'thumb' as const, src: '/media/derivatives/priv-01/thumb?v=1&cp=2', w: 480, h: 320, format: 'webp' as const },
        { purpose: 'preview' as const, src: '/media/derivatives/priv-01/preview?v=1&cp=2', w: 960, h: 640, format: 'webp' as const },
        { purpose: 'display' as const, src: '/media/derivatives/priv-01/display?v=1&cp=2', w: 1600, h: 1067, format: 'webp' as const },
        { purpose: 'viewer' as const, src: '/media/derivatives/priv-01/viewer?v=1&cp=2', w: 2560, h: 1707, format: 'webp' as const },
        { purpose: 'viewer_hd' as const, src: '/media/derivatives/priv-01/viewer_hd?v=1&cp=2', w: 3840, h: 2560, format: 'webp' as const },
      ],
    };

    const card = selectProgressiveVariants(PRIVATE_MEDIA, HIGH_POLICY, 'standard', '440px', 440, 293);
    expect(card.previewW).toBe(480);
    expect(card.targetW).toBe(1600);

    const hero = selectProgressiveVariants(PRIVATE_MEDIA, HIGH_POLICY, 'hero', '100vw');
    expect(hero.previewW).toBe(960);
    expect(hero.targetW).toBe(3840);
  });

  it('yields Private P2 HD upgrades until visible P1 previews complete and supports single-entry eviction', async () => {
    const order: string[] = [];
    const resolvers = new Map<string, () => void>();
    let objSeq = 0;

    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { hidden: false, addEventListener: () => {} },
      configurable: true,
      writable: true,
    });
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

    URL.createObjectURL = vi.fn(() => `blob:moments-prio-${++objSeq}`);
    URL.revokeObjectURL = vi.fn();

    globalThis.fetch = vi.fn((url: string) => {
      order.push(url);
      return new Promise<Response>((resolve) => {
        resolvers.set(url, () =>
          resolve(
            new Response(new Uint8Array([1, 2, 3, 4]), {
              status: 200,
              headers: { 'Content-Type': 'image/webp' },
            }),
          ),
        );
      });
    }) as unknown as typeof fetch;

    const p1Url = '/media/derivatives/a1/thumb';
    const p2Url = '/media/derivatives/a1/display';
    const h1 = loadImageHandle({ url: p1Url, priority: 1, isPrivate: true });
    const h2 = loadImageHandle({ url: p2Url, priority: 2, isPrivate: true });

    // P2 HD upgrade MUST NOT start while P1 visible preview is still active
    expect(order).toEqual([p1Url]);

    resolvers.get(p1Url)?.();
    await h1.promise;
    // Allow `.finally()` microtask to decrement activeHigh and pump queued P2 upgrade
    await Promise.resolve();

    // Once P1 completes, P2 automatically starts
    expect(order).toEqual([p1Url, p2Url]);
    resolvers.get(p2Url)?.();
    await h2.promise;

    expect(getPrivateBlobCacheStats().count).toBe(2);
    evictPrivateMediaUrl(p1Url);
    expect(getCachedImageUrl(p1Url, true)).toBeNull();
    expect(getCachedImageUrl(p2Url, true)).toBe('blob:moments-prio-2');
  });

  it('preserves active inFlightByUrl identity when a cancelled task settles late (IA093-02)', async () => {
    let objSeq = 0;
    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { hidden: false, addEventListener: () => {} },
      configurable: true,
      writable: true,
    });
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
    URL.createObjectURL = vi.fn(() => `blob:moments-overlap-${++objSeq}`);
    URL.revokeObjectURL = vi.fn();

    const resolvers: Array<{ resolve: (r: Response) => void; reject: (e: Error) => void }> = [];
    let transfers = 0;
    globalThis.fetch = vi.fn(() => {
      transfers += 1;
      return new Promise<Response>((resolve, reject) => {
        resolvers.push({ resolve, reject });
      });
    }) as unknown as typeof fetch;

    const url = '/media/derivatives/overlap-01/preview?cp=2';

    // 1. Start old P1 task (transfer #1), then cancel it while its underlying fetch settles late
    const hOld = loadImageHandle({ url, priority: 1, isPrivate: true });
    expect(transfers).toBe(1);
    const oldOutcome = hOld.promise.catch((err) => (err instanceof Error ? err.name : String(err)));
    hOld.cancel();
    expect(await oldOutcome).toBe('AbortError');

    // 2. Immediately re-request the exact same URL (transfer #2 starts while old task is still settling)
    const hNew1 = loadImageHandle({ url, priority: 1, isPrivate: true });
    expect(transfers).toBe(2);

    // 3. Old task's delayed settlement arrives AFTER new task is already registered
    resolvers[0].reject(new DOMException('Late abort', 'AbortError'));
    await Promise.resolve();
    await Promise.resolve();

    // 4. Subsequent consumer for the same URL MUST reuse transfer #2 (no 3rd transfer!)
    //    and in-place priority promotion still works on the shared active task.
    const hNew2 = loadImageHandle({ url, priority: 0, isPrivate: true });
    hNew1.setPriority(0);
    expect(transfers).toBe(2);

    // 5. Resolve transfer #2 and confirm both consumers share the identical blob URL
    resolvers[1].resolve(
      new Response(new Uint8Array([9, 8, 7]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      }),
    );

    const [u1, u2] = await Promise.all([hNew1.promise, hNew2.promise]);
    expect(transfers).toBe(2);
    expect(u1).toBe(u2);
    expect(getPrivateBlobCacheStats()).toMatchObject({ count: 1, bytes: 3 });

    // 6. Also verify queued P3 re-entry + late old fulfillment + priority promotion
    const urlBg = '/media/derivatives/overlap-02/preview?cp=2';
    const hBgOld = loadImageHandle({ url: urlBg, priority: 3, isPrivate: true });
    const bgOldOutcome = hBgOld.promise.catch((err) => (err instanceof Error ? err.name : String(err)));
    hBgOld.cancel();
    expect(await bgOldOutcome).toBe('AbortError');

    const hBgNew1 = loadImageHandle({ url: urlBg, priority: 3, isPrivate: true });
    // Old P3 task settles late (even resolving with 200 after abort) -> frees bg lane, starts hBgNew1
    resolvers[2].resolve(
      new Response(new Uint8Array([1, 1, 1]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();

    // Subsequent consumer MUST attach to hBgNew1 and promote priority cleanly without duplicating transfer
    const hBgNew2 = loadImageHandle({ url: urlBg, priority: 1, isPrivate: true });
    hBgNew1.setPriority(1);
    expect(transfers).toBe(4); // 2 from overlap-01 + 2 from overlap-02 (expected 2 per URL, NOT 3)

    resolvers[3].resolve(
      new Response(new Uint8Array([4, 5, 6]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      }),
    );
    const [b1, b2] = await Promise.all([hBgNew1.promise, hBgNew2.promise]);
    expect(b1).toBe(b2);
    expect(transfers).toBe(4);
    expect(getPrivateBlobCacheStats()).toMatchObject({ count: 2, bytes: 6 });
  });

  it('notifies auth bridge ONLY on active-epoch private 401 and ignores 403/404/network/public failures (IA093-01)', async () => {
    let objSeq = 0;
    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { hidden: false, addEventListener: () => {} },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'Image', {
      value: class FakeImage {
        decoding = 'async';
        complete = false;
        naturalWidth = 0;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          if (!_v) return;
          queueMicrotask(() => this.onerror?.());
        }
        decode() {
          return Promise.resolve();
        }
      },
      configurable: true,
      writable: true,
    });
    URL.createObjectURL = vi.fn(() => `blob:moments-auth-${++objSeq}`);
    URL.revokeObjectURL = vi.fn();

    const unauthorizedEvents: Array<{ url: string; status: 401; memoryEpoch: number; sessionEpoch?: number }> = [];
    const currentSessionEpoch = 7;
    const unregister = registerPrivateMediaAuthBridge({
      getSessionEpoch: () => currentSessionEpoch,
      onUnauthorized: (evt) => {
        unauthorizedEvents.push(evt);
      },
    });

    try {
      // 403, 404, and network errors MUST NOT trigger unauthorized bridge
      globalThis.fetch = vi.fn(async (url: string) => {
        if (url.includes('forbidden')) return new Response(null, { status: 403 });
        if (url.includes('missing')) return new Response(null, { status: 404 });
        if (url.includes('netfail')) throw new TypeError('Failed to fetch');
        return new Response(null, { status: 401 });
      }) as unknown as typeof fetch;

      await expect(
        loadImageHandle({ url: '/media/derivatives/forbidden/thumb?cp=2', priority: 1, maxRetries: 0, isPrivate: true }).promise,
      ).rejects.toThrow(/403/);
      await expect(
        loadImageHandle({ url: '/media/derivatives/missing/thumb?cp=2', priority: 1, maxRetries: 0, isPrivate: true }).promise,
      ).rejects.toThrow(/404/);
      await expect(
        loadImageHandle({ url: '/media/derivatives/netfail/thumb?cp=2', priority: 1, maxRetries: 0, isPrivate: true }).promise,
      ).rejects.toThrow(/Failed to fetch/);
      await expect(
        loadImageHandle({ url: '/media/public-demo/480.webp', priority: 1, maxRetries: 0, isPrivate: false }).promise,
      ).rejects.toThrow(/Image load failed/);
      expect(unauthorizedEvents).toEqual([]);

      // Explicit private 401 MUST notify auth bridge with captured sessionEpoch & memoryEpoch
      await expect(
        loadImageHandle({ url: '/media/derivatives/revoked/thumb?cp=2', priority: 1, maxRetries: 2, isPrivate: true }).promise,
      ).rejects.toThrow(/401/);
      expect(unauthorizedEvents).toHaveLength(1);
      expect(unauthorizedEvents[0]).toMatchObject({
        url: '/media/derivatives/revoked/thumb?cp=2',
        status: 401,
        sessionEpoch: 7,
      });
    } finally {
      unregister();
    }
  });
});
