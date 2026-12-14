import { useMemo, useState } from 'react';
import {
  CheckSquare,
  Film,
  Image as ImageIcon,
  Music2,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useRestoreTrashItems, useStudioTrash } from '../../data/studioClient';
import { formatByteSize } from '../../../shared/format';
import type { TrashEntityType, TrashItemDTO } from '../../../shared/types';

interface StudioTrashWorkspaceProps {
  onNotify: (msg: string) => void;
}

const TYPE_LABEL: Record<TrashEntityType, string> = {
  asset: '照片资产',
  memory: '记忆事件',
  audio: '私人音频',
};

function itemKey(item: Pick<TrashItemDTO, 'entityType' | 'entityId'>): string {
  return `${item.entityType}:${item.entityId}`;
}

export function StudioTrashWorkspace({ onNotify }: StudioTrashWorkspaceProps) {
  const { data: trash, isLoading } = useStudioTrash(true);
  const restoreMut = useRestoreTrashItems();

  const [filterType, setFilterType] = useState<'all' | TrashEntityType>('all');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [lastWarnings, setLastWarnings] = useState<string[]>([]);

  const items = useMemo(() => trash?.items ?? [], [trash?.items]);
  const filtered = useMemo(
    () => (filterType === 'all' ? items : items.filter((i) => i.entityType === filterType)),
    [items, filterType],
  );

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handleRestore = async (targets: Array<{ entityType: TrashEntityType; entityId: string }>) => {
    if (targets.length === 0) return;
    setLastWarnings([]);
    try {
      const res = await restoreMut.mutateAsync(targets);
      const warns = res.items.flatMap((it) => it.warnings);
      setLastWarnings(warns);
      setSelectedKeys((prev) => {
        const done = new Set(targets.map((t) => itemKey(t)));
        return prev.filter((k) => !done.has(k));
      });
      onNotify(
        warns.length > 0
          ? `已恢复 ${res.restoredCount} 项（另有 ${warns.length} 条关联提示）`
          : `已成功恢复 ${res.restoredCount} 项档案内容`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复失败');
    }
  };

  if (isLoading) {
    return <div className="st-empty-state st-empty-state--tall">正在加载回收站…</div>;
  }

  return (
    <div className="st-curation-page" data-testid="studio-trash-workspace">
      <div className="st-curation-header">
        <div>
          <h2>回收站与安全恢复</h2>
          <p className="st-muted">
            已移入回收站的照片、记忆事件与私人音频均保留保险库原件，前台浏览与搜索已自动排除，随时可单项或批量恢复。
          </p>
        </div>
        <div className="st-curation-actions">
          <span className="st-pill-subtle">
            共 {trash?.counts.total ?? 0} 项 · 占用 {formatByteSize(trash?.totalByteSize ?? 0)}
          </span>
        </div>
      </div>

      <div className="st-safety-note">
        <ShieldCheck size={16} />
        <span>
          {trash?.policyNote ??
            '回收站不设自动清空期限，不自动删除任何个人照片或音频；永久物理删除暂不对普通操作开放。'}
        </span>
      </div>

      {lastWarnings.length > 0 && (
        <div className="st-warn-banner" role="status" data-testid="trash-restore-warnings">
          <strong>恢复关联提示：</strong>
          <ul>
            {lastWarnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="st-filter-strip st-filter-strip--inline">
        <div className="st-seg">
          {(
            [
              ['all', `全部 (${trash?.counts.total ?? 0})`],
              ['asset', `照片 (${trash?.counts.assets ?? 0})`],
              ['memory', `记忆 (${trash?.counts.memories ?? 0})`],
              ['audio', `音频 (${trash?.counts.audio ?? 0})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`st-seg__btn ${filterType === key ? 'is-active' : ''}`}
              onClick={() => setFilterType(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {filtered.length > 0 && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="st-mini-btn"
              onClick={() =>
                setSelectedKeys(
                  selectedKeys.length === filtered.length ? [] : filtered.map((i) => itemKey(i)),
                )
              }
            >
              <CheckSquare size={12} />
              <span>{selectedKeys.length === filtered.length ? '取消全选' : '全选当前'}</span>
            </button>
            {selectedKeys.length > 0 && (
              <button
                type="button"
                className="st-btn st-btn--primary st-btn--sm"
                disabled={restoreMut.isPending}
                data-testid="trash-batch-restore"
                onClick={() => {
                  const targets = filtered
                    .filter((i) => selectedKeys.includes(itemKey(i)))
                    .map((i) => ({ entityType: i.entityType, entityId: i.entityId }));
                  void handleRestore(targets);
                }}
              >
                <RotateCcw size={14} />
                <span>批量恢复 ({selectedKeys.length})</span>
              </button>
            )}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="st-panel">
          <div className="st-empty-state st-empty-state--tall">
            <Trash2 size={28} className="st-muted" />
            <h3>回收站为空</h3>
            <p className="st-muted">
              移入回收站的照片、记忆事件或私人音频将集中展示在这里，支持一键恢复原有配置与关联。
            </p>
          </div>
        </div>
      ) : (
        <div className="st-trash-list">
          {filtered.map((item) => {
            const key = itemKey(item);
            const checked = selectedKeys.includes(key);
            return (
              <div
                key={key}
                className={`st-trash-row ${checked ? 'is-selected' : ''}`}
                data-testid={`trash-item-${item.entityType}-${item.entityId}`}
              >
                <label className="st-trash-row__check">
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={`选择 ${item.title}`}
                    onChange={() => toggleKey(key)}
                  />
                </label>

                <div className="st-trash-row__thumb">
                  {item.thumbUrl ? (
                    <img src={item.thumbUrl} alt="" loading="lazy" />
                  ) : item.entityType === 'memory' ? (
                    <Film size={20} className="st-muted" />
                  ) : item.entityType === 'audio' ? (
                    <Music2 size={20} className="st-muted" />
                  ) : (
                    <ImageIcon size={20} className="st-muted" />
                  )}
                </div>

                <div className="st-trash-row__main">
                  <div className="st-trash-row__title-line">
                    <strong>{item.title}</strong>
                    <span className="st-pill-subtle">{TYPE_LABEL[item.entityType]}</span>
                    <span className="st-muted st-mono">
                      删除于 {item.deletedAt.replace('T', ' ').slice(0, 19)}
                    </span>
                  </div>
                  <div className="st-trash-row__meta">
                    <span>原位置：{item.originalLocation}</span>
                    <span>·</span>
                    <span>{item.metaSummary}</span>
                  </div>
                  {item.restorationHints.length > 0 && (
                    <div className="st-trash-row__hints">
                      {item.restorationHints.map((h, i) => (
                        <span key={i} className="st-pill-tiny" style={{ maxWidth: 'none' }}>
                          {h}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="st-trash-row__actions">
                  <button
                    type="button"
                    className="st-btn st-btn--primary st-btn--sm"
                    disabled={restoreMut.isPending}
                    data-testid={`trash-restore-${item.entityId}`}
                    onClick={() =>
                      void handleRestore([
                        { entityType: item.entityType, entityId: item.entityId },
                      ])
                    }
                  >
                    <RotateCcw size={13} />
                    <span>恢复</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
