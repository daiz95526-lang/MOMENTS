import { useMemo } from 'react';
import {
  resolveAmbientPalette,
  tuneAmbientRgb,
  type AmbientAssetLike,
} from '../../../shared/ambient';
import { useAmbientSnapshot } from '../../ambient/ambientEngine';
import './SpatialHalo.css';

export interface SpatialHaloProps {
  asset: AmbientAssetLike | null | undefined;
  /** Visual role calibrates spread and softness without altering the photo itself */
  variant?: 'hero' | 'curated' | 'lightbox' | 'showcase' | 'preview';
  /** Optional explicit visibility gate (e.g. only when card is active/hovered) */
  active?: boolean;
  className?: string;
}

/**
 * Localized spatial halo behind featured photographic subjects.
 * - Derived from the photo's real multi-color palette (rich primary + secondary + highlight)
 * - Responds in real time to ambientStrength, haloStrength, spread, saturation sliders
 * - Automatically disables cleanly in `off`, `reduced`, and `prefers-reduced-motion` modes
 * - Never touches the photo's original color or blocks pointer events / typography
 */
export function SpatialHalo({
  asset,
  variant = 'curated',
  active = true,
  className = '',
}: SpatialHaloProps) {
  const snap = useAmbientSnapshot();
  const { settings, effectiveTier } = snap;

  const style = useMemo(() => {
    if (!asset || !settings.enabled || effectiveTier === 'reduced') return null;
    const pal = resolveAmbientPalette(asset);
    const sat = settings.params.saturation;
    const maxLuma = pal.luma > 0.65 ? 0.56 : 0.68;
    const rich = tuneAmbientRgb(pal.primaryRich, sat, 18, maxLuma);
    const sec = tuneAmbientRgb(pal.secondary, sat, 14, maxLuma * 0.94);
    const hi = tuneAmbientRgb(pal.highlight, Math.min(1.5, sat), 10, 0.74);
    const bx = Math.round(pal.spatialBias.x * 100);
    const by = Math.round(pal.spatialBias.y * 100);

    return {
      '--halo-rich': `${rich[0]} ${rich[1]} ${rich[2]}`,
      '--halo-sec': `${sec[0]} ${sec[1]} ${sec[2]}`,
      '--halo-hi': `${hi[0]} ${hi[1]} ${hi[2]}`,
      '--halo-bx': `${bx}%`,
      '--halo-by': `${by}%`,
      ...(variant === 'preview'
        ? { '--amb-halo-strength': settings.params.haloStrength.toFixed(3) }
        : {}),
    } as React.CSSProperties;
  }, [asset, variant, settings.enabled, settings.params.saturation, settings.params.haloStrength, effectiveTier]);

  if (!style || !settings.enabled || effectiveTier === 'reduced') {
    return null;
  }

  return (
    <span
      className={`spatial-halo spatial-halo--${variant} ${active ? 'is-active' : ''} ${className}`.trim()}
      aria-hidden="true"
      data-testid={`spatial-halo-${variant}`}
      style={style}
    />
  );
}
