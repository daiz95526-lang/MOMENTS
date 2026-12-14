import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, ArrowUpRight, Film, RotateCcw, X } from 'lucide-react';
import { resolveAmbientPalette } from '../../shared/ambient';
import { eventYear, focalToCss, formatEventDateShort } from '../../shared/format';
import type { HomeLightTableAssetDTO, MediaAssetDTO, MemoryEventDTO } from '../../shared/types';
import { ambientEngine, useAmbientSnapshot } from '../ambient/ambientEngine';
import { AmbientBackdrop, applyAmbient } from '../components/AmbientBackdrop';
import { Photo, selectProgressiveVariants } from '../components/photo/Photo';
import { warmImageUrl } from '../net/loadScheduler';
import { renderQualityEngine } from '../quality/renderQuality';
import { resolveResponsiveFocal, useIsCompactViewport } from '../components/photo/useResponsiveFocal';
import { useHomePayload } from '../data/queries';
import { setShared } from '../motion/shared';
import { prefersReducedMotion } from '../motion/tokens';
import { navStore } from '../state/navStore';
import { ui } from '../state/ui';
import {
  computeCorridorPlateKinematics,
  computeOdysseyKinematics,
  computeScrollInteractionGates,
  CORRIDOR_SLOTS,
  gatesEqual,
  shouldReticleAnimate,
  stepReticleInertia,
  type ScrollInteractionGates,
} from './homeMotionModel';
import './HomePage.css';

type LightBandId = 'all' | 'dusk' | 'twilight' | 'pine' | 'grain';

const LIGHT_BANDS: Array<{ id: LightBandId; label: string; color: string }> = [
  { id: 'all', label: '全光谱', color: '#e8e8ee' },
  { id: 'dusk', label: '暖暮余晖', color: '#f2b885' },
  { id: 'twilight', label: '城市蓝调', color: '#9ec5ff' },
  { id: 'pine', label: '山岚静绿', color: '#a3d9b8' },
  { id: 'grain', label: '如常琥珀', color: '#d8b48c' },
];

function classifyAssetLightBand(asset: MediaAssetDTO): Exclude<LightBandId, 'all'> {
  const pal = resolveAmbientPalette(asset);
  const [r, g, b] = pal.primary;
  const [hr, hg, hb] = pal.highlight;
  const avgG = (g + hg) / 2;
  const avgR = (r + hr) / 2;
  const avgB = (b + hb) / 2;

  if (avgG > avgR + 6 && avgG >= avgB - 2) return 'pine';
  if (pal.warmth === 'cool' || avgB > avgR + 12) return 'twilight';
  if (pal.warmth === 'warm' && hr - hb > 36) return 'dusk';
  return 'grain';
}

function formatCoords(lat?: number, lng?: number): string | null {
  if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    return null;
  }
  const fmt = (val: number, pos: string, neg: string) => {
    const abs = Math.abs(val);
    const deg = Math.floor(abs);
    const min = Math.round((abs - deg) * 60);
    return `${deg}°${String(min).padStart(2, '0')}′${val >= 0 ? pos : neg}`;
  };
  return `${fmt(lat, 'N', 'S')} · ${fmt(lng, 'E', 'W')}`;
}

interface CorridorPlate {
  key: string;
  reelNo: string;
  memory: MemoryEventDTO;
  asset: MediaAssetDTO;
  caption: string;
}

interface LoupeTarget {
  asset: MediaAssetDTO;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  dateLabel: string;
  placeName: string | null;
  caption: string;
}

