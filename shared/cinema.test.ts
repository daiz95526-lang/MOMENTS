import { describe, expect, it } from 'vitest';
import { analyzeMonoPcmSamples } from './audioDsp';
import {
  BUILTIN_CINEMA_TRACKS,
  buildCinemaTimeline,
  CINEMA_THEMES,
  createDefaultCinemaConfig,
  findSceneIndexAtTime,
  formatCinemaDuration,
  LYRIA_SOUNDTRACK_SLOTS,
  resolveCinemaTrack,
  selectCinemaImageUrl,
} from './cinema';
import type { CinemaAudioTrackDTO, MediaAssetDTO, MemoryEventDTO } from './types';

function makeAsset(overrides: Partial<MediaAssetDTO> & { id: string }): MediaAssetDTO {
  const width = overrides.width ?? 1600;
  const height = overrides.height ?? 1067;
  const aspectRatio = overrides.aspectRatio ?? +(width / height).toFixed(4);
  return {
    eventId: 'ev-1',
    kind: 'photo',
    width,
    height,
    aspectRatio,
    frameClass: aspectRatio >= 2.1 ? 'panorama' : aspectRatio < 0.85 ? 'portrait' : 'landscape',
    variants: [
      {
        purpose: 'thumb',
        format: 'webp',
        w: 480,
        h: Math.round(480 / aspectRatio),
        src: `/m/${overrides.id}/480.webp`,
      },
      {
        purpose: 'preview',
        format: 'webp',
        w: 960,
        h: Math.round(960 / aspectRatio),
        src: `/m/${overrides.id}/960.webp`,
      },
      {
        purpose: 'display',
        format: 'webp',
        w: 1600,
        h: Math.round(1600 / aspectRatio),
        src: `/m/${overrides.id}/1600.webp`,
      },
      {
        purpose: 'viewer_hd',
        format: 'webp',
        w: 3840,
        h: Math.round(3840 / aspectRatio),
        src: `/m/${overrides.id}/3840.webp`,
      },
    ],
    thumb: `/m/${overrides.id}/480.webp`,
    ambientSrc: `/m/${overrides.id}/ambient.webp`,
    lqip: 'data:image/webp;base64,AAAA',
    ambient: [32, 42, 60],
    glow: [180, 150, 120],
    topLuma: 0.3,
    leftLuma: 0.3,
    focal: { x: 0.5, y: 0.5 },
    mobileFocal: null,
    takenAt: null,
    takenTzOffset: null,
    takenPrecision: 'unknown',
    place: null,
    caption: '',
    role: 'normal',
    visibility: 'private',
    source: 'archive',
    ...overrides,
  };
}

function makeEvent(overrides: Partial<MemoryEventDTO> = {}): MemoryEventDTO {
  return {
    id: 'ev-1',
    slug: 'ev-1',
    title: '山海之间',
    shortTitle: '山海',
    type: 'nature',
    date: { precision: 'day', start: '2026-07-16', end: '2026-07-18' },
    place: { id: 'loc-1', name: '海岸', region: '华南' },
    summary: '',
    tags: [],
    coverId: 'a1',
    cover: null,
    coverFocal: { x: 0.5, y: 0.5 },
    mediaCount: 5,
    mediaIds: ['a1', 'a2', 'a3', 'a4', 'a5'],
    featured: true,
    visibility: 'private',
    source: 'archive',
    ...overrides,
  };
}

