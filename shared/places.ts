import { lookupGazetteer } from './gazetteer';
import { eventSortDate } from './format';
import type {
  CoordSource,
  FocalPoint,
  GeoPrecision,
  MediaAssetDTO,
  MemoryEventDTO,
  PlaceDTO,
  PlaceLocationSummaryDTO,
  PlacesOverviewDTO,
} from './types';

export type SpatialScale = 'globe' | 'region' | 'city';

export interface SpatialMarkerCluster {
  id: string;
  kind: 'cluster' | 'location';
  label: string;
  subLabel: string;
  lat: number;
  lng: number;
  locationIds: string[];
  locations: PlaceLocationSummaryDTO[];
  eventCount: number;
  photoCount: number;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  primaryLocation: PlaceLocationSummaryDTO;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371;
const DEFAULT_FOCAL: FocalPoint = { x: 0.5, y: 0.5 };

export function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Resolve honest coordinate precision & provenance for any PlaceDTO.
 * If stored DB coordinates exist, preserves them; otherwise attempts offline
 * gazetteer reference resolution. Never fabricates coordinates for unknown places.
 */
export function resolvePlaceGeo(place: PlaceDTO | null | undefined): PlaceDTO | null {
  if (!place) return null;

  const hasCoords = isValidCoord(place.lat, place.lng);
  const gaz = lookupGazetteer(place.name, place.region);

  if (hasCoords) {
    const coordSource: CoordSource =
      place.coordSource && place.coordSource !== 'unknown'
        ? place.coordSource
        : gaz
          ? 'reference_gazetteer'
          : 'manual_confirmed';
    const geoPrecision: GeoPrecision =
      place.geoPrecision && place.geoPrecision !== 'unknown'
        ? place.geoPrecision
        : gaz?.geoPrecision ?? 'city';

    return {
      ...place,
      countryCode: place.countryCode ?? gaz?.countryCode,
      countryName: place.countryName ?? gaz?.countryName,
      province: place.province ?? gaz?.province,
      city: place.city ?? gaz?.city,
      region: place.region ?? gaz?.region,
      geoPrecision,
      coordSource,
    };
  }

  if (gaz) {
    return {
      ...place,
      region: place.region ?? gaz.region,
      countryCode: place.countryCode ?? gaz.countryCode,
      countryName: place.countryName ?? gaz.countryName,
      province: place.province ?? gaz.province,
      city: place.city ?? gaz.city,
      lat: gaz.lat,
      lng: gaz.lng,
      geoPrecision: gaz.geoPrecision,
      coordSource: 'reference_gazetteer',
    };
  }

  return {
    ...place,
    geoPrecision: 'unknown',
    coordSource: 'unknown',
  };
}

export function formatCoordProvenanceLabel(
  coordSource?: CoordSource,
  geoPrecision?: GeoPrecision,
): string {
  if (coordSource === 'photo_gps') return '照片 GPS 坐标';
  if (coordSource === 'manual_confirmed') return '手动确认坐标';
  if (coordSource === 'reference_gazetteer') {
    if (geoPrecision === 'region') return '区域参考坐标';
    if (geoPrecision === 'country') return '国家参考坐标';
    return '城市参考坐标';
  }
  return '位置坐标待补充';
}

export function formatLatLngShort(lat: number, lng: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${ns} · ${Math.abs(lng).toFixed(2)}°${ew}`;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLng = (lng2 - lng1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function angularDistanceDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  return (haversineDistanceKm(lat1, lng1, lat2, lng2) / EARTH_RADIUS_KM) * RAD2DEG;
}

/**
 * Convert geographic (lat, lng) in degrees to a 3D unit vector on the globe sphere.
 * Convention matching Three.js SphereGeometry equirectangular UV mapping:
 *   phi = (90 - lat) * DEG2RAD
 *   theta = (lng + 180) * DEG2RAD
 *   x = -sin(phi) * cos(theta)
 *   y =  cos(phi)
 *   z =  sin(phi) * sin(theta)
 */
export function latLngToUnitVector(lat: number, lng: number): [number, number, number] {
  const phi = (90 - lat) * DEG2RAD;
  const theta = (lng + 180) * DEG2RAD;
  const sinPhi = Math.sin(phi);
  return [-sinPhi * Math.cos(theta), Math.cos(phi), sinPhi * Math.sin(theta)];
}

export function unitVectorToLatLng(x: number, y: number, z: number): { lat: number; lng: number } {
  const len = Math.hypot(x, y, z) || 1;
  const nx = x / len;
  const ny = Math.max(-1, Math.min(1, y / len));
  const nz = z / len;
  const lat = 90 - Math.acos(ny) * RAD2DEG;
  // Recover theta in [0, 2*PI] matching x = -sinPhi*cos(theta), z = sinPhi*sin(theta)
  const theta = Math.atan2(nz, -nx);
  let lng = theta * RAD2DEG - 180;
  if (lng < -180) lng += 360;
  if (lng > 180) lng -= 360;
  return { lat, lng };
}

function scorePlaceCover(asset: MediaAssetDTO): number {
  let score = 0;
  const ar = asset.aspectRatio || asset.width / Math.max(1, asset.height);
  if (ar >= 1.3 && ar <= 1.85) score += 100;
  else if (ar >= 1.15 && ar < 2.1) score += 88;
  else if (ar >= 0.85 && ar < 1.15) score += 48;
  else if (ar >= 2.1) score += 42;
  else if (ar >= 0.5) score += 12;
  else score -= 20;

  if (asset.width >= 3200) score += 24;
  else if (asset.width >= 1920) score += 20;
  else if (asset.width >= 1400) score += 12;
  else if (asset.width >= 960) score += 4;
  else score -= 18;

  return score;
}

function pickRepresentativeEvent(events: MemoryEventDTO[]): MemoryEventDTO | null {
  const withCover = events.filter((e) => e.cover !== null);
  if (withCover.length === 0) return events[0] ?? null;
  let best = withCover[0];
  let bestScore = scorePlaceCover(best.cover!) + (best.featured ? 6 : 0) + Math.min(best.mediaCount, 20) * 0.2;
  for (let i = 1; i < withCover.length; i++) {
    const c = withCover[i];
    const s = scorePlaceCover(c.cover!) + (c.featured ? 6 : 0) + Math.min(c.mediaCount, 20) * 0.2;
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
}

function uniquePhotoCount(events: MemoryEventDTO[]): number {
  const ids = new Set<string>();
  let fallbackSum = 0;
  for (const ev of events) {
    if (ev.mediaIds.length > 0) {
      for (const id of ev.mediaIds) ids.add(id);
    } else {
      fallbackSum += ev.mediaCount;
    }
  }
  return ids.size + fallbackSum;
}

function sortEventsNewestFirst(events: MemoryEventDTO[]): MemoryEventDTO[] {
  return [...events].sort((a, b) => {
    const da = eventSortDate(a.date);
    const db = eventSortDate(b.date);
    if (da === db) return b.mediaCount - a.mediaCount || a.title.localeCompare(b.title, 'zh-CN');
    if (da === null) return 1;
    if (db === null) return -1;
    return db.localeCompare(da);
  });
}

function computeDateSpan(events: MemoryEventDTO[]): [string, string] | null {
  const dates: string[] = [];
  for (const ev of events) {
    if (ev.date.precision === 'unknown') continue;
    dates.push(ev.date.start);
    if (ev.date.end) dates.push(ev.date.end);
  }
  if (dates.length === 0) return null;
  dates.sort();
  return [dates[0], dates[dates.length - 1]];
}

/**
 * Aggregate visible MemoryEventDTOs into Spatial Discovery locations + unlocated bucket.
 *
 * Invariants:
 * - Every visible memory is counted EXACTLY ONCE: either in one located `PlaceLocationSummaryDTO`
 *   (keyed by stable `place.id`) or in `unlocated`.
 * - `stats.locatedEventsCount + stats.unlocatedEventsCount === stats.totalEvents`.
 * - Never fabricates coordinates, routes, or visit sequences.
 */
export function buildPlacesOverview(allVisibleEvents: MemoryEventDTO[]): PlacesOverviewDTO {
  const byPlaceId = new Map<string, { place: PlaceDTO; events: MemoryEventDTO[] }>();
  const unlocatedEvents: MemoryEventDTO[] = [];

  for (const ev of allVisibleEvents) {
    const resolved = resolvePlaceGeo(ev.place);
    if (
      !resolved ||
      !isValidCoord(resolved.lat, resolved.lng) ||
      resolved.coordSource === 'unknown'
    ) {
      unlocatedEvents.push({ ...ev, place: resolved });
      continue;
    }

    const enrichedEv: MemoryEventDTO = { ...ev, place: resolved };
    const existing = byPlaceId.get(resolved.id);
    if (existing) {
      existing.events.push(enrichedEv);
    } else {
      byPlaceId.set(resolved.id, { place: resolved, events: [enrichedEv] });
    }
  }

  const locations: PlaceLocationSummaryDTO[] = [];
  const countries = new Set<string>();
  const regions = new Set<string>();

  for (const { place, events } of byPlaceId.values()) {
    const sorted = sortEventsNewestFirst(events);
    const rep = pickRepresentativeEvent(sorted);
    const geoPrecision: Exclude<GeoPrecision, 'unknown'> =
      place.geoPrecision && place.geoPrecision !== 'unknown' ? place.geoPrecision : 'city';
    const coordSource: Exclude<CoordSource, 'unknown'> =
      place.coordSource && place.coordSource !== 'unknown'
        ? place.coordSource
        : 'reference_gazetteer';

    if (place.countryCode || place.countryName) {
      countries.add(place.countryCode ?? place.countryName ?? '');
    }
    if (place.province || place.region || place.name) {
      regions.add(place.province ?? place.region ?? place.name);
    }

    locations.push({
      id: place.id,
      name: place.name,
      region: place.region,
      countryCode: place.countryCode,
      countryName: place.countryName,
      province: place.province,
      city: place.city,
      lat: place.lat!,
      lng: place.lng!,
      geoPrecision,
      coordSource,
      eventCount: sorted.length,
      photoCount: uniquePhotoCount(sorted),
      dateSpan: computeDateSpan(sorted),
      cover: rep?.cover ?? null,
      coverFocal: rep?.coverFocal ?? DEFAULT_FOCAL,
      coverMobileFocal: rep?.coverMobileFocal ?? null,
      coverEventId: rep?.id ?? null,
      eventIds: sorted.map((e) => e.id),
      events: sorted,
    });
  }

  // Deterministic order: most photos first, then most events, then latest date, then name
  locations.sort((a, b) => {
    if (b.photoCount !== a.photoCount) return b.photoCount - a.photoCount;
    if (b.eventCount !== a.eventCount) return b.eventCount - a.eventCount;
    const da = a.dateSpan?.[1] ?? '';
    const db = b.dateSpan?.[1] ?? '';
    if (da !== db) return db.localeCompare(da);
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  const sortedUnlocated = sortEventsNewestFirst(unlocatedEvents);
  const locatedEventsCount = allVisibleEvents.length - sortedUnlocated.length;

  return {
    locations,
    unlocated: {
      eventCount: sortedUnlocated.length,
      photoCount: uniquePhotoCount(sortedUnlocated),
      events: sortedUnlocated,
    },
    stats: {
      locatedPlacesCount: locations.length,
      locatedEventsCount,
      unlocatedEventsCount: sortedUnlocated.length,
      totalEvents: allVisibleEvents.length,
      totalPhotos: uniquePhotoCount(allVisibleEvents),
      countryCount: countries.size,
      regionCount: regions.size,
    },
  };
}

/**
 * Determine the progressive clustering angular threshold (in degrees) for a given camera distance.
 * Globe radius = 1.0:
 * - Globe scale (distance >= 2.75): merge places within ~3.2° (~355 km) into regional clusters
 * - Region scale (1.80 <= distance < 2.75): progressively shrink threshold so nearby cities expand
 * - City scale (distance < 1.80): threshold = 0 (all individual locations separated)
 */
export function clusterThresholdDegForDistance(cameraDistance: number): number {
  if (cameraDistance < 1.82) return 0;
  if (cameraDistance < 2.15) return 0.14; // < ~15km only (HK & SZ at ~27km are already separated!)
  if (cameraDistance < 2.55) return 0.45; // < ~50km (GZ & Macau separated, HK+SZ may still pair)
  if (cameraDistance < 2.85) return 1.5;  // < ~165km
  return 3.4;                             // Globe overview: ~380km macro-region grouping
}

export function scaleFromCameraDistance(cameraDistance: number): SpatialScale {
  if (cameraDistance >= 2.65) return 'globe';
  if (cameraDistance >= 1.82) return 'region';
  return 'city';
}

export function cameraDistanceForScale(scale: SpatialScale): number {
  if (scale === 'globe') return 3.15;
  if (scale === 'region') return 1.98;
  return 1.52;
}

function buildClusterLabel(members: PlaceLocationSummaryDTO[]): { label: string; subLabel: string } {
  if (members.length === 1) {
    const m = members[0];
    return {
      label: m.name,
      subLabel: `${m.eventCount} 组记忆 · ${m.photoCount} 张`,
    };
  }

  // Check if all members share a known macroRegion in our gazetteer
  const macroNames = new Set<string>();
  for (const m of members) {
    const g = lookupGazetteer(m.name, m.region);
    if (g?.macroRegion) macroNames.add(g.macroRegion);
  }

  if (macroNames.size === 1) {
    const [macro] = [...macroNames];
    return {
      label: `${macro}`,
      subLabel: `${members.length} 处地点 · ${members.reduce((s, x) => s + x.eventCount, 0)} 组记忆`,
    };
  }

  // Fallback: shared province or first two city names
  const provinces = new Set(members.map((m) => m.province).filter(Boolean));
  if (provinces.size === 1) {
    const [prov] = [...provinces];
    return {
      label: `${prov}`,
      subLabel: `${members.length} 处地点`,
    };
  }

  const head = members.slice(0, 2).map((m) => m.name).join(' · ');
  return {
    label: members.length > 2 ? `${head} 等` : head,
    subLabel: `${members.length} 处地点`,
  };
}

/**
 * Deterministic spherical agglomerative clustering for progressive Globe -> Region -> City reveal.
 * Preserves exact 3D spherical centroid using unit-vector averaging so clusters stay locked to the globe.
 */
export function clusterLocationsForDistance(
  locations: PlaceLocationSummaryDTO[],
  cameraDistance: number,
): SpatialMarkerCluster[] {
  if (locations.length === 0) return [];
  const thresholdDeg = clusterThresholdDegForDistance(cameraDistance);

  if (thresholdDeg <= 0) {
    return locations.map((loc) => ({
      id: loc.id,
      kind: 'location',
      label: loc.name,
      subLabel: `${loc.eventCount} 组记忆 · ${loc.photoCount} 张`,
      lat: loc.lat,
      lng: loc.lng,
      locationIds: [loc.id],
      locations: [loc],
      eventCount: loc.eventCount,
      photoCount: loc.photoCount,
      cover: loc.cover,
      coverFocal: loc.coverFocal,
      primaryLocation: loc,
    }));
  }

  const visited = new Set<string>();
  const clusters: SpatialMarkerCluster[] = [];

  for (const seed of locations) {
    if (visited.has(seed.id)) continue;
    const group: PlaceLocationSummaryDTO[] = [seed];
    visited.add(seed.id);

    // Connected-component clustering within thresholdDeg
    let cursor = 0;
    while (cursor < group.length) {
      const cur = group[cursor++];
      for (const cand of locations) {
        if (visited.has(cand.id)) continue;
        if (angularDistanceDeg(cur.lat, cur.lng, cand.lat, cand.lng) <= thresholdDeg) {
          visited.add(cand.id);
          group.push(cand);
        }
      }
    }

    if (group.length === 1) {
      const loc = group[0];
      clusters.push({
        id: loc.id,
        kind: 'location',
        label: loc.name,
        subLabel: `${loc.eventCount} 组记忆 · ${loc.photoCount} 张`,
        lat: loc.lat,
        lng: loc.lng,
        locationIds: [loc.id],
        locations: [loc],
        eventCount: loc.eventCount,
        photoCount: loc.photoCount,
        cover: loc.cover,
        coverFocal: loc.coverFocal,
        primaryLocation: loc,
      });
      continue;
    }

    // Spherical centroid via normalized unit vector sum
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const m of group) {
      const [vx, vy, vz] = latLngToUnitVector(m.lat, m.lng);
      sx += vx;
      sy += vy;
      sz += vz;
    }
    const centroid = unitVectorToLatLng(sx, sy, sz);
    const primary = group[0]; // Already sorted by photoCount desc
    const { label, subLabel } = buildClusterLabel(group);
    const sortedIds = group.map((g) => g.id).sort();

    clusters.push({
      id: `cluster:${sortedIds.join('+')}`,
      kind: 'cluster',
      label,
      subLabel,
      lat: centroid.lat,
      lng: centroid.lng,
      locationIds: group.map((g) => g.id),
      locations: group,
      eventCount: group.reduce((sum, m) => sum + m.eventCount, 0),
      photoCount: group.reduce((sum, m) => sum + m.photoCount, 0),
      cover: primary.cover,
      coverFocal: primary.coverFocal,
      primaryLocation: primary,
    });
  }

  return clusters;
}

/**
 * Compute natural initial camera target (lat, lng, distance) reflecting the actual
 * geographic distribution of the user's memories rather than hardcoding a single region.
 */
export function computeInitialGlobeCamera(
  locations: PlaceLocationSummaryDTO[],
): { lat: number; lng: number; distance: number } {
  if (locations.length === 0) {
    return { lat: 26, lng: 112, distance: 3.15 };
  }
  if (locations.length === 1) {
    return { lat: locations[0].lat, lng: locations[0].lng, distance: 2.85 };
  }

  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const loc of locations) {
    const [vx, vy, vz] = latLngToUnitVector(loc.lat, loc.lng);
    sx += vx;
    sy += vy;
    sz += vz;
  }

  const mag = Math.hypot(sx, sy, sz);
  // Antipodal distribution fallback: focus primary location at global distance
  if (mag < 0.05) {
    return { lat: locations[0].lat, lng: locations[0].lng, distance: 3.35 };
  }

  const center = unitVectorToLatLng(sx, sy, sz);
  let maxSpreadDeg = 0;
  for (const loc of locations) {
    const d = angularDistanceDeg(center.lat, center.lng, loc.lat, loc.lng);
    if (d > maxSpreadDeg) maxSpreadDeg = d;
  }

  // Distance scales naturally from 3.22 (single region) to 3.65 (transcontinental)
  // so the complete glowing Earth silhouette floats comfortably above the memory ribbon.
  const distance = Math.max(3.22, Math.min(3.65, 3.16 + maxSpreadDeg * 0.012));
  return {
    lat: Math.max(-68, Math.min(68, center.lat)),
    lng: center.lng,
    distance: +distance.toFixed(3),
  };
}

/**
 * Compute optimal region-zoom distance for expanding a cluster so all its members fit cleanly.
 */
export function computeClusterExpandDistance(cluster: SpatialMarkerCluster): number {
  if (cluster.locations.length <= 1) return cameraDistanceForScale('city');
  let maxSpread = 0;
  for (const m of cluster.locations) {
    const d = angularDistanceDeg(cluster.lat, cluster.lng, m.lat, m.lng);
    if (d > maxSpread) maxSpread = d;
  }
  // Ensure the expanded distance drops strictly below the separation threshold for nearby cities
  const target = Math.max(1.58, Math.min(2.12, 1.56 + maxSpread * 0.36));
  return +target.toFixed(3);
}
