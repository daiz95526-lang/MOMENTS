/**
 * MOMENTS. 此刻 — Public-Network-First Resource Load Coordinator (Phase 09.2-E)
 *
 * Coordinates network priorities, deduplication, in-place priority promotion, and
 * session-isolated volatile memory reuse across public & private editions:
 *
 * - P0 (Active Hero / Lightbox primary / Route chunks): highest priority, always preempts P3.
 * - P1 (Viewport-visible images & Hero HD upgrades): bounded concurrency (4–6), never aborted
 *   on scroll priority promotion (`promoteTaskPriority` upgrades in-place).
 * - P2 (Viewport-visible HD upgrades): dedicated bounded concurrency (2–3 normal / 1–2 slow),
 *   NEVER starved by off-screen P3 preloads.
 * - P3 (Off-screen buffer / hover warm): runs strictly when P0/P1/route loads are quiet.
 * - Real in-flight deduplication (`inFlightByUrl`) so simultaneous requests for the same URL
 *   share a single network transfer and decode.
 * - Session-isolated bounded in-memory Blob/ObjectURL cache for Private Edition (`/media/derivatives/*`):
 *   eliminates the double-download caused by `Cache-Control: private, no-store` while strictly
 *   obeying zero-persistence & instant revocation (`clearLoadedImageMemory()` revokes every
 *   ObjectURL and invalidates `memoryEpoch` synchronously on logout / 401 / session revocation).
 */

import { DERIVATIVE_URL_PREFIX, ORIGINAL_URL_PREFIX } from '../../shared/mediaUrls';

export type LoadPriority = 0 | 1 | 2 | 3;

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: string, fn: () => void) => void;
}

interface TaskSubscriber {
  id: number;
  priority: LoadPriority;
  signal?: AbortSignal;
  onAbort?: () => void;
  resolve: (resolvedUrl: string) => void;
  reject: (err: Error) => void;
  settled: boolean;
}

interface SharedTask {
  id: number;
  url: string;
  isPrivate: boolean;
  epoch: number;
  routeGen: number;
  timeoutMs: number;
  maxRetries: number;
  priority: LoadPriority;
  state: 'queued' | 'running' | 'done';
  lane: 'high' | 'upgrade' | 'bg' | null;
  internalAbort: AbortController;
  subscribers: TaskSubscriber[];
}

interface PrivateBlobEntry {
  objectUrl: string;
  bytes: number;
  epoch: number;
  lastUsedAt: number;
  refCount: number;
}

const MAX_LOADED_URL_CACHE = 800;
const MAX_PRIVATE_BLOB_ENTRIES = 96;
const MAX_PRIVATE_BLOB_BYTES = 48 * 1024 * 1024; // 48 MiB bounded volatile RAM cap

const loadedUrls = new Set<string>();
const privateBlobCache = new Map<string, PrivateBlobEntry>();
let privateBlobTotalBytes = 0;

const inFlightByUrl = new Map<string, SharedTask>();
const queue: SharedTask[] = [];

let memoryEpoch = 1;
let nextTaskId = 1;
let nextSubId = 1;
let routeGeneration = 1;
let activeRouteLoads = 0;
let activeHigh = 0; // P0 + P1
let activeUpgrade = 0; // P2
let activeBg = 0; // P3

// Adaptive network telemetry (works on Safari/iOS where navigator.connection is absent)
let ewmaLoadMs = 450;
let ewmaMbps = 12;
let observedSamples = 0;

const routeListeners = new Set<() => void>();
const recoveryListeners = new Set<() => void>();
let globalListenersBound = false;

export interface PrivateMediaUnauthorizedEvent {
  url: string;
  status: 401;
  memoryEpoch: number;
  sessionEpoch?: number;
}

export interface PrivateMediaAuthBridge {
  /** Returns the current session epoch at request dispatch so late 401s cannot revoke a newer login. */
  getSessionEpoch?: () => number;
  /** Invoked when an active-epoch private media request receives an explicit HTTP 401. */
  onUnauthorized: (event: PrivateMediaUnauthorizedEvent) => void;
}

let privateMediaAuthBridge: PrivateMediaAuthBridge | null = null;

