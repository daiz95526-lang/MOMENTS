import type Database from 'better-sqlite3';

export interface MigrationDef {
  id: string;
  name: string;
  sql: string;
}

/**
 * Repeatable, transactional SQLite migrations.
 * All statements are written defensively so repeated runs are strictly idempotent.
 */
export const MIGRATIONS: MigrationDef[] = [
  {
    id: '0001_initial_schema',
    name: 'Initial MOMENTS core schema (WAL + FTS5 + media file versions)',
    sql: `
      CREATE TABLE IF NOT EXISTS locations (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        region TEXT,
        country_code TEXT,
        lat REAL,
        lng REAL,
        precision_m INTEGER,
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_locations_name ON locations(name);

      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY NOT NULL,
        media_kind TEXT NOT NULL DEFAULT 'photo',
        source_origin TEXT NOT NULL DEFAULT 'archive',
        current_file_version_id TEXT,
        live_photo_group_id TEXT,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        aspect_ratio REAL NOT NULL,
        frame_class TEXT NOT NULL DEFAULT 'landscape',
        orientation_tag INTEGER NOT NULL DEFAULT 1,
        duration_ms INTEGER,
        taken_at TEXT,
        taken_tz_offset TEXT,
        taken_precision TEXT NOT NULL DEFAULT 'unknown',
        year_month TEXT,
        location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
        gps_lat REAL,
        gps_lng REAL,
        caption TEXT NOT NULL DEFAULT '',
        focal_x REAL NOT NULL DEFAULT 0.5,
        focal_y REAL NOT NULL DEFAULT 0.5,
        mobile_focal_x REAL,
        mobile_focal_y REAL,
        ambient_rgb TEXT NOT NULL DEFAULT '[22,26,34]',
        glow_rgb TEXT NOT NULL DEFAULT '[140,150,170]',
        top_luma REAL NOT NULL DEFAULT 0.3,
        left_luma REAL NOT NULL DEFAULT 0.3,
        lqip_data_uri TEXT NOT NULL DEFAULT '',
        exif_json TEXT,
        hdr_info_json TEXT,
        credit_json TEXT,
        visibility TEXT NOT NULL DEFAULT 'private',
        ingest_status TEXT NOT NULL DEFAULT 'pending',
        imported_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_assets_visibility_deleted ON media_assets(visibility, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_assets_taken_at ON media_assets(taken_at);
      CREATE INDEX IF NOT EXISTS idx_assets_year_month ON media_assets(year_month);
      CREATE INDEX IF NOT EXISTS idx_assets_live_group ON media_assets(live_photo_group_id);
      CREATE INDEX IF NOT EXISTS idx_assets_ingest_status ON media_assets(ingest_status);

      CREATE TABLE IF NOT EXISTS media_file_versions (
        id TEXT PRIMARY KEY NOT NULL,
        asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        component_role TEXT NOT NULL DEFAULT 'still',
        version_number INTEGER NOT NULL DEFAULT 1,
        is_current INTEGER NOT NULL DEFAULT 1,
        sha256 TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        format TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_ms INTEGER,
        replaced_by_id TEXT,
        superseded_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_file_versions_sha256 ON media_file_versions(sha256);
      CREATE INDEX IF NOT EXISTS idx_file_versions_asset_role ON media_file_versions(asset_id, component_role, is_current);

      CREATE TABLE IF NOT EXISTS media_variants (
        id TEXT PRIMARY KEY NOT NULL,
        asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        file_version_id TEXT REFERENCES media_file_versions(id) ON DELETE SET NULL,
        purpose TEXT NOT NULL,
        format TEXT NOT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        byte_size INTEGER NOT NULL,
        storage_key TEXT NOT NULL,
        version_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ready',
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_variants_asset_purpose_format ON media_variants(asset_id, purpose, format);
      CREATE INDEX IF NOT EXISTS idx_variants_asset_id ON media_variants(asset_id);

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        short_title TEXT NOT NULL,
        event_type TEXT NOT NULL DEFAULT 'daily',
        date_precision TEXT NOT NULL DEFAULT 'unknown',
        date_start TEXT,
        date_end TEXT,
        is_ongoing INTEGER NOT NULL DEFAULT 0,
        primary_location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
        summary TEXT NOT NULL DEFAULT '',
        story_md TEXT,
        cover_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
        cover_focal_x REAL,
        cover_focal_y REAL,
        home_scene_rank INTEGER,
        featured_rank INTEGER,
        visibility TEXT NOT NULL DEFAULT 'private',
        source_origin TEXT NOT NULL DEFAULT 'archive',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_memories_slug ON memories(slug);
      CREATE INDEX IF NOT EXISTS idx_memories_vis_deleted_date ON memories(visibility, deleted_at, date_start);
      CREATE INDEX IF NOT EXISTS idx_memories_home_scene ON memories(home_scene_rank);
      CREATE INDEX IF NOT EXISTS idx_memories_featured ON memories(featured_rank);

      CREATE TABLE IF NOT EXISTS memory_assets (
        memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
        asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        role TEXT NOT NULL DEFAULT 'normal',
        caption_override TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (memory_id, asset_id)
      );
      CREATE INDEX IF NOT EXISTS idx_memory_assets_sort ON memory_assets(memory_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_memory_assets_asset ON memory_assets(asset_id);

      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY NOT NULL,
        slug TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'album',
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        cover_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
        visibility TEXT NOT NULL DEFAULT 'private',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_collections_slug ON collections(slug);

      CREATE TABLE IF NOT EXISTS collection_items (
        id TEXT PRIMARY KEY NOT NULL,
        collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        item_type TEXT NOT NULL,
        memory_id TEXT REFERENCES memories(id) ON DELETE CASCADE,
        asset_id TEXT REFERENCES media_assets(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_collection_items_order ON collection_items(collection_id, sort_order);

      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_tags_name ON tags(name);

      CREATE TABLE IF NOT EXISTS memory_tags (
        memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
        tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (memory_id, tag_id)
      );

      CREATE TABLE IF NOT EXISTS asset_tags (
        asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (asset_id, tag_id)
      );

      CREATE TABLE IF NOT EXISTS access_policies (
        id TEXT PRIMARY KEY NOT NULL,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'private',
        allow_original INTEGER NOT NULL DEFAULT 0,
        expose_exif INTEGER NOT NULL DEFAULT 0,
        expose_gps_level TEXT NOT NULL DEFAULT 'none',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_access_policies_scope ON access_policies(scope_type, scope_id);

      CREATE TABLE IF NOT EXISTS share_links (
        id TEXT PRIMARY KEY NOT NULL,
        policy_id TEXT NOT NULL REFERENCES access_policies(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        expires_at TEXT,
        passcode_hash TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_share_links_token_hash ON share_links(token_hash);

      CREATE TABLE IF NOT EXISTS site_config (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        access_mode TEXT NOT NULL DEFAULT 'private_only',
        site_title TEXT NOT NULL DEFAULT 'MOMENTS. 此刻',
        site_subtitle TEXT NOT NULL DEFAULT '一个关于旅行、日常与成长的个人记忆空间。',
        owner_avatar_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
        default_visibility TEXT NOT NULL DEFAULT 'private',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS owner_credentials (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        display_name TEXT NOT NULL DEFAULT 'Owner',
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY NOT NULL,
        token_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'owner',
        user_agent TEXT,
        ip_address TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_sessions_token_hash ON sessions(token_hash);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS ingest_jobs (
        id TEXT PRIMARY KEY NOT NULL,
        source_type TEXT NOT NULL,
        source_path TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'import',
        status TEXT NOT NULL DEFAULT 'pending',
        total_files INTEGER NOT NULL DEFAULT 0,
        processed_files INTEGER NOT NULL DEFAULT 0,
        skipped_files INTEGER NOT NULL DEFAULT 0,
        failed_files INTEGER NOT NULL DEFAULT 0,
        summary_json TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_ingest_jobs_status ON ingest_jobs(status);

      CREATE TABLE IF NOT EXISTS ingest_job_items (
        id TEXT PRIMARY KEY NOT NULL,
        job_id TEXT NOT NULL REFERENCES ingest_jobs(id) ON DELETE CASCADE,
        relative_path TEXT NOT NULL,
        file_size INTEGER,
        file_sha256 TEXT,
        asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
        file_version_id TEXT REFERENCES media_file_versions(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        error_code TEXT,
        error_message TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ingest_items_job_status ON ingest_job_items(job_id, status);
      CREATE INDEX IF NOT EXISTS idx_ingest_items_sha ON ingest_job_items(file_sha256);

      CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
        entity_type UNINDEXED,
        entity_id UNINDEXED,
        title,
        body,
        location_text,
        tags_text,
        tokenize = 'unicode61'
      );
    `,
  },
  {
    id: '0002_cover_mobile_focal',
    name: 'add independent mobile focal point columns to memories',
    sql: `
      ALTER TABLE memories ADD COLUMN cover_mobile_focal_x REAL;
      ALTER TABLE memories ADD COLUMN cover_mobile_focal_y REAL;
    `,
  },
  {
    id: '0003_location_geo_metadata',
    name: 'add structured administrative geo fields, precision and coord provenance to locations',
    sql: `
      ALTER TABLE locations ADD COLUMN country_name TEXT;
      ALTER TABLE locations ADD COLUMN province TEXT;
      ALTER TABLE locations ADD COLUMN city TEXT;
      ALTER TABLE locations ADD COLUMN geo_precision TEXT NOT NULL DEFAULT 'unknown';
      ALTER TABLE locations ADD COLUMN coord_source TEXT NOT NULL DEFAULT 'unknown';
    `,
  },
  {
    id: '0004_memory_cinema_configs',
    name: 'add Memory Cinema playback configurations and private custom audio tracks',
    sql: `
      CREATE TABLE IF NOT EXISTS memory_cinema_configs (
        id TEXT PRIMARY KEY NOT NULL,
        memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
        preset_key TEXT NOT NULL DEFAULT 'default',
        preset_label TEXT NOT NULL DEFAULT '默认影片',
        title_override TEXT,
        opening_text TEXT,
        ending_text TEXT,
        theme TEXT NOT NULL DEFAULT 'everyday_moments',
        pace TEXT NOT NULL DEFAULT 'balanced',
        music_track_id TEXT,
        chapters_json TEXT,
        asset_order_json TEXT,
        highlight_ids_json TEXT,
        is_default INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_cinema_configs_memory_preset ON memory_cinema_configs(memory_id, preset_key);
      CREATE INDEX IF NOT EXISTS idx_cinema_configs_memory ON memory_cinema_configs(memory_id, is_default);

      CREATE TABLE IF NOT EXISTS cinema_audio_tracks (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT '',
        theme_hint TEXT,
        storage_key TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        duration_ms INTEGER,
        bpm REAL,
        beat_markers_json TEXT,
        visibility TEXT NOT NULL DEFAULT 'private',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_cinema_audio_visibility ON cinema_audio_tracks(visibility, deleted_at);
    `,
  },
  {
    id: '0005_cinema_theme_audio_slots',
    name: 'add theme soundtrack slot binding and offline beat analysis fields to cinema_audio_tracks',
    sql: `
      ALTER TABLE cinema_audio_tracks ADD COLUMN bound_theme TEXT;
      ALTER TABLE cinema_audio_tracks ADD COLUMN analysis_json TEXT;
      CREATE INDEX IF NOT EXISTS idx_cinema_audio_bound_theme ON cinema_audio_tracks(bound_theme, deleted_at);
    `,
  },
  {
    id: '0006_studio_curation_and_pb_prep',
    name: 'add photo featured/gallery curation, local ambient palette JSON, and memory milestone/life_stage fields',
    sql: `
      ALTER TABLE media_assets ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE media_assets ADD COLUMN gallery_rank INTEGER;
      ALTER TABLE media_assets ADD COLUMN ambient_palette_json TEXT;
      ALTER TABLE memories ADD COLUMN is_milestone INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE memories ADD COLUMN life_stage TEXT;
      CREATE INDEX IF NOT EXISTS idx_assets_featured ON media_assets(is_featured, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_asset_tags_tag ON asset_tags(tag_id);
      CREATE INDEX IF NOT EXISTS idx_memory_tags_tag ON memory_tags(tag_id);
    `,
  },
  {
    id: '0007_creative_curation_and_provenance',
    name: 'add home curation config, gallery caption, photo date source provenance, audio sha256, and life_stages table',
    sql: `
      ALTER TABLE site_config ADD COLUMN home_curation_json TEXT;
      ALTER TABLE media_assets ADD COLUMN taken_source TEXT NOT NULL DEFAULT 'unknown';
      ALTER TABLE media_assets ADD COLUMN exif_taken_at TEXT;
      ALTER TABLE media_assets ADD COLUMN gallery_caption TEXT;
      ALTER TABLE cinema_audio_tracks ADD COLUMN sha256 TEXT;

      UPDATE media_assets
      SET taken_source = CASE
        WHEN taken_at IS NOT NULL AND exif_json IS NOT NULL THEN 'exif'
        WHEN taken_at IS NOT NULL THEN 'manual'
        ELSE 'unknown'
      END,
      exif_taken_at = CASE
        WHEN taken_at IS NOT NULL AND exif_json IS NOT NULL THEN taken_at
        ELSE NULL
      END;

      CREATE TABLE IF NOT EXISTS life_stages (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        period_label TEXT,
        description TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_life_stages_name ON life_stages(name);
    `,
  },
  {
    id: '0008_archive_protection_and_audit',
    name: 'add trash_snapshots, studio_audit_logs, and studio_system_records for Archive Protection',
    sql: `
      CREATE TABLE IF NOT EXISTS trash_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        deleted_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        restored_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_trash_snapshots_entity ON trash_snapshots(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS idx_trash_snapshots_active ON trash_snapshots(restored_at, deleted_at);

      CREATE TABLE IF NOT EXISTS studio_audit_logs (
        id TEXT PRIMARY KEY NOT NULL,
        action TEXT NOT NULL,
        category TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        summary TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ok',
        meta_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_studio_audit_created ON studio_audit_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_studio_audit_category ON studio_audit_logs(category, created_at);

      CREATE TABLE IF NOT EXISTS studio_system_records (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_studio_system_records_kind ON studio_system_records(kind, created_at);
    `,
  },
];

export function runMigrations(sqlite: Database.Database): { applied: string[]; skipped: string[] } {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = sqlite.prepare('SELECT id FROM schema_migrations').all() as { id: string }[];
  const already = new Set(appliedRows.map((r) => r.id));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const m of MIGRATIONS) {
    if (already.has(m.id)) {
      skipped.push(m.id);
      continue;
    }
    const tx = sqlite.transaction(() => {
      sqlite.exec(m.sql);
      sqlite
        .prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)')
        .run(m.id, m.name, new Date().toISOString());
    });
    tx();
    applied.push(m.id);
  }

  // Ensure default singleton site_config row exists with D-01 private_only
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO site_config (id, access_mode, site_title, site_subtitle, default_visibility, updated_at)
       VALUES (1, 'private_only', 'MOMENTS. 此刻', '一个关于旅行、日常与成长的个人记忆空间。', 'private', ?)`,
    )
    .run(new Date().toISOString());

  return { applied, skipped };
}
