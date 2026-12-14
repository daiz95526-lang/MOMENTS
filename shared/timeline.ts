import type {
  EventDate,
  FocalPoint,
  MediaAssetDTO,
  MemoryEventDTO,
  TimelineEventNodeRefDTO,
  TimelineLifeStageSummaryDTO,
  TimelineMilestoneRefDTO,
  TimelineMonthBucketDTO,
  TimelineOnThisDayDTO,
  TimelineOverviewDTO,
  TimelineYearBucketDTO,
} from './types';

export interface ParsedTemporalAnchor {
  kind: 'dated' | 'undated';
  year: number | null;
  month: number | null; // 1..12 when precision is day/month, null when year-only or unknown
  day: number | null;
  endYear: number | null;
  endMonth: number | null;
  endDay: number | null;
  isCrossMonth: boolean;
  isCrossYear: boolean;
  sortKey: string | null; // ISO-comparable key for chronological ordering
}

const ISO_DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/;

export function parseIsoDateParts(raw: string | undefined | null): {
  year: number;
  month: number | null;
  day: number | null;
} | null {
  if (!raw) return null;
  const m = raw.trim().match(ISO_DATE_RE);
  if (!m) return null;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : null;
  const day = m[3] ? Number(m[3]) : null;
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return null;
  if (month !== null && (month < 1 || month > 12)) return null;
  if (day !== null && (day < 1 || day > 31)) return null;
  return { year, month, day };
}

/**
 * Deterministic, single-bucket temporal attribution rule:
 * - `unknown`: goes strictly to `undated`. Import timestamps are NEVER substituted.
 * - `year`: belongs to `start.year` with `month = null` (year-only bucket; never fabricated into Jan).
 * - `month` / `day`: anchored canonically to `start`'s `(year, month)` so multi-day, cross-month,
 *   and cross-year trips are counted EXACTLY ONCE while preserving span metadata (`isCrossMonth`,
 *   `isCrossYear`, `endYear`, `endMonth`) for honest UI display.
 */
export function resolveEventTemporalAnchor(date: EventDate): ParsedTemporalAnchor {
  if (date.precision === 'unknown') {
    return {
      kind: 'undated',
      year: null,
      month: null,
      day: null,
      endYear: null,
      endMonth: null,
      endDay: null,
      isCrossMonth: false,
      isCrossYear: false,
      sortKey: null,
    };
  }

  const start = parseIsoDateParts(date.start);
  if (!start) {
    return {
      kind: 'undated',
      year: null,
      month: null,
      day: null,
      endYear: null,
      endMonth: null,
      endDay: null,
      isCrossMonth: false,
      isCrossYear: false,
      sortKey: null,
    };
  }

  const end = parseIsoDateParts(date.end);
  const year = start.year;
  const month = date.precision === 'year' ? null : start.month;
  const day = date.precision === 'day' ? start.day : null;

  const endYear = end?.year ?? null;
  const endMonth = date.precision === 'year' ? null : end?.month ?? null;
  const endDay = date.precision === 'day' ? end?.day ?? null : null;

  const isCrossYear = Boolean(endYear !== null && endYear !== year);
  const isCrossMonth = Boolean(
    month !== null &&
      endMonth !== null &&
      (isCrossYear || endMonth !== month),
  );

  // Build deterministic lexicographical sort key: YYYY-MM-DD (year-only uses 00-00 so dated months sort predictably)
  const mm = month !== null ? String(month).padStart(2, '0') : '00';
  const dd = day !== null ? String(day).padStart(2, '0') : '00';
  const sortKey = `${String(year).padStart(4, '0')}-${mm}-${dd}`;

  return {
    kind: 'dated',
    year,
    month,
    day,
    endYear,
    endMonth,
    endDay,
    isCrossMonth,
    isCrossYear,
    sortKey,
  };
}

/**
 * Pure cover suitability score mirrored from curationService so both API and Sample modes
 * pick identical representative covers for Year & Month buckets without cross-boundary imports.
 */
