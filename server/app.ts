import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { and, eq } from 'drizzle-orm';
import { ALLOWED_DERIVATIVE_PURPOSES } from '../shared/mediaUrls';
import type { DbContext } from './db';
import { schema } from './db';
import type { StorageDriver } from './media/storage';
import { nodeStreamToWeb } from './media/storage';
import type { ServerConfig } from './config';
import {
  SESSION_COOKIE_NAME,
  createOwnerSession,
  isOwnerConfigured,
  loginOwner,
  resolveSession,
  resolveShareGrant,
  revokeSession,
  setupOwner,
  type RequestActor,
} from './auth/service';
import {
  cacheControlForMedia,
  canReadAsset,
  canReadCatalog,
  canReadOriginal,
  isEffectivelyPublicAsset,
} from './auth/permissions';
import {
  getGalleryOverview,
  getHomePayload,
  getMemoryDetail,
  getMemoryFacets,
  getPlacesOverview,
  getRuntimeAmbientPaletteVersion,
  getSingleAsset,
  getSiteConfigRow,
  getSiteConfigSummary,
  getTimelineOverview,
  listGalleryAssets,
  listMemories,
  listMemoryAssets,
  listPlaceMemories,
  listTimelineEvents,
  loadAssetActualLinkedMemories,
  searchArchive,
  warmRuntimeAmbientPalettes,
} from './services/archiveService';
import { createRateLimiter, csrfOriginGuard, securityHeadersMiddleware } from './middleware/security';
import {
  addMemoryAssetsBodySchema,
  assetListQuerySchema,
  authLoginBodySchema,
  authSetupBodySchema,
  batchUpdateAssetsBodySchema,
  cinemaAudioAnalysisSchema,
  cinemaThemeSchema,
  createBackupBodySchema,
  createLifeStageBodySchema,
  createMemoryBodySchema,
  createTagBodySchema,
  galleryAssetsQuerySchema,
  globalSearchQuerySchema,
  homeCurationConfigSchema,
  isolatedRestoreBodySchema,
  memoryQueryParamsSchema,
  rebuildDerivativesBodySchema,
  reorderGalleryBodySchema,
  reorderLifeStagesBodySchema,
  reorderMemoryAssetsBodySchema,
  restoreDryRunBodySchema,
  studioAssetQuerySchema,
  studioTagAssetsBodySchema,
  timelineEventsQuerySchema,
  timelineOverviewQuerySchema,
  trashDeleteBodySchema,
  trashEntityTypeSchema,
  trashRestoreBodySchema,
  updateAssetCurationBodySchema,
  updateCinemaAudioBodySchema,
  updateCinemaConfigBodySchema,
  updateLifeStageBodySchema,
  updateMemoryAssetLinkBodySchema,
  updateMemoryCurationBodySchema,
  updateSiteConfigBodySchema,
  updateTagBodySchema,
  verifyBackupBodySchema,
} from '../shared/schemas';
import { ingestUploadedFiles, type UploadedFileInput } from './media/ingest';
import {
  addAssetsToMemory,
  batchUpdateStudioAssets,
  createStudioLifeStage,
  createStudioMemory,
  createStudioTag,
  getStudioAssetDetail,
  getStudioGallery,
  getStudioHomeCuration,
  getStudioLifeArchive,
  getStudioOverview,
  listStudioAssets,
  listStudioMemories,
  listStudioTags,
  reorderStudioGallery,
  reorderStudioLifeStages,
  resetStudioHomeCuration,
  saveStudioHomeCuration,
  unlinkAssetFromMemory,
  updateStudioLifeStage,
  updateStudioTag,
  updateTagAssetLinks,
} from './services/studioService';
import {
  canReadAudioTrack,
  deleteCinemaPreset,
  getCinemaFilm,
  getCinemaOverview,
  getCustomAudioTrackRow,
  getStudioAudioLibrary,
  resetCinemaConfigsForMemory,
  restoreThemeFallbackAudio,
  saveCustomAudioTrack,
  updateCustomAudioTrack,
  upsertCinemaConfig,
} from './services/cinemaService';
import {
  reorderMemoryAssets,
  updateAssetCuration,
  updateMemoryAssetLink,
  updateMemoryCuration,
} from './services/curationService';
import { getSecurityOverview, recordAuditLog } from './services/auditService';
import {
  getDeleteImpact,
  listTrashOverview,
  restoreTrashItems,
  softDeleteEntity,
} from './services/trashService';
import {
  createStudioBackup,
  executeIsolatedRestore,
  getBackupsOverview,
  getStorageOverview,
  rebuildStudioDerivatives,
  runArchiveIntegrityCheck,
  runRestoreDryRun,
  verifyStudioBackup,
} from './services/protectionService';
import type { AuditLogCategory, AuthMeDTO, SiteAccessMode } from '../shared/types';

export interface AppDependencies {
  dbCtx: DbContext;
  storage: StorageDriver;
  config: ServerConfig;
  authRateLimitMax?: number;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const ARCHIVE_WORK_ROUTES = [
  '/api/v1/studio/assets/import',
  '/api/v1/studio/cinema/audio',
  '/api/v1/studio/backups',
  '/api/v1/studio/backups/verify',
  '/api/v1/studio/restore/dry-run',
  '/api/v1/studio/restore/isolated',
  '/api/v1/studio/health/check',
  '/api/v1/studio/health/rebuild-derivatives',
];

function jsonError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500,
  code: string,
  message: string,
  details?: unknown,
) {
  return c.json(
    {
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
    },
    status,
  );
}

function resolveActor(c: Context, dbCtx: DbContext): RequestActor {
  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  const session = resolveSession(dbCtx, cookieToken);
  if (session) {
    return {
      role: 'owner',
      authenticated: true,
      sessionId: session.id,
      shareGrant: null,
    };
  }
  const shareToken = c.req.header('x-moments-share-token') ?? c.req.query('share');
  const shareGrant = resolveShareGrant(dbCtx, shareToken);
  return {
    role: 'guest',
    authenticated: false,
    shareGrant,
  };
}

function setReadApiCacheHeaders(c: Context, actor: RequestActor, forceNoStore = false): void {
  c.header('Vary', 'Cookie');
  c.header('Cache-Control', forceNoStore || actor.authenticated ? 'no-store' : 'private, no-cache');
  c.header('X-Moments-Palette-Version', String(getRuntimeAmbientPaletteVersion()));
}

