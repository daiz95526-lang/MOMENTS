/**
 * Shared domain contracts between Hono backend (`server/`) and React frontend (`src/`).
 * Single source of truth for DTO shapes, enums, and repository interfaces.
 */

export type DatePrecision = 'day' | 'month' | 'year' | 'unknown';
export type TakenPrecision = 'exact' | 'day' | 'month' | 'year' | 'unknown';
export type TakenSource = 'exif' | 'manual' | 'unknown';

export interface KnownDate {
  start: string;
  end?: string;
  precision: Exclude<DatePrecision, 'unknown'>;
  ongoing?: boolean;
}

export interface UnknownDate {
  precision: 'unknown';
}

export type EventDate = KnownDate | UnknownDate;

export type EventType = 'travel' | 'city' | 'nature' | 'daily' | 'campus' | 'milestone';

export type Visibility = 'private' | 'shared' | 'public';
export type SiteAccessMode = 'private_only' | 'curated_public';
export type SourceOrigin = 'sample' | 'archive';

export type MediaKind = 'photo' | 'live_photo' | 'video';
export type ComponentRole = 'still' | 'live_video' | 'video' | 'sidecar';
export type AssetRole = 'hero' | 'highlight' | 'normal' | 'hidden';
export type FrameClass = 'panorama' | 'landscape' | 'square' | 'portrait' | 'ultra_tall';
export type IngestStatus = 'pending' | 'processing' | 'ready_basic' | 'ready_full' | 'failed';

export type VariantPurpose =
  | 'thumb'
  | 'preview'
  | 'display'
  | 'viewer'
  | 'viewer_hd'
  | 'ambient'
  | 'poster'
  | 'video_web'
  | 'live_video'
  | 'original';

export type SortKey = 'newest' | 'oldest' | 'most';

export interface FocalPoint {
  x: number;
  y: number;
}

export interface AmbientPaletteDTO {
  primary: [number, number, number];
  secondary: [number, number, number];
  highlight: [number, number, number];
  shadow: [number, number, number];
  warmth: 'warm' | 'neutral' | 'cool';
}

export type TagCategory = 'general' | 'theme' | 'subject' | 'mood' | 'style' | 'place';

export type GeoPrecision = 'exact' | 'city' | 'region' | 'country' | 'unknown';
export type CoordSource = 'photo_gps' | 'manual_confirmed' | 'reference_gazetteer' | 'unknown';

export interface PlaceDTO {
  id: string;
  name: string;
  region?: string;
  countryCode?: string;
  countryName?: string;
  province?: string;
  city?: string;
  lat?: number;
  lng?: number;
  geoPrecision?: GeoPrecision;
  coordSource?: CoordSource;
}

export interface MediaCreditDTO {
  author: string;
  license: string;
  sourceUrl: string;
}

export interface ExifSummaryDTO {
  make?: string;
  model?: string;
  lens?: string;
  focalLength?: string;
  aperture?: string;
  shutter?: string;
  iso?: number;
  colorSpace?: string;
  orientation?: number;
}

export interface MediaVariantDTO {
  purpose: VariantPurpose;
  format: string;
  w: number;
  h: number;
  src: string;
  byteSize?: number;
}

export interface MediaAssetDTO {
  id: string;
  eventId: string;
  kind: MediaKind;
  width: number;
  height: number;
  aspectRatio: number;
  frameClass: FrameClass;
  variants: MediaVariantDTO[];
  thumb: string;
  ambientSrc: string;
  lqip: string;
  ambient: [number, number, number];
  glow: [number, number, number];
  ambientPalette?: AmbientPaletteDTO | null;
  topLuma: number;
  leftLuma: number;
  focal: FocalPoint;
  mobileFocal?: FocalPoint | null;
  takenAt: string | null;
  takenTzOffset?: string | null;
  takenPrecision: TakenPrecision;
  takenSource?: TakenSource;
  exifTakenAt?: string | null;
  place?: PlaceDTO | null;
  caption: string;
  role?: AssetRole;
  isFeatured?: boolean;
  galleryRank?: number | null;
  galleryCaption?: string | null;
  tags?: string[];
  exif?: ExifSummaryDTO | null;
  isHdr?: boolean;
  hasLiveVideo?: boolean;
  hasOriginalAccess?: boolean;
  originalUrl?: string | null;
  credit?: MediaCreditDTO | null;
  visibility: Visibility;
  source: SourceOrigin;
  currentVersionNumber?: number;
}

