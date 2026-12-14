import { desc, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import { formatByteSize } from '../../shared/format';
import { CINEMA_THEMES } from '../../shared/cinema';
import {
  ALLOWED_DERIVATIVE_PURPOSES,
  buildDerivativeUrl,
  buildTrashPreviewUrl,
} from '../../shared/mediaUrls';
import type {
  CinemaThemeId,
  TrashEntityType,
  TrashImpactDTO,
  TrashItemDTO,
  TrashOverviewDTO,
  TrashRestoreResultDTO,
} from '../../shared/types';
import { getHomeCurationConfig } from './archiveService';
import { recommendCoverAsset } from './curationService';
import { recordAuditLog } from './auditService';

interface AssetTrashSnapshot {
  linkedMemories: Array<{
    memoryId: string;
    slug: string;
    title: string;
    wasCover: boolean;
  }>;
  wasFeatured: boolean;
  galleryRank: number | null;
  homeSceneCount: number;
  cinemaRefs: Array<{ memoryId: string; presetKey: string }>;
}

interface MemoryTrashSnapshot {
  slug: string;
  title: string;
  linkedAssetCount: number;
  coverAssetId: string | null;
  homeSceneRank: number | null;
  featuredRank: number | null;
  lifeStage: string | null;
  isMilestone: boolean;
}

interface AudioTrashSnapshot {
  title: string;
  boundTheme: CinemaThemeId | null;
  explicitConfigs: Array<{ configId: string; memoryId: string; memoryTitle: string; presetKey: string }>;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getDeleteImpact(
  dbCtx: DbContext,
  entityType: TrashEntityType,
  entityId: string,
): TrashImpactDTO {
  const homeCfg = getHomeCurationConfig(dbCtx);

  if (entityType === 'asset') {
    const [asset] = dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.id, entityId))
      .all();
    if (!asset || asset.deletedAt) {
      throw new Error(`ASSET_NOT_FOUND: ${entityId}`);
    }

    const versions = dbCtx.db
      .select()
      .from(schema.mediaFileVersions)
      .where(eq(schema.mediaFileVersions.assetId, asset.id))
      .all();
    const currentStill = versions.find((v) => v.isCurrent === 1) ?? versions[0];
    const byteSize = versions.reduce((sum, v) => sum + v.byteSize, 0);

    const activeMemories = dbCtx.db
      .select()
      .from(schema.memories)
      .all()
      .filter((m) => !m.deletedAt);
    const memById = new Map(activeMemories.map((m) => [m.id, m]));

    const links = dbCtx.db
      .select()
      .from(schema.memoryAssets)
      .where(eq(schema.memoryAssets.assetId, asset.id))
      .all();

    const affectedMemories = links
      .map((lk) => memById.get(lk.memoryId))
      .filter((m): m is typeof schema.memories.$inferSelect => !!m)
      .map((m) => ({
        id: m.id,
        slug: m.slug,
        title: m.title,
        isCover: m.coverAssetId === asset.id,
      }));

    const affectedHomeCuration = homeCfg.scenes.some((s) => s.coverAssetId === asset.id);
    const affectedFeaturedGallery = asset.isFeatured === 1;

    const allCinema = dbCtx.db.select().from(schema.memoryCinemaConfigs).all();
    const affectedCinemaConfigs: TrashImpactDTO['affectedCinemaConfigs'] = [];
    for (const c of allCinema) {
      const mem = memById.get(c.memoryId);
      if (!mem) continue;
      const order = safeParseJson<string[]>(c.assetOrderJson, []);
      const hi = safeParseJson<string[]>(c.highlightIdsJson, []);
      if (order.includes(asset.id) || hi.includes(asset.id)) {
        affectedCinemaConfigs.push({
          memoryId: mem.id,
          memoryTitle: mem.title,
          presetKey: c.presetKey,
        });
      }
    }

    const reassuranceNotes = [
      '此操作将照片移入回收站，不会删除保险库中的原始高分辨率文件。',
      '可随时在「回收站」中一键恢复照片及其所属记忆、标签和精选配置。',
    ];
    if (affectedMemories.some((m) => m.isCover)) {
      reassuranceNotes.push(
        '担任记忆封面的照片移入回收站后，相关记忆会自动切换为其他有效照片作为封面，不会出现空白。',
      );
    }
    if (affectedHomeCuration || affectedCinemaConfigs.length > 0) {
      reassuranceNotes.push('首页策展与回忆影片会自动跳过已移入回收站的照片，确保前台与放映始终可正常展示。');
    }

    return {
      entityType: 'asset',
      entityId: asset.id,
      title: asset.caption || currentStill?.originalFilename || asset.id,
      subtitle: currentStill ? `${currentStill.originalFilename} · ${asset.width}×${asset.height}` : null,
      byteSize,
      affectedMemories,
      affectedHomeCuration,
      affectedFeaturedGallery,
      affectedCinemaConfigs,
      affectedAudioThemeSlot: null,
      linkedPhotoCount: 0,
      reassuranceNotes,
    };
  }

  if (entityType === 'memory') {
    const allMems = dbCtx.db.select().from(schema.memories).all();
    const mem = allMems.find((m) => !m.deletedAt && (m.id === entityId || m.slug === entityId));
    if (!mem) {
      throw new Error(`MEMORY_NOT_FOUND: ${entityId}`);
    }

    const links = dbCtx.db
      .select()
      .from(schema.memoryAssets)
      .where(eq(schema.memoryAssets.memoryId, mem.id))
      .all();
    const activeAssetIds = new Set(
      dbCtx.db
        .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
        .from(schema.mediaAssets)
        .all()
        .filter((a) => !a.deletedAt)
        .map((a) => a.id),
    );
    const linkedPhotoCount = links.filter((lk) => activeAssetIds.has(lk.assetId)).length;

    const affectedHomeCuration =
      homeCfg.scenes.some((s) => s.memoryId === mem.slug || s.memoryId === mem.id) ||
      homeCfg.recentMemoryIds.some((id) => id === mem.slug || id === mem.id) ||
      homeCfg.stageMemoryIds.some((id) => id === mem.slug || id === mem.id) ||
      mem.homeSceneRank !== null;

    const cinemaConfigs = dbCtx.db
      .select()
      .from(schema.memoryCinemaConfigs)
      .where(eq(schema.memoryCinemaConfigs.memoryId, mem.id))
      .all();

    return {
      entityType: 'memory',
      entityId: mem.id,
      title: mem.title,
      subtitle: mem.summary || `${mem.slug} · 含 ${linkedPhotoCount} 张照片`,
      byteSize: 0,
      affectedMemories: [],
      affectedHomeCuration,
      affectedFeaturedGallery: false,
      affectedCinemaConfigs: cinemaConfigs.map((c) => ({
        memoryId: mem.id,
        memoryTitle: mem.title,
        presetKey: c.presetKey,
      })),
      affectedAudioThemeSlot: null,
      linkedPhotoCount,
      reassuranceNotes: [
        `删除记忆事件不会删除其中的 ${linkedPhotoCount} 张原始照片，所有照片均完整保留在媒体库中。`,
        '记忆事件将移入回收站，随时可恢复原事件、照片关联、日期地点与影片配置。',
        '若该记忆曾配置在首页策展中，前台会自动降级展示其他有效记忆，绝不出现空白首页。',
      ],
    };
  }

  // audio
  const [track] = dbCtx.db
    .select()
    .from(schema.cinemaAudioTracks)
    .where(eq(schema.cinemaAudioTracks.id, entityId))
    .all();
  if (!track || track.deletedAt) {
    throw new Error(`AUDIO_NOT_FOUND: ${entityId}`);
  }

  const activeMemories = dbCtx.db
    .select()
    .from(schema.memories)
    .all()
    .filter((m) => !m.deletedAt);
  const memById = new Map(activeMemories.map((m) => [m.id, m]));
  const affectedCinemaConfigs = dbCtx.db
    .select()
    .from(schema.memoryCinemaConfigs)
    .all()
    .filter((c) => c.musicTrackId === track.id && memById.has(c.memoryId))
    .map((c) => ({
      memoryId: c.memoryId,
      memoryTitle: memById.get(c.memoryId)!.title,
      presetKey: c.presetKey,
    }));

  const boundTheme =
    track.boundTheme === 'urban_light' ||
    track.boundTheme === 'into_nature' ||
    track.boundTheme === 'everyday_moments'
      ? track.boundTheme
      : null;

  const reassuranceNotes = [
    '移入回收站不会删除保险库中的原始音频文件，可随时从回收站恢复。',
    '受影响的电影主题或记忆影片会自动回退至内置备用音轨，确保放映厅始终可正常播放。',
  ];
  if (boundTheme) {
    reassuranceNotes.push(
      `当前绑定的「${CINEMA_THEMES[boundTheme].nameZh}」主题槽位将自动切换回内置备用音轨。`,
    );
  }

  return {
    entityType: 'audio',
    entityId: track.id,
    title: track.title,
    subtitle: `${track.mimeType.split('/')[1]?.toUpperCase() ?? 'AUDIO'} · ${formatByteSize(track.byteSize)}`,
    byteSize: track.byteSize,
    affectedMemories: [],
    affectedHomeCuration: false,
    affectedFeaturedGallery: false,
    affectedCinemaConfigs,
    affectedAudioThemeSlot: boundTheme,
    linkedPhotoCount: 0,
    reassuranceNotes,
  };
}

