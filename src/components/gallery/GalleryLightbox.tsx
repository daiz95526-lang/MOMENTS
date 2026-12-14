import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Info,
  MapPin,
  Play,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { GalleryAssetItemDTO, MediaAssetDTO, MemoryEventDTO } from '../../../shared/types';
import { hasRealPlace } from '../../navigation/memoryContext';
import { useMemoryDetail } from '../../data/queries';
import { applyAmbient } from '../AmbientBackdrop';
import { AmbientControlPopover } from '../ambient/AmbientControlPopover';
import { SpatialHalo } from '../ambient/SpatialHalo';
import { ambientEngine } from '../../ambient/ambientEngine';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';
import { prefersReducedMotion } from '../../motion/tokens';
import { useRenderQualitySnapshot, type PhotoQualityPolicy } from '../../quality/renderQuality';
import {
  getCachedImageUrl,
  isPrivateMediaUrl,
  loadImageHandle,
  retainPrivateMediaUrl,
  warmImageUrl,
} from '../../net/loadScheduler';

function selectLightboxTargets(
  media: MediaAssetDTO,
  policy: PhotoQualityPolicy,
  isCompact: boolean,
): { targetUrl: string; fastPreviewUrl: string } {
  const web = media.variants
    .filter((v) => v.purpose !== 'ambient' && v.purpose !== 'original')
    .sort((a, b) => a.w - b.w);

  const display = web.find((v) => v.purpose === 'display');
  const viewer = web.find((v) => v.purpose === 'viewer');
  const viewerHd = web.find((v) => v.purpose === 'viewer_hd');

  const vw = typeof window !== 'undefined' ? window.innerWidth || 1440 : 1440;
  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, policy.photoDprCap) : 1;
  const neededPx = Math.ceil(vw * (isCompact ? 0.96 : 0.9) * dpr);

  let target = viewer ?? display ?? web[web.length - 1];
  if (policy.cinemaMaxTier === 'preview' || (isCompact && policy.maxBrowsingWidth <= 1600)) {
    target = display ?? viewer ?? web[web.length - 1];
  } else if (policy.preferLightboxHd && viewerHd && !isCompact && neededPx > 2560) {
    target = viewerHd;
  } else if (neededPx <= 1600 && display) {
    target = display;
  }

  // Pick the sharpest variant ALREADY cached in session memory for instant zero-flash opening
  let cachedBest: string | null = null;
  for (let i = web.length - 1; i >= 0; i -= 1) {
    const hit = getCachedImageUrl(web[i].src);
    if (hit) {
      cachedBest = web[i].src;
      break;
    }
  }

  const fastPreviewUrl = cachedBest || display?.src || media.thumb || media.lqip || target?.src || '';
  return {
    targetUrl: target?.src || fastPreviewUrl,
    fastPreviewUrl,
  };
}

function formatExifLine(asset: MediaAssetDTO): { label: string; value: string }[] {
  const exif = asset.exif;
  if (!exif) return [];
  const rows: { label: string; value: string }[] = [];
  const camera = [exif.make, exif.model].filter(Boolean).join(' ').trim();
  if (camera) rows.push({ label: '机身', value: camera });
  if (exif.lens) rows.push({ label: '镜头', value: exif.lens });
  const exposure = [
    exif.focalLength,
    exif.aperture,
    exif.shutter,
    exif.iso ? `ISO ${exif.iso}` : undefined,
  ].filter(Boolean);
  if (exposure.length > 0) {
    rows.push({ label: '参数', value: exposure.join(' · ') });
  }
  return rows;
}

function warmthLabel(warmth: GalleryAssetItemDTO['warmth']): string {
  if (warmth === 'warm') return '暖调';
  if (warmth === 'cool') return '冷调';
  return '中性';
}

function rgbStr(rgb: [number, number, number]): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function formatTakenAt(asset: MediaAssetDTO): string | null {
  if (!asset.takenAt || asset.takenPrecision === 'unknown') return null;
  const m = asset.takenAt.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (!m) return asset.takenAt.slice(0, 10);
  const [, y, mo, d] = m;
  if (asset.takenPrecision === 'year' || !mo) return `${y} 年`;
  if (asset.takenPrecision === 'month' || !d) return `${y} 年 ${Number(mo)} 月`;
  return `${y} 年 ${Number(mo)} 月 ${Number(d)} 日`;
}

