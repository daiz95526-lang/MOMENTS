/**
 * MOMENTS Studio — Pure Library Pagination, Windowing & Cross-Page Selection Model (Phase 09.1-B OPT-3)
 *
 * Keeps all pagination flattening, bounded DOM row-windowing math, and cross-page selection
 * invariants deterministic, testable, and decoupled from React rendering.
 */

import type { PaginatedResult, StudioAssetDTO } from '../../../shared/types';

export const STUDIO_ASSET_PAGE_SIZE = 120;

export interface FlattenedStudioPages {
  items: StudioAssetDTO[];
  idToIndex: Map<string, number>;
  total: number;
  loadedCount: number;
  pageCount: number;
  hasMore: boolean;
}

/**
 * Flattens cursor-paginated pages into a deduplicated ordered array while preserving
 * authoritative server total & nextCursor presence.
 */
export function flattenStudioPages(
  pages: ReadonlyArray<PaginatedResult<StudioAssetDTO>> | undefined,
): FlattenedStudioPages {
  if (!pages || pages.length === 0) {
    return {
      items: [],
      idToIndex: new Map(),
      total: 0,
      loadedCount: 0,
      pageCount: 0,
      hasMore: false,
    };
  }

  const items: StudioAssetDTO[] = [];
  const idToIndex = new Map<string, number>();
  for (const page of pages) {
    for (const item of page.items) {
      if (!idToIndex.has(item.id)) {
        idToIndex.set(item.id, items.length);
        items.push(item);
      }
    }
  }

  const lastPage = pages[pages.length - 1];
  const total = Math.max(items.length, lastPage?.total ?? pages[0]?.total ?? items.length);
  const hasMore = Boolean(lastPage?.nextCursor);

  return {
    items,
    idToIndex,
    total,
    loadedCount: items.length,
    pageCount: pages.length,
    hasMore,
  };
}

export interface StudioGridWindowInput {
  itemCount: number;
  containerWidth: number;
  viewportHeight: number;
  /** Offset of viewport top relative to grid top (>= 0 when scrolled into grid) */
  scrollOffsetInGrid: number;
  density: 'comfortable' | 'compact';
  libraryView: 'clean' | 'detailed';
  overscanRows?: number;
}

export interface StudioGridWindow {
  columns: number;
  gap: number;
  cardWidth: number;
  rowHeight: number;
  totalRows: number;
  totalHeight: number;
  startRow: number;
  endRow: number;
  startIndex: number;
  endIndex: number;
  renderedCount: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
}

/**
 * Computes bounded row-windowing geometry matching `.st-photo-grid` visual sizing
 * so DOM node count remains O(viewport) even across 2,500+ loaded photos.
 */
export function computeStudioGridWindow(input: StudioGridWindowInput): StudioGridWindow {
  const safeWidth = Math.max(240, Number.isFinite(input.containerWidth) ? input.containerWidth : 960);
  const safeVh = Math.max(320, Number.isFinite(input.viewportHeight) ? input.viewportHeight : 800);
  const overscan = Math.max(1, input.overscanRows ?? 3);

  const isNarrowComfortable = input.density === 'comfortable' && safeWidth <= 560;
  const gap = input.density === 'compact' || isNarrowComfortable ? 8 : 12;
  const minCardWidth = input.density === 'compact' ? 138 : 196;

  const columns = isNarrowComfortable
    ? 2
    : Math.max(1, Math.floor((safeWidth + gap) / (minCardWidth + gap)));

  const cardWidth = Math.max(80, (safeWidth - gap * (columns - 1)) / columns);
  // `.st-photo-card__frame` uses aspect-ratio 4 / 3; detailed footer adds ~56px + 2px border
  const frameHeight = cardWidth * 0.75;
  const footerHeight = input.libraryView === 'detailed' ? 58 : 0;
  const cardHeight = frameHeight + footerHeight + 2;
  const rowHeight = Math.max(60, Math.ceil(cardHeight + gap));

  if (input.itemCount <= 0) {
    return {
      columns,
      gap,
      cardWidth,
      rowHeight,
      totalRows: 0,
      totalHeight: 0,
      startRow: 0,
      endRow: -1,
      startIndex: 0,
      endIndex: 0,
      renderedCount: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    };
  }

  const totalRows = Math.ceil(input.itemCount / columns);
  const totalHeight = Math.max(0, totalRows * rowHeight - gap);

  const clampedScroll = Math.max(0, Math.min(totalHeight, input.scrollOffsetInGrid));
  const rawStartRow = Math.floor(clampedScroll / rowHeight);
  const rawEndRow = Math.ceil((clampedScroll + safeVh) / rowHeight);

  const startRow = Math.max(0, Math.min(totalRows - 1, rawStartRow - overscan));
  const endRow = Math.max(startRow, Math.min(totalRows - 1, rawEndRow + overscan));

  const startIndex = startRow * columns;
  const endIndex = Math.min(input.itemCount, (endRow + 1) * columns);
  const topSpacerPx = startRow * rowHeight;
  const bottomRows = Math.max(0, totalRows - 1 - endRow);
  const bottomSpacerPx = bottomRows * rowHeight;

  return {
    columns,
    gap,
    cardWidth,
    rowHeight,
    totalRows,
    totalHeight,
    startRow,
    endRow,
    startIndex,
    endIndex,
    renderedCount: Math.max(0, endIndex - startIndex),
    topSpacerPx,
    bottomSpacerPx,
  };
}

