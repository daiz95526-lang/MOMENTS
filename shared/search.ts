import { formatEventDateShort } from './format';
import { resolveEventTemporalAnchor } from './timeline';
import type {
  GalleryAssetItemDTO,
  GlobalSearchResultDTO,
  MemoryEventDTO,
  SearchLifeStageHitDTO,
  SearchMemoryHitDTO,
  SearchPhotoHitDTO,
  SearchPlaceHitDTO,
  SearchTagHitDTO,
  SearchYearHitDTO,
} from './types';

export interface SearchableLifeStageInput {
  id: string;
  name: string;
  periodLabel: string | null;
  description: string;
}

export interface LocalSearchCorpus {
  memories: MemoryEventDTO[];
  galleryItems: GalleryAssetItemDTO[];
  lifeStages: SearchableLifeStageInput[];
}

function normalizeText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function tokenizeQuery(raw: string): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

function scoreFields(tokens: string[], fields: Array<{ text: string; weight: number }>): number {
  if (tokens.length === 0) return 0;
  let total = 0;
  for (const token of tokens) {
    let bestForToken = 0;
    for (const f of fields) {
      if (!f.text) continue;
      const hay = f.text.toLowerCase();
      if (hay === token) {
        bestForToken = Math.max(bestForToken, f.weight * 3);
      } else if (hay.startsWith(token)) {
        bestForToken = Math.max(bestForToken, f.weight * 2);
      } else if (hay.includes(token)) {
        bestForToken = Math.max(bestForToken, f.weight);
      }
    }
    // Multi-token queries require every token to match at least one field
    if (bestForToken === 0) return 0;
    total += bestForToken;
  }
  return total;
}

function formatTakenShort(takenAt: string | null | undefined): string | null {
  if (!takenAt) return null;
  const m = takenAt.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (!m) return null;
  if (m[2] && m[3]) return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
  if (m[2]) return `${m[1]}年${Number(m[2])}月`;
  return `${m[1]}年`;
}

/**
 * Pure, 100% local, zero-external-call archive search across memories, photography
 * placards, places, tags, years, life stages, and milestones.
 * Shared identically by Hono API mode and offline Sample mode.
 */
