import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Calendar,
  Check,
  Clock,
  ExternalLink,
  Film,
  Flag,
  GripVertical,
  Image as ImageIcon,
  MapPin,
  Plus,
  Star,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useMemoryDetail } from '../../data/queries';
import {
  useAddAssetsToMemory,
  useCreateStudioMemory,
  useReorderMemoryAssets,
  useStudioAssets,
  useUnlinkAssetFromMemory,
  useUpdateMemoryAssetLink,
  useUpdateStudioMemory,
} from '../../data/studioClient';
import {
  COORD_SOURCE_LABEL,
  EVENT_TYPE_LABEL,
  formatEventDateLong,
  formatEventDateShort,
  GEO_PRECISION_LABEL,
} from '../../../shared/format';
import { FocalPointPicker } from './FocalPointPicker';
import type {
  AssetRole,
  DatePrecision,
  EventType,
  FocalPoint,
  MediaAssetDTO,
  StudioMemorySummaryDTO,
  StudioTagDTO,
} from '../../../shared/types';

/* ------------------------------------------------------------------ Create Modal */

interface CreateMemoryModalProps {
  open: boolean;
  onClose: () => void;
  allTags: StudioTagDTO[];
  initialAssetIds?: string[];
  onCreated: (slug: string) => void;
}

