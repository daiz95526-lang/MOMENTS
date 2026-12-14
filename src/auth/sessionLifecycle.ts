import { useSyncExternalStore } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { AuthMeDTO } from '../../shared/types';
import { ambientEngine } from '../ambient/ambientEngine';
import { runRouteCleanups } from '../motion/routeCleanup';
import { clearLoadedImageMemory, registerPrivateMediaAuthBridge } from '../net/loadScheduler';
import { navStore } from '../state/navStore';
import { ui } from '../state/ui';

/**
 * Unified Cross-Tab & Single-Tab Session Lifecycle Manager (IA085-02)
 *
 * Design invariants:
 * - Same-origin cross-tab sync uses both `BroadcastChannel` and `localStorage` storage events
 *   with ONLY minimal non-sensitive metadata (`type`, `eventId`, `tabId`, `ts`). Never
 *   transmits search results, credentials, tokens, or media metadata.
 * - Server `/api/v1/auth/me` remains the sole authority for session state.
 * - On logout / revocation (local, cross-tab, 401, or foreground/BFCache revalidation):
 *   1. Increments `sessionEpoch` & `shellGeneration`, immediately aborts all in-flight
 *      data requests so stale 200 responses cannot repopulate private caches or UI.
 *   2. Immediately masks / unmounts private UI (search modal, photo wall, memory detail,
 *      viewers, Studio) via `transitioning` + `shellGeneration`.
 *   3. Clears `navStore` (with persist lock during unmount so unmounting pages cannot
 *      write stale snapshots back), clears `ui` overlays, clears in-memory ambient
 *      sources (preserving public ambient preferences in `localStorage`), and cancels/
 *      removes all non-auth React Query caches.
 *   4. Authoritatively revalidates `/api/v1/auth/me` with latest-wins sequencing so rapid
 *      logout -> re-login transitions settle cleanly.
 */

export const AUTH_CHANNEL_NAME = 'moments.auth.session.v1';
export const AUTH_EVENT_STORAGE_KEY = 'moments.auth.session.event.v1';

export type SessionSyncEventType = 'logout' | 'login';

export interface SessionSyncEvent {
  type: SessionSyncEventType;
  eventId: string;
  tabId: string;
  ts: number;
}

export type SessionShieldState = 'none' | 'revalidating' | 'failed';

export interface SessionLifecycleSnapshot {
  /** Monotonic epoch incremented on every session end/start boundary to invalidate late responses */
  sessionEpoch: number;
  /** Incremented on logout/revocation so React unmounts & remounts the protected shell cleanly */
  shellGeneration: number;
  /** True while purging private state & revalidating server auth after a logout/revocation */
  transitioning: boolean;
  /** Synchronous privacy shield state protecting private DOM across BFCache & auth failures */
  shieldState: SessionShieldState;
}

export class SessionRevokedError extends Error {
  readonly isSessionRevoked = true;
  constructor(message = 'Session ended; stale response discarded.') {
    super(message);
    this.name = 'SessionRevokedError';
  }
}

export function isSessionRevokedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof SessionRevokedError) return true;
  return (
    (err as { isSessionRevoked?: boolean }).isSessionRevoked === true ||
    (err as { name?: string }).name === 'AbortError'
  );
}

function createId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseSyncEvent(raw: unknown): SessionSyncEvent | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  if (rec.type !== 'logout' && rec.type !== 'login') return null;
  if (typeof rec.eventId !== 'string' || !rec.eventId) return null;
  if (typeof rec.tabId !== 'string' || !rec.tabId) return null;
  if (typeof rec.ts !== 'number' || !Number.isFinite(rec.ts)) return null;
  return {
    type: rec.type,
    eventId: rec.eventId,
    tabId: rec.tabId,
    ts: rec.ts,
  };
}

interface SessionLifecycleDeps {
  queryClient: QueryClient;
  authMeQueryKey: readonly unknown[];
  fetchAuthMe: () => Promise<AuthMeDTO>;
  isApiMode: boolean;
}

