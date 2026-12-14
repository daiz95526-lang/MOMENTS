import { and, eq } from 'drizzle-orm';
import { fileTypeFromBuffer } from 'file-type';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import type { RequestActor } from '../auth/service';
import type { StorageDriver } from '../media/storage';
import { analyzeWavBuffer } from '../media/audioAnalysis';
import { buildAudioUrl } from '../../shared/mediaUrls';
import {
  BUILTIN_CINEMA_TRACKS,
  buildCinemaTimeline,
  CINEMA_THEMES,
  createDefaultCinemaConfig,
  LYRIA_SOUNDTRACK_SLOTS,
} from '../../shared/cinema';
import { eventSortDate } from '../../shared/format';
import { softDeleteEntity } from './trashService';
import type {
  AssetRole,
  CinemaAudioAnalysisDTO,
  CinemaAudioTrackDTO,
  CinemaChapterDTO,
  CinemaConfigDTO,
  CinemaFilmDTO,
  CinemaOverviewDTO,
  CinemaPace,
  CinemaScreeningItemDTO,
  CinemaThemeId,
  MediaAssetDTO,
  SiteAccessMode,
  StudioAudioLibraryDTO,
  StudioAudioTrackItemDTO,
  UpdateCinemaConfigInput,
} from '../../shared/types';
import { buildVisibleMemorySummaries, getSiteConfigRow } from './archiveService';
import { isOwnerActor } from '../auth/permissions';

export const MAX_CUSTOM_AUDIO_BYTES = 30 * 1024 * 1024; // 30 MB

const ALLOWED_AUDIO_MIMES = new Map<string, { ext: string; mime: string }>([
  ['audio/mpeg', { ext: 'mp3', mime: 'audio/mpeg' }],
  ['audio/wav', { ext: 'wav', mime: 'audio/wav' }],
  ['audio/wave', { ext: 'wav', mime: 'audio/wav' }],
  ['audio/x-wav', { ext: 'wav', mime: 'audio/wav' }],
  ['audio/vnd.wave', { ext: 'wav', mime: 'audio/wav' }],
  ['audio/ogg', { ext: 'ogg', mime: 'audio/ogg' }],
  ['audio/mp4', { ext: 'm4a', mime: 'audio/mp4' }],
  ['audio/x-m4a', { ext: 'm4a', mime: 'audio/mp4' }],
  ['audio/aac', { ext: 'aac', mime: 'audio/aac' }],
  ['audio/flac', { ext: 'flac', mime: 'audio/flac' }],
  ['audio/webm', { ext: 'webm', mime: 'audio/webm' }],
]);

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseThemeId(raw: string | null | undefined): CinemaThemeId | null {
  if (raw === 'urban_light' || raw === 'into_nature' || raw === 'everyday_moments') {
    return raw;
  }
  return null;
}

function rowToCinemaConfigDTO(row: typeof schema.memoryCinemaConfigs.$inferSelect): CinemaConfigDTO {
  const theme: CinemaThemeId = parseThemeId(row.theme) ?? 'everyday_moments';
  const pace: CinemaPace =
    row.pace === 'gentle' || row.pace === 'rhythmic' || row.pace === 'balanced' ? row.pace : 'balanced';
  return {
    presetKey: row.presetKey,
    presetLabel: row.presetLabel,
    titleOverride: row.titleOverride ?? null,
    openingText: row.openingText ?? null,
    endingText: row.endingText ?? null,
    theme,
    pace,
    musicTrackId: row.musicTrackId ?? null,
    chapters: safeJsonParse<CinemaChapterDTO[]>(row.chaptersJson, []),
    assetOrder: safeJsonParse<string[] | null>(row.assetOrderJson, null),
    highlightIds: safeJsonParse<string[] | null>(row.highlightIdsJson, null),
    isDefault: row.isDefault === 1,
    isCustom: true,
    updatedAt: row.updatedAt,
  };
}

