import { z } from 'zod';
import type {
  CinemaFilmDTO,
  CinemaOverviewDTO,
  CinemaScreeningItemDTO,
  HomeLightTableAssetDTO,
  HomePayloadDTO,
} from './types';

export const eventTypeSchema = z.enum(['travel', 'city', 'nature', 'daily', 'campus', 'milestone']);
export const visibilitySchema = z.enum(['private', 'shared', 'public']);
export const siteAccessModeSchema = z.enum(['private_only', 'curated_public']);
export const sourceOriginSchema = z.enum(['sample', 'archive']);
export const sortKeySchema = z.enum(['newest', 'oldest', 'most']);
export const variantPurposeSchema = z.enum([
  'thumb',
  'preview',
  'display',
  'viewer',
  'viewer_hd',
  'ambient',
  'poster',
  'video_web',
  'live_video',
  'original',
]);

export const focalPointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});

export const rgbTupleSchema = z.tuple([z.number(), z.number(), z.number()]);

export const ambientPaletteSchema = z.object({
  primary: rgbTupleSchema,
  secondary: rgbTupleSchema,
  highlight: rgbTupleSchema,
  shadow: rgbTupleSchema,
  warmth: z.enum(['warm', 'neutral', 'cool']),
});

export const tagCategorySchema = z.enum(['general', 'theme', 'subject', 'mood', 'style', 'place']);

export const geoPrecisionSchema = z.enum(['exact', 'city', 'region', 'country', 'unknown']);
export const coordSourceSchema = z.enum(['photo_gps', 'manual_confirmed', 'reference_gazetteer', 'unknown']);

export const placeSchema = z.object({
  id: z.string(),
  name: z.string(),
  region: z.string().optional(),
  countryCode: z.string().optional(),
  countryName: z.string().optional(),
  province: z.string().optional(),
  city: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  geoPrecision: geoPrecisionSchema.optional(),
  coordSource: coordSourceSchema.optional(),
});

export const mediaCreditSchema = z.object({
  author: z.string(),
  license: z.string(),
  sourceUrl: z.string(),
});

export const exifSummarySchema = z.object({
  make: z.string().optional(),
  model: z.string().optional(),
  lens: z.string().optional(),
  focalLength: z.string().optional(),
  aperture: z.string().optional(),
  shutter: z.string().optional(),
  iso: z.number().optional(),
  colorSpace: z.string().optional(),
  orientation: z.number().optional(),
});

export const mediaVariantSchema = z.object({
  purpose: variantPurposeSchema,
  format: z.string(),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  src: z.string(),
  byteSize: z.number().int().nonnegative().optional(),
});

export const mediaAssetSchema = z.object({
  id: z.string(),
  eventId: z.string(),
  kind: z.enum(['photo', 'live_photo', 'video']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  aspectRatio: z.number().positive(),
  frameClass: z.enum(['panorama', 'landscape', 'square', 'portrait', 'ultra_tall']),
  variants: z.array(mediaVariantSchema),
  thumb: z.string(),
  ambientSrc: z.string(),
  lqip: z.string(),
  ambient: z.tuple([z.number(), z.number(), z.number()]),
  glow: z.tuple([z.number(), z.number(), z.number()]),
  ambientPalette: ambientPaletteSchema.nullable().optional(),
  topLuma: z.number(),
  leftLuma: z.number(),
  focal: focalPointSchema,
  mobileFocal: focalPointSchema.nullable().optional(),
  takenAt: z.string().nullable(),
  takenTzOffset: z.string().nullable().optional(),
  takenPrecision: z.enum(['exact', 'day', 'month', 'year', 'unknown']),
  takenSource: z.enum(['exif', 'manual', 'unknown']).optional(),
  exifTakenAt: z.string().nullable().optional(),
  place: placeSchema.nullable().optional(),
  caption: z.string(),
  role: z.enum(['hero', 'highlight', 'normal', 'hidden']).optional(),
  isFeatured: z.boolean().optional(),
  galleryRank: z.number().int().nullable().optional(),
  galleryCaption: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  exif: exifSummarySchema.nullable().optional(),
  isHdr: z.boolean().optional(),
  hasLiveVideo: z.boolean().optional(),
  hasOriginalAccess: z.boolean().optional(),
  originalUrl: z.string().nullable().optional(),
  credit: mediaCreditSchema.nullable().optional(),
  visibility: visibilitySchema,
  source: sourceOriginSchema,
  currentVersionNumber: z.number().int().positive().optional(),
});

export const eventDateSchema = z.union([
  z.object({
    precision: z.enum(['day', 'month', 'year']),
    start: z.string(),
    end: z.string().optional(),
    ongoing: z.boolean().optional(),
  }),
  z.object({
    precision: z.literal('unknown'),
  }),
]);

export const memoryEventSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  shortTitle: z.string(),
  type: eventTypeSchema,
  date: eventDateSchema,
  place: placeSchema.nullable().optional(),
  summary: z.string(),
  storyMd: z.string().nullable().optional(),
  tags: z.array(z.string()),
  coverId: z.string().nullable(),
  cover: mediaAssetSchema.nullable(),
  coverFocal: focalPointSchema,
  coverMobileFocal: focalPointSchema.nullable().optional(),
  mediaCount: z.number().int().nonnegative(),
  mediaIds: z.array(z.string()),
  featured: z.boolean(),
  homeSceneRank: z.number().int().nullable().optional(),
  featuredRank: z.number().int().nullable().optional(),
  isMilestone: z.boolean().optional(),
  lifeStage: z.string().nullable().optional(),
  visibility: visibilitySchema,
  source: sourceOriginSchema,
});

