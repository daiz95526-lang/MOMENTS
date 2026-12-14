import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { buildAmbientFieldGradient, clampNum } from '../../../shared/ambient';
import { ambientEngine, useAmbientSnapshot } from '../../ambient/ambientEngine';
import './GlobalAmbientStage.css';

/**
 * Single root-mounted Global Ambient Visual Stage (Phase 08.5.2).
 *
 * Replaces all per-page AmbientBackdrop instances with one unified, continuous
 * double-buffered light field that persists smoothly across route transitions:
 * - `contentRevision` changes paint the INACTIVE buffer and crossfade smoothly (`0 <-> 1`),
 *   preventing flash-to-black, color jumps, or stale residues during rapid switching.
 * - `paramRevision` changes (live slider drags, preset adjustments, scroll phase scaling)
 *   repaint the ACTIVE buffer IN-PLACE, guaranteeing 60fps real-time visual feedback
 *   without restarting crossfade transitions.
 */
export function GlobalAmbientStage() {
  const { pathname } = useLocation();
  const snap = useAmbientSnapshot();

  const buf0Ref = useRef<HTMLDivElement>(null);
  const buf1Ref = useRef<HTMLDivElement>(null);
  const wash0Ref = useRef<HTMLDivElement>(null);
  const wash1Ref = useRef<HTMLDivElement>(null);

  const activeIdxRef = useRef<0 | 1>(0);
  const lastContentRevRef = useRef<number>(-1);
  const washLoadTokenRef = useRef<number>(0);

  // Sync route changes immediately so old page light sources never leak into the new route
  useLayoutEffect(() => {
    ambientEngine.onRouteChange(pathname);
  }, [pathname]);

  useEffect(() => {
    const b0 = buf0Ref.current;
    const b1 = buf1Ref.current;
    const w0 = wash0Ref.current;
    const w1 = wash1Ref.current;
    if (!b0 || !b1 || !w0 || !w1) return;
    const bufs: [HTMLDivElement, HTMLDivElement] = [b0, b1];
    const washes: [HTMLDivElement, HTMLDivElement] = [w0, w1];

    const { settings, effectiveTier, scene, dynamicScale, palette, ambientSrc, cinemaTheme } = snap;
    const isContentSwap = lastContentRevRef.current !== snap.contentRevision;
    const isInitialMount = lastContentRevRef.current === -1;
    lastContentRevRef.current = snap.contentRevision;

    const sceneFieldScale = settings.enabled ? scene.fieldScale * dynamicScale : 0;
    const gradient = buildAmbientFieldGradient(palette, settings.params, {
      sceneFieldScale,
      tier: effectiveTier,
      cinemaTheme,
    });

    const useWash =
      settings.enabled &&
      effectiveTier === 'high' &&
      scene.washScale > 0 &&
      Boolean(ambientSrc);

    const washOpacity = useWash
      ? clampNum(
          0.32 * settings.params.ambientStrength * scene.washScale * dynamicScale,
          0.06,
          0.52,
        ).toFixed(3)
      : '0';

    const washBlurPx = Math.round(18 + settings.params.spread * 0.14);
    const washFilter = `blur(${washBlurPx}px) saturate(${clampNum(settings.params.saturation, 0.6, 1.75).toFixed(2)})`;

    const paintBuffer = (idx: 0 | 1) => {
      const bufEl = bufs[idx];
      const washEl = washes[idx];
      if (!bufEl || !washEl) return;

      bufEl.style.backgroundImage = gradient;

      if (!useWash) {
        washEl.style.opacity = '0';
        washEl.style.backgroundImage = 'none';
        return;
      }

      washEl.style.filter = washFilter;
      const targetUrl = `url("${ambientSrc.replace(/"/g, '\\"')}")`;
      if (washEl.dataset.loadedSrc === ambientSrc) {
        washEl.style.backgroundImage = targetUrl;
        washEl.style.opacity = washOpacity;
      } else {
        // Pre-verify image load before painting wash so broken/slow images never flash
        const token = ++washLoadTokenRef.current;
        const probe = new Image();
        probe.decoding = 'async';
        probe.onload = () => {
          if (washLoadTokenRef.current !== token) return;
          washEl.dataset.loadedSrc = ambientSrc;
          washEl.style.backgroundImage = targetUrl;
          washEl.style.opacity = washOpacity;
        };
        probe.onerror = () => {
          if (washLoadTokenRef.current !== token) return;
          washEl.style.opacity = '0';
        };
        probe.src = ambientSrc;
      }
    };

    if (isInitialMount || !isContentSwap || effectiveTier === 'reduced') {
      // Live slider drag, preset tuning, scroll scale, or Reduced tier:
      // repaint ACTIVE buffer in-place (zero crossfade ping-pong!)
      const curIdx = activeIdxRef.current;
      const otherIdx: 0 | 1 = curIdx === 0 ? 1 : 0;
      paintBuffer(curIdx);
      bufs[curIdx].classList.add('is-active');
      bufs[otherIdx].classList.remove('is-active');
      return;
    }

    // Content change (new photo / event / route): swap buffers for continuous crossfade
    const prevIdx = activeIdxRef.current;
    const nextIdx: 0 | 1 = prevIdx === 0 ? 1 : 0;
    paintBuffer(nextIdx);
    bufs[nextIdx].classList.add('is-active');
    bufs[prevIdx].classList.remove('is-active');
    activeIdxRef.current = nextIdx;
  }, [snap]);

  const { settings, effectiveTier, scene, palette, activeLayer, activeSourceId } = snap;
  const vignetteStyle = {
    '--amb-vig-top': scene.vignetteTop.toFixed(2),
    '--amb-vig-bottom': scene.vignetteBottom.toFixed(2),
  } as React.CSSProperties;

  return (
    <div
      className={`amb-stage ${settings.enabled ? 'is-enabled' : 'is-off'} amb-stage--tier-${effectiveTier}`}
      aria-hidden="true"
      data-testid="ambient-stage"
      data-ambient-enabled={String(settings.enabled)}
      data-ambient-preset={settings.enabled ? settings.preset : 'off'}
      data-ambient-tier={effectiveTier}
      data-ambient-scene={scene.id}
      data-ambient-layer={activeLayer}
      data-ambient-source={activeSourceId}
      data-ambient-warmth={palette.warmth}
      data-ambient-origin={palette.origin}
      data-content-rev={snap.contentRevision}
      data-param-rev={snap.paramRevision}
      style={vignetteStyle}
    >
      <div ref={buf0Ref} className="amb-stage__buf is-active" data-testid="ambient-buf-0">
        <div ref={wash0Ref} className="amb-stage__wash" />
      </div>
      <div ref={buf1Ref} className="amb-stage__buf" data-testid="ambient-buf-1">
        <div ref={wash1Ref} className="amb-stage__wash" />
      </div>
      <div className="amb-stage__dither" />
      <div className="amb-stage__vignette" />
    </div>
  );
}
