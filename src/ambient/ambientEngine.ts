/**
 * MOMENTS. 此刻 — Unified Ambient Visual Engine & Focus Priority Manager (Phase 08.5.2)
 *
 * Single source of truth for full-site atmospheric lighting:
 * - Priority stack prevents competing components from fighting over global ambient control
 * - Stabilized hover channel prevents rapid background strobing across photo walls
 * - Automatic route-change cleanup eliminates stale light leakage between pages
 * - Per-scene art-direction profiles calibrate Home, Explore, Timeline, Places, Memories,
 *   Cinema playback, Memory Detail, and Studio
 * - Distinguishes live in-place parameter updates (slider drag) from double-buffered content
 *   crossfades (photo / event / route change)
 * - 3-tier performance adaptation (High Fidelity / Balanced / Reduced) + prefers-reduced-motion
 *   + hidden-tab pause
 */

import { useSyncExternalStore } from 'react';
import {
  AMBIENT_PRESETS,
  clampAmbientParams,
  DEFAULT_AMBIENT_PALETTE,
  DEFAULT_AMBIENT_SETTINGS,
  resolveAmbientPalette,
  tuneAmbientRgb,
  type AmbientAssetLike,
  type AmbientEffectiveTier,
  type AmbientParams,
  type AmbientPerformancePreference,
  type AmbientPresetId,
  type AmbientSettings,
  type ResolvedAmbientPalette,
} from '../../shared/ambient';
import type { CinemaThemeId } from '../../shared/types';
import {
  qualityPrefToAmbientPref,
  renderQualityEngine,
} from '../quality/renderQuality';
import { ui } from '../state/ui';

export type AmbientSourceLayer =
  | 'scene-default'
  | 'page-primary'
  | 'hover-preview'
  | 'explicit-select'
  | 'viewer-overlay'
  | 'cinema-playback';

export const SOURCE_LAYER_PRIORITY: Record<AmbientSourceLayer, number> = {
  'scene-default': 10,
  'page-primary': 20,
  'hover-preview': 30,
  'explicit-select': 40,
  'viewer-overlay': 50,
  'cinema-playback': 60,
};

export type AmbientSceneId =
  | 'home'
  | 'explore-curated'
  | 'explore-wall'
  | 'explore-spatial'
  | 'explore-lightbox'
  | 'timeline-overview'
  | 'timeline-orbit'
  | 'timeline-event'
  | 'places'
  | 'memories-screening'
  | 'cinema-play'
  | 'memory-detail'
  | 'studio';

export interface AmbientSceneProfile {
  id: AmbientSceneId;
  label: string;
  fieldScale: number;
  haloScale: number;
  washScale: number;
  vignetteTop: number;
  vignetteBottom: number;
  hoverStabilizeMs: number;
  allowGlassTint: boolean;
}