export const authSetupBodySchema = z.object({
  password: z.string().min(8, '密码长度至少为 8 位').max(128),
  displayName: z.string().trim().min(1).max(60).optional(),
});

export const authLoginBodySchema = z.object({
  password: z.string().min(1, '请输入访问密码').max(128),
});

export const memoryQueryParamsSchema = z.object({
  type: z
    .union([eventTypeSchema, z.literal('all')])
    .optional()
    .default('all'),
  year: z.string().max(16).optional().default('all'),
  place: z.string().max(64).optional().default('all'),
  tag: z.string().max(64).optional(),
  sort: sortKeySchema.optional().default('newest'),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(48),
});

export const assetListQuerySchema = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(120),
});

export const authMeSchema = z.object({
  authenticated: z.boolean(),
  role: z.enum(['owner', 'guest']),
  ownerConfigured: z.boolean(),
  accessMode: siteAccessModeSchema,
  siteTitle: z.string(),
  siteSubtitle: z.string(),
  avatarUrl: z.string().nullable(),
  dataMode: z.enum(['api', 'sample']),
});

export const filterOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});

export const memoryFacetsSchema = z.object({
  type: z.array(filterOptionSchema),
  year: z.array(filterOptionSchema),
  place: z.array(filterOptionSchema),
  sort: z.array(filterOptionSchema),
});

export const homeHeroSceneConfigSchema = z.object({
  memoryId: z.string().min(1).max(80),
  enabled: z.boolean().default(true),
  coverAssetId: z.string().min(1).max(80).nullable().optional(),
  coverFocal: focalPointSchema.nullable().optional(),
  coverMobileFocal: focalPointSchema.nullable().optional(),
});

export const homeCurationConfigSchema = z.object({
  isCustom: z.boolean().optional().default(true),
  heroEyebrow: z.string().trim().max(40).default('MOMENTS'),
  heroTitle: z.string().trim().min(1, '请输入首页主标题').max(60).default('生活，仍在继续。'),
  heroSubtitle: z.string().trim().max(160).default('一个关于旅行、日常与成长的个人记忆空间。'),
  narrativeEyebrow: z.string().trim().max(60).default('MEMORIES IN MOTION'),
  narrativeTitle: z.string().trim().max(80).default('一段段正在展开的生活片段'),
  recentEnabled: z.boolean().default(true),
  recentTitle: z.string().trim().max(40).default('最近的记忆'),
  recentDesc: z.string().trim().max(120).default('刚刚记录的生活片段'),
  rediscoverEnabled: z.boolean().default(true),
  rediscoverTitle: z.string().trim().max(40).default('重新发现过去'),
  rediscoverDesc: z.string().trim().max(160).default('在时间与地点之间，找回那些值得回味的瞬间。'),
  scenes: z.array(homeHeroSceneConfigSchema).max(12).default([]),
  stageMemoryIds: z.array(z.string().min(1).max(80)).max(6).default([]),
  recentMemoryIds: z.array(z.string().min(1).max(80)).max(24).default([]),
});

export const homeLightTableAssetSchema = z.object({
  asset: mediaAssetSchema,
  eventId: z.string().min(1),
  eventSlug: z.string().min(1),
  eventTitle: z.string(),
  date: eventDateSchema,
  place: placeSchema.nullable().optional(),
});

