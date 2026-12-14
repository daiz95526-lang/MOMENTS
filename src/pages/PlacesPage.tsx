import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Compass,
  Globe2,
  Images,
  List,
  MapPin,
  MapPinOff,
  Minus,
  Moon,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import {
  buildCinemaPlayUrl,
  buildExploreUrl,
  buildTimelineUrlForEvent,
} from '../navigation/memoryContext';
import {
  focalToCss,
  formatEventDateShort,
  photoCountLabel,
  typeLabel,
} from '../../shared/format';
import {
  cameraDistanceForScale,
  clusterLocationsForDistance,
  computeClusterExpandDistance,
  computeInitialGlobeCamera,
  formatCoordProvenanceLabel,
  formatLatLngShort,
  scaleFromCameraDistance,
  type SpatialMarkerCluster,
  type SpatialScale,
} from '../../shared/places';
import type { MemoryEventDTO, PlaceLocationSummaryDTO } from '../../shared/types';
import { archiveRepository, DATA_MODE } from '../data/archiveClient';
import { useAuthMe, useMemoryDetail, usePlacesOverview } from '../data/queries';
import { resolveAmbientPalette } from '../../shared/ambient';
import { AmbientBackdrop, applyAmbient } from '../components/AmbientBackdrop';
import { MemoryCurationDrawer } from '../components/curation/MemoryCurationDrawer';
import { Photo } from '../components/photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../components/photo/useResponsiveFocal';
import { openPhotoViewer } from '../components/viewer/photoViewer';
import {
  EarthGlobeEngine,
  isWebGLAvailable,
  type GlobeCameraPose,
  type GlobeEngineDiagnostics,
  type ProjectedAnchor,
} from '../components/globe/EarthGlobeEngine';
import { setShared } from '../motion/shared';
import { prefersReducedMotion } from '../motion/tokens';
import { navStore, type PlacesScope } from '../state/navStore';
import { ui } from '../state/ui';
import { useRenderQualitySnapshot } from '../quality/renderQuality';
import './PlacesPage.css';

declare global {
  interface Window {
    __MOMENTS_FORCE_NO_WEBGL__?: boolean;
  }
}

const SCALE_OPTIONS: Array<{ id: SpatialScale; label: string }> = [
  { id: 'globe', label: '全球' },
  { id: 'region', label: '区域' },
  { id: 'city', label: '地点' },
];

