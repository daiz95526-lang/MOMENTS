import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Sparkles } from 'lucide-react';
import { focalToCss } from '../../../shared/format';
import type { GalleryAssetItemDTO, GalleryDensity } from '../../../shared/types';
import { Photo } from '../photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../photo/useResponsiveFocal';
import { computeJustifiedRows } from './justifiedLayout';

export interface JustifiedPhotoWallHandle {
  /** Compute document-relative Y coordinates for a given photo ID if currently loaded. */
  getAssetMetrics: (assetId: string) => { docTop: number; height: number; totalHeight: number } | null;
  /** Get current measured container width and wall total height. */
  getWallMetrics: () => { docTop: number; containerWidth: number; totalHeight: number; measured: boolean };
  /** Synchronously refresh the virtualized viewport window (e.g. immediately after programmatic scrollTo). */
  syncViewportWindow: () => void;
}

export interface JustifiedPhotoWallProps {
  items: GalleryAssetItemDTO[];
  density: GalleryDensity;
  activeAssetId?: string | null;
  onSelect: (item: GalleryAssetItemDTO, index: number, rect: DOMRect | null) => void;
  onHoverItem?: (item: GalleryAssetItemDTO) => void;
  onLayoutReady?: (info: { totalHeight: number; containerWidth: number; itemCount: number }) => void;
}

