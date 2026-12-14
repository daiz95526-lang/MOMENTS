import { DUR, prefersReducedMotion } from './tokens';

/**
 * Shared-element continuity between pages (GSAP-free lightweight rAF flight for OPT-4A).
 *
 * The source page records the on-screen rect and the already-decoded image of the
 * element being opened (`setShared`). The destination page, once its layout is
 * ready, calls `land(id, targetEl)`: a fixed overlay carrying the same pixels flies
 * from the source rect to the live target rect, then hands over to the real element.
 */

export interface SharedSource {
  id: string;
  rect: { left: number; top: number; width: number; height: number };
  src: string;
  radius: number;
  position: string;
  at: number;
}

let pending: SharedSource | null = null;
let overlay: HTMLDivElement | null = null;
let activeRaf = 0;
let fallbackTimer = 0;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function fadeOutAndRemove(el: HTMLDivElement, durationMs: number) {
  el.style.transition = `opacity ${durationMs}ms ease-out`;
  el.style.opacity = '0';
  window.setTimeout(() => {
    el.remove();
  }, durationMs + 30);
}

export function setShared(id: string, img: HTMLImageElement, radius: number, position = '50% 50%') {
  const r = img.getBoundingClientRect();
  pending = {
    id,
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    src: img.currentSrc || img.src,
    radius,
    position,
    at: performance.now(),
  };
  if (prefersReducedMotion()) return;
  showOverlay(pending);
  // Fallback: nothing claimed the transition.
  window.clearTimeout(fallbackTimer);
  fallbackTimer = window.setTimeout(() => {
    if (pending && performance.now() - pending.at > 700) cancelShared();
  }, 900);
}

/** Whether a transition for `id` is in flight (destination should hide its element). */
export const expectsShared = (id: string) =>
  !!pending && pending.id === id && performance.now() - pending.at < 1200 && !prefersReducedMotion();

function showOverlay(s: SharedSource) {
  removeOverlay();
  const el = document.createElement('div');
  el.className = 'shared-overlay';
  Object.assign(el.style, {
    position: 'fixed',
    left: '0px',
    top: '0px',
    width: `${s.rect.width}px`,
    height: `${s.rect.height}px`,
    transform: `translate3d(${s.rect.left}px, ${s.rect.top}px, 0)`,
    borderRadius: `${s.radius}px`,
    overflow: 'hidden',
    zIndex: '90',
    pointerEvents: 'none',
    willChange: 'transform, width, height',
    boxShadow: '0 30px 80px -30px rgba(0,0,0,.7)',
  } as CSSStyleDeclaration);
  const img = document.createElement('img');
  img.src = s.src;
  img.decoding = 'sync';
  Object.assign(img.style, {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    objectPosition: s.position,
    display: 'block',
  });
  el.appendChild(img);
  document.body.appendChild(el);
  overlay = el;
}

function removeOverlay() {
  if (activeRaf) {
    cancelAnimationFrame(activeRaf);
    activeRaf = 0;
  }
  overlay?.remove();
  overlay = null;
}

export function cancelShared() {
  pending = null;
  if (activeRaf) {
    cancelAnimationFrame(activeRaf);
    activeRaf = 0;
  }
  if (!overlay) return;
  const el = overlay;
  overlay = null;
  fadeOutAndRemove(el, 250);
}

interface LandOptions {
  radius?: number;
  duration?: number;
  ease?: string;
  /** Called once the real element can be revealed. */
  onReveal?: () => void;
}

/**
 * Fly the pending overlay onto `target`. The target rect is re-read every frame,
 * so destinations that are still settling (layout, scroll restore) are tracked.
 */
export function land(id: string, target: HTMLElement | null, opts: LandOptions = {}) {
  if (!pending || pending.id !== id) {
    opts.onReveal?.();
    return false;
  }
  const src = pending;
  pending = null;
  window.clearTimeout(fallbackTimer);
  if (!overlay || !target || prefersReducedMotion()) {
    removeOverlay();
    opts.onReveal?.();
    return false;
  }
  const el = overlay;
  const tr = target.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const visible = tr.bottom > 0 && tr.top < vh && tr.right > 0 && tr.left < vw && tr.width > 0;
  if (!visible) {
    cancelShared();
    opts.onReveal?.();
    return false;
  }
  const from = src.rect;
  const rTo = opts.radius ?? 0;
  const durationMs = Math.max(120, Math.round((opts.duration ?? DUR.page) * 1000));
  const targetImg = target instanceof HTMLImageElement ? target : target.querySelector('img');
  const pos = targetImg ? getComputedStyle(targetImg).objectPosition : src.position;
  const innerImg = el.querySelector('img');
  if (innerImg) innerImg.style.objectPosition = pos;

  const startTs = performance.now();
  const step = (now: number) => {
    if (!target.isConnected) {
      activeRaf = 0;
      cancelShared();
      return;
    }
    const raw = Math.min(1, Math.max(0, (now - startTs) / durationMs));
    const t = easeInOutCubic(raw);
    const r = target.getBoundingClientRect();
    const l = from.left + (r.left - from.left) * t;
    const tp = from.top + (r.top - from.top) * t;
    el.style.width = `${from.width + (r.width - from.width) * t}px`;
    el.style.height = `${from.height + (r.height - from.height) * t}px`;
    el.style.transform = `translate3d(${l}px, ${tp}px, 0)`;
    el.style.borderRadius = `${src.radius + (rTo - src.radius) * t}px`;

    if (raw < 1) {
      activeRaf = requestAnimationFrame(step);
      return;
    }

    activeRaf = 0;
    const reveal = () => {
      opts.onReveal?.();
      requestAnimationFrame(() => {
        fadeOutAndRemove(el, 160);
        if (overlay === el) overlay = null;
      });
    };
    if (targetImg && !targetImg.complete) {
      const timer = window.setTimeout(reveal, 500);
      targetImg.decode().then(() => {
        window.clearTimeout(timer);
        reveal();
      }, reveal);
    } else {
      reveal();
    }
  };

  activeRaf = requestAnimationFrame(step);
  return true;
}