export const AMBIENT_SCENE_PROFILES: Record<AmbientSceneId, AmbientSceneProfile> = {
  home: {
    id: 'home',
    label: '首页 · 记忆序章',
    fieldScale: 0.94,
    haloScale: 0.88,
    washScale: 0.72,
    vignetteTop: 0.22,
    vignetteBottom: 0.44,
    hoverStabilizeMs: 120,
    allowGlassTint: true,
  },
  'explore-curated': {
    id: 'explore-curated',
    label: '探索 · 精选展厅',
    fieldScale: 1.04,
    haloScale: 1.0,
    washScale: 0.86,
    vignetteTop: 0.2,
    vignetteBottom: 0.42,
    hoverStabilizeMs: 120,
    allowGlassTint: true,
  },
  'explore-wall': {
    id: 'explore-wall',
    label: '探索 · 全部作品画墙',
    fieldScale: 0.78,
    haloScale: 0.55,
    washScale: 0.45,
    vignetteTop: 0.24,
    vignetteBottom: 0.46,
    hoverStabilizeMs: 240,
    allowGlassTint: true,
  },
  'explore-spatial': {
    id: 'explore-spatial',
    label: '探索 · 3D 记忆空间',
    fieldScale: 0.92,
    haloScale: 0.72,
    washScale: 0.62,
    vignetteTop: 0.24,
    vignetteBottom: 0.5,
    hoverStabilizeMs: 140,
    allowGlassTint: true,
  },
  'explore-lightbox': {
    id: 'explore-lightbox',
    label: '沉浸观展查看器',
    fieldScale: 1.12,
    haloScale: 1.2,
    washScale: 0.9,
    vignetteTop: 0.3,
    vignetteBottom: 0.48,
    hoverStabilizeMs: 80,
    allowGlassTint: true,
  },
  'timeline-overview': {
    id: 'timeline-overview',
    label: '时光 · 人生全貌',
    fieldScale: 0.86,
    haloScale: 0.72,
    washScale: 0.65,
    vignetteTop: 0.22,
    vignetteBottom: 0.46,
    hoverStabilizeMs: 200,
    allowGlassTint: true,
  },
  'timeline-orbit': {
    id: 'timeline-orbit',
    label: '时光 · 年度轨道',
    fieldScale: 0.96,
    haloScale: 0.84,
    washScale: 0.72,
    vignetteTop: 0.22,
    vignetteBottom: 0.46,
    hoverStabilizeMs: 150,
    allowGlassTint: true,
  },
  'timeline-event': {
    id: 'timeline-event',
    label: '时光 · 事件长卷',
    fieldScale: 1.06,
    haloScale: 1.08,
    washScale: 0.86,
    vignetteTop: 0.2,
    vignetteBottom: 0.45,
    hoverStabilizeMs: 110,
    allowGlassTint: true,
  },
  places: {
    id: 'places',
    label: '足迹 · 三维地球',
    fieldScale: 0.42,
    haloScale: 0.32,
    washScale: 0,
    vignetteTop: 0.36,
    vignetteBottom: 0.56,
    hoverStabilizeMs: 160,
    allowGlassTint: true,
  },
  'memories-screening': {
    id: 'memories-screening',
    label: '回忆 · 私人放映厅',
    fieldScale: 0.76,
    haloScale: 0.74,
    washScale: 0.42,
    vignetteTop: 0.26,
    vignetteBottom: 0.52,
    hoverStabilizeMs: 140,
    allowGlassTint: true,
  },
  'cinema-play': {
    id: 'cinema-play',
    label: '回忆 · 电影放映',
    fieldScale: 0.44,
    haloScale: 0.35,
    washScale: 0,
    vignetteTop: 0.38,
    vignetteBottom: 0.58,
    hoverStabilizeMs: 0,
    allowGlassTint: false,
  },
  'memory-detail': {
    id: 'memory-detail',
    label: '记忆详情',
    fieldScale: 0.92,
    haloScale: 0.88,
    washScale: 0.7,
    vignetteTop: 0.22,
    vignetteBottom: 0.48,
    hoverStabilizeMs: 140,
    allowGlassTint: true,
  },
  studio: {
    id: 'studio',
    label: 'MOMENTS Studio · 档案工作台',
    fieldScale: 0.08,
    haloScale: 0,
    washScale: 0,
    vignetteTop: 0.4,
    vignetteBottom: 0.52,
    hoverStabilizeMs: 250,
    allowGlassTint: false,
  },
};

export interface AmbientSourceEntry {
  layer: AmbientSourceLayer;
  sourceId: string;
  asset: AmbientAssetLike | null;
  palette: ResolvedAmbientPalette;
  ambientSrc: string;
  topLuma: number;
  label?: string;
  cinemaTheme?: CinemaThemeId | null;
  routeKey: string;
}

export interface AmbientEngineSnapshot {
  settings: AmbientSettings;
  effectiveTier: AmbientEffectiveTier;
  reducedMotion: boolean;
  pageHidden: boolean;
  scene: AmbientSceneProfile;
  /** Dynamic per-phase intensity multiplier (e.g. Home 5-phase scroll narrative) */
  dynamicScale: number;
  activeLayer: AmbientSourceLayer | 'default';
  activeSourceId: string;
  activeLabel: string;
  palette: ResolvedAmbientPalette;
  ambientSrc: string;
  topLuma: number;
  cinemaTheme: CinemaThemeId | null;
  /** Monotonic revision incremented ONLY on content/source/preset switches (triggers dual-buffer crossfade) */
  contentRevision: number;
  /** Monotonic revision incremented on live slider/param updates (triggers in-place repaint without ping-pong) */
  paramRevision: number;
}

const STORAGE_KEY = 'moments.ambient.v1';

