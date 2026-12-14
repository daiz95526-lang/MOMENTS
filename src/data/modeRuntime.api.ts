import type { ArchiveRepository } from '../../shared/types';
import { ApiArchiveAdapter } from './adapters/apiAdapter';
import type { DataMode, SampleSyncHelpers } from './modeRuntime.types';

/**
 * Compile-time API mode runtime (OPT-4A).
 * Strictly excludes SampleArchiveAdapter, sample JSON, events, and gazetteer from API production bundles.
 */
export const DATA_MODE: DataMode = 'api';

const API_BASE =
  typeof import.meta.env.VITE_API_BASE === 'string' ? import.meta.env.VITE_API_BASE : '';

export const archiveRepository: ArchiveRepository = new ApiArchiveAdapter(API_BASE);
export const sampleSync: SampleSyncHelpers | null = null;
