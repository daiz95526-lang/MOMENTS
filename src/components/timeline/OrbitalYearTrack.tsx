import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Images,
  Layers,
  MapPin,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { focalToCss, formatEventDateShort } from '../../../shared/format';
import type {
  MediaAssetDTO,
  TimelineEventNodeRefDTO,
  TimelineMonthBucketDTO,
  TimelineYearBucketDTO,
} from '../../../shared/types';
import { useTimelineEvents } from '../../data/queries';
import { Photo } from '../photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';

const MONTH_LABELS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
] as const;

function formatShortNodeDate(ev: TimelineEventNodeRefDTO): string {
  return formatEventDateShort(ev);
}

/**
 * Subtle curved arc vertical offset (px) across months 1..12 so the annual track
 * reads as a true spatial arc rather than a flat spreadsheet axis.
 */
function arcOffsetPx(month: number): number {
  const norm = (month - 6.5) / 5.5; // -1 .. +1
  return Math.round(norm * norm * 24 - 12); // gentle concave curve (-12px center, +12px edges)
}

export interface OrbitalYearTrackProps {
  yearBucket: TimelineYearBucketDTO;
  selectedMonth: number | 'year-only' | null;
  lifeStage?: string;
  milestoneOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
  onSelectMonth: (month: number, anchorEventId?: string) => void;
  onOpenMemoryDirect: (eventId: string) => void;
  onSelectYearOnly?: () => void;
  onHoverMedia?: (media: MediaAssetDTO | null) => void;
}

