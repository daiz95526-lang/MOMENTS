import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import type { AuthMeDTO } from '../../../shared/types';
import { useLogin, useSetupOwner } from '../../data/queries';
import { ArchiveApiError } from '../../data/adapters/apiEvents';
import './PrivateAccessGate.css';

interface PrivateAccessGateProps {
  auth: AuthMeDTO;
}

export function PrivateAccessGate({ auth }: PrivateAccessGateProps) {
  const isSetup = !auth.ownerConfigured;
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const loginMutation = useLogin();
  const setupMutation = useSetupOwner();

  const busy = loginMutation.isPending || setupMutation.isPending;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (isSetup) {
      if (password.length < 8) {
        setLocalError('初始化密码长度至少为 8 位。');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('两次输入的密码不一致。');
        return;
      }
      try {
        await setupMutation.mutateAsync({ password });
        setPassword('');
        setConfirmPassword('');
      } catch (err) {
        setLocalError(
          err instanceof ArchiveApiError ? err.message : '初始化失败，请稍后重试。',
        );
      }
    } else {
      if (!password) {
        setLocalError('请输入访问密码。');
        return;
      }
      try {
        await loginMutation.mutateAsync(password);
        setPassword('');
      } catch (err) {
        setLocalError(
          err instanceof ArchiveApiError ? err.message : '登录失败，请检查服务状态后重试。',
        );
      }
    }
  };

  return (
    <div className="private-gate">
      <div className="private-gate__backdrop" aria-hidden="true" />
      <section className="private-gate__card glass-strong" aria-labelledby="private-gate-title">
        <div className="private-gate__brand">
          <span className="private-gate__brand-en">MOMENTS.</span>
          <span className="private-gate__brand-zh">此刻</span>
        </div>

        <div className="private-gate__badge">
          {isSetup ? <ShieldCheck size={14} /> : <Lock size={14} />}
          <span>{isSetup ? '首次启用 · 所有者初始化' : '私人记忆空间'}</span>
        </div>

        <h1 id="private-gate-title" className="private-gate__title">
          {isSetup ? '设置你的私人访问密码' : '验证身份后继续浏览'}
        </h1>
        <p className="private-gate__desc">
          {isSetup
            ? '当前空间默认以私人模式运行。设置所有者密码后，所有记忆与原始影像均仅在本地受保护存储。'
            : '当前空间处于私人模式，所有照片、地点与元数据仅在所有者登录后可见。'}
        </p>

        <form className="private-gate__form" onSubmit={handleSubmit}>
          <label className="private-gate__field">
            <span>{isSetup ? '访问密码（至少 8 位）' : '所有者密码'}</span>
            <input
              type="password"
              name="password"
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSetup ? '输入至少 8 位密码' : '输入访问密码'}
              disabled={busy}
              autoFocus
            />
          </label>

          {isSetup && (
            <label className="private-gate__field">
              <span>确认密码</span>
              <input
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入密码"
                disabled={busy}
              />
            </label>
          )}

          {localError && (
            <p className="private-gate__error" role="alert">
              {localError}
            </p>
          )}

          <button type="submit" className="btn btn--primary private-gate__submit" disabled={busy}>
            {busy ? '正在验证…' : isSetup ? '完成初始化并进入空间' : '进入私人空间'}
          </button>
        </form>
      </section>
    </div>
  );
}
