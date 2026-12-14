import { describe, expect, it } from 'vitest';
import type { GalleryAssetItemDTO, GalleryDensity } from '../../../shared/types';
import { computeJustifiedRows, resolveTrueAspectRatio } from './justifiedLayout';

function makeItem(id: string, width: number, height: number): GalleryAssetItemDTO {
  return {
    asset: {
      id,
      eventId: 'evt-1',
      kind: 'photo',
      caption: `Photo ${id}`,
      width,
      height,
      aspectRatio: width / height,
      frameClass: width / height >= 2.1 ? 'panorama' : width / height < 0.5 ? 'ultra_tall' : 'landscape',
      variants: [],
      lqip: '',
      thumb: '',
      ambientSrc: '',
      ambient: [100, 100, 100],
      glow: [140, 140, 140],
      leftLuma: 0.3,
      topLuma: 0.3,
      focal: { x: 0.5, y: 0.5 },
      takenAt: null,
      takenPrecision: 'unknown',
      visibility: 'private',
      source: 'sample',
      tags: [],
    },
    warmth: 'neutral',
    primaryMemory: null,
    linkedMemories: [],
  };
}

describe('justifiedLayout (IA0851-01 zero-crop)', () => {
  const mixedSet: GalleryAssetItemDTO[] = [
    makeItem('land-1', 640, 360),
    makeItem('port-1', 360, 640),
    makeItem('sq-1', 460, 460),
    makeItem('pano-4x1', 920, 230),
    makeItem('tall-1x3', 240, 720),
    makeItem('land-2', 620, 420),
    makeItem('pano-5x1', 1000, 200),
    makeItem('tall-1x3-b', 240, 720),
    makeItem('sq-2', 500, 500),
    makeItem('land-3', 800, 533),
  ];

  it('preserves exact aspect ratios for extreme panoramas and ultra-tall portraits', () => {
    expect(resolveTrueAspectRatio({ width: 920, height: 230, aspectRatio: 4 })).toBeCloseTo(4, 5);
    expect(resolveTrueAspectRatio({ width: 240, height: 720, aspectRatio: 0.3333 })).toBeCloseTo(
      1 / 3,
      5,
    );
  });

  for (const viewport of [
    { name: 'desktop-1320', width: 1320, isMobile: false },
    { name: 'tablet-768', width: 720, isMobile: false },
    { name: 'mobile-390', width: 358, isMobile: true },
  ]) {
    for (const density of ['spacious', 'balanced', 'compact'] as GalleryDensity[]) {
      it(`keeps <= 0.1% aspect ratio error and zero overflow on ${viewport.name} (${density})`, () => {
        const layout = computeJustifiedRows(mixedSet, viewport.width, density, viewport.isMobile);
        expect(layout.rows.length).toBeGreaterThan(0);

        let count = 0;
        for (const row of layout.rows) {
          let rowWidth = layout.gap * Math.max(0, row.boxes.length - 1);
          for (const box of row.boxes) {
            count++;
            rowWidth += box.width;
            const naturalAr = box.item.asset.width / box.item.asset.height;
            const renderedAr = box.width / box.height;
            const relErr = Math.abs(renderedAr / naturalAr - 1);
            expect(relErr).toBeLessThan(0.001);
          }
          expect(rowWidth).toBeLessThanOrEqual(viewport.width + 0.5);
        }
        expect(count).toBe(mixedSet.length);
        expect(layout.assetAnchors.size).toBe(mixedSet.length);
      });
    }
  }

  it('preserves strict density hierarchy: spacious > balanced > compact height', () => {
    const denseSet = Array.from({ length: 31 }, (_, i) => mixedSet[i % mixedSet.length]).map(
      (it, idx) => ({ ...it, asset: { ...it.asset, id: `p-${idx}` } }),
    );
    const sp = computeJustifiedRows(denseSet, 1320, 'spacious', false);
    const ba = computeJustifiedRows(denseSet, 1320, 'balanced', false);
    const co = computeJustifiedRows(denseSet, 1320, 'compact', false);

    expect(sp.totalHeight).toBeGreaterThan(ba.totalHeight);
    expect(ba.totalHeight).toBeGreaterThan(co.totalHeight);
  });
});
