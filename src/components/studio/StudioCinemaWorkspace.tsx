import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Film,
  GripVertical,
  Image as ImageIcon,
  Music2,
  Play,
  Plus,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import {
  buildCinemaTimeline,
  CINEMA_PACE_META,
  CINEMA_THEME_LIST,
  CINEMA_THEMES,
  formatCinemaDuration,
} from '../../../shared/cinema';
import { formatEventDateShort } from '../../../shared/format';
import { useCinemaFilm, useCinemaOverview, useSaveCinemaConfig } from '../../data/queries';
import { useResetCinemaAuto, useUpdateStudioMemory } from '../../data/studioClient';
import { navStore } from '../../state/navStore';
import type {
  CinemaChapterDTO,
  CinemaConfigDTO,
  CinemaPace,
  CinemaThemeId,
} from '../../../shared/types';

interface StudioCinemaWorkspaceProps {
  onJumpToAudioLibrary: () => void;
  onNotify: (msg: string) => void;
}

export function StudioCinemaWorkspace({
  onJumpToAudioLibrary,
  onNotify,
}: StudioCinemaWorkspaceProps) {
  const navigate = useNavigate();
  const { data: overview, isLoading } = useCinemaOverview(true);
  const items = useMemo(() => overview?.items ?? [], [overview?.items]);

  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const activeItem =
    items.find((it) => it.event.slug === selectedSlug) ?? items[0] ?? null;
  const activeSlug = activeItem?.event.slug ?? '';

  const { data: film, isLoading: filmLoading } = useCinemaFilm(
    activeSlug || undefined,
    undefined,
    Boolean(activeSlug),
  );

  const saveConfig = useSaveCinemaConfig();
  const resetAuto = useResetCinemaAuto();
  const updateMemory = useUpdateStudioMemory();

  const [titleOverride, setTitleOverride] = useState('');
  const [openingText, setOpeningText] = useState('');
  const [endingText, setEndingText] = useState('');
  const [theme, setTheme] = useState<CinemaThemeId>('everyday_moments');
  const [pace, setPace] = useState<CinemaPace>('balanced');
  const [musicTrackId, setMusicTrackId] = useState('');
  const [chapters, setChapters] = useState<CinemaChapterDTO[]>([]);
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [includedIds, setIncludedIds] = useState<string[]>([]);
  const [highlightIds, setHighlightIds] = useState<string[]>([]);
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [newChapterAssetId, setNewChapterAssetId] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);

  useEffect(() => {
    if (!film) return;
    const cfg = film.activeConfig;
    const allIds = film.assets.map((a) => a.id);
    setTitleOverride(cfg.titleOverride ?? '');
    setOpeningText(cfg.openingText ?? '');
    setEndingText(cfg.endingText ?? '');
    setTheme(cfg.theme);
    setPace(cfg.pace);
    setMusicTrackId(cfg.musicTrackId ?? '');
    setChapters(cfg.chapters);

    if (cfg.assetOrder && cfg.assetOrder.length > 0) {
      const validIncluded = cfg.assetOrder.filter((id) => allIds.includes(id));
      const omitted = allIds.filter((id) => !validIncluded.includes(id));
      setOrderedIds([...validIncluded, ...omitted]);
      setIncludedIds(validIncluded.length > 0 ? validIncluded : allIds);
    } else {
      setOrderedIds(allIds);
      setIncludedIds(allIds);
    }

    if (cfg.highlightIds && cfg.highlightIds.length > 0) {
      setHighlightIds(cfg.highlightIds.filter((id) => allIds.includes(id)));
    } else {
      setHighlightIds(
        film.assets.filter((a) => a.role === 'highlight' || a.role === 'hero').map((a) => a.id),
      );
    }
    setNewChapterAssetId(allIds[1] ?? allIds[0] ?? '');
  }, [film]);

  const assetMap = useMemo(
    () => new Map((film?.assets ?? []).map((a) => [a.id, a])),
    [film?.assets],
  );

  const activeOrderedIncluded = useMemo(
    () => orderedIds.filter((id) => includedIds.includes(id)),
    [orderedIds, includedIds],
  );

  const previewConfig: CinemaConfigDTO | null = useMemo(() => {
    if (!film) return null;
    return {
      presetKey: film.activeConfig.presetKey || 'default',
      presetLabel: film.activeConfig.presetLabel || '默认影片',
      titleOverride: titleOverride.trim() || null,
      openingText: openingText.trim() || null,
      endingText: endingText.trim() || null,
      theme,
      pace,
      musicTrackId: musicTrackId || null,
      chapters,
      assetOrder: activeOrderedIncluded.length > 0 ? activeOrderedIncluded : null,
      highlightIds: highlightIds.length > 0 ? highlightIds : null,
      isDefault: true,
    };
  }, [
    film,
    titleOverride,
    openingText,
    endingText,
    theme,
    pace,
    musicTrackId,
    chapters,
    activeOrderedIncluded,
    highlightIds,
  ]);

  const previewTimeline = useMemo(() => {
    if (!film || !previewConfig) return null;
    return buildCinemaTimeline({
      event: film.event,
      assets: film.assets,
      config: previewConfig,
      availableTracks: film.tracks,
    });
  }, [film, previewConfig]);

  const moveOrdered = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= orderedIds.length || fromIdx === toIdx) return;
    const next = [...orderedIds];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setOrderedIds(next);
  };

  const handleSave = async () => {
    if (!film) return;
    if (activeOrderedIncluded.length === 0) {
      onNotify('请至少保留 1 张参与影片的照片');
      return;
    }
    try {
      await saveConfig.mutateAsync({
        idOrSlug: film.event.slug,
        input: {
          presetKey: film.activeConfig.presetKey || 'default',
          presetLabel: film.activeConfig.presetLabel || '默认影片',
          titleOverride: titleOverride.trim() || null,
          openingText: openingText.trim() || null,
          endingText: endingText.trim() || null,
          theme,
          pace,
          musicTrackId: musicTrackId || null,
          chapters,
          assetOrder: activeOrderedIncluded,
          highlightIds: highlightIds.length > 0 ? highlightIds : null,
          makeDefault: true,
        },
      });
      onNotify(`已保存「${titleOverride.trim() || film.event.title}」回忆影片配置`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存影片配置失败');
    }
  };

  const handleResetAuto = async () => {
    if (!film) return;
    try {
      await resetAuto.mutateAsync(film.event.slug);
      onNotify('已恢复系统自动编排（所有照片完整保留）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复自动编排失败');
    }
  };

  const handleLaunchPreview = () => {
    if (!film) return;
    navStore.setCinemaReturn('/studio/cinema', 'memories');
    navigate(`/memories/play/${encodeURIComponent(film.event.slug)}`, {
      state: { from: 'memories', returnPath: '/studio/cinema', autoplay: false },
    });
  };

  const customTracks = (film?.tracks ?? []).filter((t) => t.source === 'custom');
  const builtinTracks = (film?.tracks ?? []).filter((t) => t.source === 'builtin');
  const busy = saveConfig.isPending || resetAuto.isPending || updateMemory.isPending;

  return (
    <div className="st-mem-layout">
      {/* Left: All Memory Films List */}
      <div className="st-mem-list">
        <div className="st-mem-list__head">
          <span>共 {items.length} 部记忆影片</span>
          <span className="st-muted">
            手动 {items.filter((i) => i.hasCustomConfig).length} · 自动{' '}
            {items.filter((i) => !i.hasCustomConfig).length}
          </span>
        </div>

        {isLoading ? (
          <div className="st-empty-state">正在加载回忆影片…</div>
        ) : items.length === 0 ? (
          <div className="st-empty-state">
            <Film size={24} className="st-muted" />
            <p>尚无包含照片的记忆事件可生成影片。</p>
          </div>
        ) : (
          <div className="st-mem-cards">
            {items.map((item) => {
              const active = item.event.slug === activeSlug;
              return (
                <button
                  key={item.event.id}
                  type="button"
                  className={`st-mem-card ${active ? 'is-active' : ''}`}
                  data-testid={`studio-cinema-item-${item.event.slug}`}
                  onClick={() => setSelectedSlug(item.event.slug)}
                >
                  <div className="st-mem-card__thumb">
                    {item.event.cover ? <img src={item.event.cover.thumb} alt="" loading="lazy" /> : null}
                  </div>
                  <div className="st-mem-card__body">
                    <div className="st-mem-card__title-row">
                      <span className="st-mem-card__title">
                        {item.activeConfig.titleOverride || item.event.title}
                      </span>
                    </div>
                    <div className="st-mem-card__meta">
                      <span
                        className={`st-status-pill ${item.hasCustomConfig ? 'is-imported' : ''}`}
                        style={{ padding: '1px 6px', fontSize: '0.67rem' }}
                      >
                        {item.hasCustomConfig ? '手动策展' : '自动编排'}
                      </span>
                      <span>{CINEMA_THEMES[item.resolvedTheme].nameZh}</span>
                    </div>
                    <div className="st-mem-card__sub">
                      {formatCinemaDuration(item.durationMs)} · {item.event.mediaCount} 张 ·{' '}
                      {formatEventDateShort(item.event)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Cinema Film Curation Editor */}
      <div className="st-mem-stage">
        {!film || filmLoading || !previewTimeline ? (
          <div className="st-empty-state">正在加载影片编排详情…</div>
        ) : (
          <>
            <div className="st-mem-stage__header">
              <div>
                <div className="st-mem-stage__eyebrow">
                  <span
                    className={`st-status-pill ${film.activeConfig.isCustom ? 'is-imported' : ''}`}
                  >
                    {film.activeConfig.isCustom ? '用户手动配置' : '系统自动编排'}
                  </span>
                  <span>预计时长 {formatCinemaDuration(previewTimeline.totalDurationMs)}</span>
                  <span>·</span>
                  <span>{previewTimeline.scenes.length} 幕镜头</span>
                  <span>·</span>
                  <span>
                    参与照片 {activeOrderedIncluded.length} / {film.assets.length} 张
                  </span>
                </div>
                <h2 className="st-mem-stage__title">
                  {titleOverride.trim() || film.event.title}
                </h2>
                <p className="st-muted">
                  当前配乐：{previewTimeline.track ? previewTimeline.track.title : '无声放映'}
                </p>
              </div>

              <div className="st-mem-stage__actions">
                <button
                  type="button"
                  className="st-btn st-btn--ghost st-btn--sm"
                  data-testid="studio-cinema-play-preview"
                  onClick={handleLaunchPreview}
                >
                  <Play size={14} />
                  <span>预览实际播放</span>
                </button>
                <button
                  type="button"
                  className="st-btn st-btn--ghost st-btn--sm"
                  disabled={busy || !film.activeConfig.isCustom}
                  data-testid="studio-cinema-reset-auto"
                  onClick={handleResetAuto}
                >
                  <RotateCcw size={14} />
                  <span>恢复自动编排</span>
                </button>
                <button
                  type="button"
                  className="st-btn st-btn--primary st-btn--sm"
                  disabled={busy}
                  data-testid="studio-cinema-save"
                  onClick={handleSave}
                >
                  <Check size={14} />
                  <span>{saveConfig.isPending ? '保存中…' : '保存影片配置'}</span>
                </button>
              </div>
            </div>

            <div className="st-cinema-grid">
              <section className="st-panel">
                <div className="st-panel__head">
                  <h3>风格、节奏与配乐</h3>
                </div>

                <div className="st-cinema-themes">
                  {CINEMA_THEME_LIST.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`st-cinema-theme-card ${theme === t.id ? 'is-active' : ''}`}
                      data-testid={`studio-cinema-theme-${t.id}`}
                      onClick={() => setTheme(t.id)}
                    >
                      <div className="st-cinema-theme-card__top">
                        <strong>{t.nameZh}</strong>
                        <span className="st-muted">{t.nameEn}</span>
                      </div>
                      <p>{t.tagline}</p>
                    </button>
                  ))}
                </div>

                <div className="st-row-2">
                  <div className="st-field">
                    <span>叙事节奏</span>
                    <div className="st-seg">
                      {(Object.keys(CINEMA_PACE_META) as CinemaPace[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`st-seg__btn ${pace === p ? 'is-active' : ''}`}
                          onClick={() => setPace(p)}
                        >
                          {CINEMA_PACE_META[p].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="st-field">
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>背景配乐</span>
                      <button
                        type="button"
                        className="st-link-inline"
                        onClick={onJumpToAudioLibrary}
                      >
                        <Music2 size={11} /> 管理音乐库
                      </button>
                    </span>
                    <select
                      value={musicTrackId}
                      data-testid="studio-cinema-music-select"
                      onChange={(e) => setMusicTrackId(e.target.value)}
                    >
                      <option value="">跟随风格主题专属配乐</option>
                      <option value="none">无声放映（纯画面）</option>
                      {customTracks.length > 0 && (
                        <optgroup label="已导入正式配乐">
                          {customTracks.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.title}
                              {t.bpm ? ` (${Math.round(t.bpm)} BPM)` : ''}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="内置备用音轨">
                        {builtinTracks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                </div>

                <div className="st-row-2">
                  <label className="st-field">
                    <span>影片标题覆写（留空使用记忆名）</span>
                    <input
                      value={titleOverride}
                      maxLength={80}
                      placeholder={film.event.title}
                      data-testid="studio-cinema-title-override"
                      onChange={(e) => setTitleOverride(e.target.value)}
                    />
                  </label>
                  <label className="st-field">
                    <span>开场文案（可选）</span>
                    <input
                      value={openingText}
                      maxLength={240}
                      placeholder="留空则沿用记忆简介"
                      onChange={(e) => setOpeningText(e.target.value)}
                    />
                  </label>
                </div>

                <label className="st-field">
                  <span>片尾文案（可选）</span>
                  <input
                    value={endingText}
                    maxLength={240}
                    placeholder="例如：留存此刻，期待下一次出发"
                    onChange={(e) => setEndingText(e.target.value)}
                  />
                </label>

                <div className="st-field">
                  <span>可选章节标题（插入到指定照片之前）</span>
                  {chapters.length > 0 && (
                    <div className="st-order-list" style={{ marginBottom: 6 }}>
                      {chapters.map((ch) => {
                        const pos = activeOrderedIncluded.indexOf(ch.startAssetId);
                        return (
                          <div key={ch.id} className="st-order-row">
                            <span className="st-order-row__title">
                              {ch.title} · 第 {pos >= 0 ? pos + 1 : '?'} 张前
                            </span>
                            <button
                              type="button"
                              className="st-mini-btn st-mini-btn--warn"
                              onClick={() =>
                                setChapters((prev) => prev.filter((c) => c.id !== ch.id))
                              }
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="st-inline-add">
                    <input
                      value={newChapterTitle}
                      maxLength={40}
                      placeholder="新增章节名…"
                      onChange={(e) => setNewChapterTitle(e.target.value)}
                    />
                    <select
                      value={newChapterAssetId}
                      onChange={(e) => setNewChapterAssetId(e.target.value)}
                    >
                      {activeOrderedIncluded.map((id, i) => (
                        <option key={id} value={id}>
                          第 #{i + 1} 张前
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={!newChapterTitle.trim() || !newChapterAssetId}
                      onClick={() => {
                        const clean = newChapterTitle.trim();
                        if (!clean || !newChapterAssetId) return;
                        setChapters((prev) => [
                          ...prev.filter((c) => c.startAssetId !== newChapterAssetId),
                          { id: `ch-${Date.now().toString(36)}`, title: clean, startAssetId: newChapterAssetId },
                        ]);
                        setNewChapterTitle('');
                      }}
                    >
                      <Plus size={12} />
                      <span>添加</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Participating Photos, Drag Order, Highlights & Cover */}
              <section className="st-panel">
                <div className="st-panel__head">
                  <h3>参与影片的照片、顺序、重点作品与封面</h3>
                  <p className="st-muted">
                    拖拽或使用箭头调整出场顺序；取消勾选仅让照片暂不出现在本影片，不从记忆中移出。
                  </p>
                </div>

                <div className="st-cinema-photo-list">
                  {orderedIds.map((id, idx) => {
                    const a = assetMap.get(id);
                    if (!a) return null;
                    const included = includedIds.includes(id);
                    const isHigh = highlightIds.includes(id);
                    const isCover = film.event.coverId === id;

                    return (
                      <div
                        key={id}
                        draggable
                        onDragStart={() => setDragId(id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!dragId || dragId === id) return;
                          const fromIdx = orderedIds.indexOf(dragId);
                          setDragId(null);
                          if (fromIdx >= 0) moveOrdered(fromIdx, idx);
                        }}
                        onDragEnd={() => setDragId(null)}
                        className={`st-cinema-photo-row ${!included ? 'is-excluded' : ''}`}
                      >
                        <span className="st-drag-handle" title="拖拽排序">
                          <GripVertical size={13} />
                        </span>
                        <input
                          type="checkbox"
                          checked={included}
                          aria-label={`照片 #${idx + 1} 是否参与影片`}
                          onChange={() => {
                            setIncludedIds((prev) =>
                              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                            );
                          }}
                        />
                        <img src={a.thumb} alt="" className="st-cinema-photo-row__thumb" loading="lazy" />
                        <div className="st-cinema-photo-row__info">
                          <div>
                            #{idx + 1} · {a.caption || `${a.width}×${a.height}`}
                          </div>
                          <div className="st-muted">
                            {isCover ? '记忆封面 · ' : ''}
                            {isHigh ? '重点摄影作品' : included ? '常规镜头' : '暂不参演'}
                          </div>
                        </div>
                        <div className="st-scene-row__btns">
                          <button
                            type="button"
                            className={`st-mini-btn ${isCover ? 'st-mini-btn--accent' : ''}`}
                            disabled={isCover || busy}
                            title="设为记忆封面"
                            onClick={async () => {
                              await updateMemory.mutateAsync({
                                idOrSlug: film.event.slug,
                                patch: { coverAssetId: id },
                              });
                              onNotify('已更新记忆封面');
                            }}
                          >
                            <ImageIcon size={12} />
                            <span>{isCover ? '封面' : '设封面'}</span>
                          </button>
                          <button
                            type="button"
                            className={`st-mini-btn ${isHigh ? 'st-mini-btn--accent' : ''}`}
                            title="标记/取消重点作品"
                            onClick={() =>
                              setHighlightIds((prev) =>
                                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                              )
                            }
                          >
                            <Star size={12} />
                          </button>
                          <button
                            type="button"
                            className="st-mini-btn"
                            disabled={idx === 0}
                            title="上移"
                            onClick={() => moveOrdered(idx, idx - 1)}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            className="st-mini-btn"
                            disabled={idx === orderedIds.length - 1}
                            title="下移"
                            onClick={() => moveOrdered(idx, idx + 1)}
                          >
                            <ArrowDown size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
