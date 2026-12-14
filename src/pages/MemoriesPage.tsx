import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Info,
  Music2,
  Play,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  CINEMA_THEME_LIST,
  CINEMA_THEMES,
  formatCinemaDuration,
} from '../../shared/cinema';
import { focalToCss, formatEventDateShort } from '../../shared/format';
import type { CinemaScreeningItemDTO, CinemaThemeId } from '../../shared/types';
import { ambientEngine } from '../ambient/ambientEngine';
import { applyAmbient } from '../components/AmbientBackdrop';
import { CinemaCurationDrawer } from '../components/cinema/CinemaCurationDrawer';
import { Photo, selectProgressiveVariants } from '../components/photo/Photo';
import { resolveResponsiveFocal, useIsCompactViewport } from '../components/photo/useResponsiveFocal';
import { useRenderQualitySnapshot } from '../quality/renderQuality';
import { warmImageUrl } from '../net/loadScheduler';
import { DATA_MODE } from '../data/archiveClient';
import { useAuthMe, useCinemaFilm, useCinemaOverview } from '../data/queries';
import { setShared } from '../motion/shared';
import { prefersReducedMotion } from '../motion/tokens';
import { navStore } from '../state/navStore';
import { ui } from '../state/ui';
import './MemoriesPage.css';

const THEME_ASPECT_LABEL: Record<CinemaThemeId, string> = {
  urban_light: '2.35 : 1 ANAMORPHIC',
  into_nature: 'FULL BLEED HORIZON',
  everyday_moments: 'MONOGRAPH MATTE',
};