export interface GalleryLightboxProps {
  items: GalleryAssetItemDTO[];
  index: number;
  originRect: DOMRect | null;
  isOwner?: boolean;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onSelectTag?: (tag: string) => void;
  onOpenMemory: (memoryId: string, imgEl?: HTMLImageElement | null) => void;
  onOpenInTimeline?: (event: MemoryEventDTO) => void;
  onOpenInPlaces?: (event: MemoryEventDTO) => void;
  onPlayCinema?: (event: MemoryEventDTO) => void;
  onOpenInStudio?: (assetId: string) => void;
}

export function GalleryLightbox({
  items,
  index,
  originRect,
  isOwner = false,
  onChangeIndex,
  onClose,
  onSelectTag,
  onOpenMemory,
  onOpenInTimeline,
  onOpenInPlaces,
  onPlayCinema,
  onOpenInStudio,
}: GalleryLightboxProps) {
  const isCompact = useIsCompactViewport(768);
  const { photo: photoPolicy } = useRenderQualitySnapshot();
  const item = items[index] ?? null;
  const asset = item?.asset ?? null;
  const [placardOpen, setPlacardOpen] = useState(false);
  const [showFocal, setShowFocal] = useState(false);
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [entered, setEntered] = useState(() => prefersReducedMotion());

  const lbTargets = useMemo(
    () => (asset ? selectLightboxTargets(asset, photoPolicy, isCompact) : null),
    [asset, photoPolicy, isCompact],
  );

  const [activeImgBinding, setActiveImgBinding] = useState<{
    assetId: string;
    canonicalUrl: string;
    resolvedSrc: string;
    isHd: boolean;
  } | null>(null);

  useEffect(() => {
    if (!asset || !lbTargets) return;
    const { targetUrl, fastPreviewUrl } = lbTargets;
    const warmNeighbors = () => {
      for (const neighborIdx of [index + 1, index - 1]) {
        const neighbor = items[neighborIdx]?.asset;
        if (!neighbor) continue;
        const nt = selectLightboxTargets(neighbor, photoPolicy, isCompact);
        const warmUrl = isPrivateMediaUrl(nt.targetUrl) ? nt.fastPreviewUrl || nt.targetUrl : nt.targetUrl;
        if (warmUrl) warmImageUrl(warmUrl, 3);
      }
    };

    const cachedTarget = getCachedImageUrl(targetUrl);
    if (cachedTarget) {
      setActiveImgBinding({
        assetId: asset.id,
        canonicalUrl: targetUrl,
        resolvedSrc: cachedTarget,
        isHd: true,
      });
      warmNeighbors();
      return;
    }

    const cachedPreview = getCachedImageUrl(fastPreviewUrl);
    const isPrivTarget = isPrivateMediaUrl(targetUrl);
    if (cachedPreview) {
      setActiveImgBinding({
        assetId: asset.id,
        canonicalUrl: fastPreviewUrl,
        resolvedSrc: cachedPreview,
        isHd: fastPreviewUrl === targetUrl,
      });
    } else if (!isPrivTarget) {
      setActiveImgBinding({
        assetId: asset.id,
        canonicalUrl: targetUrl,
        resolvedSrc: targetUrl,
        isHd: true,
      });
    } else {
      setActiveImgBinding(null);
    }

    const ac = new AbortController();
    let hdLoaded = false;

    const loadHdTarget = () => {
      const handle = loadImageHandle({
        url: targetUrl,
        priority: 0,
        signal: ac.signal,
        maxRetries: 2,
        timeoutMs: 28_000,
      });
      handle.promise
        .then((resolvedSrc) => {
          if (ac.signal.aborted) return;
          hdLoaded = true;
          setActiveImgBinding({
            assetId: asset.id,
            canonicalUrl: targetUrl,
            resolvedSrc,
            isHd: true,
          });
          // Only warm adjacent slides AFTER the active slide is crisp and ready
          warmNeighbors();
        })
        .catch(() => {
          // Keep sharp preview visible if HD load fails transiently
        });
    };

    // On Private Edition, if neither target nor preview is cached yet, load fast preview first
    // so the user never stares at a blank stage while waiting for a 1.5-3.8MB viewer_hd asset.
    if (isPrivTarget && !cachedPreview && fastPreviewUrl && fastPreviewUrl !== targetUrl) {
      const fastHandle = loadImageHandle({
        url: fastPreviewUrl,
        priority: 0,
        signal: ac.signal,
        maxRetries: 2,
        timeoutMs: 18_000,
        isPrivate: true,
      });
      fastHandle.promise
        .then((resolvedPreview) => {
          if (ac.signal.aborted || hdLoaded) return;
          setActiveImgBinding({
            assetId: asset.id,
            canonicalUrl: fastPreviewUrl,
            resolvedSrc: resolvedPreview,
            isHd: false,
          });
        })
        .catch(() => {})
        .finally(() => {
          if (!ac.signal.aborted) loadHdTarget();
        });
    } else {
      loadHdTarget();
    }

    return () => {
      ac.abort();
    };
  }, [asset, lbTargets, index, items, photoPolicy, isCompact]);

  useEffect(() => {
    if (!activeImgBinding || !isPrivateMediaUrl(activeImgBinding.canonicalUrl)) return;
    return retainPrivateMediaUrl(activeImgBinding.canonicalUrl);
  }, [activeImgBinding]);

  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<{ x: number; y: number; active: boolean }>({ x: 0, y: 0, active: false });
  const didFlipRef = useRef(false);

  const primaryMemory = item?.primaryMemory ?? null;
  const { data: memoryDetail } = useMemoryDetail(
    primaryMemory?.id,
    Boolean(primaryMemory?.id),
  );

  const siblingAssets = useMemo(
    () => memoryDetail?.assets ?? [],
    [memoryDetail?.assets],
  );

  useEffect(() => {
    if (asset) {
      applyAmbient(asset, {
        layer: 'viewer-overlay',
        label: asset.galleryCaption || asset.caption || primaryMemory?.title || '沉浸观展',
        immediate: true,
      });
    }
  }, [asset, primaryMemory?.title]);

  useEffect(() => {
    const prevScene = ambientEngine.getSnapshot().scene.id;
    ambientEngine.setScene('explore-lightbox');
    return () => {
      ambientEngine.clearSource('viewer-overlay');
      if (ambientEngine.getSnapshot().scene.id === 'explore-lightbox') {
        ambientEngine.setScene(prevScene);
      }
    };
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useLayoutEffect(() => {
    if (didFlipRef.current || prefersReducedMotion()) {
      setEntered(true);
      return;
    }
    didFlipRef.current = true;
    const img = imgRef.current;
    if (!img || !originRect) {
      requestAnimationFrame(() => setEntered(true));
      return;
    }
    const targetRect = img.getBoundingClientRect();
    if (targetRect.width < 16 || targetRect.height < 16) {
      requestAnimationFrame(() => setEntered(true));
      return;
    }
    const dx = originRect.left + originRect.width / 2 - (targetRect.left + targetRect.width / 2);
    const dy = originRect.top + originRect.height / 2 - (targetRect.top + targetRect.height / 2);
    const sx = Math.max(0.18, originRect.width / targetRect.width);
    const sy = Math.max(0.18, originRect.height / targetRect.height);

    img.style.transition = 'none';
    img.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    void img.offsetWidth;
    requestAnimationFrame(() => {
      setEntered(true);
      img.style.transition = 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)';
      img.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
    });
  }, [originRect]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (ambientOpen) {
          setAmbientOpen(false);
          return;
        }
        onClose();
      } else if (e.key === 'ArrowLeft' && index > 0) {
        e.preventDefault();
        onChangeIndex(index - 1);
      } else if (e.key === 'ArrowRight' && index < items.length - 1) {
        e.preventDefault();
        onChangeIndex(index + 1);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        setPlacardOpen((v) => !v);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setShowFocal((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ambientOpen, index, items.length, onChangeIndex, onClose]);

  if (!item || !asset) return null;

  const caption = asset.galleryCaption || asset.caption || '';
  const focal = resolveResponsiveFocal(asset.focal, asset.mobileFocal, isCompact);
  const exifRows = formatExifLine(asset);
  const takenText = formatTakenAt(asset);
  const tags = asset.tags ?? [];

  const paletteSwatches = asset.ambientPalette
    ? [
        rgbStr(asset.ambientPalette.primary),
        rgbStr(asset.ambientPalette.secondary),
        rgbStr(asset.ambientPalette.highlight),
        rgbStr(asset.ambientPalette.shadow),
      ]
    : [rgbStr(asset.ambient), rgbStr(asset.glow)];

  const handleSiblingClick = (assetId: string) => {
    const foundIdx = items.findIndex((it) => it.asset.id === assetId);
    if (foundIdx >= 0) {
      onChangeIndex(foundIdx);
    } else if (primaryMemory) {
      onOpenMemory(primaryMemory.id, imgRef.current);
    }
  };

  return (
    <div
      className={`gal-lb ${entered ? 'is-entered' : ''} ${placardOpen ? 'has-placard' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="摄影作品沉浸观展"
      data-testid="gallery-lightbox"
    >
      <div className="gal-lb__backdrop" onClick={onClose} />

      <header className="gal-lb__top">
        <div className="gal-lb__counter">
          <span>{String(index + 1).padStart(2, '0')}</span>
          <span className="gal-lb__counter-sep">/</span>
          <span>{String(items.length).padStart(2, '0')}</span>
          {asset.isFeatured && (
            <span className="gal-lb__curated-pill">
              <Sparkles size={11} />
              <span>策展精选</span>
            </span>
          )}
        </div>

        <div className="gal-lb__actions">
          <AmbientControlPopover
            open={ambientOpen}
            onOpenChange={setAmbientOpen}
            testIdPrefix="lightbox-ambient"
          />
          <button
            type="button"
            className={`gal-lb__btn glass ${showFocal ? 'is-active' : ''}`}
            onClick={() => setShowFocal((v) => !v)}
            title="显示或隐藏 Studio 构图焦点 (F)"
            aria-pressed={showFocal}
          >
            <Crosshair size={15} strokeWidth={1.8} />
            <span>构图焦点</span>
          </button>

          <button
            type="button"
            className={`gal-lb__btn glass ${placardOpen ? 'is-active' : ''}`}
            onClick={() => setPlacardOpen((v) => !v)}
            title="展开或收起作品展签 (I)"
            aria-pressed={placardOpen}
            data-testid="lightbox-placard-toggle"
          >
            <Info size={15} strokeWidth={1.8} />
            <span>展签</span>
          </button>

          {primaryMemory && (
            <button
              type="button"
              className="gal-lb__btn gal-lb__btn--memory glass"
              onClick={() => onOpenMemory(primaryMemory.id, imgRef.current)}
              data-testid="lightbox-open-memory"
            >
              <span>所属记忆</span>
              <ArrowUpRight size={14} strokeWidth={1.85} />
            </button>
          )}

          <button
            type="button"
            className="gal-lb__icon-btn glass"
            onClick={onClose}
            aria-label="关闭摄影展厅灯箱"
            data-testid="lightbox-close"
          >
            <X size={17} strokeWidth={1.9} />
          </button>
        </div>
      </header>

      <div className="gal-lb__workspace">
        <div
          ref={stageRef}
          className="gal-lb__stage"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            swipeRef.current = { x: e.clientX, y: e.clientY, active: true };
          }}
          onPointerUp={(e) => {
            if (!swipeRef.current.active) return;
            swipeRef.current.active = false;
            const dx = e.clientX - swipeRef.current.x;
            const dy = e.clientY - swipeRef.current.y;
            if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.3) {
              if (dx < 0 && index < items.length - 1) onChangeIndex(index + 1);
              else if (dx > 0 && index > 0) onChangeIndex(index - 1);
            }
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          {index > 0 && (
            <button
              type="button"
              className="gal-lb__nav gal-lb__nav--prev glass"
              aria-label="上一张作品"
              onClick={() => onChangeIndex(index - 1)}
            >
              <ChevronLeft size={20} strokeWidth={1.8} />
            </button>
          )}

          <div className="gal-lb__frame">
            <SpatialHalo asset={asset} variant="lightbox" active />
            {(() => {
              const matched = activeImgBinding && activeImgBinding.assetId === asset.id ? activeImgBinding : null;
              const fallbackUrl =
                (lbTargets?.fastPreviewUrl && getCachedImageUrl(lbTargets.fastPreviewUrl)) ||
                (!isPrivateMediaUrl(lbTargets?.targetUrl || '') ? lbTargets?.targetUrl : '') ||
                asset.lqip;
              const displaySrc = matched?.resolvedSrc || fallbackUrl;
              return (
                <img
                  ref={imgRef}
                  key={asset.id}
                  src={displaySrc}
                  alt={caption || primaryMemory?.title || '摄影作品'}
                  className="gal-lb__img"
                  decoding="async"
                  fetchPriority="high"
                  data-load-state={matched?.isHd ? 'hd' : 'preview'}
                  style={asset.lqip ? { backgroundImage: `url(${asset.lqip})` } : undefined}
                  draggable={false}
                />
              );
            })()}
            {showFocal && (
              <div
                className="gal-lb__focal-ring"
                style={{
                  left: `${(focal.x * 100).toFixed(2)}%`,
                  top: `${(focal.y * 100).toFixed(2)}%`,
                }}
                aria-label={`构图焦点 ${Math.round(focal.x * 100)}%, ${Math.round(focal.y * 100)}%`}
              >
                <span className="gal-lb__focal-dot" />
                <span className="gal-lb__focal-label">
                  {isCompact && asset.mobileFocal ? '移动端焦点' : 'Studio 焦点'} ·{' '}
                  {Math.round(focal.x * 100)}% / {Math.round(focal.y * 100)}%
                </span>
              </div>
            )}
          </div>

          {index < items.length - 1 && (
            <button
              type="button"
              className="gal-lb__nav gal-lb__nav--next glass"
              aria-label="下一张作品"
              onClick={() => onChangeIndex(index + 1)}
            >
              <ChevronRight size={20} strokeWidth={1.8} />
            </button>
          )}
        </div>

        {placardOpen && (
          <aside className="gal-lb__placard glass" data-testid="lightbox-placard">
            <div className="gal-lb__placard-head">
              <span className="gal-lb__eyebrow">EXHIBITION PLACARD · 作品展签</span>
              <button
                type="button"
                className="gal-lb__placard-close"
                onClick={() => setPlacardOpen(false)}
                aria-label="收起展签"
              >
                <X size={14} />
              </button>
            </div>

            {caption ? (
              <p className="gal-lb__caption">{caption}</p>
            ) : (
              <p className="gal-lb__caption gal-lb__caption--muted">
                尚未在 Studio 填写画廊展签说明
              </p>
            )}

            <dl className="gal-lb__specs">
              <div>
                <dt>画幅与分辨率</dt>
                <dd>
                  {asset.width} × {asset.height} · 色温 {warmthLabel(item.warmth)}
                </dd>
              </div>
              {takenText && (
                <div>
                  <dt>拍摄时间</dt>
                  <dd>{takenText}</dd>
                </div>
              )}
              {exifRows.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
              {asset.hasOriginalAccess && asset.originalUrl && (
                <div>
                  <dt>无损原图</dt>
                  <dd>
                    <a
                      href={asset.originalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="gal-lb__inline-link"
                    >
                      <span>按需查看原始文件</span>
                      <ArrowUpRight size={12} />
                    </a>
                  </dd>
                </div>
              )}
              {primaryMemory && (
                <div>
                  <dt>所属记忆</dt>
                  <dd>
                    <button
                      type="button"
                      className="gal-lb__inline-link"
                      onClick={() => onOpenMemory(primaryMemory.id, imgRef.current)}
                    >
                      <span>{primaryMemory.title}</span>
                      <ArrowUpRight size={12} />
                    </button>
                    {primaryMemory.placeName && (
                      <span className="gal-lb__place-note"> · {primaryMemory.placeName}</span>
                    )}
                  </dd>
                </div>
              )}
            </dl>

            <div className="gal-lb__swatches" aria-label="画面环境色板">
              <span className="gal-lb__sublabel">光场色谱</span>
              <div className="gal-lb__swatch-row">
                {paletteSwatches.slice(0, 5).map((color, i) => (
                  <span
                    key={`${color}-${i}`}
                    className="gal-lb__swatch"
                    style={{ background: color }}
                    title={color}
                  />
                ))}
              </div>
            </div>

            {tags.length > 0 && (
              <div className="gal-lb__tags">
                <span className="gal-lb__sublabel">
                  <Tag size={11} />
                  <span>作品标签</span>
                </span>
                <div className="gal-lb__tag-list">
                  {tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="gal-lb__tag"
                      onClick={() => {
                        onSelectTag?.(tag);
                        onClose();
                      }}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(memoryDetail?.event || isOwner) && (
              <div className="gal-lb__context-links" aria-label="跨模块记忆联动">
                <span className="gal-lb__sublabel">继续探索这段记忆</span>
                <div className="gal-lb__context-grid">
                  {memoryDetail?.event && onOpenInTimeline && (
                    <button
                      type="button"
                      className="gal-lb__ctx-btn"
                      data-testid="lightbox-open-timeline"
                      onClick={() => onOpenInTimeline(memoryDetail.event)}
                    >
                      <Clock size={13} />
                      <span>时光定位</span>
                    </button>
                  )}
                  {memoryDetail?.event && hasRealPlace(memoryDetail.event) && onOpenInPlaces && (
                    <button
                      type="button"
                      className="gal-lb__ctx-btn"
                      data-testid="lightbox-open-places"
                      onClick={() => onOpenInPlaces(memoryDetail.event)}
                    >
                      <MapPin size={13} />
                      <span>查看足迹</span>
                    </button>
                  )}
                  {memoryDetail?.event && onPlayCinema && (
                    <button
                      type="button"
                      className="gal-lb__ctx-btn"
                      data-testid="lightbox-play-cinema"
                      onClick={() => onPlayCinema(memoryDetail.event)}
                    >
                      <Play size={12} fill="currentColor" />
                      <span>播放回忆</span>
                    </button>
                  )}
                  {isOwner && onOpenInStudio && (
                    <button
                      type="button"
                      className="gal-lb__ctx-btn"
                      data-testid="lightbox-open-studio"
                      onClick={() => onOpenInStudio(asset.id)}
                    >
                      <SlidersHorizontal size={13} />
                      <span>Studio 管理</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      <footer className="gal-lb__foot">
        <div className="gal-lb__foot-text">
          {caption && <span className="gal-lb__foot-caption">{caption}</span>}
          {primaryMemory && (
            <button
              type="button"
              className="gal-lb__foot-mem"
              onClick={() => onOpenMemory(primaryMemory.id, imgRef.current)}
            >
              <span>来自记忆：{primaryMemory.title}</span>
              <ArrowUpRight size={13} />
            </button>
          )}
        </div>

        {siblingAssets.length > 1 && (
          <div className="gal-lb__filmstrip" role="list" aria-label="同组记忆作品">
            {siblingAssets.slice(0, 12).map((sib) => {
              const active = sib.id === asset.id;
              return (
                <button
                  key={sib.id}
                  type="button"
                  role="listitem"
                  className={`gal-lb__thumb ${active ? 'is-active' : ''}`}
                  onClick={() => handleSiblingClick(sib.id)}
                  aria-label={sib.caption || '切换同组记忆照片'}
                >
                  <img src={sib.thumb || sib.lqip} alt="" loading="lazy" />
                </button>
              );
            })}
          </div>
        )}
      </footer>
    </div>
  );
}
