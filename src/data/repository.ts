import generated from './media.generated.json';
import { EVENT_PRESENTATION, EVENT_TYPE_LABEL, HOME_RECENT_ORDER, HOME_SCENES, SAMPLE_EVENTS } from './events';
import type { EventType, MediaAsset, MemoryEvent, Place } from './types';

/**
 * Single data-access layer. Pages never import events/media files directly.
 */

interface GeneratedMedia {
  id: string;
  width: number;
  height: number;
  variants: { w: number; h: number; src: string }[];
  thumb: string;
  ambientSrc: string;
  lqip: string;
  ambient: number[];
  glow: number[];
  topLuma: number;
  credit: { author: string; license: string; licenseUrl?: string; sourceUrl: string; title?: string };
}

const GEN = (generated as unknown as { media: Record<string, GeneratedMedia>; globe: GlobeAsset | null });

export interface GlobeAsset {
  src: Record<string, string>;
  credit: { author: string; license: string; sourceUrl: string; title?: string };
}

const events: MemoryEvent[] = SAMPLE_EVENTS.map((e) => ({
  ...e,
  // Only keep media that actually exist in the generated manifest.
  mediaIds: e.mediaIds.filter((id) => GEN.media[id]),
})).filter((e) => e.mediaIds.length > 0);

const eventById = new Map(events.map((e) => [e.id, e]));

const media = new Map<string, MediaAsset>();
for (const e of events) {
  const pres = EVENT_PRESENTATION[e.id];
  e.mediaIds.forEach((id, i) => {
    const g = GEN.media[id];
    const placeOverride = pres?.mediaPlaces?.[i];
    media.set(id, {
      id,
      eventId: e.id,
      kind: 'photo',
      width: g.width,
      height: g.height,
      variants: g.variants,
      thumb: g.thumb,
      ambientSrc: g.ambientSrc,
      lqip: g.lqip,
      ambient: g.ambient as [number, number, number],
      glow: g.glow as [number, number, number],
      topLuma: g.topLuma,
      takenAt: null, // sample material: capture time intentionally unknown
      place: placeOverride === null ? undefined : placeOverride ?? e.place,
      caption: pres?.captions[i] ?? '',
      credit: { author: g.credit.author, license: g.credit.license, sourceUrl: g.credit.sourceUrl },
      source: e.source,
    });
  });
}

export const getEvents = (): MemoryEvent[] => events;
export const getEvent = (id: string | undefined): MemoryEvent | undefined => (id ? eventById.get(id) : undefined);
export const getMedia = (id: string): MediaAsset | undefined => media.get(id);
export const getEventMedia = (eventId: string): MediaAsset[] =>
  (eventById.get(eventId)?.mediaIds ?? []).map((id) => media.get(id)!).filter(Boolean);
export const getCover = (e: MemoryEvent): MediaAsset => media.get(e.coverId)!;
export const getFocal = (eventId: string): string => EVENT_PRESENTATION[eventId]?.focal ?? '50% 50%';
export const getGlobe = (): GlobeAsset | null => GEN.globe;
export const getAllMedia = (): MediaAsset[] => [...media.values()];

export const getHomeRecent = (): MemoryEvent[] =>
  HOME_RECENT_ORDER.map((id) => eventById.get(id)).filter((e): e is MemoryEvent => !!e);
export const getHomeScenes = (): MemoryEvent[] =>
  HOME_SCENES.map((id) => eventById.get(id)).filter((e): e is MemoryEvent => !!e);

/* ---------------------------------------------------------------- querying */

export type SortKey = 'newest' | 'oldest' | 'most';
export const SORT_LABEL: Record<SortKey, string> = { newest: '最新排序', oldest: '最早排序', most: '照片最多' };

export interface EventQuery {
  type?: EventType | 'all';
  /** A year (e.g. "2026"), "unknown", or "all". */
  year?: string;
  place?: string;
  sort?: SortKey;
}

/** Most recent known day of an event, used for sorting. `null` when unknown. */
export const eventSortDate = (e: MemoryEvent): string | null =>
  e.date.precision === 'unknown' ? null : e.date.end ?? e.date.start;

