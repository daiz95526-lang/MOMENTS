import type {
  CinemaThemeId,
  EventType,
  GalleryDensity,
  GalleryFrameFilter,
  GallerySublens,
  GalleryWarmth,
  SortKey,
} from '../../shared/types';

/**
 * Persistent cross-page navigation & explore state (backed by sessionStorage) so
 * returning from a Memory Detail page — even across browser Back/Forward or page
 * reload — faithfully restores origin, mode, focused event, filters, and scroll positions.
 * Direct visits to `/memory/:id` with no recorded in-app origin default safely to `'explore'`.
 */
export type ExploreMode = 'immersive' | 'archive';
export type NavOrigin = 'home' | 'explore' | 'timeline' | 'places' | 'memories' | 'direct';
export type TimelineScale = 'year' | 'month' | 'event';
export type TimelineScope = 'dated' | 'undated';
export type PlacesScale = 'globe' | 'region' | 'city';
export type PlacesScope = 'located' | 'unlocated';

export interface PlacesState {
  scale: PlacesScale;
  scope: PlacesScope;
  selectedLocationId: string;
  activeEventId: string;
  cameraLat: number | null;
  cameraLng: number | null;
  cameraDistance: number | null;
  cardScrollLeft: number;
  lightingMode: 'cinematic' | 'daynight';
}

export interface ExploreState {
  mode: ExploreMode;
  sublens: GallerySublens;
  density: GalleryDensity;
  tag: string;
  warmth: GalleryWarmth | 'all';
  frame: GalleryFrameFilter;
  activeAssetId: string;
  activeEventId: string;
  type: EventType | 'all';
  year: string;
  place: string;
  sort: SortKey;
  scrollY: number;
  querySignature: string;
  loadedCount: number;
  pendingRestore: boolean;
}

export interface TimelineState {
  scale: TimelineScale;
  scope: TimelineScope;
  year: number | null;
  month: number | 'year-only' | null;
  lifeStage: string;
  milestoneOnly: boolean;
  activeEventId: string;
  scrollIndex: number;
  dateFrom: string;
  dateTo: string;
  sort: 'newest' | 'oldest';
}

export interface MemoriesVaultState {
  selectedSlug: string;
  themeOverrides: Record<string, CinemaThemeId>;
  presetOverrides: Record<string, string>;
}

export interface NavigationMemory {
  from: NavOrigin;
  homeScrollY: number;
  homeSceneIndex: number;
  homeRailScrollLeft: number;
  homeActiveEventId: string;
  explore: ExploreState;
  timeline: TimelineState;
  places: PlacesState;
  memories: MemoriesVaultState;
  cinemaReturnPath: string;
  cinemaReturnFrom: NavOrigin;
}

const STORAGE_KEY = 'moments.navMemory.v1';

const defaultTimeline = (): TimelineState => ({
  scale: 'year',
  scope: 'dated',
  year: null,
  month: null,
  lifeStage: 'all',
  milestoneOnly: false,
  activeEventId: '',
  scrollIndex: 0,
  dateFrom: '',
  dateTo: '',
  sort: 'newest',
});

const defaultPlaces = (): PlacesState => ({
  scale: 'globe',
  scope: 'located',
  selectedLocationId: '',
  activeEventId: '',
  cameraLat: null,
  cameraLng: null,
  cameraDistance: null,
  cardScrollLeft: 0,
  lightingMode: 'cinematic',
});

const defaultMemories = (): MemoriesVaultState => ({
  selectedSlug: '',
  themeOverrides: {},
  presetOverrides: {},
});

const defaultMemory = (): NavigationMemory => ({
  from: 'direct',
  homeScrollY: 0,
  homeSceneIndex: 0,
  homeRailScrollLeft: 0,
  homeActiveEventId: '',
  explore: {
    mode: 'immersive',
    sublens: 'curated',
    density: 'balanced',
    tag: 'all',
    warmth: 'all',
    frame: 'all',
    activeAssetId: '',
    activeEventId: '',
    type: 'all',
    year: 'all',
    place: 'all',
    sort: 'newest',
    scrollY: 0,
    querySignature: '',
    loadedCount: 0,
    pendingRestore: false,
  },
  timeline: defaultTimeline(),
  places: defaultPlaces(),
  memories: defaultMemories(),
  cinemaReturnPath: '/memories',
  cinemaReturnFrom: 'memories',
});

