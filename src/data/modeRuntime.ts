/**
 * Default TypeScript/Vitest resolution entry for data mode runtime.
 * During Vite builds (`vite.config.ts`), this module is statically aliased to
 * `modeRuntime.api.ts` (when `VITE_DATA_MODE=api`) or `modeRuntime.sample.ts` (otherwise)
 * so API production bundles contain ZERO sample adapter or sample JSON code.
 */
export { archiveRepository, DATA_MODE, sampleSync } from './modeRuntime.sample';
export type { DataMode, SampleSyncHelpers } from './modeRuntime.types';
