import { describe, expect, it, vi } from 'vitest';
import { SampleArchiveAdapter } from './sampleAdapter';
import { ApiArchiveAdapter, ArchiveApiError } from './apiAdapter';

describe('ArchiveRepository adapters', () => {
  it('SampleArchiveAdapter exposes explicit variant purposes and cover focal points without hardcoding original.jpg', async () => {
    const adapter = new SampleArchiveAdapter();
    const home = await adapter.getHomePayload();
    expect(home.scenes.length).toBeGreaterThanOrEqual(3);
    expect(home.recent.length).toBeGreaterThanOrEqual(7);
    expect(home.site.avatarUrl).toBeTruthy();

    const detail = await adapter.getMemoryDetail(home.scenes[0].id);
    expect(detail).not.toBeNull();
    expect(detail!.assets.length).toBeGreaterThan(0);
    for (const asset of detail!.assets) {
      expect(asset.takenAt).toBeNull();
      expect(asset.takenPrecision).toBe('unknown');
      expect(asset.variants.every((v) => v.purpose !== 'original')).toBe(true);
    }
  });

  it('ApiArchiveAdapter rejects 401 responses with ArchiveApiError and never falls back to sample data', async () => {
    const mockFetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: '当前为私人记忆空间，请先登录后访问。' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    vi.stubGlobal('fetch', mockFetch);
    try {
      const adapter = new ApiArchiveAdapter('http://127.0.0.1:3001');
      await expect(adapter.getHomePayload()).rejects.toBeInstanceOf(ArchiveApiError);
      await expect(adapter.listMemories({})).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
