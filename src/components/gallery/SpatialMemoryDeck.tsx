import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import gsap from 'gsap';
import { ChevronDown, ChevronLeft, ChevronRight, Layers, LayoutGrid, RotateCcw } from 'lucide-react';
import {
  focalToCss,
  formatEventDateShort,
  photoCountLabel,
  SORT_LABEL,
} from '../../../shared/format';
import type { EventType, MemoryEventDTO, MemoryFacetsDTO, SortKey } from '../../../shared/types';
import { useMemories, useMemoryFacets } from '../../data/queries';
import { applyAmbient } from '../AmbientBackdrop';
import { Photo } from '../photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';
import { clamp, DUR, EASE, lerp, prefersReducedMotion } from '../../motion/tokens';
import { setShared } from '../../motion/shared';
import { navStore, type ExploreMode } from '../../state/navStore';

const PERSPECTIVE = 1450;

interface CardPose {
  ox: number;
  oy: number;
  tx: number;
  ty: number;
  tz: number;
  rotY: number;
  w: number;
  h: number;
  s3d: number;
  opacity: number;
  radius: number;
  dim: number;
  zIndex: number;
}

interface StageMetrics {
  ox: number;
  oy: number;
  poolW: number;
  cardW: number;
  cardH: number;
}

interface ArchiveRectSnap {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

const DEFAULT_FACETS: MemoryFacetsDTO = {
  type: [{ value: 'all', label: '全部类型' }],
  year: [{ value: 'all', label: '全部时间' }],
  place: [{ value: 'all', label: '全部地点' }],
  sort: (Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ value: k, label: SORT_LABEL[k] })),
};

function buildCardTransform(
  tx: number,
  ty: number,
  tz: number,
  rotY: number,
  sx: number,
  sy: number,
): string {
  return `perspective(${PERSPECTIVE}px) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale3d(${sx.toFixed(4)}, ${sy.toFixed(4)}, 1)`;
}

