import { memo, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Expand,
  FolderPlus,
  Plus,
  RotateCcw,
  Star,
  Tag,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  useAddAssetsToMemory,
  useBatchUpdateStudioAssets,
  useCreateStudioTag,
  useUnlinkAssetFromMemory,
  useUpdateStudioAsset,
} from '../../data/studioClient';
import {
  COORD_SOURCE_LABEL,
  formatByteSize,
  formatTakenAt,
  GEO_PRECISION_LABEL,
  TAKEN_SOURCE_LABEL,
} from '../../../shared/format';
import { FocalPointPicker } from './FocalPointPicker';
import type {
  FocalPoint,
  StudioAssetDTO,
  StudioTagDTO,
  TakenPrecision,
} from '../../../shared/types';

export type StudioTargetLookupState =
  | { status: 'idle' }
  | { status: 'loading'; assetId: string }
  | { status: 'in_trash'; assetId: string; message: string }
  | { status: 'not_found'; assetId: string; message: string }
  | { status: 'invalid_id'; assetId: string; message: string }
  | { status: 'error'; assetId: string; message: string; onRetry: () => void };

interface StudioPhotoInspectorProps {
  selectedAssets: StudioAssetDTO[];
  allTags: StudioTagDTO[];
  allMemories: Array<{ id: string; slug: string; title: string }>;
  onOpenPreview: (asset: StudioAssetDTO) => void;
  onRequestDeleteAsset?: (assetId: string) => void;
  onClearSelection: () => void;
  onNotify: (msg: string) => void;
  targetLookupState?: StudioTargetLookupState;
  isOutsideCurrentList?: boolean;
  onLocateInLibrary?: (asset: StudioAssetDTO) => void;
  onOpenTrash?: () => void;
}

