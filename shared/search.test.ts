import { describe, expect, it } from 'vitest';
import { runLocalArchiveSearch } from './search';
import type { GalleryAssetItemDTO, MemoryEventDTO } from './types';

function makeMemory(overrides: Partial<MemoryEventDTO>): MemoryEventDTO {
  return {
    id: 'hk',
    slug: 'hk',
    title: '香港之旅',
    shortTitle: '香港',
    type: 'travel',
    date: { start: '2026-07-12', precision: 'day' },
    place: { id: 'loc-hk', name: '香港', region: '中国香港' },
    summary: '维多利亚港的晚风与天星小轮',
    storyMd: null,
    tags: ['海风', '夜景'],
    coverId: 'p-1',
    cover: null,
    coverFocal: { x: 0.5, y: 0.5 },
    mediaCount: 9,
    mediaIds: ['p-1'],
    featured: true,
    homeSceneRank: 0,
    visibility: 'private',
    source: 'sample',
    isMilestone: true,
    lifeStage: '远行岁月',
    ...overrides,
  };
}

function makeGalleryItem(id: string, caption: string, tags: string[]): GalleryAssetItemDTO {
  return {
    asset: {
      id,
      eventId: 'hk',
      kind: 'photo',
      caption,
      galleryCaption: caption,
      width: 1200,
      height: 800,
      aspectRatio: 1.5,
      frameClass: 'landscape',
      variants: [],
      lqip: '',
      thumb: '/thumb.webp',
      ambientSrc: '',
      ambient: [100, 100, 100],
      glow: [140, 140, 140],
      leftLuma: 0.3,
      topLuma: 0.3,
      focal: { x: 0.5, y: 0.5 },
      takenAt: '2026-07-12T18:30:00Z',
      takenPrecision: 'exact',
      visibility: 'private',
      source: 'sample',
      tags,
    },
    warmth: 'warm',
    primaryMemory: {
      id: 'hk',
      slug: 'hk',
      title: '香港之旅',
      shortTitle: '香港',
      date: { start: '2026-07-12', precision: 'day' },
      placeName: '香港',
      mediaCount: 5,
    },
    linkedMemories: [],
  };
}

describe('runLocalArchiveSearch (Track D2)', () => {
  const corpus = {
    memories: [
      makeMemory({}),
      makeMemory({
        id: 'mt',
        slug: 'mt',
        title: '嵩山日出',
        shortTitle: '嵩山',
        date: { start: '2025-10-03', precision: 'day' },
        place: { id: 'loc-zz', name: '郑州', region: '河南' },
        summary: '清晨登上峻极峰看云海',
        tags: ['山野', '日出'],
        isMilestone: false,
        lifeStage: '山川记行',
      }),
    ],
    galleryItems: [
      makeGalleryItem('p-1', '维港黄昏玫瑰金光影', ['海风', '夜景']),
      makeGalleryItem('p-2', '峻极峰清晨云海', ['山野']),
    ],
    lifeStages: [
      { id: 'st-1', name: '远行岁月', periodLabel: '2025–2026', description: '跨越山海的旅程' },
    ],
  };

  it('matches Chinese queries across memories, photos, places, tags, years, life stages, and milestones', () => {
    const hk = runLocalArchiveSearch(corpus, '香港');
    expect(hk.memories.map((m) => m.id)).toEqual(['hk']);
    expect(hk.places.map((p) => p.id)).toEqual(['loc-hk']);
    expect(hk.totalHits).toBeGreaterThanOrEqual(2);

    const photo = runLocalArchiveSearch(corpus, '玫瑰金');
    expect(photo.photos.map((p) => p.id)).toEqual(['p-1']);

    const tag = runLocalArchiveSearch(corpus, '夜景');
    expect(tag.tags.map((t) => t.name)).toContain('夜景');

    const year = runLocalArchiveSearch(corpus, '2026');
    expect(year.years.map((y) => y.year)).toEqual([2026]);
    expect(year.memories.map((m) => m.id)).toEqual(['hk']);

    const stage = runLocalArchiveSearch(corpus, '远行岁月');
    expect(stage.lifeStages.map((s) => s.name)).toEqual(['远行岁月']);

    const milestone = runLocalArchiveSearch(corpus, '里程碑');
    expect(milestone.memories.map((m) => m.id)).toEqual(['hk']);
  });

  it('supports multi-token AND filtering and returns empty results gracefully', () => {
    const combo = runLocalArchiveSearch(corpus, '2025 嵩山');
    expect(combo.memories.map((m) => m.id)).toEqual(['mt']);

    const miss = runLocalArchiveSearch(corpus, '不存在的关键词xyz');
    expect(miss.totalHits).toBe(0);
  });
});
