import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  AlertCircle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  buildCinemaTimeline,
  CINEMA_THEME_LIST,
  CINEMA_THEMES,
  findSceneIndexAtTime,
  formatCinemaDuration,
  selectCinemaImageUrl,
  type CinemaImageTierCap,
} from '../../../shared/cinema';
import { resolveAmbientPalette } from '../../../shared/ambient';
import { focalToCss } from '../../../shared/format';
import { ambientEngine } from '../../ambient/ambientEngine';
import { useRenderQualitySnapshot } from '../../quality/renderQuality';
import type {
  CinemaAudioTrackDTO,
  CinemaConfigDTO,
  CinemaMotionSpec,
  CinemaSceneDTO,
  CinemaShotType,
  CinemaThemeId,
  MediaAssetDTO,
  MemoryEventDTO,
} from '../../../shared/types';
import { prefersReducedMotion } from '../../motion/tokens';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';
import { CinemaAudioController, type CinemaAudioStatus } from './CinemaAudioController';
import { CinemaPreloader } from './CinemaPreloader';
import { getCachedImageUrl } from '../../net/loadScheduler';
import './CinemaPlayer.css';

interface CinemaPlayerProps {
  event: MemoryEventDTO;
  assets: MediaAssetDTO[];
  config: CinemaConfigDTO;
  tracks: CinemaAudioTrackDTO[];
  autoStart?: boolean;
  canCurate?: boolean;
  exitLabel?: string;
  onThemePreviewChange?: (theme: CinemaThemeId) => void;
  onOpenCuration?: () => void;
  onExit: () => void;
  onOpenDetail: () => void;
  onBackToList: () => void;
}

const HUD_IDLE_HIDE_MS = 3000;
export const CINEMA_HUD_SYNC_INTERVAL_MS = 250; // 4 Hz low-frequency HUD sync

export function computeMotionTransform(
  motion: CinemaMotionSpec | undefined,
  progress: number,
  reduced: boolean,
): string {
  if (!motion) return 'translate3d(0%, 0%, 0) scale(1)';
  const p = Math.max(0, Math.min(1, progress));
  // Subtle smooth easing on motion curve so camera glides naturally rather than feeling linear/robotic
  const eased = motion.style === 'lateral_pan' ? p : 0.5 - 0.5 * Math.cos(Math.PI * p);
  const damp = reduced ? 0.12 : 1;

  // Preserve authentic detail crop baseline even under reduced motion, only damping travel
  const baseScale = motion.style === 'detail_crop' ? motion.fromScale : 1;
  const fromS = baseScale + (motion.fromScale - baseScale) * damp;
  const toS = baseScale + (motion.toScale - baseScale) * damp;
  const sc = fromS + (toS - fromS) * eased;
  const x = (motion.fromX + (motion.toX - motion.fromX) * eased) * damp;
  const y = (motion.fromY + (motion.toY - motion.fromY) * eased) * damp;
  return `translate3d(${x.toFixed(3)}%, ${y.toFixed(3)}%, 0) scale(${sc.toFixed(4)})`;
}

export function shouldSyncCinemaHud(
  nowMs: number,
  lastSyncMs: number,
  force: boolean,
  intervalMs = CINEMA_HUD_SYNC_INTERVAL_MS,
): boolean {
  if (force || lastSyncMs < 0) return true;
  return nowMs - lastSyncMs >= intervalMs;
}

/**
 * Reconciles the visual Cinema timeline clock with the hardware audio clock (Phase 09.1-R1 · RS-001).
 * Keeps visual scenes aligned with musical beats by gently phase-locking visual time to audio
 * (0.65×..1.35× slew, monotonic non-decreasing) instead of hard-seeking `<audio>` on Safari CoreMedia.
 */
export function reconcileCinemaClockMs(
  prevTimeMs: number,
  deltaMs: number,
  audioClockMs: number | null,
  totalDurationMs: number,
): number {
  const safeDelta = Math.min(250, Math.max(0, deltaMs));
  const wallNext = Math.min(totalDurationMs, prevTimeMs + safeDelta);
  if (audioClockMs === null || !Number.isFinite(audioClockMs)) {
    return wallNext;
  }
  const diff = audioClockMs - wallNext;
  if (Math.abs(diff) > 2400) {
    return wallNext;
  }
  const maxAdjust = Math.max(4, safeDelta * 0.35);
  const adjust = Math.max(-maxAdjust, Math.min(maxAdjust, diff * 0.25));
  const reconciled = Math.max(prevTimeMs, wallNext + adjust);
  return Math.min(totalDurationMs, reconciled);
}

function isCinemaDiagModeEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const qs = new URLSearchParams(window.location.search);
    if (qs.get('cinemaDiag') === '1') return true;
    return window.localStorage.getItem('moments.cinemaDiag') === '1';
  } catch {
    return false;
  }
}

function shotLabelEn(shot: CinemaShotType): string {
  switch (shot) {
    case 'establishing':
      return 'ESTABLISHING';
    case 'detail':
      return 'DETAIL';
    case 'portrait':
      return 'PORTRAIT';
    case 'diptych':
      return 'DIPTYCH';
    case 'hero':
      return 'HERO';
    case 'chapter':
      return 'CHAPTER';
    case 'closing':
      return 'FINALE';
  }
}

function shotLabelZh(shot: CinemaShotType): string {
  switch (shot) {
    case 'establishing':
      return '开场建立';
    case 'detail':
      return '细节特写';
    case 'portrait':
      return '竖幅凝视';
    case 'diptych':
      return '双图对话';
    case 'hero':
      return '精选高潮';
    case 'chapter':
      return '章节';
    case 'closing':
      return '尾声';
  }
}

interface SceneStageProps {
  scene: CinemaSceneDTO;
  theme: CinemaThemeId;
  event: MemoryEventDTO;
  initialProgress: number;
  isCompact: boolean;
  cinemaMaxTier: CinemaImageTierCap;
  reduced: boolean;
  failedAssets: Set<string>;
  trackTitle?: string | null;
  onImageError: (assetId: string) => void;
  onMotionImgRef?: (motionIdx: number, el: HTMLImageElement | null) => void;
  onReplay?: () => void;
  onBackToList?: () => void;
  onOpenDetail?: () => void;
  isEnded?: boolean;
}

