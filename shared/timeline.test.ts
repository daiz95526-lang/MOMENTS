import { describe, expect, it } from 'vitest';
import {
  buildTimelineOverview,
  filterTimelineEvents,
  resolveEventTemporalAnchor,
} from './timeline';
import type { EventDate, MediaAssetDTO, MemoryEventDTO } from './types';

function makeAsset(id: string, eventId: string, width = 1600, height = 1067): MediaAssetDTO {
  return {
    id,
    eventId,
    kind: 'photo',
    width,
    height,
    aspectRatio: +(width / height).toFixed(4),
    frameClass: width >= height ? 'landscape' : 'portrait',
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
  };
}

function makeEvent(
  id: string,
  title: string,
  date: EventDate,
  photoCount = 3,
  width = 1600,
  height = 1067,
): MemoryEventDTO {
  const mediaIds = Array.from({ length: photoCount }, (_, i) => `${id}-p${i + 1}`);
  const cover = makeAsset(mediaIds[0], id, width, height);
  return {
    id,
    slug: id,
    title,
    shortTitle: title,
    type: 'travel',
    date,
    place: null,
    summary: '',
    tags: [],
    coverId: cover.id,
    cover,
    coverFocal: { x: 0.5, y: 0.5 },
    coverMobileFocal: null,
    mediaCount: photoCount,
    mediaIds,
    featured: false,
    visibility: 'private',
    source: 'archive',
  };
}