export function SpatialMemoryDeck() {
  const navigate = useNavigate();
  const isCompact = useIsCompactViewport(768);
  const saved = navStore.get().explore;

  const [mode, setMode] = useState<ExploreMode>(saved.mode);
  const [typeFilter, setTypeFilter] = useState<EventType | 'all'>(saved.type);
  const [placeFilter, setPlaceFilter] = useState<string>(saved.place);
  const [yearFilter, setYearFilter] = useState<string>(saved.year);
  const [sortKey, setSortKey] = useState<SortKey>(saved.sort);

  const queryParams = useMemo(
    () => ({ type: typeFilter, place: placeFilter, year: yearFilter, sort: sortKey }),
    [typeFilter, placeFilter, yearFilter, sortKey],
  );

  const { data: facetsData } = useMemoryFacets();
  const { data: memData, isLoading, isError, refetch } = useMemories(queryParams);

  const options = facetsData ?? DEFAULT_FACETS;
  const events = useMemo(() => memData?.items ?? [], [memData?.items]);
  const hasFilters = typeFilter !== 'all' || placeFilter !== 'all' || yearFilter !== 'all';

  const [activeId, setActiveId] = useState<string>(() => saved.activeEventId || '');
  const activeIdx = Math.max(
    0,
    events.findIndex((e) => e.id === activeId),
  );
  const activeEvent = events[activeIdx] ?? events[0] ?? null;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeEvent?.id ?? activeId;

  const rootRef = useRef<HTMLElement>(null);
  const poolRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const dimRefs = useRef<Map<string, HTMLElement>>(new Map());
  const imgRefs = useRef<Map<string, HTMLImageElement>>(new Map());
  const bodyRefs = useRef<Map<string, HTMLElement>>(new Map());

  const stageMetricsRef = useRef<StageMetrics>({
    ox: 720,
    oy: 450,
    poolW: 1200,
    cardW: 520,
    cardH: 420,
  });
  const posRef = useRef<{ v: number }>({ v: activeIdx });
  const snapTweenRef = useRef<gsap.core.Tween | null>(null);
  const morphTweenRef = useRef<gsap.core.Tween | null>(null);
  const isMorphingRef = useRef(false);
  const morphCleanupRafRef = useRef<number>(0);
  const livePosesRef = useRef<Map<string, CardPose>>(new Map());
  const pendingMorphRef = useRef<{
    fromMode: ExploreMode;
    interruptedPoses: Map<string, CardPose> | null;
    immPoses: Map<string, CardPose> | null;
    immMetrics: StageMetrics | null;
    archiveRects: Map<string, ArchiveRectSnap> | null;
  } | null>(null);
  const wheelTimerRef = useRef<number>(0);

  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastT: 0,
    velocity: 0,
    startPos: 0,
    locked: 'none' as 'none' | 'x' | 'y',
    moved: false,
  });

  useEffect(() => {
    navStore.patchExplore({
      mode,
      activeEventId: activeEvent?.id ?? activeId,
      type: typeFilter,
      place: placeFilter,
      year: yearFilter,
      sort: sortKey,
    });
  }, [mode, activeEvent?.id, activeId, typeFilter, placeFilter, yearFilter, sortKey]);

  useEffect(() => {
    if (activeEvent?.cover) {
      applyAmbient(activeEvent.cover, { layer: 'page-primary', label: activeEvent.title });
    }
  }, [activeEvent?.cover, activeEvent?.title]);

  const measureStage = useCallback((): StageMetrics => {
    const pool = poolRef.current;
    if (!pool) return stageMetricsRef.current;
    const pr = pool.getBoundingClientRect();
    const poolW = pool.clientWidth || window.innerWidth;
    const poolH = pool.clientHeight || window.innerHeight * 0.7;
    let cardW = clamp(poolW * 0.39, 270, 540);
    let cardH = clamp(window.innerHeight * 0.54, 290, 486);
    const sampleCard = events.length > 0 ? cardRefs.current.get(events[0].id) : null;
    if (sampleCard && sampleCard.offsetWidth > 0 && sampleCard.offsetHeight > 0) {
      cardW = sampleCard.offsetWidth;
      cardH = sampleCard.offsetHeight;
    }
    const next: StageMetrics = {
      ox: pr.left + poolW / 2,
      oy: pr.top + poolH / 2,
      poolW,
      cardW,
      cardH,
    };
    stageMetricsRef.current = next;
    return next;
  }, [events]);

  const getCarouselTransform = useCallback((i: number, p: number, stageW: number, cardW: number) => {
    const d = i - p;
    const absD = Math.abs(d);
    const w = cardW || clamp(stageW * 0.39, 270, 540);
    const stepRatio = stageW < 640 ? 0.68 : 0.82;
    const step1 = w * stepRatio;
    const step2 = w * (stageW < 640 ? 0.32 : 0.44);
    const tx = Math.sign(d) * (Math.min(absD, 1) * step1 + Math.max(0, absD - 1) * step2);
    const ty = Math.min(absD, 2) * 8;
    const tz = -Math.min(absD, 2.6) * 175;
    const rotY = clamp(-d * 19, -34, 34);
    const scale = clamp(1 - Math.min(absD, 2.5) * 0.155, 0.58, 1);
    const opacity = absD > 2.35 ? 0 : absD <= 1.25 ? 1 : clamp(1 - (absD - 1.25) * 0.85, 0, 1);
    const zIndex = Math.round(40 - absD * 10);
    const dim = clamp(absD * 0.28, 0, 0.48);
    const interactive = absD <= 1.85;
    return { tx, ty, tz, rotY, scale, opacity, zIndex, dim, interactive };
  }, []);

  const renderCarouselAt = useCallback(
    (p: number, metricsOverride?: StageMetrics) => {
      const m = metricsOverride ?? stageMetricsRef.current;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        const el = cardRefs.current.get(ev.id);
        if (!el) continue;
        const t = getCarouselTransform(i, p, m.poolW, m.cardW);
        el.style.transform = buildCardTransform(t.tx, t.ty, t.tz, t.rotY, t.scale, t.scale);
        el.style.opacity = t.opacity.toFixed(4);
        el.style.zIndex = String(t.zIndex);
        el.style.visibility = t.opacity <= 0.002 ? 'hidden' : 'visible';
        el.style.pointerEvents = t.interactive ? 'auto' : 'none';
        el.dataset.focused = Math.abs(i - p) < 0.45 ? 'true' : 'false';
        const dimEl = dimRefs.current.get(ev.id);
        if (dimEl) dimEl.style.opacity = t.dim.toFixed(3);
      }
    },
    [events, getCarouselTransform],
  );

  const clearMorphInlineStyles = useCallback(() => {
    const pool = poolRef.current;
    if (pool) pool.style.minHeight = '';
    for (let i = 0; i < events.length; i++) {
      const id = events[i].id;
      const el = cardRefs.current.get(id);
      if (el) {
        el.style.position = '';
        el.style.left = '';
        el.style.top = '';
        el.style.width = '';
        el.style.height = '';
        el.style.margin = '';
        el.style.borderRadius = '';
        el.style.transform = '';
        el.style.opacity = '';
        el.style.zIndex = '';
        el.style.visibility = '';
      }
      const img = imgRefs.current.get(id);
      if (img) {
        img.style.position = '';
        img.style.left = '';
        img.style.top = '';
        img.style.width = '';
        img.style.height = '';
        img.style.marginLeft = '';
        img.style.marginTop = '';
        img.style.maxWidth = '';
        img.style.objectFit = '';
        img.style.transform = '';
      }
      const body = bodyRefs.current.get(id);
      if (body) {
        body.style.transformOrigin = '';
        body.style.transform = '';
      }
    }
  }, [events]);

  const syncActiveFromPos = useCallback(
    (p: number) => {
      if (events.length === 0) return;
      const idx = clamp(Math.round(p), 0, events.length - 1);
      const ev = events[idx];
      if (ev && ev.id !== activeIdRef.current) {
        activeIdRef.current = ev.id;
        setActiveId(ev.id);
      }
    },
    [events],
  );

  const animateCarouselTo = useCallback(
    (targetIndex: number) => {
      if (events.length === 0) return;
      const clamped = clamp(targetIndex, 0, events.length - 1);
      snapTweenRef.current?.kill();

      const targetEvent = events[clamped];
      if (targetEvent && targetEvent.id !== activeIdRef.current) {
        activeIdRef.current = targetEvent.id;
        setActiveId(targetEvent.id);
      }

      if (prefersReducedMotion()) {
        posRef.current.v = clamped;
        renderCarouselAt(clamped);
        return;
      }

      const dist = Math.abs(clamped - posRef.current.v);
      const dur = clamp(0.36 + dist * 0.11, 0.36, 0.6);
      snapTweenRef.current = gsap.to(posRef.current, {
        v: clamped,
        duration: dur,
        ease: EASE.out,
        onUpdate: () => {
          renderCarouselAt(posRef.current.v);
          syncActiveFromPos(posRef.current.v);
        },
        onComplete: () => {
          snapTweenRef.current = null;
          posRef.current.v = clamped;
          renderCarouselAt(clamped);
        },
      });
    },
    [events, renderCarouselAt, syncActiveFromPos],
  );

  const setMorphingClass = useCallback((active: boolean) => {
    const target = rootRef.current?.closest('.explore') ?? rootRef.current;
    target?.classList.toggle('explore--morphing', active);
  }, []);

  const switchMode = useCallback(
    (nextMode: ExploreMode) => {
      if (nextMode === mode) return;

      window.cancelAnimationFrame(morphCleanupRafRef.current);
      setMorphingClass(true);

      snapTweenRef.current?.kill();
      snapTweenRef.current = null;

      let interruptedPoses: Map<string, CardPose> | null = null;
      if (isMorphingRef.current && morphTweenRef.current) {
        morphTweenRef.current.kill();
        morphTweenRef.current = null;
        isMorphingRef.current = false;
        interruptedPoses = new Map(livePosesRef.current);
      }

      let immPoses: Map<string, CardPose> | null = null;
      let immMetrics: StageMetrics | null = null;
      let archiveRects: Map<string, ArchiveRectSnap> | null = null;

      if (!interruptedPoses) {
        if (mode === 'immersive') {
          const m = measureStage();
          immMetrics = m;
          immPoses = new Map();
          const p = posRef.current.v;
          events.forEach((ev, i) => {
            const t = getCarouselTransform(i, p, m.poolW, m.cardW);
            immPoses!.set(ev.id, {
              ox: m.ox,
              oy: m.oy,
              tx: t.tx,
              ty: t.ty,
              tz: t.tz,
              rotY: t.rotY,
              w: m.cardW,
              h: m.cardH,
              s3d: t.scale,
              opacity: t.opacity,
              radius: 24,
              dim: t.dim,
              zIndex: ev.id === activeEvent?.id ? 45 : t.zIndex,
            });
          });
        } else {
          archiveRects = new Map();
          events.forEach((ev) => {
            const el = cardRefs.current.get(ev.id);
            if (!el) return;
            const r = el.getBoundingClientRect();
            archiveRects!.set(ev.id, {
              cx: r.left + r.width / 2,
              cy: r.top + r.height / 2,
              w: r.width,
              h: r.height,
            });
          });
        }
      }

      pendingMorphRef.current = {
        fromMode: mode,
        interruptedPoses,
        immPoses,
        immMetrics,
        archiveRects,
      };

      if (nextMode === 'immersive') {
        navStore.patchExplore({ scrollY: window.scrollY });
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }

      setMode(nextMode);
    },
    [mode, events, measureStage, getCarouselTransform, activeEvent?.id, setMorphingClass],
  );

  // Execute continuous zero-jump View Morph synchronously before browser paint
  useLayoutEffect(() => {
    const pool = poolRef.current;
    const root = rootRef.current;
    if (!pool || !root) return;

    const pending = pendingMorphRef.current;
    pendingMorphRef.current = null;

    clearMorphInlineStyles();

    const applyArchiveSteady = () => {
      events.forEach((ev) => {
        const el = cardRefs.current.get(ev.id);
        if (!el) return;
        el.style.pointerEvents = 'auto';
        el.style.visibility = 'visible';
        el.dataset.focused = ev.id === activeEvent?.id ? 'true' : 'false';
        const dimEl = dimRefs.current.get(ev.id);
        if (dimEl) dimEl.style.opacity = '0';
      });
    };

    if (!pending || prefersReducedMotion() || events.length === 0) {
      if (mode === 'immersive') {
        const m = measureStage();
        const targetIdx = clamp(activeIdx, 0, Math.max(0, events.length - 1));
        posRef.current.v = targetIdx;
        renderCarouselAt(targetIdx, m);
      } else {
        applyArchiveSteady();
      }
      morphCleanupRafRef.current = requestAnimationFrame(() => {
        setMorphingClass(false);
      });
      return;
    }

    setMorphingClass(true);

    let ox = stageMetricsRef.current.ox;
    let oy = stageMetricsRef.current.oy;
    let baseW = stageMetricsRef.current.cardW;
    let baseH = stageMetricsRef.current.cardH;

    const fromMap = new Map<string, CardPose>();
    const toMap = new Map<string, CardPose>();

    if (mode === 'archive') {
      const gridPoolH = pool.offsetHeight;
      const destRects = new Map<string, ArchiveRectSnap>();
      events.forEach((ev) => {
        const el = cardRefs.current.get(ev.id);
        if (!el) return;
        const r = el.getBoundingClientRect();
        destRects.set(ev.id, {
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
          w: r.width,
          h: r.height,
        });
      });

      if (pending.interruptedPoses && pending.interruptedPoses.size > 0) {
        const firstPose = pending.interruptedPoses.values().next().value!;
        ox = firstPose.ox;
        oy = firstPose.oy;
        pending.interruptedPoses.forEach((pose, id) => fromMap.set(id, pose));
      } else if (pending.immPoses && pending.immMetrics) {
        ox = pending.immMetrics.ox;
        oy = pending.immMetrics.oy;
        baseW = pending.immMetrics.cardW;
        baseH = pending.immMetrics.cardH;
        pending.immPoses.forEach((pose, id) => fromMap.set(id, pose));
      }

      events.forEach((ev) => {
        const d = destRects.get(ev.id);
        if (!d) return;
        const isFocused = ev.id === activeEvent?.id;
        toMap.set(ev.id, {
          ox,
          oy,
          tx: d.cx - ox,
          ty: d.cy - oy,
          tz: 0,
          rotY: 0,
          w: d.w,
          h: d.h,
          s3d: 1,
          opacity: 1,
          radius: 18,
          dim: 0,
          zIndex: isFocused ? 45 : 12,
        });
      });

      if (gridPoolH > 0) pool.style.minHeight = `${gridPoolH}px`;
    } else {
      const targetIdx = clamp(activeIdx, 0, Math.max(0, events.length - 1));
      posRef.current.v = targetIdx;
      const m = measureStage();
      ox = m.ox;
      oy = m.oy;
      baseW = m.cardW;
      baseH = m.cardH;

      events.forEach((ev, i) => {
        const isFocused = ev.id === activeEvent?.id;
        const t = getCarouselTransform(i, targetIdx, m.poolW, m.cardW);
        toMap.set(ev.id, {
          ox,
          oy,
          tx: t.tx,
          ty: t.ty,
          tz: t.tz,
          rotY: t.rotY,
          w: m.cardW,
          h: m.cardH,
          s3d: t.scale,
          opacity: t.opacity,
          radius: 24,
          dim: t.dim,
          zIndex: isFocused ? 45 : t.zIndex,
        });

        if (pending.interruptedPoses?.has(ev.id)) {
          const prev = pending.interruptedPoses.get(ev.id)!;
          fromMap.set(ev.id, {
            ...prev,
            ox,
            oy,
            tx: prev.tx + (prev.ox - ox),
            ty: prev.ty + (prev.oy - oy),
          });
        } else if (pending.archiveRects?.has(ev.id)) {
          const a = pending.archiveRects.get(ev.id)!;
          fromMap.set(ev.id, {
            ox,
            oy,
            tx: a.cx - ox,
            ty: a.cy - oy,
            tz: 0,
            rotY: 0,
            w: a.w,
            h: a.h,
            s3d: 1,
            opacity: 1,
            radius: 18,
            dim: 0,
            zIndex: isFocused ? 45 : 12,
          });
        }
      });
    }

    interface MorphItem {
      id: string;
      el: HTMLElement;
      dimEl: HTMLElement | null;
      imgEl: HTMLImageElement | null;
      bodyEl: HTMLElement | null;
      from: CardPose;
      to: CardPose;
      aspect: number;
      fx: number;
      fy: number;
      iwBase: number;
      ihBase: number;
      delay: number;
    }

    const items: MorphItem[] = [];
    const baseLeft = `${(ox - baseW / 2).toFixed(3)}px`;
    const baseTop = `${(oy - baseH / 2).toFixed(3)}px`;
    const baseWStr = `${baseW.toFixed(3)}px`;
    const baseHStr = `${baseH.toFixed(3)}px`;

    events.forEach((ev, i) => {
      const el = cardRefs.current.get(ev.id);
      const from = fromMap.get(ev.id);
      const to = toMap.get(ev.id);
      if (!el || !from || !to) return;

      const aspect = ev.cover ? ev.cover.width / Math.max(1, ev.cover.height) : 1.5;
      const effFocal = resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact);
      const fx = effFocal.x;
      const fy = effFocal.y;
      const iwBase = Math.max(baseW, baseH * aspect);
      const ihBase = Math.max(baseH, baseW / aspect);

      el.style.position = 'fixed';
      el.style.left = baseLeft;
      el.style.top = baseTop;
      el.style.width = baseWStr;
      el.style.height = baseHStr;
      el.style.margin = '0';
      el.style.borderRadius = mode === 'archive' ? '18px' : '24px';
      el.style.pointerEvents = 'none';
      el.style.visibility = 'visible';

      const imgEl = imgRefs.current.get(ev.id) ?? null;
      if (imgEl) {
        imgEl.style.position = 'absolute';
        imgEl.style.left = '50%';
        imgEl.style.top = '50%';
        imgEl.style.width = `${iwBase.toFixed(3)}px`;
        imgEl.style.height = `${ihBase.toFixed(3)}px`;
        imgEl.style.marginLeft = `${(-iwBase / 2).toFixed(3)}px`;
        imgEl.style.marginTop = `${(-ihBase / 2).toFixed(3)}px`;
        imgEl.style.maxWidth = 'none';
        imgEl.style.objectFit = 'fill';
      }

      const bodyEl = bodyRefs.current.get(ev.id) ?? null;
      if (bodyEl) {
        bodyEl.style.transformOrigin = 'left bottom';
      }

      const isFocused = ev.id === activeEvent?.id;
      items.push({
        id: ev.id,
        el,
        dimEl: dimRefs.current.get(ev.id) ?? null,
        imgEl,
        bodyEl,
        from,
        to,
        aspect,
        fx,
        fy,
        iwBase,
        ihBase,
        delay: isFocused ? 0 : Math.min(i, 5) * 0.022,
      });
    });

    const easeFn = gsap.parseEase(EASE.morph);
    const totalDur = DUR.morph + 0.11;

    const renderMorphTick = (globalTime: number) => {
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        const rawP = clamp((globalTime - it.delay) / DUR.morph, 0, 1);
        const p = easeFn(rawP);
        const { from, to } = it;

        const w = lerp(from.w, to.w, p);
        const h = lerp(from.h, to.h, p);
        const tx = lerp(from.tx, to.tx, p);
        const ty = lerp(from.ty, to.ty, p);
        const tz = lerp(from.tz, to.tz, p);
        const rotY = lerp(from.rotY, to.rotY, p);
        const s3d = lerp(from.s3d, to.s3d, p);
        const opacity = lerp(from.opacity, to.opacity, p);
        const radius = lerp(from.radius, to.radius, p);
        const dim = lerp(from.dim, to.dim, p);
        const zIndex = it.id === activeEvent?.id ? 45 : Math.round(lerp(from.zIndex, to.zIndex, p));

        livePosesRef.current.set(it.id, {
          ox,
          oy,
          tx,
          ty,
          tz,
          rotY,
          w,
          h,
          s3d,
          opacity,
          radius,
          dim,
          zIndex,
        });

        const rx = w / baseW;
        const ry = h / baseH;
        const sx = rx * s3d;
        const sy = ry * s3d;

        it.el.style.transform = buildCardTransform(tx, ty, tz, rotY, sx, sy);
        it.el.style.opacity = opacity.toFixed(4);
        it.el.style.zIndex = String(zIndex);
        const hidden = opacity <= 0.002;
        it.el.style.visibility = hidden ? 'hidden' : 'visible';
        if (hidden) continue;

        if (it.dimEl) it.dimEl.style.opacity = dim.toFixed(3);

        if (it.imgEl) {
          const iw = Math.max(w, h * it.aspect);
          const ih = Math.max(h, w / it.aspect);
          const ix = (w - iw) * (it.fx - 0.5);
          const iy = (h - ih) * (it.fy - 0.5);
          it.imgEl.style.transform = `translate(${(ix / rx).toFixed(2)}px, ${(iy / ry).toFixed(2)}px) scale(${(iw / (it.iwBase * rx)).toFixed(4)}, ${(ih / (it.ihBase * ry)).toFixed(4)})`;
        }

        if (it.bodyEl) {
          it.bodyEl.style.transform = `scale(${(1 / rx).toFixed(4)}, ${(1 / ry).toFixed(4)})`;
        }
      }
    };

    isMorphingRef.current = true;
    renderMorphTick(0);

    const clock = { t: 0 };
    morphTweenRef.current = gsap.to(clock, {
      t: totalDur,
      duration: totalDur,
      ease: 'none',
      onUpdate: () => {
        renderMorphTick(clock.t);
      },
      onComplete: () => {
        morphTweenRef.current = null;
        isMorphingRef.current = false;
        livePosesRef.current.clear();

        clearMorphInlineStyles();
        if (mode === 'immersive') {
          const m = measureStage();
          renderCarouselAt(posRef.current.v, m);
        } else {
          applyArchiveSteady();
        }

        morphCleanupRafRef.current = requestAnimationFrame(() => {
          setMorphingClass(false);
        });
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, events.length]);

  useEffect(() => {
    const syncLayout = () => {
      if (isMorphingRef.current) {
        morphTweenRef.current?.kill();
        morphTweenRef.current = null;
        isMorphingRef.current = false;
        livePosesRef.current.clear();
        clearMorphInlineStyles();
        if (mode === 'immersive') {
          const m = measureStage();
          const clamped = clamp(posRef.current.v, 0, Math.max(0, events.length - 1));
          posRef.current.v = clamped;
          renderCarouselAt(clamped, m);
        }
        morphCleanupRafRef.current = requestAnimationFrame(() => {
          setMorphingClass(false);
        });
        return;
      }
      if (mode === 'immersive') {
        const m = measureStage();
        renderCarouselAt(posRef.current.v, m);
      }
    };

    if (
      mode === 'immersive' &&
      !isMorphingRef.current &&
      !snapTweenRef.current &&
      !dragRef.current.active
    ) {
      const m = measureStage();
      const clamped = clamp(activeIdx, 0, Math.max(0, events.length - 1));
      posRef.current.v = clamped;
      renderCarouselAt(clamped, m);
    }

    window.addEventListener('resize', syncLayout);
    return () => window.removeEventListener('resize', syncLayout);
  }, [mode, events, activeIdx, measureStage, renderCarouselAt, clearMorphInlineStyles, setMorphingClass]);

  useEffect(() => {
    if (mode !== 'immersive') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        animateCarouselTo(Math.round(posRef.current.v) - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        animateCarouselTo(Math.round(posRef.current.v) + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, animateCarouselTo]);

  useEffect(() => {
    const pool = poolRef.current;
    if (!pool || mode !== 'immersive') return;
    const onWheel = (e: WheelEvent) => {
      if (isMorphingRef.current || events.length <= 1) return;
      const dominantX = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const shiftY = e.shiftKey && Math.abs(e.deltaY) > 0;
      if (!dominantX && !shiftY) return;
      e.preventDefault();
      snapTweenRef.current?.kill();

      const delta = dominantX ? e.deltaX : e.deltaY;
      const stepPx = clamp(stageMetricsRef.current.poolW * 0.36, 220, 420);
      posRef.current.v = clamp(posRef.current.v + delta / stepPx, -0.25, events.length - 0.75);
      renderCarouselAt(posRef.current.v);
      syncActiveFromPos(posRef.current.v);

      window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = window.setTimeout(() => {
        animateCarouselTo(Math.round(posRef.current.v));
      }, 110);
    };
    pool.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      pool.removeEventListener('wheel', onWheel);
      window.clearTimeout(wheelTimerRef.current);
    };
  }, [mode, events.length, renderCarouselAt, syncActiveFromPos, animateCarouselTo]);

  useEffect(() => {
    const exploreEl = rootRef.current?.closest('.explore') ?? null;
    return () => {
      snapTweenRef.current?.kill();
      morphTweenRef.current?.kill();
      isMorphingRef.current = false;
      window.clearTimeout(wheelTimerRef.current);
      window.cancelAnimationFrame(morphCleanupRafRef.current);
      exploreEl?.classList.remove('explore--morphing');
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'immersive' || isMorphingRef.current || e.button !== 0 || events.length <= 1) return;
    if ((e.target as HTMLElement).closest('button.exp-arrow, .exp-dots')) return;
    snapTweenRef.current?.kill();
    measureStage();
    const d = dragRef.current;
    d.active = true;
    d.pointerId = e.pointerId;
    d.startX = e.clientX;
    d.startY = e.clientY;
    d.lastX = e.clientX;
    d.lastT = performance.now();
    d.velocity = 0;
    d.startPos = posRef.current.v;
    d.locked = 'none';
    d.moved = false;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || mode !== 'immersive') return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.locked === 'none') {
      if (Math.hypot(dx, dy) < 6) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15 && e.pointerType === 'touch') {
        d.locked = 'y';
        d.active = false;
        return;
      }
      d.locked = 'x';
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add('is-dragging');
    }
    if (d.locked !== 'x') return;

    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.velocity = d.velocity * 0.6 + ((e.clientX - d.lastX) / dt) * 0.4;
    d.lastX = e.clientX;
    d.lastT = now;

    const stepPx = clamp(stageMetricsRef.current.poolW * 0.34, 210, 420);
    let nextPos = d.startPos - dx / stepPx;
    if (nextPos < 0) nextPos *= 0.28;
    else if (nextPos > events.length - 1) {
      nextPos = events.length - 1 + (nextPos - (events.length - 1)) * 0.28;
    }
    posRef.current.v = nextPos;
    renderCarouselAt(nextPos);
    syncActiveFromPos(nextPos);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active) return;
    d.active = false;
    e.currentTarget.classList.remove('is-dragging');
    if (e.currentTarget.hasPointerCapture?.(d.pointerId)) {
      e.currentTarget.releasePointerCapture(d.pointerId);
    }
    if (d.locked === 'x') {
      const fling = clamp(-d.velocity * 0.24, -1.6, 1.6);
      const target = clamp(Math.round(posRef.current.v + fling), 0, events.length - 1);
      animateCarouselTo(target);
      window.setTimeout(() => {
        dragRef.current.moved = false;
      }, 60);
    }
  };

  const openMemory = (ev: MemoryEventDTO, cardEl?: HTMLElement | null) => {
    navStore.setFrom('explore');
    navStore.patchExplore({
      sublens: 'spatial',
      mode,
      activeEventId: ev.id,
      scrollY: window.scrollY,
    });
    const img = cardEl?.querySelector('img') as HTMLImageElement | null;
    if (img) {
      const focal = resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact);
      setShared(`event-${ev.id}`, img, mode === 'immersive' ? 24 : 18, focalToCss(focal));
    }
    navigate(`/memory/${ev.id}`, { state: { from: 'explore' } });
  };

  const handleCardClick = (ev: MemoryEventDTO, i: number, el: HTMLElement) => {
    if (dragRef.current.moved || isMorphingRef.current) return;
    if (mode === 'immersive') {
      const current = Math.round(posRef.current.v);
      if (i !== current) {
        animateCarouselTo(i);
        return;
      }
      openMemory(ev, el);
    } else {
      setActiveId(ev.id);
      openMemory(ev, el);
    }
  };

  const clearFilters = () => {
    setTypeFilter('all');
    setPlaceFilter('all');
    setYearFilter('all');
    setSortKey('newest');
  };

  return (
    <section ref={rootRef} className="spatial-deck" data-testid="explore-spatial-deck">
      <div className="spatial-deck__bar">
        <div className="mode-switch glass" role="tablist" aria-label="记忆空间视图切换">
          <span
            className="mode-switch__pill"
            aria-hidden="true"
            style={{
              transform: mode === 'immersive' ? 'translate3d(0,0,0)' : 'translate3d(100%,0,0)',
            }}
          />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'immersive'}
            className={`mode-switch__btn ${mode === 'immersive' ? 'is-active' : ''}`}
            onClick={() => switchMode('immersive')}
          >
            <Layers size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>3D 空间</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'archive'}
            className={`mode-switch__btn ${mode === 'archive' ? 'is-active' : ''}`}
            onClick={() => switchMode('archive')}
          >
            <LayoutGrid size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>记忆卡片</span>
          </button>
        </div>

        <div className="archive-filters" role="region" aria-label="记忆空间筛选">
          <FilterSelect
            label="事件类型"
            value={typeFilter}
            options={options.type}
            onChange={(v) => setTypeFilter(v as EventType | 'all')}
          />
          <FilterSelect
            label="地点"
            value={placeFilter}
            options={options.place}
            onChange={setPlaceFilter}
          />
          <FilterSelect
            label="时间"
            value={yearFilter}
            options={options.year}
            onChange={setYearFilter}
          />
          <FilterSelect
            label="排序"
            value={sortKey}
            options={options.sort}
            onChange={(v) => setSortKey(v as SortKey)}
          />
          {hasFilters && (
            <button type="button" className="filter-reset glass" onClick={clearFilters}>
              <RotateCcw size={13} />
              <span>重置</span>
            </button>
          )}
        </div>
      </div>

      {isError ? (
        <div className="explore__empty">
          <p className="explore__empty-title">加载记忆空间失败</p>
          <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
            <RotateCcw size={14} />
            <span>重新加载</span>
          </button>
        </div>
      ) : isLoading && !memData ? (
        <div className="explore__empty">
          <p className="explore__empty-desc">正在加载 3D 记忆空间…</p>
        </div>
      ) : events.length === 0 ? (
        <div className="explore__empty">
          <p className="explore__empty-title">
            {hasFilters ? '当前筛选条件下暂无记忆' : '记忆空间暂为空'}
          </p>
          {hasFilters && (
            <button type="button" className="btn btn--ghost" onClick={clearFilters}>
              <RotateCcw size={14} />
              <span>显示全部记忆</span>
            </button>
          )}
        </div>
      ) : (
        <div
          ref={poolRef}
          className={`exp-pool exp-pool--${mode}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        >
          {events.map((ev, i) => {
            const isFocused = ev.id === activeEvent?.id;
            return (
              <article
                key={ev.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(ev.id, el);
                  else cardRefs.current.delete(ev.id);
                }}
                data-event-id={ev.id}
                data-focused={isFocused ? 'true' : 'false'}
                className={`exp-card ${isFocused ? 'is-focused' : ''}`}
                tabIndex={0}
                role="button"
                aria-label={`${ev.title}，${formatEventDateShort(ev)}，${photoCountLabel(ev)}`}
                onClick={(e) => handleCardClick(ev, i, e.currentTarget)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCardClick(ev, i, e.currentTarget);
                  }
                }}
                onMouseEnter={() => {
                  if (mode === 'archive' && !isMorphingRef.current) {
                    applyAmbient(ev.cover, { layer: 'hover-preview', label: ev.title });
                  }
                }}
              >
                {ev.cover ? (
                  <Photo
                    ref={(el) => {
                      if (el) imgRefs.current.set(ev.id, el);
                      else imgRefs.current.delete(ev.id);
                    }}
                    media={ev.cover}
                    sizes="(max-width: 768px) 90vw, 42vw"
                    priority={i < 3}
                    position={focalToCss(
                      resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact),
                    )}
                    className="exp-card__img"
                  />
                ) : (
                  <div className="exp-card__img" style={{ background: 'rgba(24,28,38,0.85)' }} />
                )}
                <div className="exp-card__scrim" aria-hidden="true" />
                <div
                  ref={(el) => {
                    if (el) dimRefs.current.set(ev.id, el);
                    else dimRefs.current.delete(ev.id);
                  }}
                  className="exp-card__dim"
                  aria-hidden="true"
                />
                <div
                  ref={(el) => {
                    if (el) bodyRefs.current.set(ev.id, el);
                    else bodyRefs.current.delete(ev.id);
                  }}
                  className="exp-card__body"
                >
                  <h2 className="exp-card__title">{ev.shortTitle}</h2>
                  {ev.tags.length > 0 && <p className="exp-card__tags">{ev.tags.join(' · ')}</p>}
                  <p className="exp-card__meta">
                    {photoCountLabel(ev)} · {formatEventDateShort(ev)}
                    {ev.place ? ` · ${ev.place.name}` : ''}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {mode === 'immersive' && events.length > 0 && (
        <div className="exp-controls" aria-label="轮播控制">
          <button
            type="button"
            className="exp-arrow glass"
            aria-label="上一组记忆"
            disabled={activeIdx <= 0}
            onClick={() => animateCarouselTo(activeIdx - 1)}
          >
            <ChevronLeft size={17} strokeWidth={1.8} />
          </button>

          <div className="exp-dots" role="tablist" aria-label="选择记忆">
            {events.slice(0, 18).map((ev, i) => (
              <button
                key={ev.id}
                type="button"
                role="tab"
                aria-selected={i === activeIdx}
                aria-label={ev.title}
                className={`exp-dot ${i === activeIdx ? 'is-active' : ''}`}
                onClick={() => animateCarouselTo(i)}
              />
            ))}
          </div>

          <button
            type="button"
            className="exp-arrow glass"
            aria-label="下一组记忆"
            disabled={activeIdx >= events.length - 1}
            onClick={() => animateCarouselTo(activeIdx + 1)}
          >
            <ChevronRight size={17} strokeWidth={1.8} />
          </button>
        </div>
      )}
    </section>
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const safeOptions =
    value && !options.some((o) => o.value === value)
      ? [...options, { value, label: value }]
      : options;

  return (
    <label className="filter-select glass">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {safeOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={13} strokeWidth={1.8} className="filter-select__icon" aria-hidden="true" />
    </label>
  );
}