function sanitizeTimeline(raw: Partial<TimelineState> | undefined): TimelineState {
  const base = defaultTimeline();
  if (!raw || typeof raw !== 'object') return base;
  const scale: TimelineScale =
    raw.scale === 'month' || raw.scale === 'event' ? raw.scale : 'year';
  const scope: TimelineScope = raw.scope === 'undated' ? 'undated' : 'dated';
  const year =
    typeof raw.year === 'number' && Number.isInteger(raw.year) && raw.year >= 1900 && raw.year <= 2100
      ? raw.year
      : null;
  const month: number | 'year-only' | null =
    raw.month === 'year-only'
      ? 'year-only'
      : typeof raw.month === 'number' && Number.isInteger(raw.month) && raw.month >= 1 && raw.month <= 12
        ? raw.month
        : null;
  return {
    scale,
    scope,
    year,
    month,
    lifeStage: typeof raw.lifeStage === 'string' && raw.lifeStage ? raw.lifeStage : 'all',
    milestoneOnly: Boolean(raw.milestoneOnly),
    activeEventId: typeof raw.activeEventId === 'string' ? raw.activeEventId : '',
    scrollIndex: typeof raw.scrollIndex === 'number' && Number.isFinite(raw.scrollIndex) && raw.scrollIndex >= 0
      ? raw.scrollIndex
      : 0,
    dateFrom: typeof raw.dateFrom === 'string' ? raw.dateFrom : '',
    dateTo: typeof raw.dateTo === 'string' ? raw.dateTo : '',
    sort: raw.sort === 'oldest' ? 'oldest' : 'newest',
  };
}

function sanitizePlaces(raw: Partial<PlacesState> | undefined): PlacesState {
  const base = defaultPlaces();
  if (!raw || typeof raw !== 'object') return base;
  const scale: PlacesScale =
    raw.scale === 'region' || raw.scale === 'city' ? raw.scale : 'globe';
  const scope: PlacesScope = raw.scope === 'unlocated' ? 'unlocated' : 'located';
  const cameraLat =
    typeof raw.cameraLat === 'number' && Number.isFinite(raw.cameraLat) && raw.cameraLat >= -90 && raw.cameraLat <= 90
      ? raw.cameraLat
      : null;
  const cameraLng =
    typeof raw.cameraLng === 'number' && Number.isFinite(raw.cameraLng) && raw.cameraLng >= -180 && raw.cameraLng <= 180
      ? raw.cameraLng
      : null;
  const cameraDistance =
    typeof raw.cameraDistance === 'number' &&
    Number.isFinite(raw.cameraDistance) &&
    raw.cameraDistance >= 1.2 &&
    raw.cameraDistance <= 5.0
      ? raw.cameraDistance
      : null;
  return {
    scale,
    scope,
    selectedLocationId: typeof raw.selectedLocationId === 'string' ? raw.selectedLocationId : '',
    activeEventId: typeof raw.activeEventId === 'string' ? raw.activeEventId : '',
    cameraLat,
    cameraLng,
    cameraDistance,
    cardScrollLeft:
      typeof raw.cardScrollLeft === 'number' && Number.isFinite(raw.cardScrollLeft) && raw.cardScrollLeft >= 0
        ? raw.cardScrollLeft
        : 0,
    lightingMode: raw.lightingMode === 'daynight' ? 'daynight' : 'cinematic',
  };
}

function sanitizeMemories(raw: Partial<MemoriesVaultState> | undefined): MemoriesVaultState {
  const base = defaultMemories();
  if (!raw || typeof raw !== 'object') return base;
  const selectedSlug = typeof raw.selectedSlug === 'string' ? raw.selectedSlug.slice(0, 120) : '';
  const themeOverrides: Record<string, CinemaThemeId> = {};
  if (raw.themeOverrides && typeof raw.themeOverrides === 'object') {
    for (const [k, v] of Object.entries(raw.themeOverrides).slice(0, 64)) {
      if (
        typeof k === 'string' &&
        k.length > 0 &&
        k.length <= 120 &&
        (v === 'urban_light' || v === 'into_nature' || v === 'everyday_moments')
      ) {
        themeOverrides[k] = v;
      }
    }
  }
  const presetOverrides: Record<string, string> = {};
  if (raw.presetOverrides && typeof raw.presetOverrides === 'object') {
    for (const [k, v] of Object.entries(raw.presetOverrides).slice(0, 64)) {
      if (
        typeof k === 'string' &&
        k.length > 0 &&
        k.length <= 120 &&
        typeof v === 'string' &&
        v.length > 0 &&
        v.length <= 64
      ) {
        presetOverrides[k] = v;
      }
    }
  }
  return { selectedSlug, themeOverrides, presetOverrides };
}

