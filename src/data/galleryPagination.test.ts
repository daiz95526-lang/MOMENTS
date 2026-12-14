import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { GalleryAssetItemDTO, GalleryAssetsQuery, PaginatedResult } from '../../shared/types';
import {
  queryKeys,
  serializeGalleryQueryKey,
  trimGalleryInfiniteCache,
} from './queries';

function makeAssetItem(id: string, warmth: 'warm' | 'cool' | 'neutral'): GalleryAssetItemDTO {
  return {
    asset: {
      id,
      eventId: 'evt-1',
      kind: 'photo',
      caption: `Photo ${id}`,
      width: 640,
      height: 480,
      aspectRatio: 640 / 480,
      frameClass: 'landscape',
      variants: [],
      lqip: '',
      thumb: '',
      ambientSrc: '',
      ambient: [100, 100, 100],
      glow: [140, 140, 140],
      leftLuma: 0.3,
      topLuma: 0.3,
      focal: { x: 0.5, y: 0.5 },
      takenAt: null,
      takenPrecision: 'unknown',
      visibility: 'private',
      source: 'sample',
      tags: warmth === 'warm' ? ['QA 暖光'] : [],
    },
    warmth,
    primaryMemory: null,
    linkedMemories: [],
  };
}

function makePage(
  prefix: string,
  start: number,
  count: number,
  warmth: 'warm' | 'cool' | 'neutral',
  total: number,
  nextCursor: string | null,
): PaginatedResult<GalleryAssetItemDTO> {
  return {
    items: Array.from({ length: count }, (_, idx) => makeAssetItem(`${prefix}-${start + idx}`, warmth)),
    nextCursor,
    total,
  };
}

describe('Gallery infinite pagination isolation (IA0851-03)', () => {
  it('isolates delayed stale cursor responses from a newly selected filter query', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const queryA = { tag: undefined, warmth: 'all' as const, frame: 'all' as const, limit: 120 };
    const queryB = { tag: 'QA 暖光', warmth: 'all' as const, frame: 'all' as const, limit: 120 };

    let releaseStaleA!: () => void;
    const staleAGate = new Promise<void>((resolve) => {
      releaseStaleA = resolve;
    });

    const fetchPage = async (
      query: Omit<GalleryAssetsQuery, 'cursor'>,
      pageParam: string | undefined,
    ): Promise<PaginatedResult<GalleryAssetItemDTO>> => {
      if (!query.tag && pageParam === '120') {
        await staleAGate;
        return makePage('unfiltered', 120, 120, 'cool', 1200, '240');
      }
      if (!query.tag) {
        return makePage('unfiltered', 0, 120, 'neutral', 1200, '120');
      }
      return makePage('warm', 0, 120, 'warm', 300, '120');
    };

    // 1. Load page 1 of Query A (unfiltered)
    await qc.fetchInfiniteQuery({
      queryKey: queryKeys.galleryAssetsInfinite(queryA),
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam }) => fetchPage(queryA, pageParam),
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    });

    // 2. Start page 2 of Query A and hold it in flight
    const inflightA2 = qc.fetchInfiniteQuery({
      queryKey: queryKeys.galleryAssetsInfinite(queryA),
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam }) => fetchPage(queryA, pageParam),
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      pages: 2,
    });

    // 3. Switch to Query B (filtered) and load its first page
    const dataB = await qc.fetchInfiniteQuery({
      queryKey: queryKeys.galleryAssetsInfinite(queryB),
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam }) => fetchPage(queryB, pageParam),
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    });
    expect(dataB.pages).toHaveLength(1);
    expect(dataB.pages[0].items).toHaveLength(120);
    expect(dataB.pages[0].items.every((it) => it.warmth === 'warm')).toBe(true);

    // 4. Release stale Query A page 2 response
    releaseStaleA();
    await inflightA2;

    // 5. Verify Query B cache is 100% uncontaminated (still 120 warm items, exact cursor)
    const cachedB = qc.getQueryData<typeof dataB>(queryKeys.galleryAssetsInfinite(queryB));
    expect(cachedB?.pages).toHaveLength(1);
    expect(cachedB?.pages[0].items).toHaveLength(120);
    expect(cachedB?.pages[0].items.every((it) => it.warmth === 'warm')).toBe(true);
    expect(cachedB?.pages[0].nextCursor).toBe('120');

    // 6. Switching back to Query A (A -> B -> A) has clean non-duplicate A pages
    const cachedA = qc.getQueryData<typeof dataB>(queryKeys.galleryAssetsInfinite(queryA));
    expect(cachedA?.pages).toHaveLength(2);
    const idsA = cachedA!.pages.flatMap((p) => p.items.map((it) => it.asset.id));
    expect(new Set(idsA).size).toBe(240);
  });

  it('prevents a failing stale query from affecting the active filter query', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queryA = { tag: undefined, warmth: 'all' as const, frame: 'all' as const, limit: 120 };
    const queryB = { tag: 'QA 暖光', warmth: 'warm' as const, frame: 'all' as const, limit: 120 };

    let rejectStale!: (err: Error) => void;
    const staleFail = new Promise<PaginatedResult<GalleryAssetItemDTO>>((_, reject) => {
      rejectStale = reject;
    });

    const failingFetch = qc
      .fetchInfiniteQuery({
        queryKey: queryKeys.galleryAssetsInfinite(queryA),
        initialPageParam: undefined as string | undefined,
        queryFn: () => staleFail,
        getNextPageParam: () => undefined,
      })
      .catch(() => null);

    const dataB = await qc.fetchInfiniteQuery({
      queryKey: queryKeys.galleryAssetsInfinite(queryB),
      initialPageParam: undefined as string | undefined,
      queryFn: async () => makePage('warm', 0, 120, 'warm', 120, null),
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    });

    rejectStale(new Error('Simulated network failure'));
    await failingFetch;

    const stateB = qc.getQueryState(queryKeys.galleryAssetsInfinite(queryB));
    expect(stateB?.status).toBe('success');
    expect(stateB?.error).toBeNull();
    expect(dataB.pages[0].items).toHaveLength(120);
  });

  it('trims oldest inactive infinite caches while preserving active key and Studio invalidation', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queries = ['t1', 't2', 't3', 't4', 't5'].map((tag) => ({
      tag,
      warmth: 'all' as const,
      frame: 'all' as const,
      limit: 120,
    }));

    for (const q of queries) {
      await qc.fetchInfiniteQuery({
        queryKey: queryKeys.galleryAssetsInfinite(q),
        initialPageParam: undefined as string | undefined,
        queryFn: async () => makePage(q.tag, 0, 10, 'warm', 10, null),
        getNextPageParam: () => undefined,
      });
    }

    const activeKey = queryKeys.galleryAssetsInfinite(queries[4]);
    trimGalleryInfiniteCache(qc, activeKey);

    const remaining = qc.getQueryCache().findAll({
      queryKey: ['archive', 'gallery', 'assets', 'infinite'],
    });
    expect(remaining.length).toBeLessThanOrEqual(3);
    expect(qc.getQueryData(activeKey)).toBeDefined();

    // Studio invalidates ['archive'] — verify gallery infinite cache marks invalidated
    await qc.invalidateQueries({ queryKey: ['archive'] });
    expect(qc.getQueryState(activeKey)?.isInvalidated).toBe(true);
    expect(serializeGalleryQueryKey(queries[0])).not.toBe(serializeGalleryQueryKey(queries[1]));
  });
});
