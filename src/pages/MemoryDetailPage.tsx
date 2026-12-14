import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  Clock,
  Images,
  MapPin,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import {
  buildPlacesUrl,
  buildStudioUrl,
  buildTimelineUrlForEvent,
  hasRealPlace,
} from '../navigation/memoryContext';
import {
  focalToCss,
  formatEventDateLong,
  photoCountLabel,
  typeLabel,
} from '../../shared/format';
import type { MediaAssetDTO } from '../../shared/types';
import { DATA_MODE } from '../data/archiveClient';
import { useAuthMe, useMemoryDetail } from '../data/queries';
import { AmbientBackdrop, applyAmbient } from '../components/AmbientBackdrop';
import { MemoryCurationDrawer } from '../components/curation/MemoryCurationDrawer';
import { Photo } from '../components/photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../components/photo/useResponsiveFocal';
import { openPhotoViewer } from '../components/viewer/photoViewer';
import { expectsShared, land } from '../motion/shared';
import { navStore } from '../state/navStore';
import { ui } from '../state/ui';
import './MemoryDetailPage.css';

interface BalancedEntry {
  media: MediaAssetDTO;
  index: number;
  previewAspect: number;
}

type GallerySection =
  | { kind: 'panorama'; entry: BalancedEntry }
  | { kind: 'columns'; columns: BalancedEntry[][] };

function clampGalleryAspect(m: MediaAssetDTO): number {
  const raw = m.width / Math.max(1, m.height);
  if (m.frameClass === 'panorama' || raw >= 2.1) return Math.min(raw, 2.4);
  if (m.frameClass === 'ultra_tall' || raw < 0.5) return 0.55;
  return raw;
}

/**
 * Horizontal-reading balanced column layout that respects real photo aspect ratios:
 * - Distributes photos left-to-right into the shortest column so mixed landscape & portrait
 *   sets stay visually balanced while keeping chronological/curated order natural.
 * - Gives panoramas (>= 2.1) a dedicated wide showcase band instead of squishing into 1/3 width.
 * - Clamps ultra-tall previews (>= 0.55) while full height remains intact in PhotoSwipe viewer.
 */
function buildBalancedGallery(photos: MediaAssetDTO[], colCount: number): GallerySection[] {
  const sections: GallerySection[] = [];
  let batch: BalancedEntry[] = [];

  const flushBatch = () => {
    if (batch.length === 0) return;
    const effectiveCols =
      colCount <= 1
        ? 1
        : batch.length === 1
          ? 1
          : batch.length === 2 || batch.length === 4
            ? Math.min(2, colCount)
            : Math.min(colCount, batch.length);

    const cols: BalancedEntry[][] = Array.from({ length: effectiveCols }, () => []);
    const heights = new Array<number>(effectiveCols).fill(0);

    for (const item of batch) {
      let shortest = 0;
      for (let c = 1; c < effectiveCols; c++) {
        if (heights[c] < heights[shortest]) shortest = c;
      }
      cols[shortest].push(item);
      heights[shortest] += 1 / item.previewAspect + 0.08;
    }

    sections.push({ kind: 'columns', columns: cols });
    batch = [];
  };

  photos.forEach((media, index) => {
    const entry: BalancedEntry = {
      media,
      index,
      previewAspect: clampGalleryAspect(media),
    };
    if (media.frameClass === 'panorama' || media.aspectRatio >= 2.1) {
      flushBatch();
      sections.push({ kind: 'panorama', entry });
    } else {
      batch.push(entry);
    }
  });
  flushBatch();
  return sections;
}

function useGalleryColumnCount(): number {
  const [cols, setCols] = useState<number>(() => {
    if (typeof window === 'undefined') return 3;
    if (window.innerWidth <= 640) return 1;
    if (window.innerWidth <= 1020) return 2;
    return 3;
  });

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setCols(w <= 640 ? 1 : w <= 1020 ? 2 : 3);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return cols;
}

function isThumbVisibleInViewport(el: HTMLImageElement | null | undefined): boolean {
  if (!el || !el.isConnected) return false;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) {
    return false;
  }
  const r = el.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) return false;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const visibleW = Math.min(r.right, vw) - Math.max(r.left, 0);
  const visibleH = Math.min(r.bottom, vh) - Math.max(r.top, 0);
  return visibleW >= Math.min(24, r.width * 0.35) && visibleH >= Math.min(24, r.height * 0.35);
}