const CinemaSceneView = memo(function CinemaSceneView({
  scene,
  theme,
  event,
  initialProgress,
  isCompact,
  cinemaMaxTier,
  reduced,
  failedAssets,
  trackTitle,
  onImageError,
  onMotionImgRef,
  onReplay,
  onBackToList,
  onOpenDetail,
  isEnded,
}: SceneStageProps) {
  const lead = scene.assets[0] ?? null;
  const pal = resolveAmbientPalette(lead);
  const ambientStyle = {
    '--scene-ambient': pal.primaryRich.join(', '),
    '--scene-secondary': pal.secondary.join(', '),
    '--scene-glow': pal.highlight.join(', '),
    '--scene-shadow': pal.shadow.join(', '),
  } as React.CSSProperties;

  const isMonograph = theme === 'everyday_moments';
  const isUrban = theme === 'urban_light';

  const renderAssetImg = (
    asset: MediaAssetDTO,
    motionIdx: number,
    className: string,
    useCoverFocal = false,
  ) => {
    const failed = failedAssets.has(asset.id);
    if (failed) {
      return (
        <div className="cinema-stage__fallback" role="status">
          <AlertCircle size={22} strokeWidth={1.6} />
          <span>该张照片加载失败，可继续观看或切换下一幕</span>
        </div>
      );
    }
    const rawUrl = selectCinemaImageUrl(asset, isCompact, cinemaMaxTier);
    const url = getCachedImageUrl(rawUrl) || rawUrl;
    const focal = useCoverFocal
      ? resolveResponsiveFocal(event.coverFocal, event.coverMobileFocal, isCompact)
      : resolveResponsiveFocal(asset.focal, asset.mobileFocal, isCompact);
    const transform = computeMotionTransform(scene.motions[motionIdx], initialProgress, reduced);

    return (
      <img
        ref={
          onMotionImgRef
            ? (el) => {
                onMotionImgRef(motionIdx, el);
              }
            : undefined
        }
        src={url}
        alt={asset.caption || event.title}
        className={className}
        draggable={false}
        decoding="async"
        onError={() => onImageError(asset.id)}
        style={{
          objectPosition: focalToCss(focal),
          backgroundImage: asset.lqip ? `url(${asset.lqip})` : undefined,
          transform,
        }}
      />
    );
  };

  // --- CLOSING SHOT ---
  if (scene.layout === 'ending_card') {
    return (
      <div className="cinema-scene cinema-scene--ending" style={ambientStyle}>
        {lead && (
          <div className="cinema-scene__ending-bg" aria-hidden="true">
            {renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover', false)}
          </div>
        )}
        <div className="cinema-scene__ending-veil" aria-hidden="true" />
        <div className={`cinema-ending__content ${isEnded ? 'is-settled' : ''}`}>
          <div className="cinema-ending__brand">
            <span className="cinema-ending__brand-en">FIN · MOMENTS.</span>
            <span className="cinema-ending__brand-zh">此刻</span>
          </div>
          <h2 className="cinema-ending__title">{scene.title}</h2>
          {scene.eyebrow && <p className="cinema-ending__meta">{scene.eyebrow}</p>}
          {scene.subtitle && <p className="cinema-ending__note">{scene.subtitle}</p>}
          <div className="cinema-ending__actions">
            <button
              type="button"
              className="btn btn--primary cinema-ending__btn"
              data-testid="cinema-replay-btn"
              onClick={onReplay}
            >
              <RotateCcw size={15} strokeWidth={1.85} />
              <span>重映本片</span>
            </button>
            <button
              type="button"
              className="btn glass cinema-ending__btn"
              data-testid="cinema-ending-list-btn"
              onClick={onBackToList}
            >
              <span>亮灯返回收藏馆</span>
            </button>
            <button
              type="button"
              className="btn glass cinema-ending__btn"
              data-testid="cinema-ending-detail-btn"
              onClick={onOpenDetail}
            >
              <ExternalLink size={14} strokeWidth={1.8} />
              <span>查看这组记忆</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- CHAPTER CARD ---
  if (scene.layout === 'chapter_card') {
    return (
      <div className="cinema-scene cinema-scene--chapter" style={ambientStyle}>
        {lead && (
          <div className="cinema-scene__chapter-bg" aria-hidden="true">
            {renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover')}
          </div>
        )}
        <div className="cinema-scene__chapter-veil" aria-hidden="true" />
        <div className="cinema-chapter__copy">
          <span className="cinema-chapter__eyebrow">CHAPTER</span>
          <h2 className="cinema-chapter__title">{scene.title}</h2>
        </div>
      </div>
    );
  }

  // --- EDITORIAL BOOK SPREAD (Everyday Moments signature dual-image monograph page) ---
  if (scene.layout === 'editorial_spread' && scene.assets.length >= 2) {
    return (
      <div className="cinema-scene cinema-scene--editorial-spread" style={ambientStyle}>
        <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
        <div className="cinema-spread__folio">
          <div className="cinema-spread__grid">
            <figure className="cinema-spread__plate cinema-spread__plate--primary">
              {renderAssetImg(scene.assets[0], 0, 'cinema-scene__img cinema-scene__img--cover')}
            </figure>
            <figure className="cinema-spread__plate cinema-spread__plate--secondary">
              {renderAssetImg(scene.assets[1], 1, 'cinema-scene__img cinema-scene__img--cover')}
            </figure>
          </div>
          <div className="cinema-spread__colophon">
            <span className="cinema-spread__caption">{scene.caption || event.title}</span>
            {scene.shotNumberLabel && (
              <span className="cinema-spread__page-no">{scene.shotNumberLabel}</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  // --- PORTRAIT DIPTYCH (Twin vertical photos preserved in full aspect ratio) ---
  if (scene.layout === 'diptych' && scene.assets.length >= 2) {
    return (
      <div className="cinema-scene cinema-scene--diptych" style={ambientStyle}>
        <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
        <div className="cinema-diptych__grid">
          {scene.assets.slice(0, 2).map((asset, i) => (
            <figure key={asset.id} className="cinema-diptych__frame">
              {renderAssetImg(asset, i, 'cinema-scene__img cinema-scene__img--contain')}
            </figure>
          ))}
        </div>
        {scene.caption && <p className="cinema-caption">{scene.caption}</p>}
      </div>
    );
  }

  // --- PORTRAIT FULL-FRAME SHOT ---
  if (scene.layout === 'portrait_framed' && lead) {
    return (
      <div className="cinema-scene cinema-scene--portrait" style={ambientStyle}>
        <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
        <div className="cinema-portrait__mat">
          {renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--contain')}
        </div>
        {scene.caption && (
          <p className={isMonograph ? 'cinema-folio-caption' : 'cinema-caption'}>
            {scene.caption}
          </p>
        )}
      </div>
    );
  }

  // --- URBAN LIGHT DETAIL CLOSE-UP SHOT ---
  if (scene.layout === 'detail_focus' && lead) {
    return (
      <div className="cinema-scene cinema-scene--detail" style={ambientStyle}>
        <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
        <div className="cinema-detail__aperture">
          {renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover')}
        </div>
        <div className="cinema-scene__vignette" aria-hidden="true" />
        {isUrban && scene.shotNumberLabel && (
          <span className="cinema-urban-tag" aria-hidden="true">
            {scene.shotNumberLabel} · DETAIL
          </span>
        )}
        {scene.caption && <p className="cinema-caption">{scene.caption}</p>}
      </div>
    );
  }

  // --- ESTABLISHING SHOT (Opening) ---
  if (scene.layout === 'opening_hero') {
    if (isMonograph) {
      return (
        <div className="cinema-scene cinema-scene--opening cinema-scene--monograph-opening" style={ambientStyle}>
          <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
          <div className="cinema-monograph-cover">
            <div className="cinema-monograph-cover__plate">
              {lead && renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover', true)}
            </div>
            <div className="cinema-monograph-cover__meta">
              <p className="cinema-opening__ritual-label">MOMENTS PRIVATE SCREENING</p>
              {scene.eyebrow && <p className="cinema-opening__eyebrow">{scene.eyebrow}</p>}
              <h1 className="cinema-opening__title">{scene.title}</h1>
              {scene.subtitle && <p className="cinema-opening__subtitle">{scene.subtitle}</p>}
              {trackTitle && <p className="cinema-opening__score">SCORE · {trackTitle}</p>}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="cinema-scene cinema-scene--opening" style={ambientStyle}>
        <div className="cinema-scene__media-box">
          {lead ? (
            renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover', true)
          ) : (
            <div className="cinema-scene__ambient-canvas" />
          )}
        </div>
        <div className="cinema-scene__opening-scrim" aria-hidden="true" />
        <div className="cinema-opening__copy">
          <p className="cinema-opening__ritual-label">MOMENTS PRIVATE SCREENING</p>
          {scene.eyebrow && <p className="cinema-opening__eyebrow">{scene.eyebrow}</p>}
          {isUrban && <span className="cinema-opening__rule" aria-hidden="true" />}
          <h1 className="cinema-opening__title">{scene.title}</h1>
          {scene.subtitle && <p className="cinema-opening__subtitle">{scene.subtitle}</p>}
          {trackTitle && <p className="cinema-opening__score">SCORE · {trackTitle}</p>}
        </div>
      </div>
    );
  }

  // --- SINGLE / PANORAMA / HERO SHOWCASE ---
  if (isMonograph) {
    return (
      <div
        className={`cinema-scene cinema-scene--monograph-single cinema-scene--${scene.layout}`}
        style={ambientStyle}
      >
        <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
        <div className="cinema-monograph-frame">
          <div className="cinema-monograph-frame__plate">
            {lead && renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover')}
          </div>
          <div className="cinema-monograph-frame__foot">
            <span className="cinema-monograph-frame__note">
              {scene.caption || (scene.shotType === 'hero' ? event.title : '')}
            </span>
            {scene.shotNumberLabel && (
              <span className="cinema-monograph-frame__idx">{scene.shotNumberLabel}</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`cinema-scene cinema-scene--${scene.layout}`} style={ambientStyle}>
      <div className="cinema-scene__ambient-canvas" aria-hidden="true" />
      <div className="cinema-scene__media-box">
        {lead && renderAssetImg(lead, 0, 'cinema-scene__img cinema-scene__img--cover')}
      </div>
      <div className="cinema-scene__vignette" aria-hidden="true" />
      {isUrban && scene.shotNumberLabel && (
        <span className="cinema-urban-tag" aria-hidden="true">
          {scene.shotNumberLabel} · {shotLabelEn(scene.shotType)}
        </span>
      )}
      {scene.caption && <p className="cinema-caption">{scene.caption}</p>}
    </div>
  );
});

export function CinemaPlayer({
  event,
  assets,
  config,
  tracks,
  autoStart = false,
  canCurate = false,
  exitLabel = '退出放映',
  onThemePreviewChange,
  onOpenCuration,
  onExit,
  onOpenDetail,
  onBackToList,
}: CinemaPlayerProps) {
  const isCompact = useIsCompactViewport(768);
  const { photo: qualityPhoto } = useRenderQualitySnapshot();
  const cinemaMaxTier = qualityPhoto.cinemaMaxTier;
  const cinemaPreloadWindow = qualityPhoto.cinemaPreloadWindow;
  const reduced = useMemo(() => prefersReducedMotion(), []);

  const timeline = useMemo(
    () =>
      buildCinemaTimeline({
        event,
        assets,
        config,
        availableTracks: tracks,
      }),
    [event, assets, config, tracks],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const prevLayerRef = useRef<HTMLDivElement>(null);
  const currLayerRef = useRef<HTMLDivElement>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const seekInputRef = useRef<HTMLInputElement>(null);
  const timecodeElapsedRef = useRef<HTMLSpanElement>(null);
  const activeMotionImgsRef = useRef<Map<number, HTMLImageElement>>(new Map());
  const activeMotionAnimsRef = useRef<Map<number, Animation>>(new Map());
  const progressAnimRef = useRef<Animation | null>(null);
  const lastHudSyncMsRef = useRef<number>(-1);
  const lastTimecodeTextRef = useRef<string>('');
  const audioRef = useRef<CinemaAudioController | null>(null);
  const preloaderRef = useRef<CinemaPreloader | null>(null);
  const rafRef = useRef<number | null>(null);
  const transitionRafRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number | null>(null);
  const timeMsRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const playbackEpochRef = useRef<number>(0);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const transitionTweenRef = useRef<gsap.core.Tween | null>(null);
  const prevTransitionTweenRef = useRef<gsap.core.Tween | null>(null);
  const manualNavRef = useRef<boolean>(false);

  const [started, setStarted] = useState<boolean>(autoStart);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isEnded, setIsEnded] = useState<boolean>(false);
  const [isPreparing, setIsPreparing] = useState<boolean>(false);
  const [sceneIndex, setSceneIndex] = useState<number>(0);
  const [sceneInitialProgress, setSceneInitialProgress] = useState<number>(0);
  const [prevSceneSnap, setPrevSceneSnap] = useState<{
    scene: CinemaSceneDTO;
    progress: number;
  } | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const [volume, setVolume] = useState<number>(0.74);
  const [muted, setMuted] = useState<boolean>(false);
  const [audioStatus, setAudioStatus] = useState<CinemaAudioStatus>(
    timeline.track ? 'idle' : 'silent',
  );
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [failedAssets, setFailedAssets] = useState<Set<string>>(() => new Set());
  const [hoverTimeMs, setHoverTimeMs] = useState<number | null>(null);
  const [ritualDimming, setRitualDimming] = useState<boolean>(false);
  const dimmingTimerRef = useRef<number | null>(null);
  const diagEnabled = useMemo(() => isCinemaDiagModeEnabled(), []);
  const diagLongTasksRef = useRef<Array<{ atMs: number; durMs: number; sceneIndex: number }>>([]);
  const diagSamplesRef = useRef<
    Array<{
      atMs: number;
      timelineMs: number;
      audioClockMs: number | null;
      driftMs: number | null;
      sceneIndex: number;
      readyState: number;
      seeking: boolean;
      buffering: boolean;
    }>
  >([]);
  const diagLastSampleMsRef = useRef<number>(-1);
  const diagStartPerfRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);
  const [diagCopyNotice, setDiagCopyNotice] = useState<string | null>(null);
  const [diagSummaryText, setDiagSummaryText] = useState<string>('');

  const dismissDimming = useCallback(() => {
    if (dimmingTimerRef.current !== null) {
      window.clearTimeout(dimmingTimerRef.current);
      dimmingTimerRef.current = null;
    }
    setRitualDimming(false);
  }, []);

  const supportsFullscreen =
    typeof document !== 'undefined' &&
    Boolean(
      document.fullscreenEnabled ||
        (document as unknown as { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled,
    );

  useEffect(() => {
    mountedRef.current = true;
    const audio = new CinemaAudioController({
      onStatusChange: (status, msg) => {
        if (!mountedRef.current) return;
        setAudioStatus(status);
        setAudioNotice(msg ?? null);
      },
    });
    const preloader = new CinemaPreloader();
    audioRef.current = audio;
    preloaderRef.current = preloader;

    return () => {
      mountedRef.current = false;
      playbackEpochRef.current += 1;
      isPlayingRef.current = false;
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
        prepareAbortRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (transitionRafRef.current !== null) {
        cancelAnimationFrame(transitionRafRef.current);
        transitionRafRef.current = null;
      }
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      if (dimmingTimerRef.current !== null) {
        window.clearTimeout(dimmingTimerRef.current);
        dimmingTimerRef.current = null;
      }
      transitionTweenRef.current?.kill();
      transitionTweenRef.current = null;
      prevTransitionTweenRef.current?.kill();
      prevTransitionTweenRef.current = null;
      progressAnimRef.current?.cancel();
      progressAnimRef.current = null;
      for (const anim of activeMotionAnimsRef.current.values()) {
        anim.cancel();
      }
      activeMotionAnimsRef.current.clear();
      audio.dispose();
      audioRef.current = null;
      preloader.clear();
      preloaderRef.current = null;
      ambientEngine.clearSource('cinema-playback');
    };
  }, []);

  useEffect(() => {
    audioRef.current?.loadTrack(
      timeline.track,
      timeline.audioSegmentStartMs,
      timeline.totalDurationMs,
    );
    if (!timeline.track) {
      setAudioStatus('silent');
      setAudioNotice(null);
    }
  }, [timeline.track, timeline.audioSegmentStartMs, timeline.totalDurationMs]);

  const cancelSceneMotionAnims = useCallback(() => {
    for (const anim of activeMotionAnimsRef.current.values()) {
      anim.cancel();
    }
    activeMotionAnimsRef.current.clear();
  }, []);

  const syncCompositorAnimations = useCallback(
    (timeMs: number, sceneIdx: number, playing: boolean, rebuildSceneAnims: boolean) => {
      const totalDur = Math.max(1, timeline.totalDurationMs);
      const clampedMs = Math.max(0, Math.min(totalDur, timeMs));

      // 1. Progress bar compositor animation (runs off-main-thread via WAAPI scaleX)
      const fillEl = progressFillRef.current;
      if (fillEl) {
        if (typeof fillEl.animate === 'function') {
          let barAnim = progressAnimRef.current;
          const timingDur = (barAnim?.effect?.getTiming().duration as number | undefined) ?? -1;
          if (!barAnim || timingDur !== totalDur) {
            barAnim?.cancel();
            barAnim = fillEl.animate(
              [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
              { duration: totalDur, fill: 'forwards', easing: 'linear' },
            );
            barAnim.pause();
            progressAnimRef.current = barAnim;
          }
          barAnim.currentTime = clampedMs;
          if (playing) {
            if (barAnim.playState !== 'running') barAnim.play();
          } else if (barAnim.playState === 'running') {
            barAnim.pause();
          }
        } else {
          fillEl.style.transform = `scaleX(${(clampedMs / totalDur).toFixed(4)})`;
        }
      }

      // 2. Active scene Ken Burns camera motion compositor animations (runs off-main-thread via WAAPI)
      const scene = timeline.scenes[sceneIdx];
      if (!scene) return;
      const sceneDur = Math.max(1, scene.durationMs);
      const sceneElapsed = Math.max(0, Math.min(sceneDur, clampedMs - scene.startMs));

      if (rebuildSceneAnims) {
        cancelSceneMotionAnims();
      }

      for (const [mIdx, imgEl] of activeMotionImgsRef.current.entries()) {
        const motion = scene.motions[mIdx];
        if (!motion) continue;
        if (typeof imgEl.animate === 'function') {
          let anim = activeMotionAnimsRef.current.get(mIdx);
          if (!anim || rebuildSceneAnims) {
            anim?.cancel();
            anim = imgEl.animate(
              [
                { transform: computeMotionTransform(motion, 0, reduced) },
                { transform: computeMotionTransform(motion, 1, reduced) },
              ],
              {
                duration: sceneDur,
                fill: 'forwards',
                easing: motion.style === 'lateral_pan' ? 'linear' : 'cubic-bezier(0.37, 0, 0.63, 1)',
              },
            );
            anim.pause();
            activeMotionAnimsRef.current.set(mIdx, anim);
          }
          anim.currentTime = sceneElapsed;
          if (playing) {
            if (anim.playState !== 'running') anim.play();
          } else if (anim.playState === 'running') {
            anim.pause();
          }
        } else {
          imgEl.style.transform = computeMotionTransform(motion, sceneElapsed / sceneDur, reduced);
        }
      }
    },
    [timeline, reduced, cancelSceneMotionAnims],
  );

  const handleMotionImgRef = useCallback((motionIdx: number, el: HTMLImageElement | null) => {
    if (el) {
      activeMotionImgsRef.current.set(motionIdx, el);
    } else {
      activeMotionImgsRef.current.delete(motionIdx);
      const prevAnim = activeMotionAnimsRef.current.get(motionIdx);
      if (prevAnim) {
        prevAnim.cancel();
        activeMotionAnimsRef.current.delete(motionIdx);
      }
    }
  }, []);

  /**
   * Low-frequency HUD sync (OPT-2):
   * - Compositor thread runs 60–240Hz camera motion & progress bar via WAAPI (zero per-frame style recalc!).
   * - Main thread only updates timecode text (on second change) & range input value at 4Hz (or immediately on seek/pause/scene-switch).
   */
  const syncHudFrame = useCallback(
    (timeMs: number, nowMs: number, forceHudSync: boolean) => {
      if (shouldSyncCinemaHud(nowMs, lastHudSyncMsRef.current, forceHudSync)) {
        lastHudSyncMsRef.current = nowMs;
        const formatted = formatCinemaDuration(timeMs);
        if (timecodeElapsedRef.current && formatted !== lastTimecodeTextRef.current) {
          lastTimecodeTextRef.current = formatted;
          timecodeElapsedRef.current.textContent = formatted;
        }
        if (seekInputRef.current) {
          const rounded = String(Math.round(timeMs));
          if (seekInputRef.current.value !== rounded) {
            seekInputRef.current.value = rounded;
          }
        }
      }
    },
    [],
  );

  useEffect(() => {
    const clamped = Math.min(timeMsRef.current, timeline.totalDurationMs);
    timeMsRef.current = clamped;
    const nextIdx = findSceneIndexAtTime(timeline.scenes, clamped);
    const sc = timeline.scenes[nextIdx];
    const sp = sc ? Math.max(0, Math.min(1, (clamped - sc.startMs) / Math.max(1, sc.durationMs))) : 0;
    setSceneIndex(nextIdx);
    setSceneInitialProgress(sp);
    syncCompositorAnimations(clamped, nextIdx, isPlayingRef.current, true);
    syncHudFrame(clamped, performance.now(), true);
    preloaderRef.current?.preloadWindow(
      timeline.scenes,
      nextIdx,
      isCompact,
      cinemaMaxTier,
      cinemaPreloadWindow,
    );
  }, [
    timeline,
    isCompact,
    cinemaMaxTier,
    cinemaPreloadWindow,
    syncCompositorAnimations,
    syncHudFrame,
  ]);

  // Style-aware GSAP transition engine (crisp beat cut vs lush 1.4s dissolve vs warm crossfade)
  const prevSceneIdxRef = useRef<number>(0);
  // Synchronize cinema playback shot with unified Ambient Engine at highest priority
  // (restrained cinema-calibrated mode; clears cleanly when exiting playback)
  useEffect(() => {
    if (!mountedRef.current) return;
    const activeScene = timeline.scenes[sceneIndex];
    const leadAsset = activeScene?.assets[0] ?? event.cover ?? null;
    ambientEngine.setScene('cinema-play');
    if (leadAsset) {
      ambientEngine.setSource('cinema-playback', leadAsset, {
        label: event.title,
        cinemaTheme: timeline.theme,
        immediate: true,
      });
    }
  }, [sceneIndex, timeline.scenes, timeline.theme, event.cover, event.title]);

  useEffect(() => {
    return () => {
      ambientEngine.clearSource('cinema-playback');
    };
  }, []);

  useEffect(() => {
    const prevIdx = prevSceneIdxRef.current;
    prevSceneIdxRef.current = sceneIndex;
    preloaderRef.current?.preloadWindow(
      timeline.scenes,
      sceneIndex,
      isCompact,
      cinemaMaxTier,
      cinemaPreloadWindow,
    );

    if (prevIdx === sceneIndex) return;
    const prevScene = timeline.scenes[prevIdx];
    const currScene = timeline.scenes[sceneIndex];
    if (!prevScene || !currScene) return;

    transitionTweenRef.current?.kill();
    transitionTweenRef.current = null;
    prevTransitionTweenRef.current?.kill();
    prevTransitionTweenRef.current = null;
    if (transitionRafRef.current !== null) {
      cancelAnimationFrame(transitionRafRef.current);
      transitionRafRef.current = null;
    }

    const isManualJump = manualNavRef.current;
    manualNavRef.current = false;

    const prevProg = Math.max(
      0,
      Math.min(1, (timeMsRef.current - prevScene.startMs) / Math.max(1, prevScene.durationMs)),
    );
    setPrevSceneSnap({ scene: prevScene, progress: prevProg });
    // Rebuild WAAPI compositor animations for the newly mounted active scene
    syncCompositorAnimations(timeMsRef.current, sceneIndex, isPlayingRef.current, true);
    syncHudFrame(timeMsRef.current, performance.now(), true);

    const durSec = reduced
      ? 0.2
      : isManualJump
        ? 0.24
        : currScene.transitionStyle === 'cut'
          ? 0.16
          : currScene.transitionStyle === 'dissolve'
            ? Math.max(1.1, currScene.transitionMs / 1000)
            : Math.max(0.32, currScene.transitionMs / 1000);

    transitionRafRef.current = requestAnimationFrame(() => {
      transitionRafRef.current = null;
      if (!mountedRef.current) return;
      const currEl = currLayerRef.current;
      const prevEl = prevLayerRef.current;
      if (currEl) {
        gsap.killTweensOf(currEl);
        gsap.set(currEl, { opacity: 0 });
        transitionTweenRef.current = gsap.to(currEl, {
          opacity: 1,
          duration: durSec,
          ease: currScene.transitionStyle === 'dissolve' ? 'sine.inOut' : 'power2.out',
          onComplete: () => {
            if (mountedRef.current) {
              setPrevSceneSnap(null);
            }
            transitionTweenRef.current = null;
          },
        });
      }
      if (prevEl) {
        gsap.killTweensOf(prevEl);
        prevTransitionTweenRef.current = gsap.to(prevEl, {
          opacity: 0,
          duration: durSec,
          ease: currScene.transitionStyle === 'dissolve' ? 'sine.inOut' : 'power2.out',
          onComplete: () => {
            prevTransitionTweenRef.current = null;
          },
        });
      }
    });
  }, [
    sceneIndex,
    timeline.scenes,
    isCompact,
    cinemaMaxTier,
    cinemaPreloadWindow,
    reduced,
    syncCompositorAnimations,
    syncHudFrame,
  ]);

  const scheduleHudHide = useCallback(() => {
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (!isPlayingRef.current) return;
    hudTimerRef.current = window.setTimeout(() => {
      if (isPlayingRef.current) {
        setHudVisible(false);
      }
    }, HUD_IDLE_HIDE_MS);
  }, []);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudHide();
  }, [scheduleHudHide]);

  const stopClock = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastFrameTsRef.current = null;
  }, []);

  const cancelPendingPreparation = useCallback(() => {
    playbackEpochRef.current += 1;
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
      prepareAbortRef.current = null;
    }
    if (mountedRef.current) {
      setIsPreparing(false);
    }
  }, []);

  const pausePlayback = useCallback(() => {
    cancelPendingPreparation();
    isPlayingRef.current = false;
    stopClock();
    audioRef.current?.pause();
    const curIdx = findSceneIndexAtTime(timeline.scenes, timeMsRef.current);
    syncCompositorAnimations(timeMsRef.current, curIdx, false, false);
    syncHudFrame(timeMsRef.current, performance.now(), true);
    if (mountedRef.current) {
      setIsPlaying(false);
      setHudVisible(true);
    }
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
  }, [cancelPendingPreparation, stopClock, timeline.scenes, syncCompositorAnimations, syncHudFrame]);

  const startClockLoop = useCallback(
    (epoch: number) => {
      stopClock();
      if (!mountedRef.current || !isPlayingRef.current || playbackEpochRef.current !== epoch) {
        return;
      }
      lastFrameTsRef.current = performance.now();
      let currentSceneIdx = findSceneIndexAtTime(timeline.scenes, timeMsRef.current);
      syncCompositorAnimations(timeMsRef.current, currentSceneIdx, true, false);

      const step = (now: number) => {
        if (!mountedRef.current || !isPlayingRef.current || playbackEpochRef.current !== epoch) {
          return;
        }
        if (typeof document !== 'undefined' && document.hidden) {
          pausePlayback();
          return;
        }
        const prev = lastFrameTsRef.current ?? now;
        lastFrameTsRef.current = now;
        const rawDelta = Math.max(0, now - prev);
        const audioSample = audioRef.current?.sampleMasterClockMs(timeMsRef.current) ?? {
          timelineMs: null,
          active: false,
          buffering: false,
        };
        const nextTime = reconcileCinemaClockMs(
          timeMsRef.current,
          rawDelta,
          audioSample.active ? audioSample.timelineMs : null,
          timeline.totalDurationMs,
        );
        timeMsRef.current = nextTime;

        const remaining = Math.max(0, timeline.totalDurationMs - nextTime);
        audioRef.current?.syncTick(nextTime, remaining, true);

        if (diagEnabled && now - diagLastSampleMsRef.current >= 500) {
          diagLastSampleMsRef.current = now;
          const aDiag = audioRef.current?.getDiagnostics();
          const driftMs =
            audioSample.timelineMs !== null ? Math.round(audioSample.timelineMs - nextTime) : null;
          diagSamplesRef.current.push({
            atMs: Math.round(now - diagStartPerfRef.current),
            timelineMs: Math.round(nextTime),
            audioClockMs: audioSample.timelineMs !== null ? Math.round(audioSample.timelineMs) : null,
            driftMs,
            sceneIndex: currentSceneIdx,
            readyState: aDiag?.readyState ?? 0,
            seeking: Boolean(aDiag?.seeking),
            buffering: audioSample.buffering,
          });
          if (diagSamplesRef.current.length > 240) diagSamplesRef.current.shift();
          setDiagSummaryText(
            `rs=${aDiag?.readyState ?? 0} seek=${aDiag?.driftCorrectionCount ?? 0} wait=${aDiag?.eventCounts.waiting ?? 0} drift=${driftMs ?? '-'}ms`,
          );
        }

        const curScene = timeline.scenes[currentSceneIdx];
        const nextIdx =
          curScene && nextTime >= curScene.startMs && nextTime < curScene.endMs
            ? currentSceneIdx
            : findSceneIndexAtTime(timeline.scenes, nextTime);
        const sceneChanged = nextIdx !== currentSceneIdx;
        if (sceneChanged) {
          currentSceneIdx = nextIdx;
          const sc = timeline.scenes[nextIdx];
          const sp = sc
            ? Math.max(0, Math.min(1, (nextTime - sc.startMs) / Math.max(1, sc.durationMs)))
            : 0;
          setSceneInitialProgress(sp);
          setSceneIndex(nextIdx);
        }

        const reachedEnd = nextTime >= timeline.totalDurationMs;
        syncHudFrame(nextTime, now, sceneChanged || reachedEnd);

        if (reachedEnd) {
          isPlayingRef.current = false;
          syncCompositorAnimations(nextTime, nextIdx, false, false);
          setIsPlaying(false);
          setIsEnded(true);
          setHudVisible(true);
          audioRef.current?.pause();
          stopClock();
          return;
        }

        rafRef.current = requestAnimationFrame(step);
      };

      rafRef.current = requestAnimationFrame(step);
    },
    [pausePlayback, stopClock, timeline, syncCompositorAnimations, syncHudFrame, diagEnabled],
  );

  // Opt-in local Safari diagnostic observer (active ONLY when ?cinemaDiag=1)
  useEffect(() => {
    if (!diagEnabled) return;
    diagStartPerfRef.current = performance.now();
    let po: PerformanceObserver | null = null;
    if (typeof PerformanceObserver === 'function') {
      try {
        po = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.duration >= 50) {
              diagLongTasksRef.current.push({
                atMs: Math.round(entry.startTime - diagStartPerfRef.current),
                durMs: Math.round(entry.duration),
                sceneIndex: prevSceneIdxRef.current,
              });
              if (diagLongTasksRef.current.length > 100) diagLongTasksRef.current.shift();
            }
          }
        });
        po.observe({ type: 'longtask', buffered: false });
      } catch {
        po = null;
      }
    }
    return () => {
      po?.disconnect();
    };
  }, [diagEnabled]);

  const buildCinemaDiagPayload = useCallback(() => {
    return {
      capturedAt: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      viewport:
        typeof window !== 'undefined'
          ? { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }
          : null,
      cinemaMaxTier,
      cinemaPreloadWindow,
      eventSlug: event.slug,
      theme: timeline.theme,
      totalDurationMs: timeline.totalDurationMs,
      sceneCount: timeline.scenes.length,
      audio: audioRef.current?.getDiagnostics() ?? null,
      longTasks: [...diagLongTasksRef.current],
      clockSamples: [...diagSamplesRef.current],
    };
  }, [cinemaMaxTier, cinemaPreloadWindow, event.slug, timeline.theme, timeline.totalDurationMs, timeline.scenes.length]);

  const startPlayback = useCallback(
    async (fromMs?: number) => {
      if (!mountedRef.current) return;

      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
        prepareAbortRef.current = null;
      }
      stopClock();
      isPlayingRef.current = false;

      const epoch = ++playbackEpochRef.current;
      const abortCtrl = new AbortController();
      prepareAbortRef.current = abortCtrl;

      const targetMs =
        fromMs !== undefined
          ? Math.max(0, Math.min(timeline.totalDurationMs, fromMs))
          : timeMsRef.current >= timeline.totalDurationMs - 80
            ? 0
            : timeMsRef.current;

      setStarted(true);
      setIsEnded(false);
      timeMsRef.current = targetMs;
      const idx = findSceneIndexAtTime(timeline.scenes, targetMs);
      const sc = timeline.scenes[idx];
      const sp = sc ? Math.max(0, Math.min(1, (targetMs - sc.startMs) / Math.max(1, sc.durationMs))) : 0;
      setSceneIndex(idx);
      setSceneInitialProgress(sp);
      syncCompositorAnimations(targetMs, idx, false, false);
      syncHudFrame(targetMs, performance.now(), true);

      // Act 0: Brief, skippable House-Lights Dimming ritual when beginning from the top
      if (targetMs === 0 && !reduced) {
        setRitualDimming(true);
        if (dimmingTimerRef.current !== null) window.clearTimeout(dimmingTimerRef.current);
        dimmingTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) {
            setRitualDimming(false);
          }
          dimmingTimerRef.current = null;
        }, 920);
      } else {
        dismissDimming();
      }

      // Enforce hidden-page pause policy even before entering preload
      if (typeof document !== 'undefined' && document.hidden) {
        prepareAbortRef.current = null;
        setIsPreparing(false);
        setIsPlaying(false);
        audioRef.current?.pause();
        return;
      }

      setIsPreparing(true);
      const completed = await preloaderRef.current?.waitForInitialScenes(
        timeline.scenes,
        idx,
        isCompact,
        1400,
        abortCtrl.signal,
        cinemaMaxTier,
      );

      if (prepareAbortRef.current === abortCtrl) {
        prepareAbortRef.current = null;
      }

      // Lifecycle invariant: exited, cancelled, unmounted, or superseded instances
      // MUST NEVER start playback clocks, audio, or ambient sources from stale awaits.
      if (
        !mountedRef.current ||
        !completed ||
        abortCtrl.signal.aborted ||
        playbackEpochRef.current !== epoch
      ) {
        return;
      }

      setIsPreparing(false);

      // Respect hidden-tab pause policy if document became hidden during preload
      if (typeof document !== 'undefined' && document.hidden) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        audioRef.current?.pause();
        return;
      }

      // Respect any manual seek that occurred while scenes were preparing
      const resumeMs = Math.max(0, Math.min(timeline.totalDurationMs, timeMsRef.current));
      if (resumeMs >= timeline.totalDurationMs) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        setIsEnded(true);
        setHudVisible(true);
        audioRef.current?.pause();
        return;
      }

      isPlayingRef.current = true;
      setIsPlaying(true);
      const remaining = Math.max(0, timeline.totalDurationMs - resumeMs);
      void audioRef.current?.playAt(resumeMs, remaining);
      startClockLoop(epoch);
      scheduleHudHide();
    },
    [
      timeline,
      isCompact,
      cinemaMaxTier,
      stopClock,
      startClockLoop,
      scheduleHudHide,
      reduced,
      dismissDimming,
      syncCompositorAnimations,
      syncHudFrame,
    ],
  );

  const autoStartConsumedRef = useRef(false);
  useEffect(() => {
    if (autoStart && !autoStartConsumedRef.current) {
      autoStartConsumedRef.current = true;
      void startPlayback(0);
    }
  }, [autoStart, startPlayback]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && (isPlayingRef.current || prepareAbortRef.current !== null)) {
        pausePlayback();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [pausePlayback]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const seekTo = useCallback(
    (targetMs: number) => {
      dismissDimming();
      manualNavRef.current = true;
      const clamped = Math.max(0, Math.min(timeline.totalDurationMs, Math.round(targetMs)));
      timeMsRef.current = clamped;
      const idx = findSceneIndexAtTime(timeline.scenes, clamped);
      const sc = timeline.scenes[idx];
      const sp = sc ? Math.max(0, Math.min(1, (clamped - sc.startMs) / Math.max(1, sc.durationMs))) : 0;
      setSceneIndex(idx);
      setSceneInitialProgress(sp);
      syncCompositorAnimations(clamped, idx, isPlayingRef.current, false);
      syncHudFrame(clamped, performance.now(), true);
      const endedNow = clamped >= timeline.totalDurationMs;
      setIsEnded(endedNow);
      if (endedNow && (isPlayingRef.current || prepareAbortRef.current !== null)) {
        pausePlayback();
      }
      const remaining = Math.max(0, timeline.totalDurationMs - clamped);
      audioRef.current?.seekTo(clamped, remaining);
      revealHud();
    },
    [timeline, pausePlayback, revealHud, dismissDimming, syncCompositorAnimations, syncHudFrame],
  );

  const togglePlay = useCallback(() => {
    dismissDimming();
    if (isPlayingRef.current || prepareAbortRef.current !== null) {
      pausePlayback();
    } else {
      void startPlayback();
    }
  }, [pausePlayback, startPlayback, dismissDimming]);

  const jumpScene = useCallback(
    (delta: -1 | 1) => {
      const targetIdx = Math.max(0, Math.min(timeline.scenes.length - 1, sceneIndex + delta));
      const targetScene = timeline.scenes[targetIdx];
      if (!targetScene) return;
      seekTo(targetScene.startMs);
    },
    [timeline.scenes, sceneIndex, seekTo],
  );

  const handleToggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    const remaining = Math.max(0, timeline.totalDurationMs - timeMsRef.current);
    audioRef.current?.setMuted(next, timeMsRef.current, remaining);
    if (!next && audioStatus === 'blocked' && isPlayingRef.current) {
      void audioRef.current?.playAt(timeMsRef.current, remaining);
    }
    revealHud();
  }, [muted, timeline.totalDurationMs, audioStatus, revealHud]);

  const handleVolumeChange = useCallback(
    (val: number) => {
      const clamped = Math.max(0, Math.min(1, val));
      setVolume(clamped);
      if (clamped === 0) setMuted(true);
      else if (muted) setMuted(false);
      const remaining = Math.max(0, timeline.totalDurationMs - timeMsRef.current);
      audioRef.current?.setVolume(clamped, timeMsRef.current, remaining);
      revealHud();
    },
    [muted, timeline.totalDurationMs, revealHud],
  );

  const handleToggleFullscreen = useCallback(async () => {
    if (!supportsFullscreen) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
      }
    } catch {
      // Graceful in-page fallback
    }
    revealHud();
  }, [supportsFullscreen, revealHud]);

  const handleExit = useCallback(() => {
    mountedRef.current = false;
    dismissDimming();
    pausePlayback();
    ambientEngine.clearSource('cinema-playback');
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onExit();
  }, [pausePlayback, onExit, dismissDimming]);

  const handleImageError = useCallback((assetId: string) => {
    setFailedAssets((prev) => {
      if (prev.has(assetId)) return prev;
      const next = new Set(prev);
      next.add(assetId);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (!document.fullscreenElement) {
          e.preventDefault();
          handleExit();
        }
        return;
      }

      revealHud();

      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpScene(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        jumpScene(1);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleMute();
      } else if ((e.key === 'f' || e.key === 'F') && supportsFullscreen) {
        e.preventDefault();
        void handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleExit,
    revealHud,
    togglePlay,
    jumpScene,
    handleToggleMute,
    supportsFullscreen,
    handleToggleFullscreen,
  ]);

  const handleReplay = useCallback(() => {
    void startPlayback(0);
  }, [startPlayback]);

  const handleBackToListClick = useCallback(() => {
    mountedRef.current = false;
    dismissDimming();
    pausePlayback();
    ambientEngine.clearSource('cinema-playback');
    onBackToList();
  }, [dismissDimming, pausePlayback, onBackToList]);

  const handleOpenDetailClick = useCallback(() => {
    mountedRef.current = false;
    dismissDimming();
    pausePlayback();
    ambientEngine.clearSource('cinema-playback');
    onOpenDetail();
  }, [dismissDimming, pausePlayback, onOpenDetail]);

  const activeScene = timeline.scenes[sceneIndex] ?? timeline.scenes[0];
  const controlsAreHidden = !hudVisible && isPlaying && !isEnded && started;
  const activeThemeSpec = CINEMA_THEMES[timeline.theme];

  return (
    <div
      ref={rootRef}
      className={`cinema-player ${controlsAreHidden ? 'is-hud-hidden' : ''} ${
        isEnded ? 'is-ended' : ''
      }`}
      data-cinema-theme={timeline.theme}
      data-cinema-act={activeScene?.act ?? 'opening'}
      data-cinema-shot={activeScene?.shotType ?? 'establishing'}
      data-cinema-playing={isPlaying ? 'true' : 'false'}
      data-testid="cinema-player"
      onPointerMove={revealHud}
      onPointerDown={revealHud}
    >
      <div
        className="cinema-stage"
        onClick={(e) => {
          const t = e.target as HTMLElement;
          if (t.closest('button') || t.closest('input')) return;
          if (!started) {
            void startPlayback(0);
          } else if (!isEnded) {
            togglePlay();
          }
        }}
      >
        {prevSceneSnap && (
          <div
            ref={prevLayerRef}
            className="cinema-stage__layer cinema-stage__layer--prev"
            aria-hidden="true"
          >
            <CinemaSceneView
              scene={prevSceneSnap.scene}
              theme={timeline.theme}
              event={event}
              initialProgress={prevSceneSnap.progress}
              isCompact={isCompact}
              cinemaMaxTier={cinemaMaxTier}
              reduced={reduced}
              failedAssets={failedAssets}
              onImageError={handleImageError}
            />
          </div>
        )}

        {activeScene && (
          <div ref={currLayerRef} className="cinema-stage__layer cinema-stage__layer--curr">
            <CinemaSceneView
              scene={activeScene}
              theme={timeline.theme}
              event={event}
              initialProgress={sceneInitialProgress}
              isCompact={isCompact}
              cinemaMaxTier={cinemaMaxTier}
              reduced={reduced}
              failedAssets={failedAssets}
              trackTitle={timeline.track?.title ?? null}
              onImageError={handleImageError}
              onMotionImgRef={handleMotionImgRef}
              onReplay={handleReplay}
              onBackToList={handleBackToListClick}
              onOpenDetail={handleOpenDetailClick}
              isEnded={isEnded}
            />
          </div>
        )}

        {ritualDimming && (
          <div
            className="cinema-dimming-veil"
            data-testid="cinema-dimming-veil"
            role="status"
            aria-live="polite"
            onClick={(e) => {
              e.stopPropagation();
              dismissDimming();
            }}
          >
            <p className="cinema-dimming-veil__eyebrow">LIGHTS DIMMING · 放映厅熄灯</p>
            <p className="cinema-dimming-veil__title">{timeline.filmTitle}</p>
            <p className="cinema-dimming-veil__meta">
              {activeThemeSpec.nameZh} ·{' '}
              {timeline.track ? timeline.track.title : '无声放映'}
            </p>
          </div>
        )}

        {!started && (
          <div className="cinema-curtain" data-testid="cinema-start-curtain">
            <button
              type="button"
              className="cinema-curtain__play"
              data-testid="cinema-curtain-play-btn"
              onClick={() => void startPlayback(0)}
            >
              <Play size={24} fill="currentColor" strokeWidth={0} />
              <span>开始放映 · {formatCinemaDuration(timeline.totalDurationMs)}</span>
            </button>
            <p className="cinema-curtain__hint">
              {timeline.track
                ? `${activeThemeSpec.nameZh} · ${timeline.track.title}`
                : `${activeThemeSpec.nameZh} · 无声放映`}
            </p>
          </div>
        )}

        {isPreparing && (
          <div className="cinema-buffering" role="status" aria-live="polite">
            正在准备影像画面…
          </div>
        )}
      </div>

      {/* Top HUD */}
      <header
        className={`cinema-hud-top ${controlsAreHidden ? 'is-hidden' : ''}`}
        aria-hidden={controlsAreHidden || undefined}
        inert={controlsAreHidden || undefined}
      >
        <div className="cinema-hud-top__left">
          <button
            type="button"
            className="cinema-pill-btn glass"
            data-testid="cinema-exit-btn"
            onClick={handleExit}
          >
            <ArrowLeft size={15} strokeWidth={1.85} />
            <span>{exitLabel}</span>
          </button>

          <div className="cinema-title-group">
            <span className="cinema-title-group__name">{timeline.filmTitle}</span>
            <span className="cinema-title-group__meta">
              {activeThemeSpec.nameZh} · {shotLabelZh(activeScene?.shotType ?? 'establishing')} (
              {sceneIndex + 1}/{timeline.scenes.length})
            </span>
          </div>
        </div>

        <div className="cinema-hud-top__right">
          {audioStatus === 'blocked' && timeline.track && (
            <button
              type="button"
              className="cinema-pill-btn cinema-pill-btn--accent glass"
              data-testid="cinema-unlock-audio-btn"
              onClick={() => {
                const rem = Math.max(0, timeline.totalDurationMs - timeMsRef.current);
                void audioRef.current?.playAt(timeMsRef.current, rem);
              }}
            >
              <Music2 size={14} />
              <span>开启配乐</span>
            </button>
          )}

          {audioNotice && audioStatus === 'error' && (
            <span className="cinema-audio-notice glass" role="status">
              {audioNotice}
            </span>
          )}

          {onThemePreviewChange && (
            <div className="cinema-theme-switch glass" role="group" aria-label="切换电影风格">
              {CINEMA_THEME_LIST.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`cinema-theme-switch__btn ${timeline.theme === t.id ? 'is-active' : ''}`}
                  aria-pressed={timeline.theme === t.id}
                  data-cinema-theme-btn={t.id}
                  onClick={() => {
                    onThemePreviewChange(t.id);
                    revealHud();
                  }}
                >
                  {t.nameZh}
                </button>
              ))}
            </div>
          )}

          {canCurate && onOpenCuration && (
            <button
              type="button"
              className="cinema-pill-btn glass"
              data-testid="cinema-curate-btn"
              onClick={() => {
                pausePlayback();
                onOpenCuration();
              }}
            >
              <SlidersHorizontal size={14} strokeWidth={1.85} />
              <span>策划</span>
            </button>
          )}
        </div>
      </header>

      {/* Bottom Transport HUD */}
      <footer
        className={`cinema-hud-bottom ${controlsAreHidden ? 'is-hidden' : ''}`}
        aria-hidden={controlsAreHidden || undefined}
        inert={controlsAreHidden || undefined}
      >
        <div
          className="cinema-progress-wrap"
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
            );
            setHoverTimeMs(Math.round(ratio * timeline.totalDurationMs));
          }}
          onPointerLeave={() => setHoverTimeMs(null)}
        >
          {hoverTimeMs !== null && (
            <span
              className="cinema-progress-tooltip"
              style={{
                left: `${Math.max(4, Math.min(96, (hoverTimeMs / Math.max(1, timeline.totalDurationMs)) * 100))}%`,
              }}
            >
              {formatCinemaDuration(hoverTimeMs)}
            </span>
          )}

          <div className="cinema-progress-track" aria-hidden="true">
            <div ref={progressFillRef} className="cinema-progress-fill" />
            {timeline.scenes.slice(1).map((sc) => (
              <span
                key={sc.id}
                className={`cinema-progress-tick ${sc.shotType === 'hero' ? 'is-highlight' : ''} ${
                  sc.act === 'chapter' ? 'is-chapter' : ''
                }`}
                style={{ left: `${(sc.startMs / Math.max(1, timeline.totalDurationMs)) * 100}%` }}
              />
            ))}
          </div>

          <input
            ref={seekInputRef}
            type="range"
            className="cinema-progress-input"
            aria-label="影片播放进度"
            data-testid="cinema-seek-slider"
            min={0}
            max={Math.max(1, timeline.totalDurationMs)}
            step={100}
            defaultValue={0}
            onChange={(e) => seekTo(Number(e.target.value))}
          />
        </div>

        <div className="cinema-controls-row">
          <div className="cinema-controls-left">
            <button
              type="button"
              className="cinema-icon-btn"
              aria-label="上一镜头"
              title="上一镜头 (←)"
              data-testid="cinema-prev-btn"
              disabled={sceneIndex === 0}
              onClick={() => jumpScene(-1)}
            >
              <ChevronLeft size={19} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              className="cinema-play-btn"
              aria-label={isPlaying ? '暂停播放' : isEnded ? '重播影片' : '播放影片'}
              title="播放 / 暂停 (Space)"
              data-testid="cinema-play-pause-btn"
              onClick={togglePlay}
            >
              {isPlaying ? (
                <Pause size={18} fill="currentColor" strokeWidth={0} />
              ) : isEnded ? (
                <RotateCcw size={17} strokeWidth={2} />
              ) : (
                <Play size={18} fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />
              )}
            </button>

            <button
              type="button"
              className="cinema-icon-btn"
              aria-label="下一镜头"
              title="下一镜头 (→)"
              data-testid="cinema-next-btn"
              disabled={sceneIndex >= timeline.scenes.length - 1}
              onClick={() => jumpScene(1)}
            >
              <ChevronRight size={19} strokeWidth={1.9} />
            </button>

            <div className="cinema-timecode" data-testid="cinema-timecode">
              <span ref={timecodeElapsedRef}>{formatCinemaDuration(0)}</span>
              <span className="cinema-timecode__sep">/</span>
              <span>{formatCinemaDuration(timeline.totalDurationMs)}</span>
            </div>
          </div>

          <div className="cinema-controls-center">
            {timeline.track ? (
              <span className="cinema-track-badge" title={timeline.track.license}>
                <Music2 size={13} strokeWidth={1.8} />
                <span>{timeline.track.title}</span>
                {timeline.beatSyncMode === 'analyzed_audio' && (
                  <span className="cinema-track-badge__tag">实测音频节拍</span>
                )}
                {timeline.beatSyncMode === 'preset_markers' && (
                  <span className="cinema-track-badge__tag">节拍标记对齐</span>
                )}
              </span>
            ) : (
              <span className="cinema-track-badge is-silent">无声放映</span>
            )}
          </div>

          <div className="cinema-controls-right">
            <div className="cinema-volume">
              <button
                type="button"
                className="cinema-icon-btn"
                aria-label={muted ? '取消静音' : '静音'}
                title="静音切换 (M)"
                data-testid="cinema-mute-btn"
                disabled={!timeline.track}
                onClick={handleToggleMute}
              >
                {muted || volume === 0 || !timeline.track ? (
                  <VolumeX size={17} strokeWidth={1.85} />
                ) : (
                  <Volume2 size={17} strokeWidth={1.85} />
                )}
              </button>
              <input
                type="range"
                className="cinema-volume__slider"
                aria-label="背景音乐音量"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                disabled={!timeline.track}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
              />
            </div>

            {supportsFullscreen && (
              <button
                type="button"
                className="cinema-icon-btn"
                aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
                title="全屏切换 (F)"
                data-testid="cinema-fullscreen-btn"
                onClick={() => void handleToggleFullscreen()}
              >
                {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
            )}
          </div>
        </div>
      </footer>

      {diagEnabled && (
        <div
          data-testid="cinema-diag-bar"
          style={{
            position: 'fixed',
            left: '12px',
            bottom: '92px',
            zIndex: 120,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            padding: '6px 10px',
            borderRadius: '10px',
            background: 'rgba(10, 12, 18, 0.86)',
            border: '1px solid rgba(255, 255, 255, 0.22)',
            color: '#eef2ff',
            fontSize: '12px',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          <span>DIAG: {diagSummaryText || 'waiting…'}</span>
          <button
            type="button"
            style={{
              padding: '3px 8px',
              borderRadius: '6px',
              border: '1px solid rgba(255,255,255,0.28)',
              background: 'rgba(255,255,255,0.1)',
              color: '#fff',
              cursor: 'pointer',
            }}
            onClick={() => {
              const json = JSON.stringify(buildCinemaDiagPayload(), null, 2);
              navigator.clipboard?.writeText(json).then(
                () => setDiagCopyNotice('已复制'),
                () => setDiagCopyNotice('请用导出'),
              );
            }}
          >
            复制日志
          </button>
          <button
            type="button"
            style={{
              padding: '3px 8px',
              borderRadius: '6px',
              border: '1px solid rgba(255,255,255,0.28)',
              background: 'rgba(255,255,255,0.1)',
              color: '#fff',
              cursor: 'pointer',
            }}
            onClick={() => {
              const json = JSON.stringify(buildCinemaDiagPayload(), null, 2);
              const blob = new Blob([json], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `moments-cinema-diag-${Date.now()}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              setDiagCopyNotice('已导出');
            }}
          >
            导出 JSON
          </button>
          {diagCopyNotice && <span>{diagCopyNotice}</span>}
        </div>
      )}
    </div>
  );
}
