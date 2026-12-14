import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Music2,
  Plus,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildCinemaTimeline,
  CINEMA_PACE_META,
  CINEMA_THEME_LIST,
  formatCinemaDuration,
  LYRIA_SOUNDTRACK_SLOTS,
} from '../../../shared/cinema';
import type {
  CinemaAudioTrackDTO,
  CinemaChapterDTO,
  CinemaConfigDTO,
  CinemaPace,
  CinemaThemeId,
  MediaAssetDTO,
  MemoryEventDTO,
} from '../../../shared/types';
import { DATA_MODE } from '../../data/archiveClient';
import {
  useDeleteCinemaAudio,
  useDeleteCinemaPreset,
  useSaveCinemaConfig,
  useUpdateCinemaAudio,
  useUploadCinemaAudio,
} from '../../data/queries';
import { analyzeAudioFileOffline } from './audioAnalyzer';
import './CinemaCurationDrawer.css';

interface CinemaCurationDrawerProps {
  open: boolean;
  onClose: () => void;
  event: MemoryEventDTO;
  assets: MediaAssetDTO[];
  activeConfig: CinemaConfigDTO;
  configs: CinemaConfigDTO[];
  tracks: CinemaAudioTrackDTO[];
  onPresetSelected?: (presetKey: string) => void;
}

