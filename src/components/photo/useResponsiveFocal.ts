import { useEffect, useState } from 'react';
import type { FocalPoint } from '../../../shared/types';

/**
 * Tracks whether the current viewport is a compact/mobile viewport (<= 768px)
 * so desktop and mobile focal points stay independently configurable and responsive.
 */
export function useIsCompactViewport(maxWidth = 768): boolean {
  const [compact, setCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= maxWidth : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [maxWidth]);

  return compact;
}

export function resolveResponsiveFocal(
  desktop: FocalPoint | undefined | null,
  mobile: FocalPoint | undefined | null,
  isCompact: boolean,
): FocalPoint {
  if (isCompact && mobile) return mobile;
  return desktop ?? { x: 0.5, y: 0.5 };
}