describe('shared/cinema timeline compiler', () => {
  it('compiles all 4 acts (opening, journey, highlight, ending) with contiguous exact duration', () => {
    const assets = [
      makeAsset({ id: 'a1', width: 2400, height: 1600 }),
      makeAsset({ id: 'a2', width: 1200, height: 1800, frameClass: 'portrait', aspectRatio: 0.6667 }),
      makeAsset({ id: 'a3', width: 1200, height: 1800, frameClass: 'portrait', aspectRatio: 0.6667 }),
      makeAsset({ id: 'a4', width: 2400, height: 1600, role: 'highlight', caption: '金色时刻' }),
      makeAsset({ id: 'a5', width: 3200, height: 1200, frameClass: 'panorama', aspectRatio: 2.6667 }),
    ];
    const timeline = buildCinemaTimeline({ event: makeEvent(), assets });

    expect(timeline.scenes[0].act).toBe('opening');
    expect(timeline.scenes[timeline.scenes.length - 1].act).toBe('ending');
    expect(timeline.scenes.some((s) => s.act === 'journey')).toBe(true);
    expect(timeline.scenes.some((s) => s.act === 'highlight')).toBe(true);

    // Pair consecutive portrait photos into a diptych without cropping
    expect(timeline.scenes.some((s) => s.layout === 'diptych' && s.assets.length === 2)).toBe(true);
    // Panorama gets panoramic pan layout
    expect(timeline.scenes.some((s) => s.layout === 'panorama_pan')).toBe(true);
    // Owner-marked highlight is promoted to Highlight climax (Hero Shot)
    const highlightScene = timeline.scenes.find((s) => s.act === 'highlight');
    expect(highlightScene?.assets[0].id).toBe('a4');
    expect(highlightScene?.shotType).toBe('hero');

    // Contiguous timeline invariant & exact computed total duration
    let prevEnd = 0;
    for (const s of timeline.scenes) {
      expect(s.startMs).toBe(prevEnd);
      expect(s.endMs).toBe(s.startMs + s.durationMs);
      expect(s.durationMs).toBeGreaterThan(0);
      prevEnd = s.endMs;
    }
    expect(timeline.totalDurationMs).toBe(prevEnd);
    expect(timeline.beatSyncMode).toBe('preset_markers');
  });

  it('keeps single-photo and small events concise without duplicating filler photos', () => {
    const single = [makeAsset({ id: 'only-1', width: 1800, height: 1200 })];
    const t1 = buildCinemaTimeline({
      event: makeEvent({ mediaCount: 1, mediaIds: ['only-1'], coverId: 'only-1' }),
      assets: single,
    });
    expect(t1.totalDurationMs).toBeLessThan(20000);
    expect(t1.scenes[0].act).toBe('opening');
    expect(t1.scenes[t1.scenes.length - 1].act).toBe('ending');

    const five = Array.from({ length: 5 }, (_, i) => makeAsset({ id: `p-${i}`, width: 1800, height: 1200 }));
    const t5 = buildCinemaTimeline({
      event: makeEvent({ mediaCount: 5, mediaIds: five.map((a) => a.id), coverId: 'p-0' }),
      assets: five,
    });
    expect(t5.totalDurationMs).toBeGreaterThan(t1.totalDurationMs);
  });

  it('never fabricates dates when event date precision is unknown', () => {
    const assets = [makeAsset({ id: 'a1' }), makeAsset({ id: 'a2' })];
    const timeline = buildCinemaTimeline({
      event: makeEvent({ date: { precision: 'unknown' }, place: null }),
      assets,
    });
    expect(timeline.scenes[0].eyebrow).toBeUndefined();
    expect(timeline.scenes[timeline.scenes.length - 1].eyebrow).toBeUndefined();
  });

  it('preserves portrait photos in full frame instead of forcing landscape crop', () => {
    const assets = [
      makeAsset({ id: 'a1', width: 1600, height: 1067 }),
      makeAsset({ id: 'p1', width: 1000, height: 1500, frameClass: 'portrait', aspectRatio: 0.6667 }),
      makeAsset({ id: 'a2', width: 1600, height: 1067 }),
    ];
    const timeline = buildCinemaTimeline({ event: makeEvent(), assets });
    const portraitScene = timeline.scenes.find((s) => s.assets.some((a) => a.id === 'p1'));
    expect(portraitScene?.layout).toBe('portrait_framed');
  });

  it('respects silent mode, custom chapters, theme presets, and pace multipliers', () => {
    const assets = [
      makeAsset({ id: 'a1' }),
      makeAsset({ id: 'a2' }),
      makeAsset({ id: 'a3' }),
      makeAsset({ id: 'a4' }),
    ];
    const baseCfg = createDefaultCinemaConfig(makeEvent({ type: 'city' }));
    expect(baseCfg.theme).toBe('urban_light');

    const silentSlow = buildCinemaTimeline({
      event: makeEvent(),
      assets,
      config: {
        ...baseCfg,
        theme: 'into_nature',
        pace: 'gentle',
        musicTrackId: 'none',
        titleOverride: '定制标题',
        openingText: '开场寄语',
        endingText: '再会',
        chapters: [{ id: 'c1', title: '第一章 · 出发', startAssetId: 'a2' }],
      },
    });

    const fastUrban = buildCinemaTimeline({
      event: makeEvent(),
      assets,
      config: {
        ...baseCfg,
        theme: 'urban_light',
        pace: 'rhythmic',
        musicTrackId: null,
      },
    });

    expect(silentSlow.track).toBeNull();
    expect(silentSlow.beatSyncMode).toBe('timed');
    expect(silentSlow.filmTitle).toBe('定制标题');
    expect(silentSlow.scenes[0].subtitle).toBe('开场寄语');
    expect(silentSlow.scenes[silentSlow.scenes.length - 1].subtitle).toBe('再会');
    expect(silentSlow.chapters).toHaveLength(1);
    expect(silentSlow.chapters[0].title).toBe('第一章 · 出发');
    expect(silentSlow.totalDurationMs).toBeGreaterThan(fastUrban.totalDurationMs);
    expect(fastUrban.track?.id).toBe(CINEMA_THEMES.urban_light.defaultTrackId);
    expect(BUILTIN_CINEMA_TRACKS).toHaveLength(3);
  });

  it('selects derived display/preview variants and never original or viewer_hd during playback', () => {
    const asset = makeAsset({ id: 'a1' });
    expect(selectCinemaImageUrl(asset, false)).toBe('/m/a1/1600.webp');
    expect(selectCinemaImageUrl(asset, true)).toBe('/m/a1/960.webp');
  });

  it('maps timestamps accurately to scenes and formats durations cleanly', () => {
    const assets = [makeAsset({ id: 'a1' }), makeAsset({ id: 'a2' }), makeAsset({ id: 'a3' })];
    const tl = buildCinemaTimeline({ event: makeEvent(), assets });
    expect(findSceneIndexAtTime(tl.scenes, 0)).toBe(0);
    expect(findSceneIndexAtTime(tl.scenes, tl.scenes[1].startMs + 50)).toBe(1);
    expect(findSceneIndexAtTime(tl.scenes, tl.totalDurationMs + 1000)).toBe(tl.scenes.length - 1);
    expect(formatCinemaDuration(0)).toBe('0:00');
    expect(formatCinemaDuration(45000)).toBe('0:45');
    expect(formatCinemaDuration(75400)).toBe('1:15');
  });

  it('produces genuinely distinct shot languages, layouts, transitions & pacing across all 3 cinema styles', () => {
    const assets = Array.from({ length: 6 }, (_, i) =>
      makeAsset({ id: `s-${i}`, width: 1800, height: 1200, role: i === 5 ? 'highlight' : 'normal' }),
    );
    const ev = makeEvent({ mediaCount: 6, mediaIds: assets.map((a) => a.id), coverId: 's-0' });
    const base = createDefaultCinemaConfig(ev);

    const urban = buildCinemaTimeline({ event: ev, assets, config: { ...base, theme: 'urban_light' } });
    const nature = buildCinemaTimeline({ event: ev, assets, config: { ...base, theme: 'into_nature' } });
    const daily = buildCinemaTimeline({ event: ev, assets, config: { ...base, theme: 'everyday_moments' } });

    // Urban Light uses detail shots + crisp cuts + fastest rhythm
    expect(urban.scenes.some((s) => s.shotType === 'detail' && s.layout === 'detail_focus')).toBe(true);
    expect(urban.scenes.some((s) => s.transitionStyle === 'cut')).toBe(true);

    // Into Nature uses long breathing takes + dissolves + pull-back reveal, zero detail cuts
    expect(nature.scenes.some((s) => s.shotType === 'detail')).toBe(false);
    expect(nature.scenes.some((s) => s.transitionStyle === 'dissolve')).toBe(true);
    expect(nature.scenes[0].motions[0].style).toBe('pull_reveal');
    expect(nature.totalDurationMs).toBeGreaterThan(urban.totalDurationMs * 1.4);

    // Everyday Moments uses asymmetric art-book editorial spreads
    expect(daily.scenes.some((s) => s.layout === 'editorial_spread' && s.assets.length === 2)).toBe(true);
  });

  it('prioritizes owner-bound Lyria theme soundtrack over built-in CC0 fallback and runs real beat DSP', () => {
    expect(LYRIA_SOUNDTRACK_SLOTS.urban_light.slotTitle).toBe('City Lights');
    expect(LYRIA_SOUNDTRACK_SLOTS.into_nature.slotTitle).toBe('Beyond the Mountains');
    expect(LYRIA_SOUNDTRACK_SLOTS.everyday_moments.slotTitle).toBe('The Days We Keep');

    const boundLyria: CinemaAudioTrackDTO = {
      id: 'lyria-city-1',
      title: 'City Lights',
      artist: 'Lyria',
      source: 'custom',
      boundTheme: 'urban_light',
      src: '/media/audio/lyria-city-1',
      durationMs: 90000,
      bpm: 110,
      beatMarkersMs: Array.from({ length: 80 }, (_, i) => Math.round((i * 60000) / 110)),
      accentMarkersMs: Array.from({ length: 20 }, (_, i) => Math.round((i * 4 * 60000) / 110)),
      energyPeaksMs: [48000, 66000],
      analyzed: true,
    };

    const resolved = resolveCinemaTrack(
      { theme: 'urban_light', musicTrackId: null },
      [boundLyria, ...BUILTIN_CINEMA_TRACKS],
    );
    expect(resolved?.id).toBe('lyria-city-1');

    // Verify real PCM onset DSP detects pulses on a rhythmic 100 BPM synthetic signal (0.6s period)
    const sr = 8000;
    const durSec = 8;
    const pcm = new Float32Array(sr * durSec);
    for (let beat = 0; beat < 13; beat++) {
      const start = Math.floor(beat * 0.6 * sr);
      for (let k = 0; k < 600 && start + k < pcm.length; k++) {
        pcm[start + k] = Math.sin((2 * Math.PI * 140 * k) / sr) * Math.exp(-k / 160);
      }
    }
    const analysis = analyzeMonoPcmSamples(pcm, sr);
    expect(analysis).not.toBeNull();
    expect(analysis!.bpm).toBeGreaterThanOrEqual(92);
    expect(analysis!.bpm).toBeLessThanOrEqual(108);
    expect(analysis!.beatMarkersMs.length).toBeGreaterThanOrEqual(10);
  });
});
