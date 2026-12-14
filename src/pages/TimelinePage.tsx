import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  Calendar,
  CalendarOff,
  CalendarRange,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { focalToCss, formatEventDateShort, photoCountLabel } from '../../shared/format';
import { resolveEventTemporalAnchor } from '../../shared/timeline';
import type { MediaAssetDTO, MemoryEventDTO, TimelineYearBucketDTO } from '../../shared/types';
import {
  buildExploreUrl,
  buildPlacesUrl,
  buildStudioUrl,
  hasRealPlace,
} from '../navigation/memoryContext';
import { DATA_MODE } from '../data/archiveClient';
import {
  useAuthMe,
  useMemoryDetail,
  useTimelineEvents,
  useTimelineOverview,
} from '../data/queries';
import { AmbientBackdrop, applyAmbient } from '../components/AmbientBackdrop';
import { MemoryCurationDrawer } from '../components/curation/MemoryCurationDrawer';
import { Photo } from '../components/photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../components/photo/useResponsiveFocal';
import { LifeOverviewAtlas } from '../components/timeline/LifeOverviewAtlas';
import { MultiYearHorizon } from '../components/timeline/MultiYearHorizon';
import { OrbitalYearTrack } from '../components/timeline/OrbitalYearTrack';
import { SpatialEventRail } from '../components/timeline/SpatialEventRail';
import { setShared } from '../motion/shared';
import { clamp, prefersReducedMotion } from '../motion/tokens';
import { navStore, type TimelineScale, type TimelineScope } from '../state/navStore';
import { ui } from '../state/ui';
import './TimelinePage.css';

const SCALE_ORDER: TimelineScale[] = ['year', 'month', 'event'];

const SCALE_LABELS: Record<TimelineScale, string> = {
  year: '人生全貌',
  month: '年度轨道',
  event: '事件长卷',
};

function parseYearParam(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null;
}

