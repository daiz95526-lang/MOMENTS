import { describe, expect, it } from 'vitest';
import { lookupGazetteer } from './gazetteer';
import {
  buildPlacesOverview,
  clusterLocationsForDistance,
  computeClusterExpandDistance,
  computeInitialGlobeCamera,
  formatCoordProvenanceLabel,
  haversineDistanceKm,
  latLngToUnitVector,
  resolvePlaceGeo,
  unitVectorToLatLng,
} from './places';
import type { MemoryEventDTO, PlaceDTO } from './types';

function makeEvent(
  id: string,
  title: string,
  place: PlaceDTO | null,
  mediaCount = 3,
  dateStart?: string,
): MemoryEventDTO {
  return {
    id,
    slug: id,
    title,
    shortTitle: title,
    type: 'travel',
    date: dateStart ? { precision: 'day', start: dateStart } : { precision: 'unknown' },
    place,
    summary: '',
    tags: [],
    coverId: `${id}-cover`,
    cover: {
      id: `${id}-cover`,
      eventId: id,
      kind: 'photo',
      width: 2400,
      height: 1600,
      aspectRatio: 1.5,
      frameClass: 'landscape',
      variants: [],
      thumb: `/media/${id}/480.webp`,
      ambientSrc: `/media/${id}/ambient.webp`,
      lqip: '',
      ambient: [28, 36, 52],
      glow: [180, 140, 110],
      topLuma: 0.3,
      leftLuma: 0.3,
      focal: { x: 0.5, y: 0.5 },
      takenAt: null,
      takenPrecision: 'unknown',
      caption: '',
      visibility: 'private',
      source: 'archive',
    },
    coverFocal: { x: 0.5, y: 0.5 },
    mediaCount,
    mediaIds: Array.from({ length: mediaCount }, (_, i) => `${id}-m${i}`),
    featured: false,
    visibility: 'private',
    source: 'archive',
  };
}