export function runLocalArchiveSearch(
  corpus: LocalSearchCorpus,
  rawQuery: string,
  limitPerGroup = 6,
): GlobalSearchResultDTO {
  const query = rawQuery.trim();
  const tokens = tokenizeQuery(query);
  const cap = Math.max(1, Math.min(20, limitPerGroup));

  if (tokens.length === 0) {
    return {
      query: '',
      totalHits: 0,
      memories: [],
      photos: [],
      places: [],
      tags: [],
      years: [],
      lifeStages: [],
    };
  }

  // 1. Memories (titles, descriptions, dates, places, tags, life stages, milestones)
  const memoryScored: Array<{ hit: SearchMemoryHitDTO; score: number }> = [];
  for (const ev of corpus.memories) {
    const anchor = resolveEventTemporalAnchor(ev.date);
    const dateShort = formatEventDateShort(ev);
    const dateTokens = [
      dateShort,
      ev.date.precision !== 'unknown' ? ev.date.start : '',
      anchor.kind === 'dated' && anchor.year ? `${anchor.year} ${anchor.year}年` : '',
      anchor.kind === 'dated' && anchor.year && anchor.month
        ? `${anchor.year}-${String(anchor.month).padStart(2, '0')} ${anchor.year}年${anchor.month}月 ${anchor.month}月`
        : '',
    ]
      .filter(Boolean)
      .join(' ');

    const score = scoreFields(tokens, [
      { text: ev.title, weight: 10 },
      { text: ev.shortTitle, weight: 9 },
      { text: ev.place?.name ?? '', weight: 8 },
      { text: ev.place?.region ?? '', weight: 6 },
      { text: ev.tags.join(' '), weight: 7 },
      { text: ev.lifeStage ?? '', weight: 7 },
      { text: ev.isMilestone ? '里程碑 milestone 重要时刻' : '', weight: 8 },
      { text: dateTokens, weight: 6 },
      { text: ev.summary ?? '', weight: 5 },
    ]);

    if (score > 0) {
      memoryScored.push({
        score: score + (ev.isMilestone ? 2 : 0),
        hit: {
          id: ev.id,
          slug: ev.slug,
          title: ev.title,
          shortTitle: ev.shortTitle,
          dateLabel: dateShort,
          placeName: ev.place?.name ?? null,
          placeId: ev.place?.id ?? null,
          summary: ev.summary ?? '',
          mediaCount: ev.mediaCount,
          isMilestone: Boolean(ev.isMilestone),
          lifeStage: ev.lifeStage ?? null,
          thumb: ev.cover?.thumb || ev.cover?.lqip || null,
        },
      });
    }
  }
  memoryScored.sort((a, b) => b.score - a.score || b.hit.mediaCount - a.hit.mediaCount);
  const memories = memoryScored.slice(0, cap).map((s) => s.hit);

  // 2. Photos (gallery placards, captions, EXIF camera/lens, tags, taken date)
  const photoScored: Array<{ hit: SearchPhotoHitDTO; score: number }> = [];
  for (const item of corpus.galleryItems) {
    const { asset, primaryMemory } = item;
    const takenLabel = formatTakenShort(asset.takenAt);
    const exifText = asset.exif
      ? [asset.exif.make, asset.exif.model, asset.exif.lens].filter(Boolean).join(' ')
      : '';
    const score = scoreFields(tokens, [
      { text: asset.galleryCaption ?? '', weight: 11 },
      { text: asset.caption ?? '', weight: 9 },
      { text: (asset.tags ?? []).join(' '), weight: 7 },
      { text: asset.place?.name ?? primaryMemory?.placeName ?? '', weight: 6 },
      { text: takenLabel ?? '', weight: 5 },
      { text: asset.takenAt ?? '', weight: 4 },
      { text: exifText, weight: 4 },
      { text: primaryMemory?.title ?? '', weight: 3 },
    ]);

    if (score > 0) {
      photoScored.push({
        score: score + (asset.isFeatured ? 2 : 0),
        hit: {
          id: asset.id,
          caption: asset.caption || '',
          galleryCaption: asset.galleryCaption ?? null,
          thumb: asset.thumb || asset.lqip || '',
          takenLabel,
          memoryId: primaryMemory?.id ?? null,
          memoryTitle: primaryMemory?.title ?? null,
          tags: asset.tags ?? [],
        },
      });
    }
  }
  photoScored.sort((a, b) => b.score - a.score);
  const photos = photoScored.slice(0, cap).map((s) => s.hit);

  // 3. Places (real locations aggregated from memories)
  const placeMap = new Map<string, SearchPlaceHitDTO>();
  for (const ev of corpus.memories) {
    if (!ev.place || !ev.place.id || !ev.place.name) continue;
    const existing = placeMap.get(ev.place.id);
    if (existing) {
      existing.eventCount += 1;
      existing.photoCount += ev.mediaCount;
    } else {
      placeMap.set(ev.place.id, {
        id: ev.place.id,
        name: ev.place.name,
        region: ev.place.region ?? null,
        eventCount: 1,
        photoCount: ev.mediaCount,
      });
    }
  }
  const placesScored: Array<{ hit: SearchPlaceHitDTO; score: number }> = [];
  for (const p of placeMap.values()) {
    const score = scoreFields(tokens, [
      { text: p.name, weight: 10 },
      { text: p.region ?? '', weight: 7 },
    ]);
    if (score > 0) placesScored.push({ hit: p, score });
  }
  placesScored.sort((a, b) => b.score - a.score || b.hit.photoCount - a.hit.photoCount);
  const places = placesScored.slice(0, cap).map((s) => s.hit);

  // 4. Tags (aggregated from real photo & memory tags)
  const tagCounts = new Map<string, number>();
  for (const item of corpus.galleryItems) {
    for (const t of item.asset.tags ?? []) {
      if (t) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
  }
  for (const ev of corpus.memories) {
    for (const t of ev.tags) {
      if (t && !tagCounts.has(t)) tagCounts.set(t, ev.mediaCount || 1);
    }
  }
  const tagsScored: Array<{ hit: SearchTagHitDTO; score: number }> = [];
  for (const [name, count] of tagCounts.entries()) {
    const score = scoreFields(tokens, [
      { text: name, weight: 10 },
      { text: `#${name}`, weight: 9 },
    ]);
    if (score > 0) tagsScored.push({ hit: { name, count }, score });
  }
  tagsScored.sort((a, b) => b.score - a.score || b.hit.count - a.hit.count);
  const tags = tagsScored.slice(0, cap).map((s) => s.hit);

  // 5. Years (real dated years)
  const yearMap = new Map<number, SearchYearHitDTO>();
  for (const ev of corpus.memories) {
    const anchor = resolveEventTemporalAnchor(ev.date);
    if (anchor.kind !== 'dated' || anchor.year === null) continue;
    const existing = yearMap.get(anchor.year);
    if (existing) {
      existing.eventCount += 1;
      existing.photoCount += ev.mediaCount;
    } else {
      yearMap.set(anchor.year, {
        year: anchor.year,
        eventCount: 1,
        photoCount: ev.mediaCount,
      });
    }
  }
  const yearsScored: Array<{ hit: SearchYearHitDTO; score: number }> = [];
  for (const y of yearMap.values()) {
    const score = scoreFields(tokens, [
      { text: `${y.year}`, weight: 10 },
      { text: `${y.year}年`, weight: 9 },
    ]);
    if (score > 0) yearsScored.push({ hit: y, score });
  }
  yearsScored.sort((a, b) => b.score - a.score || b.hit.year - a.hit.year);
  const years = yearsScored.slice(0, Math.min(4, cap)).map((s) => s.hit);

  // 6. Life stages
  const stageMemoryCounts = new Map<string, number>();
  for (const ev of corpus.memories) {
    const stageName = ev.lifeStage?.trim();
    if (stageName) {
      stageMemoryCounts.set(stageName, (stageMemoryCounts.get(stageName) ?? 0) + 1);
    }
  }
  const stageByName = new Map<string, SearchLifeStageHitDTO>();
  for (const st of corpus.lifeStages) {
    const name = st.name.trim();
    if (!name || stageByName.has(name)) continue;
    stageByName.set(name, {
      id: st.id,
      name,
      periodLabel: st.periodLabel,
      description: st.description,
      memoryCount: stageMemoryCounts.get(name) ?? 0,
    });
  }
  for (const [name, count] of stageMemoryCounts.entries()) {
    if (!stageByName.has(name)) {
      stageByName.set(name, {
        id: `stage-${name}`,
        name,
        periodLabel: null,
        description: '',
        memoryCount: count,
      });
    }
  }
  const stagesScored: Array<{ hit: SearchLifeStageHitDTO; score: number }> = [];
  for (const st of stageByName.values()) {
    const score = scoreFields(tokens, [
      { text: st.name, weight: 10 },
      { text: st.periodLabel ?? '', weight: 6 },
      { text: st.description, weight: 5 },
    ]);
    if (score > 0) stagesScored.push({ hit: st, score });
  }
  stagesScored.sort((a, b) => b.score - a.score || b.hit.memoryCount - a.hit.memoryCount);
  const lifeStages = stagesScored.slice(0, Math.min(4, cap)).map((s) => s.hit);

  const totalHits =
    memories.length + photos.length + places.length + tags.length + years.length + lifeStages.length;

  return {
    query,
    totalHits,
    memories,
    photos,
    places,
    tags,
    years,
    lifeStages,
  };
}