class SessionLifecycleManager {
  private readonly tabId = createId('tab');
  private deps: SessionLifecycleDeps | null = null;
  private channel: BroadcastChannel | null = null;
  private unregisterMediaAuthBridge: (() => void) | null = null;
  private installed = false;

  private sessionEpoch = 1;
  private shellGeneration = 1;
  private transitioning = false;
  private shieldState: SessionShieldState = 'none';
  private shellManagedDomShield = false;
  private abortController = new AbortController();

  private revalidationSeq = 0;
  private lastFocusCheckAt = 0;
  private lastHandledLogoutTs = 0;
  private seenEventIds = new Set<string>();
  private snapshot: SessionLifecycleSnapshot = {
    sessionEpoch: 1,
    shellGeneration: 1,
    transitioning: false,
    shieldState: 'none',
  };
  private listeners = new Set<() => void>();

  private emit() {
    this.snapshot = {
      sessionEpoch: this.sessionEpoch,
      shellGeneration: this.shellGeneration,
      transitioning: this.transitioning,
      shieldState: this.shieldState,
    };
    for (const l of this.listeners) l();
  }

  private ensureDomShieldElement(): HTMLElement | null {
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
      return null;
    }
    let el = document.getElementById?.('moments-session-shield') ?? null;
    if (!el) {
      el = document.createElement('div');
      el.id = 'moments-session-shield';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.setAttribute('data-testid', 'bfcache-privacy-shield');

      const card = document.createElement('div');
      card.className = 'session-shield__card';

      const brand = document.createElement('div');
      brand.className = 'session-shield__brand';
      brand.textContent = 'MOMENTS. 此刻';

      const msg = document.createElement('p');
      msg.className = 'session-shield__msg';
      msg.dataset.role = 'shield-msg';
      msg.textContent = '正在确认会话状态…';

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'session-shield__retry';
      retryBtn.dataset.role = 'shield-retry';
      retryBtn.textContent = '重新验证会话';
      retryBtn.style.display = 'none';
      retryBtn.addEventListener('click', () => {
        void this.retryShieldRevalidation();
      });

      card.appendChild(brand);
      card.appendChild(msg);
      card.appendChild(retryBtn);
      el.appendChild(card);
      document.body.appendChild(el);
    }
    return el;
  }

  private applyDomShield(state: SessionShieldState) {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const html = document.documentElement;
    const root = typeof document.getElementById === 'function' ? document.getElementById('root') : null;

    if (state === 'none') {
      if (html.dataset) {
        delete html.dataset.sessionShield;
      }
      if (typeof html.removeAttribute === 'function') {
        html.removeAttribute('data-session-shield');
      }
      if (root) {
        root.removeAttribute?.('inert');
        root.removeAttribute?.('aria-hidden');
      }
      return;
    }

    if (html.dataset) {
      html.dataset.sessionShield = state;
    }
    if (typeof html.setAttribute === 'function') {
      html.setAttribute('data-session-shield', state);
    }
    if (root) {
      root.setAttribute?.('inert', '');
      root.setAttribute?.('aria-hidden', 'true');
    }

    const el = this.ensureDomShieldElement();
    if (el) {
      const msg = el.querySelector?.('[data-role="shield-msg"]') as HTMLElement | null;
      const retry = el.querySelector?.('[data-role="shield-retry"]') as HTMLElement | null;
      if (msg) {
        msg.textContent =
          state === 'failed'
            ? '无法确认当前会话状态，已保持隐私安全遮蔽。请确认服务连接后重试。'
            : '正在确认会话状态…';
      }
      if (retry) {
        retry.style.display = state === 'failed' ? 'inline-flex' : 'none';
      }
    }
  }

  private setShieldState(state: SessionShieldState, options: { deferDomClearToShell?: boolean } = {}) {
    const changed = this.shieldState !== state;
    this.shieldState = state;
    if (state !== 'none') {
      // Activating or upgrading the shield ALWAYS mutates the DOM synchronously before paint.
      this.applyDomShield(state);
    } else if (!options.deferDomClearToShell || !this.shellManagedDomShield) {
      this.applyDomShield('none');
    }
    if (changed) {
      this.emit();
    }
  }

  /**
   * Called by `AppShell` inside `useLayoutEffect` after React commits the latest auth/gate tree.
   * Ensures the synchronous DOM privacy shield is NEVER lifted before React has unmounted
   * revoked private views and painted the login gate (or confirmed valid owner session).
   */
  syncDomShieldAfterCommit() {
    this.shellManagedDomShield = true;
    if (this.shieldState === 'none' && !this.transitioning) {
      this.applyDomShield('none');
    } else {
      this.applyDomShield(this.shieldState !== 'none' ? this.shieldState : 'revalidating');
    }
  }

  async retryShieldRevalidation(): Promise<AuthMeDTO | null> {
    this.setShieldState('revalidating');
    return this.revalidateWithServer({ forceClearIfLoggedOut: true, fromShield: true });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SessionLifecycleSnapshot => this.snapshot;

  getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  isEpochCurrent(epoch: number): boolean {
    return epoch === this.sessionEpoch;
  }

  /**
   * Returns the current epoch and an AbortSignal that aborts immediately when
   * the session ends, cancelling in-flight private archive/search/studio requests.
   */
  getRequestContext(): { epoch: number; signal: AbortSignal } {
    return {
      epoch: this.sessionEpoch,
      signal: this.abortController.signal,
    };
  }

  private rotateEpoch(options: { bumpShell: boolean; masking: boolean }) {
    this.sessionEpoch += 1;
    if (options.bumpShell) {
      this.shellGeneration += 1;
    }
    this.transitioning = options.masking;
    const prevController = this.abortController;
    this.abortController = new AbortController();
    try {
      prevController.abort(new SessionRevokedError());
    } catch {
      // Ignore abort errors in older runtimes
    }
    this.emit();
  }

  private recordSeenEvent(eventId: string) {
    this.seenEventIds.add(eventId);
    if (this.seenEventIds.size > 64) {
      const oldest = this.seenEventIds.values().next().value;
      if (oldest) this.seenEventIds.delete(oldest);
    }
  }

  private broadcast(type: SessionSyncEventType) {
    if (typeof window === 'undefined') return;
    const evt: SessionSyncEvent = {
      type,
      eventId: createId(type),
      tabId: this.tabId,
      ts: Date.now(),
    };
    this.recordSeenEvent(evt.eventId);
    if (type === 'logout') {
      this.lastHandledLogoutTs = Math.max(this.lastHandledLogoutTs, evt.ts);
    }

    try {
      this.channel?.postMessage(evt);
    } catch {
      // BroadcastChannel may be closed or unavailable
    }

    try {
      // Minimal non-sensitive sync event in localStorage; triggers `storage` in sibling tabs
      // and also acts as a fallback watermark if a background tab missed BroadcastChannel.
      window.localStorage.setItem(AUTH_EVENT_STORAGE_KEY, JSON.stringify(evt));
    } catch {
      // Ignore storage quota / private browsing errors
    }
  }

  /**
   * Synchronously purge all private client state (DOM via shellGeneration/transitioning,
   * navStore, UI overlays, in-memory ambient sources, and React Query caches).
   * Preserves non-private user settings such as ambient lighting preferences in localStorage.
   */
  private purgePrivateClientState(options: { maskImmediately: boolean }) {
    if (options.maskImmediately) {
      this.setShieldState('revalidating');
    }
    this.rotateEpoch({ bumpShell: true, masking: options.maskImmediately });

    // Lock navStore writes while unmounting protected routes so beforeunload/unmount
    // cleanups can never write stale private IDs or filter snapshots back to sessionStorage.
    navStore.resetPrivateState({ lockPersist: true });
    runRouteCleanups();
    ui.setViewerOpen(false);
    ui.setCinemaActive(false);
    ui.clearToast();
    ambientEngine.clearPrivateSources();
    clearLoadedImageMemory();

    const deps = this.deps;
    if (!deps) return;

    const prevAuth = deps.queryClient.getQueryData<AuthMeDTO>(deps.authMeQueryKey);
    if (prevAuth && prevAuth.authenticated) {
      deps.queryClient.setQueryData<AuthMeDTO>(deps.authMeQueryKey, {
        ...prevAuth,
        authenticated: false,
        role: 'guest',
        avatarUrl: null,
      });
    }

    void deps.queryClient.cancelQueries({
      predicate: (query) => query.queryKey[0] !== 'auth',
    });
    deps.queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== 'auth',
    });
  }

  /**
   * Authoritatively revalidate session state against `/api/v1/auth/me` using latest-wins
   * sequencing so stale revalidations never overwrite a newer login or logout.
   */
  async revalidateWithServer(
    options: { forceClearIfLoggedOut?: boolean; fromShield?: boolean } = {},
  ): Promise<AuthMeDTO | null> {
    const deps = this.deps;
    if (!deps || !deps.isApiMode) {
      this.transitioning = false;
      this.setShieldState('none');
      this.emit();
      return null;
    }

    const seq = ++this.revalidationSeq;
    const prevAuth = deps.queryClient.getQueryData<AuthMeDTO>(deps.authMeQueryKey);

    try {
      const freshAuth = await deps.fetchAuthMe();
      if (seq !== this.revalidationSeq) {
        return freshAuth;
      }

      const wasAuthenticated = Boolean(prevAuth?.authenticated);
      const becameUnauthenticated = wasAuthenticated && !freshAuth.authenticated;

      if (
        becameUnauthenticated ||
        ((options.forceClearIfLoggedOut || options.fromShield) && !freshAuth.authenticated)
      ) {
        // Ensure private caches/DOM are purged if server revoked/expired the session
        this.purgePrivateClientState({ maskImmediately: false });
      }

      deps.queryClient.setQueryData<AuthMeDTO>(deps.authMeQueryKey, freshAuth);

      if (freshAuth.authenticated || freshAuth.accessMode === 'curated_public') {
        navStore.unlockPersist();
      }

      this.transitioning = false;
      // Defer DOM shield removal until AppShell commits the verified view or login gate!
      this.setShieldState('none', { deferDomClearToShell: true });
      this.emit();

      // If transitioning into guest curated_public or newly authenticated owner,
      // refresh active queries cleanly against the authoritative server session.
      if (freshAuth.authenticated && !wasAuthenticated) {
        this.rotateEpoch({ bumpShell: false, masking: false });
        void deps.queryClient.invalidateQueries({ queryKey: ['archive'] });
        void deps.queryClient.invalidateQueries({ queryKey: ['studio'] });
      } else if (!freshAuth.authenticated && freshAuth.accessMode === 'curated_public') {
        void deps.queryClient.invalidateQueries({ queryKey: ['archive'] });
      }

      return freshAuth;
    } catch {
      if (seq !== this.revalidationSeq) {
        return null;
      }
      // Fail-closed: if a privacy shield or active private session could not be confirmed,
      // keep private views safely shielded instead of uncovering stale private content!
      if (options.fromShield || this.shieldState !== 'none' || this.transitioning || prevAuth?.authenticated) {
        this.transitioning = false;
        this.setShieldState('failed');
        this.emit();
      }
      return null;
    }
  }

  /** Called by `useLogout` in the initiating tab once the server logout request settles. */
  async onLocalLogoutSettled(): Promise<void> {
    this.purgePrivateClientState({ maskImmediately: true });
    this.broadcast('logout');
    await this.revalidateWithServer({ forceClearIfLoggedOut: false, fromShield: true });
  }

  /** Called by `useLogin` / `useSetupOwner` once authentication succeeds. */
  onLocalLoginSuccess(me: AuthMeDTO): void {
    this.revalidationSeq += 1;
    navStore.unlockPersist();
    this.shieldState = 'none';
    this.rotateEpoch({ bumpShell: false, masking: false });
    if (!this.shellManagedDomShield) {
      this.applyDomShield('none');
    }
    if (this.deps) {
      this.deps.queryClient.setQueryData<AuthMeDTO>(this.deps.authMeQueryKey, me);
      void this.deps.queryClient.invalidateQueries({ queryKey: ['archive'] });
      void this.deps.queryClient.invalidateQueries({ queryKey: ['studio'] });
    }
    this.broadcast('login');
  }

  /**
   * Called by API adapters and private media scheduler whenever a protected request gets HTTP 401.
   * Immediately purges stale private state and revalidates authoritative server auth.
   * When `requestEpoch` is provided, stale late 401s from a superseded session epoch are ignored.
   */
  onApiUnauthorized(requestEpoch?: number): void {
    const deps = this.deps;
    if (!deps || !deps.isApiMode) return;
    if (requestEpoch !== undefined && !this.isEpochCurrent(requestEpoch)) return;
    const prevAuth = deps.queryClient.getQueryData<AuthMeDTO>(deps.authMeQueryKey);
    if (!prevAuth?.authenticated) return;

    this.purgePrivateClientState({ maskImmediately: true });
    this.broadcast('logout');
    void this.revalidateWithServer({ forceClearIfLoggedOut: false });
  }

  private handleIncomingEvent(evt: SessionSyncEvent) {
    if (evt.tabId === this.tabId) return;
    if (this.seenEventIds.has(evt.eventId)) return;
    this.recordSeenEvent(evt.eventId);

    if (evt.type === 'logout') {
      this.lastHandledLogoutTs = Math.max(this.lastHandledLogoutTs, evt.ts);
      this.purgePrivateClientState({ maskImmediately: true });
      void this.revalidateWithServer({ forceClearIfLoggedOut: false, fromShield: true });
      return;
    }

    if (evt.type === 'login') {
      void this.revalidateWithServer({ forceClearIfLoggedOut: false });
    }
  }

  private checkStoredSyncEvent(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const raw = window.localStorage.getItem(AUTH_EVENT_STORAGE_KEY);
      const evt = parseSyncEvent(raw);
      if (!evt || evt.tabId === this.tabId) return false;
      if (evt.type === 'logout' && evt.ts > this.lastHandledLogoutTs && !this.seenEventIds.has(evt.eventId)) {
        this.handleIncomingEvent(evt);
        return true;
      }
    } catch {
      // Ignore storage access errors
    }
    return false;
  }

  private onStorageEvent = (e: StorageEvent) => {
    if (e.key !== AUTH_EVENT_STORAGE_KEY || !e.newValue) return;
    const evt = parseSyncEvent(e.newValue);
    if (evt) this.handleIncomingEvent(evt);
  };

  private onVisibilityChange = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    this.checkStoredSyncEvent();
    this.revalidateOnForeground(false);
  };

  private onWindowFocus = () => {
    this.checkStoredSyncEvent();
    this.revalidateOnForeground(false);
  };

  private shieldForPotentialCacheFreeze() {
    const deps = this.deps;
    if (!deps || !deps.isApiMode) return;

    // Invalidate any in-flight auth revalidation so a stale response cannot lift the shield
    // if the user leaves again before revalidation completes.
    this.revalidationSeq += 1;

    const currentAuth = deps.queryClient.getQueryData<AuthMeDTO>(deps.authMeQueryKey);
    if (currentAuth?.authenticated || this.shieldState !== 'none' || this.transitioning) {
      // Abort in-flight pre-navigation private fetches without destroying valid session caches
      // or scroll position (those survive intact if the session is still valid on resume).
      this.rotateEpoch({ bumpShell: false, masking: this.transitioning });
      this.setShieldState('revalidating');
    }
  }

  private onPageHide = () => {
    this.shieldForPotentialCacheFreeze();
  };

  private onFreeze = () => {
    this.shieldForPotentialCacheFreeze();
  };

  private onPageShow = (e: PageTransitionEvent) => {
    const deps = this.deps;
    const currentAuth = deps?.queryClient.getQueryData<AuthMeDTO>(deps.authMeQueryKey);
    const needsShieldedRevalidation =
      Boolean(e.persisted) || this.shieldState !== 'none';

    if (needsShieldedRevalidation && (currentAuth?.authenticated || this.shieldState !== 'none')) {
      // Synchronously guarantee shield is up BEFORE any rAF or paint on BFCache resume
      this.setShieldState('revalidating');
    }

    const handledStoredLogout = this.checkStoredSyncEvent();

    if (needsShieldedRevalidation && !handledStoredLogout) {
      // BFCache restore or return from shielded pagehide: force immediate server check
      this.revalidateOnForeground(true, true);
    }
  };

  private revalidateOnForeground(force: boolean, fromShield = false) {
    const deps = this.deps;
    if (!deps || !deps.isApiMode) return;
    const now = Date.now();
    if (!force && now - this.lastFocusCheckAt < 800) return;
    this.lastFocusCheckAt = now;

    const currentAuth = deps.queryClient.getQueryData<AuthMeDTO>(deps.authMeQueryKey);
    // Revalidate whenever currently authenticated (to detect expired/revoked session)
    // or when returning from BFCache / unauthenticated gate (to detect login in sibling tab).
    if (force || currentAuth?.authenticated || !currentAuth || this.shieldState !== 'none') {
      void this.revalidateWithServer({
        forceClearIfLoggedOut: Boolean(currentAuth?.authenticated || fromShield || this.shieldState !== 'none'),
        fromShield: fromShield || this.shieldState !== 'none',
      });
    }
  }

  install(deps: SessionLifecycleDeps): () => void {
    this.deps = deps;
    if (typeof window === 'undefined' || !deps.isApiMode) {
      return () => {};
    }
    if (this.installed) {
      return () => {};
    }
    this.installed = true;

    // Seed lastHandledLogoutTs from any pre-existing storage record before this tab opened
    // so an old historical logout from before this tab loaded doesn't falsely log out a new login.
    try {
      const existing = parseSyncEvent(window.localStorage.getItem(AUTH_EVENT_STORAGE_KEY));
      if (existing && existing.type === 'logout') {
        this.lastHandledLogoutTs = existing.ts;
        this.recordSeenEvent(existing.eventId);
      }
    } catch {
      // ignore
    }

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
        this.channel.onmessage = (msg) => {
          const evt = parseSyncEvent(msg.data);
          if (evt) this.handleIncomingEvent(evt);
        };
      } catch {
        this.channel = null;
      }
    }

    window.addEventListener('storage', this.onStorageEvent);
    window.addEventListener('focus', this.onWindowFocus);
    window.addEventListener('pagehide', this.onPageHide, true);
    window.addEventListener('pageshow', this.onPageShow, true);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('freeze', this.onFreeze);

    this.unregisterMediaAuthBridge?.();
    this.unregisterMediaAuthBridge = registerPrivateMediaAuthBridge({
      getSessionEpoch: () => this.sessionEpoch,
      onUnauthorized: ({ sessionEpoch }) => {
        this.onApiUnauthorized(sessionEpoch);
      },
    });

    return () => {
      this.uninstall();
    };
  }

  uninstall() {
    if (!this.installed) return;
    this.installed = false;
    this.unregisterMediaAuthBridge?.();
    this.unregisterMediaAuthBridge = null;
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.onStorageEvent);
      window.removeEventListener('focus', this.onWindowFocus);
      window.removeEventListener('pagehide', this.onPageHide, true);
      window.removeEventListener('pageshow', this.onPageShow, true);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      document.removeEventListener('freeze', this.onFreeze);
    }
  }

  /** Helper for unit tests to cleanly reset manager state */
  __resetForTest() {
    this.uninstall();
    this.deps = null;
    this.sessionEpoch = 1;
    this.shellGeneration = 1;
    this.transitioning = false;
    this.shieldState = 'none';
    this.shellManagedDomShield = false;
    this.applyDomShield('none');
    this.abortController = new AbortController();
    this.revalidationSeq = 0;
    this.lastFocusCheckAt = 0;
    this.lastHandledLogoutTs = 0;
    this.seenEventIds.clear();
    this.emit();
  }
}

export const sessionLifecycle = new SessionLifecycleManager();

export function useSessionLifecycle(): SessionLifecycleSnapshot {
  return useSyncExternalStore(sessionLifecycle.subscribe, sessionLifecycle.getSnapshot);
}
