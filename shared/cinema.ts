import { formatEventDateLong } from './format';
import type {
  CinemaAudioTrackDTO,
  CinemaChapterDTO,
  CinemaConfigDTO,
  CinemaMotionSpec,
  CinemaMotionStyle,
  CinemaPace,
  CinemaSceneDTO,
  CinemaShotType,
  CinemaThemeId,
  CinemaTimelineDTO,
  MediaAssetDTO,
  MemoryEventDTO,
} from './types';

/**
 * Reserved Exclusive Lyria Soundtrack Slots (Phase 08.3.1 Track D).
 * Owner can upload MP3/WAV tracks composed with Google Gemini Lyria and bind them to these slots;
 * built-in CC0 synthesized audio remains solely as an offline fallback until bound.
 */
export interface CinemaLyriaSlotSpec {
  theme: CinemaThemeId;
  slotTitle: string;
  slotSubtitle: string;
  targetBpmRange: string;
  fallbackTrackId: string;
}

export const LYRIA_SOUNDTRACK_SLOTS: Record<CinemaThemeId, CinemaLyriaSlotSpec> = {
  urban_light: {
    theme: 'urban_light',
    slotTitle: 'City Lights',
    slotSubtitle: '城市光影专属配乐位（Lyria 预留）',
    targetBpmRange: '100–115 BPM',
    fallbackTrackId: 'builtin-urban-light',
  },
  into_nature: {
    theme: 'into_nature',
    slotTitle: 'Beyond the Mountains',
    slotSubtitle: '山野之间专属配乐位（Lyria 预留）',
    targetBpmRange: '55–70 BPM',
    fallbackTrackId: 'builtin-into-nature',
  },
  everyday_moments: {
    theme: 'everyday_moments',
    slotTitle: 'The Days We Keep',
    slotSubtitle: '如常岁月专属配乐位（Lyria 预留）',
    targetBpmRange: '75–90 BPM',
    fallbackTrackId: 'builtin-everyday-moments',
  },
};

/**
 * Built-in CC0 1.0 fallback tracks synthesized locally by `scripts/build_cinema_audio.py`.
 * Retained solely as offline fallback when owner's exclusive Lyria tracks are not yet bound.
 */
export const BUILTIN_CINEMA_TRACKS: CinemaAudioTrackDTO[] = [
  {
    id: 'builtin-urban-light',
    title: 'City Lights（内置备用音轨）',
    artist: 'MOMENTS Fallback Synth (CC0)',
    source: 'builtin',
    isFallback: true,
    themeHint: 'urban_light',
    src: '/audio/cinema/urban-light.wav',
    durationMs: 40000,
    bpm: 108,
    beatMarkersMs: Array.from({ length: 19 }, (_, i) => Math.round((i * 4 * 60000) / 108)),
    accentMarkersMs: Array.from({ length: 10 }, (_, i) => Math.round((i * 8 * 60000) / 108)),
    energyPeaksMs: [17778, 26667],
    recommendedSegmentStartMs: 0,
    analyzed: false,
    license: 'CC0 1.0 Universal (MOMENTS Built-in Fallback Synthesis)',
  },
  {
    id: 'builtin-into-nature',
    title: 'Beyond the Mountains（内置备用音轨）',
    artist: 'MOMENTS Fallback Synth (CC0)',
    source: 'builtin',
    isFallback: true,
    themeHint: 'into_nature',
    src: '/audio/cinema/into-nature.wav',
    durationMs: 46452,
    bpm: 62,
    beatMarkersMs: Array.from({ length: 13 }, (_, i) => Math.round((i * 4 * 60000) / 62)),
    accentMarkersMs: Array.from({ length: 7 }, (_, i) => Math.round((i * 8 * 60000) / 62)),
    energyPeaksMs: [23226, 30968],
    recommendedSegmentStartMs: 0,
    analyzed: false,
    license: 'CC0 1.0 Universal (MOMENTS Built-in Fallback Synthesis)',
  },
  {
    id: 'builtin-everyday-moments',
    title: 'The Days We Keep（内置备用音轨）',
    artist: 'MOMENTS Fallback Synth (CC0)',
    source: 'builtin',
    isFallback: true,
    themeHint: 'everyday_moments',
    src: '/audio/cinema/everyday-moments.wav',
    durationMs: 46829,
    bpm: 82,
    beatMarkersMs: Array.from({ length: 17 }, (_, i) => Math.round((i * 4 * 60000) / 82)),
    accentMarkersMs: Array.from({ length: 9 }, (_, i) => Math.round((i * 8 * 60000) / 82)),
    energyPeaksMs: [23415, 35122],
    recommendedSegmentStartMs: 0,
    analyzed: false,
    license: 'CC0 1.0 Universal (MOMENTS Built-in Fallback Synthesis)',
  },
];

export interface CinemaThemeSpec {
  id: CinemaThemeId;
  nameZh: string;
  nameEn: string;
  soundtrackSlotTitle: string;
  targetBpmRange: string;
  tagline: string;
  suitableFor: string;
  defaultTrackId: string;
  establishingMs: number;
  journeySingleMs: number;
  detailShotMs: number;
  diptychMs: number;
  panoramaMs: number;
  heroShotMs: number;
  chapterMs: number;
  closingMs: number;
  transitionMs: number;
  transitionStyle: CinemaSceneDTO['transitionStyle'];
  allowDetailShots: boolean;
  favorDiptychSpreads: boolean;
  maxCuratedPhotos: number;
  accentHex: string;
}