function parseMonthParam(v: string | null): number | 'year-only' | null {
  if (!v) return null;
  if (v === 'year-only') return 'year-only';
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

export function TimelinePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isCompact = useIsCompactViewport(768);
  const saved = useMemo(() => navStore.get().timeline, []);

  const urlScope = searchParams.get('scope');
  const urlScale = searchParams.get('scale');
  const urlYear = parseYearParam(searchParams.get('year'));
  const urlMonth = parseMonthParam(searchParams.get('month'));
  const urlEvent = searchParams.get('event');
  const urlLifeStage = searchParams.get('lifeStage');
  const urlMilestone = searchParams.get('milestone');
  const hasUrlParams = Boolean(
    urlScope || urlScale || urlYear !== null || urlMonth !== null || urlEvent || urlLifeStage || urlMilestone,
  );

  const { data: authMe } = useAuthMe();
  const canCurate =
    DATA_MODE === 'api' && Boolean(authMe?.authenticated && authMe.role === 'owner');

  const [scale, setScale] = useState<TimelineScale>(() => {
    if (urlScale === 'year' || urlScale === 'month' || urlScale === 'event') return urlScale;
    if (urlEvent || urlScope === 'undated') return 'event';
    if (urlYear !== null && urlMonth !== null) return 'event';
    if (urlYear !== null) return 'month';
    return saved.scale;
  });
  const [scope, setScope] = useState<TimelineScope>(() =>
    urlScope === 'undated' ? 'undated' : urlScope === 'dated' ? 'dated' : hasUrlParams ? 'dated' : saved.scope,
  );
  const [selectedYear, setSelectedYear] = useState<number | null>(() =>
    urlYear !== null ? urlYear : hasUrlParams ? null : saved.year,
  );
  const [selectedMonth, setSelectedMonth] = useState<number | 'year-only' | null>(() =>
    urlMonth !== null ? urlMonth : hasUrlParams ? null : saved.month,
  );
  const [activeEventId, setActiveEventId] = useState<string>(() => urlEvent || saved.activeEventId);
  const [dateFrom, setDateFrom] = useState<string>(hasUrlParams ? '' : saved.dateFrom);
  const [dateTo, setDateTo] = useState<string>(hasUrlParams ? '' : saved.dateTo);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>(saved.sort);
  const [lifeStage, setLifeStage] = useState<string>(() =>
    urlLifeStage !== null
      ? urlLifeStage
      : hasUrlParams
        ? ''
        : saved.lifeStage && saved.lifeStage !== 'all'
          ? saved.lifeStage
          : '',
  );
  const [milestoneOnly, setMilestoneOnly] = useState<boolean>(() =>
    urlMilestone !== null ? urlMilestone === '1' || urlMilestone === 'true' : hasUrlParams ? false : saved.milestoneOnly,
  );

  // Sync incoming URL deep-link changes when navigating to /timeline?... while already mounted (e.g. Global Search)
  const searchKey = searchParams.toString();
  const prevSearchKeyRef = useRef(searchKey);
  useEffect(() => {
    if (prevSearchKeyRef.current === searchKey) return;
    prevSearchKeyRef.current = searchKey;
    if (!searchKey) return;
    const nextScope = searchParams.get('scope');
    const nextScale = searchParams.get('scale');
    const nextYear = parseYearParam(searchParams.get('year'));
    const nextMonth = parseMonthParam(searchParams.get('month'));
    const nextEvent = searchParams.get('event');
    const nextStage = searchParams.get('lifeStage');
    const nextMilestone = searchParams.get('milestone');

    setScope(nextScope === 'undated' ? 'undated' : 'dated');
    if (nextScale === 'year' || nextScale === 'month' || nextScale === 'event') {
      setScale(nextScale);
    } else if (nextEvent || nextScope === 'undated') {
      setScale('event');
    } else if (nextYear !== null) {
      setScale(nextMonth !== null ? 'event' : 'month');
    } else {
      setScale('year');
    }
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
    if (nextEvent) setActiveEventId(nextEvent);
    setLifeStage(nextStage ?? '');
    setMilestoneOnly(nextMilestone === '1' || nextMilestone === 'true');
    setDateFrom('');
    setDateTo('');
  }, [searchKey, searchParams]);

  const [rangeOpen, setRangeOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(saved.dateFrom);
  const [draftTo, setDraftTo] = useState(saved.dateTo);
  const [onThisDayOpen, setOnThisDayOpen] = useState(false);
  const [zoomDir, setZoomDir] = useState<'in' | 'out' | 'none'>('none');
  const [ambientMedia, setAmbientMedia] = useState<MediaAssetDTO | null>(null);

  const [curateEventId, setCurateEventId] = useState<string | null>(null);
  const { data: curateDetail } = useMemoryDetail(curateEventId ?? undefined, Boolean(curateEventId));

  const overviewQuery = useMemo(
    () => ({
      ...(dateFrom ? { from: dateFrom } : {}),
      ...(dateTo ? { to: dateTo } : {}),
      ...(lifeStage ? { lifeStage } : {}),
      ...(milestoneOnly ? { milestoneOnly: true } : {}),
    }),
    [dateFrom, dateTo, lifeStage, milestoneOnly],
  );

  const {
    data: overview,
    isLoading: overviewLoading,
    isError: overviewError,
    refetch: refetchOverview,
  } = useTimelineOverview(overviewQuery);

  const years = useMemo(() => overview?.years ?? [], [overview?.years]);
  const undated = overview?.undated ?? null;
  const lifeStages = useMemo(() => overview?.lifeStages ?? [], [overview?.lifeStages]);
  const onThisDay = overview?.onThisDay ?? null;

  const hasDatedYears = years.length > 0;
  const hasUndated = Boolean(undated && undated.eventCount > 0);
  const hasRangeFilter = Boolean(dateFrom || dateTo);
  const hasAnyFilter = hasRangeFilter || Boolean(lifeStage) || milestoneOnly;
  const totalMilestones = overview?.stats.milestoneCount ?? 0;

  // Honest fallback: if archive has only undated memories and no filters are active, open undated Event Rail directly
  const effectiveScope: TimelineScope =
    scope === 'undated' && hasUndated
      ? 'undated'
      : !hasDatedYears && hasUndated && !hasAnyFilter
        ? 'undated'
        : 'dated';

  const effectiveScale: TimelineScale =
    effectiveScope === 'undated'
      ? 'event'
      : scale === 'month' && !hasDatedYears
        ? 'year'
        : scale;

  // Default to the latest dated year (overview.years is sorted newest first)
  const activeYearBucket: TimelineYearBucketDTO | null = useMemo(() => {
    if (!hasDatedYears) return null;
    if (selectedYear !== null) {
      const found = years.find((y) => y.year === selectedYear);
      if (found) return found;
    }
    return years[0] ?? null;
  }, [hasDatedYears, years, selectedYear]);

  const activeYear = activeYearBucket?.year ?? null;

  const focusedEventsQuery = useMemo(() => {
    if (effectiveScope === 'undated') {
      return {
        undated: true,
        lifeStage: lifeStage || undefined,
        milestoneOnly: milestoneOnly || undefined,
        sort: sortOrder,
        limit: 200,
      };
    }
    return {
      year: activeYear ?? undefined,
      month: selectedMonth ?? undefined,
      from: dateFrom || undefined,
      to: dateTo || undefined,
      lifeStage: lifeStage || undefined,
      milestoneOnly: milestoneOnly || undefined,
      sort: sortOrder,
      limit: 200,
    };
  }, [
    effectiveScope,
    activeYear,
    selectedMonth,
    dateFrom,
    dateTo,
    lifeStage,
    milestoneOnly,
    sortOrder,
  ]);

  const {
    data: eventsData,
    isLoading: eventsLoading,
  } = useTimelineEvents(
    focusedEventsQuery,
    effectiveScale === 'event' && (effectiveScope === 'undated' || activeYear !== null),
  );

  const stageEvents = useMemo(() => eventsData?.items ?? [], [eventsData?.items]);

  // Active event index synced cleanly with activeEventId
  const activeEventIndex = useMemo(() => {
    if (stageEvents.length === 0) return 0;
    if (activeEventId) {
      const idx = stageEvents.findIndex((e) => e.id === activeEventId);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [stageEvents, activeEventId]);

  const activeEvent = stageEvents[activeEventIndex] ?? null;

  // Sync nav highlight & navStore persistence
  useEffect(() => {
    ui.setNavSection('timeline');
    navStore.patchTimeline({
      scale: effectiveScale,
      scope: effectiveScope,
      year: activeYear,
      month: selectedMonth,
      activeEventId: activeEvent?.id ?? activeEventId,
      scrollIndex: activeEventIndex,
      dateFrom,
      dateTo,
      sort: sortOrder,
      lifeStage: lifeStage || 'all',
      milestoneOnly,
    });
  }, [
    effectiveScale,
    effectiveScope,
    activeYear,
    selectedMonth,
    activeEvent?.id,
    activeEventId,
    activeEventIndex,
    dateFrom,
    dateTo,
    sortOrder,
    lifeStage,
    milestoneOnly,
  ]);

  const timelineScene =
    effectiveScale === 'event'
      ? 'timeline-event'
      : effectiveScale === 'month'
        ? 'timeline-orbit'
        : 'timeline-overview';

  // Keep ambient light in sync with the currently focused temporal subject
  useEffect(() => {
    let media: MediaAssetDTO | null = null;
    let label = '时光';
    if (effectiveScale === 'event') {
      media = activeEvent?.cover ?? null;
      label = activeEvent?.title ?? '事件长卷';
    } else if (effectiveScale === 'month' || effectiveScale === 'year') {
      media = activeYearBucket?.cover ?? undated?.cover ?? null;
      label = activeYearBucket ? `${activeYearBucket.year} 年` : '未标日期档案';
    }
    if (media) {
      setAmbientMedia(media);
      applyAmbient(media, { layer: 'page-primary', label });
    }
  }, [effectiveScale, activeEvent?.cover, activeEvent?.title, activeYearBucket?.cover, activeYearBucket?.year, undated?.cover]);

  const zoomTimerRef = useRef<number>(0);
  const transitionScale = useCallback((nextScale: TimelineScale) => {
    setScale((prev) => {
      if (prev === nextScale) return prev;
      if (!prefersReducedMotion()) {
        const dir =
          SCALE_ORDER.indexOf(nextScale) > SCALE_ORDER.indexOf(prev) ? 'in' : 'out';
        setZoomDir(dir);
        window.clearTimeout(zoomTimerRef.current);
        zoomTimerRef.current = window.setTimeout(() => setZoomDir('none'), 340);
      }
      return nextScale;
    });
  }, []);

  useEffect(() => {
    return () => window.clearTimeout(zoomTimerRef.current);
  }, []);

  const stepZoom = useCallback(
    (delta: -1 | 1) => {
      if (effectiveScope === 'undated') {
        if (delta < 0 && hasDatedYears) {
          setScope('dated');
          transitionScale('year');
        }
        return;
      }
      const curIdx = SCALE_ORDER.indexOf(effectiveScale);
      const nextIdx = clamp(curIdx + delta, 0, SCALE_ORDER.length - 1);
      const nextScale = SCALE_ORDER[nextIdx];
      if (nextScale === 'year') {
        setSelectedMonth(null);
      }
      transitionScale(nextScale);
    },
    [effectiveScope, effectiveScale, hasDatedYears, transitionScale],
  );

  // Keyboard navigation across scales & events
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
      if (curateEventId) return;

      if (e.key === 'Escape') {
        if (onThisDayOpen) {
          setOnThisDayOpen(false);
          return;
        }
        if (rangeOpen) {
          setRangeOpen(false);
          return;
        }
        if (effectiveScale !== 'year' && hasDatedYears) {
          e.preventDefault();
          stepZoom(-1);
        }
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        stepZoom(-1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(1);
      } else if (e.key === 'ArrowLeft' && effectiveScale === 'event' && stageEvents.length > 1) {
        e.preventDefault();
        const prevEv = stageEvents[clamp(activeEventIndex - 1, 0, stageEvents.length - 1)];
        if (prevEv) setActiveEventId(prevEv.id);
      } else if (e.key === 'ArrowRight' && effectiveScale === 'event' && stageEvents.length > 1) {
        e.preventDefault();
        const nextEv = stageEvents[clamp(activeEventIndex + 1, 0, stageEvents.length - 1)];
        if (nextEv) setActiveEventId(nextEv.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    curateEventId,
    onThisDayOpen,
    rangeOpen,
    effectiveScale,
    hasDatedYears,
    stepZoom,
    stageEvents,
    activeEventIndex,
  ]);

  const handleSelectYearFromHorizon = (year: number) => {
    setScope('dated');
    setSelectedYear(year);
    setSelectedMonth(null);
    transitionScale('month');
  };

  const handleEnterEventJourneyFromOverview = (year: number, eventId?: string) => {
    setScope('dated');
    setSelectedYear(year);
    setSelectedMonth(null);
    if (eventId) setActiveEventId(eventId);
    transitionScale('event');
  };

  const handleTeleportYear = (year: number) => {
    setScope('dated');
    setSelectedYear(year);
    setSelectedMonth(null);
    const bucket = years.find((y) => y.year === year);
    if (bucket?.cover) {
      setAmbientMedia(bucket.cover);
      applyAmbient(bucket.cover, { layer: 'page-primary', label: `${year} 年` });
    }
  };

  const handleSelectMonth = (month: number, anchorEventId?: string) => {
    setScope('dated');
    setSelectedMonth(month);
    if (anchorEventId) setActiveEventId(anchorEventId);
    transitionScale('event');
  };

  const handleSelectYearOnly = () => {
    setScope('dated');
    setSelectedMonth('year-only');
    transitionScale('event');
  };

  const handleOpenMemoryDirectById = (eventId: string) => {
    navStore.setFrom('timeline');
    navStore.patchTimeline({
      scale: effectiveScale,
      scope: effectiveScope,
      year: activeYear,
      month: selectedMonth,
      activeEventId: eventId,
      scrollIndex: activeEventIndex,
      dateFrom,
      dateTo,
      sort: sortOrder,
      lifeStage: lifeStage || 'all',
      milestoneOnly,
    });
    navigate(`/memory/${eventId}`, { state: { from: 'timeline' } });
  };

  const persistTimelineAnchor = (eventId: string) => {
    navStore.setFrom('timeline');
    navStore.patchTimeline({
      scale: effectiveScale,
      scope: effectiveScope,
      year: activeYear,
      month: selectedMonth,
      activeEventId: eventId,
      scrollIndex: activeEventIndex,
      dateFrom,
      dateTo,
      sort: sortOrder,
      lifeStage: lifeStage || 'all',
      milestoneOnly,
    });
  };

  const handleOpenInPlaces = (ev: MemoryEventDTO) => {
    if (!hasRealPlace(ev)) return;
    persistTimelineAnchor(ev.id);
    navigate(buildPlacesUrl({ locationId: ev.place.id, eventId: ev.id }), {
      state: { from: 'timeline' },
    });
  };

  const handleOpenInExplore = (ev: MemoryEventDTO) => {
    persistTimelineAnchor(ev.id);
    navigate(buildExploreUrl({ sublens: 'all', assetId: ev.coverId || undefined }), {
      state: { from: 'timeline' },
    });
  };

  const handleOpenInStudio = (ev: MemoryEventDTO) => {
    persistTimelineAnchor(ev.id);
    navigate(buildStudioUrl({ section: 'memories', memorySlugOrId: ev.slug || ev.id }));
  };

  const handlePlayCinema = (ev: MemoryEventDTO) => {
    persistTimelineAnchor(ev.id);
    navStore.setCinemaReturn('/timeline', 'timeline');
    navigate(`/memories/play/${ev.slug}`, { state: { from: 'timeline', returnPath: '/timeline', autoplay: true } });
  };

  const handleJumpOnThisDay = (ev: MemoryEventDTO) => {
    const anchor = resolveEventTemporalAnchor(ev.date);
    setOnThisDayOpen(false);
    setScope('dated');
    if (anchor.kind === 'dated' && anchor.year !== null) {
      setSelectedYear(anchor.year);
    }
    setSelectedMonth(null);
    setActiveEventId(ev.id);
    transitionScale('event');
  };

  const openMemory = (ev: MemoryEventDTO, imgEl?: HTMLImageElement | null) => {
    navStore.setFrom('timeline');
    navStore.patchTimeline({
      scale: effectiveScale,
      scope: effectiveScope,
      year: activeYear,
      month: selectedMonth,
      activeEventId: ev.id,
      scrollIndex: activeEventIndex,
      dateFrom,
      dateTo,
      sort: sortOrder,
      lifeStage: lifeStage || 'all',
      milestoneOnly,
    });
    if (imgEl) {
      const focal = resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact);
      setShared(`event-${ev.id}`, imgEl, 20, focalToCss(focal));
    }
    navigate(`/memory/${ev.id}`, { state: { from: 'timeline' } });
  };

  const applyRange = (e: React.FormEvent) => {
    e.preventDefault();
    setDateFrom(draftFrom.trim());
    setDateTo(draftTo.trim());
    setScope('dated');
    setRangeOpen(false);
  };

  const clearAllFilters = () => {
    setDateFrom('');
    setDateTo('');
    setDraftFrom('');
    setDraftTo('');
    setLifeStage('');
    setMilestoneOnly(false);
    setSelectedMonth(null);
  };

  const handleHoverMedia = useCallback(
    (media: MediaAssetDTO | null) => {
      if (!media) return;
      // Life Overview keeps macro chapter atmosphere calm against accidental thumbnail hover
      if (effectiveScale === 'year') return;
      setAmbientMedia(media);
      applyAmbient(media, { layer: 'hover-preview' });
    },
    [effectiveScale],
  );

  const contextSummary = useMemo(() => {
    if (!overview) return '正在校准时间坐标…';
    if (effectiveScope === 'undated') {
      return `未标日期档案 · ${undated?.eventCount ?? 0} 组记忆 · ${undated?.photoCount ?? 0} 幅作品`;
    }
    if (effectiveScale === 'event' && activeYear !== null) {
      const monthLabel =
        selectedMonth === 'year-only'
          ? '仅知年份'
          : typeof selectedMonth === 'number'
            ? `${selectedMonth} 月`
            : '全年事件';
      return `${activeYear} 年 · ${monthLabel} · ${stageEvents.length} 组记忆`;
    }
    if (effectiveScale === 'month' && activeYearBucket) {
      return `${activeYearBucket.year} 年轨道 · ${activeYearBucket.activeMonthCount} 个活跃月份 · ${activeYearBucket.eventCount} 组记忆`;
    }
    const span = overview.stats.yearSpan;
    if (span && span[0] !== span[1]) {
      return `${span[0]} — ${span[1]} · ${overview.stats.datedEvents} 组已标日期记忆 · ${overview.stats.totalPhotos} 幅作品`;
    }
    if (span) {
      return `${span[0]} 年档案 · ${overview.stats.datedEvents} 组记忆 · ${overview.stats.totalPhotos} 幅作品`;
    }
    return `共 ${overview.stats.totalEvents} 组记忆`;
  }, [
    overview,
    effectiveScope,
    effectiveScale,
    undated,
    activeYear,
    selectedMonth,
    stageEvents.length,
    activeYearBucket,
  ]);

  return (
    <div
      className={`timeline page tl--scale-${effectiveScale} tl--scope-${effectiveScope}`}
      data-testid="timeline-page"
    >
      <AmbientBackdrop media={ambientMedia} scene={timelineScene} layer="scene-default" />

      {/* Top Temporal HUD */}
      <header className="tl-hud">
        <div className="tl-hud__left">
          <div className="tl-hud__eyebrow">
            <span>LIFE ATLAS · 人生坐标长卷</span>
            {effectiveScale === 'month' && effectiveScope === 'dated' && hasDatedYears && (
              <button
                type="button"
                className="tl-back-pill"
                onClick={() => {
                  setSelectedMonth(null);
                  transitionScale('year');
                }}
              >
                <ArrowLeft size={12} />
                <span>返回人生全貌</span>
              </button>
            )}
            {effectiveScale === 'event' && effectiveScope === 'dated' && hasDatedYears && (
              <button
                type="button"
                className="tl-back-pill"
                onClick={() => {
                  transitionScale('month');
                }}
              >
                <ArrowLeft size={12} />
                <span>返回 {activeYear} 年度轨道</span>
              </button>
            )}
          </div>
          <div className="tl-hud__title-row">
            <h1 className="tl-hud__title">时光</h1>
            <span className="tl-hud__summary">{contextSummary}</span>
          </div>
        </div>

        <div className="tl-hud__controls">
          {effectiveScope === 'dated' && hasDatedYears && (
            <div className="tl-zoom-bar glass" role="group" aria-label="时间尺度缩放">
              <button
                type="button"
                className="tl-zoom-step"
                aria-label="缩小时间尺度（更宏观）"
                disabled={effectiveScale === 'year'}
                onClick={() => stepZoom(-1)}
              >
                <Minus size={13} />
              </button>

              <div className="tl-zoom-tabs" role="tablist" aria-label="观察尺度">
                {SCALE_ORDER.map((sc) => {
                  const active = effectiveScale === sc;
                  return (
                    <button
                      key={sc}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-scale={sc}
                      className={`tl-zoom-tab ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        if (sc === 'year') setSelectedMonth(null);
                        transitionScale(sc);
                      }}
                    >
                      {SCALE_LABELS[sc]}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="tl-zoom-step"
                aria-label="放大时间尺度（更细粒度）"
                disabled={effectiveScale === 'event'}
                onClick={() => stepZoom(1)}
              >
                <Plus size={13} />
              </button>
            </div>
          )}

          <div className="tl-hud__aux">
            <button
              type="button"
              className={`tl-aux-btn glass ${hasRangeFilter || rangeOpen ? 'is-active' : ''}`}
              aria-expanded={rangeOpen}
              onClick={() => {
                setDraftFrom(dateFrom);
                setDraftTo(dateTo);
                setRangeOpen((v) => !v);
                setOnThisDayOpen(false);
              }}
            >
              <CalendarRange size={14} />
              <span>{hasRangeFilter ? `${dateFrom || '最早'} ~ ${dateTo || '至今'}` : '区间与排序'}</span>
            </button>

            {hasUndated && (
              <button
                type="button"
                className={`tl-aux-btn glass ${effectiveScope === 'undated' ? 'is-active' : ''}`}
                data-testid="timeline-undated-toggle"
                onClick={() => {
                  if (effectiveScope === 'undated' && hasDatedYears) {
                    setScope('dated');
                    transitionScale('year');
                  } else {
                    setScope('undated');
                  }
                }}
              >
                <CalendarOff size={14} />
                <span>未标日期 ({undated?.eventCount ?? 0})</span>
              </button>
            )}
          </div>
        </div>

        {/* Date Range & Sort Popover */}
        {rangeOpen && (
          <form className="tl-popover glass" onSubmit={applyRange}>
            <div className="tl-popover__head">
              <span>时间区间与排序</span>
              <button
                type="button"
                className="tl-popover__close"
                aria-label="关闭区间面板"
                onClick={() => setRangeOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="tl-popover__fields">
              <label>
                <span>起始日期</span>
                <input
                  type="date"
                  value={draftFrom}
                  onChange={(e) => setDraftFrom(e.target.value)}
                />
              </label>
              <label>
                <span>结束日期</span>
                <input
                  type="date"
                  value={draftTo}
                  onChange={(e) => setDraftTo(e.target.value)}
                />
              </label>
            </div>
            <div className="tl-popover__sort">
              <span>事件顺序</span>
              <div className="tl-popover__sort-btns">
                <button
                  type="button"
                  className={`tl-chip ${sortOrder === 'newest' ? 'is-active' : ''}`}
                  onClick={() => setSortOrder('newest')}
                >
                  最新优先
                </button>
                <button
                  type="button"
                  className={`tl-chip ${sortOrder === 'oldest' ? 'is-active' : ''}`}
                  onClick={() => setSortOrder('oldest')}
                >
                  最早优先
                </button>
              </div>
            </div>
            <div className="tl-popover__actions">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  setDraftFrom('');
                  setDraftTo('');
                  setRangeOpen(false);
                }}
              >
                清空区间
              </button>
              <button type="submit" className="btn btn--accent">
                应用区间
              </button>
            </div>
          </form>
        )}
      </header>

      {/* Meta Navigation Rail: Real Life Stages + Milestones + Quick Year Teleport + On This Day */}
      {(lifeStages.length > 0 ||
        totalMilestones > 0 ||
        years.length > 1 ||
        Boolean(onThisDay && onThisDay.items.length > 0) ||
        hasAnyFilter ||
        (effectiveScale === 'event' && selectedMonth !== null)) && (
        <div className="tl-meta-rail" role="region" aria-label="时间导航与筛选">
          {/* Quick Year Teleport */}
          {years.length > 1 && effectiveScope === 'dated' && (
            <div className="tl-rail-group tl-year-strip" aria-label="年份快速定位">
              <span className="tl-rail-label">年份</span>
              {years.map((y) => (
                <button
                  key={y.year}
                  type="button"
                  data-teleport-year={y.year}
                  className={`tl-chip ${activeYear === y.year ? 'is-active' : ''}`}
                  onClick={() => handleTeleportYear(y.year)}
                >
                  {y.year}
                </button>
              ))}
            </div>
          )}

          {/* Life Stage Ribbon (rendered strictly from real Studio life stages) */}
          {lifeStages.length > 0 && (
            <div className="tl-rail-group" aria-label="人生阶段">
              <span className="tl-rail-label">阶段</span>
              <button
                type="button"
                className={`tl-chip ${lifeStage === '' ? 'is-active' : ''}`}
                onClick={() => setLifeStage('')}
              >
                全部阶段
              </button>
              {lifeStages.map((st) => (
                <button
                  key={st.name}
                  type="button"
                  data-lifestage={st.name}
                  className={`tl-chip ${lifeStage === st.name ? 'is-active' : ''}`}
                  onClick={() => setLifeStage((prev) => (prev === st.name ? '' : st.name))}
                >
                  <span>{st.name}</span>
                  <span className="tl-chip__n">{st.memoryCount}</span>
                </button>
              ))}
            </div>
          )}

          {/* Milestone filter (only when milestones exist) */}
          {totalMilestones > 0 && (
            <button
              type="button"
              data-testid="timeline-milestone-toggle"
              className={`tl-chip tl-chip--milestone ${milestoneOnly ? 'is-active' : ''}`}
              onClick={() => setMilestoneOnly((v) => !v)}
            >
              <Star size={11} fill={milestoneOnly ? 'currentColor' : 'none'} />
              <span>仅看里程碑 ({totalMilestones})</span>
            </button>
          )}

          {/* Scope chip when viewing a specific month in event scale */}
          {effectiveScale === 'event' && effectiveScope === 'dated' && selectedMonth !== null && (
            <button
              type="button"
              className="tl-chip tl-chip--clear"
              onClick={() => setSelectedMonth(null)}
            >
              <span>
                当前仅看 {selectedMonth === 'year-only' ? '仅知年份' : `${selectedMonth} 月`} ·
                展开全年
              </span>
              <X size={11} />
            </button>
          )}

          {/* Real "On This Day (往年今日)" trigger */}
          {onThisDay && onThisDay.items.length > 0 && (
            <button
              type="button"
              data-testid="timeline-on-this-day-btn"
              className={`tl-chip tl-chip--otd ${onThisDayOpen ? 'is-active' : ''}`}
              onClick={() => {
                setOnThisDayOpen((v) => !v);
                setRangeOpen(false);
              }}
            >
              <Sparkles size={12} />
              <span>
                往年今日 · {onThisDay.month}月{onThisDay.day}日 ({onThisDay.items.length})
              </span>
            </button>
          )}

          {hasAnyFilter && (
            <button type="button" className="tl-chip tl-chip--clear" onClick={clearAllFilters}>
              <RotateCcw size={11} />
              <span>重置筛选</span>
            </button>
          )}
        </div>
      )}

      {/* Collapsible On This Day Drawer */}
      {onThisDayOpen && onThisDay && onThisDay.items.length > 0 && (
        <aside className="tl-otd-drawer glass" data-testid="timeline-on-this-day-drawer">
          <div className="tl-otd-drawer__head">
            <div>
              <span className="tl-otd-drawer__kicker">
                ON THIS DAY · {onThisDay.month} 月 {onThisDay.day} 日
              </span>
              <h3>往年今日的真实瞬间</h3>
            </div>
            <button
              type="button"
              className="tl-popover__close"
              aria-label="关闭往年今日"
              onClick={() => setOnThisDayOpen(false)}
            >
              <X size={15} />
            </button>
          </div>
          <div className="tl-otd-drawer__list">
            {onThisDay.items.map((ev) => (
              <button
                key={ev.id}
                type="button"
                className="tl-otd-card"
                onClick={() => handleJumpOnThisDay(ev)}
              >
                <div className="tl-otd-card__thumb">
                  {ev.cover && (
                    <Photo
                      media={ev.cover}
                      sizes="110px"
                      position={focalToCss(
                        resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact),
                      )}
                      className="tl-otd-card__img"
                    />
                  )}
                </div>
                <div className="tl-otd-card__body">
                  <span className="tl-otd-card__date">{formatEventDateShort(ev)}</span>
                  <span className="tl-otd-card__title">{ev.title}</span>
                  <span className="tl-otd-card__meta">
                    {photoCountLabel(ev)}
                    {ev.place?.name ? ` · ${ev.place.name}` : ''}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </aside>
      )}

      {/* Main Temporal Atlas Canvas */}
      <main
        className={`tl-stage tl-stage--zoom-${zoomDir}`}
        key={`${effectiveScope}:${effectiveScale}:${activeYear ?? 'none'}`}
      >
        {overviewError ? (
          <div className="tl-empty">
            <p className="tl-empty__title">加载时光档案失败</p>
            <p className="tl-empty__desc">无法从本地档案服务读取时间坐标，请稍后重试。</p>
            <button type="button" className="btn btn--ghost" onClick={() => refetchOverview()}>
              <RotateCcw size={14} />
              <span>重新加载</span>
            </button>
          </div>
        ) : overviewLoading && !overview ? (
          <div className="tl-empty">
            <p className="tl-empty__desc">正在铺展人生时间坐标…</p>
          </div>
        ) : !hasDatedYears && !hasUndated ? (
          <div className="tl-empty">
            <Calendar size={28} strokeWidth={1.5} className="tl-empty__icon" />
            <p className="tl-empty__title">
              {hasAnyFilter ? '当前筛选条件下暂无符合的时光记忆' : '时光长卷暂为空'}
            </p>
            <p className="tl-empty__desc">
              {hasAnyFilter
                ? '尝试清空时间区间、人生阶段或里程碑条件，重新展开完整档案。'
                : '导入照片并在 Studio 中确认记忆日期后，时间坐标长卷将自动生成。'}
            </p>
            {hasAnyFilter && (
              <button type="button" className="btn btn--ghost" onClick={clearAllFilters}>
                <RotateCcw size={14} />
                <span>显示全部时光</span>
              </button>
            )}
          </div>
        ) : effectiveScale === 'year' ? (
          years.length === 1 && activeYearBucket ? (
            <LifeOverviewAtlas
              yearBucket={activeYearBucket}
              lifeStages={lifeStages}
              undated={undated}
              showUndatedCard={hasUndated && !hasAnyFilter}
              onEnterAnnualOrbit={handleSelectYearFromHorizon}
              onEnterEventJourney={handleEnterEventJourneyFromOverview}
              onOpenMemoryDirect={handleOpenMemoryDirectById}
              onSelectUndated={() => setScope('undated')}
              onHoverMedia={handleHoverMedia}
            />
          ) : (
            <MultiYearHorizon
              years={years}
              activeYear={activeYear}
              undated={undated}
              showUndatedNode={hasUndated && !hasAnyFilter}
              onSelectYear={handleSelectYearFromHorizon}
              onFocusYear={(y) => setSelectedYear(y)}
              onSelectUndated={() => setScope('undated')}
              onHoverMedia={handleHoverMedia}
            />
          )
        ) : effectiveScale === 'month' && activeYearBucket ? (
          <OrbitalYearTrack
            yearBucket={activeYearBucket}
            selectedMonth={selectedMonth}
            lifeStage={lifeStage || undefined}
            milestoneOnly={milestoneOnly}
            dateFrom={dateFrom || undefined}
            dateTo={dateTo || undefined}
            onSelectMonth={handleSelectMonth}
            onOpenMemoryDirect={handleOpenMemoryDirectById}
            onSelectYearOnly={
              activeYearBucket.yearOnlyEventCount > 0 ? handleSelectYearOnly : undefined
            }
            onHoverMedia={handleHoverMedia}
          />
        ) : eventsLoading && !eventsData ? (
          <div className="tl-empty">
            <p className="tl-empty__desc">正在加载事件长卷…</p>
          </div>
        ) : stageEvents.length === 0 ? (
          <div className="tl-empty">
            <p className="tl-empty__title">该时间刻度下暂无记忆</p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setSelectedMonth(null);
                if (hasDatedYears) {
                  setScope('dated');
                  transitionScale('year');
                }
              }}
            >
              <RotateCcw size={14} />
              <span>返回全貌视图</span>
            </button>
          </div>
        ) : (
          <SpatialEventRail
            events={stageEvents}
            activeIndex={activeEventIndex}
            canCurate={canCurate}
            onChangeIndex={(idx) => {
              const target = stageEvents[idx];
              if (target) setActiveEventId(target.id);
            }}
            onOpenMemory={openMemory}
            onPlayCinema={handlePlayCinema}
            onOpenInPlaces={handleOpenInPlaces}
            onOpenInExplore={handleOpenInExplore}
            onOpenInStudio={handleOpenInStudio}
            onCurateMemory={(ev) => setCurateEventId(ev.id)}
            onHoverMedia={handleHoverMedia}
          />
        )}
      </main>

      {/* Owner Quick Curation Drawer (preserves direct date/milestone/lifeStage editing) */}
      {curateEventId && curateDetail && (
        <MemoryCurationDrawer
          open={Boolean(curateEventId)}
          event={curateDetail.event}
          photos={curateDetail.assets}
          onClose={() => setCurateEventId(null)}
        />
      )}
    </div>
  );
}
