import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Images,
  MapPin,
  Play,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { hasRealPlace } from '../../navigation/memoryContext';
import {
  focalToCss,
  formatEventDateLong,
  formatEventDateShort,
  photoCountLabel,
  typeLabel,
} from '../../../shared/format';
import { resolveEventTemporalAnchor } from '../../../shared/timeline';
import type { MediaAssetDTO, MemoryEventDTO } from '../../../shared/types';
import { useMemoryDetail } from '../../data/queries';
import { Photo } from '../photo/Photo';
import { SpatialHalo } from '../ambient/SpatialHalo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';
import { openPhotoViewer } from '../viewer/photoViewer';
import { clamp } from '../../motion/tokens';

function getPrecisionBadges(ev: MemoryEventDTO): string[] {
  const anchor = resolveEventTemporalAnchor(ev.date);
  const badges: string[] = [];
  if (anchor.kind === 'undated') {
    badges.push('未标日期');
    return badges;
  }
  if (ev.date.precision === 'year') badges.push('仅知年份');
  if (anchor.isCrossYear) badges.push('跨年');
  else if (anchor.isCrossMonth) badges.push('跨月');
  return badges;
}

export interface SpatialEventRailProps {
  events: MemoryEventDTO[];
  activeIndex: number;
  canCurate: boolean;
  onChangeIndex: (index: number) => void;
  onOpenMemory: (ev: MemoryEventDTO, imgEl?: HTMLImageElement | null) => void;
  onPlayCinema: (ev: MemoryEventDTO) => void;
  onOpenInPlaces?: (ev: MemoryEventDTO) => void;
  onOpenInExplore?: (ev: MemoryEventDTO) => void;
  onOpenInStudio?: (ev: MemoryEventDTO) => void;
  onCurateMemory: (ev: MemoryEventDTO) => void;
  onHoverMedia?: (media: MediaAssetDTO | null) => void;
}

const RAIL_WINDOW = 16;