export const JustifiedPhotoWall = forwardRef<JustifiedPhotoWallHandle, JustifiedPhotoWallProps>(
  function JustifiedPhotoWall(
    { items, density, activeAssetId, onSelect, onHoverItem, onLayoutReady },
    ref,
  ) {
    const isCompact = useIsCompactViewport(768);
    const containerRef = useRef<HTMLDivElement>(null);
    const measuredRef = useRef(false);
    const [containerWidth, setContainerWidth] = useState<number>(() =>
      typeof window === 'undefined' ? 1200 : Math.min(1380, Math.max(320, window.innerWidth - 48)),
    );
    const [viewportWindow, setViewportWindow] = useState<{ top: number; bottom: number }>({
      top: 0,
      bottom: 1400,
    });

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const measure = () => {
        const nextW = Math.round(el.getBoundingClientRect().width);
        if (nextW > 0) {
          measuredRef.current = true;
          setContainerWidth(nextW);
        }
      };
      measure();
      if (typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
      }
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const isMobile = containerWidth <= 640;

    const layout = useMemo(
      () => computeJustifiedRows(items, containerWidth, density, isMobile),
      [items, containerWidth, density, isMobile],
    );

    const updateViewportWindow = useCallback(() => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const overscan = Math.max(300, window.innerHeight * 0.45);
      const localTop = Math.max(0, -rect.top - overscan);
      const localBottom = Math.max(
        localTop + window.innerHeight + overscan,
        -rect.top + window.innerHeight + overscan,
      );
      setViewportWindow((prev) => {
        if (Math.abs(prev.top - localTop) < 80 && Math.abs(prev.bottom - localBottom) < 80) {
          return prev;
        }
        return { top: localTop, bottom: localBottom };
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        getAssetMetrics: (assetId: string) => {
          const anchor = layout.assetAnchors.get(assetId);
          const el = containerRef.current;
          if (!anchor || !el) return null;
          const wallDocTop = el.getBoundingClientRect().top + window.scrollY;
          return {
            docTop: wallDocTop + anchor.top,
            height: anchor.height,
            totalHeight: layout.totalHeight,
          };
        },
        getWallMetrics: () => {
          const el = containerRef.current;
          const wallDocTop = el ? el.getBoundingClientRect().top + window.scrollY : 0;
          return {
            docTop: wallDocTop,
            containerWidth,
            totalHeight: layout.totalHeight,
            measured: measuredRef.current,
          };
        },
        syncViewportWindow: updateViewportWindow,
      }),
      [layout.assetAnchors, layout.totalHeight, containerWidth, updateViewportWindow],
    );

    useEffect(() => {
      if (measuredRef.current && layout.totalHeight > 0) {
        onLayoutReady?.({
          totalHeight: layout.totalHeight,
          containerWidth,
          itemCount: items.length,
        });
      }
    }, [layout.totalHeight, containerWidth, items.length, onLayoutReady]);

    // Row virtualization keeps Explore strictly viewport-first even for medium archives (>6 rows)
    const shouldVirtualize = layout.rows.length > 6;

    useEffect(() => {
      if (!shouldVirtualize) return;
      let raf = 0;
      const runUpdate = () => {
        raf = 0;
        updateViewportWindow();
      };
      const onScroll = () => {
        if (!raf) raf = window.requestAnimationFrame(runUpdate);
      };
      updateViewportWindow();
      const rafInit = window.requestAnimationFrame(updateViewportWindow);
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
      return () => {
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        if (raf) window.cancelAnimationFrame(raf);
        window.cancelAnimationFrame(rafInit);
      };
    }, [shouldVirtualize, layout.totalHeight, layout.rows.length, density, updateViewportWindow]);

    const visibleRows = useMemo(() => {
      if (!shouldVirtualize) return layout.rows;
      return layout.rows.filter(
        (row) => row.top + row.height >= viewportWindow.top && row.top <= viewportWindow.bottom,
      );
    }, [shouldVirtualize, layout.rows, viewportWindow]);

    return (
      <div
        ref={containerRef}
        className={`gal-wall gal-wall--${density}`}
        data-testid="gallery-justified-wall"
        data-total-items={items.length}
        data-rendered-rows={visibleRows.length}
        style={{ height: layout.totalHeight > 0 ? `${Math.ceil(layout.totalHeight)}px` : undefined }}
      >
        {visibleRows.map((row) => (
          <div
            key={row.rowIndex}
            className="gal-wall__row"
            style={{
              transform: `translate3d(0, ${row.top.toFixed(1)}px, 0)`,
              height: `${row.height.toFixed(1)}px`,
              gap: `${layout.gap}px`,
            }}
          >
            {row.boxes.map((box) => {
              const { item } = box;
              const { asset } = item;
              const isSelected = activeAssetId === asset.id;
              const focal = resolveResponsiveFocal(asset.focal, asset.mobileFocal, isCompact);
              const captionText = asset.galleryCaption || asset.caption || '';
              const primaryMemory = item.primaryMemory;
              const isExtremePanorama = box.aspectRatio >= 2.6;
              const isExtremeVertical = box.aspectRatio <= 0.45;

              return (
                <button
                  key={asset.id}
                  type="button"
                  className={`gal-tile ${isSelected ? 'is-selected' : ''} ${asset.isFeatured ? 'is-featured' : ''} ${isExtremePanorama ? 'gal-tile--panorama' : ''} ${isExtremeVertical ? 'gal-tile--vertical' : ''}`}
                  data-asset-id={asset.id}
                  data-warmth={item.warmth}
                  data-aspect-ratio={box.aspectRatio.toFixed(4)}
                  style={{
                    width: `${box.width.toFixed(2)}px`,
                    height: `${box.height.toFixed(2)}px`,
                  }}
                  aria-label={
                    captionText
                      ? `查看摄影作品：${captionText}`
                      : primaryMemory
                        ? `查看摄影作品，来自记忆 ${primaryMemory.title}`
                        : '查看摄影作品'
                  }
                  onClick={(e) => {
                    onSelect(item, box.index, e.currentTarget.getBoundingClientRect());
                  }}
                  onMouseEnter={() => onHoverItem?.(item)}
                  onFocus={() => onHoverItem?.(item)}
                >
                  <Photo
                    media={asset}
                    sizes={`${Math.max(160, Math.ceil(box.width))}px`}
                    targetWidth={Math.max(160, Math.ceil(box.width))}
                    targetHeight={Math.max(120, Math.ceil(box.height))}
                    priority={row.rowIndex === 0}
                    position={focalToCss(focal)}
                    className="gal-tile__img"
                  />
                  <span className="gal-tile__overlay" aria-hidden="true">
                    {asset.isFeatured && (
                      <span className="gal-tile__badge" title="策展精选">
                        <Sparkles size={11} strokeWidth={1.9} />
                      </span>
                    )}
                    <span className="gal-tile__meta">
                      {captionText && <span className="gal-tile__caption">{captionText}</span>}
                      {primaryMemory && (
                        <span className="gal-tile__memory">{primaryMemory.shortTitle}</span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    );
  },
);
