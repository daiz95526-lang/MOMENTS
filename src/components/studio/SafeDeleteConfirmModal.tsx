import { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck, Trash2, X } from 'lucide-react';
import { useFetchDeleteImpact, useSoftDeleteEntity } from '../../data/studioClient';
import { CINEMA_THEMES } from '../../../shared/cinema';
import type { TrashEntityType, TrashImpactDTO } from '../../../shared/types';

interface SafeDeleteConfirmModalProps {
  target: { entityType: TrashEntityType; entityId: string } | null;
  onClose: () => void;
  onDeleted: (impact: TrashImpactDTO) => void;
}

const ENTITY_LABEL: Record<TrashEntityType, string> = {
  asset: '照片资产',
  memory: '记忆事件',
  audio: '私人音频',
};

export function SafeDeleteConfirmModal({
  target,
  onClose,
  onDeleted,
}: SafeDeleteConfirmModalProps) {
  const fetchImpact = useFetchDeleteImpact();
  const softDelete = useSoftDeleteEntity();
  const [impact, setImpact] = useState<TrashImpactDTO | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!target) {
      setImpact(null);
      setErrMsg(null);
      return;
    }
    let cancelled = false;
    setImpact(null);
    setErrMsg(null);
    fetchImpact
      .mutateAsync(target)
      .then((res) => {
        if (!cancelled) setImpact(res);
      })
      .catch((err) => {
        if (!cancelled) setErrMsg(err instanceof Error ? err.message : '无法获取删除影响范围');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.entityType, target?.entityId]);

  if (!target) return null;

  const handleConfirm = async () => {
    setErrMsg(null);
    try {
      const res = await softDelete.mutateAsync(target);
      onDeleted(res.impact);
      onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '移入回收站失败');
    }
  };

  return (
    <div
      className="st-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="移入回收站确认"
      onClick={(e) => {
        if (e.target === e.currentTarget && !softDelete.isPending) onClose();
      }}
    >
      <div className="st-modal st-delete-modal glass-strong" data-testid="safe-delete-modal">
        <div className="st-modal__head">
          <div>
            <h2 className="st-modal__title">
              将{ENTITY_LABEL[target.entityType]}移入回收站
            </h2>
            <p className="st-modal__sub">
              可随时从回收站恢复 · 保险库原始文件不会被物理删除
            </p>
          </div>
          <button
            type="button"
            className="st-icon-btn"
            aria-label="关闭"
            disabled={softDelete.isPending}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="st-modal__body">
          {fetchImpact.isPending && !impact && (
            <div className="st-empty-state">正在检查关联记忆、首页策展与影片引用…</div>
          )}

          {errMsg && <p className="st-error-text">{errMsg}</p>}

          {impact && (
            <div className="st-impact-box">
              <div className="st-impact-target">
                <strong>{impact.title}</strong>
                {impact.subtitle && <span className="st-muted">{impact.subtitle}</span>}
              </div>

              {(impact.affectedMemories.length > 0 ||
                impact.affectedHomeCuration ||
                impact.affectedFeaturedGallery ||
                impact.affectedCinemaConfigs.length > 0 ||
                impact.affectedAudioThemeSlot ||
                impact.linkedPhotoCount > 0) && (
                <div className="st-impact-warn">
                  <div className="st-impact-warn__title">
                    <AlertTriangle size={14} />
                    <span>影响范围提示</span>
                  </div>
                  <ul>
                    {impact.affectedMemories.length > 0 && (
                      <li>
                        关联记忆（{impact.affectedMemories.length} 组）：
                        {impact.affectedMemories
                          .map((m) => `${m.title}${m.isCover ? '（当前封面）' : ''}`)
                          .join('、')}
                      </li>
                    )}
                    {impact.linkedPhotoCount > 0 && (
                      <li>
                        该记忆包含 <strong>{impact.linkedPhotoCount} 张照片</strong>
                        （删除记忆不会删除照片，所有照片原件均完整保留在媒体库）。
                      </li>
                    )}
                    {impact.affectedFeaturedGallery && (
                      <li>当前处于「摄影艺术馆」精选作品列表中（移入回收站后自动隐藏）。</li>
                    )}
                    {impact.affectedHomeCuration && (
                      <li>当前被「首页策展」引用（移入回收站后首页将自动降级，不会出现空白）。</li>
                    )}
                    {impact.affectedCinemaConfigs.length > 0 && (
                      <li>
                        当前被 {impact.affectedCinemaConfigs.length} 组回忆影片配置引用（
                        {impact.affectedCinemaConfigs.map((c) => c.memoryTitle).join('、')}
                        ），放映时将安全回退。
                      </li>
                    )}
                    {impact.affectedAudioThemeSlot && (
                      <li>
                        当前绑定在「{CINEMA_THEMES[impact.affectedAudioThemeSlot].nameZh}
                        」电影主题槽位，移入回收站后该主题自动回退至内置备用音轨。
                      </li>
                    )}
                  </ul>
                </div>
              )}

              <div className="st-impact-safe">
                <div className="st-impact-safe__title">
                  <ShieldCheck size={14} />
                  <span>数据保护保证</span>
                </div>
                <ul>
                  {impact.reassuranceNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>

        <div className="st-modal__foot">
          <span className="st-muted">与「移出记忆 / 取消精选」不同，移入回收站会在全站隐藏该项目</span>
          <div className="st-modal__actions">
            <button
              type="button"
              className="st-btn st-btn--ghost"
              disabled={softDelete.isPending}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="st-btn st-btn--danger"
              disabled={!impact || softDelete.isPending}
              data-testid="safe-delete-confirm"
              onClick={handleConfirm}
            >
              <Trash2 size={15} />
              <span>{softDelete.isPending ? '处理中…' : '确认移入回收站'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