export function softDeleteEntity(
  dbCtx: DbContext,
  entityType: TrashEntityType,
  entityId: string,
): { ok: true; impact: TrashImpactDTO; deletedAt: string } {
  const impact = getDeleteImpact(dbCtx, entityType, entityId);
  const now = new Date().toISOString();

  const tx = dbCtx.sqlite.transaction(() => {
    if (entityType === 'asset') {
      const [asset] = dbCtx.db
        .select()
        .from(schema.mediaAssets)
        .where(eq(schema.mediaAssets.id, impact.entityId))
        .all();
      if (!asset || asset.deletedAt) throw new Error(`ASSET_NOT_FOUND: ${entityId}`);

      const snapshot: AssetTrashSnapshot = {
        linkedMemories: impact.affectedMemories.map((m) => ({
          memoryId: m.id,
          slug: m.slug,
          title: m.title,
          wasCover: m.isCover,
        })),
        wasFeatured: asset.isFeatured === 1,
        galleryRank: asset.galleryRank ?? null,
        homeSceneCount: impact.affectedHomeCuration ? 1 : 0,
        cinemaRefs: impact.affectedCinemaConfigs.map((c) => ({
          memoryId: c.memoryId,
          presetKey: c.presetKey,
        })),
      };

      dbCtx.db
        .insert(schema.trashSnapshots)
        .values({
          id: ulid(),
          entityType: 'asset',
          entityId: asset.id,
          title: impact.title,
          subtitle: impact.subtitle,
          deletedAt: now,
          snapshotJson: JSON.stringify(snapshot),
          restoredAt: null,
        })
        .run();

      dbCtx.db
        .update(schema.mediaAssets)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(schema.mediaAssets.id, asset.id))
        .run();

      // Reassign cover gracefully on any memory where this asset was cover
      const activeAssetsById = new Map(
        dbCtx.db
          .select()
          .from(schema.mediaAssets)
          .all()
          .filter((a) => !a.deletedAt && a.id !== asset.id)
          .map((a) => [a.id, a]),
      );

      for (const m of impact.affectedMemories) {
        if (!m.isCover) continue;
        const remainingLinks = dbCtx.db
          .select()
          .from(schema.memoryAssets)
          .where(eq(schema.memoryAssets.memoryId, m.id))
          .all()
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const remainingAssets = remainingLinks
          .map((lk) => activeAssetsById.get(lk.assetId))
          .filter((a): a is typeof schema.mediaAssets.$inferSelect => !!a);
        const nextCover =
          remainingAssets.length > 0
            ? (recommendCoverAsset(remainingAssets)?.best.id ?? remainingAssets[0].id)
            : null;

        dbCtx.db
          .update(schema.memories)
          .set({ coverAssetId: nextCover, updatedAt: now })
          .where(eq(schema.memories.id, m.id))
          .run();
      }
    } else if (entityType === 'memory') {
      const [mem] = dbCtx.db
        .select()
        .from(schema.memories)
        .where(eq(schema.memories.id, impact.entityId))
        .all();
      if (!mem || mem.deletedAt) throw new Error(`MEMORY_NOT_FOUND: ${entityId}`);

      const snapshot: MemoryTrashSnapshot = {
        slug: mem.slug,
        title: mem.title,
        linkedAssetCount: impact.linkedPhotoCount,
        coverAssetId: mem.coverAssetId ?? null,
        homeSceneRank: mem.homeSceneRank ?? null,
        featuredRank: mem.featuredRank ?? null,
        lifeStage: mem.lifeStage ?? null,
        isMilestone: mem.isMilestone === 1,
      };

      dbCtx.db
        .insert(schema.trashSnapshots)
        .values({
          id: ulid(),
          entityType: 'memory',
          entityId: mem.id,
          title: mem.title,
          subtitle: impact.subtitle,
          deletedAt: now,
          snapshotJson: JSON.stringify(snapshot),
          restoredAt: null,
        })
        .run();

      // Strictly soft-delete memory ONLY — linked photos remain active in media library!
      dbCtx.db
        .update(schema.memories)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(schema.memories.id, mem.id))
        .run();
    } else {
      const [track] = dbCtx.db
        .select()
        .from(schema.cinemaAudioTracks)
        .where(eq(schema.cinemaAudioTracks.id, impact.entityId))
        .all();
      if (!track || track.deletedAt) throw new Error(`AUDIO_NOT_FOUND: ${entityId}`);

      const snapshot: AudioTrashSnapshot = {
        title: track.title,
        boundTheme: impact.affectedAudioThemeSlot,
        explicitConfigs: impact.affectedCinemaConfigs.map((c) => ({
          configId: '',
          memoryId: c.memoryId,
          memoryTitle: c.memoryTitle,
          presetKey: c.presetKey,
        })),
      };

      dbCtx.db
        .insert(schema.trashSnapshots)
        .values({
          id: ulid(),
          entityType: 'audio',
          entityId: track.id,
          title: track.title,
          subtitle: impact.subtitle,
          deletedAt: now,
          snapshotJson: JSON.stringify(snapshot),
          restoredAt: null,
        })
        .run();

      // Unbind theme slot safely so theme falls back to built-in CC0 soundtrack without breaking playback
      dbCtx.db
        .update(schema.cinemaAudioTracks)
        .set({ deletedAt: now, boundTheme: null, updatedAt: now })
        .where(eq(schema.cinemaAudioTracks.id, track.id))
        .run();
    }

    const typeLabel = entityType === 'asset' ? '照片资产' : entityType === 'memory' ? '记忆事件' : '私人音频';
    recordAuditLog(dbCtx, {
      action: 'trash.delete',
      category: 'trash',
      targetType: entityType,
      targetId: impact.entityId,
      summary: `已将${typeLabel}「${impact.title}」移入回收站（原件已保留）`,
      meta: {
        entityType,
        affectedMemories: impact.affectedMemories.length,
        affectedHomeCuration: impact.affectedHomeCuration,
        affectedFeaturedGallery: impact.affectedFeaturedGallery,
        affectedCinemaConfigs: impact.affectedCinemaConfigs.length,
      },
    });
  });
  tx();

  return { ok: true, impact, deletedAt: now };
}