/**
 * Three genuinely distinct cinema art-direction & narrative rulesets (Phase 08.3.1 Track C).
 * Identifiable even when watched completely muted:
 * - Urban Light: 2.35:1 letterbox, punchy short cuts (2.4–3.6s), detail crops, lateral pans, beat cuts
 * - Into Nature: full-bleed horizon, long breathing takes (5.4–7.4s), pull-back reveals, lush 1.4s dissolves
 * - Everyday Moments: photographic monograph mat, editorial diptych spreads, warm margin notes, gentle rhythm
 * Presets NEVER apply destructive color filters to photograph pixels.
 */
export const CINEMA_THEMES: Record<CinemaThemeId, CinemaThemeSpec> = {
  urban_light: {
    id: 'urban_light',
    nameZh: '城市光影',
    nameEn: 'Urban Light',
    soundtrackSlotTitle: 'City Lights',
    targetBpmRange: '100–115 BPM',
    tagline: '2.35:1 宽画幅 · 短镜头、局部细节与横向摇镜，贴合现代电子节拍切换',
    suitableFor: '城市 · 夜景 · 街道',
    defaultTrackId: 'builtin-urban-light',
    establishingMs: 4000,
    journeySingleMs: 2800,
    detailShotMs: 2250,
    diptychMs: 3200,
    panoramaMs: 3800,
    heroShotMs: 4400,
    chapterMs: 2000,
    closingMs: 4400,
    transitionMs: 200,
    transitionStyle: 'cut',
    allowDetailShots: true,
    favorDiptychSpreads: false,
    maxCuratedPhotos: 14,
    accentHex: '#9ec5ff',
  },
  into_nature: {
    id: 'into_nature',
    nameZh: '山野之间',
    nameEn: 'Into Nature',
    soundtrackSlotTitle: 'Beyond the Mountains',
    targetBpmRange: '55–70 BPM',
    tagline: '全幅开阔视野 · 缓慢长镜头、远景拉镜与柔和叠化，保留天地呼吸感',
    suitableFor: '山川 · 海洋 · 徒步',
    defaultTrackId: 'builtin-into-nature',
    establishingMs: 6200,
    journeySingleMs: 5600,
    detailShotMs: 5200,
    diptychMs: 6000,
    panoramaMs: 7400,
    heroShotMs: 7200,
    chapterMs: 3200,
    closingMs: 6200,
    transitionMs: 1400,
    transitionStyle: 'dissolve',
    allowDetailShots: false,
    favorDiptychSpreads: false,
    maxCuratedPhotos: 10,
    accentHex: '#a3d9b8',
  },
  everyday_moments: {
    id: 'everyday_moments',
    nameZh: '如常岁月',
    nameEn: 'Everyday Moments',
    soundtrackSlotTitle: 'The Days We Keep',
    targetBpmRange: '75–90 BPM',
    tagline: '摄影画册留白 · 温润双图跨页、柔和停顿与人文衬线排版',
    suitableFor: '生活 · 校园 · 日常',
    defaultTrackId: 'builtin-everyday-moments',
    establishingMs: 4800,
    journeySingleMs: 4200,
    detailShotMs: 3600,
    diptychMs: 5000,
    panoramaMs: 5400,
    heroShotMs: 5800,
    chapterMs: 2600,
    closingMs: 5400,
    transitionMs: 880,
    transitionStyle: 'crossfade',
    allowDetailShots: false,
    favorDiptychSpreads: true,
    maxCuratedPhotos: 12,
    accentHex: '#f2c38f',
  },
};

export const CINEMA_THEME_LIST: CinemaThemeSpec[] = [
  CINEMA_THEMES.urban_light,
  CINEMA_THEMES.into_nature,
  CINEMA_THEMES.everyday_moments,
];

export const CINEMA_PACE_META: Record<
  CinemaPace,
  { id: CinemaPace; label: string; factor: number; desc: string }
> = {
  gentle: { id: 'gentle', label: '舒缓', factor: 1.2, desc: '更长停顿，细看构图与光影' },
  balanced: { id: 'balanced', label: '适中', factor: 1.0, desc: '风格默认叙事节奏' },
  rhythmic: { id: 'rhythmic', label: '明快', factor: 0.84, desc: '更紧凑的镜头推进' },
};

export function recommendThemeForEvent(event: Pick<MemoryEventDTO, 'type'>): CinemaThemeId {
  if (event.type === 'city') return 'urban_light';
  if (event.type === 'nature') return 'into_nature';
  return 'everyday_moments';
}

export function createDefaultCinemaConfig(event: Pick<MemoryEventDTO, 'type'>): CinemaConfigDTO {
  return {
    presetKey: 'default',
    presetLabel: '默认影片',
    titleOverride: null,
    openingText: null,
    endingText: null,
    theme: recommendThemeForEvent(event),
    pace: 'balanced',
    musicTrackId: null,
    chapters: [],
    assetOrder: null,
    highlightIds: null,
    isDefault: true,
  };
}

/**
 * Resolves the active soundtrack for a config:
 * 1. `'none'` -> silent mode (`null`)
 * 2. Explicit `musicTrackId` -> matching track if present
 * 3. Theme default -> Owner's bound Lyria exclusive track for `config.theme` FIRST,
 *    then built-in CC0 fallback track.
 */
