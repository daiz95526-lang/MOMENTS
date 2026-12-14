import gsap from 'gsap';
import { registerRouteCleanup } from './routeCleanup';
import { prefersReducedMotion } from './tokens';

/**
 * GPU-composited, interruptible FLIP shared-element flight controller for Temporal Zoom
 * (Year <-> Month <-> Event and Year <-> Undated).
 *
 * Design principles learned from Phase 06.4 performance profiling:
 * - Never animate layout properties (`width`, `height`, `top`, `left`) or per-frame `border-radius`.
 * - Use a single fixed GPU overlay with `transform: translate3d(...) scale(...)` and an inner
 *   aspect-preserving inverse scale on the lone `<img>` so photo identity stays crisp with zero
 *   distortion and zero layout thrashing.
 * - Fully interruptible: rapid consecutive zoom commands capture the live in-flight bounding rect,
 *   cancel the running timeline cleanly, and fly seamlessly to the new destination.
 * - Honors `prefers-reduced-motion: reduce` with immediate zero-motion cut.
 */

export interface TemporalAnchorSnapshot {
  coverId: string;
  src: string;
  objectPosition: string;
  rect: { left: number; top: number; width: number; height: number };
  radius: number;
  direction: 'in' | 'out';
  at: number;
}

interface ActiveFlight {
  overlay: HTMLDivElement;
  timeline: gsap.core.Timeline;
  hiddenTarget: HTMLElement | null;
  coverId: string;
  src: string;
  objectPosition: string;
  radius: number;
  onCleanup?: () => void;
}

let activeFlight: ActiveFlight | null = null;

function teardownActiveFlight(revealTarget = true) {
  if (!activeFlight) return;
  const f = activeFlight;
  activeFlight = null;
  f.timeline.kill();
  if (revealTarget && f.hiddenTarget) {
    f.hiddenTarget.style.opacity = '';
  }
  f.overlay.remove();
  f.onCleanup?.();
}

export function cancelTemporalMorph() {
  teardownActiveFlight(true);
}

registerRouteCleanup(cancelTemporalMorph);

/**
 * Capture the visual anchor of the currently focused card right before React switches
 * Temporal Zoom scales. If a previous flight is still in progress, seamlessly snapshots
 * the live in-flight overlay rect so rapid zoom-in / zoom-out reversals never jump.
 */
export function captureTemporalAnchor(
  imgEl: HTMLImageElement | null,
  meta: {
    coverId: string;
    direction: 'in' | 'out';
    radius?: number;
  },
): TemporalAnchorSnapshot | null {
  if (prefersReducedMotion()) {
    teardownActiveFlight(true);
    return null;
  }

  // If already mid-flight, capture current on-screen rect of the active flight layer!
  if (activeFlight) {
    const liveRect = activeFlight.overlay.getBoundingClientRect();
    const snap: TemporalAnchorSnapshot = {
      coverId: meta.coverId || activeFlight.coverId,
      src: imgEl?.currentSrc || imgEl?.src || activeFlight.src,
      objectPosition: imgEl ? getComputedStyle(imgEl).objectPosition : activeFlight.objectPosition,
      rect: {
        left: liveRect.left,
        top: liveRect.top,
        width: Math.max(1, liveRect.width),
        height: Math.max(1, liveRect.height),
      },
      radius: meta.radius ?? activeFlight.radius,
      direction: meta.direction,
      at: performance.now(),
    };
    teardownActiveFlight(true);
    return snap;
  }

  if (!imgEl || !imgEl.isConnected) return null;
  const r = imgEl.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) return null;

  return {
    coverId: meta.coverId,
    src: imgEl.currentSrc || imgEl.src,
    objectPosition: getComputedStyle(imgEl).objectPosition || '50% 50%',
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    radius: meta.radius ?? 22,
    direction: meta.direction,
    at: performance.now(),
  };
}

export interface PlayTemporalMorphOptions {
  snapshot: TemporalAnchorSnapshot;
  targetCard: HTMLElement | null;
  siblingCards: HTMLElement[];
  onStart?: () => void;
  onComplete?: () => void;
}

/**
 * Execute the GPU-composited FLIP flight from `snapshot` onto `targetCard`'s photo frame,
 * while spatially expanding (zoom in) or gathering (zoom out) sibling cards around the anchor.
 */