function rowToAudioTrackDTO(r: typeof schema.cinemaAudioTracks.$inferSelect): CinemaAudioTrackDTO {
  const analysis = safeJsonParse<CinemaAudioAnalysisDTO | null>(r.analysisJson, null);
  const beatMarkers =
    analysis?.beatMarkersMs ?? safeJsonParse<number[] | undefined>(r.beatMarkersJson, undefined);
  return {
    id: r.id,
    title: r.title,
    artist: r.artist || '本地专属配乐',
    source: 'custom',
    isFallback: false,
    themeHint: parseThemeId(r.themeHint),
    boundTheme: parseThemeId(r.boundTheme),
    src: buildAudioUrl(r.id),
    durationMs: r.durationMs ?? null,
    bpm: analysis?.bpm ?? r.bpm ?? null,
    beatMarkersMs: beatMarkers,
    accentMarkersMs: analysis?.accentMarkersMs,
    energyPeaksMs: analysis?.energyPeaksMs,
    recommendedSegmentStartMs: analysis?.recommendedSegmentStartMs ?? 0,
    analyzed: Boolean(analysis && analysis.beatMarkersMs.length >= 2),
    license: 'Owner Local Audio (Private Vault)',
  };
}

export function canReadAudioTrack(
  actor: RequestActor,
  siteMode: SiteAccessMode,
  track: { visibility: string; deletedAt: string | null },
): boolean {
  if (track.deletedAt) return false;
  if (actor.authenticated && actor.role === 'owner') return true;
  if (siteMode === 'curated_public' && track.visibility === 'public') return true;
  return false;
}

export function listAvailableCinemaTracks(dbCtx: DbContext, actor: RequestActor): CinemaAudioTrackDTO[] {
  const cfg = getSiteConfigRow(dbCtx);
  const siteMode = cfg.accessMode as SiteAccessMode;
  const rows = dbCtx.db.select().from(schema.cinemaAudioTracks).all();
  const customTracks: CinemaAudioTrackDTO[] = rows
    .filter((r) => canReadAudioTrack(actor, siteMode, r))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(rowToAudioTrackDTO);

  return [...customTracks, ...BUILTIN_CINEMA_TRACKS];
}

export function sanitizeCinemaConfigForActor(
  cfg: CinemaConfigDTO,
  actor: RequestActor,
  visibleAssetIds: Set<string>,
  visibleTrackIds: Set<string>,
): CinemaConfigDTO {
  if (isOwnerActor(actor)) return cfg;
  const sanitizedMusicTrackId =
    cfg.musicTrackId === 'none'
      ? 'none'
      : cfg.musicTrackId && visibleTrackIds.has(cfg.musicTrackId)
        ? cfg.musicTrackId
        : null;
  const sanitizedChapters = (cfg.chapters ?? []).filter((ch) =>
    Boolean(ch.startAssetId && visibleAssetIds.has(ch.startAssetId)),
  );
  return {
    ...cfg,
    musicTrackId: sanitizedMusicTrackId,
    chapters: sanitizedChapters,
    assetOrder: cfg.assetOrder ? cfg.assetOrder.filter((id) => visibleAssetIds.has(id)) : null,
    highlightIds: cfg.highlightIds ? cfg.highlightIds.filter((id) => visibleAssetIds.has(id)) : null,
  };
}

function loadConfigsForMemory(
  dbCtx: DbContext,
  memoryRow: typeof schema.memories.$inferSelect,
  eventType: CinemaFilmDTO['event']['type'],
  actor: RequestActor,
  visibleAssetIds: Set<string>,
  visibleTrackIds: Set<string>,
): { activeConfig: CinemaConfigDTO; configs: CinemaConfigDTO[]; hasCustomConfig: boolean } {
  const rows = dbCtx.db
    .select()
    .from(schema.memoryCinemaConfigs)
    .where(eq(schema.memoryCinemaConfigs.memoryId, memoryRow.id))
    .all()
    .sort((a, b) => b.isDefault - a.isDefault || a.createdAt.localeCompare(b.createdAt));

  if (rows.length === 0) {
    const def: CinemaConfigDTO = { ...createDefaultCinemaConfig({ type: eventType }), isCustom: false };
    return { activeConfig: def, configs: [def], hasCustomConfig: false };
  }

  const configs = rows.map((r) =>
    sanitizeCinemaConfigForActor(rowToCinemaConfigDTO(r), actor, visibleAssetIds, visibleTrackIds),
  );
  const activeConfig = configs.find((c) => c.isDefault) ?? configs[0];
  return { activeConfig, configs, hasCustomConfig: true };
}

