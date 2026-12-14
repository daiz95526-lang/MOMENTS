import type {
  FrameClass,
  GalleryAssetItemDTO,
  GalleryAssetsQuery,
  GalleryFrameFilter,
  GalleryOverviewDTO,
  GalleryThemeFacetDTO,
  GalleryWarmth,
  MediaAssetDTO,
} from './types';

/**
 * Resolve visual warmth purely from real pixel-extracted palette or ambient/glow RGB.
 * Never fabricates colors when metadata is absent.
 */
export function resolveAssetWarmth(
  asset: Pick<MediaAssetDTO, 'ambientPalette' | 'ambient' | 'glow'>,
): GalleryWarmth {
  if (asset.ambientPalette?.warmth) {
    return asset.ambientPalette.warmth;
  }
  const [ar, , ab] = asset.ambient;
  const [gr, , gb] = asset.glow;
  const diff = (ar - ab) * 0.45 + (gr - gb) * 0.55;
  if (diff > 14) return 'warm';
  if (diff < -14) return 'cool';
  return 'neutral';
}

export function normalizeGalleryFrameGroup(
  frameClass: FrameClass,
): 'landscape' | 'portrait' | 'square' | 'panorama' {
  if (frameClass === 'panorama') return 'panorama';
  if (frameClass === 'square') return 'square';
  if (frameClass === 'portrait' || frameClass === 'ultra_tall') return 'portrait';
  return 'landscape';
}

export function matchesGalleryFrameFilter(
  frameClass: FrameClass,
  filter: GalleryFrameFilter | undefined,
): boolean {
  if (!filter || filter === 'all') return true;
  return normalizeGalleryFrameGroup(frameClass) === filter;
}

export function sortFeaturedGalleryItems(items: GalleryAssetItemDTO[]): GalleryAssetItemDTO[] {
  return [...items].sort((a, b) => {
    const ra = a.asset.galleryRank;
    const rb = b.asset.galleryRank;
    if (ra !== null && ra !== undefined && rb !== null && rb !== undefined && ra !== rb) {
      return ra - rb;
    }
    if (ra !== null && ra !== undefined) return -1;
    if (rb !== null && rb !== undefined) return 1;
    const ta = a.asset.takenPrecision !== 'unknown' && a.asset.takenAt ? a.asset.takenAt : '';
    const tb = b.asset.takenPrecision !== 'unknown' && b.asset.takenAt ? b.asset.takenAt : '';
    if (ta !== tb) return tb.localeCompare(ta);
    return a.asset.id.localeCompare(b.asset.id);
  });
}

export function filterGalleryItems(
  items: GalleryAssetItemDTO[],
  query: GalleryAssetsQuery,
): GalleryAssetItemDTO[] {
  const { featured, tag, frame = 'all', warmth = 'all', memoryId } = query;
  const filtered = items.filter((item) => {
    if (featured && !item.asset.isFeatured) return false;
    if (tag && tag !== 'all' && !(item.asset.tags ?? []).includes(tag)) return false;
    if (!matchesGalleryFrameFilter(item.asset.frameClass, frame)) return false;
    if (warmth && warmth !== 'all' && item.warmth !== warmth) return false;
    if (memoryId) {
      const hit = item.linkedMemories.some((m) => m.id === memoryId || m.slug === memoryId);
      if (!hit) return false;
    }
    return true;
  });

  if (featured) {
    return sortFeaturedGalleryItems(filtered);
  }
  return filtered;
}

export function buildGalleryOverview(
  allItems: GalleryAssetItemDTO[],
  memoryCount: number,
): GalleryOverviewDTO {
  const featured = sortFeaturedGalleryItems(allItems.filter((item) => Boolean(item.asset.isFeatured)));

  const warmthCounts: Record<GalleryWarmth, number> = { warm: 0, cool: 0, neutral: 0 };
  const frameCounts: Record<'landscape' | 'portrait' | 'square' | 'panorama', number> = {
    landscape: 0,
    portrait: 0,
    square: 0,
    panorama: 0,
  };

  const tagBuckets = new Map<string, GalleryAssetItemDTO[]>();

  for (const item of allItems) {
    warmthCounts[item.warmth] = (warmthCounts[item.warmth] ?? 0) + 1;
    const fg = normalizeGalleryFrameGroup(item.asset.frameClass);
    frameCounts[fg] = (frameCounts[fg] ?? 0) + 1;

    for (const tag of item.asset.tags ?? []) {
      const clean = tag.trim();
      if (!clean) continue;
      const list = tagBuckets.get(clean) ?? [];
      list.push(item);
      tagBuckets.set(clean, list);
    }
  }

  const themes: GalleryThemeFacetDTO[] = [...tagBuckets.entries()]
    .map(([name, list]) => {
      const prioritized = [...list].sort(
        (a, b) => Number(Boolean(b.asset.isFeatured)) - Number(Boolean(a.asset.isFeatured)),
      );
      return {
        name,
        count: list.length,
        coverAssets: prioritized.slice(0, 3).map((x) => x.asset),
      };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));

  return {
    featured,
    themes,
    facets: {
      warmthCounts,
      frameCounts,
      totalPhotos: allItems.length,
      featuredCount: featured.length,
      memoryCount,
    },
  };
}