export function playTemporalMorph(opts: PlayTemporalMorphOptions): boolean {
  const { snapshot, targetCard, siblingCards, onStart, onComplete } = opts;

  if (prefersReducedMotion() || performance.now() - snapshot.at > 900) {
    teardownActiveFlight(true);
    onComplete?.();
    return false;
  }

  teardownActiveFlight(true);

  const targetMedia =
    (targetCard?.querySelector('.tl-card__media') as HTMLElement | null) ?? targetCard;
  const targetImg = targetCard?.querySelector('img') as HTMLImageElement | null;

  if (!targetMedia || !targetMedia.isConnected) {
    onComplete?.();
    return false;
  }

  const toRect = targetMedia.getBoundingClientRect();
  if (toRect.width < 12 || toRect.height < 12) {
    onComplete?.();
    return false;
  }

  const from = snapshot.rect;
  const toCx = toRect.left + toRect.width / 2;
  const toCy = toRect.top + toRect.height / 2;
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;

  const startDx = fromCx - toCx;
  const startDy = fromCy - toCy;
  const startSx = from.width / Math.max(1, toRect.width);
  const startSy = from.height / Math.max(1, toRect.height);

  // Build single fixed GPU flight overlay sized to destination box so we animate ONLY `transform`
  const overlay = document.createElement('div');
  overlay.className = 'tl-morph-flight';
  Object.assign(overlay.style, {
    position: 'fixed',
    left: `${toRect.left}px`,
    top: `${toRect.top}px`,
    width: `${toRect.width}px`,
    height: `${toRect.height}px`,
    borderRadius: `${snapshot.radius}px`,
    overflow: 'hidden',
    zIndex: '75',
    pointerEvents: 'none',
    transformOrigin: '50% 50%',
    willChange: 'transform, opacity',
    boxShadow: '0 28px 72px -24px rgba(0, 0, 0, 0.78)',
    border: '1px solid rgba(232, 240, 255, 0.28)',
    backgroundColor: '#151820',
  } as CSSStyleDeclaration);

  const img = document.createElement('img');
  img.src = snapshot.src;
  img.decoding = 'sync';
  const targetPos = targetImg ? getComputedStyle(targetImg).objectPosition : snapshot.objectPosition;
  Object.assign(img.style, {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    objectPosition: targetPos || snapshot.objectPosition,
    display: 'block',
    transformOrigin: '50% 50%',
    willChange: 'transform',
  });
  overlay.appendChild(img);
  document.body.appendChild(overlay);

  // Hide destination photo frame underneath until flight lands
  targetMedia.style.opacity = '0';

  // Prepare subtle spatial fan-out / gather on visible sibling cards (transform & opacity only)
  const validSiblings = siblingCards.filter((el) => el && el !== targetCard && el.isConnected);
  const siblingBaseOffsets = validSiblings.map((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const towardAnchor = clampOffset((toCx - cx) * (snapshot.direction === 'in' ? 0.34 : -0.22), 180);
    return { el, towardAnchor };
  });

  onStart?.();

  const proxy = { p: 0 };
  const dur = snapshot.direction === 'in' ? 0.46 : 0.42;

  const applyFrame = (p: number) => {
    const dx = startDx * (1 - p);
    const dy = startDy * (1 - p);
    const sx = startSx + (1 - startSx) * p;
    const sy = startSy + (1 - startSy) * p;
    overlay.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;

    // Counter-scale inner image slightly if sx != sy so aspect ratio never squashes
    const maxS = Math.max(sx, sy);
    const invX = maxS / Math.max(0.01, sx);
    const invY = maxS / Math.max(0.01, sy);
    img.style.transform = `scale(${invX.toFixed(4)}, ${invY.toFixed(4)})`;
  };

  applyFrame(0);

  const tl = gsap.timeline({
    onComplete: () => {
      targetMedia.style.opacity = '';
      // Hand over on the next paint frame so there is zero 1-frame flash
      requestAnimationFrame(() => {
        if (activeFlight?.overlay === overlay) {
          activeFlight = null;
        }
        gsap.to(overlay, {
          opacity: 0,
          duration: 0.14,
          ease: 'power1.out',
          onComplete: () => overlay.remove(),
        });
        onComplete?.();
      });
    },
  });

  tl.to(
    proxy,
    {
      p: 1,
      duration: dur,
      ease: 'power3.out',
      onUpdate: () => applyFrame(proxy.p),
    },
    0,
  );

  // Subtle spatial reveal of sibling cards around the anchor
  for (const { el, towardAnchor } of siblingBaseOffsets) {
    const inner = (el.querySelector('.tl-card__inner') as HTMLElement | null) ?? el;
    gsap.killTweensOf(inner);
    tl.fromTo(
      inner,
      {
        x: towardAnchor,
        scale: snapshot.direction === 'in' ? 0.92 : 1.05,
        opacity: 0.08,
      },
      {
        x: 0,
        scale: 1,
        opacity: 1,
        duration: dur * 0.95,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      },
      0.03,
    );
  }

  activeFlight = {
    overlay,
    timeline: tl,
    hiddenTarget: targetMedia,
    coverId: snapshot.coverId,
    src: snapshot.src,
    objectPosition: targetPos || snapshot.objectPosition,
    radius: snapshot.radius,
    onCleanup: onComplete,
  };

  return true;
}

function clampOffset(v: number, maxAbs: number): number {
  return Math.max(-maxAbs, Math.min(maxAbs, v));
}