export function HomePage() {
  const navigate = useNavigate();
  const isCompact = useIsCompactViewport(900);
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);
  const ambientState = useAmbientSnapshot();
  const isLowGpu = ambientState.effectiveTier === 'reduced';
  const useSpatialCorridor = !isCompact && !reducedMotion;

  const { data, isLoading, isError, refetch } = useHomePayload();

  const scenes = useMemo(() => data?.scenes ?? [], [data?.scenes]);
  const recent = useMemo(() => data?.recent ?? [], [data?.recent]);
  const stageEvents = useMemo(() => data?.stageEvents ?? null, [data?.stageEvents]);
  const curation = data?.curation;
  const isSample =
    recent.some((e) => e.source === 'sample') || scenes.some((e) => e.source === 'sample');

  const savedInit = navStore.get();
  const [sceneIdx, setSceneIdx] = useState(() => savedInit.homeSceneIndex);
  const [scrollGates, setScrollGates] = useState<ScrollInteractionGates>(() =>
    computeScrollInteractionGates(computeOdysseyKinematics(0, useSpatialCorridor), 0, -1, isLowGpu),
  );
  const [activeHomeAct, setActiveHomeAct] = useState<'act1' | 'act2' | 'act3' | 'act4'>('act1');
  const [focusedCorridorKey, setFocusedCorridorKey] = useState<string | null>(null);
  const [lightBand, setLightBand] = useState<LightBandId>('all');
  const [activeDoor, setActiveDoor] = useState(0);
  const [loupeTarget, setLoupeTarget] = useState<LoupeTarget | null>(null);
  const [corridorApproached, setCorridorApproached] = useState(false);

  const odysseyRef = useRef<HTMLElement>(null);
  const heroStageRef = useRef<HTMLDivElement>(null);
  const heroCopyRef = useRef<HTMLDivElement>(null);
  const scrollCueRef = useRef<HTMLButtonElement>(null);
  const corridorRef = useRef<HTMLDivElement>(null);
  const corridorHeaderRef = useRef<HTMLDivElement>(null);
  const depthMeterRef = useRef<HTMLDivElement>(null);
  const depthMeterLabelRef = useRef<HTMLSpanElement>(null);
  const depthMeterFillRef = useRef<HTMLDivElement>(null);
  const plateElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const spectrumRef = useRef<HTMLElement>(null);
  const thresholdRef = useRef<HTMLElement>(null);
  const reticleRef = useRef<HTMLDivElement>(null);
  const scrollPRef = useRef(0);
  const lastAmbientScaleRef = useRef<number | null>(null);
  const pointerTarget = useRef({ x: 0, y: 0 });
  const pointerCurrent = useRef({ x: 0, y: 0 });
  const reticleStopRef = useRef<(() => void) | null>(null);
  const reticleWakeRef = useRef<(() => void) | null>(null);
  const restoredScrollRef = useRef(false);
  const prevHomeActRef = useRef<'act1' | 'act2' | 'act3' | 'act4'>('act1');

  const heroPool: MemoryEventDTO[] = useMemo(() => {
    const base = scenes.length > 0 ? scenes : recent;
    return base.filter((e) => Boolean(e.cover)).slice(0, 7);
  }, [scenes, recent]);

  const safeSceneIdx = heroPool.length > 0 ? sceneIdx % heroPool.length : 0;
  const heroEvent = heroPool[safeSceneIdx] ?? scenes[0] ?? recent[0] ?? null;
  const heroMedia = heroEvent?.cover ?? null;

  // Bounded authorized photo pool for Act II variety and Act III Chromatic Light Table.
  // Distinguishes an authoritative pool (including legitimately empty `[]`) from a legacy
  // payload that omitted the field altogether (`undefined`).
  const hasAuthoritativeLightTablePool = Array.isArray(data?.lightTableAssets);
  const lightTablePool: HomeLightTableAssetDTO[] = useMemo(() => {
    if (Array.isArray(data?.lightTableAssets)) {
      return data.lightTableAssets;
    }
    // Strictly bounded legacy compatibility fallback ONLY when `lightTableAssets` is absent
    const out: HomeLightTableAssetDTO[] = [];
    const seen = new Set<string>();
    for (const ev of [...scenes, ...recent]) {
      if (!ev.cover || seen.has(ev.cover.id)) continue;
      seen.add(ev.cover.id);
      out.push({
        asset: ev.cover,
        eventId: ev.id,
        eventSlug: ev.slug,
        eventTitle: ev.title,
        date: ev.date,
        place: ev.place ?? null,
      });
    }
    return out;
  }, [data?.lightTableAssets, scenes, recent]);

  // Act II Corridor Plates (up to 6 distinct visible memories; zero fabricated filler)
  const corridorPlates: CorridorPlate[] = useMemo(() => {
    const ordered: MemoryEventDTO[] = [];
    const seenIds = new Set<string>();
    const pushUnique = (ev: MemoryEventDTO) => {
      if (!ev.cover || seenIds.has(ev.id)) return;
      seenIds.add(ev.id);
      ordered.push(ev);
    };
    if (stageEvents && stageEvents.length > 0) {
      stageEvents.forEach(pushUnique);
    }
    if (heroEvent) pushUnique(heroEvent);
    recent.forEach(pushUnique);
    scenes.forEach(pushUnique);

    return ordered.slice(0, 6).map((mem, idx) => {
      // If memory matches current Act I hero and has a secondary photo in the safe pool, surface it for freshness
      const altPhoto =
        idx === 0
          ? lightTablePool.find(
              (item) => item.eventId === mem.id && item.asset.id !== mem.cover?.id,
            )?.asset
          : undefined;
      const asset = altPhoto ?? mem.cover!;
      return {
        key: `${mem.id}-${asset.id}`,
        reelNo: `REEL ${String(idx + 1).padStart(2, '0')}`,
        memory: mem,
        asset,
        caption: asset.galleryCaption || asset.caption || mem.summary || mem.title,
      };
    });
  }, [stageEvents, heroEvent, recent, scenes, lightTablePool]);

  // Classify lightTablePool by real resolved ambient palette
  const classifiedPool = useMemo(() => {
    return lightTablePool.map((item) => ({
      ...item,
      band: classifyAssetLightBand(item.asset),
    }));
  }, [lightTablePool]);

  const availableBands = useMemo(() => {
    const present = new Set(classifiedPool.map((i) => i.band));
    return LIGHT_BANDS.filter((b) => b.id === 'all' || present.has(b.id));
  }, [classifiedPool]);

  const effectiveLightBand: LightBandId = availableBands.some((b) => b.id === lightBand)
    ? lightBand
    : 'all';

  const spectrumItems = useMemo(() => {
    const pool =
      effectiveLightBand === 'all'
        ? classifiedPool
        : classifiedPool.filter((i) => i.band === effectiveLightBand);
    const seenEvents = new Set<string>();
    const diverse: typeof pool = [];
    for (const item of pool) {
      if (!seenEvents.has(item.eventId)) {
        seenEvents.add(item.eventId);
        diverse.push(item);
      }
      if (diverse.length >= 5) break;
    }
    for (const item of pool) {
      if (diverse.length >= 5) break;
      if (!diverse.some((d) => d.asset.id === item.asset.id)) {
        diverse.push(item);
      }
    }
    return diverse;
  }, [classifiedPool, effectiveLightBand]);

  const resolveActFromViewport = useCallback(
    (spatialRaw: number): 'act1' | 'act2' | 'act3' | 'act4' => {
      if (window.scrollY <= 8) return 'act1';
      const vh = window.innerHeight || 900;
      const thresholdRect = thresholdRef.current?.getBoundingClientRect();
      if (thresholdRect && thresholdRect.top <= vh * 0.62) {
        return 'act4';
      }
      const spectrumRect = spectrumRef.current?.getBoundingClientRect();
      if (spectrumRect && spectrumRect.top <= vh * 0.88) {
        return 'act3';
      }
      if (useSpatialCorridor && spatialRaw >= 0.2) {
        return 'act2';
      }
      return 'act1';
    },
    [useSpatialCorridor],
  );

  // Set nav section, scene, and cleanup hover/dynamic scale on leave
  useEffect(() => {
    ui.setNavSection('home');
    ambientEngine.setScene('home');
  }, []);

  useEffect(() => {
    return () => {
      ambientEngine.clearSource('hover-preview');
      ambientEngine.setDynamicScale(1);
    };
  }, []);

  const corridorPlatesRef = useRef<CorridorPlate[]>(corridorPlates);
  corridorPlatesRef.current = corridorPlates;
  const focusedCorridorKeyRef = useRef<string | null>(focusedCorridorKey);
  focusedCorridorKeyRef.current = focusedCorridorKey;

  const applyScrollVisuals = useCallback(
    (raw: number) => {
      scrollPRef.current = raw;
      const kin = computeOdysseyKinematics(raw, useSpatialCorridor);

      if (heroStageRef.current) {
        heroStageRef.current.style.opacity = kin.heroOpacity.toFixed(4);
        heroStageRef.current.style.transform = `scale(${kin.heroScale.toFixed(4)})`;
      }
      if (reticleRef.current) {
        reticleRef.current.style.opacity = kin.reticleOpacity.toFixed(4);
      }
      if (heroCopyRef.current) {
        heroCopyRef.current.style.opacity = kin.heroCopyOpacity.toFixed(4);
        heroCopyRef.current.style.transform = useSpatialCorridor
          ? `translate3d(0, ${kin.heroCopyTranslateY.toFixed(1)}px, 0)`
          : '';
      }
      if (scrollCueRef.current) {
        scrollCueRef.current.style.opacity = kin.scrollCueOpacity.toFixed(4);
      }
      if (corridorHeaderRef.current) {
        corridorHeaderRef.current.style.opacity = kin.corridorHeaderOpacity.toFixed(4);
      }
      if (depthMeterRef.current) {
        depthMeterRef.current.style.opacity = kin.corridorHeaderOpacity.toFixed(4);
      }
      if (depthMeterLabelRef.current) {
        depthMeterLabelRef.current.textContent = `DEPTH ${(kin.corridorProgress * 100).toFixed(0)}%`;
      }
      if (depthMeterFillRef.current) {
        depthMeterFillRef.current.style.transform = `scaleX(${Math.max(0.04, kin.corridorProgress).toFixed(3)})`;
      }

      const plates = corridorPlatesRef.current;
      const focusedKey = focusedCorridorKeyRef.current;
      let focusedIdx = -1;
      for (let i = 0; i < plates.length; i++) {
        const plate = plates[i];
        const isFocused = focusedKey === plate.key;
        if (isFocused) focusedIdx = i;
        const el = plateElsRef.current.get(plate.key);
        if (!el) continue;
        const pk = computeCorridorPlateKinematics({
          slotIndex: i,
          totalPlates: plates.length,
          corridorProgress: kin.corridorProgress,
          corridorReveal: kin.corridorReveal,
          corridorInteractive: kin.corridorInteractive,
          isFocused,
          isLowGpu,
        });
        el.style.opacity = pk.finalOpacity.toFixed(4);
        el.style.transform = `translate3d(calc(-50% + ${pk.xVw}vw), calc(-50% + ${pk.yVh}vh), ${pk.localZ.toFixed(1)}px) rotateY(${pk.rotY}deg) scale(${pk.scale})`;
        el.style.filter = pk.blurPx > 0.2 ? `blur(${pk.blurPx.toFixed(1)}px)` : '';
        el.style.zIndex = String(pk.zIndex);
      }

      if (lastAmbientScaleRef.current !== kin.dynamicAmbientScale) {
        lastAmbientScaleRef.current = kin.dynamicAmbientScale;
        ambientEngine.setDynamicScale(kin.dynamicAmbientScale);
      }

      if (
        !shouldReticleAnimate({
          useSpatialCorridor,
          isLowGpu,
          documentHidden: document.hidden,
          scrollP: raw,
        })
      ) {
        reticleStopRef.current?.();
      } else {
        reticleWakeRef.current?.();
      }

      const nextGates = computeScrollInteractionGates(kin, plates.length, focusedIdx, isLowGpu);
      setScrollGates((prev) => (gatesEqual(prev, nextGates) ? prev : nextGates));
      if (raw >= 0.04) {
        setCorridorApproached((prev) => (prev ? prev : true));
      }
    },
    [useSpatialCorridor, isLowGpu],
  );

  // Scroll-driven Act I -> Act IV optical continuum & chapter ownership
  // (rAF-throttled direct-DOM pipeline; React re-renders ONLY on discrete act/gate boundaries)
  useEffect(() => {
    let rafId = 0;
    const sync = () => {
      rafId = 0;
      let raw = 0;
      if (useSpatialCorridor) {
        const el = odysseyRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const total = Math.max(1, el.offsetHeight - window.innerHeight);
          raw = Math.max(0, Math.min(1, -rect.top / total));
        }
      }
      // Read viewport chapter bounds BEFORE writing DOM styles to prevent layout thrashing
      const nextAct = resolveActFromViewport(raw);
      applyScrollVisuals(raw);
      setActiveHomeAct((prev) => (prev === nextAct ? prev : nextAct));
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = requestAnimationFrame(sync);
    };

    sync();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [useSpatialCorridor, resolveActFromViewport, applyScrollVisuals]);

  // Synchronize direct-DOM transforms whenever corridor plates, focus, or layout mode changes
  useLayoutEffect(() => {
    applyScrollVisuals(scrollPRef.current);
  }, [applyScrollVisuals, corridorPlates, focusedCorridorKey]);

  // Clear transient hover-preview & corridor focus whenever chapter ownership changes
  useEffect(() => {
    if (prevHomeActRef.current !== activeHomeAct) {
      prevHomeActRef.current = activeHomeAct;
      ambientEngine.clearSource('hover-preview');
      if (activeHomeAct !== 'act2') {
        setFocusedCorridorKey(null);
      }
    }
  }, [activeHomeAct]);

  // On-demand, settle-to-sleep pointer inertia for Optical Aperture Reticle
  // (0 rAF/s when idle, settled, scrolled past Act I, hidden, compact, or reduced GPU)
  useEffect(() => {
    if (!useSpatialCorridor || isLowGpu) {
      reticleStopRef.current = null;
      reticleWakeRef.current = null;
      return;
    }

    let rafId = 0;

    const stopLoop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const loop = () => {
      rafId = 0;
      if (
        !shouldReticleAnimate({
          useSpatialCorridor,
          isLowGpu,
          documentHidden: document.hidden,
          scrollP: scrollPRef.current,
        })
      ) {
        return;
      }

      const step = stepReticleInertia(pointerCurrent.current, pointerTarget.current);
      pointerCurrent.current = step.next;

      if (reticleRef.current) {
        reticleRef.current.style.transform = `translate(calc(-50% + ${step.next.x.toFixed(1)}px), calc(-50% + ${step.next.y.toFixed(1)}px))`;
      }

      if (!step.settled) {
        rafId = requestAnimationFrame(loop);
      }
    };

    const wakeIfNeeded = () => {
      if (rafId !== 0) return;
      if (
        !shouldReticleAnimate({
          useSpatialCorridor,
          isLowGpu,
          documentHidden: document.hidden,
          scrollP: scrollPRef.current,
        })
      ) {
        return;
      }
      const probe = stepReticleInertia(pointerCurrent.current, pointerTarget.current);
      if (probe.settled) return;
      rafId = requestAnimationFrame(loop);
    };

    const onMove = (e: PointerEvent) => {
      pointerTarget.current.x = (e.clientX / window.innerWidth - 0.5) * 44;
      pointerTarget.current.y = (e.clientY / window.innerHeight - 0.5) * 32;
      wakeIfNeeded();
    };

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        wakeIfNeeded();
      }
    };

    reticleStopRef.current = stopLoop;
    reticleWakeRef.current = wakeIfNeeded;

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopLoop();
      reticleStopRef.current = null;
      reticleWakeRef.current = null;
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [useSpatialCorridor, isLowGpu]);

  // Restore scroll position when returning to Home from a memory detail or cinema
  useLayoutEffect(() => {
    if (!data || restoredScrollRef.current) return;
    const saved = navStore.get();
    if (saved.from === 'home') {
      restoredScrollRef.current = true;
      if (saved.homeScrollY > 0) {
        window.scrollTo({ top: saved.homeScrollY, behavior: 'instant' as ScrollBehavior });
      }
    }
  }, [data]);

  // Escape closes Optical Loupe cleanly
  useEffect(() => {
    if (!loupeTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLoupeTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loupeTarget]);

  const openMemoryById = useCallback(
    (eventId: string, imgEl?: HTMLImageElement | null, assetFocal?: MediaAssetDTO['focal']) => {
      navStore.setFrom('home');
      navStore.patchHome({
        scrollY: window.scrollY,
        sceneIndex: safeSceneIdx,
        activeEventId: eventId,
      });
      if (imgEl) {
        setShared(`event-${eventId}`, imgEl, 10, focalToCss(assetFocal ?? { x: 0.5, y: 0.5 }));
      }
      navigate(`/memory/${encodeURIComponent(eventId)}`, { state: { from: 'home' } });
    },
    [navigate, safeSceneIdx],
  );

  const openCinemaBySlug = useCallback(
    (slugOrId?: string) => {
      navStore.setFrom('home');
      navStore.patchHome({ scrollY: window.scrollY, sceneIndex: safeSceneIdx });
      if (slugOrId) {
        navStore.setCinemaReturn('/', 'home');
        navigate(`/memories/play/${encodeURIComponent(slugOrId)}`, {
          state: { from: 'home', returnPath: '/', autoplay: true },
        });
      } else {
        navigate('/memories');
      }
    },
    [navigate, safeSceneIdx],
  );

  const selectScene = (idx: number) => {
    setSceneIdx(idx);
    navStore.setHomeScene(idx);
  };

  const scrollPastAperture = () => {
    if (useSpatialCorridor && odysseyRef.current) {
      const targetY = Math.round((odysseyRef.current.offsetHeight - window.innerHeight) * 0.42);
      window.scrollTo({ top: targetY, behavior: 'smooth' });
      return;
    }
    spectrumRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  // Threshold doorways connected to real routes & real archive preview assets
  const doorways = useMemo(() => {
    const coverPick = (idx: number): MediaAssetDTO | null => {
      const candidate =
        recent[idx]?.cover ??
        scenes[idx]?.cover ??
        lightTablePool[idx]?.asset ??
        heroMedia ??
        null;
      return candidate;
    };

    return [
      {
        num: '01',
        title: '探索 · 摄影艺术馆',
        note: '以无裁剪展墙与 3D 记忆空间，重新凝视每一幅摄影作品的构图与光影。',
        tag: 'GALLERY & SPATIAL SALON',
        asset: coverPick(0),
        testId: 'home-explore-card',
        action: () => {
          navStore.setFrom('home');
          navStore.patchHome({ scrollY: window.scrollY, sceneIndex: safeSceneIdx });
          if (!navStore.get().explore.activeEventId && heroEvent) {
            navStore.patchExplore({ activeEventId: heroEvent.id });
          }
          navigate('/explore');
        },
      },
      {
        num: '02',
        title: '时光 · 人生坐标长卷',
        note: '沿年份、月份与事件三尺度舒展，把零散瞬间连成清晰的个人生命轨迹。',
        tag: 'LIFE ATLAS · TEMPORAL CONTINUUM',
        asset: coverPick(1),
        testId: 'home-timeline-card',
        action: () => {
          navStore.setFrom('home');
          navStore.patchHome({ scrollY: window.scrollY, sceneIndex: safeSceneIdx });
          navigate('/timeline');
        },
      },
      {
        num: '03',
        title: '足迹 · 三维地球',
        note: '从 8K 全球视野俯冲至东亚山海与城市夜色，沿经纬度重访每一段抵达。',
        tag: '3D GLOBE · SPATIAL DISCOVERY',
        asset: coverPick(2),
        testId: 'home-places-card',
        action: () => {
          navStore.setFrom('home');
          navStore.patchHome({ scrollY: window.scrollY, sceneIndex: safeSceneIdx });
          navigate('/places');
        },
      },
      {
        num: '04',
        title: '回忆 · 私人电影收藏馆',
        note: '熄灯入场，以配乐、画幅与镜头语言重新步入某一段完整经历。',
        tag: 'PRIVATE CINÉMATHÈQUE · SCREENING VAULT',
        asset: coverPick(3),
        testId: 'home-memories-card',
        action: () => {
          navStore.setFrom('home');
          navStore.patchHome({ scrollY: window.scrollY, sceneIndex: safeSceneIdx });
          navigate('/memories');
        },
      },
    ];
  }, [recent, scenes, lightTablePool, heroMedia, heroEvent, navigate, safeSceneIdx]);

  // Declarative per-act `page-primary` ambient ownership (Phase 08.6-R1 Track D2):
  // Act I & II own `heroMedia`, Act III owns the active light-band lead photo,
  // Act IV owns the active doorway preview. Forward/reverse scroll and rapid
  // interruptions always converge to the currently visible chapter's light source.
  const sectionPrimaryAmbient = useMemo(() => {
    if (activeHomeAct === 'act3' && spectrumItems[0]) {
      return {
        asset: spectrumItems[0].asset,
        label: spectrumItems[0].eventTitle,
      };
    }
    if (activeHomeAct === 'act4' && doorways[activeDoor]?.asset) {
      return {
        asset: doorways[activeDoor].asset,
        label: doorways[activeDoor].title,
      };
    }
    return {
      asset: heroMedia,
      label: heroEvent?.title,
    };
  }, [activeHomeAct, spectrumItems, doorways, activeDoor, heroMedia, heroEvent?.title]);

  useEffect(() => {
    applyAmbient(sectionPrimaryAmbient.asset, {
      layer: 'page-primary',
      label: sectionPrimaryAmbient.label,
    });
  }, [sectionPrimaryAmbient.asset, sectionPrimaryAmbient.label]);

  const corridorInteractive = scrollGates.corridorInteractive;

  // Release keyboard/hover focus cleanly whenever the spatial corridor leaves interactive range
  useEffect(() => {
    if (corridorInteractive) return;
    setFocusedCorridorKey(null);
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      corridorRef.current &&
      corridorRef.current.contains(active)
    ) {
      active.blur();
    }
  }, [corridorInteractive]);

  if (isLoading && !data) {
    return (
      <div className="home-odyssey page" style={{ minHeight: '100svh', display: 'grid', placeItems: 'center' }}>
        <p style={{ color: 'rgba(255,255,255,0.62)', fontSize: 14 }}>正在进入光圈序章…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="home-odyssey page" style={{ minHeight: '100svh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className="glass-strong" style={{ padding: 32, borderRadius: 20, textAlign: 'center', maxWidth: 420 }}>
          <h1 className="t-h2" style={{ marginBottom: 10 }}>首页数据加载失败</h1>
          <p style={{ color: 'rgba(255,255,255,0.65)', marginBottom: 20, fontSize: 14 }}>
            请检查本地档案服务连接状态后重试。
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
            <RotateCcw size={14} />
            <span>重新加载</span>
          </button>
        </div>
      </div>
    );
  }

  if (!heroEvent) {
    return (
      <div className="home-odyssey page" style={{ minHeight: '100svh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className="glass-strong" style={{ padding: 40, borderRadius: 24, textAlign: 'center', maxWidth: 480 }}>
          <span className="t-eyebrow">{curation?.heroEyebrow || 'MOMENTS. 此刻'}</span>
          <h1 className="ao-display hero__title" style={{ fontSize: '2.2rem', margin: '12px 0' }}>
            {curation?.heroTitle || '生活，仍在继续。'}
          </h1>
          <p style={{ color: 'rgba(255,255,255,0.68)', lineHeight: 1.75, marginBottom: 24 }}>
            当前记忆空间尚未导入照片。通过 MOMENTS Studio 导入并整理记忆后，你的摄影序章将在此自然展开。
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => navigate('/explore')}>
            前往探索空间
          </button>
        </div>
      </div>
    );
  }

  const isBrightHeroLeft = Boolean(heroMedia && heroMedia.leftLuma > 0.48);
  const heroCoords = formatCoords(heroEvent.place?.lat, heroEvent.place?.lng);
  const heroDateShort = formatEventDateShort(heroEvent);
  const heroSubtitleText =
    curation?.isCustom && curation.heroSubtitle
      ? curation.heroSubtitle
      : heroEvent.summary || curation?.heroSubtitle || data?.site.siteSubtitle || '一个关于旅行、日常与成长的个人记忆空间。';

  // Discrete focus/pointer gates from React state; continuous opacity/transforms are ref-driven
  const heroStageInteractive = scrollGates.heroStageInteractive;
  const heroCopyInteractive = scrollGates.heroCopyInteractive;
  const scrollCueInteractive = scrollGates.scrollCueInteractive;

  return (
    <div className="home-odyssey page" data-testid="home-aperture-odyssey">
      <AmbientBackdrop media={heroMedia} scene="home" layer="scene-default" label={heroEvent.title} />

      {/* ====================================================================
          ACT I & II: LIVING OPTICAL APERTURE -> Z-AXIS DEPTH CORRIDOR
         ==================================================================== */}
      <section
        className={`ao-odyssey ${!useSpatialCorridor ? 'ao-odyssey--compact' : ''}`}
        ref={odysseyRef}
        aria-label="首页光圈序章"
      >
        <div className="ao-sticky">
          {/* Act I: Full-bleed Opening Photograph */}
          <div
            ref={heroStageRef}
            className="ao-hero-stage"
            style={{
              pointerEvents: heroStageInteractive ? 'auto' : 'none',
            }}
          >
            {heroPool.map((ev, idx) => {
              if (!ev.cover) return null;
              const isActiveSlide = idx === safeSceneIdx;
              const focal = resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact);
              const pos = focalToCss(focal);
              return (
                <div
                  key={ev.id}
                  className={`ao-hero-layer ${isActiveSlide ? 'is-active' : ''}`}
                >
                  {isActiveSlide ? (
                    <Photo
                      media={ev.cover}
                      sizes="100vw"
                      fidelity="hero"
                      priority
                      position={pos}
                      className="ao-hero-img"
                    />
                  ) : (
                    <div
                      className="photo ao-hero-img"
                      aria-hidden="true"
                      style={{
                        ...(ev.cover.lqip ? { backgroundImage: `url(${ev.cover.lqip})` } : {}),
                        backgroundPosition: pos,
                        backgroundSize: 'cover',
                      }}
                    />
                  )}
                </div>
              );
            })}
            <div
              className={`ao-hero-veil ${isBrightHeroLeft ? 'ao-hero-veil--bright' : ''}`}
              aria-hidden="true"
            />
          </div>

          {/* Pointer-reactive Optical Aperture Reticle */}
          {useSpatialCorridor && !isLowGpu && (
            <div
              ref={reticleRef}
              className="ao-reticle"
              data-testid="home-aperture-reticle"
              aria-hidden="true"
            >
              <div className="ao-reticle__inner" />
            </div>
          )}

          {/* Act I Editorial Title + Optical Aperture Dial */}
          <div
            ref={heroCopyRef}
            className={`ao-hero-copy ${!heroCopyInteractive ? 'is-dismissed' : ''}`}
            aria-hidden={!heroCopyInteractive || undefined}
            inert={!heroCopyInteractive || undefined}
          >
            <div className="ao-hero-copy__left">
              <p className="ao-kicker">
                <span className="ao-kicker__bar" aria-hidden="true" />
                <span>{curation?.heroEyebrow || 'MOMENTS. 此刻 · PROLOGUE'}</span>
              </p>
              <h1 className="ao-display hero__title">
                {curation?.heroTitle || '生活，仍在继续。'}
              </h1>
              <p className="ao-subtitle">{heroSubtitleText}</p>
              <div className="ao-hero-meta">
                <span>
                  {[heroEvent.place?.name, heroDateShort].filter(Boolean).join(' · ') || heroEvent.title}
                </span>
                {heroCoords && <span>{heroCoords}</span>}
                <button
                  type="button"
                  className="ao-hero-meta__link"
                  data-testid="home-play-reel-btn"
                  title={`放映「${heroEvent.title}」回忆影片`}
                  onClick={() => openCinemaBySlug(heroEvent.slug || heroEvent.id)}
                >
                  <Film size={13} />
                  <span>放映此幕</span>
                </button>
                <button
                  type="button"
                  className="ao-hero-meta__link ao-hero-meta__link--quiet"
                  onClick={() => openMemoryById(heroEvent.id)}
                >
                  <span>步入记忆</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>

            {heroPool.length > 1 && (
              <div className="ao-dial" role="tablist" aria-label="切换序章开场章节">
                <span className="ao-dial__label" aria-live="polite">
                  {String(safeSceneIdx + 1).padStart(2, '0')} /{' '}
                  {String(heroPool.length).padStart(2, '0')}
                </span>
                <div className="ao-dial__items">
                  {heroPool.map((ev, idx) => (
                    <button
                      key={ev.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === safeSceneIdx}
                      aria-label={`章节 ${String(idx + 1).padStart(2, '0')}：${ev.title}`}
                      className={`ao-dial__btn ${idx === safeSceneIdx ? 'is-active' : ''}`}
                      onMouseEnter={() => {
                        if (idx !== safeSceneIdx && ev.cover) {
                          const { previewSrc } = selectProgressiveVariants(
                            ev.cover,
                            renderQualityEngine.getSnapshot().photo,
                            'hero',
                            '100vw',
                          );
                          warmImageUrl(previewSrc, 3);
                        }
                      }}
                      onClick={() => selectScene(idx)}
                    >
                      <span className="ao-dial__text">{ev.shortTitle || ev.title}</span>
                      <span className="ao-dial__tick" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            ref={scrollCueRef}
            type="button"
            className="ao-scroll-cue"
            aria-label="向下穿过光圈继续浏览"
            aria-hidden={!scrollCueInteractive || undefined}
            tabIndex={scrollCueInteractive ? 0 : -1}
            style={{
              pointerEvents: scrollCueInteractive ? 'auto' : 'none',
            }}
            onClick={scrollPastAperture}
          >
            <span>穿过光圈</span>
            <span className="ao-scroll-cue__line" aria-hidden="true" />
          </button>

          {/* Act II: True Z-Axis Depth Corridor (Desktop Non-Reduced-Motion) */}
          {useSpatialCorridor && corridorPlates.length > 0 && (
            <div
              ref={corridorRef}
              className={`ao-corridor ${corridorInteractive ? 'is-interactive' : ''} ${
                focusedCorridorKey ? 'has-focus' : ''
              } ${isLowGpu ? 'is-low-gpu' : ''}`}
              aria-hidden={!corridorInteractive || undefined}
              inert={!corridorInteractive || undefined}
              data-testid="home-depth-corridor"
            >
              <div ref={corridorHeaderRef} className="ao-corridor__header">
                <p className="ao-corridor__eyebrow">
                  {curation?.narrativeEyebrow || 'ACT II · DEPTH CONTINUUM'}
                </p>
                <h2 className="ao-corridor__title">
                  {curation?.narrativeTitle || '在景深之间，重新遇见散落的光'}
                </h2>
                <p className="ao-corridor__hint">悬停锁定景深焦平面 · 点击以检片镜细看此刻</p>
              </div>

              {corridorPlates.map((plate, idx) => {
                const slot = CORRIDOR_SLOTS[idx % CORRIDOR_SLOTS.length];
                const isSingle = corridorPlates.length === 1;
                const isFocused = focusedCorridorKey === plate.key;
                const plateFocal = resolveResponsiveFocal(
                  plate.asset.focal,
                  plate.asset.mobileFocal,
                  isCompact,
                );
                const plateInteractive = (scrollGates.interactivePlateMask & (1 << idx)) !== 0;

                return (
                  <button
                    key={plate.key}
                    ref={(node) => {
                      if (node) plateElsRef.current.set(plate.key, node);
                      else plateElsRef.current.delete(plate.key);
                    }}
                    type="button"
                    data-testid="corridor-plate"
                    data-memory-id={plate.memory.id}
                    tabIndex={plateInteractive ? 0 : -1}
                    aria-hidden={!plateInteractive || undefined}
                    inert={!plateInteractive || undefined}
                    className={`ao-plate ${slot.portrait && !isSingle ? 'is-portrait' : ''} ${
                      isFocused ? 'is-focused' : ''
                    }`}
                    style={{
                      pointerEvents: plateInteractive ? 'auto' : 'none',
                    }}
                    onMouseEnter={() => {
                      if (!plateInteractive) return;
                      setFocusedCorridorKey(plate.key);
                      applyAmbient(plate.asset, {
                        layer: 'hover-preview',
                        label: plate.memory.title,
                      });
                    }}
                    onMouseLeave={() => {
                      setFocusedCorridorKey(null);
                      ambientEngine.clearSource('hover-preview');
                    }}
                    onFocus={() => {
                      if (!plateInteractive) return;
                      setFocusedCorridorKey(plate.key);
                      applyAmbient(plate.asset, {
                        layer: 'hover-preview',
                        label: plate.memory.title,
                      });
                    }}
                    onBlur={() => {
                      setFocusedCorridorKey(null);
                      ambientEngine.clearSource('hover-preview');
                    }}
                    onClick={() =>
                      setLoupeTarget({
                        asset: plate.asset,
                        eventId: plate.memory.id,
                        eventSlug: plate.memory.slug,
                        eventTitle: plate.memory.title,
                        dateLabel: formatEventDateShort(plate.memory),
                        placeName: plate.memory.place?.name ?? null,
                        caption: plate.caption,
                      })
                    }
                  >
                    {corridorApproached || corridorInteractive ? (
                      <Photo
                        media={plate.asset}
                        sizes="(max-width: 900px) 70vw, 28vw"
                        position={focalToCss(plateFocal)}
                        className="ao-plate__img"
                      />
                    ) : (
                      <div
                        className="photo ao-plate__img"
                        aria-hidden="true"
                        style={{
                          ...(plate.asset.lqip
                            ? { backgroundImage: `url(${plate.asset.lqip})` }
                            : {}),
                          backgroundPosition: focalToCss(plateFocal),
                          backgroundSize: 'cover',
                        }}
                      />
                    )}
                    <div className="ao-plate__scrim" aria-hidden="true" />
                    <div className="ao-plate__caption">
                      <div className="ao-plate__coord">
                        {[plate.reelNo, formatEventDateShort(plate.memory), plate.memory.place?.name]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      <h3 className="ao-plate__name">{plate.memory.title}</h3>
                      <p className="ao-plate__sub">{plate.caption}</p>
                    </div>
                  </button>
                );
              })}

              <div ref={depthMeterRef} className="ao-depth-meter">
                <span ref={depthMeterLabelRef}>DEPTH 0%</span>
                <div className="ao-depth-meter__track">
                  <div ref={depthMeterFillRef} className="ao-depth-meter__fill" />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Mobile / Reduced-Motion Clean Editorial Sequence for Act II */}
      {!useSpatialCorridor && corridorPlates.length > 0 && (
        <section className="ao-corridor-fallback" aria-label="记忆景深序列">
          <div className="ao-corridor-fallback__head">
            <p className="ao-section-eyebrow">
              {curation?.narrativeEyebrow || 'ACT II · DEPTH CONTINUUM'}
            </p>
            <h2 className="ao-section-title">
              {curation?.narrativeTitle || '在景深之间，重新遇见散落的光'}
            </h2>
          </div>
          <div className="ao-corridor-fallback__grid">
            {corridorPlates.map((plate) => {
              const plateFocal = resolveResponsiveFocal(
                plate.asset.focal,
                plate.asset.mobileFocal,
                isCompact,
              );
              return (
                <button
                  key={plate.key}
                  type="button"
                  data-testid="corridor-plate"
                  data-memory-id={plate.memory.id}
                  className="ao-corridor-fallback__card"
                  onClick={() =>
                    setLoupeTarget({
                      asset: plate.asset,
                      eventId: plate.memory.id,
                      eventSlug: plate.memory.slug,
                      eventTitle: plate.memory.title,
                      dateLabel: formatEventDateShort(plate.memory),
                      placeName: plate.memory.place?.name ?? null,
                      caption: plate.caption,
                    })
                  }
                >
                  <Photo
                    media={plate.asset}
                    sizes="(max-width: 900px) 92vw, 33vw"
                    position={focalToCss(plateFocal)}
                    className="ao-plate__img"
                  />
                  <div className="ao-plate__scrim" aria-hidden="true" />
                  <div className="ao-plate__caption">
                    <div className="ao-plate__coord">
                      {[plate.reelNo, formatEventDateShort(plate.memory), plate.memory.place?.name]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    <h3 className="ao-plate__name">{plate.memory.title}</h3>
                    <p className="ao-plate__sub">{plate.caption}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ====================================================================
          ACT III: CHROMATIC LIGHT TABLE (光色灯箱 · 以光色回望)
         ==================================================================== */}
      {curation?.recentEnabled !== false && spectrumItems.length > 0 && (
        <section
          className="ao-spectrum"
          ref={spectrumRef}
          aria-labelledby="ao-spectrum-title"
          data-testid="home-chromatic-table"
          data-light-table-source={hasAuthoritativeLightTablePool ? 'pool' : 'legacy-fallback'}
          data-light-table-pool-size={lightTablePool.length}
        >
          <div className="ao-spectrum__head">
            <div>
              <p className="ao-section-eyebrow">ACT III · CHROMATIC LIGHT TABLE</p>
              <h2 id="ao-spectrum-title" className="ao-section-title">
                {curation?.isCustom && curation.recentTitle ? curation.recentTitle : '以光色回望此刻'}
              </h2>
              <p className="ao-section-desc">
                {curation?.isCustom && curation.recentDesc
                  ? curation.recentDesc
                  : '沿真实摄影作品的色温与环境光场重新编排画面——在暖暮、蓝调、山林与日常微光之间自由切换。'}
              </p>
            </div>

            {availableBands.length > 1 && (
              <div className="ao-ribbon" role="tablist" aria-label="按光色筛选摄影记忆">
                {availableBands.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    data-light-band={b.id}
                    aria-selected={effectiveLightBand === b.id}
                    className={`ao-ribbon__btn ${effectiveLightBand === b.id ? 'is-active' : ''}`}
                    onClick={() => {
                      setLightBand(b.id);
                      setActiveHomeAct('act3');
                    }}
                  >
                    <span
                      className="ao-ribbon__swatch"
                      style={{ backgroundColor: b.color, color: b.color }}
                      aria-hidden="true"
                    />
                    <span>{b.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="ao-spread">
            {spectrumItems.map((item, idx) => {
              const cls =
                spectrumItems.length === 1
                  ? 'ao-frame ao-frame--solo'
                  : idx === 0
                    ? 'ao-frame ao-frame--hero'
                    : idx === 1
                      ? 'ao-frame ao-frame--side'
                      : 'ao-frame ao-frame--third';
              const year = eventYear(item.date);
              const captionText =
                item.asset.galleryCaption || item.asset.caption || item.eventTitle;
              const subText = [item.place?.name, year ?? formatEventDateShort({ date: item.date })]
                .filter(Boolean)
                .join(' · ');
              const focal = resolveResponsiveFocal(
                item.asset.focal,
                item.asset.mobileFocal,
                isCompact,
              );

              return (
                <button
                  key={`${item.eventId}-${item.asset.id}`}
                  type="button"
                  className={cls}
                  data-testid="light-table-frame"
                  data-asset-id={item.asset.id}
                  data-event-id={item.eventId}
                  onMouseEnter={() =>
                    applyAmbient(item.asset, { layer: 'hover-preview', label: item.eventTitle })
                  }
                  onMouseLeave={() => ambientEngine.clearSource('hover-preview')}
                  onFocus={() =>
                    applyAmbient(item.asset, { layer: 'hover-preview', label: item.eventTitle })
                  }
                  onBlur={() => ambientEngine.clearSource('hover-preview')}
                  onClick={() =>
                    setLoupeTarget({
                      asset: item.asset,
                      eventId: item.eventId,
                      eventSlug: item.eventSlug,
                      eventTitle: item.eventTitle,
                      dateLabel: formatEventDateShort({ date: item.date }),
                      placeName: item.place?.name ?? null,
                      caption: captionText,
                    })
                  }
                >
                  <div className="ao-frame__mat">
                    <Photo
                      media={item.asset}
                      sizes={idx === 0 ? '(max-width: 900px) 94vw, 56vw' : '(max-width: 900px) 94vw, 34vw'}
                      position={focalToCss(focal)}
                      className="ao-frame__img"
                    />
                  </div>
                  <div className="ao-frame__meta">
                    <span className="ao-frame__title">{captionText}</span>
                    {subText && <span className="ao-frame__sub">{subText}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ====================================================================
          ACT IV: THE QUIET THRESHOLD (四重编辑式门户)
         ==================================================================== */}
      {curation?.rediscoverEnabled !== false ? (
        <section
          className="ao-threshold"
          ref={thresholdRef}
          aria-labelledby="ao-threshold-title"
          data-testid="home-threshold"
        >
          <p className="ao-section-eyebrow">ACT IV · THE THRESHOLD</p>
          <h2 id="ao-threshold-title" className="ao-section-title" style={{ marginBottom: 38 }}>
            {curation?.isCustom && curation.rediscoverTitle
              ? curation.rediscoverTitle
              : '序章之外，四重记忆空间'}
          </h2>

          <div className="ao-threshold__grid">
            <div className="ao-doorways">
              {doorways.map((d, idx) => (
                <button
                  key={d.num}
                  type="button"
                  data-testid={d.testId}
                  className={`ao-door ${activeDoor === idx ? 'is-active' : ''}`}
                  onMouseEnter={() => {
                    setActiveDoor(idx);
                    if (d.asset) {
                      applyAmbient(d.asset, { layer: 'hover-preview', label: d.title });
                    }
                  }}
                  onMouseLeave={() => ambientEngine.clearSource('hover-preview')}
                  onFocus={() => {
                    setActiveDoor(idx);
                    if (d.asset) {
                      applyAmbient(d.asset, { layer: 'hover-preview', label: d.title });
                    }
                  }}
                  onBlur={() => ambientEngine.clearSource('hover-preview')}
                  onClick={d.action}
                >
                  <span className="ao-door__num">{d.num}</span>
                  <span>
                    <span className="ao-door__name">{d.title}</span>
                    <span className="ao-door__note">{d.note}</span>
                  </span>
                  <span className="ao-door__arrow" aria-hidden="true">
                    <ArrowRight size={18} strokeWidth={1.6} />
                  </span>
                </button>
              ))}
            </div>

            <div className="ao-preview-window" aria-hidden="true">
              {doorways.every((d) => !d.asset) && <div className="ao-preview-window__fallback" />}
              {doorways.map((d, idx) =>
                d.asset ? (
                  <div
                    key={d.num}
                    className={`ao-preview-window__layer ${activeDoor === idx ? 'is-active' : ''}`}
                  >
                    <Photo
                      media={d.asset}
                      sizes="(max-width: 900px) 92vw, 38vw"
                      position={focalToCss(
                        resolveResponsiveFocal(d.asset.focal, d.asset.mobileFocal, isCompact),
                      )}
                      className="ao-preview-window__img"
                    />
                  </div>
                ) : null,
              )}
              <div className="ao-preview-window__scrim" />
              <div className="ao-preview-window__cap">
                <div className="ao-preview-window__tag">{doorways[activeDoor]?.tag}</div>
                <p className="ao-preview-window__line">{doorways[activeDoor]?.note}</p>
              </div>
            </div>
          </div>

          <footer className="home-footer">
            <span>MOMENTS. 此刻 · 个人记忆空间</span>
            <span>
              {isSample ? (
                <>
                  当前为公开示意影像档案，源自 Wikimedia Commons / NASA / Solar System Scope ·{' '}
                  <a
                    href="/credits.html"
                    style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '3px' }}
                  >
                    素材许可与署名
                  </a>
                </>
              ) : (
                '本地优先私人记忆档案库 · 原始文件受控隔离存储'
              )}
            </span>
          </footer>
        </section>
      ) : (
        <footer className="home-footer" style={{ padding: '48px var(--page-x) 36px' }}>
          <span>MOMENTS. 此刻 · 个人记忆空间</span>
          <span>
            {isSample ? (
              <>
                当前为公开示意影像档案，源自 Wikimedia Commons / NASA / Solar System Scope ·{' '}
                <a
                  href="/credits.html"
                  style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '3px' }}
                >
                  素材许可与署名
                </a>
              </>
            ) : (
              '本地优先私人记忆档案库 · 原始文件受控隔离存储'
            )}
          </span>
        </footer>
      )}

      {/* IN-PLACE OPTICAL LOUPE MODAL */}
      {loupeTarget && (
        <div
          className="ao-loupe-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={loupeTarget.caption}
          data-testid="home-optical-loupe"
          onClick={() => setLoupeTarget(null)}
        >
          <div className="ao-loupe-card" onClick={(e) => e.stopPropagation()}>
            <div className="ao-loupe-card__media">
              <Photo
                media={loupeTarget.asset}
                sizes="(max-width: 900px) 92vw, 62vw"
                fidelity="showcase"
                className="ao-loupe-card__img"
              />
            </div>
            <div className="ao-loupe-card__info">
              <span className="ao-section-eyebrow" style={{ marginBottom: 0 }}>
                OPTICAL LOUPE · {loupeTarget.placeName || loupeTarget.eventTitle}
              </span>
              <h3 className="ao-section-title" style={{ fontSize: '1.6rem' }}>
                {loupeTarget.caption}
              </h3>
              <p className="ao-section-desc" style={{ marginTop: 0 }}>
                所属记忆：{loupeTarget.eventTitle}
                {loupeTarget.dateLabel ? ` · ${loupeTarget.dateLabel}` : ''}
                {loupeTarget.asset.width > 0 && loupeTarget.asset.height > 0
                  ? ` · ${loupeTarget.asset.width}×${loupeTarget.asset.height}`
                  : ''}
              </p>
              <div className="ao-loupe-card__actions">
                <button
                  type="button"
                  className="ao-loupe-card__btn ao-loupe-card__btn--primary"
                  data-testid="loupe-open-memory-btn"
                  onClick={() => {
                    const id = loupeTarget.eventId;
                    setLoupeTarget(null);
                    openMemoryById(id);
                  }}
                >
                  <span>进入所属记忆</span>
                  <ArrowUpRight size={14} />
                </button>
                <button
                  type="button"
                  className="ao-loupe-card__btn"
                  data-testid="loupe-play-cinema-btn"
                  onClick={() => {
                    const slug = loupeTarget.eventSlug || loupeTarget.eventId;
                    setLoupeTarget(null);
                    openCinemaBySlug(slug);
                  }}
                >
                  <Film size={14} />
                  <span>放映此回忆</span>
                </button>
                <button
                  type="button"
                  className="ao-loupe-card__btn"
                  onClick={() => setLoupeTarget(null)}
                >
                  <X size={14} />
                  <span>返回序章</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
