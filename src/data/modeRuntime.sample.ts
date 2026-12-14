import type { ArchiveRepository } from '../../shared/types';
import {
  getSampleCinemaFilmSync,
  getSampleCinemaOverviewSync,
  getSampleDetailSync,
  getSampleFacetsSync,
  getSampleGalleryOverviewSync,
  getSampleInitialAuth,
  getSampleInitialHome,
  getSamplePlacesOverviewSync,
  getSampleTimelineOverviewSync,
  listSampleGalleryAssetsSync,
  listSamplePlaceMemoriesSync,
  listSampleTimelineEventsSync,
  querySampleMemoriesSync,
  SampleArchiveAdapter,
  searchSampleArchiveSync,
} from './adapters/sampleAdapter';
import type { DataMode, SampleSyncHelpers } from './modeRuntime.types';

/**
 * Compile-time Sample mode runtime (OPT-4A).
 */
export const DATA_MODE: DataMode = 'sample';

export const archiveRepository: ArchiveRepository = new SampleArchiveAdapter();

export const sampleSync: SampleSyncHelpers | null = {
  getInitialAuth: getSampleInitialAuth,
  getInitialHome: getSampleInitialHome,
  getFacets: getSampleFacetsSync,
  queryMemories: querySampleMemoriesSync,
  getDetail: getSampleDetailSync,
  getGalleryOverview: getSampleGalleryOverviewSync,
  listGalleryAssets: listSampleGalleryAssetsSync,
  getTimelineOverview: getSampleTimelineOverviewSync,
  listTimelineEvents: listSampleTimelineEventsSync,
  getPlacesOverview: getSamplePlacesOverviewSync,
  listPlaceMemories: listSamplePlaceMemoriesSync,
  getCinemaOverview: getSampleCinemaOverviewSync,
  getCinemaFilm: getSampleCinemaFilmSync,
  searchArchive: searchSampleArchiveSync,
};
