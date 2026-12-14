import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FolderOutput,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TestTube2,
  X,
} from 'lucide-react';
import {
  useCreateStudioBackup,
  useExecuteIsolatedRestore,
  useRunRestoreDryRun,
  useStudioBackups,
  useVerifyStudioBackup,
} from '../../data/studioClient';
import { formatByteSize } from '../../../shared/format';
import type {
  BackupSummaryDTO,
  BackupVerificationDTO,
  IsolatedRestoreResultDTO,
  RestoreDryRunResultDTO,
} from '../../../shared/types';

interface StudioBackupsWorkspaceProps {
  onNotify: (msg: string) => void;
}

export function StudioBackupsWorkspace({ onNotify }: StudioBackupsWorkspaceProps) {
  const { data: overview, isLoading } = useStudioBackups(true);
  const createBackup = useCreateStudioBackup();
  const verifyBackup = useVerifyStudioBackup();
  const dryRunMut = useRunRestoreDryRun();
  const isolatedRestoreMut = useExecuteIsolatedRestore();

  const [customTargetDir, setCustomTargetDir] = useState('');
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [verificationResult, setVerificationResult] = useState<BackupVerificationDTO | null>(null);
  const [dryRunResult, setDryRunResult] = useState<RestoreDryRunResultDTO | null>(null);

  // Isolated restore modal state
  const [restoreTargetBackup, setRestoreTargetBackup] = useState<BackupSummaryDTO | null>(null);
  const [restoreDirInput, setRestoreDirInput] = useState('');
  const [restoreConfirmed, setRestoreConfirmed] = useState(false);
  const [restoreErr, setRestoreErr] = useState<string | null>(null);
  const [isolatedResult, setIsolatedResult] = useState<IsolatedRestoreResultDTO | null>(null);

  const handleCreate = async () => {
    setCreateErr(null);
    try {
      const res = await createBackup.mutateAsync(
        customTargetDir.trim() ? { targetDir: customTargetDir.trim() } : undefined,
      );
      setVerificationResult(res.verification);
      onNotify(
        res.verification.ok
          ? `已创建并通过完整性校验：${res.backup.bundleName}`
          : `已创建备份 ${res.backup.bundleName}，请检查警告详情`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '创建备份失败';
      setCreateErr(msg);
      onNotify(msg);
    }
  };

  const handleVerify = async (backupId: string) => {
    try {
      const res = await verifyBackup.mutateAsync(backupId);
      setVerificationResult(res);
      onNotify(res.ok ? `备份 ${backupId} 完整性校验全部通过` : `备份 ${backupId} 校验发现异常`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '校验备份失败');
    }
  };

  const handleDryRun = async (backupId: string) => {
    try {
      const res = await dryRunMut.mutateAsync(backupId);
      setDryRunResult(res);
      onNotify(res.ok ? `备份 ${backupId} 独立临时目录恢复预演通过` : `恢复预演未通过，已拒绝`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复预演失败');
    }
  };

  const handleExecuteIsolated = async () => {
    if (!restoreTargetBackup) return;
    setRestoreErr(null);
    if (!restoreDirInput.trim()) {
      setRestoreErr('请输入一个不存在或为空的独立本地目录绝对路径。');
      return;
    }
    if (!restoreConfirmed) {
      setRestoreErr('请先勾选确认恢复到独立目录。');
      return;
    }
    try {
      const res = await isolatedRestoreMut.mutateAsync({
        backupId: restoreTargetBackup.id,
        targetDir: restoreDirInput.trim(),
        confirmPhrase: 'RESTORE_ISOLATED',
      });
      setIsolatedResult(res);
      setRestoreTargetBackup(null);
      setRestoreDirInput('');
      setRestoreConfirmed(false);
      onNotify(`已成功恢复至独立目录：${res.targetDir}`);
    } catch (err) {
      setRestoreErr(err instanceof Error ? err.message : '独立目录恢复失败');
    }
  };

  if (isLoading || !overview) {
    return <div className="st-empty-state st-empty-state--tall">正在扫描本地备份清单…</div>;
  }

  return (
    <div className="st-curation-page" data-testid="studio-backups-workspace">
      <div className="st-curation-header">
        <div>
          <h2>备份与安全恢复</h2>
          <p className="st-muted">
            基于 SQLite WAL 一致性快照（VACUUM INTO）+ 原照与私人音频 SHA-256 逐字节校验，绝不递归包含旧备份。
          </p>
        </div>
        <div className="st-curation-actions">
          <span className="st-pill-subtle">
            最近成功备份：
            {overview.lastSuccessfulBackupAt
              ? overview.lastSuccessfulBackupAt.replace('T', ' ').slice(0, 19)
              : '暂无记录'}
          </span>
          {overview.freeDiskBytes !== null && (
            <span className="st-pill-subtle st-mono">磁盘可用 {formatByteSize(overview.freeDiskBytes)}</span>
          )}
        </div>
      </div>

      {/* Mandatory same-disk warning */}
      <div className="st-warn-banner">
        <AlertTriangle size={16} />
        <span>{overview.sameDiskWarning}</span>
      </div>

      {/* Create Backup Panel */}
      <section className="st-panel">
        <div className="st-panel__head st-panel__head--row">
          <div>
            <h3>
              <Archive size={15} /> 创建完整档案备份（Manifest v2）
            </h3>
            <p className="st-muted">{overview.derivativeStrategyNote}</p>
          </div>
          <button
            type="button"
            className="st-btn st-btn--primary"
            disabled={createBackup.isPending}
            data-testid="studio-backup-create-btn"
            onClick={handleCreate}
          >
            <RefreshCw size={14} className={createBackup.isPending ? 'st-spin' : ''} />
            <span>{createBackup.isPending ? '正在快照与校验…' : '立即创建完整备份'}</span>
          </button>
        </div>

        <div className="st-backup-target-row">
          <label className="st-field" style={{ flex: 1 }}>
            <span>
              独立本地备份目标目录（留空则写入默认目录：
              <code className="st-mono">{overview.defaultBackupDir}</code>）
            </span>
            <input
              value={customTargetDir}
              placeholder="可选：如 D:\MOMENTS-Backups（禁止指向 vault/db 或上级父目录）"
              data-testid="studio-backup-target-input"
              onChange={(e) => setCustomTargetDir(e.target.value)}
            />
          </label>
        </div>
        {createErr && <p className="st-error-text">{createErr}</p>}
      </section>

      {/* Live Verification Result Panel */}
      {verificationResult && (
        <section
          className={`st-panel ${verificationResult.ok ? 'st-panel--ok' : 'st-panel--danger'}`}
          data-testid="backup-verification-result"
        >
          <div className="st-panel__head st-panel__head--row">
            <div>
              <h3>
                {verificationResult.ok ? (
                  <CheckCircle2 size={15} className="st-ok-icon" />
                ) : (
                  <ShieldAlert size={15} className="st-danger-icon" />
                )}{' '}
                备份校验结果：{verificationResult.backupId}
              </h3>
              <p className="st-muted">
                校验于 {verificationResult.verifiedAt.replace('T', ' ').slice(0, 19)} · 清单 v
                {verificationResult.manifestVersion} · 架构 {verificationResult.schemaVersion ?? '未知'}
                {verificationResult.isPartialBackup ? ' · 部分/不完整备份（禁止完整恢复）' : ''}
              </p>
            </div>
            <button type="button" className="st-mini-btn" onClick={() => setVerificationResult(null)}>
              收起
            </button>
          </div>

          <div className="st-stat-grid">
            <div className="st-stat-chip">
              <span>数据库快照</span>
              <strong>
                {verificationResult.dbSha256Valid && verificationResult.dbIntegrityOk
                  ? 'SHA-256 + 完整性通过'
                  : '异常'}
              </strong>
            </div>
            <div className="st-stat-chip">
              <span>原始照片校验</span>
              <strong className="st-mono">
                {verificationResult.verifiedPhotoFiles} / {verificationResult.totalPhotoFiles}
              </strong>
            </div>
            <div className="st-stat-chip">
              <span>私人音频校验</span>
              <strong className="st-mono">
                {verificationResult.verifiedAudioFiles} / {verificationResult.totalAudioFiles}
              </strong>
            </div>
            <div className="st-stat-chip">
              <span>备份总容量</span>
              <strong className="st-mono">{formatByteSize(verificationResult.totalByteSize)}</strong>
            </div>
          </div>

          {verificationResult.issues.length > 0 && (
            <ul className="st-issue-list">
              {verificationResult.issues.map((iss, i) => (
                <li key={i}>{iss}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Restore Dry-Run Result Panel */}
      {dryRunResult && (
        <section
          className={`st-panel ${dryRunResult.ok ? 'st-panel--ok' : 'st-panel--danger'}`}
          data-testid="restore-dryrun-result"
        >
          <div className="st-panel__head st-panel__head--row">
            <div>
              <h3>
                <TestTube2 size={15} /> 独立临时目录恢复预演：{dryRunResult.backupId}（
                {dryRunResult.ok ? '真实可恢复' : '预演未通过'}）
              </h3>
              <p className="st-muted">
                已在独立临时目录完整还原并校验 SQLite
                数据库、原照与音频，完成后已自动清理临时目录，未触碰正式档案。
              </p>
            </div>
            <button type="button" className="st-mini-btn" onClick={() => setDryRunResult(null)}>
              收起
            </button>
          </div>

          {dryRunResult.restoredDbCounts && (
            <div className="st-stat-grid">
              <div className="st-stat-chip">
                <span>预计恢复照片</span>
                <strong className="st-mono">
                  {dryRunResult.restoredDbCounts.assets} 张（{dryRunResult.restoredDbCounts.fileVersions}{' '}
                  版本）
                </strong>
              </div>
              <div className="st-stat-chip">
                <span>预计恢复记忆</span>
                <strong className="st-mono">{dryRunResult.restoredDbCounts.memories} 组</strong>
              </div>
              <div className="st-stat-chip">
                <span>预计恢复音频</span>
                <strong className="st-mono">{dryRunResult.restoredDbCounts.audioTracks} 首</strong>
              </div>
              <div className="st-stat-chip">
                <span>标签 / 影片 / 阶段</span>
                <strong className="st-mono">
                  {dryRunResult.restoredDbCounts.tags} / {dryRunResult.restoredDbCounts.cinemaConfigs} /{' '}
                  {dryRunResult.restoredDbCounts.lifeStages}
                </strong>
              </div>
            </div>
          )}

          {dryRunResult.issues.length > 0 && (
            <ul className="st-issue-list">
              {dryRunResult.issues.map((iss, i) => (
                <li key={i}>{iss}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Isolated Restore Success Banner */}
      {isolatedResult && (
        <section className="st-panel st-panel--ok" data-testid="isolated-restore-result">
          <div className="st-panel__head st-panel__head--row">
            <div>
              <h3>
                <CheckCircle2 size={15} className="st-ok-icon" /> 独立目录恢复已完成
              </h3>
              <p className="st-muted st-mono">{isolatedResult.targetDir}</p>
            </div>
            <button type="button" className="st-mini-btn" onClick={() => setIsolatedResult(null)}>
              收起
            </button>
          </div>
          <p className="st-muted">
            已校验写入 {isolatedResult.verifiedPhotoFiles} 份原照、{isolatedResult.verifiedAudioFiles}{' '}
            首音频（共 {formatByteSize(isolatedResult.totalBytesWritten)}）。{isolatedResult.derivativeNote}
          </p>
          <div className="st-safety-note" style={{ marginTop: 8 }}>
            <ShieldCheck size={15} />
            <span>{isolatedResult.nextStepHint}</span>
          </div>
        </section>
      )}

      {/* Backups List */}
      <section className="st-panel">
        <div className="st-panel__head">
          <div>
            <h3>
              <HardDrive size={15} /> 本地备份清单（共 {overview.backups.length} 份）
            </h3>
            <p className="st-muted">{overview.formalOverwritePolicyNote}</p>
          </div>
        </div>

        {overview.backups.length === 0 ? (
          <div className="st-empty-state">尚未发现本地备份包，请点击上方按钮创建第一份完整备份。</div>
        ) : (
          <div className="st-backup-list">
            {overview.backups.map((b) => (
              <div
                key={b.id}
                className={`st-backup-row is-${b.integrityStatus}`}
                data-testid={`backup-row-${b.id}`}
              >
                <div className="st-backup-row__main">
                  <div className="st-backup-row__title-line">
                    <strong className="st-mono">{b.bundleName}</strong>
                    <span className="st-pill-subtle">清单 v{b.manifestVersion}</span>
                    {b.schemaVersion && (
                      <span className="st-pill-subtle st-mono">{b.schemaVersion.slice(0, 14)}</span>
                    )}
                    <span
                      className={`st-status-pill ${
                        b.integrityStatus === 'verified'
                          ? 'is-imported'
                          : b.integrityStatus === 'corrupt'
                            ? 'is-failed'
                            : 'is-deduplicated'
                      }`}
                    >
                      {b.integrityStatus === 'verified'
                        ? '清单完整'
                        : b.integrityStatus === 'corrupt'
                          ? '检测到损坏'
                          : '有提示'}
                    </span>
                  </div>

                  <div className="st-backup-row__meta">
                    <span>时间：{b.createdAt.replace('T', ' ').slice(0, 19)}</span>
                    <span>·</span>
                    <span className="st-mono">大小：{formatByteSize(b.totalByteSize)}</span>
                    <span>·</span>
                    <span>
                      照片 {b.photoVersionCount} 份 · 音频 {b.audioTrackCount} 首
                      {b.summary
                        ? ` · 记忆 ${b.summary.memories} 组 · 精选 ${b.summary.featuredPhotos} · 影片配置 ${b.summary.cinemaConfigs}`
                        : ''}
                    </span>
                    {b.dbSnapshotSha256 && (
                      <>
                        <span>·</span>
                        <span className="st-mono">DB SHA {b.dbSnapshotSha256.slice(0, 10)}</span>
                      </>
                    )}
                  </div>

                  {b.issues.length > 0 && (
                    <div className="st-backup-row__issues">
                      {b.issues.map((iss, idx) => (
                        <span key={idx}>{iss}</span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="st-backup-row__actions">
                  <button
                    type="button"
                    className="st-mini-btn"
                    disabled={verifyBackup.isPending}
                    data-testid={`backup-verify-${b.id}`}
                    onClick={() => void handleVerify(b.id)}
                  >
                    <ShieldCheck size={12} />
                    <span>校验</span>
                  </button>
                  <button
                    type="button"
                    className="st-mini-btn"
                    disabled={dryRunMut.isPending}
                    data-testid={`backup-dryrun-${b.id}`}
                    onClick={() => void handleDryRun(b.id)}
                  >
                    <TestTube2 size={12} />
                    <span>恢复预演</span>
                  </button>
                  <button
                    type="button"
                    className="st-mini-btn st-mini-btn--accent"
                    data-testid={`backup-isolated-open-${b.id}`}
                    onClick={() => {
                      setRestoreTargetBackup(b);
                      setRestoreErr(null);
                      setRestoreConfirmed(false);
                    }}
                  >
                    <FolderOutput size={12} />
                    <span>恢复到独立目录</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Runs & Failure Reasons */}
      {overview.recentRuns.length > 0 && (
        <section className="st-panel">
          <div className="st-panel__head">
            <h3>最近备份执行记录</h3>
          </div>
          <div className="st-run-log">
            {overview.recentRuns.map((r) => (
              <div key={r.id} className="st-run-log__row">
                <span
                  className={`st-status-pill ${
                    r.status === 'ok'
                      ? 'is-imported'
                      : r.status === 'failed'
                        ? 'is-failed'
                        : 'is-deduplicated'
                  }`}
                >
                  {r.status === 'ok' ? '成功' : r.status === 'failed' ? '失败' : '警告'}
                </span>
                <span className="st-mono st-muted">{r.createdAt.replace('T', ' ').slice(0, 19)}</span>
                <span>{r.summary}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Controlled Isolated Restore Modal */}
      {restoreTargetBackup && (
        <div
          className="st-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="恢复备份到独立目录"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isolatedRestoreMut.isPending) {
              setRestoreTargetBackup(null);
            }
          }}
        >
          <div className="st-modal st-delete-modal glass-strong" data-testid="isolated-restore-modal">
            <div className="st-modal__head">
              <div>
                <h2 className="st-modal__title">恢复到独立新目录</h2>
                <p className="st-modal__sub st-mono">源备份：{restoreTargetBackup.bundleName}</p>
              </div>
              <button
                type="button"
                className="st-icon-btn"
                aria-label="关闭"
                onClick={() => setRestoreTargetBackup(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="st-modal__body">
              <div className="st-safety-note" style={{ marginBottom: 12 }}>
                <ShieldCheck size={15} />
                <span>
                  此操作会在你指定的独立空目录中重建完整的 MOMENTS 档案库（含 SQLite +
                  所有原照与私人音频并逐一校验 SHA-256），绝不覆盖当前正在运行的正式档案。
                </span>
              </div>

              <label className="st-field">
                <span>目标独立空目录绝对路径 *</span>
                <input
                  value={restoreDirInput}
                  placeholder="例如：/path/to/moments-restored 或 D:\moments-restored"
                  data-testid="isolated-restore-target-input"
                  onChange={(e) => setRestoreDirInput(e.target.value)}
                />
              </label>

              <label className="st-checkbox-row" style={{ marginTop: 10 }}>
                <input
                  type="checkbox"
                  checked={restoreConfirmed}
                  data-testid="isolated-restore-confirm-check"
                  onChange={(e) => setRestoreConfirmed(e.target.checked)}
                />
                <span>我已确认目标路径为独立目录，并在恢复失败时允许自动回滚清理该目录</span>
              </label>

              {restoreErr && (
                <p className="st-error-text" style={{ marginTop: 8 }}>
                  {restoreErr}
                </p>
              )}
            </div>

            <div className="st-modal__foot">
              <span className="st-muted">恢复前会再次执行完整 SHA-256 校验，损坏备份将被自动拒绝</span>
              <div className="st-modal__actions">
                <button
                  type="button"
                  className="st-btn st-btn--ghost"
                  disabled={isolatedRestoreMut.isPending}
                  onClick={() => setRestoreTargetBackup(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="st-btn st-btn--primary"
                  disabled={isolatedRestoreMut.isPending}
                  data-testid="isolated-restore-submit"
                  onClick={handleExecuteIsolated}
                >
                  <FolderOutput size={14} />
                  <span>{isolatedRestoreMut.isPending ? '恢复与校验中…' : '开始独立目录恢复'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
