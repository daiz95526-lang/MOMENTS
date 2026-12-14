import { useRef, useState } from 'react';
import { Monitor, RotateCcw, Smartphone } from 'lucide-react';
import type { FocalPoint } from '../../../shared/types';

interface FocalPointPickerProps {
  imageSrc: string;
  aspectRatio?: number;
  desktopFocal: FocalPoint;
  mobileFocal: FocalPoint | null;
  onChangeDesktop: (f: FocalPoint) => void;
  onChangeMobile: (f: FocalPoint | null) => void;
}

export function FocalPointPicker({
  imageSrc,
  desktopFocal,
  mobileFocal,
  onChangeDesktop,
  onChangeMobile,
}: FocalPointPickerProps) {
  const [mode, setMode] = useState<'desktop' | 'mobile'>('desktop');
  const boxRef = useRef<HTMLDivElement>(null);

  const activePoint = mode === 'desktop' ? desktopFocal : (mobileFocal ?? desktopFocal);

  const updateFromClientPos = (clientX: number, clientY: number) => {
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const next = { x: +x.toFixed(3), y: +y.toFixed(3) };
    if (mode === 'desktop') onChangeDesktop(next);
    else onChangeMobile(next);
  };

  return (
    <div className="st-focal">
      <div className="st-focal__bar">
        <div className="st-seg" role="tablist" aria-label="构图焦点端切换">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'desktop'}
            className={`st-seg__btn ${mode === 'desktop' ? 'is-active' : ''}`}
            onClick={() => setMode('desktop')}
          >
            <Monitor size={13} />
            <span>桌面端</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'mobile'}
            className={`st-seg__btn ${mode === 'mobile' ? 'is-active' : ''}`}
            onClick={() => setMode('mobile')}
          >
            <Smartphone size={13} />
            <span>移动端</span>
          </button>
        </div>
        <button
          type="button"
          className="st-mini-btn"
          title={mode === 'desktop' ? '重置桌面焦点居中' : '恢复移动端跟随桌面端'}
          onClick={() => {
            if (mode === 'desktop') onChangeDesktop({ x: 0.5, y: 0.5 });
            else onChangeMobile(null);
          }}
        >
          <RotateCcw size={12} />
          <span>{mode === 'desktop' ? '居中' : '跟随桌面'}</span>
        </button>
      </div>

      <div
        ref={boxRef}
        className="st-focal__stage"
        role="button"
        tabIndex={0}
        aria-label="点击画面设置构图焦点"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientPos(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) updateFromClientPos(e.clientX, e.clientY);
        }}
        onKeyDown={(e) => {
          const step = 0.05;
          let dx = 0;
          let dy = 0;
          if (e.key === 'ArrowLeft') dx = -step;
          else if (e.key === 'ArrowRight') dx = step;
          else if (e.key === 'ArrowUp') dy = -step;
          else if (e.key === 'ArrowDown') dy = step;
          else return;
          e.preventDefault();
          const next = {
            x: Math.max(0, Math.min(1, +(activePoint.x + dx).toFixed(3))),
            y: Math.max(0, Math.min(1, +(activePoint.y + dy).toFixed(3))),
          };
          if (mode === 'desktop') onChangeDesktop(next);
          else onChangeMobile(next);
        }}
      >
        <img src={imageSrc} alt="" draggable={false} />
        <div
          className="st-focal__crosshair"
          style={{
            left: `${(activePoint.x * 100).toFixed(1)}%`,
            top: `${(activePoint.y * 100).toFixed(1)}%`,
          }}
          aria-hidden="true"
        />
      </div>

      <div className="st-focal__meta">
        <span>
          {mode === 'desktop' ? '桌面焦点' : mobileFocal ? '独立移动焦点' : '移动端跟随桌面'}
        </span>
        <span className="st-mono">
          X {Math.round(activePoint.x * 100)}% · Y {Math.round(activePoint.y * 100)}%
        </span>
      </div>
    </div>
  );
}