export function CreateMemoryModal({
  open,
  onClose,
  allTags,
  initialAssetIds = [],
  onCreated,
}: CreateMemoryModalProps) {
  const createMem = useCreateStudioMemory();
  const [title, setTitle] = useState('');
  const [shortTitle, setShortTitle] = useState('');
  const [eventType, setEventType] = useState<EventType>('travel');
  const [summary, setSummary] = useState('');
  const [datePrecision, setDatePrecision] = useState<DatePrecision>('unknown');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [placeName, setPlaceName] = useState('');
  const [placeRegion, setPlaceRegion] = useState('');
  const [isMilestone, setIsMilestone] = useState(false);
  const [lifeStage, setLifeStage] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    if (!title.trim()) {
      setErrMsg('请输入记忆标题。');
      return;
    }
    try {
      const res = await createMem.mutateAsync({
        title: title.trim(),
        shortTitle: shortTitle.trim() || undefined,
        summary: summary.trim(),
        eventType,
        datePrecision,
        dateStart: datePrecision === 'unknown' ? null : dateStart.trim() || null,
        dateEnd: datePrecision === 'day' ? dateEnd.trim() || null : null,
        placeName: placeName.trim() || null,
        placeRegion: placeRegion.trim() || null,
        isMilestone,
        lifeStage: lifeStage.trim() || null,
        tagIds: tagIds.length > 0 ? tagIds : undefined,
        assetIds: initialAssetIds.length > 0 ? initialAssetIds : undefined,
      });
      setTitle('');
      setShortTitle('');
      setSummary('');
      setDatePrecision('unknown');
      setDateStart('');
      setDateEnd('');
      setPlaceName('');
      setPlaceRegion('');
      setIsMilestone(false);
      setLifeStage('');
      setTagIds([]);
      onCreated(res.slug);
      onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '创建失败');
    }
  };

  return (
    <div
      className="st-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="新建记忆事件"
      onClick={(e) => {
        if (e.target === e.currentTarget && !createMem.isPending) onClose();
      }}
    >
      <form className="st-modal st-create-mem-modal glass-strong" onSubmit={handleSubmit}>
        <div className="st-modal__head">
          <div>
            <h2 className="st-modal__title">新建记忆事件</h2>
            <p className="st-modal__sub">
              {initialAssetIds.length > 0
                ? `将自动关联当前已选的 ${initialAssetIds.length} 张照片`
                : '创建后可随时添加照片、调整排序、设定封面与标签'}
            </p>
          </div>
          <button type="button" className="st-icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="st-modal__body">
          <div className="st-row-2">
            <label className="st-field">
              <span>记忆标题 *</span>
              <input
                required
                value={title}
                maxLength={80}
                placeholder="例如：秋日京郊徒步"
                data-testid="create-memory-title"
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="st-field">
              <span>短标题（可选）</span>
              <input
                value={shortTitle}
                maxLength={40}
                placeholder="默认与标题相同"
                onChange={(e) => setShortTitle(e.target.value)}
              />
            </label>
          </div>

          <div className="st-row-2">
            <label className="st-field">
              <span>事件类别</span>
              <select
                value={eventType}
                data-testid="create-memory-type"
                onChange={(e) => setEventType(e.target.value as EventType)}
              >
                {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((k) => (
                  <option key={k} value={k}>
                    {EVENT_TYPE_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="st-field">
              <span>人生阶段（可选）</span>
              <input
                value={lifeStage}
                maxLength={40}
                placeholder="如：大学时期 / 工作初期"
                onChange={(e) => setLifeStage(e.target.value)}
              />
            </label>
          </div>

          <label className="st-field">
            <span>简介说明</span>
            <textarea
              rows={2}
              value={summary}
              maxLength={400}
              placeholder="简短记录这段记忆的背景与感受"
              data-testid="create-memory-summary"
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>

          <div className="st-row-2">
            <label className="st-field">
              <span>日期精度</span>
              <select
                value={datePrecision}
                data-testid="create-memory-date-precision"
                onChange={(e) => setDatePrecision(e.target.value as DatePrecision)}
              >
                <option value="unknown">日期未知（支持稍后补充）</option>
                <option value="day">精确到日 (YYYY-MM-DD)</option>
                <option value="month">精确到月 (YYYY-MM)</option>
                <option value="year">精确到年 (YYYY)</option>
              </select>
            </label>
            {datePrecision !== 'unknown' && (
              <label className="st-field">
                <span>开始日期</span>
                <input
                  value={dateStart}
                  data-testid="create-memory-date-start"
                  placeholder={
                    datePrecision === 'year'
                      ? '2026'
                      : datePrecision === 'month'
                        ? '2026-10'
                        : '2026-10-18'
                  }
                  onChange={(e) => setDateStart(e.target.value)}
                />
              </label>
            )}
          </div>

          {datePrecision === 'day' && (
            <label className="st-field">
              <span>结束日期（跨日行程可选）</span>
              <input
                value={dateEnd}
                placeholder="YYYY-MM-DD"
                onChange={(e) => setDateEnd(e.target.value)}
              />
            </label>
          )}

          <div className="st-row-2">
            <label className="st-field">
              <span>地点名称（可选）</span>
              <input
                value={placeName}
                placeholder="如：北京 / 香港 / 杭州"
                data-testid="create-memory-place"
                onChange={(e) => setPlaceName(e.target.value)}
              />
            </label>
            <label className="st-field">
              <span>所属区域（可选）</span>
              <input
                value={placeRegion}
                placeholder="如：中国 · 浙江"
                onChange={(e) => setPlaceRegion(e.target.value)}
              />
            </label>
          </div>

          <label className="st-checkbox-row">
            <input
              type="checkbox"
              checked={isMilestone}
              onChange={(e) => setIsMilestone(e.target.checked)}
            />
            <span>标记为重要人生里程碑（用于后续时光图谱高亮）</span>
          </label>

          {allTags.length > 0 && (
            <div className="st-field">
              <span>记忆标签（可选）</span>
              <div className="st-chip-wrap">
                {allTags.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`st-chip ${tagIds.includes(t.id) ? 'is-active' : ''}`}
                    onClick={() =>
                      setTagIds((prev) =>
                        prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                      )
                    }
                  >
                    #{t.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {errMsg && <p className="st-error-text">{errMsg}</p>}
        </div>

        <div className="st-modal__foot">
          <span className="st-muted">新建记忆默认为私有可见（private_only 隔离）</span>
          <div className="st-modal__actions">
            <button type="button" className="st-btn st-btn--ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="st-btn st-btn--primary"
              disabled={createMem.isPending}
              data-testid="create-memory-submit"
            >
              <Check size={15} />
              <span>{createMem.isPending ? '创建中…' : '创建记忆'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* ----------------------------------------------------------- Add Photos Picker */

interface AddPhotosModalProps {
  open: boolean;
  memoryTitle: string;
  existingAssetIds: Set<string>;
  onClose: () => void;
  onConfirm: (assetIds: string[]) => Promise<void>;
}

function AddPhotosToMemoryModal({
  open,
  memoryTitle,
  existingAssetIds,
  onClose,
  onConfirm,
}: AddPhotosModalProps) {
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const { data } = useStudioAssets(
    {
      q: q.trim() || undefined,
      memoryId: onlyUnlinked ? 'unlinked' : 'all',
      sort: 'imported',
      limit: 200,
    },
    open,
  );

  if (!open) return null;

  const candidates = (data?.items ?? []).filter((a) => !existingAssetIds.has(a.id));

  const toggle = (id: string) => {
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div
      className="st-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="从媒体库添加照片到记忆"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="st-modal st-picker-modal glass-strong">
        <div className="st-modal__head">
          <div>
            <h2 className="st-modal__title">添加照片至「{memoryTitle}」</h2>
            <p className="st-modal__sub">勾选要关联的照片（仅建立关联，不复制或移动原件）</p>
          </div>
          <button type="button" className="st-icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="st-picker-toolbar">
          <input
            className="st-search-input"
            value={q}
            placeholder="搜索文件名、地点、标签…"
            onChange={(e) => setQ(e.target.value)}
          />
          <label className="st-checkbox-row" style={{ margin: 0 }}>
            <input
              type="checkbox"
              checked={onlyUnlinked}
              onChange={(e) => setOnlyUnlinked(e.target.checked)}
            />
            <span>仅显示未归类照片</span>
          </label>
        </div>

        <div className="st-modal__body st-picker-grid-wrap">
          {candidates.length === 0 ? (
            <div className="st-empty-state">
              <p>没有可添加的照片（已全部关联或当前筛选无结果）。</p>
            </div>
          ) : (
            <div className="st-picker-grid">
              {candidates.map((asset) => {
                const selected = picked.includes(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    className={`st-picker-card ${selected ? 'is-selected' : ''}`}
                    data-testid={`picker-asset-${asset.id}`}
                    onClick={() => toggle(asset.id)}
                  >
                    <img src={asset.thumb} alt="" loading="lazy" />
                    <span className="st-picker-card__check" aria-hidden="true">
                      {selected && <Check size={12} />}
                    </span>
                    <span className="st-picker-card__name">
                      {asset.originalFilename ?? asset.id.slice(-8)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="st-modal__foot">
          <span className="st-muted">已选择 {picked.length} 张照片</span>
          <div className="st-modal__actions">
            <button type="button" className="st-btn st-btn--ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="st-btn st-btn--primary"
              disabled={picked.length === 0 || submitting}
              data-testid="picker-confirm-add"
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onConfirm(picked);
                  setPicked([]);
                  onClose();
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              <Check size={15} />
              <span>{submitting ? '关联中…' : `确认添加 (${picked.length})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- Memories Center View */

interface StudioMemoriesWorkspaceProps {
  memories: StudioMemorySummaryDTO[];
  selectedSlug: string | null;
  onSelectSlug: (slug: string) => void;
  onOpenCreate: () => void;
  onRequestDeleteMemory?: (memoryDbId: string) => void;
  onNotify: (msg: string) => void;
  filterType: EventType | 'all';
  filterMode: 'all' | 'undated' | 'unlocated' | 'milestone';
  searchQuery: string;
}

export function StudioMemoriesWorkspace({
  memories,
  selectedSlug,
  onSelectSlug,
  onOpenCreate,
  onRequestDeleteMemory,
  onNotify,
  filterType,
  filterMode,
  searchQuery,
}: StudioMemoriesWorkspaceProps) {
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [dragPhotoId, setDragPhotoId] = useState<string | null>(null);
  const [dragOverPhotoId, setDragOverPhotoId] = useState<string | null>(null);

  const addAssets = useAddAssetsToMemory();
  const unlinkAsset = useUnlinkAssetFromMemory();
  const reorderAssets = useReorderMemoryAssets();
  const updateMemory = useUpdateStudioMemory();
  const updateLink = useUpdateMemoryAssetLink();

  const qLower = searchQuery.trim().toLowerCase();
  const filtered = memories.filter((m) => {
    if (filterType !== 'all' && m.event.type !== filterType) return false;
    if (filterMode === 'undated' && m.event.date.precision !== 'unknown') return false;
    if (filterMode === 'unlocated' && m.event.place) return false;
    if (filterMode === 'milestone' && !m.event.isMilestone && m.event.type !== 'milestone') return false;
    if (qLower) {
      const hay = [
        m.event.title,
        m.event.shortTitle,
        m.event.summary,
        m.event.place?.name ?? '',
        m.event.lifeStage ?? '',
        ...m.event.tags,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const activeSummary =
    filtered.find((m) => m.event.slug === selectedSlug) ?? filtered[0] ?? null;

  const { data: detail, isLoading: detailLoading } = useMemoryDetail(
    activeSummary?.event.slug,
    Boolean(activeSummary),
  );

  const photos: MediaAssetDTO[] = detail?.assets ?? [];

  const handleMove = async (index: number, targetIdx: number) => {
    if (!activeSummary || targetIdx < 0 || targetIdx >= photos.length) return;
    const ids = photos.map((p) => p.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved);
    await reorderAssets.mutateAsync({ idOrSlug: activeSummary.event.slug, assetIds: ids });
    onNotify('已更新记忆照片顺序');
  };

  const handleDropPhoto = async (targetId: string) => {
    if (!activeSummary || !dragPhotoId || dragPhotoId === targetId) {
      setDragPhotoId(null);
      setDragOverPhotoId(null);
      return;
    }
    const ids = photos.map((p) => p.id);
    const fromIdx = ids.indexOf(dragPhotoId);
    const toIdx = ids.indexOf(targetId);
    setDragPhotoId(null);
    setDragOverPhotoId(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    await reorderAssets.mutateAsync({ idOrSlug: activeSummary.event.slug, assetIds: ids });
    onNotify('已拖拽更新记忆照片顺序');
  };

  const handleSortByReliableDate = async () => {
    if (!activeSummary || photos.length < 2) return;
    // Only order by known capture timestamps; unknown dates stay safely at the end without fabrication
    const sorted = [...photos].sort((a, b) => {
      const ta = a.takenPrecision !== 'unknown' && a.takenAt ? a.takenAt : null;
      const tb = b.takenPrecision !== 'unknown' && b.takenAt ? b.takenAt : null;
      if (ta && tb) return ta.localeCompare(tb);
      if (ta) return -1;
      if (tb) return 1;
      return 0;
    });
    await reorderAssets.mutateAsync({
      idOrSlug: activeSummary.event.slug,
      assetIds: sorted.map((p) => p.id),
    });
    onNotify('已按已知拍摄时间升序排列（未知日期保持在末尾）');
  };

  return (
    <div className="st-mem-layout">
      <div className="st-mem-list">
        <div className="st-mem-list__head">
          <span>共 {filtered.length} 组记忆事件</span>
          <button
            type="button"
            className="st-mini-btn st-mini-btn--accent"
            data-testid="studio-new-memory-inline"
            onClick={onOpenCreate}
          >
            <Plus size={13} />
            <span>新建记忆</span>
          </button>
        </div>

        {filtered.length === 0 ? (
          <div className="st-empty-state">
            <p>暂无符合条件的记忆事件。</p>
            <button type="button" className="st-btn st-btn--primary" onClick={onOpenCreate}>
              <Plus size={15} />
              <span>新建第一个记忆</span>
            </button>
          </div>
        ) : (
          <div className="st-mem-cards">
            {filtered.map((m) => {
              const active = activeSummary?.event.slug === m.event.slug;
              return (
                <button
                  key={m.dbId}
                  type="button"
                  className={`st-mem-card ${active ? 'is-active' : ''}`}
                  data-testid={`studio-memory-item-${m.event.slug}`}
                  onClick={() => onSelectSlug(m.event.slug)}
                >
                  <div className="st-mem-card__thumb">
                    {m.event.cover ? (
                      <img src={m.event.cover.thumb} alt="" loading="lazy" />
                    ) : (
                      <div className="st-mem-card__placeholder">
                        <ImageIcon size={18} />
                      </div>
                    )}
                  </div>
                  <div className="st-mem-card__body">
                    <div className="st-mem-card__title-row">
                      <span className="st-mem-card__title">{m.event.title}</span>
                      {(m.event.isMilestone || m.event.type === 'milestone') && (
                        <Flag size={12} className="st-accent-icon" />
                      )}
                    </div>
                    <div className="st-mem-card__meta">
                      <span className="st-pill-subtle">{EVENT_TYPE_LABEL[m.event.type]}</span>
                      <span>{formatEventDateShort(m.event)}</span>
                      <span>· {m.event.mediaCount} 张</span>
                    </div>
                    <div className="st-mem-card__sub">
                      {m.event.place ? m.event.place.name : '地点未记录'}
                      {m.event.lifeStage ? ` · ${m.event.lifeStage}` : ''}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="st-mem-stage">
        {!activeSummary ? (
          <div className="st-empty-state">
            <p>请选择左侧记忆事件进行整理。</p>
          </div>
        ) : (
          <>
            <div className="st-mem-stage__header">
              <div>
                <div className="st-mem-stage__eyebrow">
                  <span>{EVENT_TYPE_LABEL[activeSummary.event.type]}</span>
                  <span>·</span>
                  <span>
                    <Calendar size={12} /> {formatEventDateLong(activeSummary.event)}
                  </span>
                  {activeSummary.event.place && (
                    <>
                      <span>·</span>
                      <span>
                        <MapPin size={12} /> {activeSummary.event.place.name}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="st-mem-stage__title">{activeSummary.event.title}</h2>
                {activeSummary.event.summary && (
                  <p className="st-mem-stage__summary">{activeSummary.event.summary}</p>
                )}
              </div>

              <div className="st-mem-stage__actions">
                <button
                  type="button"
                  className="st-btn st-btn--primary"
                  data-testid="studio-memory-add-photos"
                  onClick={() => setAddPickerOpen(true)}
                >
                  <Plus size={15} />
                  <span>添加照片</span>
                </button>
                <Link
                  to={`/memory/${activeSummary.event.slug}`}
                  className="st-btn st-btn--ghost"
                  title="在前台记忆详情页查看"
                >
                  <ExternalLink size={14} />
                  <span>前台查看</span>
                </Link>
                {activeSummary.event.mediaCount > 0 && (
                  <Link
                    to={`/memories/play/${activeSummary.event.slug}`}
                    className="st-btn st-btn--ghost"
                    title="在回忆放映厅播放"
                  >
                    <Film size={14} />
                    <span>放映</span>
                  </Link>
                )}
                {onRequestDeleteMemory && (
                  <button
                    type="button"
                    className="st-btn st-btn--danger-ghost"
                    title="将记忆事件移入回收站（其中的照片原件完整保留在媒体库）"
                    data-testid="studio-memory-move-to-trash"
                    onClick={() => onRequestDeleteMemory(activeSummary.dbId)}
                  >
                    <Trash2 size={14} />
                    <span>移入回收站</span>
                  </button>
                )}
              </div>
            </div>

            <div className="st-mem-organizer">
              <div className="st-mem-organizer__bar">
                <span>记忆照片排序、封面与精选（共 {photos.length} 张 · 支持拖拽排序）</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {photos.length >= 2 && (
                    <button
                      type="button"
                      className="st-mini-btn"
                      disabled={reorderAssets.isPending}
                      title="按已记录的拍摄时间从早到晚排列，日期未知的照片保持在末尾"
                      data-testid="studio-mem-sort-by-date"
                      onClick={handleSortByReliableDate}
                    >
                      <Clock size={12} />
                      <span>按已知拍摄时间排序</span>
                    </button>
                  )}
                  <span className="st-muted">「移出记忆」仅解除关联，原件永久保留在媒体库</span>
                </div>
              </div>

              {detailLoading ? (
                <div className="st-empty-state">正在加载照片…</div>
              ) : photos.length === 0 ? (
                <div className="st-empty-state">
                  <p>该记忆事件尚未关联任何照片。</p>
                  <button
                    type="button"
                    className="st-btn st-btn--primary"
                    onClick={() => setAddPickerOpen(true)}
                  >
                    <Plus size={15} />
                    <span>从媒体库添加照片</span>
                  </button>
                </div>
              ) : (
                <div className="st-org-grid">
                  {photos.map((photo, idx) => {
                    const isCover = activeSummary.event.coverId === photo.id;
                    const isHighlight = photo.role === 'highlight' || photo.role === 'hero';
                    return (
                      <div
                        key={photo.id}
                        draggable
                        onDragStart={() => setDragPhotoId(photo.id)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverPhotoId !== photo.id) setDragOverPhotoId(photo.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverPhotoId === photo.id) setDragOverPhotoId(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          void handleDropPhoto(photo.id);
                        }}
                        onDragEnd={() => {
                          setDragPhotoId(null);
                          setDragOverPhotoId(null);
                        }}
                        className={`st-org-card ${isCover ? 'is-cover' : ''} ${dragOverPhotoId === photo.id ? 'is-drop-target' : ''}`}
                        data-testid={`studio-mem-photo-${idx}`}
                      >
                        <div className="st-org-card__media">
                          <img src={photo.thumb} alt="" loading="lazy" />
                          <span className="st-org-card__idx">
                            <GripVertical size={11} /> #{idx + 1}
                          </span>
                          {isCover && <span className="st-org-card__cover-badge">当前封面</span>}
                        </div>

                        <div className="st-org-card__controls">
                          <button
                            type="button"
                            className={`st-mini-btn ${isCover ? 'st-mini-btn--accent' : ''}`}
                            disabled={isCover || updateMemory.isPending}
                            title="设为该记忆事件封面"
                            data-testid={`studio-set-cover-${photo.id}`}
                            onClick={async () => {
                              await updateMemory.mutateAsync({
                                idOrSlug: activeSummary.event.slug,
                                patch: { coverAssetId: photo.id },
                              });
                              onNotify('已更新记忆封面');
                            }}
                          >
                            <ImageIcon size={12} />
                            <span>{isCover ? '封面' : '设封面'}</span>
                          </button>

                          <button
                            type="button"
                            className={`st-mini-btn ${isHighlight ? 'st-mini-btn--accent' : ''}`}
                            disabled={updateLink.isPending}
                            title="切换事件精选"
                            onClick={async () => {
                              const nextRole: AssetRole = isHighlight ? 'normal' : 'highlight';
                              await updateLink.mutateAsync({
                                idOrSlug: activeSummary.event.slug,
                                assetId: photo.id,
                                patch: { role: nextRole },
                              });
                              onNotify(nextRole === 'highlight' ? '已标记事件精选' : '已取消事件精选');
                            }}
                          >
                            <Star size={12} />
                          </button>

                          <button
                            type="button"
                            className="st-mini-btn"
                            disabled={idx === 0 || reorderAssets.isPending}
                            title="置顶到第 1 张"
                            onClick={() => handleMove(idx, 0)}
                          >
                            <ArrowUpToLine size={12} />
                          </button>

                          <button
                            type="button"
                            className="st-mini-btn"
                            disabled={idx === 0 || reorderAssets.isPending}
                            title="向前移动"
                            data-testid={`studio-move-up-${idx}`}
                            onClick={() => handleMove(idx, idx - 1)}
                          >
                            <ArrowUp size={12} />
                          </button>

                          <button
                            type="button"
                            className="st-mini-btn"
                            disabled={idx === photos.length - 1 || reorderAssets.isPending}
                            title="向后移动"
                            data-testid={`studio-move-down-${idx}`}
                            onClick={() => handleMove(idx, idx + 1)}
                          >
                            <ArrowDown size={12} />
                          </button>

                          <button
                            type="button"
                            className="st-mini-btn st-mini-btn--warn"
                            disabled={unlinkAsset.isPending}
                            title="从记忆移出（仅解除关联，不删除原件）"
                            data-testid={`studio-unlink-${photo.id}`}
                            onClick={async () => {
                              await unlinkAsset.mutateAsync({
                                idOrSlug: activeSummary.event.slug,
                                assetId: photo.id,
                              });
                              onNotify('已从记忆移出该照片（原件保留在媒体库）');
                            }}
                          >
                            <Unlink size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <AddPhotosToMemoryModal
              open={addPickerOpen}
              memoryTitle={activeSummary.event.title}
              existingAssetIds={new Set(photos.map((p) => p.id))}
              onClose={() => setAddPickerOpen(false)}
              onConfirm={async (ids) => {
                const res = await addAssets.mutateAsync({
                  idOrSlug: activeSummary.event.slug,
                  assetIds: ids,
                });
                onNotify(`已添加 ${res.added} 张照片至「${activeSummary.event.title}」`);
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- Memory Inspector */

interface StudioMemoryInspectorProps {
  memory: StudioMemorySummaryDTO | null;
  allTags: StudioTagDTO[];
  onNotify: (msg: string) => void;
}

export function StudioMemoryInspector({ memory, allTags, onNotify }: StudioMemoryInspectorProps) {
  const updateMemory = useUpdateStudioMemory();

  const [title, setTitle] = useState('');
  const [shortTitle, setShortTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [storyMd, setStoryMd] = useState('');
  const [eventType, setEventType] = useState<EventType>('daily');
  const [datePrecision, setDatePrecision] = useState<DatePrecision>('unknown');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [isOngoing, setIsOngoing] = useState(false);
  const [placeName, setPlaceName] = useState('');
  const [placeRegion, setPlaceRegion] = useState('');
  const [placeLat, setPlaceLat] = useState('');
  const [placeLng, setPlaceLng] = useState('');
  const [isMilestone, setIsMilestone] = useState(false);
  const [lifeStage, setLifeStage] = useState('');
  const [homeSceneRank, setHomeSceneRank] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [coverFocal, setCoverFocal] = useState<FocalPoint>({ x: 0.5, y: 0.5 });
  const [coverMobileFocal, setCoverMobileFocal] = useState<FocalPoint | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrMsg(null);
    if (!memory) return;
    const ev = memory.event;
    setTitle(ev.title);
    setShortTitle(ev.shortTitle);
    setSummary(ev.summary);
    setStoryMd(ev.storyMd ?? '');
    setEventType(ev.type);
    setDatePrecision(ev.date.precision);
    setDateStart(ev.date.precision === 'unknown' ? '' : ev.date.start);
    setDateEnd(ev.date.precision === 'unknown' ? '' : (ev.date.end ?? ''));
    setIsOngoing(ev.date.precision !== 'unknown' && Boolean(ev.date.ongoing));
    setPlaceName(ev.place?.name ?? '');
    setPlaceRegion(ev.place?.region ?? '');
    setPlaceLat(
      ev.place?.coordSource === 'manual_confirmed' && ev.place?.lat !== undefined
        ? String(ev.place.lat)
        : '',
    );
    setPlaceLng(
      ev.place?.coordSource === 'manual_confirmed' && ev.place?.lng !== undefined
        ? String(ev.place.lng)
        : '',
    );
    setIsMilestone(Boolean(ev.isMilestone));
    setLifeStage(ev.lifeStage ?? '');
    setHomeSceneRank(ev.homeSceneRank ? String(ev.homeSceneRank) : '');
    setTagIds(memory.tagRefs.map((t) => t.id));
    setCoverFocal(ev.coverFocal);
    setCoverMobileFocal(ev.coverMobileFocal ?? null);
  }, [memory]);

  if (!memory) {
    return (
      <div className="st-inspector-empty">
        <p className="st-inspector-empty__title">记忆属性检查器</p>
        <p className="st-inspector-empty__desc">在左侧选择一组记忆事件以编辑标题、日期、地点、分类与封面焦点。</p>
      </div>
    );
  }

  const ev = memory.event;
  const coverPreview =
    ev.cover?.variants.find((v) => v.purpose === 'preview')?.src ?? ev.cover?.thumb ?? null;

  const handleSave = async () => {
    setErrMsg(null);
    if (!title.trim()) {
      setErrMsg('记忆标题不能为空。');
      return;
    }

    let parsedLat: number | null | undefined;
    let parsedLng: number | null | undefined;
    const latTrim = placeLat.trim();
    const lngTrim = placeLng.trim();
    if (latTrim !== '' || lngTrim !== '') {
      const latNum = Number(latTrim);
      const lngNum = Number(lngTrim);
      if (
        !Number.isFinite(latNum) ||
        !Number.isFinite(lngNum) ||
        latNum < -90 ||
        latNum > 90 ||
        lngNum < -180 ||
        lngNum > 180
      ) {
        setErrMsg('经纬度范围无效（纬度 -90~90，经度 -180~180）。');
        return;
      }
      parsedLat = latNum;
      parsedLng = lngNum;
    } else if (ev.place?.coordSource === 'manual_confirmed') {
      parsedLat = null;
      parsedLng = null;
    }

    const rankNum = homeSceneRank.trim() ? Number(homeSceneRank) : null;

    try {
      await updateMemory.mutateAsync({
        idOrSlug: ev.slug,
        patch: {
          title: title.trim(),
          shortTitle: shortTitle.trim() || title.trim(),
          summary,
          storyMd: storyMd.trim() || null,
          eventType,
          datePrecision,
          dateStart: datePrecision === 'unknown' ? null : dateStart.trim() || null,
          dateEnd: datePrecision === 'day' ? dateEnd.trim() || null : null,
          isOngoing: datePrecision !== 'unknown' ? isOngoing : false,
          placeName: placeName.trim() || null,
          placeRegion: placeRegion.trim() || null,
          ...(parsedLat !== undefined ? { placeLat: parsedLat, placeLng: parsedLng } : {}),
          isMilestone,
          lifeStage: lifeStage.trim() || null,
          homeSceneRank: rankNum && Number.isFinite(rankNum) ? rankNum : null,
          coverFocal,
          coverMobileFocal,
          tagIds,
        },
      });
      onNotify(`已保存记忆「${title.trim()}」配置`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '保存失败');
    }
  };

  return (
    <div className="st-inspector-body">
      <div className="st-inspector-head">
        <div>
          <h3>记忆属性</h3>
          <p className="st-muted st-mono">{ev.slug}</p>
        </div>
      </div>

      {coverPreview && (
        <section className="st-insp-sec">
          <span className="st-insp-sec__title">封面构图焦点（桌面 / 移动）</span>
          <FocalPointPicker
            imageSrc={coverPreview}
            desktopFocal={coverFocal}
            mobileFocal={coverMobileFocal}
            onChangeDesktop={setCoverFocal}
            onChangeMobile={setCoverMobileFocal}
          />
        </section>
      )}

      <section className="st-insp-sec">
        <span className="st-insp-sec__title">基本信息与类别</span>
        <label className="st-field">
          <span>记忆标题</span>
          <input
            value={title}
            maxLength={80}
            data-testid="inspector-memory-title"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="st-row-2">
          <label className="st-field">
            <span>短标题</span>
            <input value={shortTitle} maxLength={40} onChange={(e) => setShortTitle(e.target.value)} />
          </label>
          <label className="st-field">
            <span>事件类别</span>
            <select
              value={eventType}
              data-testid="inspector-memory-type"
              onChange={(e) => setEventType(e.target.value as EventType)}
            >
              {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((k) => (
                <option key={k} value={k}>
                  {EVENT_TYPE_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="st-field">
          <span>简介说明</span>
          <textarea rows={2} value={summary} maxLength={400} onChange={(e) => setSummary(e.target.value)} />
        </label>
        <label className="st-field">
          <span>详细故事（Markdown 可选）</span>
          <textarea
            rows={3}
            value={storyMd}
            maxLength={8000}
            placeholder="可选：完整日记或旅程记录"
            onChange={(e) => setStoryMd(e.target.value)}
          />
        </label>
      </section>

      <section className="st-insp-sec">
        <span className="st-insp-sec__title">日期与时间精度</span>
        <label className="st-field">
          <span>日期精度</span>
          <select
            value={datePrecision}
            data-testid="inspector-memory-date-precision"
            onChange={(e) => setDatePrecision(e.target.value as DatePrecision)}
          >
            <option value="unknown">日期未知</option>
            <option value="year">仅知年份 (YYYY)</option>
            <option value="month">精确到月 (YYYY-MM)</option>
            <option value="day">精确到日 (YYYY-MM-DD)</option>
          </select>
        </label>
        {datePrecision !== 'unknown' && (
          <div className="st-row-2">
            <label className="st-field">
              <span>开始日期</span>
              <input
                value={dateStart}
                data-testid="inspector-memory-date-start"
                placeholder={
                  datePrecision === 'year'
                    ? '2026'
                    : datePrecision === 'month'
                      ? '2026-06'
                      : '2026-06-15'
                }
                onChange={(e) => setDateStart(e.target.value)}
              />
            </label>
            {datePrecision === 'day' && (
              <label className="st-field">
                <span>结束日期</span>
                <input
                  value={dateEnd}
                  placeholder="YYYY-MM-DD"
                  onChange={(e) => setDateEnd(e.target.value)}
                />
              </label>
            )}
          </div>
        )}
        {datePrecision !== 'unknown' && (
          <label className="st-checkbox-row">
            <input
              type="checkbox"
              checked={isOngoing}
              onChange={(e) => setIsOngoing(e.target.checked)}
            />
            <span>持续进行中的记忆（如长期日常合集）</span>
          </label>
        )}
      </section>

      <section className="st-insp-sec">
        <span className="st-insp-sec__title">地点与坐标来源</span>
        <div className="st-row-2">
          <label className="st-field">
            <span>地点名称</span>
            <input
              value={placeName}
              data-testid="inspector-memory-place"
              placeholder="如：香港 / 杭州"
              onChange={(e) => setPlaceName(e.target.value)}
            />
          </label>
          <label className="st-field">
            <span>所属区域</span>
            <input
              value={placeRegion}
              placeholder="如：广东 · 深圳"
              onChange={(e) => setPlaceRegion(e.target.value)}
            />
          </label>
        </div>
        <div className="st-row-2">
          <label className="st-field">
            <span>人工纬度（可选）</span>
            <input
              value={placeLat}
              placeholder="留空用离线参考坐标"
              inputMode="decimal"
              onChange={(e) => setPlaceLat(e.target.value)}
            />
          </label>
          <label className="st-field">
            <span>人工经度（可选）</span>
            <input
              value={placeLng}
              placeholder="如 114.1694"
              inputMode="decimal"
              onChange={(e) => setPlaceLng(e.target.value)}
            />
          </label>
        </div>
        <div className="st-provenance">
          当前坐标状态：
          {ev.place
            ? `${COORD_SOURCE_LABEL[ev.place.coordSource ?? 'unknown']} · ${GEO_PRECISION_LABEL[ev.place.geoPrecision ?? 'unknown']}${
                ev.place.lat !== undefined && ev.place.lng !== undefined
                  ? ` (${ev.place.lat.toFixed(4)}, ${ev.place.lng.toFixed(4)})`
                  : ''
              }`
            : '尚未记录地点'}
        </div>
      </section>

      <section className="st-insp-sec">
        <span className="st-insp-sec__title">策展与人生阶段</span>
        <div className="st-row-2">
          <label className="st-field">
            <span>人生阶段</span>
            <input
              value={lifeStage}
              maxLength={40}
              placeholder="如：大学时期"
              onChange={(e) => setLifeStage(e.target.value)}
            />
          </label>
          <label className="st-field">
            <span>首页置顶顺序</span>
            <select value={homeSceneRank} onChange={(e) => setHomeSceneRank(e.target.value)}>
              <option value="">不置顶首页</option>
              <option value="1">首页场景 01</option>
              <option value="2">首页场景 02</option>
              <option value="3">首页场景 03</option>
              <option value="4">首页场景 04</option>
              <option value="5">首页场景 05</option>
            </select>
          </label>
        </div>
        <label className="st-checkbox-row">
          <input
            type="checkbox"
            checked={isMilestone}
            onChange={(e) => setIsMilestone(e.target.checked)}
          />
          <span>标记为重要人生里程碑</span>
        </label>
      </section>

      <section className="st-insp-sec">
        <span className="st-insp-sec__title">记忆标签</span>
        <div className="st-chip-wrap">
          {allTags.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`st-chip ${tagIds.includes(t.id) ? 'is-active' : ''}`}
              onClick={() =>
                setTagIds((prev) =>
                  prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                )
              }
            >
              #{t.name}
            </button>
          ))}
          {allTags.length === 0 && <span className="st-muted">请先在「分类与标签」创建标签</span>}
        </div>
      </section>

      {errMsg && <p className="st-error-text">{errMsg}</p>}

      <button
        type="button"
        className="st-btn st-btn--primary st-btn--full"
        disabled={updateMemory.isPending}
        data-testid="inspector-memory-save"
        onClick={handleSave}
      >
        <Check size={15} />
        <span>{updateMemory.isPending ? '保存中…' : '保存记忆修改'}</span>
      </button>
    </div>
  );
}