const TEST_TRANSITION_SAMPLES: Array<{
  id: string;
  label: string;
  asset: AmbientAssetLike;
}> = [
  {
    id: '__ambient-test-warm__',
    label: '黄昏暖金测试光场',
    asset: {
      id: '__ambient-test-warm__',
      ambient: [76, 44, 28],
      glow: [242, 186, 122],
      topLuma: 0.36,
      ambientPalette: {
        primary: [76, 44, 28],
        secondary: [44, 52, 84],
        highlight: [244, 190, 126],
        shadow: [20, 13, 12],
        warmth: 'warm',
      },
    },
  },
  {
    id: '__ambient-test-cool__',
    label: '深海夜色测试光场',
    asset: {
      id: '__ambient-test-cool__',
      ambient: [24, 48, 76],
      glow: [122, 192, 240],
      topLuma: 0.28,
      ambientPalette: {
        primary: [24, 48, 76],
        secondary: [68, 44, 66],
        highlight: [130, 198, 244],
        shadow: [10, 15, 24],
        warmth: 'cool',
      },
    },
  },
  {
    id: '__ambient-test-nature__',
    label: '山野清岚测试光场',
    asset: {
      id: '__ambient-test-nature__',
      ambient: [28, 62, 52],
      glow: [164, 214, 178],
      topLuma: 0.42,
      ambientPalette: {
        primary: [28, 62, 52],
        secondary: [46, 72, 92],
        highlight: [176, 222, 188],
        shadow: [11, 18, 16],
        warmth: 'cool',
      },
    },
  },
];

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function detectAutoPerformanceTier(reducedMotion: boolean): AmbientEffectiveTier {
  if (reducedMotion) return 'reduced';
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'high';
  const cores = navigator.hardwareConcurrency ?? 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  const isNarrow = shortSide <= 768;
  if (cores <= 2 || (mem !== undefined && mem <= 2)) return 'reduced';
  if (cores <= 4 || (mem !== undefined && mem <= 4) || isNarrow) return 'balanced';
  return 'high';
}

export function resolveEffectiveTier(
  pref: AmbientPerformancePreference,
  reducedMotion: boolean,
): AmbientEffectiveTier {
  if (reducedMotion) return 'reduced';
  if (pref === 'auto') return detectAutoPerformanceTier(false);
  return pref;
}

function loadStoredSettings(): AmbientSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_AMBIENT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AMBIENT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AmbientSettings>;
    const enabled = typeof parsed.enabled === 'boolean' ? parsed.enabled : true;
    const preset: AmbientPresetId =
      parsed.preset === 'subtle' ||
      parsed.preset === 'balanced' ||
      parsed.preset === 'immersive' ||
      parsed.preset === 'custom'
        ? parsed.preset
        : 'balanced';
    const performance: AmbientPerformancePreference =
      parsed.performance === 'auto' ||
      parsed.performance === 'high' ||
      parsed.performance === 'balanced' ||
      parsed.performance === 'reduced'
        ? parsed.performance
        : 'auto';
    const params =
      preset !== 'custom'
        ? {
            ambientStrength: AMBIENT_PRESETS[preset].ambientStrength,
            haloStrength: AMBIENT_PRESETS[preset].haloStrength,
            spread: AMBIENT_PRESETS[preset].spread,
            saturation: AMBIENT_PRESETS[preset].saturation,
            transitionMs: AMBIENT_PRESETS[preset].transitionMs,
          }
        : clampAmbientParams(parsed.params ?? {});
    return { enabled, preset, params, performance };
  } catch {
    return { ...DEFAULT_AMBIENT_SETTINGS };
  }
}

function saveStoredSettings(settings: AmbientSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-browsing errors safely
  }
}

export function sceneIdForPath(pathname: string): AmbientSceneId {
  if (pathname === '/' || pathname === '') return 'home';
  if (pathname.startsWith('/explore')) return 'explore-curated';
  if (pathname.startsWith('/timeline')) return 'timeline-overview';
  if (pathname.startsWith('/places')) return 'places';
  if (pathname.startsWith('/memories/play/')) return 'cinema-play';
  if (pathname.startsWith('/memories')) return 'memories-screening';
  if (pathname.startsWith('/memory/')) return 'memory-detail';
  if (pathname.startsWith('/studio')) return 'studio';
  return 'home';
}

type Listener = () => void;