export const homePayloadSchema = z.object({
  scenes: z.array(memoryEventSchema),
  stageEvents: z.array(memoryEventSchema).optional(),
  recent: z.array(memoryEventSchema),
  lightTableAssets: z.array(homeLightTableAssetSchema),
  globe: z
    .object({
      src: z.record(z.string(), z.string()),
      credit: z.object({
        author: z.string(),
        license: z.string(),
        sourceUrl: z.string(),
        title: z.string().optional(),
      }),
    })
    .nullable(),
  stats: z.object({
    memoryCount: z.number().int().nonnegative(),
    assetCount: z.number().int().nonnegative(),
  }),
  site: z.object({
    accessMode: siteAccessModeSchema,
    siteTitle: z.string(),
    siteSubtitle: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  curation: homeCurationConfigSchema.optional(),
});

export const paginatedMemoriesSchema = z.object({
  items: z.array(memoryEventSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
});

export const paginatedAssetsSchema = z.object({
  items: z.array(mediaAssetSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
});

export const memoryDetailSchema = z.object({
  event: memoryEventSchema,
  highlights: z.array(mediaAssetSchema),
  assets: z.array(mediaAssetSchema),
  nextCursor: z.string().nullable(),
  totalAssets: z.number().int().nonnegative(),
});

export const updateSiteConfigBodySchema = z.object({
  accessMode: siteAccessModeSchema.optional(),
  siteTitle: z.string().trim().min(1).max(80).optional(),
  siteSubtitle: z.string().trim().min(1).max(160).optional(),
  ownerAvatarAssetId: z.string().nullable().optional(),
});

export const updateMemoryCurationBodySchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  shortTitle: z.string().trim().min(1).max(40).optional(),
  summary: z.string().max(400).optional(),
  storyMd: z.string().max(8000).nullable().optional(),
  eventType: eventTypeSchema.optional(),
  coverAssetId: z.string().nullable().optional(),
  coverFocal: focalPointSchema.nullable().optional(),
  coverMobileFocal: focalPointSchema.nullable().optional(),
  homeSceneRank: z.number().int().min(1).max(99).nullable().optional(),
  featuredRank: z.number().int().min(1).max(999).nullable().optional(),
  isMilestone: z.boolean().optional(),
  lifeStage: z.string().trim().max(40).nullable().optional(),
  datePrecision: z.enum(['day', 'month', 'year', 'unknown']).optional(),
  dateStart: z
    .string()
    .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/)
    .nullable()
    .optional(),
  dateEnd: z
    .string()
    .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/)
    .nullable()
    .optional(),
  isOngoing: z.boolean().optional(),
  placeName: z.string().trim().max(80).nullable().optional(),
  placeRegion: z.string().trim().max(120).nullable().optional(),
  placeLat: z.number().min(-90).max(90).nullable().optional(),
  placeLng: z.number().min(-180).max(180).nullable().optional(),
  placeCountry: z.string().trim().max(80).nullable().optional(),
  placeProvince: z.string().trim().max(80).nullable().optional(),
  placeCity: z.string().trim().max(80).nullable().optional(),
  tagIds: z.array(z.string().min(1).max(80)).max(64).optional(),
});

export const createMemoryBodySchema = z.object({
  title: z.string().trim().min(1, '请输入记忆标题').max(80),
  shortTitle: z.string().trim().min(1).max(40).optional(),
  summary: z.string().max(400).optional().default(''),
  storyMd: z.string().max(8000).nullable().optional(),
  eventType: eventTypeSchema.optional().default('daily'),
  datePrecision: z.enum(['day', 'month', 'year', 'unknown']).optional().default('unknown'),
  dateStart: z
    .string()
    .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/)
    .nullable()
    .optional(),
  dateEnd: z
    .string()
    .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/)
    .nullable()
    .optional(),
  isOngoing: z.boolean().optional(),
  placeName: z.string().trim().max(80).nullable().optional(),
  placeRegion: z.string().trim().max(120).nullable().optional(),
  placeLat: z.number().min(-90).max(90).nullable().optional(),
  placeLng: z.number().min(-180).max(180).nullable().optional(),
  placeCountry: z.string().trim().max(80).nullable().optional(),
  placeProvince: z.string().trim().max(80).nullable().optional(),
  placeCity: z.string().trim().max(80).nullable().optional(),
  isMilestone: z.boolean().optional().default(false),
  lifeStage: z.string().trim().max(40).nullable().optional(),
  homeSceneRank: z.number().int().min(1).max(99).nullable().optional(),
  featuredRank: z.number().int().min(1).max(999).nullable().optional(),
  tagIds: z.array(z.string().min(1).max(80)).max(64).optional(),
  assetIds: z.array(z.string().min(1).max(80)).max(500).optional(),
  coverAssetId: z.string().min(1).max(80).nullable().optional(),
});

