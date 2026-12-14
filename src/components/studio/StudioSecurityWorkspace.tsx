import { useState } from 'react';
import { Lock, ScrollText, ShieldCheck } from 'lucide-react';
import { useStudioSecurityOverview } from '../../data/studioClient';
import type { AuditLogCategory } from '../../../shared/types';

const CATEGORY_LABEL: Record<AuditLogCategory | 'all', string> = {
  all: '全部记录',
  import: '批量导入',
  trash: '删除与恢复',
  config: '配置修改',
  backup: '备份操作',
  restore: '恢复操作',
  health: '健康检查',
  security: '安全设置',
};

export function StudioSecurityWorkspace() {
  const [category, setCategory] = useState<AuditLogCategory | 'all'>('all');
  const { data: security, isLoading } = useStudioSecurityOverview(category, true);

  if (isLoading || !security) {
    return <div className="st-empty-state st-empty-state--tall">正在加载安全策略与操作记录…</div>;
  }

  return (
    <div className="st-curation-page" data-testid="studio-security-workspace">
      <div className="st-curation-header">
        <div>
          <h2>权限边界与操作记录</h2>
          <p className="st-muted">
            MOMENTS 保持默认私有隔离（private_only）与仅本机监听；操作记录仅保存必要的本地审计摘要，严禁记录明文密码、会话令牌或精确坐标。
          </p>
        </div>
      </div>

      <div className="st-storage-grid">
        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <Lock size={15} />
            <span>站点访问隔离模式</span>
          </div>
          <strong>{security.privateOnlyEnforced ? 'private_only（已锁定私有）' : security.accessMode}</strong>
          <span className="st-muted">未登录请求一律返回 401，不开启公网分享或第三方登录</span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <ShieldCheck size={15} />
            <span>服务监听与数据目录</span>
          </div>
          <strong className="st-mono">
            {security.hostBinding}:{security.port}
          </strong>
          <span className="st-muted st-mono" title={security.dataDir}>
            {security.dataDir}
          </span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <ShieldCheck size={15} />
            <span>高风险删除保护</span>
          </div>
          <strong>永久物理删除：已禁用</strong>
          <span className="st-muted">自动清空回收站：已禁用 · 活跃所有者会话：{security.activeSessionCount}</span>
        </div>
      </div>

      <section className="st-panel">
        <div className="st-panel__head st-panel__head--row">
          <div>
            <h3>
              <ScrollText size={15} /> 本地操作记录（共 {security.totalLogs} 条）
            </h3>
            <p className="st-muted">
              覆盖批量导入、移入回收站与恢复、配置修改、备份校验、恢复预演及完整性检查。
            </p>
          </div>
          <div className="st-seg">
            {(
              ['all', 'import', 'trash', 'config', 'backup', 'restore', 'health'] as const
            ).map((k) => (
              <button
                key={k}
                type="button"
                className={`st-seg__btn ${category === k ? 'is-active' : ''}`}
                onClick={() => setCategory(k)}
              >
                {CATEGORY_LABEL[k]}
              </button>
            ))}
          </div>
        </div>

        {security.logs.length === 0 ? (
          <div className="st-empty-state">当前分类下暂无操作记录。</div>
        ) : (
          <div className="st-audit-list">
            {security.logs.map((log) => (
              <div key={log.id} className="st-audit-row" data-testid={`audit-row-${log.action}`}>
                <span
                  className={`st-status-pill ${
                    log.status === 'ok'
                      ? 'is-imported'
                      : log.status === 'failed'
                        ? 'is-failed'
                        : 'is-deduplicated'
                  }`}
                >
                  {CATEGORY_LABEL[log.category] ?? log.category}
                </span>
                <span className="st-mono st-muted">
                  {log.createdAt.replace('T', ' ').slice(0, 19)}
                </span>
                <span className="st-audit-row__summary">{log.summary}</span>
                <span className="st-mono st-muted st-audit-row__action">{log.action}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