function loadMemory(): NavigationMemory {
  const base = defaultMemory();
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<NavigationMemory>;
    return {
      from:
        parsed.from === 'home' ||
        parsed.from === 'explore' ||
        parsed.from === 'timeline' ||
        parsed.from === 'places' ||
        parsed.from === 'memories'
          ? parsed.from
          : 'direct',
      homeScrollY: typeof parsed.homeScrollY === 'number' ? parsed.homeScrollY : 0,
      homeSceneIndex: typeof parsed.homeSceneIndex === 'number' ? parsed.homeSceneIndex : 0,
      homeRailScrollLeft: typeof parsed.homeRailScrollLeft === 'number' ? parsed.homeRailScrollLeft : 0,
      homeActiveEventId: typeof parsed.homeActiveEventId === 'string' ? parsed.homeActiveEventId : '',
      explore: {
        mode: parsed.explore?.mode === 'archive' ? 'archive' : 'immersive',
        sublens:
          parsed.explore?.sublens === 'all' ||
          parsed.explore?.sublens === 'themes' ||
          parsed.explore?.sublens === 'spatial'
            ? parsed.explore.sublens
            : 'curated',
        density:
          parsed.explore?.density === 'spacious' || parsed.explore?.density === 'compact'
            ? parsed.explore.density
            : 'balanced',
        tag: typeof parsed.explore?.tag === 'string' && parsed.explore.tag ? parsed.explore.tag : 'all',
        warmth:
          parsed.explore?.warmth === 'warm' ||
          parsed.explore?.warmth === 'cool' ||
          parsed.explore?.warmth === 'neutral'
            ? parsed.explore.warmth
            : 'all',
        frame:
          parsed.explore?.frame === 'landscape' ||
          parsed.explore?.frame === 'portrait' ||
          parsed.explore?.frame === 'square' ||
          parsed.explore?.frame === 'panorama'
            ? parsed.explore.frame
            : 'all',
        activeAssetId:
          typeof parsed.explore?.activeAssetId === 'string' ? parsed.explore.activeAssetId : '',
        activeEventId: typeof parsed.explore?.activeEventId === 'string' ? parsed.explore.activeEventId : '',
        type: (parsed.explore?.type as ExploreState['type']) ?? 'all',
        year: typeof parsed.explore?.year === 'string' ? parsed.explore.year : 'all',
        place: typeof parsed.explore?.place === 'string' ? parsed.explore.place : 'all',
        sort:
          parsed.explore?.sort === 'oldest' || parsed.explore?.sort === 'most'
            ? parsed.explore.sort
            : 'newest',
        scrollY: typeof parsed.explore?.scrollY === 'number' ? parsed.explore.scrollY : 0,
        querySignature:
          typeof parsed.explore?.querySignature === 'string' ? parsed.explore.querySignature : '',
        loadedCount:
          typeof parsed.explore?.loadedCount === 'number' &&
          Number.isFinite(parsed.explore.loadedCount) &&
          parsed.explore.loadedCount >= 0
            ? Math.min(10000, Math.floor(parsed.explore.loadedCount))
            : 0,
        pendingRestore: Boolean(parsed.explore?.pendingRestore),
      },
      timeline: sanitizeTimeline(parsed.timeline),
      places: sanitizePlaces(parsed.places),
      memories: sanitizeMemories(parsed.memories),
      cinemaReturnPath:
        typeof parsed.cinemaReturnPath === 'string' && parsed.cinemaReturnPath.startsWith('/')
          ? parsed.cinemaReturnPath
          : '/memories',
      cinemaReturnFrom:
        parsed.cinemaReturnFrom === 'home' ||
        parsed.cinemaReturnFrom === 'explore' ||
        parsed.cinemaReturnFrom === 'timeline' ||
        parsed.cinemaReturnFrom === 'places' ||
        parsed.cinemaReturnFrom === 'memories'
          ? parsed.cinemaReturnFrom
          : 'memories',
    };
  } catch {
    return base;
  }
}

