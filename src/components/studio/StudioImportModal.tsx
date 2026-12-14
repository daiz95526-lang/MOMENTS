import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  CopyCheck,
  FileImage,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { uploadStudioPhotosBatch } from '../../data/studioClient';
import { formatByteSize } from '../../../shared/format';
import type { StudioTagDTO } from '../../../shared/types';

interface StudioImportModalProps {
  open: boolean;
  onClose: () => void;
  memories: Array<{ id: string; slug: string; title: string }>;
  tags: StudioTagDTO[];
  defaultMemoryId?: string;
}

interface QueueRow {
  key: string;
  file: File;
  status: 'queued' | 'uploading' | 'imported' | 'deduplicated' | 'rebuilt' | 'failed';
  message?: string;
  assetId?: string;
  sha256?: string;
}

export function StudioImportModal({
  open,
  onClose,
  memories,
  tags,
  defaultMemoryId,
}: StudioImportModalProps) {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [targetMemoryId, setTargetMemoryId] = useState(defaultMemoryId ?? '');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);

  if (!open) return null;

  const appendFiles = (list: FileList | File[]) => {
    const incoming = Array.from(list);
    if (incoming.length === 0) return;
    setQueue((prev) => [
      ...prev,
      ...incoming.map((file, i) => ({
        key: `${file.name}-${file.size}-${file.lastModified}-${Date.now()}-${i}`,
        file,
        status: 'queued' as const,
      })),
    ]);
  };

  const toggleTag = (id: string) => {
    setSelectedTagIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  const handleStartImport = async () => {
    const pendingIndices = queue
      .map((row, idx) => (row.status === 'queued' ? idx : -1))
      .filter((i) => i >= 0);
    if (pendingIndices.length === 0) return;

    setRunning(true);
    let doneCount = 0;

    for (const idx of pendingIndices) {
      setCurrentIdx(doneCount + 1);
      setQueue((prev) =>
        prev.map((row, i) =>
          i === idx ? { ...row, status: 'uploading', message: '校验与生成派生图…' } : row,
        ),
      );

      try {
        const res = await uploadStudioPhotosBatch([queue[idx].file], {
          memoryId: targetMemoryId || undefined,
          tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
        });
        const item = res.items[0];
        if (!item) {
          throw new Error('服务未返回导入结果');
        }
        setQueue((prev) =>
          prev.map((row, i) =>
            i === idx
              ? {
                  ...row,
                  status: item.status,
                  assetId: item.assetId,
                  sha256: item.sha256,
                  message:
                    item.status === 'imported'
                      ? '原件已无损归档并生成派生图'
                      : item.status === 'deduplicated'
                        ? 'SHA-256 重复文件，已跳过重复写入'
                        : item.status === 'rebuilt'
                          ? '原件已存在，已自动补建缺失派生图'
                          : item.originalSaved
                            ? item.errorMessage ||
                              '原件已无损归档，但派生图写入失败（可重新导入或重建派生图补齐）'
                            : item.errorMessage || '导入失败',
                }
              : row,
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '上传请求失败';
        setQueue((prev) =>
          prev.map((row, i) => (i === idx ? { ...row, status: 'failed', message: msg } : row)),
        );
      }
      doneCount++;
    }

    setRunning(false);
    await qc.invalidateQueries({ queryKey: ['studio'] });
    await qc.invalidateQueries({ queryKey: ['archive'] });
  };

  const counts = {
    total: queue.length,
    queued: queue.filter((r) => r.status === 'queued').length,
    imported: queue.filter((r) => r.status === 'imported').length,
    dedup: queue.filter((r) => r.status === 'deduplicated' || r.status === 'rebuilt').length,
    failed: queue.filter((r) => r.status === 'failed').length,
  };
  const finishedCount = counts.imported + counts.dedup + counts.failed;
  const pct = counts.total > 0 ? Math.round((finishedCount / counts.total) * 100) : 0;

  return (
    <div
      className="st-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="批量导入本地照片"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="st-modal st-import-modal glass-strong">
        <div className="st-modal__head">
          <div>
            <h2 className="st-modal__title">批量导入本地照片</h2>
            <p className="st-modal__sub">
              支持 JPEG / PNG / WebP / HEIC / AVIF · SHA-256 自动去重 · 自动生成无 EXIF 派生图
            </p>
          </div>
          <button
            type="button"
            className="st-icon-btn"
            aria-label="关闭导入窗口"
            disabled={running}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="st-modal__body">
          <div
            className={`st-dropzone ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!running && e.dataTransfer.files) appendFiles(e.dataTransfer.files);
            }}
            onClick={() => !running && inputRef.current?.click()}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif,.jpg,.jpeg,.png,.webp,.avif"
              className="sr-only"
              data-testid="studio-import-file-input"
              onChange={(e) => {
                if (e.target.files) appendFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Upload size={22} className="st-dropzone__icon" />
            <div className="st-dropzone__title">拖拽照片至此处，或点击选择本地文件</div>
            <div className="st-dropzone__hint">原件仅无损归档至仓库外本地保险库，绝不上传至任何外部服务</div>
          </div>

          <div className="st-import-opts">
            <label className="st-field">
              <span>导入后自动归入记忆（可选）</span>
              <select
                value={targetMemoryId}
                disabled={running}
                onChange={(e) => setTargetMemoryId(e.target.value)}
              >
                <option value="">仅导入媒体库（稍后整理）</option>
                {memories.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </label>

            {tags.length > 0 && (
              <div className="st-field">
                <span>导入时附加标签（可选）</span>
                <div className="st-chip-wrap">
                  {tags.slice(0, 16).map((t) => {
                    const active = selectedTagIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        disabled={running}
                        className={`st-chip ${active ? 'is-active' : ''}`}
                        onClick={() => toggleTag(t.id)}
                      >
                        #{t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {queue.length > 0 && (
            <div className="st-import-queue">
              <div className="st-import-progress-head">
                <span>
                  {running
                    ? `正在处理第 ${currentIdx} / ${counts.total} 个文件…`
                    : `队列共 ${counts.total} 个文件 · 成功 ${counts.imported} · 重复跳过 ${counts.dedup} · 失败 ${counts.failed}`}
                </span>
                <span className="st-mono">{pct}%</span>
              </div>
              <div className="st-progress-track">
                <div className="st-progress-fill" style={{ width: `${pct}%` }} />
              </div>

              <div className="st-queue-list">
                {queue.map((row) => (
                  <div key={row.key} className={`st-queue-row is-${row.status}`}>
                    <div className="st-queue-row__icon">
                      {row.status === 'uploading' ? (
                        <Loader2 size={15} className="st-spin" />
                      ) : row.status === 'imported' ? (
                        <CheckCircle2 size={15} />
                      ) : row.status === 'deduplicated' || row.status === 'rebuilt' ? (
                        <CopyCheck size={15} />
                      ) : row.status === 'failed' ? (
                        <AlertCircle size={15} />
                      ) : (
                        <FileImage size={15} />
                      )}
                    </div>
                    <div className="st-queue-row__main">
                      <div className="st-queue-row__name">
                        <span>{row.file.name}</span>
                        <span className="st-mono st-muted">{formatByteSize(row.file.size)}</span>
                      </div>
                      {row.message && <div className="st-queue-row__msg">{row.message}</div>}
                    </div>
                    <span className={`st-status-pill is-${row.status}`}>
                      {row.status === 'queued'
                        ? '待导入'
                        : row.status === 'uploading'
                          ? '处理中'
                          : row.status === 'imported'
                            ? '已导入'
                            : row.status === 'deduplicated'
                              ? '重复跳过'
                              : row.status === 'rebuilt'
                                ? '已补建'
                                : '失败'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="st-modal__foot">
          <div className="st-safety-note">
            <ShieldCheck size={14} />
            <span>原始文件只读保护 · SHA-256 校验 · 不修改本地源文件</span>
          </div>
          <div className="st-modal__actions">
            {queue.length > 0 && !running && (
              <button type="button" className="st-btn st-btn--ghost" onClick={() => setQueue([])}>
                清空列表
              </button>
            )}
            <button type="button" className="st-btn st-btn--ghost" disabled={running} onClick={onClose}>
              {finishedCount > 0 && counts.queued === 0 ? '完成' : '取消'}
            </button>
            <button
              type="button"
              className="st-btn st-btn--primary"
              disabled={running || counts.queued === 0}
              data-testid="studio-import-start"
              onClick={handleStartImport}
            >
              {running ? '导入中…' : `开始导入 (${counts.queued})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