export const addMemoryAssetsBodySchema = z.object({
  assetIds: z.array(z.string().min(1).max(80)).min(1).max(500),
});

export const reorderMemoryAssetsBodySchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1),
});

export const updateMemoryAssetLinkBodySchema = z.object({
  role: z.enum(['hero', 'highlight', 'normal', 'hidden']).optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  captionOverride: z.string().max(300).nullable().optional(),
});

export const updateAssetCurationBodySchema = z.object({
  caption: z.string().max(300).optional(),
  focal: focalPointSchema.optional(),
  mobileFocal: focalPointSchema.nullable().optional(),
  isFeatured: z.boolean().optional(),
  galleryRank: z.number().int().min(1).max(9999).nullable().optional(),
  galleryCaption: z.string().max(300).nullable().optional(),
  tagIds: z.array(z.string().min(1).max(80)).max(64).optional(),
  takenAt: z.string().max(40).nullable().optional(),
  takenPrecision: z.enum(['exact', 'day', 'month', 'year', 'unknown']).optional(),
  takenTzOffset: z
    .string()
    .regex(/^[+-]\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  restoreExifDate: z.boolean().optional(),
  placeName: z.string().trim().max(80).nullable().optional(),
  placeRegion: z.string().trim().max(120).nullable().optional(),
  placeLat: z.number().min(-90).max(90).nullable().optional(),
  placeLng: z.number().min(-180).max(180).nullable().optional(),
  placeCountry: z.string().trim().max(80).nullable().optional(),
  placeProvince: z.string().trim().max(80).nullable().optional(),
  placeCity: z.string().trim().max(80).nullable().optional(),
});

export const batchUpdateAssetsBodySchema = z.object({
  assetIds: z.array(z.string().min(1).max(80)).min(1, '请至少选择一张照片').max(500),
  addTagIds: z.array(z.string().min(1).max(80)).max(64).optional(),
  removeTagIds: z.array(z.string().min(1).max(80)).max(64).optional(),
  addToMemoryId: z.string().min(1).max(80).optional(),
  isFeatured: z.boolean().optional(),
  takenPrecision: z.enum(['exact', 'day', 'month', 'year', 'unknown']).optional(),
  takenAt: z.string().max(40).nullable().optional(),
  takenTzOffset: z
    .string()
    .regex(/^[+-]\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  restoreExifDate: z.boolean().optional(),
  placeName: z.string().trim().max(80).nullable().optional(),
  placeRegion: z.string().trim().max(120).nullable().optional(),
  placeLat: z.number().min(-90).max(90).nullable().optional(),
  placeLng: z.number().min(-180).max(180).nullable().optional(),
});

export const reorderGalleryBodySchema = z.object({
  assetIds: z.array(z.string().min(1).max(80)).max(500),
});

export const createLifeStageBodySchema = z.object({
  name: z.string().trim().min(1, '请输入人生阶段名称').max(40, '阶段名称不超过 40 个字符'),
  periodLabel: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().max(300).optional().default(''),
});

export const updateLifeStageBodySchema = z.object({
  name: z.string().trim().min(1, '请输入人生阶段名称').max(40, '阶段名称不超过 40 个字符').optional(),
  periodLabel: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().max(300).optional(),
});

export const reorderLifeStagesBodySchema = z.object({
  stageIds: z.array(z.string().min(1).max(80)).min(1).max(100),
});

export const createTagBodySchema = z.object({
  name: z.string().trim().min(1, '请输入标签名称').max(32, '标签名称不超过 32 个字符'),
  category: tagCategorySchema.optional().default('general'),
});

export const updateTagBodySchema = z.object({
  name: z.string().trim().min(1, '请输入标签名称').max(32, '标签名称不超过 32 个字符').optional(),
  category: tagCategorySchema.optional(),
});

/* --------------------------------------------------- Phase 08.4.3 Archive Protection */

export const trashEntityTypeSchema = z.enum(['asset', 'memory', 'audio']);

export const trashDeleteBodySchema = z.object({
  entityType: trashEntityTypeSchema,
  entityId: z.string().min(1).max(80),
});

export const trashRestoreBodySchema = z.object({
  items: z
    .array(
      z.object({
        entityType: trashEntityTypeSchema,
        entityId: z.string().min(1).max(80),
      }),
    )
    .min(1, '请至少选择一项要恢复的内容')
    .max(200),
});

export const createBackupBodySchema = z.object({
  targetDir: z.string().trim().min(1).max(400).optional(),
});

export const verifyBackupBodySchema = z.object({
  backupId: z.string().min(1).max(120),
});

export const restoreDryRunBodySchema = z.object({
  backupId: z.string().min(1).max(120),
});

export const isolatedRestoreBodySchema = z.object({
  backupId: z.string().min(1).max(120),
  targetDir: z.string().trim().min(1, '请输入独立的目标恢复目录路径').max(400),
  confirmPhrase: z.literal('RESTORE_ISOLATED'),
});

export const rebuildDerivativesBodySchema = z.object({
  assetIds: z.array(z.string().min(1).max(80)).max(500).optional(),
});

export const studioTagAssetsBodySchema = z.object({
  addAssetIds: z.array(z.string().min(1).max(80)).max(500).optional(),
  removeAssetIds: z.array(z.string().min(1).max(80)).max(500).optional(),
});

export const studioAssetQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  tagId: z.string().max(80).optional(),
  eventType: z
    .union([eventTypeSchema, z.literal('all')])
    .optional()
    .default('all'),
  year: z.string().max(16).optional(),
  placeId: z.string().max(80).optional(),
  memoryId: z.string().max(80).optional(),
  featured: z.enum(['all', 'only', 'not']).optional().default('all'),
  frameClass: z
    .enum(['all', 'panorama', 'landscape', 'square', 'portrait', 'ultra_tall'])
    .optional()
    .default('all'),
  sort: z.enum(['newest', 'oldest', 'imported']).optional().default('newest'),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(120),
});