class AmbientVisualEngine {
  private settings: AmbientSettings;
  private reducedMotion: boolean;
  private pageHidden = false;
  private currentRoute = '/';
  private sceneId: AmbientSceneId = 'home';
  private dynamicScale = 1;
  private sources = new Map<AmbientSourceLayer, AmbientSourceEntry>();
  private hoverTimer: number | null = null;
  private testTransitionTimer: number | null = null;
  private testTransitionIdx = 0;
  private contentRevision = 1;
  private paramRevision = 1;
  private listeners = new Set<Listener>();
  private snapshot: AmbientEngineSnapshot;
  private envBound = false;

  constructor() {
    this.settings = loadStoredSettings();
    // Synchronize initial performance preference from unified RenderQualityEngine (single source of truth)
    const unifiedPref = qualityPrefToAmbientPref(renderQualityEngine.getSnapshot().preference);
    if (this.settings.performance !== unifiedPref) {
      this.settings = { ...this.settings, performance: unifiedPref };
    }
    this.reducedMotion = readReducedMotion();
    this.pageHidden = typeof document !== 'undefined' ? document.hidden : false;
    this.snapshot = this.buildSnapshot();
    this.syncRootCssVars(this.snapshot);
    this.bindEnvironmentListeners();
    renderQualityEngine.subscribe(() => {
      const nextPerf = qualityPrefToAmbientPref(renderQualityEngine.getSnapshot().preference);
      if (this.settings.performance !== nextPerf) {
        this.settings = { ...this.settings, performance: nextPerf };
        saveStoredSettings(this.settings);
      }
      this.emit('param');
    });
  }