export interface SelectionTransitionInput {
  loadedAssets: ReadonlyArray<StudioAssetDTO>;
  idToIndex: ReadonlyMap<string, number>;
  prevSelectedIds: ReadonlyArray<string>;
  anchorId: string | null;
  targetId: string;
  shiftKey: boolean;
  toggleKey: boolean;
}

export interface SelectionTransitionResult {
  nextSelectedIds: string[];
  nextAnchorId: string;
  rangeApplied: boolean;
}

/**
 * Explicit cross-page & Shift-range selection semantics (OPT-3):
 * - Plain click: selects `[targetId]` and updates anchor to `targetId`.
 * - Ctrl/Cmd click (or checkbox toggle): preserves selections across all loaded pages and toggles `targetId`.
 * - Shift click: if both `anchorId` and `targetId` are present in currently loaded pages, unions the
 *   inclusive slice across page boundaries into `prevSelectedIds` while keeping `anchorId` stable.
 *   If `anchorId` is NOT loaded (e.g., unloaded deep-link or pruned after filter switch), safely falls
 *   back to selecting `[targetId]` and resets `anchorId = targetId` without selecting unloaded records.
 */
export function resolveStudioSelectionClick(
  input: SelectionTransitionInput,
): SelectionTransitionResult {
  const { loadedAssets, idToIndex, prevSelectedIds, anchorId, targetId, shiftKey, toggleKey } = input;

  if (shiftKey && anchorId) {
    const idxA = idToIndex.get(anchorId);
    const idxB = idToIndex.get(targetId);
    if (idxA !== undefined && idxB !== undefined) {
      const start = Math.min(idxA, idxB);
      const end = Math.max(idxA, idxB);
      const merged = new Set(prevSelectedIds);
      for (let i = start; i <= end; i++) {
        const item = loadedAssets[i];
        if (item) merged.add(item.id);
      }
      return {
        nextSelectedIds: [...merged],
        nextAnchorId: anchorId,
        rangeApplied: true,
      };
    }
    // Anchor is outside currently loaded pages (e.g., unloaded external deep-link or filter changed)
    return {
      nextSelectedIds: [targetId],
      nextAnchorId: targetId,
      rangeApplied: false,
    };
  }

  if (toggleKey) {
    const exists = prevSelectedIds.includes(targetId);
    return {
      nextSelectedIds: exists
        ? prevSelectedIds.filter((id) => id !== targetId)
        : [...prevSelectedIds, targetId],
      nextAnchorId: targetId,
      rangeApplied: false,
    };
  }

  return {
    nextSelectedIds: [targetId],
    nextAnchorId: targetId,
    rangeApplied: false,
  };
}

/**
 * Resolves currently loaded + externally fetched deep-link assets for the inspector,
 * while explicitly reporting how many selected IDs (if any) are not yet loaded in the active list.
 */
export function resolveSelectedStudioAssets(
  selectedIds: ReadonlyArray<string>,
  loadedAssets: ReadonlyArray<StudioAssetDTO>,
  idToIndex: ReadonlyMap<string, number>,
  externalAsset: StudioAssetDTO | null,
): { resolved: StudioAssetDTO[]; unresolvedCount: number } {
  const resolved: StudioAssetDTO[] = [];
  let unresolvedCount = 0;

  for (const id of selectedIds) {
    const idx = idToIndex.get(id);
    if (idx !== undefined) {
      const item = loadedAssets[idx];
      if (item) {
        resolved.push(item);
        continue;
      }
    }
    if (externalAsset && externalAsset.id === id) {
      resolved.push(externalAsset);
      continue;
    }
    unresolvedCount += 1;
  }

  return { resolved, unresolvedCount };
}
