import { useEffect, useMemo, useRef } from 'react';
import { CalendarOff, ChevronLeft, ChevronRight, Sparkles, Star } from 'lucide-react';
import { focalToCss } from '../../../shared/format';
import type {
  MediaAssetDTO,
  TimelineMonthBucketDTO,
  TimelineUndatedBucketDTO,
  TimelineYearBucketDTO,
} from '../../../shared/types';
import { Photo } from '../photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';

export interface MultiYearHorizonProps {
  years: TimelineYearBucketDTO[];
  activeYear: number | null;
  undated: TimelineUndatedBucketDTO | null;
  showUndatedNode: boolean;
  onSelectYear: (year: number) => void;
  onFocusYear?: (year: number) => void;
  onSelectUndated?: () => void;
  onHoverMedia?: (media: MediaAssetDTO | null) => void;
}

/**
 * Multi-Year Horizontal Spatial Era & Year Horizon.
 * Ordered chronologically left -> right (oldest -> latest) and auto-scrolled
 * so the latest/active year sits cleanly in view with zero right-edge cutoff.
 */
export function MultiYearHorizon({
  years,
  activeYear,
  undated,
  showUndatedNode,
  onSelectYear,
  onFocusYear,
  onSelectUndated,
  onHoverMedia,
}: MultiYearHorizonProps) {
  const isCompact = useIsCompactViewport(768);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Map<number, HTMLElement>>(new Map());
  const dragRef = useRef({ active: false, startX: 0, startScroll: 0, moved: false });

  // Chronological oldest -> newest so time flows naturally left to right
  const chronoYears = useMemo(() => [...years].sort((a, b) => a.year - b.year), [years]);
  const targetYear = activeYear ?? chronoYears[chronoYears.length - 1]?.year ?? null;

  // Auto-position to latest/selected year on mount & when activeYear changes
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || targetYear === null) return;
    const node = nodeRefs.current.get(targetYear);
    if (!node) return;
    const targetLeft =
      node.offsetLeft - Math.max(24, (scroller.clientWidth - node.offsetWidth) / 2);
    scroller.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: 'auto',
    });
  }, [targetYear, chronoYears.length]);

  // Translate vertical/horizontal wheel cleanly into horizontal scroll without blocking Ctrl/Meta browser zoom
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (el.scrollWidth <= el.clientWidth + 4) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.62), behavior: 'smooth' });
  };

  return (
    <section
      className="tl-horizon"
      aria-label="多年人生时代柱廊"
      data-testid="timeline-multiyear-horizon"
      data-year-count={chronoYears.length}
    >
      <div className="tl-horizon__bar">
        <span className="tl-horizon__summary">
          横跨 {chronoYears[0]?.year} — {chronoYears[chronoYears.length - 1]?.year} · 共{' '}
          {chronoYears.length} 个年度（已定位至 {targetYear} 年）
        </span>

        <div className="tl-horizon__step-btns">
          <button
            type="button"
            className="tl-circle-btn glass"
            aria-label="向左浏览更早年份"
            onClick={() => scrollByStep(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="tl-circle-btn glass"
            aria-label="向右浏览更新年份"
            onClick={() => scrollByStep(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="tl-horizon__scroller"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const el = scrollerRef.current;
          if (!el) return;
          dragRef.current = {
            active: true,
            startX: e.clientX,
            startScroll: el.scrollLeft,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          const el = scrollerRef.current;
          if (!d.active || !el) return;
          const dx = e.clientX - d.startX;
          if (Math.abs(dx) > 6) d.moved = true;
          if (d.moved) {
            el.scrollLeft = d.startScroll - dx;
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
        <div className="tl-horizon__track">
          <div className="tl-horizon__spine" aria-hidden="true" />

          {chronoYears.map((yb, idx) => {
            const isSelected = yb.year === targetYear;
            const elevated = idx % 2 === 0;
            const covers = (yb.previewCovers.length > 0
              ? yb.previewCovers
              : yb.cover
                ? [yb.cover]
                : []
            ).slice(0, 3);
            const focal = resolveResponsiveFocal(yb.coverFocal, yb.coverMobileFocal, isCompact);

            return (
              <article
                key={yb.year}
                ref={(el) => {
                  if (el) nodeRefs.current.set(yb.year, el);
                  else nodeRefs.current.delete(yb.year);
                }}
                className={`tl-year-pillar ${isSelected ? 'is-active' : ''} ${elevated ? 'is-elevated' : ''}`}
                data-year={yb.year}
              >
                <button
                  type="button"
                  className="tl-year-pillar__btn"
                  data-testid={`horizon-year-${yb.year}`}
                  aria-label={`${yb.year}年，${yb.eventCount}组记忆，${yb.photoCount}张照片`}
                  onClick={() => {
                    if (dragRef.current.moved) return;
                    onSelectYear(yb.year);
                  }}
                  onMouseEnter={() => {
                    onFocusYear?.(yb.year);
                    onHoverMedia?.(yb.cover);
                  }}
                >
                  {yb.lifeStages && yb.lifeStages.length > 0 && (
                    <span className="tl-year-pillar__stage">{yb.lifeStages[0]}</span>
                  )}

                  <div className="tl-year-pillar__stack">
                    {covers.map((asset, cIdx) => (
                      <span
                        key={asset.id}
                        className={`tl-year-pillar__plate tl-year-pillar__plate--${cIdx}`}
                      >
                        <Photo
                          media={asset}
                          sizes="(max-width: 768px) 220px, 280px"
                          priority={isSelected && cIdx === 0}
                          position={cIdx === 0 ? focalToCss(focal) : '50% 50%'}
                          className="tl-year-pillar__img"
                        />
                      </span>
                    ))}
                    {(yb.milestoneCount ?? 0) > 0 && (
                      <span className="tl-year-pillar__milestone">
                        <Star size={11} fill="currentColor" />
                        <span>{yb.milestoneCount}</span>
                      </span>
                    )}
                  </div>

                  <div className="tl-year-pillar__body">
                    <span className="tl-year-pillar__num">{yb.year}</span>
                    <span className="tl-year-pillar__stats">
                      {yb.eventCount} 组记忆 · {yb.photoCount} 幅作品
                    </span>
                    <div className="tl-year-pillar__months" aria-hidden="true">
                      {yb.months.map((m) => (
                        <span
                          key={m.key}
                          className={`tl-year-pillar__m-dot ${m.eventCount > 0 ? 'has-data' : ''}`}
                        />
                      ))}
                    </div>
                  </div>
                </button>

                <span className="tl-year-pillar__stem" aria-hidden="true" />
                <span className="tl-year-pillar__anchor" aria-hidden="true" />
              </article>
            );
          })}

          {showUndatedNode && undated && undated.eventCount > 0 && onSelectUndated && (
            <article className="tl-year-pillar tl-year-pillar--undated">
              <button
                type="button"
                className="tl-year-pillar__btn"
                onClick={onSelectUndated}
                onMouseEnter={() => onHoverMedia?.(undated.cover)}
              >
                <span className="tl-year-pillar__stage">待补日期</span>
                <div className="tl-year-pillar__stack tl-year-pillar__stack--single">
                  {undated.cover ? (
                    <span className="tl-year-pillar__plate tl-year-pillar__plate--0">
                      <Photo
                        media={undated.cover}
                        sizes="240px"
                        position={focalToCss(
                          resolveResponsiveFocal(
                            undated.coverFocal,
                            undated.coverMobileFocal,
                            isCompact,
                          ),
                        )}
                        className="tl-year-pillar__img"
                      />
                    </span>
                  ) : (
                    <span className="tl-year-pillar__undated-icon">
                      <CalendarOff size={24} />
                    </span>
                  )}
                </div>
                <div className="tl-year-pillar__body">
                  <span className="tl-year-pillar__num tl-year-pillar__num--sm">未标日期</span>
                  <span className="tl-year-pillar__stats">
                    {undated.eventCount} 组记忆 · {undated.photoCount} 幅
                  </span>
                </div>
              </button>
              <span className="tl-year-pillar__stem" aria-hidden="true" />
              <span className="tl-year-pillar__anchor" aria-hidden="true" />
            </article>
          )}
        </div>
      </div>
    </section>
  );
}

export interface DenseMonthHorizonProps {
  yearBucket: TimelineYearBucketDTO;
  selectedMonth: number | 'year-only' | null;
  onSelectMonth: (month: number) => void;
  onSelectYearOnly?: () => void;
  onHoverMedia?: (media: MediaAssetDTO | null) => void;
}

/**
 * Dense-Year Spatial Month Horizon (used when a year has 5-12 active months so
 * photo clusters never overlap).
 */
export function DenseMonthHorizon({
  yearBucket,
  selectedMonth,
  onSelectMonth,
  onSelectYearOnly,
  onHoverMedia,
}: DenseMonthHorizonProps) {
  const isCompact = useIsCompactViewport(768);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const activeMonths = useMemo(
    () => yearBucket.months.filter((m) => m.eventCount > 0),
    [yearBucket.months],
  );

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (el.scrollWidth <= el.clientWidth + 4) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(300, el.clientWidth * 0.6), behavior: 'smooth' });
  };

  return (
    <section
      className="tl-horizon tl-horizon--months"
      aria-label={`${yearBucket.year} 年月份柱廊`}
      data-testid="timeline-dense-month-horizon"
    >
      <div className="tl-horizon__bar">
        <span className="tl-horizon__summary">
          {yearBucket.year} 年 · {activeMonths.length} 个活跃月份 · {yearBucket.eventCount} 组记忆
        </span>
        <div className="tl-horizon__step-btns">
          <button
            type="button"
            className="tl-circle-btn glass"
            aria-label="向左浏览月份"
            onClick={() => scrollByStep(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="tl-circle-btn glass"
            aria-label="向右浏览月份"
            onClick={() => scrollByStep(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div ref={scrollerRef} className="tl-horizon__scroller">
        <div className="tl-horizon__track">
          <div className="tl-horizon__spine" aria-hidden="true" />

          {activeMonths.map((mb: TimelineMonthBucketDTO, idx) => {
            const isSelected = selectedMonth === mb.month;
            const covers = (mb.previewCovers.length > 0
              ? mb.previewCovers
              : mb.cover
                ? [mb.cover]
                : []
            ).slice(0, 3);
            const focal = resolveResponsiveFocal(mb.coverFocal, mb.coverMobileFocal, isCompact);

            return (
              <article
                key={mb.key}
                className={`tl-year-pillar tl-year-pillar--month ${isSelected ? 'is-active' : ''} ${idx % 2 === 0 ? 'is-elevated' : ''}`}
                data-month={mb.month}
              >
                <button
                  type="button"
                  className="tl-year-pillar__btn"
                  data-testid={`dense-month-${mb.month}`}
                  onClick={() => onSelectMonth(mb.month)}
                  onMouseEnter={() => onHoverMedia?.(mb.cover)}
                >
                  <div className="tl-year-pillar__stack">
                    {covers.map((asset, cIdx) => (
                      <span
                        key={asset.id}
                        className={`tl-year-pillar__plate tl-year-pillar__plate--${cIdx}`}
                      >
                        <Photo
                          media={asset}
                          sizes="220px"
                          priority={idx < 3 && cIdx === 0}
                          position={cIdx === 0 ? focalToCss(focal) : '50% 50%'}
                          className="tl-year-pillar__img"
                        />
                      </span>
                    ))}
                    {(mb.milestoneCount ?? 0) > 0 && (
                      <span className="tl-year-pillar__milestone">
                        <Star size={11} fill="currentColor" />
                        <span>{mb.milestoneCount}</span>
                      </span>
                    )}
                  </div>

                  <div className="tl-year-pillar__body">
                    <span className="tl-year-pillar__num tl-year-pillar__num--month">
                      {String(mb.month).padStart(2, '0')}月
                    </span>
                    <span className="tl-year-pillar__stats">
                      {mb.eventCount} 组记忆 · {mb.photoCount} 幅
                    </span>
                    {mb.previewTitles && mb.previewTitles[0] && (
                      <span className="tl-year-pillar__preview">{mb.previewTitles[0]}</span>
                    )}
                  </div>
                </button>
                <span className="tl-year-pillar__stem" aria-hidden="true" />
                <span className="tl-year-pillar__anchor" aria-hidden="true" />
              </article>
            );
          })}

          {yearBucket.yearOnlyEventCount > 0 && onSelectYearOnly && (
            <article className="tl-year-pillar tl-year-pillar--month">
              <button type="button" className="tl-year-pillar__btn" onClick={onSelectYearOnly}>
                <span className="tl-year-pillar__stage">待补月份</span>
                <div className="tl-year-pillar__body">
                  <span className="tl-year-pillar__num tl-year-pillar__num--sm">
                    <Sparkles size={16} /> 仅知年份
                  </span>
                  <span className="tl-year-pillar__stats">
                    {yearBucket.yearOnlyEventCount} 组 · {yearBucket.yearOnlyPhotoCount} 幅
                  </span>
                </div>
              </button>
              <span className="tl-year-pillar__stem" aria-hidden="true" />
              <span className="tl-year-pillar__anchor" aria-hidden="true" />
            </article>
          )}
        </div>
      </div>
    </section>
  );
}
