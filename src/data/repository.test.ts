import { describe, expect, it } from 'vitest';
import {
  filterOptions,
  formatEventDateLong,
  formatEventDateShort,
  getAllMedia,
  getEvent,
  getEvents,
  queryEvents,
} from './repository';

describe('repository data layer', () => {
  it('exposes unified sample events with valid covers and media', () => {
    const events = getEvents();
    expect(events.length).toBeGreaterThanOrEqual(6);
    for (const ev of events) {
      expect(ev.source).toBe('sample');
      expect(ev.mediaIds.length).toBeGreaterThan(0);
      expect(ev.mediaIds).toContain(ev.coverId);
    }
    expect(getAllMedia().length).toBe(53);
  });

  it('preserves unknown capture dates honestly without fabricating import times', () => {
    const flight = getEvent('flight')!;
    expect(flight.date.precision).toBe('unknown');
    expect(formatEventDateShort(flight)).toBe('日期未知');
    expect(formatEventDateLong(flight)).toBe('日期未知');
    for (const m of getAllMedia()) {
      expect(m.takenAt).toBeNull();
    }
  });

  it('filters by type, place, year, and sorts reliably with unknown dates last', () => {
    const newest = queryEvents({ sort: 'newest' });
    expect(newest[newest.length - 1].id).toBe('flight');

    const hkOnly = queryEvents({ place: 'hongkong' });
    expect(hkOnly.map((e) => e.id)).toEqual(['hk']);

    const unknownYear = queryEvents({ year: 'unknown' });
    expect(unknownYear.map((e) => e.id)).toEqual(['flight']);

    const empty = queryEvents({ type: 'nature', place: 'hongkong' });
    expect(empty).toEqual([]);

    const opts = filterOptions();
    expect(opts.type.length).toBeGreaterThan(2);
    expect(opts.place.some((p) => p.value === 'unknown')).toBe(true);
  });
});
