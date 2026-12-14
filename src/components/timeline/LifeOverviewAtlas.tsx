import { ArrowRight, ArrowUpRight, CalendarOff, Images, MapPin, Orbit, Star } from 'lucide-react';
import { focalToCss, formatEventDateShort } from '../../../shared/format';
import type {
  MediaAssetDTO,
  TimelineEventNodeRefDTO,
  TimelineLifeStageSummaryDTO,
  TimelineUndatedBucketDTO,
  TimelineYearBucketDTO,
} from '../../../shared/types';
import { Photo } from '../photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';

function formatNodeDate(ev: TimelineEventNodeRefDTO): string {
  return formatEventDateShort(ev);
}

export interface LifeOverviewAtlasProps {
  yearBucket: TimelineYearBucketDTO;
  lifeStages: TimelineLifeStageSummaryDTO[];
  undated: TimelineUndatedBucketDTO | null;
  showUndatedCard: boolean;
  onEnterAnnualOrbit: (year: number) => void;
  onEnterEventJourney: (year: number, eventId?: string) => void;
  onOpenMemoryDirect: (eventId: string) => void;
  onSelectUndated: () => void;
  onHoverMedia?: (media: MediaAssetDTO | null) => void;
}

/**
 * Scale 1 (人生全貌 · Life Overview) for single-year archives.
 * Presents an independent editorial macro chapter panorama — annual visual anchor,
 * photographic memory constellation (every real event distinguishable with exact
 * cover/place/date consistency), configured life stages & milestones, and an honest
 * undated archive companion — NEVER falling back to the 12-month orbital track.
 */