export interface MemoryEventDTO {
  id: string;
  slug: string;
  title: string;
  shortTitle: string;
  type: EventType;
  date: EventDate;
  place?: PlaceDTO | null;
  summary: string;
  storyMd?: string | null;
  tags: string[];
  coverId: string | null;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  coverMobileFocal?: FocalPoint | null;
  mediaCount: number;
  mediaIds: string[];
  featured: boolean;
  homeSceneRank?: number | null;
  featuredRank?: number | null;
  isMilestone?: boolean;
  lifeStage?: string | null;
  visibility: Visibility;
  source: SourceOrigin;
}

export interface GlobeAssetDTO {
  src: Record<string, string>;
  credit: {
    author: string;
    license: string;
    sourceUrl: string;
    title?: string;
  };
}

export interface SiteConfigSummaryDTO {
  accessMode: SiteAccessMode;
  siteTitle: string;
  siteSubtitle: string;
  avatarUrl: string | null;
}

export interface AuthMeDTO {
  authenticated: boolean;
  role: 'owner' | 'guest';
  ownerConfigured: boolean;
  accessMode: SiteAccessMode;
  siteTitle: string;
  siteSubtitle: string;
  avatarUrl: string | null;
  dataMode: 'api' | 'sample';
}

export interface HomeHeroSceneConfigDTO {
  memoryId: string;
  enabled: boolean;
  coverAssetId?: string | null;
  coverFocal?: FocalPoint | null;
  coverMobileFocal?: FocalPoint | null;
}

export interface HomeCurationConfigDTO {
  isCustom: boolean;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  narrativeEyebrow: string;
  narrativeTitle: string;
  recentEnabled: boolean;
  recentTitle: string;
  recentDesc: string;
  rediscoverEnabled: boolean;
  rediscoverTitle: string;
  rediscoverDesc: string;
  scenes: HomeHeroSceneConfigDTO[];
  stageMemoryIds: string[];
  recentMemoryIds: string[];
}

export interface HomeLightTableAssetDTO {
  asset: MediaAssetDTO;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  date: EventDate;
  place?: PlaceDTO | null;
}

export interface HomePayloadDTO {
  scenes: MemoryEventDTO[];
  stageEvents?: MemoryEventDTO[];
  recent: MemoryEventDTO[];
  lightTableAssets: HomeLightTableAssetDTO[];
  globe: GlobeAssetDTO | null;
  stats: {
    memoryCount: number;
    assetCount: number;
  };
  site: SiteConfigSummaryDTO;
  curation?: HomeCurationConfigDTO;
}

export interface FilterOptionDTO {
  value: string;
  label: string;
}

export interface MemoryFacetsDTO {
  type: FilterOptionDTO[];
  year: FilterOptionDTO[];
  place: FilterOptionDTO[];
  sort: FilterOptionDTO[];
}

