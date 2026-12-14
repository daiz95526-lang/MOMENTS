import { describe, expect, it } from 'vitest';
import {
  buildGalleryOverview,
  filterGalleryItems,
  resolveAssetWarmth,
  sortFeaturedGalleryItems,
} from './gallery';
import type { FrameClass, GalleryAssetItemDTO, MediaAssetDTO } from './types';

function makeGalleryItem(
  id: string,
  overrides: Partial<MediaAssetDTO> = {},
  memoryTitle = '测试记忆',
): GalleryAssetItemDTO {
  const asset: MediaAssetDTO = {
    id,
    eventId: 'mem-1',
    kind: 'photo',
    width: 1600,
    height: 1067,
    aspectRatio: 1.5,
    frameClass: 'landscape' as FrameClass,
    variants: [
      { purpose: 'thumb', format: 'webp', w: 480, h: 320, src: `/media/${id}/480.webp` },
      { purpose: 'display', format: 'webp', w: 1600, h: 1067, src: `/media/${id}/1600.webp` },
    ],
    thumb: `/media/${id}/480.webp`,
    ambientSrc: `/media/${id}/ambient.webp`,
    lqip: '',
    ambient: [30, 34, 44],
    glow: [180, 140, 120],
    topLuma: 0.3,
    leftLuma: 0.3,
    focal: { x: 0.5, y: 0.5 },
    mobileFocal: null,
    takenAt: null,
    takenPrecision: 'unknown',
    caption: '',
    visibility: 'private',
    source: 'archive',
    ...overrides,
  };
  const warmth = resolveAssetWarmth(asset);
  const mem = {
    id: asset.eventId,
    slug: asset.eventId,
    title: memoryTitle,
    shortTitle: memoryTitle,
    date: { precision: 'unknown' as const },
    placeName: null,
    mediaCount: 1,
  };
  return {
    asset,
    warmth,
    primaryMemory: mem,
    linkedMemories: [mem],
  };
}

describe('shared/gallery — Photography Gallery curation, warmth, frame & themes', () => {
  it('resolves warmth from ambientPalette first, falling back to ambient/glow RGB balance', () => {
    expect(
      resolveAssetWarmth({
        ambient: [10, 20, 90],
        glow: [20, 40, 120],
        ambientPalette: {
          primary: [200, 120, 80],
          secondary: [180, 100, 70],
          highlight: [240, 190, 120],
          shadow: [30, 20, 18],
          warmth: 'warm',
        },
      }),
    ).toBe('warm');

    expect(resolveAssetWarmth({ ambient: [110, 60, 40], glow: [220, 150, 90] })).toBe('warm');
    expect(resolveAssetWarmth({ ambient: [30, 60, 110], glow: [70, 120, 210] })).toBe('cool');
    expect(resolveAssetWarmth({ ambient: [50, 52, 50], glow: [130, 130, 132] })).toBe('neutral');
  });

  it('sorts featured works strictly by galleryRank ascending, then takenAt descending', () => {
    const items = [
      makeGalleryItem('a', { isFeatured: true, galleryRank: 3, takenAt: '2026-05-01', takenPrecision: 'day' }),
      makeGalleryItem('b', { isFeatured: true, galleryRank: 1, takenAt: '2026-01-01', takenPrecision: 'day' }),
      makeGalleryItem('c', { isFeatured: true, galleryRank: null, takenAt: '2026-06-01', takenPrecision: 'day' }),
      makeGalleryItem('d', { isFeatured: true, galleryRank: 2 }),
    ];
    expect(sortFeaturedGalleryItems(items).map((i) => i.asset.id)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('builds accurate overview counts, featured list, and real tag-based themes without fabricating empty tags', () => {
    const items = [
      makeGalleryItem('p1', {
        isFeatured: true,
        galleryRank: 1,
        frameClass: 'landscape',
        ambient: [120, 70, 40],
        glow: [220, 160, 100],
        tags: ['海风', '日落'],
      }),
      makeGalleryItem('p2', {
        isFeatured: false,
        frameClass: 'portrait',
        ambient: [25, 45, 95],
        glow: [70, 110, 200],
        tags: ['海风'],
      }),
      makeGalleryItem('p3', {
        isFeatured: true,
        galleryRank: 2,
        frameClass: 'ultra_tall',
        ambient: [50, 50, 52],
        glow: [120, 120, 122],
        tags: [],
      }),
      makeGalleryItem('p4', {
        isFeatured: false,
        frameClass: 'panorama',
        ambient: [130, 80, 45],
        glow: [230, 170, 95],
      }),
    ];

    const overview = buildGalleryOverview(items, 2);
    expect(overview.facets.totalPhotos).toBe(4);
    expect(overview.facets.featuredCount).toBe(2);
    expect(overview.facets.memoryCount).toBe(2);
    expect(overview.facets.warmthCounts).toEqual({ warm: 2, cool: 1, neutral: 1 });
    expect(overview.facets.frameCounts).toEqual({
      landscape: 1,
      portrait: 2, // portrait + ultra_tall
      square: 0,
      panorama: 1,
    });
    expect(overview.featured.map((f) => f.asset.id)).toEqual(['p1', 'p3']);
    expect(overview.themes.map((t) => [t.name, t.count])).toEqual([
      ['海风', 2],
      ['日落', 1],
    ]);
    // Featured cover prioritized first inside theme collage
    expect(overview.themes[0].coverAssets[0].id).toBe('p1');

    // Filter checks
    expect(filterGalleryItems(items, { warmth: 'warm' }).map((i) => i.asset.id)).toEqual([
      'p1',
      'p4',
    ]);
    expect(filterGalleryItems(items, { frame: 'portrait' }).map((i) => i.asset.id)).toEqual([
      'p2',
      'p3',
    ]);
    expect(filterGalleryItems(items, { tag: '海风' }).map((i) => i.asset.id)).toEqual([
      'p1',
      'p2',
    ]);
  });
});