/**
 * Registers the unified session auth bridge used by private media fetches
 * without introducing a circular module dependency between `loadScheduler`
 * and `sessionLifecycle`.
 */
export function registerPrivateMediaAuthBridge(bridge: PrivateMediaAuthBridge): () => void {
  privateMediaAuthBridge = bridge;
  return () => {
    if (privateMediaAuthBridge === bridge) {
      privateMediaAuthBridge = null;
    }
  };
}

function notifyPrivateMediaUnauthorized(event: PrivateMediaUnauthorizedEvent): void {
  const bridge = privateMediaAuthBridge;
  if (!bridge) return;
  try {
    bridge.onUnauthorized(event);
  } catch {
    // Never let auth bridge errors corrupt scheduler cleanup
  }
}

function ensureGlobalListeners() {
  if (globalListenersBound || typeof window === 'undefined') return;
  globalListenersBound = true;

  const triggerRecovery = () => {
    for (const fn of recoveryListeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
    pumpQueue();
  };

  window.addEventListener('online', triggerRecovery);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) triggerRecovery();
  });
}

function getConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { connection?: NetworkInformationLike };
  return nav.connection ?? null;
}

export function recordNetworkThroughput(bytes: number, durationMs: number): void {
  if (!Number.isFinite(bytes) || !Number.isFinite(durationMs) || bytes < 16_384 || durationMs < 25) {
    return;
  }
  const mbps = (bytes * 8) / (durationMs * 1000);
  if (!Number.isFinite(mbps) || mbps <= 0) return;
  const clamped = Math.min(200, Math.max(0.05, mbps));
  ewmaMbps = observedSamples === 0 ? clamped : ewmaMbps * 0.7 + clamped * 0.3;
  observedSamples += 1;
}

/**
 * Records a network stall/timeout signal so `isConstrainedNetwork()` adapts immediately
 * instead of staying blind at startup when large transfers time out before completing.
 */
function recordSlowNetworkSignal(estimatedMbps = 0.8): void {
  const clamped = Math.min(4.0, Math.max(0.2, estimatedMbps));
  ewmaMbps = observedSamples === 0 ? clamped : Math.min(ewmaMbps * 0.55 + clamped * 0.45, 2.5);
  observedSamples = Math.max(observedSamples + 1, 2);
  ewmaLoadMs = Math.max(ewmaLoadMs * 0.6 + 3500 * 0.4, 2400);
}

export function getEstimatedDownlinkMbps(): number {
  const conn = getConnection();
  if (observedSamples >= 2) return +ewmaMbps.toFixed(2);
  if (conn && typeof conn.downlink === 'number' && conn.downlink > 0) {
    return conn.downlink;
  }
  return +ewmaMbps.toFixed(2);
}

/**
 * Returns true when running on a constrained or high-latency public link
 * (detected either via Network Information API or observed EWMA timings/throughput).
 */
export function isConstrainedNetwork(): boolean {
  const conn = getConnection();
  if (conn) {
    if (conn.saveData) return true;
    if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
      return true;
    }
    if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 4.0) {
      return true;
    }
    if (typeof conn.rtt === 'number' && conn.rtt >= 220) {
      return true;
    }
  }
  if (observedSamples >= 2 && ewmaMbps < 4.5) return true;
  return ewmaLoadMs > 1800;
}

function getConcurrencyBudgets(): { highMax: number; upgradeMax: number; bgMax: number; totalMax: number } {
  if (isConstrainedNetwork()) {
    // Allow 4 parallel Stage 1 previews (so 1 backoff-sleeping retry never stalls others)
    // and 2 parallel Stage 2 HD upgrades once all visible Stage 1 previews have cleared.
    return { highMax: 4, upgradeMax: 2, bgMax: 1, totalMax: 4 };
  }
  // Cap totalMax at 6 to align cleanly with browser HTTP/1.1 6-socket pool per origin
  return { highMax: 5, upgradeMax: 2, bgMax: 1, totalMax: 6 };
}

function recordLoadTiming(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return;
  if (durationMs < 25) return;
  const clamped = Math.min(durationMs, 15_000);
  ewmaLoadMs = ewmaLoadMs * 0.72 + clamped * 0.28;
}

