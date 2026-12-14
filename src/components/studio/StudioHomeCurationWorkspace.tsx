import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Monitor,
  Plus,
  RotateCcw,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useHomePayload, useMemoryDetail } from '../../data/queries';
import {
  useResetStudioHomeCuration,
  useSaveStudioHomeCuration,
  useStudioHomeCuration,
} from '../../data/studioClient';
import { focalToCss, formatEventDateShort } from '../../../shared/format';
import { FocalPointPicker } from './FocalPointPicker';
import type {
  HomeCurationConfigDTO,
  HomeHeroSceneConfigDTO,
  StudioMemorySummaryDTO,
} from '../../../shared/types';

interface StudioHomeCurationWorkspaceProps {
  memories: StudioMemorySummaryDTO[];
  onNotify: (msg: string) => void;
}

export function StudioHomeCurationWorkspace({
  memories,
  onNotify,
}: StudioHomeCurationWorkspaceProps) {
  const { data: savedConfig, isLoading } = useStudioHomeCuration(true);
  const { data: liveHome } = useHomePayload(true);
  const saveMutation = useSaveStudioHomeCuration();
  const resetMutation = useResetStudioHomeCuration();

  const [draft, setDraft] = useState<HomeCurationConfigDTO | null>(null);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [addSceneSlug, setAddSceneSlug] = useState('');
  const [addRecentSlug, setAddRecentSlug] = useState('');
  const [addStageSlug, setAddStageSlug] = useState('');

  useEffect(() => {
    if (!savedConfig) return;
    const defaultScenes: HomeHeroSceneConfigDTO[] =
      savedConfig.scenes.length > 0
        ? savedConfig.scenes
        : (liveHome?.scenes ?? []).map((ev) => ({
            memoryId: ev.slug,
            enabled: true,
            coverAssetId: ev.coverId,
            coverFocal: ev.coverFocal,
            coverMobileFocal: ev.coverMobileFocal ?? null,
          }));
    const defaultRecentIds =
      savedConfig.recentMemoryIds.length > 0
        ? savedConfig.recentMemoryIds
        : (liveHome?.recent ?? []).map((ev) => ev.slug);
    const defaultStageIds =
      savedConfig.stageMemoryIds.length > 0
        ? savedConfig.stageMemoryIds
        : (liveHome?.stageEvents ?? (liveHome?.recent ?? []).slice(1, 4)).map((ev) => ev.slug);

    setDraft({
      ...savedConfig,
      scenes: defaultScenes,
      recentMemoryIds: defaultRecentIds,
      stageMemoryIds: defaultStageIds,
    });
  }, [savedConfig, liveHome]);

  const memoryByKey = useMemo(() => {
    const map = new Map<string, StudioMemorySummaryDTO>();
    for (const m of memories) {
      map.set(m.event.slug, m);
      map.set(m.dbId, m);
    }
    return map;
  }, [memories]);

  const activeScene = draft?.scenes[activeSceneIdx] ?? draft?.scenes[0] ?? null;
  const activeSceneMemory = activeScene ? memoryByKey.get(activeScene.memoryId) ?? null : null;
  const { data: activeSceneDetail } = useMemoryDetail(
    activeSceneMemory?.event.slug,
    Boolean(activeSceneMemory),
  );

  const activeSceneAssets = useMemo(() => activeSceneDetail?.assets ?? [], [activeSceneDetail]);

  const previewHeroAsset = useMemo(() => {
    if (!activeScene || !activeSceneMemory) return null;
    if (activeScene.coverAssetId) {
      const custom = activeSceneAssets.find((a) => a.id === activeScene.coverAssetId);
      if (custom) return custom;
    }
    return activeSceneMemory.event.cover;
  }, [activeScene, activeSceneMemory, activeSceneAssets]);

  if (isLoading || !draft) {
    return <div className="st-empty-state st-empty-state--tall">正在加载首页策展配置…</div>;
  }

  const enabledScenes = draft.scenes.filter((s) => s.enabled && memoryByKey.has(s.memoryId));
  const previewFocal =
    previewDevice === 'mobile'
      ? (activeScene?.coverMobileFocal ??
        activeScene?.coverFocal ??
        activeSceneMemory?.event.coverMobileFocal ??
        activeSceneMemory?.event.coverFocal ?? { x: 0.5, y: 0.5 })
      : (activeScene?.coverFocal ?? activeSceneMemory?.event.coverFocal ?? { x: 0.5, y: 0.5 });

  const previewImgSrc =
    previewHeroAsset?.variants.find((v) => v.purpose === 'display')?.src ??
    previewHeroAsset?.variants.find((v) => v.purpose === 'preview')?.src ??
    previewHeroAsset?.thumb ??
    '';

  const updateScene = (idx: number, patch: Partial<HomeHeroSceneConfigDTO>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            scenes: prev.scenes.map((sc, i) => (i === idx ? { ...sc, ...patch } : sc)),
          }
        : prev,
    );
  };

  const moveItem = <T,>(arr: T[], idx: number, delta: -1 | 1): T[] => {
    const target = idx + delta;
    if (target < 0 || target >= arr.length) return arr;
    const copy = [...arr];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    return copy;
  };

  const handleSave = async () => {
    try {
      await saveMutation.mutateAsync({ ...draft, isCustom: true });
      onNotify('首页策展配置已保存并应用至前台');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存首页配置失败');
    }
  };

  const handleReset = async () => {
    try {
      await resetMutation.mutateAsync();
      setActiveSceneIdx(0);
      onNotify('已恢复默认首页策展配置（所有个人媒体完整保留）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复默认配置失败');
    }
  };

  const busy = saveMutation.isPending || resetMutation.isPending;

  return (
    <div className="st-curation-page">
      <div className="st-curation-header">
        <div>
          <h2>首页策展</h2>
          <p className="st-muted">
            自主编排首页主视觉、五阶段滚动叙事画幅、推荐记忆及文案；保留原有五阶段电影感过渡，不删除任何照片。
          </p>
        </div>
        <div className="st-curation-actions">
          <span className={`st-status-pill ${draft.isCustom ? 'is-imported' : ''}`}>
            {draft.isCustom ? '已启用自定义策展' : '系统默认策展'}
          </span>
          <Link to="/" className="st-btn st-btn--ghost st-btn--sm">
            <ExternalLink size={14} />
            <span>前台查看首页</span>
          </Link>
          <button
            type="button"
            className="st-btn st-btn--ghost st-btn--sm"
            disabled={busy}
            data-testid="home-curation-reset"
            onClick={handleReset}
          >
            <RotateCcw size={14} />
            <span>恢复默认</span>
          </button>
          <button
            type="button"
            className="st-btn st-btn--primary st-btn--sm"
            disabled={busy}
            data-testid="home-curation-save"
            onClick={handleSave}
          >
            <Check size={14} />
            <span>{saveMutation.isPending ? '保存中…' : '保存并应用'}</span>
          </button>
        </div>
      </div>

      {/* Live Photographic Home Preview */}
      <section className="st-panel">
        <div className="st-panel__head st-panel__head--row">
          <div>
            <h3>首页主视觉实时预览</h3>
            <p className="st-muted">
              当前展示场景 {Math.min(activeSceneIdx + 1, Math.max(1, draft.scenes.length))} /{' '}
              {Math.max(1, draft.scenes.length)}（已启用 {enabledScenes.length} 个场景；若全部停用将自动回退至推荐记忆）
            </p>
          </div>
          <div className="st-seg">
            <button
              type="button"
              className={`st-seg__btn ${previewDevice === 'desktop' ? 'is-active' : ''}`}
              onClick={() => setPreviewDevice('desktop')}
            >
              <Monitor size={13} />
              <span>桌面端 16:9</span>
            </button>
            <button
              type="button"
              className={`st-seg__btn ${previewDevice === 'mobile' ? 'is-active' : ''}`}
              onClick={() => setPreviewDevice('mobile')}
            >
              <Smartphone size={13} />
              <span>移动端 9:16</span>
            </button>
          </div>
        </div>

        <div className={`st-home-preview-frame is-${previewDevice}`}>
          {previewImgSrc ? (
            <img
              src={previewImgSrc}
              alt=""
              style={{ objectPosition: focalToCss(previewFocal) }}
            />
          ) : (
            <div className="st-home-preview-empty">尚未选择带封面的记忆场景</div>
          )}
          <div className="st-home-preview-scrim" />
          <div className="st-home-preview-copy">
            <span className="st-home-preview-eyebrow">{draft.heroEyebrow}</span>
            <h4 className="st-home-preview-title">{draft.heroTitle}</h4>
            <p className="st-home-preview-sub">{draft.heroSubtitle}</p>
            <div className="st-home-preview-pills">
              <span>进入探索</span>
              <span>播放回忆</span>
            </div>
          </div>
          {draft.scenes.length > 0 && (
            <div className="st-home-preview-dots">
              {draft.scenes.map((sc, idx) => (
                <button
                  key={`${sc.memoryId}-${idx}`}
                  type="button"
                  className={`st-home-preview-dot ${idx === activeSceneIdx ? 'is-active' : ''} ${!sc.enabled ? 'is-off' : ''}`}
                  title={memoryByKey.get(sc.memoryId)?.event.title ?? sc.memoryId}
                  onClick={() => setActiveSceneIdx(idx)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Narrative Stage & Lower Band Live Preview Strip */}
        <div className="st-home-band-strip">
          <div className="st-home-band-pill">
            <span className="st-muted">滚动过渡标题</span>
            <strong>
              {draft.narrativeEyebrow} · {draft.narrativeTitle}
            </strong>
          </div>
          <div className={`st-home-band-pill ${!draft.recentEnabled ? 'is-dim' : ''}`}>
            <span className="st-muted">推荐记忆区</span>
            <strong>
              {draft.recentEnabled ? `${draft.recentTitle}（${draft.recentMemoryIds.length} 组）` : '已停用展示'}
            </strong>
          </div>
          <div className={`st-home-band-pill ${!draft.rediscoverEnabled ? 'is-dim' : ''}`}>
            <span className="st-muted">探索过去入口区</span>
            <strong>{draft.rediscoverEnabled ? draft.rediscoverTitle : '已停用展示'}</strong>
          </div>
        </div>
      </section>

      <div className="st-home-grid">
        {/* Left: Hero Scenes & Dual Focal Point */}
        <section className="st-panel">
          <div className="st-panel__head">
            <h3>主视觉场景与摄影作品</h3>
            <p className="st-muted">点选场景可替换主视觉照片，并独立调整桌面端与移动端构图焦点。</p>
          </div>

          <div className="st-home-scene-list">
            {draft.scenes.map((sc, idx) => {
              const mem = memoryByKey.get(sc.memoryId);
              const isSelected = idx === activeSceneIdx;
              return (
                <div
                  key={`${sc.memoryId}-${idx}`}
                  className={`st-scene-row ${isSelected ? 'is-active' : ''} ${!sc.enabled ? 'is-disabled' : ''}`}
                  onClick={() => setActiveSceneIdx(idx)}
                >
                  <div className="st-scene-row__thumb">
                    {mem?.event.cover ? <img src={mem.event.cover.thumb} alt="" /> : null}
                  </div>
                  <div className="st-scene-row__info">
                    <div className="st-scene-row__title">
                      0{idx + 1} · {mem?.event.title ?? sc.memoryId}
                    </div>
                    <div className="st-muted">
                      {mem ? formatEventDateShort(mem.event) : '关联记忆已不可用（将自动跳过）'}
                    </div>
                  </div>
                  <div className="st-scene-row__btns" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`st-mini-btn ${sc.enabled ? 'st-mini-btn--accent' : ''}`}
                      title={sc.enabled ? '停用此场景' : '启用此场景'}
                      onClick={() => updateScene(idx, { enabled: !sc.enabled })}
                    >
                      {sc.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
                    </button>
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={idx === 0}
                      title="上移"
                      onClick={() => {
                        setDraft((p) => (p ? { ...p, scenes: moveItem(p.scenes, idx, -1) } : p));
                        setActiveSceneIdx(Math.max(0, idx - 1));
                      }}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={idx === draft.scenes.length - 1}
                      title="下移"
                      onClick={() => {
                        setDraft((p) => (p ? { ...p, scenes: moveItem(p.scenes, idx, 1) } : p));
                        setActiveSceneIdx(Math.min(draft.scenes.length - 1, idx + 1));
                      }}
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      className="st-mini-btn st-mini-btn--warn"
                      title="从首页场景移除（不删记忆与照片）"
                      onClick={() => {
                        setDraft((p) =>
                          p ? { ...p, scenes: p.scenes.filter((_, i) => i !== idx) } : p,
                        );
                        setActiveSceneIdx(0);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="st-inline-add">
            <select value={addSceneSlug} onChange={(e) => setAddSceneSlug(e.target.value)}>
              <option value="">添加记忆作为首页主视觉场景…</option>
              {memories
                .filter((m) => m.event.cover && !draft.scenes.some((s) => s.memoryId === m.event.slug))
                .map((m) => (
                  <option key={m.dbId} value={m.event.slug}>
                    {m.event.title}（{m.event.mediaCount} 张）
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="st-mini-btn st-mini-btn--accent"
              disabled={!addSceneSlug}
              onClick={() => {
                const mem = memoryByKey.get(addSceneSlug);
                if (!mem) return;
                setDraft((p) =>
                  p
                    ? {
                        ...p,
                        scenes: [
                          ...p.scenes,
                          {
                            memoryId: mem.event.slug,
                            enabled: true,
                            coverAssetId: mem.event.coverId,
                            coverFocal: mem.event.coverFocal,
                            coverMobileFocal: mem.event.coverMobileFocal ?? null,
                          },
                        ],
                      }
                    : p,
                );
                setActiveSceneIdx(draft.scenes.length);
                setAddSceneSlug('');
              }}
            >
              <Plus size={12} />
              <span>添加场景</span>
            </button>
          </div>

          {activeScene && activeSceneMemory && (
            <div className="st-scene-editor">
              <h4>当前场景设置 · {activeSceneMemory.event.title}</h4>
              {activeSceneAssets.length > 0 && (
                <div className="st-field">
                  <span>选择该场景首页主视觉照片</span>
                  <div className="st-mini-photo-strip">
                    {activeSceneAssets.map((a) => {
                      const picked = (activeScene.coverAssetId ?? activeSceneMemory.event.coverId) === a.id;
                      return (
                        <button
                          key={a.id}
                          type="button"
                          className={`st-mini-photo-pick ${picked ? 'is-active' : ''}`}
                          onClick={() => updateScene(activeSceneIdx, { coverAssetId: a.id })}
                        >
                          <img src={a.thumb} alt="" loading="lazy" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {previewHeroAsset && (
                <FocalPointPicker
                  imageSrc={
                    previewHeroAsset.variants.find((v) => v.purpose === 'preview')?.src ??
                    previewHeroAsset.thumb
                  }
                  desktopFocal={activeScene.coverFocal ?? activeSceneMemory.event.coverFocal}
                  mobileFocal={
                    activeScene.coverMobileFocal !== undefined
                      ? activeScene.coverMobileFocal
                      : (activeSceneMemory.event.coverMobileFocal ?? null)
                  }
                  onChangeDesktop={(f) => updateScene(activeSceneIdx, { coverFocal: f })}
                  onChangeMobile={(f) => updateScene(activeSceneIdx, { coverMobileFocal: f })}
                />
              )}
            </div>
          )}
        </section>

        {/* Right: Copywriting + Narrative Stage + Recommended Memories */}
        <div className="st-home-right-col">
          <section className="st-panel">
            <div className="st-panel__head">
              <h3>首页标题与各阶段文案</h3>
            </div>
            <div className="st-row-2">
              <label className="st-field">
                <span>顶部眉标</span>
                <input
                  value={draft.heroEyebrow}
                  maxLength={40}
                  onChange={(e) => setDraft({ ...draft, heroEyebrow: e.target.value })}
                />
              </label>
              <label className="st-field">
                <span>主标题</span>
                <input
                  value={draft.heroTitle}
                  maxLength={60}
                  data-testid="home-curation-hero-title"
                  onChange={(e) => setDraft({ ...draft, heroTitle: e.target.value })}
                />
              </label>
            </div>
            <label className="st-field">
              <span>副标题</span>
              <input
                value={draft.heroSubtitle}
                maxLength={160}
                data-testid="home-curation-hero-subtitle"
                onChange={(e) => setDraft({ ...draft, heroSubtitle: e.target.value })}
              />
            </label>
            <div className="st-row-2">
              <label className="st-field">
                <span>滚动叙事眉标</span>
                <input
                  value={draft.narrativeEyebrow}
                  maxLength={60}
                  onChange={(e) => setDraft({ ...draft, narrativeEyebrow: e.target.value })}
                />
              </label>
              <label className="st-field">
                <span>滚动叙事过渡句</span>
                <input
                  value={draft.narrativeTitle}
                  maxLength={80}
                  onChange={(e) => setDraft({ ...draft, narrativeTitle: e.target.value })}
                />
              </label>
            </div>

            <div className="st-divider-line" />

            <label className="st-checkbox-row">
              <input
                type="checkbox"
                checked={draft.recentEnabled}
                onChange={(e) => setDraft({ ...draft, recentEnabled: e.target.checked })}
              />
              <span>启用「推荐记忆」横向画廊模块</span>
            </label>
            <div className="st-row-2">
              <label className="st-field">
                <span>推荐记忆区标题</span>
                <input
                  value={draft.recentTitle}
                  maxLength={40}
                  onChange={(e) => setDraft({ ...draft, recentTitle: e.target.value })}
                />
              </label>
              <label className="st-field">
                <span>推荐记忆区副文案</span>
                <input
                  value={draft.recentDesc}
                  maxLength={120}
                  onChange={(e) => setDraft({ ...draft, recentDesc: e.target.value })}
                />
              </label>
            </div>

            <label className="st-checkbox-row">
              <input
                type="checkbox"
                checked={draft.rediscoverEnabled}
                onChange={(e) => setDraft({ ...draft, rediscoverEnabled: e.target.checked })}
              />
              <span>启用「重新发现过去」时光/足迹/回忆入口模块</span>
            </label>
            <div className="st-row-2">
              <label className="st-field">
                <span>入口区标题</span>
                <input
                  value={draft.rediscoverTitle}
                  maxLength={40}
                  onChange={(e) => setDraft({ ...draft, rediscoverTitle: e.target.value })}
                />
              </label>
              <label className="st-field">
                <span>入口区副文案</span>
                <input
                  value={draft.rediscoverDesc}
                  maxLength={160}
                  onChange={(e) => setDraft({ ...draft, rediscoverDesc: e.target.value })}
                />
              </label>
            </div>
          </section>

          <section className="st-panel">
            <div className="st-panel__head">
              <h3>推荐记忆选择与排序</h3>
              <p className="st-muted">决定首页下方横向记忆栏的展示内容与先后顺序。</p>
            </div>

            <div className="st-order-list">
              {draft.recentMemoryIds.map((slug, idx) => {
                const mem = memoryByKey.get(slug);
                return (
                  <div key={slug} className="st-order-row">
                    <span className="st-mono st-muted">#{idx + 1}</span>
                    <span className="st-order-row__title">{mem?.event.title ?? slug}</span>
                    <div className="st-scene-row__btns">
                      <button
                        type="button"
                        className="st-mini-btn"
                        disabled={idx === 0}
                        onClick={() =>
                          setDraft({ ...draft, recentMemoryIds: moveItem(draft.recentMemoryIds, idx, -1) })
                        }
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="st-mini-btn"
                        disabled={idx === draft.recentMemoryIds.length - 1}
                        onClick={() =>
                          setDraft({ ...draft, recentMemoryIds: moveItem(draft.recentMemoryIds, idx, 1) })
                        }
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        className="st-mini-btn st-mini-btn--warn"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            recentMemoryIds: draft.recentMemoryIds.filter((x) => x !== slug),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="st-inline-add">
              <select value={addRecentSlug} onChange={(e) => setAddRecentSlug(e.target.value)}>
                <option value="">添加推荐记忆…</option>
                {memories
                  .filter((m) => !draft.recentMemoryIds.includes(m.event.slug))
                  .map((m) => (
                    <option key={m.dbId} value={m.event.slug}>
                      {m.event.title}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="st-mini-btn"
                disabled={!addRecentSlug}
                onClick={() => {
                  setDraft({ ...draft, recentMemoryIds: [...draft.recentMemoryIds, addRecentSlug] });
                  setAddRecentSlug('');
                }}
              >
                <Plus size={12} />
                <span>加入</span>
              </button>
            </div>

            <div className="st-divider-line" />
            <div className="st-field">
              <span>五阶段滚动伴随画幅（最多 3 组记忆，留空则自动取推荐记忆）</span>
              <div className="st-chip-wrap">
                {draft.stageMemoryIds.map((slug) => (
                  <button
                    key={slug}
                    type="button"
                    className="st-chip is-active"
                    title="点击移出伴随画幅"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        stageMemoryIds: draft.stageMemoryIds.filter((s) => s !== slug),
                      })
                    }
                  >
                    {memoryByKey.get(slug)?.event.title ?? slug} ×
                  </button>
                ))}
              </div>
              {draft.stageMemoryIds.length < 3 && (
                <div className="st-inline-add">
                  <select value={addStageSlug} onChange={(e) => setAddStageSlug(e.target.value)}>
                    <option value="">选择伴随画幅记忆…</option>
                    {memories
                      .filter((m) => m.event.cover && !draft.stageMemoryIds.includes(m.event.slug))
                      .map((m) => (
                        <option key={m.dbId} value={m.event.slug}>
                          {m.event.title}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    className="st-mini-btn"
                    disabled={!addStageSlug}
                    onClick={() => {
                      setDraft({ ...draft, stageMemoryIds: [...draft.stageMemoryIds, addStageSlug] });
                      setAddStageSlug('');
                    }}
                  >
                    <Plus size={12} />
                    <span>添加</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