export function PlacesPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isCompact = useIsCompactViewport(768);
  const qualitySnap = useRenderQualitySnapshot();
  const qualityPrefRef = useRef(qualitySnap.preference);
  qualityPrefRef.current = qualitySnap.preference;
  const { data: authMe } = useAuthMe();
  const canCurate =
    DATA_MODE === 'api' && Boolean(authMe?.authenticated && authMe.role === 'owner');

  const { data: overview, isLoading, isError, refetch } = usePlacesOverview();

  const initialNav = useMemo(() => navStore.get().places, []);

  // Primary Spatial Discovery state
  const [scope, setScope] = useState<PlacesScope>(initialNav.scope);
  const [selectedLocationId, setSelectedLocationId] = useState<string>(
    initialNav.selectedLocationId,
  );
  const [activeEventId, setActiveEventId] = useState<string>(initialNav.activeEventId);
  const [lightingMode, setLightingMode] = useState<'cinematic' | 'daynight'>(
    initialNav.lightingMode,
  );
  const [cloudsEnabled, setCloudsEnabled] = useState(true);
  const [popoverOpen, setPopoverOpen] = useState<boolean>(() => Boolean(initialNav.selectedLocationId));
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [filterToSelectedPlace, setFilterToSelectedPlace] = useState(false);
  const [curateSlug, setCurateSlug] = useState<string | null>(null);
  const [mobileDrawerExpanded, setMobileDrawerExpanded] = useState(false);

  // Camera distance quantization for progressive clustering without 60fps React churn
  const [clusterDistanceBucket, setClusterDistanceBucket] = useState<number>(
    initialNav.cameraDistance ?? 3.15,
  );
  const [activeScale, setActiveScale] = useState<SpatialScale>(initialNav.scale);
  const [cameraReadout, setCameraReadout] = useState<GlobeCameraPose>({
    lat: initialNav.cameraLat ?? 26,
    lng: initialNav.cameraLng ?? 112,
    distance: initialNav.cameraDistance ?? 3.15,
  });

  // WebGL & fallback status
  const forceFallback =
    searchParams.get('fallback') === 'list' ||
    (typeof window !== 'undefined' && Boolean(window.__MOMENTS_FORCE_NO_WEBGL__));
  const [webglStatus, setWebglStatus] = useState<'active' | 'unavailable' | 'lost'>(() =>
    forceFallback || !isWebGLAvailable() ? 'unavailable' : 'active',
  );
  const [engineDiag, setEngineDiag] = useState<GlobeEngineDiagnostics | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Refs for zero-rerender 60fps globe + marker + Spatial Memory Popover DOM projection
  const globeHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<EarthGlobeEngine | null>(null);
  const markerElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const popoverWrapRef = useRef<HTMLDivElement>(null);
  const popoverCardRef = useRef<HTMLDivElement>(null);
  const popoverLineRef = useRef<SVGLineElement>(null);
  const popoverDotRef = useRef<SVGCircleElement>(null);
  const popoverRingRef = useRef<SVGCircleElement>(null);
  const popoverAnchorKeyRef = useRef<string | null>(null);
  const popoverOpenRef = useRef<boolean>(popoverOpen);
  const isCompactRef = useRef<boolean>(isCompact);
  const ribbonRef = useRef<HTMLDivElement>(null);
  const cardElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const latestPoseRef = useRef<GlobeCameraPose>(cameraReadout);
  const persistTimerRef = useRef<number | null>(null);
  const initializedPoseRef = useRef(false);
  const restoredScrollRef = useRef(false);

  const locations = useMemo(() => overview?.locations ?? [], [overview?.locations]);
  const unlocatedEvents = useMemo(
    () => overview?.unlocated.events ?? [],
    [overview?.unlocated.events],
  );

  const locationById = useMemo(
    () => new Map(locations.map((loc) => [loc.id, loc])),
    [locations],
  );

  // Compute natural initial camera pose based on actual travel footprint
  const defaultGlobePose = useMemo(() => computeInitialGlobeCamera(locations), [locations]);

  // All located events flattened in deterministic location order
  const allLocatedEvents = useMemo(() => {
    const out: MemoryEventDTO[] = [];
    for (const loc of locations) {
      for (const ev of loc.events) out.push(ev);
    }
    return out;
  }, [locations]);

  // Keep selectedLocationId valid when data changes (e.g., after curation edits)
  const effectiveLocationId =
    selectedLocationId && locationById.has(selectedLocationId) ? selectedLocationId : '';
  const selectedLocation: PlaceLocationSummaryDTO | null = effectiveLocationId
    ? locationById.get(effectiveLocationId) ?? null
    : null;

  // Ribbon events list according to scope & optional place filter
  const ribbonEvents = useMemo(() => {
    if (scope === 'unlocated') return unlocatedEvents;
    if (filterToSelectedPlace && selectedLocation) return selectedLocation.events;
    return allLocatedEvents;
  }, [scope, unlocatedEvents, filterToSelectedPlace, selectedLocation, allLocatedEvents]);

  const activeEvent = useMemo(() => {
    if (ribbonEvents.length === 0) return null;
    return ribbonEvents.find((e) => e.id === activeEventId) ?? ribbonEvents[0];
  }, [ribbonEvents, activeEventId]);

  // Event displayed inside the Spatial Memory Popover anchored to the selected location
  const popoverEvent = useMemo(() => {
    if (!selectedLocation || selectedLocation.events.length === 0) return null;
    return (
      selectedLocation.events.find((e) => e.id === activeEventId) ?? selectedLocation.events[0]
    );
  }, [selectedLocation, activeEventId]);

  const popoverEventIndex = useMemo(() => {
    if (!selectedLocation || !popoverEvent) return 0;
    const idx = selectedLocation.events.findIndex((e) => e.id === popoverEvent.id);
    return idx >= 0 ? idx : 0;
  }, [selectedLocation, popoverEvent]);

  const showSpatialPopover = Boolean(
    popoverOpen && scope === 'located' && selectedLocation && popoverEvent,
  );

  useEffect(() => {
    popoverOpenRef.current = showSpatialPopover;
    popoverAnchorKeyRef.current = selectedLocation ? `popover:${selectedLocation.id}` : null;
    isCompactRef.current = isCompact;
    engineRef.current?.requestRender();
  }, [showSpatialPopover, selectedLocation, isCompact]);

  const activeCover =
    popoverEvent?.cover ?? activeEvent?.cover ?? selectedLocation?.cover ?? locations[0]?.cover ?? null;

  // Progressive spherical clustering derived from quantized camera distance
  const clusters: SpatialMarkerCluster[] = useMemo(
    () => clusterLocationsForDistance(locations, clusterDistanceBucket),
    [locations, clusterDistanceBucket],
  );

  // Fetch assets when editing a memory in the owner curation drawer
  const { data: curateDetail } = useMemoryDetail(curateSlug ?? undefined, Boolean(curateSlug));

  // Sync top navigation active highlight & restrained Earth-first ambient coordination
  useEffect(() => {
    ui.setNavSection('places');
    applyAmbient(activeCover, {
      layer: selectedLocation ? 'explicit-select' : 'page-primary',
      label: selectedLocation?.name ?? activeEvent?.title ?? '足迹',
    });
    if (activeCover && engineRef.current) {
      const pal = resolveAmbientPalette(activeCover);
      // Blend gently with orbital blue so Rayleigh scattering harmonizes without discoloring Earth
      engineRef.current.setAmbientTint(pal.primaryRich);
    }
  }, [activeCover, selectedLocation, activeEvent?.title]);

  // Auto-switch to unlocated scope if archive has ONLY unlocated memories
  useEffect(() => {
    if (!overview) return;
    if (overview.locations.length === 0 && overview.unlocated.eventCount > 0) {
      setScope('unlocated');
    } else if (scope === 'unlocated' && overview.unlocated.eventCount === 0 && overview.locations.length > 0) {
      setScope('located');
    }
  }, [overview, scope]);

  // Persist non-60fps navigation state to sessionStorage ONLY once archive data has loaded
  // so an initial loading frame never overwrites restored location/event IDs from sessionStorage.
  useEffect(() => {
    if (!overview) return;
    navStore.patchPlaces({
      scale: activeScale,
      scope,
      selectedLocationId: effectiveLocationId,
      activeEventId: activeEvent?.id ?? '',
      lightingMode,
    });
  }, [overview, activeScale, scope, effectiveLocationId, activeEvent?.id, lightingMode]);

  const schedulePosePersist = useCallback((pose: GlobeCameraPose) => {
    latestPoseRef.current = pose;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      navStore.patchPlaces({
        cameraLat: pose.lat,
        cameraLng: pose.lng,
        cameraDistance: pose.distance,
        scale: scaleFromCameraDistance(pose.distance),
      });
    }, 180);
  }, []);

  // Restore bottom ribbon scroll position after returning from Memory Detail
  useEffect(() => {
    if (restoredScrollRef.current || ribbonEvents.length === 0) return;
    const el = ribbonRef.current;
    if (!el) return;
    restoredScrollRef.current = true;
    const savedLeft = navStore.get().places.cardScrollLeft;
    if (savedLeft > 0) {
      el.scrollLeft = savedLeft;
    } else if (activeEvent?.id) {
      const card = cardElsRef.current.get(activeEvent.id);
      card?.scrollIntoView({ behavior: 'instant' as ScrollBehavior, inline: 'center', block: 'nearest' });
    }
  }, [ribbonEvents, activeEvent?.id]);

  // Direct 60fps DOM projection with lightweight 2D screen-space pill de-collision
  const handleProjectAnchors = useCallback((projected: Map<string, ProjectedAnchor>) => {
    // Collect visible anchors sorted front-to-back (highest facing first)
    const visibleItems: ProjectedAnchor[] = [];
    for (const p of projected.values()) {
      if (p.visible) visibleItems.push(p);
    }
    visibleItems.sort((a, b) => b.facing - a.facing);

    // Compute gentle screen-space pill offsets so nearby cities (e.g. HK / SZ / Macau) never stack
    const placedPills: Array<{ x: number; y: number }> = [];
    const pillOffsets = new Map<string, { ox: number; oy: number }>();

    for (const item of visibleItems) {
      let ox = 0;
      let oy = -22; // Default: pill floats neatly above the exact geographic dot

      const collides = (cx: number, cy: number) =>
        placedPills.some((p) => Math.abs(p.x - cx) < 104 && Math.abs(p.y - cy) < 34) ||
        visibleItems.some(
          (other) => other.id !== item.id && Math.abs(other.x - cx) < 62 && Math.abs(other.y - cy) < 28,
        );

      if (collides(item.x + ox, item.y + oy)) {
        const candidates: Array<[number, number]> = [
          [112, -22],
          [-112, -22],
          [0, 32],
          [112, 24],
          [-112, 24],
          [0, -60],
          [0, 66],
          [118, -56],
          [-118, -56],
        ];
        for (const [cx, cy] of candidates) {
          if (!collides(item.x + cx, item.y + cy)) {
            ox = cx;
            oy = cy;
            break;
          }
        }
      }

      placedPills.push({ x: item.x + ox, y: item.y + oy });
      pillOffsets.set(item.id, { ox, oy });
    }

    // Compute dynamic non-overlapping hit diameter when dense sibling pins project <44px apart
    const pinHitSizes = new Map<string, number>();
    for (const item of visibleItems) {
      let minDist = Infinity;
      for (const other of visibleItems) {
        if (other.id === item.id) continue;
        const d = Math.hypot(item.x - other.x, item.y - other.y);
        if (d < minDist) minDist = d;
      }
      const hitPx = minDist >= 46 ? 44 : Math.max(12, Math.floor(minDist) - 2);
      pinHitSizes.set(item.id, hitPx);
    }

    for (const [id, el] of markerElsRef.current.entries()) {
      const p = projected.get(id);
      if (!p || !p.visible) {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
        el.style.transform = 'translate3d(-9999px, -9999px, 0)';
        continue;
      }
      const off = pillOffsets.get(id) ?? { ox: 0, oy: -22 };
      // Slightly soften the selected pin's own mini-pill when its full Spatial Memory Popover is open
      const hideMiniPill =
        popoverOpenRef.current &&
        popoverAnchorKeyRef.current === `popover:${id}` &&
        !isCompactRef.current;
      el.style.opacity = (hideMiniPill ? Math.min(p.alpha, 0.98) : p.alpha).toFixed(3);
      el.classList.toggle('is-popover-anchored', hideMiniPill);
      el.style.pointerEvents = p.alpha > 0.35 ? 'auto' : 'none';
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      el.style.setProperty('--pill-ox', `${off.ox}px`);
      el.style.setProperty('--pill-oy', `${off.oy}px`);
      el.style.setProperty('--pin-hit', `${pinHitSizes.get(id) ?? 44}px`);
      el.style.zIndex = String(10 + Math.round(p.facing * 20));
    }

    // 60fps direct DOM tracking for the Spatial Memory Popover + SVG anchor connector
    const popWrap = popoverWrapRef.current;
    const popCard = popoverCardRef.current;
    const popKey = popoverAnchorKeyRef.current;
    if (popWrap && popCard) {
      if (!popoverOpenRef.current || !popKey) {
        popWrap.style.opacity = '0';
        popWrap.style.pointerEvents = 'none';
        return;
      }
      const p = projected.get(popKey);
      if (!p || !p.visible || p.alpha < 0.24) {
        // Automatically hide popover when its location rotates to the back side of Earth
        popWrap.style.opacity = '0';
        popWrap.style.pointerEvents = 'none';
        return;
      }

      popWrap.style.opacity = Math.min(1, p.alpha * 1.15).toFixed(3);
      popWrap.style.pointerEvents = 'none';

      if (isCompactRef.current) {
        // Compact mobile viewport uses adaptive bottom-docked floating card (CSS positioned)
        popCard.style.transform = '';
        return;
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const cardW = 282;
      const cardH = Math.max(244, popCard.offsetHeight || 256);
      const topSafe = 128;
      const bottomSafe = Math.max(296, vh - 278 - cardH);

      const placeRight = p.x < vw * 0.56;
      const rawX = placeRight ? p.x + 54 : p.x - 54 - cardW;
      const cardX = Math.max(22, Math.min(vw - cardW - 22, rawX));
      const cardY = Math.max(topSafe, Math.min(bottomSafe, p.y - cardH * 0.52));

      popCard.style.transform = `translate3d(${cardX.toFixed(1)}px, ${cardY.toFixed(1)}px, 0)`;

      // Connect exact geographic surface point (p.x, p.y) to nearest vertical-center edge of card
      const edgeX = placeRight ? cardX : cardX + cardW;
      const edgeY = Math.max(cardY + 28, Math.min(cardY + cardH - 28, p.y));

      if (popoverLineRef.current) {
        popoverLineRef.current.setAttribute('x1', p.x.toFixed(1));
        popoverLineRef.current.setAttribute('y1', p.y.toFixed(1));
        popoverLineRef.current.setAttribute('x2', edgeX.toFixed(1));
        popoverLineRef.current.setAttribute('y2', edgeY.toFixed(1));
      }
      if (popoverDotRef.current) {
        popoverDotRef.current.setAttribute('cx', p.x.toFixed(1));
        popoverDotRef.current.setAttribute('cy', p.y.toFixed(1));
      }
      if (popoverRingRef.current) {
        popoverRingRef.current.setAttribute('cx', p.x.toFixed(1));
        popoverRingRef.current.setAttribute('cy', p.y.toFixed(1));
      }
    }
  }, []);

  // Mount & manage the 3D WebGL Earth Engine (kept mounted during transient 'lost' state so native webglcontextrestored can fire)
  const webglEnabled = webglStatus !== 'unavailable';
  useEffect(() => {
    if (!webglEnabled) return;
    if (!overview) return;
    const host = globeHostRef.current;
    if (!host) return;

    const saved = navStore.get().places;
    const startPose: GlobeCameraPose =
      saved.cameraLat !== null && saved.cameraLng !== null && saved.cameraDistance !== null
        ? {
            lat: saved.cameraLat,
            lng: saved.cameraLng,
            distance: saved.cameraDistance,
          }
        : defaultGlobePose;

    initializedPoseRef.current = true;
    latestPoseRef.current = startPose;
    setCameraReadout(startPose);
    setClusterDistanceBucket(startPose.distance);
    setActiveScale(scaleFromCameraDistance(startPose.distance));

    let engine: EarthGlobeEngine;
    try {
      engine = new EarthGlobeEngine({
        container: host,
        initialPose: startPose,
        reducedMotion: prefersReducedMotion(),
        qualityPreference: qualityPrefRef.current,
        lightingMode,
        cloudsEnabled,
        onReady: (diag) => setEngineDiag(diag),
        onCameraChange: (pose) => {
          latestPoseRef.current = pose;
          const nextScale = scaleFromCameraDistance(pose.distance);
          setActiveScale((prev) => (prev === nextScale ? prev : nextScale));
          // Quantize distance to 0.08 steps so clustering only updates on meaningful zoom transitions
          const quantized = Math.round(pose.distance * 12) / 12;
          setClusterDistanceBucket((prev) => (Math.abs(prev - quantized) >= 0.07 ? quantized : prev));
          setCameraReadout((prev) =>
            Math.abs(prev.lat - pose.lat) > 0.25 ||
            Math.abs(prev.lng - pose.lng) > 0.25 ||
            Math.abs(prev.distance - pose.distance) > 0.03
              ? pose
              : prev,
          );
          schedulePosePersist(pose);
        },
        onProjectAnchors: handleProjectAnchors,
        onContextLost: () => setWebglStatus('lost'),
        onContextRestored: () => setWebglStatus('active'),
        onError: () => {
          // Keep globe running even if a single texture fails; fallback only on WebGL init failure
        },
        onClickBlankSurface: () => {
          setDirectoryOpen(false);
          setPopoverOpen(false);
        },
        onDoubleClickSurface: (lat, lng) => {
          const curDist = engineRef.current?.getPose().distance ?? 3.15;
          const nextDist = Math.max(1.48, curDist * 0.7);
          engineRef.current?.flyTo({ lat, lng, distance: nextDist });
        },
      });
    } catch {
      setWebglStatus('unavailable');
      return;
    }

    engineRef.current = engine;
    if (activeCover) {
      engine.setAmbientTint(activeCover.ambient);
    }

    const mountResetGen = navStore.getResetGeneration();
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (navStore.getResetGeneration() === mountResetGen) {
        navStore.patchPlaces({
          cameraLat: latestPoseRef.current.lat,
          cameraLng: latestPoseRef.current.lng,
          cameraDistance: latestPoseRef.current.distance,
        });
      }
      engine.dispose();
      engineRef.current = null;
    };
    // Intentionally initialize once per overview mount / retry / webgl availability flip
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(overview), webglEnabled, retryNonce]);

  // Sync lighting mode & clouds toggle into running engine
  useEffect(() => {
    engineRef.current?.setLightingMode(lightingMode);
  }, [lightingMode]);

  useEffect(() => {
    engineRef.current?.setCloudsEnabled(cloudsEnabled);
  }, [cloudsEnabled]);

  useEffect(() => {
    engineRef.current?.setQualityPreference(qualitySnap.preference);
  }, [qualitySnap.preference]);

  // Sync projected anchors (clusters + dedicated selected-location popover anchor)
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const anchors = clusters.map((c) => ({
      id: c.id,
      lat: c.lat,
      lng: c.lng,
    }));
    if (selectedLocation) {
      anchors.push({
        id: `popover:${selectedLocation.id}`,
        lat: selectedLocation.lat,
        lng: selectedLocation.lng,
      });
    }
    engine.setAnchors(anchors);
  }, [clusters, selectedLocation]);

  // Scroll a memory card smoothly into view in the bottom photographic ribbon
  const scrollCardIntoView = useCallback((eventId: string) => {
    window.requestAnimationFrame(() => {
      const card = cardElsRef.current.get(eventId);
      if (card) {
        card.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          inline: 'center',
          block: 'nearest',
        });
      }
    });
  }, []);

  // =========================================================================
  // BIDIRECTIONAL SYNC: GLOBE -> PHOTOS
  // =========================================================================
  const focusLocation = useCallback(
    (
      loc: PlaceLocationSummaryDTO,
      opts?: { targetScale?: SpatialScale; preferredEventId?: string; scrollRibbon?: boolean },
    ) => {
      const targetScale = opts?.targetScale ?? 'city';
      const targetDist = cameraDistanceForScale(targetScale);
      setScope('located');
      setSelectedLocationId(loc.id);
      setPopoverOpen(true);
      const nextEventId =
        opts?.preferredEventId && loc.eventIds.includes(opts.preferredEventId)
          ? opts.preferredEventId
          : loc.coverEventId ?? loc.events[0]?.id ?? '';
      if (nextEventId) {
        setActiveEventId(nextEventId);
        if (opts?.scrollRibbon !== false) {
          scrollCardIntoView(nextEventId);
        }
      }
      setDirectoryOpen(false);
      engineRef.current?.flyTo({ lat: loc.lat, lng: loc.lng, distance: targetDist });
      if (!engineRef.current) {
        // Non-WebGL fallback still updates logical scale & pose cleanly
        const pose = { lat: loc.lat, lng: loc.lng, distance: targetDist };
        latestPoseRef.current = pose;
        setCameraReadout(pose);
        setClusterDistanceBucket(targetDist);
        setActiveScale(targetScale);
        schedulePosePersist(pose);
      }
    },
    [schedulePosePersist, scrollCardIntoView],
  );

  const handleMarkerClick = useCallback(
    (cluster: SpatialMarkerCluster) => {
      if (cluster.kind === 'cluster') {
        // Level 01 -> Level 02: smoothly fly into Region scale so nearby cities expand apart
        // Keep popover closed during regional expansion so cards never cover nearby city pins
        const expandDist = computeClusterExpandDistance(cluster);
        setScope('located');
        setPopoverOpen(false);
        setSelectedLocationId(cluster.primaryLocation.id);
        const firstEv = cluster.primaryLocation.events[0]?.id ?? '';
        if (firstEv) {
          setActiveEventId(firstEv);
          scrollCardIntoView(firstEv);
        }
        engineRef.current?.flyTo({
          lat: cluster.lat,
          lng: cluster.lng,
          distance: expandDist,
        });
        if (!engineRef.current) {
          const pose = { lat: cluster.lat, lng: cluster.lng, distance: expandDist };
          latestPoseRef.current = pose;
          setCameraReadout(pose);
          setClusterDistanceBucket(expandDist);
          setActiveScale(scaleFromCameraDistance(expandDist));
          schedulePosePersist(pose);
        }
        return;
      }

      focusLocation(cluster.primaryLocation, { targetScale: 'city', scrollRibbon: true });
    },
    [focusLocation, schedulePosePersist, scrollCardIntoView],
  );

  // Cross-module deep-link hydration: `/places?location=<id>&event=<id>` smoothly flies
  // the 3D Earth to the real geographic target without fabricating coordinates.
  const deepLinkAppliedRef = useRef<string>('');
  const placesSearchKey = searchParams.toString();
  useEffect(() => {
    if (!overview) return;
    const urlLoc = searchParams.get('location') || '';
    const urlEv = searchParams.get('event') || '';
    if (!urlLoc && !urlEv) return;
    const key = `${urlLoc}::${urlEv}::${webglStatus}`;
    if (deepLinkAppliedRef.current === key) return;
    deepLinkAppliedRef.current = key;

    const matchedLoc =
      (urlLoc ? locationById.get(urlLoc) : undefined) ??
      (urlEv
        ? locations.find((loc) =>
            loc.events.some((ev) => ev.id === urlEv || ev.slug === urlEv),
          )
        : undefined) ??
      (urlLoc ? locations.find((loc) => loc.name === urlLoc) : undefined);

    if (matchedLoc) {
      const matchedEvent = urlEv
        ? matchedLoc.events.find((ev) => ev.id === urlEv || ev.slug === urlEv)
        : undefined;
      focusLocation(matchedLoc, {
        targetScale: 'city',
        preferredEventId: matchedEvent?.id,
        scrollRibbon: true,
      });
      return;
    }

    const unlocatedMatch = urlEv
      ? unlocatedEvents.find((ev) => ev.id === urlEv || ev.slug === urlEv)
      : undefined;
    if (unlocatedMatch) {
      setScope('unlocated');
      setSelectedLocationId('');
      setPopoverOpen(false);
      setActiveEventId(unlocatedMatch.id);
      scrollCardIntoView(unlocatedMatch.id);
      ui.toast('该记忆暂未标注有效地理坐标，已切换至未标地点列表');
    } else {
      ui.toast('未找到对应地理坐标，已保持全球视角');
    }
  }, [
    overview,
    placesSearchKey,
    searchParams,
    webglStatus,
    locationById,
    locations,
    unlocatedEvents,
    focusLocation,
    scrollCardIntoView,
  ]);

  // =========================================================================
  // BIDIRECTIONAL SYNC: PHOTOS -> GLOBE
  // =========================================================================
  const handleSelectMemoryCard = useCallback(
    (ev: MemoryEventDTO) => {
      setActiveEventId(ev.id);
      if (ev.place?.id && locationById.has(ev.place.id)) {
        const loc = locationById.get(ev.place.id)!;
        focusLocation(loc, {
          targetScale: 'city',
          preferredEventId: ev.id,
          scrollRibbon: false,
        });
      }
    },
    [focusLocation, locationById],
  );

  const handleResetView = useCallback(() => {
    setScope('located');
    setSelectedLocationId('');
    setPopoverOpen(false);
    setFilterToSelectedPlace(false);
    setDirectoryOpen(false);
    engineRef.current?.flyTo(defaultGlobePose);
    if (!engineRef.current) {
      latestPoseRef.current = defaultGlobePose;
      setCameraReadout(defaultGlobePose);
      setClusterDistanceBucket(defaultGlobePose.distance);
      setActiveScale('globe');
      schedulePosePersist(defaultGlobePose);
    }
  }, [defaultGlobePose, schedulePosePersist]);

  const handleScaleSelect = useCallback(
    (scale: SpatialScale) => {
      const targetDist = cameraDistanceForScale(scale);
      if (scale === 'globe') {
        handleResetView();
        return;
      }
      const anchorLoc = selectedLocation ?? locations[0];
      if (!anchorLoc) return;
      const targetPose = {
        lat: anchorLoc.lat,
        lng: anchorLoc.lng,
        distance: targetDist,
      };
      if (scale === 'city' && !selectedLocation) {
        setSelectedLocationId(anchorLoc.id);
      }
      engineRef.current?.flyTo(targetPose);
      if (!engineRef.current) {
        latestPoseRef.current = targetPose;
        setCameraReadout(targetPose);
        setClusterDistanceBucket(targetDist);
        setActiveScale(scale);
        schedulePosePersist(targetPose);
      }
    },
    [handleResetView, locations, schedulePosePersist, selectedLocation],
  );

  // =========================================================================
  // LEVEL 04 — MEMORY DETAIL & UNIFIED PHOTOSWIPE VIEWER
  // =========================================================================
  const persistBeforeLeave = useCallback(
    (ev: MemoryEventDTO) => {
      const pose = engineRef.current?.getPose() ?? latestPoseRef.current;
      navStore.setFrom('places');
      navStore.patchPlaces({
        scale: scaleFromCameraDistance(pose.distance),
        scope,
        selectedLocationId: ev.place?.id && locationById.has(ev.place.id) ? ev.place.id : effectiveLocationId,
        activeEventId: ev.id,
        cameraLat: pose.lat,
        cameraLng: pose.lng,
        cameraDistance: pose.distance,
        cardScrollLeft: ribbonRef.current?.scrollLeft ?? 0,
        lightingMode,
      });
    },
    [effectiveLocationId, lightingMode, locationById, scope],
  );

  const openMemoryDetail = useCallback(
    (ev: MemoryEventDTO, triggerImg?: HTMLImageElement | null) => {
      persistBeforeLeave(ev);
      if (triggerImg) {
        setShared(
          `event-${ev.id}`,
          triggerImg,
          14,
          focalToCss(resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact)),
        );
      }
      navigate(`/memory/${ev.id}`, { state: { from: 'places' } });
    },
    [isCompact, navigate, persistBeforeLeave],
  );

  const openInTimeline = useCallback(
    (ev: MemoryEventDTO) => {
      persistBeforeLeave(ev);
      navigate(buildTimelineUrlForEvent(ev), { state: { from: 'places' } });
    },
    [navigate, persistBeforeLeave],
  );

  const playInCinema = useCallback(
    (ev: MemoryEventDTO) => {
      persistBeforeLeave(ev);
      navStore.setCinemaReturn('/places', 'places');
      navigate(buildCinemaPlayUrl(ev.slug || ev.id), {
        state: { from: 'places', returnPath: '/places', autoplay: true },
      });
    },
    [navigate, persistBeforeLeave],
  );

  const openInExplore = useCallback(
    (ev: MemoryEventDTO) => {
      persistBeforeLeave(ev);
      navigate(buildExploreUrl({ sublens: 'all', assetId: ev.coverId || undefined }), {
        state: { from: 'places' },
      });
    },
    [navigate, persistBeforeLeave],
  );

  const openQuickViewer = useCallback(
    async (ev: MemoryEventDTO, triggerEl?: HTMLElement | null) => {
      persistBeforeLeave(ev);
      try {
        const detail = await archiveRepository.getMemoryDetail(ev.id);
        if (!detail || detail.assets.length === 0) return;
        const triggerImg = (triggerEl?.querySelector('img') as HTMLImageElement | null) ?? null;
        openPhotoViewer({
          event: detail.event,
          photos: detail.assets,
          startIndex: 0,
          triggerFocusEl: triggerEl ?? (document.activeElement as HTMLElement | null),
          getThumbEl: () => triggerImg,
          getMsrcEl: () => triggerImg,
          onClose: () => {
            applyAmbient(activeCover);
          },
        });
      } catch {
        ui.toast('暂时无法打开照片查看器');
      }
    },
    [activeCover, persistBeforeLeave],
  );

  // Keyboard navigation (yields cleanly when viewer or curation drawer is open)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (ui.get().viewerOpen || curateSlug) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (directoryOpen) {
          setDirectoryOpen(false);
        } else if (popoverOpen) {
          setPopoverOpen(false);
        } else if (selectedLocationId) {
          handleResetView();
        }
        return;
      }
      if (e.key === '+' || e.key === '=') {
        engineRef.current?.zoomByFactor(0.84);
        return;
      }
      if (e.key === '-') {
        engineRef.current?.zoomByFactor(1.19);
        return;
      }
      if (e.key === '0' || e.key === 'r' || e.key === 'R') {
        handleResetView();
        return;
      }
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && ribbonEvents.length > 1) {
        e.preventDefault();
        const curIdx = ribbonEvents.findIndex((ev) => ev.id === activeEvent?.id);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = (curIdx + delta + ribbonEvents.length) % ribbonEvents.length;
        const nextEv = ribbonEvents[nextIdx];
        if (nextEv) {
          handleSelectMemoryCard(nextEv);
          scrollCardIntoView(nextEv.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeEvent?.id,
    curateSlug,
    directoryOpen,
    handleResetView,
    handleSelectMemoryCard,
    popoverOpen,
    ribbonEvents,
    scrollCardIntoView,
    selectedLocationId,
  ]);

  if (isLoading && !overview) {
    return (
      <div className="places page">
        <div className="places__loading" role="status" aria-live="polite">
          <Globe2 size={28} strokeWidth={1.4} />
          <p>正在构建三维地理记忆空间…</p>
        </div>
      </div>
    );
  }

  if (isError || !overview) {
    return (
      <div className="places page">
        <div className="places__empty" role="alert">
          <h1 className="places__empty-title">暂时无法加载足迹数据</h1>
          <p className="places__empty-desc">请确认本地记忆档案服务已运行，随后重试。</p>
          <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
            <RotateCcw size={14} />
            <span>重新加载</span>
          </button>
        </div>
      </div>
    );
  }

  const stats = overview.stats;
  const scaleLabel =
    activeScale === 'globe' ? '全球' : activeScale === 'region' ? '区域' : '地点';

  return (
    <div
      className="places page"
      data-scale={activeScale}
      data-scope={scope}
      data-webgl-mode={webglStatus}
      data-texture-tier={engineDiag?.tier ?? 'none'}
      data-render-quality={engineDiag?.effectiveQualityTier ?? qualitySnap.effectiveTier}
      data-anisotropy={engineDiag?.anisotropy ?? 0}
      data-canvas-dpr={engineDiag?.dpr ?? 1}
      data-device-class={engineDiag?.deviceClass ?? 'none'}
      data-regional-policy={engineDiag?.regionalPatchPolicy ?? 'none'}
      data-regional-hd={String(Boolean(engineDiag?.regionalPatchLoaded))}
      data-clouds-enabled={String(cloudsEnabled)}
      data-popover-open={String(showSpatialPopover)}
      data-selected-location={effectiveLocationId || 'all'}
      data-active-event={activeEvent?.id ?? ''}
      data-camera-lat={cameraReadout.lat.toFixed(2)}
      data-camera-lng={cameraReadout.lng.toFixed(2)}
      data-camera-dist={cameraReadout.distance.toFixed(2)}
    >
      <AmbientBackdrop media={activeCover} scene="places" layer="scene-default" />

      {/* =====================================================================
          PRIMARY STAGE: FULL-BLEED 3D EARTH OR GRACEFUL 2D DIRECTORY FALLBACK
         ===================================================================== */}
      <section className="places-stage" aria-label="三维地理记忆探索舞台">
        {webglEnabled && (
          <div
            className="places-globe"
            ref={globeHostRef}
            data-testid="places-globe-host"
            style={webglStatus === 'lost' ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
          />
        )}
        {webglStatus === 'active' ? (
          <>
            {/* Pixel-locked, horizon-occluded 3D->2D marker layer */}
            <div className="places-markers" aria-label="地球旅行地点标记">
              {clusters.map((cluster) => {
                const isCluster = cluster.kind === 'cluster';
                const isSelected =
                  !isCluster && cluster.primaryLocation.id === effectiveLocationId;
                const isClusterContainingSelected =
                  isCluster &&
                  Boolean(effectiveLocationId) &&
                  cluster.locationIds.includes(effectiveLocationId);

                return (
                  <button
                    key={cluster.id}
                    type="button"
                    ref={(el) => {
                      if (el) markerElsRef.current.set(cluster.id, el);
                      else markerElsRef.current.delete(cluster.id);
                    }}
                    className={`places-pin ${isCluster ? 'places-pin--cluster' : 'places-pin--location'} ${isSelected || isClusterContainingSelected ? 'is-active' : ''}`}
                    data-marker-kind={cluster.kind}
                    data-location-id={isCluster ? undefined : cluster.primaryLocation.id}
                    data-cluster-id={isCluster ? cluster.id : undefined}
                    data-member-count={cluster.locations.length}
                    aria-label={
                      isCluster
                        ? `${cluster.label}区域，包含 ${cluster.locations.length} 处地点，点击展开`
                        : `${cluster.label}，${cluster.eventCount} 组记忆，${cluster.photoCount} 张照片`
                    }
                    onClick={() => handleMarkerClick(cluster)}
                  >
                    <span className="places-pin__dot" aria-hidden="true">
                      <span className="places-pin__pulse" />
                    </span>
                    <span className="places-pin__pill glass-strong">
                      {cluster.cover?.thumb && (
                        <img
                          src={cluster.cover.thumb}
                          alt=""
                          className="places-pin__thumb"
                          loading="lazy"
                          decoding="async"
                        />
                      )}
                      <span className="places-pin__text">
                        <span className="places-pin__name">{cluster.label}</span>
                        <span className="places-pin__meta">
                          {isCluster
                            ? `${cluster.locations.length} 处 · ${cluster.photoCount} 张`
                            : `${cluster.photoCount} 张`}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ===============================================================
                SPATIAL MEMORY POPOVER: PHOTOGRAPHIC CARD ANCHORED TO GLOBE PIN
               =============================================================== */}
            {showSpatialPopover && selectedLocation && popoverEvent && (
              <div
                ref={popoverWrapRef}
                className={`places-popover-layer ${isCompact ? 'is-compact' : ''}`}
                data-testid="places-spatial-popover"
                data-popover-location-id={selectedLocation.id}
                data-popover-event-id={popoverEvent.id}
              >
                {!isCompact && (
                  <svg className="places-popover__svg" aria-hidden="true">
                    <line
                      ref={popoverLineRef}
                      className="places-popover__line"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="0"
                    />
                    <circle
                      ref={popoverRingRef}
                      className="places-popover__anchor-ring"
                      cx="0"
                      cy="0"
                      r="11"
                    />
                    <circle
                      ref={popoverDotRef}
                      className="places-popover__anchor-dot"
                      cx="0"
                      cy="0"
                      r="4.5"
                    />
                  </svg>
                )}

                <aside
                  ref={popoverCardRef}
                  className="places-popover glass-strong"
                  role="dialog"
                  aria-label={`${selectedLocation.name} 记忆浮层`}
                >
                  <div className="places-popover__media">
                    {popoverEvent.cover ? (
                      <Photo
                        media={popoverEvent.cover}
                        sizes="(max-width: 768px) 84vw, 300px"
                        priority
                        position={focalToCss(
                          resolveResponsiveFocal(
                            popoverEvent.coverFocal,
                            popoverEvent.coverMobileFocal,
                            isCompact,
                          ),
                        )}
                        className="places-popover__img"
                      />
                    ) : (
                      <div className="places-popover__img-empty" />
                    )}
                    <div className="places-popover__media-scrim" aria-hidden="true" />
                    <div className="places-popover__top-bar">
                      <span className="places-popover__place-pill">
                        <MapPin size={11} strokeWidth={2} />
                        <span>{selectedLocation.name}</span>
                      </span>
                      <button
                        type="button"
                        className="places-popover__close"
                        aria-label="关闭地点记忆浮层"
                        data-testid="places-popover-close"
                        onClick={() => setPopoverOpen(false)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <span className="places-popover__provenance">
                      {formatCoordProvenanceLabel(
                        selectedLocation.coordSource,
                        selectedLocation.geoPrecision,
                      )}
                    </span>
                  </div>

                  <div className="places-popover__body">
                    <div className="places-popover__title-row">
                      <h2 className="places-popover__title">{popoverEvent.title}</h2>
                      <span className="places-popover__count">
                        {photoCountLabel(popoverEvent)}
                      </span>
                    </div>
                    <p className="places-popover__sub">
                      {formatEventDateShort(popoverEvent)}
                      {selectedLocation.region && selectedLocation.region !== selectedLocation.name
                        ? ` · ${selectedLocation.region}`
                        : ''}
                    </p>

                    <div className="places-popover__footer">
                      <div className="places-popover__cta-group">
                        <button
                          type="button"
                          className="places-card__action places-card__action--primary"
                          data-popover-open-detail={popoverEvent.id}
                          onClick={(e) => {
                            const card = e.currentTarget.closest('.places-popover');
                            const img = card?.querySelector('img') as HTMLImageElement | null;
                            openMemoryDetail(popoverEvent, img);
                          }}
                        >
                          <span>进入记忆</span>
                          <ArrowRight size={13} />
                        </button>
                        <button
                          type="button"
                          className="places-card__action"
                          data-popover-open-viewer={popoverEvent.id}
                          onClick={(e) => {
                            const card = e.currentTarget.closest('.places-popover') as HTMLElement | null;
                            void openQuickViewer(popoverEvent, card);
                          }}
                        >
                          <Images size={13} />
                          <span>看照片</span>
                        </button>
                      </div>

                      <div className="places-popover__cross-links" aria-label="跨模块联动">
                        <button
                          type="button"
                          className="places-popover__mini-link"
                          data-testid="places-popover-timeline"
                          title="在时光长卷中定位"
                          onClick={() => openInTimeline(popoverEvent)}
                        >
                          <Clock size={12} />
                          <span>时光</span>
                        </button>
                        <button
                          type="button"
                          className="places-popover__mini-link"
                          data-testid="places-popover-cinema"
                          title="播放回忆影片"
                          onClick={() => playInCinema(popoverEvent)}
                        >
                          <Play size={11} fill="currentColor" />
                          <span>回忆</span>
                        </button>
                        {popoverEvent.coverId && (
                          <button
                            type="button"
                            className="places-popover__mini-link"
                            data-testid="places-popover-explore"
                            title="在探索画墙中查看作品"
                            onClick={() => openInExplore(popoverEvent)}
                          >
                            <Compass size={12} />
                            <span>探索</span>
                          </button>
                        )}
                      </div>

                      {selectedLocation.events.length > 1 && (
                        <div className="places-popover__pager" aria-label="切换该地点关联记忆">
                          <button
                            type="button"
                            className="places-popover__pager-btn"
                            aria-label="上一组记忆"
                            onClick={() => {
                              const len = selectedLocation.events.length;
                              const prevEv =
                                selectedLocation.events[(popoverEventIndex - 1 + len) % len];
                              if (prevEv) {
                                setActiveEventId(prevEv.id);
                                scrollCardIntoView(prevEv.id);
                              }
                            }}
                          >
                            <ChevronLeft size={13} />
                          </button>
                          <span>
                            {popoverEventIndex + 1}/{selectedLocation.events.length}
                          </span>
                          <button
                            type="button"
                            className="places-popover__pager-btn"
                            aria-label="下一组记忆"
                            onClick={() => {
                              const len = selectedLocation.events.length;
                              const nextEv =
                                selectedLocation.events[(popoverEventIndex + 1) % len];
                              if (nextEv) {
                                setActiveEventId(nextEv.id);
                                scrollCardIntoView(nextEv.id);
                              }
                            }}
                          >
                            <ChevronRight size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </aside>
              </div>
            )}
          </>
        ) : (
          /* Graceful non-WebGL / WebGL-lost interactive atlas fallback */
          <div className="places-fallback" data-testid="places-fallback-atlas">
            <div className="places-fallback__inner">
              <div className="places-fallback__banner glass-strong" role="status">
                <Globe2 size={18} strokeWidth={1.65} />
                <div className="places-fallback__banner-copy">
                  <strong>
                    {webglStatus === 'lost'
                      ? '三维地球渲染上下文暂时中断'
                      : '当前环境未启用 WebGL 三维渲染'}
                  </strong>
                  <span>
                    已自动切换为地点清单探索模式，您仍可完整浏览所有旅行地点、记忆事件与高清照片。
                  </span>
                </div>
                {webglStatus === 'lost' && (
                  <button
                    type="button"
                    className="btn btn--ghost places-fallback__retry"
                    onClick={() => {
                      setWebglStatus('active');
                      setRetryNonce((n) => n + 1);
                    }}
                  >
                    <RotateCcw size={14} />
                    <span>重试三维地球</span>
                  </button>
                )}
              </div>

              {locations.length > 0 ? (
                <div className="places-fallback__grid">
                  {locations.map((loc) => {
                    const active = loc.id === effectiveLocationId && scope === 'located';
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        className={`places-fallback__tile glass ${active ? 'is-active' : ''}`}
                        data-fallback-location-id={loc.id}
                        onClick={() => focusLocation(loc, { targetScale: 'city' })}
                      >
                        <div className="places-fallback__thumb">
                          {loc.cover ? (
                            <Photo
                              media={loc.cover}
                              sizes="(max-width: 768px) 46vw, 240px"
                              position={focalToCss(
                                resolveResponsiveFocal(loc.coverFocal, loc.coverMobileFocal, isCompact),
                              )}
                            />
                          ) : (
                            <div className="places-fallback__thumb-empty" />
                          )}
                        </div>
                        <div className="places-fallback__meta">
                          <div className="places-fallback__name">{loc.name}</div>
                          <div className="places-fallback__sub">
                            {loc.region ?? loc.countryName ?? '已记录地点'} · {loc.eventCount} 组 ·{' '}
                            {loc.photoCount} 张
                          </div>
                          <div className="places-fallback__coord">
                            {formatCoordProvenanceLabel(loc.coordSource, loc.geoPrecision)} ·{' '}
                            {formatLatLngShort(loc.lat, loc.lng)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="places__empty">
                  <p className="places__empty-title">暂未定位任何地理坐标</p>
                  <p className="places__empty-desc">
                    可在下方「未定位记忆」中为记忆事件补充城市或手动坐标。
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* =====================================================================
          FLOATING SPATIAL HUD (TOP LEFT CONTEXT + TOP RIGHT SCALE CONTROLS)
         ===================================================================== */}
      <div className="places-hud">
        <div className="places-hud__left">
          <div className="places-context">
            <div className="places-context__title-row">
              <h1 className="places-context__title">
                {scope === 'unlocated'
                  ? '未定位记忆'
                  : selectedLocation
                    ? selectedLocation.name
                    : '足迹'}
              </h1>
              {scope === 'located' && selectedLocation && (
                <span className="places-context__badge glass">
                  {formatCoordProvenanceLabel(
                    selectedLocation.coordSource,
                    selectedLocation.geoPrecision,
                  )}
                </span>
              )}
            </div>
            <p className="places-context__sub">
              {scope === 'unlocated'
                ? `${overview.unlocated.eventCount} 组记忆尚未记录有效坐标 · 不虚构拍摄位置`
                : selectedLocation
                  ? [
                      selectedLocation.region ?? selectedLocation.countryName,
                      `${selectedLocation.eventCount} 组记忆`,
                      `${selectedLocation.photoCount} 张影像`,
                      formatLatLngShort(selectedLocation.lat, selectedLocation.lng),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : `${stats.locatedPlacesCount} 处地点 · ${stats.locatedEventsCount} 组记忆 · ${stats.totalPhotos} 张影像${
                      stats.unlocatedEventsCount > 0
                        ? ` · ${stats.unlocatedEventsCount} 组待定位`
                        : ''
                    }`}
            </p>
          </div>
        </div>

        <div className="places-hud__right">
          {/* Progressive scale switcher: 全球 / 区域 / 地点 */}
          <div className="places-scale-switch glass" role="group" aria-label="空间探索尺度">
            {SCALE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`places-scale-switch__btn ${activeScale === opt.id ? 'is-active' : ''}`}
                aria-pressed={activeScale === opt.id}
                data-scale-btn={opt.id}
                onClick={() => handleScaleSelect(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="places-tools">
            {webglStatus === 'active' && (
              <>
                <button
                  type="button"
                  className="places-tool-btn glass"
                  aria-label="放大地球视角"
                  title="放大 (+)"
                  onClick={() => engineRef.current?.zoomByFactor(0.82)}
                >
                  <Plus size={15} />
                </button>
                <button
                  type="button"
                  className="places-tool-btn glass"
                  aria-label="缩小地球视角"
                  title="缩小 (-)"
                  onClick={() => engineRef.current?.zoomByFactor(1.22)}
                >
                  <Minus size={15} />
                </button>
                <button
                  type="button"
                  className={`places-tool-btn glass ${cloudsEnabled ? 'is-active' : ''}`}
                  aria-label={cloudsEnabled ? '隐藏地球云层' : '显示地球云层'}
                  aria-pressed={cloudsEnabled}
                  title={cloudsEnabled ? '云层已开启（点击隐藏）' : '云层已隐藏（点击开启）'}
                  data-testid="places-clouds-toggle"
                  onClick={() => setCloudsEnabled((v) => !v)}
                >
                  {cloudsEnabled ? <Cloud size={15} /> : <CloudOff size={15} />}
                </button>
                <button
                  type="button"
                  className={`places-tool-btn glass ${lightingMode === 'daynight' ? 'is-active' : ''}`}
                  aria-label={
                    lightingMode === 'cinematic' ? '切换为实时昼夜光影' : '切换为自然探索光影'
                  }
                  title={lightingMode === 'cinematic' ? '自然光影（点击切换实时昼夜）' : '实时昼夜'}
                  onClick={() =>
                    setLightingMode((m) => (m === 'cinematic' ? 'daynight' : 'cinematic'))
                  }
                >
                  {lightingMode === 'daynight' ? <Moon size={15} /> : <Sun size={15} />}
                </button>
              </>
            )}

            <button
              type="button"
              className="places-tool-btn glass"
              aria-label="重置全球视角"
              title="重置视角 (R)"
              data-testid="places-reset-btn"
              onClick={handleResetView}
            >
              <Compass size={15} />
            </button>

            <button
              type="button"
              className={`places-pill-btn glass ${directoryOpen ? 'is-active' : ''}`}
              aria-expanded={directoryOpen}
              data-testid="places-directory-toggle"
              onClick={() => setDirectoryOpen((v) => !v)}
            >
              <List size={14} />
              <span>地点 ({stats.locatedPlacesCount})</span>
            </button>

            {stats.unlocatedEventsCount > 0 && (
              <button
                type="button"
                className={`places-pill-btn glass ${scope === 'unlocated' ? 'is-active' : ''}`}
                data-testid="places-unlocated-btn"
                onClick={() => {
                  setDirectoryOpen(false);
                  setScope((s) => (s === 'unlocated' ? 'located' : 'unlocated'));
                }}
              >
                <MapPinOff size={14} />
                <span>未定位 ({stats.unlocatedEventsCount})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Compact floating quick-jump directory popover (never a bulky map sidebar) */}
      {directoryOpen && (
        <div
          className="places-directory glass-strong"
          role="dialog"
          aria-label="旅行地点快速定位"
          data-testid="places-directory-panel"
        >
          <div className="places-directory__head">
            <span>已记录地点 · {locations.length} 处</span>
            <button
              type="button"
              className="places-directory__close"
              aria-label="关闭地点列表"
              onClick={() => setDirectoryOpen(false)}
            >
              <X size={15} />
            </button>
          </div>
          <div className="places-directory__list">
            {locations.map((loc) => {
              const active = loc.id === effectiveLocationId && scope === 'located';
              return (
                <button
                  key={loc.id}
                  type="button"
                  className={`places-directory__item ${active ? 'is-active' : ''}`}
                  data-directory-location-id={loc.id}
                  onClick={() => focusLocation(loc, { targetScale: 'city', scrollRibbon: true })}
                >
                  <div className="places-directory__item-main">
                    <MapPin size={13} strokeWidth={1.9} />
                    <span className="places-directory__item-name">{loc.name}</span>
                    {loc.region && loc.region !== loc.name && (
                      <span className="places-directory__item-region">{loc.region}</span>
                    )}
                  </div>
                  <div className="places-directory__item-sub">
                    <span>
                      {loc.eventCount} 组 · {loc.photoCount} 张
                    </span>
                    <span className="places-directory__item-src">
                      {formatCoordProvenanceLabel(loc.coordSource, loc.geoPrecision)}
                    </span>
                  </div>
                </button>
              );
            })}
            {locations.length === 0 && (
              <p className="places-directory__empty">尚无已定位地点，可先为记忆补充地点信息。</p>
            )}
          </div>
          {engineDiag && webglStatus === 'active' && (
            <div className="places-directory__foot">
              <span>
                NASA Blue & Black Marble · {engineDiag.tier.toUpperCase()}
                {engineDiag.regionalPatchLoaded ? ' + 东亚 21K 区域超清' : ''} · 尺度：{scaleLabel}
              </span>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          BOTTOM FLOATING PHOTOGRAPHIC MEMORY RIBBON (DESKTOP) / DRAWER (MOBILE)
         ===================================================================== */}
      <section
        className={`places-dock ${mobileDrawerExpanded ? 'is-expanded' : ''}`}
        aria-label="关联旅行记忆卡片"
      >
        <div className="places-dock__bar">
          <div className="places-dock__meta">
            {scope === 'unlocated' ? (
              <span className="places-dock__label">
                <MapPinOff size={13} />
                未定位记忆（{unlocatedEvents.length} 组）— 仅展示真实信息，可补充地点后自动映射至地球
              </span>
            ) : selectedLocation ? (
              <div className="places-dock__chips">
                <button
                  type="button"
                  className={`places-dock__chip ${filterToSelectedPlace ? 'is-active' : ''}`}
                  onClick={() => setFilterToSelectedPlace(true)}
                >
                  <MapPin size={12} />
                  <span>
                    {selectedLocation.name} ({selectedLocation.eventCount})
                  </span>
                </button>
                <button
                  type="button"
                  className={`places-dock__chip ${!filterToSelectedPlace ? 'is-active' : ''}`}
                  onClick={() => setFilterToSelectedPlace(false)}
                >
                  <span>全部已定位 ({allLocatedEvents.length})</span>
                </button>
              </div>
            ) : (
              <span className="places-dock__label">
                点击任意地球标记或记忆卡片，实现三维地球与影像记忆双向联动
              </span>
            )}
          </div>

          {isCompact && (
            <button
              type="button"
              className="places-dock__drawer-toggle glass"
              onClick={() => setMobileDrawerExpanded((v) => !v)}
            >
              {mobileDrawerExpanded ? '收起记忆' : `展开记忆 (${ribbonEvents.length})`}
            </button>
          )}
        </div>

        <div
          className="places-ribbon"
          ref={ribbonRef}
          onScroll={(e) => {
            navStore.patchPlaces({ cardScrollLeft: e.currentTarget.scrollLeft });
          }}
        >
          {ribbonEvents.map((ev) => {
            const isActive = activeEvent?.id === ev.id;
            const isPlaceSelected =
              Boolean(effectiveLocationId) && ev.place?.id === effectiveLocationId;
            return (
              <article
                key={ev.id}
                ref={(el) => {
                  if (el) cardElsRef.current.set(ev.id, el);
                  else cardElsRef.current.delete(ev.id);
                }}
                data-event-id={ev.id}
                data-place-id={ev.place?.id ?? 'unlocated'}
                className={`places-card glass-strong ${isActive ? 'is-active' : ''} ${isPlaceSelected ? 'is-place-match' : ''}`}
              >
                <button
                  type="button"
                  className="places-card__media-btn"
                  aria-label={`定位并聚焦记忆：${ev.title}`}
                  onClick={() => {
                    if (scope === 'located') {
                      handleSelectMemoryCard(ev);
                    } else {
                      setActiveEventId(ev.id);
                    }
                  }}
                >
                  <div className="places-card__media">
                    {ev.cover ? (
                      <Photo
                        media={ev.cover}
                        sizes="(max-width: 768px) 62vw, 240px"
                        position={focalToCss(
                          resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact),
                        )}
                        className="places-card__img"
                      />
                    ) : (
                      <div className="places-card__img-empty" />
                    )}
                    <div className="places-card__scrim" aria-hidden="true" />
                    <span className="places-card__place-tag">
                      <MapPin size={11} />
                      <span>{ev.place?.name ?? '待定位'}</span>
                    </span>
                  </div>
                </button>

                <div className="places-card__body">
                  <div className="places-card__head">
                    <h2 className="places-card__title">{ev.title}</h2>
                    <span className="places-card__type">{typeLabel(ev.type)}</span>
                  </div>
                  <p className="places-card__meta">
                    {formatEventDateShort(ev)} · {photoCountLabel(ev)}
                  </p>
                  <div className="places-card__actions">
                    <button
                      type="button"
                      className="places-card__action places-card__action--primary"
                      data-open-detail={ev.id}
                      onClick={(e) => {
                        const card = e.currentTarget.closest('.places-card');
                        const img = card?.querySelector('img') as HTMLImageElement | null;
                        openMemoryDetail(ev, img);
                      }}
                    >
                      <span>进入记忆</span>
                      <ArrowRight size={13} />
                    </button>
                    <button
                      type="button"
                      className="places-card__action"
                      data-open-viewer={ev.id}
                      title="直接查看高清照片"
                      onClick={(e) => {
                        const card = e.currentTarget.closest('.places-card') as HTMLElement | null;
                        void openQuickViewer(ev, card);
                      }}
                    >
                      <Images size={13} />
                      <span>看照片</span>
                    </button>
                    {canCurate && (
                      <button
                        type="button"
                        className="places-card__action"
                        data-curate-place={ev.id}
                        title="补充地点或整理记忆"
                        onClick={() => setCurateSlug(ev.slug)}
                      >
                        <SlidersHorizontal size={13} />
                        <span>{scope === 'unlocated' ? '补充地点' : '整理'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          {ribbonEvents.length === 0 && (
            <div className="places-ribbon__empty glass">
              <span>当前范围下暂无记忆事件</span>
            </div>
          )}
        </div>
      </section>

      {/* Owner Curation Drawer for editing location / manual coordinates directly from /places */}
      {curateDetail && (
        <MemoryCurationDrawer
          open={Boolean(curateSlug)}
          onClose={() => setCurateSlug(null)}
          event={curateDetail.event}
          photos={curateDetail.assets}
        />
      )}
    </div>
  );
}
