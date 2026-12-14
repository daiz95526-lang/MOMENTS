/**
 * Content model — Phase 06 local data layer.
 * Every page reads events and media through `repository.ts`; no page keeps its own copy.
 */

export type DatePrecision = 'day' | 'month' | 'year' | 'unknown';

/** A calendar date as ISO `YYYY-MM-DD` (month/year precision still use a full ISO date). */
export interface KnownDate {
  start: string;
  end?: string;
  precision: Exclude<DatePrecision, 'unknown'>;
  /** Event still collecting photos (e.g. a daily album) — shown as “最近更新”. */
  ongoing?: boolean;
}
export interface UnknownDate {
  precision: 'unknown';
}
export type EventDate = KnownDate | UnknownDate;

export type EventType = 'travel' | 'city' | 'nature' | 'daily' | 'campus';

export interface Place {
  id: string;
  name: string;        // 香港
  region?: string;     // 中国香港
  lat?: number;
  lng?: number;
}

export type Visibility = 'private' | 'shared' | 'public';

export interface MemoryEvent {
  id: string;
  title: string;
  /** Short label for compact surfaces (archive grid / carousel), e.g. “香港”. */
  shortTitle: string;
  type: EventType;
  date: EventDate;
  place?: Place;
  summary: string;
  tags: string[];
  coverId: string;
  mediaIds: string[];
  featured: boolean;
  visibility: Visibility;
  /** Sample content is clearly separated from the owner's real archive. */
  source: 'sample' | 'archive';
}

export interface MediaCredit {
  author: string;
  license: string;
  sourceUrl: string;
}

export interface MediaVariant {
  w: number;
  h: number;
  src: string;
}

export interface MediaAsset {
  id: string;
  eventId: string;
  kind: 'photo';
  width: number;
  height: number;
  /** Ordered small → large. The last entry is the archived original. */
  variants: MediaVariant[];
  thumb: string;
  /** Tiny blurred image for placeholders and ambient light. */
  ambientSrc: string;
  lqip: string;
  /** Dominant low-saturation ambient color [r, g, b]. */
  ambient: [number, number, number];
  /** Warm/bright highlight sampled from the photograph [r, g, b]. */
  glow: [number, number, number];
  /** Mean luminance (0–1) of the top band — used to adapt nav legibility. */
  topLuma: number;
  /** Capture date only when actually known. Import time is never used here. */
  takenAt: string | null;
  place?: Place;
  caption: string;
  credit: MediaCredit;
  source: 'sample' | 'archive';
}