export function CinemaCurationDrawer({
  open,
  onClose,
  event,
  assets,
  activeConfig,
  configs,
  tracks,
  onPresetSelected,
}: CinemaCurationDrawerProps) {
  const saveMutation = useSaveCinemaConfig();
  const deletePresetMutation = useDeleteCinemaPreset();
  const uploadAudioMutation = useUploadCinemaAudio();
  const updateAudioMutation = useUpdateCinemaAudio();
  const deleteAudioMutation = useDeleteCinemaAudio();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetSlot, setUploadTargetSlot] = useState<CinemaThemeId | null>(null);
  const [analyzingAudio, setAnalyzingAudio] = useState(false);

  const [presetKey, setPresetKey] = useState(activeConfig.presetKey);
  const [presetLabel, setPresetLabel] = useState(activeConfig.presetLabel);
  const [titleOverride, setTitleOverride] = useState(activeConfig.titleOverride ?? '');
  const [openingText, setOpeningText] = useState(activeConfig.openingText ?? '');
  const [endingText, setEndingText] = useState(activeConfig.endingText ?? '');
  const [theme, setTheme] = useState<CinemaThemeId>(activeConfig.theme);
  const [pace, setPace] = useState<CinemaPace>(activeConfig.pace);
  const [musicTrackId, setMusicTrackId] = useState<string>(activeConfig.musicTrackId ?? '');
  const [chapters, setChapters] = useState<CinemaChapterDTO[]>(activeConfig.chapters);
  const [orderedIds, setOrderedIds] = useState<string[]>(() => {
    if (activeConfig.assetOrder && activeConfig.assetOrder.length > 0) {
      const valid = activeConfig.assetOrder.filter((id) => assets.some((a) => a.id === id));
      const rest = assets.map((a) => a.id).filter((id) => !valid.includes(id));
      return [...valid, ...rest];
    }
    return assets.map((a) => a.id);
  });
  const [highlightIds, setHighlightIds] = useState<string[]>(() => {
    if (activeConfig.highlightIds && activeConfig.highlightIds.length > 0) {
      return activeConfig.highlightIds;
    }
    return assets.filter((a) => a.role === 'highlight' || a.role === 'hero').map((a) => a.id);
  });
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [newChapterAssetId, setNewChapterAssetId] = useState(assets[1]?.id ?? assets[0]?.id ?? '');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setPresetKey(activeConfig.presetKey);
    setPresetLabel(activeConfig.presetLabel);
    setTitleOverride(activeConfig.titleOverride ?? '');
    setOpeningText(activeConfig.openingText ?? '');
    setEndingText(activeConfig.endingText ?? '');
    setTheme(activeConfig.theme);
    setPace(activeConfig.pace);
    setMusicTrackId(activeConfig.musicTrackId ?? '');
    setChapters(activeConfig.chapters);
    if (activeConfig.assetOrder && activeConfig.assetOrder.length > 0) {
      const valid = activeConfig.assetOrder.filter((id) => assets.some((a) => a.id === id));
      const rest = assets.map((a) => a.id).filter((id) => !valid.includes(id));
      setOrderedIds([...valid, ...rest]);
    } else {
      setOrderedIds(assets.map((a) => a.id));
    }
    if (activeConfig.highlightIds && activeConfig.highlightIds.length > 0) {
      setHighlightIds(activeConfig.highlightIds);
    } else {
      setHighlightIds(
        assets.filter((a) => a.role === 'highlight' || a.role === 'hero').map((a) => a.id),
      );
    }
  }, [activeConfig, assets]);

  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const previewConfig: CinemaConfigDTO = useMemo(
    () => ({
      presetKey,
      presetLabel,
      titleOverride: titleOverride.trim() || null,
      openingText: openingText.trim() || null,
      endingText: endingText.trim() || null,
      theme,
      pace,
      musicTrackId: musicTrackId || null,
      chapters,
      assetOrder: orderedIds,
      highlightIds: highlightIds.length > 0 ? highlightIds : null,
      isDefault: activeConfig.isDefault,
    }),
    [
      presetKey,
      presetLabel,
      titleOverride,
      openingText,
      endingText,
      theme,
      pace,
      musicTrackId,
      chapters,
      orderedIds,
      highlightIds,
      activeConfig.isDefault,
    ],
  );

  const previewTimeline = useMemo(
    () =>
      buildCinemaTimeline({
        event,
        assets,
        config: previewConfig,
        availableTracks: tracks,
      }),
    [event, assets, previewConfig, tracks],
  );

  if (!open) return null;

  const busy =
    saveMutation.isPending ||
    deletePresetMutation.isPending ||
    uploadAudioMutation.isPending ||
    updateAudioMutation.isPending ||
    deleteAudioMutation.isPending ||
    analyzingAudio;

  const handleSave = async (asNewPreset = false) => {
    setErrMsg(null);
    setStatusMsg(null);
    const targetKey = asNewPreset ? `cut-${Date.now().toString(36)}` : presetKey;
    const targetLabel = asNewPreset
      ? `${presetLabel || '回忆剪辑'} · 变体`
      : presetLabel.trim() || '默认影片';
    try {
      await saveMutation.mutateAsync({
        idOrSlug: event.slug || event.id,
        input: {
          presetKey: targetKey,
          presetLabel: targetLabel,
          titleOverride: titleOverride.trim() || null,
          openingText: openingText.trim() || null,
          endingText: endingText.trim() || null,
          theme,
          pace,
          musicTrackId: musicTrackId || null,
          chapters,
          assetOrder: orderedIds,
          highlightIds: highlightIds.length > 0 ? highlightIds : null,
          makeDefault: !asNewPreset,
        },
      });
      if (asNewPreset) {
        setPresetKey(targetKey);
        setPresetLabel(targetLabel);
        onPresetSelected?.(targetKey);
        setStatusMsg('已另存为新的播放配置（共享原始照片，无重复存储）。');
      } else {
        setStatusMsg('回忆影片策划配置已持久化保存。');
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleDeletePreset = async () => {
    if (configs.length <= 1) return;
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const updated = await deletePresetMutation.mutateAsync({
        idOrSlug: event.slug || event.id,
        presetKey,
      });
      onPresetSelected?.(updated.activeConfig.presetKey);
      setStatusMsg('已删除该播放配置。');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '删除配置失败');
    }
  };

  const handleAddChapter = () => {
    const clean = newChapterTitle.trim();
    if (!clean || !newChapterAssetId) return;
    setChapters((prev) => [
      ...prev.filter((c) => c.startAssetId !== newChapterAssetId),
      { id: `ch-${Date.now().toString(36)}`, title: clean, startAssetId: newChapterAssetId },
    ]);
    setNewChapterTitle('');
  };

  const handleMoveAsset = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= orderedIds.length) return;
    const copy = [...orderedIds];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setOrderedIds(copy);
  };

  const handleToggleHighlight = (assetId: string) => {
    setHighlightIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId],
    );
  };

  const handleAudioFileChange = async (file: File | undefined) => {
    if (!file) return;
    setErrMsg(null);
    setStatusMsg(null);
    setAnalyzingAudio(true);
    try {
      // Offline Web Audio API beat & energy curve analysis on owner's device (zero external APIs)
      const analysis = await analyzeAudioFileOffline(file);
      const slotInfo = uploadTargetSlot ? LYRIA_SOUNDTRACK_SLOTS[uploadTargetSlot] : null;
      const track = await uploadAudioMutation.mutateAsync({
        file,
        title: slotInfo ? slotInfo.slotTitle : undefined,
        artist: slotInfo ? 'Lyria / Owner Exclusive' : undefined,
        boundTheme: uploadTargetSlot,
        durationMs: analysis?.durationMs ?? null,
        analysis: analysis
          ? {
              bpm: analysis.bpm,
              beatMarkersMs: analysis.beatMarkersMs,
              accentMarkersMs: analysis.accentMarkersMs,
              energyPeaksMs: analysis.energyPeaksMs,
              recommendedSegmentStartMs: analysis.recommendedSegmentStartMs,
            }
          : null,
      });
      if (!uploadTargetSlot) {
        setMusicTrackId(track.id);
      } else {
        setMusicTrackId('');
      }
      const bpmMsg = track.bpm ? `（实测 ${Math.round(track.bpm)} BPM，${track.beatMarkersMs?.length ?? 0} 处节拍点）` : '';
      setStatusMsg(
        slotInfo
          ? `已绑定至「${slotInfo.slotTitle}」主题专属配乐位${bpmMsg}。`
          : `已导入本地私密配乐「${track.title}」${bpmMsg}。`,
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '音频导入失败');
    } finally {
      setAnalyzingAudio(false);
      setUploadTargetSlot(null);
    }
  };

  const customTracks = tracks.filter((t) => t.source === 'custom');

  return (
    <div
      className="cinema-curate-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="回忆影片基础策划配置"
      data-testid="cinema-curation-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="cinema-curate-drawer glass-strong">
        <div className="cinema-curate__head">
          <div>
            <h2 className="cinema-curate__title">策划回忆 · {event.title}</h2>
            <p className="cinema-curate__sub">
              预计实算时长 {formatCinemaDuration(previewTimeline.totalDurationMs)} ·{' '}
              {previewTimeline.scenes.length} 幕 · {assets.length} 张照片
            </p>
          </div>
          <button
            type="button"
            className="cinema-curate__close"
            aria-label="关闭策划面板"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        {/* Multi-Preset Switcher */}
        <section className="cinema-curate__section">
          <span className="cinema-curate__label">播放配置版本（同一事件支持多套配置，不复制照片）</span>
          <div className="cinema-curate__presets">
            {configs.map((cfg) => (
              <button
                key={cfg.presetKey}
                type="button"
                className={`cinema-curate__chip ${cfg.presetKey === presetKey ? 'is-active' : ''}`}
                onClick={() => onPresetSelected?.(cfg.presetKey)}
              >
                {cfg.presetLabel}
                {cfg.isDefault ? ' · 默认' : ''}
              </button>
            ))}
          </div>
          <div className="cinema-curate__row">
            <label className="cinema-curate__field">
              <span>当前配置名称</span>
              <input
                value={presetLabel}
                onChange={(e) => setPresetLabel(e.target.value)}
                maxLength={60}
                placeholder="例如：默认影片 / 舒缓夜景版"
              />
            </label>
            <label className="cinema-curate__field">
              <span>影片标题覆写（留空使用事件名）</span>
              <input
                value={titleOverride}
                data-testid="cinema-curate-title-input"
                onChange={(e) => setTitleOverride(e.target.value)}
                maxLength={80}
                placeholder={event.title}
              />
            </label>
          </div>
          <label className="cinema-curate__field">
            <span>开场文字（可选，不留则不虚构）</span>
            <input
              value={openingText}
              data-testid="cinema-curate-opening-input"
              onChange={(e) => setOpeningText(e.target.value)}
              maxLength={240}
              placeholder="例如：那年盛夏，海风很轻"
            />
          </label>
          <label className="cinema-curate__field">
            <span>片尾文字（可选）</span>
            <input
              value={endingText}
              data-testid="cinema-curate-ending-input"
              onChange={(e) => setEndingText(e.target.value)}
              maxLength={240}
              placeholder="例如：留存此刻，期待下一次出发"
            />
          </label>
        </section>

        {/* Style Theme & Pace */}
        <section className="cinema-curate__section">
          <span className="cinema-curate__label">电影风格预设与节奏</span>
          <div className="cinema-curate__theme-grid">
            {CINEMA_THEME_LIST.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`cinema-curate__theme-card ${theme === t.id ? 'is-active' : ''}`}
                data-curate-theme={t.id}
                onClick={() => setTheme(t.id)}
              >
                <strong>{t.nameZh}</strong>
                <span>{t.nameEn}</span>
                <small>{t.suitableFor}</small>
              </button>
            ))}
          </div>

          <div className="cinema-curate__pace-row">
            {(Object.keys(CINEMA_PACE_META) as CinemaPace[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`cinema-curate__chip ${pace === p ? 'is-active' : ''}`}
                data-curate-pace={p}
                onClick={() => setPace(p)}
              >
                {CINEMA_PACE_META[p].label}
              </button>
            ))}
          </div>
        </section>

        {/* Theme Soundtracks & Local Background Music */}
        <section className="cinema-curate__section">
          <span className="cinema-curate__label">
            主题专属配乐与本地背景音乐
          </span>

          {DATA_MODE === 'api' && (
            <div className="cinema-curate__slots">
              {(['urban_light', 'into_nature', 'everyday_moments'] as CinemaThemeId[]).map((tId) => {
                const slot = LYRIA_SOUNDTRACK_SLOTS[tId];
                const bound = customTracks.find((t) => t.boundTheme === tId);
                return (
                  <div key={tId} className="cinema-curate__slot-row">
                    <div className="cinema-curate__slot-info">
                      <strong>{slot.slotTitle}</strong>
                      <small>
                        {bound
                          ? `已绑定：${bound.title}${bound.bpm ? ` · ${Math.round(bound.bpm)} BPM` : ''}`
                          : `使用内置备用音轨（可导入 MP3/WAV 替换）`}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="cinema-curate__slot-btn"
                      disabled={busy}
                      onClick={() => {
                        setUploadTargetSlot(tId);
                        fileInputRef.current?.click();
                      }}
                    >
                      <Upload size={12} />
                      <span>{bound ? '替换' : '导入绑定'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <label className="cinema-curate__field">
            <span>本影片选用配乐</span>
            <select
              value={musicTrackId}
              data-testid="cinema-curate-music-select"
              onChange={(e) => setMusicTrackId(e.target.value)}
            >
              <option value="">跟随风格默认配乐（优先专属配乐位）</option>
              <option value="none">无声放映（纯画面）</option>
              {customTracks.length > 0 && (
                <optgroup label="所有者专属 / 本地私有配乐">
                  {customTracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                      {t.bpm ? ` (${Math.round(t.bpm)} BPM)` : ''}
                      {t.boundTheme ? ` · ${LYRIA_SOUNDTRACK_SLOTS[t.boundTheme].slotTitle}` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="内置备用音轨（CC0 1.0 Fallback）">
                {tracks
                  .filter((t) => t.source === 'builtin')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} {t.bpm ? `(${t.bpm} BPM)` : ''}
                    </option>
                  ))}
              </optgroup>
            </select>
          </label>

          {DATA_MODE === 'api' && (
            <div className="cinema-curate__upload-row">
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac,audio/flac,.mp3,.wav,.ogg,.m4a,.aac,.flac"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleAudioFileChange(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn--ghost cinema-curate__mini-action"
                disabled={busy}
                onClick={() => {
                  setUploadTargetSlot(null);
                  fileInputRef.current?.click();
                }}
              >
                <Upload size={14} />
                <span>
                  {analyzingAudio
                    ? '正在离线分析音频节拍并保存…'
                    : '导入单影片本地音频（自动离线分析节拍）'}
                </span>
              </button>
            </div>
          )}

          {customTracks.length > 0 && DATA_MODE === 'api' && (
            <div className="cinema-curate__custom-tracks">
              {customTracks.map((t) => (
                <div key={t.id} className="cinema-curate__track-row">
                  <span>
                    <Music2 size={12} /> {t.title}
                    {t.bpm ? ` · ${Math.round(t.bpm)} BPM` : ''}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <select
                      className="cinema-curate__bind-select"
                      aria-label={`为 ${t.title} 绑定风格配乐位`}
                      value={t.boundTheme ?? ''}
                      disabled={busy}
                      onChange={async (e) => {
                        const val = (e.target.value || null) as CinemaThemeId | null;
                        await updateAudioMutation.mutateAsync({
                          trackId: t.id,
                          patch: { boundTheme: val },
                        });
                      }}
                    >
                      <option value="">不绑定全局主题</option>
                      <option value="urban_light">绑定 City Lights</option>
                      <option value="into_nature">绑定 Beyond the Mountains</option>
                      <option value="everyday_moments">绑定 The Days We Keep</option>
                    </select>
                    <button
                      type="button"
                      className="cinema-curate__icon-btn"
                      title="移除该自选音乐"
                      disabled={busy}
                      onClick={async () => {
                        await deleteAudioMutation.mutateAsync(t.id);
                        if (musicTrackId === t.id) setMusicTrackId('');
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Optional Chapters */}
        <section className="cinema-curate__section">
          <span className="cinema-curate__label">可选章节标题（插入至指定照片之前）</span>
          {chapters.length > 0 && (
            <div className="cinema-curate__chapters">
              {chapters.map((ch) => {
                const idx = orderedIds.indexOf(ch.startAssetId);
                return (
                  <div key={ch.id} className="cinema-curate__chapter-row">
                    <span>
                      <strong>{ch.title}</strong> · 第 {idx >= 0 ? idx + 1 : '?'} 张前
                    </span>
                    <button
                      type="button"
                      className="cinema-curate__icon-btn"
                      aria-label={`移除章节 ${ch.title}`}
                      onClick={() => setChapters((prev) => prev.filter((c) => c.id !== ch.id))}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div className="cinema-curate__row">
            <input
              className="cinema-curate__input"
              value={newChapterTitle}
              onChange={(e) => setNewChapterTitle(e.target.value)}
              maxLength={40}
              placeholder="新增章节名称（如：暮色维港）"
            />
            <select
              className="cinema-curate__input"
              value={newChapterAssetId}
              onChange={(e) => setNewChapterAssetId(e.target.value)}
            >
              {orderedIds.map((id, i) => (
                <option key={id} value={id}>
                  第 #{i + 1} 张照片前
                </option>
              ))}
            </select>
            <button
              type="button"
              className="cinema-curate__icon-btn"
              title="添加章节"
              onClick={handleAddChapter}
            >
              <Plus size={15} />
            </button>
          </div>
        </section>

        {/* Photo Ordering & Highlights for this Reel */}
        <section className="cinema-curate__section">
          <span className="cinema-curate__label">影片照片顺序与精选高潮（共 {orderedIds.length} 张）</span>
          <div className="cinema-curate__photos">
            {orderedIds.map((id, idx) => {
              const a = assetMap.get(id);
              if (!a) return null;
              const isHigh = highlightIds.includes(id);
              return (
                <div key={id} className="cinema-curate__photo-row">
                  <img src={a.thumb} alt="" className="cinema-curate__thumb" loading="lazy" />
                  <div className="cinema-curate__photo-info">
                    <span>
                      #{idx + 1} · {a.frameClass === 'portrait' ? '竖图' : a.frameClass === 'panorama' ? '全景' : '横图'}{' '}
                      {a.width}×{a.height}
                    </span>
                    <small>{isHigh ? '精选高潮候选' : '常规画面'}</small>
                  </div>
                  <div className="cinema-curate__photo-btns">
                    <button
                      type="button"
                      className={`cinema-curate__mini-btn ${isHigh ? 'is-active' : ''}`}
                      title="切换精选"
                      onClick={() => handleToggleHighlight(id)}
                    >
                      <Star size={12} />
                    </button>
                    <button
                      type="button"
                      className="cinema-curate__mini-btn"
                      disabled={idx === 0}
                      title="上移"
                      onClick={() => handleMoveAsset(idx, -1)}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="cinema-curate__mini-btn"
                      disabled={idx === orderedIds.length - 1}
                      title="下移"
                      onClick={() => handleMoveAsset(idx, 1)}
                    >
                      <ArrowDown size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="cinema-curate__footer">
          <button
            type="button"
            className="btn btn--primary"
            data-testid="cinema-curate-save-btn"
            disabled={busy}
            onClick={() => void handleSave(false)}
          >
            <Check size={15} />
            <span>{saveMutation.isPending ? '保存中…' : '保存当前配置'}</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={busy}
            onClick={() => void handleSave(true)}
          >
            另存为新版本
          </button>
          {configs.length > 1 && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => void handleDeletePreset()}
            >
              删除此版本
            </button>
          )}
        </div>

        {statusMsg && (
          <p className="cinema-curate__status" data-testid="cinema-curate-status">
            {statusMsg}
          </p>
        )}
        {errMsg && <p className="cinema-curate__error">{errMsg}</p>}
      </aside>
    </div>
  );
}