const isoDateQuerySchema = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/);

export const timelineOverviewQuerySchema = z.object({
  from: isoDateQuerySchema.optional(),
  to: isoDateQuerySchema.optional(),
  lifeStage: z.string().trim().max(40).optional(),
  milestoneOnly: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
});

export const timelineEventsQuerySchema = z.object({
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  month: z.union([z.literal('year-only'), z.coerce.number().int().min(1).max(12)]).optional(),
  undated: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
  from: isoDateQuerySchema.optional(),
  to: isoDateQuerySchema.optional(),
  lifeStage: z.string().trim().max(40).optional(),
  milestoneOnly: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
  sort: z.enum(['newest', 'oldest']).optional().default('newest'),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
});

export const timelineMilestoneRefSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  date: eventDateSchema,
});

export const timelineEventNodeRefSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  shortTitle: z.string(),
  date: eventDateSchema,
  placeName: z.string().nullable(),
  mediaCount: z.number().int().nonnegative(),
  isMilestone: z.boolean(),
  lifeStage: z.string().nullable(),
  cover: mediaAssetSchema.nullable(),
  coverFocal: focalPointSchema,
  coverMobileFocal: focalPointSchema.nullable().optional(),
});

export const timelineLifeStageSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  periodLabel: z.string().nullable(),
  description: z.string(),
  memoryCount: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
});

export const timelineOnThisDaySchema = z.object({
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
  items: z.array(memoryEventSchema),
});

export const timelineMonthBucketSchema = z.object({
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  key: z.string(),
  eventCount: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
  cover: mediaAssetSchema.nullable(),
  coverFocal: focalPointSchema,
  coverMobileFocal: focalPointSchema.nullable().optional(),
  coverEventId: z.string().nullable(),
  previewCovers: z.array(mediaAssetSchema),
  eventIds: z.array(z.string()),
  milestoneCount: z.number().int().nonnegative().optional(),
  milestones: z.array(timelineMilestoneRefSchema).optional(),
  previewTitles: z.array(z.string()).optional(),
  events: z.array(timelineEventNodeRefSchema).optional(),
});

