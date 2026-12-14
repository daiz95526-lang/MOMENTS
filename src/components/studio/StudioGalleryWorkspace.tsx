import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Check,
  Eye,
  GripVertical,
  Plus,
  Sparkles,
  StarOff,
  X,
} from 'lucide-react';
import {
  useBatchUpdateStudioAssets,
  useReorderStudioGallery,
  useStudioAssets,
  useStudioGallery,
  useUpdateStudioAsset,
} from '../../data/studioClient';
import { EVENT_TYPE_LABEL, formatTakenAt } from '../../../shared/format';
import type { EventType, StudioAssetDTO, StudioTagDTO } from '../../../shared/types';

interface StudioGalleryWorkspaceProps {
  tags: StudioTagDTO[];
  memories: Array<{ id: string; slug: string; title: string; type: EventType }>;
  onNotify: (msg: string) => void;
}

export function StudioGalleryWorkspace({ tags, memories, onNotify }: StudioGalleryWorkspaceProps) {
  const { data: gallery, isLoading } = useStudioGallery(true);
  const reorderGallery = useReorderStudioGallery();
  const updateAsset = useUpdateStudioAsset();
  const batchUpdate = useBatchUpdateStudioAssets();

  const [tagFilter, setTagFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<EventType | 'all'>('all');
  const [memoryFilter, setMemoryFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const featured = useMemo(() => gallery?.featured ?? [], [gallery?.featured]);

  const filtered = useMemo(
    () =>
      featured.filter((a) => {
        if (tagFilter !== 'all' && !a.tagRefs.some((t) => t.id === tagFilter)) return false;
        if (typeFilter !== 'all' && !a.linkedMemories.some((m) => m.type === typeFilter)) return false;
        if (memoryFilter !== 'all' && !a.linkedMemories.some((m) => m.id === memoryFilter)) return false;
        return true;
      }),
    [featured, tagFilter, typeFilter, memoryFilter],
  );

  const canReorder = tagFilter === 'all' && typeFilter === 'all' && memoryFilter === 'all';

  const commitOrder = async (nextIds: string[], msg = '已保存精选展览顺序') => {
    await reorderGallery.mutateAsync(nextIds);
    onNotify(msg);
  };

  const handleMove = async (assetId: string, targetIndex: number) => {
    const ids = featured.map((a) => a.id);
    const cur = ids.indexOf(assetId);
    if (cur < 0 || targetIndex < 0 || targetIndex >= ids.length || cur === targetIndex) return;
    const [moved] = ids.splice(cur, 1);
    ids.splice(targetIndex, 0, moved);
    await commitOrder(ids);
  };

  const handleDropOn = async (targetId: string) => {
    if (!dragId || dragId === targetId || !canReorder) {
      setDragId(null);
      setDragOverId(null);
      return;
    }
    const ids = featured.map((a) => a.id);
    const fromIdx = ids.indexOf(dragId);
    const toIdx = ids.indexOf(targetId);
    setDragId(null);
    setDragOverId(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    await commitOrder(ids);
  };

  const handleSortByReliableDate = async () => {
    // Only sort by known authentic/confirmed capture dates; unknown dates stay safely at the end without fabrication
    const sorted = [...featured].sort((a, b) => {
      const ta = a.takenPrecision !== 'unknown' && a.takenAt ? a.takenAt : null;
      const tb = b.takenPrecision !== 'unknown' && b.takenAt ? b.takenAt : null;
      if (ta && tb) return tb.localeCompare(ta);
      if (ta) return -1;
      if (tb) return 1;
      return b.importedAt.localeCompare(a.importedAt);
    });
    await commitOrder(
      sorted.map((a) => a.id),
      '已按已知拍摄日期重新排序（未知日期保持在末尾）',
    );
  };

  const handleBatchMoveTop = async () => {
    if (selectedIds.length === 0) return;
    const selectedSet = new Set(selectedIds);
    const head = featured.filter((a) => selectedSet.has(a.id)).map((a) => a.id);
    const tail = featured.filter((a) => !selectedSet.has(a.id)).map((a) => a.id);
    await commitOrder([...head, ...tail], `已将 ${head.length} 张作品移至展览最前`);
  };

  const handleBatchUnfeature = async () => {
    if (selectedIds.length === 0) return;
    await batchUpdate.mutateAsync({ assetIds: selectedIds, isFeatured: false });
    setSelectedIds([]);
    onNotify('已取消所选作品的精选状态（原件保留在媒体库）');
  };

  return (
    <div className="st-curation-page">
      <div className="st-curation-header">
        <div>
          <h2>摄影艺术馆策展</h2>
          <p className="st-muted">
            集中整理精选摄影作品、拖拽编排展览顺序与展签说明；直接复用媒体库原件，绝不重复存储照片文件。
          </p>
        </div>
        <div className="st-curation-actions">
          <span className="st-status-pill">
            已精选 {gallery?.featuredCount ?? 0} / 总计 {gallery?.totalAssets ?? 0} 张
          </span>
          <button
            type="button"
            className="st-btn st-btn--ghost st-btn--sm"
            disabled={featured.length === 0}
            data-testid="gallery-preview-btn"
            onClick={() => setPreviewOpen(true)}
          >
            <Eye size={14} />
            <span>展览轻量预览</span>
          </button>
          <button
            type="button"
            className="st-btn st-btn--primary st-btn--sm"
            data-testid="gallery-add-featured-btn"
            onClick={() => setAddOpen(true)}
          >
            <Plus size={14} />
            <span>添加精选作品</span>
          </button>
        </div>
      </div>

      {/* Filter & Sort Bar */}
      <div className="st-filter-strip st-filter-strip--inline">
        <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} aria-label="按标签筛选">
          <option value="all">全部标签</option>
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              #{t.name}
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as EventType | 'all')}
          aria-label="按事件类别筛选"
        >
          <option value="all">全部主题类别</option>
          {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((k) => (
            <option key={k} value={k}>
              {EVENT_TYPE_LABEL[k]}
            </option>
          ))}
        </select>

        <select value={memoryFilter} onChange={(e) => setMemoryFilter(e.target.value)} aria-label="按记忆筛选">
          <option value="all">全部所属记忆</option>
          {memories.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>

        {canReorder && featured.length > 1 && (
          <button
            type="button"
            className="st-mini-btn"
            disabled={reorderGallery.isPending}
            onClick={handleSortByReliableDate}
          >
            按已知拍摄日期排序
          </button>
        )}

        {!canReorder && (
          <span className="st-muted">清空筛选后可拖拽调整全局展览顺序</span>
        )}
      </div>

      {/* Batch Toolbar */}
      {selectedIds.length > 0 && (
        <div className="st-bulk-bar st-bulk-bar--rounded">
          <div className="st-bulk-bar__left">
            <strong>已选 {selectedIds.length} 件精选作品</strong>
            <button type="button" className="st-mini-btn" onClick={() => setSelectedIds([])}>
              取消选择
            </button>
          </div>
          <div className="st-bulk-bar__right">
            {canReorder && (
              <button type="button" className="st-mini-btn" onClick={handleBatchMoveTop}>
                <ArrowUpToLine size={12} />
                <span>移至最前</span>
              </button>
            )}
            <button
              type="button"
              className="st-mini-btn st-mini-btn--warn"
              onClick={handleBatchUnfeature}
            >
              <StarOff size={12} />
              <span>批量取消精选</span>
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="st-empty-state">正在加载精选摄影…</div>
      ) : filtered.length === 0 ? (
        <div className="st-empty-state st-empty-state--tall">
          <Sparkles size={26} className="st-muted" />
          <h3>{featured.length === 0 ? '尚未挑选精选摄影作品' : '当前筛选下没有精选作品'}</h3>
          <p>点击「添加精选作品」从媒体库中挑选代表作进入艺术馆策展队列。</p>
          <button
            type="button"
            className="st-btn st-btn--primary"
            onClick={() => setAddOpen(true)}
          >
            <Plus size={15} />
            <span>从媒体库挑选作品</span>
          </button>
        </div>
      ) : (
        <div className="st-gallery-grid" data-testid="studio-gallery-grid">
          {filtered.map((asset, idx) => {
            const globalIdx = featured.findIndex((f) => f.id === asset.id);
            const selected = selectedIds.includes(asset.id);
            const isEditing = editingNoteId === asset.id;
            const displayNote = asset.galleryCaption || asset.caption;

            return (
              <div
                key={asset.id}
                draggable={canReorder}
                onDragStart={() => setDragId(asset.id)}
                onDragOver={(e) => {
                  if (!canReorder) return;
                  e.preventDefault();
                  setDragOverId(asset.id);
                }}
                onDragLeave={() => setDragOverId((cur) => (cur === asset.id ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropOn(asset.id);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDragOverId(null);
                }}
                className={`st-gallery-card ${selected ? 'is-selected' : ''} ${
                  dragOverId === asset.id ? 'is-drop-target' : ''
                }`}
                data-testid={`gallery-card-${idx}`}
              >
                <div className="st-gallery-card__media">
                  <img
                    src={asset.variants.find((v) => v.purpose === 'preview')?.src ?? asset.thumb}
                    alt={displayNote || ''}
                    loading="lazy"
                    style={{
                      objectPosition: `${Math.round(asset.focal.x * 100)}% ${Math.round(asset.focal.y * 100)}%`,
                    }}
                  />
                  <span className="st-gallery-card__rank">#{globalIdx + 1}</span>
                  {canReorder && (
                    <span className="st-gallery-card__drag" title="拖拽调整展览顺序">
                      <GripVertical size={13} />
                    </span>
                  )}
                  <button
                    type="button"
                    className={`st-photo-card__check ${selected ? 'is-checked' : ''}`}
                    style={{ opacity: 1 }}
                    aria-label={selected ? '取消选中' : '选中作品'}
                    onClick={() =>
                      setSelectedIds((prev) =>
                        prev.includes(asset.id)
                          ? prev.filter((x) => x !== asset.id)
                          : [...prev, asset.id],
                      )
                    }
                  >
                    {selected && <Check size={12} />}
                  </button>
                </div>

                <div className="st-gallery-card__body">
                  {isEditing ? (
                    <div className="st-gallery-note-edit">
                      <textarea
                        rows={2}
                        value={noteDraft}
                        maxLength={300}
                        placeholder="填写艺术馆展签说明（留空则回退至照片图注）"
                        onChange={(e) => setNoteDraft(e.target.value)}
                      />
                      <div className="st-gallery-note-edit__btns">
                        <button
                          type="button"
                          className="st-mini-btn"
                          onClick={() => setEditingNoteId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="st-mini-btn st-mini-btn--accent"
                          onClick={async () => {
                            await updateAsset.mutateAsync({
                              assetId: asset.id,
                              patch: { galleryCaption: noteDraft.trim() || null },
                            });
                            setEditingNoteId(null);
                            onNotify('已保存策展说明');
                          }}
                        >
                          <Check size={12} />
                          <span>保存说明</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="st-gallery-note-preview"
                      title="点击编辑策展展签说明"
                      onClick={() => {
                        setEditingNoteId(asset.id);
                        setNoteDraft(asset.galleryCaption ?? asset.caption ?? '');
                      }}
                    >
                      {displayNote || '点击添加展签描述…'}
                    </button>
                  )}

                  <div className="st-gallery-card__meta">
                    <span>
                      {asset.takenPrecision !== 'unknown'
                        ? formatTakenAt(asset.takenAt, asset.takenPrecision)
                        : '日期未知'}
                    </span>
                    {asset.linkedMemories[0] && (
                      <span className="st-pill-tiny">{asset.linkedMemories[0].title}</span>
                    )}
                    {asset.tagRefs.slice(0, 2).map((t) => (
                      <span key={t.id} className="st-pill-tiny">
                        #{t.name}
                      </span>
                    ))}
                  </div>

                  <div className="st-gallery-card__controls">
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={!canReorder || globalIdx <= 0 || reorderGallery.isPending}
                      title="置顶"
                      onClick={() => void handleMove(asset.id, 0)}
                    >
                      <ArrowUpToLine size={12} />
                    </button>
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={!canReorder || globalIdx <= 0 || reorderGallery.isPending}
                      title="前移"
                      data-testid={`gallery-move-up-${idx}`}
                      onClick={() => void handleMove(asset.id, globalIdx - 1)}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={!canReorder || globalIdx >= featured.length - 1 || reorderGallery.isPending}
                      title="后移"
                      data-testid={`gallery-move-down-${idx}`}
                      onClick={() => void handleMove(asset.id, globalIdx + 1)}
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      className="st-mini-btn st-mini-btn--warn"
                      title="取消精选（保留照片原件）"
                      onClick={async () => {
                        await updateAsset.mutateAsync({
                          assetId: asset.id,
                          patch: { isFeatured: false },
                        });
                        onNotify('已移出精选队列（原件保留在媒体库）');
                      }}
                    >
                      <StarOff size={12} />
                      <span>取消精选</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Featured Photos Picker Modal */}
      {addOpen && (
        <AddFeaturedModal
          existingIds={new Set(featured.map((f) => f.id))}
          onClose={() => setAddOpen(false)}
          onConfirm={async (ids) => {
            await reorderGallery.mutateAsync([...featured.map((f) => f.id), ...ids]);
            onNotify(`已将 ${ids.length} 张作品加入摄影艺术馆精选`);
            setAddOpen(false);
          }}
        />
      )}

      {/* Lightweight Exhibition Preview Modal */}
      {previewOpen && (
        <div
          className="st-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="摄影展览效果轻量预览"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewOpen(false);
          }}
        >
          <div className="st-modal st-exhibition-modal glass-strong">
            <div className="st-modal__head">
              <div>
                <h2 className="st-modal__title">摄影展览顺序预览（共 {featured.length} 件）</h2>
                <p className="st-muted">轻量预览精选作品的画面节奏与展签文案</p>
              </div>
              <button
                type="button"
                className="st-icon-btn"
                aria-label="关闭预览"
                onClick={() => setPreviewOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="st-modal__body st-exhibition-wall">
              {featured.map((a, idx) => (
                <figure key={a.id} className="st-exhibition-plate">
                  <img
                    src={
                      a.variants.find((v) => v.purpose === 'display')?.src ??
                      a.variants.find((v) => v.purpose === 'preview')?.src ??
                      a.thumb
                    }
                    alt={a.galleryCaption || a.caption || ''}
                    loading="lazy"
                  />
                  <figcaption>
                    <span className="st-mono st-muted">NO.{String(idx + 1).padStart(2, '0')}</span>
                    <strong>{a.galleryCaption || a.caption || a.linkedMemories[0]?.title || '未命名作品'}</strong>
                    <span className="st-muted">
                      {[a.place?.name, a.takenPrecision !== 'unknown' ? formatTakenAt(a.takenAt, a.takenPrecision) : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AddFeaturedModal({
  existingIds,
  onClose,
  onConfirm,
}: {
  existingIds: Set<string>;
  onClose: () => void;
  onConfirm: (ids: string[]) => Promise<void>;
}) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const { data } = useStudioAssets({ q: q.trim() || undefined, featured: 'not', limit: 200 }, true);
  const candidates: StudioAssetDTO[] = (data?.items ?? []).filter((a) => !existingIds.has(a.id));

  return (
    <div
      className="st-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="从媒体库挑选精选摄影"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="st-modal st-picker-modal glass-strong">
        <div className="st-modal__head">
          <div>
            <h2 className="st-modal__title">挑选精选摄影作品</h2>
            <p className="st-modal__sub">仅建立精选标记与顺序，不复制任何照片原件</p>
          </div>
          <button type="button" className="st-icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="st-picker-toolbar">
          <input
            className="st-search-input"
            value={q}
            placeholder="搜索图注、地点、标签、记忆…"
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="st-modal__body st-picker-grid-wrap">
          {candidates.length === 0 ? (
            <div className="st-empty-state">媒体库所有照片均已入选精选，或当前搜索无匹配。</div>
          ) : (
            <div className="st-picker-grid">
              {candidates.map((asset) => {
                const selected = picked.includes(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    className={`st-picker-card ${selected ? 'is-selected' : ''}`}
                    data-testid={`gallery-pick-${asset.id}`}
                    onClick={() =>
                      setPicked((prev) =>
                        prev.includes(asset.id)
                          ? prev.filter((x) => x !== asset.id)
                          : [...prev, asset.id],
                      )
                    }
                  >
                    <img src={asset.thumb} alt="" loading="lazy" />
                    <span className="st-picker-card__check">{selected && <Check size={12} />}</span>
                    <span className="st-picker-card__name">
                      {asset.caption || asset.linkedMemories[0]?.title || '照片'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="st-modal__foot">
          <span className="st-muted">已挑选 {picked.length} 张作品</span>
          <div className="st-modal__actions">
            <button type="button" className="st-btn st-btn--ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="st-btn st-btn--primary"
              disabled={picked.length === 0 || busy}
              data-testid="gallery-pick-confirm"
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm(picked);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Check size={15} />
              <span>{busy ? '添加中…' : `加入精选 (${picked.length})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