const navMemory: NavigationMemory = loadMemory();
let resetGeneration = 0;
let persistLocked = false;

function persist() {
  if (typeof window === 'undefined' || persistLocked) return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(navMemory));
  } catch {
    // Ignore private-mode storage quota errors gracefully
  }
}

export const navStore = {
  get: () => navMemory,
  getResetGeneration: () => resetGeneration,
  setFrom: (from: NavOrigin) => {
    navMemory.from = from;
    persist();
  },
  setHomeScroll: (y: number) => {
    navMemory.homeScrollY = y;
    persist();
  },
  setHomeScene: (i: number) => {
    navMemory.homeSceneIndex = i;
    persist();
  },
  patchHome: (patch: {
    scrollY?: number;
    sceneIndex?: number;
    railScrollLeft?: number;
    activeEventId?: string;
  }) => {
    if (patch.scrollY !== undefined) navMemory.homeScrollY = patch.scrollY;
    if (patch.sceneIndex !== undefined) navMemory.homeSceneIndex = patch.sceneIndex;
    if (patch.railScrollLeft !== undefined) navMemory.homeRailScrollLeft = patch.railScrollLeft;
    if (patch.activeEventId !== undefined) navMemory.homeActiveEventId = patch.activeEventId;
    persist();
  },
  patchExplore: (patch: Partial<ExploreState>) => {
    Object.assign(navMemory.explore, patch);
    persist();
  },
  patchTimeline: (patch: Partial<TimelineState>) => {
    Object.assign(navMemory.timeline, patch);
    persist();
  },
  patchPlaces: (patch: Partial<PlacesState>) => {
    Object.assign(navMemory.places, patch);
    persist();
  },
  patchMemories: (patch: Partial<MemoriesVaultState>) => {
    if (patch.selectedSlug !== undefined) navMemory.memories.selectedSlug = patch.selectedSlug;
    if (patch.themeOverrides !== undefined) {
      navMemory.memories.themeOverrides = { ...patch.themeOverrides };
    }
    if (patch.presetOverrides !== undefined) {
      navMemory.memories.presetOverrides = { ...patch.presetOverrides };
    }
    persist();
  },
  setCinemaReturn: (path: string, from: NavOrigin) => {
    navMemory.cinemaReturnPath = path.startsWith('/') ? path : '/memories';
    navMemory.cinemaReturnFrom = from;
    persist();
  },
  hydrateFromStorage: () => {
    const loaded = loadMemory();
    navMemory.from = loaded.from;
    navMemory.homeScrollY = loaded.homeScrollY;
    navMemory.homeSceneIndex = loaded.homeSceneIndex;
    navMemory.homeRailScrollLeft = loaded.homeRailScrollLeft;
    navMemory.homeActiveEventId = loaded.homeActiveEventId;
    Object.assign(navMemory.explore, loaded.explore);
    Object.assign(navMemory.timeline, loaded.timeline);
    Object.assign(navMemory.places, loaded.places);
    navMemory.memories = loaded.memories;
    navMemory.cinemaReturnPath = loaded.cinemaReturnPath;
    navMemory.cinemaReturnFrom = loaded.cinemaReturnFrom;
    return navMemory;
  },
  /** Clear persisted navigation state on logout so private event IDs/filters never leak across sessions. */
  resetPrivateState: (options?: { lockPersist?: boolean }) => {
    resetGeneration += 1;
    if (options?.lockPersist) {
      persistLocked = true;
    }
    const base = defaultMemory();
    navMemory.from = base.from;
    navMemory.homeScrollY = base.homeScrollY;
    navMemory.homeSceneIndex = base.homeSceneIndex;
    navMemory.homeRailScrollLeft = base.homeRailScrollLeft;
    navMemory.homeActiveEventId = base.homeActiveEventId;
    Object.assign(navMemory.explore, base.explore);
    Object.assign(navMemory.timeline, base.timeline);
    Object.assign(navMemory.places, base.places);
    navMemory.memories = base.memories;
    navMemory.cinemaReturnPath = base.cinemaReturnPath;
    navMemory.cinemaReturnFrom = base.cinemaReturnFrom;
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {}
    }
  },
  /** Re-enable sessionStorage persistence once a new authenticated or guest session is active. */
  unlockPersist: () => {
    persistLocked = false;
  },
};