export function LifeOverviewAtlas({
  yearBucket,
  lifeStages,
  undated,
  showUndatedCard,
  onEnterAnnualOrbit,
  onEnterEventJourney,
  onOpenMemoryDirect,
  onSelectUndated,
  onHoverMedia,
}: LifeOverviewAtlasProps) {
  const isCompact = useIsCompactViewport(768);
  const highlights = yearBucket.highlightEvents ?? [];
  const activeMonths = yearBucket.months.filter((m) => m.eventCount > 0);
  const realStages = lifeStages.filter((s) => s.memoryCount > 0);
  const milestones = yearBucket.milestones ?? [];

  const constellationMode =
    highlights.length <= 1
      ? 'solo'
      : highlights.length === 2
        ? 'pair'
        : highlights.length <= 4
          ? 'quad'
          : 'gallery';

  return (
    <section
      className="tl-life-overview"
      aria-label={`${yearBucket.year} 人生全貌总览`}
      data-testid="timeline-life-overview"
      data-year={yearBucket.year}
    >
      <div className="tl-life-overview__grid">
        {/* Left Macro Chapter Anchor */}
        <div className="tl-life-anchor">
          <div className="tl-life-anchor__kicker">ANNUAL CHAPTER · 年度人生篇章</div>

          <div className="tl-life-anchor__year-row">
            <span className="tl-life-anchor__year">{yearBucket.year}</span>
            <div className="tl-life-anchor__stats">
              <div className="tl-life-stat">
                <strong>{yearBucket.eventCount}</strong>
                <span>组已标日期记忆</span>
              </div>
              <div className="tl-life-stat">
                <strong>{yearBucket.photoCount}</strong>
                <span>幅摄影作品</span>
              </div>
              <div className="tl-life-stat">
                <strong>{yearBucket.activeMonthCount}</strong>
                <span>个活跃月份</span>
              </div>
            </div>
          </div>

          {activeMonths.length > 0 && (
            <div className="tl-life-months-strip" aria-label="本年度活跃月份分布">
              {yearBucket.months.map((m) => (
                <span
                  key={m.key}
                  className={`tl-life-month-pip ${m.eventCount > 0 ? 'has-data' : ''}`}
                  title={
                    m.eventCount > 0
                      ? `${m.month}月 · ${m.eventCount}组记忆 · ${m.photoCount}幅`
                      : `${m.month}月 · 暂无记录`
                  }
                >
                  <span className="tl-life-month-pip__bar" />
                  <span className="tl-life-month-pip__label">{m.month}月</span>
                </span>
              ))}
            </div>
          )}

          {realStages.length > 0 && (
            <div className="tl-life-stages-card glass">
              <span className="tl-life-subkicker">已配置人生阶段</span>
              <div className="tl-life-stages-list">
                {realStages.map((st) => (
                  <div key={st.id} className="tl-life-stage-row">
                    <div>
                      <strong>{st.name}</strong>
                      {st.periodLabel && <span className="tl-life-stage-period">{st.periodLabel}</span>}
                    </div>
                    <span className="tl-life-stage-meta">
                      {st.memoryCount} 组 · {st.photoCount} 幅
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {milestones.length > 0 && (
            <div className="tl-life-milestones">
              <span className="tl-life-subkicker">
                <Star size={11} fill="currentColor" />
                <span>年度里程碑 ({milestones.length})</span>
              </span>
              <div className="tl-life-milestone-chips">
                {milestones.slice(0, 4).map((ms) => (
                  <button
                    key={ms.id}
                    type="button"
                    className="tl-life-milestone-chip"
                    onClick={() => onEnterEventJourney(yearBucket.year, ms.id)}
                  >
                    <Star size={11} fill="currentColor" />
                    <span>{ms.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="tl-life-anchor__actions">
            <button
              type="button"
              className="btn btn--accent"
              data-testid="life-overview-enter-orbit"
              onClick={() => onEnterAnnualOrbit(yearBucket.year)}
            >
              <Orbit size={15} />
              <span>展开 {yearBucket.year} 年度轨道</span>
              <ArrowRight size={14} />
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => onEnterEventJourney(yearBucket.year)}
            >
              <span>浏览事件长卷</span>
            </button>
          </div>

          {showUndatedCard && undated && undated.eventCount > 0 && (
            <button
              type="button"
              className="tl-life-undated glass"
              onClick={onSelectUndated}
              onMouseEnter={() => onHoverMedia?.(undated.cover)}
            >
              <div className="tl-life-undated__thumb">
                {undated.cover ? (
                  <Photo
                    media={undated.cover}
                    sizes="80px"
                    position={focalToCss(
                      resolveResponsiveFocal(undated.coverFocal, undated.coverMobileFocal, isCompact),
                    )}
                    className="tl-life-undated__img"
                  />
                ) : (
                  <CalendarOff size={18} />
                )}
              </div>
              <div className="tl-life-undated__copy">
                <span className="tl-life-undated__kicker">独立保存 · 待补日期</span>
                <strong>未标日期档案（{undated.eventCount} 组记忆 · {undated.photoCount} 幅）</strong>
              </div>
              <ArrowRight size={15} className="tl-life-undated__arrow" />
            </button>
          )}
        </div>

        {/* Right Annual Photographic Constellation (zero occlusion, 1-to-1 semantic binding) */}
        <div className="tl-life-constellation-wrap">
          <div className="tl-life-constellation__head">
            <span className="tl-life-subkicker">YEAR CONSTELLATION · {yearBucket.year} 年度摄影群落</span>
            <span className="tl-life-constellation__hint">
              点击任一记忆定格，直接进入该段时光事件长卷
            </span>
          </div>

          <div
            className={`tl-life-constellation tl-life-constellation--${constellationMode}`}
            data-testid="life-overview-constellation"
          >
            {highlights.map((ev, idx) => {
              const focal = resolveResponsiveFocal(ev.coverFocal, ev.coverMobileFocal, isCompact);
              return (
                <article
                  key={ev.id}
                  className={`tl-constellation-card tl-constellation-card--${idx}`}
                  data-event-id={ev.id}
                >
                  <button
                    type="button"
                    className="tl-constellation-card__main"
                    onClick={() => onEnterEventJourney(yearBucket.year, ev.id)}
                    onMouseEnter={() => onHoverMedia?.(ev.cover)}
                    onFocus={() => onHoverMedia?.(ev.cover)}
                  >
                    <div className="tl-constellation-card__media">
                      {ev.cover ? (
                        <Photo
                          media={ev.cover}
                          sizes={idx === 0 ? '(max-width: 768px) 92vw, 44vw' : '(max-width: 768px) 46vw, 24vw'}
                          priority={idx < 4}
                          position={focalToCss(focal)}
                          className="tl-constellation-card__img"
                        />
                      ) : (
                        <div className="tl-constellation-card__placeholder" />
                      )}
                      <div className="tl-constellation-card__scrim" aria-hidden="true" />
                      {ev.isMilestone && (
                        <span className="tl-constellation-card__star" title="人生里程碑">
                          <Star size={11} fill="currentColor" />
                        </span>
                      )}
                    </div>

                    <div className="tl-constellation-card__body">
                      <span className="tl-constellation-card__date">{formatNodeDate(ev)}</span>
                      <h3 className="tl-constellation-card__title">{ev.title}</h3>
                      <div className="tl-constellation-card__meta">
                        {ev.placeName && (
                          <span className="tl-constellation-card__place">
                            <MapPin size={11} />
                            <span>{ev.placeName}</span>
                          </span>
                        )}
                        <span className="tl-constellation-card__count">
                          <Images size={11} />
                          <span>{ev.mediaCount} 张</span>
                        </span>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    className="tl-constellation-card__direct glass"
                    title={`直接打开「${ev.title}」详情`}
                    aria-label={`直接打开「${ev.title}」详情`}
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
      </div>
    </section>
  );
}