export function SpatialEventRail({
  events,
  activeIndex,
  canCurate,
  onChangeIndex,
  onOpenMemory,
  onPlayCinema,
  onOpenInPlaces,
  onOpenInExplore,
  onOpenInStudio,
  onCurateMemory,
  onHoverMedia,
}: SpatialEventRailProps) {
  const isCompact = useIsCompactViewport(768);
  const safeIndex = events.length > 0 ? clamp(activeIndex, 0, events.length - 1) : 0;
  const activeEvent = events[safeIndex] ?? null;

  const mainCoverImgRef = useRef<HTMLImageElement>(null);
  const railViewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef({ active: false, startX: 0, moved: false });

  // Load real sibling assets for the focused event's 3-frame showcase & lightbox preview
  const { data: activeDetail } = useMemoryDetail(activeEvent?.id, Boolean(activeEvent?.id));

  const showcasePhotos = useMemo(() => {
    const detailAssets = activeDetail?.highlights?.length
      ? activeDetail.highlights
      : activeDetail?.assets ?? [];
    if (detailAssets.length > 0) return detailAssets.slice(0, 3);
    return activeEvent?.cover ? [activeEvent.cover] : [];
  }, [activeDetail, activeEvent?.cover]);

  const stepBy = useCallback(
    (delta: number) => {
      if (events.length === 0) return;
      onChangeIndex(clamp(safeIndex + delta, 0, events.length - 1));
    },
    [events.length, safeIndex, onChangeIndex],
  );

  // Horizontal wheel navigation on the curved rail (strictly passing Ctrl/Meta browser zoom)
  useEffect(() => {
    const el = railViewportRef.current;
    if (!el || events.length <= 1) return;
    let accum = 0;
    let resetTimer = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const dominantX = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const shiftY = e.shiftKey && Math.abs(e.deltaY) > 0;
      if (!dominantX && !shiftY) return;
      e.preventDefault();
      accum += dominantX ? e.deltaX : e.deltaY;
      if (Math.abs(accum) >= 56) {
        stepBy(accum > 0 ? 1 : -1);
        accum = 0;
      }
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        accum = 0;
      }, 140);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.clearTimeout(resetTimer);
    };
  }, [events.length, stepBy]);

  // Minimap buckets: up to 64 proportional bars across the entire event list
  const minimapBars = useMemo(() => {
    if (events.length <= 64) {
      return events.map((ev, idx) => ({
        key: ev.id,
        targetIndex: idx,
        weight: ev.mediaCount || 1,
        hasMilestone: Boolean(ev.isMilestone),
        active: idx === safeIndex,
        label: `${formatEventDateShort(ev)} · ${ev.shortTitle}`,
      }));
    }
    const bucketCount = 64;
    const perBucket = events.length / bucketCount;
    return Array.from({ length: bucketCount }, (_, bIdx) => {
      const start = Math.floor(bIdx * perBucket);
      const end = Math.min(events.length - 1, Math.floor((bIdx + 1) * perBucket) - 1);
      const slice = events.slice(start, Math.max(start + 1, end + 1));
      const avgWeight =
        slice.reduce((acc, ev) => acc + (ev.mediaCount || 1), 0) / Math.max(1, slice.length);
      return {
        key: `bin-${bIdx}`,
        targetIndex: start,
        weight: avgWeight,
        hasMilestone: slice.some((ev) => ev.isMilestone),
        active: safeIndex >= start && safeIndex <= Math.max(start, end),
        label: `${formatEventDateShort(slice[0])} 等 ${slice.length} 组记忆`,
      };
    });
  }, [events, safeIndex]);

  if (!activeEvent) return null;

  const precisionBadges = getPrecisionBadges(activeEvent);
  const activeFocal = resolveResponsiveFocal(
    activeEvent.coverFocal,
    activeEvent.coverMobileFocal,
    isCompact,
  );

  // Windowed slice around safeIndex so 120+ / 500+ events render smoothly with zero DOM bloat
  const winStart = Math.max(0, safeIndex - RAIL_WINDOW);
  const winEnd = Math.min(events.length - 1, safeIndex + RAIL_WINDOW);
  const visibleSlice = events.slice(winStart, winEnd + 1);

  const maxMediaCount = Math.max(1, ...events.map((e) => e.mediaCount || 1));

  const handleOpenShowcasePhoto = (photoIdx: number) => {
    const allPhotos = activeDetail?.assets?.length ? activeDetail.assets : showcasePhotos;
    if (allPhotos.length === 0) return;
    const clicked = showcasePhotos[photoIdx];
    const targetIdx = Math.max(
      0,
      allPhotos.findIndex((p) => p.id === clicked?.id),
    );
    openPhotoViewer({
      event: activeEvent,
      photos: allPhotos,
      startIndex: targetIdx,
      getThumbEl: (idx) => (idx === targetIdx ? mainCoverImgRef.current : null),
    });
  };

  return (
    <section
      className="tl-event-atlas"
      aria-label="空间事件长卷"
      data-testid="timeline-event-rail"
      data-event-count={events.length}
      data-active-event-id={activeEvent.id}
    >
      {/* Upper Frameless Spatial Focal Showcase */}
      <div className="tl-focal">
        <div className="tl-focal__info">
          <div className="tl-focal__coord-row">
            <span className="tl-focal__date">{formatEventDateLong(activeEvent)}</span>
            {activeEvent.isMilestone && (
              <span className="tl-badge tl-badge--milestone">
                <Star size={11} fill="currentColor" />
                <span>里程碑</span>
              </span>
            )}
            {activeEvent.lifeStage && (
              <span className="tl-badge tl-badge--stage">{activeEvent.lifeStage}</span>
            )}
            {precisionBadges.map((b) => (
              <span key={b} className="tl-badge tl-badge--precision">
                {b}
              </span>
            ))}
          </div>

          <h2 className="tl-focal__title">{activeEvent.title}</h2>

          <div className="tl-focal__meta">
            <span>{typeLabel(activeEvent.type)}</span>
            <span>·</span>
            <span className="tl-focal__meta-item">
              <Images size={13} />
              <span>{photoCountLabel(activeEvent)}</span>
            </span>
            {activeEvent.place?.name && (
              <>
                <span>·</span>
                {hasRealPlace(activeEvent) && onOpenInPlaces ? (
                  <button
                    type="button"
                    className="tl-focal__meta-item tl-focal__place-link"
                    data-testid="timeline-open-places"
                    title={`在足迹地球查看「${activeEvent.place.name}」`}
                    onClick={() => onOpenInPlaces(activeEvent)}
                  >
                    <MapPin size={13} />
                    <span>{activeEvent.place.name}</span>
                  </button>
                ) : (
                  <span className="tl-focal__meta-item">
                    <MapPin size={13} />
                    <span>{activeEvent.place.name}</span>
                  </span>
                )}
              </>
            )}
          </div>

          {activeEvent.summary && <p className="tl-focal__summary">{activeEvent.summary}</p>}

          <div className="tl-focal__actions">
            <button
              type="button"
              className="btn btn--accent tl-focal__open-btn"
              data-testid="timeline-open-memory"
              onClick={() => onOpenMemory(activeEvent, mainCoverImgRef.current)}
            >
              <span>进入完整记忆</span>
              <ArrowUpRight size={15} />
            </button>

            <button
              type="button"
              className="btn btn--ghost"
              data-testid="timeline-play-cinema"
              onClick={() => onPlayCinema(activeEvent)}
            >
              <Play size={13} fill="currentColor" />
              <span>播放回忆</span>
            </button>

            {activeEvent.coverId && onOpenInExplore && (
              <button
                type="button"
                className="btn btn--ghost"
                data-testid="timeline-open-explore"
                onClick={() => onOpenInExplore(activeEvent)}
              >
                <Compass size={14} />
                <span>探索作品</span>
              </button>
            )}

            {canCurate && (
              <>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => onCurateMemory(activeEvent)}
                >
                  <SlidersHorizontal size={14} />
                  <span>整理记忆</span>
                </button>
                {onOpenInStudio && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    data-testid="timeline-open-studio"
                    onClick={() => onOpenInStudio(activeEvent)}
                  >
                    <span>Studio</span>
                    <ArrowUpRight size={13} />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="tl-focal__plates-wrap">
          <SpatialHalo asset={showcasePhotos[0] ?? activeEvent.cover} variant="showcase" active />
          <div className={`tl-focal__plates tl-focal__plates--n${Math.min(3, showcasePhotos.length)}`}>
            {showcasePhotos.map((photo, pIdx) => (
              <button
                key={photo.id}
                type="button"
                className={`tl-focal__plate tl-focal__plate--${pIdx}`}
                onClick={() => handleOpenShowcasePhoto(pIdx)}
                aria-label={`预览照片：${photo.caption || activeEvent.title}`}
              >
                <Photo
                  ref={pIdx === 0 ? mainCoverImgRef : undefined}
                  media={photo}
                  sizes={pIdx === 0 ? '(max-width: 768px) 92vw, 40vw' : '220px'}
                  fidelity={pIdx === 0 ? 'showcase' : 'standard'}
                  priority={pIdx === 0}
                  position={pIdx === 0 ? focalToCss(activeFocal) : '50% 50%'}
                  className="tl-focal__img"
                />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Middle Curved Horizontal Spatial Event Rail */}
      <div
        ref={railViewportRef}
        className="tl-rail"
        onPointerDown={(e) => {
          if (e.button !== 0 || events.length <= 1) return;
          dragRef.current = { active: true, startX: e.clientX, moved: false };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d.active) return;
          const dx = e.clientX - d.startX;
          if (Math.abs(dx) > 46) {
            d.moved = true;
            d.startX = e.clientX;
            stepBy(dx < 0 ? 1 : -1);
          }
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
          window.setTimeout(() => {
            dragRef.current.moved = false;
          }, 50);
        }}
        onPointerCancel={() => {
          dragRef.current.active = false;
          dragRef.current.moved = false;
        }}
      >
        <div className="tl-rail__arc-line" aria-hidden="true" />

        <button
          type="button"
          className="tl-rail__arrow tl-rail__arrow--prev glass"
          aria-label="上一组事件"
          disabled={safeIndex <= 0}
          onClick={() => stepBy(-1)}
        >
          <ChevronLeft size={17} />
        </button>

        <div className="tl-rail__stage" role="listbox" aria-label="时间轨道事件节点">
          {visibleSlice.map((ev, sliceIdx) => {
            const globalIdx = winStart + sliceIdx;
            const d = globalIdx - safeIndex;
            const absD = Math.abs(d);
            const stepPx = isCompact ? 154 : 204;
            const tx = d * stepPx;
            const ty = Math.min(absD, 4) * Math.min(absD, 4) * 5.2;
            const scale = clamp(1 - absD * 0.11, 0.64, 1);
            const opacity = absD > 4 ? 0 : clamp(1 - absD * 0.2, 0.24, 1);
            const isFocused = globalIdx === safeIndex;

            return (
              <button
                key={ev.id}
                type="button"
                role="option"
                aria-selected={isFocused}
                data-event-id={ev.id}
                data-focused={isFocused ? 'true' : 'false'}
                className={`tl-rail__node ${isFocused ? 'is-focused' : ''} ${ev.isMilestone ? 'is-milestone' : ''}`}
                style={{
                  transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
                  opacity: opacity.toFixed(3),
                  zIndex: Math.round(30 - absD * 4),
                  pointerEvents: absD <= 4 ? 'auto' : 'none',
                }}
                onClick={() => {
                  if (dragRef.current.moved) return;
                  if (isFocused) {
                    onOpenMemory(ev, mainCoverImgRef.current);
                  } else {
                    onChangeIndex(globalIdx);
                  }
                }}
                onMouseEnter={() => onHoverMedia?.(ev.cover)}
              >
                <div className="tl-rail__thumb">
                  {ev.cover ? (
                    <Photo
                      media={ev.cover}
                      sizes="180px"
                      priority={absD <= 1}
                      position={focalToCss(
                        resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact),
                      )}
                      className="tl-rail__img"
                    />
                  ) : (
                    <div className="tl-rail__img tl-rail__img--placeholder" />
                  )}
                  {ev.isMilestone && (
                    <span className="tl-rail__star" aria-hidden="true">
                      <Star size={10} fill="currentColor" />
                    </span>
                  )}
                </div>

                <span className="tl-rail__stem" aria-hidden="true" />
                <span className="tl-rail__dot" aria-hidden="true" />
                <span className="tl-rail__date">{formatEventDateShort(ev)}</span>
                <span className="tl-rail__title">{ev.shortTitle}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="tl-rail__arrow tl-rail__arrow--next glass"
          aria-label="下一组事件"
          disabled={safeIndex >= events.length - 1}
          onClick={() => stepBy(1)}
        >
          <ChevronRight size={17} />
        </button>
      </div>

      {/* Bottom Global Temporal Density Minimap Dock */}
      <div className="tl-minimap glass" aria-label="时间密度缩略导航">
        <span className="tl-minimap__pos">
          {String(safeIndex + 1).padStart(2, '0')} / {String(events.length).padStart(2, '0')}
        </span>

        <div className="tl-minimap__bars">
          {minimapBars.map((bar) => {
            const pct = clamp(Math.round((bar.weight / maxMediaCount) * 100), 22, 100);
            return (
              <button
                key={bar.key}
                type="button"
                className={`tl-minimap__bar ${bar.active ? 'is-active' : ''} ${bar.hasMilestone ? 'is-milestone' : ''}`}
                title={bar.label}
                aria-label={bar.label}
                onClick={() => onChangeIndex(bar.targetIndex)}
              >
                <span className="tl-minimap__fill" style={{ height: `${pct}%` }} />
              </button>
            );
          })}
        </div>

        <span className="tl-minimap__hint">{formatEventDateShort(activeEvent)}</span>
      </div>
    </section>
  );
}