export function resolveCinemaTrack(
  config: Pick<CinemaConfigDTO, 'theme' | 'musicTrackId'>,
  availableTracks: CinemaAudioTrackDTO[] = BUILTIN_CINEMA_TRACKS,
): CinemaAudioTrackDTO | null {
  if (config.musicTrackId === 'none') return null;
  if (config.musicTrackId) {
    const found = availableTracks.find((t) => t.id === config.musicTrackId);
    if (found) return found;
  }

  // Prefer owner's exclusive track bound to this theme slot (e.g. Lyria City Lights / Beyond the Mountains / The Days We Keep)
  const boundCustom = availableTracks.find((t) => t.source === 'custom' && t.boundTheme === config.theme);
  if (boundCustom) return boundCustom;

  const defaultId = CINEMA_THEMES[config.theme].defaultTrackId;
  return (
    availableTracks.find((t) => t.id === defaultId) ??
    BUILTIN_CINEMA_TRACKS.find((t) => t.id === defaultId) ??
    null
  );
}

export function formatCinemaDuration(ms: number): string {
  const safeSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function isPortraitAsset(asset: Pick<MediaAssetDTO, 'aspectRatio' | 'frameClass'>): boolean {
  return asset.frameClass === 'portrait' || asset.frameClass === 'ultra_tall' || asset.aspectRatio < 0.88;
}

export function isPanoramaAsset(asset: Pick<MediaAssetDTO, 'aspectRatio' | 'frameClass'>): boolean {
  return asset.frameClass === 'panorama' || asset.aspectRatio >= 2.05;
}

function scoreObjectiveFrame(asset: MediaAssetDTO, orderIndex: number, totalCount: number): number {
  let score = 0;
  const ar = asset.aspectRatio;
  if (ar >= 1.25 && ar <= 1.9) score += 45;
  else if (ar >= 1.0 && ar < 2.1) score += 32;
  else if (ar >= 2.1) score += 26;
  else if (ar >= 0.58) score += 22;
  else score += 10;

  if (asset.width >= 2400 || asset.height >= 2400) score += 20;
  else if (asset.width >= 1600 || asset.height >= 1600) score += 14;
  else if (asset.width >= 960 || asset.height >= 960) score += 8;

  if (totalCount > 2) {
    const posRatio = orderIndex / (totalCount - 1);
    score += (1 - Math.abs(posRatio - 0.65)) * 8;
  }
  return score;
}

/**
 * Selects a curated subset when an event contains very many photos (> theme.maxCuratedPhotos),
 * preserving cover, all highlights, chapter anchors, and even temporal distribution —
 * while small/medium events (<= maxCuratedPhotos) keep every photo without filler.
 */
function selectCuratedPhotoPool(
  orderedAssets: MediaAssetDTO[],
  coverId: string,
  highlightSet: Set<string>,
  chapterAssetIds: Set<string>,
  maxCount: number,
): MediaAssetDTO[] {
  if (orderedAssets.length <= maxCount) return orderedAssets;

  const mustKeep = new Set<string>([coverId]);
  for (const id of highlightSet) mustKeep.add(id);
  for (const id of chapterAssetIds) mustKeep.add(id);

  const selected = new Set<string>(mustKeep);
  const candidates = orderedAssets.filter((a) => !selected.has(a.id));
  const remainingSlots = Math.max(0, maxCount - selected.size);

  if (remainingSlots > 0 && candidates.length > 0) {
    const step = candidates.length / remainingSlots;
    for (let i = 0; i < remainingSlots; i++) {
      const pick = candidates[Math.min(candidates.length - 1, Math.floor(i * step))];
      if (pick) selected.add(pick.id);
    }
  }

  return orderedAssets.filter((a) => selected.has(a.id));
}

/**
 * Builds distinct camera grammar per shot type & style preset —
 * ensuring consecutive shots NEVER repeat identical mechanical Ken Burns zooms.
 */
function buildCameraMotion(
  asset: MediaAssetDTO,
  style: CinemaMotionStyle,
  slotIndex: number,
): CinemaMotionSpec {
  const fx = Math.max(0.18, Math.min(0.82, asset.focal?.x ?? 0.5));
  const fy = Math.max(0.18, Math.min(0.82, asset.focal?.y ?? 0.5));
  const dir = slotIndex % 2 === 0 ? 1 : -1;
  const biasX = (0.5 - fx) * 3.0;
  const biasY = (0.5 - fy) * 2.4;

  switch (style) {
    case 'still_breath':
      return {
        style,
        fromScale: 1.0,
        toScale: 1.018,
        fromX: 0,
        toX: 0,
        fromY: 0,
        toY: -0.35,
      };
    case 'pull_reveal':
      return {
        style,
        fromScale: 1.095,
        toScale: 1.005,
        fromX: biasX * 0.7,
        toX: 0,
        fromY: biasY * 0.6,
        toY: 0,
      };
    case 'lateral_pan':
      return {
        style,
        fromScale: isPanoramaAsset(asset) ? 1.12 : 1.085,
        toScale: isPanoramaAsset(asset) ? 1.12 : 1.085,
        fromX: -dir * (isPanoramaAsset(asset) ? 5.6 : 3.8),
        toX: dir * (isPanoramaAsset(asset) ? 5.6 : 3.8),
        fromY: biasY * 0.4,
        toY: biasY * 0.4,
      };
    case 'detail_crop':
      // Authentic tight framing anchored to focal point without altering original pixels
      return {
        style,
        fromScale: 1.18,
        toScale: 1.24,
        fromX: biasX * 1.4 - dir * 1.2,
        toX: biasX * 1.4 + dir * 1.4,
        fromY: biasY * 1.2,
        toY: biasY * 1.2 - 0.6,
      };
    case 'beat_hold':
      return {
        style,
        fromScale: 1.025,
        toScale: 1.055,
        fromX: biasX * 0.5 - dir * 1.1,
        toX: biasX * 0.5 + dir * 1.1,
        fromY: biasY * 0.3,
        toY: biasY * 0.3,
      };
    case 'slow_push':
    default:
      return {
        style: 'slow_push',
        fromScale: 1.0,
        toScale: isPortraitAsset(asset) ? 1.032 : 1.068,
        fromX: biasX * 0.4,
        toX: biasX * 0.8,
        fromY: biasY * 0.3,
        toY: biasY * 0.7,
      };
  }
}

/**
 * Aligns a scene boundary to real analyzed beats/accents (or verifiable fallback beat markers)
 * within a musical dwell window so key transitions land on true rhythmic accents.
 */
function snapEndToMusicalBeat(
  startMs: number,
  rawDurationMs: number,
  track: CinemaAudioTrackDTO | null,
  audioOffsetMs: number,
  preferAccent: boolean,
): { durationMs: number; snapped: boolean } {
  const minDur = Math.max(1700, Math.round(rawDurationMs * 0.78));
  const maxDur = Math.round(rawDurationMs * 1.24);
  const rawEnd = startMs + rawDurationMs;

  const markers =
    preferAccent && track?.accentMarkersMs && track.accentMarkersMs.length >= 2
      ? track.accentMarkersMs
      : track?.beatMarkersMs;

  if (!track || !markers || markers.length < 2 || !track.durationMs || track.durationMs < 2000) {
    return { durationMs: Math.round(rawDurationMs), snapped: false };
  }

  const loopLen = track.durationMs;
  const timelineStartInAudio = startMs + audioOffsetMs;
  const cycleStart = Math.floor(Math.max(0, timelineStartInAudio) / loopLen);

  let bestEnd: number | null = null;
  let bestDist = Infinity;

  for (let cycle = cycleStart; cycle <= cycleStart + 2; cycle++) {
    const cycleBase = cycle * loopLen - audioOffsetMs;
    for (const m of markers) {
      const candidate = cycleBase + m;
      const dur = candidate - startMs;
      if (dur >= minDur && dur <= maxDur) {
        const dist = Math.abs(candidate - rawEnd);
        if (dist < bestDist) {
          bestDist = dist;
          bestEnd = candidate;
        }
      }
    }
  }

  if (bestEnd !== null) {
    return { durationMs: Math.round(bestEnd - startMs), snapped: true };
  }
  return { durationMs: Math.round(rawDurationMs), snapped: false };
}

/**
 * Chooses an optimal soundtrack starting offset so shorter films align their Hero climax
 * near a real musical energy swell without abrupt mid-bar starts or needless looping.
 */
function selectAudioSegmentStartMs(
  estimatedFilmDurationMs: number,
  track: CinemaAudioTrackDTO | null,
): number {
  if (!track || !track.durationMs) return 0;
  const baseStart = track.recommendedSegmentStartMs ?? 0;

  // Preserve the natural crafted opening of ~1-minute cinematic cues.
  // Only jump to a mid-track segment when a long soundtrack (>= 2 min and >= 2.2x the film)
  // would otherwise leave the entire film inside an extended intro.
  if (
    track.durationMs >= 120000 &&
    track.durationMs >= estimatedFilmDurationMs * 2.2 &&
    track.energyPeaksMs &&
    track.energyPeaksMs.length > 0
  ) {
    const targetHeroTime = estimatedFilmDurationMs * 0.68;
    const candidatePeak = track.energyPeaksMs.find(
      (pk) => pk >= targetHeroTime && pk + estimatedFilmDurationMs * 0.34 <= track.durationMs!,
    );
    if (candidatePeak !== undefined) {
      const rawStart = Math.max(baseStart, candidatePeak - targetHeroTime);
      // Snap segment start to nearest downbeat accent if available
      const accents = track.accentMarkersMs ?? track.beatMarkersMs ?? [];
      if (accents.length > 0) {
        let nearest = accents[0];
        let bestD = Infinity;
        for (const a of accents) {
          const d = Math.abs(a - rawStart);
          if (d < bestD) {
            bestD = d;
            nearest = a;
          }
        }
        if (nearest + estimatedFilmDurationMs <= track.durationMs) {
          return Math.round(nearest);
        }
      }
      return Math.round(rawStart);
    }
  }
  return Math.round(baseStart);
}

export type CinemaImageTierCap = 'preview' | 'display' | 'viewer' | 'viewer_hd';

export function selectCinemaImageUrl(
  asset: MediaAssetDTO,
  preferCompact = false,
  maxTier?: CinemaImageTierCap,
): string {
  const allowHd = maxTier === 'viewer_hd';
  const usable = asset.variants.filter(
    (v) =>
      v.purpose !== 'original' &&
      v.purpose !== 'ambient' &&
      (allowHd || v.purpose !== 'viewer_hd'),
  );
  if (usable.length === 0) return asset.thumb || asset.lqip;

  const byPurpose = (p: string) => usable.find((v) => v.purpose === p);

  if (maxTier === 'preview' || (preferCompact && !maxTier)) {
    const preview = byPurpose('preview') ?? usable.find((v) => v.w >= 900);
    return preview?.src ?? usable[usable.length - 1].src;
  }

  if (maxTier === 'viewer_hd') {
    const best =
      byPurpose('viewer_hd') ??
      byPurpose('viewer') ??
      byPurpose('display') ??
      byPurpose('preview');
    return best?.src ?? usable[usable.length - 1].src;
  }

  if (maxTier === 'viewer') {
    const best = byPurpose('viewer') ?? byPurpose('display') ?? byPurpose('preview');
    return best?.src ?? usable[usable.length - 1].src;
  }

  const display = byPurpose('display') ?? byPurpose('viewer') ?? byPurpose('preview');
  return display?.src ?? usable[usable.length - 1].src;
}

export function buildOpeningEyebrow(event: MemoryEventDTO): string {
  const parts: string[] = [];
  if (event.date.precision !== 'unknown') {
    parts.push(formatEventDateLong(event));
  }
  if (event.place?.name) {
    const region = event.place.region?.trim();
    if (region && region !== event.place.name) {
      parts.push(region.includes(event.place.name) ? region : `${event.place.name} · ${region}`);
    } else {
      parts.push(event.place.name);
    }
  }
  return parts.join(' · ');
}

/**
 * Pure, deterministic Memory Cinema Narrative & Shot-Sequence Director (Phase 08.3.1 Track B & C).
 * Shared by backend catalog duration previews and frontend real-time playback engine.
 */
export function buildCinemaTimeline(params: {
  event: MemoryEventDTO;
  assets: MediaAssetDTO[];
  config?: CinemaConfigDTO | null;
  availableTracks?: CinemaAudioTrackDTO[];
}): CinemaTimelineDTO {
  const { event, assets } = params;
  const config = params.config ?? createDefaultCinemaConfig(event);
  const themeSpec = CINEMA_THEMES[config.theme] ?? CINEMA_THEMES.everyday_moments;
  const paceFactor = CINEMA_PACE_META[config.pace]?.factor ?? 1.0;
  const tracks = params.availableTracks ?? BUILTIN_CINEMA_TRACKS;
  const track = resolveCinemaTrack(config, tracks);

  // 1. Order & select assets honoring reel-specific assetOrder (allowing explicit participation selection)
  // or fallback to owner's memory_assets.sort_order when assetOrder is null/empty.
  const visibleAssets = assets.filter((a) => a.role !== 'hidden');
  let orderedAssets = [...visibleAssets];
  if (config.assetOrder && config.assetOrder.length > 0) {
    const byId = new Map(visibleAssets.map((a) => [a.id, a]));
    const seen = new Set<string>();
    const custom: MediaAssetDTO[] = [];
    for (const id of config.assetOrder) {
      const a = byId.get(id);
      if (a && !seen.has(id)) {
        seen.add(id);
        custom.push(a);
      }
    }
    if (custom.length > 0) {
      orderedAssets = custom;
    }
  }

  const filmTitle = (config.titleOverride?.trim() || event.title).trim();
  const openingEyebrow = buildOpeningEyebrow(event);
  const openingSubtitle = config.openingText?.trim() || event.summary?.trim() || '' || undefined;
  const endingSubtitle = config.endingText?.trim() || '' || undefined;

  if (orderedAssets.length === 0) {
    const openDur = Math.round(themeSpec.establishingMs * paceFactor);
    const endDur = Math.round(themeSpec.closingMs * paceFactor);
    return {
      memoryId: event.id,
      slug: event.slug,
      filmTitle,
      theme: themeSpec.id,
      pace: config.pace,
      track,
      audioSegmentStartMs: 0,
      totalDurationMs: openDur + endDur,
      photoCount: 0,
      includedPhotoCount: 0,
      highlightCount: 0,
      scenes: [
        {
          id: `${event.id}-opening`,
          index: 0,
          act: 'opening',
          shotType: 'establishing',
          layout: 'opening_hero',
          startMs: 0,
          endMs: openDur,
          durationMs: openDur,
          transitionMs: themeSpec.transitionMs,
          transitionStyle: themeSpec.transitionStyle,
          assets: [],
          motions: [],
          title: filmTitle,
          eyebrow: openingEyebrow || undefined,
          subtitle: openingSubtitle,
          beatSnapped: false,
        },
        {
          id: `${event.id}-ending`,
          index: 1,
          act: 'ending',
          shotType: 'closing',
          layout: 'ending_card',
          startMs: openDur,
          endMs: openDur + endDur,
          durationMs: endDur,
          transitionMs: themeSpec.transitionMs,
          transitionStyle: 'dip',
          assets: [],
          motions: [],
          title: filmTitle,
          eyebrow: openingEyebrow || undefined,
          subtitle: endingSubtitle,
          beatSnapped: false,
        },
      ],
      chapters: [],
      beatSyncMode: 'timed',
    };
  }

  const coverAsset =
    (event.coverId ? orderedAssets.find((a) => a.id === event.coverId) : undefined) ?? orderedAssets[0];

  const explicitHighlightSet = new Set<string>(
    config.highlightIds && config.highlightIds.length > 0
      ? config.highlightIds.filter((id) => orderedAssets.some((a) => a.id === id))
      : orderedAssets.filter((a) => a.role === 'highlight' || a.role === 'hero').map((a) => a.id),
  );

  const chapterByAssetId = new Map<string, CinemaChapterDTO>();
  for (const ch of config.chapters) {
    if (ch.title.trim() && ch.startAssetId && !chapterByAssetId.has(ch.startAssetId)) {
      chapterByAssetId.set(ch.startAssetId, ch);
    }
  }

  // Selective curation when an event has many photos (respecting cover, highlights & chapters)
  const curatedPool = selectCuratedPhotoPool(
    orderedAssets,
    coverAsset.id,
    explicitHighlightSet,
    new Set(chapterByAssetId.keys()),
    themeSpec.maxCuratedPhotos,
  );

  // Reserve 1–2 Hero climax shots
  const maxHeroes = curatedPool.length >= 6 ? 2 : 1;
  let heroAssets: MediaAssetDTO[];
  if (explicitHighlightSet.size > 0) {
    const explicitList = curatedPool.filter((a) => explicitHighlightSet.has(a.id));
    const nonCoverExplicit = explicitList.filter((a) => a.id !== coverAsset.id);
    const pool = nonCoverExplicit.length > 0 ? nonCoverExplicit : explicitList;
    heroAssets = [...pool]
      .sort(
        (a, b) =>
          scoreObjectiveFrame(b, curatedPool.indexOf(b), curatedPool.length) -
          scoreObjectiveFrame(a, curatedPool.indexOf(a), curatedPool.length),
      )
      .slice(0, maxHeroes);
    heroAssets.sort((a, b) => curatedPool.indexOf(a) - curatedPool.indexOf(b));
  } else {
    const nonCover = curatedPool.filter((a) => a.id !== coverAsset.id);
    const pool = nonCover.length > 0 ? nonCover : curatedPool;
    heroAssets = [...pool]
      .sort(
        (a, b) =>
          scoreObjectiveFrame(b, curatedPool.indexOf(b), curatedPool.length) -
          scoreObjectiveFrame(a, curatedPool.indexOf(a), curatedPool.length),
      )
      .slice(0, maxHeroes);
    heroAssets.sort((a, b) => curatedPool.indexOf(a) - curatedPool.indexOf(b));
  }

  const heroIdSet = new Set(heroAssets.map((a) => a.id));
  const journeyAssets = curatedPool.filter((a) => {
    if (heroIdSet.has(a.id)) return false;
    if (curatedPool.length >= 2 && a.id === coverAsset.id) return false;
    return true;
  });

  interface SceneDraft {
    id: string;
    act: CinemaSceneDTO['act'];
    shotType: CinemaShotType;
    layout: CinemaSceneDTO['layout'];
    rawDurationMs: number;
    transitionStyle: CinemaSceneDTO['transitionStyle'];
    assets: MediaAssetDTO[];
    motions: CinemaMotionSpec[];
    title?: string;
    subtitle?: string;
    eyebrow?: string;
    caption?: string;
    chapterId?: string;
    chapterTitle?: string;
    preferAccentSnap?: boolean;
  }

  const drafts: SceneDraft[] = [];
  let motionSlot = 0;
  const shortScale = curatedPool.length <= 2 ? 0.88 : 1.0;

  // --- SHOT 1: ESTABLISHING SHOT (Opening) ---
  const establishingMotion: CinemaMotionStyle =
    themeSpec.id === 'into_nature'
      ? 'pull_reveal'
      : themeSpec.id === 'urban_light'
        ? 'beat_hold'
        : 'still_breath';

  drafts.push({
    id: `${event.slug}-establishing`,
    act: 'opening',
    shotType: 'establishing',
    layout: 'opening_hero',
    rawDurationMs: themeSpec.establishingMs * paceFactor * shortScale,
    transitionStyle: themeSpec.id === 'urban_light' ? 'dip' : themeSpec.transitionStyle,
    assets: [coverAsset],
    motions: [buildCameraMotion(coverAsset, establishingMotion, motionSlot++)],
    title: filmTitle,
    eyebrow: openingEyebrow || undefined,
    subtitle: openingSubtitle,
    preferAccentSnap: true,
  });

  // --- MIDDLE SEQUENCE: DYNAMIC SHOT GRAMMAR PER STYLE ---
  let i = 0;
  let journeyBeatIdx = 0;
  while (i < journeyAssets.length) {
    const current = journeyAssets[i];
    const chapter = chapterByAssetId.get(current.id);
    if (chapter) {
      drafts.push({
        id: `${event.slug}-ch-${chapter.id}`,
        act: 'chapter',
        shotType: 'chapter',
        layout: 'chapter_card',
        rawDurationMs: themeSpec.chapterMs * paceFactor,
        transitionStyle: 'dip',
        assets: [current],
        motions: [buildCameraMotion(current, 'still_breath', motionSlot++)],
        chapterId: chapter.id,
        chapterTitle: chapter.title.trim(),
        title: chapter.title.trim(),
      });
    }

    const next = journeyAssets[i + 1];
    const nextHasChapter = next ? chapterByAssetId.has(next.id) : false;

    // 1. Consecutive Portrait Diptych (all themes, preserving full portrait frames)
    if (
      next &&
      !nextHasChapter &&
      isPortraitAsset(current) &&
      isPortraitAsset(next) &&
      current.frameClass !== 'ultra_tall' &&
      next.frameClass !== 'ultra_tall'
    ) {
      const cap = [current.caption.trim(), next.caption.trim()].filter(Boolean).join(' · ') || undefined;
      drafts.push({
        id: `${event.slug}-diptych-${current.id}-${next.id}`,
        act: 'journey',
        shotType: 'diptych',
        layout: 'diptych',
        rawDurationMs: themeSpec.diptychMs * paceFactor,
        transitionStyle: themeSpec.transitionStyle,
        assets: [current, next],
        motions: [
          buildCameraMotion(current, 'still_breath', motionSlot++),
          buildCameraMotion(next, 'slow_push', motionSlot++),
        ],
        caption: cap,
      });
      i += 2;
      journeyBeatIdx++;
      continue;
    }

    // 2. Everyday Moments Editorial Art-Book Spread (pairs two complementary frames into an asymmetric book spread!)
    if (
      themeSpec.favorDiptychSpreads &&
      next &&
      !nextHasChapter &&
      !isPanoramaAsset(current) &&
      !isPanoramaAsset(next) &&
      journeyBeatIdx % 2 === 0
    ) {
      const cap = [current.caption.trim(), next.caption.trim()].filter(Boolean).join(' · ') || undefined;
      drafts.push({
        id: `${event.slug}-spread-${current.id}-${next.id}`,
        act: 'journey',
        shotType: 'diptych',
        layout: 'editorial_spread',
        rawDurationMs: themeSpec.diptychMs * paceFactor,
        transitionStyle: themeSpec.transitionStyle,
        assets: [current, next],
        motions: [
          buildCameraMotion(current, 'still_breath', motionSlot++),
          buildCameraMotion(next, 'slow_push', motionSlot++),
        ],
        caption: cap,
      });
      i += 2;
      journeyBeatIdx++;
      continue;
    }

    // 3. Panorama Sweep
    if (isPanoramaAsset(current)) {
      drafts.push({
        id: `${event.slug}-pano-${current.id}`,
        act: 'journey',
        shotType: 'establishing',
        layout: 'panorama_pan',
        rawDurationMs: themeSpec.panoramaMs * paceFactor,
        transitionStyle: themeSpec.transitionStyle,
        assets: [current],
        motions: [buildCameraMotion(current, 'lateral_pan', motionSlot++)],
        caption: current.caption.trim() || undefined,
      });
      i += 1;
      journeyBeatIdx++;
      continue;
    }

    // 4. Portrait Shot (full vertical frame, never forcibly cropped to landscape)
    if (isPortraitAsset(current)) {
      drafts.push({
        id: `${event.slug}-portrait-${current.id}`,
        act: 'journey',
        shotType: 'portrait',
        layout: 'portrait_framed',
        rawDurationMs: themeSpec.journeySingleMs * paceFactor,
        transitionStyle: themeSpec.transitionStyle,
        assets: [current],
        motions: [
          buildCameraMotion(
            current,
            themeSpec.id === 'into_nature' ? 'still_breath' : 'slow_push',
            motionSlot++,
          ),
        ],
        caption: current.caption.trim() || undefined,
      });
      i += 1;
      journeyBeatIdx++;
      continue;
    }

    // 5. Urban Light Detail Shot (authentic close-up crop on high-res photos, alternating with lateral pans)
    if (themeSpec.allowDetailShots && current.width >= 1200 && journeyBeatIdx % 2 === 1) {
      drafts.push({
        id: `${event.slug}-detail-${current.id}`,
        act: 'journey',
        shotType: 'detail',
        layout: 'detail_focus',
        rawDurationMs: themeSpec.detailShotMs * paceFactor,
        transitionStyle: 'cut',
        assets: [current],
        motions: [buildCameraMotion(current, 'detail_crop', motionSlot++)],
        caption: current.caption.trim() || undefined,
      });
      i += 1;
      journeyBeatIdx++;
      continue;
    }

    // 6. Standard Landscape Shot with varied, style-specific camera grammar
    const landscapeMotion: CinemaMotionStyle =
      themeSpec.id === 'urban_light'
        ? journeyBeatIdx % 3 === 0
          ? 'lateral_pan'
          : 'beat_hold'
        : themeSpec.id === 'into_nature'
          ? journeyBeatIdx % 2 === 0
            ? 'pull_reveal'
            : 'slow_push'
          : journeyBeatIdx % 2 === 0
            ? 'still_breath'
            : 'slow_push';

    // Rhythm curve: slight momentum acceleration mid-sequence for Urban Light, calm consistency for Into Nature
    const rhythmScale =
      themeSpec.id === 'urban_light' && journeyAssets.length >= 3 && journeyBeatIdx >= 1 ? 0.9 : 1.0;

    drafts.push({
      id: `${event.slug}-single-${current.id}`,
      act: 'journey',
      shotType: 'establishing',
      layout: 'single_full',
      rawDurationMs: themeSpec.journeySingleMs * paceFactor * rhythmScale,
      transitionStyle: themeSpec.transitionStyle,
      assets: [current],
      motions: [buildCameraMotion(current, landscapeMotion, motionSlot++)],
      caption: current.caption.trim() || undefined,
    });
    i += 1;
    journeyBeatIdx++;
  }

  // --- HERO SHOT CLIMAX ---
  for (const hAsset of heroAssets) {
    const chapter = chapterByAssetId.get(hAsset.id);
    if (chapter) {
      drafts.push({
        id: `${event.slug}-ch-${chapter.id}`,
        act: 'chapter',
        shotType: 'chapter',
        layout: 'chapter_card',
        rawDurationMs: themeSpec.chapterMs * paceFactor,
        transitionStyle: 'dip',
        assets: [hAsset],
        motions: [buildCameraMotion(hAsset, 'still_breath', motionSlot++)],
        chapterId: chapter.id,
        chapterTitle: chapter.title.trim(),
        title: chapter.title.trim(),
      });
    }

    const heroMotion: CinemaMotionStyle =
      themeSpec.id === 'urban_light'
        ? 'slow_push'
        : themeSpec.id === 'into_nature'
          ? 'pull_reveal'
          : 'still_breath';

    drafts.push({
      id: `${event.slug}-hero-${hAsset.id}`,
      act: 'highlight',
      shotType: 'hero',
      layout: isPortraitAsset(hAsset) ? 'portrait_framed' : 'highlight_showcase',
      rawDurationMs: themeSpec.heroShotMs * paceFactor * shortScale,
      transitionStyle: themeSpec.id === 'urban_light' ? 'dip' : themeSpec.transitionStyle,
      assets: [hAsset],
      motions: [buildCameraMotion(hAsset, heroMotion, motionSlot++)],
      eyebrow: explicitHighlightSet.has(hAsset.id) ? '精选瞬间' : undefined,
      caption: hAsset.caption.trim() || undefined,
      preferAccentSnap: true,
    });
  }

  // --- CLOSING SHOT (Ending) ---
  const closingBackdrop = heroAssets[heroAssets.length - 1] ?? coverAsset;
  drafts.push({
    id: `${event.slug}-closing`,
    act: 'ending',
    shotType: 'closing',
    layout: 'ending_card',
    rawDurationMs: themeSpec.closingMs * paceFactor * shortScale,
    transitionStyle: themeSpec.id === 'into_nature' ? 'dissolve' : 'dip',
    assets: [closingBackdrop],
    motions: [
      {
        style: 'still_breath',
        fromScale: 1.03,
        toScale: 1.0,
        fromX: 0,
        toX: 0,
        fromY: 0,
        toY: 0,
      },
    ],
    title: filmTitle,
    eyebrow: openingEyebrow || undefined,
    subtitle: endingSubtitle,
  });

  // Estimate total duration to choose optimal audio segment start for long soundtracks
  const roughTotalMs = drafts.reduce((sum, d) => sum + d.rawDurationMs, 0);
  const audioSegmentStartMs = selectAudioSegmentStartMs(roughTotalMs, track);

  // Compile exact timestamps aligned to real audio beats/accents
  const scenes: CinemaSceneDTO[] = [];
  const chapters: CinemaTimelineDTO['chapters'] = [];
  let cursorMs = 0;
  let anySnapped = false;
  const totalShots = drafts.length;

  drafts.forEach((d, idx) => {
    const snapped =
      d.act === 'chapter'
        ? { durationMs: Math.round(d.rawDurationMs), snapped: false }
        : snapEndToMusicalBeat(
            cursorMs,
            d.rawDurationMs,
            track,
            audioSegmentStartMs,
            Boolean(d.preferAccentSnap),
          );
    if (snapped.snapped) anySnapped = true;

    const startMs = cursorMs;
    const endMs = startMs + snapped.durationMs;
    cursorMs = endMs;

    if (d.chapterId && d.chapterTitle) {
      chapters.push({
        id: d.chapterId,
        title: d.chapterTitle,
        startMs,
        sceneIndex: idx,
      });
    }

    scenes.push({
      id: d.id,
      index: idx,
      act: d.act,
      shotType: d.shotType,
      layout: d.layout,
      startMs,
      endMs,
      durationMs: snapped.durationMs,
      transitionMs: Math.min(themeSpec.transitionMs, Math.round(snapped.durationMs * 0.36)),
      transitionStyle: d.transitionStyle,
      assets: d.assets,
      motions: d.motions,
      title: d.title,
      subtitle: d.subtitle,
      eyebrow: d.eyebrow,
      caption: d.caption,
      chapterTitle: d.chapterTitle,
      shotNumberLabel: `${String(idx + 1).padStart(2, '0')} / ${String(totalShots).padStart(2, '0')}`,
      beatSnapped: snapped.snapped,
    });
  });

  const beatSyncMode: CinemaTimelineDTO['beatSyncMode'] =
    !track || !anySnapped ? 'timed' : track.analyzed ? 'analyzed_audio' : 'preset_markers';

  return {
    memoryId: event.id,
    slug: event.slug,
    filmTitle,
    theme: themeSpec.id,
    pace: config.pace,
    track,
    audioSegmentStartMs,
    totalDurationMs: cursorMs,
    photoCount: orderedAssets.length,
    includedPhotoCount: curatedPool.length,
    highlightCount: explicitHighlightSet.size,
    scenes,
    chapters,
    beatSyncMode,
  };
}

export function findSceneIndexAtTime(scenes: CinemaSceneDTO[], timeMs: number): number {
  if (scenes.length === 0) return 0;
  if (timeMs <= 0) return 0;
  for (let i = 0; i < scenes.length; i++) {
    if (timeMs < scenes[i].endMs) return i;
  }
  return scenes.length - 1;
}