export interface MemoryQuery {
  type?: EventType | 'all';
  year?: string;
  place?: string;
  tag?: string;
  sort?: SortKey;
  cursor?: string;
  limit?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

export interface MemoryDetailDTO {
  event: MemoryEventDTO;
  highlights: MediaAssetDTO[];
  assets: MediaAssetDTO[];
  nextCursor: string | null;
  totalAssets: number;
}

export interface TimelineMilestoneRefDTO {
  id: string;
  slug: string;
  title: string;
  date: EventDate;
}

export interface TimelineEventNodeRefDTO {
  id: string;
  slug: string;
  title: string;
  shortTitle: string;
  date: EventDate;
  placeName: string | null;
  mediaCount: number;
  isMilestone: boolean;
  lifeStage: string | null;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  coverMobileFocal?: FocalPoint | null;
}

export interface TimelineLifeStageSummaryDTO {
  id: string;
  name: string;
  periodLabel: string | null;
  description: string;
  memoryCount: number;
  photoCount: number;
}

export interface TimelineOnThisDayDTO {
  month: number;
  day: number;
  items: MemoryEventDTO[];
}

export interface TimelineMonthBucketDTO {
  year: number;
  month: number;
  key: string;
  eventCount: number;
  photoCount: number;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  coverMobileFocal?: FocalPoint | null;
  coverEventId: string | null;
  previewCovers: MediaAssetDTO[];
  eventIds: string[];
  milestoneCount?: number;
  milestones?: TimelineMilestoneRefDTO[];
  previewTitles?: string[];
  events?: TimelineEventNodeRefDTO[];
}

export interface TimelineYearBucketDTO {
  year: number;
  eventCount: number;
  photoCount: number;
  activeMonthCount: number;
  yearOnlyEventCount: number;
  yearOnlyPhotoCount: number;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  coverMobileFocal?: FocalPoint | null;
  coverEventId: string | null;
  previewCovers: MediaAssetDTO[];
  months: TimelineMonthBucketDTO[];
  yearOnlyEventIds: string[];
  milestoneCount?: number;
  milestones?: TimelineMilestoneRefDTO[];
  lifeStages?: string[];
  highlightEvents?: TimelineEventNodeRefDTO[];
}

export interface TimelineUndatedBucketDTO {
  eventCount: number;
  photoCount: number;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  coverMobileFocal?: FocalPoint | null;
  coverEventId: string | null;
  eventIds: string[];
}

export interface TimelineOverviewDTO {
  years: TimelineYearBucketDTO[];
  undated: TimelineUndatedBucketDTO;
  lifeStages?: TimelineLifeStageSummaryDTO[];
  onThisDay?: TimelineOnThisDayDTO | null;
  stats: {
    totalEvents: number;
    datedEvents: number;
    undatedEvents: number;
    totalPhotos: number;
    yearSpan: [number, number] | null;
    milestoneCount?: number;
  };
  dateRange?: {
    from?: string;
    to?: string;
  };
}

export interface TimelineOverviewQuery {
  from?: string;
  to?: string;
  lifeStage?: string;
  milestoneOnly?: boolean;
}

export interface TimelineEventsQuery {
  year?: number;
  month?: number | 'year-only';
  undated?: boolean;
  from?: string;
  to?: string;
  lifeStage?: string;
  milestoneOnly?: boolean;
  sort?: 'newest' | 'oldest';
  cursor?: string;
  limit?: number;
}

export type GalleryWarmth = 'warm' | 'cool' | 'neutral';
export type GalleryFrameFilter = 'all' | 'landscape' | 'portrait' | 'square' | 'panorama';
export type GalleryDensity = 'spacious' | 'balanced' | 'compact';
export type GallerySublens = 'curated' | 'all' | 'themes' | 'spatial';

export interface GalleryMemoryLinkDTO {
  id: string;
  slug: string;
  title: string;
  shortTitle: string;
  date: EventDate;
  placeName: string | null;
  mediaCount: number;
}

export interface GalleryAssetItemDTO {
  asset: MediaAssetDTO;
  warmth: GalleryWarmth;
  primaryMemory: GalleryMemoryLinkDTO | null;
  linkedMemories: GalleryMemoryLinkDTO[];
}

export interface GalleryThemeFacetDTO {
  name: string;
  count: number;
  coverAssets: MediaAssetDTO[];
}

export interface GalleryOverviewDTO {
  featured: GalleryAssetItemDTO[];
  themes: GalleryThemeFacetDTO[];
  facets: {
    warmthCounts: Record<GalleryWarmth, number>;
    frameCounts: Record<'landscape' | 'portrait' | 'square' | 'panorama', number>;
    totalPhotos: number;
    featuredCount: number;
    memoryCount: number;
  };
}

export interface GalleryAssetsQuery {
  featured?: boolean;
  tag?: string;
  frame?: GalleryFrameFilter;
  warmth?: GalleryWarmth | 'all';
  memoryId?: string;
  cursor?: string;
  limit?: number;
}

export interface PlaceLocationSummaryDTO {
  id: string;
  name: string;
  region?: string;
  countryCode?: string;
  countryName?: string;
  province?: string;
  city?: string;
  lat: number;
  lng: number;
  geoPrecision: Exclude<GeoPrecision, 'unknown'>;
  coordSource: Exclude<CoordSource, 'unknown'>;
  eventCount: number;
  photoCount: number;
  dateSpan: [string, string] | null;
  cover: MediaAssetDTO | null;
  coverFocal: FocalPoint;
  coverMobileFocal?: FocalPoint | null;
  coverEventId: string | null;
  eventIds: string[];
  events: MemoryEventDTO[];
}

export interface UnlocatedMemoriesSummaryDTO {
  eventCount: number;
  photoCount: number;
  events: MemoryEventDTO[];
}

export interface PlacesOverviewDTO {
  locations: PlaceLocationSummaryDTO[];
  unlocated: UnlocatedMemoriesSummaryDTO;
  stats: {
    locatedPlacesCount: number;
    locatedEventsCount: number;
    unlocatedEventsCount: number;
    totalEvents: number;
    totalPhotos: number;
    countryCount: number;
    regionCount: number;
  };
}

export type CinemaThemeId = 'urban_light' | 'into_nature' | 'everyday_moments';
export type CinemaPace = 'gentle' | 'balanced' | 'rhythmic';
export type CinemaSceneAct = 'opening' | 'chapter' | 'journey' | 'highlight' | 'ending';
export type CinemaShotType =
  'establishing' | 'detail' | 'portrait' | 'diptych' | 'hero' | 'closing' | 'chapter';
export type CinemaMotionStyle =
  'still_breath' | 'slow_push' | 'pull_reveal' | 'lateral_pan' | 'detail_crop' | 'beat_hold';
export type CinemaSceneLayout =
  | 'opening_hero'
  | 'chapter_card'
  | 'single_full'
  | 'detail_focus'
  | 'portrait_framed'
  | 'diptych'
  | 'editorial_spread'
  | 'panorama_pan'
  | 'highlight_showcase'
  | 'ending_card';

export interface CinemaChapterDTO {
  id: string;
  title: string;
  startAssetId: string;
}

export interface CinemaAudioAnalysisDTO {
  bpm: number;
  beatMarkersMs: number[];
  accentMarkersMs: number[];
  energyPeaksMs: number[];
  recommendedSegmentStartMs: number;
}

export interface CinemaAudioTrackDTO {
  id: string;
  title: string;
  artist: string;
  source: 'builtin' | 'custom';
  isFallback?: boolean;
  themeHint?: CinemaThemeId | null;
  boundTheme?: CinemaThemeId | null;
  src: string;
  durationMs: number | null;
  bpm?: number | null;
  beatMarkersMs?: number[];
  accentMarkersMs?: number[];
  energyPeaksMs?: number[];
  recommendedSegmentStartMs?: number;
  analyzed?: boolean;
  license?: string;
}

export interface CinemaConfigDTO {
  presetKey: string;
  presetLabel: string;
  titleOverride: string | null;
  openingText: string | null;
  endingText: string | null;
  theme: CinemaThemeId;
  pace: CinemaPace;
  /** `null` = theme default soundtrack (bound exclusive track or fallback), `'none'` = silent, or a specific track id. */
  musicTrackId: string | null;
  chapters: CinemaChapterDTO[];
  assetOrder: string[] | null;
  highlightIds: string[] | null;
  isDefault: boolean;
  isCustom?: boolean;
  updatedAt?: string;
}

export interface CinemaMotionSpec {
  style: CinemaMotionStyle;
  fromScale: number;
  toScale: number;
  fromX: number;
  toX: number;
  fromY: number;
  toY: number;
}

export interface CinemaSceneDTO {
  id: string;
  index: number;
  act: CinemaSceneAct;
  shotType: CinemaShotType;
  layout: CinemaSceneLayout;
  startMs: number;
  endMs: number;
  durationMs: number;
  transitionMs: number;
  transitionStyle: 'cut' | 'crossfade' | 'dissolve' | 'dip' | 'shared_zoom';
  assets: MediaAssetDTO[];
  motions: CinemaMotionSpec[];
  title?: string;
  subtitle?: string;
  eyebrow?: string;
  caption?: string;
  chapterTitle?: string;
  shotNumberLabel?: string;
  beatSnapped: boolean;
}

export interface CinemaTimelineDTO {
  memoryId: string;
  slug: string;
  filmTitle: string;
  theme: CinemaThemeId;
  pace: CinemaPace;
  track: CinemaAudioTrackDTO | null;
  audioSegmentStartMs: number;
  totalDurationMs: number;
  photoCount: number;
  includedPhotoCount: number;
  highlightCount: number;
  scenes: CinemaSceneDTO[];
  chapters: Array<{ id: string; title: string; startMs: number; sceneIndex: number }>;
  beatSyncMode: 'analyzed_audio' | 'preset_markers' | 'timed';
}

export interface CinemaScreeningItemDTO {
  event: MemoryEventDTO;
  recommended: boolean;
  activeConfig: CinemaConfigDTO;
  configs: CinemaConfigDTO[];
  previewCovers: MediaAssetDTO[];
  durationMs: number;
  durationByTheme?: Record<CinemaThemeId, number>;
  sceneCount: number;
  highlightCount: number;
  resolvedTheme: CinemaThemeId;
  resolvedTrackTitle: string | null;
  hasCustomConfig?: boolean;
}

export interface CinemaOverviewDTO {
  featured: CinemaScreeningItemDTO | null;
  items: CinemaScreeningItemDTO[];
  tracks: CinemaAudioTrackDTO[];
  stats: {
    totalFilms: number;
    totalPhotos: number;
    totalDurationMs: number;
  };
}

export interface CinemaFilmDTO {
  event: MemoryEventDTO;
  assets: MediaAssetDTO[];
  activeConfig: CinemaConfigDTO;
  configs: CinemaConfigDTO[];
  tracks: CinemaAudioTrackDTO[];
}

export interface UpdateCinemaConfigInput {
  presetKey?: string;
  presetLabel?: string;
  titleOverride?: string | null;
  openingText?: string | null;
  endingText?: string | null;
  theme?: CinemaThemeId;
  pace?: CinemaPace;
  musicTrackId?: string | null;
  chapters?: CinemaChapterDTO[];
  assetOrder?: string[] | null;
  highlightIds?: string[] | null;
  makeDefault?: boolean;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// =========================================================================
// MOMENTS STUDIO — Archive Workspace DTOs (Phase 08.4.1)
// =========================================================================

export interface StudioTagDTO {
  id: string;
  name: string;
  category: TagCategory;
  assetCount: number;
  memoryCount: number;
  createdAt: string;
}

export interface StudioAssetMemoryRefDTO {
  id: string;
  slug: string;
  title: string;
  type: EventType;
  role: AssetRole;
  isCover: boolean;
}

export interface StudioAssetDTO extends MediaAssetDTO {
  originalFilename: string | null;
  originalFormat: string | null;
  originalMimeType: string | null;
  originalByteSize: number | null;
  originalSha256: string | null;
  versionCount: number;
  importedAt: string;
  updatedAt: string;
  ingestStatus: IngestStatus;
  isFeatured: boolean;
  galleryRank: number | null;
  galleryCaption: string | null;
  takenSource: TakenSource;
  exifTakenAt: string | null;
  memoryDateRef: { memoryTitle: string; label: string } | null;
  tagRefs: Array<{ id: string; name: string; category: TagCategory }>;
  linkedMemories: StudioAssetMemoryRefDTO[];
}

export interface StudioMemorySummaryDTO {
  dbId: string;
  event: MemoryEventDTO;
  tagRefs: Array<{ id: string; name: string; category: TagCategory }>;
  updatedAt: string;
  createdAt: string;
}

export interface StudioIngestJobSummaryDTO {
  id: string;
  sourceType: string;
  status: string;
  totalFiles: number;
  processedFiles: number;
  skippedFiles: number;
  failedFiles: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface StudioOverviewDTO {
  stats: {
    totalAssets: number;
    featuredAssets: number;
    unlinkedAssets: number;
    undatedAssets: number;
    untaggedAssets: number;
    totalMemories: number;
    undatedMemories: number;
    unlocatedMemories: number;
    milestoneMemories: number;
    totalTags: number;
    trashedCount?: number;
  };
  eventTypeCounts: Record<EventType, number>;
  facets: {
    years: string[];
    places: Array<{ id: string; name: string; region?: string }>;
    memories: Array<{ id: string; slug: string; title: string; type: EventType; mediaCount: number }>;
    tags: StudioTagDTO[];
  };
  recentJobs: StudioIngestJobSummaryDTO[];
}

export interface StudioAssetQuery {
  q?: string;
  tagId?: string;
  eventType?: EventType | 'all';
  year?: string;
  placeId?: string;
  memoryId?: string;
  featured?: 'all' | 'only' | 'not';
  frameClass?: FrameClass | 'all';
  sort?: 'newest' | 'oldest' | 'imported';
  cursor?: string;
  limit?: number;
}

export interface StudioImportItemResultDTO {
  filename: string;
  status: 'imported' | 'deduplicated' | 'rebuilt' | 'failed';
  assetId?: string;
  fileVersionId?: string;
  sha256?: string;
  byteSize?: number;
  originalSaved?: boolean;
  errorCode?: string;
  errorMessage?: string;
  asset?: StudioAssetDTO | null;
}

export interface StudioImportBatchResultDTO {
  jobId: string;
  status: 'completed' | 'completed_with_errors' | 'failed';
  totalFiles: number;
  imported: number;
  deduplicated: number;
  rebuilt: number;
  failed: number;
  items: StudioImportItemResultDTO[];
}

export interface CreateMemoryInput {
  title: string;
  shortTitle?: string;
  summary?: string;
  storyMd?: string | null;
  eventType?: EventType;
  datePrecision?: DatePrecision;
  dateStart?: string | null;
  dateEnd?: string | null;
  isOngoing?: boolean;
  placeName?: string | null;
  placeRegion?: string | null;
  placeLat?: number | null;
  placeLng?: number | null;
  placeCountry?: string | null;
  placeProvince?: string | null;
  placeCity?: string | null;
  isMilestone?: boolean;
  lifeStage?: string | null;
  homeSceneRank?: number | null;
  featuredRank?: number | null;
  tagIds?: string[];
  assetIds?: string[];
  coverAssetId?: string | null;
}

export interface BatchUpdateAssetsInput {
  assetIds: string[];
  addTagIds?: string[];
  removeTagIds?: string[];
  addToMemoryId?: string;
  isFeatured?: boolean;
  takenPrecision?: TakenPrecision;
  takenAt?: string | null;
  takenTzOffset?: string | null;
  restoreExifDate?: boolean;
  placeName?: string | null;
  placeRegion?: string | null;
  placeLat?: number | null;
  placeLng?: number | null;
}

export interface StudioAudioTrackItemDTO extends CinemaAudioTrackDTO {
  mimeType: string;
  byteSize: number | null;
  sha256: string | null;
  createdAt: string | null;
  usedByMemories: Array<{
    memoryId: string;
    slug: string;
    title: string;
    usage: 'explicit' | 'theme_slot';
  }>;
}

export interface StudioAudioLibraryDTO {
  customTracks: StudioAudioTrackItemDTO[];
  builtinTracks: StudioAudioTrackItemDTO[];
  themeSlots: Array<{
    theme: CinemaThemeId;
    themeNameZh: string;
    slotTitle: string;
    targetBpmRange: string;
    boundTrackId: string | null;
    boundTrackTitle: string | null;
    fallbackTrackId: string;
    fallbackTrackTitle: string;
    usingFallback: boolean;
  }>;
}

export interface StudioLifeStageDTO {
  id: string;
  name: string;
  periodLabel: string | null;
  description: string;
  sortOrder: number;
  memoryCount: number;
  milestoneCount: number;
  photoCount: number;
  dateSpan: [string, string] | null;
  persisted: boolean;
}

export interface StudioLifeArchiveDTO {
  stages: StudioLifeStageDTO[];
  memories: StudioMemorySummaryDTO[];
  stats: {
    totalMemories: number;
    milestoneCount: number;
    stagedCount: number;
    unstagedCount: number;
    stageCount: number;
  };
}

export interface StudioGalleryDTO {
  featured: StudioAssetDTO[];
  totalAssets: number;
  featuredCount: number;
}

/* --------------------------------------------------- Phase 08.4.3 Archive Protection */

export type TrashEntityType = 'asset' | 'memory' | 'audio';

export interface TrashImpactDTO {
  entityType: TrashEntityType;
  entityId: string;
  title: string;
  subtitle: string | null;
  byteSize: number;
  affectedMemories: Array<{ id: string; slug: string; title: string; isCover: boolean }>;
  affectedHomeCuration: boolean;
  affectedFeaturedGallery: boolean;
  affectedCinemaConfigs: Array<{ memoryId: string; memoryTitle: string; presetKey: string }>;
  affectedAudioThemeSlot: CinemaThemeId | null;
  linkedPhotoCount: number;
  reassuranceNotes: string[];
}

export interface TrashItemDTO {
  entityType: TrashEntityType;
  entityId: string;
  title: string;
  subtitle: string | null;
  deletedAt: string;
  thumbUrl: string | null;
  byteSize: number;
  originalLocation: string;
  metaSummary: string;
  canRestore: boolean;
  restorationHints: string[];
}

export interface TrashOverviewDTO {
  items: TrashItemDTO[];
  counts: {
    total: number;
    assets: number;
    memories: number;
    audio: number;
  };
  totalByteSize: number;
  policyNote: string;
}

export interface TrashRestoreResultDTO {
  restoredCount: number;
  items: Array<{
    entityType: TrashEntityType;
    entityId: string;
    title: string;
    restored: boolean;
    warnings: string[];
  }>;
}

export interface BackupArchiveSummaryDTO {
  photoAssets: number;
  trashedAssets: number;
  fileVersions: number;
  memories: number;
  trashedMemories: number;
  audioTracks: number;
  trashedAudioTracks: number;
  tags: number;
  lifeStages: number;
  cinemaConfigs: number;
  featuredPhotos: number;
  hasHomeCuration: boolean;
}

export interface BackupSummaryDTO {
  id: string;
  bundleName: string;
  bundleDir: string;
  manifestVersion: number;
  schemaVersion: string | null;
  createdAt: string;
  totalByteSize: number;
  dbByteSize: number;
  dbSnapshotSha256: string;
  includesOriginals: boolean;
  includesAudio: boolean;
  regenerableDerivativesExcluded: boolean;
  photoVersionCount: number;
  audioTrackCount: number;
  integrityStatus: 'verified' | 'warning' | 'corrupt' | 'unverified';
  summary: BackupArchiveSummaryDTO | null;
  issues: string[];
}

export interface BackupVerificationDTO {
  backupId: string;
  bundleDir: string;
  verifiedAt: string;
  ok: boolean;
  manifestVersion: number;
  isPartialBackup?: boolean;
  uncoveredAudioCount?: number;
  schemaVersion: string | null;
  schemaSupported: boolean;
  dbSha256Valid: boolean;
  dbIntegrityOk: boolean;
  dbForeignKeyOk: boolean;
  totalPhotoFiles: number;
  verifiedPhotoFiles: number;
  missingPhotoFiles: number;
  corruptPhotoFiles: number;
  totalAudioFiles: number;
  verifiedAudioFiles: number;
  missingAudioFiles: number;
  corruptAudioFiles: number;
  totalByteSize: number;
  summary: BackupArchiveSummaryDTO | null;
  issues: string[];
}

export interface BackupFailureRecordDTO {
  id: string;
  createdAt: string;
  status: 'ok' | 'warning' | 'failed';
  summary: string;
  targetDir?: string;
  errorMessage?: string;
}

export interface BackupsOverviewDTO {
  defaultBackupDir: string;
  lastSuccessfulBackupAt: string | null;
  sameDiskWarning: string;
  derivativeStrategyNote: string;
  formalOverwritePolicyNote: string;
  backups: BackupSummaryDTO[];
  recentRuns: BackupFailureRecordDTO[];
  freeDiskBytes: number | null;
}

export interface RestoreDryRunResultDTO {
  backupId: string;
  ok: boolean;
  checkedAt: string;
  verification: BackupVerificationDTO;
  requiredBytes: number;
  availableBytes: number | null;
  enoughDiskSpace: boolean;
  restoredDbCounts: {
    assets: number;
    fileVersions: number;
    memories: number;
    audioTracks: number;
    tags: number;
    lifeStages: number;
    cinemaConfigs: number;
    trashSnapshots: number;
  } | null;
  issues: string[];
}

export interface IsolatedRestoreResultDTO {
  backupId: string;
  ok: boolean;
  targetDir: string;
  restoredAt: string;
  dbPath: string;
  verifiedPhotoFiles: number;
  verifiedAudioFiles: number;
  totalBytesWritten: number;
  derivativeNote: string;
  nextStepHint: string;
}

export interface StorageOverviewDTO {
  originals: { count: number; versionCount: number; byteSize: number };
  audio: { count: number; byteSize: number };
  derivatives: { fileCount: number; byteSize: number };
  database: { byteSize: number; walByteSize: number };
  backups: { count: number; byteSize: number };
  trash: { itemCount: number; assetCount: number; memoryCount: number; audioCount: number; byteSize: number };
  disk: { freeBytes: number | null; totalBytes: number | null };
  lastSuccessfulBackupAt: string | null;
  lastIntegrityCheck: {
    checkedAt: string;
    status: 'ok' | 'warning' | 'failed';
    summary: string;
  } | null;
}

export interface IntegrityCheckResultDTO {
  checkedAt: string;
  status: 'ok' | 'warning' | 'failed';
  summary: string;
  dbIntegrityOk: boolean;
  dbForeignKeyOk: boolean;
  originalsChecked: number;
  originalsValid: number;
  missingOriginals: Array<{ assetId: string; versionId: string; storageKey: string }>;
  corruptOriginals: Array<{
    assetId: string;
    versionId: string;
    storageKey: string;
    expected: string;
    actual: string;
  }>;
  audioChecked: number;
  audioValid: number;
  missingAudio: Array<{ trackId: string; title: string; storageKey: string }>;
  corruptAudio: Array<{ trackId: string; title: string; storageKey: string }>;
  audioMissingSha256Baseline?: Array<{ trackId: string; title: string; storageKey: string }>;
  brokenDbReferences: string[];
  unreferencedFiles: Array<{
    area: 'originals' | 'audio' | 'derivatives';
    relativePath: string;
    byteSize: number;
  }>;
  missingDerivativeAssets: Array<{ assetId: string; filename: string | null; missingPurposes: string[] }>;
  backupChecks: Array<{ backupId: string; ok: boolean; issueCount: number }>;
}

export interface DerivativeRebuildResultDTO {
  requestedCount: number;
  rebuiltCount: number;
  failedCount: number;
  items: Array<{ assetId: string; ok: boolean; variantCount: number; error?: string }>;
}

export type AuditLogCategory = 'import' | 'trash' | 'config' | 'backup' | 'restore' | 'health' | 'security';

export interface AuditLogItemDTO {
  id: string;
  action: string;
  category: AuditLogCategory;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  status: 'ok' | 'warning' | 'failed';
  meta: Record<string, unknown> | null;
  createdAt: string;
}

export interface SecurityOverviewDTO {
  accessMode: SiteAccessMode;
  privateOnlyEnforced: boolean;
  hostBinding: string;
  port: number;
  dataDir: string;
  permanentDeleteEnabled: boolean;
  autoEmptyTrashEnabled: boolean;
  activeSessionCount: number;
  logs: AuditLogItemDTO[];
  totalLogs: number;
}

export interface SearchMemoryHitDTO {
  id: string;
  slug: string;
  title: string;
  shortTitle: string;
  dateLabel: string;
  placeName: string | null;
  placeId: string | null;
  summary: string;
  mediaCount: number;
  isMilestone: boolean;
  lifeStage: string | null;
  thumb: string | null;
}

export interface SearchPhotoHitDTO {
  id: string;
  caption: string;
  galleryCaption: string | null;
  thumb: string;
  takenLabel: string | null;
  memoryId: string | null;
  memoryTitle: string | null;
  tags: string[];
}

export interface SearchPlaceHitDTO {
  id: string;
  name: string;
  region: string | null;
  eventCount: number;
  photoCount: number;
}

export interface SearchTagHitDTO {
  name: string;
  count: number;
}

export interface SearchYearHitDTO {
  year: number;
  eventCount: number;
  photoCount: number;
}

export interface SearchLifeStageHitDTO {
  id: string;
  name: string;
  periodLabel: string | null;
  description: string;
  memoryCount: number;
}

export interface GlobalSearchResultDTO {
  query: string;
  totalHits: number;
  memories: SearchMemoryHitDTO[];
  photos: SearchPhotoHitDTO[];
  places: SearchPlaceHitDTO[];
  tags: SearchTagHitDTO[];
  years: SearchYearHitDTO[];
  lifeStages: SearchLifeStageHitDTO[];
}

export interface ArchiveRepository {
  readonly mode: 'sample' | 'api';
  getAuthMe(): Promise<AuthMeDTO>;
  setupOwner(password: string, displayName?: string): Promise<AuthMeDTO>;
  login(password: string): Promise<AuthMeDTO>;
  logout(): Promise<void>;
  getHomePayload(): Promise<HomePayloadDTO>;
  searchArchive(query: string, limit?: number): Promise<GlobalSearchResultDTO>;
  listMemories(query: MemoryQuery): Promise<PaginatedResult<MemoryEventDTO>>;
  getMemoryFacets(): Promise<MemoryFacetsDTO>;
  getMemoryDetail(idOrSlug: string): Promise<MemoryDetailDTO | null>;
  listMemoryAssets(
    idOrSlug: string,
    cursor?: string,
    limit?: number,
  ): Promise<PaginatedResult<MediaAssetDTO>>;
  getGalleryOverview(): Promise<GalleryOverviewDTO>;
  listGalleryAssets(query?: GalleryAssetsQuery): Promise<PaginatedResult<GalleryAssetItemDTO>>;
  getTimelineOverview(query?: TimelineOverviewQuery): Promise<TimelineOverviewDTO>;
  listTimelineEvents(query: TimelineEventsQuery): Promise<PaginatedResult<MemoryEventDTO>>;
  getPlacesOverview(): Promise<PlacesOverviewDTO>;
  listPlaceMemories(
    locationId: string,
    cursor?: string,
    limit?: number,
  ): Promise<PaginatedResult<MemoryEventDTO>>;
  getCinemaOverview(): Promise<CinemaOverviewDTO>;
  getCinemaFilm(idOrSlug: string, presetKey?: string): Promise<CinemaFilmDTO | null>;
  saveCinemaConfig(idOrSlug: string, input: UpdateCinemaConfigInput): Promise<CinemaFilmDTO>;
  deleteCinemaPreset(idOrSlug: string, presetKey: string): Promise<CinemaFilmDTO>;
  uploadCinemaAudio(
    file: File,
    options?: {
      title?: string;
      artist?: string;
      boundTheme?: CinemaThemeId | null;
      durationMs?: number | null;
      analysis?: CinemaAudioAnalysisDTO | null;
    },
  ): Promise<CinemaAudioTrackDTO>;
  updateCinemaAudio(
    trackId: string,
    patch: { title?: string; artist?: string; boundTheme?: CinemaThemeId | null },
  ): Promise<CinemaAudioTrackDTO>;
  deleteCinemaAudio(trackId: string): Promise<void>;
}