export const timelineYearBucketSchema = z.object({
  year: z.number().int(),
  eventCount: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
  activeMonthCount: z.number().int().nonnegative(),
  yearOnlyEventCount: z.number().int().nonnegative(),
  yearOnlyPhotoCount: z.number().int().nonnegative(),
  cover: mediaAssetSchema.nullable(),
  coverFocal: focalPointSchema,
  coverMobileFocal: focalPointSchema.nullable().optional(),
  coverEventId: z.string().nullable(),
  previewCovers: z.array(mediaAssetSchema),
  months: z.array(timelineMonthBucketSchema),
  yearOnlyEventIds: z.array(z.string()),
  milestoneCount: z.number().int().nonnegative().optional(),
  milestones: z.array(timelineMilestoneRefSchema).optional(),
  lifeStages: z.array(z.string()).optional(),
  highlightEvents: z.array(timelineEventNodeRefSchema).optional(),
});

export const timelineOverviewSchema = z.object({
  years: z.array(timelineYearBucketSchema),
  undated: z.object({
    eventCount: z.number().int().nonnegative(),
    photoCount: z.number().int().nonnegative(),
    cover: mediaAssetSchema.nullable(),
    coverFocal: focalPointSchema,
    coverMobileFocal: focalPointSchema.nullable().optional(),
    coverEventId: z.string().nullable(),
    eventIds: z.array(z.string()),
  }),
  lifeStages: z.array(timelineLifeStageSummarySchema).optional(),
  onThisDay: timelineOnThisDaySchema.nullable().optional(),
  stats: z.object({
    totalEvents: z.number().int().nonnegative(),
    datedEvents: z.number().int().nonnegative(),
    undatedEvents: z.number().int().nonnegative(),
    totalPhotos: z.number().int().nonnegative(),
    yearSpan: z.tuple([z.number().int(), z.number().int()]).nullable(),
    milestoneCount: z.number().int().nonnegative().optional(),
  }),
  dateRange: z
    .object({
      from: z.string().optional(),
      to: z.string().optional(),
    })
    .optional(),
});

export const galleryWarmthSchema = z.enum(['warm', 'cool', 'neutral']);
export const galleryFrameFilterSchema = z.enum(['all', 'landscape', 'portrait', 'square', 'panorama']);

export const galleryMemoryLinkSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  shortTitle: z.string(),
  date: eventDateSchema,
  placeName: z.string().nullable(),
  mediaCount: z.number().int().nonnegative(),
});

export const galleryAssetItemSchema = z.object({
  asset: mediaAssetSchema,
  warmth: galleryWarmthSchema,
  primaryMemory: galleryMemoryLinkSchema.nullable(),
  linkedMemories: z.array(galleryMemoryLinkSchema),
});

export const galleryThemeFacetSchema = z.object({
  name: z.string(),
  count: z.number().int().nonnegative(),
  coverAssets: z.array(mediaAssetSchema),
});

export const galleryOverviewSchema = z.object({
  featured: z.array(galleryAssetItemSchema),
  themes: z.array(galleryThemeFacetSchema),
  facets: z.object({
    warmthCounts: z.object({
      warm: z.number().int().nonnegative(),
      cool: z.number().int().nonnegative(),
      neutral: z.number().int().nonnegative(),
    }),
    frameCounts: z.object({
      landscape: z.number().int().nonnegative(),
      portrait: z.number().int().nonnegative(),
      square: z.number().int().nonnegative(),
      panorama: z.number().int().nonnegative(),
    }),
    totalPhotos: z.number().int().nonnegative(),
    featuredCount: z.number().int().nonnegative(),
    memoryCount: z.number().int().nonnegative(),
  }),
});

export const galleryAssetsQuerySchema = z.object({
  featured: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
  tag: z.string().trim().max(64).optional(),
  frame: galleryFrameFilterSchema.optional().default('all'),
  warmth: z
    .union([galleryWarmthSchema, z.literal('all')])
    .optional()
    .default('all'),
  memoryId: z.string().trim().max(80).optional(),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(120),
});

export const paginatedGalleryAssetsSchema = z.object({
  items: z.array(galleryAssetItemSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
});

export const placeLocationSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  region: z.string().optional(),
  countryCode: z.string().optional(),
  countryName: z.string().optional(),
  province: z.string().optional(),
  city: z.string().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  geoPrecision: z.enum(['exact', 'city', 'region', 'country']),
  coordSource: z.enum(['photo_gps', 'manual_confirmed', 'reference_gazetteer']),
  eventCount: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
  dateSpan: z.tuple([z.string(), z.string()]).nullable(),
  cover: mediaAssetSchema.nullable(),
  coverFocal: focalPointSchema,
  coverMobileFocal: focalPointSchema.nullable().optional(),
  coverEventId: z.string().nullable(),
  eventIds: z.array(z.string()),
  events: z.array(memoryEventSchema),
});

