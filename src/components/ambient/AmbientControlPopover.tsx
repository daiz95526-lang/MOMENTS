import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, RotateCcw, Sliders, Sparkles, X } from 'lucide-react';
import {
  AMBIENT_PARAM_BOUNDS,
  AMBIENT_PRESETS,
  buildAmbientFieldGradient,
  tuneAmbientRgb,
  type AmbientEffectiveTier,
  type AmbientParams,
  type AmbientPerformancePreference,
  type AmbientPresetId,
} from '../../../shared/ambient';
import { ambientEngine, useAmbientSnapshot } from '../../ambient/ambientEngine';
import './AmbientControlPopover.css';

const PRESET_LIST = [
  AMBIENT_PRESETS.subtle,
  AMBIENT_PRESETS.balanced,
  AMBIENT_PRESETS.immersive,
] as const;

const PERF_OPTIONS: Array<{ value: AmbientPerformancePreference; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'high', label: '高画质' },
  { value: 'balanced', label: '均衡' },
  { value: 'reduced', label: '低功耗' },
];

const TIER_LABEL: Record<AmbientEffectiveTier, string> = {
  high: '高画质',
  balanced: '均衡性能',
  reduced: '低功耗降级',
};

const PRESET_LABEL: Record<AmbientPresetId | 'off', string> = {
  subtle: '克制',
  balanced: '平衡',
  immersive: '沉浸',
  custom: '自定义',
  off: '已关闭',
};

const SLIDER_SPECS: Array<{
  key: keyof AmbientParams;
  label: string;
  testId: string;
  format: (v: number) => string;
}> = [
  {
    key: 'ambientStrength',
    label: '环境光强度',
    testId: 'ambient-slider-strength',
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'haloStrength',
    label: '主体局部光晕',
    testId: 'ambient-slider-halo',
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'spread',
    label: '光场扩散范围',
    testId: 'ambient-slider-spread',
    format: (v) => `${Math.round(v)}%`,
  },
  {
    key: 'saturation',
    label: '色彩饱和度',
    testId: 'ambient-slider-saturation',
    format: (v) => `${v.toFixed(2)}×`,
  },
  {
    key: 'transitionMs',
    label: '切换过渡速度',
    testId: 'ambient-slider-transition',
    format: (v) => `${Math.round(v)} ms`,
  },
];

export interface AmbientControlPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  testIdPrefix?: string;
}

