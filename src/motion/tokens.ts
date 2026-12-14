/** JS mirror of the motion tokens in tokens.css (seconds). */
export const DUR = {
  press: 0.13,
  hover: 0.19,
  expand: 0.3,
  focus: 0.48,
  morph: 0.62,
  viewer: 0.48,
  page: 0.56,
} as const;

export const EASE = {
  out: 'power3.out',
  outSoft: 'power2.out',
  inOut: 'power2.inOut',
  morph: 'power3.inOut',
  expo: 'expo.out',
} as const;

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