export function listTrashOverview(dbCtx: DbContext): TrashOverviewDTO {
  const snapshots = dbCtx.db
    .select()
    .from(schema.trashSnapshots)
    .orderBy(desc(schema.trashSnapshots.deletedAt))
    .all();

  const latestSnap = new Map<string, typeof schema.trashSnapshots.$inferSelect>();
  for (const s of snapshots) {
    if (s.restoredAt) continue;
    const key = `${s.entityType}:${s.entityId}`;
    if (!latestSnap.has(key)) latestSnap.set(key, s);
  }

  const allVersions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const versionsByAsset = new Map<string, Array<typeof schema.mediaFileVersions.$inferSelect>>();
  for (const v of allVersions) {
    const list = versionsByAsset.get(v.assetId) ?? [];
    list.push(v);
    versionsByAsset.set(v.assetId, list);
  }

  const allMemories = dbCtx.db.select().from(schema.memories).all();
  const activeMemIds = new Set(allMemories.filter((m) => !m.deletedAt).map((m) => m.id));
  const allAssets = dbCtx.db.select().from(schema.mediaAssets).all();
  const activeAssetIds = new Set(allAssets.filter((a) => !a.deletedAt).map((a) => a.id));
  const allReadyVariants = dbCtx.db
    .select()
    .from(schema.mediaVariants)
    .all()
    .filter((v) => v.status === 'ready' && ALLOWED_DERIVATIVE_PURPOSES.has(v.purpose));
  const thumbVariantByAsset = new Map<string, typeof schema.mediaVariants.$inferSelect>();
  for (const v of allReadyVariants) {
    if (v.purpose === 'thumb') {
      thumbVariantByAsset.set(v.assetId, v);
    } else if (!thumbVariantByAsset.has(v.assetId)) {
      thumbVariantByAsset.set(v.assetId, v);
    }
  }
  const allTracks = dbCtx.db.select().from(schema.cinemaAudioTracks).all();
  const occupiedThemes = new Map<string, string>();
  for (const t of allTracks) {
    if (!t.deletedAt && t.boundTheme) occupiedThemes.set(t.boundTheme, t.title);
  }

  const items: TrashItemDTO[] = [];

  // 1. Trashed photo assets
  for (const asset of allAssets) {
    if (!asset.deletedAt) continue;
    const snapRow = latestSnap.get(`asset:${asset.id}`);
    const snap = snapRow ? safeParseJson<AssetTrashSnapshot | null>(snapRow.snapshotJson, null) : null;
    const vers = versionsByAsset.get(asset.id) ?? [];
    const currentStill = vers.find((v) => v.isCurrent === 1) ?? vers[0];
    const byteSize = vers.reduce((sum, v) => sum + v.byteSize, 0);

    const origMemTitles = snap?.linkedMemories.map((m) => m.title) ?? [];
    const hints: string[] = [];
    if (snap) {
      const trashedOrigMems = snap.linkedMemories.filter((m) => !activeMemIds.has(m.memoryId));
      if (trashedOrigMems.length > 0) {
        hints.push(
          `原所属记忆「${trashedOrigMems.map((m) => m.title).join('、')}」仍在回收站，恢复后将先回到媒体库`,
        );
      }
      if (snap.wasFeatured) hints.push('恢复后保留精选摄影状态');
    }

    items.push({
      entityType: 'asset',
      entityId: asset.id,
      title: asset.caption || currentStill?.originalFilename || asset.id,
      subtitle: currentStill ? `${currentStill.originalFilename}` : null,
      deletedAt: asset.deletedAt,
      thumbUrl: buildTrashPreviewUrl(asset.id),
      byteSize,
      originalLocation:
        origMemTitles.length > 0 ? `记忆：${origMemTitles.join(' / ')}` : '媒体库（未归类照片）',
      metaSummary: `${asset.width}×${asset.height} · ${(currentStill?.format ?? 'IMG').toUpperCase()} · ${formatByteSize(byteSize)}`,
      canRestore: true,
      restorationHints: hints,
    });
  }

  // 2. Trashed memories
  for (const mem of allMemories) {
    if (!mem.deletedAt) continue;
    const snapRow = latestSnap.get(`memory:${mem.id}`);
    const snap = snapRow ? safeParseJson<MemoryTrashSnapshot | null>(snapRow.snapshotJson, null) : null;
    const links = dbCtx.db
      .select()
      .from(schema.memoryAssets)
      .where(eq(schema.memoryAssets.memoryId, mem.id))
      .all();
    const alivePhotoCount = links.filter((lk) => activeAssetIds.has(lk.assetId)).length;
    const coverAlive = mem.coverAssetId ? activeAssetIds.has(mem.coverAssetId) : false;

    const hints: string[] = [];
    if (mem.coverAssetId && !coverAlive) {
      hints.push('原封面照片目前在回收站，恢复记忆后将自动挑选有效照片作为封面');
    }
    if (snap?.lifeStage) {
      hints.push(`原人生阶段：${snap.lifeStage}`);
    }

    const coverVariant =
      coverAlive && mem.coverAssetId ? thumbVariantByAsset.get(mem.coverAssetId) : undefined;

    items.push({
      entityType: 'memory',
      entityId: mem.id,
      title: mem.title,
      subtitle: mem.summary || mem.slug,
      deletedAt: mem.deletedAt,
      thumbUrl:
        coverVariant && mem.coverAssetId
          ? buildDerivativeUrl(mem.coverAssetId, coverVariant.purpose, coverVariant.versionHash)
          : null,
      byteSize: 0,
      originalLocation: mem.lifeStage ? `记忆事件 · 人生阶段「${mem.lifeStage}」` : '记忆事件档案',
      metaSummary: `关联 ${alivePhotoCount} 张有效照片${mem.isMilestone ? ' · 人生里程碑' : ''}`,
      canRestore: true,
      restorationHints: hints,
    });
  }

  // 3. Trashed private audio tracks
  for (const track of allTracks) {
    if (!track.deletedAt) continue;
    const snapRow = latestSnap.get(`audio:${track.id}`);
    const snap = snapRow ? safeParseJson<AudioTrashSnapshot | null>(snapRow.snapshotJson, null) : null;

    const hints: string[] = [];
    if (snap?.boundTheme) {
      const occ = occupiedThemes.get(snap.boundTheme);
      if (occ) {
        hints.push(
          `原「${CINEMA_THEMES[snap.boundTheme].nameZh}」槽位已由「${occ}」占用，恢复后将放回音乐库但不覆盖当前绑定`,
        );
      } else {
        hints.push(`恢复后将自动重新绑定至「${CINEMA_THEMES[snap.boundTheme].nameZh}」主题槽位`);
      }
    }

    items.push({
      entityType: 'audio',
      entityId: track.id,
      title: track.title,
      subtitle: track.artist || '本地专属配乐',
      deletedAt: track.deletedAt,
      thumbUrl: null,
      byteSize: track.byteSize,
      originalLocation: snap?.boundTheme
        ? `私人音乐库 · 原绑定 ${CINEMA_THEMES[snap.boundTheme].nameZh}`
        : '私人音乐库',
      metaSummary: `${track.mimeType.split('/')[1]?.toUpperCase() ?? 'AUDIO'} · ${formatByteSize(track.byteSize)}${track.bpm ? ` · ${Math.round(track.bpm)} BPM` : ''}`,
      canRestore: true,
      restorationHints: hints,
    });
  }

  items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));

  return {
    items,
    counts: {
      total: items.length,
      assets: items.filter((i) => i.entityType === 'asset').length,
      memories: items.filter((i) => i.entityType === 'memory').length,
      audio: items.filter((i) => i.entityType === 'audio').length,
    },
    totalByteSize: items.reduce((sum, i) => sum + i.byteSize, 0),
    policyNote:
      '回收站中的项目均保留保险库原件，本阶段不开启自动清空，不设强制过期期限，亦不开放永久物理删除。',
  };
}