export function isPrivateMediaUrl(url: string): boolean {
  return url.startsWith(DERIVATIVE_URL_PREFIX) || url.startsWith(ORIGINAL_URL_PREFIX);
}

function evictPrivateBlobsIfNeeded() {
  if (
    privateBlobCache.size <= MAX_PRIVATE_BLOB_ENTRIES &&
    privateBlobTotalBytes <= MAX_PRIVATE_BLOB_BYTES
  ) {
    return;
  }
  const now = Date.now();
  // LRU eviction preferring unpinned entries first so visible DOM images are never revoked mid-display
  const entries = [...privateBlobCache.entries()].sort((a, b) => {
    const aPinned = a[1].refCount > 0 || now - a[1].lastUsedAt < 5_000 ? 1 : 0;
    const bPinned = b[1].refCount > 0 || now - b[1].lastUsedAt < 5_000 ? 1 : 0;
    if (aPinned !== bPinned) return aPinned - bPinned;
    return a[1].lastUsedAt - b[1].lastUsedAt;
  });

  for (const [key, entry] of entries) {
    if (
      privateBlobCache.size <= MAX_PRIVATE_BLOB_ENTRIES &&
      privateBlobTotalBytes <= MAX_PRIVATE_BLOB_BYTES
    ) {
      break;
    }
    if (
      (entry.refCount > 0 || now - entry.lastUsedAt < 5_000) &&
      privateBlobTotalBytes <= MAX_PRIVATE_BLOB_BYTES * 1.5
    ) {
      continue;
    }
    privateBlobCache.delete(key);
    privateBlobTotalBytes = Math.max(0, privateBlobTotalBytes - entry.bytes);
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // Ignore already-revoked URL
    }
  }
}

/**
 * Evicts a single cached private blob URL (e.g. if an `<img>` reports `onError` on a stale/revoked URL)
 * so the next load fetches a fresh copy cleanly.
 */
export function evictPrivateMediaUrl(canonicalUrl: string): void {
  const entry = privateBlobCache.get(canonicalUrl);
  if (!entry) return;
  privateBlobCache.delete(canonicalUrl);
  privateBlobTotalBytes = Math.max(0, privateBlobTotalBytes - entry.bytes);
  try {
    URL.revokeObjectURL(entry.objectUrl);
  } catch {
    // Ignore already-revoked URL
  }
}

function storePrivateBlob(url: string, blob: Blob, epoch: number): string {
  if (epoch !== memoryEpoch) {
    throw new DOMException('Session changed', 'AbortError');
  }
  const existing = privateBlobCache.get(url);
  if (existing && existing.epoch === memoryEpoch) {
    existing.lastUsedAt = Date.now();
    return existing.objectUrl;
  }
  const objectUrl = URL.createObjectURL(blob);
  privateBlobCache.set(url, {
    objectUrl,
    bytes: blob.size,
    epoch,
    lastUsedAt: Date.now(),
    refCount: 0,
  });
  privateBlobTotalBytes += blob.size;
  evictPrivateBlobsIfNeeded();
  return objectUrl;
}

/**
 * Pin/unpin a session-cached private objectURL while an `<img>` element is actively mounted
 * so LRU eviction avoids revoking an actively rendered image.
 * Always overridden synchronously by `clearLoadedImageMemory()` on logout/revocation.
 */
export function retainPrivateMediaUrl(canonicalUrl: string): () => void {
  const entry = privateBlobCache.get(canonicalUrl);
  if (!entry || entry.epoch !== memoryEpoch) return () => {};
  entry.refCount += 1;
  entry.lastUsedAt = Date.now();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const cur = privateBlobCache.get(canonicalUrl);
    if (cur === entry) {
      cur.refCount = Math.max(0, cur.refCount - 1);
    }
  };
}

/**
 * Returns a ready displayable URL if this image is already cached in the active tab session:
 * - Public URLs: returns the original URL if marked loaded.
 * - Private URLs: returns the volatile session-isolated `blob:` ObjectURL if present for the
 *   current `memoryEpoch` (zero re-download, zero disk persistence).
 */