describe('shared/gazetteer & shared/places', () => {
  it('resolves named Chinese cities/regions offline without fabricating unknown places', () => {
    for (const name of ['香港', '澳门', '广州', '深圳', '嵩山']) {
      const hit = lookupGazetteer(name);
      expect(hit, `Expected gazetteer hit for ${name}`).not.toBeNull();
      expect(hit!.lat).toBeGreaterThan(20);
      expect(hit!.lng).toBeGreaterThan(110);
    }
    expect(lookupGazetteer('嵩山')?.geoPrecision).toBe('region');
    expect(lookupGazetteer('香港')?.geoPrecision).toBe('city');
    expect(lookupGazetteer('未知秘境海角')).toBeNull();
    expect(lookupGazetteer('')).toBeNull();
  });

  it('maintains exact round-trip spherical vector math across hemispheres and antimeridian', () => {
    const samples = [
      { lat: 22.3193, lng: 114.1694 }, // Hong Kong
      { lat: 34.4836, lng: 113.0367 }, // Songshan
      { lat: 38.9072, lng: -77.0369 }, // Washington DC
      { lat: -33.8688, lng: 151.2093 }, // Sydney
      { lat: 35.6762, lng: 139.6503 }, // Tokyo
      { lat: 0, lng: 0 },
      { lat: 15, lng: -179.5 },
    ];
    for (const s of samples) {
      const [x, y, z] = latLngToUnitVector(s.lat, s.lng);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
      const back = unitVectorToLatLng(x, y, z);
      expect(back.lat).toBeCloseTo(s.lat, 4);
      expect(back.lng).toBeCloseTo(s.lng, 4);
    }

    // Distance sanity checks
    expect(haversineDistanceKm(22.3193, 114.1694, 22.5431, 114.0579)).toBeCloseTo(27.4, 0);
    expect(haversineDistanceKm(22.3193, 114.1694, 22.1987, 113.5439)).toBeCloseTo(65.7, 0);
    expect(haversineDistanceKm(22.3193, 114.1694, 34.4836, 113.0367)).toBeGreaterThan(1300);
  });

  it('preserves coordinate provenance honesty and separates unlocated memories', () => {
    const events: MemoryEventDTO[] = [
      makeEvent('ev-hk', '香港', { id: 'loc-hk', name: '香港' }, 7, '2026-07-16'),
      makeEvent('ev-sz', '深圳', { id: 'loc-sz', name: '深圳' }, 4, '2026-07-17'),
      makeEvent('ev-mo', '澳门', { id: 'loc-mo', name: '澳门' }, 9, '2026-07-19'),
      makeEvent('ev-gz', '广州', { id: 'loc-gz', name: '广州' }, 3, '2026-07-21'),
      makeEvent('ev-ss', '嵩山', { id: 'loc-ss', name: '嵩山' }, 8, '2026-09-28'),
      makeEvent(
        'ev-manual',
        '海边小屋',
        {
          id: 'loc-manual',
          name: '海边小屋',
          lat: 24.5,
          lng: 118.1,
          coordSource: 'manual_confirmed',
          geoPrecision: 'exact',
        },
        2,
      ),
      makeEvent('ev-unknown-name', '未知名角落', { id: 'loc-unk', name: '未知名角落' }, 2),
      makeEvent('ev-no-place', '随拍日常', null, 5),
    ];

    const overview = buildPlacesOverview(events);

    expect(overview.stats.totalEvents).toBe(8);
    expect(overview.stats.locatedEventsCount).toBe(6);
    expect(overview.stats.unlocatedEventsCount).toBe(2);
    expect(overview.stats.locatedEventsCount + overview.stats.unlocatedEventsCount).toBe(
      overview.stats.totalEvents,
    );
    expect(overview.stats.locatedPlacesCount).toBe(6);
    expect(overview.unlocated.events.map((e) => e.id).sort()).toEqual([
      'ev-no-place',
      'ev-unknown-name',
    ]);

    const hk = overview.locations.find((l) => l.id === 'loc-hk')!;
    expect(hk.coordSource).toBe('reference_gazetteer');
    expect(hk.geoPrecision).toBe('city');
    expect(formatCoordProvenanceLabel(hk.coordSource, hk.geoPrecision)).toBe('城市参考坐标');

    const ss = overview.locations.find((l) => l.id === 'loc-ss')!;
    expect(ss.coordSource).toBe('reference_gazetteer');
    expect(ss.geoPrecision).toBe('region');
    expect(formatCoordProvenanceLabel(ss.coordSource, ss.geoPrecision)).toBe('区域参考坐标');

    const manual = overview.locations.find((l) => l.id === 'loc-manual')!;
    expect(manual.coordSource).toBe('manual_confirmed');
    expect(formatCoordProvenanceLabel(manual.coordSource, manual.geoPrecision)).toBe('手动确认坐标');

    const resolvedUnknown = resolvePlaceGeo({ id: 'loc-unk', name: '未知名角落' });
    expect(resolvedUnknown?.coordSource).toBe('unknown');
    expect(resolvedUnknown?.lat).toBeUndefined();
  });

  it('clusters nearby Greater Bay Area cities at Globe scale and expands them at Region/City scale', () => {
    const events: MemoryEventDTO[] = [
      makeEvent('ev-hk', '香港', { id: 'loc-hk', name: '香港' }, 7),
      makeEvent('ev-sz', '深圳', { id: 'loc-sz', name: '深圳' }, 4),
      makeEvent('ev-mo', '澳门', { id: 'loc-mo', name: '澳门' }, 9),
      makeEvent('ev-gz', '广州', { id: 'loc-gz', name: '广州' }, 3),
      makeEvent('ev-ss', '嵩山', { id: 'loc-ss', name: '嵩山' }, 8),
    ];
    const overview = buildPlacesOverview(events);

    // At Globe distance (3.15), HK/SZ/MO/GZ cluster into 1 regional group, Songshan stays separate
    const globeClusters = clusterLocationsForDistance(overview.locations, 3.15);
    expect(globeClusters).toHaveLength(2);
    const gba = globeClusters.find((c) => c.kind === 'cluster')!;
    expect(gba).toBeDefined();
    expect(gba.label).toBe('粤港澳');
    expect(gba.locations).toHaveLength(4);
    expect(gba.photoCount).toBe(23);

    // Expanding cluster computes a close-enough distance that separates all 4 cities
    const expandDist = computeClusterExpandDistance(gba);
    expect(expandDist).toBeLessThan(2.0);
    const expanded = clusterLocationsForDistance(overview.locations, expandDist);
    expect(expanded.every((c) => c.kind === 'location')).toBe(true);
    expect(expanded).toHaveLength(5);

    // Initial globe camera naturally centers over real footprint in East Asia
    const initCam = computeInitialGlobeCamera(overview.locations);
    expect(initCam.lat).toBeGreaterThan(22);
    expect(initCam.lat).toBeLessThan(30);
    expect(initCam.lng).toBeGreaterThan(112);
    expect(initCam.lng).toBeLessThan(116);
  });
});
