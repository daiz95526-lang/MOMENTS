import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { PaginatedResult, StudioAssetDTO, StudioAssetQuery } from '../../../shared/types';
import {
  serializeStudioAssetQueryKey,
  studioQueryKeys,
  trimStudioInfiniteCache,
} from '../../data/studioClient';
import {
  computeStudioGridWindow,
  flattenStudioPages,
  resolveSelectedStudioAssets,
  resolveStudioSelectionClick,
} from './studioLibraryModel';

function makeStudioAsset(id: string, caption?: string): StudioAssetDTO {
  return {
    id,
    eventId: 'ev-1',
    kind: 'photo',
    width: 1200,
    height: 900,
    aspectRatio: 4 / 3,
    frameClass: 'landscape',
    variants: [],
    thumb: `/media/derivatives/${id}/thumb?v=1&cp=2`,
    ambientSrc: `/media/derivatives/${id}/ambient?v=1&cp=2`,
    lqip: '',
    ambient: [30, 35, 45],
    glow: [140, 150, 170],
    ambientPalette: null,
    topLuma: 0.3,
    leftLuma: 0.3,
    focal: { x: 0.5, y: 0.5 },
    mobileFocal: null,
    takenAt: '2026-06-01T10:00:00.000Z',
    takenPrecision: 'exact',
    takenSource: 'exif',
    place: null,
    caption: caption ?? `Photo ${id}`,
    visibility: 'private',
    source: 'archive',
    originalFilename: `${id}.jpg`,
    originalFormat: 'jpeg',
    originalMimeType: 'image/jpeg',
    originalByteSize: 102400,
    originalSha256: 'a'.repeat(64),
    versionCount: 1,
    importedAt: '2026-06-02T10:00:00.000Z',
    updatedAt: '2026-06-02T10:00:00.000Z',
    ingestStatus: 'ready_full',
    isFeatured: false,
    galleryRank: null,
    galleryCaption: null,
    exifTakenAt: '2026-06-01T10:00:00.000Z',
    hasLiveVideo: false,
    linkedMemories: [],
    tagRefs: [],
    memoryDateRef: null,
  };
}

function makePage(
  prefix: string,
  offset: number,
  count: number,
  total: number,
): PaginatedResult<StudioAssetDTO> {
  const nextOffset = offset + count;
  return {
    items: Array.from({ length: count }, (_, i) => makeStudioAsset(`${prefix}-${offset + i}`)),
    nextCursor: nextOffset < total ? `cursor-${nextOffset}` : null,
    total,
  };
}