export function restoreTrashItems(
  dbCtx: DbContext,
  targets: Array<{ entityType: TrashEntityType; entityId: string }>,
): TrashRestoreResultDTO {
  const now = new Date().toISOString();
  const results: TrashRestoreResultDTO['items'] = [];

  const tx = dbCtx.sqlite.transaction(() => {
    for (const target of targets) {
      const warnings: string[] = [];

      const [snapRow] = dbCtx.db
        .select()
        .from(schema.trashSnapshots)
        .where(eq(schema.trashSnapshots.entityId, target.entityId))
        .orderBy(desc(schema.trashSnapshots.deletedAt))
        .all()
        .filter((s) => s.entityType === target.entityType && !s.restoredAt);

      if (target.entityType === 'asset') {
        const [asset] = dbCtx.db
          .select()
          .from(schema.mediaAssets)
          .where(eq(schema.mediaAssets.id, target.entityId))
          .all();
        if (!asset || !asset.deletedAt) {
          results.push({
            entityType: 'asset',
            entityId: target.entityId,
            title: asset?.caption || target.entityId,
            restored: false,
            warnings: ['该项目不在回收站中或已恢复。'],
          });
          continue;
        }

        dbCtx.db
          .update(schema.mediaAssets)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(schema.mediaAssets.id, asset.id))
          .run();

        const snap = snapRow ? safeParseJson<AssetTrashSnapshot | null>(snapRow.snapshotJson, null) : null;
        if (snap) {
          for (const lm of snap.linkedMemories) {
            const [mem] = dbCtx.db
              .select()
              .from(schema.memories)
              .where(eq(schema.memories.id, lm.memoryId))
              .all();
            if (!mem || mem.deletedAt) {
              warnings.push(`原所属记忆「${lm.title}」目前仍在回收站中，恢复该记忆后关联会自动呈现。`);
            } else if (lm.wasCover && !mem.coverAssetId) {
              dbCtx.db
                .update(schema.memories)
                .set({ coverAssetId: asset.id, updatedAt: now })
                .where(eq(schema.memories.id, mem.id))
                .run();
            } else if (lm.wasCover && mem.coverAssetId && mem.coverAssetId !== asset.id) {
              warnings.push(`记忆「${lm.title}」已更换为其他封面，照片已恢复至该记忆，可按需重新设为封面。`);
            }
          }
        }

        if (snapRow) {
          dbCtx.db
            .update(schema.trashSnapshots)
            .set({ restoredAt: now })
            .where(eq(schema.trashSnapshots.id, snapRow.id))
            .run();
        }

        const title = snapRow?.title || asset.caption || asset.id;
        results.push({ entityType: 'asset', entityId: asset.id, title, restored: true, warnings });
      } else if (target.entityType === 'memory') {
        const [mem] = dbCtx.db
          .select()
          .from(schema.memories)
          .where(eq(schema.memories.id, target.entityId))
          .all();
        if (!mem || !mem.deletedAt) {
          results.push({
            entityType: 'memory',
            entityId: target.entityId,
            title: mem?.title || target.entityId,
            restored: false,
            warnings: ['该记忆不在回收站中或已恢复。'],
          });
          continue;
        }

        const activeAssets = new Map(
          dbCtx.db
            .select()
            .from(schema.mediaAssets)
            .all()
            .filter((a) => !a.deletedAt)
            .map((a) => [a.id, a]),
        );

        let nextCoverId = mem.coverAssetId;
        if (nextCoverId && !activeAssets.has(nextCoverId)) {
          const links = dbCtx.db
            .select()
            .from(schema.memoryAssets)
            .where(eq(schema.memoryAssets.memoryId, mem.id))
            .all()
            .sort((a, b) => a.sortOrder - b.sortOrder);
          const remaining = links
            .map((lk) => activeAssets.get(lk.assetId))
            .filter((a): a is typeof schema.mediaAssets.$inferSelect => !!a);
          nextCoverId =
            remaining.length > 0 ? (recommendCoverAsset(remaining)?.best.id ?? remaining[0].id) : null;
          warnings.push('原封面照片目前在回收站中，已自动选用其他有效照片作为封面。');
        }

        dbCtx.db
          .update(schema.memories)
          .set({ deletedAt: null, coverAssetId: nextCoverId, updatedAt: now })
          .where(eq(schema.memories.id, mem.id))
          .run();

        if (snapRow) {
          dbCtx.db
            .update(schema.trashSnapshots)
            .set({ restoredAt: now })
            .where(eq(schema.trashSnapshots.id, snapRow.id))
            .run();
        }

        results.push({
          entityType: 'memory',
          entityId: mem.id,
          title: mem.title,
          restored: true,
          warnings,
        });
      } else {
        const [track] = dbCtx.db
          .select()
          .from(schema.cinemaAudioTracks)
          .where(eq(schema.cinemaAudioTracks.id, target.entityId))
          .all();
        if (!track || !track.deletedAt) {
          results.push({
            entityType: 'audio',
            entityId: target.entityId,
            title: track?.title || target.entityId,
            restored: false,
            warnings: ['该音频不在回收站中或已恢复。'],
          });
          continue;
        }

        const snap = snapRow ? safeParseJson<AudioTrashSnapshot | null>(snapRow.snapshotJson, null) : null;
        let restoredBoundTheme: CinemaThemeId | null = null;
        if (snap?.boundTheme) {
          const existingBound = dbCtx.db
            .select()
            .from(schema.cinemaAudioTracks)
            .where(eq(schema.cinemaAudioTracks.boundTheme, snap.boundTheme))
            .all()
            .find((t) => !t.deletedAt && t.id !== track.id);
          if (existingBound) {
            warnings.push(
              `原「${CINEMA_THEMES[snap.boundTheme].nameZh}」主题槽位已由「${existingBound.title}」占用，已恢复至音乐库且未覆盖当前绑定。`,
            );
          } else {
            restoredBoundTheme = snap.boundTheme;
          }
        }

        dbCtx.db
          .update(schema.cinemaAudioTracks)
          .set({ deletedAt: null, boundTheme: restoredBoundTheme, updatedAt: now })
          .where(eq(schema.cinemaAudioTracks.id, track.id))
          .run();

        if (snapRow) {
          dbCtx.db
            .update(schema.trashSnapshots)
            .set({ restoredAt: now })
            .where(eq(schema.trashSnapshots.id, snapRow.id))
            .run();
        }

        results.push({
          entityType: 'audio',
          entityId: track.id,
          title: track.title,
          restored: true,
          warnings,
        });
      }
    }

    const restoredItems = results.filter((r) => r.restored);
    if (restoredItems.length > 0) {
      recordAuditLog(dbCtx, {
        action: 'trash.restore',
        category: 'trash',
        targetType: restoredItems.length === 1 ? restoredItems[0].entityType : 'batch',
        targetId: restoredItems.length === 1 ? restoredItems[0].entityId : null,
        summary:
          restoredItems.length === 1
            ? `已从回收站恢复「${restoredItems[0].title}」`
            : `已从回收站批量恢复 ${restoredItems.length} 项档案内容`,
        status: restoredItems.some((r) => r.warnings.length > 0) ? 'warning' : 'ok',
        meta: {
          restoredCount: restoredItems.length,
          warningCount: restoredItems.reduce((s, r) => s + r.warnings.length, 0),
        },
      });
    }
  });
  tx();

  return {
    restoredCount: results.filter((r) => r.restored).length,
    items: results,
  };
}