export function getCachedImageUrl(url: string, isPrivate = isPrivateMediaUrl(url)): string | null {
  if (!url) return null;
  if (isPrivate) {
    const entry = privateBlobCache.get(url);
    if (entry && entry.epoch === memoryEpoch) {
      entry.lastUsedAt = Date.now();
      return entry.objectUrl;
    }
    return null;
  }
  return loadedUrls.has(url) ? url : null;
}

export function isImageLoaded(url: string): boolean {
  if (!url) return false;
  if (isPrivateMediaUrl(url)) {
    const entry = privateBlobCache.get(url);
    return Boolean(entry && entry.epoch === memoryEpoch);
  }
  return loadedUrls.has(url);
}

export function markImageLoaded(url: string): void {
  if (!url || isPrivateMediaUrl(url)) return;
  if (loadedUrls.has(url)) {
    loadedUrls.delete(url);
  }
  loadedUrls.add(url);
  if (loadedUrls.size > MAX_LOADED_URL_CACHE) {
    const oldest = loadedUrls.values().next().value;
    if (oldest) loadedUrls.delete(oldest);
  }
}

/**
 * Synchronously purges ALL session-isolated image memory on logout, 401, or session revocation:
 * - Bumps `memoryEpoch` so any late-resolving fetch discards its bytes immediately.
 * - Revokes EVERY `blob:` ObjectURL synchronously.
 * - Aborts all queued/in-flight private image fetches.
 */
export function clearLoadedImageMemory(): void {
  memoryEpoch += 1;
  ewmaLoadMs = 450;
  ewmaMbps = 12;
  observedSamples = 0;
  loadedUrls.clear();

  for (const entry of privateBlobCache.values()) {
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // Ignore
    }
  }
  privateBlobCache.clear();
  privateBlobTotalBytes = 0;

  for (let i = queue.length - 1; i >= 0; i -= 1) {
    const task = queue[i];
    queue.splice(i, 1);
    cancelSharedTask(task, new DOMException('Session cleared', 'AbortError'));
  }

  for (const task of [...inFlightByUrl.values()]) {
    cancelSharedTask(task, new DOMException('Session cleared', 'AbortError'));
  }
  inFlightByUrl.clear();
}

export function getPrivateBlobCacheStats(): { count: number; bytes: number; epoch: number } {
  return { count: privateBlobCache.size, bytes: privateBlobTotalBytes, epoch: memoryEpoch };
}

export function getRouteGeneration(): number {
  return routeGeneration;
}

export function isRouteTransitioning(): boolean {
  return activeRouteLoads > 0;
}

export function subscribeRouteTransition(listener: () => void): () => void {
  routeListeners.add(listener);
  return () => {
    routeListeners.delete(listener);
  };
}

export function subscribeNetworkRecovery(listener: () => void): () => void {
  ensureGlobalListeners();
  recoveryListeners.add(listener);
  return () => {
    recoveryListeners.delete(listener);
  };
}

function emitRouteTransition() {
  for (const fn of routeListeners) {
    try {
      fn();
    } catch {
      // Ignore listener errors
    }
  }
}

/**
 * Signal that an async route chunk is actively downloading.
 * Pauses background P3 preloads immediately so navigation gets full HTTP/2 bandwidth.
 */
export function beginRouteTransition(): () => void {
  activeRouteLoads += 1;
  if (activeRouteLoads === 1) emitRouteTransition();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeRouteLoads = Math.max(0, activeRouteLoads - 1);
    if (activeRouteLoads === 0) {
      emitRouteTransition();
      pumpQueue();
    }
  };
}

/**
 * Called on pathname changes: cancels still-queued low-priority tasks from the departing route.
 */
export function notifyRouteChanged(): void {
  routeGeneration += 1;
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    const task = queue[i];
    if (task.routeGen !== routeGeneration && task.priority >= 2) {
      queue.splice(i, 1);
      cancelSharedTask(task, new DOMException('Route changed', 'AbortError'));
    }
  }
  pumpQueue();
}

