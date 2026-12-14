import { selectCinemaImageUrl, type CinemaImageTierCap } from '../../../shared/cinema';
import type { CinemaSceneDTO, MediaAssetDTO } from '../../../shared/types';
import { getCachedImageUrl, isPrivateMediaUrl, loadImagePrioritized } from '../../net/loadScheduler';

export type PreloadState = 'loading' | 'ready' | 'error';

interface CacheEntry {
  url: string;
  state: PreloadState;
  img: HTMLImageElement | null;
  lastUsed: number;
}

const MAX_RETAINED_IMAGES = 10;

/**
 * Bounded on-demand image preloader for Memory Cinema (Phase 08.3 Section 11).
 *
 * - Uses derived `display` / `preview` variants (never loads all high-res originals at once).
 * - Preloads active + upcoming 2–3 scenes to avoid black frames during crossfades.
 * - Evicts distant cached HTMLImageElement references to prevent steady memory growth.
 */
export class CinemaPreloader {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly activeWaiters = new Set<() => void>();
  private readonly pendingQueue: Array<{
    asset: MediaAssetDTO;
    preferCompact: boolean;
    maxTier?: CinemaImageTierCap;
  }> = [];
  private queueRunning = false;
  private queueTimer: ReturnType<typeof setTimeout> | null = null;
  private tickCounter = 0;
  private disposed = false;
  private readonly onUpdate?: () => void;

  constructor(onUpdate?: () => void) {
    this.onUpdate = onUpdate;
  }

  private pumpQueue() {
    if (this.disposed || this.queueRunning) return;
    const next = this.pendingQueue.shift();
    if (!next) return;
    this.queueRunning = true;
    void this.preloadAsset(next.asset, next.preferCompact, next.maxTier).finally(() => {
      this.queueRunning = false;
      if (this.disposed || this.pendingQueue.length === 0) return;
      // Yield 45ms between background scene decodes so iOS/iPadOS Safari never stalls audio/compositor
      this.queueTimer = setTimeout(() => {
        this.queueTimer = null;
        this.pumpQueue();
      }, 45);
    });
  }

  getState(assetId: string): PreloadState | undefined {
    return this.cache.get(assetId)?.state;
  }

  preloadAsset(
    asset: MediaAssetDTO,
    preferCompact: boolean,
    maxTier?: CinemaImageTierCap,
  ): Promise<PreloadState> {
    if (this.disposed) return Promise.resolve('error');
    const url = selectCinemaImageUrl(asset, preferCompact, maxTier);
    const existing = this.cache.get(asset.id);
    if (existing && existing.url === url) {
      existing.lastUsed = ++this.tickCounter;
      if (existing.state === 'ready' || existing.state === 'error') {
        return Promise.resolve(existing.state);
      }
    }

    // Reuse session-isolated volatile blob cache for Private Edition (eliminates double fetch!)
    if (isPrivateMediaUrl(url)) {
      const cachedBlob = getCachedImageUrl(url, true);
      if (cachedBlob) {
        this.cache.set(asset.id, { url, state: 'ready', img: null, lastUsed: ++this.tickCounter });
        this.evictOldEntries();
        return Promise.resolve('ready');
      }
      const entry: CacheEntry = { url, state: 'loading', img: null, lastUsed: ++this.tickCounter };
      this.cache.set(asset.id, entry);
      this.evictOldEntries();
      return loadImagePrioritized({ url, priority: 1, maxRetries: 2, timeoutMs: 20_000, isPrivate: true })
        .then(() => {
          if (!this.disposed && this.cache.get(asset.id) === entry) {
            entry.state = 'ready';
            this.onUpdate?.();
          }
          return 'ready' as const;
        })
        .catch(() => {
          if (!this.disposed && this.cache.get(asset.id) === entry) {
            entry.state = 'error';
            this.onUpdate?.();
          }
          return 'error' as const;
        });
    }

    const img = new Image();
    img.decoding = 'async';
    const entry: CacheEntry = {
      url,
      state: 'loading',
      img,
      lastUsed: ++this.tickCounter,
    };
    this.cache.set(asset.id, entry);
    this.evictOldEntries();

    return new Promise((resolve) => {
      let settled = false;
      const done = (state: PreloadState) => {
        if (settled) return;
        settled = true;
        img.onload = null;
        img.onerror = null;
        if (!this.disposed && this.cache.get(asset.id) === entry) {
          entry.state = state;
          this.onUpdate?.();
        }
        resolve(state);
      };

      img.onload = () => {
        if (this.disposed) {
          done('error');
          return;
        }
        if (typeof img.decode === 'function') {
          img.decode().then(() => done('ready')).catch(() => done('ready'));
        } else {
          done('ready');
        }
      };
      img.onerror = () => done('error');
      img.src = url;
    });
  }

