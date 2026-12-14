import type { CinemaAudioTrackDTO } from '../../../shared/types';

export type CinemaAudioStatus =
  | 'silent'
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'blocked'
  | 'error';

export interface CinemaAudioListener {
  onStatusChange?: (status: CinemaAudioStatus, message?: string) => void;
}

export interface CinemaAudioEventLogEntry {
  atMs: number;
  event: string;
  currentTime: number;
  paused: boolean;
  seeking: boolean;
  readyState: number;
  networkState: number;
  detail?: string;
}

export interface CinemaAudioDiagnosticsSnapshot {
  trackId: string | null;
  trackSrc: string | null;
  status: CinemaAudioStatus;
  singlePlayThrough: boolean;
  segmentStartMs: number;
  currentTime: number;
  duration: number | null;
  paused: boolean;
  seeking: boolean;
  ended: boolean;
  readyState: number;
  networkState: number;
  isBuffering: boolean;
  bufferedRanges: Array<{ start: number; end: number }>;
  playCallCount: number;
  driftCorrectionCount: number;
  manualSeekCount: number;
  reloadCount: number;
  eventCounts: Record<string, number>;
  recentEvents: CinemaAudioEventLogEntry[];
}

export interface CinemaAudioClockSample {
  /** Authoritative timeline position in ms derived from hardware audio clock, or null when audio cannot act as master. */
  timelineMs: number | null;
  /** True when the audio element is actively advancing samples with sufficient buffer. */
  active: boolean;
  /** True when the audio element is currently waiting/stalled/seeking on network or decoder. */
  buffering: boolean;
}

const INTRO_FADE_MS = 420;
const ENDING_FADE_MS = 3200;

/**
 * Minimum cooldown between emergency drift hard-seeks (ms).
 * Never interrupt iOS/iPadOS Safari CoreMedia while it is seeking/buffering, and never
 * create a 4Hz seek-stutter feedback loop (Phase 09.1-R1 · RS-001).
 */
export const AUDIO_EMERGENCY_SEEK_COOLDOWN_MS = 4000;
/**
 * Only perform an emergency hard-seek on `<audio>` if desync exceeds this large threshold (sec).
 * Normal sub-second offsets are smoothly absorbed by phase-locking the visual slideshow clock
 * to the hardware audio clock instead of flushing Safari's audio pipeline.
 */
export const AUDIO_EMERGENCY_DRIFT_SEC = 2.5;
const MAX_DIAG_EVENTS = 120;

/**
 * Synchronized local audio controller for Memory Cinema (Phase 08.3.1 Track D · hardened Phase 09.1-R1).
 *
 * - Supports optimal `segmentStartMs` offset so long soundtracks (e.g. Lyria compositions)
 *   align smoothly with shorter memory films without jarring truncation or needless looping.
 * - Exposes the hardware audio clock (`sampleMasterClockMs`) so the visual slideshow gently
 *   phase-locks to audio without triggering CoreMedia hard-seek stutter loops on iOS/iPadOS Safari.
 * - Applies gentle cosine-shaped fade-in and natural 3.2s ending fade-out.
 * - Defers initial `segmentStartMs` seek cleanly until `loadedmetadata` when `readyState < 1`
 *   (critical on iOS Safari where `preload="auto"` is ignored until `play()`).
 * - Respects browser autoplay rules and degrades gracefully to silent mode on failure.
 * - `dispose()` immediately stops audio and releases buffers so exit leaves zero residual sound.
 */
export class CinemaAudioController {
  private audio: HTMLAudioElement | null = null;
  private track: CinemaAudioTrackDTO | null = null;
  private segmentStartMs = 0;
  private filmDurationMs: number | null = null;
  private singlePlayThrough = false;
  private status: CinemaAudioStatus = 'silent';
  private baseVolume = 0.74;
  private muted = false;
  private lastAppliedVolume = -1;
  private lastAppliedMuted: boolean | null = null;
  private lastDriftCheckMs = -1;
  private lastHardSeekPerfMs = -Infinity;
  private isBuffering = false;
  private pendingInitialSeek: { gen: number; targetSec: number } | null = null;
  private lastObservedAudioTime = -1;
  private lastAudioAdvancePerfMs = 0;
  private disposed = false;
  private playGeneration = 0;
  private readonly listener: CinemaAudioListener;
  private cleanupHandlers: Array<() => void> = [];