export function createApp(deps: AppDependencies) {
  const { dbCtx, storage, config } = deps;
  const app = new Hono();

  // Read-only background warm of multi-color ambient palettes for legacy assets with NULL
  // `ambient_palette_json` (zero DB writes, reads only local thumb/ambient WebP derivatives).
  void warmRuntimeAmbientPalettes(dbCtx, storage).catch(() => {});

  const authRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxAttempts: deps.authRateLimitMax ?? (config.privateDeployment ? 10 : 20),
  });

  app.use('*', securityHeadersMiddleware());
  app.use('/api/*', csrfOriginGuard());

  app.onError((err, c) => {
    console.error('[server error]', err);
    return jsonError(c, 500, 'INTERNAL_ERROR', '服务处理请求时发生错误，请稍后重试。');
  });

  // Health probe (no personal data)
  app.get('/api/v1/health', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true, service: 'moments-server' });
  });

  if (config.privateDeployment) {
    const { middleware } = createRateLimiter({ windowMs: 60_000, maxAttempts: 900 });
    app.use('/api/*', middleware);
    app.use('/media/*', middleware);

    let archiveWorkRunning = false;
    for (const route of ARCHIVE_WORK_ROUTES) {
      app.use(route, async (c, next) => {
        if (c.req.method !== 'POST' || !resolveActor(c, dbCtx).authenticated) return next();
        if (archiveWorkRunning) {
          c.header('Cache-Control', 'no-store');
          c.header('Retry-After', '10');
          return jsonError(c, 429, 'ARCHIVE_WORK_IN_PROGRESS', '档案正在处理另一项任务，请稍后重试。');
        }

        archiveWorkRunning = true;
        try {
          await next();
        } finally {
          archiveWorkRunning = false;
        }
      });
    }
  }

  // =========================================================================
  // AUTH & SESSION ROUTES (Cache-Control: no-store)
  // =========================================================================
  app.get('/api/v1/auth/me', (c) => {
    const actor = resolveActor(c, dbCtx);
    setReadApiCacheHeaders(c, actor, true);
    const site = getSiteConfigSummary(dbCtx, actor);
    const payload: AuthMeDTO = {
      authenticated: actor.authenticated,
      role: actor.role,
      ownerConfigured: isOwnerConfigured(dbCtx),
      accessMode: site.accessMode,
      siteTitle: site.siteTitle,
      siteSubtitle: site.siteSubtitle,
      avatarUrl: site.avatarUrl,
      dataMode: 'api',
    };
    return c.json(payload);
  });

  app.post('/api/v1/auth/setup', authRateLimiter.middleware, async (c) => {
    c.header('Cache-Control', 'no-store');
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '请求体不是有效的 JSON。');
    }

    const parsed = authSetupBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '输入参数不符合要求。',
        parsed.error.issues,
      );
    }

    try {
      await setupOwner(dbCtx, parsed.data.password, parsed.data.displayName);
    } catch (err) {
      if (err instanceof Error && err.message === 'OWNER_ALREADY_CONFIGURED') {
        return jsonError(c, 409, 'OWNER_ALREADY_CONFIGURED', '空间所有者已完成初始化，请直接登录。');
      }
      throw err;
    }

    const { rawToken, session } = createOwnerSession(dbCtx, {
      userAgent: c.req.header('user-agent'),
      ipAddress: c.req.header('x-forwarded-for') ?? '127.0.0.1',
      ttlHours: config.sessionTtlHours,
    });

    setCookie(c, SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: config.sessionTtlHours * 3600,
    });

    const actor: RequestActor = { role: 'owner', authenticated: true, sessionId: session.id };
    const site = getSiteConfigSummary(dbCtx, actor);
    const payload: AuthMeDTO = {
      authenticated: true,
      role: 'owner',
      ownerConfigured: true,
      accessMode: site.accessMode,
      siteTitle: site.siteTitle,
      siteSubtitle: site.siteSubtitle,
      avatarUrl: site.avatarUrl,
      dataMode: 'api',
    };
    return c.json(payload, 201);
  });

  app.post('/api/v1/auth/login', authRateLimiter.middleware, async (c) => {
    c.header('Cache-Control', 'no-store');
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '请求体不是有效的 JSON。');
    }

    const parsed = authLoginBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '请输入有效的访问密码。',
      );
    }

    if (!isOwnerConfigured(dbCtx)) {
      return jsonError(c, 409, 'OWNER_NOT_CONFIGURED', '尚未初始化空间所有者密码，请先完成初始化。');
    }

    const loginRes = await loginOwner(dbCtx, parsed.data.password, {
      userAgent: c.req.header('user-agent'),
      ipAddress: c.req.header('x-forwarded-for') ?? '127.0.0.1',
      ttlHours: config.sessionTtlHours,
    });

    if (!loginRes) {
      return jsonError(c, 401, 'INVALID_CREDENTIALS', '密码不正确，请重新输入。');
    }

    setCookie(c, SESSION_COOKIE_NAME, loginRes.rawToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: config.sessionTtlHours * 3600,
    });

    const actor: RequestActor = { role: 'owner', authenticated: true, sessionId: loginRes.session.id };
    const site = getSiteConfigSummary(dbCtx, actor);
    const payload: AuthMeDTO = {
      authenticated: true,
      role: 'owner',
      ownerConfigured: true,
      accessMode: site.accessMode,
      siteTitle: site.siteTitle,
      siteSubtitle: site.siteSubtitle,
      avatarUrl: site.avatarUrl,
      dataMode: 'api',
    };
    return c.json(payload);
  });

  app.post('/api/v1/auth/logout', (c) => {
    c.header('Cache-Control', 'no-store');
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);
    revokeSession(dbCtx, rawToken);
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ ok: true });
  });

  // =========================================================================
  // READ API ROUTES (Home, Explore, Facets, Memory Detail, Assets)
  // =========================================================================
  app.get('/api/v1/home', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    const siteMode = cfg.accessMode as SiteAccessMode;
    if (!canReadCatalog(actor, siteMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(getHomePayload(dbCtx, actor));
  });

  app.get('/api/v1/memories/facets', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(getMemoryFacets(dbCtx, actor));
  });

  app.get('/api/v1/memories', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }

    const parsed = memoryQueryParamsSchema.safeParse({
      type: c.req.query('type') || undefined,
      year: c.req.query('year') || undefined,
      place: c.req.query('place') || undefined,
      tag: c.req.query('tag') || undefined,
      sort: c.req.query('sort') || undefined,
      cursor: c.req.query('cursor') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '查询参数格式无效。', parsed.error.issues);
    }

    setReadApiCacheHeaders(c, actor);
    return c.json(listMemories(dbCtx, actor, parsed.data));
  });

  app.get('/api/v1/gallery/overview', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(getGalleryOverview(dbCtx, actor));
  });

  app.get('/api/v1/gallery/assets', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    const parsed = galleryAssetsQuerySchema.safeParse({
      featured: c.req.query('featured') || undefined,
      tag: c.req.query('tag') || undefined,
      frame: c.req.query('frame') || undefined,
      warmth: c.req.query('warmth') || undefined,
      memoryId: c.req.query('memoryId') || undefined,
      cursor: c.req.query('cursor') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '画廊作品查询参数格式无效。', parsed.error.issues);
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(listGalleryAssets(dbCtx, actor, parsed.data));
  });

  app.get('/api/v1/timeline/overview', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    const parsed = timelineOverviewQuerySchema.safeParse({
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      lifeStage: c.req.query('lifeStage') || undefined,
      milestoneOnly: c.req.query('milestoneOnly') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '时间范围查询参数格式无效。', parsed.error.issues);
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(getTimelineOverview(dbCtx, actor, parsed.data));
  });

  app.get('/api/v1/timeline/events', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    const parsed = timelineEventsQuerySchema.safeParse({
      year: c.req.query('year') || undefined,
      month: c.req.query('month') || undefined,
      undated: c.req.query('undated') || undefined,
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      lifeStage: c.req.query('lifeStage') || undefined,
      milestoneOnly: c.req.query('milestoneOnly') || undefined,
      sort: c.req.query('sort') || undefined,
      cursor: c.req.query('cursor') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '时光事件查询参数格式无效。', parsed.error.issues);
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(listTimelineEvents(dbCtx, actor, parsed.data));
  });

  app.get('/api/v1/places/overview', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(getPlacesOverview(dbCtx, actor));
  });

  app.get('/api/v1/places/:locationId/memories', (c) => {
    const locationId = c.req.param('locationId');
    if (!SAFE_ID_RE.test(locationId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的地点标识。');
    }
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    const parsed = assetListQuerySchema.safeParse({
      cursor: c.req.query('cursor') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '分页参数无效。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(listPlaceMemories(dbCtx, actor, locationId, parsed.data.cursor, parsed.data.limit));
  });

  // =========================================================================
  // LOCAL GLOBAL MEMORY SEARCH (Phase 08.5.3 — 100% local, zero external calls)
  // =========================================================================
  app.get('/api/v1/search', (c) => {
    const actor = resolveActor(c, dbCtx);
    setReadApiCacheHeaders(c, actor, true);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    const parsed = globalSearchQuerySchema.safeParse({
      q: c.req.query('q') ?? '',
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '搜索参数格式无效。', parsed.error.issues);
    }
    return c.json(searchArchive(dbCtx, actor, parsed.data.q, parsed.data.limit ?? 8));
  });

  // =========================================================================
  // MEMORY CINEMA READ ROUTES (Phase 08.3 — Same permission boundaries)
  // =========================================================================
  app.get('/api/v1/cinema/overview', (c) => {
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!canReadCatalog(actor, cfg.accessMode as SiteAccessMode)) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(getCinemaOverview(dbCtx, actor));
  });

  app.get('/api/v1/cinema/memories/:idOrSlug', (c) => {
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!actor.authenticated && !actor.shareGrant && cfg.accessMode === 'private_only') {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }
    const presetKey = c.req.query('preset') || undefined;
    if (presetKey && !SAFE_ID_RE.test(presetKey)) {
      return jsonError(c, 400, 'INVALID_QUERY', '无效的影片配置标识。');
    }
    const film = getCinemaFilm(dbCtx, actor, idOrSlug, presetKey);
    if (!film) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到该回忆影片或无权访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(film);
  });

  app.get('/api/v1/memories/:idOrSlug', (c) => {
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    const siteMode = cfg.accessMode as SiteAccessMode;

    if (!actor.authenticated && !actor.shareGrant && siteMode === 'private_only') {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }

    const detail = getMemoryDetail(dbCtx, actor, idOrSlug);
    if (!detail) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到该记忆事件或无权访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(detail);
  });

  app.get('/api/v1/memories/:idOrSlug/assets', (c) => {
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    const siteMode = cfg.accessMode as SiteAccessMode;
    if (!actor.authenticated && !actor.shareGrant && siteMode === 'private_only') {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }

    const parsed = assetListQuerySchema.safeParse({
      cursor: c.req.query('cursor') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '分页参数无效。');
    }

    const res = listMemoryAssets(dbCtx, actor, idOrSlug, parsed.data.cursor, parsed.data.limit);
    if (!res) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到该记忆事件或无权访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(res);
  });

  app.get('/api/v1/assets/:assetId', (c) => {
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的资产标识。');
    }
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    if (!actor.authenticated && !actor.shareGrant && cfg.accessMode === 'private_only') {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 401, 'UNAUTHORIZED', '当前为私人记忆空间，请先登录后访问。');
    }

    const asset = getSingleAsset(dbCtx, actor, assetId);
    if (!asset) {
      setReadApiCacheHeaders(c, actor, true);
      return jsonError(c, 404, 'ASSET_NOT_FOUND', '未找到该影像资产或无权访问。');
    }
    setReadApiCacheHeaders(c, actor);
    return c.json(asset);
  });

  // =========================================================================
  // MINIMAL OWNER-ONLY STUDIO ENDPOINTS (Phase 07.2 verification & config)
  // =========================================================================
  app.patch('/api/v1/studio/site-config', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可修改站点配置。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateSiteConfigBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '配置参数无效。', parsed.error.issues);
    }

    if (config.privateDeployment && parsed.data.accessMode === 'curated_public') {
      return jsonError(c, 403, 'PRIVATE_DEPLOYMENT', '此部署仅允许私人访问。');
    }

    const patch: Partial<typeof schema.siteConfig.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (parsed.data.accessMode !== undefined) patch.accessMode = parsed.data.accessMode;
    if (parsed.data.siteTitle !== undefined) patch.siteTitle = parsed.data.siteTitle;
    if (parsed.data.siteSubtitle !== undefined) patch.siteSubtitle = parsed.data.siteSubtitle;
    if (parsed.data.ownerAvatarAssetId !== undefined) {
      patch.ownerAvatarAssetId = parsed.data.ownerAvatarAssetId;
    }

    dbCtx.db.update(schema.siteConfig).set(patch).where(eq(schema.siteConfig.id, 1)).run();
    return c.json(getSiteConfigSummary(dbCtx, actor));
  });

  app.get('/api/v1/studio/ingest/jobs/:jobId', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查询导入任务。');
    }
    const jobId = c.req.param('jobId');
    if (!SAFE_ID_RE.test(jobId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的任务标识。');
    }
    const [job] = dbCtx.db.select().from(schema.ingestJobs).where(eq(schema.ingestJobs.id, jobId)).all();
    if (!job) {
      return jsonError(c, 404, 'JOB_NOT_FOUND', '未找到导入任务。');
    }
    const items = dbCtx.db
      .select()
      .from(schema.ingestJobItems)
      .where(eq(schema.ingestJobItems.jobId, jobId))
      .all();
    return c.json({ job, items });
  });

  // Minimal owner-only curation endpoints (Phase 07.3 Track D — data-persisted, zero hardcoding)
  app.patch('/api/v1/studio/memories/:idOrSlug', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可整理记忆配置。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateMemoryCurationBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '记忆配置参数无效。', parsed.error.issues);
    }
    try {
      const updated = updateMemoryCuration(dbCtx, idOrSlug, parsed.data);
      const detail = getMemoryDetail(dbCtx, actor, updated.slug);
      return c.json({ ok: true, memoryId: updated.memoryId, slug: updated.slug, detail });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND') || msg.startsWith('ASSET_NOT_FOUND')) {
        return jsonError(c, 404, 'NOT_FOUND', '未找到目标记忆或照片资产。');
      }
      throw err;
    }
  });

  app.put('/api/v1/studio/memories/:idOrSlug/order', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可调整照片顺序。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = reorderMemoryAssetsBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '排序参数无效。', parsed.error.issues);
    }
    try {
      const res = reorderMemoryAssets(dbCtx, idOrSlug, parsed.data.assetIds);
      return c.json({ ok: true, ...res });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到该记忆事件。');
      }
      throw err;
    }
  });

  app.patch('/api/v1/studio/memories/:idOrSlug/assets/:assetId', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可标记精选照片。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(idOrSlug) || !SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆或资产标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateMemoryAssetLinkBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '照片关联参数无效。', parsed.error.issues);
    }
    try {
      const res = updateMemoryAssetLink(dbCtx, idOrSlug, assetId, parsed.data);
      return c.json({ ok: true, ...res });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('NOT_FOUND')) {
        return jsonError(c, 404, 'NOT_FOUND', '未找到目标记忆或关联照片。');
      }
      throw err;
    }
  });

  app.patch('/api/v1/studio/assets/:assetId', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可修改照片元数据与视觉焦点。');
    }
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的资产标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateAssetCurationBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '照片参数无效。', parsed.error.issues);
    }
    try {
      const res = updateAssetCuration(dbCtx, assetId, parsed.data);
      const asset = getSingleAsset(dbCtx, actor, assetId);
      const studioAsset = getStudioAssetDetail(dbCtx, actor, assetId);
      return c.json({ ok: true, ...res, asset, studioAsset });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('ASSET_NOT_FOUND')) {
        return jsonError(c, 404, 'ASSET_NOT_FOUND', '未找到该影像资产。');
      }
      throw err;
    }
  });

  // =========================================================================
  // MOMENTS STUDIO WORKSPACE ENDPOINTS (Phase 08.4.1 — Strictly Owner-Only)
  // No permanent asset/memory deletion or DB overwrite/restore exposed.
  // =========================================================================
  app.get('/api/v1/studio/overview', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可访问 Studio 工作空间。');
    }
    return c.json(getStudioOverview(dbCtx, actor));
  });

  app.get('/api/v1/studio/assets', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可浏览 Studio 媒体库。');
    }
    const parsed = studioAssetQuerySchema.safeParse({
      q: c.req.query('q') || undefined,
      tagId: c.req.query('tagId') || undefined,
      eventType: c.req.query('eventType') || undefined,
      year: c.req.query('year') || undefined,
      placeId: c.req.query('placeId') || undefined,
      memoryId: c.req.query('memoryId') || undefined,
      featured: c.req.query('featured') || undefined,
      frameClass: c.req.query('frameClass') || undefined,
      sort: c.req.query('sort') || undefined,
      cursor: c.req.query('cursor') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return jsonError(c, 400, 'INVALID_QUERY', '媒体库筛选参数无效。', parsed.error.issues);
    }
    return c.json(listStudioAssets(dbCtx, actor, parsed.data));
  });

  app.get('/api/v1/studio/assets/:assetId', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查看照片原件属性。');
    }
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的资产标识。');
    }
    const detail = getStudioAssetDetail(dbCtx, actor, assetId);
    if (!detail) {
      const [rawRow] = dbCtx.db
        .select({ id: schema.mediaAssets.id, deletedAt: schema.mediaAssets.deletedAt })
        .from(schema.mediaAssets)
        .where(eq(schema.mediaAssets.id, assetId))
        .all();
      if (rawRow?.deletedAt) {
        return jsonError(
          c,
          404,
          'ASSET_IN_TRASH',
          '该照片已移入回收站，可在回收站中查看或恢复。',
        );
      }
      return jsonError(c, 404, 'ASSET_NOT_FOUND', '未找到该影像资产，可能已被移除或链接无效。');
    }
    return c.json(detail);
  });

  app.post('/api/v1/studio/assets/batch', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可批量编辑照片属性。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = batchUpdateAssetsBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '批量修改参数无效。',
        parsed.error.issues,
      );
    }
    try {
      const result = batchUpdateStudioAssets(dbCtx, parsed.data);
      return c.json({ ok: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '目标记忆事件不存在。');
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/assets/import', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可导入本地照片。');
    }
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return jsonError(c, 400, 'INVALID_FORM', '请使用 multipart/form-data 上传本地照片文件。');
    }

    const rawEntries = [...formData.getAll('files'), ...formData.getAll('file')];
    const uploadedFiles: UploadedFileInput[] = [];
    for (const entry of rawEntries) {
      if (typeof entry !== 'string' && typeof entry.arrayBuffer === 'function') {
        const buf = Buffer.from(await entry.arrayBuffer());
        uploadedFiles.push({
          filename: entry.name || 'photo.jpg',
          buffer: buf,
        });
      }
    }

    if (uploadedFiles.length === 0) {
      return jsonError(c, 400, 'MISSING_FILES', '请选择至少一张要导入的本地照片。');
    }
    if (uploadedFiles.length > 50) {
      return jsonError(c, 400, 'TOO_MANY_FILES', '单次请求最多上传 50 张照片，请分批上传。');
    }

    const memoryIdEntry = formData.get('memoryId');
    const memoryId =
      typeof memoryIdEntry === 'string' && memoryIdEntry.trim() ? memoryIdEntry.trim() : undefined;
    if (memoryId && !SAFE_ID_RE.test(memoryId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的目标记忆标识。');
    }

    const tagIdsEntry = formData.get('tagIds');
    let tagIds: string[] | undefined;
    if (typeof tagIdsEntry === 'string' && tagIdsEntry.trim()) {
      try {
        const parsedJson = JSON.parse(tagIdsEntry) as unknown;
        if (Array.isArray(parsedJson)) {
          tagIds = parsedJson.filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x));
        }
      } catch {
        tagIds = tagIdsEntry
          .split(',')
          .map((s) => s.trim())
          .filter((s) => SAFE_ID_RE.test(s));
      }
    }

    try {
      const result = await ingestUploadedFiles(dbCtx, storage, uploadedFiles, {
        memoryId,
        tagIds,
        sourceOrigin: 'archive',
        visibility: 'private',
      });
      const hydratedItems = result.items.map((it) => ({
        ...it,
        asset: it.assetId ? getStudioAssetDetail(dbCtx, actor, it.assetId) : null,
      }));
      recordAuditLog(dbCtx, {
        action: 'media.import',
        category: 'import',
        targetType: 'asset',
        targetId: result.jobId,
        summary: `批量导入本地照片：新增 ${result.imported} 张，去重 ${result.deduplicated} 张，失败 ${result.failed} 张`,
        status: result.failed > 0 ? 'warning' : 'ok',
        meta: {
          imported: result.imported,
          deduplicated: result.deduplicated,
          failed: result.failed,
          total: result.items.length,
        },
      });
      return c.json({ ...result, items: hydratedItems }, result.imported > 0 ? 201 : 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '指定的目标记忆不存在。');
      }
      throw err;
    }
  });

  app.get('/api/v1/studio/memories', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可管理记忆事件。');
    }
    return c.json({ items: listStudioMemories(dbCtx, actor) });
  });

  app.post('/api/v1/studio/memories', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可创建记忆事件。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = createMemoryBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '记忆参数不符合要求。',
        parsed.error.issues,
      );
    }
    const created = createStudioMemory(dbCtx, parsed.data);
    const detail = getMemoryDetail(dbCtx, actor, created.slug);
    return c.json({ ok: true, memoryId: created.memoryId, slug: created.slug, detail }, 201);
  });

  app.post('/api/v1/studio/memories/:idOrSlug/assets', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可向记忆添加照片。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = addMemoryAssetsBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '照片列表参数无效。', parsed.error.issues);
    }
    try {
      const res = addAssetsToMemory(dbCtx, idOrSlug, parsed.data.assetIds);
      const detail = getMemoryDetail(dbCtx, actor, res.slug);
      return c.json({ ok: true, ...res, detail });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到目标记忆事件。');
      }
      throw err;
    }
  });

  app.delete('/api/v1/studio/memories/:idOrSlug/assets/:assetId', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可移除记忆关联。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(idOrSlug) || !SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆或照片标识。');
    }
    try {
      const res = unlinkAssetFromMemory(dbCtx, idOrSlug, assetId);
      const detail = getMemoryDetail(dbCtx, actor, res.slug);
      return c.json({ ok: true, ...res, detail });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到目标记忆事件。');
      }
      throw err;
    }
  });

  app.get('/api/v1/studio/tags', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查看分类标签。');
    }
    return c.json({ items: listStudioTags(dbCtx) });
  });

  app.post('/api/v1/studio/tags', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可创建标签。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = createTagBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '标签参数无效。',
        parsed.error.issues,
      );
    }
    try {
      const tag = createStudioTag(dbCtx, parsed.data);
      return c.json(tag, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('TAG_ALREADY_EXISTS')) {
        return jsonError(c, 409, 'TAG_ALREADY_EXISTS', msg.replace(/^TAG_ALREADY_EXISTS:\s*/, ''));
      }
      throw err;
    }
  });

  app.patch('/api/v1/studio/tags/:tagId', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可编辑标签。');
    }
    const tagId = c.req.param('tagId');
    if (!SAFE_ID_RE.test(tagId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的标签标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateTagBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '标签更新参数无效。',
        parsed.error.issues,
      );
    }
    try {
      const tag = updateStudioTag(dbCtx, tagId, parsed.data);
      return c.json(tag);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('TAG_NOT_FOUND')) {
        return jsonError(c, 404, 'TAG_NOT_FOUND', '未找到目标标签。');
      }
      if (msg.startsWith('TAG_ALREADY_EXISTS')) {
        return jsonError(c, 409, 'TAG_ALREADY_EXISTS', msg.replace(/^TAG_ALREADY_EXISTS:\s*/, ''));
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/tags/:tagId/assets', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可批量管理标签关联。');
    }
    const tagId = c.req.param('tagId');
    if (!SAFE_ID_RE.test(tagId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的标签标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = studioTagAssetsBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '标签关联参数无效。', parsed.error.issues);
    }
    try {
      const tag = updateTagAssetLinks(dbCtx, tagId, parsed.data);
      return c.json(tag);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('TAG_NOT_FOUND')) {
        return jsonError(c, 404, 'TAG_NOT_FOUND', '未找到目标标签。');
      }
      throw err;
    }
  });

  // =========================================================================
  // PHASE 08.4.2 CREATIVE CURATION ENDPOINTS (Tracks A, B, C, D, E — Owner Only)
  // =========================================================================
  app.get('/api/v1/studio/home-curation', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查看首页策展配置。');
    }
    return c.json(getStudioHomeCuration(dbCtx));
  });

  app.put('/api/v1/studio/home-curation', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可修改首页策展配置。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = homeCurationConfigSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '首页策展配置参数无效。',
        parsed.error.issues,
      );
    }
    const saved = saveStudioHomeCuration(dbCtx, parsed.data);
    recordAuditLog(dbCtx, {
      action: 'config.home_curation.save',
      category: 'config',
      targetType: 'home',
      summary: `保存首页策展配置（主标题「${saved.heroTitle}」，${saved.scenes.length} 个场景）`,
    });
    return c.json(saved);
  });

  app.post('/api/v1/studio/home-curation/reset', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可恢复默认首页配置。');
    }
    const reset = resetStudioHomeCuration(dbCtx);
    recordAuditLog(dbCtx, {
      action: 'config.home_curation.reset',
      category: 'config',
      targetType: 'home',
      summary: '已恢复首页默认策展配置（个人照片未受影响）',
    });
    return c.json(reset);
  });

  app.get('/api/v1/studio/gallery', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可访问摄影艺术馆策展。');
    }
    return c.json(getStudioGallery(dbCtx, actor));
  });

  app.put('/api/v1/studio/gallery/order', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可调整精选摄影排序。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = reorderGalleryBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '精选排序参数无效。', parsed.error.issues);
    }
    const res = reorderStudioGallery(dbCtx, parsed.data.assetIds);
    recordAuditLog(dbCtx, {
      action: 'config.gallery.reorder',
      category: 'config',
      targetType: 'gallery',
      summary: `调整摄影艺术馆精选排序（共 ${res.count} 件作品）`,
    });
    return c.json({ ok: true, ...res });
  });

  app.post('/api/v1/studio/cinema/memories/:idOrSlug/reset', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可恢复影片自动编排。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    try {
      const res = resetCinemaConfigsForMemory(dbCtx, idOrSlug);
      recordAuditLog(dbCtx, {
        action: 'config.cinema.reset',
        category: 'config',
        targetType: 'cinema',
        targetId: res.memoryId,
        summary: `已为记忆「${res.slug}」恢复影片自动编排`,
      });
      const film = getCinemaFilm(dbCtx, actor, res.slug);
      return c.json(film);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到目标记忆事件。');
      }
      throw err;
    }
  });

  // =========================================================================
  // PHASE 08.4.3 ARCHIVE PROTECTION ENDPOINTS (Tracks A, B, C, D, E — Owner Only)
  // Permanent physical deletion & live formal DB overwrite are intentionally NOT exposed.
  // =========================================================================
  app.get('/api/v1/studio/trash', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可访问回收站。');
    }
    return c.json(listTrashOverview(dbCtx));
  });

  app.get('/api/v1/studio/trash/impact/:entityType/:entityId', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可检查删除影响范围。');
    }
    const parsedType = trashEntityTypeSchema.safeParse(c.req.param('entityType'));
    const entityId = c.req.param('entityId');
    if (!parsedType.success || !SAFE_ID_RE.test(entityId)) {
      return jsonError(c, 400, 'INVALID_PARAM', '无效的项目类型或标识。');
    }
    try {
      return c.json(getDeleteImpact(dbCtx, parsedType.data, entityId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('NOT_FOUND')) {
        return jsonError(c, 404, 'NOT_FOUND', '未找到目标档案项目。');
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/trash/delete', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可将项目移入回收站。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = trashDeleteBodySchema.safeParse(body);
    if (!parsed.success || !SAFE_ID_RE.test(parsed.data.entityId)) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        '删除参数无效。',
        parsed.success ? undefined : parsed.error.issues,
      );
    }
    try {
      const res = softDeleteEntity(dbCtx, parsed.data.entityType, parsed.data.entityId);
      return c.json(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('NOT_FOUND')) {
        return jsonError(c, 404, 'NOT_FOUND', '未找到目标档案项目或已在回收站中。');
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/trash/restore', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可恢复回收站项目。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = trashRestoreBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '恢复参数无效。', parsed.error.issues);
    }
    if (parsed.data.items.some((it) => !SAFE_ID_RE.test(it.entityId))) {
      return jsonError(c, 400, 'INVALID_ID', '包含无效的项目标识。');
    }
    return c.json(restoreTrashItems(dbCtx, parsed.data.items));
  });

  app.get('/api/v1/studio/trash/preview/:assetId', async (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('Vary', 'Cookie');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查看回收站缩略图。');
    }
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的照片标识。');
    }
    const [variant] = dbCtx.db
      .select()
      .from(schema.mediaVariants)
      .where(and(eq(schema.mediaVariants.assetId, assetId), eq(schema.mediaVariants.purpose, 'thumb')))
      .all();
    if (!variant || variant.status !== 'ready') {
      return jsonError(c, 404, 'VARIANT_NOT_FOUND', '未找到缩略图。');
    }
    const meta = await storage.head(variant.storageKey);
    if (!meta) {
      return jsonError(c, 404, 'VARIANT_FILE_MISSING', '缩略图文件缺失。');
    }
    const stream = storage.getStream(variant.storageKey);
    return new Response(nodeStreamToWeb(stream), {
      status: 200,
      headers: {
        'Content-Type': variant.format === 'webp' ? 'image/webp' : 'image/jpeg',
        'Content-Length': String(meta.byteSize),
        'Cache-Control': 'private, no-store',
        Vary: 'Cookie',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/api/v1/studio/backups', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可管理本地备份。');
    }
    return c.json(await getBackupsOverview(dbCtx, config));
  });

  app.post('/api/v1/studio/backups', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可创建本地备份。');
    }
    let body: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = createBackupBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '备份目标参数无效。', parsed.error.issues);
    }
    try {
      const res = await createStudioBackup(dbCtx, storage, config, {
        targetDir: parsed.data.targetDir,
      });
      return c.json(res, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.startsWith('INVALID_BACKUP_TARGET') ||
        msg.startsWith('UNSAFE_BACKUP_TARGET') ||
        msg.startsWith('RECURSIVE_BACKUP_TARGET') ||
        msg.startsWith('REPARSE_POINT_REJECTED') ||
        msg.startsWith('INSUFFICIENT_DISK_SPACE')
      ) {
        return jsonError(c, 400, msg.split(':')[0], msg.replace(/^[A-Z_]+:\s*/, ''));
      }
      return jsonError(c, 500, 'BACKUP_FAILED', `创建备份失败：${msg}`);
    }
  });

  app.post('/api/v1/studio/backups/verify', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可验证备份完整性。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = verifyBackupBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '备份标识无效。', parsed.error.issues);
    }
    try {
      return c.json(await verifyStudioBackup(dbCtx, config, parsed.data.backupId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('INVALID_BACKUP_ID')) {
        return jsonError(c, 400, 'INVALID_BACKUP_ID', msg.replace(/^INVALID_BACKUP_ID:\s*/, ''));
      }
      if (msg.startsWith('BACKUP_NOT_FOUND')) {
        return jsonError(c, 404, 'BACKUP_NOT_FOUND', '未找到目标备份包。');
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/restore/dry-run', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可执行恢复预演。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = restoreDryRunBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '恢复预演参数无效。', parsed.error.issues);
    }
    try {
      return c.json(await runRestoreDryRun(dbCtx, config, parsed.data.backupId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('INVALID_BACKUP_ID')) {
        return jsonError(c, 400, 'INVALID_BACKUP_ID', msg.replace(/^INVALID_BACKUP_ID:\s*/, ''));
      }
      if (msg.startsWith('BACKUP_NOT_FOUND')) {
        return jsonError(c, 404, 'BACKUP_NOT_FOUND', '未找到目标备份包。');
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/restore/isolated', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可执行独立目录恢复。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = isolatedRestoreBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '独立目录恢复参数或二次确认无效。',
        parsed.error.issues,
      );
    }
    try {
      const res = await executeIsolatedRestore(dbCtx, config, {
        backupId: parsed.data.backupId,
        targetDir: parsed.data.targetDir,
      });
      return c.json(res, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('TARGET_RESTORE_IN_PROGRESS')) {
        return jsonError(
          c,
          409,
          'TARGET_RESTORE_IN_PROGRESS',
          msg.replace(/^TARGET_RESTORE_IN_PROGRESS:\s*/, ''),
        );
      }
      if (
        msg.startsWith('INVALID_BACKUP_ID') ||
        msg.startsWith('INVALID_RESTORE_TARGET') ||
        msg.startsWith('LIVE_ARCHIVE_PROTECTED') ||
        msg.startsWith('UNSAFE_RESTORE_TARGET') ||
        msg.startsWith('REPARSE_POINT_REJECTED') ||
        msg.startsWith('TARGET_DIR_NOT_EMPTY') ||
        msg.startsWith('CORRUPT_BACKUP_REJECTED') ||
        msg.startsWith('INSUFFICIENT_DISK_SPACE')
      ) {
        return jsonError(c, 400, msg.split(':')[0], msg.replace(/^[A-Z_]+:\s*/, ''));
      }
      if (msg.startsWith('BACKUP_NOT_FOUND')) {
        return jsonError(c, 404, 'BACKUP_NOT_FOUND', '未找到目标备份包。');
      }
      return jsonError(c, 500, 'RESTORE_FAILED', `恢复失败并已安全回滚：${msg}`);
    }
  });

  app.get('/api/v1/studio/health/storage', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查看存储与健康概览。');
    }
    return c.json(await getStorageOverview(dbCtx, storage, config));
  });

  app.post('/api/v1/studio/health/check', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可执行完整性检查。');
    }
    return c.json(await runArchiveIntegrityCheck(dbCtx, storage, config));
  });

  app.post('/api/v1/studio/health/rebuild-derivatives', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可重建派生缓存。');
    }
    let body: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = rebuildDerivativesBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '派生图重建参数无效。', parsed.error.issues);
    }
    return c.json(await rebuildStudioDerivatives(dbCtx, storage, parsed.data.assetIds));
  });

  app.get('/api/v1/studio/security', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可查看安全设置与操作记录。');
    }
    const cat = c.req.query('category') as AuditLogCategory | 'all' | undefined;
    const limitRaw = Number(c.req.query('limit') ?? 80);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 300) : 80;
    return c.json(getSecurityOverview(dbCtx, config, { category: cat || 'all', limit }));
  });

  app.get('/api/v1/studio/audio', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可管理私人音乐库。');
    }
    return c.json(getStudioAudioLibrary(dbCtx, actor));
  });

  app.post('/api/v1/studio/audio/slots/:theme/restore-fallback', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可恢复内置备用音轨。');
    }
    const themeParsed = cinemaThemeSchema.safeParse(c.req.param('theme'));
    if (!themeParsed.success) {
      return jsonError(c, 400, 'INVALID_THEME', '无效的影片风格主题标识。');
    }
    restoreThemeFallbackAudio(dbCtx, themeParsed.data);
    return c.json(getStudioAudioLibrary(dbCtx, actor));
  });

  app.get('/api/v1/studio/life', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可管理人生档案。');
    }
    return c.json(getStudioLifeArchive(dbCtx, actor));
  });

  app.post('/api/v1/studio/life/stages', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可创建人生阶段。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = createLifeStageBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '人生阶段参数无效。',
        parsed.error.issues,
      );
    }
    try {
      const stage = createStudioLifeStage(dbCtx, parsed.data);
      return c.json(stage, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('LIFE_STAGE_EXISTS')) {
        return jsonError(c, 409, 'LIFE_STAGE_EXISTS', msg.replace(/^LIFE_STAGE_EXISTS:\s*/, ''));
      }
      throw err;
    }
  });

  app.patch('/api/v1/studio/life/stages/:stageId', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可编辑人生阶段。');
    }
    const stageId = c.req.param('stageId');
    if (!SAFE_ID_RE.test(stageId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的人生阶段标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateLifeStageBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? '人生阶段更新参数无效。',
        parsed.error.issues,
      );
    }
    try {
      const stage = updateStudioLifeStage(dbCtx, stageId, parsed.data);
      return c.json(stage);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('LIFE_STAGE_NOT_FOUND')) {
        return jsonError(c, 404, 'LIFE_STAGE_NOT_FOUND', '未找到目标人生阶段。');
      }
      if (msg.startsWith('LIFE_STAGE_EXISTS')) {
        return jsonError(c, 409, 'LIFE_STAGE_EXISTS', msg.replace(/^LIFE_STAGE_EXISTS:\s*/, ''));
      }
      throw err;
    }
  });

  app.put('/api/v1/studio/life/stages/order', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可调整人生阶段顺序。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = reorderLifeStagesBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '阶段排序参数无效。', parsed.error.issues);
    }
    return c.json({ ok: true, ...reorderStudioLifeStages(dbCtx, parsed.data.stageIds) });
  });

  // Owner-only Memory Cinema curation & private local audio endpoints (Phase 08.3)
  app.put('/api/v1/studio/cinema/memories/:idOrSlug', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可修改回忆影片配置。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    if (!SAFE_ID_RE.test(idOrSlug)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateCinemaConfigBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '回忆影片配置参数无效。', parsed.error.issues);
    }
    try {
      const saved = upsertCinemaConfig(dbCtx, idOrSlug, parsed.data);
      recordAuditLog(dbCtx, {
        action: 'config.cinema.save',
        category: 'config',
        targetType: 'cinema',
        targetId: saved.memoryId,
        summary: `保存记忆「${saved.slug}」回忆影片配置（预设 ${saved.presetKey}）`,
      });
      const film = getCinemaFilm(dbCtx, actor, saved.slug, saved.presetKey);
      return c.json(film);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到该记忆事件。');
      }
      throw err;
    }
  });

  app.delete('/api/v1/studio/cinema/memories/:idOrSlug/:presetKey', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可删除回忆影片配置。');
    }
    const idOrSlug = c.req.param('idOrSlug');
    const presetKey = c.req.param('presetKey');
    if (!SAFE_ID_RE.test(idOrSlug) || !SAFE_ID_RE.test(presetKey)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的记忆或配置标识。');
    }
    try {
      const res = deleteCinemaPreset(dbCtx, idOrSlug, presetKey);
      const film = getCinemaFilm(dbCtx, actor, res.slug);
      return c.json(film);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MEMORY_NOT_FOUND')) {
        return jsonError(c, 404, 'MEMORY_NOT_FOUND', '未找到该记忆事件。');
      }
      throw err;
    }
  });

  app.post('/api/v1/studio/cinema/audio', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可上传本地背景音乐。');
    }
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return jsonError(c, 400, 'INVALID_FORM', '请使用 multipart/form-data 上传音频文件。');
    }
    const fileEntry = formData.get('file');
    if (!fileEntry || typeof fileEntry === 'string') {
      return jsonError(c, 400, 'MISSING_FILE', '请选择要上传的本地音频文件。');
    }
    const titleEntry = formData.get('title');
    const artistEntry = formData.get('artist');
    const boundThemeEntry = formData.get('boundTheme');
    const durationEntry = formData.get('durationMs');
    const analysisEntry = formData.get('analysis');

    const boundThemeParsed =
      typeof boundThemeEntry === 'string' && boundThemeEntry.trim()
        ? cinemaThemeSchema.safeParse(boundThemeEntry.trim())
        : null;
    if (boundThemeParsed && !boundThemeParsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '绑定的风格主题标识无效。');
    }

    let parsedAnalysis = null;
    if (typeof analysisEntry === 'string' && analysisEntry.trim()) {
      try {
        const raw = JSON.parse(analysisEntry);
        const res = cinemaAudioAnalysisSchema.safeParse(raw);
        if (res.success) parsedAnalysis = res.data;
      } catch {
        // Ignore malformed optional client analysis; server WAV fallback still applies
      }
    }

    const durationNum =
      typeof durationEntry === 'string' && durationEntry.trim() ? Number(durationEntry) : null;

    const buf = Buffer.from(await fileEntry.arrayBuffer());
    try {
      const track = await saveCustomAudioTrack(dbCtx, storage, {
        buffer: buf,
        filename: fileEntry.name || 'custom-audio',
        title: typeof titleEntry === 'string' ? titleEntry : undefined,
        artist: typeof artistEntry === 'string' ? artistEntry : undefined,
        boundTheme: boundThemeParsed?.success ? boundThemeParsed.data : undefined,
        durationMs: durationNum && Number.isFinite(durationNum) && durationNum > 0 ? durationNum : null,
        analysis: parsedAnalysis,
      });
      recordAuditLog(dbCtx, {
        action: 'config.audio.import',
        category: 'config',
        targetType: 'audio',
        targetId: track.id,
        summary: `导入本地私人配乐「${track.title}」${track.boundTheme ? `并绑定至 ${track.boundTheme}` : ''}`,
      });
      return c.json(track, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'EMPTY_AUDIO_FILE') {
        return jsonError(c, 400, 'EMPTY_AUDIO_FILE', '音频文件为空。');
      }
      if (msg === 'AUDIO_TOO_LARGE') {
        return jsonError(c, 400, 'AUDIO_TOO_LARGE', '单个本地音频文件不得超过 30 MB。');
      }
      if (msg === 'UNSUPPORTED_AUDIO_FORMAT') {
        return jsonError(
          c,
          400,
          'UNSUPPORTED_AUDIO_FORMAT',
          '仅支持常见本地音频格式（MP3 / WAV / OGG / M4A / AAC / FLAC）。',
        );
      }
      throw err;
    }
  });

  app.patch('/api/v1/studio/cinema/audio/:trackId', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可管理本地背景音乐绑定。');
    }
    const trackId = c.req.param('trackId');
    if (!SAFE_ID_RE.test(trackId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的音频标识。');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', '无效的 JSON 请求体。');
    }
    const parsed = updateCinemaAudioBodySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', '音频配置参数无效。', parsed.error.issues);
    }
    const updated = updateCustomAudioTrack(dbCtx, trackId, parsed.data);
    if (!updated) {
      return jsonError(c, 404, 'AUDIO_NOT_FOUND', '未找到该本地背景音乐。');
    }
    return c.json(updated);
  });

  app.delete('/api/v1/studio/cinema/audio/:trackId', (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = resolveActor(c, dbCtx);
    if (!actor.authenticated || actor.role !== 'owner') {
      return jsonError(c, 401, 'UNAUTHORIZED', '仅所有者可移除本地背景音乐。');
    }
    const trackId = c.req.param('trackId');
    if (!SAFE_ID_RE.test(trackId)) {
      return jsonError(c, 400, 'INVALID_ID', '无效的音频标识。');
    }
    try {
      // Converge legacy audio delete endpoint onto unified trashService.softDeleteEntity (IA-05)
      softDeleteEntity(dbCtx, 'audio', trackId);
      return c.json({ ok: true, trackId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('AUDIO_NOT_FOUND')) {
        return jsonError(c, 404, 'AUDIO_NOT_FOUND', '未找到该本地背景音乐。');
      }
      throw err;
    }
  });

  // =========================================================================
  // CONTROLLED AUDIO DELIVERY (Owner Private Vault with HTTP Range Support)
  // =========================================================================
  app.get('/media/audio/:trackId', async (c) => {
    c.header('Vary', 'Cookie');
    const trackId = c.req.param('trackId');
    if (!SAFE_ID_RE.test(trackId)) {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 400, 'INVALID_MEDIA_PARAM', '无效的音频标识。');
    }
    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    const siteMode = cfg.accessMode as SiteAccessMode;

    const row = getCustomAudioTrackRow(dbCtx, trackId);
    if (!row || row.deletedAt) {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 404, 'AUDIO_NOT_FOUND', '音频资源不存在。');
    }

    if (!canReadAudioTrack(actor, siteMode, row)) {
      c.header('Cache-Control', 'no-store');
      return jsonError(
        c,
        actor.authenticated ? 403 : 401,
        actor.authenticated ? 'FORBIDDEN' : 'UNAUTHORIZED',
        '无权访问该私有音频资源。',
      );
    }

    const meta = await storage.head(row.storageKey);
    if (!meta) {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 404, 'AUDIO_FILE_MISSING', '本地音频文件缺失。');
    }

    const total = meta.byteSize;
    const rangeHeader = c.req.header('range');
    const baseHeaders: Record<string, string> = {
      'Content-Type': row.mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControlForMedia('audio', false),
      Vary: 'Cookie',
      'X-Content-Type-Options': 'nosniff',
    };

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2] || 0));
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < total) {
          const stream = storage.getStream(row.storageKey, { start, end });
          return new Response(nodeStreamToWeb(stream), {
            status: 206,
            headers: {
              ...baseHeaders,
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Content-Length': String(end - start + 1),
            },
          });
        }
      }
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` },
      });
    }

    const stream = storage.getStream(row.storageKey);
    return new Response(nodeStreamToWeb(stream), {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(total),
      },
    });
  });

  // =========================================================================
  // CONTROLLED MEDIA DELIVERY (Derivatives & Originals)
  // =========================================================================
  app.get('/media/derivatives/:assetId/:purpose', async (c) => {
    c.header('Vary', 'Cookie');
    const assetId = c.req.param('assetId');
    const purpose = c.req.param('purpose');
    if (!SAFE_ID_RE.test(assetId) || !ALLOWED_DERIVATIVE_PURPOSES.has(purpose)) {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 400, 'INVALID_MEDIA_PARAM', '无效的媒体请求参数。');
    }

    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    const siteMode = cfg.accessMode as SiteAccessMode;

    const [asset] = dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.id, assetId))
      .all();

    if (!asset || asset.deletedAt) {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 404, 'ASSET_NOT_FOUND', '媒体资源不存在。');
    }

    const linkedMemories = loadAssetActualLinkedMemories(dbCtx, asset.id);

    // Authorization MUST execute strictly before ETag / 304 evaluation.
    if (!canReadAsset(actor, siteMode, asset, linkedMemories)) {
      c.header('Cache-Control', 'no-store');
      return jsonError(
        c,
        actor.authenticated ? 403 : 401,
        actor.authenticated ? 'FORBIDDEN' : 'UNAUTHORIZED',
        '无权访问该媒体资源。',
      );
    }

    const [variant] = dbCtx.db
      .select()
      .from(schema.mediaVariants)
      .where(and(eq(schema.mediaVariants.assetId, asset.id), eq(schema.mediaVariants.purpose, purpose)))
      .all();

    if (!variant || variant.status !== 'ready') {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 404, 'VARIANT_NOT_FOUND', '请求的派生规格不存在。');
    }

    const meta = await storage.head(variant.storageKey);
    if (!meta) {
      c.header('Cache-Control', 'no-store');
      return jsonError(c, 404, 'VARIANT_FILE_MISSING', '派生缓存文件缺失，需要重建。');
    }

    const isPublic = isEffectivelyPublicAsset(siteMode, asset.visibility, linkedMemories);
    const cacheControl = cacheControlForMedia('derivative', isPublic);
    const etag = `"${variant.versionHash}"`;

    if (c.req.header('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': cacheControl,
          Vary: 'Cookie',
        },
      });
    }

    const contentType =
      variant.format === 'webp' ? 'image/webp' : variant.format === 'avif' ? 'image/avif' : 'image/jpeg';

    const stream = storage.getStream(variant.storageKey);
    return new Response(nodeStreamToWeb(stream), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(meta.byteSize),
        ETag: etag,
        'Cache-Control': cacheControl,
        Vary: 'Cookie',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/media/originals/:assetId', async (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('Vary', 'Cookie');
    const assetId = c.req.param('assetId');
    if (!SAFE_ID_RE.test(assetId)) {
      return jsonError(c, 400, 'INVALID_MEDIA_PARAM', '无效的原图资产标识。');
    }

    const actor = resolveActor(c, dbCtx);
    const cfg = getSiteConfigRow(dbCtx);
    const siteMode = cfg.accessMode as SiteAccessMode;

    const [asset] = dbCtx.db
      .select()
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.id, assetId))
      .all();

    if (!asset || asset.deletedAt) {
      return jsonError(c, 404, 'ASSET_NOT_FOUND', '原始媒体不存在。');
    }

    const linkedMemories = loadAssetActualLinkedMemories(dbCtx, asset.id);

    if (!canReadOriginal(actor, siteMode, asset, linkedMemories)) {
      // Guest trying to access public photo's original gets 403; unauthenticated in private_only gets 401
      const status = !actor.authenticated && siteMode === 'private_only' ? 401 : 403;
      return jsonError(
        c,
        status,
        status === 401 ? 'UNAUTHORIZED' : 'ORIGINAL_FORBIDDEN',
        '无权访问原始高分辨率文件。',
      );
    }

    const roleParam = c.req.query('role') === 'live_video' ? 'live_video' : undefined;
    const versions = dbCtx.db
      .select()
      .from(schema.mediaFileVersions)
      .where(and(eq(schema.mediaFileVersions.assetId, asset.id), eq(schema.mediaFileVersions.isCurrent, 1)))
      .all();
    const targetVer = roleParam
      ? versions.find((v) => v.componentRole === roleParam)
      : (versions.find((v) => v.componentRole === 'still' || v.componentRole === 'video') ?? versions[0]);

    if (!targetVer) {
      return jsonError(c, 404, 'ORIGINAL_VERSION_NOT_FOUND', '未找到当前有效原件版本。');
    }

    const meta = await storage.head(targetVer.storageKey);
    if (!meta) {
      return jsonError(c, 404, 'ORIGINAL_FILE_MISSING', '原件文件在存储库中缺失。');
    }

    const stream = storage.getStream(targetVer.storageKey);
    return new Response(nodeStreamToWeb(stream), {
      status: 200,
      headers: {
        'Content-Type': targetVer.mimeType,
        'Content-Length': String(meta.byteSize),
        'Cache-Control': cacheControlForMedia('original', false),
        Vary: 'Cookie',
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  return { app, authRateLimiter };
}
