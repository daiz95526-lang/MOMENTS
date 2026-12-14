import { describe, expect, it } from 'vitest';
import {
  buildCinemaPlayUrl,
  buildExploreUrl,
  buildMemoriesUrl,
  buildMemoryDetailUrl,
  buildPlacesUrl,
  buildStudioUrl,
  buildTimelineUrl,
  buildTimelineUrlForEvent,
  hasRealPlace,
} from './memoryContext';

describe('Unified memoryContext URL builders', () => {
  it('builds exact Explore URLs with photo anchor and filters', () => {
    expect(buildExploreUrl({ sublens: 'all', assetId: 'asset-99', tag: '夜景' })).toBe(
      '/explore?sublens=all&tag=%E5%A4%9C%E6%99%AF&asset=asset-99',
    );
    expect(buildExploreUrl({ warmth: 'all', frame: 'all' })).toBe('/explore');
  });

  it('derives honest Timeline URLs for day, month, year-only, and undated events without fabricating dates', () => {
    expect(
      buildTimelineUrlForEvent({
        id: 'ev-day',
        date: { start: '2026-07-12', precision: 'day' },
      }),
    ).toBe('/timeline?scale=event&year=2026&month=7&event=ev-day');

    expect(
      buildTimelineUrlForEvent({
        id: 'ev-year',
        date: { start: '2025', precision: 'year' },
      }),
    ).toBe('/timeline?scale=event&year=2025&month=year-only&event=ev-year');

    expect(
      buildTimelineUrlForEvent({
        id: 'ev-unknown',
        date: { precision: 'unknown' },
      }),
    ).toBe('/timeline?scope=undated&event=ev-unknown');

    expect(buildTimelineUrl({ lifeStage: '大学时光', milestoneOnly: true })).toBe(
      '/timeline?lifeStage=%E5%A4%A7%E5%AD%A6%E6%97%B6%E5%85%89&milestone=1',
    );
  });

  it('builds Places, Memories, Cinema, Detail, and Studio deep links cleanly', () => {
    expect(buildPlacesUrl({ locationId: 'loc-hk', eventId: 'hk' })).toBe(
      '/places?location=loc-hk&event=hk',
    );
    expect(buildMemoriesUrl('hk')).toBe('/memories?memory=hk');
    expect(buildCinemaPlayUrl('hk', { theme: 'urban_light' })).toBe(
      '/memories/play/hk?theme=urban_light',
    );
    expect(buildMemoryDetailUrl('hk', 'asset-1')).toBe('/memory/hk?photo=asset-1');
    expect(buildStudioUrl({ section: 'memories', memorySlugOrId: 'hk' })).toBe(
      '/studio/memories?memory=hk',
    );
    expect(buildStudioUrl({ section: 'library', assetId: 'asset-1' })).toBe(
      '/studio?asset=asset-1',
    );
  });

  it('validates real places strictly without fabricating coordinates', () => {
    expect(hasRealPlace({ place: null })).toBe(false);
    expect(hasRealPlace({ place: { id: 'loc-hk', name: '香港', region: '中国香港' } })).toBe(true);
  });
});
