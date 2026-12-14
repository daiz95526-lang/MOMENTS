import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  Activity,
  Archive,
  ArrowLeft,
  CheckSquare,
  Clapperboard,
  Eye,
  Film,
  Flag,
  FolderKanban,
  Grid2x2,
  Grid3x3,
  Home,
  Image as ImageIcon,
  List,
  Lock,
  Menu,
  Music2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DATA_MODE } from '../data/archiveClient';
import { ArchiveApiError } from '../data/adapters/apiEvents';
import { useAuthMe } from '../data/queries';
import {
  serializeStudioAssetQueryKey,
  studioQueryKeys,
  trimStudioInfiniteCache,
  useStudioAssetDetail,
  useStudioAssetsInfinite,
  useStudioMemories,
  useStudioOverview,
  useStudioTags,
} from '../data/studioClient';
import { EVENT_TYPE_LABEL } from '../../shared/format';
import { ui } from '../state/ui';
import { StudioImportModal } from '../components/studio/StudioImportModal';
import {
  StudioPhotoInspector,
  type StudioTargetLookupState,
} from '../components/studio/StudioPhotoInspector';
import { StudioPhotoPreviewModal } from '../components/studio/StudioPhotoPreviewModal';
import {
  CreateMemoryModal,
  StudioMemoriesWorkspace,
  StudioMemoryInspector,
} from '../components/studio/StudioMemoriesWorkspace';
import { StudioTagsWorkspace } from '../components/studio/StudioTagsWorkspace';
import { StudioHomeCurationWorkspace } from '../components/studio/StudioHomeCurationWorkspace';
import { StudioGalleryWorkspace } from '../components/studio/StudioGalleryWorkspace';
import { StudioCinemaWorkspace } from '../components/studio/StudioCinemaWorkspace';
import { StudioAudioWorkspace } from '../components/studio/StudioAudioWorkspace';
import { StudioLifeArchiveWorkspace } from '../components/studio/StudioLifeArchiveWorkspace';
import { StudioTrashWorkspace } from '../components/studio/StudioTrashWorkspace';
import { StudioBackupsWorkspace } from '../components/studio/StudioBackupsWorkspace';
import { StudioHealthWorkspace } from '../components/studio/StudioHealthWorkspace';
import { StudioSecurityWorkspace } from '../components/studio/StudioSecurityWorkspace';
import { SafeDeleteConfirmModal } from '../components/studio/SafeDeleteConfirmModal';
import { StudioVirtualizedGrid } from '../components/studio/StudioVirtualizedGrid';
import {
  flattenStudioPages,
  resolveSelectedStudioAssets,
  resolveStudioSelectionClick,
  STUDIO_ASSET_PAGE_SIZE,
} from '../components/studio/studioLibraryModel';
import type { EventType, FrameClass, StudioAssetDTO, TrashEntityType } from '../../shared/types';
import './StudioPage.css';

type StudioSection =
  | 'library'
  | 'memories'
  | 'tags'
  | 'home'
  | 'gallery'
  | 'cinema'
  | 'audio'
  | 'life'
  | 'trash'
  | 'backups'
  | 'health'
  | 'security';

function resolveSection(raw: string | undefined): StudioSection {
  if (raw === 'memories') return 'memories';
  if (raw === 'tags') return 'tags';
  if (raw === 'home') return 'home';
  if (raw === 'gallery') return 'gallery';
  if (raw === 'cinema') return 'cinema';
  if (raw === 'audio') return 'audio';
  if (raw === 'life') return 'life';
  if (raw === 'trash') return 'trash';
  if (raw === 'backups') return 'backups';
  if (raw === 'health') return 'health';
  if (raw === 'security') return 'security';
  return 'library';
}

const SECTION_HEADING: Record<StudioSection, string> = {
  library: '照片媒体库',
  memories: '记忆事件档案',
  tags: '分类与标签',
  home: '首页策展',
  gallery: '摄影艺术馆策展',
  cinema: '回忆影片管理',
  audio: '私人音乐库',
  life: '人生档案',
  trash: '回收站与恢复',
  backups: '备份与安全恢复',
  health: '存储与档案健康',
  security: '权限与操作记录',
};

