/**
 * Lightweight API error & palette-version event channel.
 * Kept separate from `apiAdapter.ts` so `queries.ts` never pulls Zod or API schemas
 * into the Public Edition (sample mode) main entry bundle.
 */

export class ArchiveApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ArchiveApiError';
    this.status = status;
    this.code = code;
  }
}

let lastObservedPaletteVersion: string | null = null;
const paletteVersionListeners = new Set<(version: string) => void>();

export function onPaletteVersionChanged(listener: (version: string) => void): () => void {
  paletteVersionListeners.add(listener);
  return () => {
    paletteVersionListeners.delete(listener);
  };
}

export function observePaletteVersionHeader(res: Response): void {
  const version = res.headers?.get?.('x-moments-palette-version');
  if (!version) return;
  if (lastObservedPaletteVersion !== null && lastObservedPaletteVersion !== version) {
    lastObservedPaletteVersion = version;
    for (const listener of paletteVersionListeners) {
      try {
        listener(version);
      } catch {
        // Ignore listener errors
      }
    }
    return;
  }
  lastObservedPaletteVersion = version;
}