export function AmbientControlPopover({
  open,
  onOpenChange,
  testIdPrefix = 'ambient',
}: AmbientControlPopoverProps) {
  const snap = useAmbientSnapshot();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [testNotice, setTestNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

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

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const { settings, effectiveTier, reducedMotion, scene, palette } = snap;
  const statusKey: AmbientPresetId | 'off' = settings.enabled ? settings.preset : 'off';

  // Live preview stage gradient & halo inside the panel — reacts instantaneously to all 5 parameters
  const livePreviewBg = useMemo(() => {
    if (!settings.enabled) {
      return 'linear-gradient(180deg, #12141a 0%, #0b0d12 100%)';
    }
    return buildAmbientFieldGradient(palette, settings.params, {
      sceneFieldScale: 1.05,
      tier: effectiveTier,
    });
  }, [settings.enabled, settings.params, palette, effectiveTier]);

  const liveHaloStyle = useMemo(() => {
    if (!settings.enabled || effectiveTier === 'reduced') {
      return { opacity: 0 } as React.CSSProperties;
    }
    const sat = settings.params.saturation;
    const rich = tuneAmbientRgb(palette.primaryRich, sat, 20, 0.66);
    const sec = tuneAmbientRgb(palette.secondary, sat, 14, 0.6);
    const hi = tuneAmbientRgb(palette.highlight, Math.min(1.5, sat), 10, 0.74);
    const spreadNorm = (settings.params.spread - 48) / 72;
    const insetPx = Math.round(8 + spreadNorm * 14);
    const blurPx = Math.round(12 + spreadNorm * 16);
    const opacity = Math.min(0.95, settings.params.haloStrength * 0.78);
    return {
      inset: `-${insetPx}px`,
      filter: `blur(${blurPx}px) saturate(${sat.toFixed(2)})`,
      opacity,
      background: `radial-gradient(ellipse 80% 76% at 50% 50%, rgba(${hi.join(',')}, 0.52), rgba(${rich.join(',')}, 0.72) 48%, rgba(${sec.join(',')}, 0.4) 76%, transparent 95%)`,
    } as React.CSSProperties;
  }, [settings.enabled, settings.params, palette, effectiveTier]);

  const swatches: Array<[string, [number, number, number]]> = [
    ['主色', palette.primaryRich],
    ['辅色', palette.secondary],
    ['高光', palette.highlight],
    ['暗底', palette.shadow],
  ];

  const handleTestTransition = () => {
    if (!settings.enabled) {
      ambientEngine.setEnabled(true);
    }
    const res = ambientEngine.triggerTestTransition();
    setTestNotice(`${res.label} · ${settings.params.transitionMs} ms`);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setTestNotice(null);
      noticeTimerRef.current = null;
    }, Math.max(1800, settings.params.transitionMs + 1100));
  };

  return (
    <div className="amb-ctrl-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`amb-trigger ${open ? 'is-open' : ''} ${settings.enabled ? 'is-on' : 'is-off'}`}
        aria-label={`动态环境光设置（当前：${PRESET_LABEL[statusKey]}）`}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid={`${testIdPrefix}-control-trigger`}
        title={`动态环境光 · ${PRESET_LABEL[statusKey]}`}
        onClick={() => onOpenChange(!open)}
      >
        <span className="amb-trigger__dot" aria-hidden="true" />
        <span className="amb-trigger__label">光场</span>
        <span className="amb-trigger__state">{PRESET_LABEL[statusKey]}</span>
      </button>

      {open && (
        <div
          className="amb-panel glass-strong"
          role="dialog"
          aria-label="动态环境光与视觉氛围设置"
          data-testid={`${testIdPrefix}-control-panel`}
        >
          <div className="amb-panel__head">
            <div className="amb-panel__title-group">
              <div className="amb-panel__title-row">
                <Sparkles size={14} className="amb-panel__icon" aria-hidden="true" />
                <span className="amb-panel__title">动态环境光</span>
                {settings.enabled && settings.preset === 'custom' && (
                  <span className="amb-badge amb-badge--custom" data-testid="ambient-custom-badge">
                    自定义
                  </span>
                )}
              </div>
              <span className="amb-panel__scene">{scene.label}</span>
            </div>

            <div className="amb-panel__head-actions">
              <button
                type="button"
                role="switch"
                aria-checked={settings.enabled}
                data-testid="ambient-enable-toggle"
                className={`amb-switch ${settings.enabled ? 'is-on' : ''}`}
                onClick={() => ambientEngine.setEnabled(!settings.enabled)}
              >
                <span className="amb-switch__thumb" />
                <span className="sr-only">{settings.enabled ? '关闭环境光' : '开启环境光'}</span>
              </button>
              <button
                type="button"
                className="icon-btn amb-panel__close"
                aria-label="关闭环境光面板"
                onClick={() => onOpenChange(false)}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Live visual preview + active palette swatches + transition speed verification */}
          <div className="amb-preview-card" data-testid="ambient-live-preview">
            <div
              className="amb-preview-card__bg"
              data-testid="ambient-live-preview-bg"
              style={{
                backgroundImage: livePreviewBg,
                transitionDuration: `${settings.params.transitionMs}ms`,
              }}
            />
            <div className="amb-preview-card__frame-wrap">
              <span
                className="amb-preview-card__halo"
                data-testid="ambient-live-preview-halo"
                style={liveHaloStyle}
              />
              <div className="amb-preview-card__plate">
                <div className="amb-preview-card__swatches" aria-label="当前光场色板">
                  {swatches.map(([name, rgb]) => (
                    <span
                      key={name}
                      className="amb-swatch"
                      title={`${name}: rgb(${rgb.join(', ')})`}
                      style={{ background: `rgb(${rgb.join(', ')})` }}
                    />
                  ))}
                </div>
                <span className="amb-preview-card__caption">
                  {testNotice ?? (settings.enabled ? snap.activeLabel : '环境光已关闭 · 纯净暗底')}
                </span>
              </div>
            </div>
            <button
              type="button"
              className="amb-test-btn"
              data-testid="ambient-test-transition"
              title="切换参考光场以直观验证当前过渡速度"
              onClick={handleTestTransition}
            >
              <RefreshCw size={12} />
              <span>测试切图过渡</span>
            </button>
          </div>

          {/* 3 Curated Presets */}
          <div className="amb-section">
            <div className="amb-section__head">
              <span className="amb-section__label">氛围预设</span>
              <span className="amb-section__hint">
                {settings.enabled && settings.preset !== 'custom'
                  ? AMBIENT_PRESETS[settings.preset].description
                  : settings.enabled
                    ? '已进入自定义微调模式，实时作用于当前画面。'
                    : '已关闭动态光场与局部光晕。'}
              </span>
            </div>
            <div className="amb-presets" role="radiogroup" aria-label="环境光预设">
              {PRESET_LIST.map((preset) => {
                const isSelected = settings.enabled && settings.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`ambient-preset-${preset.id}`}
                    className={`amb-preset-btn ${isSelected ? 'is-active' : ''}`}
                    onClick={() => ambientEngine.setPreset(preset.id)}
                  >
                    <span className="amb-preset-btn__name">
                      {preset.label}
                      {preset.id === 'balanced' && (
                        <span className="amb-preset-btn__rec">默认</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5 Live Custom Sliders */}
          <div className={`amb-section amb-sliders ${!settings.enabled ? 'is-dimmed' : ''}`}>
            <div className="amb-section__row">
              <span className="amb-section__label">
                <Sliders size={12} aria-hidden="true" />
                <span>精细参数（实时反馈）</span>
              </span>
            </div>

            {SLIDER_SPECS.map((spec) => {
              const bounds = AMBIENT_PARAM_BOUNDS[spec.key];
              const val = settings.params[spec.key];
              return (
                <label key={spec.key} className="amb-slider-row">
                  <div className="amb-slider-row__meta">
                    <span className="amb-slider-row__name">{spec.label}</span>
                    <span className="amb-slider-row__val">{spec.format(val)}</span>
                  </div>
                  <input
                    type="range"
                    min={bounds.min}
                    max={bounds.max}
                    step={bounds.step}
                    value={val}
                    aria-label={spec.label}
                    data-testid={spec.testId}
                    className="amb-slider-input"
                    onInput={(e) => {
                      ambientEngine.updateParam(
                        spec.key,
                        Number((e.target as HTMLInputElement).value),
                      );
                    }}
                    onChange={(e) => {
                      ambientEngine.updateParam(spec.key, Number(e.target.value));
                    }}
                  />
                </label>
              );
            })}
          </div>

          {/* Performance & Device Adaptation Tier */}
          <div className="amb-section">
            <div className="amb-section__row">
              <span className="amb-section__label">性能适配策略</span>
              <span className="amb-tier-pill" data-testid="ambient-effective-tier">
                {reducedMotion ? '减弱动态 · 低功耗' : `生效：${TIER_LABEL[effectiveTier]}`}
              </span>
            </div>
            <div className="amb-perf-group" role="radiogroup" aria-label="环境光性能等级">
              {PERF_OPTIONS.map((opt) => {
                const active = settings.performance === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`ambient-perf-${opt.value}`}
                    className={`amb-perf-btn ${active ? 'is-active' : ''}`}
                    onClick={() => ambientEngine.setPerformance(opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Footer: Reset & Local Scope Disclosure */}
          <div className="amb-panel__foot">
            <span className="amb-panel__scope">设置仅保存在当前浏览器本地</span>
            <button
              type="button"
              className="amb-reset-btn"
              data-testid="ambient-reset-btn"
              onClick={() => ambientEngine.resetDefaults()}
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
