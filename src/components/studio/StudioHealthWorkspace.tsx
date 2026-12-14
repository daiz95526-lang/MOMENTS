import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  Image as ImageIcon,
  Music2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  useRebuildStudioDerivatives,
  useRunArchiveIntegrityCheck,
  useStudioStorageOverview,
} from '../../data/studioClient';
import { formatByteSize } from '../../../shared/format';
import type { DerivativeRebuildResultDTO, IntegrityCheckResultDTO } from '../../../shared/types';

interface StudioHealthWorkspaceProps {
  onNotify: (msg: string) => void;
}

export function StudioHealthWorkspace({ onNotify }: StudioHealthWorkspaceProps) {
  const { data: storage, isLoading } = useStudioStorageOverview(true);
  const runCheck = useRunArchiveIntegrityCheck();
  const rebuildDerivs = useRebuildStudioDerivatives();

  const [checkResult, setCheckResult] = useState<IntegrityCheckResultDTO | null>(null);
  const [rebuildResult, setRebuildResult] = useState<DerivativeRebuildResultDTO | null>(null);

  const handleRunCheck = async () => {
    try {
      const res = await runCheck.mutateAsync();
      setCheckResult(res);
      onNotify(res.summary);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '完整性检查失败');
    }
  };

  const handleRebuildDerivatives = async (assetIds?: string[]) => {
    try {
      const res = await rebuildDerivs.mutateAsync(assetIds);
      setRebuildResult(res);
      onNotify(
        res.requestedCount === 0
          ? '当前所有活跃照片的 WebP 派生图均完整，无需重建'
          : `已受控重建 ${res.rebuiltCount} 张照片的派生图（原件未修改）`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '派生图重建失败');
    }
  };

  if (isLoading || !storage) {
    return <div className="st-empty-state st-empty-state--tall">正在统计存储占用与健康状态…</div>;
  }

  return (
    <div className="st-curation-page" data-testid="studio-health-workspace">
      <div className="st-curation-header">
        <div>
          <h2>存储与档案健康管理</h2>
          <p className="st-muted">
            完整掌握私人保险库容量构成；「只读完整性检查」与「派生图受控重建」严格分离，绝不自动删除未引用文件或修改原件。
          </p>
        </div>
        <div className="st-curation-actions">
          <button
            type="button"
            className="st-btn st-btn--primary"
            disabled={runCheck.isPending}
            data-testid="studio-health-run-check"
            onClick={handleRunCheck}
          >
            <Activity size={14} className={runCheck.isPending ? 'st-spin' : ''} />
            <span>{runCheck.isPending ? '正在逐项校验 SHA-256…' : '运行只读完整性检查'}</span>
          </button>
        </div>
      </div>

      {/* Storage Overview Grid */}
      <div className="st-storage-grid">
        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <ImageIcon size={15} />
            <span>原始无损照片</span>
          </div>
          <strong className="st-mono">{formatByteSize(storage.originals.byteSize)}</strong>
          <span className="st-muted">
            活跃 {storage.originals.count} 张 · 共 {storage.originals.versionCount} 个物理版本
          </span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <Music2 size={15} />
            <span>私人音频原件</span>
          </div>
          <strong className="st-mono">{formatByteSize(storage.audio.byteSize)}</strong>
          <span className="st-muted">活跃 {storage.audio.count} 首主题/本地配乐</span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <RefreshCw size={15} />
            <span>WebP 派生缓存</span>
          </div>
          <strong className="st-mono">{formatByteSize(storage.derivatives.byteSize)}</strong>
          <span className="st-muted">{storage.derivatives.fileCount} 个可重建派生文件</span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <Database size={15} />
            <span>SQLite 档案数据库</span>
          </div>
          <strong className="st-mono">
            {formatByteSize(storage.database.byteSize + storage.database.walByteSize)}
          </strong>
          <span className="st-muted">
            主库 {formatByteSize(storage.database.byteSize)} · WAL{' '}
            {formatByteSize(storage.database.walByteSize)}
          </span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <HardDrive size={15} />
            <span>本地完整备份</span>
          </div>
          <strong className="st-mono">{formatByteSize(storage.backups.byteSize)}</strong>
          <span className="st-muted">
            共 {storage.backups.count} 份 · 最近：
            {storage.lastSuccessfulBackupAt ? storage.lastSuccessfulBackupAt.slice(0, 10) : '暂无'}
          </span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <Trash2 size={15} />
            <span>回收站占用</span>
          </div>
          <strong className="st-mono">{formatByteSize(storage.trash.byteSize)}</strong>
          <span className="st-muted">
            共 {storage.trash.itemCount} 项（照 {storage.trash.assetCount} · 忆 {storage.trash.memoryCount} ·
            音 {storage.trash.audioCount}）
          </span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <ShieldCheck size={15} />
            <span>所在磁盘可用空间</span>
          </div>
          <strong className="st-mono">
            {storage.disk.freeBytes !== null ? formatByteSize(storage.disk.freeBytes) : '未知'}
          </strong>
          <span className="st-muted">
            {storage.disk.totalBytes !== null
              ? `总容量 ${formatByteSize(storage.disk.totalBytes)}`
              : '本机独立档案卷'}
          </span>
        </div>

        <div className="st-storage-card">
          <div className="st-storage-card__head">
            <Activity size={15} />
            <span>最近完整性检查</span>
          </div>
          <strong>
            {storage.lastIntegrityCheck
              ? storage.lastIntegrityCheck.status === 'ok'
                ? '健康通过'
                : storage.lastIntegrityCheck.status === 'warning'
                  ? '存在提示'
                  : '发现异常'
              : '尚未执行'}
          </strong>
          <span className="st-muted">
            {storage.lastIntegrityCheck
              ? storage.lastIntegrityCheck.checkedAt.replace('T', ' ').slice(0, 19)
              : '点击右上角按钮开始只读体检'}
          </span>
        </div>
      </div>

      {/* Detailed Integrity Check Report */}
      {checkResult && (
        <section
          className={`st-panel ${
            checkResult.status === 'ok'
              ? 'st-panel--ok'
              : checkResult.status === 'failed'
                ? 'st-panel--danger'
                : ''
          }`}
          data-testid="health-integrity-report"
        >
          <div className="st-panel__head st-panel__head--row">
            <div>
              <h3>
                {checkResult.status === 'ok' ? (
                  <CheckCircle2 size={15} className="st-ok-icon" />
                ) : (
                  <AlertTriangle size={15} className="st-accent-icon" />
                )}{' '}
                完整性审计报告（只读）
              </h3>
              <p className="st-muted">{checkResult.summary}</p>
            </div>
            <span className="st-mono st-muted">{checkResult.checkedAt.replace('T', ' ').slice(0, 19)}</span>
          </div>

          <div className="st-stat-grid">
            <div className="st-stat-chip">
              <span>SQLite 结构与外键</span>
              <strong>{checkResult.dbIntegrityOk && checkResult.dbForeignKeyOk ? '正常' : '存在异常'}</strong>
            </div>
            <div className="st-stat-chip">
              <span>原始照片 SHA-256</span>
              <strong className="st-mono">
                {checkResult.originalsValid} / {checkResult.originalsChecked}
              </strong>
            </div>
            <div className="st-stat-chip">
              <span>私人音频校验</span>
              <strong className="st-mono">
                {checkResult.audioValid} / {checkResult.audioChecked}
              </strong>
            </div>
            <div className="st-stat-chip">
              <span>缺失派生图资产</span>
              <strong className="st-mono">{checkResult.missingDerivativeAssets.length} 张</strong>
            </div>
            <div className="st-stat-chip">
              <span>未引用文件（仅报告）</span>
              <strong className="st-mono">{checkResult.unreferencedFiles.length} 个</strong>
            </div>
            <div className="st-stat-chip">
              <span>已抽检备份清单</span>
              <strong className="st-mono">
                {checkResult.backupChecks.filter((b) => b.ok).length} / {checkResult.backupChecks.length}
              </strong>
            </div>
          </div>

          {checkResult.missingOriginals.length > 0 && (
            <div className="st-health-block">
              <h4>缺失原始照片文件（{checkResult.missingOriginals.length}）</h4>
              <ul className="st-issue-list">
                {checkResult.missingOriginals.map((m) => (
                  <li key={m.versionId} className="st-mono">
                    {m.storageKey} (asset {m.assetId})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {checkResult.corruptOriginals.length > 0 && (
            <div className="st-health-block">
              <h4>原件 SHA-256 不匹配（{checkResult.corruptOriginals.length}）</h4>
              <ul className="st-issue-list">
                {checkResult.corruptOriginals.map((c) => (
                  <li key={c.versionId} className="st-mono">
                    {c.storageKey}：期望 {c.expected.slice(0, 12)}，实际 {c.actual.slice(0, 12)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(checkResult.audioMissingSha256Baseline?.length ?? 0) > 0 && (
            <div className="st-health-block">
              <h4>
                历史音频缺少数据库 SHA-256 基线（{checkResult.audioMissingSha256Baseline!.length} 首 ·
                文件存在且字节数一致，非损坏）
              </h4>
              <p className="st-muted">
                以下早期导入的音频尚未在数据库中记录原始 SHA-256
                基线（仅完成文件存在性与字节数核对）；本次检查严格只读，未修改任何数据库记录。
              </p>
              <ul className="st-issue-list">
                {checkResult.audioMissingSha256Baseline!.map((a) => (
                  <li key={a.trackId} className="st-mono">
                    {a.title} ({a.storageKey})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {checkResult.brokenDbReferences.length > 0 && (
            <div className="st-health-block">
              <h4>数据库引用提示（{checkResult.brokenDbReferences.length}）</h4>
              <ul className="st-issue-list">
                {checkResult.brokenDbReferences.map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            </div>
          )}

          {checkResult.unreferencedFiles.length > 0 && (
            <div className="st-health-block">
              <h4>
                检测到未引用文件（共 {checkResult.unreferencedFiles.length} 个 · 严格仅报告，不自动删除）
              </h4>
              <ul className="st-issue-list">
                {checkResult.unreferencedFiles.slice(0, 20).map((f) => (
                  <li key={f.relativePath} className="st-mono">
                    [{f.area}] {f.relativePath} ({formatByteSize(f.byteSize)})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {checkResult.missingDerivativeAssets.length > 0 && (
            <div className="st-health-block">
              <div className="st-panel__head--row">
                <h4>检测到 {checkResult.missingDerivativeAssets.length} 张照片缺少可重建 WebP 派生图</h4>
                <button
                  type="button"
                  className="st-btn st-btn--primary st-btn--sm"
                  disabled={rebuildDerivs.isPending}
                  data-testid="studio-health-rebuild-missing"
                  onClick={() =>
                    void handleRebuildDerivatives(checkResult.missingDerivativeAssets.map((a) => a.assetId))
                  }
                >
                  <Wrench size={13} />
                  <span>{rebuildDerivs.isPending ? '重建中…' : '受控重建缺失派生图（不修改原件）'}</span>
                </button>
              </div>
              <ul className="st-issue-list">
                {checkResult.missingDerivativeAssets.map((a) => (
                  <li key={a.assetId}>
                    <span className="st-mono">{a.filename ?? a.assetId}</span> — 缺少：
                    {a.missingPurposes.join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Explicit Separate Controlled Derivative Rebuild Panel */}
      <section className="st-panel">
        <div className="st-panel__head st-panel__head--row">
          <div>
            <h3>
              <Wrench size={15} /> 受控派生图重建（与检查分离）
            </h3>
            <p className="st-muted">
              当恢复独立备份或检测到 WebP
              缓存缺失时，可从只读原件无损重新生成缺失的响应式派生图，绝不改动或覆盖任何原始照片。
            </p>
          </div>
          <button
            type="button"
            className="st-btn st-btn--ghost"
            disabled={rebuildDerivs.isPending}
            data-testid="studio-health-rebuild-btn"
            onClick={() => void handleRebuildDerivatives()}
          >
            <RefreshCw size={14} className={rebuildDerivs.isPending ? 'st-spin' : ''} />
            <span>{rebuildDerivs.isPending ? '正在重建…' : '检测并重建缺失派生图'}</span>
          </button>
        </div>

        {rebuildResult && (
          <p className="st-muted" style={{ marginTop: 8 }} data-testid="health-rebuild-result">
            最近重建：请求 {rebuildResult.requestedCount} 张 · 成功 {rebuildResult.rebuiltCount} 张 · 失败{' '}
            {rebuildResult.failedCount} 张。
          </p>
        )}
      </section>
    </div>
  );
}
