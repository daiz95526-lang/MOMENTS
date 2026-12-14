import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Star } from 'lucide-react';
import { formatTakenAt } from '../../../shared/format';
import type { StudioAssetDTO } from '../../../shared/types';
import { computeStudioGridWindow } from './studioLibraryModel';

const DATE_SOURCE_SHORT: Record<StudioAssetDTO['takenSource'], string> = {
  exif: 'EXIF',
  manual: '已确认',
  unknown: '未知',
};

interface StudioPhotoCardProps {
  asset: StudioAssetDTO;
  selected: boolean;
  libraryView: 'clean' | 'detailed';
  onSelect: (asset: StudioAssetDTO, e: React.MouseEvent) => void;
  onKeyboardSelect: (assetId: string) => void;
  onToggleCheck: (assetId: string, e: React.MouseEvent) => void;
  onPreview: (assetId: string) => void;
}

const StudioPhotoCard = memo(function StudioPhotoCard({
  asset,
  selected,
  libraryView,
  onSelect,
  onKeyboardSelect,
  onToggleCheck,
  onPreview,
}: StudioPhotoCardProps) {
  const imgStyle = useMemo(
    () =>
      asset.lqip
        ? {
            backgroundImage: `url(${asset.lqip})`,
            objectPosition: `${Math.round(asset.focal.x * 100)}% ${Math.round(asset.focal.y * 100)}%`,
          }
        : {
            objectPosition: `${Math.round(asset.focal.x * 100)}% ${Math.round(asset.focal.y * 100)}%`,
          },
    [asset.lqip, asset.focal.x, asset.focal.y],
  );

  return (
    <div
      role="button"
      tabIndex={0}
      className={`st-photo-card is-view-${libraryView} ${selected ? 'is-selected' : ''}`}
      data-testid={`studio-photo-card-${asset.id}`}
      onClick={(e) => onSelect(asset, e)}
      onDoubleClick={() => onPreview(asset.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onKeyboardSelect(asset.id);
        }
      }}
    >
      <div className="st-photo-card__frame">
        <img
          src={asset.thumb}
          alt={asset.caption || asset.originalFilename || ''}
          loading="lazy"
          decoding="async"
          style={imgStyle}
        />

        <button
          type="button"
          className={`st-photo-card__check ${selected ? 'is-checked' : ''}`}
          aria-label={selected ? '取消选中照片' : '选中照片'}
          data-testid={`studio-photo-check-${asset.id}`}
          onClick={(e) => onToggleCheck(asset.id, e)}
        >
          {selected && <Check size={12} />}
        </button>

        <div className="st-photo-card__badges">
          {asset.isFeatured && (
            <span className="st-dot-badge is-accent" title="精选摄影">
              <Star size={11} />
            </span>
          )}
          {asset.hasLiveVideo && <span className="st-text-badge">LIVE</span>}
        </div>

        {libraryView === 'clean' && (
          <div className="st-photo-card__hover-strip">
            <span>
              {asset.caption ||
                (asset.takenPrecision !== 'unknown'
                  ? formatTakenAt(asset.takenAt, asset.takenPrecision)
                  : asset.linkedMemories[0]?.title ?? '点击查看属性')}
            </span>
          </div>
        )}
      </div>

      {libraryView === 'detailed' && (
        <div className="st-photo-card__footer">
          <div
            className={`st-photo-card__name ${asset.caption ? '' : 'is-filename'}`}
            title={asset.originalFilename ?? asset.id}
          >
            {asset.caption || asset.originalFilename || asset.id.slice(-8)}
          </div>
          <div className="st-photo-card__sub">
            <span>
              {asset.takenPrecision !== 'unknown'
                ? formatTakenAt(asset.takenAt, asset.takenPrecision)
                : asset.memoryDateRef
                  ? `参考:${asset.memoryDateRef.label}`
                  : '日期未知'}
            </span>
            <span className={`st-source-dot is-${asset.takenSource}`}>
              {DATE_SOURCE_SHORT[asset.takenSource]}
            </span>
            {asset.linkedMemories.length > 0 && (
              <span className="st-pill-tiny">{asset.linkedMemories[0].title}</span>
            )}
            {asset.tagRefs.length > 0 && (
              <span className="st-pill-tiny">#{asset.tagRefs[0].name}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export interface StudioVirtualizedGridProps {
  assets: StudioAssetDTO[];
  totalCount: number;
  selectedIdSet: ReadonlySet<string>;
  density: 'comfortable' | 'compact';
  libraryView: 'clean' | 'detailed';
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  queryKeySignature: string;
  onLoadMore: () => void;
  onSelect: (asset: StudioAssetDTO, e: React.MouseEvent) => void;
  onKeyboardSelect: (assetId: string) => void;
  onToggleCheck: (assetId: string, e: React.MouseEvent) => void;
  onPreview: (assetId: string) => void;
}

export const StudioVirtualizedGrid = memo(function StudioVirtualizedGrid({
  assets,
  totalCount,
  selectedIdSet,
  density,
  libraryView,
  hasNextPage,
  isFetchingNextPage,
  queryKeySignature,
  onLoadMore,
  onSelect,
  onKeyboardSelect,
  onToggleCheck,
  onPreview,
}: StudioVirtualizedGridProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastQuerySigRef = useRef<string>(queryKeySignature);

  const [metrics, setMetrics] = useState<{
    width: number;
    viewportHeight: number;
    scrollOffsetInGrid: number;
  }>({
    width: 960,
    viewportHeight: 820,
    scrollOffsetInGrid: 0,
  });

  const measureScroll = useCallback(() => {
    const el = hostRef.current;
    if (!el) return;
    const scrollPane = el.closest('.st-main') as HTMLElement | null;
    const paneRect = scrollPane ? scrollPane.getBoundingClientRect() : null;
    const gridRect = el.getBoundingClientRect();
    const width = Math.max(240, Math.round(gridRect.width || el.clientWidth || 960));

    // When .st-main is an independent desktop scroll pane (overflow-y: auto), measure relative to it;
    // on compact mobile viewports, fall back to window viewport coordinates.
    const paneScrollable =
      Boolean(scrollPane && paneRect) &&
      scrollPane!.scrollHeight > scrollPane!.clientHeight + 2 &&
      getComputedStyle(scrollPane!).overflowY !== 'visible';

    const viewportTop = paneScrollable && paneRect ? paneRect.top : 0;
    const viewportHeight =
      paneScrollable && paneRect ? Math.max(320, paneRect.height) : window.innerHeight || 820;
    const scrollOffsetInGrid = Math.max(0, Math.round(viewportTop - gridRect.top));

    setMetrics((prev) =>
      prev.width === width &&
      Math.abs(prev.viewportHeight - viewportHeight) < 8 &&
      Math.abs(prev.scrollOffsetInGrid - scrollOffsetInGrid) < 12
        ? prev
        : { width, viewportHeight, scrollOffsetInGrid },
    );
  }, []);

  // Reset scroll offset cleanly ONLY when filter/sort query changes (NOT when mutations refetch in-place)
  useEffect(() => {
    if (lastQuerySigRef.current === queryKeySignature) return;
    lastQuerySigRef.current = queryKeySignature;
    const el = hostRef.current;
    const scrollPane = el?.closest('.st-main') as HTMLElement | null;
    if (scrollPane && scrollPane.scrollTop > 0) {
      scrollPane.scrollTop = 0;
    } else if (window.scrollY > 0) {
      window.scrollTo({ top: 0 });
    }
    measureScroll();
  }, [queryKeySignature, measureScroll]);

  useLayoutEffect(() => {
    measureScroll();
  }, [measureScroll, density, libraryView, assets.length]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const scrollPane = el.closest('.st-main') as HTMLElement | null;

    const onScroll = () => {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        measureScroll();
      });
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => onScroll()) : null;
    ro?.observe(el);
    scrollPane?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      ro?.disconnect();
      scrollPane?.removeEventListener('scroll', onScroll);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [measureScroll]);

  // Automatic on-demand cursor pagination when scrolling near the bottom sentinel
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const scrollPane = hostRef.current?.closest('.st-main') as HTMLElement | null;
    const root =
      scrollPane && getComputedStyle(scrollPane).overflowY === 'auto' ? scrollPane : null;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onLoadMore();
        }
      },
      { root, rootMargin: '500px 0px' },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore, assets.length]);

  const win = useMemo(
    () =>
      computeStudioGridWindow({
        itemCount: assets.length,
        containerWidth: metrics.width,
        viewportHeight: metrics.viewportHeight,
        scrollOffsetInGrid: metrics.scrollOffsetInGrid,
        density,
        libraryView,
        overscanRows: 3,
      }),
    [assets.length, metrics.width, metrics.viewportHeight, metrics.scrollOffsetInGrid, density, libraryView],
  );

  const visibleSlice = useMemo(
    () => assets.slice(win.startIndex, win.endIndex),
    [assets, win.startIndex, win.endIndex],
  );

  // Preserve visual scroll anchor when grid column count changes (e.g. inspector open/close or resize)
  const prevLayoutRef = useRef<{ columns: number; rowHeight: number; startIndex: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const prev = prevLayoutRef.current;
    prevLayoutRef.current = {
      columns: win.columns,
      rowHeight: win.rowHeight,
      startIndex: win.startIndex,
    };
    if (!prev || prev.columns === win.columns || metrics.scrollOffsetInGrid <= 0) return;
    const el = hostRef.current;
    const scrollPane = el?.closest('.st-main') as HTMLElement | null;
    if (!scrollPane) return;
    const targetRow = Math.floor(prev.startIndex / Math.max(1, win.columns));
    const deltaPx = targetRow * win.rowHeight - metrics.scrollOffsetInGrid;
    if (Math.abs(deltaPx) > 40) {
      scrollPane.scrollTop = Math.max(0, scrollPane.scrollTop + deltaPx);
    }
  }, [win.columns, win.rowHeight, win.startIndex, metrics.scrollOffsetInGrid]);

  const gridStyle = useMemo(
    () =>
      ({
        gridTemplateColumns: `repeat(${win.columns}, minmax(0, 1fr))`,
        gap: `${win.gap}px`,
      }) as React.CSSProperties,
    [win.columns, win.gap],
  );

  return (
    <div
      ref={hostRef}
      className="st-photo-grid-window"
      data-testid="studio-photo-grid-window"
      data-loaded-count={assets.length}
      data-total-count={totalCount}
      data-rendered-cards={visibleSlice.length}
      data-window-start={win.startIndex}
      data-window-end={win.endIndex}
    >
      {win.topSpacerPx > 0 && (
        <div
          className="st-photo-grid-spacer"
          style={{ height: `${win.topSpacerPx}px` }}
          aria-hidden="true"
        />
      )}

      <div
        className={`st-photo-grid is-${density} is-view-${libraryView}`}
        data-testid="studio-photo-grid"
        style={gridStyle}
      >
        {visibleSlice.map((asset) => (
          <StudioPhotoCard
            key={asset.id}
            asset={asset}
            selected={selectedIdSet.has(asset.id)}
            libraryView={libraryView}
            onSelect={onSelect}
            onKeyboardSelect={onKeyboardSelect}
            onToggleCheck={onToggleCheck}
            onPreview={onPreview}
          />
        ))}
      </div>

      {win.bottomSpacerPx > 0 && (
        <div
          className="st-photo-grid-spacer"
          style={{ height: `${win.bottomSpacerPx}px` }}
          aria-hidden="true"
        />
      )}

      <div
        ref={sentinelRef}
        className="st-library-pager"
        data-testid="studio-library-pager"
      >
        <span className="st-muted">
          已加载 {assets.length} / 共 {totalCount} 张照片
          {hasNextPage ? '（向下滚动自动加载，或手动加载下一批）' : ' · 已显示全部照片'}
        </span>
        {hasNextPage && (
          <button
            type="button"
            className="st-btn st-btn--ghost st-btn--sm"
            data-testid="studio-load-more-btn"
            disabled={isFetchingNextPage}
            onClick={onLoadMore}
          >
            {isFetchingNextPage ? (
              <>
                <Loader2 size={14} className="st-spin" />
                <span>正在加载下一批…</span>
              </>
            ) : (
              <span>加载更多照片（剩余 {Math.max(0, totalCount - assets.length)} 张）</span>
            )}
          </button>
        )}
      </div>
    </div>
  );
});