export const StudioPhotoInspector = memo(function StudioPhotoInspector({
  selectedAssets,
  allTags,
  allMemories,
  onOpenPreview,
  onRequestDeleteAsset,
  onClearSelection,
  onNotify,
  targetLookupState,
  isOutsideCurrentList = false,
  onLocateInLibrary,
  onOpenTrash,
}: StudioPhotoInspectorProps) {
  const updateAsset = useUpdateStudioAsset();
  const batchUpdate = useBatchUpdateStudioAssets();
  const addToMemory = useAddAssetsToMemory();
  const unlinkFromMemory = useUnlinkAssetFromMemory();
  const createTag = useCreateStudioTag();

  const single = selectedAssets.length === 1 ? selectedAssets[0] : null;
  const memorySelectOptions = useMemo(
    () =>
      allMemories.map((m) => (
        <option key={m.id} value={m.id}>
          {m.title}
        </option>
      )),
    [allMemories],
  );

  const unlinkedMemoryOptions = useMemo(() => {
    if (!single) return null;
    const linkedIds = new Set(single.linkedMemories.map((lm) => lm.id));
    return allMemories
      .filter((m) => !linkedIds.has(m.id))
      .map((m) => (
        <option key={m.id} value={m.id}>
          {m.title}
        </option>
      ));
  }, [allMemories, single]);
  const [caption, setCaption] = useState('');
  const [galleryCaption, setGalleryCaption] = useState('');
  const [isFeatured, setIsFeatured] = useState(false);
  const [takenPrecision, setTakenPrecision] = useState<TakenPrecision>('unknown');
  const [takenAt, setTakenAt] = useState('');
  const [placeName, setPlaceName] = useState('');
  const [placeRegion, setPlaceRegion] = useState('');
  const [placeLat, setPlaceLat] = useState('');
  const [placeLng, setPlaceLng] = useState('');
  const [focal, setFocal] = useState<FocalPoint>({ x: 0.5, y: 0.5 });
  const [mobileFocal, setMobileFocal] = useState<FocalPoint | null>(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [quickMemoryId, setQuickMemoryId] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Batch edit state
  const [batchMemoryId, setBatchMemoryId] = useState('');
  const [batchAddTagIds, setBatchAddTagIds] = useState<string[]>([]);
  const [batchRemoveTagIds, setBatchRemoveTagIds] = useState<string[]>([]);
  const [batchFeatured, setBatchFeatured] = useState<'unchanged' | 'yes' | 'no'>('unchanged');
  const [batchPlaceName, setBatchPlaceName] = useState('');
  const [batchPlaceRegion, setBatchPlaceRegion] = useState('');
  const [batchDatePrecision, setBatchDatePrecision] = useState<'' | TakenPrecision>('');
  const [batchTakenAt, setBatchTakenAt] = useState('');

  useEffect(() => {
    setErrMsg(null);
    if (!single) return;
    setCaption(single.caption);
    setGalleryCaption(single.galleryCaption ?? '');
    setIsFeatured(single.isFeatured);
    setTakenPrecision(single.takenPrecision);
    setTakenAt(single.takenAt ?? '');
    setPlaceName(single.place?.name ?? '');
    setPlaceRegion(single.place?.region ?? '');
    setPlaceLat(
      single.place?.coordSource === 'manual_confirmed' && single.place?.lat !== undefined
        ? String(single.place.lat)
        : '',
    );
    setPlaceLng(
      single.place?.coordSource === 'manual_confirmed' && single.place?.lng !== undefined
        ? String(single.place.lng)
        : '',
    );
    setFocal(single.focal);
    setMobileFocal(single.mobileFocal ?? null);
    setTagIds(single.tagRefs.map((t) => t.id));
    setQuickMemoryId('');
  }, [single]);

  if (selectedAssets.length === 0) {
    if (targetLookupState && targetLookupState.status !== 'idle') {
      if (targetLookupState.status === 'loading') {
        return (
          <div className="st-inspector-empty" data-testid="studio-inspector-loading" role="status" aria-live="polite">
            <p className="st-inspector-empty__title">正在定位目标照片…</p>
            <p className="st-inspector-empty__desc">
              目标不在当前已加载列表中，正在按受控 ID 详情接口读取完整属性。
            </p>
          </div>
        );
      }

      const heading =
        targetLookupState.status === 'in_trash'
          ? '目标照片位于回收站'
          : targetLookupState.status === 'invalid_id'
            ? '目标照片标识无效'
            : targetLookupState.status === 'not_found'
              ? '未找到目标照片'
              : '目标照片加载失败';

      return (
        <div
          className="st-inspector-empty"
          data-testid={`studio-inspector-${targetLookupState.status}`}
          role="alert"
        >
          <p className="st-inspector-empty__title">{heading}</p>
          <p className="st-inspector-empty__desc">{targetLookupState.message}</p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '10px' }}>
            {targetLookupState.status === 'in_trash' && onOpenTrash && (
              <button
                type="button"
                className="st-btn st-btn--primary st-btn--sm"
                data-testid="studio-inspector-open-trash"
                onClick={onOpenTrash}
              >
                前往回收站查看
              </button>
            )}
            {targetLookupState.status === 'error' && (
              <button
                type="button"
                className="st-btn st-btn--primary st-btn--sm"
                data-testid="studio-inspector-retry"
                onClick={targetLookupState.onRetry}
              >
                重新加载
              </button>
            )}
            <button
              type="button"
              className="st-btn st-btn--ghost st-btn--sm"
              data-testid="studio-inspector-clear-missing"
              onClick={onClearSelection}
            >
              清除选择
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="st-inspector-empty">
        <p className="st-inspector-empty__title">属性检查器</p>
        <p className="st-inspector-empty__desc">
          在左侧网格点选单张照片查看与编辑属性，或勾选多张照片执行批量整理。
        </p>
      </div>
    );
  }

  // Multi-selection batch inspector
  if (!single) {
    const toggleBatchTag = (id: string, list: string[], setter: (v: string[]) => void) => {
      setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
    };

    const handleApplyBatch = async () => {
      setErrMsg(null);
      try {
        const res = await batchUpdate.mutateAsync({
          assetIds: selectedAssets.map((a) => a.id),
          ...(batchAddTagIds.length > 0 ? { addTagIds: batchAddTagIds } : {}),
          ...(batchRemoveTagIds.length > 0 ? { removeTagIds: batchRemoveTagIds } : {}),
          ...(batchMemoryId ? { addToMemoryId: batchMemoryId } : {}),
          ...(batchFeatured !== 'unchanged' ? { isFeatured: batchFeatured === 'yes' } : {}),
          ...(batchPlaceName.trim()
            ? { placeName: batchPlaceName.trim(), placeRegion: batchPlaceRegion.trim() || null }
            : {}),
          ...(batchDatePrecision
            ? {
                takenPrecision: batchDatePrecision,
                takenAt: batchDatePrecision === 'unknown' ? null : batchTakenAt.trim() || null,
              }
            : {}),
        });
        setBatchAddTagIds([]);
        setBatchRemoveTagIds([]);
        setBatchMemoryId('');
        setBatchFeatured('unchanged');
        setBatchPlaceName('');
        setBatchPlaceRegion('');
        setBatchDatePrecision('');
        setBatchTakenAt('');
        onNotify(`已批量更新 ${res.updatedCount} 张照片属性`);
      } catch (err) {
        setErrMsg(err instanceof Error ? err.message : '批量更新失败');
      }
    };

    return (
      <div className="st-inspector-body">
        <div className="st-inspector-head">
          <div>
            <h3>批量整理 · 已选 {selectedAssets.length} 张</h3>
            <p className="st-muted">仅修改下方填写或勾选的字段，其余保持不变</p>
          </div>
          <button type="button" className="st-mini-btn" onClick={onClearSelection}>
            取消选择
          </button>
        </div>

        <div className="st-batch-thumbs">
          {selectedAssets.slice(0, 6).map((a) => (
            <img key={a.id} src={a.thumb} alt="" />
          ))}
          {selectedAssets.length > 6 && (
            <span className="st-batch-thumbs__more">+{selectedAssets.length - 6}</span>
          )}
        </div>

        <section className="st-insp-sec">
          <span className="st-insp-sec__title">加入记忆事件</span>
          <label className="st-field">
            <select value={batchMemoryId} onChange={(e) => setBatchMemoryId(e.target.value)}>
              <option value="">不变更记忆关联</option>
              {memorySelectOptions}
            </select>
          </label>
        </section>

        <section className="st-insp-sec">
          <span className="st-insp-sec__title">精选摄影状态</span>
          <select
            className="st-select"
            value={batchFeatured}
            onChange={(e) => setBatchFeatured(e.target.value as 'unchanged' | 'yes' | 'no')}
          >
            <option value="unchanged">保持原样</option>
            <option value="yes">全部设为精选摄影</option>
            <option value="no">全部取消精选摄影</option>
          </select>
        </section>

        <section className="st-insp-sec">
          <span className="st-insp-sec__title">批量添加标签</span>
          <div className="st-chip-wrap">
            {allTags.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`st-chip ${batchAddTagIds.includes(t.id) ? 'is-active' : ''}`}
                onClick={() => toggleBatchTag(t.id, batchAddTagIds, setBatchAddTagIds)}
              >
                + {t.name}
              </button>
            ))}
            {allTags.length === 0 && <span className="st-muted">暂无可用标签</span>}
          </div>
        </section>

        {allTags.length > 0 && (
          <section className="st-insp-sec">
            <span className="st-insp-sec__title">批量移除标签</span>
            <div className="st-chip-wrap">
              {allTags.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`st-chip ${batchRemoveTagIds.includes(t.id) ? 'is-danger' : ''}`}
                  onClick={() => toggleBatchTag(t.id, batchRemoveTagIds, setBatchRemoveTagIds)}
                >
                  − {t.name}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="st-insp-sec">
          <span className="st-insp-sec__title">批量补充地点（留空不改）</span>
          <label className="st-field">
            <span>地点名称</span>
            <input
              value={batchPlaceName}
              onChange={(e) => setBatchPlaceName(e.target.value)}
              placeholder="例如：香港 / 松山湖"
            />
          </label>
          <label className="st-field">
            <span>所属区域（可选）</span>
            <input
              value={batchPlaceRegion}
              onChange={(e) => setBatchPlaceRegion(e.target.value)}
              placeholder="例如：广东 · 东莞"
            />
          </label>
        </section>

        <section className="st-insp-sec">
          <span className="st-insp-sec__title">批量修改照片拍摄日期（用户确认）</span>
          <p className="st-muted">
            仅更新所选照片自身的拍摄时间，不会修改所属记忆事件的日期，也不会覆盖原始 EXIF 备份。
          </p>
          <label className="st-field">
            <span>日期精度</span>
            <select
              value={batchDatePrecision}
              data-testid="studio-batch-date-precision"
              onChange={(e) => setBatchDatePrecision(e.target.value as '' | TakenPrecision)}
            >
              <option value="">保持原样</option>
              <option value="unknown">标记为拍摄日期未知</option>
              <option value="year">精确到年 (YYYY)</option>
              <option value="month">精确到月 (YYYY-MM)</option>
              <option value="day">精确到日 (YYYY-MM-DD)</option>
            </select>
          </label>
          {batchDatePrecision && batchDatePrecision !== 'unknown' && (
            <label className="st-field">
              <span>用户确认拍摄日期</span>
              <input
                value={batchTakenAt}
                data-testid="studio-batch-taken-at"
                onChange={(e) => setBatchTakenAt(e.target.value)}
                placeholder={
                  batchDatePrecision === 'year'
                    ? '2026'
                    : batchDatePrecision === 'month'
                      ? '2026-06'
                      : '2026-06-15'
                }
              />
            </label>
          )}
        </section>

        {errMsg && <p className="st-error-text">{errMsg}</p>}

        <button
          type="button"
          className="st-btn st-btn--primary st-btn--full"
          disabled={batchUpdate.isPending}
          data-testid="studio-batch-apply"
          onClick={handleApplyBatch}
        >
          <Check size={15} />
          <span>{batchUpdate.isPending ? '应用中…' : `应用到 ${selectedAssets.length} 张照片`}</span>
        </button>
      </div>
    );
  }

  // Single photo inspector
  const previewThumb =
    single.variants.find((v) => v.purpose === 'preview')?.src ?? single.thumb;

  const handleSaveSingle = async () => {
    setErrMsg(null);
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
    } else if (single.place?.coordSource === 'manual_confirmed') {
      parsedLat = null;
      parsedLng = null;
    }

    try {
      const normalizedTakenAt = takenPrecision === 'unknown' ? null : takenAt.trim() || null;
      const dateChanged =
        takenPrecision !== single.takenPrecision || normalizedTakenAt !== (single.takenAt ?? null);
      await updateAsset.mutateAsync({
        assetId: single.id,
        patch: {
          caption,
          galleryCaption: galleryCaption.trim() || null,
          isFeatured,
          focal,
          mobileFocal,
          tagIds,
          ...(dateChanged
            ? {
                takenPrecision,
                takenAt: normalizedTakenAt,
              }
            : {}),
          placeName: placeName.trim() || null,
          placeRegion: placeRegion.trim() || null,
          ...(parsedLat !== undefined ? { placeLat: parsedLat, placeLng: parsedLng } : {}),
        },
      });
      onNotify('已保存照片属性');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleRestoreExifDate = async () => {
    setErrMsg(null);
    try {
      await updateAsset.mutateAsync({
        assetId: single.id,
        patch: { restoreExifDate: true },
      });
      onNotify('已恢复 EXIF 原始拍摄日期');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '恢复失败');
    }
  };

  const handleQuickAddTag = async () => {
    const clean = newTagName.trim();
    if (!clean) return;
    setErrMsg(null);
    try {
      const created = await createTag.mutateAsync({ name: clean, category: 'general' });
      const next = [...new Set([...tagIds, created.id])];
      setTagIds(next);
      setNewTagName('');
      await updateAsset.mutateAsync({ assetId: single.id, patch: { tagIds: next } });
      onNotify(`已创建并关联标签 #${created.name}`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '创建标签失败');
    }
  };

  return (
    <div className="st-inspector-body" data-inspector-asset-id={single.id}>
      {isOutsideCurrentList && (
        <div
          className="st-insp-sec"
          data-testid="studio-inspector-external-target"
          style={{
            background: 'rgba(242, 195, 143, 0.08)',
            border: '1px solid rgba(242, 195, 143, 0.24)',
            borderRadius: '10px',
            padding: '10px 12px',
          }}
        >
          <span className="st-insp-sec__title" style={{ color: '#f2c38f' }}>
            已按深链直连定位目标照片
          </span>
          <p className="st-muted" style={{ margin: '4px 0 8px' }}>
            该照片位于当前分页列表之外，已通过受控详情接口载入完整属性，可直接编辑、保存或移入回收站。
          </p>
          {onLocateInLibrary && (single.originalFilename || single.caption) && (
            <button
              type="button"
              className="st-mini-btn"
              data-testid="studio-inspector-locate-in-list"
              onClick={() => onLocateInLibrary(single)}
            >
              在列表中筛选定位
            </button>
          )}
        </div>
      )}
      <div className="st-inspector-head">
        <div className="st-inspector-filename" title={single.originalFilename ?? single.id}>
          {single.originalFilename ?? single.id}
        </div>
        <button
          type="button"
          className="st-mini-btn"
          title="放大预览与原件详情"
          onClick={() => onOpenPreview(single)}
        >
          <Expand size={13} />
          <span>预览</span>
        </button>
      </div>

      <section className="st-insp-sec">
        <FocalPointPicker
          imageSrc={previewThumb}
          aspectRatio={single.aspectRatio}
          desktopFocal={focal}
          mobileFocal={mobileFocal}
          onChangeDesktop={setFocal}
          onChangeMobile={setMobileFocal}
        />
      </section>

      <section className="st-insp-sec">
        <div className="st-insp-sec__row">
          <span className="st-insp-sec__title">精选与说明</span>
          <button
            type="button"
            className={`st-toggle-pill ${isFeatured ? 'is-active' : ''}`}
            data-testid="studio-photo-featured-toggle"
            onClick={() => setIsFeatured((v) => !v)}
          >
            <Star size={12} />
            <span>{isFeatured ? '已设为精选摄影' : '设为精选摄影'}</span>
          </button>
        </div>

        <label className="st-field">
          <span>图注说明</span>
          <textarea
            rows={2}
            value={caption}
            maxLength={300}
            placeholder="可选：补充画面记录（不自动虚构内容）"
            onChange={(e) => setCaption(e.target.value)}
          />
        </label>

        {isFeatured && (
          <label className="st-field">
            <span>摄影艺术馆策展说明（可选）</span>
            <textarea
              rows={2}
              value={galleryCaption}
              maxLength={300}
              placeholder="可选：在精选摄影艺术馆中呈现的作品策展短语"
              onChange={(e) => setGalleryCaption(e.target.value)}
            />
          </label>
        )}
      </section>

      <section className="st-insp-sec">
        <span className="st-insp-sec__title">
          <Tag size={12} /> 照片级标签
        </span>
        <div className="st-chip-wrap">
          {allTags.map((t) => {
            const active = tagIds.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                className={`st-chip ${active ? 'is-active' : ''}`}
                onClick={() =>
                  setTagIds((prev) =>
                    prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                  )
                }
              >
                #{t.name}
              </button>
            );
          })}
        </div>
        <div className="st-inline-add">
          <input
            value={newTagName}
            maxLength={32}
            placeholder="新建并添加标签…"
            onChange={(e) => setNewTagName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleQuickAddTag();
              }
            }}
          />
          <button
            type="button"
            className="st-mini-btn"
            disabled={!newTagName.trim() || createTag.isPending}
            onClick={handleQuickAddTag}
          >
            <Plus size={12} />
            <span>添加</span>
          </button>
        </div>
      </section>

      <section className="st-insp-sec">
        <div className="st-insp-sec__row">
          <span className="st-insp-sec__title">拍摄时间与地点</span>
          <span
            className={`st-source-badge is-${single.takenSource}`}
            data-testid="studio-photo-date-source"
          >
            {TAKEN_SOURCE_LABEL[single.takenSource]}
          </span>
        </div>

        <div className="st-row-2">
          <label className="st-field">
            <span>时间精度</span>
            <select
              value={takenPrecision}
              data-testid="studio-photo-date-precision"
              onChange={(e) => setTakenPrecision(e.target.value as TakenPrecision)}
            >
              <option value="unknown">拍摄日期未知</option>
              <option value="year">年份</option>
              <option value="month">年月</option>
              <option value="day">日期</option>
              <option value="exact">精确时间</option>
            </select>
          </label>
          {takenPrecision !== 'unknown' && (
            <label className="st-field">
              <span>拍摄时间</span>
              <input
                value={takenAt}
                data-testid="studio-photo-taken-at"
                onChange={(e) => setTakenAt(e.target.value)}
                placeholder={
                  takenPrecision === 'year'
                    ? 'YYYY'
                    : takenPrecision === 'month'
                      ? 'YYYY-MM'
                      : 'YYYY-MM-DD'
                }
              />
            </label>
          )}
        </div>

        {single.exifTakenAt && single.takenSource === 'manual' && (
          <div className="st-date-ref-box">
            <span>
              EXIF 原始拍摄日期：<strong className="st-mono">{single.exifTakenAt}</strong>
            </span>
            <button
              type="button"
              className="st-mini-btn"
              disabled={updateAsset.isPending}
              data-testid="studio-restore-exif-date"
              onClick={handleRestoreExifDate}
            >
              <RotateCcw size={11} />
              <span>恢复 EXIF 原始日期</span>
            </button>
          </div>
        )}

        {single.memoryDateRef && (
          <div className="st-date-ref-box is-ref" data-testid="studio-memory-date-ref">
            <span>
              所属记忆「{single.memoryDateRef.memoryTitle}」事件日期参考：
              <strong>{single.memoryDateRef.label}</strong>（仅作参考，不冒充照片拍摄日期）
            </span>
          </div>
        )}
        <div className="st-row-2">
          <label className="st-field">
            <span>地点名称</span>
            <input
              value={placeName}
              onChange={(e) => setPlaceName(e.target.value)}
              placeholder="如：香港"
            />
          </label>
          <label className="st-field">
            <span>区域（可选）</span>
            <input
              value={placeRegion}
              onChange={(e) => setPlaceRegion(e.target.value)}
              placeholder="如：中国香港"
            />
          </label>
        </div>
        <div className="st-row-2">
          <label className="st-field">
            <span>手动纬度</span>
            <input
              value={placeLat}
              onChange={(e) => setPlaceLat(e.target.value)}
              placeholder="留空用参考坐标"
              inputMode="decimal"
            />
          </label>
          <label className="st-field">
            <span>手动经度</span>
            <input
              value={placeLng}
              onChange={(e) => setPlaceLng(e.target.value)}
              placeholder="如 114.1694"
              inputMode="decimal"
            />
          </label>
        </div>
        {single.place && (
          <div className="st-provenance">
            坐标来源：{COORD_SOURCE_LABEL[single.place.coordSource ?? 'unknown']} ·{' '}
            {GEO_PRECISION_LABEL[single.place.geoPrecision ?? 'unknown']}
          </div>
        )}
      </section>

      {errMsg && <p className="st-error-text">{errMsg}</p>}

      <button
        type="button"
        className="st-btn st-btn--primary st-btn--full"
        disabled={updateAsset.isPending}
        data-testid="studio-photo-save"
        onClick={handleSaveSingle}
      >
        <Check size={15} />
        <span>{updateAsset.isPending ? '保存中…' : '保存照片属性'}</span>
      </button>

      <section className="st-insp-sec st-insp-sec--divider">
        <span className="st-insp-sec__title">所属记忆事件</span>
        {single.linkedMemories.length === 0 ? (
          <p className="st-muted">尚未归入任何记忆事件</p>
        ) : (
          <div className="st-linked-list">
            {single.linkedMemories.map((m) => (
              <div key={m.id} className="st-linked-row">
                <div>
                  <span className="st-linked-row__title">{m.title}</span>
                  {m.isCover && <span className="st-badge st-badge--accent">封面</span>}
                </div>
                <button
                  type="button"
                  className="st-mini-btn st-mini-btn--warn"
                  title="仅解除与该记忆的关联，不会删除照片原件"
                  disabled={unlinkFromMemory.isPending}
                  onClick={async () => {
                    await unlinkFromMemory.mutateAsync({ idOrSlug: m.id, assetId: single.id });
                    onNotify(`已从「${m.title}」移出关联（原件保留在媒体库）`);
                  }}
                >
                  <Unlink size={12} />
                  <span>移出</span>
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="st-inline-add">
          <select
            value={quickMemoryId}
            onChange={(e) => setQuickMemoryId(e.target.value)}
          >
            <option value="">关联到记忆事件…</option>
            {unlinkedMemoryOptions}
          </select>
          <button
            type="button"
            className="st-mini-btn"
            disabled={!quickMemoryId || addToMemory.isPending}
            onClick={async () => {
              await addToMemory.mutateAsync({ idOrSlug: quickMemoryId, assetIds: [single.id] });
              setQuickMemoryId('');
              onNotify('已关联到记忆事件');
            }}
          >
            <FolderPlus size={12} />
            <span>关联</span>
          </button>
        </div>
      </section>

      <section className="st-insp-sec st-insp-sec--divider">
        <span className="st-insp-sec__title">原件与环境光数据（只读）</span>
        <dl className="st-kv">
          <dt>尺寸</dt>
          <dd className="st-mono">
            {single.width} × {single.height}
          </dd>
          <dt>原件</dt>
          <dd className="st-mono">
            {(single.originalFormat ?? '—').toUpperCase()} · {formatByteSize(single.originalByteSize)}
          </dd>
          <dt>校验</dt>
          <dd className="st-mono" title={single.originalSha256 ?? ''}>
            {single.originalSha256 ? `${single.originalSha256.slice(0, 14)}…` : '—'}
          </dd>
          <dt>拍摄</dt>
          <dd>
            {formatTakenAt(single.takenAt, single.takenPrecision, single.takenTzOffset)}（
            {TAKEN_SOURCE_LABEL[single.takenSource]}）
          </dd>
          {single.exif?.model && (
            <>
              <dt>相机</dt>
              <dd>{[single.exif.make, single.exif.model].filter(Boolean).join(' ')}</dd>
            </>
          )}
        </dl>
        {single.ambientPalette && (
          <div className="st-swatches" style={{ marginTop: 8 }}>
            {(
              [
                ['主色', single.ambientPalette.primary],
                ['辅色', single.ambientPalette.secondary],
                ['高光', single.ambientPalette.highlight],
                ['暗部', single.ambientPalette.shadow],
              ] as const
            ).map(([label, rgb]) => (
              <div key={label} className="st-swatch">
                <span
                  className="st-swatch__dot"
                  style={{ background: `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` }}
                />
                <span>{label}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {onRequestDeleteAsset && (
        <section className="st-insp-sec st-insp-sec--divider">
          <span className="st-insp-sec__title">档案管理（可恢复）</span>
          <p className="st-muted">
            移入回收站不会删除保险库原始文件，可随时从左侧「回收站」一键恢复。
          </p>
          <button
            type="button"
            className="st-btn st-btn--danger-ghost st-btn--full"
            data-testid="studio-photo-move-to-trash"
            onClick={() => onRequestDeleteAsset(single.id)}
          >
            <Trash2 size={14} />
            <span>将照片移入回收站</span>
          </button>
        </section>
      )}
    </div>
  );
});