  preloadWindow(
    scenes: CinemaSceneDTO[],
    centerIndex: number,
    preferCompact: boolean,
    maxTier?: CinemaImageTierCap,
    aheadCount = 3,
  ) {
    if (this.disposed) return;
    const steps = Math.max(1, Math.min(4, aheadCount));
    // Current scene loads immediately; upcoming scenes serialize through the background queue
    // to prevent concurrent high-res WebP decode bursts from competing with mobile Safari audio.
    const current = scenes[centerIndex];
    if (current) {
      for (const asset of current.assets) {
        void this.preloadAsset(asset, preferCompact, maxTier);
      }
    }
    this.pendingQueue.length = 0;
    for (let offset = 1; offset <= steps; offset++) {
      const sc = scenes[centerIndex + offset];
      if (!sc) continue;
      for (const asset of sc.assets) {
        const url = selectCinemaImageUrl(asset, preferCompact, maxTier);
        const existing = this.cache.get(asset.id);
        if (existing && existing.url === url && existing.state === 'ready') {
          existing.lastUsed = ++this.tickCounter;
          continue;
        }
        this.pendingQueue.push({ asset, preferCompact, maxTier });
      }
    }
    this.pumpQueue();
  }

  /**
   * Wait for initial scenes to decode, bounded by `timeoutMs` and cancellable via `signal`
   * or `clear()`. Returns `true` if preparation completed while active, `false` if cancelled/disposed.
   */
  async waitForInitialScenes(
    scenes: CinemaSceneDTO[],
    startIndex: number,
    preferCompact: boolean,
    timeoutMs = 1500,
    signal?: AbortSignal,
    maxTier?: CinemaImageTierCap,
  ): Promise<boolean> {
    if (this.disposed || signal?.aborted) return false;
    const targets: Promise<PreloadState>[] = [];
    for (const idx of [startIndex, startIndex + 1]) {
      const sc = scenes[idx];
      if (!sc) continue;
      for (const a of sc.assets) {
        targets.push(this.preloadAsset(a, preferCompact, maxTier));
      }
    }
    if (targets.length === 0) return !this.disposed && !signal?.aborted;

    return new Promise<boolean>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const finish = (completed: boolean) => {
        if (finished) return;
        finished = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        signal?.removeEventListener('abort', onCancel);
        this.activeWaiters.delete(onCancel);
        resolve(completed);
      };

      const onCancel = () => finish(false);

      this.activeWaiters.add(onCancel);
      signal?.addEventListener('abort', onCancel, { once: true });

      timer = setTimeout(() => {
        finish(!this.disposed && !signal?.aborted);
      }, timeoutMs);

      void Promise.allSettled(targets).then(() => {
        finish(!this.disposed && !signal?.aborted);
      });
    });
  }

  private evictOldEntries() {
    if (this.cache.size <= MAX_RETAINED_IMAGES) return;
    const sorted = [...this.cache.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    const toRemove = sorted.length - MAX_RETAINED_IMAGES;
    for (let i = 0; i < toRemove; i++) {
      const [id, entry] = sorted[i];
      if (entry.img) {
        entry.img.onload = null;
        entry.img.onerror = null;
        entry.img = null;
      }
      this.cache.delete(id);
    }
  }

  clear() {
    this.disposed = true;
    this.pendingQueue.length = 0;
    if (this.queueTimer !== null) {
      clearTimeout(this.queueTimer);
      this.queueTimer = null;
    }
    for (const cancel of [...this.activeWaiters]) {
      cancel();
    }
    this.activeWaiters.clear();
    for (const entry of this.cache.values()) {
      if (entry.img) {
        entry.img.onload = null;
        entry.img.onerror = null;
        entry.img = null;
      }
    }
    this.cache.clear();
  }
}
