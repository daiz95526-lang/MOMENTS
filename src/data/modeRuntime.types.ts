import type {
  ArchiveRepository,
  AuthMeDTO,
  CinemaFilmDTO,
  CinemaOverviewDTO,
  GalleryAssetItemDTO,
  GalleryAssetsQuery,
  GalleryOverviewDTO,
  GlobalSearchResultDTO,
  HomePayloadDTO,
  MemoryDetailDTO,
  MemoryEventDTO,
  MemoryFacetsDTO,
  MemoryQuery,
  PaginatedResult,
  PlacesOverviewDTO,
  TimelineEventsQuery,
  TimelineOverviewDTO,
  TimelineOverviewQuery,
} from '../../shared/types';

export type DataMode = 'sample' | 'api';

export interface SampleSyncHelpers {
  getInitialAuth: () => AuthMeDTO;
  getInitialHome: () => HomePayloadDTO;
  getFacets: () => MemoryFacetsDTO;
  queryMemories: (query: MemoryQuery) => PaginatedResult<MemoryEventDTO>;
  getDetail: (idOrSlug: string) => MemoryDetailDTO | null;
  getGalleryOverview: () => GalleryOverviewDTO;
  listGalleryAssets: (query: GalleryAssetsQuery) => PaginatedResult<GalleryAssetItemDTO>;
  getTimelineOverview: (query: TimelineOverviewQuery) => TimelineOverviewDTO;
  listTimelineEvents: (query: TimelineEventsQuery) => PaginatedResult<MemoryEventDTO>;
  getPlacesOverview: () => PlacesOverviewDTO;
  listPlaceMemories: (locationId: string) => PaginatedResult<MemoryEventDTO>;
  getCinemaOverview: () => CinemaOverviewDTO;
  getCinemaFilm: (idOrSlug: string, presetKey?: string) => CinemaFilmDTO | null;
  searchArchive: (q: string, limit: number) => GlobalSearchResultDTO;
}

export interface DataModeRuntime {
  DATA_MODE: DataMode;
  archiveRepository: ArchiveRepository;
  sampleSync: SampleSyncHelpers | null;
}