function recomputeTaskPriority(task: SharedTask) {
  let best: LoadPriority = 3;
  for (const sub of task.subscribers) {
    if (!sub.settled && sub.priority < best) {
      best = sub.priority;
    }
  }
  task.priority = best;
}

function cleanupSubscriber(sub: TaskSubscriber) {
  if (sub.signal && sub.onAbort) {
    sub.signal.removeEventListener('abort', sub.onAbort);
  }
}

function unregisterInFlightTask(task: SharedTask) {
  if (inFlightByUrl.get(task.url) === task) {
    inFlightByUrl.delete(task.url);
  }
}

function cancelSharedTask(task: SharedTask, err: Error) {
  task.state = 'done';
  unregisterInFlightTask(task);
  try {
    task.internalAbort.abort(err);
  } catch {
    // Ignore
  }
  for (const sub of task.subscribers) {
    if (sub.settled) continue;
    sub.settled = true;
    cleanupSubscriber(sub);
    sub.reject(err);
  }
  task.subscribers.length = 0;
}

function decodeImageElement(src: string, priority: LoadPriority, timeoutMs: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const img = new Image();
    img.decoding = 'async';
    try {
      (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority =
        priority === 0 ? 'high' : priority === 1 ? 'auto' : 'low';
    } catch {
      // Ignore browsers without fetchPriority
    }

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      img.onload = null;
      img.onerror = null;
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        img.src = '';
      } catch {
        // Ignore
      }
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onAbort = () => fail(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });

    const timer = window.setTimeout(() => {
      fail(new Error(`Image decode timeout (${timeoutMs}ms)`));
    }, timeoutMs);

    img.onload = () => {
      if (settled) return;
      if (typeof img.decode === 'function') {
        img.decode().then(succeed, succeed);
      } else {
        succeed();
      }
    };
    img.onerror = () => {
      fail(new Error(`Image load failed: ${src}`));
    };

    img.src = src;
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().then(succeed, succeed);
      } else {
        succeed();
      }
    }
  });
}