export const placesOverviewSchema = z.object({
  locations: z.array(placeLocationSummarySchema),
  unlocated: z.object({
    eventCount: z.number().int().nonnegative(),
    photoCount: z.number().int().nonnegative(),
    events: z.array(memoryEventSchema),
  }),
  stats: z.object({
    locatedPlacesCount: z.number().int().nonnegative(),
    locatedEventsCount: z.number().int().nonnegative(),
    unlocatedEventsCount: z.number().int().nonnegative(),
    totalEvents: z.number().int().nonnegative(),
    totalPhotos: z.number().int().nonnegative(),
    countryCount: z.number().int().nonnegative(),
    regionCount: z.number().int().nonnegative(),
  }),
});

export const cinemaThemeSchema = z.enum(['urban_light', 'into_nature', 'everyday_moments']);
export const cinemaPaceSchema = z.enum(['gentle', 'balanced', 'rhythmic']);

export const cinemaChapterSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(60),
  startAssetId: z.string().min(1).max(80),
});

export const cinemaAudioAnalysisSchema = z.object({
  bpm: z.number().min(30).max(240),
  beatMarkersMs: z.array(z.number().nonnegative()).max(800),
  accentMarkersMs: z.array(z.number().nonnegative()).max(300),
  energyPeaksMs: z.array(z.number().nonnegative()).max(64),
  recommendedSegmentStartMs: z.number().nonnegative(),
});

export const cinemaAudioTrackSchema = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string(),
  source: z.enum(['builtin', 'custom']),
  isFallback: z.boolean().optional(),
  themeHint: cinemaThemeSchema.nullable().optional(),
  boundTheme: cinemaThemeSchema.nullable().optional(),
  src: z.string(),
  durationMs: z.number().int().positive().nullable(),
  bpm: z.number().positive().nullable().optional(),
  beatMarkersMs: z.array(z.number().nonnegative()).optional(),
  accentMarkersMs: z.array(z.number().nonnegative()).optional(),
  energyPeaksMs: z.array(z.number().nonnegative()).optional(),
  recommendedSegmentStartMs: z.number().nonnegative().optional(),
  analyzed: z.boolean().optional(),
  license: z.string().optional(),
});

export const updateCinemaAudioBodySchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  artist: z.string().trim().max(80).optional(),
  boundTheme: cinemaThemeSchema.nullable().optional(),
});

export const cinemaConfigSchema = z.object({
  presetKey: z.string().min(1).max(48),
  presetLabel: z.string().min(1).max(60),
  titleOverride: z.string().nullable(),
  openingText: z.string().nullable(),
  endingText: z.string().nullable(),
  theme: cinemaThemeSchema,
  pace: cinemaPaceSchema,
  musicTrackId: z.string().nullable(),
  chapters: z.array(cinemaChapterSchema),
  assetOrder: z.array(z.string()).nullable(),
  highlightIds: z.array(z.string()).nullable(),
  isDefault: z.boolean(),
  isCustom: z.boolean().optional(),
  updatedAt: z.string().optional(),
});

export const cinemaScreeningItemSchema = z.object({
  event: memoryEventSchema,
  recommended: z.boolean(),
  activeConfig: cinemaConfigSchema,
  configs: z.array(cinemaConfigSchema),
  previewCovers: z.array(mediaAssetSchema),
  durationMs: z.number().int().nonnegative(),
  durationByTheme: z
    .object({
      urban_light: z.number().int().nonnegative(),
      into_nature: z.number().int().nonnegative(),
      everyday_moments: z.number().int().nonnegative(),
    })
    .optional(),
  sceneCount: z.number().int().nonnegative(),
  highlightCount: z.number().int().nonnegative(),
  resolvedTheme: cinemaThemeSchema,
  resolvedTrackTitle: z.string().nullable(),
  hasCustomConfig: z.boolean().optional(),
});

export const cinemaOverviewSchema = z.object({
  featured: cinemaScreeningItemSchema.nullable(),
  items: z.array(cinemaScreeningItemSchema),
  tracks: z.array(cinemaAudioTrackSchema),
  stats: z.object({
    totalFilms: z.number().int().nonnegative(),
    totalPhotos: z.number().int().nonnegative(),
    totalDurationMs: z.number().int().nonnegative(),
  }),
});