export function OrbitalYearTrack({
  yearBucket,
  selectedMonth,
  lifeStage,
  milestoneOnly,
  dateFrom,
  dateTo,
  onSelectMonth,
  onOpenMemoryDirect,
  onSelectYearOnly,
  onHoverMedia,
}: OrbitalYearTrackProps) {
  const isCompact = useIsCompactViewport(768);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const expansionRef = useRef<HTMLDivElement>(null);

  const activeMonths = useMemo(
    () => yearBucket.months.filter((m) => m.eventCount > 0),
    [yearBucket.months],
  );

  // Expanded month inside Annual Orbit for inspecting & entering every event in a multi-event month
  const [expandedMonth, setExpandedMonth] = useState<number | null>(() => {
    if (typeof selectedMonth === 'number') {
      const m = yearBucket.months.find((x) => x.month === selectedMonth);
      if (m && m.eventCount > 1) return selectedMonth;
    }
    return null;
  });

  // Reset expansion if the active year changes
  useEffect(() => {
    setExpandedMonth((prev) => {
      if (prev === null) return null;
      const found = yearBucket.months.find((m) => m.month === prev);
      return found && found.eventCount > 1 ? prev : null;
    });
  }, [yearBucket.year, yearBucket.months]);

  // Center active months horizontally on narrow/scrollable viewports
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 8) return;
    if (activeMonths.length === 0) return;
    const midMonth = activeMonths[Math.floor(activeMonths.length / 2)].month;
    const slot = scroller.querySelector<HTMLElement>(`[data-month="${midMonth}"]`);
    if (!slot) return;
    const targetLeft = Math.max(
      0,
      slot.offsetLeft + slot.offsetWidth / 2 - scroller.clientWidth / 2,
    );
    scroller.scrollTo({ left: targetLeft, behavior: 'auto' });
  }, [yearBucket.year, activeMonths]);

  const expandedBucket: TimelineMonthBucketDTO | null = useMemo(() => {
    if (expandedMonth === null) return null;
    return yearBucket.months.find((m) => m.month === expandedMonth && m.eventCount > 0) ?? null;
  }, [expandedMonth, yearBucket.months]);

  // If a dense month has more events than the inline overview cap (60), fetch full month list transparently
  const needsFullFetch = Boolean(
    expandedBucket &&
      expandedBucket.eventCount > (expandedBucket.events?.length ?? 0),
  );
  const { data: fullMonthData } = useTimelineEvents(
    {
      year: yearBucket.year,
      month: expandedBucket?.month,
      from: dateFrom || undefined,
      to: dateTo || undefined,
      lifeStage: lifeStage || undefined,
      milestoneOnly: milestoneOnly || undefined,
      sort: 'newest',
      limit: 200,
    },
    needsFullFetch,
  );

  const expandedEvents: TimelineEventNodeRefDTO[] = useMemo(() => {
    if (!expandedBucket) return [];
    if (needsFullFetch && fullMonthData?.items?.length) {
      return fullMonthData.items.map((ev) => ({
        id: ev.id,
        slug: ev.slug,
        title: ev.title,
        shortTitle: ev.shortTitle || ev.title,
        date: ev.date,
        placeName: ev.place?.name ?? null,
        mediaCount: ev.mediaCount,
        isMilestone: Boolean(ev.isMilestone || ev.type === 'milestone'),
        lifeStage: ev.lifeStage ?? null,
        cover: ev.cover,
        coverFocal: ev.coverFocal,
        coverMobileFocal: ev.coverMobileFocal ?? null,
      }));
    }
    return expandedBucket.events ?? [];
  }, [expandedBucket, needsFullFetch, fullMonthData?.items]);

  // Alternate active months strictly above/below the curved arc to prevent neighboring collisions
  const activeSideMap = useMemo(() => {
    const map = new Map<number, 'top' | 'bottom'>();
    activeMonths.forEach((m, idx) => {
      map.set(m.month, idx % 2 === 0 ? 'top' : 'bottom');
    });
    return map;
  }, [activeMonths]);

  const densityMode =
    activeMonths.length <= 2 ? 'sparse' : activeMonths.length <= 5 ? 'medium' : 'dense';

  const handleMonthNodeClick = (mb: TimelineMonthBucketDTO) => {
    if (mb.eventCount <= 1) {
      const onlyId = mb.events?.[0]?.id ?? mb.coverEventId ?? undefined;
      onSelectMonth(mb.month, onlyId);
      return;
    }
    setExpandedMonth((prev) => (prev === mb.month ? null : mb.month));
    onHoverMedia?.(mb.cover);
    window.setTimeout(() => {
      expansionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  return (
    <section
      className={`tl-orbital tl-orbital--${densityMode}`}
      aria-label={`${yearBucket.year} 年度时间轨道`}
      data-testid="timeline-orbital-track"
      data-year={yearBucket.year}
      data-density={densityMode}
    >
      <div className="tl-orbital__hint">
        <span>
          {yearBucket.year} 年度轨道 · {yearBucket.activeMonthCount} 个活跃月份 ·{' '}
          {yearBucket.eventCount} 组记忆 · {yearBucket.photoCount} 幅作品
        </span>
        {(yearBucket.milestoneCount ?? 0) > 0 && (
          <span className="tl-orbital__milestone-note">
            <Star size={11} fill="currentColor" />
            <span>{yearBucket.milestoneCount} 项里程碑</span>
          </span>
        )}
        <span className="tl-orbital__tip">
          单记忆月份直达事件长卷 · 多记忆月份点击即可空间展开全部地点与事件
        </span>
      </div>

      <div className="tl-orbital__stage">
        <div className="tl-orbital__watermark" aria-hidden="true">
          {yearBucket.year}
        </div>

        <div ref={scrollerRef} className="tl-orbital__scroll">
          <div className="tl-orbital__rail">
            {/* Subtle curved orbital SVG spine */}
            <svg
              className="tl-orbital__arc-svg"
              viewBox="0 0 1200 120"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="tlOrbitGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(255,255,255,0.06)" />
                  <stop offset="22%" stopColor="rgba(242,195,143,0.42)" />
                  <stop offset="50%" stopColor="rgba(242,195,143,0.72)" />
                  <stop offset="78%" stopColor="rgba(242,195,143,0.42)" />
                  <stop offset="100%" stopColor="rgba(255,255,255,0.06)" />
                </linearGradient>
              </defs>
              <path
                d="M 24 72 Q 600 36 1176 72"
                fill="none"
                stroke="url(#tlOrbitGrad)"
                strokeWidth="2"
              />
            </svg>

            {yearBucket.months.map((mb: TimelineMonthBucketDTO) => {
              const hasEvents = mb.eventCount > 0;
              const side = activeSideMap.get(mb.month) ?? 'top';
              const isSelected = selectedMonth === mb.month;
              const isExpanded = expandedMonth === mb.month;
              const monthEvents = mb.events ?? [];
              const arcY = arcOffsetPx(mb.month);

              // Distinguish single (1), fanned small group (2-4), and dense cluster (5+)
              const nodeKind =
                mb.eventCount <= 1
                  ? 'single'
                  : mb.eventCount <= 4
                    ? 'fan'
                    : 'cluster';

              const uniquePlaces = [
                ...new Set(
                  monthEvents
                    .map((e) => e.placeName || e.shortTitle)
                    .filter((s): s is string => Boolean(s)),
                ),
              ];
              const singleEvent = monthEvents[0] ?? null;

              return (
                <div
                  key={mb.key}
                  className={`tl-orbital__slot ${hasEvents ? `is-active is-${side}` : 'is-empty'} ${isSelected ? 'is-selected' : ''} ${isExpanded ? 'is-expanded' : ''}`}
                  data-month={mb.month}
                  data-event-count={mb.eventCount}
                  style={{ '--arc-y': `${arcY}px` } as React.CSSProperties}
                >
                  {hasEvents ? (
                    <button
                      type="button"
                      className={`tl-orbital__node tl-orbital__node--${nodeKind}`}
                      data-testid={`orbital-month-${mb.month}`}
                      aria-expanded={mb.eventCount > 1 ? isExpanded : undefined}
                      aria-label={`${yearBucket.year}年${MONTH_LABELS[mb.month - 1]}，${mb.eventCount}组记忆，${mb.photoCount}张照片${uniquePlaces.length > 0 ? `，包含${uniquePlaces.slice(0, 4).join('、')}` : ''}`}
                      onClick={() => handleMonthNodeClick(mb)}
                      onMouseEnter={() => onHoverMedia?.(mb.cover)}
                      onFocus={() => onHoverMedia?.(mb.cover)}
                    >
                      {nodeKind === 'single' && singleEvent ? (
                        <div className="tl-orbital__single-plate">
                          {singleEvent.cover && (
                            <Photo
                              media={singleEvent.cover}
                              sizes="(max-width: 768px) 190px, 260px"
                              priority
                              position={focalToCss(
                                resolveResponsiveFocal(
                                  singleEvent.coverFocal,
                                  singleEvent.coverMobileFocal,
                                  isCompact,
                                ),
                              )}
                              className="tl-orbital__img"
                            />
                          )}
                          {singleEvent.isMilestone && (
                            <span className="tl-orbital__star" title="人生里程碑">
                              <Star size={11} fill="currentColor" />
                            </span>
                          )}
                        </div>
                      ) : nodeKind === 'fan' ? (
                        /* 2-4 events: distinguishable side-by-side / fanned tiles with each event's own cover & place badge! */
                        <div
                          className={`tl-orbital__fan tl-orbital__fan--n${Math.min(4, monthEvents.length)}`}
                        >
                          {monthEvents.slice(0, 4).map((ev) => (
                            <span key={ev.id} className="tl-orbital__fan-tile">
                              {ev.cover && (
                                <Photo
                                  media={ev.cover}
                                  sizes="140px"
                                  priority
                                  position={focalToCss(
                                    resolveResponsiveFocal(
                                      ev.coverFocal,
                                      ev.coverMobileFocal,
                                      isCompact,
                                    ),
                                  )}
                                  className="tl-orbital__img"
                                />
                              )}
                              <span className="tl-orbital__fan-tag">
                                {ev.placeName || ev.shortTitle}
                              </span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        /* 5+ events: intentional photographic cluster with prominent count badge */
                        <div className="tl-orbital__cluster-card">
                          <div className="tl-orbital__cluster-grid">
                            {monthEvents.slice(0, 4).map((ev) => (
                              <span key={ev.id} className="tl-orbital__cluster-cell">
                                {ev.cover && (
                                  <Photo
                                    media={ev.cover}
                                    sizes="120px"
                                    position={focalToCss(
                                      resolveResponsiveFocal(
                                        ev.coverFocal,
                                        ev.coverMobileFocal,
                                        isCompact,
                                      ),
                                    )}
                                    className="tl-orbital__img"
                                  />
                                )}
                              </span>
                            ))}
                          </div>
                          <span className="tl-orbital__cluster-badge">
                            <Layers size={11} />
                            <span>{mb.eventCount} 组记忆</span>
                          </span>
                        </div>
                      )}

                      <div className="tl-orbital__meta">
                        <div className="tl-orbital__meta-top">
                          <span className="tl-orbital__month-code">
                            {String(mb.month).padStart(2, '0')}月
                          </span>
                          <span className="tl-orbital__counts">
                            {mb.eventCount} 组 · {mb.photoCount} 图
                          </span>
                        </div>

                        {nodeKind === 'single' && singleEvent ? (
                          <span className="tl-orbital__semantic-label">
                            {singleEvent.title}
                            {singleEvent.placeName && singleEvent.placeName !== singleEvent.title
                              ? ` · ${singleEvent.placeName}`
                              : ''}
                          </span>
                        ) : (
                          <span className="tl-orbital__places-line">
                            {uniquePlaces.slice(0, 4).join(' · ')}
                            {uniquePlaces.length > 4 ? ` 等 ${mb.eventCount} 处` : ''}
                          </span>
                        )}

                        {mb.eventCount > 1 && (
                          <span className="tl-orbital__expand-cue">
                            {isExpanded ? '已展开 · 点击收起' : `点击展开全部 ${mb.eventCount} 组记忆`}
                          </span>
                        )}
                      </div>
                    </button>
                  ) : (
                    <div className="tl-orbital__empty-spacer" aria-hidden="true" />
                  )}

                  <span className="tl-orbital__stem" aria-hidden="true" />
                  <span className="tl-orbital__dot" aria-hidden="true" />
                  <span className="tl-orbital__tick-label">{MONTH_LABELS[mb.month - 1]}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* On-Demand Spatial Multi-Event Expansion Panel (zero occlusion, every event directly reachable!) */}
        {expandedBucket && (
          <div
            ref={expansionRef}
            className="tl-month-expand glass"
            data-testid="month-expansion-panel"
            data-expanded-month={expandedBucket.month}
          >
            <div className="tl-month-expand__head">
              <div className="tl-month-expand__title-wrap">
                <span className="tl-month-expand__kicker">
                  {yearBucket.year} 年 {String(expandedBucket.month).padStart(2, '0')} 月 · 空间展开
                </span>
                <h3>
                  共 {expandedBucket.eventCount} 组独立记忆 · {expandedBucket.photoCount} 幅作品
                </h3>
              </div>

              <div className="tl-month-expand__actions">
                <button
                  type="button"
                  className="btn btn--accent tl-month-expand__journey-btn"
                  onClick={() => onSelectMonth(expandedBucket.month)}
                >
                  <span>进入 {expandedBucket.month} 月事件长卷</span>
                  <ArrowRight size={14} />
                </button>
                <button
                  type="button"
                  className="tl-popover__close"
                  aria-label="收起月份展开面板"
                  onClick={() => setExpandedMonth(null)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div
              className={`tl-month-expand__grid ${expandedEvents.length > 8 ? 'is-dense' : ''}`}
              role="list"
              aria-label={`${yearBucket.year}年${expandedBucket.month}月全部记忆事件`}
            >
              {expandedEvents.map((ev) => {
                const focal = resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact);
                return (
                  <article
                    key={ev.id}
                    role="listitem"
                    className="tl-expand-card"
                    data-testid="month-expansion-item"
                    data-event-id={ev.id}
                  >
                    <button
                      type="button"
                      className="tl-expand-card__main"
                      onClick={() => onSelectMonth(expandedBucket.month, ev.id)}
                      onMouseEnter={() => onHoverMedia?.(ev.cover)}
                    >
                      <div className="tl-expand-card__thumb">
                        {ev.cover ? (
                          <Photo
                            media={ev.cover}
                            sizes="(max-width: 768px) 220px, 280px"
                            position={focalToCss(focal)}
                            className="tl-expand-card__img"
                          />
                        ) : (
                          <div className="tl-expand-card__placeholder" />
                        )}
                        {ev.isMilestone && (
                          <span className="tl-expand-card__star" title="人生里程碑">
                            <Star size={10} fill="currentColor" />
                          </span>
                        )}
                      </div>

                      <div className="tl-expand-card__body">
                        <span className="tl-expand-card__date">{formatShortNodeDate(ev)}</span>
                        <h4 className="tl-expand-card__title">{ev.title}</h4>
                        <div className="tl-expand-card__meta">
                          {ev.placeName && (
                            <span className="tl-expand-card__place">
                              <MapPin size={11} />
                              <span>{ev.placeName}</span>
                            </span>
                          )}
                          <span className="tl-expand-card__count">
                            <Images size={11} />
                            <span>{ev.mediaCount} 张</span>
                          </span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      className="tl-expand-card__direct glass"
                      title={`直接查看「${ev.title}」详情`}
                      aria-label={`直接查看「${ev.title}」详情`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMemoryDirect(ev.id);
                      }}
                    >
                      <ArrowUpRight size={13} />
                    </button>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {yearBucket.yearOnlyEventCount > 0 && onSelectYearOnly && (
          <div className="tl-orbital__year-only">
            <button
              type="button"
              className={`tl-year-only-pill glass ${selectedMonth === 'year-only' ? 'is-active' : ''}`}
              onClick={onSelectYearOnly}
            >
              <Sparkles size={13} />
              <span>
                {yearBucket.year} 年仅知年份 · {yearBucket.yearOnlyEventCount} 组记忆（
                {yearBucket.yearOnlyPhotoCount} 幅）
              </span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