export const eventYear = (e: MemoryEvent): string | null =>
  e.date.precision === 'unknown' ? null : e.date.start.slice(0, 4);

export function queryEvents(q: EventQuery, source: MemoryEvent[] = events): MemoryEvent[] {
  const { type = 'all', year = 'all', place = 'all', sort = 'newest' } = q;
  const list = source.filter((e) => {
    if (type !== 'all' && e.type !== type) return false;
    if (year !== 'all') {
      const y = eventYear(e);
      if (year === 'unknown' ? y !== null : y !== year) return false;
    }
    if (place !== 'all') {
      if (place === 'unknown' ? !!e.place : e.place?.id !== place) return false;
    }
    return true;
  });
  const byDate = (a: MemoryEvent, b: MemoryEvent) => {
    const da = eventSortDate(a);
    const db = eventSortDate(b);
    if (da === db) return 0;
    if (da === null) return 1; // unknown dates always last
    if (db === null) return -1;
    return sort === 'oldest' ? da.localeCompare(db) : db.localeCompare(da);
  };
  return [...list].sort((a, b) =>
    sort === 'most' ? b.mediaIds.length - a.mediaIds.length || byDate(a, b) : byDate(a, b),
  );
}

export interface FilterOption {
  value: string;
  label: string;
}

export function filterOptions(source: MemoryEvent[] = events) {
  const types = [...new Set(source.map((e) => e.type))];
  const years = [...new Set(source.map(eventYear).filter((y): y is string => !!y))].sort().reverse();
  const hasUnknownYear = source.some((e) => eventYear(e) === null);
  const places = new Map<string, Place>();
  source.forEach((e) => e.place && places.set(e.place.id, e.place));
  const hasUnknownPlace = source.some((e) => !e.place);
  return {
    type: [{ value: 'all', label: '全部类型' }, ...types.map((t) => ({ value: t, label: EVENT_TYPE_LABEL[t] }))],
    year: [
      { value: 'all', label: '全部时间' },
      ...years.map((y) => ({ value: y, label: `${y} 年` })),
      ...(hasUnknownYear ? [{ value: 'unknown', label: '日期未知' }] : []),
    ],
    place: [
      { value: 'all', label: '全部地点' },
      ...[...places.values()].map((p) => ({ value: p.id, label: p.name })),
      ...(hasUnknownPlace ? [{ value: 'unknown', label: '地点未记录' }] : []),
    ],
    sort: (Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ value: k, label: SORT_LABEL[k] })),
  } satisfies Record<string, FilterOption[]>;
}

/* ------------------------------------------------------------- formatting */

const md = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}月${d}日`;
};

/** Compact date for cards: “6月6日 – 6月14日”, “2026年4月”, “最近更新”, “日期未知”. */
export function formatEventDateShort(e: MemoryEvent): string {
  const d = e.date;
  if (d.precision === 'unknown') return '日期未知';
  if (d.ongoing) return '最近更新';
  if (d.precision === 'year') return `${d.start.slice(0, 4)}年`;
  if (d.precision === 'month') return `${d.start.slice(0, 4)}年${Number(d.start.slice(5, 7))}月`;
  return d.end && d.end !== d.start ? `${md(d.start)} – ${md(d.end)}` : md(d.start);
}

/** Full date for detail pages: “2026年6月6日 – 6月14日”. */
export function formatEventDateLong(e: MemoryEvent): string {
  const d = e.date;
  if (d.precision === 'unknown') return '日期未知';
  const y = d.start.slice(0, 4);
  if (d.precision === 'year') return `${y}年`;
  if (d.precision === 'month') return `${y}年${Number(d.start.slice(5, 7))}月`;
  const start = `${y}年${md(d.start)}`;
  if (d.ongoing) return `${start}起 · 持续更新至 ${md(d.end ?? d.start)}`;
  if (!d.end || d.end === d.start) return start;
  return d.end.slice(0, 4) === y ? `${start} – ${md(d.end)}` : `${start} – ${d.end.slice(0, 4)}年${md(d.end)}`;
}

export const photoCountLabel = (e: MemoryEvent) => `${e.mediaIds.length} 张`;
export const typeLabel = (t: EventType) => EVENT_TYPE_LABEL[t];
