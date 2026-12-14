import { useEffect, useRef } from 'react';
import { Gauge, RotateCcw, ShieldCheck, X } from 'lucide-react';
import {
  QUALITY_PREF_LABEL,
  QUALITY_TIER_LABEL,
  RENDER_QUALITY_OPTIONS,
  renderQualityEngine,
  useRenderQualitySnapshot,
} from '../../quality/renderQuality';
import './RenderQualityPopover.css';

export interface RenderQualityPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DEVICE_LABEL: Record<'phone' | 'tablet' | 'desktop', string> = {
  phone: '移动设备',
  tablet: '平板设备',
  desktop: '桌面设备',
};

const CINEMA_TIER_LABEL: Record<'preview' | 'display' | 'viewer' | 'viewer_hd', string> = {
  preview: '960w 轻量',
  display: '1600w 标准',
  viewer: '2560w 高清',
  viewer_hd: '3840w 超清优先',
};

export function RenderQualityPopover({ open, onOpenChange }: RenderQualityPopoverProps) {
  const snap = useRenderQualitySnapshot();
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && wrapRef.current && !wrapRef.current.contains(target)) {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, onOpenChange]);

  const { preference, effectiveTier, deviceClass, globe, photo, optical, reducedMotion, safetyCapped } =
    snap;

  const activeOpt =
    RENDER_QUALITY_OPTIONS.find((opt) => opt.id === preference) ?? RENDER_QUALITY_OPTIONS[0];

  return (
    <div className="rq-ctrl-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`rq-trigger ${open ? 'is-open' : ''} rq-trigger--${effectiveTier}`}
        aria-label={`渲染画质设置（当前：${QUALITY_PREF_LABEL[preference]}，生效：${QUALITY_TIER_LABEL[effectiveTier]}）`}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="quality-control-trigger"
        title={`渲染画质 · ${QUALITY_PREF_LABEL[preference]}（生效：${QUALITY_TIER_LABEL[effectiveTier]}）`}
        onClick={() => onOpenChange(!open)}
      >
        <Gauge size={14} strokeWidth={1.85} className="rq-trigger__icon" aria-hidden="true" />
        <span className="rq-trigger__label">画质</span>
        <span className="rq-trigger__state">{QUALITY_PREF_LABEL[preference]}</span>
      </button>

      {open && (
        <div
          className="rq-panel glass-strong"
          role="dialog"
          aria-label="渲染画质与设备预算设置"
          data-testid="quality-control-panel"
        >
          <div className="rq-panel__head">
            <div className="rq-panel__title-group">
              <div className="rq-panel__title-row">
                <Gauge size={14} className="rq-panel__icon" aria-hidden="true" />
                <span className="rq-panel__title">渲染画质</span>
                <span className="rq-tier-badge" data-testid="quality-effective-badge">
                  {QUALITY_TIER_LABEL[effectiveTier]}
                </span>
              </div>
              <span className="rq-panel__subtitle">
                {DEVICE_LABEL[deviceClass]} · 仅控制渲染精度，不影响环境光艺术参数
              </span>
            </div>

            <button
              type="button"
              className="icon-btn rq-panel__close"
              aria-label="关闭渲染画质面板"
              onClick={() => onOpenChange(false)}
            >
              <X size={15} />
            </button>
          </div>

          <div className="rq-options" role="radiogroup" aria-label="渲染画质档位">
            {RENDER_QUALITY_OPTIONS.map((opt) => {
              const active = preference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`quality-option-${opt.id}`}
                  className={`rq-option-btn ${active ? 'is-active' : ''}`}
                  onClick={() => renderQualityEngine.setPreference(opt.id)}
                >
                  <span className="rq-option-btn__top">
                    <span className="rq-option-btn__zh">{opt.label}</span>
                    <span className="rq-option-btn__en">{opt.enLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <p className="rq-desc">{activeOpt.shortDesc}</p>

          <div className="rq-telemetry" data-testid="quality-telemetry">
            <div className="rq-telemetry__row">
              <span className="rq-telemetry__k">三维地球</span>
              <span className="rq-telemetry__v">
                {globe.tier.toUpperCase()}
                {globe.regionalPatch.allowed ? ' + 东亚21K' : ''} · {globe.anisotropyCap}× 过滤 ·{' '}
                {globe.dpr.toFixed(2)}× DPR
              </span>
            </div>
            <div className="rq-telemetry__row">
              <span className="rq-telemetry__k">摄影与放映</span>
              <span className="rq-telemetry__v">
                画墙 ≤{photo.maxBrowsingWidth}w · 影院 {CINEMA_TIER_LABEL[photo.cinemaMaxTier]}
              </span>
            </div>
            <div className="rq-telemetry__row">
              <span className="rq-telemetry__k">光学与色阶</span>
              <span className="rq-telemetry__v">
                {reducedMotion
                  ? '遵循系统减弱动态'
                  : optical.microDither
                    ? optical.glassSpecular
                      ? '多阶光场 + 抖动 + 玻璃高光'
                      : '多阶光场 + 暗部防色带抖动'
                    : optical.multiStopGradient
                      ? '平滑多层光场'
                      : '轻量单层光场'}
              </span>
            </div>
            <div className="rq-telemetry__row">
              <span className="rq-telemetry__k">显存安全预算</span>
              <span className="rq-telemetry__v">
                估算 ≤{globe.estimatedMaxGpuMb} MB / 上限 {globe.textureBudgetMb} MB
              </span>
            </div>
          </div>

          {safetyCapped && (
            <div className="rq-safety-note" data-testid="quality-safety-note">
              <ShieldCheck size={13} aria-hidden="true" />
              <span>
                已按当前{DEVICE_LABEL[deviceClass]}安全预算自动封顶，避免超限纹理或内存溢出。
              </span>
            </div>
          )}

          <div className="rq-panel__foot">
            <span className="rq-panel__scope">偏好仅保存在当前浏览器本地</span>
            <button
              type="button"
              className="rq-reset-btn"
              data-testid="quality-reset-btn"
              disabled={preference === 'auto'}
              onClick={() => renderQualityEngine.resetDefaults()}
            >
              <RotateCcw size={12} />
              <span>恢复默认</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