export function MemoryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const highlightPhotoId = searchParams.get('photo') || '';
  const isCompact = useIsCompactViewport(768);
  const galleryCols = useGalleryColumnCount();
  const historyOrigin = (
    location.state as { from?: 'home' | 'explore' | 'timeline' | 'places' | 'memories' } | null
  )?.from;
  const effectiveOrigin: 'home' | 'explore' | 'timeline' | 'places' | 'memories' | 'direct' =
    historyOrigin ?? 'direct';

  const { data: authMe } = useAuthMe();
  const canCurate =
    DATA_MODE === 'api' && Boolean(authMe?.authenticated && authMe.role === 'owner');
  const [curateOpen, setCurateOpen] = useState(false);

  const { data: detail, isLoading, isError, refetch } = useMemoryDetail(id);
  const event = detail?.event ?? null;
  const photos = useMemo(() => detail?.assets ?? [], [detail?.assets]);
  const railPhotos = detail?.highlights ?? photos.slice(0, 5);
  const cover = event?.cover ?? photos[0] ?? null;
  const gallerySections = useMemo(
    () => buildBalancedGallery(photos, galleryCols),
    [photos, galleryCols],
  );

  const [heroRevealed, setHeroRevealed] = useState(() => !(id && expectsShared(`event-${id}`)));
  const coverFrameRef = useRef<HTMLDivElement>(null);
  const gridImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const railImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    ui.setNavSection(
      effectiveOrigin === 'home'
        ? 'home'
        : effectiveOrigin === 'timeline'
          ? 'timeline'
          : effectiveOrigin === 'places'
            ? 'places'
            : effectiveOrigin === 'memories'
              ? 'memories'
              : 'explore',
    );
    if (effectiveOrigin === 'direct') {
      navStore.setFrom('direct');
      if (event) {
        const cur = navStore.get().explore;
        const wouldHide =
          (cur.type !== 'all' && cur.type !== event.type) ||
          (cur.place !== 'all' &&
            (cur.place === 'unknown' ? !!event.place : event.place?.id !== cur.place));
        navStore.patchExplore({
          activeEventId: event.id,
          ...(wouldHide ? { type: 'all', place: 'all', year: 'all' } : {}),
        });
      }
    } else {
      navStore.setFrom(effectiveOrigin);
    }
    applyAmbient(cover);
  }, [cover, id, event, effectiveOrigin]);

  useLayoutEffect(() => {
    if (!event) return;
    const sharedId = `event-${event.id}`;
    if (expectsShared(sharedId)) {
      setHeroRevealed(false);
      land(sharedId, coverFrameRef.current, {
        radius: 0,
        onReveal: () => setHeroRevealed(true),
      });
    } else {
      setHeroRevealed(true);
    }
  }, [event?.id]);

  // Honor `?photo=<assetId>` deep link by scrolling smoothly to the target photograph
  const scrolledPhotoRef = useRef<string>('');
  useEffect(() => {
    if (!highlightPhotoId || photos.length === 0) return;
    if (scrolledPhotoRef.current === highlightPhotoId) return;
    const targetImg = gridImgsRef.current.get(highlightPhotoId);
    if (!targetImg) return;
    scrolledPhotoRef.current = highlightPhotoId;
    window.requestAnimationFrame(() => {
      targetImg.closest('.detail-photo')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }, [highlightPhotoId, photos]);

  if (isLoading && !detail) {
    return (
      <div className="detail-missing page">
        <p style={{ color: 'rgba(255,255,255,0.65)' }}>正在加载记忆详情…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="detail-missing page">
        <h1>记忆详情加载失败</h1>
        <p>无法连接到本地档案服务，请检查服务后重试。</p>
        <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
          <RotateCcw size={14} />
          <span>重新加载</span>
        </button>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="detail-missing page">
        <h1>未找到该记忆事件</h1>
        <p>该事件可能尚未同步、已被移除或当前无权访问。</p>
        <Link to="/explore" className="btn btn--ghost">
          返回探索空间
        </Link>
      </div>
    );
  }

  const origin = effectiveOrigin;

  const handleBack = () => {
    navigate(
      effectiveOrigin === 'home'
        ? '/'
        : effectiveOrigin === 'timeline'
          ? '/timeline'
          : effectiveOrigin === 'places'
            ? '/places'
            : effectiveOrigin === 'memories'
              ? '/memories'
              : '/explore',
    );
  };

  const launchViewer = (
    index: number,
    source: 'grid' | 'rail' | 'cover' = 'grid',
    triggerButton?: HTMLElement | null,
  ) => {
    if (photos.length === 0) return;
    const safeIndex = Math.max(0, Math.min(index, photos.length - 1));
    const triggerImg =
      (triggerButton?.querySelector('img') as HTMLImageElement | null) ??
      (source === 'rail'
        ? railImgsRef.current.get(photos[safeIndex]?.id ?? '')
        : source === 'grid'
          ? gridImgsRef.current.get(photos[safeIndex]?.id ?? '')
          : null) ??
      null;

    const resolveVisibleThumb = (i: number): HTMLImageElement | null => {
      const targetMedia = photos[i];
      if (!targetMedia || targetMedia.eventId !== event.id) return null;
      const mediaId = targetMedia.id;

      if (
        triggerImg &&
        triggerImg.dataset.eventId === event.id &&
        triggerImg.dataset.mediaId === mediaId &&
        isThumbVisibleInViewport(triggerImg)
      ) {
        return triggerImg;
      }

      const railCandidate = railImgsRef.current.get(mediaId) ?? null;
      const gridCandidate = gridImgsRef.current.get(mediaId) ?? null;
      const ordered =
        source === 'grid' ? [gridCandidate, railCandidate] : [railCandidate, gridCandidate];

      for (const candidate of ordered) {
        if (
          candidate &&
          candidate.dataset.eventId === event.id &&
          candidate.dataset.mediaId === mediaId &&
          isThumbVisibleInViewport(candidate)
        ) {
          return candidate;
        }
      }

      return null;
    };

    const resolveInitialMsrcEl = (i: number): HTMLImageElement | null => {
      const visible = resolveVisibleThumb(i);
      if (visible) return visible;
      const m = photos[i];
      if (!m) return null;
      return railImgsRef.current.get(m.id) ?? gridImgsRef.current.get(m.id) ?? null;
    };

    openPhotoViewer({
      event,
      photos,
      startIndex: safeIndex,
      triggerFocusEl: triggerButton ?? (document.activeElement as HTMLElement | null),
      getThumbEl: resolveVisibleThumb,
      getMsrcEl: resolveInitialMsrcEl,
      onClose: () => {
        applyAmbient(cover);
      },
    });
  };

  const datePlaceLine = [
    formatEventDateLong(event),
    event.place ? event.place.region ?? event.place.name : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const coverFocal = resolveResponsiveFocal(event.coverFocal, event.coverMobileFocal, isCompact);
  const isBrightCoverLeft = Boolean(cover && cover.leftLuma > 0.5);

  return (
    <div className="detail page">
      <AmbientBackdrop media={cover} scene="memory-detail" layer="scene-default" label={event.title} />

      <section className="detail-hero">
        <div
          ref={coverFrameRef}
          className={`detail-hero__bg ${heroRevealed ? 'is-revealed' : ''}`}
        >
          {cover ? (
            <Photo
              media={cover}
              sizes="100vw"
              fidelity="hero"
              priority
              position={focalToCss(coverFocal)}
              className="detail-hero__img"
              data-event-id={event.id}
              data-media-id={cover.id}
            />
          ) : (
            <div className="detail-hero__img" style={{ background: 'rgba(18,22,30,0.92)' }} />
          )}
        </div>

        <div
          className={`detail-hero__scrim${isBrightCoverLeft ? ' detail-hero__scrim--bright' : ''}`}
          aria-hidden="true"
        />

        <div className="detail-hero__top">
          <button type="button" className="detail-back glass" onClick={handleBack}>
            <ArrowLeft size={16} strokeWidth={1.8} />
            <span>
              {origin === 'home'
                ? '返回首页'
                : origin === 'timeline'
                  ? '返回时光'
                  : origin === 'places'
                    ? '返回足迹'
                    : origin === 'memories'
                      ? '返回回忆'
                      : '返回探索'}
            </span>
          </button>

          {canCurate && (
            <div className="detail-hero__owner-actions">
              <button
                type="button"
                className="curate-trigger glass"
                onClick={() => setCurateOpen(true)}
              >
                <SlidersHorizontal size={14} strokeWidth={1.8} />
                <span>整理记忆</span>
              </button>
              <Link
                to={buildStudioUrl({ section: 'memories', memorySlugOrId: event.slug || event.id })}
                className="curate-trigger glass"
                data-testid="detail-open-studio"
              >
                <span>Studio</span>
                <ArrowUpRight size={13} strokeWidth={1.8} />
              </Link>
            </div>
          )}
        </div>

        <div className="detail-hero__content">
          <p className="detail-hero__eyebrow">{datePlaceLine}</p>
          <h1 className="t-display detail-hero__title">{event.title}</h1>
          {event.summary && <p className="detail-hero__summary">{event.summary}</p>}

          <div className="detail-hero__meta">
            <span>
              <Images size={14} strokeWidth={1.75} aria-hidden="true" />
              {photoCountLabel(event)}照片
            </span>
            {event.place &&
              (hasRealPlace(event) ? (
                <button
                  type="button"
                  className="detail-hero__meta-link"
                  data-testid="detail-open-places"
                  title={`在足迹地球查看「${event.place.name}」`}
                  onClick={() =>
                    navigate(buildPlacesUrl({ locationId: event.place!.id, eventId: event.id }), {
                      state: { from: effectiveOrigin === 'direct' ? 'explore' : effectiveOrigin },
                    })
                  }
                >
                  <MapPin size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>{event.place.name}</span>
                </button>
              ) : (
                <span>
                  <MapPin size={14} strokeWidth={1.75} aria-hidden="true" />
                  {event.place.name}
                </span>
              ))}
            <button
              type="button"
              className="detail-hero__meta-link"
              data-testid="detail-open-timeline"
              title="在时光长卷中定位此段记忆"
              onClick={() => navigate(buildTimelineUrlForEvent(event))}
            >
              <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>时光定位</span>
            </button>
            <span>
              <Tag size={14} strokeWidth={1.75} aria-hidden="true" />
              {typeLabel(event.type)}
            </span>
            {event.date.precision === 'unknown' && (
              <span>
                <Calendar size={14} strokeWidth={1.75} aria-hidden="true" />
                日期尚待整理
              </span>
            )}
          </div>

          <div className="detail-hero__actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={photos.length === 0}
              onClick={(e) => launchViewer(0, 'cover', e.currentTarget)}
            >
              <Images size={15} strokeWidth={1.9} />
              <span>查看照片</span>
            </button>

            <button
              type="button"
              className="btn glass detail-hero__reel"
              data-testid="detail-play-memory-btn"
              disabled={photos.length === 0}
              onClick={() => {
                const detailPath = `/memory/${encodeURIComponent(event.slug || event.id)}`;
                const returnOrigin = origin === 'direct' ? 'explore' : origin;
                navStore.setFrom(returnOrigin);
                navStore.setCinemaReturn(detailPath, returnOrigin);
                navigate(`/memories/play/${encodeURIComponent(event.slug || event.id)}`, {
                  state: { from: returnOrigin, returnPath: detailPath, autoplay: true },
                });
              }}
            >
              <Play size={14} fill="currentColor" strokeWidth={0} />
              <span>播放回忆</span>
            </button>
          </div>
        </div>

        {railPhotos.length > 0 && (
          <aside className="detail-rail" aria-label="快速预览照片">
            {railPhotos.map((m, i) => {
              const photoIdx = photos.findIndex((p) => p.id === m.id);
              const targetIdx = photoIdx >= 0 ? photoIdx : i;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`detail-rail__item ${i === 0 ? 'is-cover' : ''}`}
                  aria-label={`全屏查看：${m.caption || `${event.title} 第 ${targetIdx + 1} 张`}`}
                  onClick={(e) => launchViewer(targetIdx, 'rail', e.currentTarget)}
                >
                  <Photo
                    ref={(el) => {
                      if (el) railImgsRef.current.set(m.id, el);
                      else railImgsRef.current.delete(m.id);
                    }}
                    media={m}
                    sizes="160px"
                    priority={i < 3}
                    position={focalToCss(resolveResponsiveFocal(m.focal, m.mobileFocal, isCompact))}
                    data-viewer-thumb="rail"
                    data-event-id={event.id}
                    data-media-id={m.id}
                  />
                </button>
              );
            })}
          </aside>
        )}
      </section>

      <section className="detail-gallery" aria-labelledby="gallery-heading">
        <header className="detail-gallery__head">
          <div>
            <h2 id="gallery-heading" className="t-h2">
              全部影像
            </h2>
            <p className="detail-gallery__sub">
              点击任意照片进入全屏查看，支持缩放、拖动与原位返回。
            </p>
          </div>
          <span className="t-meta">
            {photos.length} 张{event.source === 'sample' ? ' · 示意档案' : ''}
          </span>
        </header>

        {photos.length === 0 ? (
          <div className="explore__empty" style={{ paddingBlock: 64 }}>
            <p className="explore__empty-title">该记忆事件暂无可展示的照片</p>
            <p className="explore__empty-desc">照片可能尚未导入或被设为仅所有者可见。</p>
          </div>
        ) : (
          <div className="detail-masonry detail-masonry--balanced">
            {gallerySections.map((sec, sIdx) =>
              sec.kind === 'panorama' ? (
                <figure
                  key={sec.entry.media.id}
                  className="detail-photo detail-photo--panorama"
                >
                  <button
                    type="button"
                    className="detail-photo__btn"
                    style={{ aspectRatio: `${sec.entry.previewAspect}` }}
                    aria-label={`查看第 ${sec.entry.index + 1} 张照片：${sec.entry.media.caption || event.title}`}
                    onClick={(e) => launchViewer(sec.entry.index, 'grid', e.currentTarget)}
                  >
                    <Photo
                      ref={(el) => {
                        if (el) gridImgsRef.current.set(sec.entry.media.id, el);
                        else gridImgsRef.current.delete(sec.entry.media.id);
                      }}
                      media={sec.entry.media}
                      sizes="94vw"
                      priority={sec.entry.index < 3}
                      position={focalToCss(
                        resolveResponsiveFocal(
                          sec.entry.media.focal,
                          sec.entry.media.mobileFocal,
                          isCompact,
                        ),
                      )}
                      className="detail-photo__img"
                      data-viewer-thumb="grid"
                      data-event-id={event.id}
                      data-media-id={sec.entry.media.id}
                    />
                    <span className="detail-photo__overlay" aria-hidden="true">
                      <span className="detail-photo__cap">{sec.entry.media.caption}</span>
                    </span>
                  </button>
                </figure>
              ) : (
                <div
                  key={`cols-${sIdx}`}
                  className="detail-masonry__row"
                  style={{
                    gridTemplateColumns: `repeat(${sec.columns.length}, minmax(0, 1fr))`,
                  }}
                >
                  {sec.columns.map((col, cIdx) => (
                    <div key={`c-${cIdx}`} className="detail-masonry__col">
                      {col.map(({ media: m, index: i, previewAspect }) => (
                        <figure key={m.id} className="detail-photo">
                          <button
                            type="button"
                            className="detail-photo__btn"
                            style={{ aspectRatio: `${previewAspect}` }}
                            aria-label={`查看第 ${i + 1} 张照片：${m.caption || event.title}`}
                            onClick={(e) => launchViewer(i, 'grid', e.currentTarget)}
                          >
                            <Photo
                              ref={(el) => {
                                if (el) gridImgsRef.current.set(m.id, el);
                                else gridImgsRef.current.delete(m.id);
                              }}
                              media={m}
                              sizes={
                                sec.columns.length === 1
                                  ? '94vw'
                                  : sec.columns.length === 2
                                    ? '(max-width: 640px) 94vw, 46vw'
                                    : '(max-width: 640px) 94vw, (max-width: 1020px) 46vw, 31vw'
                              }
                              priority={i < 3}
                              position={focalToCss(
                                resolveResponsiveFocal(m.focal, m.mobileFocal, isCompact),
                              )}
                              className="detail-photo__img"
                              data-viewer-thumb="grid"
                              data-event-id={event.id}
                              data-media-id={m.id}
                            />
                            <span className="detail-photo__overlay" aria-hidden="true">
                              <span className="detail-photo__cap">{m.caption}</span>
                            </span>
                          </button>
                        </figure>
                      ))}
                    </div>
                  ))}
                </div>
              ),
            )}
          </div>
        )}
      </section>

      {canCurate && (
        <MemoryCurationDrawer
          open={curateOpen}
          onClose={() => setCurateOpen(false)}
          event={event}
          photos={photos}
        />
      )}
    </div>
  );
}