class NonRetryableHttpError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} loading ${url}`);
    this.name = 'NonRetryableHttpError';
    this.status = status;
  }
}

class TransferTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransferTimeoutError';
  }
}

async function fetchPrivateAttempt(task: SharedTask): Promise<string> {
  const signal = task.internalAbort.signal;
  if (signal.aborted || task.epoch !== memoryEpoch) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const attemptCtrl = new AbortController();
  let timedOutReason: string | null = null;
  const onParentAbort = () => attemptCtrl.abort(signal.reason);
  signal.addEventListener('abort', onParentAbort, { once: true });

  // Progress-aware timeouts:
  // - Header/TTFB timeout catches hung connections quickly.
  // - Once bytes start streaming, reset a stall timer on every chunk so slow-but-steady
  //   transfers on weak links are NEVER aborted at 90% completion.
  // - A generous hard cap prevents infinite hangs.
  const headerTimeoutMs = Math.max(12_000, Math.min(task.timeoutMs, 20_000));
  const stallTimeoutMs = 12_000;
  const totalCapMs = Math.max(task.timeoutMs * 3, task.priority <= 1 ? 45_000 : 75_000);

  let stallTimer: number | null = null;
  const armStallTimer = (ms: number, label: string) => {
    if (stallTimer !== null) window.clearTimeout(stallTimer);
    stallTimer = window.setTimeout(() => {
      timedOutReason = `${label} (${ms}ms): ${task.url}`;
      attemptCtrl.abort(new TransferTimeoutError(timedOutReason));
    }, ms);
  };
  const totalCapTimer = window.setTimeout(() => {
    timedOutReason = `Private image total timeout (${totalCapMs}ms): ${task.url}`;
    attemptCtrl.abort(new TransferTimeoutError(timedOutReason));
  }, totalCapMs);

  armStallTimer(headerTimeoutMs, 'Private image header timeout');

  const startedAt = performance.now();
  const attemptSessionEpoch = privateMediaAuthBridge?.getSessionEpoch?.();
  try {
    const fetchInit: RequestInit & { priority?: string } = {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: attemptCtrl.signal,
    };
    if (task.priority === 0) fetchInit.priority = 'high';
    else if (task.priority >= 3) fetchInit.priority = 'low';

    const res = await fetch(task.url, fetchInit);
    if (!res.ok) {
      if (signal.aborted || task.epoch !== memoryEpoch) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (res.status === 401) {
        notifyPrivateMediaUnauthorized({
          url: task.url,
          status: 401,
          memoryEpoch: task.epoch,
          sessionEpoch: attemptSessionEpoch,
        });
        if (signal.aborted || task.epoch !== memoryEpoch) {
          throw new DOMException('Aborted', 'AbortError');
        }
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        throw new NonRetryableHttpError(res.status, task.url);
      }
      throw new Error(`HTTP ${res.status} loading ${task.url}`);
    }

    let blob: Blob;
    const contentType = res.headers.get('content-type') || 'image/webp';
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      armStallTimer(stallTimeoutMs, 'Private image stream stall');
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            chunks.push(value as unknown as BlobPart);
            armStallTimer(stallTimeoutMs, 'Private image stream stall');
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Ignore
        }
      }
      blob = new Blob(chunks, { type: contentType });
    } else {
      armStallTimer(Math.max(stallTimeoutMs, task.timeoutMs), 'Private image body timeout');
      blob = await res.blob();
    }

    const duration = performance.now() - startedAt;
    if (signal.aborted || task.epoch !== memoryEpoch) {
      throw new DOMException('Aborted', 'AbortError');
    }

    recordLoadTiming(duration);
    recordNetworkThroughput(blob.size, duration);

    const objectUrl = storePrivateBlob(task.url, blob, task.epoch);
    // Pre-decode off-DOM from the local blob URL (~2-8ms, 0 network traffic) so DOM paint is instant
    await decodeImageElement(objectUrl, task.priority, 8_000, signal).catch(() => {});
    if (signal.aborted || task.epoch !== memoryEpoch) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return objectUrl;
  } catch (err) {
    if (timedOutReason && !signal.aborted && task.epoch === memoryEpoch) {
      recordSlowNetworkSignal(0.6);
      throw new TransferTimeoutError(timedOutReason);
    }
    throw err;
  } finally {
    if (stallTimer !== null) window.clearTimeout(stallTimer);
    window.clearTimeout(totalCapTimer);
    signal.removeEventListener('abort', onParentAbort);
  }
}

async function fetchPublicAttempt(task: SharedTask): Promise<string> {
  const startedAt = performance.now();
  try {
    await decodeImageElement(task.url, task.priority, task.timeoutMs, task.internalAbort.signal);
  } catch (err) {
    if (err instanceof Error && err.message.includes('timeout')) {
      recordSlowNetworkSignal(1.2);
    }
    throw err;
  }
  recordLoadTiming(performance.now() - startedAt);
  markImageLoaded(task.url);
  return task.url;
}

async function runSharedTaskWithRetry(task: SharedTask): Promise<string> {
  const backoff = [500, 1500, 3500];
  let lastError: Error = new Error(`Image failed: ${task.url}`);

  for (let attempt = 0; attempt <= task.maxRetries; attempt += 1) {
    if (task.internalAbort.signal.aborted || task.epoch !== memoryEpoch) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      return task.isPrivate
        ? await fetchPrivateAttempt(task)
        : await fetchPublicAttempt(task);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (
        lastError.name === 'AbortError' ||
        lastError instanceof NonRetryableHttpError ||
        task.internalAbort.signal.aborted ||
        task.epoch !== memoryEpoch
      ) {
        throw lastError;
      }
      if (attempt < task.maxRetries) {
        const delay = backoff[Math.min(attempt, backoff.length - 1)];
        await new Promise<void>((res, rej) => {
          const id = window.setTimeout(res, delay);
          const onAbort = () => {
            window.clearTimeout(id);
            rej(new DOMException('Aborted', 'AbortError'));
          };
          task.internalAbort.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
    }
  }
  throw lastError;
}

function pumpQueue() {
  if (typeof window === 'undefined' || queue.length === 0) return;

  const budgets = getConcurrencyBudgets();
  const constrained = isConstrainedNetwork();
  queue.sort((a, b) => a.priority - b.priority || a.id - b.id);

  let idx = 0;
  while (idx < queue.length) {
    const task = queue[idx];
    if (task.state !== 'queued' || task.subscribers.length === 0 || task.epoch !== memoryEpoch) {
      queue.splice(idx, 1);
      if (task.state === 'queued') {
        cancelSharedTask(task, new DOMException('Aborted', 'AbortError'));
      }
      continue;
    }

    const totalActive = activeHigh + activeUpgrade + activeBg;
    if (totalActive >= budgets.totalMax) break;

    const hasQueuedHigh = queue.some(
      (q) => q.priority <= 1 && q.state === 'queued' && q.subscribers.length > 0 && q.epoch === memoryEpoch,
    );

    let lane: 'high' | 'upgrade' | 'bg' | null = null;
    if (task.priority <= 1) {
      if (activeHigh < budgets.highMax) lane = 'high';
    } else if (task.priority === 2) {
      // Strict viewport-recognizable-first guarantee:
      // On Private Edition or constrained networks, P2 HD upgrades yield until ALL visible P0/P1
      // recognizable previews have cleared, preventing large 1600w/2560w/3840w downloads from
      // starving visible LQIP placeholders.
      const yieldForVisiblePreviews = (task.isPrivate || constrained) && (activeHigh > 0 || hasQueuedHigh);
      if (activeRouteLoads === 0 && !yieldForVisiblePreviews && activeUpgrade < budgets.upgradeMax) {
        lane = 'upgrade';
      }
    } else {
      // P3 off-screen / hover warm: strictly yields to route loads and ANY visible P0/P1 work
      if (
        activeRouteLoads === 0 &&
        !hasQueuedHigh &&
        activeBg < budgets.bgMax &&
        (task.isPrivate || constrained ? activeHigh === 0 && activeUpgrade === 0 : activeHigh < Math.max(2, budgets.highMax - 1))
      ) {
        lane = 'bg';
      }
    }

    if (!lane) {
      idx += 1;
      continue;
    }

    queue.splice(idx, 1);
    task.state = 'running';
    task.lane = lane;
    if (lane === 'high') activeHigh += 1;
    else if (lane === 'upgrade') activeUpgrade += 1;
    else activeBg += 1;

    const releaseLane = () => {
      if (task.lane === 'high') activeHigh = Math.max(0, activeHigh - 1);
      else if (task.lane === 'upgrade') activeUpgrade = Math.max(0, activeUpgrade - 1);
      else if (task.lane === 'bg') activeBg = Math.max(0, activeBg - 1);
      task.lane = null;
    };

    void runSharedTaskWithRetry(task).then(
      (resolvedUrl) => {
        task.state = 'done';
        unregisterInFlightTask(task);
        releaseLane();
        for (const sub of task.subscribers) {
          if (sub.settled) continue;
          sub.settled = true;
          cleanupSubscriber(sub);
          sub.resolve(resolvedUrl);
        }
        task.subscribers.length = 0;
        pumpQueue();
      },
      (err) => {
        task.state = 'done';
        unregisterInFlightTask(task);
        releaseLane();
        const error = err instanceof Error ? err : new Error(String(err));
        for (const sub of task.subscribers) {
          if (sub.settled) continue;
          sub.settled = true;
          cleanupSubscriber(sub);
          sub.reject(error);
        }
        task.subscribers.length = 0;
        pumpQueue();
      },
    );
  }
}

export interface EnqueueImageOptions {
  url: string;
  priority: LoadPriority;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
  isPrivate?: boolean;
}

export interface ImageLoadHandle {
  promise: Promise<string>;
  /** Promote or adjust priority in-place WITHOUT aborting an in-flight download */
  setPriority: (priority: LoadPriority) => void;
  /** Detach this caller (aborts underlying network transfer only if no other callers remain) */
  cancel: () => void;
}

/**
 * Enqueues or attaches to an existing in-flight image load with in-place priority promotion.
 * Resolves to the displayable URL (original URL for public assets, volatile `blob:` URL for private assets).
 */
export function loadImageHandle(opts: EnqueueImageOptions): ImageLoadHandle {
  ensureGlobalListeners();
  const isPrivate = opts.isPrivate ?? isPrivateMediaUrl(opts.url);

  if (!opts.url) {
    return {
      promise: Promise.reject(new Error('Empty image URL')),
      setPriority: () => {},
      cancel: () => {},
    };
  }
  if (opts.signal?.aborted) {
    return {
      promise: Promise.reject(new DOMException('Aborted', 'AbortError')),
      setPriority: () => {},
      cancel: () => {},
    };
  }

  const cached = getCachedImageUrl(opts.url, isPrivate);
  if (cached) {
    return {
      promise: Promise.resolve(cached),
      setPriority: () => {},
      cancel: () => {},
    };
  }

  let subRef: TaskSubscriber | null = null;
  let taskRef: SharedTask | null = null;

  const detachSub = (reason = 'Aborted') => {
    const sub = subRef;
    const task = taskRef;
    if (!sub || !task || sub.settled) return;
    sub.settled = true;
    cleanupSubscriber(sub);
    const idx = task.subscribers.indexOf(sub);
    if (idx >= 0) task.subscribers.splice(idx, 1);
    sub.reject(new DOMException(reason, 'AbortError'));

    if (task.subscribers.length === 0) {
      const qIdx = queue.indexOf(task);
      if (qIdx >= 0) queue.splice(qIdx, 1);
      cancelSharedTask(task, new DOMException(reason, 'AbortError'));
      pumpQueue();
    } else {
      recomputeTaskPriority(task);
    }
  };

  const promise = new Promise<string>((resolve, reject) => {
    const sub: TaskSubscriber = {
      id: nextSubId++,
      priority: opts.priority,
      signal: opts.signal,
      resolve,
      reject,
      settled: false,
    };
    subRef = sub;

    const existing = inFlightByUrl.get(opts.url);
    if (existing && existing.state !== 'done' && existing.epoch === memoryEpoch) {
      taskRef = existing;
      existing.subscribers.push(sub);
      if (opts.priority < existing.priority) {
        existing.priority = opts.priority;
      }
      if (opts.timeoutMs && opts.timeoutMs > existing.timeoutMs) {
        existing.timeoutMs = opts.timeoutMs;
      }
    } else {
      const task: SharedTask = {
        id: nextTaskId++,
        url: opts.url,
        isPrivate,
        epoch: memoryEpoch,
        routeGen: routeGeneration,
        timeoutMs: opts.timeoutMs ?? (opts.priority <= 1 ? 15_000 : 22_000),
        maxRetries: opts.maxRetries ?? (opts.priority <= 1 ? 3 : 2),
        priority: opts.priority,
        state: 'queued',
        lane: null,
        internalAbort: new AbortController(),
        subscribers: [sub],
      };
      taskRef = task;
      inFlightByUrl.set(opts.url, task);
      queue.push(task);
    }

    if (opts.signal) {
      const onAbort = () => detachSub('Aborted');
      sub.onAbort = onAbort;
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    pumpQueue();
  });

  return {
    promise,
    setPriority: (nextPriority: LoadPriority) => {
      if (!subRef || !taskRef || subRef.settled || taskRef.state === 'done') return;
      if (subRef.priority === nextPriority) return;
      subRef.priority = nextPriority;
      const prev = taskRef.priority;
      recomputeTaskPriority(taskRef);
      if (taskRef.state === 'queued' && taskRef.priority < prev) {
        pumpQueue();
      }
    },
    cancel: () => detachSub('Cancelled'),
  };
}

export function loadImagePrioritized(opts: EnqueueImageOptions): Promise<string> {
  return loadImageHandle(opts).promise;
}

/**
 * Lightweight fire-and-forget warm helper (e.g. hovering a hero dial item or next lightbox slide).
 */
export function warmImageUrl(
  url: string,
  priority: LoadPriority = 3,
  isPrivate = isPrivateMediaUrl(url),
): void {
  if (!url || getCachedImageUrl(url, isPrivate)) return;
  if (isConstrainedNetwork() && priority >= 3) return;
  void loadImagePrioritized({ url, priority, maxRetries: 1, isPrivate }).catch(() => {
    // Ignore warm errors
  });
}
