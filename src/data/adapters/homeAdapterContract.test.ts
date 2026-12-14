import { describe, expect, it } from 'vitest';
import { homePayloadSchema } from '../../../shared/schemas';
import { ApiArchiveAdapter } from './apiAdapter';
import { SampleArchiveAdapter } from './sampleAdapter';

describe('Phase 08.6-R1 — Production ApiArchiveAdapter & SampleArchiveAdapter Home Contract Parity', () => {
  it('preserves full non-empty lightTableAssets through ApiArchiveAdapter.getHomePayload() and matches SampleArchiveAdapter schema', async () => {
    const sampleHome = await new SampleArchiveAdapter().getHomePayload();
    expect(sampleHome.lightTableAssets.length).toBeGreaterThanOrEqual(7);
    expect(new Set(sampleHome.lightTableAssets.map((i) => i.eventId)).size).toBeGreaterThanOrEqual(5);

    const parsedSample = homePayloadSchema.parse(sampleHome);
    expect(Object.keys(parsedSample).sort()).toEqual(Object.keys(sampleHome).sort());

    const nativeFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify(sampleHome), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const apiHome = await new ApiArchiveAdapter('http://isolated-adapter.invalid').getHomePayload();
      expect(apiHome.lightTableAssets.length).toBe(sampleHome.lightTableAssets.length);
      expect(apiHome.lightTableAssets.map((i) => i.asset.id)).toEqual(
        sampleHome.lightTableAssets.map((i) => i.asset.id),
      );
      expect(Object.keys(apiHome).sort()).toEqual(Object.keys(sampleHome).sort());

      // Legitimate empty pool survives as `[]`
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ...sampleHome,
            scenes: [],
            recent: [],
            lightTableAssets: [],
            stats: { memoryCount: 0, assetCount: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;
      const emptyApiHome = await new ApiArchiveAdapter('http://isolated-adapter.invalid').getHomePayload();
      expect(emptyApiHome.lightTableAssets).toEqual([]);

      // Controlled negative check: server omitting `lightTableAssets` MUST reject in ApiArchiveAdapter
      const omitted = { ...sampleHome } as Record<string, unknown>;
      delete omitted.lightTableAssets;
      globalThis.fetch = (async () =>
        new Response(JSON.stringify(omitted), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await expect(
        new ApiArchiveAdapter('http://isolated-adapter.invalid').getHomePayload(),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = nativeFetch;
    }
  });
});