describe('OPT-3 Studio cursor pagination, bounded windowing & cross-page selection', () => {
  it('flattens cursor pages across 0 / 31 / 1200 / 2500 scale without duplicates', () => {
    expect(flattenStudioPages([]).loadedCount).toBe(0);

    const pages31 = [makePage('a', 0, 31, 31)];
    const flat31 = flattenStudioPages(pages31);
    expect(flat31.loadedCount).toBe(31);
    expect(flat31.total).toBe(31);
    expect(flat31.hasMore).toBe(false);

    // Simulate overlapping/duplicate item returned after concurrent edit/insert between pages
    const page1 = makePage('p', 0, 120, 2500);
    const page2 = makePage('p', 119, 120, 2500); // p-119 overlaps
    const flatDup = flattenStudioPages([page1, page2]);
    expect(flatDup.loadedCount).toBe(239);
    expect(flatDup.total).toBe(2500);
    expect(flatDup.hasMore).toBe(true);
  });

  it('keeps rendered DOM cards strictly bounded across 2,500 loaded photos', () => {
    const winTop = computeStudioGridWindow({
      itemCount: 2500,
      containerWidth: 1000,
      viewportHeight: 800,
      scrollOffsetInGrid: 0,
      density: 'comfortable',
      libraryView: 'clean',
      overscanRows: 3,
    });
    expect(winTop.columns).toBeGreaterThanOrEqual(4);
    expect(winTop.renderedCount).toBeLessThan(70);
    expect(winTop.topSpacerPx).toBe(0);
    expect(winTop.bottomSpacerPx).toBeGreaterThan(50000);

    // Mid-archive scroll (~1,250th photo)
    const midScroll = Math.floor(winTop.totalHeight * 0.5);
    const winMid = computeStudioGridWindow({
      itemCount: 2500,
      containerWidth: 1000,
      viewportHeight: 800,
      scrollOffsetInGrid: midScroll,
      density: 'comfortable',
      libraryView: 'clean',
      overscanRows: 3,
    });
    expect(winMid.startIndex).toBeGreaterThan(1000);
    expect(winMid.endIndex).toBeLessThan(1500);
    expect(winMid.renderedCount).toBeLessThan(70);
    expect(winMid.topSpacerPx).toBeGreaterThan(20000);
    expect(winMid.bottomSpacerPx).toBeGreaterThan(20000);

    // Tail of 2,500-photo archive (last photo genuinely reachable!)
    const winEnd = computeStudioGridWindow({
      itemCount: 2500,
      containerWidth: 1000,
      viewportHeight: 800,
      scrollOffsetInGrid: winTop.totalHeight,
      density: 'comfortable',
      libraryView: 'clean',
      overscanRows: 3,
    });
    expect(winEnd.endIndex).toBe(2500);
    expect(winEnd.renderedCount).toBeLessThan(70);
    expect(winEnd.bottomSpacerPx).toBe(0);

    // Empty 0-photo archive boundary
    const winEmpty = computeStudioGridWindow({
      itemCount: 0,
      containerWidth: 1000,
      viewportHeight: 800,
      scrollOffsetInGrid: 0,
      density: 'comfortable',
      libraryView: 'clean',
    });
    expect(winEmpty.renderedCount).toBe(0);
    expect(winEmpty.totalHeight).toBe(0);
  });

  it('supports cross-page Ctrl multi-select, Shift range select across pages, and safe fallback for unloaded anchors', () => {
    const flat = flattenStudioPages([makePage('a', 0, 120, 2500), makePage('a', 120, 120, 2500)]);

    // 1. Select page-1 item a-118
    const s1 = resolveStudioSelectionClick({
      loadedAssets: flat.items,
      idToIndex: flat.idToIndex,
      prevSelectedIds: [],
      anchorId: null,
      targetId: 'a-118',
      shiftKey: false,
      toggleKey: false,
    });
    expect(s1.nextSelectedIds).toEqual(['a-118']);
    expect(s1.nextAnchorId).toBe('a-118');

    // 2. Shift-click page-2 item a-122 -> selects inclusive cross-page range a-118..a-122
    const s2 = resolveStudioSelectionClick({
      loadedAssets: flat.items,
      idToIndex: flat.idToIndex,
      prevSelectedIds: s1.nextSelectedIds,
      anchorId: s1.nextAnchorId,
      targetId: 'a-122',
      shiftKey: true,
      toggleKey: false,
    });
    expect(s2.rangeApplied).toBe(true);
    expect(s2.nextSelectedIds).toEqual(['a-118', 'a-119', 'a-120', 'a-121', 'a-122']);

    // 3. Ctrl-click a-200 on page 2 -> preserves page-1 & page-2 selection
    const s3 = resolveStudioSelectionClick({
      loadedAssets: flat.items,
      idToIndex: flat.idToIndex,
      prevSelectedIds: s2.nextSelectedIds,
      anchorId: s2.nextAnchorId,
      targetId: 'a-200',
      shiftKey: false,
      toggleKey: true,
    });
    expect(s3.nextSelectedIds).toContain('a-118');
    expect(s3.nextSelectedIds).toContain('a-200');

    // 3b. Shift-click a-202 from anchor a-200 -> unions a-200..a-202 while preserving earlier page-1 selection a-118
    const s3b = resolveStudioSelectionClick({
      loadedAssets: flat.items,
      idToIndex: flat.idToIndex,
      prevSelectedIds: s3.nextSelectedIds,
      anchorId: s3.nextAnchorId,
      targetId: 'a-202',
      shiftKey: true,
      toggleKey: false,
    });
    expect(s3b.rangeApplied).toBe(true);
    expect(s3b.nextSelectedIds).toContain('a-118');
    expect(s3b.nextSelectedIds).toContain('a-200');
    expect(s3b.nextSelectedIds).toContain('a-201');
    expect(s3b.nextSelectedIds).toContain('a-202');

    // 4. Negative/boundary: Shift-click when anchor is an UNLOADED deep-linked photo (a-2499)
    // Must NOT throw or select unintended range; cleanly falls back to selecting target only
    const sUnloaded = resolveStudioSelectionClick({
      loadedAssets: flat.items,
      idToIndex: flat.idToIndex,
      prevSelectedIds: ['a-2499'],
      anchorId: 'a-2499',
      targetId: 'a-5',
      shiftKey: true,
      toggleKey: false,
    });
    expect(sUnloaded.rangeApplied).toBe(false);
    expect(sUnloaded.nextSelectedIds).toEqual(['a-5']);
    expect(sUnloaded.nextAnchorId).toBe('a-5');

    // 5. External deep-link asset resolution + unresolved ID accounting
    const ext = makeStudioAsset('a-2499', 'Last photo');
    const resolved = resolveSelectedStudioAssets(
      ['a-5', 'a-2499', 'a-9999-unloaded'],
      flat.items,
      flat.idToIndex,
      ext,
    );
    expect(resolved.resolved.map((a) => a.id)).toEqual(['a-5', 'a-2499']);
    expect(resolved.unresolvedCount).toBe(1);
  });

  it('prevents stale filter responses from polluting active Studio infinite pagination and supports invalidation', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const qAll: Omit<StudioAssetQuery, 'cursor'> = { sort: 'imported', limit: 120 };
    const qFiltered: Omit<StudioAssetQuery, 'cursor'> = { q: '京都', sort: 'newest', limit: 120 };

    expect(serializeStudioAssetQueryKey(qAll)).not.toBe(serializeStudioAssetQueryKey(qFiltered));

    let releaseStale!: () => void;
    const staleGate = new Promise<void>((r) => {
      releaseStale = r;
    });

    await qc.fetchInfiniteQuery({
      queryKey: studioQueryKeys.assetsInfinite(qAll),
      initialPageParam: undefined as string | undefined,
      queryFn: async () => makePage('all', 0, 120, 2500),
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    });

    const stalePage2 = qc.fetchInfiniteQuery({
      queryKey: studioQueryKeys.assetsInfinite(qAll),
      initialPageParam: undefined as string | undefined,
      queryFn: async ({ pageParam }) => {
        if (pageParam) {
          await staleGate;
          return makePage('all', 120, 120, 2500);
        }
        return makePage('all', 0, 120, 2500);
      },
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      pages: 2,
    });

    // Switch filter to qFiltered while qAll page 2 is still in flight
    const filteredData = await qc.fetchInfiniteQuery({
      queryKey: studioQueryKeys.assetsInfinite(qFiltered),
      initialPageParam: undefined as string | undefined,
      queryFn: async () => makePage('kyoto', 0, 22, 22),
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    });
    expect(filteredData.pages[0].items).toHaveLength(22);

    // Release delayed stale response from qAll
    releaseStale();
    await stalePage2;

    // Active filtered query MUST remain 100% unpolluted
    const cachedFiltered = qc.getQueryData<typeof filteredData>(
      studioQueryKeys.assetsInfinite(qFiltered),
    );
    expect(cachedFiltered?.pages).toHaveLength(1);
    expect(cachedFiltered?.pages[0].items.every((it) => it.id.startsWith('kyoto-'))).toBe(true);

    // Cache trimming keeps active key and bounds inactive caches to <= 3
    for (const tagId of ['t1', 't2', 't3', 't4']) {
      await qc.fetchInfiniteQuery({
        queryKey: studioQueryKeys.assetsInfinite({ tagId, sort: 'imported', limit: 120 }),
        initialPageParam: undefined as string | undefined,
        queryFn: async () => makePage(tagId, 0, 10, 10),
        getNextPageParam: () => undefined,
      });
    }
    const activeKey = studioQueryKeys.assetsInfinite(qFiltered);
    trimStudioInfiniteCache(qc, activeKey, 3);
    const remaining = qc.getQueryCache().findAll({ queryKey: ['studio', 'assets', 'infinite'] });
    expect(remaining.length).toBeLessThanOrEqual(4); // active + up to 3 inactive
    expect(qc.getQueryData(activeKey)).toBeDefined();

    // Mutation invalidation marks infinite pagination cache invalidated cleanly
    await qc.invalidateQueries({ queryKey: ['studio'] });
    expect(qc.getQueryState(activeKey)?.isInvalidated).toBe(true);
  });
});