  private bindEnvironmentListeners() {
    if (this.envBound || typeof window === 'undefined') return;
    this.envBound = true;

    if (window.matchMedia) {
      const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onMotionChange = (e: MediaQueryListEvent) => {
        this.reducedMotion = e.matches;
        this.emit('param');
      };
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onMotionChange);
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.pageHidden = document.hidden;
        if (typeof document !== 'undefined') {
          document.documentElement.dataset.ambientPaused = this.pageHidden ? 'true' : 'false';
        }
        this.emit('param');
      });
    }

    // Cross-tab ambient preference sync (Phase 08.5.3 Track G)
    window.addEventListener('storage', (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      this.settings = loadStoredSettings();
      this.emit('param');
    });
  }

  private pickActiveEntry(): AmbientSourceEntry | null {
    let winner: AmbientSourceEntry | null = null;
    let bestPriority = -1;
    for (const entry of this.sources.values()) {
      const p = SOURCE_LAYER_PRIORITY[entry.layer];
      if (p > bestPriority) {
        bestPriority = p;
        winner = entry;
      }
    }
    return winner;
  }

  private buildSnapshot(): AmbientEngineSnapshot {
    const effectiveTier = resolveEffectiveTier(this.settings.performance, this.reducedMotion);
    const scene = AMBIENT_SCENE_PROFILES[this.sceneId];
    const winner = this.pickActiveEntry();
    const palette = winner?.palette ?? DEFAULT_AMBIENT_PALETTE;
    const ambientSrc = winner?.ambientSrc ?? '';
    const topLuma = winner?.topLuma ?? 0.32;

    return {
      settings: {
        ...this.settings,
        params: { ...this.settings.params },
      },
      effectiveTier,
      reducedMotion: this.reducedMotion,
      pageHidden: this.pageHidden,
      scene,
      dynamicScale: this.dynamicScale,
      activeLayer: winner?.layer ?? 'default',
      activeSourceId: winner?.sourceId ?? 'default',
      activeLabel: winner?.label ?? scene.label,
      palette,
      ambientSrc,
      topLuma,
      cinemaTheme: winner?.cinemaTheme ?? null,
      contentRevision: this.contentRevision,
      paramRevision: this.paramRevision,
    };
  }

  private syncRootCssVars(snap: AmbientEngineSnapshot) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const { settings, effectiveTier, scene, palette, dynamicScale } = snap;
    const enabled = settings.enabled;
    const params = settings.params;
    const sat = params.saturation;

    const richTuned = tuneAmbientRgb(palette.primaryRich, sat, 14, 0.62);
    const secTuned = tuneAmbientRgb(palette.secondary, sat, 10, 0.56);
    const hiTuned = tuneAmbientRgb(palette.highlight, Math.min(1.5, sat), 6, 0.72);
    const [pr, pg, pb] = palette.primary;
    const [dr, dg, db] = palette.shadow;

    // Legacy CSS custom properties kept 100% compatible across existing stylesheets
    root.style.setProperty('--ambient', `${pr} ${pg} ${pb}`);
    root.style.setProperty('--ambient-2', `${dr} ${dg} ${db}`);
    root.style.setProperty('--ambient-glow', `${hiTuned[0]} ${hiTuned[1]} ${hiTuned[2]}`);

    // Phase 08.5.2 Unified Ambient tokens
    root.style.setProperty('--amb-primary', `${pr} ${pg} ${pb}`);
    root.style.setProperty('--amb-rich', `${richTuned[0]} ${richTuned[1]} ${richTuned[2]}`);
    root.style.setProperty('--amb-secondary', `${secTuned[0]} ${secTuned[1]} ${secTuned[2]}`);
    root.style.setProperty('--amb-highlight', `${hiTuned[0]} ${hiTuned[1]} ${hiTuned[2]}`);
    root.style.setProperty('--amb-shadow', `${dr} ${dg} ${db}`);

    const effFieldScale = enabled ? scene.fieldScale * dynamicScale : 0;
    const effHaloScale =
      enabled && effectiveTier !== 'reduced' ? scene.haloScale * dynamicScale : 0;
    const effectiveHaloStrength = +(params.haloStrength * effHaloScale).toFixed(3);
    const effectiveDurMs =
      effectiveTier === 'reduced'
        ? Math.min(140, params.transitionMs)
        : params.transitionMs;

    root.style.setProperty('--amb-strength', (enabled ? params.ambientStrength : 0).toFixed(2));
    root.style.setProperty('--amb-scene-field-scale', effFieldScale.toFixed(3));
    root.style.setProperty('--amb-halo-strength', effectiveHaloStrength.toFixed(3));
    root.style.setProperty('--amb-spread', `${params.spread}%`);
    root.style.setProperty('--amb-sat', sat.toFixed(2));
    root.style.setProperty('--amb-dur', `${effectiveDurMs}ms`);

    const spreadNorm = (params.spread - 48) / 72; // 0..1
    const haloExpand = Math.round(
      (effectiveTier === 'balanced' ? 10 : 14) + spreadNorm * (effectiveTier === 'balanced' ? 16 : 24),
    );
    const haloBlur = Math.round(
      (effectiveTier === 'balanced' ? 18 : 24) + spreadNorm * (effectiveTier === 'balanced' ? 18 : 30),
    );
    root.style.setProperty('--amb-halo-inset', `-${haloExpand}px`);
    root.style.setProperty('--amb-halo-blur', `${haloBlur}px`);

    // Adaptive top-nav tint protects legibility over bright skies or strong ambient highlights
    const ambientBrightness = (palette.luma * 0.45 + snap.topLuma * 0.55);
    const navTint = Math.min(0.7, Math.max(0.3, 0.28 + ambientBrightness * 0.52));
    root.style.setProperty('--nav-tint', navTint.toFixed(2));
    ui.setNavLuma(snap.topLuma);

    // Subtle glass rim tint harmony when enabled & allowed by scene
    const rimAlpha =
      enabled && scene.allowGlassTint && effectiveTier !== 'reduced'
        ? Math.min(0.32, 0.12 + params.ambientStrength * 0.1 * scene.fieldScale)
        : 0;
    root.style.setProperty('--amb-glass-rim-alpha', rimAlpha.toFixed(3));

    root.dataset.ambientEnabled = enabled ? 'true' : 'false';
    root.dataset.ambientPreset = enabled ? settings.preset : 'off';
    root.dataset.ambientTier = effectiveTier;
    root.dataset.ambientScene = scene.id;
    root.dataset.ambientWarmth = palette.warmth;
    root.dataset.ambientGlassTint = enabled && scene.allowGlassTint && effectiveTier !== 'reduced' ? 'true' : 'false';
  }

  private emit(kind: 'content' | 'param') {
    if (kind === 'content') {
      this.contentRevision += 1;
    } else {
      this.paramRevision += 1;
    }
    this.snapshot = this.buildSnapshot();
    this.syncRootCssVars(this.snapshot);
    for (const fn of this.listeners) fn();
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): AmbientEngineSnapshot => {
    return this.snapshot;
  };

  /**
   * Called on React Router location changes.
   * Clears previous route's stale light sources so old pages NEVER contaminate the new route.
   */
  onRouteChange(pathname: string) {
    if (pathname === this.currentRoute) return;
    this.cancelPendingHover();
    this.cancelTestTransition();
    this.currentRoute = pathname;
    this.sceneId = sceneIdForPath(pathname);
    this.dynamicScale = 1;

    // Purge all route-scoped sources from the departed route (including viewer-overlay
    // when navigating cross-module directly out of the gallery lightbox)
    for (const [layer, entry] of this.sources.entries()) {
      if (entry.routeKey !== pathname) {
        this.sources.delete(layer);
      }
    }
    this.emit('content');
  }

  /** Set active scene art-direction profile (e.g. explore-curated vs explore-wall, timeline scales) */
  setScene(sceneId: AmbientSceneId) {
    if (this.sceneId === sceneId) return;
    this.sceneId = sceneId;
    // Changing sub-scene clears transient hover preview cleanly
    this.clearSource('hover-preview');
    this.emit('param');
  }

  /** Dynamically modulate intensity during continuous scroll choreography (e.g. Home 5-phase scroll) */
  setDynamicScale(scale: number) {
    const clamped = +Math.max(0.15, Math.min(1.25, scale)).toFixed(3);
    if (Math.abs(clamped - this.dynamicScale) < 0.015) return;
    this.dynamicScale = clamped;
    this.emit('param');
  }

  /** Register or update a light source at a specific priority layer */
  setSource(
    layer: AmbientSourceLayer,
    asset: AmbientAssetLike | null | undefined,
    options: {
      label?: string;
      cinemaTheme?: CinemaThemeId | null;
      immediate?: boolean;
    } = {},
  ) {
    if (!asset) {
      this.clearSource(layer);
      return;
    }

    const commit = () => {
      const palette = resolveAmbientPalette(asset);
      const sourceId =
        asset.id ||
        `${palette.primary.join(',')}-${palette.secondary.join(',')}-${palette.highlight.join(',')}`;
      const prev = this.sources.get(layer);
      const prevWinner = this.pickActiveEntry();
      const entry: AmbientSourceEntry = {
        layer,
        sourceId,
        asset,
        palette,
        ambientSrc: asset.ambientSrc ?? '',
        topLuma: typeof asset.topLuma === 'number' ? asset.topLuma : 0.32,
        label: options.label,
        cinemaTheme: options.cinemaTheme ?? null,
        routeKey: this.currentRoute,
      };
      this.sources.set(layer, entry);
      const nextWinner = this.pickActiveEntry();

      const sameWinnerSource =
        prev &&
        prevWinner &&
        nextWinner &&
        prevWinner.layer === nextWinner.layer &&
        prevWinner.sourceId === nextWinner.sourceId &&
        prevWinner.cinemaTheme === nextWinner.cinemaTheme;

      if (!sameWinnerSource) {
        this.emit('content');
      }
    };

    if (layer === 'hover-preview' && !options.immediate) {
      this.cancelPendingHover();
      const delay = AMBIENT_SCENE_PROFILES[this.sceneId].hoverStabilizeMs;
      if (delay > 0) {
        this.hoverTimer = globalThis.setTimeout(() => {
          this.hoverTimer = null;
          commit();
        }, delay) as unknown as number;
        return;
      }
    }

    commit();
  }

  clearSource(layer: AmbientSourceLayer) {
    if (layer === 'hover-preview') {
      this.cancelPendingHover();
    }
    if (!this.sources.has(layer)) return;
    const prevWinner = this.pickActiveEntry();
    this.sources.delete(layer);
    const nextWinner = this.pickActiveEntry();
    if (prevWinner?.sourceId !== nextWinner?.sourceId || prevWinner?.layer !== nextWinner?.layer) {
      this.emit('content');
    }
  }

  private cancelPendingHover() {
    if (this.hoverTimer !== null) {
      globalThis.clearTimeout(this.hoverTimer);
      this.hoverTimer = null;
    }
  }

  private cancelTestTransition() {
    if (this.testTransitionTimer !== null) {
      globalThis.clearTimeout(this.testTransitionTimer);
      this.testTransitionTimer = null;
    }
  }

  // ------------------------------------------------------------------ Track D Controls

  setEnabled(enabled: boolean) {
    if (this.settings.enabled === enabled) return;
    this.settings = { ...this.settings, enabled };
    saveStoredSettings(this.settings);
    this.emit('param');
  }

  setPreset(presetId: Exclude<AmbientPresetId, 'custom'>) {
    const spec = AMBIENT_PRESETS[presetId];
    if (!spec) return;
    this.settings = {
      ...this.settings,
      enabled: true,
      preset: presetId,
      params: {
        ambientStrength: spec.ambientStrength,
        haloStrength: spec.haloStrength,
        spread: spec.spread,
        saturation: spec.saturation,
        transitionMs: spec.transitionMs,
      },
    };
    saveStoredSettings(this.settings);
    // Preset switch updates cleanly in-place with smooth CSS variable transition
    this.emit('param');
  }

  /**
   * Real-time slider parameter update:
   * - Automatically marks preset as 'custom' and enables ambient
   * - Emits 'param' revision (in-place repaint of active buffer — ZERO dual-buffer ping-pong!)
   */
  updateParam<K extends keyof AmbientParams>(key: K, value: number) {
    const nextParams = clampAmbientParams({
      ...this.settings.params,
      [key]: value,
    });
    if (
      this.settings.enabled &&
      this.settings.preset === 'custom' &&
      this.settings.params[key] === nextParams[key]
    ) {
      return;
    }
    this.settings = {
      ...this.settings,
      enabled: true,
      preset: 'custom',
      params: nextParams,
    };
    saveStoredSettings(this.settings);
    this.emit('param');
  }

  setPerformance(pref: AmbientPerformancePreference) {
    renderQualityEngine.syncFromAmbientPerformance(pref);
    if (this.settings.performance === pref) return;
    this.settings = { ...this.settings, performance: pref };
    saveStoredSettings(this.settings);
    this.emit('param');
  }

  resetDefaults() {
    this.settings = {
      ...DEFAULT_AMBIENT_SETTINGS,
      params: { ...DEFAULT_AMBIENT_SETTINGS.params },
    };
    saveStoredSettings(this.settings);
    renderQualityEngine.resetDefaults();
    this.emit('param');
  }

  /**
   * Triggers a real cross-buffer light field transition using curated warm/cool/nature
   * reference light fields so users can directly observe the 5th slider (`transitionMs`)
   * even without leaving the current page. Automatically restores the page's real light
   * field after 2.4s + transitionMs.
   */
  triggerTestTransition(): { label: string; palette: ResolvedAmbientPalette } {
    this.cancelTestTransition();
    const sample = TEST_TRANSITION_SAMPLES[this.testTransitionIdx % TEST_TRANSITION_SAMPLES.length];
    this.testTransitionIdx += 1;

    this.setSource('explicit-select', sample.asset, {
      label: sample.label,
      immediate: true,
    });

    if (typeof window !== 'undefined') {
      const holdMs = Math.max(1600, this.settings.params.transitionMs + 1200);
      this.testTransitionTimer = window.setTimeout(() => {
        this.testTransitionTimer = null;
        const cur = this.sources.get('explicit-select');
        if (cur && cur.sourceId === sample.id) {
          this.clearSource('explicit-select');
        }
      }, holdMs);
    }

    return {
      label: sample.label,
      palette: resolveAmbientPalette(sample.asset),
    };
  }

  /** Clear all in-memory photo light sources on logout without erasing public ambient preferences. */
  clearPrivateSources() {
    this.cancelPendingHover();
    this.cancelTestTransition();
    this.sources.clear();
    this.dynamicScale = 1;
    this.emit('content');
  }

  /** Helper for tests to cleanly reset singleton engine state */
  __resetForTest() {
    this.cancelPendingHover();
    this.cancelTestTransition();
    this.sources.clear();
    this.currentRoute = '/';
    this.sceneId = 'home';
    this.dynamicScale = 1;
    this.reducedMotion = false;
    this.pageHidden = false;
    renderQualityEngine.resetDefaults();
    this.settings = {
      ...DEFAULT_AMBIENT_SETTINGS,
      params: { ...DEFAULT_AMBIENT_SETTINGS.params },
    };
    this.contentRevision = 1;
    this.paramRevision = 1;
    this.snapshot = this.buildSnapshot();
    this.syncRootCssVars(this.snapshot);
    for (const fn of this.listeners) fn();
  }
}

export const ambientEngine = new AmbientVisualEngine();

export function useAmbientSnapshot(): AmbientEngineSnapshot {
  return useSyncExternalStore(ambientEngine.subscribe, ambientEngine.getSnapshot);
}