  // Lightweight diagnostics counters (always O(1), exposed on demand for ?cinemaDiag=1 & tests)
  private readonly createdAtPerfMs =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
  private playCallCount = 0;
  private driftCorrectionCount = 0;
  private manualSeekCount = 0;
  private reloadCount = 0;
  private eventCounts: Record<string, number> = {};
  private recentEvents: CinemaAudioEventLogEntry[] = [];

  constructor(listener: CinemaAudioListener = {}) {
    this.listener = listener;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private recordEvent(event: string, audio?: HTMLAudioElement | null, detail?: string) {
    this.eventCounts[event] = (this.eventCounts[event] ?? 0) + 1;
    const el = audio ?? this.audio;
    const entry: CinemaAudioEventLogEntry = {
      atMs: Math.round(this.nowMs() - this.createdAtPerfMs),
      event,
      currentTime: Number(((el?.currentTime ?? 0) || 0).toFixed(3)),
      paused: Boolean(el?.paused ?? true),
      seeking: Boolean(el?.seeking ?? false),
      readyState: el?.readyState ?? 0,
      networkState: el?.networkState ?? 0,
      ...(detail ? { detail } : {}),
    };
    this.recentEvents.push(entry);
    if (this.recentEvents.length > MAX_DIAG_EVENTS) {
      this.recentEvents.shift();
    }
  }

  private setStatus(status: CinemaAudioStatus, message?: string) {
    if (this.status === status && !message) return;
    this.status = status;
    this.listener.onStatusChange?.(status, message);
  }

  getStatus(): CinemaAudioStatus {
    return this.status;
  }

  getDiagnostics(): CinemaAudioDiagnosticsSnapshot {
    const el = this.audio;
    const bufferedRanges: Array<{ start: number; end: number }> = [];
    try {
      if (el?.buffered) {
        for (let i = 0; i < el.buffered.length; i++) {
          bufferedRanges.push({
            start: Number(el.buffered.start(i).toFixed(2)),
            end: Number(el.buffered.end(i).toFixed(2)),
          });
        }
      }
    } catch {
      // Ignore transient buffered range read errors
    }
    return {
      trackId: this.track?.id ?? null,
      trackSrc: this.track?.src ?? null,
      status: this.status,
      singlePlayThrough: this.singlePlayThrough,
      segmentStartMs: this.segmentStartMs,
      currentTime: Number(((el?.currentTime ?? 0) || 0).toFixed(3)),
      duration:
        el && Number.isFinite(el.duration) && el.duration > 0
          ? Number(el.duration.toFixed(3))
          : this.track?.durationMs
            ? Number((this.track.durationMs / 1000).toFixed(3))
            : null,
      paused: Boolean(el?.paused ?? true),
      seeking: Boolean(el?.seeking ?? false),
      ended: Boolean(el?.ended ?? false),
      readyState: el?.readyState ?? 0,
      networkState: el?.networkState ?? 0,
      isBuffering: this.isBuffering,
      bufferedRanges,
      playCallCount: this.playCallCount,
      driftCorrectionCount: this.driftCorrectionCount,
      manualSeekCount: this.manualSeekCount,
      reloadCount: this.reloadCount,
      eventCounts: { ...this.eventCounts },
      recentEvents: [...this.recentEvents],
    };
  }

  private clearElement() {
    this.pendingInitialSeek = null;
    this.isBuffering = false;
    this.lastObservedAudioTime = -1;
    this.lastAudioAdvancePerfMs = 0;
    for (const off of this.cleanupHandlers) {
      off();
    }
    this.cleanupHandlers = [];
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.removeAttribute('src');
        this.audio.load();
      } catch {
        // Ignore teardown errors
      }
      this.audio = null;
    }
  }

  private applyDeferredSeekIfReady(audio: HTMLAudioElement) {
    const pending = this.pendingInitialSeek;
    if (!pending) return;
    if (this.disposed || this.audio !== audio || pending.gen !== this.playGeneration) {
      this.pendingInitialSeek = null;
      return;
    }
    if (audio.readyState < 1) return;
    this.pendingInitialSeek = null;
    const cur = audio.currentTime || 0;
    if (Math.abs(cur - pending.targetSec) > 0.35) {
      try {
        audio.currentTime = pending.targetSec;
        this.lastHardSeekPerfMs = this.nowMs();
        this.recordEvent('deferred_initial_seek', audio, `target=${pending.targetSec.toFixed(3)}`);
      } catch {
        // Ignore if browser rejects seek before range is ready
      }
    }
  }

  loadTrack(track: CinemaAudioTrackDTO | null, segmentStartMs = 0, filmDurationMs?: number) {
    if (this.disposed) return;
    this.segmentStartMs = Math.max(0, segmentStartMs);
    this.filmDurationMs =
      typeof filmDurationMs === 'number' && filmDurationMs > 0 ? filmDurationMs : null;

    const trackDurMs = track?.durationMs ?? null;
    // Avoid jarring intro loop-restarts when a film fits within one clean playthrough (+ 4.5s coda buffer)
    this.singlePlayThrough = Boolean(
      this.filmDurationMs &&
        trackDurMs &&
        this.segmentStartMs + this.filmDurationMs <= trackDurMs + 4500,
    );

    if (this.track?.id === track?.id && this.track?.src === track?.src) {
      if (this.audio) {
        this.audio.loop = !this.singlePlayThrough;
      }
      return;
    }
    this.playGeneration += 1;
    this.clearElement();
    this.track = track;

    if (!track || !track.src) {
      this.setStatus('silent');
      return;
    }

    this.reloadCount += 1;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.loop = !this.singlePlayThrough;
    audio.muted = this.muted;
    audio.volume = this.muted ? 0 : this.baseVolume;

    const onLoadedMetadata = () => {
      if (this.disposed || this.audio !== audio) return;
      this.recordEvent('loadedmetadata', audio);
      this.applyDeferredSeekIfReady(audio);
    };
    const onCanPlay = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = false;
      this.recordEvent('canplay', audio);
      this.applyDeferredSeekIfReady(audio);
      if (this.status === 'loading' || this.status === 'idle') {
        this.setStatus('ready');
      }
    };
    const onCanPlayThrough = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = false;
      this.recordEvent('canplaythrough', audio);
    };
    const onWaiting = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = true;
      this.recordEvent('waiting', audio);
    };
    const onStalled = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = true;
      this.recordEvent('stalled', audio);
    };
    const onPlaying = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = false;
      this.lastObservedAudioTime = audio.currentTime || 0;
      this.lastAudioAdvancePerfMs = this.nowMs();
      this.recordEvent('playing', audio);
    };
    const onPlay = () => {
      if (this.disposed || this.audio !== audio) return;
      this.recordEvent('play', audio);
    };
    const onPause = () => {
      if (this.disposed || this.audio !== audio) return;
      this.recordEvent('pause', audio);
    };
    const onSeeking = () => {
      if (this.disposed || this.audio !== audio) return;
      this.recordEvent('seeking', audio);
    };
    const onSeeked = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = false;
      this.lastObservedAudioTime = audio.currentTime || 0;
      this.lastAudioAdvancePerfMs = this.nowMs();
      this.recordEvent('seeked', audio);
    };
    const onEnded = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = false;
      this.recordEvent('ended', audio);
    };
    const onError = () => {
      if (this.disposed || this.audio !== audio) return;
      this.isBuffering = false;
      this.recordEvent('error', audio);
      this.setStatus('error', '背景音乐加载失败，已自动切换为无声放映');
    };

    const bindings: Array<[string, EventListener]> = [
      ['loadedmetadata', onLoadedMetadata],
      ['canplay', onCanPlay],
      ['canplaythrough', onCanPlayThrough],
      ['waiting', onWaiting],
      ['stalled', onStalled],
      ['playing', onPlaying],
      ['play', onPlay],
      ['pause', onPause],
      ['seeking', onSeeking],
      ['seeked', onSeeked],
      ['ended', onEnded],
      ['error', onError],
    ];
    for (const [ev, handler] of bindings) {
      audio.addEventListener(ev, handler);
      this.cleanupHandlers.push(() => audio.removeEventListener(ev, handler));
    }

    this.lastAppliedVolume = -1;
    this.lastAppliedMuted = null;
    this.lastDriftCheckMs = -1;
    this.lastHardSeekPerfMs = -Infinity;
    audio.src = track.src;
    this.audio = audio;
    this.recordEvent('loadTrack', audio, track.id);
    this.setStatus('loading');
  }

  private resolveAudioSec(timelineMs: number): number {
    const audio = this.audio;
    const rawSec = Math.max(0, (this.segmentStartMs + timelineMs) / 1000);
    const dur =
      audio && Number.isFinite(audio.duration) && audio.duration > 0.5
        ? audio.duration
        : this.track?.durationMs
          ? this.track.durationMs / 1000
          : null;
    if (!dur || dur <= 0.5) return rawSec;
    if (this.singlePlayThrough) {
      return Math.min(rawSec, Math.max(0, dur - 0.05));
    }
    return rawSec % dur;
  }

  /**
   * Maps the current hardware `audio.currentTime` back onto the film's `timelineMs` coordinate space.
   * Returns `active: true` only when the media element is genuinely playing, not seeking/buffering,
   * and advancing smoothly — allowing the visual slideshow clock to phase-lock to audio instead of
   * fighting Safari CoreMedia with destructive `audio.currentTime` hard-seeks.
   */
  sampleMasterClockMs(currentTimelineMs: number): CinemaAudioClockSample {
    const audio = this.audio;
    if (
      this.disposed ||
      !audio ||
      !this.track ||
      this.status !== 'playing' ||
      audio.paused ||
      audio.ended
    ) {
      return { timelineMs: null, active: false, buffering: false };
    }

    if (audio.seeking || this.isBuffering || audio.readyState < 3) {
      return { timelineMs: null, active: false, buffering: true };
    }

    const ct = audio.currentTime;
    if (!Number.isFinite(ct) || ct < 0) {
      return { timelineMs: null, active: false, buffering: false };
    }

    const now = this.nowMs();
    if (this.lastObservedAudioTime < 0) {
      this.lastObservedAudioTime = ct;
      this.lastAudioAdvancePerfMs = now;
    } else if (Math.abs(ct - this.lastObservedAudioTime) > 0.004) {
      this.lastObservedAudioTime = ct;
      this.lastAudioAdvancePerfMs = now;
    } else if (now - this.lastAudioAdvancePerfMs > 600) {
      // Audio element claims ready & unpaused, yet currentTime hasn't advanced for >600ms (stalled sink)
      return { timelineMs: null, active: false, buffering: true };
    }

    // If a deferred segmentStartMs seek is still pending, do not pull visual clock back to 0
    if (this.pendingInitialSeek) {
      return { timelineMs: null, active: false, buffering: true };
    }

    const durSec =
      Number.isFinite(audio.duration) && audio.duration > 0.5
        ? audio.duration
        : this.track.durationMs
          ? this.track.durationMs / 1000
          : null;

    if (this.singlePlayThrough || !durSec) {
      const mapped = ct * 1000 - this.segmentStartMs;
      if (mapped < -250) {
        return { timelineMs: null, active: false, buffering: false };
      }
      return { timelineMs: Math.max(0, mapped), active: true, buffering: false };
    }

    // Looping track: unwrap `ct` onto the cycle closest to `currentTimelineMs`
    const durMs = durSec * 1000;
    const rawTotalMs = this.segmentStartMs + currentTimelineMs;
    const approxCycle = Math.floor(Math.max(0, rawTotalMs) / durMs);
    let bestTimelineMs = approxCycle * durMs + ct * 1000 - this.segmentStartMs;
    let bestErr = Math.abs(bestTimelineMs - currentTimelineMs);

    for (const cycle of [approxCycle - 1, approxCycle + 1]) {
      if (cycle < 0) continue;
      const cand = cycle * durMs + ct * 1000 - this.segmentStartMs;
      const err = Math.abs(cand - currentTimelineMs);
      if (err < bestErr) {
        bestErr = err;
        bestTimelineMs = cand;
      }
    }

    if (bestTimelineMs < -250) {
      return { timelineMs: null, active: false, buffering: false };
    }
    return { timelineMs: Math.max(0, bestTimelineMs), active: true, buffering: false };
  }

  async playAt(timelineMs: number, remainingMs: number): Promise<CinemaAudioStatus> {
    if (this.disposed) return 'silent';
    const targetAudio = this.audio;
    if (!this.track || !targetAudio) {
      this.setStatus('silent');
      return 'silent';
    }
    if (this.status === 'error') {
      return 'error';
    }

    const gen = ++this.playGeneration;
    const targetSec = this.resolveAudioSec(timelineMs);
    this.pendingInitialSeek = null;

    // Avoid writing `currentTime = 0` when already near 0, and NEVER force a seek when
    // readyState < 1 on iOS Safari (where metadata isn't loaded until `play()` starts).
    const curSec = targetAudio.currentTime || 0;
    const needsSeek = Math.abs(curSec - targetSec) > 0.35 && !(targetSec < 0.15 && curSec < 0.15);
    if (needsSeek) {
      if (targetAudio.readyState >= 1) {
        try {
          targetAudio.currentTime = targetSec;
          this.lastHardSeekPerfMs = this.nowMs();
          this.recordEvent('initial_seek', targetAudio, `target=${targetSec.toFixed(3)}`);
        } catch {
          this.pendingInitialSeek = { gen, targetSec };
        }
      } else {
        this.pendingInitialSeek = { gen, targetSec };
      }
    }

    this.applyEnvelope(timelineMs, remainingMs);

    try {
      this.playCallCount += 1;
      const p = targetAudio.play();
      if (p && typeof p.then === 'function') {
        await p;
      }
      if (this.disposed || this.playGeneration !== gen || this.audio !== targetAudio) {
        try {
          targetAudio.pause();
        } catch {}
        return this.disposed ? 'silent' : this.status;
      }
      this.applyDeferredSeekIfReady(targetAudio);
      this.lastObservedAudioTime = targetAudio.currentTime || 0;
      this.lastAudioAdvancePerfMs = this.nowMs();
      this.setStatus('playing');
      return 'playing';
    } catch (err) {
      if (this.disposed || this.playGeneration !== gen || this.audio !== targetAudio) {
        return this.disposed ? 'silent' : this.status;
      }
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        this.setStatus('blocked', '浏览器已限制自动发声，点击可开启配乐');
        return 'blocked';
      }
      if (name === 'AbortError') {
        return this.status;
      }
      this.setStatus('error', '背景音乐暂不可用，当前为无声放映');
      return 'error';
    }
  }

  pause() {
    this.playGeneration += 1;
    this.pendingInitialSeek = null;
    if (!this.audio) return;
    try {
      this.audio.pause();
    } catch {}
    if (this.status === 'playing') {
      this.setStatus('ready');
    }
  }

  seekTo(timelineMs: number, remainingMs: number) {
    if (!this.audio || !this.track || this.status === 'error') return;
    this.lastDriftCheckMs = -1;
    this.pendingInitialSeek = null;
    const targetSec = this.resolveAudioSec(timelineMs);
    this.manualSeekCount += 1;
    this.lastHardSeekPerfMs = this.nowMs();
    if (this.audio.readyState >= 1) {
      try {
        this.audio.currentTime = targetSec;
        this.recordEvent('manual_seek', this.audio, `target=${targetSec.toFixed(3)}`);
      } catch {}
    } else {
      this.pendingInitialSeek = { gen: this.playGeneration, targetSec };
    }
    this.applyEnvelope(timelineMs, remainingMs);
  }

  syncTick(timelineMs: number, remainingMs: number, isPlaying: boolean) {
    if (!this.audio || !this.track || this.status === 'error') return;
    const inFadeWindow = timelineMs < INTRO_FADE_MS || remainingMs <= ENDING_FADE_MS;
    if (inFadeWindow || this.lastAppliedVolume < 0) {
      this.applyEnvelope(timelineMs, remainingMs);
    }

    if (!isPlaying) return;
    // Check catastrophic drift at ~4Hz (250ms). Normal sub-second offsets are absorbed cleanly
    // by CinemaPlayer phase-locking its visual timeline to `sampleMasterClockMs()`.
    if (this.lastDriftCheckMs >= 0 && Math.abs(timelineMs - this.lastDriftCheckMs) < 250) {
      return;
    }
    this.lastDriftCheckMs = timelineMs;
    if (this.singlePlayThrough && this.audio.ended) return;

    // Never seek while Safari/browser is actively seeking, buffering, or lacking future buffer,
    // and enforce a strict cooldown so an emergency resync can NEVER trigger a stutter loop.
    if (
      this.status !== 'playing' ||
      this.audio.paused ||
      this.audio.seeking ||
      this.isBuffering ||
      this.pendingInitialSeek !== null ||
      this.audio.readyState < 3
    ) {
      return;
    }

    const now = this.nowMs();
    if (now - this.lastHardSeekPerfMs < AUDIO_EMERGENCY_SEEK_COOLDOWN_MS) {
      return;
    }

    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0.5) {
      const expected = this.resolveAudioSec(timelineMs);
      const drift = Math.abs(this.audio.currentTime - expected);
      const wrappedDrift = this.singlePlayThrough
        ? drift
        : Math.min(drift, Math.abs(this.audio.duration - drift));
      if (wrappedDrift > AUDIO_EMERGENCY_DRIFT_SEC) {
        try {
          this.audio.currentTime = expected;
          this.lastHardSeekPerfMs = now;
          this.driftCorrectionCount += 1;
          this.recordEvent(
            'emergency_drift_seek',
            this.audio,
            `drift=${wrappedDrift.toFixed(3)}s->${expected.toFixed(3)}s`,
          );
        } catch {}
      }
    }
  }

  private applyEnvelope(timelineMs: number, remainingMs: number) {
    if (!this.audio) return;
    if (this.lastAppliedMuted !== this.muted) {
      this.audio.muted = this.muted;
      this.lastAppliedMuted = this.muted;
    }
    if (this.muted) {
      if (this.lastAppliedVolume !== 0) {
        this.audio.volume = 0;
        this.lastAppliedVolume = 0;
      }
      return;
    }

    let gain = this.baseVolume;
    if (timelineMs < INTRO_FADE_MS) {
      const inRatio = Math.max(0.15, Math.min(1, timelineMs / INTRO_FADE_MS));
      gain *= inRatio;
    }
    if (remainingMs <= ENDING_FADE_MS) {
      // If the single-play soundtrack is already resolving into its own final coda within 1.5s
      // of the track's natural end, keep a gentler 1.4s tail to avoid double fade-out.
      const trackDurMs =
        Number.isFinite(this.audio.duration) && this.audio.duration > 0.5
          ? this.audio.duration * 1000
          : (this.track?.durationMs ?? null);
      const audioPosMs = this.segmentStartMs + timelineMs;
      const trackRemainingMs = trackDurMs ? trackDurMs - audioPosMs : Infinity;
      const fadeWindow =
        this.singlePlayThrough && trackRemainingMs <= ENDING_FADE_MS + 1500 ? 1400 : ENDING_FADE_MS;
      if (remainingMs <= fadeWindow) {
        const outRatio = Math.max(0, Math.min(1, remainingMs / fadeWindow));
        // Smooth equal-power cosine-like fade-out
        gain *= 0.5 - 0.5 * Math.cos(Math.PI * outRatio);
      }
    }
    const clampedGain = Math.max(0, Math.min(1, gain));
    if (Math.abs(clampedGain - this.lastAppliedVolume) > 0.002) {
      this.audio.volume = clampedGain;
      this.lastAppliedVolume = clampedGain;
    }
  }

  setVolume(vol: number, timelineMs = INTRO_FADE_MS + 100, remainingMs = ENDING_FADE_MS + 1000) {
    this.baseVolume = Math.max(0, Math.min(1, vol));
    if (this.baseVolume > 0 && this.muted) {
      this.muted = false;
    }
    this.applyEnvelope(timelineMs, remainingMs);
  }

  setMuted(muted: boolean, timelineMs = INTRO_FADE_MS + 100, remainingMs = ENDING_FADE_MS + 1000) {
    this.muted = muted;
    this.applyEnvelope(timelineMs, remainingMs);
  }

  dispose() {
    this.disposed = true;
    this.playGeneration += 1;
    this.clearElement();
    this.track = null;
  }
}