export function MemoriesPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isCompact = useIsCompactViewport(768);
  const { photo: qualityPhoto } = useRenderQualitySnapshot();
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);
  const { data: authMe } = useAuthMe();
  const canCurate =
    DATA_MODE === 'api' && Boolean(authMe?.authenticated && authMe.role === 'owner');

  const { data: overview, isLoading, isError, refetch } = useCinemaOverview();
  const items = useMemo(() => overview?.items ?? [], [overview?.items]);

  const urlMemory = searchParams.get('memory') || '';
  const initialVaultState = useMemo(() => navStore.get().memories, []);
  const navResetGenRef = useRef<number>(navStore.getResetGeneration());
  const [selectedSlug, setSelectedSlug] = useState<string>(
    () => urlMemory || initialVaultState.selectedSlug,
  );

  useEffect(() => {
    if (urlMemory) setSelectedSlug(urlMemory);
  }, [urlMemory]);

  const [themeOverrides, setThemeOverrides] = useState<Record<string, CinemaThemeId>>(() => ({
    ...initialVaultState.themeOverrides,
  }));
  const [presetOverrides, setPresetOverrides] = useState<Record<string, string>>(() => ({
    ...initialVaultState.presetOverrides,
  }));
  const [curateSlug, setCurateSlug] = useState<string | null>(null);
  const [previewFrameIdx, setPreviewFrameIdx] = useState<number>(0);
  const [launching, setLaunching] = useState<boolean>(false);

  const stageImgRef = useRef<HTMLImageElement | null>(null);
  const shelfRef = useRef<HTMLDivElement | null>(null);
  const launchTimerRef = useRef<number | null>(null);
  const launchTokenRef = useRef<number>(0);

  const cancelLaunch = useCallback(() => {
    launchTokenRef.current += 1;
    if (launchTimerRef.current !== null) {
      window.clearTimeout(launchTimerRef.current);
      launchTimerRef.current = null;
    }
    setLaunching(false);
  }, []);

  useEffect(() => {
    return () => {
      launchTokenRef.current += 1;
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
    };
  }, []);

  // Persist ephemeral Vault film/style/preset pre-selection within the active session only.
  // Never writes to persistent Cinema DB config, and obeys `navStore.resetPrivateState` on logout.
  useEffect(() => {
    if (navResetGenRef.current !== navStore.getResetGeneration()) return;
    navStore.patchMemories({
      selectedSlug,
      themeOverrides,
      presetOverrides,
    });
  }, [selectedSlug, themeOverrides, presetOverrides]);

  const selectedItem: CinemaScreeningItemDTO | null = useMemo(() => {
    if (items.length === 0) return null;
    if (selectedSlug) {
      const found = items.find((it) => it.event.slug === selectedSlug || it.event.id === selectedSlug);
      if (found) return found;
    }
    return overview?.featured ?? items[0];
  }, [items, overview?.featured, selectedSlug]);

  const selectedIndex = useMemo(() => {
    if (!selectedItem) return 0;
    const idx = items.findIndex((it) => it.event.id === selectedItem.event.id);
    return idx >= 0 ? idx : 0;
  }, [items, selectedItem]);

  const featuredSlug = selectedItem ? selectedItem.event.slug || selectedItem.event.id : '';
  const curatePresetKey = curateSlug ? presetOverrides[curateSlug] : undefined;
  const { data: curateFilm } = useCinemaFilm(
    curateSlug ?? undefined,
    curatePresetKey,
    Boolean(curateSlug),
  );

  // Silent photographic preview cycle for currently selected reel
  const previewFrames = useMemo(() => {
    if (!selectedItem) return [];
    if (selectedItem.previewCovers && selectedItem.previewCovers.length > 0) {
      return selectedItem.previewCovers;
    }
    return selectedItem.event.cover ? [selectedItem.event.cover] : [];
  }, [selectedItem]);

  useEffect(() => {
    setPreviewFrameIdx(0);
    if (reducedMotion || previewFrames.length <= 1) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setPreviewFrameIdx((idx) => (idx + 1) % previewFrames.length);
      }
    }, 4600);
    return () => window.clearInterval(timer);
  }, [featuredSlug, previewFrames.length, reducedMotion]);

  const activeBackdropAsset = previewFrames[previewFrameIdx] ?? selectedItem?.event.cover ?? null;

  useEffect(() => {
    ui.setNavSection('memories');
    ambientEngine.setScene('memories-screening');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    applyAmbient(activeBackdropAsset ?? selectedItem?.event.cover ?? null, {
      layer: 'page-primary',
      label: selectedItem?.event.title ?? '回忆放映馆',
    });
  }, [activeBackdropAsset, selectedItem?.event.cover, selectedItem?.event.title]);

  const launchFilm = useCallback(
    (item: CinemaScreeningItemDTO) => {
      if (launching) return;
      const slug = item.event.slug || item.event.id;
      const presetKey = presetOverrides[slug] ?? item.activeConfig.presetKey;
      const chosenTheme = themeOverrides[slug];
      const params = new URLSearchParams();
      if (presetKey && presetKey !== 'default') params.set('preset', presetKey);
      if (chosenTheme && chosenTheme !== item.resolvedTheme) params.set('theme', chosenTheme);
      const qs = params.toString();

      if (stageImgRef.current && slug === featuredSlug) {
        const focal = resolveResponsiveFocal(
          item.event.coverFocal,
          item.event.coverMobileFocal,
          isCompact,
        );
        setShared(`cinema-stage-${slug}`, stageImgRef.current, 0, focalToCss(focal));
      }

      navStore.patchMemories({
        selectedSlug: slug,
        themeOverrides,
        presetOverrides,
      });
      navStore.setCinemaReturn('/memories', 'memories');
      const targetUrl = `/memories/play/${encodeURIComponent(slug)}${qs ? `?${qs}` : ''}`;

      if (reducedMotion) {
        navigate(targetUrl, {
          state: { from: 'memories', returnPath: '/memories', autoplay: true },
        });
        return;
      }

      // Brief, graceful house-lights dimming cue before entering the Theater.
      // Cancellable via Escape (or unmount) through generation token + timer cleanup.
      const launchToken = ++launchTokenRef.current;
      setLaunching(true);
      launchTimerRef.current = window.setTimeout(() => {
        launchTimerRef.current = null;
        if (launchTokenRef.current !== launchToken) return;
        setLaunching(false);
        navigate(targetUrl, {
          state: { from: 'memories', returnPath: '/memories', autoplay: true, ritualDimmed: true },
        });
      }, 220);
    },
    [featuredSlug, isCompact, launching, navigate, presetOverrides, reducedMotion, themeOverrides],
  );

  const openDetail = useCallback(
    (item: CinemaScreeningItemDTO) => {
      cancelLaunch();
      navStore.setFrom('memories');
      navigate(`/memory/${encodeURIComponent(item.event.slug || item.event.id)}`, {
        state: { from: 'memories' },
      });
    },
    [cancelLaunch, navigate],
  );

  const selectByOffset = useCallback(
    (delta: -1 | 1) => {
      if (items.length <= 1) return;
      const nextIdx = (selectedIndex + delta + items.length) % items.length;
      const next = items[nextIdx];
      if (!next) return;
      const slug = next.event.slug || next.event.id;
      setSelectedSlug(slug);
      const card = shelfRef.current?.querySelector(`[data-screening-slug="${slug}"]`);
      if (card instanceof HTMLElement) {
        card.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          inline: 'center',
          block: 'nearest',
        });
      }
    },
    [items, reducedMotion, selectedIndex],
  );

  useEffect(() => {
    if (curateSlug) return;
    const onKey = (e: KeyboardEvent) => {
      if (launching && e.key === 'Escape') {
        e.preventDefault();
        cancelLaunch();
        return;
      }
      if (launching) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectByOffset(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectByOffset(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelLaunch, curateSlug, launching, selectByOffset]);

  if (isLoading && !overview) {
    return (
      <div className="screening-room screening-room--state">
        <p className="screening-state__text">正在步入私人电影收藏馆…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="screening-room screening-room--state">
        <h1>放映馆暂时无法连接</h1>
        <p className="screening-state__text">请确认本地档案服务已启动后重试。</p>
        <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
          <RotateCcw size={14} />
          <span>重新连接</span>
        </button>
      </div>
    );
  }

  if (!selectedItem || items.length === 0) {
    return (
      <div className="screening-room screening-room--state">
        <Film size={28} strokeWidth={1.4} />
        <h1>尚无可放映的记忆影像</h1>
        <p className="screening-state__text">导入个人照片后，这里会为你编排专属的私人回忆影片。</p>
        <button type="button" className="btn btn--ghost" onClick={() => navigate('/explore')}>
          前往探索档案
        </button>
      </div>
    );
  }

  const activeTheme = themeOverrides[featuredSlug] ?? selectedItem.resolvedTheme;
  const activeThemeSpec = CINEMA_THEMES[activeTheme];
  const displayDurationMs =
    selectedItem.durationByTheme?.[activeTheme] ?? selectedItem.durationMs;

  const coverFocal = resolveResponsiveFocal(
    previewFrameIdx === 0
      ? selectedItem.event.coverFocal
      : activeBackdropAsset?.focal ?? selectedItem.event.coverFocal,
    previewFrameIdx === 0
      ? selectedItem.event.coverMobileFocal
      : activeBackdropAsset?.mobileFocal ?? selectedItem.event.coverMobileFocal,
    isCompact,
  );

  const dateLabel =
    selectedItem.event.date.precision === 'unknown'
      ? null
      : formatEventDateShort(selectedItem.event);
  const billingLine = [
    dateLabel,
    selectedItem.event.place?.name,
    formatCinemaDuration(displayDurationMs),
    `${selectedItem.event.mediaCount} 帧影像`,
  ]
    .filter(Boolean)
    .join(' · ');

  const reelCode = `REEL ${String(selectedIndex + 1).padStart(2, '0')}`;
  const scoreDisplay =
    activeTheme === selectedItem.resolvedTheme && selectedItem.resolvedTrackTitle
      ? selectedItem.resolvedTrackTitle
      : activeThemeSpec.soundtrackSlotTitle;

  return (
    <div
      className={`screening-room ${launching ? 'is-launching' : ''}`}
      data-testid="memories-screening-room"
      data-screening-theme={activeTheme}
    >
      {/* LAYER 0: LIVE STYLE-RESPONSIVE PHOTOGRAPHIC STAGE */}
      <div className="screening-backdrop" aria-hidden="true">
        {previewFrames.length > 0 ? (
          previewFrames.map((frame, idx) => {
            const isCurrent = idx === previewFrameIdx;
            const focal =
              idx === 0
                ? coverFocal
                : resolveResponsiveFocal(frame.focal, frame.mobileFocal, isCompact);
            if (!isCurrent) {
              return (
                <div
                  key={`${featuredSlug}-${frame.id}`}
                  className="screening-backdrop__img"
                  style={{
                    backgroundPosition: focalToCss(focal),
                    backgroundSize: 'cover',
                    backgroundImage: frame.lqip ? `url(${frame.lqip})` : undefined,
                  }}
                />
              );
            }
            return (
              <Photo
                key={`${featuredSlug}-${frame.id}`}
                ref={stageImgRef}
                media={frame}
                sizes="100vw"
                fidelity="hero"
                priority
                position={focalToCss(focal)}
                alt=""
                className={`screening-backdrop__img is-active ${
                  !reducedMotion ? 'is-breathing' : ''
                }`}
                onLoad={() => {
                  if (previewFrames.length > 1) {
                    const nextFrame = previewFrames[(idx + 1) % previewFrames.length];
                    if (nextFrame) {
                      const { previewSrc } = selectProgressiveVariants(
                        nextFrame,
                        qualityPhoto,
                        'hero',
                        '100vw',
                      );
                      warmImageUrl(previewSrc, 3);
                    }
                  }
                }}
              />
            );
          })
        ) : (
          <div className="screening-backdrop__empty" />
        )}
        <div className="screening-backdrop__scrim" />
      </div>

      {/* FOREGROUND: PRIVATE CINÉMATHÈQUE STAGE + CLEAN COLLECTOR POSTER VAULT */}
      <div className="screening-foreground">
        <div className="screening-stage-top">
          <section className="screening-hero" aria-label="当前聚焦回忆影片">
            <p className="screening-reel-stamp">
              <span className="screening-reel-stamp__dot" aria-hidden="true" />
              <span>
                {reelCode} · PRIVATE CINÉMATHÈQUE · {THEME_ASPECT_LABEL[activeTheme]}
              </span>
            </p>

            <h1 className="screening-hero__title">
              {selectedItem.activeConfig.titleOverride || selectedItem.event.title}
            </h1>

            {selectedItem.event.summary && (
              <p className="screening-hero__summary">{selectedItem.event.summary}</p>
            )}

            <div className="screening-hero__meta" data-testid="premiere-duration">
              <span>{billingLine}</span>
              <span className="screening-score-pill">
                <Music2 size={12} />
                <span>
                  {scoreDisplay} · {activeThemeSpec.targetBpmRange}
                </span>
              </span>
              {previewFrames.length > 1 && (
                <span className="screening-preview-dots" aria-hidden="true">
                  {previewFrames.map((f, i) => (
                    <span
                      key={f.id}
                      className={`screening-preview-dot ${i === previewFrameIdx ? 'is-active' : ''}`}
                    />
                  ))}
                </span>
              )}
            </div>

            <div className="screening-hero__actions">
              <button
                type="button"
                className="screening-play-cta"
                data-testid="premiere-play-btn"
                onClick={() => launchFilm(selectedItem)}
              >
                <Play size={16} fill="currentColor" strokeWidth={0} />
                <span>熄灯放映</span>
              </button>

              <button
                type="button"
                className="screening-circle-btn glass"
                aria-label="查看记忆详情"
                title="记忆详情"
                onClick={() => openDetail(selectedItem)}
              >
                <Info size={16} strokeWidth={1.85} />
              </button>

              {canCurate && (
                <button
                  type="button"
                  className="screening-circle-btn glass"
                  aria-label="策划此段回忆"
                  title="策划配置"
                  data-testid="premiere-curate-btn"
                  onClick={() => setCurateSlug(featuredSlug)}
                >
                  <SlidersHorizontal size={15} strokeWidth={1.85} />
                </button>
              )}

              {selectedItem.configs.length > 1 && (
                <div className="screening-hero__presets" role="group" aria-label="切换播放版本">
                  {selectedItem.configs.map((cfg) => {
                    const activeKey =
                      presetOverrides[featuredSlug] ?? selectedItem.activeConfig.presetKey;
                    return (
                      <button
                        key={cfg.presetKey}
                        type="button"
                        className={`screening-preset-link ${activeKey === cfg.presetKey ? 'is-active' : ''}`}
                        onClick={() =>
                          setPresetOverrides((prev) => ({ ...prev, [featuredSlug]: cfg.presetKey }))
                        }
                      >
                        {cfg.presetLabel}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* TACTILE STYLE IDENTITY CARDS (Live Framing + Mood Transformation) */}
          <aside className="screening-styles-panel" role="group" aria-label="切换放映电影风格">
            <span className="screening-styles-label">SCREENING STYLE · 切换即刻重塑画幅与氛围</span>
            {CINEMA_THEME_LIST.map((theme) => {
              const glyphCls =
                theme.id === 'urban_light'
                  ? 'screening-style-glyph screening-style-glyph--urban'
                  : theme.id === 'into_nature'
                    ? 'screening-style-glyph screening-style-glyph--nature'
                    : 'screening-style-glyph screening-style-glyph--everyday';
              return (
                <button
                  key={theme.id}
                  type="button"
                  className={`screening-style-card ${activeTheme === theme.id ? 'is-active' : ''}`}
                  style={{ '--style-accent': theme.accentHex } as React.CSSProperties}
                  aria-pressed={activeTheme === theme.id}
                  data-premiere-theme={theme.id}
                  onClick={() =>
                    setThemeOverrides((prev) => ({ ...prev, [featuredSlug]: theme.id }))
                  }
                >
                  <span className={glyphCls} aria-hidden="true" />
                  <span>
                    <span className="screening-style-card__title">{theme.nameZh}</span>
                    <span className="screening-style-card__sub">
                      {THEME_ASPECT_LABEL[theme.id]} · {theme.soundtrackSlotTitle}
                    </span>
                  </span>
                  <span className="screening-style-card__bpm">{theme.targetBpmRange}</span>
                </button>
              );
            })}
          </aside>
        </div>

        {/* CLEAN ARCHIVAL COLLECTOR POSTER VAULT */}
        <section className="screening-shelf-wrap" aria-label="私人电影收藏片单">
          <div className="screening-shelf__header">
            <span className="screening-shelf__label">
              ARCHIVE COLLECTION · {String(selectedIndex + 1).padStart(2, '0')} /{' '}
              {String(items.length).padStart(2, '0')}
            </span>
            {items.length > 1 && (
              <div className="screening-shelf__nav">
                <button
                  type="button"
                  className="screening-shelf__arrow"
                  aria-label="上一部影片"
                  onClick={() => selectByOffset(-1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="screening-shelf__arrow"
                  aria-label="下一部影片"
                  onClick={() => selectByOffset(1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>

          <div ref={shelfRef} className="screening-shelf" role="list">
            {items.map((item, idx) => {
              const slug = item.event.slug || item.event.id;
              const isFocused = slug === featuredSlug;
              const itemTheme = themeOverrides[slug] ?? item.resolvedTheme;
              const itemDurationMs = item.durationByTheme?.[itemTheme] ?? item.durationMs;
              const itemDate =
                item.event.date.precision === 'unknown' ? null : formatEventDateShort(item.event);
              const posterFocal = resolveResponsiveFocal(
                item.event.coverFocal,
                item.event.coverMobileFocal,
                isCompact,
              );

              return (
                <article
                  key={item.event.id}
                  role="listitem"
                  className={`cinema-poster ${isFocused ? 'is-focused' : ''}`}
                  data-screening-slug={slug}
                  onMouseEnter={() => {
                    if (slug !== featuredSlug) setSelectedSlug(slug);
                  }}
                >
                  <button
                    type="button"
                    className="cinema-poster__surface"
                    data-play-film={slug}
                    aria-label={`${isFocused ? '放映' : '预览'} ${item.activeConfig.titleOverride || item.event.title}`}
                    aria-current={isFocused ? 'true' : undefined}
                    onFocus={() => {
                      if (slug !== featuredSlug) setSelectedSlug(slug);
                    }}
                    onClick={() => {
                      if (isFocused) {
                        launchFilm(item);
                      } else {
                        setSelectedSlug(slug);
                      }
                    }}
                    onDoubleClick={() => launchFilm(item)}
                  >
                    <div className="cinema-poster__art">
                      {item.event.cover ? (
                        <Photo
                          media={item.event.cover}
                          sizes="(max-width: 768px) 46vw, 18vw"
                          position={focalToCss(posterFocal)}
                          className="cinema-poster__img"
                        />
                      ) : (
                        <div className="cinema-poster__empty" />
                      )}
                    </div>

                    <div className="cinema-poster__billing">
                      <span className="cinema-poster__reel">
                        REEL {String(idx + 1).padStart(2, '0')} · {CINEMA_THEMES[itemTheme].nameZh}
                      </span>
                      <h2 className="cinema-poster__title">
                        {item.activeConfig.titleOverride || item.event.title}
                      </h2>
                      <p className="cinema-poster__sub">
                        {[itemDate, item.event.place?.name, formatCinemaDuration(itemDurationMs)]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      </div>

      {canCurate && curateFilm && (
        <CinemaCurationDrawer
          open={Boolean(curateSlug)}
          onClose={() => setCurateSlug(null)}
          event={curateFilm.event}
          assets={curateFilm.assets}
          activeConfig={curateFilm.activeConfig}
          configs={curateFilm.configs}
          tracks={curateFilm.tracks}
          onPresetSelected={(key) => {
            if (curateSlug) {
              setPresetOverrides((prev) => ({ ...prev, [curateSlug]: key }));
            }
          }}
        />
      )}
    </div>
  );
}