export function StudioPage() {
  const { section: sectionParam } = useParams<{ section?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const section = resolveSection(sectionParam);
  const { data: auth } = useAuthMe();
  const isApiOwner = DATA_MODE === 'api' && Boolean(auth?.authenticated && auth.role === 'owner');

  // Shell state (F1: auto / manual inspector mode; F2: clean / detailed library view)
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectorMode, setInspectorMode] = useState<'auto' | 'pinned_open' | 'pinned_closed'>(
    'auto',
  );
  const [density, setDensity] = useState<'comfortable' | 'compact'>('comfortable');
  const [libraryView, setLibraryView] = useState<'clean' | 'detailed'>('clean');
  const [importOpen, setImportOpen] = useState(false);
  const [createMemOpen, setCreateMemOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    entityType: TrashEntityType;
    entityId: string;
  } | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(false);

  // Library filters & selection
  const [searchText, setSearchText] = useState('');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [eventTypeFilter, setEventTypeFilter] = useState<EventType | 'all'>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [placeFilter, setPlaceFilter] = useState<string>('all');
  const [memoryFilter, setMemoryFilter] = useState<string>('all');
  const [featuredFilter, setFeaturedFilter] = useState<'all' | 'only' | 'not'>('all');
  const [frameClassFilter, setFrameClassFilter] = useState<FrameClass | 'all'>('all');
  const [sortKey, setSortKey] = useState<'newest' | 'oldest' | 'imported'>('imported');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);
  const [previewAssetId, setPreviewAssetId] = useState<string | null>(null);

  // Memories section state
  const [selectedMemorySlug, setSelectedMemorySlug] = useState<string | null>(null);
  const [memoryModeFilter, setMemoryModeFilter] = useState<'all' | 'undated' | 'unlocated' | 'milestone'>('all');

  useEffect(() => {
    document.title = 'MOMENTS Studio · 私人档案工作空间';
  }, []);

  const overviewQuery = useStudioOverview(isApiOwner);
  const libraryAssetQueryParams = useMemo(
    () => ({
      q: searchText.trim() || undefined,
      tagId: tagFilter !== 'all' ? tagFilter : undefined,
      eventType: eventTypeFilter,
      year: yearFilter !== 'all' ? yearFilter : undefined,
      placeId: placeFilter !== 'all' ? placeFilter : undefined,
      memoryId: memoryFilter !== 'all' ? memoryFilter : undefined,
      featured: featuredFilter,
      frameClass: frameClassFilter,
      sort: sortKey,
      limit: STUDIO_ASSET_PAGE_SIZE,
    }),
    [
      searchText,
      tagFilter,
      eventTypeFilter,
      yearFilter,
      placeFilter,
      memoryFilter,
      featuredFilter,
      frameClassFilter,
      sortKey,
    ],
  );
  const libraryQuerySignature = useMemo(
    () => serializeStudioAssetQueryKey(libraryAssetQueryParams),
    [libraryAssetQueryParams],
  );
  const assetsQuery = useStudioAssetsInfinite(
    libraryAssetQueryParams,
    isApiOwner && section === 'library',
  );
  const needsMemoriesList =
    isApiOwner && (section === 'memories' || section === 'home' || section === 'gallery');
  const memoriesQuery = useStudioMemories(needsMemoriesList);
  const tagsQuery = useStudioTags(isApiOwner);

  // Trim oldest inactive infinite query caches when switching filters/sorts
  useEffect(() => {
    if (!isApiOwner || section !== 'library') return;
    trimStudioInfiniteCache(queryClient, studioQueryKeys.assetsInfinite(libraryAssetQueryParams), 3);
  }, [isApiOwner, section, queryClient, libraryAssetQueryParams]);

  // Reset Shift anchor when active filter/sort changes so Shift-click never spans mismatched filter sets
  const prevLibrarySigRef = useRef(libraryQuerySignature);
  useEffect(() => {
    if (prevLibrarySigRef.current !== libraryQuerySignature) {
      prevLibrarySigRef.current = libraryQuerySignature;
      setLastClickedId(null);
    }
  }, [libraryQuerySignature]);

  const overview = overviewQuery.data;
  const flattenedPages = useMemo(
    () => flattenStudioPages(assetsQuery.data?.pages),
    [assetsQuery.data?.pages],
  );
  const assets = flattenedPages.items;
  const assetIdToIndex = flattenedPages.idToIndex;
  const totalAssetCount = flattenedPages.total;
  const memories = useMemo(() => memoriesQuery.data ?? [], [memoriesQuery.data]);
  const tags = useMemo(() => tagsQuery.data ?? [], [tagsQuery.data]);
  const overviewMemories = useMemo(() => overview?.facets.memories ?? [], [overview?.facets.memories]);

  // Honor `?action=import`, `?asset=<id>`, and `?memory=<slugOrId>` deep links from front-stage modules
  useEffect(() => {
    if (!isApiOwner) return;
    let dirty = false;
    const next = new URLSearchParams(searchParams);

    if (next.get('action') === 'import') {
      setImportOpen(true);
      next.delete('action');
      dirty = true;
    }

    const assetParam = next.get('asset')?.trim();
    if (assetParam && section === 'library') {
      setSelectedIds((prev) => (prev.length === 1 && prev[0] === assetParam ? prev : [assetParam]));
      setLastClickedId(assetParam);
      setInspectorMode('pinned_open');
    }

    const memoryParam = next.get('memory');
    if (memoryParam && section === 'memories') {
      const matched = memories.find(
        (m) => m.event.slug === memoryParam || m.event.id === memoryParam,
      );
      if (matched) {
        setSelectedMemorySlug(matched.event.slug);
        setInspectorMode('pinned_open');
        next.delete('memory');
        dirty = true;
      } else if (memories.length > 0) {
        next.delete('memory');
        dirty = true;
      }
    }

    if (dirty) {
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, isApiOwner, section, memories]);

  const clearAssetQueryParam = useCallback(() => {
    if (!searchParams.has('asset')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('asset');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // IA085-04: When a single selected/deep-linked asset is outside currently loaded cursor pages,
  // fetch its authoritative Studio detail by ID via the owner-protected endpoint.
  const focusedSelectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const focusedAssetInLoadedList = Boolean(
    focusedSelectedId && assetIdToIndex.has(focusedSelectedId),
  );
  const needsExternalAssetFetch = Boolean(
    isApiOwner && section === 'library' && focusedSelectedId && !focusedAssetInLoadedList,
  );
  const focusedAssetQuery = useStudioAssetDetail(focusedSelectedId, needsExternalAssetFetch);

  // Guard against stale response when switching targets: strictly match `data.id === focusedSelectedId`
  const resolvedExternalAsset = useMemo(() => {
    if (!needsExternalAssetFetch || !focusedSelectedId) return null;
    const data = focusedAssetQuery.data;
    return data && data.id === focusedSelectedId ? data : null;
  }, [needsExternalAssetFetch, focusedSelectedId, focusedAssetQuery.data]);

  const targetLookupState = useMemo<StudioTargetLookupState>(() => {
    if (!needsExternalAssetFetch || !focusedSelectedId || resolvedExternalAsset) {
      return { status: 'idle' };
    }
    if (focusedAssetQuery.isLoading || focusedAssetQuery.isFetching) {
      return { status: 'loading', assetId: focusedSelectedId };
    }
    if (focusedAssetQuery.isError) {
      const err = focusedAssetQuery.error;
      if (err instanceof ArchiveApiError) {
        if (err.code === 'ASSET_IN_TRASH') {
          return { status: 'in_trash', assetId: focusedSelectedId, message: err.message };
        }
        if (err.status === 400 || err.code === 'INVALID_ID') {
          return { status: 'invalid_id', assetId: focusedSelectedId, message: err.message };
        }
        if (err.status === 404 || err.code === 'ASSET_NOT_FOUND') {
          return { status: 'not_found', assetId: focusedSelectedId, message: err.message };
        }
      }
      return {
        status: 'error',
        assetId: focusedSelectedId,
        message:
          err instanceof Error ? err.message : '读取目标照片属性失败，请检查本地服务状态后重试。',
        onRetry: () => {
          void focusedAssetQuery.refetch();
        },
      };
    }
    return { status: 'idle' };
  }, [
    needsExternalAssetFetch,
    focusedSelectedId,
    resolvedExternalAsset,
    focusedAssetQuery,
  ]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  // Keep selectedIds synced with loaded assets + externally resolved deep-link target
  const { resolved: selectedAssets, unresolvedCount: unresolvedSelectedCount } = useMemo(
    () =>
      resolveSelectedStudioAssets(selectedIds, assets, assetIdToIndex, resolvedExternalAsset),
    [selectedIds, assets, assetIdToIndex, resolvedExternalAsset],
  );

  const activeMemory = useMemo(() => {
    if (memories.length === 0) return null;
    return memories.find((m) => m.event.slug === selectedMemorySlug) ?? memories[0];
  }, [memories, selectedMemorySlug]);

  const previewIndex = previewAssetId ? (assetIdToIndex.get(previewAssetId) ?? -1) : -1;
  const previewAsset =
    previewIndex >= 0
      ? assets[previewIndex]
      : previewAssetId && resolvedExternalAsset?.id === previewAssetId
        ? resolvedExternalAsset
        : null;

  const hasActiveLibraryFilter =
    Boolean(searchText.trim()) ||
    tagFilter !== 'all' ||
    eventTypeFilter !== 'all' ||
    yearFilter !== 'all' ||
    placeFilter !== 'all' ||
    memoryFilter !== 'all' ||
    featuredFilter !== 'all' ||
    frameClassFilter !== 'all';

  const resetLibraryFilters = useCallback(() => {
    setSearchText('');
    setTagFilter('all');
    setEventTypeFilter('all');
    setYearFilter('all');
    setPlaceFilter('all');
    setMemoryFilter('all');
    setFeaturedFilter('all');
    setFrameClassFilter('all');
  }, []);

  // Refs allow stable card click callbacks so selecting one card never re-renders sibling cards
  const selectionCtxRef = useRef({
    assets,
    assetIdToIndex,
    lastClickedId,
    clearAssetQueryParam,
  });
  selectionCtxRef.current = { assets, assetIdToIndex, lastClickedId, clearAssetQueryParam };

  const handleSelectPhoto = useCallback((asset: StudioAssetDTO, e: React.MouseEvent) => {
    const ctx = selectionCtxRef.current;
    ctx.clearAssetQueryParam();
    const isRange = e.shiftKey && Boolean(ctx.lastClickedId);
    const isToggle = e.metaKey || e.ctrlKey;

    setSelectedIds((prev) => {
      const res = resolveStudioSelectionClick({
        loadedAssets: ctx.assets,
        idToIndex: ctx.assetIdToIndex,
        prevSelectedIds: prev,
        anchorId: ctx.lastClickedId,
        targetId: asset.id,
        shiftKey: isRange,
        toggleKey: isToggle,
      });
      setLastClickedId(res.nextAnchorId);
      return res.nextSelectedIds;
    });
  }, []);

  const handleKeyboardSelectPhoto = useCallback((assetId: string) => {
    selectionCtxRef.current.clearAssetQueryParam();
    setSelectedIds([assetId]);
    setLastClickedId(assetId);
  }, []);

  const handleToggleCheckbox = useCallback((assetId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    selectionCtxRef.current.clearAssetQueryParam();
    setSelectedIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId],
    );
    setLastClickedId(assetId);
  }, []);

  const handlePreviewPhoto = useCallback((assetId: string) => {
    setPreviewAssetId(assetId);
  }, []);

  const handleLoadMoreAssets = useCallback(() => {
    if (assetsQuery.hasNextPage && !assetsQuery.isFetchingNextPage) {
      void assetsQuery.fetchNextPage();
    }
  }, [assetsQuery]);

  const handleInspectorOpenPreview = useCallback((a: StudioAssetDTO) => {
    setPreviewAssetId(a.id);
  }, []);

  const handleInspectorRequestDelete = useCallback((assetId: string) => {
    setDeleteTarget({ entityType: 'asset', entityId: assetId });
  }, []);

  const handleInspectorClearSelection = useCallback(() => {
    selectionCtxRef.current.clearAssetQueryParam();
    setSelectedIds([]);
  }, []);

  const handleInspectorLocateInLibrary = useCallback(
    (asset: StudioAssetDTO) => {
      const term = asset.originalFilename || asset.caption || asset.galleryCaption || '';
      if (!term) return;
      resetLibraryFilters();
      setSearchText(term);
    },
    [resetLibraryFilters],
  );

  const handleInspectorOpenTrash = useCallback(() => {
    selectionCtxRef.current.clearAssetQueryParam();
    setSelectedIds([]);
    navigate('/studio/trash');
  }, [navigate]);

  const isDesktop = typeof window !== 'undefined' ? window.innerWidth > 1120 : true;
  const sectionHasInspector = section === 'library' || section === 'memories';
  const inspectorOpen = useMemo(() => {
    if (!sectionHasInspector) return false;
    if (inspectorMode === 'pinned_open') return true;
    if (inspectorMode === 'pinned_closed') return false;
    // Auto mode: Library stays open when photo(s) are selected, collapses cleanly when none selected
    if (section === 'library') return selectedIds.length > 0;
    return isDesktop;
  }, [sectionHasInspector, inspectorMode, section, selectedIds.length, isDesktop]);

  const toggleInspector = () => {
    setInspectorMode(inspectorOpen ? 'pinned_closed' : 'pinned_open');
  };

  // Sample mode or non-owner graceful gate
  if (DATA_MODE !== 'api') {
    return (
      <div className="st-gate">
        <div className="st-gate__card glass-strong">
          <div className="st-brand">
            <span className="st-brand__en">MOMENTS.</span>
            <span className="st-brand__tag">STUDIO</span>
          </div>
          <h1>当前处于离线示意模式</h1>
          <p>
            MOMENTS Studio 需要连接本地档案服务（SQLite + 仓库外媒体保险库）以安全执行照片导入、记忆创建与分类整理。
          </p>
          <Link to="/" className="st-btn st-btn--primary">
            <ArrowLeft size={15} />
            <span>返回前台空间</span>
          </Link>
        </div>
      </div>
    );
  }

  if (!isApiOwner) {
    return (
      <div className="st-gate" data-testid="studio-owner-gate">
        <div className="st-gate__card glass-strong">
          <div className="st-brand">
            <span className="st-brand__en">MOMENTS.</span>
            <span className="st-brand__tag">STUDIO</span>
          </div>
          <h1>需要所有者身份访问 Studio</h1>
          <p>
            当前会话未登录或已退出。MOMENTS Studio 仅对已验证的空间所有者开放，访客请返回公开策展空间。
          </p>
          <Link to="/" className="st-btn st-btn--primary">
            <ArrowLeft size={15} />
            <span>返回前台空间</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={`st-shell ${inspectorOpen ? 'has-inspector' : ''}`}>
      {/* Left Navigation Sidebar */}
      <aside className={`st-sidebar ${sidebarOpen ? 'is-open' : ''}`} aria-label="Studio 功能导航">
        <div className="st-sidebar__top">
          <div className="st-brand">
            <span className="st-brand__en">MOMENTS.</span>
            <span className="st-brand__tag">STUDIO</span>
          </div>
          <button
            type="button"
            className="st-icon-btn st-mobile-only"
            aria-label="收起导航"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <Link to="/" className="st-back-link" data-testid="studio-back-home">
          <ArrowLeft size={14} />
          <span>返回前台空间</span>
        </Link>

        <nav className="st-nav">
          <div className="st-nav__group">
            <div className="st-nav__label">档案管理</div>
            <button
              type="button"
              className={`st-nav__item ${section === 'library' && !hasActiveLibraryFilter ? 'is-active' : ''}`}
              data-testid="studio-nav-library"
              onClick={() => {
                resetLibraryFilters();
                navigate('/studio');
                setSidebarOpen(false);
              }}
            >
              <ImageIcon size={15} />
              <span>全部照片</span>
              <span className="st-nav__count">{overview?.stats.totalAssets ?? '—'}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'library' && memoryFilter === 'unlinked' ? 'is-active' : ''}`}
              onClick={() => {
                resetLibraryFilters();
                setMemoryFilter('unlinked');
                navigate('/studio');
                setSidebarOpen(false);
              }}
            >
              <Grid2x2 size={15} />
              <span>未归类照片</span>
              <span className="st-nav__count">{overview?.stats.unlinkedAssets ?? 0}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'library' && yearFilter === 'unknown' ? 'is-active' : ''}`}
              onClick={() => {
                resetLibraryFilters();
                setYearFilter('unknown');
                navigate('/studio');
                setSidebarOpen(false);
              }}
            >
              <SlidersHorizontal size={15} />
              <span>无日期照片</span>
              <span className="st-nav__count">{overview?.stats.undatedAssets ?? 0}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'memories' && memoryModeFilter === 'all' ? 'is-active' : ''}`}
              data-testid="studio-nav-memories"
              onClick={() => {
                setMemoryModeFilter('all');
                setEventTypeFilter('all');
                navigate('/studio/memories');
                setSidebarOpen(false);
              }}
            >
              <Film size={15} />
              <span>记忆事件</span>
              <span className="st-nav__count">{overview?.stats.totalMemories ?? '—'}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'memories' && memoryModeFilter === 'undated' ? 'is-active' : ''}`}
              onClick={() => {
                setMemoryModeFilter('undated');
                setEventTypeFilter('all');
                navigate('/studio/memories');
                setSidebarOpen(false);
              }}
            >
              <FolderKanban size={15} />
              <span>待补日期记忆</span>
              <span className="st-nav__count">{overview?.stats.undatedMemories ?? 0}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'tags' ? 'is-active' : ''}`}
              data-testid="studio-nav-tags"
              onClick={() => {
                navigate('/studio/tags');
                setSidebarOpen(false);
              }}
            >
              <Tag size={15} />
              <span>分类与标签</span>
              <span className="st-nav__count">{overview?.stats.totalTags ?? 0}</span>
            </button>
          </div>

          <div className="st-nav__group">
            <div className="st-nav__label">内容策展</div>
            <button
              type="button"
              className={`st-nav__item ${section === 'home' ? 'is-active' : ''}`}
              data-testid="studio-nav-home"
              onClick={() => {
                navigate('/studio/home');
                setSidebarOpen(false);
              }}
            >
              <Home size={15} />
              <span>首页策展</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'gallery' ? 'is-active' : ''}`}
              data-testid="studio-nav-gallery"
              onClick={() => {
                navigate('/studio/gallery');
                setSidebarOpen(false);
              }}
            >
              <Sparkles size={15} />
              <span>摄影艺术馆</span>
              <span className="st-nav__count">{overview?.stats.featuredAssets ?? 0}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'cinema' ? 'is-active' : ''}`}
              data-testid="studio-nav-cinema"
              onClick={() => {
                navigate('/studio/cinema');
                setSidebarOpen(false);
              }}
            >
              <Clapperboard size={15} />
              <span>回忆影片</span>
              <span className="st-nav__count">{overview?.stats.totalMemories ?? 0}</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'audio' ? 'is-active' : ''}`}
              data-testid="studio-nav-audio"
              onClick={() => {
                navigate('/studio/audio');
                setSidebarOpen(false);
              }}
            >
              <Music2 size={15} />
              <span>私人音乐库</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'life' ? 'is-active' : ''}`}
              data-testid="studio-nav-life"
              onClick={() => {
                navigate('/studio/life');
                setSidebarOpen(false);
              }}
            >
              <Flag size={15} />
              <span>人生档案</span>
            </button>
          </div>

          <div className="st-nav__group">
            <div className="st-nav__label">系统与保护</div>
            <button
              type="button"
              className={`st-nav__item ${section === 'trash' ? 'is-active' : ''}`}
              data-testid="studio-nav-trash"
              onClick={() => {
                navigate('/studio/trash');
                setSidebarOpen(false);
              }}
            >
              <Trash2 size={15} />
              <span>回收站</span>
              {(overview?.stats.trashedCount ?? 0) > 0 && (
                <span className="st-nav__count">{overview?.stats.trashedCount}</span>
              )}
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'backups' ? 'is-active' : ''}`}
              data-testid="studio-nav-backups"
              onClick={() => {
                navigate('/studio/backups');
                setSidebarOpen(false);
              }}
            >
              <Archive size={15} />
              <span>备份与恢复</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'health' ? 'is-active' : ''}`}
              data-testid="studio-nav-health"
              onClick={() => {
                navigate('/studio/health');
                setSidebarOpen(false);
              }}
            >
              <Activity size={15} />
              <span>档案健康</span>
            </button>

            <button
              type="button"
              className={`st-nav__item ${section === 'security' ? 'is-active' : ''}`}
              data-testid="studio-nav-security"
              onClick={() => {
                navigate('/studio/security');
                setSidebarOpen(false);
              }}
            >
              <Lock size={15} />
              <span>安全与记录</span>
            </button>
          </div>
        </nav>

        <div className="st-sidebar__foot">
          <div className="st-vault-pill">
            <ShieldCheck size={14} />
            <div>
              <div className="st-vault-pill__title">私人本地保险库</div>
              <div className="st-vault-pill__sub">原件只读保护 · 不开放永久删除</div>
            </div>
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <div
          className="st-drawer-scrim st-mobile-only"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Main Column: Top Command Bar + Center Workspace */}
      <div className="st-main">
        <header className="st-topbar">
          <div className="st-topbar__left">
            <button
              type="button"
              className="st-icon-btn st-mobile-only"
              aria-label="打开导航"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={18} />
            </button>

            {section === 'library' || section === 'memories' ? (
              <div className="st-search-box">
                <Search size={14} className="st-search-box__icon" />
                <input
                  value={searchText}
                  placeholder={
                    section === 'memories'
                      ? '搜索记忆标题、地点、阶段…'
                      : '搜索文件名、图注、标签、地点、设备…'
                  }
                  aria-label="搜索档案"
                  onChange={(e) => setSearchText(e.target.value)}
                />
                {searchText && (
                  <button
                    type="button"
                    className="st-search-box__clear"
                    aria-label="清空搜索"
                    onClick={() => setSearchText('')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            ) : (
              <div className="st-topbar-title">
                <span>{SECTION_HEADING[section]}</span>
              </div>
            )}

            {section === 'library' && (
              <button
                type="button"
                className={`st-btn st-btn--ghost st-btn--sm ${filtersExpanded || hasActiveLibraryFilter ? 'is-active' : ''}`}
                onClick={() => setFiltersExpanded((v) => !v)}
              >
                <SlidersHorizontal size={14} />
                <span>筛选</span>
                {hasActiveLibraryFilter && <span className="st-dot" />}
              </button>
            )}
          </div>

          <div className="st-topbar__right">
            {section === 'library' && (
              <>
                <div className="st-seg st-desktop-only" aria-label="视图模式">
                  <button
                    type="button"
                    className={`st-seg__btn ${libraryView === 'clean' ? 'is-active' : ''}`}
                    title="简洁摄影视图（突出画面，隐藏冗余文件名）"
                    data-testid="studio-view-clean"
                    onClick={() => setLibraryView('clean')}
                  >
                    <Eye size={13} />
                    <span>简洁摄影</span>
                  </button>
                  <button
                    type="button"
                    className={`st-seg__btn ${libraryView === 'detailed' ? 'is-active' : ''}`}
                    title="详细管理视图（显示拍摄日期来源、记忆与标签）"
                    data-testid="studio-view-detailed"
                    onClick={() => setLibraryView('detailed')}
                  >
                    <List size={13} />
                    <span>详细管理</span>
                  </button>
                </div>

                <div className="st-seg st-desktop-only" aria-label="网格密度">
                  <button
                    type="button"
                    className={`st-seg__btn ${density === 'comfortable' ? 'is-active' : ''}`}
                    title="标准网格"
                    onClick={() => setDensity('comfortable')}
                  >
                    <Grid2x2 size={14} />
                  </button>
                  <button
                    type="button"
                    className={`st-seg__btn ${density === 'compact' ? 'is-active' : ''}`}
                    title="紧凑网格"
                    onClick={() => setDensity('compact')}
                  >
                    <Grid3x3 size={14} />
                  </button>
                </div>
              </>
            )}

            <button
              type="button"
              className="st-btn st-btn--ghost st-btn--sm"
              data-testid="studio-topbar-new-memory"
              onClick={() => setCreateMemOpen(true)}
            >
              <Plus size={14} />
              <span>新建记忆</span>
            </button>

            <button
              type="button"
              className="st-btn st-btn--primary st-btn--sm"
              data-testid="studio-topbar-import"
              onClick={() => setImportOpen(true)}
            >
              <Upload size={14} />
              <span>导入照片</span>
            </button>

            {sectionHasInspector && (
              <button
                type="button"
                className="st-icon-btn"
                title={inspectorOpen ? '收起右侧属性检查器' : '展开右侧属性检查器'}
                aria-label="切换属性检查器"
                data-testid="studio-inspector-toggle"
                onClick={toggleInspector}
              >
                {inspectorOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
              </button>
            )}
          </div>
        </header>

        {/* Expandable Filter Strip for Media Library */}
        {section === 'library' && (filtersExpanded || hasActiveLibraryFilter) && (
          <div className="st-filter-strip">
            <select
              aria-label="按标签筛选"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
            >
              <option value="all">全部标签</option>
              <option value="untagged">未打标签</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  #{t.name} ({t.assetCount})
                </option>
              ))}
            </select>

            <select
              aria-label="按事件类别筛选"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value as EventType | 'all')}
            >
              <option value="all">全部类别</option>
              {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((k) => (
                <option key={k} value={k}>
                  {EVENT_TYPE_LABEL[k]}
                </option>
              ))}
            </select>

            <select
              aria-label="按年份筛选"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
            >
              <option value="all">全部日期</option>
              <option value="unknown">日期未知</option>
              {(overview?.facets.years ?? []).map((y) => (
                <option key={y} value={y}>
                  {y} 年
                </option>
              ))}
            </select>

            <select
              aria-label="按地点筛选"
              value={placeFilter}
              onChange={(e) => setPlaceFilter(e.target.value)}
            >
              <option value="all">全部地点</option>
              <option value="unknown">地点未记录</option>
              {(overview?.facets.places ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="按所属记忆筛选"
              value={memoryFilter}
              onChange={(e) => setMemoryFilter(e.target.value)}
            >
              <option value="all">全部记忆</option>
              <option value="unlinked">未归类照片</option>
              {(overview?.facets.memories ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.mediaCount})
                </option>
              ))}
            </select>

            <select
              aria-label="按精选筛选"
              value={featuredFilter}
              onChange={(e) => setFeaturedFilter(e.target.value as 'all' | 'only' | 'not')}
            >
              <option value="all">精选与常规</option>
              <option value="only">仅精选摄影</option>
              <option value="not">非精选</option>
            </select>

            <select
              aria-label="按画幅筛选"
              value={frameClassFilter}
              onChange={(e) => setFrameClassFilter(e.target.value as FrameClass | 'all')}
            >
              <option value="all">全部画幅</option>
              <option value="landscape">横图</option>
              <option value="portrait">竖图</option>
              <option value="square">方图</option>
              <option value="panorama">全景</option>
            </select>

            <select
              aria-label="排序方式"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as 'newest' | 'oldest' | 'imported')}
            >
              <option value="imported">最近导入</option>
              <option value="newest">拍摄最新</option>
              <option value="oldest">拍摄最早</option>
            </select>

            {hasActiveLibraryFilter && (
              <button type="button" className="st-mini-btn" onClick={resetLibraryFilters}>
                重置筛选
              </button>
            )}
          </div>
        )}

        {/* Memories filter strip */}
        {section === 'memories' && (
          <div className="st-filter-strip">
            <select
              aria-label="按类别筛选记忆"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value as EventType | 'all')}
            >
              <option value="all">全部事件类别</option>
              {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((k) => (
                <option key={k} value={k}>
                  {EVENT_TYPE_LABEL[k]}
                </option>
              ))}
            </select>

            <div className="st-seg">
              {(
                [
                  ['all', '全部'],
                  ['undated', '日期未知'],
                  ['unlocated', '地点未记录'],
                  ['milestone', '里程碑'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`st-seg__btn ${memoryModeFilter === key ? 'is-active' : ''}`}
                  onClick={() => setMemoryModeFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Contextual Bulk Action Bar (Library) */}
        {section === 'library' && selectedIds.length > 0 && (
          <div className="st-bulk-bar" role="region" aria-label="批量操作工具条">
            <div className="st-bulk-bar__left">
              <CheckSquare size={15} />
              <strong>
                已选择 {selectedIds.length} 张照片
                {unresolvedSelectedCount > 0 ? `（其中 ${unresolvedSelectedCount} 张不在当前筛选/已加载页）` : ''}
              </strong>
              <button
                type="button"
                className="st-mini-btn"
                data-testid="studio-select-all-loaded"
                onClick={() => setSelectedIds(assets.map((a) => a.id))}
              >
                全选已加载 ({assets.length}/{totalAssetCount})
              </button>
              <button
                type="button"
                className="st-mini-btn"
                onClick={() => {
                  clearAssetQueryParam();
                  setSelectedIds([]);
                }}
              >
                取消选择
              </button>
            </div>
            <div className="st-bulk-bar__right">
              <button
                type="button"
                className="st-mini-btn st-mini-btn--accent"
                onClick={() => setCreateMemOpen(true)}
              >
                <Plus size={13} />
                <span>用所选新建记忆</span>
              </button>
              {!inspectorOpen && (
                <button
                  type="button"
                  className="st-mini-btn"
                  onClick={() => setInspectorMode('pinned_open')}
                >
                  打开批量检查器
                </button>
              )}
            </div>
          </div>
        )}

        {/* Center Content Area */}
        <div className="st-canvas">
          {overviewQuery.isError && (
            <div className="st-error-banner" role="alert">
              <span>读取 Studio 档案数据失败，请确认本地后端运行正常。</span>
              <button
                type="button"
                className="st-mini-btn"
                onClick={() => {
                  overviewQuery.refetch();
                  assetsQuery.refetch();
                  memoriesQuery.refetch();
                  tagsQuery.refetch();
                }}
              >
                重试
              </button>
            </div>
          )}

          {section === 'library' && (
            <div className="st-library-wrap">
              <div className="st-library-meta">
                <span data-testid="studio-library-count">
                  显示 {assets.length} / 共 {totalAssetCount} 张照片
                </span>
                <span className="st-muted">
                  单击查看属性 · 跨页 Ctrl/Shift 多选批量编辑 · 双击大图预览（仅加载派生图）
                </span>
              </div>

              {assetsQuery.isLoading ? (
                <div className={`st-photo-grid is-${density}`}>
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="st-photo-skeleton" />
                  ))}
                </div>
              ) : assets.length === 0 ? (
                <div className="st-empty-state st-empty-state--tall">
                  <ImageIcon size={28} className="st-muted" />
                  <h3>{hasActiveLibraryFilter ? '当前筛选条件下没有照片' : '媒体库尚未导入照片'}</h3>
                  <p>
                    {hasActiveLibraryFilter
                      ? '请尝试调整或重置筛选条件。'
                      : '点击右上角「导入照片」将本地照片无损归档至私人保险库。'}
                  </p>
                  <div className="st-empty-state__actions">
                    {hasActiveLibraryFilter ? (
                      <button
                        type="button"
                        className="st-btn st-btn--ghost"
                        onClick={resetLibraryFilters}
                      >
                        重置筛选
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="st-btn st-btn--primary"
                        onClick={() => setImportOpen(true)}
                      >
                        <Upload size={15} />
                        <span>立即导入照片</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <StudioVirtualizedGrid
                  assets={assets}
                  totalCount={totalAssetCount}
                  selectedIdSet={selectedIdSet}
                  density={density}
                  libraryView={libraryView}
                  hasNextPage={Boolean(assetsQuery.hasNextPage)}
                  isFetchingNextPage={assetsQuery.isFetchingNextPage}
                  queryKeySignature={libraryQuerySignature}
                  onLoadMore={handleLoadMoreAssets}
                  onSelect={handleSelectPhoto}
                  onKeyboardSelect={handleKeyboardSelectPhoto}
                  onToggleCheck={handleToggleCheckbox}
                  onPreview={handlePreviewPhoto}
                />
              )}
            </div>
          )}

          {section === 'memories' && (
            <StudioMemoriesWorkspace
              memories={memories}
              selectedSlug={activeMemory?.event.slug ?? null}
              onSelectSlug={setSelectedMemorySlug}
              onOpenCreate={() => setCreateMemOpen(true)}
              onRequestDeleteMemory={(dbId) =>
                setDeleteTarget({ entityType: 'memory', entityId: dbId })
              }
              onNotify={ui.toast}
              filterType={eventTypeFilter}
              filterMode={memoryModeFilter}
              searchQuery={searchText}
            />
          )}

          {section === 'tags' && (
            <StudioTagsWorkspace
              tags={tags}
              eventTypeCounts={
                overview?.eventTypeCounts ?? {
                  travel: 0,
                  city: 0,
                  nature: 0,
                  daily: 0,
                  campus: 0,
                  milestone: 0,
                }
              }
              onJumpToMemoriesByType={(type) => {
                setEventTypeFilter(type);
                setMemoryModeFilter('all');
                navigate('/studio/memories');
              }}
              onJumpToLibraryByTag={(tid) => {
                resetLibraryFilters();
                setTagFilter(tid);
                navigate('/studio');
              }}
              onJumpToGallery={() => navigate('/studio/gallery')}
              onNotify={ui.toast}
            />
          )}

          {section === 'home' && (
            <StudioHomeCurationWorkspace memories={memories} onNotify={ui.toast} />
          )}

          {section === 'gallery' && (
            <StudioGalleryWorkspace
              tags={tags}
              memories={memories.map((m) => ({
                id: m.dbId,
                slug: m.event.slug,
                title: m.event.title,
                type: m.event.type,
              }))}
              onNotify={ui.toast}
            />
          )}

          {section === 'cinema' && (
            <StudioCinemaWorkspace
              onJumpToAudioLibrary={() => navigate('/studio/audio')}
              onNotify={ui.toast}
            />
          )}

          {section === 'audio' && (
            <StudioAudioWorkspace
              onRequestDeleteAudio={(trackId) =>
                setDeleteTarget({ entityType: 'audio', entityId: trackId })
              }
              onNotify={ui.toast}
            />
          )}

          {section === 'life' && <StudioLifeArchiveWorkspace onNotify={ui.toast} />}

          {section === 'trash' && <StudioTrashWorkspace onNotify={ui.toast} />}

          {section === 'backups' && <StudioBackupsWorkspace onNotify={ui.toast} />}

          {section === 'health' && <StudioHealthWorkspace onNotify={ui.toast} />}

          {section === 'security' && <StudioSecurityWorkspace />}
        </div>
      </div>

      {/* Right Property Inspector (Auto/Manual Collapsible) */}
      {inspectorOpen && (
        <aside className="st-inspector" aria-label="属性检查器" data-testid="studio-inspector">
          <div className="st-inspector-mobile-bar">
            <span>属性检查器</span>
            <button
              type="button"
              className="st-icon-btn"
              aria-label="收起属性检查器"
              onClick={() => setInspectorMode('pinned_closed')}
            >
              <X size={16} />
            </button>
          </div>
          {section === 'library' ? (
            <StudioPhotoInspector
              selectedAssets={selectedAssets}
              allTags={tags}
              allMemories={overviewMemories}
              onOpenPreview={handleInspectorOpenPreview}
              onRequestDeleteAsset={handleInspectorRequestDelete}
              onClearSelection={handleInspectorClearSelection}
              onNotify={ui.toast}
              targetLookupState={targetLookupState}
              isOutsideCurrentList={Boolean(resolvedExternalAsset)}
              onLocateInLibrary={handleInspectorLocateInLibrary}
              onOpenTrash={handleInspectorOpenTrash}
            />
          ) : (
            <StudioMemoryInspector
              memory={activeMemory}
              allTags={tags}
              onNotify={ui.toast}
            />
          )}
        </aside>
      )}

      {/* Modals (mounted on demand to avoid re-reconciling closed modals on photo selection) */}
      {importOpen && (
        <StudioImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          memories={overviewMemories}
          tags={tags}
          defaultMemoryId={section === 'memories' ? activeMemory?.dbId : undefined}
        />
      )}

      {createMemOpen && (
        <CreateMemoryModal
          open={createMemOpen}
          onClose={() => setCreateMemOpen(false)}
          allTags={tags}
          initialAssetIds={section === 'library' ? selectedIds : []}
          onCreated={(slug) => {
            setSelectedMemorySlug(slug);
            setSelectedIds([]);
            navigate('/studio/memories');
            ui.toast('已创建新记忆事件');
          }}
        />
      )}

      {previewAsset && (
        <StudioPhotoPreviewModal
          asset={previewAsset}
          hasPrev={previewIndex > 0}
          hasNext={previewIndex >= 0 && previewIndex < assets.length - 1}
          onPrev={() => previewIndex > 0 && setPreviewAssetId(assets[previewIndex - 1].id)}
          onNext={() =>
            previewIndex >= 0 &&
            previewIndex < assets.length - 1 &&
            setPreviewAssetId(assets[previewIndex + 1].id)
          }
          onClose={() => setPreviewAssetId(null)}
        />
      )}

      {deleteTarget && (
        <SafeDeleteConfirmModal
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(impact) => {
            if (impact.entityType === 'asset') {
              clearAssetQueryParam();
              setSelectedIds((prev) => prev.filter((id) => id !== impact.entityId));
            } else if (impact.entityType === 'memory') {
              setSelectedMemorySlug(null);
            }
            ui.toast(`已将「${impact.title}」移入回收站（原件已保留，可随时恢复）`);
          }}
        />
      )}
    </div>
  );
}