export const cinemaFilmSchema = z.object({
  event: memoryEventSchema,
  assets: z.array(mediaAssetSchema),
  activeConfig: cinemaConfigSchema,
  configs: z.array(cinemaConfigSchema),
  tracks: z.array(cinemaAudioTrackSchema),
});

export const updateCinemaConfigBodySchema = z.object({
  presetKey: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{1,48}$/)
    .optional(),
  presetLabel: z.string().trim().min(1).max(60).optional(),
  titleOverride: z.string().trim().max(80).nullable().optional(),
  openingText: z.string().trim().max(240).nullable().optional(),
  endingText: z.string().trim().max(240).nullable().optional(),
  theme: cinemaThemeSchema.optional(),
  pace: cinemaPaceSchema.optional(),
  musicTrackId: z.string().trim().max(80).nullable().optional(),
  chapters: z.array(cinemaChapterSchema).max(24).optional(),
  assetOrder: z.array(z.string().min(1).max(80)).max(500).nullable().optional(),
  highlightIds: z.array(z.string().min(1).max(80)).max(200).nullable().optional(),
  makeDefault: z.boolean().optional(),
});

// ============================================================================
// Phase 08.5.3 — Global Local Memory Search
// ============================================================================

export const globalSearchQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

export const globalSearchResultSchema = z.object({
  query: z.string(),
  totalHits: z.number().int().nonnegative(),
  memories: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      title: z.string(),
      shortTitle: z.string(),
      dateLabel: z.string(),
      placeName: z.string().nullable(),
      placeId: z.string().nullable(),
      summary: z.string(),
      mediaCount: z.number().int().nonnegative(),
      isMilestone: z.boolean(),
      lifeStage: z.string().nullable(),
      thumb: z.string().nullable(),
    }),
  ),
  photos: z.array(
    z.object({
      id: z.string(),
      caption: z.string(),
      galleryCaption: z.string().nullable(),
      thumb: z.string(),
      takenLabel: z.string().nullable(),
      memoryId: z.string().nullable(),
      memoryTitle: z.string().nullable(),
      tags: z.array(z.string()),
    }),
  ),
  places: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      region: z.string().nullable(),
      eventCount: z.number().int().nonnegative(),
      photoCount: z.number().int().nonnegative(),
    }),
  ),
  tags: z.array(
    z.object({
      name: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
  years: z.array(
    z.object({
      year: z.number().int(),
      eventCount: z.number().int().nonnegative(),
      photoCount: z.number().int().nonnegative(),
    }),
  ),
  lifeStages: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      periodLabel: z.string().nullable(),
      description: z.string(),
      memoryCount: z.number().int().nonnegative(),
    }),
  ),
});

// ============================================================================
// Phase 08.6-R3 — Compile-Time Bidirectional & Exact-Key Schema <-> DTO Parity
// Zero runtime overhead: fails `tsc --noEmit` if a Home or Cinema DTO and its
// runtime Zod schema diverge in top-level keys (including one-sided optional
// keys), assignability (Schema -> DTO or DTO -> Schema), optionality,
// nullability, or nested/array element shapes.
// ============================================================================

export type AssertExactKeys<A, B> = [Exclude<keyof A, keyof B>] extends [never]
  ? [Exclude<keyof B, keyof A>] extends [never]
    ? true
    : false
  : false;

export type AssertBidirectionalContract<Schema extends z.ZodType, DTO> =
  AssertExactKeys<DTO, z.output<Schema>> extends true
    ? [z.output<Schema>] extends [DTO]
      ? [DTO] extends [z.output<Schema>]
        ? true
        : never
      : never
    : never;

const _assertHomeLightTableContract: AssertBidirectionalContract<
  typeof homeLightTableAssetSchema,
  HomeLightTableAssetDTO
> = true;
const _assertHomePayloadContract: AssertBidirectionalContract<typeof homePayloadSchema, HomePayloadDTO> = true;
const _assertCinemaScreeningContract: AssertBidirectionalContract<
  typeof cinemaScreeningItemSchema,
  CinemaScreeningItemDTO
> = true;
const _assertCinemaOverviewContract: AssertBidirectionalContract<
  typeof cinemaOverviewSchema,
  CinemaOverviewDTO
> = true;
const _assertCinemaFilmContract: AssertBidirectionalContract<typeof cinemaFilmSchema, CinemaFilmDTO> = true;

void [
  _assertHomeLightTableContract,
  _assertHomePayloadContract,
  _assertCinemaScreeningContract,
  _assertCinemaOverviewContract,
  _assertCinemaFilmContract,
];
