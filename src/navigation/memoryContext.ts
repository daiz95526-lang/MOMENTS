import { resolveEventTemporalAnchor } from '../../shared/timeline';
import type {
  GalleryFrameFilter,
  GallerySublens,
  GalleryWarmth,
  MemoryEventDTO,
} from '../../shared/types';
import type { TimelineScale, TimelineScope } from '../state/navStore';

export interface ExploreLinkParams {
  sublens?: GallerySublens;
  tag?: string;
  warmth?: GalleryWarmth | 'all';
  frame?: GalleryFrameFilter;
  assetId?: string;
}

export interface TimelineLinkParams {
  scale?: TimelineScale;
  scope?: TimelineScope;
  year?: number | null;
  month?: number | 'year-only' | null;
  eventId?: string;
  lifeStage?: string;
  milestoneOnly?: boolean;
}

export interface PlacesLinkParams {
  locationId?: string;
  eventId?: string;
}

export interface StudioLinkParams {
  section?: 'library' | 'memories' | 'tags' | 'home' | 'gallery' | 'cinema' | 'audio' | 'life';
  assetId?: string;
  memorySlugOrId?: string;
  action?: 'import';
}

/**
 * Returns true only when a memory event has a real location record (never fabricated).
 */
export function hasRealPlace(
  ev: Pick<MemoryEventDTO, 'place'> | null | undefined,
): ev is { place: NonNullable<MemoryEventDTO['place']> } {
  return Boolean(ev?.place && ev.place.id && ev.place.name);
}

/**
 * Build canonical Explore deep-link URL preserving sublens, filters, and photo anchor.
 */
export function buildExploreUrl(params: ExploreLinkParams = {}): string {
  const qs = new URLSearchParams();
  if (params.sublens) qs.set('sublens', params.sublens);
  if (params.tag && params.tag !== 'all') qs.set('tag', params.tag);
  if (params.warmth && params.warmth !== 'all') qs.set('warmth', params.warmth);
  if (params.frame && params.frame !== 'all') qs.set('frame', params.frame);
  if (params.assetId) qs.set('asset', params.assetId);
  const str = qs.toString();
  return str ? `/explore?${str}` : '/explore';
}

/**
 * Build canonical Timeline deep-link URL preserving scale, scope, real year/month,
 * event anchor, life stage, or milestone filter.
 */
export function buildTimelineUrl(params: TimelineLinkParams = {}): string {
  const qs = new URLSearchParams();
  if (params.scope === 'undated') {
    qs.set('scope', 'undated');
  } else {
    if (params.scale) qs.set('scale', params.scale);
    if (typeof params.year === 'number' && Number.isInteger(params.year)) {
      qs.set('year', String(params.year));
    }
    if (params.month === 'year-only') {
      qs.set('month', 'year-only');
    } else if (typeof params.month === 'number' && params.month >= 1 && params.month <= 12) {
      qs.set('month', String(params.month));
    }
  }
  if (params.eventId) qs.set('event', params.eventId);
  if (params.lifeStage && params.lifeStage !== 'all') qs.set('lifeStage', params.lifeStage);
  if (params.milestoneOnly) qs.set('milestone', '1');
  const str = qs.toString();
  return str ? `/timeline?${str}` : '/timeline';
}

/**
 * Derive an exact Timeline URL for any memory event from its real temporal anchor
 * without inventing dates for undated or partial-precision memories.
 */
export function buildTimelineUrlForEvent(
  ev: Pick<MemoryEventDTO, 'id' | 'date'>,
): string {
  const anchor = resolveEventTemporalAnchor(ev.date);
  if (anchor.kind === 'undated' || anchor.year === null) {
    return buildTimelineUrl({ scope: 'undated', eventId: ev.id });
  }
  if (anchor.month === null) {
    return buildTimelineUrl({
      scale: 'event',
      scope: 'dated',
      year: anchor.year,
      month: 'year-only',
      eventId: ev.id,
    });
  }
  return buildTimelineUrl({
    scale: 'event',
    scope: 'dated',
    year: anchor.year,
    month: anchor.month,
    eventId: ev.id,
  });
}

/**
 * Build canonical Places deep-link URL for a real geographic location and/or memory.
 */
export function buildPlacesUrl(params: PlacesLinkParams = {}): string {
  const qs = new URLSearchParams();
  if (params.locationId) qs.set('location', params.locationId);
  if (params.eventId) qs.set('event', params.eventId);
  const str = qs.toString();
  return str ? `/places?${str}` : '/places';
}

/**
 * Build canonical Memories screening room URL with optional pre-selected film.
 */
export function buildMemoriesUrl(memorySlugOrId?: string): string {
  if (!memorySlugOrId) return '/memories';
  const qs = new URLSearchParams({ memory: memorySlugOrId });
  return `/memories?${qs.toString()}`;
}

/**
 * Build canonical Memory Cinema playback URL.
 */
export function buildCinemaPlayUrl(
  slugOrId: string,
  opts?: { preset?: string; theme?: string },
): string {
  const qs = new URLSearchParams();
  if (opts?.preset && opts.preset !== 'default') qs.set('preset', opts.preset);
  if (opts?.theme) qs.set('theme', opts.theme);
  const str = qs.toString();
  return `/memories/play/${encodeURIComponent(slugOrId)}${str ? `?${str}` : ''}`;
}

/**
 * Build canonical Memory Detail URL.
 */
export function buildMemoryDetailUrl(slugOrId: string, photoId?: string): string {
  const base = `/memory/${encodeURIComponent(slugOrId)}`;
  if (!photoId) return base;
  return `${base}?photo=${encodeURIComponent(photoId)}`;
}

/**
 * Build canonical MOMENTS Studio deep-link URL.
 */
export function buildStudioUrl(params: StudioLinkParams = {}): string {
  const base = params.section && params.section !== 'library' ? `/studio/${params.section}` : '/studio';
  const qs = new URLSearchParams();
  if (params.assetId) qs.set('asset', params.assetId);
  if (params.memorySlugOrId) qs.set('memory', params.memorySlugOrId);
  if (params.action) qs.set('action', params.action);
  const str = qs.toString();
  return str ? `${base}?${str}` : base;
}
