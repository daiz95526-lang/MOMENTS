import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const locations = sqliteTable(
  'locations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    region: text('region'),
    countryCode: text('country_code'),
    countryName: text('country_name'),
    province: text('province'),
    city: text('city'),
    lat: real('lat'),
    lng: real('lng'),
    precisionM: integer('precision_m'),
    geoPrecision: text('geo_precision').notNull().default('unknown'),
    coordSource: text('coord_source').notNull().default('unknown'),
    source: text('source').notNull().default('manual'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_locations_name').on(t.name)],
);

export const mediaAssets = sqliteTable(
  'media_assets',
  {
    id: text('id').primaryKey(),
    mediaKind: text('media_kind').notNull().default('photo'), // photo | live_photo | video
    sourceOrigin: text('source_origin').notNull().default('archive'), // archive | sample
    currentFileVersionId: text('current_file_version_id'),
    livePhotoGroupId: text('live_photo_group_id'),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    aspectRatio: real('aspect_ratio').notNull(),
    frameClass: text('frame_class').notNull().default('landscape'),
    orientationTag: integer('orientation_tag').notNull().default(1),
    durationMs: integer('duration_ms'),
    takenAt: text('taken_at'), // ISO timestamp ONLY when authentically known; never import time
    takenTzOffset: text('taken_tz_offset'), // Never inferred when missing
    takenPrecision: text('taken_precision').notNull().default('unknown'), // exact | day | month | year | unknown
    takenSource: text('taken_source').notNull().default('unknown'), // exif | manual | unknown
    exifTakenAt: text('exif_taken_at'), // Preserves authentic EXIF timestamp separately from manual edits
    yearMonth: text('year_month'),
    locationId: text('location_id').references(() => locations.id, { onDelete: 'set null' }),
    gpsLat: real('gps_lat'), // Owner-only exact GPS
    gpsLng: real('gps_lng'), // Owner-only exact GPS
    caption: text('caption').notNull().default(''),
    focalX: real('focal_x').notNull().default(0.5),
    focalY: real('focal_y').notNull().default(0.5),
    mobileFocalX: real('mobile_focal_x'),
    mobileFocalY: real('mobile_focal_y'),
    ambientRgb: text('ambient_rgb').notNull().default('[22,26,34]'),
    glowRgb: text('glow_rgb').notNull().default('[140,150,170]'),
    ambientPaletteJson: text('ambient_palette_json'),
    topLuma: real('top_luma').notNull().default(0.3),
    leftLuma: real('left_luma').notNull().default(0.3),
    lqipDataUri: text('lqip_data_uri').notNull().default(''),
    exifJson: text('exif_json'),
    hdrInfoJson: text('hdr_info_json'),
    creditJson: text('credit_json'),
    isFeatured: integer('is_featured').notNull().default(0),
    galleryRank: integer('gallery_rank'),
    galleryCaption: text('gallery_caption'),
    visibility: text('visibility').notNull().default('private'), // private | shared | public
    ingestStatus: text('ingest_status').notNull().default('pending'), // pending | processing | ready_basic | ready_full | failed
    importedAt: text('imported_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_assets_visibility_deleted').on(t.visibility, t.deletedAt),
    index('idx_assets_taken_at').on(t.takenAt),
    index('idx_assets_year_month').on(t.yearMonth),
    index('idx_assets_live_group').on(t.livePhotoGroupId),
    index('idx_assets_ingest_status').on(t.ingestStatus),
    index('idx_assets_featured').on(t.isFeatured, t.deletedAt),
  ],
);

/**
 * Physical original & component files belonging to a logical `media_assets` record.
 * - Constraint A: Supports replacing an asset's original with a higher-resolution version
 *   while preserving `media_assets.id`, event associations, covers, tags, captions & focal points,
 *   and keeping previous versions restorable (`is_current = 0`, `replaced_by_id`, `superseded_at`).
 * - Constraint C: Supports multi-component Live Photos (`still` + `live_video`) with independent
 *   integrity SHA-256, format, byte size, and storage key per file.
 */
export const mediaFileVersions = sqliteTable(
  'media_file_versions',
  {
    id: text('id').primaryKey(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    componentRole: text('component_role').notNull().default('still'), // still | live_video | video | sidecar
    versionNumber: integer('version_number').notNull().default(1),
    isCurrent: integer('is_current').notNull().default(1), // 1 = active version, 0 = superseded/restorable
    sha256: text('sha256').notNull(),
    originalFilename: text('original_filename').notNull(),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    format: text('format').notNull(),
    byteSize: integer('byte_size').notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    replacedById: text('replaced_by_id'),
    supersededAt: text('superseded_at'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_file_versions_sha256').on(t.sha256),
    index('idx_file_versions_asset_role').on(t.assetId, t.componentRole, t.isCurrent),
  ],
);

export const mediaVariants = sqliteTable(
  'media_variants',
  {
    id: text('id').primaryKey(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    fileVersionId: text('file_version_id').references(() => mediaFileVersions.id, {
      onDelete: 'set null',
    }),
    purpose: text('purpose').notNull(), // thumb | preview | display | viewer | viewer_hd | ambient | poster | video_web | live_video
    format: text('format').notNull(), // webp | avif | jpeg | mp4
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    byteSize: integer('byte_size').notNull(),
    storageKey: text('storage_key').notNull(),
    versionHash: text('version_hash').notNull(),
    status: text('status').notNull().default('ready'), // ready | pending | failed
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_variants_asset_purpose_format').on(t.assetId, t.purpose, t.format),
    index('idx_variants_asset_id').on(t.assetId),
  ],
);

export const memories = sqliteTable(
  'memories',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    shortTitle: text('short_title').notNull(),
    eventType: text('event_type').notNull().default('daily'), // travel | city | nature | daily | campus | milestone
    datePrecision: text('date_precision').notNull().default('unknown'), // day | month | year | unknown
    dateStart: text('date_start'),
    dateEnd: text('date_end'),
    isOngoing: integer('is_ongoing').notNull().default(0),
    primaryLocationId: text('primary_location_id').references(() => locations.id, {
      onDelete: 'set null',
    }),
    summary: text('summary').notNull().default(''),
    storyMd: text('story_md'),
    coverAssetId: text('cover_asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
    coverFocalX: real('cover_focal_x'),
    coverFocalY: real('cover_focal_y'),
    coverMobileFocalX: real('cover_mobile_focal_x'),
    coverMobileFocalY: real('cover_mobile_focal_y'),
    homeSceneRank: integer('home_scene_rank'),
    featuredRank: integer('featured_rank'),
    isMilestone: integer('is_milestone').notNull().default(0),
    lifeStage: text('life_stage'),
    visibility: text('visibility').notNull().default('private'), // private | shared | public
    sourceOrigin: text('source_origin').notNull().default('archive'), // archive | sample
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    uniqueIndex('uq_memories_slug').on(t.slug),
    index('idx_memories_vis_deleted_date').on(t.visibility, t.deletedAt, t.dateStart),
    index('idx_memories_home_scene').on(t.homeSceneRank),
    index('idx_memories_featured').on(t.featuredRank),
  ],
);

export const memoryAssets = sqliteTable(
  'memory_assets',
  {
    memoryId: text('memory_id')
      .notNull()
      .references(() => memories.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    role: text('role').notNull().default('normal'), // hero | highlight | normal | hidden
    captionOverride: text('caption_override'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.memoryId, t.assetId] }),
    index('idx_memory_assets_sort').on(t.memoryId, t.sortOrder),
    index('idx_memory_assets_asset').on(t.assetId),
  ],
);

export const collections = sqliteTable(
  'collections',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    kind: text('kind').notNull().default('album'), // album | curated | reel
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    coverAssetId: text('cover_asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
    visibility: text('visibility').notNull().default('private'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [uniqueIndex('uq_collections_slug').on(t.slug)],
);

export const collectionItems = sqliteTable(
  'collection_items',
  {
    id: text('id').primaryKey(),
    collectionId: text('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    itemType: text('item_type').notNull(), // memory | asset
    memoryId: text('memory_id').references(() => memories.id, { onDelete: 'cascade' }),
    assetId: text('asset_id').references(() => mediaAssets.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_collection_items_order').on(t.collectionId, t.sortOrder)],
);

export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    category: text('category').notNull().default('general'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_tags_name').on(t.name)],
);

export const memoryTags = sqliteTable(
  'memory_tags',
  {
    memoryId: text('memory_id')
      .notNull()
      .references(() => memories.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.memoryId, t.tagId] }), index('idx_memory_tags_tag').on(t.tagId)],
);

export const assetTags = sqliteTable(
  'asset_tags',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.tagId] }), index('idx_asset_tags_tag').on(t.tagId)],
);

export const accessPolicies = sqliteTable(
  'access_policies',
  {
    id: text('id').primaryKey(),
    scopeType: text('scope_type').notNull(), // memory | collection | asset
    scopeId: text('scope_id').notNull(),
    visibility: text('visibility').notNull().default('private'),
    allowOriginal: integer('allow_original').notNull().default(0),
    exposeExif: integer('expose_exif').notNull().default(0),
    exposeGpsLevel: text('expose_gps_level').notNull().default('none'), // none | city | exact
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_access_policies_scope').on(t.scopeType, t.scopeId)],
);

export const shareLinks = sqliteTable(
  'share_links',
  {
    id: text('id').primaryKey(),
    policyId: text('policy_id')
      .notNull()
      .references(() => accessPolicies.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    label: text('label').notNull().default(''),
    expiresAt: text('expires_at'),
    passcodeHash: text('passcode_hash'),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_share_links_token_hash').on(t.tokenHash)],
);

export const siteConfig = sqliteTable('site_config', {
  id: integer('id').primaryKey(),
  accessMode: text('access_mode').notNull().default('private_only'), // D-01: private_only default
  siteTitle: text('site_title').notNull().default('MOMENTS. 此刻'),
  siteSubtitle: text('site_subtitle').notNull().default('一个关于旅行、日常与成长的个人记忆空间。'),
  ownerAvatarAssetId: text('owner_avatar_asset_id').references(() => mediaAssets.id, {
    onDelete: 'set null',
  }),
  defaultVisibility: text('default_visibility').notNull().default('private'),
  homeCurationJson: text('home_curation_json'),
  updatedAt: text('updated_at').notNull(),
});

export const ownerCredentials = sqliteTable('owner_credentials', {
  id: integer('id').primaryKey(),
  displayName: text('display_name').notNull().default('Owner'),
  passwordHash: text('password_hash').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    role: text('role').notNull().default('owner'),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    uniqueIndex('uq_sessions_token_hash').on(t.tokenHash),
    index('idx_sessions_expires').on(t.expiresAt),
  ],
);

export const ingestJobs = sqliteTable(
  'ingest_jobs',
  {
    id: text('id').primaryKey(),
    sourceType: text('source_type').notNull(), // local_scan | upload | rebuild
    sourcePath: text('source_path').notNull(),
    mode: text('mode').notNull().default('import'), // import | dry_run | rebuild
    status: text('status').notNull().default('pending'), // pending | running | completed | completed_with_errors | failed | interrupted
    totalFiles: integer('total_files').notNull().default(0),
    processedFiles: integer('processed_files').notNull().default(0),
    skippedFiles: integer('skipped_files').notNull().default(0),
    failedFiles: integer('failed_files').notNull().default(0),
    summaryJson: text('summary_json'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (t) => [index('idx_ingest_jobs_status').on(t.status)],
);

export const ingestJobItems = sqliteTable(
  'ingest_job_items',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => ingestJobs.id, { onDelete: 'cascade' }),
    relativePath: text('relative_path').notNull(),
    fileSize: integer('file_size'),
    fileSha256: text('file_sha256'),
    assetId: text('asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
    fileVersionId: text('file_version_id').references(() => mediaFileVersions.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('pending'), // pending | processing | imported | deduplicated | rebuilt | skipped | failed
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    attempts: integer('attempts').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_ingest_items_job_status').on(t.jobId, t.status),
    index('idx_ingest_items_sha').on(t.fileSha256),
  ],
);

/**
 * Memory Cinema playback configurations (Phase 08.3).
 * Supports multiple named playback presets per memory event without duplicating original photos.
 */
export const memoryCinemaConfigs = sqliteTable(
  'memory_cinema_configs',
  {
    id: text('id').primaryKey(),
    memoryId: text('memory_id')
      .notNull()
      .references(() => memories.id, { onDelete: 'cascade' }),
    presetKey: text('preset_key').notNull().default('default'),
    presetLabel: text('preset_label').notNull().default('默认影片'),
    titleOverride: text('title_override'),
    openingText: text('opening_text'),
    endingText: text('ending_text'),
    theme: text('theme').notNull().default('everyday_moments'), // urban_light | into_nature | everyday_moments
    pace: text('pace').notNull().default('balanced'), // gentle | balanced | rhythmic
    musicTrackId: text('music_track_id'), // null = theme default | 'none' = silent | track id
    chaptersJson: text('chapters_json'),
    assetOrderJson: text('asset_order_json'),
    highlightIdsJson: text('highlight_ids_json'),
    isDefault: integer('is_default').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_cinema_configs_memory_preset').on(t.memoryId, t.presetKey),
    index('idx_cinema_configs_memory').on(t.memoryId, t.isDefault),
  ],
);

/**
 * Owner's private local custom audio tracks for Memory Cinema (Phase 08.3).
 * Stored inside isolated `vault/audio/` under the same permission boundaries as personal photos.
 */
export const cinemaAudioTracks = sqliteTable(
  'cinema_audio_tracks',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    artist: text('artist').notNull().default(''),
    themeHint: text('theme_hint'),
    boundTheme: text('bound_theme'), // urban_light | into_nature | everyday_moments (Lyria exclusive theme slot)
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256'),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    durationMs: integer('duration_ms'),
    bpm: real('bpm'),
    beatMarkersJson: text('beat_markers_json'),
    analysisJson: text('analysis_json'),
    visibility: text('visibility').notNull().default('private'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('idx_cinema_audio_visibility').on(t.visibility, t.deletedAt)],
);

/**
 * User-curated life stages for Timeline Life Archive management (Phase 08.4.2 Track E).
 * Never auto-populated with fabricated life chapters.
 */
export const lifeStages = sqliteTable(
  'life_stages',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    periodLabel: text('period_label'),
    description: text('description').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_life_stages_name').on(t.name)],
);

/**
 * Recoverable Trash snapshots capturing pre-delete references and curation context
 * so soft-deleted assets, memories, and private audio tracks can be restored reliably
 * with clear feedback when an original target no longer exists (Phase 08.4.3 Track A).
 */
export const trashSnapshots = sqliteTable(
  'trash_snapshots',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').notNull(), // asset | memory | audio
    entityId: text('entity_id').notNull(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    deletedAt: text('deleted_at').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
    restoredAt: text('restored_at'),
  },
  (t) => [
    index('idx_trash_snapshots_entity').on(t.entityType, t.entityId),
    index('idx_trash_snapshots_active').on(t.restoredAt, t.deletedAt),
  ],
);

/**
 * Local owner operation audit log (Phase 08.4.3 Track E).
 * Strictly excludes plaintext passwords, session tokens, cookies, and exact photo GPS.
 */
export const studioAuditLogs = sqliteTable(
  'studio_audit_logs',
  {
    id: text('id').primaryKey(),
    action: text('action').notNull(),
    category: text('category').notNull(), // import | trash | config | backup | restore | health | security
    targetType: text('target_type'),
    targetId: text('target_id'),
    summary: text('summary').notNull(),
    status: text('status').notNull().default('ok'), // ok | warning | failed
    metaJson: text('meta_json'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_studio_audit_created').on(t.createdAt),
    index('idx_studio_audit_category').on(t.category, t.createdAt),
  ],
);

/**
 * Persisted records of backup runs, integrity checks, and restore drills (Phase 08.4.3 Tracks B–D).
 */
export const studioSystemRecords = sqliteTable(
  'studio_system_records',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(), // backup_run | health_check | restore_drill
    status: text('status').notNull(), // ok | warning | failed
    summary: text('summary').notNull(),
    detailsJson: text('details_json').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_studio_system_records_kind').on(t.kind, t.createdAt)],
);