function pickPreviewCovers(cover: MediaAssetDTO | null, assets: MediaAssetDTO[]): MediaAssetDTO[] {
  const result: MediaAssetDTO[] = [];
  const seen = new Set<string>();
  const add = (a: MediaAssetDTO | null | undefined) => {
    if (!a || seen.has(a.id) || result.length >= 3) return;
    seen.add(a.id);
    result.push(a);
  };
  add(cover);
  // Prefer landscape / highlight frames for silent screening room hover preview
  const highlights = assets.filter((a) => a.role === 'highlight' || a.role === 'hero');
  for (const h of highlights) {
    if (h.aspectRatio >= 1.0) add(h);
  }
  for (const a of assets) {
    if (a.aspectRatio >= 1.1) add(a);
  }
  for (const a of assets) {
    add(a);
  }
  return result;
}

export function getCinemaOverview(dbCtx: DbContext, actor: RequestActor): CinemaOverviewDTO {
  const { scope, memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const tracks = listAvailableCinemaTracks(dbCtx, actor);

  const items: CinemaScreeningItemDTO[] = [];

  for (const m of memories) {
    if (m.visibleAssets.length === 0) continue;

    const assetDtos = m.visibleAssets
      .map(({ asset, link }) =>
        scope.toAuthorizedAssetDTO(asset, {
          eventId: m.dto.id,
          role: link.role as AssetRole,
          captionOverride: link.captionOverride,
        }),
      )
      .filter((dto): dto is MediaAssetDTO => dto !== null);
    if (assetDtos.length === 0) continue;

    const visibleAssetIds = new Set(assetDtos.map((a) => a.id));
    const visibleTrackIds = new Set(tracks.map((t) => t.id));
    const { activeConfig, configs, hasCustomConfig } = loadConfigsForMemory(
      dbCtx,
      m.row,
      m.dto.type,
      actor,
      visibleAssetIds,
      visibleTrackIds,
    );
    const timeline = buildCinemaTimeline({
      event: m.dto,
      assets: assetDtos,
      config: activeConfig,
      availableTracks: tracks,
    });

    const durationByTheme: Record<CinemaThemeId, number> = {
      urban_light:
        activeConfig.theme === 'urban_light'
          ? timeline.totalDurationMs
          : buildCinemaTimeline({
              event: m.dto,
              assets: assetDtos,
              config: { ...activeConfig, theme: 'urban_light' },
              availableTracks: tracks,
            }).totalDurationMs,
      into_nature:
        activeConfig.theme === 'into_nature'
          ? timeline.totalDurationMs
          : buildCinemaTimeline({
              event: m.dto,
              assets: assetDtos,
              config: { ...activeConfig, theme: 'into_nature' },
              availableTracks: tracks,
            }).totalDurationMs,
      everyday_moments:
        activeConfig.theme === 'everyday_moments'
          ? timeline.totalDurationMs
          : buildCinemaTimeline({
              event: m.dto,
              assets: assetDtos,
              config: { ...activeConfig, theme: 'everyday_moments' },
              availableTracks: tracks,
            }).totalDurationMs,
    };

    const recommended = Boolean(m.row.homeSceneRank !== null || m.row.featuredRank !== null);
    items.push({
      event: m.dto,
      recommended,
      activeConfig,
      configs,
      previewCovers: pickPreviewCovers(m.dto.cover, assetDtos),
      durationMs: timeline.totalDurationMs,
      durationByTheme,
      sceneCount: timeline.scenes.length,
      highlightCount: timeline.highlightCount,
      resolvedTheme: timeline.theme,
      resolvedTrackTitle: timeline.track?.title ?? null,
      hasCustomConfig,
    });
  }

  items.sort((a, b) => {
    const rankA = a.event.homeSceneRank ?? (a.recommended ? 50 : 999);
    const rankB = b.event.homeSceneRank ?? (b.recommended ? 50 : 999);
    if (rankA !== rankB) return rankA - rankB;
    const da = eventSortDate(a.event.date);
    const db = eventSortDate(b.event.date);
    if (da !== db) {
      if (da === null) return 1;
      if (db === null) return -1;
      return db.localeCompare(da);
    }
    return b.event.mediaCount - a.event.mediaCount;
  });

  const featured = items[0] ?? null;
  const totalPhotos = items.reduce((sum, it) => sum + it.event.mediaCount, 0);
  const totalDurationMs = items.reduce((sum, it) => sum + it.durationMs, 0);

  return {
    featured,
    items,
    tracks,
    stats: {
      totalFilms: items.length,
      totalPhotos,
      totalDurationMs,
    },
  };
}

export function getCinemaFilm(
  dbCtx: DbContext,
  actor: RequestActor,
  idOrSlug: string,
  presetKey?: string,
): CinemaFilmDTO | null {
  const { scope, memories } = buildVisibleMemorySummaries(dbCtx, actor);
  const found = memories.find((m) => m.row.id === idOrSlug || m.row.slug === idOrSlug);
  if (!found) return null;

  const assets = found.visibleAssets
    .map(({ asset, link }) =>
      scope.toAuthorizedAssetDTO(asset, {
        eventId: found.dto.id,
        role: link.role as AssetRole,
        captionOverride: link.captionOverride,
      }),
    )
    .filter((dto): dto is MediaAssetDTO => dto !== null);

  const tracks = listAvailableCinemaTracks(dbCtx, actor);
  const visibleAssetIds = new Set(assets.map((a) => a.id));
  const visibleTrackIds = new Set(tracks.map((t) => t.id));
  const { activeConfig: defaultConfig, configs } = loadConfigsForMemory(
    dbCtx,
    found.row,
    found.dto.type,
    actor,
    visibleAssetIds,
    visibleTrackIds,
  );
  const selectedConfig =
    (presetKey ? configs.find((c) => c.presetKey === presetKey) : undefined) ?? defaultConfig;

  return {
    event: found.dto,
    assets,
    activeConfig: selectedConfig,
    configs,
    tracks,
  };
}

function findMemoryRow(dbCtx: DbContext, idOrSlug: string) {
  const all = dbCtx.db.select().from(schema.memories).all();
  return all.find((m) => !m.deletedAt && (m.id === idOrSlug || m.slug === idOrSlug)) ?? null;
}

export function upsertCinemaConfig(
  dbCtx: DbContext,
  idOrSlug: string,
  input: UpdateCinemaConfigInput,
): { memoryId: string; slug: string; presetKey: string } {
  const mem = findMemoryRow(dbCtx, idOrSlug);
  if (!mem) {
    throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);
  }

  const presetKey = (input.presetKey?.trim() || 'default').slice(0, 48);
  const now = new Date().toISOString();

  const [existing] = dbCtx.db
    .select()
    .from(schema.memoryCinemaConfigs)
    .where(
      and(
        eq(schema.memoryCinemaConfigs.memoryId, mem.id),
        eq(schema.memoryCinemaConfigs.presetKey, presetKey),
      ),
    )
    .all();

  const defaultBase = createDefaultCinemaConfig({
    type: mem.eventType as CinemaFilmDTO['event']['type'],
  });

  const tx = dbCtx.sqlite.transaction(() => {
    const shouldMakeDefault =
      input.makeDefault === true ||
      (!existing &&
        dbCtx.db
          .select()
          .from(schema.memoryCinemaConfigs)
          .where(eq(schema.memoryCinemaConfigs.memoryId, mem.id))
          .all().length === 0);

    if (shouldMakeDefault) {
      dbCtx.db
        .update(schema.memoryCinemaConfigs)
        .set({ isDefault: 0, updatedAt: now })
        .where(eq(schema.memoryCinemaConfigs.memoryId, mem.id))
        .run();
    }

    if (existing) {
      const updates: Partial<typeof schema.memoryCinemaConfigs.$inferInsert> = {
        updatedAt: now,
      };
      if (input.presetLabel !== undefined)
        updates.presetLabel = input.presetLabel.trim() || existing.presetLabel;
      if (input.titleOverride !== undefined) updates.titleOverride = input.titleOverride?.trim() || null;
      if (input.openingText !== undefined) updates.openingText = input.openingText?.trim() || null;
      if (input.endingText !== undefined) updates.endingText = input.endingText?.trim() || null;
      if (input.theme !== undefined) updates.theme = input.theme;
      if (input.pace !== undefined) updates.pace = input.pace;
      if (input.musicTrackId !== undefined) updates.musicTrackId = input.musicTrackId || null;
      if (input.chapters !== undefined) updates.chaptersJson = JSON.stringify(input.chapters);
      if (input.assetOrder !== undefined) {
        updates.assetOrderJson = input.assetOrder ? JSON.stringify(input.assetOrder) : null;
      }
      if (input.highlightIds !== undefined) {
        updates.highlightIdsJson = input.highlightIds ? JSON.stringify(input.highlightIds) : null;
      }
      if (shouldMakeDefault) updates.isDefault = 1;

      dbCtx.db
        .update(schema.memoryCinemaConfigs)
        .set(updates)
        .where(eq(schema.memoryCinemaConfigs.id, existing.id))
        .run();
    } else {
      dbCtx.db
        .insert(schema.memoryCinemaConfigs)
        .values({
          id: ulid(),
          memoryId: mem.id,
          presetKey,
          presetLabel: input.presetLabel?.trim() || (presetKey === 'default' ? '默认影片' : presetKey),
          titleOverride: input.titleOverride?.trim() || null,
          openingText: input.openingText?.trim() || null,
          endingText: input.endingText?.trim() || null,
          theme: input.theme ?? defaultBase.theme,
          pace: input.pace ?? defaultBase.pace,
          musicTrackId: input.musicTrackId ?? null,
          chaptersJson: input.chapters ? JSON.stringify(input.chapters) : null,
          assetOrderJson: input.assetOrder ? JSON.stringify(input.assetOrder) : null,
          highlightIdsJson: input.highlightIds ? JSON.stringify(input.highlightIds) : null,
          isDefault: shouldMakeDefault ? 1 : 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
  });
  tx();

  return { memoryId: mem.id, slug: mem.slug, presetKey };
}

export function deleteCinemaPreset(
  dbCtx: DbContext,
  idOrSlug: string,
  presetKey: string,
): { memoryId: string; slug: string } {
  const mem = findMemoryRow(dbCtx, idOrSlug);
  if (!mem) {
    throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);
  }

  const tx = dbCtx.sqlite.transaction(() => {
    dbCtx.db
      .delete(schema.memoryCinemaConfigs)
      .where(
        and(
          eq(schema.memoryCinemaConfigs.memoryId, mem.id),
          eq(schema.memoryCinemaConfigs.presetKey, presetKey),
        ),
      )
      .run();

    const remaining = dbCtx.db
      .select()
      .from(schema.memoryCinemaConfigs)
      .where(eq(schema.memoryCinemaConfigs.memoryId, mem.id))
      .all();

    if (remaining.length > 0 && !remaining.some((r) => r.isDefault === 1)) {
      dbCtx.db
        .update(schema.memoryCinemaConfigs)
        .set({ isDefault: 1, updatedAt: new Date().toISOString() })
        .where(eq(schema.memoryCinemaConfigs.id, remaining[0].id))
        .run();
    }
  });
  tx();

  return { memoryId: mem.id, slug: mem.slug };
}

function parseWavDurationMs(buf: Buffer): number | null {
  if (buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 24 <= buf.length) {
      byteRate = buf.readUInt32LE(offset + 16);
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (byteRate > 0 && dataSize > 0) {
    return Math.round((dataSize / byteRate) * 1000);
  }
  return null;
}

export async function saveCustomAudioTrack(
  dbCtx: DbContext,
  storage: StorageDriver,
  input: {
    buffer: Buffer;
    filename: string;
    title?: string;
    artist?: string;
    boundTheme?: CinemaThemeId | null;
    durationMs?: number | null;
    analysis?: CinemaAudioAnalysisDTO | null;
  },
): Promise<CinemaAudioTrackDTO> {
  if (input.buffer.length === 0) {
    throw new Error('EMPTY_AUDIO_FILE');
  }
  if (input.buffer.length > MAX_CUSTOM_AUDIO_BYTES) {
    throw new Error('AUDIO_TOO_LARGE');
  }

  const detected = await fileTypeFromBuffer(input.buffer);
  let resolved = detected ? ALLOWED_AUDIO_MIMES.get(detected.mime) : undefined;

  if (
    !resolved &&
    input.buffer.length >= 12 &&
    input.buffer.toString('ascii', 0, 4) === 'RIFF' &&
    input.buffer.toString('ascii', 8, 12) === 'WAVE'
  ) {
    resolved = { ext: 'wav', mime: 'audio/wav' };
  }

  if (!resolved) {
    throw new Error('UNSUPPORTED_AUDIO_FORMAT');
  }

  const id = ulid();
  const storageKey = `audio/${id}.${resolved.ext}`;
  const stored = await storage.putBuffer(storageKey, input.buffer);

  const cleanBase = input.filename
    .replace(/\.[^.]+$/, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim();
  const title = (input.title?.trim() || cleanBase || '本地专属配乐').slice(0, 80);
  const artist = (input.artist?.trim() || '本地专属配乐').slice(0, 80);

  // Run real backend WAV DSP beat/energy analysis if client didn't already supply WebAudio analysis
  let analysis: CinemaAudioAnalysisDTO | null = input.analysis ?? null;
  let durationMs: number | null =
    input.durationMs && input.durationMs > 0 ? Math.round(input.durationMs) : null;

  if (resolved.ext === 'wav') {
    const wavAnalysis = analyzeWavBuffer(input.buffer);
    if (wavAnalysis) {
      if (!analysis) {
        analysis = {
          bpm: wavAnalysis.bpm,
          beatMarkersMs: wavAnalysis.beatMarkersMs,
          accentMarkersMs: wavAnalysis.accentMarkersMs,
          energyPeaksMs: wavAnalysis.energyPeaksMs,
          recommendedSegmentStartMs: wavAnalysis.recommendedSegmentStartMs,
        };
      }
      if (!durationMs) durationMs = wavAnalysis.durationMs;
    } else if (!durationMs) {
      durationMs = parseWavDurationMs(input.buffer);
    }
  }

  const boundTheme = parseThemeId(input.boundTheme);
  const now = new Date().toISOString();

  const tx = dbCtx.sqlite.transaction(() => {
    // Only one custom track binds to a given theme slot at a time (e.g. City Lights)
    if (boundTheme) {
      dbCtx.db
        .update(schema.cinemaAudioTracks)
        .set({ boundTheme: null, updatedAt: now })
        .where(eq(schema.cinemaAudioTracks.boundTheme, boundTheme))
        .run();
    }

    dbCtx.db
      .insert(schema.cinemaAudioTracks)
      .values({
        id,
        title,
        artist,
        themeHint: boundTheme,
        boundTheme,
        storageKey: stored.key,
        sha256: stored.sha256,
        mimeType: resolved.mime,
        byteSize: stored.byteSize,
        durationMs,
        bpm: analysis?.bpm ?? null,
        beatMarkersJson: analysis ? JSON.stringify(analysis.beatMarkersMs) : null,
        analysisJson: analysis ? JSON.stringify(analysis) : null,
        visibility: 'private',
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });
  tx();

  const [inserted] = dbCtx.db
    .select()
    .from(schema.cinemaAudioTracks)
    .where(eq(schema.cinemaAudioTracks.id, id))
    .all();

  return rowToAudioTrackDTO(inserted);
}

export function updateCustomAudioTrack(
  dbCtx: DbContext,
  trackId: string,
  patch: { title?: string; artist?: string; boundTheme?: CinemaThemeId | null },
): CinemaAudioTrackDTO | null {
  const [existing] = dbCtx.db
    .select()
    .from(schema.cinemaAudioTracks)
    .where(eq(schema.cinemaAudioTracks.id, trackId))
    .all();
  if (!existing || existing.deletedAt) return null;

  const now = new Date().toISOString();
  const tx = dbCtx.sqlite.transaction(() => {
    if (patch.boundTheme) {
      dbCtx.db
        .update(schema.cinemaAudioTracks)
        .set({ boundTheme: null, updatedAt: now })
        .where(eq(schema.cinemaAudioTracks.boundTheme, patch.boundTheme))
        .run();
    }
    const updates: Partial<typeof schema.cinemaAudioTracks.$inferInsert> = { updatedAt: now };
    if (patch.title !== undefined) updates.title = patch.title.trim() || existing.title;
    if (patch.artist !== undefined) updates.artist = patch.artist.trim();
    if (patch.boundTheme !== undefined) {
      updates.boundTheme = patch.boundTheme;
      if (patch.boundTheme) updates.themeHint = patch.boundTheme;
    }
    dbCtx.db
      .update(schema.cinemaAudioTracks)
      .set(updates)
      .where(eq(schema.cinemaAudioTracks.id, trackId))
      .run();
  });
  tx();

  const [updated] = dbCtx.db
    .select()
    .from(schema.cinemaAudioTracks)
    .where(eq(schema.cinemaAudioTracks.id, trackId))
    .all();
  return updated ? rowToAudioTrackDTO(updated) : null;
}

export function deleteCustomAudioTrack(dbCtx: DbContext, trackId: string): boolean {
  try {
    softDeleteEntity(dbCtx, 'audio', trackId);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('AUDIO_NOT_FOUND')) {
      return false;
    }
    throw err;
  }
}

export function getCustomAudioTrackRow(dbCtx: DbContext, trackId: string) {
  const [row] = dbCtx.db
    .select()
    .from(schema.cinemaAudioTracks)
    .where(eq(schema.cinemaAudioTracks.id, trackId))
    .all();
  return row ?? null;
}

/**
 * Restores system auto-choreography for a memory by removing custom cinema config rows
 * without touching any photos or audio files (Phase 08.4.2 Track C).
 */
export function resetCinemaConfigsForMemory(
  dbCtx: DbContext,
  idOrSlug: string,
): { memoryId: string; slug: string } {
  const mem = findMemoryRow(dbCtx, idOrSlug);
  if (!mem) {
    throw new Error(`MEMORY_NOT_FOUND: ${idOrSlug}`);
  }
  dbCtx.db.delete(schema.memoryCinemaConfigs).where(eq(schema.memoryCinemaConfigs.memoryId, mem.id)).run();
  return { memoryId: mem.id, slug: mem.slug };
}

/**
 * Unbinds any custom track from a cinema theme slot so the theme cleanly falls back
 * to its built-in CC0 soundtrack without deleting any audio file (Phase 08.4.2 Track D).
 */
export function restoreThemeFallbackAudio(dbCtx: DbContext, theme: CinemaThemeId): { theme: CinemaThemeId } {
  const now = new Date().toISOString();
  dbCtx.db
    .update(schema.cinemaAudioTracks)
    .set({ boundTheme: null, updatedAt: now })
    .where(eq(schema.cinemaAudioTracks.boundTheme, theme))
    .run();
  return { theme };
}

export function getStudioAudioLibrary(dbCtx: DbContext, actor: RequestActor): StudioAudioLibraryDTO {
  const cfg = getSiteConfigRow(dbCtx);
  const siteMode = cfg.accessMode as SiteAccessMode;
  const rows = dbCtx.db
    .select()
    .from(schema.cinemaAudioTracks)
    .all()
    .filter((r) => canReadAudioTrack(actor, siteMode, r))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const memories = dbCtx.db
    .select()
    .from(schema.memories)
    .all()
    .filter((m) => !m.deletedAt);
  const allConfigs = dbCtx.db.select().from(schema.memoryCinemaConfigs).all();
  const defaultCfgByMemory = new Map<string, typeof schema.memoryCinemaConfigs.$inferSelect>();
  for (const c of allConfigs) {
    const prev = defaultCfgByMemory.get(c.memoryId);
    if (!prev || c.isDefault > prev.isDefault) {
      defaultCfgByMemory.set(c.memoryId, c);
    }
  }

  const boundByTheme = new Map<CinemaThemeId, typeof schema.cinemaAudioTracks.$inferSelect>();
  for (const r of rows) {
    const t = parseThemeId(r.boundTheme);
    if (t && !boundByTheme.has(t)) boundByTheme.set(t, r);
  }

  const usageByTrackId = new Map<
    string,
    Array<{ memoryId: string; slug: string; title: string; usage: 'explicit' | 'theme_slot' }>
  >();
  const addUsage = (
    trackId: string,
    mem: typeof schema.memories.$inferSelect,
    usage: 'explicit' | 'theme_slot',
  ) => {
    const list = usageByTrackId.get(trackId) ?? [];
    if (!list.some((u) => u.memoryId === mem.id)) {
      list.push({ memoryId: mem.id, slug: mem.slug, title: mem.title, usage });
      usageByTrackId.set(trackId, list);
    }
  };

  for (const mem of memories) {
    const c = defaultCfgByMemory.get(mem.id);
    const theme: CinemaThemeId =
      parseThemeId(c?.theme) ??
      (mem.eventType === 'city'
        ? 'urban_light'
        : mem.eventType === 'nature'
          ? 'into_nature'
          : 'everyday_moments');

    if (c?.musicTrackId === 'none') continue;
    if (c?.musicTrackId) {
      addUsage(c.musicTrackId, mem, 'explicit');
    } else {
      const bound = boundByTheme.get(theme);
      if (bound) {
        addUsage(bound.id, mem, 'theme_slot');
      } else {
        addUsage(CINEMA_THEMES[theme].defaultTrackId, mem, 'theme_slot');
      }
    }
  }

  const customTracks: StudioAudioTrackItemDTO[] = rows.map((r) => ({
    ...rowToAudioTrackDTO(r),
    mimeType: r.mimeType,
    byteSize: r.byteSize,
    sha256: r.sha256 ?? null,
    createdAt: r.createdAt,
    usedByMemories: usageByTrackId.get(r.id) ?? [],
  }));

  const builtinTracks: StudioAudioTrackItemDTO[] = BUILTIN_CINEMA_TRACKS.map((b) => ({
    ...b,
    mimeType: 'audio/wav',
    byteSize: null,
    sha256: null,
    createdAt: null,
    usedByMemories: usageByTrackId.get(b.id) ?? [],
  }));

  const themeSlots = (['urban_light', 'into_nature', 'everyday_moments'] as CinemaThemeId[]).map((theme) => {
    const slot = LYRIA_SOUNDTRACK_SLOTS[theme];
    const themeSpec = CINEMA_THEMES[theme];
    const bound = boundByTheme.get(theme) ?? null;
    const fallback = BUILTIN_CINEMA_TRACKS.find((b) => b.id === slot.fallbackTrackId);
    return {
      theme,
      themeNameZh: themeSpec.nameZh,
      slotTitle: slot.slotTitle,
      targetBpmRange: slot.targetBpmRange,
      boundTrackId: bound?.id ?? null,
      boundTrackTitle: bound?.title ?? null,
      fallbackTrackId: slot.fallbackTrackId,
      fallbackTrackTitle: fallback?.title ?? slot.slotTitle,
      usingFallback: !bound,
    };
  });

  return { customTracks, builtinTracks, themeSlots };
}