describe('shared/timeline — Temporal Zoom aggregation, partial/missing dates & no double-counting', () => {
  it('handles full, month-only, year-only, cross-month, cross-year, and unknown dates with zero double-counting', () => {
    const events: MemoryEventDTO[] = [
      makeEvent('e-full', '夏日海湾', { precision: 'day', start: '2026-06-10', end: '2026-06-14' }, 6),
      makeEvent('e-month', '春日花开', { precision: 'month', start: '2026-04' }, 4),
      makeEvent('e-year-only', '2025年片段', { precision: 'year', start: '2025' }, 5),
      makeEvent('e-cross-month', '跨月旅程', { precision: 'day', start: '2025-05-29', end: '2025-06-03' }, 7),
      makeEvent('e-cross-year', '跨年雪夜', { precision: 'day', start: '2024-12-29', end: '2025-01-03' }, 8),
      makeEvent('e-unknown-1', '未标日期一', { precision: 'unknown' }, 3),
      makeEvent('e-unknown-2', '未标日期二', { precision: 'unknown' }, 2),
    ];

    const overview = buildTimelineOverview(events);

    // Exact global counts (zero double-counting!)
    expect(overview.stats.totalEvents).toBe(7);
    expect(overview.stats.datedEvents).toBe(5);
    expect(overview.stats.undatedEvents).toBe(2);
    expect(overview.stats.totalPhotos).toBe(6 + 4 + 5 + 7 + 8 + 3 + 2);
    expect(overview.stats.yearSpan).toEqual([2024, 2026]);

    // Years descending: 2026, 2025, 2024
    expect(overview.years.map((y) => y.year)).toEqual([2026, 2025, 2024]);

    // Cross-year trip (2024-12-29..2025-01-03) attributed ONLY to 2024-12
    const y2024 = overview.years.find((y) => y.year === 2024)!;
    expect(y2024.eventCount).toBe(1);
    expect(y2024.photoCount).toBe(8);
    expect(y2024.months[11].eventIds).toEqual(['e-cross-year']); // Dec (index 11)
    expect(y2024.months[0].eventCount).toBe(0);

    // Cross-month trip (2025-05-29..2025-06-03) attributed ONLY to 2025-05; year-only NOT fabricated into Jan!
    const y2025 = overview.years.find((y) => y.year === 2025)!;
    expect(y2025.eventCount).toBe(2);
    expect(y2025.photoCount).toBe(5 + 7);
    expect(y2025.activeMonthCount).toBe(1);
    expect(y2025.months[0].eventCount).toBe(0); // Jan MUST be empty (year-only not stuffed into Jan)
    expect(y2025.months[4].eventIds).toEqual(['e-cross-month']); // May
    expect(y2025.months[5].eventCount).toBe(0); // June MUST be 0 (cross-month not double-counted)
    expect(y2025.yearOnlyEventCount).toBe(1);
    expect(y2025.yearOnlyEventIds).toEqual(['e-year-only']);

    // Anchor metadata accurately flags cross-month & cross-year spans
    const crossMonthAnchor = resolveEventTemporalAnchor(events[3].date);
    expect(crossMonthAnchor.isCrossMonth).toBe(true);
    expect(crossMonthAnchor.isCrossYear).toBe(false);
    const crossYearAnchor = resolveEventTemporalAnchor(events[4].date);
    expect(crossYearAnchor.isCrossMonth).toBe(true);
    expect(crossYearAnchor.isCrossYear).toBe(true);

    // Invariant: sum of year buckets + undated === total
    const sumYearEvents = overview.years.reduce((s, y) => s + y.eventCount, 0);
    expect(sumYearEvents + overview.undated.eventCount).toBe(events.length);

    // Invariant: within each year, sum(months) + yearOnly === year.eventCount
    for (const yb of overview.years) {
      expect(yb.months).toHaveLength(12);
      const mSum = yb.months.reduce((s, m) => s + m.eventCount, 0);
      expect(mSum + yb.yearOnlyEventCount).toBe(yb.eventCount);
      // Photo identity continuity: Year cover MUST match one of its child months or year-only events
      const childCoverIds = new Set([
        ...yb.months.map((m) => m.cover?.id).filter(Boolean),
        ...events.filter((e) => yb.yearOnlyEventIds.includes(e.id)).map((e) => e.cover?.id).filter(Boolean),
      ]);
      expect(childCoverIds.has(yb.cover?.id)).toBe(true);
    }

    // Undated filtering returns strictly unknown-date events
    const undatedList = filterTimelineEvents(events, { undated: true });
    expect(undatedList.map((e) => e.id).sort()).toEqual(['e-unknown-1', 'e-unknown-2']);

    // Year-only filter returns strictly year-only events for 2025
    const yearOnlyList = filterTimelineEvents(events, { year: 2025, month: 'year-only' });
    expect(yearOnlyList.map((e) => e.id)).toEqual(['e-year-only']);
  });

  it('supports date range queries and handles all-undated archives honestly without fabricating years', () => {
    const allUndated = [
      makeEvent('u1', '澳门', { precision: 'unknown' }, 9),
      makeEvent('u2', '嵩山', { precision: 'unknown' }, 8),
      makeEvent('u3', '香港', { precision: 'unknown' }, 7),
    ];
    const overview = buildTimelineOverview(allUndated);
    expect(overview.years).toEqual([]);
    expect(overview.stats.datedEvents).toBe(0);
    expect(overview.stats.undatedEvents).toBe(3);
    expect(overview.stats.totalPhotos).toBe(24);
    expect(overview.stats.yearSpan).toBeNull();
    expect(overview.undated.eventCount).toBe(3);

    // Date range query across multi-year synthetic dataset (60 events across 6 years)
    const synthetic: MemoryEventDTO[] = [];
    for (let y = 2021; y <= 2026; y++) {
      for (let m = 1; m <= 10; m++) {
        synthetic.push(
          makeEvent(
            `ev-${y}-${m}`,
            `${y}年${m}月记录`,
            { precision: 'day', start: `${y}-${String(m).padStart(2, '0')}-12` },
            5,
          ),
        );
      }
    }
    const ranged = buildTimelineOverview(synthetic, { from: '2023-06-01', to: '2024-03-31' });
    expect(ranged.years.map((y) => y.year)).toEqual([2024, 2023]);
    expect(ranged.stats.datedEvents).toBe(5 + 3); // 2023 Jun..Oct (5) + 2024 Jan..Mar (3)
    expect(ranged.stats.totalPhotos).toBe(8 * 5);
  });

  it('aggregates real life stages, milestones, and On This Day slices without fabricating metadata', () => {
    const events: MemoryEventDTO[] = [
      {
        ...makeEvent('m1', '海边日出', { precision: 'day', start: '2024-05-20' }, 5),
        lifeStage: '远行岁月',
        isMilestone: true,
      },
      {
        ...makeEvent('m2', '城市雨夜', { precision: 'day', start: '2025-05-20' }, 4),
        lifeStage: '城市旅居',
        isMilestone: false,
      },
      {
        ...makeEvent('m3', '山间徒步', { precision: 'day', start: '2025-08-15' }, 6),
        lifeStage: '远行岁月',
        isMilestone: true,
      },
    ];

    const overview = buildTimelineOverview(events, {
      referenceDate: new Date(2026, 4, 20), // May 20
      persistedLifeStages: [
        { id: 'st-1', name: '远行岁月', periodLabel: '2024 — 2025', description: '山海之间' },
      ],
    });

    expect(overview.stats.milestoneCount).toBe(2);
    expect(overview.lifeStages?.map((s) => [s.name, s.memoryCount])).toEqual([
      ['远行岁月', 2],
      ['城市旅居', 1],
    ]);
    expect(overview.onThisDay?.month).toBe(5);
    expect(overview.onThisDay?.day).toBe(20);
    expect(overview.onThisDay?.items.map((e) => e.id)).toEqual(['m2', 'm1']);

    const milestoneOverview = buildTimelineOverview(events, { milestoneOnly: true });
    expect(milestoneOverview.stats.datedEvents).toBe(2);
    expect(milestoneOverview.stats.milestoneCount).toBe(2);

    const stageFiltered = filterTimelineEvents(events, { lifeStage: '远行岁月', milestoneOnly: true });
    expect(stageFiltered.map((e) => e.id)).toEqual(['m3', 'm1']);
  });

  it('keeps same-month multi-event covers, titles, places and year highlights semantically consistent', () => {
    // 4 events in July 2026: newest is GZ (2 photos), but HK (12 photos, featured) wins coverEventId
    const evGz: MemoryEventDTO = {
      ...makeEvent('gz', '广州晚风', { precision: 'day', start: '2026-07-28' }, 2),
      place: { id: 'p-gz', name: '广州' },
    };
    const evSz: MemoryEventDTO = {
      ...makeEvent('sz', '深圳日落', { precision: 'day', start: '2026-07-20' }, 5),
      place: { id: 'p-sz', name: '深圳' },
    };
    const evHk: MemoryEventDTO = {
      ...makeEvent('hk', '香港维港', { precision: 'day', start: '2026-07-12' }, 12),
      place: { id: 'p-hk', name: '香港' },
      featured: true,
    };
    const evMo: MemoryEventDTO = {
      ...makeEvent('mo', '澳门老城', { precision: 'day', start: '2026-07-04' }, 4),
      place: { id: 'p-mo', name: '澳门' },
    };

    const overview = buildTimelineOverview([evGz, evSz, evHk, evMo]);
    const y2026 = overview.years[0];
    const july = y2026.months[6]; // index 6 = July

    expect(july.eventCount).toBe(4);
    expect(july.photoCount).toBe(23);
    // Representative cover is HK, so previewTitles[0] MUST also be HK (never mismatched GZ!)
    expect(july.coverEventId).toBe('hk');
    expect(july.previewTitles?.[0]).toBe('香港维港');
    // All 4 events exposed independently with exact cover + placeName alignment
    expect(july.events).toHaveLength(4);
    expect(july.events?.map((e) => `${e.id}:${e.placeName}:${e.cover?.id}`)).toEqual([
      'gz:广州:gz-p1',
      'sz:深圳:sz-p1',
      'hk:香港:hk-p1',
      'mo:澳门:mo-p1',
    ]);
    // Year highlightEvents includes all 4 distinct real events with HK first
    expect(y2026.highlightEvents?.map((e) => e.id)).toEqual(['hk', 'gz', 'sz', 'mo']);
  });
});