function scoreTimelineCover(asset: MediaAssetDTO): number {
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

  const leftPenalty = asset.leftLuma > 0.58 ? (asset.leftLuma - 0.58) * 35 : 0;
  const topPenalty = asset.topLuma > 0.62 ? (asset.topLuma - 0.62) * 20 : 0;
  const tooDarkPenalty = asset.leftLuma < 0.05 && asset.topLuma < 0.05 ? 8 : 0;
  return score - leftPenalty - topPenalty - tooDarkPenalty;
}

function pickRepresentativeEvent(events: MemoryEventDTO[]): MemoryEventDTO | null {
  const withCover = events.filter((e) => e.cover !== null);
  if (withCover.length === 0) return events[0] ?? null;

  let best = withCover[0];
  let bestScore = scoreTimelineCover(best.cover!) + (best.featured ? 6 : 0) + Math.min(best.mediaCount, 20) * 0.15;
  for (let i = 1; i < withCover.length; i++) {
    const cand = withCover[i];
    const s = scoreTimelineCover(cand.cover!) + (cand.featured ? 6 : 0) + Math.min(cand.mediaCount, 20) * 0.15;
    if (s > bestScore) {
      bestScore = s;
      best = cand;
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

function normalizeRangeBound(raw: string | undefined, bound: 'start' | 'end'): string | null {
  if (!raw) return null;
  const p = parseIsoDateParts(raw);
  if (!p) return null;
  const y = String(p.year).padStart(4, '0');
  const m = String(p.month ?? (bound === 'start' ? 1 : 12)).padStart(2, '0');
  const d = String(p.day ?? (bound === 'start' ? 1 : 31)).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function eventMatchesDateRange(
  ev: MemoryEventDTO,
  from?: string,
  to?: string,
): boolean {
  const fromKey = normalizeRangeBound(from, 'start');
  const toKey = normalizeRangeBound(to, 'end');
  if (!fromKey && !toKey) return true;

  const anchor = resolveEventTemporalAnchor(ev.date);
  if (anchor.kind === 'undated' || anchor.year === null) return false;

  const evStartY = String(anchor.year).padStart(4, '0');
  const evStartM = String(anchor.month ?? 1).padStart(2, '0');
  const evStartD = String(anchor.day ?? 1).padStart(2, '0');
  const evStart = `${evStartY}-${evStartM}-${evStartD}`;

  const evEndY = String(anchor.endYear ?? anchor.year).padStart(4, '0');
  const evEndM = String(anchor.endMonth ?? anchor.month ?? 12).padStart(2, '0');
  const evEndD = String(anchor.endDay ?? anchor.day ?? 31).padStart(2, '0');
  const evEnd = `${evEndY}-${evEndM}-${evEndD}`;

  if (fromKey && evEnd < fromKey) return false;
  if (toKey && evStart > toKey) return false;
  return true;
}

export function sortTimelineEvents(
  events: MemoryEventDTO[],
  direction: 'newest' | 'oldest' = 'newest',
): MemoryEventDTO[] {
  return [...events].sort((a, b) => {
    const aa = resolveEventTemporalAnchor(a.date);
    const ba = resolveEventTemporalAnchor(b.date);
    if (aa.sortKey === ba.sortKey) {
      return b.mediaCount - a.mediaCount || a.title.localeCompare(b.title, 'zh-CN');
    }
    if (aa.sortKey === null) return 1;
    if (ba.sortKey === null) return -1;
    return direction === 'oldest'
      ? aa.sortKey.localeCompare(ba.sortKey)
      : ba.sortKey.localeCompare(aa.sortKey);
  });
}

function collectPreviewCovers(events: MemoryEventDTO[], primary: MemoryEventDTO | null): MediaAssetDTO[] {
  const out: MediaAssetDTO[] = [];
  const seen = new Set<string>();
  const push = (ev: MemoryEventDTO | null) => {
    if (!ev?.cover || seen.has(ev.cover.id)) return;
    seen.add(ev.cover.id);
    out.push(ev.cover);
  };
  push(primary);
  for (const ev of events) {
    if (out.length >= 3) break;
    push(ev);
  }
  return out;
}

const DEFAULT_FOCAL: FocalPoint = { x: 0.5, y: 0.5 };

export interface PersistedLifeStageInput {
  id: string;
  name: string;
  periodLabel: string | null;
  description: string;
  sortOrder?: number;
}

function isMemoryMilestone(ev: MemoryEventDTO): boolean {
  return Boolean(ev.isMilestone || ev.type === 'milestone');
}

function toMilestoneRef(ev: MemoryEventDTO): TimelineMilestoneRefDTO {
  return {
    id: ev.id,
    slug: ev.slug,
    title: ev.title,
    date: ev.date,
  };
}

function toEventNodeRef(ev: MemoryEventDTO): TimelineEventNodeRefDTO {
  return {
    id: ev.id,
    slug: ev.slug,
    title: ev.title,
    shortTitle: ev.shortTitle || ev.title,
    date: ev.date,
    placeName: ev.place?.name ?? null,
    mediaCount: ev.mediaCount,
    isMilestone: isMemoryMilestone(ev),
    lifeStage: ev.lifeStage?.trim() || null,
    cover: ev.cover,
    coverFocal: ev.coverFocal ?? DEFAULT_FOCAL,
    coverMobileFocal: ev.coverMobileFocal ?? null,
  };
}

function collectYearHighlightEvents(
  yearEvents: MemoryEventDTO[],
  monthWinners: MemoryEventDTO[],
  yearRep: MemoryEventDTO | null,
  maxCount = 6,
): TimelineEventNodeRefDTO[] {
  const picked: MemoryEventDTO[] = [];
  const seen = new Set<string>();
  const push = (ev: MemoryEventDTO | null | undefined) => {
    if (!ev || seen.has(ev.id) || picked.length >= maxCount) return;
    seen.add(ev.id);
    picked.push(ev);
  };
  push(yearRep);
  for (const ev of yearEvents) {
    if (isMemoryMilestone(ev)) push(ev);
  }
  for (const ev of monthWinners) push(ev);
  for (const ev of yearEvents) push(ev);
  return picked.map(toEventNodeRef);
}

function buildLifeStageSummaries(
  allEvents: MemoryEventDTO[],
  persistedStages: PersistedLifeStageInput[] = [],
): TimelineLifeStageSummaryDTO[] {
  const byName = new Map<string, MemoryEventDTO[]>();
  for (const ev of allEvents) {
    const stage = ev.lifeStage?.trim();
    if (!stage) continue;
    const list = byName.get(stage) ?? [];
    list.push(ev);
    byName.set(stage, list);
  }

  const out: TimelineLifeStageSummaryDTO[] = [];
  const seen = new Set<string>();

  const orderedPersisted = [...persistedStages].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'zh-CN'),
  );
  for (const st of orderedPersisted) {
    const name = st.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const list = byName.get(name) ?? [];
    out.push({
      id: st.id,
      name,
      periodLabel: st.periodLabel ?? null,
      description: st.description ?? '',
      memoryCount: list.length,
      photoCount: uniquePhotoCount(list),
    });
  }

  for (const [name, list] of byName.entries()) {
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({
      id: `stage-${name}`,
      name,
      periodLabel: null,
      description: '',
      memoryCount: list.length,
      photoCount: uniquePhotoCount(list),
    });
  }

  return out;
}

function buildOnThisDay(
  allEvents: MemoryEventDTO[],
  referenceDate: Date = new Date(),
): TimelineOnThisDayDTO | null {
  const refMonth = referenceDate.getMonth() + 1;
  const refDay = referenceDate.getDate();

  const matched = allEvents.filter((ev) => {
    if (ev.date.precision !== 'day') return false;
    const anchor = resolveEventTemporalAnchor(ev.date);
    if (anchor.kind !== 'dated' || anchor.month === null || anchor.day === null) return false;
    return anchor.month === refMonth && anchor.day === refDay;
  });

  if (matched.length === 0) return null;
  return {
    month: refMonth,
    day: refDay,
    items: sortTimelineEvents(matched, 'newest'),
  };
}

/**
 * Build the hierarchical Timeline Overview (Years -> Months -> Events + Undated) from a single
 * authoritative list of visible MemoryEventDTOs.
 *
 * Guarantees:
 * 1. Every visible event is attributed to AT MOST ONE bucket (either a single Year/Month,
 *    a single Year's `yearOnly` slot, or `undated`) — zero double-counting.
 * 2. Every Year's representative cover is chosen from its active Months' (or year-only) winning
 *    covers so Year -> Month -> Event Temporal Zoom preserves exact photo identity!
 * 3. Unknown dates never get fabricated years or months.
 * 4. Life stages, milestones, and On This Day come strictly from real archive records.
 */
export function buildTimelineOverview(
  allVisibleEvents: MemoryEventDTO[],
  opts: {
    from?: string;
    to?: string;
    lifeStage?: string;
    milestoneOnly?: boolean;
    persistedLifeStages?: PersistedLifeStageInput[];
    referenceDate?: Date;
  } = {},
): TimelineOverviewDTO {
  const hasRange = Boolean(opts.from || opts.to);
  const lifeStages = buildLifeStageSummaries(allVisibleEvents, opts.persistedLifeStages);
  const onThisDay = buildOnThisDay(allVisibleEvents, opts.referenceDate);

  const rangedEvents = allVisibleEvents.filter((ev) => {
    if (hasRange && !eventMatchesDateRange(ev, opts.from, opts.to)) return false;
    if (opts.lifeStage && opts.lifeStage !== 'all' && ev.lifeStage !== opts.lifeStage) return false;
    if (opts.milestoneOnly && !isMemoryMilestone(ev)) return false;
    return true;
  });

  const datedByYear = new Map<number, MemoryEventDTO[]>();
  const undatedEvents: MemoryEventDTO[] = [];

  for (const ev of rangedEvents) {
    const anchor = resolveEventTemporalAnchor(ev.date);
    if (anchor.kind === 'undated' || anchor.year === null) {
      undatedEvents.push(ev);
    } else {
      const list = datedByYear.get(anchor.year) ?? [];
      list.push(ev);
      datedByYear.set(anchor.year, list);
    }
  }

  const sortedYears = [...datedByYear.keys()].sort((a, b) => b - a);
  const yearBuckets: TimelineYearBucketDTO[] = [];

  for (const year of sortedYears) {
    const yearEvents = sortTimelineEvents(datedByYear.get(year) ?? [], 'newest');
    const byMonth = new Map<number, MemoryEventDTO[]>();
    const yearOnlyEvents: MemoryEventDTO[] = [];

    for (const ev of yearEvents) {
      const anchor = resolveEventTemporalAnchor(ev.date);
      if (anchor.month === null) {
        yearOnlyEvents.push(ev);
      } else {
        const list = byMonth.get(anchor.month) ?? [];
        list.push(ev);
        byMonth.set(anchor.month, list);
      }
    }

    const months: TimelineMonthBucketDTO[] = [];
    const monthWinners: MemoryEventDTO[] = [];

    for (let m = 1; m <= 12; m++) {
      const mEvents = sortTimelineEvents(byMonth.get(m) ?? [], 'newest');
      const rep = pickRepresentativeEvent(mEvents);
      if (rep) monthWinners.push(rep);
      const mMilestones = mEvents.filter(isMemoryMilestone).map(toMilestoneRef);
      // Keep previewTitles[0] semantically aligned with the representative cover event!
      const alignedOrder = rep
        ? [rep, ...mEvents.filter((e) => e.id !== rep.id)]
        : mEvents;
      months.push({
        year,
        month: m,
        key: `${year}-${String(m).padStart(2, '0')}`,
        eventCount: mEvents.length,
        photoCount: uniquePhotoCount(mEvents),
        cover: rep?.cover ?? null,
        coverFocal: rep?.coverFocal ?? DEFAULT_FOCAL,
        coverMobileFocal: rep?.coverMobileFocal ?? null,
        coverEventId: rep?.id ?? null,
        previewCovers: collectPreviewCovers(mEvents, rep),
        eventIds: mEvents.map((e) => e.id),
        milestoneCount: mMilestones.length,
        milestones: mMilestones,
        previewTitles: alignedOrder.slice(0, 4).map((e) => e.shortTitle || e.title),
        events: mEvents.slice(0, 60).map(toEventNodeRef),
      });
    }

    const yearOnlyRep = pickRepresentativeEvent(yearOnlyEvents);
    const yearCoverCandidates =
      monthWinners.length > 0
        ? yearOnlyRep
          ? [...monthWinners, yearOnlyRep]
          : monthWinners
        : yearOnlyEvents;
    const yearRep = pickRepresentativeEvent(yearCoverCandidates);

    const activeMonthCount = months.filter((mb) => mb.eventCount > 0).length;
    const yearMilestones = yearEvents.filter(isMemoryMilestone).map(toMilestoneRef);
    const yearStages = [...new Set(yearEvents.map((e) => e.lifeStage?.trim()).filter((s): s is string => Boolean(s)))];

    yearBuckets.push({
      year,
      eventCount: yearEvents.length,
      photoCount: uniquePhotoCount(yearEvents),
      activeMonthCount,
      yearOnlyEventCount: yearOnlyEvents.length,
      yearOnlyPhotoCount: uniquePhotoCount(yearOnlyEvents),
      cover: yearRep?.cover ?? null,
      coverFocal: yearRep?.coverFocal ?? DEFAULT_FOCAL,
      coverMobileFocal: yearRep?.coverMobileFocal ?? null,
      coverEventId: yearRep?.id ?? null,
      previewCovers: collectPreviewCovers(
        monthWinners.length > 0 ? monthWinners : yearEvents,
        yearRep,
      ),
      months,
      yearOnlyEventIds: yearOnlyEvents.map((e) => e.id),
      milestoneCount: yearMilestones.length,
      milestones: yearMilestones,
      lifeStages: yearStages,
      highlightEvents: collectYearHighlightEvents(yearEvents, monthWinners, yearRep, 6),
    });
  }

  const sortedUndated = sortTimelineEvents(undatedEvents, 'newest');
  const undatedRep = pickRepresentativeEvent(sortedUndated);

  const datedCount = rangedEvents.length - sortedUndated.length;
  const yearSpan: [number, number] | null =
    sortedYears.length > 0 ? [sortedYears[sortedYears.length - 1], sortedYears[0]] : null;
  const milestoneCount = rangedEvents.filter(isMemoryMilestone).length;

  return {
    years: yearBuckets,
    undated: {
      eventCount: sortedUndated.length,
      photoCount: uniquePhotoCount(sortedUndated),
      cover: undatedRep?.cover ?? null,
      coverFocal: undatedRep?.coverFocal ?? DEFAULT_FOCAL,
      coverMobileFocal: undatedRep?.coverMobileFocal ?? null,
      coverEventId: undatedRep?.id ?? null,
      eventIds: sortedUndated.map((e) => e.id),
    },
    lifeStages,
    onThisDay,
    stats: {
      totalEvents: rangedEvents.length,
      datedEvents: datedCount,
      undatedEvents: sortedUndated.length,
      totalPhotos: uniquePhotoCount(rangedEvents),
      yearSpan,
      milestoneCount,
    },
    ...(hasRange ? { dateRange: { from: opts.from, to: opts.to } } : {}),
  };
}

export interface TimelineEventsFilter {
  year?: number;
  month?: number | 'year-only';
  undated?: boolean;
  from?: string;
  to?: string;
  lifeStage?: string;
  milestoneOnly?: boolean;
  sort?: 'newest' | 'oldest';
}

export function filterTimelineEvents(
  allVisibleEvents: MemoryEventDTO[],
  filter: TimelineEventsFilter,
): MemoryEventDTO[] {
  const {
    year,
    month,
    undated,
    from,
    to,
    lifeStage,
    milestoneOnly,
    sort = 'newest',
  } = filter;
  const hasRange = Boolean(from || to);

  const matched = allVisibleEvents.filter((ev) => {
    if (lifeStage && lifeStage !== 'all' && ev.lifeStage !== lifeStage) {
      return false;
    }
    if (milestoneOnly && !isMemoryMilestone(ev)) {
      return false;
    }
    const anchor = resolveEventTemporalAnchor(ev.date);
    if (undated) {
      return anchor.kind === 'undated';
    }
    if (hasRange && !eventMatchesDateRange(ev, from, to)) {
      return false;
    }
    if (year !== undefined) {
      if (anchor.kind !== 'dated' || anchor.year !== year) return false;
      if (month === 'year-only') {
        return anchor.month === null;
      }
      if (typeof month === 'number') {
        return anchor.month === month;
      }
    }
    return true;
  });

  return sortTimelineEvents(matched, sort);
}
