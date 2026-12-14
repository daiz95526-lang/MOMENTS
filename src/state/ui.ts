import { useSyncExternalStore } from 'react';

/** Tiny global UI store (no external state library needed for Phase 06). */
interface UIState {
  viewerOpen: boolean;
  cinemaActive: boolean;
  toast: { id: number; text: string } | null;
  /** 0–1 luminance of whatever photograph sits under the navigation. */
  navLuma: number;
  /** Which top-level section the current detail page belongs to. */
  navSection: 'home' | 'explore' | 'timeline' | 'places' | 'memories' | null;
}

let state: UIState = {
  viewerOpen: false,
  cinemaActive: false,
  toast: null,
  navLuma: 0.3,
  navSection: null,
};
const listeners = new Set<() => void>();

const set = (patch: Partial<UIState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const ui = {
  get: () => state,
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  setViewerOpen: (viewerOpen: boolean) => set({ viewerOpen }),
  setCinemaActive: (cinemaActive: boolean) => set({ cinemaActive }),
  setNavLuma: (navLuma: number) => state.navLuma !== navLuma && set({ navLuma }),
  setNavSection: (navSection: UIState['navSection']) => state.navSection !== navSection && set({ navSection }),
  toast: (text: string) => set({ toast: { id: Date.now(), text } }),
  clearToast: () => set({ toast: null }),
};

export function useUI<T>(selector: (s: UIState) => T): T {
  return useSyncExternalStore(ui.subscribe, () => selector(state), () => selector(state));
}

export const comingSoon = (label: string) => ui.toast(`「${label}」将在后续阶段开放`);
